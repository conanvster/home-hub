const mongoose = require("mongoose");

const chatMessageSchema = new mongoose.Schema({
  senderId:    { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  senderEmail: { type: String, required: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // null = загальний чат
  // текст може бути порожнім, якщо є вкладення
  text:        { type: String, default: "", maxlength: 4000 },
  read:        { type: Boolean, default: false },
  // вкладення: сам файл — у теці файлів чату (services/chatFiles.js)
  attachment:  {
    type: new mongoose.Schema({
      fileId: { type: String, required: true },
      name:   { type: String, required: true },
      size:   { type: Number, required: true },
      mime:   { type: String, required: true },
    }, { _id: false }),
    default: undefined,
  },
  // м'яке видалення: запис лишається, щоб видалення дійшло до локального сервера синхронізацією
  deletedAt:   { type: Date, default: null },
}, { timestamps: true });

// Індекс для швидкого пошуку діалогу між двома юзерами
chatMessageSchema.index({ senderId: 1, recipientId: 1 });
chatMessageSchema.index({ recipientId: 1, senderId: 1 });
chatMessageSchema.index({ updatedAt: 1, _id: 1 }); // курсор синхронізації з локальним сервером
chatMessageSchema.index({ "attachment.fileId": 1 }, { sparse: true });

module.exports = mongoose.model("ChatMessage", chatMessageSchema);
