import { useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { api } from "../services/api";

// «📲 Застосунок» в адмінці локального сайту: APK мобільного застосунку зберігається на сервері .34,
// телефон скачує його з /api/app/download (QR-код або посилання), застосунок сам перевіряє /api/app/latest.

export const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`);
const fmtDate = (d) => (d ? new Date(d).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

function Qr({ text }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [text]);
  return <div className="w-36 h-36 bg-white rounded-lg p-1 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function CopyText({ text, label }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      window.prompt("Скопіюйте вручну:", text);
    }
  }
  return (
    <button onClick={copy} title={`${text}\nНатисніть, щоб скопіювати`} className="font-mono text-gray-300 hover:text-white">
      {done ? "✓ скопійовано" : label}
    </button>
  );
}

function CurrentCard({ rel, url }) {
  if (!rel) {
    return (
      <div className="bg-gray-800 rounded-xl p-5 text-sm text-gray-400">
        Ще немає завантаженої версії. Завантажте APK нижче — після цього телефон зможе скачати його за QR-кодом,
        а застосунок сам запропонує оновлення.
      </div>
    );
  }
  return (
    <div className="bg-gray-800 rounded-xl p-5 flex flex-col sm:flex-row gap-5">
      <div className="flex-1 min-w-0">
        <div className="text-gray-400 text-xs uppercase tracking-wide mb-1">Актуальна версія</div>
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="text-2xl font-semibold text-white">v{rel.versionName}</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-blue-900 text-blue-300">код {rel.versionCode}</span>
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-gray-500">Розмір</dt><dd className="text-gray-200">{fmtSize(rel.size)}</dd>
          <dt className="text-gray-500">Завантажено</dt><dd className="text-gray-200">{fmtDate(rel.uploadedAt)}{rel.uploadedBy ? ` · ${rel.uploadedBy}` : ""}</dd>
          {rel.package && <><dt className="text-gray-500">Пакет</dt><dd className="text-gray-200 font-mono text-xs leading-5">{rel.package}</dd></>}
          <dt className="text-gray-500">SHA-256</dt><dd className="text-xs leading-5"><CopyText text={rel.sha256} label={`${rel.sha256.slice(0, 16)}…`} /></dd>
        </dl>
        {rel.notes && <p className="mt-3 text-sm text-gray-300 whitespace-pre-wrap border-l-2 border-gray-600 pl-3">{rel.notes}</p>}
        <div className="mt-4 flex gap-2 flex-wrap">
          <a href={rel.downloadUrl} className="bg-blue-600 hover:bg-blue-500 text-white text-sm px-4 py-2 rounded-lg transition">⬇ Скачати APK</a>
        </div>
      </div>
      <div className="flex flex-col items-center gap-2 sm:border-l sm:border-gray-700 sm:pl-5">
        <Qr text={url} />
        <div className="text-[11px] text-gray-400 text-center leading-tight">
          Наведіть камеру телефона<br />(у домашній мережі)
        </div>
        <CopyText text={url} label={url.replace(/^https?:\/\//, "")} />
      </div>
    </div>
  );
}

function UploadCard({ onDone }) {
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [versionName, setVersionName] = useState("");
  const [versionCode, setVersionCode] = useState("");
  const [notes, setNotes] = useState("");
  const [progress, setProgress] = useState(null); // 0..1 під час завантаження
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [drag, setDrag] = useState(false);

  function pick(f) {
    setError(""); setOk("");
    if (!f) return;
    if (!/\.apk$/i.test(f.name)) { setError("Потрібен файл .apk"); return; }
    if (f.size > 200 * 1024 * 1024) { setError("Файл більший за 200 МБ"); return; }
    setFile(f);
  }

  async function submit(e) {
    e.preventDefault();
    if (!file) { setError("Оберіть файл .apk"); return; }
    if (versionCode && !/^\d+$/.test(versionCode.trim())) { setError("Код версії — ціле число"); return; }
    setError(""); setOk(""); setProgress(0);
    try {
      const r = await api.appUploadRelease(file, { versionName: versionName.trim(), versionCode: versionCode.trim(), notes: notes.trim() }, setProgress);
      setOk(`Збережено v${r.versionName} (код ${r.versionCode})`);
      setFile(null); setVersionName(""); setVersionCode(""); setNotes("");
      if (fileRef.current) fileRef.current.value = "";
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setProgress(null);
    }
  }

  const busy = progress !== null;
  const input = "bg-gray-700 text-white text-sm rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-500 disabled:opacity-50";

  return (
    <form onSubmit={submit} className="bg-gray-800 rounded-xl p-5">
      <h3 className="text-white font-semibold text-sm mb-3">Завантажити нову версію</h3>
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) pick(e.dataTransfer.files?.[0]); }}
        className={`flex items-center gap-3 border-2 border-dashed rounded-lg px-4 py-3 cursor-pointer transition ${
          drag ? "border-blue-500 bg-blue-900/20" : "border-gray-600 hover:border-gray-500"}`}>
        <span className="text-2xl">📦</span>
        <span className="flex-1 min-w-0 text-sm">
          {file
            ? <><span className="text-white truncate block">{file.name}</span><span className="text-gray-400 text-xs">{fmtSize(file.size)}</span></>
            : <span className="text-gray-400">Оберіть або перетягніть файл .apk</span>}
        </span>
        <input ref={fileRef} type="file" accept=".apk,application/vnd.android.package-archive" className="hidden" disabled={busy}
          onChange={(e) => pick(e.target.files?.[0])} />
      </label>

      <div className="grid grid-cols-2 gap-2 mt-3">
        <input className={input} placeholder="Версія (з APK)" value={versionName} disabled={busy} onChange={(e) => setVersionName(e.target.value)} />
        <input className={input} placeholder="Код (з APK)" inputMode="numeric" value={versionCode} disabled={busy} onChange={(e) => setVersionCode(e.target.value)} />
      </div>
      <textarea className={`${input} w-full mt-2 resize-y`} rows={2} placeholder="Що нового (побачать у застосунку)" value={notes} disabled={busy}
        onChange={(e) => setNotes(e.target.value)} />
      <p className="text-gray-500 text-xs mt-1">Версію й код можна не вказувати — сервер прочитає їх з AndroidManifest.</p>

      {busy && (
        <div className="mt-3">
          <div className="flex justify-between text-xs text-gray-400 mb-1">
            <span>{progress < 1 ? "Завантаження…" : "Перевірка на сервері…"}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="w-full bg-gray-700 rounded-full h-2">
            <div className="bg-blue-500 h-2 rounded-full transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        </div>
      )}
      {error && <div className="mt-3 text-red-400 text-sm">{error}</div>}
      {ok && <div className="mt-3 text-green-400 text-sm">✓ {ok}</div>}

      <button type="submit" disabled={busy || !file}
        className="mt-3 bg-blue-600 hover:bg-blue-500 text-white text-sm px-4 py-2 rounded-lg transition disabled:opacity-50">
        {busy ? "Завантаження…" : "⬆ Завантажити"}
      </button>
    </form>
  );
}

function HistoryList({ list, onChanged }) {
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");

  async function remove(r) {
    const warn = r.latest ? "\n\nЦе актуальна версія — актуальною стане попередня." : "";
    if (!confirm(`Видалити v${r.versionName} (код ${r.versionCode})?${warn}`)) return;
    setBusyId(r.id); setError("");
    try {
      await api.appDeleteRelease(r.id);
      onChanged();
    } catch (err) {
      setError(`Не вдалося видалити: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  if (!list.length) return null;
  return (
    <div className="bg-gray-800 rounded-xl p-5">
      <h3 className="text-white font-semibold text-sm mb-3">Усі версії <span className="text-gray-500 font-normal">({list.length})</span></h3>
      {error && <div className="text-red-400 text-sm mb-2">{error}</div>}
      <div className="divide-y divide-gray-700">
        {list.map((r) => (
          <div key={r.id} className="py-2 flex items-center gap-3 text-sm">
            <div className="w-28 shrink-0">
              <span className="text-white font-medium">v{r.versionName}</span>
              <span className="text-gray-500 text-xs ml-1">#{r.versionCode}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-gray-400 text-xs">{fmtDate(r.uploadedAt)} · {fmtSize(r.size)}{r.latest && <span className="ml-2 text-green-400">● актуальна</span>}</div>
              {r.notes && <div className="text-gray-300 text-xs truncate" title={r.notes}>{r.notes}</div>}
            </div>
            <a href={r.downloadUrl} className="text-blue-400 hover:text-blue-300 text-xs px-2 py-1 rounded hover:bg-gray-700" title="Скачати">⬇ Скачати</a>
            <button onClick={() => remove(r)} disabled={busyId === r.id}
              className="text-red-400 hover:text-red-300 text-xs px-2 py-1 rounded hover:bg-gray-700 disabled:opacity-50" title="Видалити">
              {busyId === r.id ? "…" : "✕ Видалити"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AppReleasesPanel() {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const url = `${window.location.origin}/api/app/download`;

  async function load() {
    try {
      setList(await api.appReleases());
      setError("");
    } catch (err) {
      setError(`Не вдалося отримати список версій: ${err.message}`);
      setList((l) => l || []);
    }
  }
  useEffect(() => { load(); }, []);

  if (!list) return <div className="text-gray-400 text-sm">Завантаження...</div>;
  const current = list.find((r) => r.latest);

  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      {error && <div className="bg-red-900/40 border border-red-700 text-red-300 text-sm rounded-lg px-4 py-2">{error}</div>}
      <CurrentCard rel={current && { ...current, downloadUrl: "/api/app/download" }} url={url} />
      <UploadCard onDone={load} />
      <HistoryList list={list} onChanged={load} />
    </div>
  );
}
