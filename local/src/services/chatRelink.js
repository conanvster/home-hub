// Повідомлення чату посилаються на користувачів за id. Раніше кожна синхронізація з хмарою
// створювала локальних користувачів наново з новими id, і переписка «зникала» (22.12.2026).
// Тепер id локального користувача = його id у хмарі, а ця функція прив'язує вже наявні
// повідомлення назад: відправника — за senderEmail, отримувача — за email, з яким цей id
// колись надсилав повідомлення. Повторний запуск нічого не змінює.
const ChatMessage = require("../models/ChatMessage");
const User = require("../models/User");

async function relinkChat() {
  const users = await User.find({}, { _id: 1, email: 1 }).lean();
  const idByEmail = new Map(users.map((u) => [u.email.toLowerCase(), String(u._id)]));
  const current = new Set(idByEmail.values());

  const msgs = await ChatMessage.find({}, { senderId: 1, senderEmail: 1, recipientId: 1 }).lean();
  // старий id → email: кожен, хто писав, лишив пару (senderId, senderEmail)
  const emailByOldId = new Map();
  for (const m of msgs) if (m.senderId !== "ai") emailByOldId.set(m.senderId, m.senderEmail.toLowerCase());
  const resolve = (id) => {
    if (!id || id === "ai" || current.has(id)) return id;
    return idByEmail.get(emailByOldId.get(id)) || id;
  };

  const ops = [];
  let lost = 0;
  for (const m of msgs) {
    const senderId = m.senderId === "ai" ? "ai" : idByEmail.get(m.senderEmail.toLowerCase()) || m.senderId;
    const recipientId = resolve(m.recipientId);
    if (recipientId && !current.has(recipientId)) lost++;
    if (senderId !== m.senderId || recipientId !== m.recipientId) {
      ops.push({ updateOne: { filter: { _id: m._id }, update: { $set: { senderId, recipientId } } } });
    }
  }
  if (ops.length) await ChatMessage.bulkWrite(ops, { ordered: false });
  if (ops.length || lost) {
    console.log(`[Chat] Перепривʼязано повідомлень: ${ops.length}` +
      (lost ? `; без відомого отримувача: ${lost} (цей id ніколи не писав сам)` : ""));
  }
  return { relinked: ops.length, lost };
}

module.exports = { relinkChat };
