// 💪 Форма — план дня, журнал тренувань, показники й самопочуття, прогрес, вправи, таймер, інформація.
// Дані — /api/fitness (хмара), лише власні.
import { useEffect, useMemo, useRef, useState } from "react";
import AppHeader from "../components/AppHeader";
import { api } from "../services/api";

// ── утиліти ──────────────────────────────────────────────────────────────────
const kyivToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
const shiftDate = (d, days) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + days); return x.toISOString().slice(0, 10); };
const DOW = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const fmtDate = (d) => { const x = new Date(d + "T12:00:00Z"); return `${DOW[x.getUTCDay()]} ${d.slice(8, 10)}.${d.slice(5, 7)}`; };
const parseList = (s) => String(s || "").split(/[-–,/\s]+/).map((x) => Number(x.replace(",", "."))).filter((x) => Number.isFinite(x) && x >= 0);
const numOrNull = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
const TAGS = { knee: "🦵 коліно ок", back: "🧍 поперек ок", quiet: "🤫 кімната", yard: "🌳 подвір'я" };
const TYPE_LABELS = {
  upperA: "Верх А", upperB: "Верх Б", legsA: "Ноги А", legsB: "Ноги Б", cardio: "Кардіо",
  testUpper: "Тести верху", testCardio: "Тест кардіо", active: "Активний відпочинок", walk: "Ходьба", other: "Інше",
};

const inputCls = "bg-gray-700 border border-gray-600 rounded-lg px-2 py-1.5 text-white text-sm outline-none focus:border-blue-500 w-full";
const card = "bg-gray-800 rounded-xl p-4 border border-gray-700";
const btn = "bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition";
const btnGhost = "bg-gray-700 hover:bg-gray-600 text-gray-200 px-3 py-1.5 rounded-lg text-sm transition";

function Field({ label, children, className = "" }) {
  return <label className={`flex flex-col gap-1 ${className}`}><span className="text-gray-400 text-xs">{label}</span>{children}</label>;
}
function Err({ text }) { return text ? <p className="text-red-400 text-sm">{text}</p> : null; }

// Шкали самопочуття з підписами країв (у даних: біль 0–10, де 0 — не болить; енергія 1–5, де 5 — повний сил).
// bad: "high" — що більше, то гірше (біль); "low" — що менше, то гірше (енергія, відчуття).
const SCALES = {
  pain:    { min: 0, max: 10, lo: "0 — не болить", hi: "10 — дуже болить", bad: "high" },
  doms:    { min: 0, max: 10, lo: "0 — немає", hi: "10 — дуже сильна", bad: "high" },
  energy:  { min: 1, max: 5, lo: "1 — виснажений, без сил", hi: "5 — повний енергії", bad: "low" },
  feeling: { min: 1, max: 5, lo: "1 — дуже важко / погано", hi: "5 — легко, «міг би ще»", bad: "low" },
};
function scaleTone(sc, v) {
  const r = (v - sc.min) / (sc.max - sc.min);
  const worse = sc.bad === "high" ? r : 1 - r;
  return worse > 0.6 ? "bg-red-600 text-white" : worse > 0.3 ? "bg-amber-500 text-gray-900" : "bg-green-600 text-white";
}
// Ряд кнопок-значень; повторний дотик до вибраного — очистити.
function Scale({ label, scale, value, onChange }) {
  const sc = SCALES[scale];
  const cur = value === "" || value == null ? null : Number(value);
  const vals = [];
  for (let v = sc.min; v <= sc.max; v++) vals.push(v);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-gray-400 text-xs">{label}{cur != null && <b className="text-white"> · {cur}</b>}</span>
      <div className="flex gap-1" role="radiogroup" aria-label={label}>
        {vals.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={cur === v} onClick={() => onChange(cur === v ? "" : v)}
            className={`flex-1 min-w-0 h-8 rounded text-sm font-semibold transition ${cur === v ? scaleTone(sc, v) : "bg-gray-700 text-gray-300 hover:bg-gray-600"}`}>{v}</button>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-gray-500"><span>{sc.lo}</span><span>{sc.hi}</span></div>
    </div>
  );
}

// ── стоп-сигнали з даних дня ─────────────────────────────────────────────────
function warnings(day) {
  if (!day) return [];
  const w = [];
  if (day.knee > 3 || day.kneeSwelling) w.push("Коліно: біль > 3/10 або набряк — ноги лише «стілець» і міст; 2 дні не минає → лікар.");
  if (day.backRadiates) w.push("Поперек віддає в ногу — стоп навантаженню на спину, до лікаря.");
  if (day.bpSys >= 160 || day.bpDia >= 100) w.push("Тиск ≥ 160/100 — без тренування, до лікаря.");
  else if (day.bpSys > 150 || day.bpDia > 95) w.push("Тиск > 150/95 — сьогодні лише ходьба.");
  if (day.doms > 6) w.push("Крепатура > 6/10 — замість тренування ходьба + зарядка.");
  if (day.stomach > 3) w.push("Шлунок болить — без інтенсиву, легка ходьба.");
  return w;
}

// ── Сьогодні ────────────────────────────────────────────────────────────────
// Групи полів «Показники дня»: раніше 16 полів підряд — тепер 4 смислові блоки.
const METRIC_GROUPS = [
  { key: "morning", title: "🌅 Ранок", hint: "натще, після туалету", fields: [
    ["weight", "Вага, кг", "0.1"], ["bpSys", "Тиск верх."], ["bpDia", "Тиск ниж."], ["restingHr", "Пульс спокою"]],
    checks: [["morningDone", "Ранкова зарядка"]] },
  { key: "feel", title: "🩺 Самопочуття", hint: "біль: 0 — не болить, 10 — дуже болить; енергія: 1 — без сил, 5 — повний енергії", fields: [
    ["energy", "⚡ Енергія", null, "energy"], ["knee", "🦵 Біль у коліні", null, "pain"], ["back", "🧍 Біль у попереку", null, "pain"],
    ["stomach", "Біль у шлунку", null, "pain"], ["doms", "Крепатура (м'язи болять після тренування)", null, "doms"]],
    checks: [["kneeSwelling", "Набряк коліна"], ["backRadiates", "Поперек віддає в ногу"]] },
  { key: "day", title: "👣 День", fields: [["steps", "Кроки"], ["sleepH", "Сон, год", "0.1"], ["waterL", "Вода, л", "0.1"]] },
  { key: "girth", title: "📐 Обхвати", hint: "раз на тиждень, у неділю", collapsible: true, fields: [
    ["waist", "Талія, см", "0.5"], ["chest", "Груди, см", "0.5"], ["thigh", "Стегно, см", "0.5"], ["biceps", "Біцепс, см", "0.5"]] },
];
const isSunday = (d) => new Date(d + "T12:00:00Z").getUTCDay() === 0;

function DayMetrics({ date, day, onSaved }) {
  const empty = { weight: "", bpSys: "", bpDia: "", restingHr: "", steps: "", sleepH: "", waterL: "", waist: "", chest: "", thigh: "", biceps: "",
    knee: "", back: "", stomach: "", doms: "", energy: "", kneeSwelling: false, backRadiates: false, morningDone: false, note: "" };
  const [f, setF] = useState(empty);
  const [msg, setMsg] = useState(null);
  const [girthOpen, setGirthOpen] = useState(false);
  useEffect(() => {
    const x = { ...empty };
    for (const k of Object.keys(empty)) if (day?.[k] != null) x[k] = day[k];
    setF(x);
    setMsg(null);
    // Обхвати розгорнуто в неділю або коли на цю дату вони вже є
    setGirthOpen(isSunday(date) || ["waist", "chest", "thigh", "biceps"].some((k) => day?.[k] != null));
  }, [day, date]); // eslint-disable-line
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  async function save() {
    const body = {};
    for (const [k, v] of Object.entries(f)) body[k] = typeof v === "boolean" || k === "note" ? v : numOrNull(v);
    try { onSaved(await api.fitSaveDay(date, body)); setMsg({ ok: true, text: "✓ Збережено" }); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  const filled = (g) => g.fields.filter(([k]) => f[k] !== "" && f[k] != null).length;
  return (
    <div className={card}>
      <h3 className="text-white text-base font-semibold mb-3">📏 Показники дня</h3>
      <div className="flex flex-col gap-3">
        {METRIC_GROUPS.map((g) => {
          const open = !g.collapsible || girthOpen;
          return (
            <section key={g.key} className="bg-gray-900/40 border border-gray-700/70 rounded-lg p-3">
              <button type="button" disabled={!g.collapsible} onClick={() => setGirthOpen(!girthOpen)}
                className="w-full flex items-baseline gap-2 text-left disabled:cursor-default">
                <span className="text-gray-200 text-sm font-medium whitespace-nowrap flex-shrink-0">{g.title}</span>
                {g.hint && <span className="text-gray-500 text-xs truncate hidden sm:inline">{g.hint}</span>}
                <span className="flex-1" />
                <span className="text-gray-500 text-xs whitespace-nowrap">{filled(g)}/{g.fields.length}</span>
                {g.collapsible && <span className="text-gray-400 text-xs">{open ? "▲" : "▼"}</span>}
              </button>
              {open && (
                <>
                  {g.fields.some((x) => x[3]) ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 mt-2">
                      {g.fields.map(([k, label, , scale]) => <Scale key={k} label={label} scale={scale} value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />)}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 mt-2">
                      {g.fields.map(([k, label, step = "1"]) => (
                        <Field key={k} label={label}><input type="number" step={step || "1"} inputMode="decimal" value={f[k]} onChange={set(k)} className={inputCls} /></Field>
                      ))}
                    </div>
                  )}
                  {g.checks && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-sm text-gray-300">
                      {g.checks.map(([k, label]) => (
                        <label key={k} className="flex items-center gap-2"><input type="checkbox" className="w-4 h-4" checked={!!f[k]} onChange={set(k)} /> {label}</label>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
      <Field label="Нотатка" className="mt-3"><input value={f.note} onChange={set("note")} className={inputCls} /></Field>
      <div className="flex items-center gap-3 mt-3">
        <button onClick={save} className={btn}>Зберегти</button>
        {msg && <span className={`text-sm ${msg.ok ? "text-green-400" : "text-red-400"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}

// Відмітка «зроблено» — окрема кнопка, щоб не плутати з «▶ як робити»
function CheckBtn({ on, onClick, label }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={`${label}: ${on ? "зроблено" : "не зроблено"}`} onClick={onClick}
      className={`w-6 h-6 flex-shrink-0 rounded border-2 flex items-center justify-center text-sm font-bold transition ${on ? "bg-green-600 border-green-500 text-white" : "border-gray-500 text-transparent hover:border-green-500"}`}>✓</button>
  );
}
// Інструмент заміру вправи (з сервера: item.tool) → режим таймера
function toolPreset(tool, title) {
  if (!tool) return null;
  if (tool.kind === "stopwatch") return { mode: "stopwatch", opts: {}, title };
  if (tool.kind === "hold") return { mode: "hold", opts: { hold: tool.sec, sets: tool.sets, rest: tool.rest, sides: tool.sides ? 1 : 0 }, title };
  if (tool.kind === "ladder") return { mode: "ladder", opts: { ladders: tool.ladders, rest: tool.rest, between: tool.between }, title };
  return { mode: "sets", opts: { sets: tool.sets, rest: tool.rest, reps: tool.reps || 0, sides: tool.sides ? 1 : 0 }, title };
}
const ToolBtn = ({ tool, title, onTimer }) => (tool ? (
  <button type="button" className="text-xs bg-gray-700 hover:bg-gray-600 rounded px-1.5 py-0.5 flex-shrink-0" title="Відкрити таймер / секундомір для цієї вправи"
    onClick={() => onTimer(toolPreset(tool, title))}>⏱</button>
) : null);

function PlanWorkout({ w, onLog, onTimer, checks, onCheck }) {
  const [open, setOpen] = useState(null);
  const key = (i) => `w:${w.key}:${i}`;
  const doneN = w.items.filter((_, i) => checks.includes(key(i))).length;
  return (
    <div className={card}>
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <h3 className="text-white font-semibold text-lg">{w.title}</h3>
        {w.minutes > 0 && <span className="text-gray-400 text-sm">~{w.minutes} хв</span>}
        <span className="text-gray-500 text-sm">· {w.place}</span>
        {w.items.length > 0 && <span className={`text-sm ${doneN === w.items.length ? "text-green-400" : "text-gray-400"}`}>{doneN === w.items.length ? "✓ усе зроблено" : `${doneN}/${w.items.length} зроблено`}</span>}
        <div className="flex-1" />
        {w.timer && <button className={btnGhost} onClick={() => onTimer({ mode: "intervals", opts: w.timer, title: w.title })}>⏱ Таймер</button>}
        {w.key !== "rest" && <button className={btn} onClick={() => onLog(w)}>✍️ Записати</button>}
      </div>
      {w.note && <p className="text-amber-300/90 text-sm mb-2">{w.note}</p>}
      {w.warmup && <p className="text-gray-400 text-xs mb-2">{w.warmup}</p>}
      <ol className="flex flex-col gap-1">
        {w.items.map((it, i) => (
          <li key={i} className="border-t border-gray-700/60 pt-1">
            <div className="flex items-start gap-2">
            <CheckBtn on={checks.includes(key(i))} label={it.name} onClick={() => onCheck(key(i), !checks.includes(key(i)))} />
            <button className="flex-1 text-left flex flex-wrap gap-x-3 items-baseline" onClick={() => setOpen(open === i ? null : i)}>
              <span className={`text-sm font-medium ${checks.includes(key(i)) ? "text-gray-400 line-through" : "text-white"}`}>{i + 1}. {it.name}</span>
              <span className="text-blue-300 text-sm">{it.dose}</span>
              {it.anim && open !== i && <span className="text-blue-300/70 text-xs">▶ як робити</span>}
              {it.rest && <span className="text-gray-500 text-xs">відпочинок {it.rest}</span>}
            </button>
            <ToolBtn tool={it.tool} title={`${it.name} — ${it.dose}`} onTimer={onTimer} />
            </div>
            {open === i && (
              <div className="ml-7 mt-1 text-gray-400 text-xs">
                {it.anim && <div className="mb-1"><ExAnim src={it.anim} name={it.name} /></div>}
                {it.how}
                <div className="flex gap-1 mt-1">{it.tags.map((t) => <span key={t} className="bg-gray-700 px-1.5 rounded">{TAGS[t]}</span>)}</div>
              </div>
            )}
          </li>
        ))}
      </ol>
      {w.cooldown && <p className="text-gray-400 text-xs mt-2">{w.cooldown}</p>}
    </div>
  );
}

// «🧑‍🏫 Порада тренера»: за замовчуванням згорнута (видно перший рядок). «✨ Оновити» — Claude
// складає нову пораду з твоєї динаміки (показники, тести, виконання плану, «додатково») за 3 тижні;
// нічого не зберігається, доки не натиснеш «Зберегти».
const fmtDM = (iso) => { const t = iso ? new Date(iso) : null; return t && !Number.isNaN(t.getTime()) ? `${String(t.getDate()).padStart(2, "0")}.${String(t.getMonth() + 1).padStart(2, "0")}` : ""; };
const COACH_BY = { ai: "Claude (кнопка)", claude: "Claude у чаті", user: "вручну" };
function CoachNote({ date, plan, onSaved }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [wish, setWish] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const note = plan.coachNote || "";
  const first = note.split("\n")[0];
  const meta = [plan.coachNoteAt && `оновлено ${fmtDM(plan.coachNoteAt)}`, COACH_BY[plan.coachNoteBy]].filter(Boolean).join(" · ");
  async function make() {
    setBusy(true); setErr(""); setDraft("");
    try { setDraft((await api.fitCoachDraft(date, wish)).text); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setErr("");
    try { onSaved(await api.fitSaveProfile({ coachNote: draft, coachNoteBy: "ai" })); setEdit(false); setDraft(""); setWish(""); setOpen(true); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="bg-blue-900/40 border border-blue-700 rounded-xl p-3 text-blue-100 text-sm">
      <div className="flex items-start gap-2">
        <button type="button" className="flex-1 text-left min-w-0" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="font-semibold">🧑‍🏫 Порада тренера</span>
          {meta && <span className="text-blue-300/70 text-xs"> · {meta}</span>}
          {!open && <span className="block truncate text-blue-100/80">{note ? first : "Поради ще немає — натисни «Оновити»."}</span>}
        </button>
        <button type="button" className="text-xs bg-blue-700 hover:bg-blue-600 rounded px-2 py-1 whitespace-nowrap" onClick={() => { setEdit(!edit); setOpen(true); }}>✨ Оновити</button>
        <button type="button" className="text-blue-300 text-xs px-1" onClick={() => setOpen(!open)} aria-label={open ? "Згорнути пораду" : "Розгорнути пораду"}>{open ? "▲" : "▼"}</button>
      </div>
      {open && note && <div className="whitespace-pre-wrap mt-2">{note}</div>}
      {edit && (
        <div className="mt-3 border-t border-blue-700/60 pt-2 flex flex-col gap-2">
          <p className="text-blue-200/80 text-xs">Claude подивиться твої показники, тести, виконання плану й «додатково зробив» за 3 тижні та план на тиждень і складе нову пораду. Збережеться лише після «Зберегти».</p>
          <textarea className={inputCls + " min-h-[3rem]"} value={wish} onChange={(e) => setWish(e.target.value)} maxLength={500}
            placeholder="Що врахувати (необов'язково): напр. «болить коліно 2/10», «хочу більше на прес», «завтра в гостях»" />
          <div className="flex gap-2 items-center">
            <button className={btn} disabled={busy} onClick={make}>{busy && !draft ? "Складаю… (до хвилини)" : draft ? "Скласти ще раз" : "Скласти пораду"}</button>
            <button className={btnGhost} onClick={() => { setEdit(false); setDraft(""); setErr(""); }}>Скасувати</button>
          </div>
          <Err text={err} />
          {draft && (
            <>
              <textarea className={inputCls + " min-h-[12rem]"} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Чернетка поради" />
              <div><button className={btn} disabled={busy || !draft.trim()} onClick={save}>Зберегти пораду</button> <span className="text-blue-200/70 text-xs">замінить попередню; можна підправити текст</span></div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TodayTab({ library, onLog, onTimer, onEdit, reloadKey }) {
  const [date, setDate] = useState(kyivToday());
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(false);
  const load = () => api.fitPlan(date).then(setPlan).catch((e) => setErr(e.message));
  useEffect(() => { setPlan(null); setErr(""); load(); }, [date, reloadKey]); // eslint-disable-line
  // Відмітка «зроблено»: одразу на екрані, потім на сервері (звідти — на телефон)
  async function check(key, on) {
    const prev = plan;
    setPlan({ ...plan, checks: on ? [...(plan.checks || []), key] : (plan.checks || []).filter((k) => k !== key) });
    try {
      const r = await api.fitSetCheck(date, key, on);
      setPlan((p) => ({ ...p, checks: r.done, ...(r.day ? { day: r.day } : {}) }));
    } catch (e) { setPlan(prev); setErr(e.message); }
  }
  async function delDone(w) {
    if (!window.confirm(`Видалити запис «${TYPE_LABELS[w.type] || w.type}» за ${fmtDate(w.date)}?`)) return;
    try { await api.fitDeleteWorkout(w._id); load(); } catch (e) { setErr(e.message); }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex items-center gap-1.5">
          <button className={btnGhost} onClick={() => setDate(shiftDate(date, -1))} aria-label="Попередній день">←</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={inputCls.replace("w-full", "w-40")} />
          <button className={btnGhost} onClick={() => setDate(shiftDate(date, 1))} aria-label="Наступний день">→</button>
          {date !== kyivToday() && <button className={btnGhost} onClick={() => setDate(kyivToday())}>Сьогодні</button>}
        </div>
        <span className="text-gray-400 text-sm">{fmtDate(date)}{plan ? (date < plan.startsOn ? ` · до старту програми (${plan.startsOn.slice(8)}.${plan.startsOn.slice(5, 7)})` : ` · ${plan.phase}, тиждень ${plan.week}`) : ""}</span>
      </div>
      <Err text={err} />
      {plan && (
        <>
          <CoachNote date={date} plan={plan} onSaved={(p) => setPlan((x) => ({ ...x, coachNote: p.coachNote, coachNoteAt: p.coachNoteAt, coachNoteBy: p.coachNoteBy }))} />
          {warnings(plan.day).map((w) => <div key={w} className="bg-red-900/50 border border-red-700 rounded-xl p-3 text-red-100 text-sm">⛔ {w}</div>)}
          {!plan.inPhase && !plan.overridden && (
            <div className="text-gray-400 text-sm">{date < plan.startsOn
              ? "Програма ще не почалась — сьогодні щоденний мінімум і заміри."
              : "На цю дату програми ще немає — попроси Claude в чаті скласти наступні тижні або вибери тренування вручну."}</div>
          )}
          {plan.note && <div className="text-amber-300 text-sm">📌 {plan.note}{plan.overridden && " (скориговано)"}</div>}
          {plan.workouts.map((w, i) => <PlanWorkout key={i} w={w} onLog={(x) => onLog(x, date)} onTimer={onTimer} checks={plan.checks || []} onCheck={check} />)}
          <div>
            {!edit ? <button className="text-gray-400 hover:text-white text-xs underline" onClick={() => setEdit(true)}>Змінити тренування дня</button> : (
              <OverrideEditor date={date} library={library} plan={plan} onDone={(p) => { setEdit(false); if (p) setPlan(p); }} />
            )}
          </div>
          <DailyMinimum plan={plan} onCheck={check} onTimer={onTimer} />
          {plan.extras && <ExtrasBlock date={date} extras={plan.extras} onChange={(x) => setPlan((p) => ({ ...p, extras: { ...p.extras, ...x } }))} />}
          <DayMetrics date={date} day={plan.day} onSaved={(d) => setPlan({ ...plan, day: d })} />
          {plan.done.length > 0 && (
            <div className={card}>
              <h3 className="text-white text-base font-semibold mb-2">✅ Виконано</h3>
              {plan.done.map((w) => <WorkoutLine key={w._id} w={w} onEdit={onEdit} onDelete={delDone} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// «Додатково зробив»: підходи понад план протягом дня — вибрав вправу, вписав скільки, «Додати».
const fmtExtra = (x) => (x.sec != null ? `${x.sec} с` : `${x.reps}`);
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "");
function ExtrasBlock({ date, extras, onChange }) {
  const opts = extras.options || [];
  const [ex, setEx] = useState(opts[0]?.ex || "");
  const [val, setVal] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const opt = opts.find((o) => o.ex === ex) || opts[0];
  async function add(e) {
    e.preventDefault();
    const v = Number(String(val).replace(",", "."));
    if (!opt || !(v > 0)) { setErr(opt?.unit === "sec" ? "Скільки секунд?" : "Скільки разів?"); return; }
    setBusy(true); setErr("");
    try { onChange(await api.fitAddExtra({ date, ex: opt.ex, [opt.unit === "sec" ? "sec" : "reps"]: v })); setVal(""); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  async function del(x) {
    try { onChange(await api.fitDeleteExtra(x._id)); } catch (e2) { setErr(e2.message); }
  }
  return (
    <div className={card}>
      <h3 className="text-white text-base font-semibold">➕ Додатково зробив <span className="text-gray-400 text-xs font-normal">за бажанням, понад план</span></h3>
      {extras.totals?.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {extras.totals.map((t) => (
            <span key={t.ex} className="bg-green-900/40 border border-green-800 text-green-200 rounded-full px-2 py-0.5 text-xs">
              {t.name}: {t.sec ? `${t.sec} с` : `${t.reps}`} · {t.sets} підх.
            </span>
          ))}
        </div>
      )}
      <form onSubmit={add} className="flex flex-wrap items-end gap-2 mt-2">
        <Field label="Вправа" className="min-w-[11rem] flex-1">
          <select className={inputCls} value={opt?.ex || ""} onChange={(e) => setEx(e.target.value)}>
            {opts.map((o) => <option key={o.ex} value={o.ex}>{o.name}</option>)}
          </select>
        </Field>
        <Field label={opt?.unit === "sec" ? "Секунд" : "Разів"} className="w-24">
          <input className={inputCls} inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value)} placeholder={opt?.unit === "sec" ? "30" : "10"} />
        </Field>
        <button className={btn} disabled={busy}>Додати</button>
      </form>
      {opt?.hint && <p className="text-gray-400 text-xs mt-1">Орієнтир на раз: {opt.hint}, не до відмови. Видих на зусиллі, без затримки дихання.</p>}
      <Err text={err} />
      {extras.items?.length > 0 && (
        <ul className="mt-2 flex flex-col">
          {[...extras.items].reverse().map((x) => (
            <li key={x._id} className="flex items-center gap-2 border-t border-gray-700/60 py-1 text-sm">
              <span className="text-gray-500 text-xs w-11">{fmtTime(x.at)}</span>
              <span className="text-gray-200 flex-1">{x.name}</span>
              <span className="text-blue-300">{fmtExtra(x)}</span>
              <button type="button" className="text-gray-500 hover:text-red-400 px-1" aria-label={`Видалити: ${x.name} ${fmtExtra(x)}`} onClick={() => del(x)}>✕</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Щоденний мінімум: згорнуто, коли зарядку вже відмічено, — щоб не займав екран.
// Анімація «як робити» (GIF з фігуркою; /fitness/anim/<id>.gif)
function ExAnim({ src, name }) {
  if (!src) return null;
  return <img src={src} alt={`Як робити: ${name}`} loading="lazy" width={320} height={240}
    className="rounded-lg border border-gray-700 bg-gray-900 w-full max-w-[320px] h-auto" />;
}

// Пункти щоденного мінімуму з відмітками: зарядка (m:<id>), кроки, заміри (measure:<n>).
function dailyItems(plan) {
  const d = plan.daily;
  return [
    ...d.morning.map((m, i) => ({ key: d.morningEx?.[i] ? `m:${d.morningEx[i]}` : `measure:${50 + i}`, text: m, ex: d.morningEx?.[i], tool: d.morningTools?.[i] })),
    { key: "steps", text: `👣 Кроки ≥ ${d.stepsGoal.toLocaleString("uk-UA")}` },
    ...d.measure.map((m, i) => ({ key: `measure:${i}`, text: `📋 ${m}` })),
  ];
}

function DailyMinimum({ plan, onCheck, onTimer }) {
  const items = dailyItems(plan);
  const checks = plan.checks || [];
  const steps = plan.day?.steps;
  const stepsOk = steps != null && steps >= plan.daily.stepsGoal;
  const isDone = (it) => checks.includes(it.key) || (it.key === "steps" && stepsOk);
  const doneN = items.filter(isDone).length;
  const all = doneN === items.length;
  const [open, setOpen] = useState(!all);
  const [show, setShow] = useState(null);
  useEffect(() => { if (all) setOpen(false); }, [all]);
  const morningN = items.filter((it) => it.key.startsWith("m:")).length;
  const morningDone = items.filter((it) => it.key.startsWith("m:") && isDone(it)).length;
  return (
    <div className={card}>
      <button type="button" className="w-full flex items-center gap-2 text-left" onClick={() => setOpen(!open)}>
        <h3 className="text-white text-base font-semibold">☀️ Щоденний мінімум</h3>
        <span className={`text-xs whitespace-nowrap ${all ? "text-green-400" : "text-gray-400"}`}>{all ? "✓ усе зроблено" : `${doneN}/${items.length} зроблено`}</span>
        {plan.day?.morningDone && <span className="text-green-400 text-xs whitespace-nowrap">✓ зарядка</span>}
        {steps != null && <span className={`text-xs whitespace-nowrap ${stepsOk ? "text-green-400" : "text-amber-300"}`}>👣 {steps.toLocaleString("uk-UA")}</span>}
        <span className="flex-1" />
        <span className="text-gray-400 text-xs">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-1">
          <div className="text-gray-400 text-xs">Зарядка {morningDone}/{morningN} — відміть усе, і «Ранкова зарядка» в показниках дня поставиться сама.</div>
          {items.map((it) => (
            <div key={it.key}>
              <div className="flex items-start gap-2">
                <CheckBtn on={isDone(it)} label={it.text} onClick={() => onCheck(it.key, !checks.includes(it.key))} />
                {it.ex ? (
                  <button type="button" className={`flex-1 text-left text-sm hover:text-white ${isDone(it) ? "text-gray-500 line-through" : "text-gray-300"}`} onClick={() => setShow(show === it.ex ? null : it.ex)}>
                    {it.text} <span className="text-blue-300 text-xs whitespace-nowrap no-underline">{show === it.ex ? "▲ сховати" : "▶ як робити"}</span>
                  </button>
                ) : (
                  <span className={`flex-1 text-sm ${isDone(it) ? "text-gray-500 line-through" : "text-gray-300"}`}>
                    {it.text}{it.key === "steps" && steps != null && <span className={stepsOk ? " text-green-400" : " text-amber-300"}> · є {steps.toLocaleString("uk-UA")}</span>}{it.key === "steps" && plan.daily.stepsNote && <span className="block text-xs text-gray-400">{plan.daily.stepsNote}</span>}
                  </span>
                )}
                <ToolBtn tool={it.tool} title={it.text} onTimer={onTimer} />
              </div>
              {it.ex && show === it.ex && <div className="my-2 ml-8"><ExAnim src={`/fitness/anim/${it.ex}.gif`} name={it.text} /></div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OverrideEditor({ date, library, plan, onDone }) {
  const [keys, setKeys] = useState(plan.workouts.map((w) => w.key));
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const toggle = (k) => setKeys(keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k]);
  async function save(reset) {
    try { onDone(await api.fitSetOverride(date, reset ? [] : keys, reset ? "" : note)); } catch (e) { setErr(e.message); }
  }
  return (
    <div className={card + " mt-2"}>
      <div className="flex flex-wrap gap-2">
        {Object.entries(library.workouts).map(([k, w]) => (
          <button key={k} onClick={() => toggle(k)} className={`px-2 py-1 rounded text-sm ${keys.includes(k) ? "bg-blue-600 text-white" : "bg-gray-700 text-gray-300"}`}>{w.title}</button>
        ))}
      </div>
      <Field label="Причина" className="mt-2"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="напр. мокро — Ноги А в кімнаті" /></Field>
      <div className="flex gap-2 mt-2">
        <button className={btn} onClick={() => save(false)}>Зберегти</button>
        <button className={btnGhost} onClick={() => save(true)}>Як у програмі</button>
        <button className={btnGhost} onClick={() => onDone(null)}>Скасувати</button>
      </div>
      <Err text={err} />
    </div>
  );
}

// ── Журнал ───────────────────────────────────────────────────────────────────
function WorkoutLine({ w, onEdit, onDelete }) {
  return (
    <div className="border-t border-gray-700/60 py-2 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-gray-400">{fmtDate(w.date)}</span>
        <span className="text-white font-medium">{TYPE_LABELS[w.type] || w.type}</span>
        {w.place && <span className="text-gray-500">{w.place}</span>}
        {w.durationMin != null && <span className="text-gray-400">{w.durationMin} хв</span>}
        {(w.hrAvg || w.hrMax) && <span className="text-gray-400">♥ {w.hrAvg ?? "—"}/{w.hrMax ?? "—"}</span>}
        {w.knee != null && <span className="text-gray-400">коліно {w.knee}</span>}
        {w.back != null && <span className="text-gray-400">поперек {w.back}</span>}
        {w.feeling != null && <span className="text-gray-400">як пройшло {w.feeling}/5</span>}
        <div className="flex-1" />
        {onEdit && <button className="text-blue-400 text-xs" onClick={() => onEdit(w)}>редагувати</button>}
        {onDelete && <button className="text-red-400 text-xs" onClick={() => onDelete(w)}>видалити</button>}
      </div>
      {w.test && Object.values(w.test).some((v) => v != null) && (
        <div className="text-amber-300 text-xs mt-0.5">
          Тест: {[w.test.pullups != null && `підтягування ${w.test.pullups}`, w.test.pushups != null && `відтискання ${w.test.pushups}`,
            w.test.plankSec != null && `планка ${w.test.plankSec} с`, w.test.burpeesSec != null && `50 бурпі ${Math.floor(w.test.burpeesSec / 60)}:${String(w.test.burpeesSec % 60).padStart(2, "0")}`,
            w.test.burpeesHrMax != null && `пульс ${w.test.burpeesHrAvg ?? "—"}/${w.test.burpeesHrMax}`, w.test.hrAfter1min != null && `через 1 хв ${w.test.hrAfter1min}`].filter(Boolean).join(" · ")}
        </div>
      )}
      {w.exercises?.length > 0 && (
        <div className="text-gray-400 text-xs mt-0.5">
          {w.exercises.map((e) => `${e.name}${e.sets?.length ? " " + e.sets.join("-") : ""}${e.holdSec?.length ? " (" + e.holdSec.join("/") + " с)" : ""}${e.weightKg ? " @" + e.weightKg + " кг" : ""}`).join(" · ")}
        </div>
      )}
      {w.comment && <div className="text-gray-500 text-xs mt-0.5 italic">{w.comment}</div>}
    </div>
  );
}

function WorkoutForm({ initial, library, onClose, onSaved }) {
  const [f, setF] = useState(() => ({
    date: initial.date, type: initial.type || "other", place: initial.place || "",
    exercises: (initial.exercises || []).map((e) => ({ name: e.name, hint: e.hint || "", sets: (e.sets || []).join("-"), holdSec: (e.holdSec || []).join("/"), weightKg: e.weightKg ?? "", note: e.note || "" })),
    durationMin: initial.durationMin ?? "", hrAvg: initial.hrAvg ?? "", hrMax: initial.hrMax ?? "",
    knee: initial.knee ?? "", back: initial.back ?? "", doms: initial.doms ?? "", feeling: initial.feeling ?? "",
    comment: initial.comment || "",
    test: { pullups: "", pushups: "", plankSec: "", burpeesSec: "", burpeesHrAvg: "", burpeesHrMax: "", hrAfter1min: "", ...(initial.test || {}) },
  }));
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setEx = (i, k, v) => setF({ ...f, exercises: f.exercises.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const setT = (k) => (e) => setF({ ...f, test: { ...f.test, [k]: e.target.value } });
  const isTest = f.type === "testUpper" || f.type === "testCardio";

  const busy = useRef(false);
  async function save() {
    if (busy.current) return; // подвійний клік не створює двох записів
    busy.current = true; setSaving(true); setErr("");
    try {
      // Попередження про дубль: такий самий тип тренування за цю дату вже є в журналі
      if (!initial._id && f.type !== "other") {
        const same = (await api.fitWorkouts(f.date, f.date)).filter((x) => x.type === f.type);
        if (same.length && !window.confirm(`Уже є запис «${TYPE_LABELS[f.type] || f.type}» за ${fmtDate(f.date)}${same.length > 1 ? ` (${same.length})` : ""}. Додати ще один?`)) return;
      }
      await doSave();
    } catch (e) { setErr(e.message); } finally { busy.current = false; setSaving(false); }
  }
  async function doSave() {
    const body = {
      date: f.date, type: f.type, place: f.place, comment: f.comment,
      exercises: f.exercises.filter((e) => e.name.trim()).map((e) => ({ name: e.name.trim(), sets: parseList(e.sets), holdSec: parseList(e.holdSec), weightKg: numOrNull(e.weightKg), note: e.note })),
    };
    for (const k of ["durationMin", "hrAvg", "hrMax", "knee", "back", "doms", "feeling"]) body[k] = numOrNull(f[k]);
    if (isTest || Object.values(f.test).some((v) => v !== "" && v != null)) {
      body.test = {};
      for (const [k, v] of Object.entries(f.test)) if (v !== "" && v != null) body.test[k] = k === "burpeesSec" && String(v).includes(":") ? String(v).split(":").reduce((a, b) => a * 60 + Number(b), 0) : numOrNull(v);
    }
    const saved = initial._id ? await api.fitUpdateWorkout(initial._id, body) : await api.fitCreateWorkout(body);
    onSaved(saved);
  }

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-start justify-center overflow-y-auto p-3" onClick={onClose}>
      <div className="bg-gray-900 border border-gray-700 rounded-xl p-4 w-full max-w-3xl my-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-white font-semibold text-lg mb-3">{initial._id ? "Редагувати тренування" : "Записати тренування"}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Field label="Дата"><input type="date" value={f.date} onChange={set("date")} className={inputCls} /></Field>
          <Field label="Тип"><select value={f.type} onChange={set("type")} className={inputCls}>{Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Де"><select value={f.place} onChange={set("place")} className={inputCls}><option value="">—</option><option value="подвір'я">подвір'я</option><option value="кімната">кімната</option><option value="надворі">надворі</option></select></Field>
          <Field label="Тривалість, хв"><input type="number" value={f.durationMin} onChange={set("durationMin")} className={inputCls} /></Field>
        </div>

        {isTest && (
          <div className="mt-3 border border-amber-700/60 rounded-lg p-3">
            <div className="text-amber-300 text-sm mb-2">Результати тестів (з них рахуються робочі повтори)</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Field label="Підтягування, макс"><input type="number" value={f.test.pullups ?? ""} onChange={setT("pullups")} className={inputCls} /></Field>
              <Field label="Відтискання, макс"><input type="number" value={f.test.pushups ?? ""} onChange={setT("pushups")} className={inputCls} /></Field>
              <Field label="Планка, с"><input type="number" value={f.test.plankSec ?? ""} onChange={setT("plankSec")} className={inputCls} /></Field>
              <Field label="50 бурпі, с або хв:с"><input value={f.test.burpeesSec ?? ""} onChange={setT("burpeesSec")} className={inputCls} placeholder="4:35" /></Field>
              <Field label="Бурпі: пульс середній"><input type="number" value={f.test.burpeesHrAvg ?? ""} onChange={setT("burpeesHrAvg")} className={inputCls} /></Field>
              <Field label="Бурпі: пульс макс"><input type="number" value={f.test.burpeesHrMax ?? ""} onChange={setT("burpeesHrMax")} className={inputCls} /></Field>
              <Field label="Пульс через 1 хв"><input type="number" value={f.test.hrAfter1min ?? ""} onChange={setT("hrAfter1min")} className={inputCls} /></Field>
            </div>
          </div>
        )}

        <div className="mt-3">
          <div className="text-gray-400 text-xs mb-1">Вправи: повтори по підходах «8-6-4-4-3», утримання «45/45/45» с</div>
          <datalist id="fit-ex">{library.exercises.map((e) => <option key={e.id} value={e.name} />)}</datalist>
          {f.exercises.map((e, i) => (
            <div key={i} className="grid grid-cols-12 gap-1 mb-1">
              <input list="fit-ex" value={e.name} onChange={(ev) => setEx(i, "name", ev.target.value)} placeholder="Вправа" className={inputCls + " col-span-12 sm:col-span-4"} />
              <input value={e.sets} onChange={(ev) => setEx(i, "sets", ev.target.value)} placeholder={e.hint ? `план: ${e.hint}` : "повтори 8-6-4"} title={e.hint || ""} className={inputCls + " col-span-4 sm:col-span-2"} />
              <input value={e.holdSec} onChange={(ev) => setEx(i, "holdSec", ev.target.value)} placeholder="утрим. с" className={inputCls + " col-span-3 sm:col-span-2"} />
              <input value={e.weightKg} onChange={(ev) => setEx(i, "weightKg", ev.target.value)} placeholder="кг" className={inputCls + " col-span-2 sm:col-span-1"} />
              <input value={e.note} onChange={(ev) => setEx(i, "note", ev.target.value)} placeholder="нотатка" className={inputCls + " col-span-2 sm:col-span-2"} />
              <button onClick={() => setF({ ...f, exercises: f.exercises.filter((_, j) => j !== i) })} className="text-red-400 col-span-1">✕</button>
            </div>
          ))}
          <button className={btnGhost + " mt-1"} onClick={() => setF({ ...f, exercises: [...f.exercises, { name: "", sets: "", holdSec: "", weightKg: "", note: "" }] })}>+ вправа</button>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-3 max-w-sm">
          <Field label="Пульс сер."><input type="number" value={f.hrAvg} onChange={set("hrAvg")} className={inputCls} /></Field>
          <Field label="Пульс макс"><input type="number" value={f.hrMax} onChange={set("hrMax")} className={inputCls} /></Field>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 mt-3">
          <Scale label="Як пройшло тренування" scale="feeling" value={f.feeling} onChange={(v) => setF({ ...f, feeling: v })} />
          <Scale label="🦵 Біль у коліні під час / після" scale="pain" value={f.knee} onChange={(v) => setF({ ...f, knee: v })} />
          <Scale label="🧍 Біль у попереку" scale="pain" value={f.back} onChange={(v) => setF({ ...f, back: v })} />
          <Scale label="Крепатура зранку (після попереднього тренування)" scale="doms" value={f.doms} onChange={(v) => setF({ ...f, doms: v })} />
        </div>
        <Field label="Коментар (що було важко / легко)" className="mt-2"><textarea value={f.comment} onChange={set("comment")} rows={2} className={inputCls} /></Field>
        <Err text={err} />
        <div className="flex gap-2 mt-3">
          <button onClick={save} disabled={saving} className={btn}>{saving ? "Збереження..." : "Зберегти"}</button>
          <button onClick={onClose} className={btnGhost}>Скасувати</button>
        </div>
      </div>
    </div>
  );
}

function JournalTab({ onEdit, reloadKey, onChanged }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.fitWorkouts().then(setList).catch((e) => setErr(e.message)); }, [reloadKey]);
  async function del(w) {
    if (!window.confirm(`Видалити запис «${TYPE_LABELS[w.type] || w.type}» за ${fmtDate(w.date)}?`)) return;
    try { await api.fitDeleteWorkout(w._id); onChanged(); } catch (e) { setErr(e.message); }
  }
  return (
    <div className={card}>
      <div className="flex items-center mb-2">
        <h3 className="text-white text-base font-semibold flex-1">📒 Журнал тренувань</h3>
        <button className={btn} onClick={() => onEdit({ date: kyivToday(), type: "other" })}>+ Нове</button>
      </div>
      <Err text={err} />
      {list?.length === 0 && <p className="text-gray-400 text-sm">Ще немає записів.</p>}
      {list?.map((w) => <WorkoutLine key={w._id} w={w} onEdit={onEdit} onDelete={del} />)}
    </div>
  );
}

// ── Прогрес ──────────────────────────────────────────────────────────────────
function LineChart({ title, series, goal, unit = "", color = "#3b82f6", series2, color2 = "#f59e0b" }) {
  const all = [...series, ...(series2 || [])];
  if (!all.length) return (
    <div className={card}><div className="text-white text-sm font-semibold">{title}</div><div className="text-gray-500 text-xs mt-6 mb-6 text-center">ще немає даних</div></div>
  );
  const W = 320, H = 120, pad = 24;
  const dates = [...new Set(all.map((p) => p.date))].sort();
  const vals = all.map((p) => p.v).concat(goal != null ? [goal] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= 1; hi += 1; }
  const x = (d) => (dates.length === 1 ? W / 2 : pad + ((W - 2 * pad) * dates.indexOf(d)) / (dates.length - 1));
  const y = (v) => H - pad + 8 - ((H - pad) * (v - lo)) / (hi - lo);
  const path = (s) => s.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const last = series[series.length - 1];
  return (
    <div className={card}>
      <div className="flex items-baseline gap-2">
        <span className="text-white text-sm font-semibold">{title}</span>
        {last && <span className="text-blue-300 text-sm">{last.v}{unit}</span>}
        {goal != null && <span className="text-gray-500 text-xs">ціль {goal}{unit}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32">
        {goal != null && <line x1={pad} x2={W - pad} y1={y(goal)} y2={y(goal)} stroke="#22c55e" strokeDasharray="4 4" strokeWidth="1" />}
        <path d={path(series)} fill="none" stroke={color} strokeWidth="2" />
        {series.map((p) => <circle key={p.date} cx={x(p.date)} cy={y(p.v)} r="2.5" fill={color}><title>{p.date}: {p.v}{unit}</title></circle>)}
        {series2 && <path d={path(series2)} fill="none" stroke={color2} strokeWidth="2" />}
        <text x={pad} y={H - 2} fill="#6b7280" fontSize="9">{dates[0]?.slice(5)}</text>
        <text x={W - pad} y={H - 2} fill="#6b7280" fontSize="9" textAnchor="end">{dates[dates.length - 1]?.slice(5)}</text>
        <text x="2" y={y(hi) + 3} fill="#6b7280" fontSize="9">{Math.round(hi * 10) / 10}</text>
        <text x="2" y={y(lo) + 3} fill="#6b7280" fontSize="9">{Math.round(lo * 10) / 10}</text>
      </svg>
    </div>
  );
}

function GoalBar({ label, cur, goal, start, p, unit }) {
  return (
    <div className={card}>
      <div className="text-gray-400 text-xs">{label}</div>
      <div className="text-white text-xl font-semibold">{cur ?? "—"}{unit} <span className="text-gray-500 text-sm">→ {goal}{unit}</span></div>
      <div className="h-2 bg-gray-700 rounded mt-2"><div className="h-2 bg-green-500 rounded" style={{ width: `${Math.round((p || 0) * 100)}%` }} /></div>
      <div className="text-gray-500 text-xs mt-1">старт {start ?? "—"}{unit} · {Math.round((p || 0) * 100)}%</div>
    </div>
  );
}

function ProgressTab({ reloadKey }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState("");
  const [editGoals, setEditGoals] = useState(false);
  const load = () => api.fitSummary().then(setS).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [reloadKey]);
  if (err) return <Err text={err} />;
  if (!s) return <p className="text-gray-400">Завантаження...</p>;
  const { goals: g, baseline: b, current: c, tests: t, progress: p, series } = s;
  const charts = [
    ["Вага", { series: series.weight, goal: g.weight, unit: " кг" }],
    ["Талія", { series: series.waist, goal: g.waist, unit: " см" }],
    ["Пульс у спокої", { series: series.restingHr, goal: g.restingHr }],
    ["Тиск (верх. / ниж.)", { series: series.bpSys, series2: series.bpDia }],
    ["Підтягування (тести)", { series: series.pullups, goal: g.pullups }],
    ["Відтискання (тести)", { series: series.pushups, goal: g.pushups }],
    ["Планка (тести), с", { series: series.plankSec }],
    ["50 бурпі, с (менше — краще)", { series: series.burpeesSec }],
    ["Кроки", { series: series.steps }],
    ["Сон, год", { series: series.sleepH }],
    ["Коліно / поперек 0–10", { series: series.knee, series2: series.back }],
  ].map(([title, props]) => ({ title, props, has: (props.series?.length || 0) + (props.series2?.length || 0) > 0 }));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <GoalBar label="Вага (сер. за 7 днів)" cur={c.weight7} goal={g.weight} start={b.weight} p={p.weight} unit=" кг" />
        <GoalBar label="Талія" cur={c.waist} goal={g.waist} start={b.waist} p={p.waist} unit=" см" />
        <GoalBar label="Підтягування (тест)" cur={t.pullups} goal={g.pullups} start={b.pullups} p={p.pullups} unit="" />
        <GoalBar label="Відтискання (тест)" cur={t.pushups} goal={g.pushups} start={b.pushups} p={p.pushups} unit="" />
        <GoalBar label="Пульс у спокої" cur={c.restingHr} goal={g.restingHr} start={b.restingHr} p={p.restingHr} unit="" />
      </div>
      <div className="text-gray-300 text-sm">
        ІМТ <b>{c.bmi ?? "—"}</b> · талія/зріст <b>{c.waistToHeight ?? "—"}</b> (норма &lt; 0,5)
        {c.weightPrev7 != null && c.weight7 != null && <> · за тиждень <b className={c.weight7 <= c.weightPrev7 ? "text-green-400" : "text-amber-300"}>{(c.weight7 - c.weightPrev7 > 0 ? "+" : "") + Math.round((c.weight7 - c.weightPrev7) * 10) / 10} кг</b></>}
        {" · "}тренувань у журналі: {s.workoutsCount}
        {" · "}<button className="text-blue-400 underline" onClick={() => setEditGoals(!editGoals)}>цілі й старт</button>
      </div>
      {editGoals && <GoalsEditor s={s} onSaved={() => { setEditGoals(false); load(); }} />}
      {/* Графіки без даних не малюємо — лише перелік, щоб не займали екран порожніми картками */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {charts.filter((c) => c.has).map((c) => <LineChart key={c.title} {...c.props} title={c.title} />)}
      </div>
      {charts.some((c) => !c.has) && (
        <p className="text-gray-500 text-xs">Ще немає даних: {charts.filter((c) => !c.has).map((c) => c.title).join(" · ")}</p>
      )}
    </div>
  );
}

function GoalsEditor({ s, onSaved }) {
  const [f, setF] = useState({ heightCm: s.heightCm, goals: { ...s.goals }, baseline: { ...s.baseline } });
  const [err, setErr] = useState("");
  const L = { weight: "Вага", pushups: "Відтискання", pullups: "Підтягування", waist: "Талія", restingHr: "Пульс спокою", chest: "Груди", thigh: "Стегно", biceps: "Біцепс" };
  const grp = (g) => Object.keys(f[g]).filter((k) => k in L).map((k) => (
    <Field key={k} label={L[k]}><input type="number" step="0.1" value={f[g][k] ?? ""} onChange={(e) => setF({ ...f, [g]: { ...f[g], [k]: numOrNull(e.target.value) } })} className={inputCls} /></Field>
  ));
  async function save() { try { await api.fitSaveProfile(f); onSaved(); } catch (e) { setErr(e.message); } }
  return (
    <div className={card}>
      <Field label="Зріст, см" className="w-32"><input type="number" value={f.heightCm} onChange={(e) => setF({ ...f, heightCm: Number(e.target.value) })} className={inputCls} /></Field>
      <div className="text-gray-300 text-sm mt-3">Цілі</div>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">{grp("goals")}</div>
      <div className="text-gray-300 text-sm mt-3">Стартова точка</div>
      <div className="grid grid-cols-3 sm:grid-cols-8 gap-2">{grp("baseline")}</div>
      <Err text={err} />
      <button className={btn + " mt-3"} onClick={save}>Зберегти</button>
    </div>
  );
}

// ── Вправи ───────────────────────────────────────────────────────────────────
function LibraryTab({ library, onTimer }) {
  const [tags, setTags] = useState([]);
  const [q, setQ] = useState("");
  const list = library.exercises.filter((e) => tags.every((t) => e.tags.includes(t)) && (!q || e.name.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2 items-center">
        {Object.entries(TAGS).map(([k, v]) => (
          <button key={k} onClick={() => setTags(tags.includes(k) ? tags.filter((x) => x !== k) : [...tags, k])}
            className={`px-2 py-1 rounded text-sm ${tags.includes(k) ? "bg-blue-600 text-white" : "bg-gray-700 text-gray-300"}`}>{v}</button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="пошук" className={inputCls + " w-48"} />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {list.map((e) => (
          <div key={e.id} className={card}>
            {e.anim && <div className="mb-2"><ExAnim src={e.anim} name={e.name} /></div>}
            <div className="flex items-center gap-2"><div className="text-white font-medium flex-1">{e.name}</div><ToolBtn tool={e.tool} title={e.name} onTimer={onTimer} /></div>
            <div className="text-gray-400 text-sm mt-1">{e.how}</div>
            <div className="flex flex-wrap gap-1 mt-2 text-xs">
              {e.tags.map((t) => <span key={t} className="bg-gray-700 px-1.5 rounded text-gray-300">{TAGS[t]}</span>)}
              {e.equip.map((t) => <span key={t} className="bg-gray-900 px-1.5 rounded text-gray-400">🧰 {t}</span>)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Таймер ───────────────────────────────────────────────────────────────────
// Фази: { label, sec } — зворотний відлік; sec = null — чекаємо «Готово» (сходинка драбини, підхід).
function buildPhases(mode, o) {
  const ph = [];
  if (mode === "intervals") {
    for (let r = 1; r <= o.rounds; r++) {
      for (let e = 1; e <= o.perRound; e++) {
        ph.push({ label: `Раунд ${r}/${o.rounds} · вправа ${e}/${o.perRound}`, sec: o.work, work: true });
        if (e < o.perRound) ph.push({ label: "Відпочинок", sec: o.rest });
      }
      if (r < o.rounds) ph.push({ label: "Відпочинок між раундами", sec: o.roundRest });
    }
  } else if (mode === "tabata") {
    for (let r = 1; r <= 8; r++) { ph.push({ label: `Табата ${r}/8`, sec: 20, work: true }); if (r < 8) ph.push({ label: "Відпочинок", sec: 10 }); }
  } else if (mode === "emom") {
    for (let m = 1; m <= o.minutes; m++) ph.push({ label: `EMOM хвилина ${m}/${o.minutes}: ${o.reps} повторів, решта — відпочинок`, sec: 60, work: true });
  } else if (mode === "ladder") {
    const steps = [];
    for (let i = o.from; i <= o.top; i++) steps.push(i);
    if (o.down) for (let i = o.top - 1; i >= o.from; i--) steps.push(i);
    for (let l = 1; l <= o.ladders; l++) {
      steps.forEach((n, i) => {
        ph.push({ label: `Драбина ${l}/${o.ladders}: ${n} повт.`, sec: null, work: true });
        if (i < steps.length - 1) ph.push({ label: "Відпочинок", sec: o.rest });
      });
      if (l < o.ladders) ph.push({ label: "Відпочинок між драбинами", sec: o.between });
    }
  } else if (mode === "hold") {
    // sides = 1 — утримання на кожен бік / ногу: бік 1 → 5 с на зміну → бік 2
    for (let s = 1; s <= o.sets; s++) {
      if (o.sides) {
        ph.push({ label: `Утримання ${s}/${o.sets} · бік 1`, sec: o.hold, work: true });
        ph.push({ label: "Зміна боку", sec: 5 });
        ph.push({ label: `Утримання ${s}/${o.sets} · бік 2`, sec: o.hold, work: true });
      } else ph.push({ label: `Утримання ${s}/${o.sets}`, sec: o.hold, work: true });
      if (s < o.sets) ph.push({ label: "Відпочинок", sec: o.rest });
    }
  } else if (mode === "sets") {
    const goal = o.reps ? ` · ${o.reps} повт.${o.sides ? " на кожен бік" : ""}` : "";
    for (let s = 1; s <= o.sets; s++) { ph.push({ label: `Підхід ${s}/${o.sets}${goal}`, sec: null, work: true }); if (s < o.sets) ph.push({ label: "Відпочинок", sec: o.rest }); }
  } else if (mode === "box") {
    for (let r = 1; r <= o.rounds; r++) { ph.push({ label: `Бокс з тінню ${r}/${o.rounds}`, sec: o.work, work: true }); if (r < o.rounds) ph.push({ label: "Відпочинок", sec: o.rest }); }
  }
  return ph;
}

const TIMER_MODES = {
  intervals: { label: "Кола (40/20)", fields: { work: 40, rest: 20, perRound: 5, rounds: 3, roundRest: 90 } },
  ladder: { label: "Драбина 1→N", fields: { from: 1, top: 3, down: 0, ladders: 3, rest: 40, between: 120 } },
  sets: { label: "Підходи + відпочинок", fields: { sets: 5, rest: 150, reps: 0, sides: 0 } },
  hold: { label: "Ізометрія", fields: { hold: 45, sets: 3, rest: 60, sides: 0 } },
  stopwatch: { label: "Секундомір", fields: {} },
  box: { label: "Раунди боксу", fields: { work: 120, rest: 60, rounds: 3 } },
  tabata: { label: "Табата 20/10 × 8", fields: {} },
  emom: { label: "EMOM", fields: { minutes: 10, reps: 5 } },
};
const FIELD_LABELS = { work: "Робота, с", rest: "Відпочинок, с", perRound: "Вправ у раунді", rounds: "Раундів", roundRest: "Між раундами, с",
  from: "Від", top: "До (N)", down: "Назад до 1 (0/1)", ladders: "Драбин", between: "Між драбинами, с", sets: "Підходів", hold: "Утримання, с", minutes: "Хвилин", reps: "Повторів (ціль, 0 — без)", sides: "На кожен бік (0/1)" };

// Секундомір із колами — ходьба, кардіо, утримання «на максимум», бурпі на час
function Stopwatch() {
  const [run, setRun] = useState(false);
  const [acc, setAcc] = useState(0);      // мс до останньої паузи
  const [since, setSince] = useState(0);  // Date.now() старту поточного відрізку
  const [now, setNow] = useState(Date.now());
  const [laps, setLaps] = useState([]);
  const wake = useRef(null);
  useEffect(() => { if (!run) return; const t = setInterval(() => setNow(Date.now()), 100); return () => clearInterval(t); }, [run]);
  useEffect(() => () => { try { wake.current?.release(); } catch { /* */ } }, []);
  const ms = acc + (run ? now - since : 0);
  const fmt = (x) => { const t = Math.floor(x / 100); const sec = Math.floor(t / 10); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}.${t % 10}`; };
  async function toggle() {
    if (run) { setAcc(ms); setRun(false); try { wake.current?.release(); } catch { /* */ } wake.current = null; }
    else { setSince(Date.now()); setNow(Date.now()); setRun(true); beep(1000, 150); try { wake.current = await navigator.wakeLock?.request("screen"); } catch { /* */ } }
  }
  return (
    <div className="text-center">
      <div className="text-white font-mono font-bold text-7xl my-4">{fmt(ms)}</div>
      <div className="flex justify-center gap-2">
        <button className={btn + " text-lg px-6 py-2"} onClick={toggle}>{run ? "⏸ Пауза" : ms ? "▶ Далі" : "▶ Старт"}</button>
        <button className={btnGhost} disabled={!ms} onClick={() => setLaps([ms, ...laps])}>🏁 Коло</button>
        <button className={btnGhost} disabled={run || !ms} onClick={() => { setAcc(0); setLaps([]); }}>↺ Скинути</button>
      </div>
      {laps.length > 0 && (
        <ol className="text-sm text-gray-300 mt-3 inline-block text-left">
          {[...laps].reverse().map((l, i, arr) => <li key={i}>Коло {i + 1}: <b className="font-mono">{fmt(l - (arr[i - 1] || 0))}</b> <span className="text-gray-500 font-mono">({fmt(l)})</span></li>)}
        </ol>
      )}
    </div>
  );
}

function beep(freq = 880, ms = 150) {
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    o.start(); o.stop(ctx.currentTime + ms / 1000);
  } catch { /* звук недоступний */ }
}

function TimerTab({ preset }) {
  const [mode, setMode] = useState(preset?.mode || "intervals");
  const [opts, setOpts] = useState(() => ({ ...TIMER_MODES[preset?.mode || "intervals"].fields, ...(preset?.opts || {}) }));
  const [phases, setPhases] = useState(null);
  const [idx, setIdx] = useState(0);
  const [left, setLeft] = useState(0);
  const [paused, setPaused] = useState(false);
  const wake = useRef(null);

  useEffect(() => { if (preset) { setMode(preset.mode); setOpts({ ...TIMER_MODES[preset.mode].fields, ...preset.opts }); } }, [preset]);
  const cur = phases?.[idx];

  useEffect(() => {
    if (!cur || paused || cur.sec == null) return;
    if (left <= 0) { next(); return; }
    const t = setTimeout(() => { if (left <= 4 && left > 1) beep(660, 100); setLeft(left - 1); }, 1000);
    return () => clearTimeout(t);
  }, [left, paused, cur]); // eslint-disable-line

  function startPhase(i, list = phases) {
    if (i >= list.length) { beep(1200, 600); setPhases(null); releaseWake(); return; }
    setIdx(i); setLeft(list[i].sec ?? 0);
    beep(list[i].work ? 1000 : 500, 300);
  }
  function next() { startPhase(idx + 1); }
  async function start() {
    const list = buildPhases(mode, opts);
    if (!list.length) return;
    setPhases(list); setPaused(false); startPhase(0, list);
    try { wake.current = await navigator.wakeLock?.request("screen"); } catch { /* не підтримується */ }
  }
  function releaseWake() { try { wake.current?.release(); } catch { /* */ } wake.current = null; }
  function stop() { setPhases(null); releaseWake(); }
  useEffect(() => releaseWake, []);

  const total = useMemo(() => buildPhases(mode, opts).reduce((s, p) => s + (p.sec || 0), 0), [mode, opts]);

  if (phases && cur) {
    return (
      <div className={`rounded-xl p-6 text-center border ${cur.work ? "bg-green-900/40 border-green-700" : "bg-blue-900/30 border-blue-700"}`}>
        {preset?.title && <div className="text-gray-400 text-sm">{preset.title}</div>}
        <div className="text-gray-300 text-lg">{cur.label}</div>
        {cur.sec != null
          ? <div className="text-white font-mono font-bold text-8xl my-6">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</div>
          : <button className="bg-green-600 hover:bg-green-500 text-white text-3xl font-bold rounded-xl px-10 py-8 my-6" onClick={next}>Готово ✓</button>}
        <div className="text-gray-400 text-sm">Далі: {phases[idx + 1]?.label || "кінець"}</div>
        <div className="flex justify-center gap-2 mt-4">
          {cur.sec != null && <button className={btnGhost} onClick={() => setPaused(!paused)}>{paused ? "▶ Продовжити" : "⏸ Пауза"}</button>}
          <button className={btnGhost} onClick={next}>⏭ Пропустити</button>
          <button className="bg-red-700 hover:bg-red-600 text-white px-3 py-1.5 rounded-lg text-sm" onClick={stop}>⏹ Стоп</button>
        </div>
        <div className="text-gray-500 text-xs mt-3">{idx + 1} / {phases.length}</div>
      </div>
    );
  }
  return (
    <div className={card}>
      {preset?.title && <div className="text-white font-semibold mb-2">⏱ {preset.title}</div>}
      <div className="flex flex-wrap gap-2 mb-3">
        {Object.entries(TIMER_MODES).map(([k, m]) => (
          <button key={k} onClick={() => { setMode(k); setOpts({ ...m.fields }); }}
            className={`px-2 py-1 rounded text-sm ${mode === k ? "bg-blue-600 text-white" : "bg-gray-700 text-gray-300"}`}>{m.label}</button>
        ))}
      </div>
      {mode === "stopwatch" ? <Stopwatch /> : (<>
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
        {Object.keys(TIMER_MODES[mode].fields).map((k) => (
          <Field key={k} label={FIELD_LABELS[k]}><input type="number" value={opts[k] ?? ""} onChange={(e) => setOpts({ ...opts, [k]: Number(e.target.value) })} className={inputCls} /></Field>
        ))}
      </div>
      <div className="flex items-center gap-3 mt-4">
        <button className={btn + " text-lg px-6 py-2"} onClick={start}>▶ Старт</button>
        <span className="text-gray-400 text-sm">{total ? `≈ ${Math.round(total / 60)} хв таймерних фаз` : ""}{mode === "ladder" || mode === "sets" ? " + підходи (кнопка «Готово»)" : ""}</span>
      </div>
      <p className="text-gray-500 text-xs mt-2">Сигнал на початку кожної фази й за 3 с до кінця. Екран не гасне, поки йде таймер (якщо браузер підтримує).</p>
      </>)}
    </div>
  );
}

// ── Інфо ─────────────────────────────────────────────────────────────────────
function InfoTab({ library }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div className={card}>
        <h3 className="text-white text-base font-semibold mb-2">❤️ Пульсові зони (макс ≈ 175)</h3>
        <table className="text-sm w-full">
          <tbody>{library.zones.map((z) => <tr key={z.name} className="border-t border-gray-700"><td className="text-white py-1">{z.name}</td><td className="text-blue-300">{z.hr}</td><td className="text-gray-400">{z.use}</td></tr>)}</tbody>
        </table>
        <p className="text-red-300 text-xs mt-2">Пульс понад 160, запаморочення, біль у грудях → стоп.</p>
      </div>
      <div className={card}>
        <h3 className="text-white text-base font-semibold mb-2">⛔ Стоп-сигнали</h3>
        {library.safety.map((s) => <div key={s.signal} className="text-sm border-t border-gray-700 py-1"><div className="text-red-300">{s.signal}</div><div className="text-gray-300">{s.action}</div></div>)}
      </div>
      {library.info.map((b) => (
        <div key={b.title} className={card}>
          <h3 className="text-white text-base font-semibold mb-2">{b.title}</h3>
          <ul className="list-disc ml-5 text-sm text-gray-300">{b.items.map((i) => <li key={i}>{i}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

// ── Сторінка ─────────────────────────────────────────────────────────────────
const TABS = [
  ["today", "📅", "Сьогодні"], ["journal", "📒", "Журнал"], ["progress", "📈", "Прогрес"],
  ["library", "📚", "Вправи"], ["timer", "⏱", "Таймер"], ["info", "ℹ️", "Інфо"],
];

export default function FitnessPage() {
  const [tab, setTab] = useState(() => localStorage.getItem("fitTab") || "today");
  const [library, setLibrary] = useState(null);
  const [err, setErr] = useState("");
  const [form, setForm] = useState(null);
  const [timerPreset, setTimerPreset] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => { api.fitLibrary().then(setLibrary).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { localStorage.setItem("fitTab", tab); }, [tab]);

  // preset: { mode, opts, title } — з картки плану, щоденного мінімуму чи бібліотеки
  function openTimer(p) { if (!p) return; setTimerPreset({ ...p }); setTab("timer"); }

  function logFromPlan(w, date) {
    setForm({
      date, type: w.key, place: /кімнат/.test(w.place) && !/подвір/.test(w.place) ? "кімната" : /подвір/.test(w.place) ? "подвір'я" : "",
      exercises: w.items.filter((i) => i.ex !== "walk_z2").map((i) => ({ name: i.name, hint: i.dose })),
    });
  }

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col">
      <AppHeader activePage="fitness" />
      <main className="max-w-[1400px] mx-auto w-full p-3 sm:p-4 flex flex-col gap-4">
        {/* Вкладки: на телефоні — рівна сітка значків із підписами, на ширших — рядок */}
        <div className="grid grid-cols-6 sm:flex sm:gap-1 border-b border-gray-700">
          {TABS.map(([k, icon, label]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 px-1 sm:px-3 py-1.5 sm:py-2 border-b-2 -mb-px transition ${
                tab === k ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>
              <span className="text-[18px] sm:text-[15px] leading-none">{icon}</span>
              <span className="text-[11px] sm:text-[14px] leading-tight whitespace-nowrap">{label}</span>
            </button>
          ))}
        </div>
        <Err text={err} />
        {library && (
          <>
            {tab === "today" && <TodayTab library={library} reloadKey={reloadKey} onLog={logFromPlan} onEdit={setForm} onTimer={openTimer} />}
            {tab === "journal" && <JournalTab reloadKey={reloadKey} onEdit={setForm} onChanged={() => setReloadKey(reloadKey + 1)} />}
            {tab === "progress" && <ProgressTab reloadKey={reloadKey} />}
            {tab === "library" && <LibraryTab library={library} onTimer={openTimer} />}
            {tab === "timer" && <TimerTab preset={timerPreset} />}
            {tab === "info" && <InfoTab library={library} />}
          </>
        )}
      </main>
      {form && library && (
        <WorkoutForm initial={form} library={library} onClose={() => setForm(null)}
          onSaved={() => { setForm(null); setReloadKey(reloadKey + 1); }} />
      )}
    </div>
  );
}
