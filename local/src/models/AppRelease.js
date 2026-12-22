const mongoose = require("mongoose");

// Версії мобільного застосунку (APK), завантажені через адмінку. Файл — на диску в APP_DIR,
// тут лише метадані. Актуальна — найбільший versionCode (за рівності — новіша за датою).
const schema = new mongoose.Schema({
  versionName: { type: String, required: true },
  versionCode: { type: Number, required: true },
  notes: { type: String, default: "" },
  size: { type: Number, required: true },
  sha256: { type: String, required: true },
  filename: { type: String, required: true }, // ім'я файлу в APP_DIR
  package: { type: String, default: "" },
  uploadedAt: { type: Date, default: Date.now },
  uploadedBy: { type: String, default: "" }, // email адміна
});
schema.index({ versionCode: -1, uploadedAt: -1 });

module.exports = mongoose.model("AppRelease", schema);
