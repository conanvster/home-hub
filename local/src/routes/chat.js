const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const ChatMessage = require("../models/ChatMessage");
const User = require("../models/User");
const files = require("../services/chatFiles");
const { requestChatSync, fetchFile } = require("../services/chatSync");

// Що бачить користувач: загальний чат або свої особисті діалоги
const canSee = (msg, uid) =>
  !msg.recipientId || String(msg.senderId) === String(uid) || String(msg.recipientId) === String(uid);

// Файл вкладення з токеном ?ct= (картинки в <img> без заголовка Authorization) — без сесії;
// решта маршрутів чату — лише з входом.
const FILE_PATH = /^\/files\/[a-f0-9]{24}$/;
function chatAuth(auth) {
  return (req, res, next) => {
    if (req.method === "GET" && req.query.ct && FILE_PATH.test(req.path)) return next();
    return auth(req, res, next);
  };
}

// GET /api/chat/users — список юзерів (крім себе)
router.get("/users", async (req, res) => {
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

// GET /api/chat/messages?recipientId=...&limit=50 — хронологічно (старі вгорі), без видалених
router.get("/messages", async (req, res) => {
  try {
    const { recipientId, limit = 50 } = req.query;
    const lim = Math.min(parseInt(limit) || 50, 200);
    let filter;

    if (recipientId) {
      filter = {
        $or: [
          { senderId: req.user.id, recipientId: String(recipientId) },
          { senderId: String(recipientId), recipientId: req.user.id },
        ],
      };
      const r = await ChatMessage.updateMany(
        { senderId: String(recipientId), recipientId: req.user.id, read: false },
        { $set: { read: true } }
      );
      if (r.modifiedCount) requestChatSync();
    } else {
      filter = { recipientId: null };
    }
    filter.deletedAt = null;

    const messages = await ChatMessage.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(lim)
      .lean();
    res.json(messages.reverse().map(files.decorate));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/chat/unread
router.get("/unread", async (req, res) => {
  try {
    const counts = await ChatMessage.aggregate([
      { $match: { recipientId: req.user.id, read: false, deletedAt: null } },
      { $group: { _id: "$senderId", count: { $sum: 1 } } },
    ]);
    res.json(counts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/chat/messages
router.post("/messages", async (req, res) => {
  try {
    const { text, recipientId } = req.body;
    if (!text?.trim()) return res.status(400).json({ error: "text required" });

    const msg = await ChatMessage.create({
      senderId:    req.user.id,
      senderEmail: req.user.email,
      recipientId: recipientId || null,
      text:        text.trim(),
    });
    requestChatSync();
    res.status(201).json(files.decorate(msg));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/chat/files?recipientId=…&text=… — повідомлення з файлом (тіло — сам файл,
// назва й тип — у заголовках X-File-Name / X-File-Type), як у хмарі
router.post("/files", express.raw({ type: () => true, limit: files.MAX_BYTES }), async (req, res) => {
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
    requestChatSync();
    res.status(201).json(files.decorate(msg));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/chat/files/:fileId?ct=…[&download=1] — вміст вкладення (токен ?ct= цього файлу
// або сесія учасника розмови). Файл повідомлення з хмари довантажується тут при першому перегляді.
router.get("/files/:fileId", async (req, res) => {
  try {
    const { fileId } = req.params;
    if (req.query.ct && !files.tokenOk(req.query.ct, fileId)) {
      return res.status(401).json({ error: "Посилання на файл застаріло — оновіть чат" });
    }
    const msg = await ChatMessage.findOne({ "attachment.fileId": fileId, deletedAt: null }).lean();
    if (!msg || (req.user && !canSee(msg, req.user.id))) return res.status(404).json({ error: "Файл не знайдено" });
    if (!(await fetchFile(fileId))) return res.status(404).json({ error: "Файл ще не дійшов з хмари — спробуйте за хвилину" });
    files.sendFile(res, msg.attachment, req.query.download === "1");
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/chat/messages/:id — видалити своє повідомлення (адміністратор — будь-яке).
// М'яке видалення: deletedAt доходить до хмари синхронізацією.
router.delete("/messages/:id", async (req, res) => {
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
    requestChatSync();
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
module.exports.chatAuth = chatAuth;
