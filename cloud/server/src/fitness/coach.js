// «🧑‍🏫 Порада тренера» за кнопкою: Claude складає нову пораду з динаміки користувача.
// Сервер сам збирає дані (профіль, тести, показники, тренування, «додатково», відмітки, план
// на тиждень) — модель не має інструментів і не може нічого змінити. Результат — лише чернетка:
// зберігає її користувач (PUT /api/fitness/profile).
const Anthropic = require("@anthropic-ai/sdk");
const { FitnessDay, FitnessWorkout, FitnessCheck, FitnessExtra } = require("../models/Fitness");
const P = require("./program");
const S = require("./service");

const MODEL = "claude-opus-5-6";
const DAYS_BACK = 21;

const SYSTEM = `Ти — тренер і нутриціолог-практик, що веде одного підопічного за програмою «Форма».
Пишеш українською, коротко й по-людськи, на «ти».

Підопічний: чоловік, зріст і вага в даних; ліве коліно після часткової менісектомії, невелика
протрузія в попереку, хронічний гастродуоденіт. Тиск на верхній межі норми. Тренується вдома
й на подвір'ї (турнік, гриф 15 кг, гантелі 3 кг), має багато вільного часу.

Твоє завдання — нова «порада тренера»: нотатка вгорі екрана «Сьогодні», яку він бачить щодня
до наступного оновлення. Вона замінює попередню повністю.

Як скласти:
1. Динаміка. Порівняй останні дні з попередніми й зі стартом (вага в середньому за 7 днів, тиск,
   пульс у спокої, кроки, сон, енергія, біль у коліні й попереку, тести, виконання плану й зарядки,
   «додатково зробив»). Назви 1–2 найважливіші зміни з цифрами. Якщо даних мало — скажи, що
   записати, а не вигадуй.
2. Можливості. Орієнтуйся на те, що він реально робить: якщо план виконується легко
   (оцінка «як пройшло» 4–5, без болю) — можна трохи додати; якщо енергія ≤ 2, крепатура > 6,
   біль у коліні > 3, кроки далеко від цілі або пропуски — спрощуй, а не дорікай.
3. Баланс. Тягові (підтягування, вис) відстають від жимових — стеж за співвідношенням, зокрема
   в «додатково зробив». Додаткові підходи — лише легкі, не до відмови, не в день «Верху» й напередодні,
   не перед тестами.
4. Найближчі дні. Подивись план на тиждень і дай конкретику на 1–2 ключові дні (тест, важке
   тренування, свято).
5. Безпека — завжди першою, якщо є стоп-сигнал у даних: тиск ≥ 140/90 зранку → лише ходьба;
   > 150/95 або біль у грудях, запаморочення → без тренування й до лікаря; біль у коліні > 3/10,
   набряк, поперек віддає в ногу → прибрати навантаження на ноги / спину й до лікаря, якщо не минає.
   Діагнозів не став, ліки не радь.
6. Харчування — один пункт, лише якщо дані на це вказують (вода, сон, енергія, вага).

Формат (відповідай лише текстом поради, без вступу й підсумку):
- Перший рядок: «<дата сьогодні у форматі ДД.ММ> — <одне речення про головне>».
- Далі 3–6 пунктів, кожен з нового рядка з «• », по 1–2 речення, конкретні числа й дії.
- Разом не більше 1 200 символів. Без markdown-заголовків, без жирного, без емодзі.
- Не повторюй те, що вже є в плані дня (дози вправ) — порада про те, що змінити або на що зважати.

Побажання користувача (якщо є) — врахуй, але правила безпеки важливіші за побажання.`;

const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length) && !["_id", "__v", "userId", "createdAt", "updatedAt"].includes(k)));
const shift = (date, d) => new Date(Date.parse(date + "T12:00:00Z") + d * 864e5).toISOString().slice(0, 10);

// Дані для поради: компактний JSON (≈ кілька тисяч токенів за 3 тижні).
async function coachContext(userId, date) {
  const from = shift(date, -DAYS_BACK);
  const [profile, sum, days, workouts, extras, checks] = await Promise.all([
    S.getProfile(userId),
    S.summary(userId),
    FitnessDay.find({ userId, date: { $gte: from, $lte: date } }).sort({ date: 1 }).lean(),
    FitnessWorkout.find({ userId, date: { $gte: from, $lte: date } }).sort({ date: 1, createdAt: 1 }).lean(),
    FitnessExtra.find({ userId, date: { $gte: from, $lte: date } }).sort({ date: 1, createdAt: 1 }).lean(),
    FitnessCheck.find({ userId, date: { $gte: from, $lte: date } }).lean(),
  ]);
  const byDate = (list) => list.reduce((m, x) => ((m[x.date] ||= []).push(x), m), {});
  const exBy = byDate(extras), chBy = Object.fromEntries(checks.map((c) => [c.date, c.done || []]));
  // Виконання плану по днях: скільки пунктів плану й зарядки відмічено
  const planDays = [];
  for (let d = from; d <= date; d = shift(d, 1)) {
    const p = P.planFor(d, sum.tests, profile.overrides.find((o) => o.date === d) || null);
    const done = chBy[d] || [];
    const planItems = p.workouts.reduce((n, w) => n + w.items.length, 0);
    const planDone = done.filter((k) => k.startsWith("w:")).length;
    const mDone = done.filter((k) => k.startsWith("m:")).length;
    if (!p.workouts.length && !done.length && !exBy[d]) continue;
    planDays.push({
      date: d, plan: p.workouts.map((w) => w.title).join(" + ") || "—",
      ...(planItems ? { planChecked: `${planDone}/${planItems}` } : {}),
      morningChecked: `${mDone}/${P.DAILY.morningEx.length}`,
      ...(exBy[d] ? { extras: S.extraTotals(exBy[d]).map((t) => `${t.name} ${t.sec ? t.sec + " с" : t.reps} (${t.sets} підх.)`).join(", ") } : {}),
    });
  }
  const ahead = [];
  for (let i = 1; i <= 7; i++) {
    const d = shift(date, i);
    const p = P.planFor(d, sum.tests, profile.overrides.find((o) => o.date === d) || null);
    ahead.push({ date: d, plan: p.workouts.map((w) => w.title).join(" + ") || "—", ...(p.note ? { note: p.note } : {}) });
  }
  const today = await S.planFor(userId, date);
  return {
    today: date,
    phase: P.PHASE,
    heightCm: profile.heightCm, goals: profile.goals, baseline: profile.baseline,
    current: sum.current, progress: sum.progress, tests: sum.tests,
    testHistory: { pullups: sum.series.pullups, pushups: sum.series.pushups, plankSec: sum.series.plankSec, burpeesSec: sum.series.burpeesSec },
    stepsGoalToday: today.daily.stepsGoal, stepsProgramGoal: today.daily.stepsProgramGoal,
    days: days.map(strip),
    workouts: workouts.map((w) => ({ ...strip(w), exercises: w.exercises?.map((e) => `${e.name}: ${e.sets?.join("-") || ""}${e.holdSec?.length ? " утр. " + e.holdSec.join("/") + " с" : ""}${e.weightKg ? " @" + e.weightKg + " кг" : ""}`) })),
    planAdherence: planDays,
    nextWeek: ahead,
    previousCoachNote: profile.coachNote || "",
    previousCoachNoteAt: profile.coachNoteAt || null,
    stopSignals: P.SAFETY,
  };
}

// Простий запобіжник від випадкових повторних натискань: не частіше 10 разів на годину.
const hits = new Map();
function rateOk(userId) {
  const now = Date.now(), list = (hits.get(userId) || []).filter((t) => now - t < 3600e3);
  if (list.length >= 10) return false;
  list.push(now); hits.set(userId, list);
  return true;
}

async function draftCoachNote(userId, date, wish = "") {
  if (!rateOk(String(userId))) { const e = new Error("Забагато спроб — не частіше 10 разів на годину"); e.status = 429; throw e; }
  const ctx = await coachContext(userId, date); // спершу дані: збій у них видно й без ключа (тести)
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) { const e = new Error("ANTHROPIC_API_KEY не налаштовано"); e.status = 503; throw e; }
  const client = new Anthropic.default({ apiKey, timeout: 150e3, maxRetries: 1 });
  const user = `Дані підопічного (JSON):\n${JSON.stringify(ctx)}\n\n` +
    (wish ? `Побажання підопічного до поради: ${wish}\n\n` : "") +
    `Склади нову пораду тренера на ${date.slice(8, 10)}.${date.slice(5, 7)}.`;
  const msg = await client.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    messages: [{ role: "user", content: user }],
  }).finalMessage();
  if (msg.stop_reason === "refusal") { const e = new Error("Модель відмовилась скласти пораду — спробуй інше формулювання побажання"); e.status = 502; throw e; }
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (!text) { const e = new Error("Порожня відповідь моделі"); e.status = 502; throw e; }
  return { text: text.slice(0, 4000), model: msg.model, truncated: msg.stop_reason === "max_tokens" };
}

module.exports = { coachContext, draftCoachNote, SYSTEM, MODEL };
