// Модуль «💪 Форма»: профіль (цілі, базовий рівень, корекції плану), щоденні показники, журнал тренувань.
// Усі документи прив'язані до userId: дані про здоров'я бачить лише власник.
const mongoose = require("mongoose");
const { Schema } = mongoose;
const uid = { type: Schema.Types.ObjectId, ref: "User", required: true, index: true };
const num = { type: Number, default: null };

const overrideSchema = new Schema({
  date:     { type: String, required: true },   // YYYY-MM-DD
  workouts: [{ type: String }],                 // ключі тренувань (program.WORKOUT_KEYS)
  note:     { type: String, default: "" },
  by:       { type: String, default: "user" },  // user | claude
}, { _id: false });

const profileSchema = new Schema({
  userId:    { ...uid, unique: true },
  heightCm:  { type: Number, default: 186 },
  goals:     { weight: num, pushups: num, pullups: num, waist: num, restingHr: num },
  baseline:  { weight: num, waist: num, chest: num, thigh: num, biceps: num, restingHr: num, pullups: num, pushups: num },
  overrides: [overrideSchema],
  coachNote: { type: String, default: "" },     // коротка порада / корекція на тиждень
  coachNoteAt: { type: Date, default: null },   // коли оновлено
  coachNoteBy: { type: String, default: "" },   // user | claude (агент у чаті) | ai (кнопка «Оновити»)
}, { timestamps: true });

const daySchema = new Schema({
  userId: uid,
  date:   { type: String, required: true },     // YYYY-MM-DD
  // показники
  weight: num, restingHr: num, bpSys: num, bpDia: num,
  waist: num, chest: num, thigh: num, biceps: num,
  steps: num, sleepH: num, waterL: num,
  // самопочуття: knee/back/stomach/doms — біль 0–10 (0 — немає, 10 — дуже сильний); energy 1–5 (1 — виснажений, 5 — повний сил)
  knee: num, kneeSwelling: { type: Boolean, default: null },
  back: num, backRadiates: { type: Boolean, default: null },
  stomach: num, doms: num, energy: num,
  morningDone: { type: Boolean, default: null },
  note: { type: String, default: "" },
}, { timestamps: true });
daySchema.index({ userId: 1, date: 1 }, { unique: true });

const workoutSchema = new Schema({
  userId:  uid,
  date:    { type: String, required: true, index: true },
  type:    { type: String, default: "other" },  // ключ тренування або other / walk
  place:   { type: String, default: "" },       // yard | room | outside
  exercises: [{
    _id: false,
    name:     { type: String, required: true },
    sets:     [{ type: Number }],               // повтори по підходах (8-6-4-4-3)
    weightKg: num,
    holdSec:  [{ type: Number }],               // утримання по підходах
    note:     { type: String, default: "" },
  }],
  durationMin: num, hrAvg: num, hrMax: num,
  // knee/back — біль 0–10 (0 — не болить), doms — крепатура 0–10, feeling — «як пройшло» 1–5 (1 — дуже важко, 5 — легко)
  knee: num, back: num, doms: num, feeling: num,
  test: {
    pullups: num, pushups: num, plankSec: num,
    burpeesSec: num, burpeesHrAvg: num, burpeesHrMax: num, hrAfter1min: num,
  },
  comment: { type: String, default: "" },
}, { timestamps: true });

// Відмітки «зроблено» за день: пункти щоденного мінімуму (m:<id вправи>, steps, measure:<n>)
// і вправи плану (w:<ключ тренування>:<номер>). Один документ на користувача й дату.
const checkSchema = new Schema({
  userId: uid,
  date:   { type: String, required: true },     // YYYY-MM-DD
  done:   [{ type: String }],
}, { timestamps: true });
checkSchema.index({ userId: 1, date: 1 }, { unique: true });

// «Додатково зробив»: один запис — один підхід понад план (ex з program.EXTRAS, reps або sec).
const extraSchema = new Schema({
  userId: uid,
  date:   { type: String, required: true },     // YYYY-MM-DD
  ex:     { type: String, required: true },
  reps:   num,
  sec:    num,
}, { timestamps: true });
extraSchema.index({ userId: 1, date: 1 });

module.exports = {
  FitnessExtra:   mongoose.models.FitnessExtra   || mongoose.model("FitnessExtra", extraSchema),
  FitnessProfile: mongoose.models.FitnessProfile || mongoose.model("FitnessProfile", profileSchema),
  FitnessDay:     mongoose.models.FitnessDay     || mongoose.model("FitnessDay", daySchema),
  FitnessWorkout: mongoose.models.FitnessWorkout || mongoose.model("FitnessWorkout", workoutSchema),
  FitnessCheck:   mongoose.models.FitnessCheck   || mongoose.model("FitnessCheck", checkSchema),
};
