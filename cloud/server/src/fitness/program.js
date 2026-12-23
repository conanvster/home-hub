// Програма тренувань фази 1 «Повернення» (23.12.2026 – 10.01.2027) і бібліотека вправ.
// Джерело: хаб знань, private/inbox/2026-12-22-програма-тренувань-тиждень-0-тижні-1-2-23-12-2026.md
// та …-відновлення-фізичної-форми-вхідні-дані.md. Єдине джерело для веба й мобільного застосунку:
// клієнти отримують усе через /api/fitness/plan і /api/fitness/library.

// ── Бібліотека вправ ─────────────────────────────────────────────────────────
// tags: knee — безпечно для коліна, back — безпечно для попереку, quiet — можна в кімнаті,
//       yard — лише подвір'я. equip — потрібний інвентар.
const EXERCISES = [
  { id: "pullup", name: "Підтягування", equip: ["турнік"], tags: ["knee", "back", "yard"],
    how: "Повний вис внизу, підборіддя над перекладиною, без розгойдування. Робочі підходи — із запасом 2 повтори." },
  { id: "pullup_neg", name: "Негативні підтягування", equip: ["турнік"], tags: ["knee", "back", "yard"],
    how: "Застрибнути у верхню точку, опускатися 5 с до повного вису. Коли кількість підтягувань падає." },
  { id: "pullup_ladder", name: "Підтягування «драбина» 1-2-3", equip: ["турнік"], tags: ["knee", "back", "yard"],
    how: "1 повтор → відпочинок 30–45 с → 2 → відпочинок → 3. Між драбинами 2 хв." },
  { id: "hang", name: "Вис на турніку", equip: ["турнік"], tags: ["knee", "back", "yard"],
    how: "Розслаблений вис, плечі трохи активні. Розвантажує поперек (корисно при протрузії) і тренує хват." },
  { id: "pushup", name: "Відтискання", equip: [], tags: ["knee", "back", "quiet"],
    how: "Тіло пряме, сідниці напружені, груди до кулака над підлогою. Зупинка понад 2 с у тесті = кінець." },
  { id: "pushup_wall", name: "Відтискання від стіни", equip: [], tags: ["knee", "back", "quiet"],
    how: "Розминка: 10 повільних повторів, лікті під 45°." },
  { id: "ytw", name: "Y-T-W лежачи на животі", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "Лежачи на животі, руки літерами Y, T, W, лопатки зводити. Без ваги або 1 кг." },
  { id: "side_plank", name: "Бокова планка", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "З «великої трійки» Макгілла. Лікоть під плечем, тіло в одну лінію, таз не провисає." },
  { id: "plank", name: "Планка на ліктях", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "До першого провисання попереку. Сідниці й прес напружені, погляд у підлогу." },
  { id: "dead_bug", name: "«Мертвий жук»", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "Лежачи на спині, поперек притиснутий. Протилежні рука й нога повільно опускаються, не відриваючи поперек." },
  { id: "bird_dog", name: "«Птах-собака»", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "На четвереньках витягнути протилежні руку й ногу, утримати 5–8 с, спина рівна, таз не повертається." },
  { id: "mcgill_curl", name: "Модифіковане скручування Макгілла", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "Одна нога зігнута, руки під поперек, підняти лише голову й плечі на 10 с. Замість класичного преса." },
  { id: "cat_cow", name: "«Кішка-корова»", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "Повільно, у межах комфорту, без ривків." },
  { id: "glute_bridge", name: "Ягідичний міст", equip: ["килимок"], tags: ["knee", "back", "quiet"],
    how: "Пауза 2 с угорі, поперек не прогинати — рух сідницями. Ускладнення — на одній нозі." },
  { id: "hip_flexor", name: "Розтяжка згиначів стегна", equip: ["килимок"], tags: ["back", "quiet"],
    how: "Випад на коліні (під коліно — килимок), таз уперед, 30 с на ногу." },
  { id: "box_squat", name: "Присідання до стільця", equip: ["стілець"], tags: ["knee", "back", "quiet"],
    how: "3 с униз, торкнутися сідницями й встати. Коліна за носками, не всередину, вага на п'ятах." },
  { id: "reverse_lunge", name: "Випади назад", equip: [], tags: ["quiet"],
    how: "Рука на стіні для балансу, коліно м'яко вниз. Біль у коліні > 3/10 — стоп." },
  { id: "wall_sit", name: "«Стілець» біля стіни", equip: [], tags: ["knee", "back", "quiet"],
    how: "Кут 90° або трохи вище. Ізометрія зміцнює коліно без тертя." },
  { id: "calf_raise", name: "Підйоми на носки", equip: [], tags: ["knee", "back", "quiet"],
    how: "На сходинці, якщо є, повна амплітуда." },
  { id: "db_press", name: "Жим гантелей 3 кг стоячи", equip: ["гантелі 3 кг"], tags: ["knee", "quiet"],
    how: "Сідниці напружені, поперек не прогинати." },
  { id: "grip", name: "Кистьовий експандер", equip: ["експандер"], tags: ["knee", "back", "quiet"],
    how: "3 × 20 кожною рукою. Хват — для підтягувань." },
  { id: "bar_squat", name: "Присідання з грифом 15 кг", equip: ["гриф 15 кг"], tags: ["yard"],
    how: "Гриф на спині, до паралелі, спина рівна. Лише подвір'я (правило сім'ї)." },
  { id: "rdl", name: "Румунська тяга з грифом", equip: ["гриф 15 кг"], tags: ["yard"],
    how: "Рівна спина, гриф ковзає по стегнах до середини гомілки, рух тазом назад. Невелика амплітуда (протрузія)." },
  { id: "step_up", name: "Зашагування на сходинку 20–30 см", equip: [], tags: ["back", "yard"],
    how: "Без поштовху другою ногою, коліно над стопою." },
  { id: "bar_press", name: "Жим грифа стоячи", equip: ["гриф 15 кг"], tags: ["knee", "yard"],
    how: "Сідниці й прес напружені, без прогину в попереку." },
  { id: "march", name: "Марш з високим підніманням колін", equip: [], tags: ["knee", "back", "quiet"],
    how: "Без підскоку — тихо для кімнати." },
  { id: "shadow_box", name: "Бокс з тінню", equip: [], tags: ["knee", "back", "quiet"],
    how: "Легкі ноги, удари від корпусу. В останньому раунді — з гантелями 3 кг. Пульс 120–130." },
  { id: "climber_slow", name: "«Скелелаз» повільний (руки на дивані)", equip: [], tags: ["knee", "back", "quiet"],
    how: "Руки на дивані / стільці — менше навантаження на поперек." },
  { id: "side_step", name: "Кроки вбік з напівприсіданням", equip: [], tags: ["knee", "back", "quiet"],
    how: "По 2 кроки вліво-вправо, коліна м'які." },
  { id: "burpee_step", name: "Бурпі кроком", equip: [], tags: ["knee", "quiet"],
    how: "Присісти, руки на підлогу → крок назад однією, другою в планку → без відтискання → крок уперед → встати. Спина рівна." },
  { id: "jump_rope", name: "Скакалка (низькі підскоки)", equip: ["скакалка"], tags: ["yard"],
    how: "З тижня 2, якщо коліно 0/10 після ніг. Передня частина стопи, взуття з амортизацією, суха рівна поверхня." },
  { id: "walk_z2", name: "Ходьба в Z2", equip: ["Garmin"], tags: ["knee", "back", "yard"],
    how: "Пульс 110–125, можна говорити реченнями. Подвір'я (коло ~80 м) або виноградник (поступово, коліно)." },
];

EXERCISES.push({ id: "joint_circles", name: "Кругові рухи суглобами", equip: [], tags: ["knee", "back", "quiet"],
  how: "Голова — півкола спереду: вухо до плеча → підборіддя до грудей → інше вухо, по 5 (повільно, назад не закидати). Далі великі кола руками вперед і назад, кола тазом (руки на поясі), кола колінами (руки на колінах) — по 10 у кожен бік." });
// Анімація «як робити» для кожної вправи: cloud/web/public/fitness/anim/<id>.gif
// (генерує tools/fitness-anim/make_gifs.py; тест перевіряє, що файл є для кожного id).
for (const e of EXERCISES) e.anim = `/fitness/anim/${e.id}.gif`;
const exById = Object.fromEntries(EXERCISES.map((e) => [e.id, e]));

// ── Інструмент заміру для вправи («⏱» у клієнтах) ────────────────────────────
// kind: hold — зворотний відлік утримання (sec × sets, sides — окремо на кожен бік / ногу);
//       stopwatch — секундомір із колами (ходьба, кардіо, «на максимум» для утримань, бурпі на час);
//       sets — підходи: лічильник повторів + відпочинок між підходами (reps — ціль, якщо відома);
//       ladder — драбина підтягувань (ladders — кількість драбин).
// rest — секунди відпочинку між підходами (з програми або типово).
const HOLD_EX = new Set(["plank", "side_plank", "hang", "wall_sit", "hip_flexor", "mcgill_curl"]);
const TIME_EX = new Set(["walk_z2", "jump_rope", "march", "shadow_box", "burpee_step", "climber_slow", "side_step"]);
const SIDED_EX = new Set(["side_plank", "hip_flexor"]);

// «2–3 хв» → 120, «1,5 хв» → 90, «90 с» → 90, «30–45 с / 2 хв» → 30. Немає числа → null.
function restSec(text) {
  const m = /(\d+(?:[.,]\d+)?)\s*(?:[–-]\s*\d+(?:[.,]\d+)?)?\s*(хв|с)/.exec(String(text || ""));
  if (!m) return null;
  const v = Number(m[1].replace(",", "."));
  return Math.round(m[2] === "хв" ? v * 60 : v);
}

function toolFor(exId, dose = "", rest = "", tests = {}) {
  const d = String(dose || "");
  const sides = SIDED_EX.has(exId) || /на бік|на ногу|кожною рукою|кожною ногою/.test(d);
  const r = restSec(rest);
  if (exId === "pullup_ladder") {
    const m = /(\d+)\s*драбин/.exec(d);
    return { kind: "ladder", ladders: m ? Number(m[1]) : 3, rest: r ?? 40, between: 120 };
  }
  if (TIME_EX.has(exId) && !/^\s*\d+\s*с/.test(d)) return { kind: "stopwatch" };
  if (/максимум/.test(d) && HOLD_EX.has(exId)) return { kind: "stopwatch" };
  if (/максимум/.test(d)) return { kind: "sets", sets: 1, reps: null, rest: r ?? 60, sides: false };
  // утримання: «3 × 45 с», «2 × 20–30 с на бік», «5 × 10 с», «по 30 с на ногу», «40 с у темпі»
  let m = /(\d+)\s*[×x]\s*(\d+)(?:\s*[–-]\s*\d+)?\s*с(?![а-яіїє])/.exec(d);
  if (m) return { kind: "hold", sets: Number(m[1]), sec: Number(m[2]), rest: r ?? 30, sides };
  if (exId === "plank" && /рекорд/.test(d)) {
    const sets = Number((/(\d+)\s*[×x]/.exec(d) || [])[1]) || 3;
    return { kind: "hold", sets, sec: tests.plankSec ? Math.max(10, tests.plankSec - 10) : 30, rest: r ?? 60, sides: false };
  }
  if (!/[×x]/.test(d)) {
    m = /(?:^|\s|по\s)(\d+)\s*с(?![а-яіїє])/.exec(d);
    if (m) return { kind: "hold", sets: 1, sec: Number(m[1]), rest: r ?? 30, sides };
  }
  if (HOLD_EX.has(exId)) return { kind: "hold", sets: 3, sec: 30, rest: r ?? 60, sides };
  // підходи: «5 підходів × 4», «3 × 8 на ногу», «54 разів підходами по 7», «8 повільних повторів», «по 10»
  m = /(\d+)\s*разів підходами по\s*(\d+)/.exec(d);
  if (m) return { kind: "sets", sets: Math.ceil(Number(m[1]) / Number(m[2])), reps: Number(m[2]), rest: r ?? 60, sides: false };
  m = /(\d+)\s*(?:підходів\s*)?[×x]\s*(\d+)/.exec(d);
  if (m) return { kind: "sets", sets: Number(m[1]), reps: Number(m[2]), rest: r ?? 60, sides };
  m = /(\d+)\s*(?:повільних\s*)?(?:повторів|разів)|по\s*(\d+)/.exec(d);
  if (m) return { kind: "sets", sets: 1, reps: Number(m[1] || m[2]), rest: r ?? 30, sides };
  if (TIME_EX.has(exId)) return { kind: "stopwatch" };
  return { kind: "sets", sets: 3, reps: null, rest: r ?? 60, sides };
}
// Типовий інструмент для бібліотеки (без дозування з плану)
for (const e of EXERCISES) e.tool = TIME_EX.has(e.id) ? { kind: "stopwatch" } : toolFor(e.id, "");

// ── Тренування ───────────────────────────────────────────────────────────────
// w1 / w2 — дозування на тиждень 1 і 2. reps: "pull" / "push" / "pushVol" — рахується з тестів (табл. 6.3).
const WARMUP = "Розминка 8 хв: марш на місці 2 хв → кругові рухи суглобами → 10 присідань до стільця → 10 відтискань від стіни → «птах-собака» 5/бік → (верх) вис 2 × 20 с.";
const COOLDOWN = "Заминка 5 хв: ходьба, розтяжка грудей, широчайших, квадрицепса, задньої поверхні стегна (без глибоких нахилів зі скругленою спиною).";

const WORKOUTS = {
  upperA: {
    title: "Верх А — сила", place: "подвір'я (турнік); відтискання можна в кімнаті", minutes: 50,
    items: [
      { ex: "pullup", w1: "5 підходів × {pull}", rest: "2–3 хв", reps: "pull" },
      { ex: "pullup_neg", w1: "{neg}", rest: "1,5 хв", reps: "neg" },
      { ex: "pushup", w1: "5 підходів × {push}; останній — макс − 2", rest: "90 с", reps: "push" },
      { ex: "ytw", w1: "2 × 8 кожної літери", rest: "60 с" },
      { ex: "side_plank", w1: "2 × 20–30 с на бік", rest: "30 с" },
      { ex: "walk_z2", w1: "15–20 хв" },
    ],
  },
  upperB: {
    title: "Верх Б — обсяг", place: "подвір'я (турнік) + кімната", minutes: 45,
    items: [
      { ex: "pullup_ladder", w1: "{ladders}", w2: "{ladders} + 1 драбина (або +1 сходинка)", rest: "30–45 с / 2 хв", reps: "ladder" },
      { ex: "hang", w1: "3 × 30 с", rest: "60 с" },
      { ex: "pushup", w1: "сумарно {pushVol}", rest: "60 с", reps: "pushVol" },
      { ex: "db_press", w1: "3 × 15", rest: "60 с" },
      { ex: "grip", w1: "3 × 20 кожною рукою" },
      { ex: "dead_bug", w1: "3 × 8 на бік", rest: "45 с" },
    ],
  },
  legsA: {
    title: "Ноги А — кімната (тихо)", place: "кімната", minutes: 55,
    items: [
      { ex: "box_squat", w1: "4 × 12", w2: "4 × 15", rest: "90 с" },
      { ex: "glute_bridge", w1: "3 × 15", w2: "на одній нозі 3 × 8", rest: "60 с" },
      { ex: "reverse_lunge", w1: "3 × 8 на ногу", w2: "3 × 10 на ногу", rest: "90 с" },
      { ex: "wall_sit", w1: "3 × 45 с", w2: "3 × 60 с", rest: "60 с" },
      { ex: "calf_raise", w1: "3 × 20", rest: "45 с" },
      { ex: "mcgill_curl", w1: "5 × 10 с" },
      { ex: "side_plank", w1: "3 × 20 с на бік", rest: "30 с" },
      { ex: "bird_dog", w1: "3 × 6 на бік, утримання 8 с", rest: "30 с" },
      { ex: "walk_z2", w1: "30 хв" },
    ],
  },
  legsB: {
    title: "Ноги Б — подвір'я з грифом", place: "подвір'я (сухо, плюс). Мокро / холодно → Ноги А", minutes: 55,
    items: [
      { ex: "bar_squat", w1: "4 × 10", w2: "4 × 12", rest: "2 хв" },
      { ex: "rdl", w1: "3 × 10", w2: "3 × 12", rest: "2 хв" },
      { ex: "step_up", w1: "3 × 10 на ногу", rest: "90 с" },
      { ex: "bar_press", w1: "3 × 10", rest: "90 с" },
      { ex: "plank", w1: "3 × (рекорд − 10 с)", rest: "60 с" },
      { ex: "walk_z2", w1: "20–30 хв (виноградник поступово або подвір'я)" },
    ],
  },
  cardio: {
    title: "Кардіо — кімната (тихо)", place: "кімната", minutes: 45,
    timer: { kind: "intervals", work: 40, rest: 20, perRound: 5, roundRest: 90 },
    note: "40 с роботи / 20 с відпочинку, 5 вправ = раунд (5 хв), між раундами 1–2 хв. Пульс 125–145.",
    items: [
      { ex: "march", w1: "40 с" },
      { ex: "shadow_box", w1: "40 с (в останньому раунді — з гантелями 3 кг)" },
      { ex: "box_squat", w1: "40 с у темпі" },
      { ex: "climber_slow", w1: "40 с" },
      { ex: "side_step", w1: "40 с" },
      { ex: "walk_z2", w1: "20 хв після" },
    ],
  },
  testUpper: {
    title: "Тести верху", place: "подвір'я", minutes: 60, test: "upper",
    note: "Свіжим, у такому порядку. Записати кількість, пульс у кінці, відчуття в ліктях / плечах.",
    items: [
      { ex: "pullup", w1: "1 підхід на максимум → відпочинок 5 хв" },
      { ex: "pushup", w1: "1 підхід на максимум → відпочинок 5 хв" },
      { ex: "plank", w1: "на максимум (до провисання попереку)" },
      { ex: "walk_z2", w1: "30 хв після" },
    ],
  },
  testCardio: {
    title: "Тест кардіо «50 бурпі кроком»", place: "кімната / подвір'я", minutes: 35, test: "cardio",
    note: "Рівний темп, спина рівна. Записати час, пульс середній і максимальний, пульс через 1 хв після. Поперек відгукується → 50 присідань до стільця + 50 випадів назад на час.",
    items: [
      { ex: "burpee_step", w1: "50 на час" },
      { ex: "walk_z2", w1: "20 хв після" },
    ],
  },
  active: {
    title: "Активний відпочинок", place: "надворі", minutes: 50,
    items: [{ ex: "walk_z2", w1: "прогулянка 45–60 хв" }],
  },
  rest: {
    title: "Відпочинок", place: "—", minutes: 0,
    note: "Зарядка, заміри обхватів, підсумок тижня.",
    items: [],
  },
};

// ── Розклад фази 1 ───────────────────────────────────────────────────────────
// week: 0 / 1 / 2 — для вибору w1 / w2. workouts — що робити того дня (може бути кілька блоків).
const SCHEDULE = {
  "2026-12-23": { week: 0, workouts: ["testUpper"], note: "Заміри зранку (вага, тиск, пульс)." },
  "2026-12-24": { week: 0, workouts: ["legsA"], note: "Ноги А, але по 3 підходи замість 4. Свято — одна тарілка." },
  "2026-12-25": { week: 0, workouts: ["active"], note: "Зарядка + прогулянка 45–60 хв." },
  "2026-12-26": { week: 0, workouts: ["testCardio"] },
  "2026-12-27": { week: 0, workouts: ["rest"] },
  "2026-12-28": { week: 1, workouts: ["upperA"] },
  "2026-12-29": { week: 1, workouts: ["legsA"] },
  "2026-12-30": { week: 1, workouts: ["cardio"], note: "3 раунди + ходьба 20 хв.", rounds: 3 },
  "2026-12-31": { week: 1, workouts: ["upperB"], note: "Зранку. Свято — одна тарілка." },
  "2027-01-01": { week: 1, workouts: ["active"] },
  "2027-01-02": { week: 1, workouts: ["legsB"], note: "Мокро / холодно → Ноги А." },
  "2027-01-03": { week: 1, workouts: ["rest"] },
  "2027-01-04": { week: 2, workouts: ["upperA"], note: "+1 повтор у перших 2 підходах підтягувань; +1–2 відтискання в кожному підході." },
  "2027-01-05": { week: 2, workouts: ["legsA"], note: "4 підходи; міст на одній нозі; «стілець» 3 × 60 с." },
  "2027-01-06": { week: 2, workouts: ["cardio"], note: "4 раунди + ходьба 20 хв.", rounds: 4 },
  "2027-01-07": { week: 2, workouts: ["upperB"], note: "Драбин на 1 більше (або +1 сходинка)." },
  "2027-01-08": { week: 2, workouts: ["legsB"], note: "+ ходьба 30 хв. Скакалка дозволена (коліно 0/10) → 6 × 30 с низьких підскоків." },
  "2027-01-09": { week: 2, workouts: ["testUpper", "testCardio"], note: "Контрольні тести: верх, через 15 хв — 50 бурпі." },
  "2027-01-10": { week: 2, workouts: ["rest"], note: "Заміри, підсумок фази 1 → корекція програми на тижні 3–4." },
};

const PHASE = {
  title: "Фаза 1 «Повернення»", from: "2026-12-23", to: "2027-01-10",
  goals: "Без травм і сильної крепатури повернути регулярність, зафіксувати стартові тести, −2–3 кг, харчування без борошняного.",
};

// ── Щоденний мінімум, заміри ─────────────────────────────────────────────────
const DAILY = {
  morning: [
    "«Кішка-корова» — 8 повільних повторів",
    "«Птах-собака» — 2 × 5 на бік, утримання 5 с",
    "Ягідичний міст — 15 разів",
    "Розтяжка згиначів стегна — по 30 с на ногу",
    "Голова півколами — по 5; кругові рухи плечима, тазом, колінами — по 10",
    "Надворі: вис на турніку 2 × 20–30 с",
  ],
  // ті самі пункти — id вправ, щоб показати анімацію (порядок як у morning)
  morningEx: ["cat_cow", "bird_dog", "glute_bridge", "hip_flexor", "joint_circles", "hang"],
  stepsGoal: (week) => (week >= 2 ? 10000 : 8000),
  measure: (dow) => {
    const m = ["Вага щоранку натщесерце"];
    if ([1, 3, 5].includes(dow)) m.push("Тиск і пульс у спокої (сидячи, після 5 хв спокою)");
    if (dow === 0) m.push("Обхвати: талія, груди, стегно, біцепс");
    return m;
  },
};

const ZONES = [
  { name: "Легка", hr: "< 110", use: "розминка, заминка, відпочинок" },
  { name: "Z2 жироспалювальна", hr: "110–125", use: "ходьба, довгі прогулянки" },
  { name: "Робоча", hr: "125–145", use: "кола, інтервали" },
  { name: "Пік", hr: "145–155", use: "не частіше 1–2 разів на тиждень" },
];

const SAFETY = [
  { signal: "Біль у коліні > 3/10, набряк, «заклинювання»", action: "Вправу припинити; наступні ноги — лише «стілець» і міст; 2 дні не минає → лікар" },
  { signal: "Біль у попереку, що віддає в ногу, оніміння", action: "Стоп, без навантаження на спину, до лікаря" },
  { signal: "Тиск зранку > 150/95", action: "Лише ходьба; > 160/100 або головний біль → без тренування, до лікаря" },
  { signal: "Біль у грудях, непропорційна задишка, запаморочення, пульс > 160", action: "Негайно стоп" },
  { signal: "Крепатура > 6/10", action: "Замість тренування — ходьба + зарядка" },
  { signal: "Біль у шлунку", action: "Не тренуватись інтенсивно, легка ходьба" },
];

const INFO = [
  { title: "Харчування (фаза 1)", items: [
    "Без борошняного: хліб, булки, макарони з білого борошна, випічка → крупи, картопля в мундирі, овочі",
    "Дробово, 4–5 разів, без пауз > 4 год удень (гастродуоденіт)",
    "Легка вечеря за 2–3 год до сну: білок + тушковані / варені овочі",
    "Білок у кожному прийомі, орієнтир ~150 г на день",
    "Вода 2–2,5 л + склянка на кожні 30 хв тренування",
    "Обмежити: гостре, смажене, кисле, газоване, каву натщесерце, алкоголь, солодке",
    "Інтенсивне тренування через 1,5–2 год після їди, не натщесерце. Зарядка й ходьба — можна до сніданку",
    "~2 300–2 500 ккал на день; рахувати не обов'язково, якщо дотримуєшся правил",
    "Ібупрофен / диклофенак шкодять шлунку — лише після консультації з лікарем",
  ]},
  { title: "Принципи", items: [
    "Перший тиждень легший, ніж хочеться: закінчувати з відчуттям «міг би ще»",
    "Запас 2 повтори в робочих підходах; до відмови — лише тести",
    "Коліно й поперек важливіші за цифри",
    "Підтягування й відтискання двічі на тиждень (А — сила, Б — обсяг), між ними ≥ 2 дні",
    "Щоденний рух (кроки) спалює більше, ніж здається",
    "Харчування дає 70% результату по вазі",
  ]},
  { title: "Що далі", items: [
    "Скакалка — з тижня 2, якщо коліно 0/10 після ніг; регулярно — після 100 кг",
    "Біг — фаза 2 (після ~100 кг): ходьба 3 хв / легкий біг 1 хв",
    "Вібраплатформа — не використовувати до перевірки протипоказань (протрузія)",
  ]},
];

const DEFAULT_GOALS = { weight: 96, pushups: 50, pullups: 12, waist: 94, restingHr: 70 };
const DEFAULT_BASELINE = { weight: 106, waist: 106, chest: 110, thigh: 67, biceps: 39, restingHr: 80, pullups: 8, pushups: 15 };

// ── Робочі повтори з тестів (табл. 6.3) ──────────────────────────────────────
function pullReps(max) {
  if (!max) return null;
  if (max <= 4) return { reps: 2, neg: "3 × 2" };
  if (max <= 6) return { reps: 3, neg: "3 × 2" };
  if (max <= 8) return { reps: 4, neg: "3 × 1" };
  if (max <= 10) return { reps: 5, neg: "2 × 1" };
  return { reps: 6, neg: "—" };
}
function pushReps(max) {
  if (!max) return null;
  if (max < 15) return 6;
  if (max < 20) return 9;
  if (max < 25) return 11;
  if (max < 30) return 14;
  return 17;
}
function ladders(max) {
  if (!max) return null;
  if (max <= 5) return 2;
  if (max <= 8) return 3;
  return 4;
}

function fill(text, tests) {
  const p = pullReps(tests.pullups);
  const push = pushReps(tests.pushups);
  const lad = ladders(tests.pullups);
  const vol = tests.pushups ? `${tests.pushups * 3} разів підходами по ${Math.max(1, Math.round(tests.pushups * 0.4))}` : null;
  return text
    .replace("{pull}", p ? String(p.reps) : "(за тестом, табл. 6.3)")
    .replace("{neg}", p ? p.neg : "3 × 1–2")
    .replace("{push}", push ? String(push) : "~55% максимуму")
    .replace("{ladders}", lad ? `${lad} драбини` : "2–4 драбини (за тестом)")
    .replace("{pushVol}", vol || "3 × макс підходами по ~40% максимуму");
}

// Тренування з підставленими повторами для тижня й результатів тестів.
function renderWorkout(key, week, tests, rounds) {
  const w = WORKOUTS[key];
  if (!w) return null;
  return {
    key, title: w.title, place: w.place, minutes: w.minutes, note: w.note || "", test: w.test || null,
    timer: w.timer ? { ...w.timer, rounds: rounds || (week >= 2 ? 4 : 3) } : null,
    warmup: key === "rest" || key === "active" ? "" : WARMUP,
    cooldown: key === "rest" || key === "active" ? "" : COOLDOWN,
    items: w.items.map((it) => {
      const ex = exById[it.ex];
      const dose = week >= 2 && it.w2 ? it.w2 : it.w1;
      const filled = fill(dose, tests);
      return { ex: it.ex, name: ex?.name || it.ex, how: ex?.how || "", tags: ex?.tags || [], anim: ex?.anim || null, dose: filled, rest: it.rest || "", tool: toolFor(it.ex, filled, it.rest, tests) };
    }),
  };
}

function dayOfWeek(date) {
  return new Date(date + "T12:00:00Z").getUTCDay();
}

// План на дату. override — запис із профілю користувача (корекція від Claude / вручну).
function planFor(date, tests = {}, override = null) {
  const base = SCHEDULE[date];
  const week = base?.week ?? (date > PHASE.to ? 2 : 0);
  const keys = override?.workouts?.length ? override.workouts : base?.workouts || [];
  const note = [base?.note, override?.note].filter(Boolean).join(" · ");
  return {
    date, week, phase: PHASE.title, startsOn: PHASE.from, endsOn: PHASE.to,
    inPhase: !!base,
    overridden: !!override,
    note,
    workouts: keys.map((k) => renderWorkout(k, week, tests, base?.rounds)).filter(Boolean),
    daily: { morning: DAILY.morning, morningEx: DAILY.morningEx, morningTools: DAILY.morning.map((t, i) => toolFor(DAILY.morningEx[i], t.split(" — ").slice(1).join(" — ") || t, "30 с")), stepsGoal: DAILY.stepsGoal(week), measure: DAILY.measure(dayOfWeek(date)) },
  };
}

// «Додатково зробив»: вправи понад план протягом дня (за бажанням). unit: reps — повтори, sec — секунди.
// hint — орієнтир на один підхід «не до відмови» з останніх тестів (метод частих легких підходів).
const EXTRAS = [
  { ex: "pushup", name: "Відтискання", unit: "reps" },
  { ex: "pullup", name: "Підтягування", unit: "reps" },
  { ex: "plank", name: "Планка", unit: "sec" },
  { ex: "hang", name: "Вис на турніку", unit: "sec" },
  { ex: "side_plank", name: "Бокова планка", unit: "sec" },
  { ex: "dead_bug", name: "«Мертвий жук»", unit: "reps" },
  { ex: "bird_dog", name: "«Птах-собака»", unit: "reps" },
  { ex: "box_squat", name: "Присідання", unit: "reps" },
  { ex: "calf_raise", name: "Підйоми на носки", unit: "reps" },
];
const EXTRA_IDS = EXTRAS.map((e) => e.ex);
function extrasOptions(tests = {}) {
  const half = (v, k, lo) => (typeof v === "number" && v > 0 ? Math.max(lo, Math.round(v * k)) : null);
  const hints = {
    pushup: half(tests.pushups, 0.4, 3) ? `${half(tests.pushups, 0.4, 3)} за раз` : "8–12 за раз",
    pullup: half(tests.pullups, 0.5, 1) ? `${half(tests.pullups, 0.5, 1)} за раз` : "1–2 за раз",
    plank: half(tests.plankSec, 0.5, 15) ? `${half(tests.plankSec, 0.5, 15)} с` : "20–40 с",
    hang: "20–30 с", side_plank: "20 с на бік", dead_bug: "8 на бік", bird_dog: "6 на бік", box_squat: "10–15", calf_raise: "15–20",
  };
  return EXTRAS.map((e) => ({ ...e, hint: hints[e.ex] || "", anim: EXERCISES.find((x) => x.id === e.ex)?.anim || null }));
}

module.exports = {
  EXTRAS, EXTRA_IDS, extrasOptions,
  EXERCISES, WORKOUTS, SCHEDULE, PHASE, ZONES, SAFETY, INFO,
  DEFAULT_GOALS, DEFAULT_BASELINE, planFor, pullReps, pushReps, ladders, toolFor, restSec, DAILY,
  WORKOUT_KEYS: Object.keys(WORKOUTS),
};
