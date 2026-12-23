const mongoose = require("mongoose");

const chatMessageSchema = new mongoose.Schema({
  senderId:    { type: String, required: true }, // userId or "ai"
  senderEmail: { type: String, required: true },
  recipientId: { type: String, default: null },  // null = загальний чат
  // текст може бути порожнім, якщо є вкладення
  text:        { type: String, default: "", maxlength: 4000 },
  read:        { type: Boolean, default: false },
  // вкладення: сам файл — у теці файлів чату (services/chatFiles.js); з хмари довантажується під час першого перегляду
  attachment:  {
    type: new mongoose.Schema({
      fileId: { type: String, required: true },
      name:   { type: String, required: true },
      size:   { type: Number, required: true },
      mime:   { type: String, required: true },
    }, { _id: false }),
    default: undefined,
  },
  // м'яке видалення: запис лишається, щоб видалення дійшло до хмари синхронізацією
  deletedAt:   { type: Date, default: null },
}, { timestamps: true });

chatMessageSchema.index({ senderId: 1, recipientId: 1 });
chatMessageSchema.index({ recipientId: 1, read: 1 });
chatMessageSchema.index({ updatedAt: 1, _id: 1 }); // курсор синхронізації з хмарою
chatMessageSchema.index({ "attachment.fileId": 1 }, { sparse: true });

module.exports = mongoose.model("ChatMessage", chatMessageSchema);
