const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const auth = require("../middleware/auth");
const ChatMessage = require("../models/ChatMessage");
const User = require("../models/User");
const files = require("../services/chatFiles");

// Що бачить користувач: загальний чат або свої особисті діалоги
const canSee = (msg, uid) =>
  !msg.recipientId || String(msg.senderId) === String(uid) || String(msg.recipientId) === String(uid);

function emitTo(req, msg, event, payload) {
  const io = req.app.get("io");
  if (msg.recipientId) {
    // Особисте — тільки відправнику і отримувачу
    io?.to(`user:${msg.recipientId}`).emit(event, payload);
    io?.to(`user:${msg.senderId}`).emit(event, payload);
  } else {
    // Загальний чат — усім, хто увійшов (не анонімним сокетам, home-hub #1)
    io?.to("authed").emit(event, payload);
  }
}

// GET /api/chat/users — список всіх юзерів для пошуку
router.get("/users", auth, async (req, res) => {
  try {
    const { q } = req.query;
    const filter = { _id: { $ne: req.user.id } };
    if (q) filter.email = { $regex: q, $options: "i" };
    const users = await User.find(filter).select("email _id").limit(20).lean();
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/chat/messages?recipientId=...&limit=50
// recipientId відсутній = загальний чат. Порядок — хронологічний (старі вгорі), видалені не віддаються.
router.get("/messages", auth, async (req, res) => {
  try {
    const { recipientId, limit = 50 } = req.query;
    const lim = Math.min(parseInt(limit) || 50, 200);
    let filter;

    if (recipientId) {
      if (!mongoose.isValidObjectId(recipientId)) return res.status(400).json({ error: "recipientId некоректний" });
      // Діалог між двома юзерами
      filter = {
        $or: [
          { senderId: req.user.id, recipientId },
          { senderId: recipientId, recipientId: req.user.id },
        ],
      };
      // Позначити вхідні як прочитані
      await ChatMessage.updateMany(
        { senderId: recipientId, recipientId: req.user.id, read: false },
        { $set: { read: true } }
      );
    } else {
      filter = { recipientId: null };
    }
    filter.deletedAt = null;

    // _id — другий ключ: однаковий createdAt не перемішує порядок між запитами
    const messages = await ChatMessage.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(lim)
      .lean();
    res.json(messages.reverse().map(files.decorate));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/chat/unread — кількість непрочитаних по кожному відправнику
router.get("/unread", auth, async (req, res) => {
  try {
    // aggregate, на відміну від find, не перетворює типи: recipientId у схемі — ObjectId,
    // а req.user.id з JWT — рядок, тож без явного ObjectId $match нічого не знаходив (#5).
    if (!mongoose.isValidObjectId(req.user.id)) return res.json([]);
    const me = new mongoose.Types.ObjectId(req.user.id);
    const counts = await ChatMessage.aggregate([
      { $match: { recipientId: me, read: false, deletedAt: null } },
      { $group: { _id: "$senderId", count: { $sum: 1 } } },
    ]);
    res.json(counts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/chat/messages
router.post("/messages", auth, async (req, res) => {
  try {
    const { text, recipientId } = req.body;
    if (!text?.trim()) return res.status(400).json({ error: "text required" });
    if (recipientId && !mongoose.isValidObjectId(recipientId)) return res.status(400).json({ error: "recipientId некоректний" });

    const msg = await ChatMessage.create({
      senderId:    req.user.id,
      senderEmail: req.user.email,
      recipientId: recipientId || null,
      text:        text.trim(),
    });

    const out = files.decorate(msg);
    emitTo(req, msg, "chat:message", out);
    res.status(201).json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/chat/files?recipientId=…&text=… — повідомлення з файлом.
// Тіло — сам файл (application/octet-stream), назва й тип — у заголовках X-File-Name
// (encodeURIComponent) і X-File-Type. Не multipart — без зайвих залежностей.
router.post(
  "/files",
  auth,
  express.raw({ type: () => true, limit: files.MAX_BYTES }),
  async (req, res) => {
    try {
      const { recipientId } = req.query;
      if (recipientId && !mongoose.isValidObjectId(recipientId)) return res.status(400).json({ error: "recipientId некоректний" });
      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buf?.length) return res.status(400).json({ error: "Порожній файл" });
      const text = String(req.query.text || "").trim().slice(0, 4000);

      const fileId = files.newFileId();
      files.writeFile(fileId, buf);
      let msg;
      try {
        msg = await ChatMessage.create({
          senderId:    req.user.id,
          senderEmail: req.user.email,
          recipientId: recipientId || null,
          text,
          attachment:  { fileId, name: files.cleanName(req.get("x-file-name")), size: buf.length, mime: files.cleanMime(req.get("x-file-type")) },
        });
      } catch (e) {
        files.removeFile(fileId);
        throw e;
      }
      const out = files.decorate(msg);
      emitTo(req, msg, "chat:message", out);
      res.status(201).json(out);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// GET /api/chat/files/:fileId?ct=…[&download=1] — вміст вкладення.
// Доступ: токен ?ct= саме цього файлу (його видає список повідомлень) або звичайна сесія
// учасника розмови.
router.get("/files/:fileId", async (req, res, next) => {
  const { fileId } = req.params;
  if (!files.FILE_ID.test(fileId)) return res.status(404).json({ error: "Файл не знайдено" });
  const byToken = req.query.ct && files.tokenOk(req.query.ct, fileId);
  if (req.query.ct && !byToken) return res.status(401).json({ error: "Посилання на файл застаріло — оновіть чат" });
  if (byToken) return next();
  return auth(req, res, next);
}, async (req, res) => {
  try {
    const msg = await ChatMessage.findOne({ "attachment.fileId": req.params.fileId, deletedAt: null }).lean();
    if (!msg || (req.user && !canSee(msg, req.user.id))) return res.status(404).json({ error: "Файл не знайдено" });
    if (!files.exists(msg.attachment.fileId)) return res.status(404).json({ error: "Файл ще не завантажено на сервер" });
    files.sendFile(res, msg.attachment, req.query.download === "1");
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/chat/messages/:id — видалити своє повідомлення (адміністратор — будь-яке).
// М'яке видалення: текст і файл прибираються, запис з deletedAt лишається для синхронізації.
router.delete("/messages/:id", auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Повідомлення не знайдено" });
    const msg = await ChatMessage.findById(req.params.id);
    if (!msg || msg.deletedAt || !canSee(msg, req.user.id)) return res.status(404).json({ error: "Повідомлення не знайдено" });
    if (String(msg.senderId) !== String(req.user.id) && req.user.role !== "admin") {
      return res.status(403).json({ error: "Видаляти можна лише свої повідомлення" });
    }
    const fileId = msg.attachment?.fileId;
    msg.deletedAt = new Date();
    msg.text = "";
    await msg.save();
    if (fileId) files.removeFile(fileId);
    emitTo(req, msg, "chat:deleted", { _id: String(msg._id) });
    res.json({ ok: true, _id: String(msg._id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Помилки розбору тіла (завеликий файл тощо) — JSON, а не HTML-сторінка Express
router.use((err, req, res, next) => {
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: `Файл завеликий — не більше ${files.MAX_BYTES / 1024 / 1024} МБ` });
  }
  res.status(err?.status || 500).json({ error: err?.message || "Помилка" });
});

module.exports = router;
