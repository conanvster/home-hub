const BASE = "/api";

function getToken() {
  const auth = JSON.parse(localStorage.getItem("auth") || "{}");
  return auth?.state?.token;
}

async function request(path, options = {}) {
  const res = await fetch(BASE + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getToken()}`,
      ...options.headers,
    },
  });
  if (!res.ok) {
    let message;
    try {
      const body = await res.json();
      message = body.error || `HTTP ${res.status}`;
    } catch {
      message = `HTTP ${res.status}`;
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export const api = {
  login: (email, password) =>
    request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),

  register: (email, password) =>
    request("/auth/register", { method: "POST", body: JSON.stringify({ email, password }) }),

  forgotPassword: (email) =>
    request("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),

  resetPassword: (token, password) =>
    request("/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) }),

  getTrackers: () => request("/trackers"),

  getLogs: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/logs?${qs}`);
  },

  getLatest: () => request("/logs/latest"),

  // База знань (лише локальний режим — через local-server до хабу на ha.local)
  kbList: () => request("/kb/list"),
  kbSearch: (q) => request(`/kb/search?q=${encodeURIComponent(q)}`),
  kbStats: () => request("/kb/stats"),
  kbFile: (path, folder) => request("/kb/file", { method: "POST", body: JSON.stringify({ path, folder }) }),
  kbGet: (path) => request(`/kb/get?path=${encodeURIComponent(path)}`),
  kbAsk: (question) => request("/kb/ask", { method: "POST", body: JSON.stringify({ question }) }),

  createTracker: (data) =>
    request("/trackers", { method: "POST", body: JSON.stringify(data) }),

  updateTracker: (id, data) =>
    request(`/trackers/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

  deleteTracker: (id) =>
    request(`/trackers/${id}`, { method: "DELETE" }),

  getMe: () => request("/auth/me"),

  generateTelegramLink: () =>
    request("/auth/telegram-link", { method: "POST" }),

  unlinkTelegram: () =>
    request("/auth/telegram-link", { method: "DELETE" }),

  getZones: () => request("/zones"),

  createZone: (data) =>
    request("/zones", { method: "POST", body: JSON.stringify(data) }),

  updateZone: (id, data) =>
    request(`/zones/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

  deleteZone: (id) =>
    request(`/zones/${id}`, { method: "DELETE" }),

  getSyncStatus: () => request("/status"),

  // Admin
  adminGetUsers: () => request("/admin/users"),
  adminUpdateUser: (id, data) =>
    request(`/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  adminDeleteUser: (id) =>
    request(`/admin/users/${id}`, { method: "DELETE" }),
  adminGetTelegram: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/admin/telegram?${qs}`);
  },
  adminRestore: (backup) =>
    request("/admin/restore", { method: "POST", body: JSON.stringify(backup) }),

  // Tasks (Kanban) — local only
  getTasks: () => request("/tasks"),
  createTask: (data) => request("/tasks", { method: "POST", body: JSON.stringify(data) }),
  updateTask: (id, data) => request(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteTask: (id) => request(`/tasks/${id}`, { method: "DELETE" }),
  // Home Assistant
  haStates: () => request("/ha/states"),
  haCameraToken: () => request("/ha/camera-token"),
  haService: (domain, service, data) =>
    request(`/ha/services/${domain}/${service}`, { method: "POST", body: JSON.stringify(data) }),
  haGetDashboard: () => request("/ha/dashboard"),
  haUpdateDashboard: (containers) =>
    request("/ha/dashboard", { method: "PUT", body: JSON.stringify({ containers }) }),

  addComment: (taskId, text) =>
    request(`/tasks/${taskId}/comments`, { method: "POST", body: JSON.stringify({ text }) }),
  deleteComment: (taskId, commentId) =>
    request(`/tasks/${taskId}/comments/${commentId}`, { method: "DELETE" }),
  getCategories: () => request("/tasks/categories"),
  addCategory: (name) => request("/tasks/categories", { method: "POST", body: JSON.stringify({ name }) }),
  deleteCategory: (name) => request(`/tasks/categories/${encodeURIComponent(name)}`, { method: "DELETE" }),

  changePassword: (currentPassword, newPassword) =>
    request("/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),

  adminInvite: (email, role) =>
    request("/admin/invite", { method: "POST", body: JSON.stringify({ email, role }) }),

  // Email verification
  verifyEmail: (token) => request(`/auth/verify-email?token=${token}`),
  resendVerification: () => request("/auth/resend-verification", { method: "POST" }),

  // Chat
  getChatUsers: (q) => request(`/chat/users${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  getChatMessages: (recipientId, limit = 50) =>
    request(`/chat/messages?limit=${limit}${recipientId ? `&recipientId=${recipientId}` : ""}`),
  sendChatMessage: (text, recipientId) =>
    request("/chat/messages", { method: "POST", body: JSON.stringify({ text, recipientId: recipientId || null }) }),
  getChatUnread: () => request("/chat/unread"),
  deleteChatMessage: (id) => request(`/chat/messages/${id}`, { method: "DELETE" }),
  // Файл іде тілом запиту як є (не multipart); назва й тип — у заголовках
  uploadChatFile: (file, recipientId, text) => {
    const qs = new URLSearchParams();
    if (recipientId) qs.set("recipientId", recipientId);
    if (text) qs.set("text", text);
    return request(`/chat/files?${qs}`, {
      method: "POST",
      body: file,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name || "файл"),
        "X-File-Type": file.type || "application/octet-stream",
      },
    });
  },

  // App settings
  getSettings: () => request("/settings"),
  updateSettings: (data) => request("/settings", { method: "PUT", body: JSON.stringify(data) }),

  // AI Agent (local only)
  agentChat: (message, history) =>
    request("/agent/chat", { method: "POST", body: JSON.stringify({ message, history }) }),

  // 💪 Форма (cloud)
  fitLibrary: () => request("/fitness/library"),
  fitPlan: (date) => request(`/fitness/plan${date ? `?date=${date}` : ""}`),
  fitSchedule: (from, to) => request(`/fitness/schedule?from=${from}&to=${to}`),
  fitProfile: () => request("/fitness/profile"),
  fitSaveProfile: (data) => request("/fitness/profile", { method: "PUT", body: JSON.stringify(data) }),
  fitSetOverride: (date, workouts, note) =>
    request(`/fitness/overrides/${date}`, { method: "PUT", body: JSON.stringify({ workouts, note }) }),
  fitDays: (from, to) => request(`/fitness/days?${new URLSearchParams({ ...(from && { from }), ...(to && { to }) })}`),
  fitSaveDay: (date, data) => request(`/fitness/days/${date}`, { method: "PUT", body: JSON.stringify(data) }),
  fitWorkouts: (from, to) => request(`/fitness/workouts${from ? `?${new URLSearchParams({ from, to: to || from })}` : ""}`),
  fitSetCheck: (date, key, done) => request(`/fitness/checks/${date}`, { method: "PUT", body: JSON.stringify({ key, done }) }),
  fitCoachDraft: (date, wish) => request("/fitness/coach/draft", { method: "POST", body: JSON.stringify({ date, wish }) }),
  fitAddExtra: (data) => request("/fitness/extras", { method: "POST", body: JSON.stringify(data) }),
  fitDeleteExtra: (id) => request(`/fitness/extras/${id}`, { method: "DELETE" }),
  fitCreateWorkout: (data) => request("/fitness/workouts", { method: "POST", body: JSON.stringify(data) }),
  fitUpdateWorkout: (id, data) => request(`/fitness/workouts/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  fitDeleteWorkout: (id) => request(`/fitness/workouts/${id}`, { method: "DELETE" }),
  fitSummary: () => request("/fitness/summary"),

  // Local sync trigger
  triggerSync: () => request("/sync/trigger", { method: "POST" }),

  // Local telegram log
  getLocalTelegram: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/telegram?${qs}`);
  },

  // Local users (synced from cloud)
  getLocalUsers: () => request("/users"),

  // «📲 Застосунок» (лише локальний сервер): APK мобільного застосунку
  appLatest: () => request("/app/latest"),
  appReleases: () => request("/app/releases"),
  appDeleteRelease: (id) => request(`/app/releases/${id}`, { method: "DELETE" }),
  // multipart через XHR — щоб бачити прогрес завантаження (fetch його не дає)
  appUploadRelease: (file, fields, onProgress) => new Promise((resolve, reject) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== "" && v != null) fd.append(k, v);
    fd.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/app/releases`);
    xhr.setRequestHeader("Authorization", `Bearer ${getToken()}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const msg = body?.error || (xhr.status === 413 ? "Файл завеликий для сервера (413)" : `HTTP ${xhr.status}`);
      reject(Object.assign(new Error(msg), { status: xhr.status }));
    };
    xhr.onerror = () => reject(new Error("Мережа обірвалась під час завантаження"));
    xhr.ontimeout = () => reject(new Error("Час очікування вичерпано"));
    xhr.send(fd);
  }),

  // Push local data to cloud (disaster recovery)
  startPushToCloud: () => request("/push/start", { method: "POST" }),
  getPushStatus: () => request("/push/status"),
};
