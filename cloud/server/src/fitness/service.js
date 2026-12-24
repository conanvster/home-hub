// Спільна логіка модуля «Форма» для REST і AI-агента.
const { FitnessProfile, FitnessDay, FitnessWorkout, FitnessCheck, FitnessExtra } = require("../models/Fitness");
const P = require("./program");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v) => typeof v === "string" && DATE_RE.test(v) && !Number.isNaN(Date.parse(v + "T00:00:00Z"));

// Число в межах або null; рядок/об'єкт/оператор Mongo → null (захист від ін'єкцій).
function n(v, min, max) {
  if (v === null || v === "" || v === undefined) return null;
  const x = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  if (!Number.isFinite(x) || x < min || x > max) return undefined; // undefined = невалідне
  return x;
}
const str = (v, max = 2000) => (typeof v === "string" ? v.slice(0, max) : undefined);
const bool = (v) => (v === null ? null : typeof v === "boolean" ? v : undefined);

const DAY_FIELDS = {
  weight: [40, 250], restingHr: [30, 200], bpSys: [60, 260], bpDia: [30, 160],
  waist: [40, 200], chest: [40, 200], thigh: [20, 120], biceps: [15, 80],
  steps: [0, 100000], sleepH: [0, 24], waterL: [0, 10],
  knee: [0, 10], back: [0, 10], stomach: [0, 10], doms: [0, 10], energy: [1, 5],
};
const DAY_BOOLS = ["kneeSwelling", "backRadiates", "morningDone"];

// Повертає { set, errors } — лише передані поля, з перевіркою типів і меж.
function sanitizeDay(body = {}) {
  const set = {}; const errors = [];
  for (const [k, [lo, hi]] of Object.entries(DAY_FIELDS)) {
    if (!(k in body)) continue;
    const v = n(body[k], lo, hi);
    if (v === undefined) errors.push(k); else set[k] = v;
  }
  for (const k of DAY_BOOLS) {
    if (!(k in body)) continue;
    const v = bool(body[k]);
    if (v === undefined) errors.push(k); else set[k] = v;
  }
  if ("note" in body) { const v = str(body.note); if (v === undefined) errors.push("note"); else set.note = v; }
  return { set, errors };
}

const TEST_FIELDS = { pullups: [0, 100], pushups: [0, 300], plankSec: [0, 3600], burpeesSec: [0, 7200], burpeesHrAvg: [30, 230], burpeesHrMax: [30, 230], hrAfter1min: [30, 230] };

function sanitizeWorkout(body = {}) {
  const errors = []; const w = {};
  if (!isDate(body.date)) errors.push("date"); else w.date = body.date;
  const type = str(body.type, 40);
  w.type = type || "other";
  const place = str(body.place, 40); if (place !== undefined) w.place = place;
  const comment = str(body.comment); if (comment !== undefined) w.comment = comment;
  for (const [k, lo, hi] of [["durationMin", 0, 600], ["hrAvg", 30, 230], ["hrMax", 30, 230], ["knee", 0, 10], ["back", 0, 10], ["doms", 0, 10], ["feeling", 1, 5]]) {
    if (!(k in body)) continue;
    const v = n(body[k], lo, hi); if (v === undefined) errors.push(k); else w[k] = v;
  }
  if (body.exercises !== undefined) {
    if (!Array.isArray(body.exercises) || body.exercises.length > 50) errors.push("exercises");
    else {
      w.exercises = [];
      body.exercises.forEach((e, i) => {
        const name = str(e?.name, 120);
        if (!name) { errors.push(`exercises[${i}].name`); return; }
        const arr = (a, hi) => (Array.isArray(a) ? a.slice(0, 30).map((x) => n(x, 0, hi)).filter((x) => typeof x === "number") : []);
        const weightKg = n(e.weightKg, 0, 500);
        w.exercises.push({ name, sets: arr(e.sets, 1000), holdSec: arr(e.holdSec, 3600), weightKg: weightKg ?? null, note: str(e.note, 500) || "" });
      });
    }
  }
  if (body.test !== undefined && body.test !== null) {
    if (typeof body.test !== "object") errors.push("test");
    else {
      w.test = {};
      for (const [k, [lo, hi]] of Object.entries(TEST_FIELDS)) {
        if (!(k in body.test)) continue;
        const v = n(body.test[k], lo, hi); if (v === undefined) errors.push(`test.${k}`); else w.test[k] = v;
      }
    }
  }
  return { w, errors };
}

async function getProfile(userId) {
  let p = await FitnessProfile.findOne({ userId });
  if (!p) p = await FitnessProfile.create({ userId, goals: P.DEFAULT_GOALS, baseline: P.DEFAULT_BASELINE });
  return p;
}

// Останні результати тестів (кожне поле — з найсвіжішого тренування, де воно є) до дати включно.
async function latestTests(userId, upTo = "9999-12-31") {
  const list = await FitnessWorkout.find({ userId, date: { $lte: upTo }, test: { $ne: null } }).sort({ date: -1, createdAt: -1 }).lean();
  const out = {};
  for (const w of list) for (const [k, v] of Object.entries(w.test || {})) if (out[k] == null && typeof v === "number") out[k] = v, out[k + "Date"] = w.date;
  return out;
}

async function planFor(userId, date) {
  const [profile, tests] = await Promise.all([getProfile(userId), latestTests(userId, date)]);
  const override = profile.overrides.find((o) => o.date === date) || null;
  const plan = P.planFor(date, tests, override);
  const [day, done, checks, extras] = await Promise.all([
    FitnessDay.findOne({ userId, date }).lean(),
    FitnessWorkout.find({ userId, date }).sort({ createdAt: 1 }).lean(),
    FitnessCheck.findOne({ userId, date }).lean(),
    FitnessExtra.find({ userId, date }).sort({ createdAt: 1 }).lean(),
  ]);
  plan.daily = { ...plan.daily, ...(await stepsGoalFor(userId, date, plan.daily.stepsGoal)) };
  return {
    ...plan, tests, coachNote: profile.coachNote, coachNoteAt: profile.coachNoteAt || null, coachNoteBy: profile.coachNoteBy || "", day: day || null, done, checks: checks?.done || [],
    extras: { options: P.extrasOptions(tests), items: extras.map(extraOut), totals: extraTotals(extras) },
  };
}

// ── «Додатково зробив» ───────────────────────────────────────────────────────
const extraOut = (e) => ({ _id: String(e._id), ex: e.ex, name: P.EXTRAS.find((x) => x.ex === e.ex)?.name || e.ex, reps: e.reps ?? null, sec: e.sec ?? null, at: e.createdAt });
// Підсумок за день по вправі: підходи й сума (повторів або секунд)
function extraTotals(list) {
  const out = {};
  for (const e of list) {
    const t = out[e.ex] || (out[e.ex] = { ex: e.ex, name: P.EXTRAS.find((x) => x.ex === e.ex)?.name || e.ex, sets: 0, reps: 0, sec: 0 });
    t.sets += 1; t.reps += e.reps || 0; t.sec += e.sec || 0;
  }
  return Object.values(out);
}
function sanitizeExtra(body = {}) {
  const errors = [];
  if (!isDate(body.date)) errors.push("date");
  const opt = P.EXTRAS.find((x) => x.ex === body.ex);
  if (!opt) errors.push("ex");
  const v = n(opt?.unit === "sec" ? body.sec : body.reps, 1, opt?.unit === "sec" ? 3600 : 500);
  if (opt && (v === undefined || v === null)) errors.push(opt.unit === "sec" ? "sec" : "reps");
  if (errors.length) return { errors };
  return { errors, e: { date: body.date, ex: opt.ex, reps: opt.unit === "reps" ? v : null, sec: opt.unit === "sec" ? v : null } };
}
async function extrasFor(userId, date) {
  const list = await FitnessExtra.find({ userId, date }).sort({ createdAt: 1 }).lean();
  return { date, items: list.map(extraOut), totals: extraTotals(list) };
}

// Ціль кроків росте від реального: середнє за 7 днів до дати + 1 500, не менше 3 000 і не більше
// цілі програми (8 000 / 10 000). Немає записаних кроків — ціль програми. Недосяжна ціль ігнорується,
// тому сходинки: з 700 кроків → 3 000, далі щодня підлаштовується під те, що виходить.
const STEPS_FLOOR = 3000, STEPS_ADD = 1500;
async function stepsGoalFor(userId, date, programGoal) {
  const from = new Date(Date.parse(date + "T12:00:00Z") - 7 * 864e5).toISOString().slice(0, 10);
  const days = await FitnessDay.find({ userId, date: { $gte: from, $lt: date }, steps: { $ne: null } }, { steps: 1 }).lean();
  const vals = days.map((d) => d.steps).filter((v) => typeof v === "number");
  if (!vals.length) return { stepsGoal: programGoal, stepsProgramGoal: programGoal, stepsNote: "" };
  const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  const goal = Math.min(programGoal, Math.max(STEPS_FLOOR, Math.ceil((avg + STEPS_ADD) / 500) * 500));
  const note = goal < programGoal
    ? `Ціль за твоїм темпом: у середньому ${avg.toLocaleString("uk-UA")} за ${vals.length} дн. → ${goal.toLocaleString("uk-UA")} (ціль програми ${programGoal.toLocaleString("uk-UA")}). Найпростіше — 10 хв пішки після кожного прийому їжі.`
    : "";
  return { stepsGoal: goal, stepsProgramGoal: programGoal, stepsNote: note, stepsAvg7: avg };
}

// ── Відмітки «зроблено» ──────────────────────────────────────────────────────
// Ключі: m:<id ранкової вправи>, steps, measure:<n>, w:<ключ тренування>:<номер вправи>.
const CHECK_KEY_RE = /^(m:[a-z0-9_]{1,40}|steps|measure:\d{1,2}|w:[A-Za-z0-9_]{1,40}:\d{1,2})$/;
const MORNING_KEYS = P.DAILY.morningEx.map((id) => `m:${id}`);

// Поставити / зняти відмітку. Коли змінюється пункт зарядки — «Ранкова зарядка» дня
// (morningDone) стає true, щойно відмічено всі її пункти, і false, якщо один зняли.
async function setCheck(userId, date, key, done) {
  const doc = await FitnessCheck.findOneAndUpdate(
    { userId, date },
    { [done ? "$addToSet" : "$pull"]: { done: key }, $setOnInsert: { userId, date } },
    { upsert: true, new: true },
  ).lean();
  let day = null;
  if (key.startsWith("m:")) {
    const all = MORNING_KEYS.every((k) => doc.done.includes(k));
    const cur = await FitnessDay.findOne({ userId, date }).select("morningDone").lean();
    if (all && !cur?.morningDone) {
      day = await FitnessDay.findOneAndUpdate({ userId, date }, { $set: { morningDone: true }, $setOnInsert: { userId, date } }, { upsert: true, new: true }).lean();
    } else if (!all && !done && cur?.morningDone) {
      day = await FitnessDay.findOneAndUpdate({ userId, date }, { $set: { morningDone: false } }, { new: true }).lean();
    }
  }
  return { date, done: doc.done, ...(day ? { day } : {}) };
}

function avg(a) { return a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : null; }

async function summary(userId) {
  const profile = await getProfile(userId);
  const [days, tests, workouts] = await Promise.all([
    FitnessDay.find({ userId }).sort({ date: 1 }).lean(),
    latestTests(userId),
    FitnessWorkout.find({ userId }).sort({ date: 1 }).lean(),
  ]);
  const series = (k) => days.filter((d) => typeof d[k] === "number").map((d) => ({ date: d.date, v: d[k] }));
  const testSeries = (k) => workouts.filter((w) => typeof w.test?.[k] === "number").map((w) => ({ date: w.date, v: w.test[k] }));
  const weight = series("weight");
  const last7 = weight.slice(-7).map((x) => x.v);
  const prev7 = weight.slice(-14, -7).map((x) => x.v);
  const lastOf = (s) => (s.length ? s[s.length - 1].v : null);
  const h = profile.heightCm / 100;
  const curW = avg(last7) ?? profile.baseline.weight;
  const curWaist = lastOf(series("waist")) ?? profile.baseline.waist;
  const goals = profile.goals;
  const prog = (start, cur, goal, down) => {
    if (start == null || cur == null || goal == null || start === goal) return null;
    const p = down ? (start - cur) / (start - goal) : (cur - start) / (goal - start);
    return Math.max(0, Math.min(1, Math.round(p * 100) / 100));
  };
  const b = profile.baseline;
  return {
    heightCm: profile.heightCm, goals, baseline: b, tests, coachNote: profile.coachNote,
    current: {
      weight7: curW, weightPrev7: avg(prev7), waist: curWaist,
      bmi: curW ? Math.round((curW / (h * h)) * 10) / 10 : null,
      waistToHeight: curWaist ? Math.round((curWaist / profile.heightCm) * 100) / 100 : null,
      restingHr: lastOf(series("restingHr")) ?? b.restingHr,
    },
    progress: {
      weight: prog(b.weight, curW, goals.weight, true),
      waist: prog(b.waist, curWaist, goals.waist, true),
      pullups: prog(b.pullups, tests.pullups ?? b.pullups, goals.pullups, false),
      pushups: prog(b.pushups, tests.pushups ?? b.pushups, goals.pushups, false),
      restingHr: prog(b.restingHr, lastOf(series("restingHr")) ?? b.restingHr, goals.restingHr, true),
    },
    series: {
      weight, waist: series("waist"), restingHr: series("restingHr"), bpSys: series("bpSys"), bpDia: series("bpDia"),
      steps: series("steps"), sleepH: series("sleepH"), knee: series("knee"), back: series("back"),
      pullups: testSeries("pullups"), pushups: testSeries("pushups"), plankSec: testSeries("plankSec"), burpeesSec: testSeries("burpeesSec"),
    },
    workoutsCount: workouts.length,
  };
}

module.exports = { sanitizeExtra, extrasFor, extraTotals, CHECK_KEY_RE, setCheck, isDate, sanitizeDay, sanitizeWorkout, getProfile, latestTests, planFor, summary, DAY_FIELDS };
