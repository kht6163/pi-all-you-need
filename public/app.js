// piayn web UI: login (token -> HttpOnly cookie), session list, chat with live tool calls over SSE.
"use strict";
const $ = (id) => document.getElementById(id);
const icons = { pending: "…", running: "⏳", done: "✓", error: "✗", interrupted: "⚠" };
let current = null, events = null;

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "same-origin", headers: { "content-type": "application/json" }, ...opts });
  if (res.status === 401) { showLogin(); throw new Error("unauthorized"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }

function showLogin() { if (events) events.close(); $("app").hidden = true; $("login").hidden = false; $("token").focus(); }
async function showApp() { $("login").hidden = true; $("app").hidden = false; await refreshSessions(); }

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
    li.append(el("small", "", `#${s.id} · ${s.updatedAt ? new Date(s.updatedAt).toLocaleString() : ""}`));
    li.onclick = () => openSession(s.id, s.title);
    return li;
  }));
  if (!current && sessions[0]) openSession(sessions[0].id, sessions[0].title);
}
$("new").onclick = async () => { const { id } = await api("/api/sessions", { method: "POST" }); await openSession(id, "(untitled)"); refreshSessions(); };

function openSession(id, title) {
  current = id;
  location.hash = id;
  $("title").textContent = `#${id} ${title}`;
  for (const li of $("sessions").children) li.classList.toggle("active", li.querySelector("small").textContent.startsWith(`#${id} `));
  if (events) events.close();
  $("log").replaceChildren();
  // EventSource reconnects on its own, so a restarted server reappears here (cookie auth, no token in the URL).
  events = new EventSource(`/api/sessions/${id}/events`);
  events.onmessage = (ev) => render(JSON.parse(ev.data));
  events.onerror = async () => {
    $("status").textContent = "reconnecting…";
    const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
    if (r && r.status === 401) showLogin();
  };
}

function render(state) {
  const log = $("log");
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 100;
  const open = new Set([...log.querySelectorAll("details[open]")].map((d) => d.dataset.key));
  log.replaceChildren(...state.items.map((item, i) => {
    if (item.type === "user") return el("div", item.queued ? "user queued" : "user", item.text);
    if (item.type === "tool") {
      const d = el("details", `tool ${item.status}`);
      d.dataset.key = item.id || String(i);
      d.open = open.has(d.dataset.key) || item.status === "running" || item.status === "interrupted";
      const a = item.args || {};
      const arg = a.command ?? a.path ?? JSON.stringify(a);
      const s = el("summary");
      s.append(el("span", "st", `${icons[item.status] || ""} ${item.name} `), document.createTextNode(String(arg)));
      d.append(s, el("pre", "", JSON.stringify(a, null, 2)), el("pre", "", item.output || (item.status === "running" ? "(running…)" : "(no output)")));
      return d;
    }
    return el("div", `${item.type}${item.live ? " live" : ""}`, item.text);
  }));
  if (near) log.scrollTop = log.scrollHeight;
  $("status").textContent = `${state.model} · ${state.busy ? "working" : "idle"}`;
  $("stop").hidden = !state.busy;
}

$("form").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("text").value;
  if (!text.trim()) return;
  if (!current) { const { id } = await api("/api/sessions", { method: "POST" }); openSession(id, text.slice(0, 80)); }
  $("text").value = "";
  await api(`/api/sessions/${current}/messages`, { method: "POST", body: JSON.stringify({ text, requestId: crypto.randomUUID() }) });
  refreshSessions();
};
$("text").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.target.form.requestSubmit(); } };
$("stop").onclick = () => current && api(`/api/sessions/${current}/abort`, { method: "POST" });

(async () => {
  const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  if (r && r.ok) { const h = location.hash.slice(1); if (/^\d+$/.test(h)) current = null, await showApp(), openSession(h, ""); else await showApp(); }
  else showLogin();
})();
