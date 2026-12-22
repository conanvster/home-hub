import { useState, useEffect, useRef } from "react";
import { IS_LOCAL, VERSION, IMMICH_URL, FILEBROWSER_URL, HA_URL, LEARNING_URL, GIT_URL } from "../config";
import { useAuthStore } from "../store/useAuthStore";
import { api } from "../services/api";
import { useFontScale } from "../hooks/useFontScale";

// Розміри шрифту в хедері задано у px (text-[..]), щоб перемикач масштабу (A/A+/A++)
// не розпирав навігацію: він збільшує лише text-xs/sm/… у вмісті сторінок.

// ── Розділи ───────────────────────────────────────────────────────────────────
const LOCAL_MAIN = [
  { key: "kanban",    href: "/kanban",    icon: "📋", label: "Канбан" },
  { key: "map",       href: "/map",       icon: "📍", label: "Трекінг" },
  { key: "chat",      href: "/chat",      icon: "💬", label: "Чат" },
  { key: "fitness",   href: "/fitness",   icon: "💪", label: "Форма" },
  { key: "ha",        href: "/ha",        icon: "🏡", label: "Дім" },
  { key: "knowledge", href: "/knowledge", icon: "📚", label: "Знання" },
];
const CLOUD_MAIN = [
  { key: "map",     href: "/",        icon: "📍", label: "Трекінг" },
  { key: "kanban",  href: "/kanban",  icon: "📋", label: "Канбан" },
  { key: "chat",    href: "/chat",    icon: "💬", label: "Чат" },
  { key: "fitness", href: "/fitness", icon: "💪", label: "Форма" },
];
// Зовнішні сервіси — лише локально; відкриваються в новій вкладці.
const localServices = () => [
  { href: IMMICH_URL,      icon: "🖼", label: "Фото",       hint: "Immich" },
  { href: FILEBROWSER_URL, icon: "📁", label: "Файли",      hint: "File Browser" },
  { href: HA_URL,          icon: "⚙️", label: "HA",         hint: "Home Assistant" },
  { href: GIT_URL,         icon: "🌿", label: "Git",        hint: "Forgejo" },
  { href: LEARNING_URL,    icon: "🎓", label: "Навчання",   hint: "Тренажер" },
  { href: "/myway/",       icon: "🎮", label: "WIKI MyWay", hint: "Вікі гри" },
];

// ── Дрібні складники ──────────────────────────────────────────────────────────
function FontScaleSwitcher() {
  const [scale, setScale] = useFontScale();
  return (
    <div className="flex items-center gap-1">
      {[
        { v: 1,   label: "A",   title: "Нормальний шрифт" },
        { v: 1.5, label: "A+",  title: "Середній шрифт" },
        { v: 2,   label: "A++", title: "Великий шрифт" },
      ].map(({ v, label, title }) => (
        <button
          key={v}
          title={title}
          onClick={() => setScale(v)}
          className={`text-[12px] leading-none px-2 py-1.5 rounded transition whitespace-nowrap ${
            scale === v ? "bg-blue-600 text-white" : "bg-gray-700/60 text-gray-300 hover:text-white hover:bg-gray-600"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function VerificationBanner() {
  const [visible, setVisible] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    api.getMe()
      .then(me => { if (!me.emailVerified) setVisible(true); })
      .catch(() => {});
  }, []);

  if (!visible) return null;

  async function resend() {
    setSending(true);
    try {
      await api.resendVerification();
      setSent(true);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="bg-yellow-900/80 border-b border-yellow-700 px-4 py-2 flex items-center justify-between gap-3 text-sm">
      <span className="text-yellow-200">
        ⚠️ Підтвердіть email — у вас є 12 годин з моменту реєстрації
      </span>
      <div className="flex items-center gap-3 flex-shrink-0">
        {sent
          ? <span className="text-green-400 text-xs">✓ Лист надіслано</span>
          : <button onClick={resend} disabled={sending} className="text-yellow-300 hover:text-yellow-100 text-xs underline disabled:opacity-50">
              {sending ? "Надсилання..." : "Надіслати повторно"}
            </button>
        }
        <button onClick={() => setVisible(false)} className="text-yellow-500 hover:text-yellow-300 text-xs">✕</button>
      </div>
    </div>
  );
}

/** Закриття випадного меню кліком поза ним або Escape. */
function useDismiss(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);
  return ref;
}

function ServiceGrid({ services, onPick }) {
  return (
    <div className="grid grid-cols-3 gap-1">
      {services.map((s) => (
        <a key={s.label} href={s.href} target="_blank" rel="noreferrer" onClick={onPick} title={s.hint}
          className="flex flex-col items-center justify-center gap-1 rounded-lg py-3 px-1 hover:bg-gray-700 transition text-center">
          <span className="text-[24px] leading-none">{s.icon}</span>
          <span className="text-[12px] leading-tight text-gray-200">{s.label}</span>
        </a>
      ))}
    </div>
  );
}

const menuPanel = "absolute right-0 top-full mt-1 bg-gray-800 border border-gray-700 rounded-xl shadow-2xl z-50";
const menuItem = "flex items-center gap-3 px-3 py-2 rounded-lg text-[14px] text-gray-200 hover:bg-gray-700 transition";
const iconBtn = (open) =>
  `h-9 min-w-9 px-2 rounded-lg flex items-center justify-center transition ${open ? "bg-gray-700 text-white" : "text-gray-300 hover:text-white hover:bg-gray-700"}`;

function userInitial(user) {
  const s = (user?.name || user?.email || "?").trim();
  return s.charAt(0).toUpperCase();
}

/**
 * Єдиний хедер для всього додатку.
 *
 * Props:
 *   activePage   — "kanban" | "map" | "ha" | "chat" | "knowledge" | "fitness" | "admin" | "profile"
 *   constrained  — не використовується (лишено для сумісності; хедер завжди max 1400px)
 *
 * Будова: лого · основні розділи (на вузьких екранах — у бургер-меню) ·
 * «запускач» зовнішніх сервісів (лише локально) · меню користувача
 * (версія, розмір шрифту, Профіль, Адмін, Вийти).
 */
export default function AppHeader({ activePage }) {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const isAdmin = user?.role === "admin";

  const main = IS_LOCAL ? LOCAL_MAIN : CLOUD_MAIN;
  const services = IS_LOCAL ? localServices() : [];
  const homeHref = IS_LOCAL ? "/kanban" : "/";
  // Локально 6 розділів — у ряд лише від lg; у хмарі 4 — від md.
  const bp = IS_LOCAL
    ? { show: "hidden lg:flex", hide: "lg:hidden" }
    : { show: "hidden md:flex", hide: "md:hidden" };

  const [appsOpen, setAppsOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const appsRef = useDismiss(appsOpen, setAppsOpen);
  const userRef = useDismiss(userOpen, setUserOpen);
  // Локально — посилання «скачати застосунок» з актуальною версією APK (/api/app/latest; 404 = ще не завантажено)
  const [appRelease, setAppRelease] = useState(null);
  useEffect(() => {
    if (!IS_LOCAL) return;
    api.appLatest().then(setAppRelease).catch((e) => { if (e.status !== 404) console.warn("Застосунок: не вдалося перевірити версію —", e.message); });
  }, []);
  const appLink = appRelease && (
    <a href="/api/app/download" className={`${menuItem} w-full`} title={appRelease.notes || "Скачати APK для Android"}>
      <span className="w-5 text-center">📲</span>
      <span className="flex-1">Скачати застосунок <span className="text-gray-400">v{appRelease.versionName}</span></span>
      <span className="text-gray-500 text-[11px]">{(appRelease.size / 1048576).toFixed(0)} МБ</span>
    </a>
  );

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e) => { if (e.key === "Escape") setDrawerOpen(false); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [drawerOpen]);

  const current = main.find((m) => m.key === activePage)
    || (activePage === "admin" && { icon: "🛠", label: "Адмін" })
    || (activePage === "profile" && { icon: "👤", label: "Профіль" })
    || null;

  const accountLinks = [
    !IS_LOCAL && { key: "profile", href: "/profile", icon: "👤", label: "Профіль" },
    isAdmin && { key: "admin", href: "/admin", icon: "🛠", label: "Адмін" },
  ].filter(Boolean);

  return (
    <header className="bg-gray-800 border-b border-gray-700 flex-shrink-0 relative z-40">
      {!IS_LOCAL && <VerificationBanner />}
      <div className="max-w-[1400px] mx-auto w-full flex items-center h-12 px-2 sm:px-4 gap-1">
        {/* Бургер — лише на вузьких екранах */}
        <button className={`${iconBtn(drawerOpen)} ${bp.hide} text-[20px]`} onClick={() => setDrawerOpen(true)} aria-label="Меню" title="Меню">☰</button>

        <a href={homeHref} className="font-bold text-white text-[15px] whitespace-nowrap flex items-center gap-1.5 mr-2 lg:mr-4">
          <span>🏠</span><span className={current ? "hidden sm:inline" : ""}>Home Hub</span>
        </a>

        {/* Назва поточного розділу на вузьких екранах */}
        {current && (
          <span className={`${bp.hide} text-white text-[15px] whitespace-nowrap truncate`}>
            <span className="text-gray-500 hidden sm:inline mr-1.5">/</span>{current.icon} {current.label}
          </span>
        )}

        {/* Основні розділи */}
        <nav className={`${bp.show} h-full items-stretch`}>
          {main.map((m) => {
            const active = activePage === m.key;
            return (
              <a key={m.key} href={m.href}
                className={`px-3 xl:px-4 text-[14px] border-b-2 flex items-center gap-1.5 transition whitespace-nowrap ${
                  active ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"
                }`}>
                <span className="text-[15px]">{m.icon}</span>{m.label}
              </a>
            );
          })}
        </nav>

        <div className="flex-1" />

        {/* Запускач зовнішніх сервісів */}
        {services.length > 0 && (
          <div ref={appsRef} className="relative hidden sm:block">
            <button className={iconBtn(appsOpen)} onClick={() => { setAppsOpen(!appsOpen); setUserOpen(false); }} title="Сервіси" aria-label="Сервіси">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                {[0, 7, 14].flatMap((y) => [0, 7, 14].map((x) => <rect key={`${x}-${y}`} x={x} y={y} width="4" height="4" rx="1" />))}
              </svg>
            </button>
            {appsOpen && (
              <div className={`${menuPanel} w-72 p-2`}>
                <div className="text-[11px] uppercase tracking-wide text-gray-500 px-2 pt-1 pb-2">Сервіси</div>
                <ServiceGrid services={services} onPick={() => setAppsOpen(false)} />
              </div>
            )}
          </div>
        )}

        {/* Меню користувача */}
        <div ref={userRef} className="relative">
          <button className={`${iconBtn(userOpen)} gap-1.5`} onClick={() => { setUserOpen(!userOpen); setAppsOpen(false); }} title="Акаунт" aria-label="Акаунт">
            <span className={`w-7 h-7 rounded-full flex items-center justify-center text-[13px] font-bold text-white ${
              activePage === "admin" || activePage === "profile" ? "bg-blue-500 ring-2 ring-blue-300/50" : "bg-blue-600"}`}>{userInitial(user)}</span>
            <span className="text-[10px] text-gray-400 hidden sm:inline">▼</span>
          </button>
          {userOpen && (
            <div className={`${menuPanel} w-64 p-2`}>
              {(user?.name || user?.email) && (
                <div className="px-3 py-2 border-b border-gray-700 mb-1">
                  {user?.name && <div className="text-white text-[14px] font-medium truncate">{user.name}</div>}
                  {user?.email && <div className="text-gray-400 text-[12px] truncate">{user.email}</div>}
                </div>
              )}
              {accountLinks.map((l) => (
                <a key={l.key} href={l.href} className={`${menuItem} ${activePage === l.key ? "bg-gray-700/60 text-white" : ""}`}>
                  <span className="w-5 text-center">{l.icon}</span>{l.label}
                </a>
              ))}
              {appLink}
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-gray-400 text-[13px]">Шрифт</span>
                <FontScaleSwitcher />
              </div>
              <button onClick={logout} className={`${menuItem} w-full text-left text-red-300`}>
                <span className="w-5 text-center">🚪</span>Вийти
              </button>
              <div className="px-3 pt-2 mt-1 border-t border-gray-700 text-gray-500 text-[11px] font-mono">{VERSION}</div>
            </div>
          )}
        </div>
      </div>

      {/* Висувне меню для телефона */}
      {drawerOpen && (
        <div className={`fixed inset-0 z-50 ${bp.hide}`}>
          <div className="absolute inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-[82%] max-w-[320px] bg-gray-800 border-r border-gray-700 shadow-2xl flex flex-col overflow-y-auto">
            <div className="flex items-center h-12 px-3 border-b border-gray-700">
              <a href={homeHref} className="font-bold text-white text-[15px] flex-1">🏠 Home Hub</a>
              <button className={iconBtn(false) + " text-[18px]"} onClick={() => setDrawerOpen(false)} aria-label="Закрити">✕</button>
            </div>
            <nav className="p-2 flex flex-col gap-0.5">
              {main.map((m) => {
                const active = activePage === m.key;
                return (
                  <a key={m.key} href={m.href}
                    className={`flex items-center gap-3 px-3 py-3 rounded-lg text-[16px] transition ${
                      active ? "bg-blue-600/20 text-white border-l-4 border-blue-500 pl-2" : "text-gray-300 hover:bg-gray-700"
                    }`}>
                    <span className="w-6 text-center text-[18px]">{m.icon}</span>{m.label}
                  </a>
                );
              })}
            </nav>
            {services.length > 0 && (
              <div className="px-2 pb-2">
                <div className="text-[11px] uppercase tracking-wide text-gray-500 px-3 pt-2 pb-1 border-t border-gray-700">Сервіси</div>
                <ServiceGrid services={services} onPick={() => setDrawerOpen(false)} />
              </div>
            )}
            {appLink && <div className="px-2 pb-2 border-t border-gray-700 pt-2">{appLink}</div>}
            <div className="mt-auto p-3 border-t border-gray-700 text-gray-500 text-[11px] font-mono">{VERSION}</div>
          </aside>
        </div>
      )}
    </header>
  );
}
