// piayn web UI: session list, chat with live tool calls over SSE. With --auth token: login (token -> HttpOnly cookie);
// with the default --auth off the server answers /api/me directly and the login screen never shows.
"use strict";
const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const icons = { pending: "…", running: "⏳", done: "✓", error: "✗", interrupted: "⚠", aborted: "■" };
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
/** A Lucide icon from the inline sprite in index.html (<svg><use href="#i-name">), built as DOM nodes. */
function icon(name, cls) {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("class", cls ? `i ${cls}` : "i");
  s.setAttribute("aria-hidden", "true");
  const u = document.createElementNS(NS, "use");
  u.setAttribute("href", `#i-${name}`);
  s.append(u);
  return s;
}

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
async function showApp() { $("login").hidden = true; $("app").hidden = false; await refreshSessions(); if (current) openSession(current, ""); }

$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  const res = await fetch("/api/login", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: $("token").value }) });
  $("token").value = "";
  if (res.ok) showApp(); else $("login-error").textContent = (await res.json().catch(() => ({}))).error || "login failed";
};
$("logout").onclick = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); showLogin(); };

async function refreshSessions() {
  const { sessions } = await api("/api/sessions");
  const ul = $("sessions");
  ul.replaceChildren(...sessions.map((s) => {
    const li = el("li", s.id === current ? "session active" : "session");
    li.dataset.id = s.id;
    li.dataset.title = s.title;
    li.title = `#${s.id}`;
    li.append(el("span", "s-title", s.title), el("span", "s-time", s.updatedAt ? new Date(s.updatedAt).toLocaleString() : ""));
    li.onclick = () => { openSession(s.id, s.title); setDrawer(false); };
    return li;
  }));
  if (!current && sessions[0]) openSession(sessions[0].id, sessions[0].title);
}
async function newSession() { setDrawer(false); const { id } = await api("/api/sessions", { method: "POST" }); openSession(id, "(untitled)"); refreshSessions(); if (!mobile.matches) text.focus(); }
$("new").onclick = newSession;
$("new-top").onclick = newSession;

function openSession(id, title) {
  id = String(id);
  if (!title) { const li = [...$("sessions").children].find((n) => n.dataset.id === id); title = li ? li.dataset.title : ""; }
  $("title").textContent = title || `#${id}`;
  $("title").title = `#${id}`;
  if (current === id && events && events.readyState !== EventSource.CLOSED) return; // already open: no second stream
  current = id;
  history.replaceState(null, "", `#${id}`); // replace, not push: reloads and switches don't pile up history entries
  for (const li of $("sessions").children) li.classList.toggle("active", li.dataset.id === id);
  if (events) events.close();
  $("col").replaceChildren(); // a different session: start from an empty log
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
const { itemKeys, reconcile } = window.PiaynLib;
const autoOpen = (item) => item.status === "running" || item.status === "interrupted";
function makeItem(item) {
  const n = item.type === "tool" ? el("details") : el("div");
  if (item.type === "tool") n.addEventListener("click", (e) => { if (e.target.closest("summary")) n.dataset.user = "1"; }); // user toggled: keep their choice
  fillItem(n, item);
  return n;
}
function fillItem(n, item) {
  if (item.type === "user") { n.className = item.queued ? "msg-user queued" : "msg-user"; n.replaceChildren(el("div", "bubble", item.text)); return; }
  if (item.type === "tool") {
    n.className = `tool ${item.status}`;
    if (!n.dataset.user) n.open = autoOpen(item);
    const a = item.args || {};
    const arg = a.command ?? a.path ?? JSON.stringify(a);
    const s = el("summary");
    s.append(el("span", "st", `${icons[item.status] || ""} ${item.name} `), document.createTextNode(String(arg)));
    n.replaceChildren(s, el("pre", "", JSON.stringify(a, null, 2)), el("pre", "", item.output || (item.status === "running" ? "(running…)" : "(no output)")));
    return;
  }
  n.className = item.type === "assistant" ? `msg-assistant${item.live ? " live" : ""}` : item.type === "thinking" ? "reasoning" : "note";
  n.textContent = item.text;
}

// Auto-scroll only while the reader is at the bottom; scrolling up stops it, scrolling back down resumes it.
let stick = true;
$("log").addEventListener("scroll", () => { const log = $("log"); stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80; }, { passive: true });
function setStatus(text, working) {
  $("status").textContent = text;
  $("foot-status").textContent = text;
  for (const d of [$("status-dot"), $("foot-dot")]) d.classList.toggle("dot-busy", !!working);
}
function render(state) {
  const log = $("log");
  const items = state.items;
  reconcile($("col"), itemKeys(items), items, items.map((it) => JSON.stringify(it)), makeItem, fillItem);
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
    if (!current) { const { id } = await api("/api/sessions", { method: "POST" }); openSession(id, value.slice(0, 80)); }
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
$("stop").onclick = () => current && api(`/api/sessions/${current}/abort`, { method: "POST" });

(async () => {
  const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  if (r && r.ok) {
    const me = await r.json().catch(() => ({}));
    $("logout").hidden = me.auth === "off"; // no login, nothing to sign out of
    if (me.model) $("foot-model").textContent = me.model;
    const h = location.hash.slice(1); if (/^\d+$/.test(h)) current = h; await showApp();
  }
  else showLogin();
})();
