import { useEffect, useRef, useState, useCallback, useLayoutEffect } from "react";
import { api } from "../services/api";
import { useAuthStore } from "../store/useAuthStore";
import AppHeader from "../components/AppHeader";

// Спеціальний "користувач" для AI агента (тільки локально)
const AI_USER = { _id: "ai", email: "ai@agent.local" };

const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
// «Сьогодні» / «Вчора» / «21 грудня» (рік — лише якщо не поточний)
function dayLabel(d) {
  const now = new Date();
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(d) === dayKey(now)) return "Сьогодні";
  if (dayKey(d) === dayKey(yest)) return "Вчора";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}
// Хронологічно (старі вгорі) — навіть якщо сервер чи локальне додавання переплутали порядок
const byTime = (a, b) => new Date(a.createdAt) - new Date(b.createdAt) || String(a._id).localeCompare(String(b._id));

function fmtSize(n) {
  if (!n && n !== 0) return "";
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`;
  return `${(n / 1024 / 1024).toFixed(1)} МБ`;
}
const isImage = (att) => /^image\/(jpeg|png|gif|webp)$/.test(att?.mime || "");

function Attachment({ att }) {
  if (!att?.url) return null;
  if (isImage(att)) {
    return (
      <a href={att.url} target="_blank" rel="noreferrer" className="block mb-1">
        <img src={att.url} alt={att.name} className="max-h-64 max-w-full rounded-xl" loading="lazy" />
      </a>
    );
  }
  return (
    <a href={`${att.url}&download=1`} className="flex items-center gap-2 bg-black/20 hover:bg-black/30 rounded-xl px-3 py-2 mb-1 transition">
      <span className="text-lg">📎</span>
      <span className="min-w-0">
        <span className="block text-sm text-white truncate">{att.name}</span>
        <span className="block text-xs text-white/50">{fmtSize(att.size)} · завантажити</span>
      </span>
    </a>
  );
}

function MessageBubble({ msg, myId, canDelete, onDelete }) {
  const isOwn = msg.senderId === myId;
  const isAI  = msg.senderId === "ai";
  const time = new Date(msg.createdAt).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
  const name = isAI ? "🤖 AI" : msg.senderEmail?.split("@")[0];
  return (
    <div className={`group flex items-center gap-1 ${isOwn ? "justify-end" : "justify-start"}`}>
      {canDelete && isOwn && (
        <button
          onClick={() => onDelete(msg)}
          title="Видалити повідомлення"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-gray-500 hover:text-red-400 text-sm px-1 transition"
        >🗑</button>
      )}
      <div className={`max-w-[70%] rounded-2xl px-4 py-2 ${isOwn ? "bg-blue-600" : isAI ? "bg-purple-900 border border-purple-700" : "bg-gray-700"}`}>
        {!isOwn && <p className={`text-xs font-semibold mb-1 ${isAI ? "text-purple-300" : "text-blue-400"}`}>{name}</p>}
        <Attachment att={msg.attachment} />
        {msg.text && <p className="text-white text-sm whitespace-pre-wrap break-words">{msg.text}</p>}
        <p className="text-white/40 text-xs text-right mt-1">{time}</p>
      </div>
      {canDelete && !isOwn && (
        <button
          onClick={() => onDelete(msg)}
          title="Видалити повідомлення (адміністратор)"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-gray-500 hover:text-red-400 text-sm px-1 transition"
        >🗑</button>
      )}
    </div>
  );
}

// Повідомлення з роздільниками днів
function withDays(messages) {
  const out = [];
  let prev = null;
  for (const m of messages) {
    const d = new Date(m.createdAt);
    const k = isNaN(d) ? "?" : dayKey(d);
    if (k !== prev && k !== "?") out.push({ day: true, key: `day-${k}`, label: dayLabel(d) });
    prev = k;
    out.push(m);
  }
  return out;
}

export default function ChatPage() {
  const user = useAuthStore((s) => s.user);
  // Вхід віддає користувача як { id }, а /auth/me — як { _id }: без цього свої повідомлення
  // показувались як чужі
  const stored = JSON.parse(localStorage.getItem("auth") || "{}")?.state?.user;
  const myId = user?._id || user?.id || stored?._id || stored?.id;
  const isAdmin = (user?.role || stored?.role) === "admin";

  const [users, setUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null); // null = загальний чат
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [unread, setUnread] = useState({});
  const [search, setSearch] = useState("");
  const [sending, setSending] = useState(false);
  const [showSidebar, setShowSidebar] = useState(true); // мобільний стан
  const [hasAIAccess, setHasAIAccess] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [chatError, setChatError] = useState("");
  const fileRef = useRef(null);
  const bottomRef = useRef(null);
  const intervalRef = useRef(null);
  const textareaRef = useRef(null);

  // Автозмінення висоти textarea
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const isAISelected = selectedUser?._id === "ai";

  // Перевірити доступ до AI
  useEffect(() => {
    api.getMe().then(me => setHasAIAccess(!!me.aiAgentAccess)).catch(console.error);
  }, []);

  // Завантажити список юзерів
  useEffect(() => {
    api.getChatUsers().then(setUsers).catch(console.error);
  }, []);

  // Оновлення пошуку юзерів
  useEffect(() => {
    api.getChatUsers(search).then(setUsers).catch(console.error);
  }, [search]);

  // Непрочитані
  const loadUnread = useCallback(() => {
    api.getChatUnread()
      .then((data) => {
        const map = {};
        data.forEach((d) => { map[d._id] = d.count; });
        setUnread(map);
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    loadUnread();
    const t = setInterval(loadUnread, 10000);
    return () => clearInterval(t);
  }, [loadUnread]);

  // Завантажити повідомлення при зміні діалогу
  const loadMessages = useCallback(() => {
    if (isAISelected) return; // AI — тільки локальний стан
    api.getChatMessages(selectedUser?._id)
      .then((data) => {
        setMessages([...data].sort(byTime));
        if (selectedUser) {
          setUnread((prev) => ({ ...prev, [selectedUser._id]: 0 }));
        }
      })
      .catch(console.error);
  }, [selectedUser, isAISelected]);

  useEffect(() => {
    setMessages([]);
    if (isAISelected) return;
    loadMessages();
    clearInterval(intervalRef.current);
    intervalRef.current = setInterval(loadMessages, 3000);
    return () => clearInterval(intervalRef.current);
  }, [loadMessages, isAISelected]);

  // Скрол вниз лише коли з'явилось нове останнє повідомлення (опитування раз на 3 с не смикає список)
  const lastId = messages[messages.length - 1]?._id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lastId, sending]);

  async function send() {
    const msg = text.trim();
    if (!msg || sending) return;
    setText("");
    setSending(true);

    if (isAISelected) {
      // AI режим — додаємо повідомлення локально і звертаємось до агента
      const userMsg = {
        _id: `user-${Date.now()}`,
        senderId: myId,
        senderEmail: user?.email,
        text: msg,
        createdAt: new Date().toISOString(),
      };
      const currentMessages = [...messages, userMsg];
      setMessages(currentMessages);
      try {
        const { response } = await api.agentChat(msg, currentMessages);
        setMessages(prev => [...prev, {
          _id: `ai-${Date.now()}`,
          senderId: "ai",
          senderEmail: "ai@agent.local",
          text: response,
          createdAt: new Date().toISOString(),
        }]);
      } catch (err) {
        setMessages(prev => [...prev, {
          _id: `ai-err-${Date.now()}`,
          senderId: "ai",
          senderEmail: "ai@agent.local",
          text: `❌ Помилка: ${err.message}`,
          createdAt: new Date().toISOString(),
        }]);
        setText(msg);
      } finally {
        setSending(false);
      }
      return;
    }

    // Звичайний чат
    try {
      const newMsg = await api.sendChatMessage(msg, selectedUser?._id);
      setMessages((prev) => [...prev.filter((m) => m._id !== newMsg._id), newMsg].sort(byTime));
      setChatError("");
    } catch (err) {
      setText(msg);
      setChatError(`Не надіслано: ${err.message}`);
    } finally {
      setSending(false);
    }
  }

  async function deleteMessage(m) {
    if (!window.confirm("Видалити це повідомлення? Його не буде видно нікому.")) return;
    try {
      await api.deleteChatMessage(m._id);
      setMessages((prev) => prev.filter((x) => x._id !== m._id));
      setChatError("");
    } catch (err) {
      setChatError(`Не видалено: ${err.message}`);
    }
  }

  // Файл: підпис — те, що вже набрано в полі
  async function sendFile(file) {
    if (!file || uploading) return;
    if (file.size > 20 * 1024 * 1024) { setChatError("Файл завеликий — не більше 20 МБ"); return; }
    setUploading(true);
    const caption = text.trim();
    try {
      const newMsg = await api.uploadChatFile(file, selectedUser?._id, caption);
      setMessages((prev) => [...prev.filter((x) => x._id !== newMsg._id), newMsg].sort(byTime));
      if (caption) setText("");
      setChatError("");
    } catch (err) {
      setChatError(`Файл не надіслано: ${err.message}`);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  }

  function handleSelectUser(u) {
    setSelectedUser(u);
    setMessages([]);
    setShowSidebar(false); // на мобільному переходимо в чат
  }

  const title = isAISelected
    ? "🤖 AI Агент"
    : selectedUser
      ? `💬 ${selectedUser.email.split("@")[0]}`
      : "💬 Загальний чат";

  return (
    <div className="flex flex-col h-screen bg-gray-900 text-white">
      <AppHeader activePage="chat" constrained />

      <div className="flex flex-1 overflow-hidden">
      <div className="max-w-[1024px] w-full mx-auto flex overflow-hidden">

        {/* Sidebar — на мобільному: повний екран або прихований */}
        <div className={`flex-col border-r border-gray-700/60 flex-shrink-0
          ${showSidebar ? "flex w-full" : "hidden"}
          md:flex md:w-64`}>
          <div className="p-3 border-b border-gray-700/60 flex flex-col gap-2">
            <button
              onClick={() => handleSelectUser(null)}
              className={`w-full text-left px-3 py-2 rounded-xl text-sm transition ${
                selectedUser === null ? "bg-blue-600 text-white" : "text-gray-300 hover:bg-gray-700/60"
              }`}
            >
              💬 Загальний чат
            </button>

            {/* AI агент — тільки якщо є доступ */}
            {hasAIAccess && (
              <button
                onClick={() => handleSelectUser(AI_USER)}
                className={`w-full text-left px-3 py-2 rounded-xl text-sm transition ${
                  isAISelected ? "bg-purple-700 text-white" : "text-gray-300 hover:bg-gray-700/60"
                }`}
              >
                🤖 AI Агент
              </button>
            )}

            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Пошук користувача..."
              className="bg-gray-800 border border-gray-700 rounded-xl px-3 py-1.5 text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500 transition"
            />
          </div>
          <div className="flex-1 overflow-y-auto chat-scroll p-2 flex flex-col gap-1">
            <p className="text-gray-500 text-xs px-2 py-1">Особисті повідомлення</p>
            {users.map((u) => {
              const unreadCount = unread[u._id] || 0;
              return (
                <button
                  key={u._id}
                  onClick={() => handleSelectUser(u)}
                  className={`w-full text-left px-3 py-2 rounded-xl text-sm flex items-center justify-between transition ${
                    selectedUser?._id === u._id ? "bg-blue-600 text-white" : "text-gray-300 hover:bg-gray-700/60"
                  }`}
                >
                  <span className="truncate">👤 {u.email.split("@")[0]}</span>
                  {unreadCount > 0 && (
                    <span className="bg-red-500 text-white text-xs rounded-full px-1.5 py-0.5 min-w-[20px] text-center">
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
            {users.length === 0 && (
              <p className="text-gray-500 text-xs px-2">Користувачів не знайдено</p>
            )}
          </div>
        </div>

        {/* Чат — на мобільному: повний екран або прихований */}
        <div className={`flex-col flex-1 overflow-hidden
          ${!showSidebar ? "flex" : "hidden"}
          md:flex`}>

          {/* Хедер чату — кнопка "назад" лише на мобільному */}
          <div className="px-4 py-3 border-b border-gray-700/60 font-semibold text-sm flex items-center gap-2">
            <button
              onClick={() => setShowSidebar(true)}
              className="md:hidden text-gray-400 hover:text-white mr-1 text-base leading-none"
            >
              ←
            </button>
            {title}
            {isAISelected && (
              <span className="text-purple-400 text-xs font-normal hidden sm:inline">· може шукати в інтернеті та керувати канбаном</span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto chat-scroll p-4 flex flex-col gap-3">
            {messages.length === 0 && !isAISelected && (
              <p className="text-gray-500 text-sm text-center mt-10">Немає повідомлень. Напишіть перше!</p>
            )}
            {messages.length === 0 && isAISelected && (
              <p className="text-gray-500 text-sm text-center mt-10">
                Привіт! Я можу:<br/>
                📋 Переглядати та створювати задачі на канбані<br/>
                🔍 Шукати інформацію в інтернеті<br/>
                💡 Допомагати з рішеннями для дому
              </p>
            )}
            {withDays(messages).map((m) => m.day ? (
              <div key={m.key} className="flex justify-center my-1">
                <span className="text-xs text-gray-400 bg-gray-800 border border-gray-700/60 rounded-full px-3 py-0.5">{m.label}</span>
              </div>
            ) : (
              <MessageBubble
                key={m._id}
                msg={m}
                myId={myId}
                canDelete={!isAISelected && (m.senderId === myId || isAdmin)}
                onDelete={deleteMessage}
              />
            ))}
            {sending && isAISelected && (
              <div className="flex justify-start">
                <div className="bg-purple-900 border border-purple-700 rounded-2xl px-4 py-2">
                  <p className="text-purple-300 text-xs font-semibold mb-1">🤖 AI</p>
                  <p className="text-white text-sm">Думаю...</p>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {chatError && (
            <div className="px-4 py-2 text-xs text-red-300 bg-red-950/40 border-t border-red-900/50 flex justify-between gap-2">
              <span>{chatError}</span>
              <button onClick={() => setChatError("")} className="text-red-300/70 hover:text-red-200">✕</button>
            </div>
          )}
          <div className="p-3 border-t border-gray-700/60 flex gap-2 items-end">
            {!isAISelected && (
              <>
                <input ref={fileRef} type="file" className="hidden" onChange={(e) => sendFile(e.target.files?.[0])} />
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  title="Надіслати файл (до 20 МБ; підпис — текст у полі)"
                  className="w-10 h-10 flex-shrink-0 rounded-2xl bg-gray-800 border border-gray-700 hover:border-blue-500 text-gray-300 disabled:opacity-40 flex items-center justify-center transition"
                >
                  {uploading ? "…" : "📎"}
                </button>
              </>
            )}
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={isAISelected ? "Запитай AI агента..." : "Повідомлення..."}
              rows={1}
              className={`flex-1 bg-gray-800 border rounded-2xl px-4 py-2.5 text-sm text-white placeholder-gray-500 outline-none resize-none overflow-hidden transition ${
                isAISelected ? "border-purple-700/70 focus:border-purple-500" : "border-gray-700 focus:border-blue-500"
              }`}
              style={{ minHeight: 42, maxHeight: 160 }}
            />
            <button
              onClick={send}
              disabled={!text.trim() || sending}
              className={`disabled:opacity-40 text-white w-10 h-10 flex-shrink-0 rounded-2xl text-sm font-semibold flex items-center justify-center transition ${
                isAISelected ? "bg-purple-700 hover:bg-purple-600" : "bg-blue-600 hover:bg-blue-500"
              }`}
            >
              {sending ? "·" : "▶"}
            </button>
          </div>
        </div>

      </div>
      </div>
    </div>
  );
}
