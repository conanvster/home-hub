// «📲 Застосунок»: зберігання APK мобільного застосунку на локальному сервері.
//   GET    /api/app/latest          — без авторизації: метадані актуальної версії
//   GET    /api/app/download        — без авторизації: актуальний APK
//   GET    /api/app/download/:id    — без авторизації: конкретна версія
//   GET    /api/app/releases        — admin: усі версії
//   POST   /api/app/releases        — admin: multipart (file, versionName, versionCode, notes)
//   DELETE /api/app/releases/:id    — admin: видалити файл і запис
const router = require("express").Router();
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const mongoose = require("mongoose");
const multer = require("multer");
const auth = require("../middleware/auth");
const AppRelease = require("../models/AppRelease");
const { readApkInfo } = require("../services/apkInfo");

const APP_DIR = path.resolve(process.env.APP_DIR || path.join(__dirname, "../../data/app"));
const MAX_SIZE = 200 * 1024 * 1024;
const APK_TYPE = "application/vnd.android.package-archive";

fs.mkdirSync(APP_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: APP_DIR,
    filename: (req, file, cb) => cb(null, `.upload-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`),
  }),
  limits: { fileSize: MAX_SIZE, files: 1 },
}).single("file");

const SORT = { versionCode: -1, uploadedAt: -1 };

function adminOnly(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Лише для адміністратора" });
  next();
}

function publicInfo(r) {
  return {
    versionName: r.versionName,
    versionCode: r.versionCode,
    notes: r.notes,
    size: r.size,
    sha256: r.sha256,
    uploadedAt: r.uploadedAt,
    downloadUrl: "/api/app/download",
  };
}

function removeQuiet(file) {
  fs.promises.unlink(file).catch((e) => {
    if (e.code !== "ENOENT") console.error(`[App] Не вдалося видалити ${file}: ${e.message}`);
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(file).on("error", reject).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("hex")));
  });
}

function startsWithZip(file) {
  const fd = fs.openSync(file, "r");
  try {
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0);
    return b.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  } finally {
    fs.closeSync(fd);
  }
}

function sendApk(res, rel) {
  const file = path.join(APP_DIR, rel.filename);
  if (!fs.existsSync(file)) {
    console.error(`[App] Файл версії ${rel.versionName} (${rel.filename}) відсутній у ${APP_DIR}`);
    return res.status(410).json({ error: "Файл цієї версії відсутній на сервері" });
  }
  const safeName = String(rel.versionName).replace(/[^\w.-]+/g, "_");
  res.sendFile(file, {
    headers: {
      "Content-Type": APK_TYPE,
      "Content-Disposition": `attachment; filename="home-hub-${safeName}.apk"`,
      "Cache-Control": "no-cache",
    },
  }, (err) => {
    if (err && !res.headersSent) res.status(err.status || 500).json({ error: "Не вдалося віддати файл" });
    else if (err && err.code !== "ECONNABORTED" && err.code !== "ECONNRESET") console.error("[App] download:", err.message);
  });
}

// ── Публічні ──────────────────────────────────────────────────
router.get("/latest", async (req, res) => {
  try {
    const r = await AppRelease.findOne().sort(SORT).lean();
    if (!r) return res.status(404).json({ error: "Ще немає завантаженої версії" });
    res.set("Cache-Control", "no-cache").json(publicInfo(r));
  } catch (e) {
    console.error("[App] latest:", e.message);
    res.status(500).json({ error: "Помилка сервера: " + e.message });
  }
});

router.get("/download", async (req, res) => {
  try {
    const r = await AppRelease.findOne().sort(SORT).lean();
    if (!r) return res.status(404).json({ error: "Ще немає завантаженої версії" });
    sendApk(res, r);
  } catch (e) {
    console.error("[App] download:", e.message);
    res.status(500).json({ error: "Помилка сервера: " + e.message });
  }
});

router.get("/download/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Версію не знайдено" });
    const r = await AppRelease.findById(req.params.id).lean();
    if (!r) return res.status(404).json({ error: "Версію не знайдено" });
    sendApk(res, r);
  } catch (e) {
    console.error("[App] download/:id:", e.message);
    res.status(500).json({ error: "Помилка сервера: " + e.message });
  }
});

// ── Адмін ─────────────────────────────────────────────────────
router.get("/releases", auth, adminOnly, async (req, res) => {
  try {
    const list = await AppRelease.find().sort(SORT).lean();
    res.json(list.map((r, i) => ({
      id: String(r._id),
      ...publicInfo(r),
      package: r.package,
      uploadedBy: r.uploadedBy,
      latest: i === 0,
      downloadUrl: `/api/app/download/${r._id}`,
    })));
  } catch (e) {
    console.error("[App] releases:", e.message);
    res.status(500).json({ error: "Помилка сервера: " + e.message });
  }
});

router.post("/releases", auth, adminOnly, (req, res) => {
  upload(req, res, async (err) => {
    const tmp = req.file?.path;
    const fail = (status, error) => { if (tmp) removeQuiet(tmp); res.status(status).json({ error }); };
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") return fail(413, "Файл більший за 200 МБ");
      if (err instanceof multer.MulterError) return fail(400, `Помилка завантаження: ${err.message}`);
      console.error("[App] upload:", err.message);
      return fail(500, "Не вдалося зберегти файл: " + err.message);
    }
    try {
      if (!req.file) return fail(400, "Не передано файл (поле file)");
      if (!/\.apk$/i.test(req.file.originalname || "")) return fail(400, "Потрібен файл .apk");
      if (!startsWithZip(tmp)) return fail(400, "Файл не схожий на APK (не zip-архів)");

      let versionName = String(req.body.versionName ?? "").trim();
      let codeRaw = String(req.body.versionCode ?? "").trim();
      let pkg = "";
      let apkErr = null;
      try {
        const info = readApkInfo(tmp);
        pkg = info.package || "";
        if (!versionName && info.versionName) versionName = String(info.versionName);
        if (!codeRaw && info.versionCode) codeRaw = String(info.versionCode);
      } catch (e) {
        apkErr = e.message;
      }
      if (!versionName || !codeRaw) {
        return fail(400, apkErr
          ? `Не вдалося прочитати версію з APK (${apkErr}) — вкажіть versionName і versionCode`
          : "Вкажіть versionName і versionCode (у маніфесті APK їх немає)");
      }
      if (!/^\d+$/.test(codeRaw) || Number(codeRaw) <= 0 || !Number.isSafeInteger(Number(codeRaw))) {
        return fail(400, "versionCode має бути цілим числом більше 0");
      }
      if (versionName.length > 50) return fail(400, "versionName задовге (до 50 символів)");
      const versionCode = Number(codeRaw);
      const notes = String(req.body.notes ?? "").slice(0, 5000);

      const sha256 = await sha256File(tmp);
      const filename = `${versionCode}-${sha256.slice(0, 12)}.apk`;
      await fs.promises.rename(tmp, path.join(APP_DIR, filename));
      const rel = await AppRelease.create({
        versionName, versionCode, notes, size: req.file.size, sha256, filename, package: pkg,
        uploadedBy: req.user.email || "",
      });
      console.log(`[App] Завантажено ${versionName} (${versionCode}), ${req.file.size} Б, ${req.user.email}`);
      res.status(201).json({ id: String(rel._id), ...publicInfo(rel), package: pkg, downloadUrl: `/api/app/download/${rel._id}` });
    } catch (e) {
      console.error("[App] upload:", e.message);
      fail(500, "Не вдалося зберегти версію: " + e.message);
    }
  });
});

router.delete("/releases/:id", auth, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Версію не знайдено" });
    const r = await AppRelease.findByIdAndDelete(req.params.id).lean();
    if (!r) return res.status(404).json({ error: "Версію не знайдено" });
    // той самий файл може належати іншому запису (повторне завантаження тих самих байтів)
    if (!(await AppRelease.exists({ filename: r.filename }))) removeQuiet(path.join(APP_DIR, r.filename));
    res.json({ ok: true });
  } catch (e) {
    console.error("[App] delete:", e.message);
    res.status(500).json({ error: "Помилка сервера: " + e.message });
  }
});

module.exports = router;
