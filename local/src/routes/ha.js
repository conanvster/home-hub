const router = require("express").Router();
const { Readable } = require("stream");
const jwt = require("jsonwebtoken");
const HADashboard = require("../models/HADashboard");

// Знімки камер вставляються тегом <img> / <Image>, а вони не надсилають заголовок Authorization,
// тому камери не показувались з часу ввімкнення авторизації (23.12.2026). Тепер клієнт бере
// окремий токен (GET /camera-token, з авторизацією) і додає ?ct=… — він діє лише на знімки камер.
const CAM_PURPOSE = "ha-camera";
const CAM_TTL = "12h";
const CAMERA_PATH = /^\/camera(-stream)?\/camera\.[a-z0-9_]+$/;
const ENTITY = /^camera\.[a-z0-9_]+$/;
function haAuth(auth) {
  return (req, res, next) => {
    const ct = req.query.ct;
    if (ct && CAMERA_PATH.test(req.path)) {
      try {
        const c = jwt.verify(String(ct), process.env.JWT_SECRET);
        if (c.purpose === CAM_PURPOSE) return next();
      } catch {}
      return res.status(401).json({ error: "Токен камери недійсний — оновіть сторінку" });
    }
    return auth(req, res, next);
  };
}

const HA_URL = process.env.HA_URL || "http://localhost:8123";
const HA_TOKEN = process.env.HA_TOKEN || "";

const haHeaders = {
  Authorization: `Bearer ${HA_TOKEN}`,
  "Content-Type": "application/json",
};

// GET /api/ha/states — усі стани entities
router.get("/states", async (req, res) => {
  try {
    const r = await fetch(`${HA_URL}/api/states`, { headers: haHeaders });
    if (!r.ok) return res.status(r.status).json({ error: "HA error" });
    res.json(await r.json());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ha/services/:domain/:service — виклик сервісу
router.post("/services/:domain/:service", async (req, res) => {
  try {
    const r = await fetch(
      `${HA_URL}/api/services/${req.params.domain}/${req.params.service}`,
      { method: "POST", headers: haHeaders, body: JSON.stringify(req.body) }
    );
    if (!r.ok) return res.status(r.status).json({ error: "HA error" });
    res.json(await r.json());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/ha/camera-token — токен для знімків камер (лише з авторизацією)
router.get("/camera-token", (req, res) => {
  const token = jwt.sign({ purpose: CAM_PURPOSE, id: req.user?.id }, process.env.JWT_SECRET, { expiresIn: CAM_TTL });
  res.json({ token, expiresIn: CAM_TTL });
});

// GET /api/ha/camera/:entityId — проксі знімка камери
router.get("/camera/:entityId", async (req, res) => {
  if (!ENTITY.test(req.params.entityId)) return res.status(400).json({ error: "Очікується camera.*" });
  try {
    const r = await fetch(
      `${HA_URL}/api/camera_proxy/${req.params.entityId}`,
      { headers: haHeaders }
    );
    if (!r.ok) return res.status(r.status).end();
    res.set("Content-Type", r.headers.get("content-type") || "image/jpeg");
    res.set("Cache-Control", "no-store");
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    res.status(500).end();
  }
});

// GET /api/ha/camera-stream/:entityId — проксі MJPEG потоку камери
router.get("/camera-stream/:entityId", async (req, res) => {
  if (!ENTITY.test(req.params.entityId)) return res.status(400).json({ error: "Очікується camera.*" });
  try {
    const r = await fetch(
      `${HA_URL}/api/camera_proxy_stream/${req.params.entityId}`,
      { headers: haHeaders }
    );
    if (!r.ok) return res.status(r.status).end();
    res.set("Content-Type", r.headers.get("content-type") || "multipart/x-mixed-replace");
    res.set("Cache-Control", "no-store");
    const nodeStream = Readable.fromWeb(r.body);
    nodeStream.pipe(res);
    req.on("close", () => nodeStream.destroy());
  } catch (err) {
    res.status(500).end();
  }
});

// GET /api/ha/dashboard — отримати layout дашборду
router.get("/dashboard", async (req, res) => {
  try {
    let doc = await HADashboard.findById("default");
    if (!doc) doc = { containers: [] };
    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/ha/dashboard — зберегти layout дашборду
router.put("/dashboard", async (req, res) => {
  try {
    const { containers } = req.body;
    const doc = await HADashboard.findByIdAndUpdate(
      "default",
      { containers },
      { upsert: true, new: true }
    );
    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.haAuth = haAuth;
