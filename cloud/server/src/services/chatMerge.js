// Злиття повідомлення чату з іншого сервера (хмара ↔ локальний). Однаковий модуль у
// cloud/server і local — тримати в лад.
//
// _id повідомлення однаковий на обох серверах. Текст і вкладення після створення не
// змінюються, тож злиття просте: read — «хоч де прочитано», deletedAt — «хоч де видалено».
// updatedAt беремо найбільший із двох, а запис іде без автоматичних позначок часу —
// інакше кожне злиття виглядало б новою зміною й поверталося б назад.
const files = require("./chatFiles");

const FIELDS = ["senderId", "senderEmail", "recipientId", "text", "read", "attachment", "deletedAt", "createdAt", "updatedAt"];

function pick(item) {
  const d = { _id: item._id };
  for (const f of FIELDS) if (item[f] !== undefined) d[f] = item[f];
  if (!d.attachment) delete d.attachment;
  d.recipientId = d.recipientId || null;
  d.deletedAt = d.deletedAt || null;
  return d;
}

// → "inserted" | "updated" | "same"
async function mergeRemote(Model, item) {
  const ex = await Model.findById(item._id).lean();
  const inc = pick(item);
  if (inc.deletedAt) { inc.text = ""; }
  if (!ex) {
    await new Model(inc).save({ timestamps: false, validateBeforeSave: true });
    if (inc.deletedAt && inc.attachment?.fileId) files.removeFile(inc.attachment.fileId);
    return "inserted";
  }
  const set = {};
  if (inc.read && !ex.read) set.read = true;
  if (inc.deletedAt && !ex.deletedAt) { set.deletedAt = new Date(inc.deletedAt); set.text = ""; }
  if (!Object.keys(set).length) return "same";
  // updatedAt лише через $max: між читанням і записом запис міг змінитись (видалення на цьому ж
  // сервері) — простий $set відкотив би позначку часу назад, і зміна вже не потрапила б у курсор
  const upd = { $set: set };
  if (inc.updatedAt) upd.$max = { updatedAt: new Date(inc.updatedAt) };
  await Model.updateOne({ _id: ex._id }, upd, { timestamps: false });
  if (set.deletedAt && ex.attachment?.fileId) files.removeFile(ex.attachment.fileId);
  return "updated";
}

// Курсор синхронізації: (updatedAt, _id) — щоб однакові позначки часу не губились між пачками
function afterCursor(at, id) {
  if (!at) return {};
  const t = new Date(at);
  return id ? { $or: [{ updatedAt: { $gt: t } }, { updatedAt: t, _id: { $gt: id } }] } : { updatedAt: { $gt: t } };
}

module.exports = { mergeRemote, afterCursor };
