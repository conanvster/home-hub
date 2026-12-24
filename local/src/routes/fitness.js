// /api/fitness — модуль «💪 Форма» на локальному сайті. Дані живуть лише в хмарі (там же
// мобільний застосунок і агент, що коригує план), тож локальний сервер нічого не зберігає,
// а проксіює запит у хмару від імені автентифікованого локального користувача:
// x-sync-secret (довіра сервер↔хмара, як для синхронізації) + x-hub-user-id (хмарний _id).
// Хмара пускає з цим секретом лише в /api/fitness і лише для наявного користувача.
// Хмара недоступна — 502 «Хмара недоступна», а не порожні дані.
const router = require("express").Router();
const mongoose = require("mongoose");
const User = require("../models/User");

const TIMEOUT_MS = 15000;
const COACH_TIMEOUT_MS = 170000; // чернетка поради від Claude — до ~2 хв

// Локальні користувачі — дзеркало хмарних, і синхронізація щогодини створює їх заново
// (нові локальні _id). Тому шукаємо: за хмарним id (токен, перевірений через хмару),
// за локальним _id (свіжий локальний токен), за email із підписаного токена.
async function cloudUserId(user) {
  const id = String(user?.id || "");
  let u = null;
  if (id) u = await User.findOne({ cloudId: id }).lean();
  if (!u && mongoose.Types.ObjectId.isValid(id)) u = await User.findById(id).lean();
  if (!u && user?.email) u = await User.findOne({ email: String(user.email).toLowerCase() }).lean();
  return u?.cloudId || null;
}

router.all("*", async (req, res) => {
  const cloudUrl = process.env.CLOUD_URL || "https://mytracking.com.ua";
  const secret = process.env.SYNC_SECRET;
  if (!secret) return res.status(503).json({ error: "«Форма» не підключена: на сервері немає SYNC_SECRET у local/.env" });

  let uid;
  try {
    uid = await cloudUserId(req.user);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
  if (!uid) return res.status(401).json({ error: "Користувача не знайдено серед синхронізованих з хмари — увійдіть знову" });

  const hasBody = !["GET", "HEAD", "DELETE"].includes(req.method);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.path.startsWith("/coach/") ? COACH_TIMEOUT_MS : TIMEOUT_MS);
  try {
    const r = await fetch(`${cloudUrl}/api/fitness${req.url}`, {
      method: req.method,
      headers: {
        "x-sync-secret": secret,
        "x-hub-user-id": uid,
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      },
      body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      signal: controller.signal,
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { error: `хмара відповіла HTTP ${r.status}` }; }
    // 401 від хмари тут — вада зв'язку сервер↔хмара (секрет/користувач), а не сесії в браузері:
    // віддаємо 502, щоб веб не викидав користувача на вхід.
    if (r.status === 401) {
      console.error("[fitness] хмара відхилила довірений запит:", data?.error);
      return res.status(502).json({ error: `Хмара відхилила запит локального сервера (${data?.error || "401"}) — перевірте SYNC_SECRET` });
    }
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({
      error: e.name === "AbortError"
        ? "Хмара не відповіла вчасно — «Форма» зараз недоступна"
        : `Хмара недоступна (${cloudUrl}): ${e.cause?.code || e.message}`,
    });
  } finally {
    clearTimeout(timer);
  }
});

module.exports = router;
