// piayn web UI: session list, chat with live tool calls over SSE. With --auth token: login (token -> HttpOnly cookie);
// with the default --auth off the server answers /api/me directly and the login screen never shows.
"use strict";
const $ = (id) => document.getElementById(id);
const icons = { pending: "…", running: "⏳", done: "✓", error: "✗", interrupted: "⚠", aborted: "■" };
let current = null, events = null;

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
    const li = el("li", s.id === current ? "active" : "", s.title);
    li.dataset.id = s.id;
    li.dataset.title = s.title;
    li.append(el("small", "", `#${s.id} · ${s.updatedAt ? new Date(s.updatedAt).toLocaleString() : ""}`));
    li.onclick = () => openSession(s.id, s.title);
    return li;
  }));
  if (!current && sessions[0]) openSession(sessions[0].id, sessions[0].title);
}
$("new").onclick = async () => { const { id } = await api("/api/sessions", { method: "POST" }); await openSession(id, "(untitled)"); refreshSessions(); };

function openSession(id, title) {
  id = String(id);
  if (!title) { const li = [...$("sessions").children].find((n) => n.dataset.id === id); title = li ? li.dataset.title : ""; }
  $("title").textContent = `#${id} ${title || ""}`;
  if (current === id && events && events.readyState !== EventSource.CLOSED) return; // already open: no second stream
  current = id;
  history.replaceState(null, "", `#${id}`); // replace, not push: reloads and switches don't pile up history entries
  for (const li of $("sessions").children) li.classList.toggle("active", li.querySelector("small").textContent.startsWith(`#${id} `));
  if (events) events.close();
  $("log").replaceChildren();
  // EventSource reconnects on its own, so a restarted server reappears here (cookie auth, no token in the URL).
  events = new EventSource(`/api/sessions/${id}/events`);
  events.onmessage = (ev) => render(JSON.parse(ev.data));
  events.addEventListener("logout", () => { events.close(); showLogin(); }); // server closed the stream: logged out or token rotated
  events.onerror = async () => {
    $("status").textContent = "reconnecting…";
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
  if (item.type === "user") { n.className = item.queued ? "user queued" : "user"; n.textContent = item.text; return; }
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
  n.className = `${item.type}${item.live ? " live" : ""}`;
  n.textContent = item.text;
}

function render(state) {
  const log = $("log");
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 100; // auto-scroll only when already at the bottom
  const items = state.items;
  reconcile(log, itemKeys(items), items, items.map((it) => JSON.stringify(it)), makeItem, fillItem);
  if (near) log.scrollTop = log.scrollHeight;
  $("status").textContent = `${state.model} · ${state.busy ? "working" : "idle"}`;
  $("stop").hidden = !state.busy;
}

$("form").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("text").value;
  if (!text.trim()) return;
  const button = e.submitter || $("form").querySelector("button[type=submit]");
  if (button) button.disabled = true;
  try {
    if (!current) { const { id } = await api("/api/sessions", { method: "POST" }); openSession(id, text.slice(0, 80)); }
    await api(`/api/sessions/${current}/messages`, { method: "POST", body: JSON.stringify({ text, requestId: uuid() }) });
    if ($("text").value === text) $("text").value = ""; // clear only after the server accepted it
    $("status").textContent = "sent";
  } catch (err) {
    $("status").textContent = `send failed: ${err.message} (your text is kept)`;
  } finally {
    if (button) button.disabled = false;
  }
  refreshSessions().catch(() => {});
};
$("text").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.target.form.requestSubmit(); } };
$("stop").onclick = () => current && api(`/api/sessions/${current}/abort`, { method: "POST" });

(async () => {
  const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  if (r && r.ok) {
    const me = await r.json().catch(() => ({}));
    $("logout").hidden = me.auth === "off"; // no login, nothing to sign out of
    const h = location.hash.slice(1); if (/^\d+$/.test(h)) current = h; await showApp();
  }
  else showLogin();
})();
