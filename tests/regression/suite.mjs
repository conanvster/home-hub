// Регресійні тести home-hub: cloud/server + local. Запускає run.sh у мережі Docker без інтернету.
//
//   node suite.mjs full     — повний набір на чистій базі
//   node suite.mjs seed     — сценарій оновлення, крок 1: стара версія створює дані (пише /out/seed-data.json)
//   node suite.mjs verify   — сценарій оновлення, крок 2: нова версія на тій самій базі
//   node suite.mjs local    — local після синхронізації з cloud (вхід хмарним паролем, дані)
//   node suite.mjs fitness  — лише модуль «💪 Форма» (входить і в full)
//
// Результат — /out/<фаза>.json: [{ name, ok, detail }]. Код виходу 0 лише якщо все ok.
import net from "node:net";
import fs from "node:fs";
import { io } from "socket.io-client";
import { MongoClient, ObjectId } from "mongodb";
import crypto from "node:crypto";

const CLOUD = process.env.CLOUD_URL || "http://cloud:3001";
const LOCAL = process.env.LOCAL_URL || "http://local:3002";
const TCP_HOST = process.env.TCP_HOST || "cloud";
const TCP_PORT = Number(process.env.TCP_PORT || 8090);
const MONGO = process.env.MONGO_URL || "mongodb://mongo:27017";
const JWT_SECRET = process.env.JWT_SECRET || "reg-jwt-secret";
// HS256 без залежностей — для сесій «як до виправлення»
const signJwt = (claims) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ ...claims, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${body}.${crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url")}`;
};
const signJwtExpired = (claims) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ ...claims, iat: now - 8 * 86400, exp: now - 86400 })}`;
  return `${body}.${crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url")}`;
};
const SYNC_SECRET = process.env.SYNC_SECRET || "reg-sync-secret";
const OUT = process.env.OUT_DIR || "/out";
const phase = process.argv[2] || "full";

const results = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Відомі вади, що були й до змін: перевірка лишається (покаже, коли ваду виправлять),
// але не валить прогін. Ключ — назва перевірки.
const KNOWN = {};
function check(name, ok, detail = "") {
  const known = !ok && KNOWN[name];
  results.push({ name, ok: !!ok, known: known || undefined, detail: ok ? "" : String(detail).slice(0, 300) });
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, "виняток: " + (e?.stack || e)); }
}
async function api(base, method, path, { body, token, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
const cloud = (m, p, o) => api(CLOUD, m, p, o);
const local = (m, p, o) => api(LOCAL, m, p, o);
const desc = (r) => `HTTP ${r.status} ${typeof r.data === "string" ? r.data.slice(0, 120) : JSON.stringify(r.data).slice(0, 160)}`;

function tcpSend(line) {
  return new Promise((resolve, reject) => {
    // Приймач трекерів сам з'єднання не закриває (трекер тримає його відкритим) —
    // після відправки чекаємо трохи й закриваємо самі.
    const s = net.connect(TCP_PORT, TCP_HOST, () => s.write(line, () => setTimeout(() => { s.destroy(); resolve(); }, 150)));
    s.on("error", reject);
    s.setTimeout(5000, () => { s.destroy(); reject(new Error("TCP timeout")); });
  });
}
function sock(token) {
  return new Promise((resolve) => {
    const s = io(CLOUD, { auth: token ? { token } : {}, transports: ["websocket"], reconnection: false, timeout: 5000 });
    const got = { location: [], chat: [] };
    s.on("location", (l) => got.location.push(l.imei));
    s.on("chat:message", (m) => got.chat.push(m.text));
    s.on("connect", () => resolve({ ok: true, s, got }));
    s.on("connect_error", (e) => resolve({ ok: false, err: e.message, s, got }));
  });
}
async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await wait(100); }
  return false;
}
async function login(base, email, password) {
  const r = await api(base, "POST", "/api/auth/login", { body: { email, password } });
  return r.data?.token || null;
}


// Сирий запит (файли чату): тіло — Buffer, відповідь — Buffer + заголовки
async function rawReq(base, method, path, { body, token, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...headers },
    body,
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let data = null;
  try { data = JSON.parse(buf.toString("utf8")); } catch {}
  return { status: r.status, buf, data, type: r.headers.get("content-type") || "", disp: r.headers.get("content-disposition") || "" };
}
const uploadChat = (base, token, buf, name, mime, qs = "") => rawReq(base, "POST", "/api/chat/files" + qs, {
  token, body: buf,
  headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), "X-File-Type": mime },
});
const textsOf = (r) => (Array.isArray(r?.data) ? r.data.map((m) => m.text) : []);
const chronological = (list) => Array.isArray(list) && list.every((m, i) => i === 0 || new Date(list[i - 1].createdAt) <= new Date(m.createdAt));

let mongo, db;
async function openDb() {
  mongo = new MongoClient(MONGO);
  await mongo.connect();
  db = mongo.db(process.env.CLOUD_DB || "hh");
}

// ───────────────────────────── повний набір ─────────────────────────────
async function full() {
  const P = { a: "Passw0rd-a", b: "Passw0rd-b", c: "Passw0rd-c" };
  const T = {};
  const id = {};

  await step("базові: health/version/settings", async () => {
    check("health 200", (await cloud("GET", "/api/health")).status === 200);
    check("version 200", (await cloud("GET", "/api/version")).status === 200);
    const s = await cloud("GET", "/api/settings");
    check("settings публічні", s.status === 200 && "apkUrl" in s.data, desc(s));
  });

  await step("реєстрація", async () => {
    const r = await cloud("POST", "/api/auth/register", { body: { email: "a@reg.test", password: P.a } });
    check("register 201 + token", r.status === 201 && r.data.token, desc(r));
    check("register: роль viewer", r.data?.user?.role === "viewer", desc(r));
    check("register дубль 409", (await cloud("POST", "/api/auth/register", { body: { email: "a@reg.test", password: P.a } })).status === 409);
    check("register короткий пароль 400", (await cloud("POST", "/api/auth/register", { body: { email: "x@reg.test", password: "12345" } })).status === 400);
    check("register без полів 400", (await cloud("POST", "/api/auth/register", { body: {} })).status === 400);
    for (const u of ["b", "c"]) await cloud("POST", "/api/auth/register", { body: { email: `${u}@reg.test`, password: P[u] } });
  });

  await step("вхід", async () => {
    for (const u of ["a", "b", "c"]) T[u] = await login(CLOUD, `${u}@reg.test`, P[u]);
    check("login a/b/c", T.a && T.b && T.c);
    check("login неправильний пароль 401", (await cloud("POST", "/api/auth/login", { body: { email: "a@reg.test", password: "wrong-pass" } })).status === 401);
    check("login невідомий email 401", (await cloud("POST", "/api/auth/login", { body: { email: "nobody@reg.test", password: "whatever1" } })).status === 401);
    check("login без полів 400", (await cloud("POST", "/api/auth/login", { body: {} })).status === 400);
    const me = await cloud("GET", "/api/auth/me", { token: T.a });
    check("me: email", me.status === 200 && me.data.email === "a@reg.test", desc(me));
    id.a = me.data._id;
    id.b = (await cloud("GET", "/api/auth/me", { token: T.b })).data._id;
    id.c = (await cloud("GET", "/api/auth/me", { token: T.c })).data._id;
    check("me без токена 401", (await cloud("GET", "/api/auth/me")).status === 401);
    check("me зіпсований токен 401", (await cloud("GET", "/api/auth/me", { token: "abc.def.ghi" })).status === 401);
    const h = await db.collection("users").findOne({ email: "a@reg.test" });
    check("пароль у базі — хеш bcrypt", /^\$2[aby]\$10\$/.test(h?.password || ""), String(h?.password).slice(0, 7));
  });

  await step("продовження входу (refresh)", async () => {
    check("refresh без токена 401", (await cloud("POST", "/api/auth/refresh")).status === 401);
    check("refresh кривий токен 401", (await cloud("POST", "/api/auth/refresh", { token: "abc.def.ghi" })).status === 401);
    const exp = signJwtExpired({ id: id.a, email: "a@reg.test", role: "viewer" });
    const re = await cloud("POST", "/api/auth/refresh", { token: exp });
    check("refresh прострочений токен 401", re.status === 401, desc(re));
    const r = await cloud("POST", "/api/auth/refresh", { token: T.a });
    check("refresh 200 {token, user}", r.status === 200 && typeof r.data.token === "string" && r.data.user?.email === "a@reg.test"
      && String(r.data.user?.id) === String(id.a) && r.data.user?.role === "viewer", desc(r));
    const claims = JSON.parse(Buffer.from(String(r.data?.token).split(".")[1] || "", "base64url").toString() || "{}");
    check("refresh: новий токен на повний термін (7 д)", claims.exp - claims.iat === 7 * 86400, JSON.stringify(claims));
    check("refresh: новий токен діє", (await cloud("GET", "/api/auth/me", { token: r.data?.token })).data?.email === "a@reg.test");
    const ghost = signJwt({ id: "000000000000000000000000", email: "ghost@reg.test", role: "admin" });
    check("refresh неіснуючого користувача 401", (await cloud("POST", "/api/auth/refresh", { token: ghost })).status === 401);
  });

  await step("підтвердження email", async () => {
    const u = await db.collection("users").findOne({ email: "a@reg.test" });
    const r = await cloud("GET", "/api/auth/verify-email?token=" + u.verificationToken);
    check("verify-email 200", r.status === 200, desc(r));
    check("me: emailVerified", (await cloud("GET", "/api/auth/me", { token: T.a })).data.emailVerified === true);
    check("verify-email повторно 400", (await cloud("GET", "/api/auth/verify-email?token=" + u.verificationToken)).status === 400);
  });

  await step("зміна пароля", async () => {
    check("change-password неправильний поточний 400",
      (await cloud("POST", "/api/auth/change-password", { token: T.c, body: { currentPassword: "nope-nope", newPassword: "NewPass-c1" } })).status === 400);
    const r = await cloud("POST", "/api/auth/change-password", { token: T.c, body: { currentPassword: P.c, newPassword: "NewPass-c1" } });
    check("change-password 200", r.status === 200, desc(r));
    check("вхід новим паролем", !!(await login(CLOUD, "c@reg.test", "NewPass-c1")));
    check("старий пароль не діє", !(await login(CLOUD, "c@reg.test", P.c)));
    P.c = "NewPass-c1";
  });

  await step("відновлення пароля", async () => {
    const r = await cloud("POST", "/api/auth/forgot-password", { body: { email: "b@reg.test" } });
    check("forgot-password 200", r.status === 200, desc(r));
    check("forgot-password невідомий email 200 (без розкриття)", (await cloud("POST", "/api/auth/forgot-password", { body: { email: "zz@reg.test" } })).status === 200);
    const u = await db.collection("users").findOne({ email: "b@reg.test" });
    check("resetToken записано", !!u?.resetToken);
    check("reset-password неправильний токен 400", (await cloud("POST", "/api/auth/reset-password", { body: { token: "bad", password: "Reset-b-1" } })).status === 400);
    const rr = await cloud("POST", "/api/auth/reset-password", { body: { token: u.resetToken, password: "Reset-b-1" } });
    check("reset-password 200", rr.status === 200, desc(rr));
    check("вхід після скидання", !!(await login(CLOUD, "b@reg.test", "Reset-b-1")));
    P.b = "Reset-b-1";
    T.b = await login(CLOUD, "b@reg.test", P.b);
  });

  await step("push-token і telegram-link", async () => {
    check("push-token без поля 400", (await cloud("POST", "/api/auth/push-token", { token: T.c, body: {} })).status === 400);
    check("push-token 200", (await cloud("POST", "/api/auth/push-token", { token: T.c, body: { token: "ExponentPushToken[reg]" } })).status === 200);
    const t = await cloud("POST", "/api/auth/telegram-link", { token: T.a });
    check("telegram-link: 6-значний код", /^\d{6}$/.test(t.data?.code || ""), desc(t));
    check("telegram-link DELETE 200", (await cloud("DELETE", "/api/auth/telegram-link", { token: T.a })).status === 200);
  });

  await step("адмінка", async () => {
    await db.collection("users").updateOne({ email: "a@reg.test" }, { $set: { role: "admin" } });
    T.a = await login(CLOUD, "a@reg.test", P.a);
    check("не-адмін: admin/users 403", (await cloud("GET", "/api/admin/users", { token: T.b })).status === 403);
    const u = await cloud("GET", "/api/admin/users", { token: T.a });
    check("admin/users 200", u.status === 200 && Array.isArray(u.data) && u.data.length === 3, desc(u));
    check("admin/users без паролів", Array.isArray(u.data) && u.data.every((x) => !("password" in x)));
    const inv = await cloud("POST", "/api/admin/invite", { token: T.a, body: { email: "d@reg.test", role: "member" } });
    check("invite 200", inv.status === 200, desc(inv));
    check("invite дубль 409", (await cloud("POST", "/api/admin/invite", { token: T.a, body: { email: "d@reg.test" } })).status === 409);
    check("invite погана роль 400", (await cloud("POST", "/api/admin/invite", { token: T.a, body: { email: "e@reg.test", role: "root" } })).status === 400);
    const d = await db.collection("users").findOne({ email: "d@reg.test" });
    check("refresh запрошеного, але не активованого 401",
      (await cloud("POST", "/api/auth/refresh", { token: signJwt({ id: String(d._id), email: "d@reg.test", role: "member" }) })).status === 401);
    const g = await cloud("GET", "/api/auth/accept-invite/" + d.inviteToken);
    check("accept-invite GET", g.status === 200 && g.data.email === "d@reg.test", desc(g));
    check("accept-invite короткий пароль 400", (await cloud("POST", "/api/auth/accept-invite/" + d.inviteToken, { body: { password: "123" } })).status === 400);
    const ap = await cloud("POST", "/api/auth/accept-invite/" + d.inviteToken, { body: { password: "Invite-d-1" } });
    check("accept-invite POST + token", ap.status === 200 && ap.data.token, desc(ap));
    check("вхід запрошеного", !!(await login(CLOUD, "d@reg.test", "Invite-d-1")));
    check("accept-invite повторно 400", (await cloud("POST", "/api/auth/accept-invite/" + d.inviteToken, { body: { password: "Invite-d-2" } })).status === 400);
    const pr = await cloud("PATCH", "/api/admin/users/" + id.b, { token: T.a, body: { role: "member" } });
    check("змінити роль", pr.status === 200 && pr.data.role === "member", desc(pr));
    check("погана роль 400", (await cloud("PATCH", "/api/admin/users/" + id.b, { token: T.a, body: { role: "god" } })).status === 400);
    check("aiAgentAccess", (await cloud("PATCH", "/api/admin/users/" + id.a, { token: T.a, body: { aiAgentAccess: true } })).data?.aiAgentAccess === true);
    check("settings PUT адмін", (await cloud("PUT", "/api/settings", { token: T.a, body: { apkUrl: "https://reg.test/app.apk" } })).data?.apkUrl === "https://reg.test/app.apk");
    check("settings PUT не-адмін 403", (await cloud("PUT", "/api/settings", { token: T.b, body: { apkUrl: "x" } })).status === 403);
    check("settings GET бачить зміну", (await cloud("GET", "/api/settings")).data?.apkUrl === "https://reg.test/app.apk");
    check("admin/telegram 200", (await cloud("GET", "/api/admin/telegram", { token: T.a })).status === 200);
    const dId = (await db.collection("users").findOne({ email: "d@reg.test" }))._id.toString();
    check("видалити користувача", (await cloud("DELETE", "/api/admin/users/" + dId, { token: T.a })).status === 200);
    check("видалити себе 400", (await cloud("DELETE", "/api/admin/users/" + id.a, { token: T.a })).status === 400);
    check("видалений не входить", !(await login(CLOUD, "d@reg.test", "Invite-d-1")));
    check("refresh видаленого 401", (await cloud("POST", "/api/auth/refresh", { token: ap.data?.token })).status === 401);
    const ra = await cloud("POST", "/api/auth/refresh", { token: T.a });
    check("refresh бере свіжу роль з бази", ra.status === 200 && ra.data.user?.role === "admin", desc(ra));
  });

  await step("трекери", async () => {
    const t = await cloud("POST", "/api/trackers", { token: T.a, body: { name: "Авто", imei: "111111" } });
    check("створити трекер", [200, 201].includes(t.status) && t.data.imei === "111111", desc(t));
    id.tracker = t.data._id;
    check("список a = 1", (await cloud("GET", "/api/trackers", { token: T.a })).data?.length === 1);
    check("список b = 0", (await cloud("GET", "/api/trackers", { token: T.b })).data?.length === 0);
    check("b не змінює чужий трекер", (await cloud("PATCH", "/api/trackers/" + id.tracker, { token: T.b, body: { name: "x" } })).status === 404);
    const p = await cloud("PATCH", "/api/trackers/" + id.tracker, { token: T.a, body: { name: "Авто-2" } });
    check("перейменувати трекер", p.status === 200 && p.data.name === "Авто-2", desc(p));
    check("трекери без токена 401", (await cloud("GET", "/api/trackers")).status === 401);
  });

  const sockets = {};
  await step("socket.io і TCP-точки", async () => {
    sockets.anon = await sock(null);
    check("анонімний сокет відхилено", !sockets.anon.ok);
    sockets.bad = await sock("not-a-jwt");
    check("сокет із зіпсованим токеном відхилено", !sockets.bad.ok);
    for (const u of ["a", "b", "c"]) sockets[u] = await sock(T[u]);
    check("сокети a/b/c підключено", sockets.a.ok && sockets.b.ok && sockets.c.ok);
    await tcpSend("POST /track?id=111111&lat=50.0&lon=36.2&speed=10&bearing=90 HTTP/1.1");
    check("власник отримав точку (POST-формат)", await waitFor(() => sockets.a.got.location.includes("111111")));
    await wait(300);
    check("інший користувач точку не отримав", !sockets.b.got.location.includes("111111"));
    await tcpSend("*HQ,111111,V1,120000,A,5000.0000,N,03612.0000,E,10,90,261126,FFFFFBFF#");
    await waitFor(() => sockets.a.got.location.filter((x) => x === "111111").length >= 2);
    const hq = await db.collection("logs").findOne({ imei: "111111", raw: /HQ/ });
    check("HQ-формат розібрано", hq && Math.abs(hq.latitude - 50.0) < 0.01 && Math.abs(hq.longitude - 36.2) < 0.01, JSON.stringify(hq));
    const before = await db.collection("logs").countDocuments();
    await tcpSend("hello garbage");
    await wait(300);
    check("сміття по TCP ігнорується", (await db.collection("logs").countDocuments()) === before);
  });

  await step("логи", async () => {
    const l = await cloud("GET", "/api/logs?imei=111111", { token: T.a });
    check("логи власника ≥ 2", l.status === 200 && l.data.length >= 2, desc(l));
    check("логи чужого трекера 403", (await cloud("GET", "/api/logs?imei=111111", { token: T.b })).status === 403);
    const lt = await cloud("GET", "/api/logs/latest", { token: T.a });
    check("logs/latest", lt.status === 200 && JSON.stringify(lt.data).includes("111111"), desc(lt));
    const ph = await cloud("POST", "/api/logs/phone", { token: T.b, body: { latitude: 49.99, longitude: 36.23, speed: 2 } });
    check("точка з телефону 201", ph.status === 201, desc(ph));
    check("трекер телефону створено автоматично", (await cloud("GET", "/api/trackers", { token: T.b })).data?.some((t) => t.imei === "phone-" + id.b));
    check("телефон без координат 400", (await cloud("POST", "/api/logs/phone", { token: T.b, body: {} })).status === 400);
  });

  await step("геозони", async () => {
    const z = await cloud("POST", "/api/zones", { token: T.a, body: { name: "Дім", lat: 50.0, lng: 36.2, radius: 500 } });
    check("створити зону 201", z.status === 201, desc(z));
    id.zone = z.data._id;
    check("зона без полів 400", (await cloud("POST", "/api/zones", { token: T.a, body: { name: "x" } })).status === 400);
    check("зони b = 0", (await cloud("GET", "/api/zones", { token: T.b })).data?.length === 0);
    await tcpSend("POST /track?id=111111&lat=50.0005&lon=36.2005&speed=1 HTTP/1.1");
    await wait(600);
    await tcpSend("POST /track?id=111111&lat=51.0&lon=37.0&speed=1 HTTP/1.1");
    const ok = await waitFor(async () => (await db.collection("zoneevents").countDocuments({ imei: "111111" })) >= 2);
    const ev = await db.collection("zoneevents").find({ imei: "111111" }).sort({ createdAt: 1 }).toArray();
    check("геозона: вхід, потім вихід", ok && ev[0]?.event === "enter" && ev[1]?.event === "exit", JSON.stringify(ev.map((e) => e.event)));
    const zp = await cloud("PATCH", "/api/zones/" + id.zone, { token: T.a, body: { radius: 800 } });
    check("змінити зону", zp.status === 200 && zp.data.radius === 800, desc(zp));
    check("b не змінює чужу зону", (await cloud("PATCH", "/api/zones/" + id.zone, { token: T.b, body: { radius: 1 } })).status === 404);
  });

  await step("чат", async () => {
    const g = await cloud("POST", "/api/chat/messages", { token: T.a, body: { text: "загальне-1" } });
    check("загальне повідомлення 201", g.status === 201, desc(g));
    check("загальне дійшло до b і c", await waitFor(() => sockets.b.got.chat.includes("загальне-1") && sockets.c.got.chat.includes("загальне-1")));
    await cloud("POST", "/api/chat/messages", { token: T.a, body: { text: "особисте-1", recipientId: id.b } });
    check("особисте дійшло до b", await waitFor(() => sockets.b.got.chat.includes("особисте-1")));
    await wait(300);
    check("особисте НЕ дійшло до c", !sockets.c.got.chat.includes("особисте-1"));
    const un = await cloud("GET", "/api/chat/unread", { token: T.b });
    check("непрочитані b від a = 1", un.status === 200 && un.data.some((x) => String(x._id) === id.a && x.count === 1), desc(un));
    const pm = await cloud("GET", "/api/chat/messages?recipientId=" + id.a, { token: T.b });
    check("діалог b↔a", pm.status === 200 && pm.data.length === 1 && pm.data[0].text === "особисте-1", desc(pm));
    check("після читання непрочитаних 0", (await cloud("GET", "/api/chat/unread", { token: T.b })).data?.length === 0);
    const gm = await cloud("GET", "/api/chat/messages", { token: T.c });
    check("загальний чат: лише загальні", gm.status === 200 && gm.data.length === 1 && gm.data[0].text === "загальне-1", desc(gm));
    const us = await cloud("GET", "/api/chat/users?q=b@", { token: T.a });
    check("пошук користувачів", us.status === 200 && us.data.length === 1 && us.data[0].email === "b@reg.test", desc(us));
  });
  for (const s of Object.values(sockets)) s?.s?.close();

  // 23.12.2026: порядок і дати, видалення свого повідомлення, файли-вкладення
  await step("чат: порядок", async () => {
    const now = Date.now();
    // вставка «не по черзі»: пізніше вставлене має старіший час
    await db.collection("chatmessages").insertMany([
      { senderId: new ObjectId(id.b), senderEmail: "b@reg.test", recipientId: null, text: "порядок-2", read: false, deletedAt: null, createdAt: new Date(now - 60000), updatedAt: new Date(now - 60000) },
      { senderId: new ObjectId(id.a), senderEmail: "a@reg.test", recipientId: null, text: "порядок-1", read: false, deletedAt: null, createdAt: new Date(now - 120000), updatedAt: new Date(now - 120000) },
    ]);
    await cloud("POST", "/api/chat/messages", { token: T.a, body: { text: "порядок-3" } });
    const gm = await cloud("GET", "/api/chat/messages", { token: T.c });
    const t = textsOf(gm).filter((x) => x.startsWith("порядок-") || x === "загальне-1");
    check("чат: хронологічно — старі вгорі, нові внизу", JSON.stringify(t) === JSON.stringify(["порядок-1", "порядок-2", "загальне-1", "порядок-3"]), JSON.stringify(t));
    check("чат: createdAt не спадає", chronological(gm.data), desc(gm));
    const lim = await cloud("GET", "/api/chat/messages?limit=2", { token: T.c });
    check("чат: limit бере НАЙНОВІШІ й теж хронологічно", JSON.stringify(textsOf(lim)) === JSON.stringify(["загальне-1", "порядок-3"]), desc(lim));
  });

  await step("чат: видалення", async () => {
    const m = await cloud("POST", "/api/chat/messages", { token: T.a, body: { text: "видалити-мене" } });
    const mid = m.data?._id;
    check("видалення: чуже 403", (await cloud("DELETE", "/api/chat/messages/" + mid, { token: T.b })).status === 403);
    check("видалення: без входу 401", (await cloud("DELETE", "/api/chat/messages/" + mid)).status === 401);
    check("видалення: кривий id 404", (await cloud("DELETE", "/api/chat/messages/xyz", { token: T.a })).status === 404);
    const d = await cloud("DELETE", "/api/chat/messages/" + mid, { token: T.a });
    check("видалення: своє 200", d.status === 200, desc(d));
    check("видалення: зникло з загального чату", !textsOf(await cloud("GET", "/api/chat/messages", { token: T.c })).includes("видалити-мене"));
    check("видалення: повторно 404", (await cloud("DELETE", "/api/chat/messages/" + mid, { token: T.a })).status === 404);
    const row = await db.collection("chatmessages").findOne({ _id: new ObjectId(mid) });
    check("видалення: м'яке — deletedAt є, текст прибрано", row?.deletedAt instanceof Date && row.text === "", JSON.stringify(row));
    const pm = await cloud("POST", "/api/chat/messages", { token: T.a, body: { text: "особисте-для-видалення", recipientId: id.b } });
    check("видалення: чуже особисте третій особі 404", (await cloud("DELETE", "/api/chat/messages/" + pm.data?._id, { token: T.c })).status === 404);
    check("видалення: отримувач не видаляє чуже 403", (await cloud("DELETE", "/api/chat/messages/" + pm.data?._id, { token: T.b })).status === 403);
    await cloud("DELETE", "/api/chat/messages/" + pm.data?._id, { token: T.a });
    const un = await cloud("GET", "/api/chat/unread", { token: T.b });
    check("видалення: видалене не рахується непрочитаним", un.status === 200 && !un.data.some((x) => String(x._id) === id.a), desc(un));
  });

  await step("чат: файли", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(3000)]);
    const up = await uploadChat(CLOUD, T.a, png, "фото дня.png", "image/png", "?text=" + encodeURIComponent("підпис"));
    const att = up.data?.attachment;
    check("файли: завантаження 201", up.status === 201 && att?.name === "фото дня.png" && att?.size === png.length && att?.mime === "image/png", `${up.status} ${up.buf.toString().slice(0, 200)}`);
    check("файли: url з токеном ?ct=", /^\/api\/chat\/files\/[a-f0-9]{24}\?ct=/.test(att?.url || ""), att?.url);
    check("файли: підпис у тексті", up.data?.text === "підпис");
    const dl = await rawReq(CLOUD, "GET", att?.url || "/x");
    check("файли: скачування за ?ct= без входу", dl.status === 200 && dl.buf.equals(png), `${dl.status} ${dl.buf.length}`);
    check("файли: картинка — inline, image/png", dl.type.startsWith("image/png") && dl.disp.startsWith("inline"), `${dl.type} | ${dl.disp}`);
    const bare = att ? `/api/chat/files/${att.fileId}` : "/x";
    check("файли: без токена й входу 401", (await rawReq(CLOUD, "GET", bare)).status === 401);
    check("файли: кривий ct 401", (await rawReq(CLOUD, "GET", bare + "?ct=abc")).status === 401);
    check("файли: звичайний JWT як ct не діє", (await rawReq(CLOUD, "GET", bare + "?ct=" + encodeURIComponent(T.a))).status === 401);
    check("файли: сесія учасника (загальний чат) 200", (await rawReq(CLOUD, "GET", bare, { token: T.c })).status === 200);
    const ctTok = new URLSearchParams((att?.url || "?").split("?")[1]).get("ct");
    check("файли: ct не є сесією (GET messages 401)", (await cloud("GET", "/api/chat/messages", { token: ctTok })).status === 401);

    const html = Buffer.from("<script>alert(1)</script>");
    const h = await uploadChat(CLOUD, T.a, html, "evil.html", "text/html", "?recipientId=" + id.b);
    const hatt = h.data?.attachment;
    check("файли: особисте з файлом 201", h.status === 201 && h.data?.recipientId === id.b, desc(h));
    check("файли: ct одного файлу не відкриває інший", (await rawReq(CLOUD, "GET", `/api/chat/files/${hatt?.fileId}?ct=${encodeURIComponent(ctTok)}`)).status === 401);
    const hd = await rawReq(CLOUD, "GET", hatt?.url || "/x");
    check("файли: html віддається лише як завантаження", hd.status === 200 && hd.disp.startsWith("attachment") && !hd.type.includes("html"), `${hd.type} | ${hd.disp}`);
    check("файли: чужий особистий файл третій особі 404", (await rawReq(CLOUD, "GET", `/api/chat/files/${hatt?.fileId}`, { token: T.c })).status === 404);
    check("файли: отримувач бачить особистий файл", (await rawReq(CLOUD, "GET", `/api/chat/files/${hatt?.fileId}`, { token: T.b })).status === 200);
    check("файли: порожній 400", (await uploadChat(CLOUD, T.a, Buffer.alloc(0), "x.txt", "text/plain")).status === 400);
    check("файли: без входу 401", (await uploadChat(CLOUD, null, Buffer.from("x"), "x.txt", "text/plain")).status === 401);
    const big = await uploadChat(CLOUD, T.a, Buffer.alloc(20 * 1024 * 1024 + 1), "big.bin", "application/octet-stream");
    check("файли: понад 20 МБ — 413 JSON", big.status === 413 && /20 МБ/.test(big.data?.error || ""), `${big.status} ${big.buf.toString().slice(0, 120)}`);
    const gm = await cloud("GET", "/api/chat/messages", { token: T.c });
    const inList = (gm.data || []).find((m) => m._id === up.data?._id);
    check("файли: у списку — вкладення з url", inList?.attachment?.fileId === att?.fileId && inList?.attachment?.url === att?.url, desc(gm));
    const del = await cloud("DELETE", "/api/chat/messages/" + up.data?._id, { token: T.a });
    check("файли: видалення повідомлення з файлом", del.status === 200 && (await rawReq(CLOUD, "GET", att?.url || "/x")).status === 404);
    await cloud("DELETE", "/api/chat/messages/" + h.data?._id, { token: T.a });
    await cloud("GET", "/api/chat/messages?recipientId=" + id.a, { token: T.b }); // b прочитав усе від a
  });

  await step("задачі", async () => {
    const c0 = await cloud("GET", "/api/tasks/categories", { token: T.a });
    check("категорії за замовчуванням (5)", c0.status === 200 && c0.data.length === 5, desc(c0));
    check("додати категорію", (await cloud("POST", "/api/tasks/categories", { token: T.a, body: { name: "тест" } })).data?.includes("тест"));
    check("дубль категорії 400", (await cloud("POST", "/api/tasks/categories", { token: T.a, body: { name: "тест" } })).status === 400);
    check("видалити категорію", !(await cloud("DELETE", "/api/tasks/categories/" + encodeURIComponent("тест"), { token: T.a })).data?.includes("тест"));
    const t = await cloud("POST", "/api/tasks", { token: T.a, body: { title: "Задача-1", category: "авто", priority: "high" } });
    check("створити задачу 201", t.status === 201 && t.data.column === "idea", desc(t));
    check("задача без назви 400", (await cloud("POST", "/api/tasks", { token: T.a, body: {} })).status === 400);
    const p = await cloud("PATCH", "/api/tasks/" + t.data._id, { token: T.a, body: { column: "done", title: "Задача-1" } });
    check("перемістити задачу", p.status === 200 && p.data.column === "done", desc(p));
    check("b не змінює чужу задачу", (await cloud("PATCH", "/api/tasks/" + t.data._id, { token: T.b, body: { title: "x" } })).status === 404);
    const cm = await cloud("POST", `/api/tasks/${t.data._id}/comments`, { token: T.a, body: { text: "коментар" } });
    check("коментар", cm.status === 200 && cm.data.comments.length === 1, desc(cm));
    const dc = await cloud("DELETE", `/api/tasks/${t.data._id}/comments/${cm.data.comments[0]._id}`, { token: T.a });
    check("видалити коментар", dc.status === 200 && dc.data.comments.length === 0, desc(dc));
    check("список задач b порожній", (await cloud("GET", "/api/tasks", { token: T.b })).data?.length === 0);
    check("видалити задачу", (await cloud("DELETE", "/api/tasks/" + t.data._id, { token: T.a })).status === 200);
    check("список задач a порожній", (await cloud("GET", "/api/tasks", { token: T.a })).data?.length === 0);
  });

  await step("синхронізація і черга telegram", async () => {
    check("sync без секрету 401", (await cloud("GET", "/api/sync")).status === 401);
    const s = await cloud("GET", "/api/sync", { headers: { "x-sync-secret": SYNC_SECRET } });
    check("sync з секретом", s.status === 200 && s.data.logs.count >= 3 && s.data.trackers.length >= 2 && s.data.users.length === 3, desc(s));
    check("sync віддає хеші паролів", s.data?.users?.every((u) => /^\$2[aby]\$/.test(u.password)));
    check("telegram/queue без секрету 401", (await cloud("POST", "/api/telegram/queue", { body: { telegramId: "1", text: "x" } })).status === 401);
    const q = await cloud("POST", "/api/telegram/queue", { headers: { "x-sync-secret": SYNC_SECRET }, body: { telegramId: "42", text: "з черги" } });
    check("telegram/queue з секретом", q.status === 200 && q.data.status === "pending", desc(q));
    check("telegram/queue GET", (await cloud("GET", "/api/telegram/queue", { token: T.a })).data?.some((m) => m.text === "з черги"));
  });

  await step("бекап", async () => {
    const r = await fetch(CLOUD + "/api/admin/backup", { headers: { Authorization: "Bearer " + T.a } });
    const j = await r.json();
    check("backup: JSON із колекціями", r.status === 200 && ["logs", "trackers", "zones", "users", "zoneevents"].every((k) => Array.isArray(j.collections?.[k])));
    check("backup: дані на місці", j.collections?.users?.length === 3 && j.collections?.zoneevents?.length >= 2);
    check("backup не-адмін 403", (await cloud("GET", "/api/admin/backup", { token: T.b })).status === 403);
  });

  await step("AI-агент (без мережі)", async () => {
    check("агент без доступу 403", (await cloud("POST", "/api/agent/chat", { token: T.c, body: { message: "hi" } })).status === 403);
    check("агент без ключа 503", (await cloud("POST", "/api/agent/chat", { token: T.a, body: { message: "hi" } })).status === 503);
  });

  // Критичні вади з рецензії 26.11 (#6–#8). Окремий користувач e — щоб на вразливій версії
  // захоплення акаунта не зачепило a/b/c, з якими працюють інші фази.
  await step("безпека: NoSQL-ін'єкція в токенах (#6)", async () => {
    const r = await cloud("POST", "/api/auth/register", { body: { email: "e@reg.test", password: "Victim-e-1" } });
    const tE = r.data?.token;
    await cloud("POST", "/api/auth/forgot-password", { body: { email: "e@reg.test" } });
    const inj = await cloud("POST", "/api/auth/reset-password", { body: { token: { $ne: null }, password: "Hacked-e-1" } });
    check("reset-password: токен-об'єкт 400", inj.status === 400, desc(inj));
    check("reset-password: пароль жертви не змінено", !(await login(CLOUD, "e@reg.test", "Hacked-e-1")) && !!(await login(CLOUD, "e@reg.test", "Victim-e-1")));
    const inj2 = await cloud("POST", "/api/auth/reset-password", { body: { token: { $gt: "" }, password: "Hacked-e-2" } });
    check("reset-password: $gt 400", inj2.status === 400, desc(inj2));
    const ve = await cloud("GET", "/api/auth/verify-email?token[$ne]=x");
    check("verify-email: ?token[$ne]= 400", ve.status === 400, desc(ve));
    check("verify-email: e не підтверджено", (await cloud("GET", "/api/auth/me", { token: tE })).data?.emailVerified !== true);
    check("forgot-password: email-об'єкт 400", (await cloud("POST", "/api/auth/forgot-password", { body: { email: { $ne: null } } })).status === 400);
    check("login: email-об'єкт 400", (await cloud("POST", "/api/auth/login", { body: { email: { $ne: null }, password: "x" } })).status === 400);
    // справжній токен із бази досі працює
    await cloud("POST", "/api/auth/forgot-password", { body: { email: "e@reg.test" } });
    const u = await db.collection("users").findOne({ email: "e@reg.test" });
    check("reset-password рядковим токеном 200", (await cloud("POST", "/api/auth/reset-password", { body: { token: u.resetToken, password: "Victim-e-2" } })).status === 200);
    check("verify-email рядковим токеном 200", (await cloud("GET", "/api/auth/verify-email?token=" + u.verificationToken)).status === 200);
  });

  await step("безпека: логи лише свої (#7)", async () => {
    const all = await cloud("GET", "/api/logs", { token: T.b });
    check("logs без imei: 200", all.status === 200, desc(all));
    check("logs без imei: немає чужих точок", Array.isArray(all.data) && !all.data.some((l) => l.imei === "111111"), desc(all));
    check("logs без imei: свої є", Array.isArray(all.data) && all.data.some((l) => l.imei === "phone-" + id.b), desc(all));
    const own = await cloud("GET", "/api/logs", { token: T.a });
    check("logs без imei: власник бачить свої", Array.isArray(own.data) && own.data.some((l) => l.imei === "111111"), desc(own));
    const inj = await cloud("GET", "/api/logs?imei[$ne]=x", { token: T.b });
    check("logs ?imei[$ne]=: немає чужих точок", inj.status === 400 || (Array.isArray(inj.data) && !inj.data.some((l) => l.imei === "111111")), desc(inj));
  });

  await step("безпека: черга telegram лише admin (#8)", async () => {
    const q = await cloud("GET", "/api/telegram/queue", { token: T.b });
    check("telegram/queue GET не-адмін 403", q.status === 403, desc(q));
    check("telegram/queue GET без токена 401", (await cloud("GET", "/api/telegram/queue")).status === 401);
  });

  await fitnessChecks(T.a);

  fs.writeFileSync(`${OUT}/full-users.json`, JSON.stringify({ a: P.a, b: P.b, c: P.c }));
}

// ───────────────────────────── модуль «Форма» ─────────────────────────────
async function fitnessChecks(adminToken) {
  const T = {};
  for (const u of ["f1", "f2"]) {
    await cloud("POST", "/api/auth/register", { body: { email: `${u}@reg.test`, password: "Fit-pass-1" } });
    T[u] = await login(CLOUD, `${u}@reg.test`, "Fit-pass-1");
  }

  await step("форма: доступ і бібліотека", async () => {
    check("fitness без токена 401", (await cloud("GET", "/api/fitness/plan")).status === 401);
    const lib = await cloud("GET", "/api/fitness/library", { token: T.f1 });
    check("library: вправи й тренування", lib.status === 200 && lib.data.exercises?.length > 20 && lib.data.workouts?.upperA, desc(lib));
    // 23.12.2026: анімація «як робити» для кожної вправи (файли — cloud/web/public/fitness/anim)
    check("library: у кожної вправи є анімація", lib.data?.exercises?.every((e) => /^\/fitness\/anim\/[a-z0-9_]+\.gif$/.test(e.anim)), desc(lib));
    const pa = await cloud("GET", "/api/fitness/plan?date=2026-12-24", { token: T.f1 });
    check("plan: ранкові вправи з id для анімації", pa.data?.daily?.morningEx?.length === pa.data?.daily?.morning?.length
      && pa.data?.workouts?.[0]?.items?.every((i) => i.anim), desc(pa));
    const pr = await cloud("GET", "/api/fitness/profile", { token: T.f1 });
    check("profile: типові цілі 96/50/12", pr.status === 200 && pr.data.goals?.weight === 96 && pr.data.goals?.pushups === 50 && pr.data.goals?.pullups === 12, desc(pr));
  });

  await step("форма: план дня", async () => {
    const p = await cloud("GET", "/api/fitness/plan?date=2026-12-23", { token: T.f1 });
    check("plan 23.12: тести верху", p.status === 200 && p.data.workouts?.[0]?.key === "testUpper", desc(p));
    check("plan: щоденний мінімум і кроки 8000", p.data?.daily?.stepsGoal === 8000 && p.data.daily.morning?.length >= 5, desc(p));
    check("plan без дати (сьогодні) 200", (await cloud("GET", "/api/fitness/plan", { token: T.f1 })).status === 200);
    check("plan кривої дати 400", (await cloud("GET", "/api/fitness/plan?date=2026-13-45x", { token: T.f1 })).status === 400);
    check("plan date[$ne] 400", (await cloud("GET", "/api/fitness/plan?date[$ne]=x", { token: T.f1 })).status === 400);
    const sc = await cloud("GET", "/api/fitness/schedule?from=2026-12-28&to=2027-01-03", { token: T.f1 });
    check("schedule тиждень 1: 7 днів", sc.status === 200 && sc.data.days?.length === 7 && sc.data.days[0].titles[0].startsWith("Верх А"), desc(sc));
  });

  await step("форма: показники дня", async () => {
    const r = await cloud("PUT", "/api/fitness/days/2026-12-23", { token: T.f1, body: { weight: 106.2, bpSys: 128, bpDia: 80, restingHr: 79, knee: 0, kneeSwelling: false, note: "старт" } });
    check("day PUT 200", r.status === 200 && r.data.weight === 106.2, desc(r));
    const r2 = await cloud("PUT", "/api/fitness/days/2026-12-23", { token: T.f1, body: { steps: 8500 } });
    check("day PUT частково не затирає інші поля", r2.data?.weight === 106.2 && r2.data?.steps === 8500, desc(r2));
    check("day: вага-рядок «105,5» приймається", (await cloud("PUT", "/api/fitness/days/2026-12-24", { token: T.f1, body: { weight: "105,5" } })).data?.weight === 105.5);
    check("day: коліно 11 → 400", (await cloud("PUT", "/api/fitness/days/2026-12-24", { token: T.f1, body: { knee: 11 } })).status === 400);
    check("day: оператор Mongo → 400", (await cloud("PUT", "/api/fitness/days/2026-12-24", { token: T.f1, body: { weight: { $gt: 0 } } })).status === 400);
    check("day: невідоме поле ігнорується", (await cloud("PUT", "/api/fitness/days/2026-12-24", { token: T.f1, body: { userId: "000000000000000000000000" } })).status === 200);
    const own = await db.collection("fitnessdays").countDocuments({ date: "2026-12-24" });
    check("day: userId не підмінено", own === 1 && (await db.collection("fitnessdays").findOne({ date: "2026-12-24" })).userId.toString() !== "000000000000000000000000");
    const f2 = await cloud("GET", "/api/fitness/days", { token: T.f2 });
    check("days: чужі показники не видно", f2.status === 200 && f2.data.length === 0, desc(f2));
    const pl = await cloud("GET", "/api/fitness/plan?date=2026-12-23", { token: T.f1 });
    check("plan містить показники дня", pl.data?.day?.weight === 106.2, desc(pl));
  });

  let wid;
  await step("форма: ціль кроків за реальним темпом", async () => {
    // окремий користувач f2 і дати поза фазою 1 — щоб не зачепити інші перевірки
    const p0 = await cloud("GET", "/api/fitness/plan?date=2027-03-01", { token: T.f2 });
    check("кроки: без записів — ціль програми 10000", p0.data?.daily?.stepsGoal === 10000 && !p0.data.daily.stepsNote, desc(p0));
    await cloud("PUT", "/api/fitness/days/2027-03-01", { token: T.f2, body: { steps: 700 } });
    const p1 = await cloud("GET", "/api/fitness/plan?date=2027-03-02", { token: T.f2 });
    check("кроки: 700 → ціль 3000 з поясненням", p1.data?.daily?.stepsGoal === 3000 && /700/.test(p1.data.daily.stepsNote || ""), desc(p1));
    await cloud("PUT", "/api/fitness/days/2027-03-02", { token: T.f2, body: { steps: 6000 } });
    const p2 = await cloud("GET", "/api/fitness/plan?date=2027-03-03", { token: T.f2 });
    check("кроки: середнє 3350 → 5000", p2.data?.daily?.stepsGoal === 5000, desc(p2));
    await cloud("PUT", "/api/fitness/days/2027-03-03", { token: T.f2, body: { steps: 30000 } });
    const p3 = await cloud("GET", "/api/fitness/plan?date=2027-03-04", { token: T.f2 });
    check("кроки: не більше цілі програми", p3.data?.daily?.stepsGoal === 10000 && !p3.data.daily.stepsNote, desc(p3));
    check("кроки: свій день не входить у середнє", (await cloud("GET", "/api/fitness/plan?date=2027-03-01", { token: T.f2 })).data?.daily?.stepsGoal === 10000);
  });

  await step("форма: додатково зробив", async () => {
    const d = "2027-03-10";
    const p0 = await cloud("GET", `/api/fitness/plan?date=${d}`, { token: T.f2 });
    const opts = p0.data?.extras?.options || [];
    check("додатково: у плані список вправ (відтискання, підтягування, планка, вис)", ["pushup", "pullup", "plank", "hang"].every((x) => opts.some((o) => o.ex === x)) && p0.data.extras.items.length === 0, desc(p0));
    const a = await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "pushup", reps: 12 } });
    check("додатково: відтискання 12 → 201", a.status === 201 && a.data?.items?.[0]?.reps === 12, desc(a));
    await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "pushup", reps: "10" } });
    const h = await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "hang", sec: 25 } });
    const tp = h.data?.totals?.find((t) => t.ex === "pushup"), th = h.data?.totals?.find((t) => t.ex === "hang");
    check("додатково: підсумок 22 відтискання за 2 підходи, вис 25 с", tp?.reps === 22 && tp?.sets === 2 && th?.sec === 25 && th?.reps === 0, desc(h));
    check("додатково: невідома вправа 400", (await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "rm_rf", reps: 1 } })).status === 400);
    check("додатково: вис без секунд 400", (await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "hang", reps: 5 } })).status === 400);
    check("додатково: оператор Mongo 400", (await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "pushup", reps: { $gt: 0 } } })).status === 400);
    check("додатково: 0 повторів 400", (await cloud("POST", "/api/fitness/extras", { token: T.f2, body: { date: d, ex: "pushup", reps: 0 } })).status === 400);
    check("додатково: чужі не видно", (await cloud("GET", `/api/fitness/extras/${d}`, { token: T.f1 })).data?.items?.length === 0);
    const id = h.data.items.find((x) => x.ex === "hang")._id;
    check("додатково: DELETE чужим 404", (await cloud("DELETE", `/api/fitness/extras/${id}`, { token: T.f1 })).status === 404);
    const del = await cloud("DELETE", `/api/fitness/extras/${id}`, { token: T.f2 });
    check("додатково: DELETE → лишились 2 відтискання", del.status === 200 && del.data?.items?.length === 2 && !del.data.totals.some((t) => t.ex === "hang"), desc(del));
    const p1 = await cloud("GET", `/api/fitness/plan?date=${d}`, { token: T.f2 });
    check("додатково: план дня повертає записи", p1.data?.extras?.items?.length === 2, desc(p1));
  });

  await step("форма: порада тренера — кнопка «Оновити»", async () => {
    check("порада: без доступу до AI 403", (await cloud("POST", "/api/fitness/coach/draft", { token: T.f2, body: { date: "2027-03-10" } })).status === 403);
    const sv = await cloud("PUT", "/api/fitness/profile", { token: T.f2, body: { coachNote: "Тестова порада", coachNoteBy: "ai" } });
    check("порада: збереження ставить дату й автора", sv.status === 200 && sv.data.coachNote === "Тестова порада" && sv.data.coachNoteBy === "ai" && !!sv.data.coachNoteAt, desc(sv));
    const pl = await cloud("GET", "/api/fitness/plan?date=2027-03-10", { token: T.f2 });
    check("порада: план дня віддає дату оновлення", pl.data?.coachNote === "Тестова порада" && !!pl.data.coachNoteAt, desc(pl));
    const sv2 = await cloud("PUT", "/api/fitness/profile", { token: T.f2, body: { coachNote: "Своя", coachNoteBy: "hacker" } });
    check("порада: чужий автор → user", sv2.data?.coachNoteBy === "user", desc(sv2));
    if (!adminToken) return;
    // дати доступ до AI користувачу f2 (у нього є показники, кроки й «додатково») — щоб зібрати контекст поради
    const users = await cloud("GET", "/api/admin/users", { token: adminToken });
    const f2 = users.data?.find?.((u) => u.email === "f2@reg.test");
    await cloud("PATCH", "/api/admin/users/" + f2?._id, { token: adminToken, body: { aiAgentAccess: true } });
    check("порада: крива дата 400", (await cloud("POST", "/api/fitness/coach/draft", { token: T.f2, body: { date: "xx" } })).status === 400);
    check("порада: wish-об'єкт 400", (await cloud("POST", "/api/fitness/coach/draft", { token: T.f2, body: { date: "2027-03-10", wish: { $gt: "" } } })).status === 400);
    const d = await cloud("POST", "/api/fitness/coach/draft", { token: T.f2, body: { date: "2027-03-10", wish: "більше ходьби" } });
    check("порада: дані зібрано, без ключа API — 503", d.status === 503 && /ANTHROPIC_API_KEY/.test(d.data?.error || ""), desc(d));
  });

  await step("форма: журнал і тести", async () => {
    const t = await cloud("POST", "/api/fitness/workouts", { token: T.f1, body: {
      date: "2026-12-23", type: "testUpper", place: "подвір'я", durationMin: 60, hrAvg: 112, hrMax: 141, knee: 0, back: 1, feeling: 4,
      test: { pullups: 7, pushups: 18, plankSec: 75 },
      exercises: [{ name: "Підтягування", sets: [7] }, { name: "Відтискання", sets: [18] }],
    } });
    check("workout POST 201", t.status === 201 && t.data.test?.pullups === 7, desc(t));
    wid = t.data?._id;
    const p = await cloud("GET", "/api/fitness/plan?date=2026-12-28", { token: T.f1 });
    const items = p.data?.workouts?.[0]?.items || [];
    check("план Верх А з тестів: підтягування 5 × 4", items[0]?.dose === "5 підходів × 4", items[0]?.dose);
    check("план Верх А з тестів: відтискання по 9", /× 9;/.test(items[2]?.dose || ""), items[2]?.dose);
    const pB = await cloud("GET", "/api/fitness/plan?date=2026-12-31", { token: T.f1 });
    check("план Верх Б: 3 драбини, обсяг 54 по 7", pB.data?.workouts?.[0]?.items?.[0]?.dose === "3 драбини" && /54 разів підходами по 7/.test(pB.data.workouts[0].items[2].dose), JSON.stringify(pB.data?.workouts?.[0]?.items?.map((i) => i.dose)));
    check("план без тестів — «за тестом»", /за тестом/.test((await cloud("GET", "/api/fitness/plan?date=2026-12-28", { token: T.f2 })).data?.workouts?.[0]?.items?.[0]?.dose || ""));
    check("workout: без дати 400", (await cloud("POST", "/api/fitness/workouts", { token: T.f1, body: { type: "upperA" } })).status === 400);
    check("workout: test-оператор 400", (await cloud("POST", "/api/fitness/workouts", { token: T.f1, body: { date: "2026-12-24", test: { pullups: { $gt: 1 } } } })).status === 400);
    const up = await cloud("PUT", `/api/fitness/workouts/${wid}`, { token: T.f1, body: { date: "2026-12-23", type: "testUpper", comment: "лікті ок" } });
    check("workout PUT 200", up.status === 200 && up.data.comment === "лікті ок" && up.data.test?.pullups === 7, desc(up));
    check("workout PUT чужий 404", (await cloud("PUT", `/api/fitness/workouts/${wid}`, { token: T.f2, body: { date: "2026-12-23" } })).status === 404);
    check("workout DELETE чужий 404", (await cloud("DELETE", `/api/fitness/workouts/${wid}`, { token: T.f2 })).status === 404);
    check("workouts: чужі не видно", (await cloud("GET", "/api/fitness/workouts", { token: T.f2 })).data?.length === 0);
    check("workout DELETE кривий id 400", (await cloud("DELETE", "/api/fitness/workouts/xyz", { token: T.f1 })).status === 400);
    // 23.12.2026: власник випадково додав «Тести верху» двічі — дубль видаляється, чужий — ні, оригінал лишається
    const dup = await cloud("POST", "/api/fitness/workouts", { token: T.f1, body: { date: "2026-12-23", type: "testUpper", comment: "дубль" } });
    check("workout: дубль створено (попередження — на клієнті)", dup.status === 201, desc(dup));
    const sameDay = await cloud("GET", "/api/fitness/workouts?from=2026-12-23&to=2026-12-23", { token: T.f1 });
    check("workouts за дату: видно обидва записи (для попередження про дубль)", sameDay.data?.filter?.((x) => x.type === "testUpper").length === 2, desc(sameDay));
    check("workout DELETE дубля чужим 404", (await cloud("DELETE", `/api/fitness/workouts/${dup.data?._id}`, { token: T.f2 })).status === 404);
    const delDup = await cloud("DELETE", `/api/fitness/workouts/${dup.data?._id}`, { token: T.f1 });
    check("workout DELETE свого дубля 200", delDup.status === 200 && delDup.data?.ok, desc(delDup));
    const after = await cloud("GET", "/api/fitness/workouts?from=2026-12-23&to=2026-12-23", { token: T.f1 });
    check("workout: після видалення дубля лишився оригінал", after.data?.length === 1 && after.data[0]._id === wid, desc(after));
    check("workout DELETE вже видаленого 404", (await cloud("DELETE", `/api/fitness/workouts/${dup.data?._id}`, { token: T.f1 })).status === 404);
  });

  await step("форма: відмітки «зроблено» й інструменти заміру", async () => {
    const p = await cloud("GET", "/api/fitness/plan?date=2026-12-29", { token: T.f1 });
    check("plan: checks порожній масив", Array.isArray(p.data?.checks) && p.data.checks.length === 0, desc(p));
    const items = p.data?.workouts?.[0]?.items || [];
    const tool = (id) => items.find((i) => i.ex === id)?.tool;
    check("tool: «стілець» — утримання 3 × 45 с", tool("wall_sit")?.kind === "hold" && tool("wall_sit").sec === 45 && tool("wall_sit").sets === 3, JSON.stringify(tool("wall_sit")));
    check("tool: бокова планка — на бік", tool("side_plank")?.kind === "hold" && tool("side_plank").sides === true, JSON.stringify(tool("side_plank")));
    check("tool: присідання — підходи 4 × 12, відпочинок 90 с", tool("box_squat")?.kind === "sets" && tool("box_squat").sets === 4 && tool("box_squat").reps === 12 && tool("box_squat").rest === 90, JSON.stringify(tool("box_squat")));
    check("tool: ходьба — секундомір", tool("walk_z2")?.kind === "stopwatch");
    check("tool: ранкова зарядка — інструмент для кожного пункту", p.data?.daily?.morningTools?.length === p.data?.daily?.morningEx?.length
      && p.data.daily.morningTools[3]?.kind === "hold" && p.data.daily.morningTools[3].sec === 30 && p.data.daily.morningTools[3].sides, JSON.stringify(p.data?.daily?.morningTools));
    const lib = await cloud("GET", "/api/fitness/library", { token: T.f1 });
    check("library: інструмент у кожної вправи", lib.data?.exercises?.every((e) => ["hold", "stopwatch", "sets", "ladder"].includes(e.tool?.kind)));
    const t1 = (await cloud("GET", "/api/fitness/plan?date=2026-12-23", { token: T.f1 })).data?.workouts?.[0]?.items?.find((i) => i.ex === "plank")?.tool;
    check("tool: планка в тесті «на максимум» — секундомір", t1?.kind === "stopwatch", JSON.stringify(t1));

    const D = "2026-12-29";
    const c1 = await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "m:cat_cow", done: true } });
    check("checks PUT 200", c1.status === 200 && c1.data?.done?.includes("m:cat_cow"), desc(c1));
    await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "m:cat_cow", done: true } });
    await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "w:legsA:3", done: true } });
    const g = await cloud("GET", `/api/fitness/checks/${D}`, { token: T.f1 });
    check("checks: повторна відмітка не дублюється", g.data?.done?.length === 2, desc(g));
    check("plan: містить відмітки дня", (await cloud("GET", `/api/fitness/plan?date=${D}`, { token: T.f1 })).data?.checks?.length === 2);
    check("checks: інша дата порожня", (await cloud("GET", "/api/fitness/checks/2026-12-30", { token: T.f1 })).data?.done?.length === 0);
    check("checks: в іншого користувача порожньо", (await cloud("GET", `/api/fitness/checks/${D}`, { token: T.f2 })).data?.done?.length === 0);
    const un = await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "w:legsA:3", done: false } });
    check("checks: зняти відмітку", un.status === 200 && un.data?.done?.length === 1 && !un.data.done.includes("w:legsA:3"), desc(un));
    check("checks: кривий ключ 400", (await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "$where", done: true } })).status === 400);
    check("checks: ключ-оператор 400", (await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: { $ne: 1 }, done: true } })).status === 400);
    check("checks: done-рядок 400", (await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "steps", done: "так" } })).status === 400);
    check("checks: крива дата 400", (await cloud("GET", "/api/fitness/checks/2026-13-45", { token: T.f1 })).status === 400);
    check("checks без токена 401", (await cloud("GET", `/api/fitness/checks/${D}`)).status === 401);
    // уся зарядка відмічена → «Ранкова зарядка» дня = true; зняли пункт → false
    let last;
    for (const id of p.data.daily.morningEx) last = await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: `m:${id}`, done: true } });
    check("checks: уся зарядка → morningDone", last.data?.day?.morningDone === true && (await cloud("GET", `/api/fitness/plan?date=${D}`, { token: T.f1 })).data?.day?.morningDone === true, desc(last));
    const off = await cloud("PUT", `/api/fitness/checks/${D}`, { token: T.f1, body: { key: "m:hang", done: false } });
    check("checks: зняли пункт зарядки → morningDone false", off.data?.day?.morningDone === false, desc(off));
    check("checks: у колекції userId власника", (await db.collection("fitnesschecks").countDocuments({ date: D })) === 1);
  });

  await step("форма: корекція плану, профіль, прогрес", async () => {
    const o = await cloud("PUT", "/api/fitness/overrides/2027-01-02", { token: T.f1, body: { workouts: ["legsA"], note: "мокро" } });
    check("override: Ноги Б → Ноги А", o.status === 200 && o.data.workouts?.[0]?.key === "legsA" && o.data.overridden, desc(o));
    check("override: невідомий ключ 400", (await cloud("PUT", "/api/fitness/overrides/2027-01-02", { token: T.f1, body: { workouts: ["$where"] } })).status === 400);
    check("override: в іншого користувача без змін", (await cloud("GET", "/api/fitness/plan?date=2027-01-02", { token: T.f2 })).data?.workouts?.[0]?.key === "legsB");
    const back = await cloud("PUT", "/api/fitness/overrides/2027-01-02", { token: T.f1, body: { workouts: [] } });
    check("override: скинути → як у програмі", back.data?.workouts?.[0]?.key === "legsB" && !back.data.overridden, desc(back));
    const pr = await cloud("PUT", "/api/fitness/profile", { token: T.f1, body: { goals: { weight: 95 }, coachNote: "менше бурпі" } });
    check("profile PUT", pr.status === 200 && pr.data.goals.weight === 95 && pr.data.goals.pullups === 12 && pr.data.coachNote === "менше бурпі", desc(pr));
    check("profile: ціль-рядок 400", (await cloud("PUT", "/api/fitness/profile", { token: T.f1, body: { goals: { weight: "x" } } })).status === 400);
    const s = await cloud("GET", "/api/fitness/summary", { token: T.f1 });
    check("summary: тести й прогрес", s.status === 200 && s.data.tests?.pullups === 7 && s.data.series?.weight?.length === 2 && s.data.current?.bmi > 29, desc(s));
    check("summary: прогрес підтягувань 0 (7 < старту 8)", s.data?.progress?.pullups === 0, JSON.stringify(s.data?.progress));
  });
}

// ─────────────────────── сценарій оновлення: крок 1 ───────────────────────
async function seed() {
  const s = { users: {} };
  await step("seed: користувачі", async () => {
    for (const [u, pw] of [["old1", "OldPass-1"], ["old2", "OldPass-2"]]) {
      const r = await cloud("POST", "/api/auth/register", { body: { email: `${u}@reg.test`, password: pw } });
      check(`seed: register ${u}`, r.status === 201, desc(r));
      s.users[u] = { email: `${u}@reg.test`, password: pw, token: r.data.token };
    }
    await db.collection("users").updateOne({ email: "old1@reg.test" }, { $set: { role: "admin", emailVerified: true } });
    s.users.old1.token = await login(CLOUD, "old1@reg.test", "OldPass-1");
  });
  await step("seed: дані", async () => {
    const T = s.users.old1.token;
    const t = await cloud("POST", "/api/trackers", { token: T, body: { name: "Старий", imei: "999999" } });
    check("seed: трекер", [200, 201].includes(t.status), desc(t));
    await cloud("POST", "/api/zones", { token: T, body: { name: "Старий дім", lat: 50.0, lng: 36.2, radius: 500 } });
    await tcpSend("POST /track?id=999999&lat=50.0&lon=36.2&speed=1 HTTP/1.1");
    await wait(400);
    await tcpSend("POST /track?id=999999&lat=51.0&lon=37.0&speed=1 HTTP/1.1");
    await wait(400);
    await cloud("POST", "/api/tasks", { token: T, body: { title: "Стара задача" } });
    await cloud("POST", "/api/chat/messages", { token: T, body: { text: "старе повідомлення" } });
    const counts = {};
    for (const c of ["users", "trackers", "zones", "logs", "tasks", "chatmessages", "zoneevents"]) counts[c] = await db.collection(c).countDocuments();
    s.counts = counts;
    check("seed: логи 2", counts.logs === 2, JSON.stringify(counts));
  });
  fs.writeFileSync(`${OUT}/seed-data.json`, JSON.stringify(s, null, 1));
}

// ─────────────────────── сценарій оновлення: крок 2 ───────────────────────
async function verify() {
  const s = JSON.parse(fs.readFileSync(`${OUT}/seed-data.json`, "utf8"));
  await step("verify: старі паролі", async () => {
    for (const [u, info] of Object.entries(s.users)) {
      const tok = await login(CLOUD, info.email, info.password);
      check(`verify: вхід ${u} паролем, захешованим старою версією`, !!tok);
      info.newToken = tok;
    }
    check("verify: неправильний пароль 401", (await cloud("POST", "/api/auth/login", { body: { email: "old1@reg.test", password: "wrong-pass" } })).status === 401);
    check("verify: старий JWT дійсний", (await cloud("GET", "/api/auth/me", { token: s.users.old2.token })).status === 200);
  });
  await step("verify: дані збереглися", async () => {
    const counts = {};
    for (const c of Object.keys(s.counts)) counts[c] = await db.collection(c).countDocuments();
    check("verify: кількість документів та сама", JSON.stringify(counts) === JSON.stringify(s.counts), `${JSON.stringify(s.counts)} → ${JSON.stringify(counts)}`);
    const T = s.users.old1.newToken;
    check("verify: трекер", (await cloud("GET", "/api/trackers", { token: T })).data?.[0]?.imei === "999999");
    check("verify: логи", (await cloud("GET", "/api/logs?imei=999999", { token: T })).data?.length === 2);
    check("verify: зона", (await cloud("GET", "/api/zones", { token: T })).data?.[0]?.name === "Старий дім");
    check("verify: задача", (await cloud("GET", "/api/tasks", { token: T })).data?.[0]?.title === "Стара задача");
    check("verify: чат", (await cloud("GET", "/api/chat/messages", { token: T })).data?.[0]?.text === "старе повідомлення");
    const ev = await db.collection("zoneevents").find({ imei: "999999" }).sort({ createdAt: 1 }).toArray();
    check("verify: події геозон", ev.map((e) => e.event).join(",") === "enter,exit", ev.map((e) => e.event).join(","));
  });
  await step("verify: нова версія пише нормально", async () => {
    const r = await cloud("POST", "/api/auth/change-password", { token: s.users.old2.newToken, body: { currentPassword: "OldPass-2", newPassword: "NewPass-2" } });
    check("verify: зміна пароля старого користувача", r.status === 200, desc(r));
    check("verify: вхід новим паролем", !!(await login(CLOUD, "old2@reg.test", "NewPass-2")));
    s.users.old2.password = "NewPass-2";
    const n = await cloud("POST", "/api/auth/register", { body: { email: "new1@reg.test", password: "NewUser-1" } });
    check("verify: реєстрація на новій версії", n.status === 201, desc(n));
    const so = await sock(s.users.old1.newToken);
    await tcpSend("POST /track?id=999999&lat=50.0&lon=36.2&speed=1 HTTP/1.1");
    check("verify: точка доходить власнику", await waitFor(() => so.got.location.includes("999999")));
    so.s?.close();
  });
  fs.writeFileSync(`${OUT}/seed-data.json`, JSON.stringify(s, null, 1));
}

// ─────────────────────── local після синхронізації ───────────────────────
async function localPhase() {
  const usersFile = fs.existsSync(`${OUT}/seed-data.json`) ? "seed" : "full";
  const creds = usersFile === "seed"
    ? Object.values(JSON.parse(fs.readFileSync(`${OUT}/seed-data.json`, "utf8")).users).map((u) => [u.email, u.password])
    : Object.entries(JSON.parse(fs.readFileSync(`${OUT}/full-users.json`, "utf8"))).map(([u, p]) => [`${u}@reg.test`, p]);
  await step("local", async () => {
    check("local: status 200", (await local("GET", "/api/status")).status === 200);
    check("local: захищене без токена 401", (await local("GET", "/api/trackers")).status === 401);
    const ok = await waitFor(async () => (await local("POST", "/api/auth/login", { body: { email: creds[0][0], password: creds[0][1] } })).status === 200, 15000);
    check("local: вхід хмарним паролем після синхронізації (bcryptjs ↔ bcrypt)", ok);
    for (const [email, pw] of creds.slice(1)) {
      check(`local: вхід ${email}`, (await local("POST", "/api/auth/login", { body: { email, password: pw } })).status === 200);
    }
    check("local: неправильний пароль 401", (await local("POST", "/api/auth/login", { body: { email: creds[0][0], password: "wrong-pass" } })).status === 401);
    // відновлення пароля на локальному сайті: запит іде в хмару, новий пароль діє одразу
    {
      const lf = await local("POST", "/api/auth/forgot-password", { body: { email: "  " + creds[1][0].toUpperCase() } });
      check("local: forgot-password 200 (передано в хмару)", lf.status === 200, desc(lf));
      check("local: forgot-password без email 400", (await local("POST", "/api/auth/forgot-password", { body: {} })).status === 400);
      check("local: forgot-password email-об'єкт 400", (await local("POST", "/api/auth/forgot-password", { body: { email: { $ne: null } } })).status === 400);
      const cu = await mongo.db("hh").collection("users").findOne({ email: creds[1][0] });
      check("local: forgot-password — хмара записала resetToken", !!cu?.resetToken);
      check("local: reset-password неправильний токен 400", (await local("POST", "/api/auth/reset-password", { body: { token: "bad", password: "Local-reset-1" } })).status === 400);
      check("local: reset-password токен-об'єкт 400", (await local("POST", "/api/auth/reset-password", { body: { token: { $ne: null }, password: "Local-reset-1" } })).status === 400);
      const lr = await local("POST", "/api/auth/reset-password", { body: { token: cu.resetToken, password: "Local-reset-1" } });
      check("local: reset-password 200", lr.status === 200, desc(lr));
      check("local: новий пароль діє одразу після reset", (await local("POST", "/api/auth/login", { body: { email: creds[1][0], password: "Local-reset-1" } })).status === 200);
      // пароль змінили в хмарі (посилання з листа відкриває хмарний сайт) — локальний вхід підтягує його сам
      await cloud("POST", "/api/auth/forgot-password", { body: { email: creds[1][0] } });
      const cu2 = await mongo.db("hh").collection("users").findOne({ email: creds[1][0] });
      check("cloud: reset-password для локального входу 200", (await cloud("POST", "/api/auth/reset-password", { body: { token: cu2.resetToken, password: creds[1][1] } })).status === 200);
      await new Promise((r) => setTimeout(r, 61000)); // повторна синхронізація при вході — не частіше разу на хвилину
      check("local: вхід паролем, щойно зміненим у хмарі", (await local("POST", "/api/auth/login", { body: { email: creds[1][0], password: creds[1][1] } })).status === 200);
    }
    const T = (await local("POST", "/api/auth/login", { body: { email: creds[0][0], password: creds[0][1] } })).data.token;
    const tr = await local("GET", "/api/trackers", { token: T });
    check("local: трекери синхронізовано", tr.status === 200 && tr.data.length >= 1, desc(tr));
    const imei = tr.data?.[0]?.imei;
    const lg = await local("GET", "/api/logs?imei=" + imei, { token: T });
    check("local: логи синхронізовано", lg.status === 200 && lg.data.length >= 1, desc(lg));
    check("local: logs/latest", (await local("GET", "/api/logs/latest", { token: T })).status === 200);
    check("local: зони синхронізовано", (await local("GET", "/api/zones", { token: T })).data?.length >= 1);
    check("local: користувачі", (await local("GET", "/api/users", { token: T })).data?.length >= 2);
    check("local: me", (await local("GET", "/api/auth/me", { token: T })).data?.email === creds[0][0]);
    const lt = await local("POST", "/api/tasks", { token: T, body: { title: "Локальна задача" } });
    check("local: задачі", [200, 201].includes(lt.status), desc(lt));
    const T2 = (await local("POST", "/api/auth/login", { body: { email: creds[1][0], password: creds[1][1] } })).data.token;
    const id1 = (await local("GET", "/api/auth/me", { token: T })).data?._id;
    const id2 = (await local("GET", "/api/auth/me", { token: T2 })).data?._id;
    await local("POST", "/api/chat/messages", { token: T, body: { text: "локальне особисте", recipientId: id2 } });
    const un = await local("GET", "/api/chat/unread", { token: T2 });
    check("local: непрочитані = 1", un.status === 200 && un.data.some((x) => String(x._id) === String(id1) && x.count === 1), desc(un));

    // 22.12.2026: синхронізація перестворювала користувачів з новими _id, і переписка «зникала».
    // Тепер локальний _id = хмарний, а старі повідомлення прив'язуються назад за email.
    const cid1 = (await cloud("GET", "/api/auth/me", { token: await login(CLOUD, creds[0][0], creds[0][1]) })).data?._id;
    check("local чат: локальний _id = хмарний", String(id1) === String(cid1), `${id1} vs ${cid1}`);
    const ldb = mongo.db("hhlocal");
    const staleA = "aaaaaaaaaaaaaaaaaaaaaaaa", staleB = "bbbbbbbbbbbbbbbbbbbbbbbb";
    await ldb.collection("chatmessages").insertMany([
      { senderId: staleA, senderEmail: creds[0][0], recipientId: staleB, text: "старе-до-2", read: false, createdAt: new Date(), updatedAt: new Date() },
      { senderId: staleB, senderEmail: creds[1][0], recipientId: staleA, text: "старе-до-1", read: false, createdAt: new Date(), updatedAt: new Date() },
    ]);
    check("local чат: повторна синхронізація 200", (await local("POST", "/api/sync/trigger")).status === 200);
    const after = await local("GET", "/api/chat/messages?recipientId=" + id2, { token: T });
    const texts = (after.data || []).map((m) => m.text);
    check("local чат: після синхронізації переписка на місці", texts.includes("локальне особисте"), desc(after));
    check("local чат: повідомлення зі старими _id прив'язано назад", texts.includes("старе-до-2") && texts.includes("старе-до-1"), desc(after));
    check("local чат: id користувачів не змінились", (await local("GET", "/api/auth/me", { token: T })).data?._id === id1);
    // сесія зі старим id (видана до виправлення) знаходить людину за email
    const legacy = signJwt({ id: staleA, email: creds[0][0], role: "admin" });
    const lm = await local("GET", "/api/chat/messages?recipientId=" + id2, { token: legacy });
    check("local чат: стара сесія бачить свою переписку", lm.status === 200 && lm.data.some((m) => m.text === "старе-до-2"), desc(lm));

    // 23.12.2026: <img> не надсилає Authorization → знімки камер з окремим токеном ?ct=
    check("local камери: camera-token без входу 401", (await local("GET", "/api/ha/camera-token")).status === 401);
    const ctr = await local("GET", "/api/ha/camera-token", { token: T });
    const ct = ctr.data?.token;
    check("local камери: camera-token з входом", ctr.status === 200 && !!ct, desc(ctr));
    check("local камери: знімок без токенів 401", (await local("GET", "/api/ha/camera/camera.x")).status === 401);
    check("local камери: кривий ct 401", (await local("GET", "/api/ha/camera/camera.x?ct=abc")).status === 401);
    check("local камери: звичайний JWT як ct не діє", (await local("GET", "/api/ha/camera/camera.x?ct=" + encodeURIComponent(T))).status === 401);
    check("local камери: ct не відкриває інші маршрути HA", (await local("GET", "/api/ha/states?ct=" + encodeURIComponent(ct))).status === 401);
    check("local камери: ct не відкриває чужі сутності", (await local("GET", "/api/ha/camera/sensor.x?ct=" + encodeURIComponent(ct))).status === 401);
    const shot = await local("GET", "/api/ha/camera/camera.x?ct=" + encodeURIComponent(ct));
    check("local камери: дійсний ct проходить авторизацію (HA в тесті недосяжний)", shot.status !== 401 && shot.status !== 403, desc(shot));
  });

  // «Форма» на локальному сайті: локальний сервер проксіює /api/fitness у хмару
  // (x-sync-secret + x-hub-user-id), дані — ті самі, що бачить хмара й мобільний застосунок.
  await step("local: форма", async () => {
    const [[e1, p1], [e2, p2]] = creds;
    const L1 = await login(LOCAL, e1, p1), L2 = await login(LOCAL, e2, p2);
    const C1 = await login(CLOUD, e1, p1), C2 = await login(CLOUD, e2, p2);
    check("local форма: без токена 401", (await local("GET", "/api/fitness/plan")).status === 401);
    check("local форма: кривий токен 401", (await local("GET", "/api/fitness/plan", { token: "xxx" })).status === 401);
    const lib = await local("GET", "/api/fitness/library", { token: L1 });
    check("local форма: library", lib.status === 200 && lib.data.exercises?.length > 20, desc(lib));
    const pl = await local("GET", "/api/fitness/plan?date=2026-12-23", { token: L1 });
    check("local форма: plan 23.12", pl.status === 200 && pl.data.workouts?.[0]?.key === "testUpper", desc(pl));
    check("local форма: крива дата 400 (статус хмари проходить)", (await local("GET", "/api/fitness/plan?date=2026-13-45x", { token: L1 })).status === 400);

    const d = await local("PUT", "/api/fitness/days/2026-12-25", { token: L1, body: { weight: 104.4, note: "з локального" } });
    check("local форма: показники дня PUT", d.status === 200 && d.data.weight === 104.4, desc(d));
    const cd = await cloud("GET", "/api/fitness/days?from=2026-12-25&to=2026-12-25", { token: C1 });
    check("local форма: показники видно в хмарі", cd.status === 200 && cd.data.length === 1 && cd.data[0].note === "з локального", desc(cd));
    const me1 = await cloud("GET", "/api/auth/me", { token: C1 });
    check("local форма: записано на хмарний _id користувача", String(cd.data?.[0]?.userId) === String(me1.data?._id), `${cd.data?.[0]?.userId} vs ${me1.data?._id}`);

    const w = await local("POST", "/api/fitness/workouts", { token: L1, body: { date: "2026-12-25", type: "testUpper", test: { pullups: 6, pushups: 15 }, comment: "локально" } });
    check("local форма: журнал POST 201", w.status === 201 && w.data.test?.pullups === 6, desc(w));
    const cw = await cloud("GET", "/api/fitness/workouts", { token: C1 });
    check("local форма: тренування видно в хмарі", cw.status === 200 && cw.data.some((x) => x._id === w.data?._id && x.comment === "локально"), desc(cw));
    const pc = await cloud("PUT", "/api/fitness/profile", { token: C1, body: { coachNote: "з хмари" } });
    const lp = await local("GET", "/api/fitness/profile", { token: L1 });
    check("local форма: зміни з хмари видно локально", pc.status === 200 && lp.status === 200 && lp.data.coachNote === "з хмари", desc(lp));
    const ls = await local("GET", "/api/fitness/summary", { token: L1 });
    check("local форма: summary", ls.status === 200 && ls.data.tests?.pullups === 6, desc(ls));

    // Ізоляція: другий користувач не бачить і не змінює чужого
    const d2 = await local("GET", "/api/fitness/days", { token: L2 });
    check("local форма: чужі показники не видно", d2.status === 200 && !d2.data.some((x) => x.note === "з локального"), desc(d2));
    check("local форма: чужі тренування не видно", !(await local("GET", "/api/fitness/workouts", { token: L2 })).data?.some?.((x) => x._id === w.data?._id));
    check("local форма: чуже тренування PUT 404", (await local("PUT", `/api/fitness/workouts/${w.data?._id}`, { token: L2, body: { date: "2026-12-25" } })).status === 404);
    check("local форма: чуже тренування DELETE 404", (await local("DELETE", `/api/fitness/workouts/${w.data?._id}`, { token: L2 })).status === 404);
    const lc = await local("PUT", "/api/fitness/checks/2026-12-25", { token: L1, body: { key: "steps", done: true } });
    check("local форма: відмітка «зроблено» через локальний сайт", lc.status === 200 && lc.data?.done?.includes("steps"), desc(lc));
    check("local форма: відмітку видно з хмари (телефон)", (await cloud("GET", "/api/fitness/checks/2026-12-25", { token: C1 })).data?.done?.includes("steps"));
    check("local форма: чужі відмітки не видно", (await local("GET", "/api/fitness/checks/2026-12-25", { token: L2 })).data?.done?.length === 0);
    const ldel = await local("DELETE", `/api/fitness/workouts/${w.data?._id}`, { token: L1 });
    check("local форма: своє тренування DELETE 200", ldel.status === 200 && !(await cloud("GET", "/api/fitness/workouts", { token: C1 })).data?.some?.((x) => x._id === w.data?._id), desc(ldel));
    check("local форма: x-hub-user-id від клієнта не підміняє користувача",
      !(await local("GET", "/api/fitness/days", { token: L2, headers: { "x-hub-user-id": String(me1.data?._id), "x-sync-secret": SYNC_SECRET } })).data?.some?.((x) => x.note === "з локального"));
    check("local форма: хмарний токен (мобільний) теж працює через local", (await local("GET", "/api/fitness/profile", { token: C1 })).data?.coachNote === "з хмари");

    // Синхронізація створює локальних користувачів заново (нові _id) — старий локальний токен не ламається
    const tr = await local("POST", "/api/sync/trigger");
    check("local форма: після повторної синхронізації старий токен працює", tr.status === 200 && (await local("GET", "/api/fitness/profile", { token: L1 })).data?.coachNote === "з хмари", desc(tr));

    // Довірений доступ у хмарі: лише правильний секрет і наявний користувач, лише /api/fitness
    const uid1 = String(me1.data?._id);
    check("cloud форма: x-sync-secret без x-hub-user-id 401", (await cloud("GET", "/api/fitness/profile", { headers: { "x-sync-secret": SYNC_SECRET } })).status === 401);
    check("cloud форма: неправильний x-sync-secret 401", (await cloud("GET", "/api/fitness/profile", { headers: { "x-sync-secret": "wrong", "x-hub-user-id": uid1 } })).status === 401);
    check("cloud форма: порожній x-sync-secret 401", (await cloud("GET", "/api/fitness/profile", { headers: { "x-sync-secret": "", "x-hub-user-id": uid1 } })).status === 401);
    check("cloud форма: неправильний секрет + дійсний JWT 401 (секрет перевіряється першим)", (await cloud("GET", "/api/fitness/profile", { token: C2, headers: { "x-sync-secret": "wrong" } })).status === 401);
    check("cloud форма: неіснуючий користувач 401", (await cloud("GET", "/api/fitness/profile", { headers: { "x-sync-secret": SYNC_SECRET, "x-hub-user-id": "000000000000000000000000" } })).status === 401);
    check("cloud форма: кривий x-hub-user-id 401", (await cloud("GET", "/api/fitness/profile", { headers: { "x-sync-secret": SYNC_SECRET, "x-hub-user-id": "{\"$ne\":null}" } })).status === 401);
    const ok = await cloud("GET", "/api/fitness/profile", { headers: { "x-sync-secret": SYNC_SECRET, "x-hub-user-id": uid1 } });
    check("cloud форма: секрет + id → дані саме цього користувача", ok.status === 200 && ok.data.coachNote === "з хмари", desc(ok));
    check("cloud: x-sync-secret не відкриває інші модулі", (await cloud("GET", "/api/tasks", { headers: { "x-sync-secret": SYNC_SECRET, "x-hub-user-id": uid1 } })).status === 401);
  });


  // 23.12.2026: чат локального сайту й хмари (мобільний) — одна переписка: двобічна синхронізація
  await step("local: чат ↔ хмара", async () => {
    const [[e1, p1], [e2, p2]] = creds;
    const L1 = await login(LOCAL, e1, p1), L2 = await login(LOCAL, e2, p2);
    const C1 = await login(CLOUD, e1, p1);
    const trigger = async () => waitFor(async () => (await local("POST", "/api/sync/trigger")).status === 200, 20000);

    const fromCloud = await cloud("POST", "/api/chat/messages", { token: C1, body: { text: "з-хмари" } });
    const fromHome = await local("POST", "/api/chat/messages", { token: L1, body: { text: "з-дому" } });
    check("local чат: синхронізація 200", await trigger());
    const lg = await local("GET", "/api/chat/messages", { token: L1 });
    const cg = await cloud("GET", "/api/chat/messages", { token: C1 });
    check("local чат: хмарне повідомлення дійшло додому (той самий _id)", (lg.data || []).some((m) => m._id === fromCloud.data?._id && m.text === "з-хмари"), desc(lg));
    check("local чат: домашнє повідомлення дійшло в хмару (той самий _id)", (cg.data || []).some((m) => m._id === fromHome.data?._id && m.text === "з-дому"), desc(cg));
    check("local чат: хронологічно", chronological(lg.data), desc(lg));

    check("local чат: чуже повідомлення не видалити 403", (await local("DELETE", "/api/chat/messages/" + fromHome.data?._id, { token: L2 })).status === 403);
    check("local чат: видалення в хмарі 200", (await cloud("DELETE", "/api/chat/messages/" + fromCloud.data?._id, { token: C1 })).status === 200);
    check("local чат: видалення вдома 200", (await local("DELETE", "/api/chat/messages/" + fromHome.data?._id, { token: L1 })).status === 200);
    check("local чат: синхронізація після видалень", await trigger());
    check("local чат: видалене в хмарі зникло вдома", !textsOf(await local("GET", "/api/chat/messages", { token: L1 })).includes("з-хмари"));
    check("local чат: видалене вдома зникло в хмарі", !textsOf(await cloud("GET", "/api/chat/messages", { token: C1 })).includes("з-дому"));

    const homeFile = crypto.randomBytes(5000);
    const hu = await uploadChat(LOCAL, L1, homeFile, "звіт.pdf", "application/pdf");
    check("local файли: завантаження вдома 201", hu.status === 201 && hu.data?.attachment?.size === 5000, `${hu.status} ${hu.buf.toString().slice(0, 160)}`);
    const hdl = await rawReq(LOCAL, "GET", hu.data?.attachment?.url || "/x");
    check("local файли: скачування вдома за ?ct=", hdl.status === 200 && hdl.buf.equals(homeFile) && hdl.disp.startsWith("attachment"), `${hdl.status} ${hdl.disp}`);
    check("local файли: без токена 401", (await rawReq(LOCAL, "GET", `/api/chat/files/${hu.data?.attachment?.fileId}`)).status === 401);
    const cloudFile = crypto.randomBytes(7000);
    const cu = await uploadChat(CLOUD, C1, cloudFile, "з телефона.jpg", "image/jpeg");
    check("local файли: синхронізація", await trigger());
    const cl = await cloud("GET", "/api/chat/messages", { token: C1 });
    const hm = (cl.data || []).find((m) => m._id === hu.data?._id);
    const cdl = await rawReq(CLOUD, "GET", hm?.attachment?.url || "/x");
    check("local файли: домашній файл доступний у хмарі", cdl.status === 200 && cdl.buf.equals(homeFile), `${cdl.status} ${desc(cl)}`);
    const ll = await local("GET", "/api/chat/messages", { token: L1 });
    const cm = (ll.data || []).find((m) => m._id === cu.data?._id);
    const ldl = await rawReq(LOCAL, "GET", cm?.attachment?.url || "/x");
    check("local файли: хмарний файл довантажується вдома", ldl.status === 200 && ldl.buf.equals(cloudFile) && ldl.type.startsWith("image/jpeg"), `${ldl.status} ${ldl.type}`);
    await cloud("DELETE", "/api/chat/messages/" + cu.data?._id, { token: C1 });
    check("local файли: синхронізація видалення", await trigger());
    check("local файли: видалене в хмарі — файл удома 404", (await rawReq(LOCAL, "GET", cm?.attachment?.url || "/x")).status === 404);
  });

  await appChecks(creds);
}

// ─────────────────── «📲 Застосунок»: APK на локальному сервері ───────────────────
// Мінімальний zip (без стиснення) і двійковий AndroidManifest.xml — щоб перевірити читання версії з APK.
function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function makeZip(entries) {
  const parts = [], cds = [];
  let off = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(off, 42);
    parts.push(lh, n, data); cds.push(cd, n);
    off += 30 + n.length + data.length;
  }
  const cdBuf = Buffer.concat(cds);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}
function makeAxml(versionName, versionCode, pkg) {
  const strs = ["versionCode", "versionName", "package", "manifest", versionName, pkg];
  const data = Buffer.concat(strs.map((x) => { const b = Buffer.alloc(4 + x.length * 2); b.writeUInt16LE(x.length, 0); b.write(x, 2, "utf16le"); return b; }));
  const offs = []; let o = 0; for (const x of strs) { offs.push(o); o += 4 + x.length * 2; }
  const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const sp = Buffer.alloc(28 + strs.length * 4);
  sp.writeUInt16LE(0x0001, 0); sp.writeUInt16LE(28, 2); sp.writeUInt32LE(sp.length + padded.length, 4); sp.writeUInt32LE(strs.length, 8);
  sp.writeUInt32LE(28 + strs.length * 4, 20); offs.forEach((x, i) => sp.writeUInt32LE(x, 28 + i * 4));
  const rm = Buffer.alloc(16); rm.writeUInt16LE(0x0180, 0); rm.writeUInt16LE(8, 2); rm.writeUInt32LE(16, 4); rm.writeUInt32LE(0x0101021b, 8); rm.writeUInt32LE(0x0101021c, 12);
  const el = Buffer.alloc(16 + 20 + 3 * 20);
  el.writeUInt16LE(0x0102, 0); el.writeUInt16LE(16, 2); el.writeUInt32LE(el.length, 4); el.writeInt32LE(-1, 12);
  el.writeInt32LE(-1, 16); el.writeUInt32LE(3, 20); el.writeUInt16LE(20, 24); el.writeUInt16LE(20, 26); el.writeUInt16LE(3, 28);
  [[0, -1, 0x10, versionCode], [1, 4, 0x03, 4], [2, 5, 0x03, 5]].forEach(([name, raw, type, val], i) => {
    const a = 36 + i * 20; el.writeInt32LE(-1, a); el.writeUInt32LE(name, a + 4); el.writeInt32LE(raw, a + 8); el.writeUInt16LE(8, a + 12); el[a + 15] = type; el.writeUInt32LE(val, a + 16);
  });
  const body = Buffer.concat([sp, padded, rm, el]);
  const hd = Buffer.alloc(8); hd.writeUInt16LE(0x0003, 0); hd.writeUInt16LE(8, 2); hd.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([hd, body]);
}
async function uploadApk(token, bytes, fields = {}, filename = "app.apk") {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append("file", new Blob([bytes]), filename);
  const r = await fetch(LOCAL + "/api/app/releases", { method: "POST", body: fd, headers: token ? { Authorization: "Bearer " + token } : {} });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
const sha256hex = (b) => crypto.createHash("sha256").update(b).digest("hex");

async function appChecks(creds) {
  await step("local: застосунок (APK)", async () => {
    const [[e1, p1], [e2, p2]] = creds;
    const A = await login(LOCAL, e1, p1), M = await login(LOCAL, e2, p2); // перший — admin
    const l0 = await local("GET", "/api/app/latest");
    check("app: latest до завантаження 404", l0.status === 404 && l0.data?.error === "Ще немає завантаженої версії", desc(l0));
    check("app: download до завантаження 404", (await fetch(LOCAL + "/api/app/download")).status === 404);
    check("app: releases без токена 401", (await local("GET", "/api/app/releases")).status === 401);
    check("app: releases не-адмін 403", (await local("GET", "/api/app/releases", { token: M })).status === 403);

    const apkNew = makeZip([["AndroidManifest.xml", makeAxml("2.3.4", 7, "ua.reg.app")], ["classes.dex", crypto.randomBytes(300000)]]);
    const apkOld = makeZip([["res/x.txt", Buffer.from("без маніфесту")]]);
    check("app: upload без токена 401", (await uploadApk(null, apkNew)).status === 401);
    check("app: upload не-адміном 403", (await uploadApk(M, apkNew)).status === 403);
    const nz = await uploadApk(A, Buffer.from("це не zip"), { versionName: "1", versionCode: 1 });
    check("app: upload не-zip 400", nz.status === 400, desc(nz));
    check("app: upload не .apk 400", (await uploadApk(A, apkNew, {}, "app.zip")).status === 400);
    const nf = new FormData(); nf.append("versionName", "1.0.0");
    check("app: upload без файлу 400", (await fetch(LOCAL + "/api/app/releases", { method: "POST", body: nf, headers: { Authorization: "Bearer " + A } })).status === 400);
    check("app: upload versionCode не число 400", (await uploadApk(A, apkOld, { versionName: "1.0.0", versionCode: "abc" })).status === 400);
    check("app: upload versionCode 0 400", (await uploadApk(A, apkOld, { versionName: "1.0.0", versionCode: 0 })).status === 400);
    const nm = await uploadApk(A, apkOld);
    check("app: без маніфесту й без полів 400", nm.status === 400, desc(nm));

    const up1 = await uploadApk(A, apkNew, { notes: "Нове: оновлення з застосунку" });
    check("app: upload адміном 201, версія з маніфесту", up1.status === 201 && up1.data.versionName === "2.3.4" && up1.data.versionCode === 7, desc(up1));
    check("app: sha256 у відповіді", up1.data?.sha256 === sha256hex(apkNew), desc(up1));
    const up2 = await uploadApk(A, apkOld, { versionName: "1.0.0", versionCode: 3, notes: "стара" });
    check("app: upload старішої версії 201", up2.status === 201 && up2.data.versionCode === 3, desc(up2));

    const l1 = await local("GET", "/api/app/latest");
    check("app: latest = найбільший versionCode", l1.status === 200 && l1.data.versionName === "2.3.4" && l1.data.versionCode === 7
      && l1.data.size === apkNew.length && l1.data.sha256 === sha256hex(apkNew) && l1.data.downloadUrl === "/api/app/download"
      && l1.data.notes === "Нове: оновлення з застосунку" && !!l1.data.uploadedAt, desc(l1));

    const d = await fetch(LOCAL + "/api/app/download");
    const db = Buffer.from(await d.arrayBuffer());
    check("app: download ті самі байти (sha256)", d.status === 200 && sha256hex(db) === sha256hex(apkNew), `HTTP ${d.status}, ${db.length} Б`);
    check("app: download Content-Type apk", d.headers.get("content-type") === "application/vnd.android.package-archive", d.headers.get("content-type"));
    check("app: download Content-Disposition", /attachment; filename="home-hub-2\.3\.4\.apk"/.test(d.headers.get("content-disposition") || ""), d.headers.get("content-disposition"));
    check("app: download Content-Length", d.headers.get("content-length") === String(apkNew.length), d.headers.get("content-length"));
    const rg = await fetch(LOCAL + "/api/app/download", { headers: { Range: "bytes=0-3" } });
    const rb = Buffer.from(await rg.arrayBuffer());
    check("app: download Range 206", rg.status === 206 && rb.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), `HTTP ${rg.status}`);

    const list = await local("GET", "/api/app/releases", { token: A });
    check("app: releases 2, перша актуальна", list.status === 200 && list.data.length === 2 && list.data[0].latest === true && list.data[0].versionCode === 7, desc(list));
    const oldId = list.data?.find?.((x) => x.versionCode === 3)?.id;
    const d2 = await fetch(LOCAL + "/api/app/download/" + oldId);
    check("app: download/:id конкретної версії", d2.status === 200 && sha256hex(Buffer.from(await d2.arrayBuffer())) === sha256hex(apkOld), `HTTP ${d2.status}`);
    check("app: download/:id кривий 404", (await fetch(LOCAL + "/api/app/download/nope")).status === 404);

    check("app: delete не-адмін 403", (await local("DELETE", "/api/app/releases/" + up1.data?.id, { token: M })).status === 403);
    check("app: delete без токена 401", (await local("DELETE", "/api/app/releases/" + up1.data?.id)).status === 401);
    check("app: delete адмін 200", (await local("DELETE", "/api/app/releases/" + up1.data?.id, { token: A })).status === 200);
    const l2 = await local("GET", "/api/app/latest");
    check("app: після видалення latest = попередня", l2.status === 200 && l2.data.versionCode === 3, desc(l2));
    check("app: видалена версія не скачується", (await fetch(LOCAL + "/api/app/download/" + up1.data?.id)).status === 404);
    check("app: delete другої 200", (await local("DELETE", "/api/app/releases/" + oldId, { token: A })).status === 200);
    check("app: delete повторно 404", (await local("DELETE", "/api/app/releases/" + oldId, { token: A })).status === 404);
    check("app: усе видалено → latest 404", (await local("GET", "/api/app/latest")).status === 404);
  });
}

async function waitService(base, path, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(base + path)).status === 200) return; } catch {}
    await wait(500);
  }
  throw new Error(`служба ${base} не піднялась за ${ms / 1000} с`);
}

(async () => {
  try {
    await waitService(CLOUD, "/api/health");
    if (phase === "local") await waitService(LOCAL, "/api/status");
    await openDb();
    if (phase === "full") await full();
    else if (phase === "seed") await seed();
    else if (phase === "verify") await verify();
    else if (phase === "local") await localPhase();
    else if (phase === "fitness") await fitnessChecks();
    else throw new Error("невідома фаза " + phase);
  } catch (e) {
    check("фаза " + phase, false, e?.stack || e);
  } finally {
    await mongo?.close().catch(() => {});
  }
  fs.writeFileSync(`${OUT}/${phase}.json`, JSON.stringify(results, null, 1));
  const bad = results.filter((r) => !r.ok && !r.known);
  const known = results.filter((r) => r.known);
  for (const r of results) console.log(`${r.ok ? "✓" : r.known ? "⚠" : "✗"} ${r.name}${r.ok ? "" : "  — " + (r.known ? "відома вада: " + r.known : r.detail)}`);
  console.log(`\n${phase}: ${results.filter((r) => r.ok).length}/${results.length} пройдено` +
    (known.length ? `, відомих вад ${known.length}` : "") + (bad.length ? `, ПРОВАЛІВ ${bad.length}` : ""));
  process.exit(bad.length ? 1 : 0);
})();
