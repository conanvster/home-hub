// Файли чату (вкладення). Однаковий модуль у cloud/server і local — тримати в лад.
//
// Зберігання: тека CHAT_FILES_DIR (типово /app/data/chat), файл = <fileId> (24 hex).
// Завантаження: <img>/<Image> не надсилають заголовок Authorization, тому сервер дає в
// повідомленні url з токеном ?ct=…, що відкриває лише ЦЕЙ файл. Токен підписано окремим
// ключем (JWT_SECRET + призначення), тож як звичайна сесія він не діє. Токен стабільний
// у межах 6-годинного вікна (iat округлено) — опитування чату не міняє адресу картинки.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const MAX_BYTES = 20 * 1024 * 1024;
const DIR = process.env.CHAT_FILES_DIR || path.join(process.cwd(), "data", "chat");
const PURPOSE = "chat-file";
const WINDOW_S = 6 * 3600;
const TTL_S = 12 * 3600;
const FILE_ID = /^[a-f0-9]{24}$/;

// Вбудовано показуємо лише растрові картинки; решта (html, svg, js…) — лише як завантаження,
// інакше чужий файл виконався б на нашому домені.
const INLINE = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]);

function ensureDir() {
  fs.mkdirSync(DIR, { recursive: true });
}
const newFileId = () => crypto.randomBytes(12).toString("hex");
const filePath = (fileId) => path.join(DIR, fileId);
const exists = (fileId) => FILE_ID.test(fileId) && fs.existsSync(filePath(fileId));

function cleanName(raw) {
  let name = "";
  try { name = decodeURIComponent(String(raw || "")); } catch { name = String(raw || ""); }
  name = name.replace(/[\\/\x00-\x1f\x7f]+/g, "_").replace(/^\.+/, "").trim().slice(0, 200);
  return name || "файл";
}
function cleanMime(raw) {
  const m = String(raw || "").toLowerCase().split(";")[0].trim();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(m) ? m.slice(0, 100) : "application/octet-stream";
}

const key = () => `${process.env.JWT_SECRET}:${PURPOSE}`;
function fileToken(fileId) {
  const iat = Math.floor(Date.now() / 1000 / WINDOW_S) * WINDOW_S;
  return jwt.sign({ purpose: PURPOSE, f: fileId, iat, exp: iat + TTL_S }, key());
}
function tokenOk(ct, fileId) {
  try {
    const c = jwt.verify(String(ct), key());
    return c.purpose === PURPOSE && c.f === fileId;
  } catch {
    return false;
  }
}

// Повідомлення для клієнта: url вкладення з токеном
function decorate(msg) {
  const m = typeof msg?.toObject === "function" ? msg.toObject() : { ...msg };
  if (m.attachment?.fileId) {
    m.attachment = { ...m.attachment, url: `/api/chat/files/${m.attachment.fileId}?ct=${fileToken(m.attachment.fileId)}` };
  }
  return m;
}

function writeFile(fileId, buf) {
  ensureDir();
  const tmp = `${filePath(fileId)}.part-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, filePath(fileId));
}
function removeFile(fileId) {
  if (!FILE_ID.test(String(fileId || ""))) return;
  fs.rm(filePath(fileId), { force: true }, () => {});
}

function sendFile(res, att, download) {
  const inline = !download && INLINE.has(att.mime);
  const ascii = att.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Type", inline ? att.mime : (att.mime === "text/html" || att.mime.includes("svg") || att.mime.includes("javascript") ? "application/octet-stream" : att.mime));
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(att.name)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.sendFile(filePath(att.fileId), { cacheControl: false });
}

module.exports = {
  MAX_BYTES, DIR, FILE_ID, newFileId, filePath, exists, cleanName, cleanMime,
  fileToken, tokenOk, decorate, writeFile, removeFile, sendFile,
};
