const router = require("express").Router();
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const auth = require("../middleware/auth");
const { sendPasswordReset, sendTelegramCode, sendVerification } = require("../services/email");

// Express розбирає JSON і `?a[$ne]=x` в об'єкти: оператор Mongo замість рядка знаходить чужий документ
// (seccheck js-nosql-*, задача #6). Усі поля, що йдуть у фільтр, — лише непорожні рядки.
const isStr = (...v) => v.every((x) => typeof x === "string" && x.length > 0);

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!isStr(email, password)) return res.status(400).json({ error: "Email and password required" });

  const user = await User.findOne({ email });
  if (!user || !(await user.comparePassword(password))) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const token = jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );

  res.json({ token, user: { id: user._id, email: user.email, role: user.role } });
});

// POST /api/auth/refresh — продовження входу: дійсний токен → новий з повним терміном.
// Мобільний застосунок викликає його періодично, щоб не впиратись в «Invalid token» через 7 днів.
// Прострочений/кривий токен → 401 (auth), видалений або не активований користувач → 401.
router.post("/refresh", auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("email role status");
    if (!user) return res.status(401).json({ error: "User not found" });
    if (user.status && user.status !== "active") return res.status(401).json({ error: "User is not active" });
    const token = jwt.sign(
      { id: user._id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
    );
    res.json({ token, user: { id: user._id, email: user.email, role: user.role } });
  } catch (err) {
    console.error("[Auth] refresh:", err.message);
    res.status(500).json({ error: "Не вдалося продовжити вхід" });
  }
});

// POST /api/auth/register
router.post("/register", async (req, res) => {
  const { email, password } = req.body;
  if (!isStr(email, password)) return res.status(400).json({ error: "Email and password required" });
  if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });

  const exists = await User.findOne({ email });
  if (exists) return res.status(409).json({ error: "Email already registered" });

  // Generate verification token
  const verificationToken = crypto.randomBytes(32).toString("hex");
  const user = await User.create({
    email, password, role: "viewer",
    verificationToken,
    verificationTokenExpires: new Date(Date.now() + 12 * 60 * 60 * 1000), // 12 hours
  });

  // Send verification email (don't block registration if it fails)
  sendVerification(email, verificationToken).catch(err => {
    console.error("[Email] Failed to send verification:", err.message);
  });

  const token = jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );

  res.status(201).json({ token, user: { id: user._id, email: user.email, role: user.role } });
});

// POST /api/auth/forgot-password
router.post("/forgot-password", async (req, res) => {
  const { email } = req.body;
  if (!isStr(email)) return res.status(400).json({ error: "Email required" });

  const user = await User.findOne({ email });
  // Always return success to avoid email enumeration
  if (!user) return res.json({ message: "If this email exists, a reset link has been sent" });

  const token = crypto.randomBytes(32).toString("hex");
  user.resetToken = token;
  user.resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
  await user.save();

  try {
    await sendPasswordReset(email, token);
  } catch (err) {
    console.error("[Email] Failed to send reset email:", err.message);
    return res.status(500).json({ error: "Failed to send email. Try again later." });
  }

  res.json({ message: "If this email exists, a reset link has been sent" });
});

// POST /api/auth/reset-password
router.post("/reset-password", async (req, res) => {
  const { token, password } = req.body;
  if (!isStr(token, password)) return res.status(400).json({ error: "Token and password required" });
  if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });

  const user = await User.findOne({
    resetToken: token,
    resetTokenExpires: { $gt: new Date() },
  });
  if (!user) return res.status(400).json({ error: "Invalid or expired reset token" });

  user.password = password;
  user.resetToken = null;
  user.resetTokenExpires = null;
  await user.save();

  res.json({ message: "Password updated successfully" });
});

// GET /api/auth/verify-email?token=...
router.get("/verify-email", async (req, res) => {
  const { token } = req.query;
  if (!isStr(token)) return res.status(400).json({ error: "Token required" });

  const user = await User.findOne({
    verificationToken: token,
    verificationTokenExpires: { $gt: new Date() },
  });
  if (!user) return res.status(400).json({ error: "Посилання недійсне або прострочене" });

  user.emailVerified = true;
  user.verificationToken = null;
  user.verificationTokenExpires = null;
  await user.save();

  res.json({ message: "Email підтверджено успішно" });
});

// POST /api/auth/resend-verification
router.post("/resend-verification", auth, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (user.emailVerified) return res.json({ message: "Email вже підтверджено" });

  const verificationToken = crypto.randomBytes(32).toString("hex");
  user.verificationToken = verificationToken;
  user.verificationTokenExpires = new Date(Date.now() + 12 * 60 * 60 * 1000);
  await user.save();

  try {
    await sendVerification(user.email, verificationToken);
    res.json({ message: "Лист відправлено" });
  } catch (err) {
    res.status(500).json({ error: "Не вдалося надіслати лист" });
  }
});

// POST /api/auth/telegram-link — згенерувати код для прив'язки через сайт (Варіант C)
router.post("/telegram-link", auth, async (req, res) => {
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const user = await User.findById(req.user.id);
  user.telegramLinkCode = code;
  user.telegramLinkCodeExpires = new Date(Date.now() + 15 * 60 * 1000);
  user.telegramLinkChatId = null;
  await user.save();
  res.json({ code });
});

// DELETE /api/auth/telegram-link — відключити Telegram
router.delete("/telegram-link", auth, async (req, res) => {
  await User.findByIdAndUpdate(req.user.id, { telegramId: null });
  res.json({ message: "Telegram відключено" });
});

// GET /api/auth/me
router.get("/me", auth, async (req, res) => {
  const user = await User.findById(req.user.id).select("email role telegramId emailVerified aiAgentAccess");
  if (!user) return res.status(404).json({ error: "Not found" });
  res.json(user);
});

// GET /api/auth/accept-invite/:token — перевірити токен запрошення
router.get("/accept-invite/:token", async (req, res) => {
  const user = await User.findOne({
    inviteToken: req.params.token,
    inviteTokenExpires: { $gt: new Date() },
    status: "pending",
  }).select("email role");
  if (!user) return res.status(400).json({ error: "Посилання недійсне або вже використане" });
  res.json({ email: user.email, role: user.role });
});

// POST /api/auth/accept-invite/:token — встановити пароль і активувати
router.post("/accept-invite/:token", async (req, res) => {
  const { password } = req.body;
  if (!isStr(password) || password.length < 6) return res.status(400).json({ error: "Пароль мінімум 6 символів" });

  const user = await User.findOne({
    inviteToken: req.params.token,
    inviteTokenExpires: { $gt: new Date() },
    status: "pending",
  });
  if (!user) return res.status(400).json({ error: "Посилання недійсне або вже використане" });

  user.password = password;
  user.status = "active";
  user.inviteToken = null;
  user.inviteTokenExpires = null;
  await user.save();

  const token = jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "30d" }
  );
  res.json({ token, user: { id: user._id, email: user.email, role: user.role } });
});

// POST /api/auth/change-password
router.post("/change-password", auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!isStr(currentPassword, newPassword)) return res.status(400).json({ error: "Всі поля обов'язкові" });
    if (newPassword.length < 6) return res.status(400).json({ error: "Новий пароль мінімум 6 символів" });

    const user = await User.findById(req.user.id);
    if (!user || !(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ error: "Поточний пароль невірний" });
    }
    user.password = newPassword;
    await user.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/push-token — зберегти Expo push token
router.post("/push-token", auth, async (req, res) => {
  const { token } = req.body;
  if (!isStr(token)) return res.status(400).json({ error: "token required" });
  await User.findByIdAndUpdate(req.user.id, { expoPushToken: token });
  res.json({ ok: true });
});

module.exports = router;
