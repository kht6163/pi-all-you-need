"use strict";
// ---- background tasks (Stage 3.9v, D180; adapted from pi-pocket (MIT) 0.24.0–0.26.0 web/composer.js, sessions.js,
// transcript.js, home.js): the commands the agent runs in the background with its `background` tool (src/background.ts).
// - "N in background" under the composer (#bg-pill) while the open session has running tasks; a tap opens the panel.
// - The panel (#bg-panel, a modal over the app like the subagents board; Esc, Back, the backdrop and Close close it):
//   "This session" lists the session's tasks (command, how it stands, exit code, when it started, how long it ran, pid)
//   each with Stop while it runs; "Running now" lists every session's running tasks (a tap opens that session's task).
//   Choosing a task shows its output live: the end of it first (GET /api/sessions/<id>/background/<task>), then what it
//   prints as `event: bg-output` pieces on the session's stream (lib bgMerge by byte offsets; a gap is read again), kept
//   to BG_VIEW_MAX characters in the DOM; the view follows the end unless the reader scrolled up ("Jump to end" brings it
//   back); Copy copies what it shows. On a phone the list and the output take the whole panel in turn (Back).
// - A session row with running tasks has a terminal mark with the count (hook sessionRow 23), a folded project group's
//   header too (counted over its sessions); live from `event: background` {id, running} (SSE 153) and GET /api/background
//   when a stream (re)opens (SSE 173).
// - A task that ended by itself tells the agent; that message is a card in the transcript (item type "background": how it
//   ended, how long it ran, the end of its output, Copy, "Show output" when the task is still kept). Tasks that ended
//   together come as one message (Stage 4.3a, D203): a card each, drawn as one group (item.group / item.gi), with a
//   title line over its first card (Stage 4.6f, D217): "3 background tasks ended" and a badge with how many failed.
// - Settings > Extensions: the background card holds the running tasks per session (1–50; hook extCard 13) and (Stage
//   4.9k, D255) how long a task may print nothing before it is stopped (a listbox: never, 15 min .. 8 h).
// Server strings (commands, output) go in as text only. The launcher has "Background tasks" (launcher 73).
const { bgBadge, bgGroupHead, bgDuration, bgRan, bgMerge, bgBound, bgCountsApply, bgCountsOf, BG_VIEW_MAX } = window.PiaynLib;
const bgPhone = matchMedia("(max-width: 699px)");
/** Running tasks by session id (every session's, for the rows and the pill). */
let bgCounts = {};
/** The open session's state.background ({running, limit, tasks}) or null. */
let bgSession = null;
/** The background switch and the setting as last seen (GET /api/background). */
let bgInfo = { enabled: null, limit: null };
/** (Stage 4.9k) The quiet limit setting (minutes; 0: never), from GET /api/background; null until asked. */
let bgQuiet = null;
/**
 * The panel while it shows: { opener, view: "session" | "all", sid, tasks (the session's views), all (every running
 * task), selected (a task id), want (a task to choose once its session opens), buf ({from, to, text, trimmed}),
 * loading, queue (pieces that came while it read), follow, msg, tick }
 */
let bgp = null;

// ---- the pill under the composer --------------------------------------------------------------------------------------
function bgPill() {
  let b = $("bg-pill");
  if (b) return b;
  b = el("button", "bg-pill");
  b.id = "bg-pill";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.append(icon("terminal"), el("span", "bg-pill-dot"), el("span", "bg-pill-text"));
  b.onclick = () => openBg("session");
  $("form").after(b);
  return b;
}
function syncBgPill() {
  const b = bgPill(), n = current ? (bgSession ? bgSession.running || 0 : bgCounts[current] || 0) : 0;
  b.hidden = !n;
  if (!n) return;
  const text = t("bg.pill", { count: n });
  const s = b.querySelector(".bg-pill-text");
  if (s.textContent !== text) s.textContent = text;
  b.title = t("bg.pillTitle");
  b.setAttribute("aria-label", `${text} · ${t("bg.pillTitle")}`);
}
function bgFromState(state) {
  const bg = state && state.background;
  bgSession = bg && Array.isArray(bg.tasks) ? bg : null;
  if (current) bgCounts = bgCountsApply(bgCounts, { id: current, running: bgSession ? bgSession.running || 0 : 0 });
  syncBgPill();
  if (bgp && bgp.sid === current && bgp.view === "session") { bgp.tasks = bgSession ? bgSession.tasks : []; renderBg(); }
}
App.on("state", bgFromState, 193);
App.on("sessionOpen", bgOpened, 183);
App.on("sessionClose", () => { bgSession = null; syncBgPill(); if (bgp) { bgp.sid = null; bgp.selected = null; bgp.buf = null; renderBg(); } }, 173);
App.on("relocalize", () => { syncBgPill(); bgLabel(); if (bgp) renderBg(true); }, 263);
function bgOpened(id) {
  bgSession = null;
  syncBgPill();
  if (!bgp) return;
  bgp.sid = id;
  bgp.tasks = [];
  bgp.selected = bgp.want || null;
  bgp.want = null;
  bgp.buf = null;
  if (bgp.selected) bgp.view = "session";
  renderBg();
  bgLoadSession();
  if (bgp.selected) bgLoadOutput();
}

// ---- the session rows and folded project groups --------------------------------------------------------------------------
function bgMark(n) {
  const m = el("span", "s-bg");
  m.append(icon("terminal"), el("span", "s-bg-n", String(n)));
  m.title = t("bg.rowMark", { count: n });
  m.setAttribute("role", "img");
  m.setAttribute("aria-label", m.title);
  return m;
}
App.on("sessionRow", (s, line) => { const n = bgCounts[s.id]; if (n > 0) line.append(bgMark(n)); }, 23);
/** A folded project group's header shows its sessions' running tasks (its rows are not drawn). */
function bgMarkHeads() {
  const nav = $("sessions");
  if (!nav) return;
  const byProject = {};
  if (Object.keys(bgCounts).length) {
    for (const s of knownSessions()) {
      const n = bgCounts[s.id], p = n ? projectOfSession(s) : null;
      if (p && !byProject[`${p.id}|${s.id}`]) { byProject[`${p.id}|${s.id}`] = 1; byProject[p.id] = (byProject[p.id] || 0) + n; }
    }
  }
  for (const h of nav.querySelectorAll(".proj-head")) {
    const closed = h.querySelector('.proj-fold[aria-expanded="false"]'), n = closed ? byProject[h.dataset.project] || 0 : 0;
    const old = h.querySelector(".s-bg");
    if (old && (!n || old.querySelector(".s-bg-n").textContent !== String(n))) old.remove();
    if (n && !h.querySelector(".s-bg")) { const lab = h.querySelector(".proj-label"); if (lab) lab.append(bgMark(n)); }
  }
}
if ($("sessions") && typeof MutationObserver === "function") new MutationObserver(() => bgMarkHeads()).observe($("sessions"), { childList: true });
function bgCountsChanged() {
  syncBgPill();
  renderSessions();
  if (bgp && bgp.view === "all") bgLoadAll();
}
/**
 * (Stage 4.8g, D243) GET /api/background (bgLoadCounts, bgLoadAll) answers in the order asked (bgAsked / bgTaken: an
 * answer older than one taken is left out), and the `background` events heard while it was on its way are applied to its
 * counts again (bgHeard: the newest event per session, numbered), as the open session's own state: the answer the server
 * made before them would take back a task that started or ended meanwhile until the next event.
 */
let bgAsked = 0, bgTaken = 0, bgHeardN = 0;
const bgHeard = new Map(); // session id -> { n, d }
/** The counts of an answer to request `ask` (asked when bgHeardN was `heard`), or null: a newer answer was taken. */
function bgCountsTaken(r, ask, heard) {
  if (ask < bgTaken) return null;
  bgTaken = ask;
  let next = bgCountsOf(r.running);
  for (const { n, d } of bgHeard.values()) if (n > heard) next = bgCountsApply(next, d);
  if (current && bgSession) next = bgCountsApply(next, { id: current, running: bgSession.running || 0 });
  return next;
}
function onBgEvent(ev) {
  let d;
  try { d = JSON.parse(ev.data); } catch { return; }
  if (d && typeof d.id === "string") bgHeard.set(d.id, { n: ++bgHeardN, d });
  const next = bgCountsApply(bgCounts, d);
  if (next === bgCounts || (next[d.id] || 0) === (bgCounts[d.id] || 0)) return;
  bgCounts = next;
  bgCountsChanged();
}
App.onSse("background", onBgEvent, { stream: "both", order: 153 }); // a session's running tasks changed (Stage 3.9v)
async function bgLoadCounts() {
  const ask = ++bgAsked, heard = bgHeardN;
  try {
    const r = await api("/api/background");
    if (Number.isSafeInteger(r.quietMinutes)) bgQuiet = r.quietMinutes;
    const next = bgCountsTaken(r, ask, heard);
    if (!next) return;
    bgInfo = { enabled: r.enabled === true, limit: r.limit };
    const same = JSON.stringify(next) === JSON.stringify(bgCounts);
    bgCounts = next;
    if (bgp && bgp.view === "all") { bgp.all = Array.isArray(r.running) ? r.running : []; renderBg(); }
    if (!same) { syncBgPill(); renderSessions(); }
  } catch {}
}
App.onSse("open", () => { bgLoadCounts(); if (bgp && bgp.selected && bgp.sid === current) bgLoadOutput(); }, { stream: "both", order: 173 }); // (Stage 3.9v: events may have been missed)

// ---- the panel ---------------------------------------------------------------------------------------------------------
function buildBg() {
  const box = el("div", "confirm bg-board");
  box.id = "bg-panel";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  const panel = el("section", "cf-panel bg-pnl");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "bg-title");
  panel.tabIndex = -1;
  const head = el("div", "bg-head");
  const title = el("h2", "cf-title bg-title");
  title.id = "bg-title";
  title.append(icon("terminal"), el("span", "bg-title-text"));
  const tabs = el("div", "seg bg-tabs");
  tabs.setAttribute("role", "group");
  for (const v of ["session", "all"]) {
    const b = el("button", "seg-btn");
    b.type = "button";
    b.dataset.bgView = v;
    b.onclick = () => bgShow(v);
    tabs.append(b);
  }
  const close = el("button", "icon-btn bg-close");
  close.id = "bg-close";
  close.type = "button";
  close.append(icon("x"));
  close.onclick = () => closeBg(true);
  head.append(title, tabs, close);
  const body = el("div", "bg-body");
  const list = el("div", "bg-list");
  list.id = "bg-list";
  const out = el("div", "bg-out");
  out.id = "bg-out";
  const oh = el("div", "bg-out-head");
  const backBtn = el("button", "icon-btn bg-back");
  backBtn.type = "button";
  backBtn.append(icon("arrow-left"));
  backBtn.onclick = () => { if (!bgp) return; bgp.selected = null; bgp.buf = null; renderBg(); const r = $("bg-list").querySelector(".bg-row-main"); if (r) r.focus(); };
  const ohText = el("div", "bg-out-title");
  ohText.append(el("code", "bg-out-cmd"), el("span", "bg-out-meta"));
  const copy = el("button", "btn btn-outline btn-sm bg-copy");
  copy.type = "button";
  copy.append(icon("copy"), el("span"));
  copy.onclick = () => bgCopy(copy);
  const stop = el("button", "btn btn-outline btn-sm bg-stop");
  stop.type = "button";
  stop.id = "bg-out-stop";
  stop.append(icon("square"), el("span"));
  stop.onclick = () => { if (bgp && bgp.selected) bgStop(bgp.sid, bgp.selected, stop); };
  oh.append(backBtn, ohText, copy, stop);
  const trim = el("p", "bg-trim");
  trim.hidden = true;
  const pre = el("pre", "term bg-pre");
  pre.id = "bg-pre";
  pre.tabIndex = 0;
  pre.addEventListener("scroll", () => { if (!bgp) return; const f = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 24; if (f !== bgp.follow) { bgp.follow = f; $("bg-jump").hidden = f; } });
  const jump = el("button", "btn btn-sm bg-jump");
  jump.id = "bg-jump";
  jump.type = "button";
  jump.hidden = true;
  jump.append(icon("arrow-down"), el("span"));
  jump.onclick = () => { if (!bgp) return; bgp.follow = true; jump.hidden = true; pre.scrollTop = pre.scrollHeight; };
  out.append(oh, trim, pre, jump);
  body.append(list, out);
  const msg = el("p", "bg-msg");
  msg.id = "bg-msg";
  msg.setAttribute("role", "status");
  panel.append(head, body, msg);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closeBg(true);
  box.addEventListener("keydown", (e) => { if (e.key === "Escape" && bgp) { e.preventDefault(); e.stopPropagation(); closeBg(true); } });
}
buildBg();
function bgLabel() {
  document.querySelector("#bg-title .bg-title-text").textContent = t("bg.title");
  for (const b of document.querySelectorAll("#bg-panel [data-bg-view]")) b.textContent = t(b.dataset.bgView === "all" ? "bg.viewAll" : "bg.viewSession");
  document.querySelector("#bg-panel .bg-tabs").setAttribute("aria-label", t("bg.views"));
  $("bg-close").setAttribute("aria-label", t("bg.close"));
  $("bg-close").title = t("bg.close");
  const back = document.querySelector("#bg-panel .bg-back");
  back.setAttribute("aria-label", t("bg.back"));
  back.title = t("bg.back");
  document.querySelector("#bg-panel .bg-copy span").textContent = t("code.copy");
  document.querySelector("#bg-out-stop span").textContent = t("bg.stop");
  document.querySelector("#bg-jump span").textContent = t("bg.jump");
  $("bg-pre").setAttribute("aria-label", t("bg.output"));
}
bgLabel();

function openBg(view, sid, task) {
  if (!bgp) {
    App.closeOverlays("open:overlay");
    const a = document.activeElement;
    if (document.body.classList.contains("drawer-open")) setDrawer(false);
    bgp = { opener: a && a !== document.body ? a : null, view: "session", sid: current, tasks: bgSession ? bgSession.tasks : [], all: [], selected: null, want: null, buf: null, loading: false, queue: [], follow: true, msg: "", tick: setInterval(() => renderBg(), 1000) };
    $("bg-panel").hidden = false;
    backStack.open("background", () => closeBg(true));
    $("app").inert = true;
  }
  bgp.view = view === "all" || !current ? "all" : "session";
  if (task && sid && sid !== current) { bgp.want = task; openSession(sid); }
  else if (task) { bgp.selected = task; bgp.buf = null; bgLoadOutput(); }
  renderBg();
  $("bg-close").focus();
  if (bgp.view === "all") bgLoadAll(); else bgLoadSession();
}
function closeBg(refocus) {
  if (!bgp) return;
  const { opener } = bgp;
  clearInterval(bgp.tick);
  bgp = null;
  backStack.close("background");
  $("bg-panel").hidden = true;
  $("bg-list").replaceChildren();
  $("bg-pre").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("background", { close: () => closeBg(), closeOn: { login: 83, hashchange: 43, "open:overlay": 43, "open:launcher": 53, "open:settings": 63, settings: 53 } });
function bgShow(view) {
  if (!bgp) return;
  bgp.view = view === "all" || !current ? "all" : "session";
  renderBg();
  if (bgp.view === "all") bgLoadAll(); else bgLoadSession();
}
async function bgLoadSession() {
  const sid = bgp && bgp.sid;
  if (!sid) return;
  try {
    const r = await api(`/api/sessions/${sid}/background`);
    if (!bgp || bgp.sid !== sid) return;
    bgp.tasks = Array.isArray(r.tasks) ? r.tasks : [];
    bgInfo = { enabled: r.enabled === true, limit: r.limit };
    renderBg();
  } catch (err) { if (bgp && (err.message !== "unauthorized" || err.code)) bgSay(() => t("bg.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); }
}
async function bgLoadAll() {
  const ask = ++bgAsked, heard = bgHeardN;
  try {
    const r = await api("/api/background");
    if (!bgp) return;
    const next = bgCountsTaken(r, ask, heard);
    if (!next) return; // (a newer answer is shown)
    bgp.all = Array.isArray(r.running) ? r.running : [];
    bgInfo = { enabled: r.enabled === true, limit: r.limit };
    if (JSON.stringify(next) !== JSON.stringify(bgCounts)) { bgCounts = next; syncBgPill(); renderSessions(); }
    renderBg();
  } catch (err) { if (bgp && (err.message !== "unauthorized" || err.code)) bgSay(() => t("bg.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); }
}
function bgSay(fn) {
  if (!bgp) return;
  bgp.msg = fn ? fn() : "";
  if ($("bg-msg").textContent !== bgp.msg) $("bg-msg").textContent = bgp.msg;
}
function bgTask() { return bgp && bgp.selected ? (bgp.tasks || []).find((x) => x.id === bgp.selected) || null : null; }
function bgMeta(task, all) {
  const b = bgBadge(task), parts = [t(b.key, b.params)];
  if (task.startedAt) parts.push(t("bg.started", { time: relTime(task.startedAt) }));
  parts.push(t(task.status === "running" || task.status === "starting" ? "bg.runningFor" : "bg.ranFor", { time: bgRan(task) }));
  if (task.pid && (task.status === "running" || task.status === "starting")) parts.push(`pid ${task.pid}`);
  if (all) { const s = knownSessions().find((x) => x.id === task.sessionId); parts.push(s ? sessionTitle(s.title) : `#${task.sessionId}`); }
  return parts.join(" · ");
}
/** The panel from bgp (the rows again; the output view's head). `all`: the language changed: every text again. */
function renderBg(all) {
  if (!bgp) return;
  const panel = $("bg-panel");
  if (!current && bgp.view === "session") bgp.view = "all";
  for (const b of panel.querySelectorAll("[data-bg-view]")) { b.setAttribute("aria-pressed", String(b.dataset.bgView === bgp.view)); b.disabled = b.dataset.bgView === "session" && !current; }
  const sel = bgp.view === "session" ? bgTask() : null;
  if (bgp.view === "session" && bgp.selected && !sel && bgp.tasks.length) { bgp.selected = null; bgp.buf = null; }
  panel.dataset.detail = sel ? "1" : "";
  const list = $("bg-list");
  const fa = document.activeElement, key = fa && list.contains(fa) ? fa.dataset.bgKey : undefined;
  const rows = bgp.view === "all" ? bgp.all : [...(bgp.tasks || [])];
  const kids = [];
  if (bgp.view === "session" && bgInfo.enabled === false) kids.push(el("p", "bg-empty", t("bg.off")));
  if (!rows.length) kids.push(el("p", "bg-empty", t(bgp.view === "all" ? "bg.noneRunning" : "bg.none")));
  for (const task of rows) {
    const row = el("div", "bg-row");
    const b = bgBadge(task);
    row.dataset.tone = b.tone;
    if (task.id === bgp.selected && bgp.view === "session") row.dataset.selected = "1";
    const main = el("button", "bg-row-main");
    main.type = "button";
    main.dataset.bgKey = `open:${task.id}`;
    main.setAttribute("aria-pressed", String(task.id === bgp.selected && bgp.view === "session"));
    const cmd = el("code", "bg-row-cmd", task.command || "");
    cmd.title = task.command || "";
    main.append(el("span", "bg-dot"), el("span", "bg-row-text"));
    main.lastChild.append(cmd, el("span", "bg-row-meta", bgMeta(task, bgp.view === "all")));
    main.onclick = () => bgChoose(task);
    row.append(main);
    if (task.status === "running" || task.status === "starting") {
      const stop = el("button", "btn btn-outline btn-sm bg-stop");
      stop.type = "button";
      stop.dataset.bgKey = `stop:${task.id}`;
      stop.append(icon("square"), el("span", "", t("bg.stop")));
      stop.setAttribute("aria-label", t("bg.stopTitle", { command: task.command || task.id }));
      stop.onclick = () => bgStop(bgp.view === "all" ? task.sessionId : bgp.sid, task.id, stop);
      row.append(stop);
    }
    kids.push(row);
  }
  list.replaceChildren(...kids);
  if (key) { const again = list.querySelector(`[data-bg-key="${CSS.escape(key)}"]`); if (again) again.focus({ preventScroll: true }); }
  const out = $("bg-out");
  out.hidden = !sel;
  if (sel) {
    out.querySelector(".bg-out-cmd").textContent = sel.command || "";
    out.querySelector(".bg-out-cmd").title = sel.command || "";
    out.querySelector(".bg-out-meta").textContent = bgMeta(sel, false);
    out.dataset.tone = bgBadge(sel).tone;
    $("bg-out-stop").hidden = !(sel.status === "running" || sel.status === "starting");
    $("bg-out-stop").setAttribute("aria-label", t("bg.stopTitle", { command: sel.command || sel.id }));
    if (all) bgDraw(true);
  }
  if ($("bg-msg").textContent !== bgp.msg) $("bg-msg").textContent = bgp.msg;
}
function bgChoose(task) {
  if (!bgp) return;
  if (bgp.view === "all") { openBg("session", task.sessionId, task.id); return; }
  bgp.selected = task.id;
  bgp.buf = null;
  bgp.follow = true;
  $("bg-jump").hidden = true;
  renderBg();
  bgDraw(true);
  bgLoadOutput();
  if (bgPhone.matches) $("bg-pre").focus({ preventScroll: true });
}
/** Reads the end of the chosen task's output (or from the buffer's end after a gap), then the pieces that came meanwhile. */
async function bgLoadOutput(fromEnd) {
  if (!bgp || !bgp.selected || !bgp.sid) return;
  if (bgp.loading) { bgp.again = true; return; }
  const sid = bgp.sid, id = bgp.selected, from = fromEnd && bgp.buf ? bgp.buf.to : undefined;
  bgp.loading = true;
  try {
    const r = await api(`/api/sessions/${sid}/background/${encodeURIComponent(id)}${from !== undefined ? `?from=${from}` : ""}`);
    if (!bgp || bgp.sid !== sid || bgp.selected !== id) return;
    if (from !== undefined && bgp.buf && r.from === bgp.buf.to) {
      const m = bgMerge(bgp.buf, { from: r.from, to: r.to, text: r.text });
      if (m) { bgp.buf = m; bgDraw(m.cut, m.add); }
    } else {
      bgp.buf = bgBound({ from: r.from, to: r.to, text: r.text || "", trimmed: r.from > 0 });
      bgDraw(true);
    }
    // its view (status, bytes) from the answer
    if (r.task) bgp.tasks = (bgp.tasks || []).map((x) => (x.id === id ? r.task : x));
    const q = bgp.queue;
    bgp.queue = [];
    for (const p of q) bgPiece(p);
    renderBg();
  } catch (err) {
    if (bgp && (err.message !== "unauthorized" || err.code)) bgSay(() => t("bg.loadFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    if (bgp) { bgp.loading = false; if (bgp.again) { bgp.again = false; bgLoadOutput(true); } }
  }
}
/** One `bg-output` piece of the chosen task: appended, or the rest read again after a gap. */
function bgPiece(p) {
  if (!bgp || !bgp.buf) return;
  const m = bgMerge(bgp.buf, p);
  if (!m) { bgLoadOutput(true); return; }
  bgp.buf = m;
  if (m.add || m.cut) bgDraw(m.cut, m.add);
}
function onBgOutput(ev) {
  let d;
  try { d = JSON.parse(ev.data); } catch { return; }
  if (!bgp || !d || d.id !== bgp.sid || d.task !== bgp.selected) return;
  if (bgp.loading || !bgp.buf) { bgp.queue.push(d); if (bgp.queue.length > 400) bgp.queue.shift(); return; }
  bgPiece(d);
}
App.onSse("bg-output", onBgOutput, { stream: "session", order: 163 }); // a running task printed (Stage 3.9v)
/** The output in the DOM: all of it again (`full`), or `add` appended; the end kept in view while following. */
function bgDraw(full, add) {
  if (!bgp) return;
  const pre = $("bg-pre"), buf = bgp.buf;
  const trim = document.querySelector("#bg-panel .bg-trim");
  if (!buf) { pre.replaceChildren(el("span", "bg-wait", t("bg.loading"))); trim.hidden = true; return; }
  if (full || pre.childNodes.length > 200 || pre.querySelector(".bg-wait")) pre.replaceChildren(document.createTextNode(buf.text));
  else if (add) pre.append(document.createTextNode(add));
  if (!buf.text) pre.replaceChildren(el("span", "bg-wait", t("bg.noOutput")));
  trim.hidden = !buf.trimmed;
  trim.textContent = buf.trimmed ? t("bg.trimmed", { kb: Math.round(BG_VIEW_MAX / 1024) }) : "";
  if (bgp.follow) pre.scrollTop = pre.scrollHeight;
}
async function bgCopy(btn) {
  if (!bgp || !bgp.buf) return;
  const ok = await copyText(bgp.buf.text);
  const label = btn.querySelector("span");
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(btn.__t);
  btn.__t = setTimeout(() => { label.textContent = t("code.copy"); }, 1500);
}
async function bgStop(sid, id, btn) {
  if (!sid || !id) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/sessions/${sid}/background/stop`, { method: "POST", body: JSON.stringify({ id }) });
    bgSay(() => t("bg.stopped"));
    if (bgp && bgp.view === "all") bgLoadAll(); else bgLoadSession();
  } catch (err) {
    if (btn) btn.disabled = false;
    if (err.message !== "unauthorized" || err.code) bgSay(() => t("bg.stopFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  }
}
bgPhone.addEventListener("change", () => renderBg());
App.on("launcher", (L) => L.act(t("bg.menu"), "terminal", () => { leaveSettings(); openBg(current ? "session" : "all"); }, { keywords: "background tasks running now dev server" }), 73);

// ---- the transcript card ------------------------------------------------------------------------------------------------
/**
 * A card (a fold card like "!cmd"'s). The first card of tasks that ended together (Stage 4.6f, D217) comes in a box with
 * the group's title line over it: the box is the log's row (its key), the card in it is as the group's other cards.
 */
function makeBgCard(item) {
  const card = makeFoldCard(item);
  if (!bgGroupHead(item)) return card;
  const box = el("div", "bg-group");
  box.append(el("div", "bg-group-head"), card);
  bgFillHead(box.firstChild, item);
  return box;
}
/** The title line: "3 background tasks ended" and, when some did not exit with code 0, a badge with how many. */
function bgFillHead(head, item) {
  const h = bgGroupHead(item);
  head.hidden = !h;
  if (!h) { head.replaceChildren(); return; }
  const parts = [icon("terminal", "ti"), el("span", "bg-group-title", t("bg.groupHead", { count: h.count }))];
  if (h.failed) parts.push(el("span", "badge badge-danger", t("bg.groupFailed", { count: h.failed })));
  head.replaceChildren(...parts);
}
function fillBgCard(n, item) {
  if (n.classList.contains("bg-group")) { // (the box: its line, then its card; the card names the entry, as the others)
    delete n.dataset.eid;
    delete n.dataset.itype;
    bgFillHead(n.firstElementChild, item);
    fillItem(n.lastElementChild, item);
    return;
  }
  n.__item = item;
  const badge = bgBadge(item);
  n.className = item.group > 1 ? `tool bg-card bg-grouped${item.gi ? "" : " bg-group-first"}${item.gi === item.group - 1 ? " bg-group-last" : ""}` : "tool bg-card";
  n.dataset.status = badge.tone;
  if (!n.dataset.user) n.open = true;
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const parts = [icon("terminal", "ti"), el("span", "bg-card-label", t("bg.cardLabel")), el("code", "target", item.command || ""),
    el("span", `badge badge-${badge.tone === "done" ? "muted" : badge.tone === "error" ? "danger" : "warning"}`, t(badge.key, badge.params)),
    el("span", "bg-card-ms", bgDuration(item.ms)), icon("chevron", "chev")];
  s.replaceChildren(...parts);
  s.title = item.command || "";
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const bar = el("div", "bg-card-actions");
  if (item.clipped) bar.append(el("span", "bg-card-cut", t("bg.cardEnd")));
  const show = el("button", "bg-card-open");
  show.type = "button";
  show.append(icon("terminal"), el("span", "", t("bg.showOutput")));
  const copy = el("button", "bg-card-copy");
  copy.type = "button";
  copy.title = t("bg.copyOutput");
  copy.setAttribute("aria-label", t("bg.copyOutput"));
  copy.append(icon("copy"), el("span", "", t("code.copy")));
  bar.append(show, copy);
  const when = timeNode(item.at);
  if (when) bar.append(when);
  body.replaceChildren(bar, el("pre", "term", item.output || t("bg.noOutput")));
}
App.itemType("background", { make: makeBgCard, fill: fillBgCard });
$("log").addEventListener("click", async (e) => {
  const copy = e.target.closest(".bg-card-copy"), open = e.target.closest(".bg-card-open");
  const card = (copy || open) && (copy || open).closest("details.bg-card"), item = card && card.__item;
  if (!item) return;
  if (open) { openBg("session", current, item.task); return; }
  const ok = await copyText(item.output || "");
  const label = copy.querySelector("span");
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(copy.__t);
  copy.__t = setTimeout(() => { label.textContent = t("code.copy"); }, 1500);
});

// ---- Settings > Extensions: the running tasks per session on the switch's card ----------------------------------------------
function bgLimitCard(row, card) {
  if (row.id !== "background") return;
  const box = el("div", "bg-limit");
  const lab = el("span", "bg-limit-label", t("bg.limit"));
  lab.id = "bg-limit-label";
  const n = Number.isSafeInteger(bgInfo.limit) ? bgInfo.limit : null;
  const step = (d, ic, label) => {
    const b = el("button", "icon-btn bg-limit-step");
    b.type = "button";
    b.dataset.bgStep = String(d);
    b.append(icon(ic));
    b.setAttribute("aria-label", label);
    b.title = label;
    b.disabled = n === null || n + d < 1 || n + d > 50;
    b.onclick = () => bgSaveLimit(n + d, d);
    return b;
  };
  const val = el("output", "bg-limit-n", n === null ? "…" : String(n));
  val.setAttribute("aria-labelledby", lab.id);
  box.append(lab, step(-1, "minus", t("bg.limitLess")), val, step(1, "plus", t("bg.limitMore")));
  // (Stage 4.9k, D255) the quiet limit: a listbox (no native select)
  const quiet = el("div", "bg-limit bg-quiet");
  const q = Number.isSafeInteger(bgQuiet) ? bgQuiet : null;
  const qName = (m) => (m === 0 ? t("bg.quietNever") : m % 60 === 0 ? t("bg.quietHours", { count: m / 60 }) : t("bg.quietMinutes", { count: m }));
  const options = q === null ? [{ value: "", label: "…", icon: "clock" }] : window.PiaynLib.bgQuietChoices(q).map((m) => ({ value: String(m), label: qName(m), icon: "clock" }));
  quiet.append(el("span", "bg-limit-label", t("bg.quiet")), mcpSelect({ key: "bg-quiet", label: "", name: t("bg.quiet"), options, value: q === null ? "" : String(q), onPick: (v) => bgSaveQuiet(Number(v)), disabled: q === null }));
  card.append(box, quiet, el("p", "field-hint", t("bg.quietHint")));
  if (n === null || q === null) bgLoadCounts().then(() => { if (Number.isSafeInteger(bgInfo.limit) && Number.isSafeInteger(bgQuiet) && typeof renderExtensions === "function" && page === "settings" && settingsTab === "extensions") renderExtensions(); });
}
async function bgSaveQuiet(n) {
  if (!Number.isSafeInteger(n) || n === bgQuiet) return;
  try {
    const r = await api("/api/background", { method: "POST", body: JSON.stringify({ quietMinutes: n }) });
    bgQuiet = r.quietMinutes;
  } catch (err) { if (err.message !== "unauthorized" || err.code) notice(() => t("bg.quietFailed", { error: requestErrorText(err.code, err.message, err.params) })); }
  if (typeof renderExtensions === "function" && page === "settings" && settingsTab === "extensions") {
    renderExtensions();
    document.querySelector('#se-list [data-ui-key="bg-quiet"]')?.focus();
  }
}
App.on("extCard", bgLimitCard, 13);
async function bgSaveLimit(n, d) {
  try {
    const r = await api("/api/background", { method: "POST", body: JSON.stringify({ limit: n }) });
    bgInfo = { ...bgInfo, limit: r.limit };
    if (Number.isSafeInteger(r.quietMinutes)) bgQuiet = r.quietMinutes;
  } catch (err) { if (err.message !== "unauthorized" || err.code) notice(() => t("bg.limitFailed", { error: requestErrorText(err.code, err.message, err.params) })); }
  if (typeof renderExtensions === "function" && page === "settings" && settingsTab === "extensions") {
    renderExtensions();
    // (the cards were built again: the focus goes back to the button pressed, or the other one at an end)
    const same = document.querySelector(`#se-list .bg-limit-step[data-bg-step="${d}"]`);
    const other = document.querySelector(`#se-list .bg-limit-step[data-bg-step="${-d}"]`);
    (same && !same.disabled ? same : other)?.focus();
  }
}
