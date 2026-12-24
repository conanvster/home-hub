// /api/fitness — модуль «💪 Форма». Усе лише для автентифікованого користувача й лише його дані.
const router = require("express").Router();
const auth = require("../middleware/auth");
const mongoose = require("mongoose");
const { FitnessDay, FitnessWorkout, FitnessCheck, FitnessExtra } = require("../models/Fitness");
const P = require("../fitness/program");
const S = require("../fitness/service");
const C = require("../fitness/coach");

// Доступ: або JWT користувача (веб/мобільний застосунок), або довірений локальний сервер
// (192.168.1.34), що проксіює /api/fitness від імені свого автентифікованого користувача:
// x-sync-secret (той самий, що й для синхронізації — він і так дає локальному серверу всіх
// користувачів) + x-hub-user-id (хмарний _id). Лише для цього модуля; користувач має існувати.
const crypto = require("crypto");
const User = require("../models/User");

function secretOk(given) {
  const want = process.env.SYNC_SECRET;
  if (!want || typeof given !== "string") return false;
  const a = Buffer.from(given), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

router.use((req, res, next) => {
  if (req.headers["x-sync-secret"] === undefined) return auth(req, res, next);
  if (!secretOk(req.headers["x-sync-secret"])) return res.status(401).json({ error: "Unauthorized" });
  const id = req.headers["x-hub-user-id"];
  if (typeof id !== "string" || !/^[0-9a-f]{24}$/i.test(id)) return res.status(401).json({ error: "x-hub-user-id" });
  User.findById(id).select("email role").lean().then((u) => {
    if (!u) return res.status(401).json({ error: "User not found" });
    req.user = { id: String(u._id), email: u.email, role: u.role, via: "local" };
    next();
  }, (err) => res.status(500).json({ error: err.message }));
});

const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error("[fitness]", err.message);
  res.status(500).json({ error: err.message });
});

// Бібліотека вправ, пульсові зони, стоп-сигнали, корисна інформація, тренування (для журналу й таймера)
router.get("/library", (req, res) => {
  res.json({
    exercises: P.EXERCISES, zones: P.ZONES, safety: P.SAFETY, info: P.INFO, phase: P.PHASE,
    workouts: Object.fromEntries(Object.entries(P.WORKOUTS).map(([k, w]) => [k, { title: w.title, place: w.place, items: w.items.map((i) => i.ex) }])),
  });
});

// План на день: ?date=YYYY-MM-DD (типово — сьогодні за Києвом)
function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
}
router.get("/plan", wrap(async (req, res) => {
  const date = req.query.date === undefined ? today() : req.query.date;
  if (!S.isDate(date)) return res.status(400).json({ error: "date: YYYY-MM-DD" });
  res.json(await S.planFor(req.user.id, date));
}));

// Тиждень / період: короткий розклад для календаря
router.get("/schedule", wrap(async (req, res) => {
  const { from, to } = req.query;
  if (!S.isDate(from) || !S.isDate(to) || to < from) return res.status(400).json({ error: "from/to: YYYY-MM-DD" });
  const profile = await S.getProfile(req.user.id);
  const out = [];
  for (let d = new Date(from + "T12:00:00Z"); out.length < 62; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (date > to) break;
    const p = P.planFor(date, {}, profile.overrides.find((o) => o.date === date) || null);
    out.push({ date, titles: p.workouts.map((w) => w.title), overridden: p.overridden, note: p.note });
  }
  const done = await FitnessWorkout.find({ userId: req.user.id, date: { $gte: from, $lte: to } }).select("date type").lean();
  res.json({ days: out, done });
}));

// Профіль: зріст, цілі, базовий рівень, корекції плану, порада тренера
router.get("/profile", wrap(async (req, res) => res.json(await S.getProfile(req.user.id))));

const KEYS = {
  goals: ["weight", "pushups", "pullups", "waist", "restingHr"],
  baseline: ["weight", "waist", "chest", "thigh", "biceps", "restingHr", "pullups", "pushups"],
};

router.put("/profile", wrap(async (req, res) => {
  const p = await S.getProfile(req.user.id);
  const b = req.body || {};
  const errors = [];
  const num = (v, lo, hi) => (typeof v === "number" && v >= lo && v <= hi ? v : v === null ? null : undefined);
  if ("heightCm" in b) { const v = num(b.heightCm, 100, 250); if (v == null) errors.push("heightCm"); else p.heightCm = v; }
  for (const group of ["goals", "baseline"]) {
    if (!(group in b)) continue;
    if (!b[group] || typeof b[group] !== "object") { errors.push(group); continue; }
    for (const k of KEYS[group]) {
      if (!(k in b[group])) continue;
      const v = num(b[group][k], 0, 1000);
      if (v === undefined) errors.push(`${group}.${k}`); else p[group][k] = v;
    }
  }
  if ("coachNote" in b) {
    if (typeof b.coachNote !== "string") errors.push("coachNote");
    else { p.coachNote = b.coachNote.slice(0, 4000); p.coachNoteAt = new Date(); p.coachNoteBy = b.coachNoteBy === "ai" ? "ai" : "user"; }
  }
  if (errors.length) return res.status(400).json({ error: "Невалідні поля", fields: errors });
  await p.save();
  res.json(p);
}));

// Чернетка нової поради тренера від Claude з динаміки користувача (нічого не зберігає).
// Лише для тих, кому відкрито AI-агента (як чат 🤖 AI). wish — побажання, до 500 символів.
router.post("/coach/draft", wrap(async (req, res) => {
  const u = await User.findById(req.user.id).select("aiAgentAccess").lean();
  if (!u?.aiAgentAccess) return res.status(403).json({ error: "AI не доступний для вашого акаунта" });
  const { date, wish } = req.body || {};
  if (!S.isDate(date)) return res.status(400).json({ error: "date: YYYY-MM-DD" });
  if (wish !== undefined && typeof wish !== "string") return res.status(400).json({ error: "wish" });
  try {
    res.json(await C.draftCoachNote(req.user.id, date, (wish || "").trim().slice(0, 500)));
  } catch (e) {
    console.error("[fitness coach]", e.status || "", e.message);
    res.status(e.status && e.status < 600 ? e.status : 502).json({ error: e.status ? e.message : "Не вдалося скласти пораду: " + e.message });
  }
}));

// Корекція плану на дату (ручна або від Claude). workouts: [] → прибрати корекцію.
router.put("/overrides/:date", wrap(async (req, res) => {
  const { date } = req.params;
  if (!S.isDate(date)) return res.status(400).json({ error: "date" });
  const { workouts, note } = req.body || {};
  if (!Array.isArray(workouts) || !workouts.every((k) => P.WORKOUT_KEYS.includes(k))) {
    return res.status(400).json({ error: "workouts: масив із " + P.WORKOUT_KEYS.join(", ") });
  }
  if (note !== undefined && typeof note !== "string") return res.status(400).json({ error: "note" });
  const p = await S.getProfile(req.user.id);
  p.overrides = p.overrides.filter((o) => o.date !== date);
  if (workouts.length || note) p.overrides.push({ date, workouts, note: (note || "").slice(0, 1000), by: "user" });
  await p.save();
  res.json(await S.planFor(req.user.id, date));
}));

// Щоденні показники й самопочуття
router.get("/days", wrap(async (req, res) => {
  const { from, to } = req.query;
  const filter = { userId: req.user.id };
  if (from !== undefined || to !== undefined) {
    if ((from !== undefined && !S.isDate(from)) || (to !== undefined && !S.isDate(to))) return res.status(400).json({ error: "from/to" });
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  res.json(await FitnessDay.find(filter).sort({ date: -1 }).limit(400).lean());
}));

router.put("/days/:date", wrap(async (req, res) => {
  const { date } = req.params;
  if (!S.isDate(date)) return res.status(400).json({ error: "date" });
  const { set, errors } = S.sanitizeDay(req.body);
  if (errors.length) return res.status(400).json({ error: "Невалідні поля", fields: errors });
  const day = await FitnessDay.findOneAndUpdate(
    { userId: req.user.id, date },
    { $set: set, $setOnInsert: { userId: req.user.id, date } },
    { upsert: true, new: true },
  );
  res.json(day);
}));

// Відмітки «зроблено сьогодні»: пункти щоденного мінімуму й вправи плану (синхронно веб ↔ телефон)
router.get("/checks/:date", wrap(async (req, res) => {
  const { date } = req.params;
  if (!S.isDate(date)) return res.status(400).json({ error: "date" });
  const doc = await FitnessCheck.findOne({ userId: req.user.id, date }).lean();
  res.json({ date, done: doc?.done || [] });
}));

router.put("/checks/:date", wrap(async (req, res) => {
  const { date } = req.params;
  if (!S.isDate(date)) return res.status(400).json({ error: "date" });
  const { key, done } = req.body || {};
  if (typeof key !== "string" || !S.CHECK_KEY_RE.test(key)) return res.status(400).json({ error: "key" });
  if (typeof done !== "boolean") return res.status(400).json({ error: "done: true/false" });
  if (done) {
    const cur = await FitnessCheck.findOne({ userId: req.user.id, date }).select("done").lean();
    if ((cur?.done?.length || 0) >= 200) return res.status(400).json({ error: "Забагато відміток за день" });
  }
  res.json(await S.setCheck(req.user.id, date, key, done));
}));

// «Додатково зробив»: підходи понад план (відтискання, підтягування, планка, вис…)
router.get("/extras/:date", wrap(async (req, res) => {
  if (!S.isDate(req.params.date)) return res.status(400).json({ error: "date" });
  res.json(await S.extrasFor(req.user.id, req.params.date));
}));

router.post("/extras", wrap(async (req, res) => {
  const { e, errors } = S.sanitizeExtra(req.body);
  if (errors.length) return res.status(400).json({ error: "Невалідні поля", fields: errors });
  if (await FitnessExtra.countDocuments({ userId: req.user.id, date: e.date }) >= 200) return res.status(400).json({ error: "Забагато записів за день" });
  await FitnessExtra.create({ ...e, userId: req.user.id });
  res.status(201).json(await S.extrasFor(req.user.id, e.date));
}));

router.delete("/extras/:id", wrap(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "id" });
  const doc = await FitnessExtra.findOneAndDelete({ _id: req.params.id, userId: req.user.id }).lean();
  if (!doc) return res.status(404).json({ error: "Not found" });
  res.json(await S.extrasFor(req.user.id, doc.date));
}));

// Журнал тренувань
router.get("/workouts", wrap(async (req, res) => {
  const { from, to } = req.query;
  const filter = { userId: req.user.id };
  if (from !== undefined || to !== undefined) {
    if ((from !== undefined && !S.isDate(from)) || (to !== undefined && !S.isDate(to))) return res.status(400).json({ error: "from/to" });
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  res.json(await FitnessWorkout.find(filter).sort({ date: -1, createdAt: -1 }).limit(300).lean());
}));

router.post("/workouts", wrap(async (req, res) => {
  const { w, errors } = S.sanitizeWorkout(req.body);
  if (errors.length) return res.status(400).json({ error: "Невалідні поля", fields: errors });
  res.status(201).json(await FitnessWorkout.create({ ...w, userId: req.user.id }));
}));

const validId = (id) => mongoose.Types.ObjectId.isValid(id);

router.put("/workouts/:id", wrap(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "id" });
  const { w, errors } = S.sanitizeWorkout(req.body);
  if (errors.length) return res.status(400).json({ error: "Невалідні поля", fields: errors });
  const doc = await FitnessWorkout.findOneAndUpdate({ _id: req.params.id, userId: req.user.id }, { $set: w }, { new: true });
  if (!doc) return res.status(404).json({ error: "Not found" });
  res.json(doc);
}));

router.delete("/workouts/:id", wrap(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "id" });
  const r = await FitnessWorkout.deleteOne({ _id: req.params.id, userId: req.user.id });
  if (!r.deletedCount) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
}));

// Прогрес до цілей, графіки
router.get("/summary", wrap(async (req, res) => res.json(await S.summary(req.user.id))));

module.exports = router;
