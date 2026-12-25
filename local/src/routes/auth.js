const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const auth = require("../middleware/auth");

// Паролі живуть у хмарі, локальні користувачі — їх дзеркало (services/sync.js щогодини).
// Тож відновлення пароля передаємо в хмару: вона шле лист і міняє пароль, а ми після зміни
// одразу синхронізуємося, щоб новий пароль запрацював на цьому сайті без чекання.
const CLOUD_TIMEOUT_MS = 20000;
const RESYNC_GAP_MS = 60000;
let lastLoginResync = 0;

function syncNow() {
  // ліниво: services/sync тягне моделі й чат, не потрібні для решти маршрутів
  return require("../services/sync").syncFromCloud();
}

async function toCloud(path, body) {
  const cloudUrl = process.env.CLOUD_URL || "https://mytracking.com.ua";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLOUD_TIMEOUT_MS);
  try {
    const r = await fetch(`${cloudUrl}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { error: `хмара відповіла HTTP ${r.status}` }; }
    return { status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function cloudDown(res, e) {
  console.error("[auth] хмара недоступна:", e.message);
  res.status(502).json({ error: "Хмара недоступна — спробуйте пізніше" });
}

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: "Email і пароль обов'язкові" });

  let user = await User.findOne({ email: email.toLowerCase().trim() });
  if (!user || !user.passwordHash) return res.status(401).json({ error: "Невірний email або пароль" });

  let ok = await bcrypt.compare(password, user.passwordHash);
  // Пароль могли щойно змінити в хмарі (посилання з листа веде на mytracking.com.ua):
  // раз на хвилину підтягуємо користувачів і перевіряємо ще раз.
  if (!ok && Date.now() - lastLoginResync > RESYNC_GAP_MS) {
    lastLoginResync = Date.now();
    try {
      await syncNow();
      const fresh = await User.findOne({ email: email.toLowerCase().trim() });
      if (fresh?.passwordHash) ok = await bcrypt.compare(password, fresh.passwordHash);
      if (ok) user = fresh;
    } catch (e) {
      console.error("[auth] синхронізація перед повторною перевіркою пароля:", e.message);
    }
  }
  if (!ok) return res.status(401).json({ error: "Невірний email або пароль" });

  const token = jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "30d" }
  );

  res.json({ token, user: { id: user._id, email: user.email, role: user.role } });
});

// POST /api/auth/forgot-password — лист із посиланням шле хмара
router.post("/forgot-password", async (req, res) => {
  const { email } = req.body || {};
  if (typeof email !== "string" || !email.trim()) return res.status(400).json({ error: "Email обов'язковий" });
  try {
    const r = await toCloud("/forgot-password", { email: email.toLowerCase().trim() });
    res.status(r.status).json(r.data);
  } catch (e) {
    cloudDown(res, e);
  }
});

// POST /api/auth/reset-password — пароль міняє хмара, тоді одразу синхронізуємось
router.post("/reset-password", async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== "string" || typeof password !== "string") return res.status(400).json({ error: "Потрібні токен і пароль" });
  let r;
  try {
    r = await toCloud("/reset-password", { token, password });
  } catch (e) {
    return cloudDown(res, e);
  }
  if (r.status === 200) await syncNow().catch((e) => console.error("[auth] синхронізація після зміни пароля:", e.message));
  res.status(r.status).json(r.data);
});

// GET /api/auth/me
router.get("/me", auth, async (req, res) => {
  const user = await User.findById(req.user.id).select("-passwordHash");
  if (!user) return res.status(404).json({ error: "Not found" });
  res.json(user);
});

module.exports = router;
