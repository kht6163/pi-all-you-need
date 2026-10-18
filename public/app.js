// piayn web UI: session list, chat with live tool calls over SSE. With --auth token: login (token -> HttpOnly cookie);
// with the default --auth off the server answers /api/me directly and the login screen never shows.
"use strict";
const $ = (id) => document.getElementById(id);
const root = document.documentElement;
let current = null, events = null, busy = false, sending = false;

// crypto.randomUUID needs a secure context (https or localhost); over plain http on the Tailscale IP it is undefined.
// crypto.getRandomValues works everywhere, so build a v4 UUID from it.
function uuid() {
  if (window.isSecureContext && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "same-origin", headers: { "content-type": "application/json" }, ...opts });
  if (res.status === 401) { showLogin(); throw new Error("unauthorized"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
const icon = (name, cls) => window.PiaynLib.icon(document, name, cls); // Lucide icon from the inline sprite

// ---- theme: dark by default (index.html), light via the toggle; theme.js re-applies the saved choice before paint
function setTheme(t) {
  root.dataset.theme = t;
  try { localStorage.setItem("piayn-theme", t); } catch {}
  document.querySelector('meta[name="theme-color"]').setAttribute("content", t === "light" ? "#ffffff" : "#0a0a0a");
}
$("theme-toggle").onclick = () => setTheme(root.dataset.theme === "light" ? "dark" : "light");
if (root.dataset.theme === "light") document.querySelector('meta[name="theme-color"]').setAttribute("content", "#ffffff");

// ---- sidebar: a drawer below 900px (menu button + scrim; Esc closes), collapsible on desktop
const mobile = matchMedia("(max-width: 899px)");
function setDrawer(open) {
  document.body.classList.toggle("drawer-open", open);
  $("menu").setAttribute("aria-expanded", String(open));
  $("sidebar").inert = mobile.matches && !open; // a closed drawer is off-screen: keep it out of Tab order and screen readers
}
function openSidebar() { if (mobile.matches) setDrawer(true); else $("app").classList.remove("side-collapsed"); }
function closeSidebar() { if (mobile.matches) setDrawer(false); else $("app").classList.add("side-collapsed"); }
$("menu").onclick = openSidebar;
$("side-close").onclick = () => { closeSidebar(); $("menu").focus(); };
$("scrim").onclick = () => setDrawer(false);
mobile.addEventListener("change", () => setDrawer(false));
setDrawer(false);
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("drawer-open")) { setDrawer(false); $("menu").focus(); }
});

function showLogin() { if (events) events.close(); $("app").hidden = true; $("login").hidden = false; $("token").focus(); }
async function showApp() {
  $("login").hidden = true; $("app").hidden = false;
  await refreshSessions();
  if (current && !$("app").hidden) openSession(current, ""); // still signed in (a 401 while refreshing shows the login)
}

$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  const res = await fetch("/api/login", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: $("token").value }) });
  $("token").value = "";
  if (res.ok) showApp(); else $("login-error").textContent = (await res.json().catch(() => ({}))).error || "login failed";
};
$("logout").onclick = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); showLogin(); };

// ---- session list: title + relative time, grouped by day (오늘 / 어제 / 지난 7일 / 이전), filtered by the search box
const { sessionTitle, relTime, dayGroup, filterSessions, checkSession, titleFromState, headerTitle, resolveHash } = window.PiaynLib;
let sessionList = [];
function renderSessions() {
  const nav = $("sessions"), now = Date.now();
  const shown = filterSessions(sessionList, $("search").value);
  const out = [];
  let group = "";
  for (const s of shown) {
    const g = dayGroup(s.updatedAt, now);
    if (g !== group) { out.push(el("div", "group", g)); group = g; }
    const a = el("a", s.id === current ? "session active" : "session");
    a.href = `#${s.id}`;
    a.dataset.id = s.id;
    a.dataset.title = sessionTitle(s.title);
    a.title = `${a.dataset.title} · #${s.id}${s.updatedAt ? ` · ${new Date(s.updatedAt).toLocaleString()}` : ""}`;
    if (s.id === current) a.setAttribute("aria-current", "page");
    a.append(el("span", "s-title", a.dataset.title), el("span", "s-time", relTime(s.updatedAt, now)));
    a.onclick = (e) => { e.preventDefault(); openSession(s.id, a.dataset.title); setDrawer(false); };
    out.push(a);
  }
  if (!out.length && sessionList.length) out.push(el("p", "s-empty", "일치하는 세션이 없어요"));
  nav.replaceChildren(...out);
  syncHeader();
}
/** Keep the header in step with the open session's title (list refresh, state updates), not only on openSession. */
let lastState = null;
function syncHeader(state) {
  if (!current) return;
  if (state) lastState = state;
  const t = headerTitle(sessionList.find((s) => s.id === current), state || lastState, extraTitle[current]);
  if ($("title").textContent !== t) $("title").textContent = t;
}
const fetchState = (path) => fetch(path, { credentials: "same-origin" });
let extraTitle = {}; // titles of opened sessions that are older than the list's 200 (from their state)
/**
 * Can the session named by #id be opened? The list holds only the most recent 200, so an id outside it is checked
 * with its state endpoint (PiaynLib.checkSession): only a 404 drops it ("missing"); a 401 shows the login form and
 * keeps the #id ("login"); any other failure keeps it and shows an error ("ok").
 */
async function sessionUsable(id) {
  const r = await checkSession(id, sessionList, fetchState);
  if (r.status === "login") { showLogin(); return "login"; }
  if (r.status === "missing") return "missing";
  if (r.status === "error") notice(`세션 #${id} 상태를 확인하지 못했어요 (${r.error}). 다시 연결을 시도합니다.`);
  if (r.state) extraTitle[id] = titleFromState(r.state);
  return "ok";
}
async function refreshSessions() {
  ({ sessions: sessionList } = await api("/api/sessions"));
  // a #hash naming a session that does not exist (deleted, another home, typo: 404): drop it instead of opening a
  // dead stream. A session merely older than the list (200 most recent) is kept.
  const checked = current, usable = current ? await sessionUsable(current) : "ok";
  if (usable === "login") return; // signed out: keep the #id and current; showApp() reopens it after the login
  if (usable === "missing" && current === checked) {
    if (events) events.close();
    events = null; current = null;
    history.replaceState(null, "", location.pathname + location.search);
  }
  renderSessions();
  if (!current && sessionList[0]) openSession(sessionList[0].id, sessionTitle(sessionList[0].title));
  if (!current) { $("title").textContent = "새 세션"; $("col").replaceChildren(); setView(true); }
}
// Keep "N분 전" current: only the time texts change, so focus, selection and the search box are untouched. The list is
// rebuilt only when a session moves to another day group (after midnight) and nothing inside it has focus.
function refreshTimes() {
  if ($("app").hidden) return;
  const now = Date.now(), nav = $("sessions");
  const byId = new Map(sessionList.map((s) => [s.id, s]));
  let regroup = false, group = "";
  for (const n of nav.children) {
    if (n.classList.contains("group")) { group = n.textContent; continue; }
    const s = byId.get(n.dataset.id);
    if (!s) continue;
    const t = n.querySelector(".s-time"), txt = relTime(s.updatedAt, now);
    if (t && t.textContent !== txt) t.textContent = txt;
    if (dayGroup(s.updatedAt, now) !== group) regroup = true;
  }
  if (regroup && !nav.contains(document.activeElement)) renderSessions();
}
setInterval(refreshTimes, 60000);

// Cmd+K (macOS) / Ctrl+K elsewhere: focus the session search (opening the drawer / expanding the sidebar first).
// In the search box: Enter opens the first match, Esc clears it and returns to the composer.
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
$("search-kbd").textContent = isMac ? "⌘K" : "Ctrl K";
$("search").addEventListener("input", renderSessions);
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); const first = $("sessions").querySelector(".session"); if (first) first.click(); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); $("search").value = ""; renderSessions(); if (mobile.matches) setDrawer(false); if (!mobile.matches) text.focus(); else $("menu").focus(); }
});
addEventListener("keydown", (e) => {
  if ((e.key || "").toLowerCase() !== "k" || e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey) || $("app").hidden) return;
  e.preventDefault();
  openSidebar();
  $("search").focus();
  $("search").select();
});
// back/forward or an edited URL: open the session the #hash names (an unknown one is dropped by refreshSessions)
addEventListener("hashchange", () => {
  const h = location.hash.slice(1);
  if (!/^\d+$/.test(h) || h === current) return;
  // resolveHash returns "stale" if the hash changed again while the list or the id check was loading: then the newer
  // hashchange handles it, and this (earlier) one must not open its session.
  resolveHash(h, refreshSessions, sessionUsable, () => location.hash.slice(1)).then((r) => {
    if (r === "ok") openSession(h, "");
    else if (r === "login") current = h; // login form shown, hash kept: opened after signing in
    else if (r === "missing" && current) history.replaceState(null, "", `#${current}`); // no such session (404): stay
  }).catch(() => {});
});
async function newSession() { setDrawer(false); const { id } = await api("/api/sessions", { method: "POST" }); openSession(id, "새 세션"); refreshSessions(); if (!mobile.matches) text.focus(); }
$("new").onclick = newSession;
$("new-top").onclick = newSession;

function openSession(id, title) {
  id = String(id);
  if (!title) { const s = sessionList.find((x) => x.id === id); title = s ? sessionTitle(s.title) : extraTitle[id] || ""; }
  $("title").textContent = title || `#${id}`;
  $("title").title = `#${id}`;
  if (current === id && events && events.readyState !== EventSource.CLOSED) return; // already open: no second stream
  current = id;
  history.replaceState(null, "", `#${id}`); // replace, not push: reloads and switches don't pile up history entries
  for (const a of $("sessions").querySelectorAll(".session")) { a.classList.toggle("active", a.dataset.id === id); if (a.dataset.id === id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
  if (events) events.close();
  lastState = null;
  $("col").replaceChildren(); // a different session: start from an empty log
  setView(true);
  stick = true;
  // EventSource reconnects on its own, so a restarted server reappears here (cookie auth, no token in the URL).
  events = new EventSource(`/api/sessions/${id}/events`);
  events.onmessage = (ev) => render(JSON.parse(ev.data));
  events.addEventListener("logout", () => { events.close(); showLogin(); }); // server closed the stream: logged out or token rotated
  events.onerror = async () => {
    setStatus("재연결 중…", false);
    const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
    if (r && r.status === 401) showLogin();
  };
}

// #log is updated in place by item key (PiaynLib.itemKeys/reconcile): only items whose content changed are rebuilt, so
// open tool cards, text selection and the reading position survive the full state the server sends on every change.
const { itemKeys, reconcile, toolSummary, toolHunks, toolOpen, renderMarkdown } = window.PiaynLib;
function makeItem(item) {
  if (item.type === "working") { const n = el("div", "thinking live"); n.setAttribute("role", "status"); n.append(icon("sparkle"), el("span", "shimmer", "생각 중…")); return n; }
  const n = item.type === "tool" ? el("details") : el("div");
  if (item.type === "tool") n.addEventListener("click", (e) => { if (e.target.closest("summary")) n.dataset.user = "1"; }); // user toggled: keep their choice
  fillItem(n, item);
  return n;
}
function fillItem(n, item) {
  if (item.type === "user") { n.className = item.queued ? "msg-user queued" : "msg-user"; n.replaceChildren(el("div", "bubble", item.text)); return; }
  if (item.type === "tool") return fillTool(n, item);
  if (item.type === "assistant") { n.className = `msg-assistant md${item.live ? " live" : ""}`; return fillMarkdown(n, item.text); }
  n.className = item.type === "thinking" ? "reasoning" : "note";
  n.textContent = item.text;
}

// Answers are rendered as markdown built from DOM nodes (PiaynLib.renderMarkdown, no HTML string parsing). While an answer
// streams, only blocks whose source changed are replaced, so finished paragraphs and code blocks stay untouched.
function fillMarkdown(n, text) {
  const blocks = renderMarkdown(document, text);
  const old = Array.from(n.childNodes);
  blocks.forEach((b, i) => {
    if (!old[i]) n.append(b);
    else if (old[i].__src !== b.__src) old[i].replaceWith(b);
  });
  for (const extra of old.slice(blocks.length)) extra.remove();
}

// Copy: navigator.clipboard needs a secure context (https/localhost); over plain http (Tailscale IP) fall back to a
// hidden textarea + document.execCommand("copy").
async function copyText(s) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(s); return true; } catch { /* fall through */ }
  }
  const focus = document.activeElement;
  const ta = el("textarea", "copy-buffer");
  ta.value = s;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  if (focus && focus.focus) focus.focus();
  return ok;
}
$("col").addEventListener("click", async (e) => {
  const b = e.target.closest(".cb-copy");
  if (!b) return;
  const code = b.closest(".codeblock").querySelector("pre code");
  const ok = await copyText(code.textContent);
  const label = b.querySelector("span");
  b.replaceChildren(icon(ok ? "check" : "alert"), label);
  label.textContent = ok ? "복사됨" : "복사 실패";
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy"), label); label.textContent = "복사"; }, 1500);
});

// Tool card: <details> collapsed once completed, expanded while running and on failure (error / interrupted) unless
// the user toggled it. Summary, diff and output are separate nodes, so streaming output only rewrites the output text.
function fillTool(n, item) {
  n.className = "tool";
  n.dataset.status = item.status;
  if (!n.dataset.user) n.open = toolOpen(item.status);
  const sm = toolSummary(item);
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const parts = [icon(sm.statusIcon, "st"), icon(sm.icon, "ti"), el("span", "verb", sm.verb), el("code", "target", sm.target)];
  if (sm.chip) parts.push(el("span", "chip", sm.chip));
  if (sm.count) { const c = el("span", "count"); c.append(el("span", "add", `+${sm.count.add}`), " ", el("span", "del", `−${sm.count.del}`)); parts.push(c); }
  if (sm.badge) parts.push(el("span", `badge badge-${sm.tone}`, sm.badge));
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  s.title = sm.target;
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const argsSig = JSON.stringify(item.args ?? {});
  if (body.__args !== argsSig) { // arguments are final once the call streamed in; rebuild the diff only if they changed
    body.__args = argsSig;
    const hunks = toolHunks(item.name, item.args);
    const pre = body.querySelector(".term");
    const head = hunks.length ? [diffView(hunks)] : item.name === "bash" || item.name === "read" ? [] : [el("pre", "args", JSON.stringify(item.args ?? {}, null, 2))];
    body.replaceChildren(...head, ...(pre ? [pre] : []));
  }
  const out = item.output || (item.status === "running" ? "(실행 중…)" : item.status === "pending" ? "" : "(출력 없음)");
  let pre = body.querySelector(".term");
  if (!pre) pre = body.appendChild(el("pre", "term"));
  if (pre.textContent !== out) pre.textContent = out;
  pre.hidden = out === "";
}
function diffView(hunks) {
  const d = el("div", "diff");
  d.setAttribute("role", "table");
  d.setAttribute("aria-label", "diff");
  for (const h of hunks) {
    if (h.header) d.append(el("div", "hunk", h.header));
    for (const l of h.lines) {
      const ln = el("div", `ln ${l.t}`);
      ln.append(el("span", "g", l.t === "add" ? "+" : l.t === "del" ? "−" : " "), el("span", "", l.s));
      d.append(ln);
    }
    if (h.more) d.append(el("div", "hunk", `… ${h.more}줄 더`));
  }
  return d;
}

// Auto-scroll only while the reader is at the bottom; scrolling up stops it, scrolling back down resumes it.
let stick = true;
$("log").addEventListener("scroll", () => { const log = $("log"); stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80; }, { passive: true });
function setStatus(text, working) {
  $("status").textContent = text;
  $("foot-status").textContent = text;
  for (const d of [$("status-dot"), $("foot-dot")]) d.classList.toggle("dot-busy", !!working);
}
/** "생각 중…" shimmer while the agent works and nothing else shows progress (no streaming text, no running tool). */
function working(state) {
  if (!state.busy) return false;
  const last = state.items[state.items.length - 1];
  if (!last) return true;
  if (last.type === "assistant" && last.live) return false;
  if (last.type === "tool" && last.status === "running") return false;
  return true;
}
let lastModel = "";
function setView(empty) {
  root.dataset.view = empty ? "empty" : "chat";
  $("empty-sub").textContent = lastModel;
}
function render(state) {
  const log = $("log");
  const items = working(state) ? [...state.items, { type: "working" }] : state.items;
  const keys = itemKeys(state.items);
  if (items.length > keys.length) keys.push("working");
  reconcile($("col"), keys, items, items.map((it) => JSON.stringify(it)), makeItem, fillItem);
  lastModel = state.model || lastModel;
  syncHeader(state);
  setView(items.length === 0);
  if (stick) log.scrollTop = log.scrollHeight;
  busy = !!state.busy;
  setStatus(busy ? "작업 중" : "대기", busy);
  $("foot-model").textContent = state.model;
  $("foot-model").title = state.model;
  syncComposer();
}

// ---- composer: autosizing textarea; Enter sends, Shift+Enter is a new line (IME composition never sends)
const text = $("text");
function autosize() { text.style.height = "auto"; text.style.height = `${Math.min(text.scrollHeight, 200)}px`; }
function syncComposer() {
  const has = text.value.trim() !== "";
  $("send").disabled = sending || !has;
  $("send").hidden = busy && !has; // while the agent works an empty composer shows Stop instead of Send
  $("stop").hidden = !busy;
}
function notice(msg) { $("notice").textContent = msg || ""; $("notice").hidden = !msg; }
text.addEventListener("input", () => { autosize(); syncComposer(); });
text.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); } };

$("form").onsubmit = async (e) => {
  e.preventDefault();
  const value = text.value;
  if (!value.trim() || sending) return;
  sending = true;
  syncComposer();
  notice("");
  try {
    if (!current) { const { id } = await api("/api/sessions", { method: "POST" }); openSession(id, sessionTitle(value.slice(0, 80))); }
    await api(`/api/sessions/${current}/messages`, { method: "POST", body: JSON.stringify({ text: value, requestId: uuid() }) });
    if (text.value === value) { text.value = ""; autosize(); } // clear only after the server accepted it
    stick = true;
  } catch (err) {
    notice(`전송 실패: ${err.message} (입력한 내용은 그대로 있어요)`);
  } finally {
    sending = false;
    syncComposer();
  }
  refreshSessions().catch(() => {});
};
// empty state: a suggestion fills the composer (it is not sent until you press Enter)
for (const b of document.querySelectorAll(".chip-btn")) b.onclick = () => { text.value = b.textContent; autosize(); syncComposer(); text.focus(); };
$("stop").onclick = () => current && api(`/api/sessions/${current}/abort`, { method: "POST" });

(async () => {
  const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  if (r && r.ok) {
    const me = await r.json().catch(() => ({}));
    $("logout").hidden = me.auth === "off"; // no login, nothing to sign out of
    if (me.model) { lastModel = me.model; $("foot-model").textContent = me.model; $("empty-sub").textContent = me.model; }
    const h = location.hash.slice(1); if (/^\d+$/.test(h)) current = h; await showApp();
  }
  else showLogin();
})();
