const express = require("express");
const router = express.Router();
const Log = require("../models/Log");
const Tracker = require("../models/Tracker");
const Zone = require("../models/Zone");
const TelegramMessage = require("../models/TelegramMessage");
const User = require("../models/User");
const ZoneEvent = require("../models/ZoneEvent");
const ZoneState = require("../models/ZoneState");
const ChatMessage = require("../models/ChatMessage");
const chatFiles = require("../services/chatFiles");
const { mergeRemote, afterCursor } = require("../services/chatMerge");

function syncAuth(req, res, next) {
  const secret = req.headers["x-sync-secret"];
  if (secret !== process.env.SYNC_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

// GET /api/sync?since=ISO&telegramSince=ISO&zoneEventSince=ISO&limit=10000
// Returns all data in one request:
//   logs + telegram + zoneEvents — incremental (since)
//   trackers, zones, users, zoneStates — full list
router.get("/", syncAuth, async (req, res) => {
  const { since, telegramSince, zoneEventSince, limit = 10000 } = req.query;

  const logsFilter = since ? { createdAt: { $gt: new Date(since) } } : {};
  const telegramFilter = telegramSince ? { createdAt: { $gt: new Date(telegramSince) } } : {};
  const zoneEventFilter = zoneEventSince ? { createdAt: { $gt: new Date(zoneEventSince) } } : {};

  const [logs, trackers, zones, telegram, users, zoneEvents, zoneStates] = await Promise.all([
    Log.find(logsFilter).sort({ createdAt: 1 }).limit(Number(limit)).lean(),
    Tracker.find().lean(),
    Zone.find().lean(),
    TelegramMessage.find(telegramFilter).sort({ createdAt: 1 }).limit(1000).lean(),
    User.find().select("email role telegramId password createdAt").lean(),
    ZoneEvent.find(zoneEventFilter).sort({ createdAt: 1 }).limit(5000).lean(),
    ZoneState.find().lean(),
  ]);

  res.json({
    logs: { count: logs.length, items: logs },
    trackers,
    zones,
    telegram: { count: telegram.length, items: telegram },
    users,
    zoneEvents: { count: zoneEvents.length, items: zoneEvents },
    zoneStates,
  });
});

// POST /api/sync/restore/meta — full replace of small collections (trackers, zones, users, telegram)
// Used for disaster recovery: local server pushes data to restore cloud
router.post("/restore/meta", syncAuth, express.json({ limit: "10mb" }), async (req, res) => {
  const { trackers = [], zones = [], users = [], telegram = [] } = req.body;

  await Promise.all([
    Tracker.deleteMany({}).then(() => trackers.length && Tracker.insertMany(trackers, { ordered: false })),
    Zone.deleteMany({}).then(() => zones.length && Zone.insertMany(zones, { ordered: false })),
    TelegramMessage.deleteMany({}).then(() => telegram.length && TelegramMessage.insertMany(telegram, { ordered: false })),
  ]);

  // Users: restore with password hashes (passwordHash → password field)
  await User.deleteMany({});
  if (users.length) {
    const userDocs = users.map(({ passwordHash, cloudId, _id, ...u }) => ({
      ...u,
      _id: cloudId || _id,
      password: passwordHash || u.password || "RESET_REQUIRED",
    }));
    await User.insertMany(userDocs, { ordered: false });
  }

  res.json({
    ok: true,
    restored: { trackers: trackers.length, zones: zones.length, users: users.length, telegram: telegram.length },
  });
});

// POST /api/sync/restore/logs — batch upsert of logs (call multiple times for large datasets)
// Body: { items: [...], clear: bool }  clear=true only on first batch
router.post("/restore/logs", syncAuth, express.json({ limit: "50mb" }), async (req, res) => {
  const { items = [], clear = false } = req.body;

  if (clear) await Log.deleteMany({});

  let inserted = 0;
  for (const log of items) {
    try {
      await Log.create({
        _id: log.cloudId || log._id,
        imei: log.imei,
        latitude: log.latitude,
        longitude: log.longitude,
        speed: log.speed,
        direction: log.direction,
        deviceTime: log.deviceTime,
        raw: log.raw,
        cloudId: log.cloudId || log._id,
      });
      inserted++;
    } catch {
      // duplicate — skip
    }
  }

  res.json({ ok: true, inserted, total: items.length });
});

// ── Чат: двобічна синхронізація з локальним сервером ─────────────────────────
// Локальний сервер (192.168.1.34) сам ходить сюди: надсилає свої зміни (POST), забирає
// хмарні (GET), довантажує файли вкладень (PUT/GET files). Повідомлення мають однаковий _id
// на обох серверах; видалення — м'яке (deletedAt), тож теж доходить синхронізацією.
const CHAT_BATCH = 500;

// GET /api/sync/chat?since=ISO&sinceId=<_id> — зміни після курсору, разом з видаленими
router.get("/chat", syncAuth, async (req, res) => {
  try {
    const { since, sinceId } = req.query;
    if (sinceId && !/^[a-f0-9]{24}$/.test(String(sinceId))) return res.status(400).json({ error: "sinceId некоректний" });
    const items = await ChatMessage.find(afterCursor(since, sinceId))
      .sort({ updatedAt: 1, _id: 1 }).limit(CHAT_BATCH).lean();
    res.json({ count: items.length, batch: CHAT_BATCH, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sync/chat { items } → { merged, missingFiles: [fileId] } — файли, яких тут ще немає
router.post("/chat", syncAuth, express.json({ limit: "20mb" }), async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 2000) : [];
  const stats = { inserted: 0, updated: 0, same: 0, failed: 0 };
  const missingFiles = [];
  for (const it of items) {
    try {
      stats[await mergeRemote(ChatMessage, it)]++;
      const f = it.attachment?.fileId;
      if (f && !it.deletedAt && chatFiles.FILE_ID.test(f) && !chatFiles.exists(f)) missingFiles.push(f);
    } catch (e) {
      stats.failed++;
      console.error(`[sync/chat] ${it?._id}: ${e.message}`);
    }
  }
  res.json({ ok: true, ...stats, missingFiles });
});

async function liveAttachment(fileId) {
  if (!chatFiles.FILE_ID.test(fileId)) return null;
  return ChatMessage.findOne({ "attachment.fileId": fileId, deletedAt: null }).lean();
}

// GET /api/sync/chat/files/:fileId — файл вкладення для локального сервера
router.get("/chat/files/:fileId", syncAuth, async (req, res) => {
  const msg = await liveAttachment(req.params.fileId).catch(() => null);
  if (!msg || !chatFiles.exists(req.params.fileId)) return res.status(404).json({ error: "Файл не знайдено" });
  res.setHeader("Content-Type", "application/octet-stream");
  res.sendFile(chatFiles.filePath(req.params.fileId), { cacheControl: false });
});

// PUT /api/sync/chat/files/:fileId — файл вкладення з локального сервера (повідомлення вже надіслано)
router.put("/chat/files/:fileId", syncAuth, express.raw({ type: () => true, limit: chatFiles.MAX_BYTES }), async (req, res) => {
  try {
    const msg = await liveAttachment(req.params.fileId);
    if (!msg) return res.status(404).json({ error: "Немає повідомлення з таким файлом" });
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf?.length || buf.length !== msg.attachment.size) return res.status(400).json({ error: "Розмір файлу не збігається" });
    chatFiles.writeFile(req.params.fileId, buf);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
