// 화면 꺼짐 방지(Screen Wake Lock) — 통화 중 모두의 아파트 미니앱 화면이 꺼지지 않도록 화면 잠금을 잡아 둔다.
const KEEP_AWAKE_KEY = "allapt_keep_awake";
let screenWakeLock = null;

function keepAwakeWanted() {
  try { return localStorage.getItem(KEEP_AWAKE_KEY) !== "0"; } catch { return true; }
}

function wakeLockSupported() {
  return !!(navigator.wakeLock && typeof navigator.wakeLock.request === "function");
}

async function acquireScreenWakeLock() {
  if (!keepAwakeWanted() || !wakeLockSupported()) return;
  if (document.visibilityState !== "visible") return;
  if (screenWakeLock && !screenWakeLock.released) return;
  try {
    screenWakeLock = await navigator.wakeLock.request("screen");
    screenWakeLock.addEventListener("release", () => { screenWakeLock = null; });
  } catch {
    screenWakeLock = null;
  }
}

function releaseScreenWakeLock() {
  if (!screenWakeLock) return;
  try { screenWakeLock.release(); } catch {}
  screenWakeLock = null;
}

function syncKeepAwakeUi() {
  const btn = $("keep-awake-toggle");
  const hint = $("keep-awake-hint");
  const on = keepAwakeWanted();
  if (btn) {
    btn.setAttribute("aria-checked", on ? "true" : "false");
    btn.classList.toggle("on", on);
  }
  if (hint) {
    if (!wakeLockSupported()) hint.textContent = "이 기기에서는 화면 켜 두기를 쓸 수 없어요";
    else hint.textContent = on ? "켜짐 · 미니앱이 보이는 동안 화면이 꺼지지 않아요" : "꺼짐";
  }
}

const state = {
  tab: sessionStorage.getItem("allapt_tab") || "home",
  board: sessionStorage.getItem("allapt_board") || "community",
  category: "",
  historyKind: "",
  apt: localStorage.getItem("allapt_selected_apartment") || "",
  user: null,
  summary: null,
};

const ROLE_LABEL = {
  SYSTEM_ADMIN: "최고관리자",
  OFFICE_ADMIN: "관리사무소장",
  OFFICE_MANAGER: "관리직원",
  EMERGENCY_COMMITTEE_ADMIN: "비대위 관리자",
  REPRESENTATIVE: "동대표",
  RESIDENT: "입주민",
};

const APPROVAL_LABEL = {
  APPROVED: "승인됨",
  PENDING: "승인 대기",
  REJECTED: "반려됨",
};

const CAT_LABEL = {
  free: "자유",
  market: "장터",
  complaint: "민원",
  gallery: "갤러리",
  archive: "자료실",
};

function $(id) {
  return document.getElementById(id);
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
}

async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.apt) headers["X-Apartment-Code"] = state.apt;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "api/login") {
    showLogin();
    throw new Error(data.message || "로그인이 필요합니다.");
  }
  if (!res.ok) {
    throw new Error(data.message || `요청 실패 (${res.status})`);
  }
  return data;
}

let loginWatch = null;

function stopLoginWatch() {
  if (loginWatch) {
    clearInterval(loginWatch);
    loginWatch = null;
  }
}

// 인트로가 떠 있는 동안에도 피클이 대신 가입·로그인을 끝내면,
// 사용자가 아무것도 누르지 않아도 저절로 대시보드로 넘어가도록 지켜봅니다.
function startLoginWatch() {
  if (loginWatch) return;
  loginWatch = setInterval(async () => {
    try {
      const sess = await fetch("api/session").then((r) => r.json());
      applyTemplateVersion(sess.templateVersion);
      if (!sess.loggedIn) return;
      stopLoginWatch();
      showMain();
      setTab(state.tab || "home");
      await refreshAll();
    } catch {}
  }, 2500);
}

// === 피클로 간편 로그인(1회용 코드) ===
// 코드·요청 ID 는 이 메모리에만 두고 localStorage·sessionStorage·로그에 남기지 않습니다.
// H-1: 3초 고정 폴링 대신 429 면 retryAfterSeconds(서버가 알려 준 초)만큼 쉬었다가 다시 확인하고,
// 30초 넘게 기다리거나 오류가 이어지면 간격을 늘려 같은 IP 의 상태확인 한도를 아낍니다.
const PICKLE_LOGIN_POLL_MS = 3000;
const PICKLE_LOGIN_POLL_SLOW_MS = 5000;
const PICKLE_LOGIN_POLL_SLOW_AFTER_MS = 30000;
const PICKLE_LOGIN_POLL_MAX_MS = 30000;
const PICKLE_LOGIN_BACKOFF_MAX_MS = 15 * 60 * 1000;
const PICKLE_LOGIN_LABEL = "피클 미니앱";
const pickleLogin = {
  requestId: "",
  code: "",
  expiresAt: 0,
  startedAt: 0,
  pollErrors: 0,
  nextPollAt: 0,
  pollTimer: null,
  tickTimer: null,
  verifying: false,
  verifyRetries: 0,
  busy: false,
};

function stopPickleLoginTimers() {
  if (pickleLogin.pollTimer) {
    clearTimeout(pickleLogin.pollTimer);
    pickleLogin.pollTimer = null;
  }
  if (pickleLogin.tickTimer) {
    clearInterval(pickleLogin.tickTimer);
    pickleLogin.tickTimer = null;
  }
}

function nextPickleLoginPollMs() {
  // 오류가 이어지면 3→6→12→24초(최대 30초)로 물러서고, 30초 넘게 대기 중이면 5초 간격으로 확인합니다.
  if (pickleLogin.pollErrors > 0) {
    return Math.min(PICKLE_LOGIN_POLL_MAX_MS, PICKLE_LOGIN_POLL_MS * 2 ** Math.min(pickleLogin.pollErrors, 3));
  }
  if (pickleLogin.startedAt && Date.now() - pickleLogin.startedAt >= PICKLE_LOGIN_POLL_SLOW_AFTER_MS) {
    return PICKLE_LOGIN_POLL_SLOW_MS;
  }
  return PICKLE_LOGIN_POLL_MS;
}

function schedulePickleLoginPoll(delayMs) {
  if (pickleLogin.pollTimer) {
    clearTimeout(pickleLogin.pollTimer);
    pickleLogin.pollTimer = null;
  }
  if (!pickleLogin.requestId || pickleLogin.verifying) return;
  const delay = Math.min(PICKLE_LOGIN_BACKOFF_MAX_MS, Math.max(1000, Number(delayMs) || 0));
  pickleLogin.nextPollAt = Date.now() + delay;
  pickleLogin.pollTimer = setTimeout(() => {
    pickleLogin.pollTimer = null;
    pollPickleLoginStatus();
  }, delay);
}

function setPickleLoginError(msg) {
  const el = $("pickle-login-error");
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("hidden", !msg);
}

function setPickleLoginStatus(msg) {
  const el = $("pickle-login-status");
  if (el) el.textContent = msg || "";
}

function fmtPickleCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function resetPickleLoginState() {
  stopPickleLoginTimers();
  pickleLogin.requestId = "";
  pickleLogin.code = "";
  pickleLogin.expiresAt = 0;
  pickleLogin.startedAt = 0;
  pickleLogin.pollErrors = 0;
  pickleLogin.nextPollAt = 0;
  pickleLogin.verifying = false;
  pickleLogin.verifyRetries = 0;
  pickleLogin.busy = false;
  const codeEl = $("pickle-login-code");
  if (codeEl) codeEl.textContent = "---------";
  const timerEl = $("pickle-login-timer");
  if (timerEl) timerEl.textContent = "5:00";
  setPickleLoginStatus("");
  setPickleLoginError("");
  const copyBtn = $("pickle-login-copy");
  if (copyBtn) {
    copyBtn.disabled = true;
    copyBtn.textContent = "코드 복사";
  }
  const reissueBtn = $("pickle-login-reissue");
  if (reissueBtn) reissueBtn.classList.add("hidden");
}

function closePickleLoginPanel() {
  const panel = $("pickle-login-panel");
  if (panel) panel.classList.add("hidden");
  const btn = $("pickle-login-btn");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function handlePickleLoginExpired(message) {
  stopPickleLoginTimers();
  pickleLogin.requestId = "";
  pickleLogin.code = "";
  pickleLogin.expiresAt = 0;
  pickleLogin.startedAt = 0;
  pickleLogin.pollErrors = 0;
  pickleLogin.nextPollAt = 0;
  pickleLogin.verifying = false;
  const codeEl = $("pickle-login-code");
  if (codeEl) codeEl.textContent = "---------";
  const timerEl = $("pickle-login-timer");
  if (timerEl) timerEl.textContent = "0:00";
  const copyBtn = $("pickle-login-copy");
  if (copyBtn) copyBtn.disabled = true;
  setPickleLoginStatus("");
  setPickleLoginError(message || "코드가 만료됐어요. 새 코드를 받아 주세요.");
  const reissueBtn = $("pickle-login-reissue");
  if (reissueBtn) reissueBtn.classList.remove("hidden");
}

async function pickleLoginJson(path, options = {}) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function tickPickleLoginCountdown() {
  if (!pickleLogin.expiresAt) return;
  const remaining = pickleLogin.expiresAt - Date.now();
  const timerEl = $("pickle-login-timer");
  if (timerEl) timerEl.textContent = fmtPickleCountdown(remaining);
  if (remaining <= 0) handlePickleLoginExpired("시간이 다 됐어요. 새 코드를 받아 주세요.");
}

function resumePickleLoginTimers() {
  if (!pickleLogin.requestId) return;
  if (pickleLogin.expiresAt && pickleLogin.expiresAt <= Date.now()) {
    handlePickleLoginExpired("시간이 다 됐어요. 새 코드를 받아 주세요.");
    return;
  }
  if (!pickleLogin.tickTimer) pickleLogin.tickTimer = setInterval(tickPickleLoginCountdown, 1000);
  if (!pickleLogin.pollTimer) {
    // 패널을 닫았다 열어도 429 로 정해 둔 다음 확인 시각(retryAfterSeconds)은 그대로 지킵니다.
    const wait = pickleLogin.nextPollAt ? pickleLogin.nextPollAt - Date.now() : 0;
    schedulePickleLoginPoll(wait > 0 ? wait : nextPickleLoginPollMs());
  }
  tickPickleLoginCountdown();
}

async function startPickleLogin() {
  if (pickleLogin.busy) return;
  resetPickleLoginState();
  pickleLogin.busy = true;
  setPickleLoginStatus("5분짜리 1회용 코드를 준비하고 있어요…");
  try {
    const { ok, data } = await pickleLoginJson("api/pickle-login/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: PICKLE_LOGIN_LABEL }),
    });
    pickleLogin.busy = false;
    if (!ok || !data.requestId || !data.code) {
      setPickleLoginStatus("");
      setPickleLoginError(data.message || "1회용 코드를 받지 못했어요. 다시 시도해 주세요.");
      const reissueBtn = $("pickle-login-reissue");
      if (reissueBtn) reissueBtn.classList.remove("hidden");
      return;
    }
    pickleLogin.requestId = String(data.requestId);
    pickleLogin.code = String(data.code);
    pickleLogin.expiresAt = Date.parse(data.expiresAt) || Date.now() + 5 * 60 * 1000;
    pickleLogin.startedAt = Date.now();
    pickleLogin.pollErrors = 0;
    pickleLogin.nextPollAt = 0;
    pickleLogin.verifyRetries = 0;
    const codeEl = $("pickle-login-code");
    if (codeEl) codeEl.textContent = pickleLogin.code;
    const copyBtn = $("pickle-login-copy");
    if (copyBtn) copyBtn.disabled = false;
    setPickleLoginError("");
    setPickleLoginStatus("화면에 뜬 코드를 피클에게 말해 주세요. 피클이 확인하면 저절로 로그인돼요.");
    resumePickleLoginTimers();
  } catch {
    pickleLogin.busy = false;
    setPickleLoginStatus("");
    setPickleLoginError("서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    const reissueBtn = $("pickle-login-reissue");
    if (reissueBtn) reissueBtn.classList.remove("hidden");
  }
}

async function pollPickleLoginStatus() {
  if (!pickleLogin.requestId || pickleLogin.verifying) return;
  const requestId = pickleLogin.requestId;
  try {
    const { ok, status, data } = await pickleLoginJson(
      `api/pickle-login/status?requestId=${encodeURIComponent(requestId)}`
    );
    if (pickleLogin.requestId !== requestId) return; // 그 사이 새 코드를 받았다
    if (status === 404 || data.code === "PICKLE_LOGIN_NOT_FOUND") {
      handlePickleLoginExpired("코드를 찾을 수 없어요. 새 코드를 받아 주세요.");
      return;
    }
    if (!ok) {
      pickleLogin.pollErrors += 1;
      if (status === 429) {
        // 서버가 알려 준 retryAfterSeconds 만큼 쉬었다가 다시 확인합니다(없으면 30초).
        const retrySeconds = Number(data.retryAfterSeconds || 0);
        const waitMs = retrySeconds > 0 ? retrySeconds * 1000 : PICKLE_LOGIN_POLL_MAX_MS;
        setPickleLoginStatus(retrySeconds > 0 ? `${Math.ceil(retrySeconds)}초 뒤에 다시 확인할게요…` : "잠시 뒤에 다시 확인할게요…");
        schedulePickleLoginPoll(waitMs);
        return;
      }
      schedulePickleLoginPoll(nextPickleLoginPollMs());
      return; // 일시 오류 — 쉬었다가 다시 확인합니다.
    }
    const recovered = pickleLogin.pollErrors > 0;
    pickleLogin.pollErrors = 0;
    if (recovered) setPickleLoginStatus("화면에 뜬 코드를 피클에게 말해 주세요. 피클이 확인하면 저절로 로그인돼요.");
    const fromServer = data.expiresAt ? Date.parse(data.expiresAt) : NaN;
    if (Number.isFinite(fromServer)) pickleLogin.expiresAt = fromServer;
    // USED 는 approved: true 로도 오기 때문에 승인(APPROVED)보다 먼저 걸러야 합니다.
    if (data.status === "EXPIRED" || data.status === "USED") {
      handlePickleLoginExpired(
        data.status === "USED"
          ? "이미 사용된 코드예요. 새 코드를 받아 주세요."
          : "시간이 다 됐어요. 새 코드를 받아 주세요."
      );
      return;
    }
    if (data.status === "APPROVED") {
      await verifyPickleLogin();
      return;
    }
    schedulePickleLoginPoll(nextPickleLoginPollMs());
  } catch {
    // 네트워크 일시 오류 — 조금 쉬었다가 다음 폴링에서 다시 확인합니다.
    pickleLogin.pollErrors += 1;
    schedulePickleLoginPoll(nextPickleLoginPollMs());
  }
}

function retryPickleLoginVerify(code, requestId) {
  pickleLogin.verifyRetries += 1;
  setTimeout(() => {
    if (pickleLogin.code !== code || pickleLogin.requestId !== requestId) return;
    pickleLogin.verifying = false;
    verifyPickleLogin();
  }, 1500);
}

async function verifyPickleLogin() {
  if (pickleLogin.verifying || !pickleLogin.code || !pickleLogin.requestId) return;
  pickleLogin.verifying = true;
  stopPickleLoginTimers(); // 확인하는 동안 폴링·카운트다운을 멈춥니다.
  setPickleLoginError("");
  setPickleLoginStatus("승인됐어요. 로그인 중…");
  const code = pickleLogin.code;
  const requestId = pickleLogin.requestId;
  let status = 0;
  let data = {};
  try {
    const res = await pickleLoginJson("api/pickle-login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, requestId }),
    });
    status = res.status;
    data = res.data || {};
    if (res.ok && data.loggedIn) {
      // 성공 — 메모리의 코드를 즉시 지우고 대시보드로 들어갑니다(토큰은 app.py 서버 세션에만 있음).
      resetPickleLoginState();
      closePickleLoginPanel();
      rememberLogin(true);
      showMain();
      setTab("home");
      await refreshAll();
      return;
    }
  } catch {
    status = 0;
  }
  pickleLogin.verifying = false;
  if (status === 409 && (data.code === "PICKLE_LOGIN_NOT_APPROVED" || data.status === "PENDING")) {
    setPickleLoginStatus("아직 피클의 승인이 없어요. 화면에 뜬 코드를 피클에게 말해 주세요.");
    resumePickleLoginTimers();
    return;
  }
  if (status === 0 || status >= 500) {
    if (pickleLogin.verifyRetries < 2) {
      setPickleLoginStatus("로그인 확인을 다시 시도하고 있어요…");
      retryPickleLoginVerify(code, requestId);
      return;
    }
    handlePickleLoginExpired("로그인하지 못했어요. 새 코드를 받아 주세요.");
    return;
  }
  handlePickleLoginExpired(data.message || "로그인하지 못했어요. 새 코드를 받아 주세요.");
}

function showLogin() {
  document.documentElement.classList.remove("resume");
  $("app").classList.add("splash");
  $("intro-view").classList.remove("hidden");
  $("main-view").classList.add("hidden");
  $("top-tabs").classList.add("hidden");
  resetPickleLoginState();
  closePickleLoginPanel();
  startLoginWatch();
}

function showMain({ instant = false } = {}) {
  const intro = $("intro-view");
  const main = $("main-view");

  stopLoginWatch();
  resetPickleLoginState();
  closePickleLoginPanel();

  const reveal = () => {
    intro.classList.add("hidden");
    intro.classList.remove("is-leaving");
    main.classList.remove("hidden");
    $("app").classList.remove("splash");
    $("top-tabs").classList.remove("hidden");
    if (!instant) {
      main.classList.add("fade-in");
      setTimeout(() => main.classList.remove("fade-in"), 500);
    }
  };

  if (instant || intro.classList.contains("hidden")) {
    reveal();
    return;
  }
  intro.classList.add("is-leaving");
  setTimeout(reveal, 760);
}

function setTab(tab) {
  state.tab = tab;
  sessionStorage.setItem("allapt_tab", tab);
  document.querySelectorAll(".tab-panel").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.tab !== tab);
  });
  document.querySelectorAll(".top-tab").forEach((el) => {
    el.classList.toggle("active", el.dataset.tab === tab);
  });
  if (tab === "board") loadBoard();
  if (tab === "history") loadHistory();
  if (tab === "settings") renderSettings();
}

function makeRow(title, meta, tagText, warn, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = onClick ? "row-item" : "row-item row-empty";

  const t = document.createElement("span");
  t.className = "row-title";
  if (tagText) {
    const tag = document.createElement("span");
    tag.className = warn ? "tag tag-warn" : "tag";
    tag.textContent = tagText;
    t.appendChild(tag);
  }
  t.appendChild(document.createTextNode(title || "(제목 없음)"));

  const m = document.createElement("span");
  m.className = "row-meta";
  m.textContent = meta || "";

  btn.appendChild(t);
  btn.appendChild(m);
  if (onClick) {
    btn.addEventListener("click", onClick);
    const chev = document.createElement("span");
    chev.className = "row-chevron";
    chev.setAttribute("aria-hidden", "true");
    chev.textContent = "›";
    btn.appendChild(chev);
  }
  return btn;
}


// 글을 누르면 그 자리에서 아래로 펼쳐 제목·본문·좋아요를 보여 줍니다.
function closeInlineDetails() {
  document.querySelectorAll(".inline-detail").forEach((el) => el.remove());
  document.querySelectorAll(".row-item.is-open").forEach((el) => el.classList.remove("is-open"));
}

async function togglePostDetail(btn, postId) {
  const next = btn.nextElementSibling;
  if (next && next.classList.contains("inline-detail")) {
    next.remove();
    btn.classList.remove("is-open");
    return;
  }
  closeInlineDetails();
  btn.classList.add("is-open");

  const panel = document.createElement("div");
  panel.className = "inline-detail";
  panel.innerHTML = '<p class="inline-loading">불러오는 중…</p>';
  btn.after(panel);

  let post = null;
  try {
    const data = await apiFetch(`api/post/${postId}`);
    post = data.post || data;
  } catch {
    panel.replaceChildren(Object.assign(document.createElement("p"), { className: "inline-loading", textContent: "글을 불러오지 못했어요." }));
    return;
  }
  if (!post) {
    panel.replaceChildren(Object.assign(document.createElement("p"), { className: "inline-loading", textContent: "글을 찾을 수 없어요." }));
    return;
  }

  panel.replaceChildren();

  const meta = document.createElement("p");
  meta.className = "inline-meta";
  meta.textContent = `${(post.author && post.author.name) || "입주민"} · ${fmtDate(post.createdAt)} · 조회 ${post.views ?? 0}`;
  panel.appendChild(meta);

  const body = document.createElement("div");
  body.className = "inline-body";
  (post.contentText || post.content || "").split(/\n+/).forEach((line) => {
    if (!line.trim()) return;
    const p = document.createElement("p");
    p.textContent = line.trim();
    body.appendChild(p);
  });
  panel.appendChild(body);

  const react = document.createElement("div");
  react.className = "inline-react";
  const up = document.createElement("button");
  up.type = "button";
  up.className = "react-btn";
  const down = document.createElement("button");
  down.type = "button";
  down.className = "react-btn";

  const paint = (state) => {
    const r = state || { up: 0, down: 0, mine: null };
    up.textContent = `좋아요 ${r.up ?? 0}`;
    down.textContent = `싫어요 ${r.down ?? 0}`;
    up.classList.toggle("on", r.mine === "UP");
    down.classList.toggle("on", r.mine === "DOWN");
  };
  paint(post.reactions);

  const send = async (value) => {
    up.disabled = true;
    down.disabled = true;
    try {
      const data = await apiFetch(`api/post/${postId}/reaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      post = data.post || post;
      paint(post.reactions);
    } catch (err) {
      let note = panel.querySelector(".inline-note");
      if (!note) {
        note = document.createElement("p");
        note.className = "inline-note";
        react.parentElement.appendChild(note);
      }
      note.textContent = (err && err.message) || "좋아요를 남기지 못했어요.";
    } finally {
      up.disabled = false;
      down.disabled = false;
    }
  };
  up.addEventListener("click", () => send("UP"));
  down.addEventListener("click", () => send("DOWN"));
  react.appendChild(up);
  react.appendChild(down);

  if (Array.isArray(post.comments) && post.comments.length) {
    const cnt = document.createElement("span");
    cnt.className = "inline-comments";
    cnt.textContent = `댓글 ${post.comments.length}`;
    react.appendChild(cnt);
  }
  panel.appendChild(react);
}

function openDetail(kind, title, meta, content, itemId) {
  localStorage.setItem("allapt_selected_item_title", title || "");
  if (itemId) localStorage.setItem("allapt_selected_item_id", String(itemId));
  $("detail-kind").textContent = kind;
  $("detail-title").textContent = title || "";
  $("detail-meta").textContent = meta || "";
  $("detail-content").textContent = content || "내용이 없습니다.";
  $("detail-sheet").classList.remove("hidden");
}

function closeSheet(id) {
  $(id).classList.add("hidden");
}

async function switchApartment(code) {
  state.apt = code;
  localStorage.setItem("allapt_selected_apartment", code);
  await fetch("api/apartment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apartmentCode: code }),
  });
  await refreshAll();
}

function renderApartments() {
  const apts = state.summary?.apartment?.apartments || [];
  const current = state.summary?.apartment?.code || state.apt;
  const chips = $("apt-chips");
  chips.replaceChildren();

  if (apts.length >= 2) {
    chips.classList.remove("hidden");
    apts.forEach((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = a.apartmentCode === current ? "chip active" : "chip";
      b.textContent = a.apartmentName || a.apartmentCode;
      b.addEventListener("click", () => switchApartment(a.apartmentCode));
      chips.appendChild(b);
    });
  } else {
    chips.classList.add("hidden");
  }
}


// 최근 7일 동안 하루에 몇 건씩 있었는지 세어 작은 막대로 그립니다.
function dailyCounts(items, days = 7) {
  const buckets = new Array(days).fill(0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  (items || []).forEach((item) => {
    const raw = item && (item.createdAt || item.updatedAt);
    if (!raw) return;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return;
    d.setHours(0, 0, 0, 0);
    const diff = Math.round((today - d) / 86400000);
    if (diff >= 0 && diff < days) buckets[days - 1 - diff] += 1;
  });
  return buckets;
}

function applyStatSpark(el, buckets) {
  const max = Math.max(1, ...buckets);
  el.replaceChildren();
  buckets.forEach((count, i) => {
    const bar = document.createElement("i");
    const ratio = count / max;
    bar.style.height = `${Math.max(count ? 4 : 2, Math.round(ratio * 16))}px`;
    bar.style.opacity = count ? String(0.28 + 0.62 * ratio) : "0.16";
    bar.title = `${buckets.length - i}일 전 · ${count}건`;
    el.appendChild(bar);
  });
}

function renderHome() {
  const s = state.summary;
  if (!s) return;
  const apt = s.apartment || {};
  $("apt-name").textContent = apt.name || "모두의 아파트";
  const logoEl = $("apt-logo");
  if (logoEl) {
    const aptCode = apt.code || state.apt || "";
    const logoPath = apt.effectiveLogoUrl || apt.logoUrl || "";
    const targetSrc = `api/apt-logo?apt=${encodeURIComponent(aptCode)}&path=${encodeURIComponent(logoPath)}`;
    if (logoEl.getAttribute("data-src") !== targetSrc) {
      logoEl.setAttribute("data-src", targetSrc);
      logoEl.classList.add("is-loading");
      logoEl.onload = () => logoEl.classList.remove("is-loading");
      logoEl.onerror = () => {
        logoEl.onerror = null;
        logoEl.onload = () => logoEl.classList.remove("is-loading");
        logoEl.src = "logo.png";
      };
      logoEl.src = targetSrc;
    }
  }
  const dongHo = apt.building && apt.unitNumber ? `${apt.building}동 ${apt.unitNumber}호` : "동·호 미지정";
  const roleStr = ROLE_LABEL[apt.role] || apt.role || "";
  const appStr = APPROVAL_LABEL[apt.approvalStatus] || "";
  $("apt-meta").textContent = [dongHo, roleStr, appStr].filter(Boolean).join(" · ");

  renderApartments();

  const counts = s.counts || {};
  const stats = [
    ["공지", counts.notices ?? 0, s.notices],
    ["소통", counts.community ?? 0, s.community],
    ["민원", counts.complaints ?? 0, s.complaints],
    ["문서", counts.documents ?? 0, s.documents],
  ];
  const statsEl = $("home-stats");
  statsEl.replaceChildren();
  stats.forEach(([label, num, items]) => {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    const head = document.createElement("div");
    head.className = "stat-head";
    const n = document.createElement("span");
    n.className = "stat-num";
    n.textContent = String(num);
    const l = document.createElement("span");
    l.className = "stat-label";
    l.textContent = label;
    head.appendChild(l);
    head.appendChild(n);
    const spark = document.createElement("div");
    spark.className = "stat-spark";
    applyStatSpark(spark, dailyCounts(items));
    tile.appendChild(head);
    tile.appendChild(spark);
    statsEl.appendChild(tile);
  });

  const emg = (s.notices || []).find((n) => n.isEmergency);
  const emgArea = $("emergency-area");
  emgArea.replaceChildren();
  if (emg) {
    const banner = document.createElement("div");
    banner.className = "emergency-banner";
    banner.textContent = `긴급공지 · ${emg.title}`;
    banner.addEventListener("click", () =>
      openDetail("긴급공지", emg.title, `${emg.authorName || "관리실"} · ${fmtDate(emg.createdAt)}`, emg.contentText, emg.id)
    );
    emgArea.appendChild(banner);
  }

  const noticesEl = $("home-notices");
  noticesEl.replaceChildren();
  (s.notices || []).slice(0, 4).forEach((n) => {
    noticesEl.appendChild(
      makeRow(n.title, `${n.authorName || "관리실"} · ${fmtDate(n.createdAt)}`, n.isEmergency ? "긴급" : "", n.isEmergency, () =>
        openDetail("공지", n.title, `${n.authorName || "관리실"} · ${fmtDate(n.createdAt)}`, n.contentText, n.id)
      )
    );
  });
  if (!noticesEl.children.length) noticesEl.appendChild(makeRow("등록된 공지가 없어요", "", "", false));

  const commEl = $("home-community");
  commEl.replaceChildren();
  (s.community || []).slice(0, 4).forEach((p) => {
    commEl.appendChild(
      makeRow(
        p.title,
        `${p.authorName || "입주민"} · 조회 ${p.views ?? 0} · ${fmtDate(p.createdAt)}`,
        CAT_LABEL[p.category] || p.category,
        false,
        (e) => togglePostDetail(e.currentTarget, p.id)
      )
    );
  });
  if (!commEl.children.length) commEl.appendChild(makeRow("소통공간 글이 없어요", "", "", false));

  const voteEl = $("home-votes");
  voteEl.replaceChildren();
  (s.complaints || []).slice(0, 3).forEach((c) => {
    voteEl.appendChild(
      makeRow(c.title, `${c.authorName || "입주민"} · ${fmtDate(c.createdAt)}`, c.statusLabel || "민원", true, () =>
        openDetail("민원", c.title, `${c.authorName || "입주민"} · ${fmtDate(c.createdAt)}`, c.contentText, c.id)
      )
    );
  });
  if (!voteEl.children.length) voteEl.appendChild(makeRow("진행 중인 민원이 없어요", "", "", false));
}

async function loadBoard() {
  const listEl = $("board-list");
  listEl.replaceChildren(makeRow("불러오는 중...", "", "", false));
  document.querySelectorAll("#board-menu .bm-item").forEach((b) => b.classList.toggle("active", b.dataset.board === state.board));
  $("community-cats").classList.toggle("hidden", state.board !== "community");
  document.querySelectorAll("#community-cats .chip").forEach((c) => c.classList.toggle("active", c.dataset.cat === (state.category || "")));

  try {
    if (state.board === "community") {
      const q = state.category ? `?category=${encodeURIComponent(state.category)}` : "";
      const data = await apiFetch(`api/community${q}`);
      listEl.replaceChildren();
      (data.posts || []).forEach((p) => {
        listEl.appendChild(
          makeRow(
            p.title,
            `${p.authorName || "입주민"} · 조회 ${p.views ?? 0} · ${fmtDate(p.createdAt)}`,
            CAT_LABEL[p.category] || p.category,
            false,
            (e) => togglePostDetail(e.currentTarget, p.id)
          )
        );
      });
    } else if (state.board === "notices") {
      const data = await apiFetch("api/board/notices");
      listEl.replaceChildren();
      (data.posts || []).forEach((n) => {
        listEl.appendChild(
          makeRow(n.title, `${n.authorName || "관리실"} · ${fmtDate(n.createdAt)}`, n.isEmergency ? "긴급" : "공지", n.isEmergency, () =>
            openDetail("공지", n.title, `${n.authorName || "관리실"} · ${fmtDate(n.createdAt)}`, n.contentText || n.excerpt, n.id)
          )
        );
      });
    } else if (state.board === "votes") {
      const data = await apiFetch("api/votes");
      listEl.replaceChildren();
      (data.votes || []).forEach((v) => {
        const meta = `참여 ${v.totalResponses ?? 0}명 · ${v.hasResponded ? "참여 완료" : "미참여"}`;
        const body = (v.options || []).map((o, idx) => `${idx + 1}. ${o}`).join("\n");
        listEl.appendChild(
          makeRow(v.title, meta, v.hasResponded ? "완료" : "진행중", !v.hasResponded, () =>
            openDetail("투표", v.title, meta, body, v.id)
          )
        );
      });
    } else if (state.board === "documents") {
      const data = await apiFetch("api/documents");
      listEl.replaceChildren();
      (data.items || []).forEach((d) => {
        listEl.appendChild(
          makeRow(d.title, `${d.category || "문서"} · ${d.fileName || ""}`, d.box || "", false, () =>
            openDetail("문서함", d.title, `${d.category || ""} · ${d.fileName || ""}`, "AI 도우미에서 이 문서 내용에 대해 질문해 보세요.", d.id)
          )
        );
      });
    }
    if (!listEl.children.length) listEl.appendChild(makeRow("표시할 항목이 없어요", "", "", false));
  } catch (err) {
    listEl.replaceChildren(makeRow(err.message, "", "오류", true));
  }
}

async function loadHistory() {
  const listEl = $("history-list");
  listEl.replaceChildren(makeRow("불러오는 중...", "", "", false));
  try {
    const q = state.historyKind ? `?kind=${encodeURIComponent(state.historyKind)}` : "";
    const data = await apiFetch(`api/history${q}`);
    listEl.replaceChildren();
    (data.items || []).forEach((item) => {
      listEl.appendChild(
        makeRow(
          item.title,
          `${item.label || item.kind} · ${fmtDate(item.occurredAt)}`,
          item.status || "",
          false,
          () => openDetail(item.label || "내 이력", item.title, fmtDate(item.occurredAt), item.detail || item.title, item.id)
        )
      );
    });
    if (!listEl.children.length) listEl.appendChild(makeRow("아직 활동 이력이 없어요", "", "", false));
  } catch (err) {
    listEl.replaceChildren(makeRow(err.message, "", "오류", true));
  }
}

function renderSettings() {
  const s = state.summary;
  if (!s) return;
  const v = s.viewer || {};
  const apt = s.apartment || {};
  const rows = [
    ["이름 · 닉네임", [v.name, v.nickname].filter(Boolean).join(" / ") || "-"],
    ["이메일", v.email || "-"],
    ["현재 단지", apt.name || "-"],
    ["동 · 호", apt.building && apt.unitNumber ? `${apt.building}동 ${apt.unitNumber}호` : "미지정"],
    ["역할 · 상태", `${ROLE_LABEL[apt.role] || apt.role || "-"} · ${APPROVAL_LABEL[apt.approvalStatus] || "-"}`],
  ];
  const prof = $("settings-profile");
  prof.replaceChildren();
  rows.forEach(([k, val]) => {
    const r = document.createElement("div");
    r.className = "kv-row";
    const ks = document.createElement("span");
    ks.className = "kv-k";
    ks.textContent = k;
    const vs = document.createElement("span");
    vs.className = "kv-v";
    vs.textContent = val;
    r.appendChild(ks);
    r.appendChild(vs);
    prof.appendChild(r);
  });

  const card = $("profile-card");
  if (card && !card.dataset.wired) {
    card.dataset.wired = "1";
    const toggle = () => {
      const shown = card.classList.toggle("revealed");
      const hint = $("profile-hint");
      if (hint) hint.textContent = shown ? "다시 누르면 가려짐" : "눌러서 보기";
    };
    card.addEventListener("click", toggle);
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        toggle();
      }
    });
  }

  const aptList = $("settings-apartments");
  aptList.replaceChildren();
  const current = apt.code;
  (apt.apartments || []).forEach((a) => {
    const roleStr = ROLE_LABEL[a.role] || a.role;
    const appStr = APPROVAL_LABEL[a.approvalStatus] || a.approvalStatus;
    const dong = a.building && a.unitNumber ? `${a.building}동 ${a.unitNumber}호` : "";
    const meta = [dong, roleStr, appStr].filter(Boolean).join(" · ");
    aptList.appendChild(
      makeRow(
        a.apartmentName || a.apartmentCode,
        meta,
        a.apartmentCode === current ? "현재" : a.isPrimary ? "기본" : "",
        a.approvalStatus === "PENDING",
        () => {
          if (a.apartmentCode !== current) switchApartment(a.apartmentCode);
        }
      )
    );
  });
}

async function refreshAll() {
  const [sum, unread] = await Promise.all([
    apiFetch("api/summary"),
    apiFetch("api/unread").catch(() => ({ unreadCount: 0 })),
  ]);
  state.summary = sum;
  if (sum?.apartment?.code) {
    state.apt = sum.apartment.code;
    localStorage.setItem("allapt_selected_apartment", state.apt);
  }
  const badge = $("board-badge");
  const cnt = Number(unread.unreadCount || 0);
  if (cnt > 0) {
    badge.textContent = cnt > 99 ? "99+" : String(cnt);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
  renderHome();
  if (state.tab === "board") loadBoard();
  if (state.tab === "history") loadHistory();
  if (state.tab === "settings") renderSettings();
}

function rememberLogin(on) {
  try {
    if (on) localStorage.setItem("allapt_logged_in", "1");
    else localStorage.removeItem("allapt_logged_in");
  } catch {}
}

// 인트로 로고 아래 아주 작은 버전 표기 — app.py TEMPLATE_VERSION 이 /api/load·/api/session 응답의
// templateVersion 으로 온다. manifest.json 은 mini-app create 때 빠질 수 있어 런타임에 읽지 않는다.
function applyTemplateVersion(version) {
  const el = $("template-version");
  const v = typeof version === "string" ? version.trim() : "";
  if (!el || !/^[0-9]+(\.[0-9]+)*$/.test(v)) return;
  const label = `미니앱 v${v}`;
  if (el.textContent !== label) el.textContent = label;
  el.classList.remove("hidden");
}

async function syncTemplateVersion(version) {
  if (typeof version === "string" && version.trim()) {
    applyTemplateVersion(version);
    return;
  }
  try {
    const info = await fetch("api/load").then((r) => r.json());
    applyTemplateVersion(info && info.templateVersion);
  } catch {}
}

const SPLASH_MIN_MS = 2000; // 인트로를 최소 이만큼은 보여 준 뒤 사르르 넘깁니다.
const bootedAt = performance.now();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function boot() {
  if (state.user !== false && state.user) {
    setTab(state.tab);
  }

  try {
    const sess = await fetch("api/session").then((r) => r.json());
    syncTemplateVersion(sess.templateVersion);
    if (!sess.loggedIn) {
      rememberLogin(false);
      showLogin();
      return;
    }
    rememberLogin(true);
    const remaining = SPLASH_MIN_MS - (performance.now() - bootedAt);
    if (remaining > 0) await wait(remaining);
    showMain();
    setTab(state.tab);
    await refreshAll();
  } catch {
    syncTemplateVersion();
    showLogin();
  }
}


function openBoardMenu() {
  const menu = $("board-menu");
  const tab = document.querySelector('.top-tab[data-tab="board"]');
  if (tab) {
    const rect = tab.getBoundingClientRect();
    const width = menu.offsetWidth || 150;
    const maxLeft = window.innerWidth - width - 12;
    menu.style.left = Math.max(12, Math.min(rect.left, maxLeft)) + "px";
    menu.style.top = Math.round(rect.bottom + 8) + "px";
  }
  menu.classList.remove("hidden");
  requestAnimationFrame(() => menu.classList.add("is-open"));
}

function closeBoardMenu() {
  const menu = $("board-menu");
  menu.classList.remove("is-open");
  setTimeout(() => menu.classList.add("hidden"), 160);
}

function boardMenuOpen() {
  return !$("board-menu").classList.contains("hidden");
}

document.addEventListener("DOMContentLoaded", () => {
  // === 인트로 선택 카드: 피클과 가입(안내 펼치기) / 이메일 직접 로그인(제품 펼치기) ===
  const pickleBtn = $("pickle-signup-btn");
  if (pickleBtn) {
    pickleBtn.addEventListener("click", () => {
      const guide = $("pickle-guide");
      const open = guide.classList.toggle("hidden") === false;
      pickleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  const pickleLoginBtn = $("pickle-login-btn");
  if (pickleLoginBtn) {
    pickleLoginBtn.addEventListener("click", () => {
      const panel = $("pickle-login-panel");
      const open = panel.classList.toggle("hidden") === false;
      pickleLoginBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open) {
        stopPickleLoginTimers(); // 닫으면 잠시 멈추고, 다시 열면 이어서 확인합니다.
        return;
      }
      if (!pickleLogin.requestId && !pickleLogin.code) startPickleLogin();
      else resumePickleLoginTimers();
    });
  }

  const pickleCopyBtn = $("pickle-login-copy");
  if (pickleCopyBtn) {
    pickleCopyBtn.addEventListener("click", async () => {
      if (!pickleLogin.code) return;
      const code = pickleLogin.code;
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(code);
          copied = true;
        }
      } catch {}
      if (!copied) {
        try {
          const area = document.createElement("textarea");
          area.value = code;
          area.setAttribute("readonly", "");
          area.style.position = "fixed";
          area.style.opacity = "0";
          document.body.appendChild(area);
          area.select();
          copied = document.execCommand("copy");
          area.remove();
        } catch { copied = false; }
      }
      pickleCopyBtn.textContent = copied ? "복사됐어요" : "길게 눌러 복사해 주세요";
      setTimeout(() => { pickleCopyBtn.textContent = "코드 복사"; }, 1800);
    });
  }

  const pickleReissueBtn = $("pickle-login-reissue");
  if (pickleReissueBtn) {
    pickleReissueBtn.addEventListener("click", () => { startPickleLogin(); });
  }

  $("show-email-login").addEventListener("click", () => {
    const form = $("login-form");
    const open = form.classList.toggle("hidden") === false;
    $("show-email-login").setAttribute("aria-expanded", open ? "true" : "false");
    if (open) $("login-email").focus({ preventScroll: true });
  });

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-error").classList.add("hidden");
    $("login-submit").disabled = true;
    try {
      await apiFetch("api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: $("login-email").value.trim(),
          password: $("login-password").value,
        }),
      });
      $("login-password").value = "";
      rememberLogin(true);
      showMain();
      setTab("home");
      await refreshAll();
    } catch (err) {
      $("login-error").textContent = err.message;
      $("login-error").classList.remove("hidden");
    } finally {
      $("login-submit").disabled = false;
    }
  });

  $("refresh-btn").addEventListener("click", () => refreshAll().catch(() => {}));

  $("logout-btn").addEventListener("click", async () => {
    await fetch("api/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("allapt_selected_apartment");
    state.apt = "";
    state.summary = null;
    rememberLogin(false);
    showLogin();
  });

  document.querySelectorAll(".top-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.tab === "board") {
        const wasBoard = state.tab === "board";
        setTab("board");
        if (wasBoard && boardMenuOpen()) closeBoardMenu();
        else openBoardMenu();
        loadBoard();
        return;
      }
      closeBoardMenu();
      setTab(btn.dataset.tab);
    });
  });

  document.querySelectorAll("#board-menu .bm-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.board = btn.dataset.board;
      sessionStorage.setItem("allapt_board", state.board);
      loadBoard();
      closeBoardMenu();
    });
  });

  window.addEventListener("resize", () => { if (boardMenuOpen()) closeBoardMenu(); });
  window.addEventListener("scroll", () => { if (boardMenuOpen()) closeBoardMenu(); }, { passive: true });

  document.addEventListener("click", (ev) => {
    if (!boardMenuOpen()) return;
    const menu = $("board-menu");
    const tab = document.querySelector('.top-tab[data-tab="board"]');
    if (menu.contains(ev.target) || (tab && tab.contains(ev.target))) return;
    closeBoardMenu();
  });

  document.querySelectorAll("[data-jump-board]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.board = btn.dataset.jumpBoard;
      sessionStorage.setItem("allapt_board", state.board);
      closeBoardMenu();
      setTab("board");
      loadBoard();
    });
  });

  document.querySelectorAll("#community-cats .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.category = btn.dataset.cat;
      document.querySelectorAll("#community-cats .chip").forEach((c) => c.classList.toggle("active", c === btn));
      loadBoard();
      closeBoardMenu();
    });
  });

  document.querySelectorAll("#history-kinds .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.historyKind = btn.dataset.kind;
      document.querySelectorAll("#history-kinds .chip").forEach((c) => c.classList.toggle("active", c === btn));
      loadHistory();
    });
  });

  document.querySelectorAll("[data-close-sheet]").forEach((el) => {
    el.addEventListener("click", () => closeSheet(el.dataset.closeSheet));
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    acquireScreenWakeLock();
    if ($("main-view").classList.contains("hidden")) {
      startLoginWatch();
      if (pickleLogin.requestId && !pickleLogin.verifying) resumePickleLoginTimers();
      return;
    }
    refreshAll().catch(() => {});
  });

  const keepAwakeBtn = $("keep-awake-toggle");
  if (keepAwakeBtn) {
    keepAwakeBtn.addEventListener("click", () => {
      const next = !keepAwakeWanted();
      try { localStorage.setItem(KEEP_AWAKE_KEY, next ? "1" : "0"); } catch {}
      if (next) acquireScreenWakeLock();
      else releaseScreenWakeLock();
      syncKeepAwakeUi();
    });
  }
  syncKeepAwakeUi();
  acquireScreenWakeLock();

  boot();
});
