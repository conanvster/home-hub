// Читає versionName/versionCode (і package) з APK без сторонніх бібліотек:
// знаходить AndroidManifest.xml у zip (центральний каталог), розпаковує й розбирає двійковий XML (AXML).
// Файл не читається цілком — лише кінець (каталог) і сам маніфест.
const fs = require("fs");
const zlib = require("zlib");

const ATTR_VERSION_CODE = 0x0101021b;
const ATTR_VERSION_NAME = 0x0101021c;

function readAt(fd, pos, len) {
  const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, pos);
  return buf.subarray(0, n);
}

function extractManifest(file) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("не знайдено каталог zip");
    const cdCount = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    const cd = readAt(fd, cdOffset, cdSize);
    let p = 0;
    for (let i = 0; i < cdCount && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("пошкоджений каталог zip");
      const method = cd.readUInt16LE(p + 10);
      const compSize = cd.readUInt32LE(p + 20);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString("utf8", p + 46, p + 46 + nameLen);
      if (name === "AndroidManifest.xml") {
        const lh = readAt(fd, localOffset, 30);
        if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error("пошкоджений запис zip");
        const dataStart = localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
        const data = readAt(fd, dataStart, compSize);
        if (method === 0) return data;
        if (method === 8) return zlib.inflateRawSync(data);
        throw new Error(`непідтримуване стиснення zip (${method})`);
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    throw new Error("у файлі немає AndroidManifest.xml");
  } finally {
    fs.closeSync(fd);
  }
}

function readStringPool(buf, off) {
  const count = buf.readUInt32LE(off + 8);
  const flags = buf.readUInt32LE(off + 16);
  const stringsStart = buf.readUInt32LE(off + 20);
  const utf8 = (flags & 0x100) !== 0;
  const strings = [];
  for (let i = 0; i < count; i++) {
    let p = off + stringsStart + buf.readUInt32LE(off + 28 + i * 4);
    if (utf8) {
      let n = buf[p++]; if (n & 0x80) p++; // довжина в символах
      let len = buf[p++]; if (len & 0x80) len = ((len & 0x7f) << 8) | buf[p++];
      strings.push(buf.toString("utf8", p, p + len));
    } else {
      let len = buf.readUInt16LE(p); p += 2;
      if (len & 0x8000) { len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p); p += 2; }
      strings.push(buf.toString("utf16le", p, p + len * 2));
    }
  }
  return strings;
}

function parseManifest(buf) {
  if (buf.length < 8 || buf.readUInt16LE(0) !== 0x0003) throw new Error("маніфест не у двійковому форматі");
  let strings = [];
  let resIds = [];
  let p = buf.readUInt16LE(2);
  while (p + 8 <= buf.length) {
    const type = buf.readUInt16LE(p);
    const headerSize = buf.readUInt16LE(p + 2);
    const size = buf.readUInt32LE(p + 4);
    if (size < 8) break;
    if (type === 0x0001) strings = readStringPool(buf, p);
    else if (type === 0x0180) {
      for (let q = p + headerSize; q + 4 <= p + size; q += 4) resIds.push(buf.readUInt32LE(q));
    } else if (type === 0x0102) {
      const ext = p + headerSize;
      const name = strings[buf.readUInt32LE(ext + 4)];
      if (name === "manifest") {
        const attrStart = buf.readUInt16LE(ext + 8);
        const attrSize = buf.readUInt16LE(ext + 10);
        const attrCount = buf.readUInt16LE(ext + 12);
        const out = {};
        for (let i = 0; i < attrCount; i++) {
          const a = ext + attrStart + i * attrSize;
          const nameIdx = buf.readUInt32LE(a + 4);
          const rawIdx = buf.readInt32LE(a + 8);
          const dataType = buf[a + 15];
          const data = buf.readUInt32LE(a + 16);
          const attr = strings[nameIdx];
          const resId = resIds[nameIdx];
          const str = rawIdx >= 0 ? strings[rawIdx] : dataType === 0x03 ? strings[data] : undefined;
          if (attr === "versionCode" || resId === ATTR_VERSION_CODE) out.versionCode = dataType >= 0x10 && dataType <= 0x11 ? data : Number(str);
          else if (attr === "versionName" || resId === ATTR_VERSION_NAME) out.versionName = str;
          else if (attr === "package") out.package = str;
        }
        return out;
      }
    }
    p += size;
  }
  throw new Error("у маніфесті немає елемента manifest");
}

// → { versionName, versionCode, package }; кидає Error з поясненням українською
function readApkInfo(file) {
  return parseManifest(extractManifest(file));
}

module.exports = { readApkInfo, parseManifest };
