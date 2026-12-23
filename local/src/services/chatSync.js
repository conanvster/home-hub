// Двобічна синхронізація чату з хмарою. Раніше чат локального сайту й чат хмари (його бачить
// мобільний застосунок) були двома окремими базами: написане вдома не доходило до телефона.
// Тепер: локальні зміни → POST /api/sync/chat, хмарні ← GET /api/sync/chat; _id однаковий на
// обох серверах, видалення м'яке (deletedAt). Файли вкладень: свої довантажуємо в хмару,
// коли вона каже, що їх у неї немає; хмарні — забираємо під час першого перегляду (fetchFile).
//
// Запуск: щохвилини (CHAT_SYNC_CRON), разом із загальною синхронізацією і одразу після
// нового/видаленого локального повідомлення (requestChatSync). Паралельні виклики не
// дублюються: другий чекає першого, а той проходить ще одне коло.
const fs = require("fs");
const mongoose = require("mongoose");
const ChatMessage = require("../models/ChatMessage");
const SyncState = require("../models/SyncState");
const files = require("./chatFiles");
const { mergeRemote, afterCursor } = require("./chatMerge");

const CLOUD_URL = () => process.env.CLOUD_URL || "https://mytracking.com.ua";
const BATCH = 500;
const TIMEOUT_MS = 30000;

async function cloudFetch(path, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeout || TIMEOUT_MS);
  try {
    const r = await fetch(`${CLOUD_URL()}${path}`, {
      ...opts,
      headers: { "x-sync-secret": process.env.SYNC_SECRET, ...(opts.headers || {}) },
      signal: controller.signal,
    });
    return r;
  } finally {
    clearTimeout(timer);
  }
}

const pushable = (m) => m.senderId !== "ai" && mongoose.isValidObjectId(m.senderId) &&
  (!m.recipientId || mongoose.isValidObjectId(m.recipientId));

async function push(state) {
  let pushed = 0, uploaded = 0;
  for (;;) {
    const batch = await ChatMessage.find(afterCursor(state.chatPushAt, state.chatPushId))
      .sort({ updatedAt: 1, _id: 1 }).limit(BATCH).lean();
    if (!batch.length) break;
    const items = batch.filter(pushable);
    if (items.length) {
      const r = await cloudFetch("/api/sync/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!r.ok) throw new Error(`надсилання в хмару: HTTP ${r.status}`);
      const res = await r.json();
      pushed += items.length;
      for (const fileId of res.missingFiles || []) {
        if (!files.exists(fileId)) continue; // файлу немає й тут — нічого довантажити
        const u = await cloudFetch(`/api/sync/chat/files/${fileId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: fs.readFileSync(files.filePath(fileId)),
          timeout: 120000,
        });
        if (!u.ok) throw new Error(`файл ${fileId} у хмару: HTTP ${u.status}`);
        uploaded++;
      }
    }
    const last = batch[batch.length - 1];
    state.chatPushAt = last.updatedAt;
    state.chatPushId = String(last._id);
    await SyncState.updateOne({ _id: state._id }, { chatPushAt: state.chatPushAt, chatPushId: state.chatPushId });
    if (batch.length < BATCH) break;
  }
  return { pushed, uploaded };
}

async function pull(state) {
  let pulled = 0;
  for (;;) {
    const qs = new URLSearchParams();
    if (state.chatPullAt) qs.set("since", new Date(state.chatPullAt).toISOString());
    if (state.chatPullId) qs.set("sinceId", state.chatPullId);
    const r = await cloudFetch(`/api/sync/chat?${qs}`);
    if (!r.ok) throw new Error(`отримання з хмари: HTTP ${r.status}`);
    const { items = [], batch = BATCH } = await r.json();
    if (!items.length) break;
    for (const it of items) {
      try {
        if ((await mergeRemote(ChatMessage, it)) !== "same") pulled++;
      } catch (e) {
        console.error(`[Chat] злиття ${it?._id}: ${e.message}`);
      }
    }
    const last = items[items.length - 1];
    state.chatPullAt = new Date(last.updatedAt);
    state.chatPullId = String(last._id);
    await SyncState.updateOne({ _id: state._id }, { chatPullAt: state.chatPullAt, chatPullId: state.chatPullId });
    if (items.length < batch) break;
  }
  return { pulled };
}

async function once() {
  if (!process.env.SYNC_SECRET) return { skipped: "немає SYNC_SECRET" };
  const state = await SyncState.get();
  // спершу своє — щоб хмара мала файли до того, як хтось відкриє повідомлення з телефона
  const a = await push(state);
  const b = await pull(state);
  const res = { ...a, ...b };
  if (res.pushed || res.pulled || res.uploaded) {
    console.log(`[Chat] синхронізація: у хмару ${res.pushed} (файлів ${res.uploaded}), з хмари ${res.pulled}`);
  }
  return res;
}

let running = null;
let again = false;
function syncChat() {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      let res;
      do { again = false; res = await once(); } while (again);
      return res;
    } finally {
      running = null;
    }
  })();
  return running;
}

// Після локальної зміни — у фоні, помилка лише в журнал (повторить щохвилинний запуск)
function requestChatSync() {
  setImmediate(() => syncChat().catch((e) => console.error("[Chat] синхронізація:", e.message)));
}

// Файл повідомлення, що прийшло з хмари: довантажити під час першого перегляду
const inflight = new Map();
function fetchFile(fileId) {
  if (files.exists(fileId)) return Promise.resolve(true);
  if (!process.env.SYNC_SECRET || !files.FILE_ID.test(fileId)) return Promise.resolve(false);
  if (inflight.has(fileId)) return inflight.get(fileId);
  const p = (async () => {
    try {
      const r = await cloudFetch(`/api/sync/chat/files/${fileId}`, { timeout: 120000 });
      if (!r.ok) return false;
      files.writeFile(fileId, Buffer.from(await r.arrayBuffer()));
      return true;
    } catch (e) {
      console.error(`[Chat] файл ${fileId} з хмари: ${e.message}`);
      return false;
    } finally {
      inflight.delete(fileId);
    }
  })();
  inflight.set(fileId, p);
  return p;
}

module.exports = { syncChat, requestChatSync, fetchFile };
