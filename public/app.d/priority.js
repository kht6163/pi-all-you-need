"use strict";
// ---- the Priority view of the session list (Stage 4.1e, D193; lib.d/priority.js; adapted from pi-pocket (MIT) 0.27.0
// web/sessions.js Priority mode) ---------------------------------------------------------------------------------------
// A fourth sidebar view (hook "sessionView", renderSessions): the active list in four groups, Needs you (an Ask card
// waiting first, then a failed run, then failed subagents: the row's line says which), Ready to read (with Mark all
// read: every finished run in it seen, and one marked unread by hand read again), Working and Quiet. An asking row's Answer unfolds its cards right under it
// (GET /api/sessions/:id/ask, askCardNode of app.d/ask.js: the same picks as the dock's), so the person answers without
// opening the session. The view's tab counts what needs the person (in every view). The open session keeps the group
// it had when it was opened (reading it does not move it under the finger) unless it then needs the person. Rows move
// between groups when a `sessions` event changes them, not while the focus is in an unfolded card. Every row and group
// stays a flat child of #sessions (session-tree rule). Failed runs and subagents also get a mark in every view's row.
const { priorityGroups, priorityNeed, priorityStalled, priorityCount, askSummary } = window.PiaynLib;
let prioHold = {}; // the open session -> the group it had when opened
let prioLast = {}; // id -> its group in the last drawing
const prioOpen = new Set(); // asking rows whose cards are unfolded
const prioCards = new Map(); // id -> { cards, at } (GET /ask), or { loading: gen }
let prioGen = 0, prioCountQueued = false;
/** The view: its nodes for renderSessions (null: not this view). */
function prioView(view, ctx) {
  if (view !== "priority") return null;
  const groups = priorityGroups(ctx.rows, seen, since, current && prioHold[current] ? { [current]: prioHold[current] } : {}, marked);
  const out = [];
  prioLast = {};
  for (const { group, rows } of groups) {
    const head = el("div", "group prio-group");
    head.dataset.group = group;
    head.append(el("span", "", t(`priority.${group}`)), el("span", "prio-n", String(rows.length)));
    if (group === "ready") {
      const b = el("button", "link-btn prio-read", t("priority.markAll"));
      b.type = "button";
      b.onclick = () => prioMarkAll(rows);
      head.append(b);
    }
    out.push(head);
    for (const s of rows) {
      prioLast[s.id] = group;
      out.push(ctx.row(s));
      if (group === "needs") out.push(...prioNeedNodes(s));
    }
  }
  if (!out.length) out.push(el("p", "s-empty", t("priority.empty")));
  prioSyncCount();
  return out;
}
App.on("sessionView", prioView, 17);
/** A Needs-you row's line under it (and, for an asking one, its cards when unfolded). */
function prioNeedNodes(s) {
  const need = priorityNeed(s), sub = el("div", "prio-sub");
  sub.dataset.for = s.id;
  sub.dataset.need = need;
  const nodes = [sub];
  if (need === "ask") {
    const c = prioCards.get(s.id), cards = c && c.cards ? c.cards : [];
    sub.append(icon("message"), el("span", "prio-why", cards.length ? askSummary(cards[0]) : t("ask.row")));
    const open = prioOpen.has(s.id);
    const b = el("button", "btn btn-outline btn-sm prio-answer", t(open ? "priority.hide" : "priority.answer"));
    b.type = "button";
    b.setAttribute("aria-expanded", String(open));
    b.onclick = () => { if (prioOpen.has(s.id)) prioOpen.delete(s.id); else { prioOpen.add(s.id); void prioLoad(s.id); } renderSessions(); };
    sub.append(b);
    if (open) {
      const box = el("div", "prio-ask");
      box.dataset.for = s.id;
      if (cards.length) box.append(...cards.map((card) => askCardNode(s.id, card)));
      else box.append(el("p", "s-empty", t(c && c.failed ? "priority.loadFailed" : "priority.loading")));
      nodes.push(box);
      if (!c || (cards.length && cards.every((card) => askSent.has(askKey(s.id, card.id))))) prioLater(s.id);
    }
  } else if (need === "failed") {
    sub.append(icon("triangle-alert"), el("span", "prio-why", t("priority.failed", { why: s.failed })));
  } else if (need === "agents") {
    sub.append(icon("triangle-alert"), el("span", "prio-why", t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length })));
  } else if (need === "stalled") {
    sub.append(icon("triangle-alert"), el("span", "prio-why", prioStalledText(s)));
  }
  return nodes;
}
/** (Stage 5.0j, D265) What the stall watch says of a row: no progress since …, its subagents with none. */
function prioStalledText(s) {
  const own = typeof s.stalled === "number" && s.stalled > 0 ? t("priority.stalled", { time: new Date(s.stalled).toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }) }) : "";
  const kids = Array.isArray(s.stalledAgents) && s.stalledAgents.length ? t("priority.stalledAgents", { names: s.stalledAgents.join(", "), count: s.stalledAgents.length }) : "";
  return [own, kids].filter(Boolean).join(" · ");
}
/** (Stage 5.0j) A `sessions` event's stalled sessions {id: since} and parents' stalled subagents {id: [names]} onto the rows (every event names them all). */
function prioApplyStalled(ev) {
  const own = ev && ev.stalled && typeof ev.stalled === "object" ? ev.stalled : {}, kids = ev && ev.stalledAgents && typeof ev.stalledAgents === "object" ? ev.stalledAgents : {};
  for (const r of knownSessions()) {
    const at = Object.hasOwn(own, r.id) && typeof own[r.id] === "number" ? own[r.id] : undefined;
    if (at !== undefined) r.stalled = at; else delete r.stalled;
    const names = Object.hasOwn(kids, r.id) && Array.isArray(kids[r.id]) ? kids[r.id].filter((n) => typeof n === "string") : [];
    if (names.length) r.stalledAgents = names; else delete r.stalledAgents;
  }
}
/** An asking row's cards (GET /ask): only the newest request's answer is kept; drawn again when it lands. */
async function prioLoad(id) {
  const gen = ++prioGen;
  const was = prioCards.get(id);
  prioCards.set(id, { ...(was && was.cards ? { cards: was.cards } : {}), loading: gen });
  let cards = null, failed = false;
  try { const r = await api(`/api/sessions/${encodeURIComponent(id)}/ask`); cards = Array.isArray(r.asks) ? r.asks : []; } catch { failed = true; }
  const now = prioCards.get(id);
  if (!now || now.loading !== gen) return; // a newer request took the slot
  prioCards.set(id, failed ? { failed: true } : { cards, at: Date.now() });
  if (sideView === "priority" && !prioTyping()) renderSessions();
}
/** Look again soon: the card was answered (a next call may ask in the same session) or not loaded yet. */
function prioLater(id) {
  const c = prioCards.get(id);
  if (c && c.loading) return;
  setTimeout(() => { if (prioOpen.has(id) && sideView === "priority") void prioLoad(id); }, 800);
}
/** Whether the person types in an unfolded card (a redraw would take the focus away). */
function prioTyping() {
  const a = document.activeElement;
  return !!(a && a.closest && a.closest(".prio-ask"));
}
/** Mark all read: every finished run in Ready to read is seen. */
function prioMarkAll(rows) {
  let moved = false;
  for (const r of rows) {
    if (typeof r.endedAt === "number") moved = markSeen(store(), seen, r.id, r.endedAt) || moved;
    if (markUnread(store(), marked, r.id, false)) moved = true; // (Stage 4.1f) one marked unread by hand too
  }
  if (moved) { syncRowStates(); renderSessions(); }
}
/** The view tab's count: what needs the person (every view; once per task). */
function prioSyncCount() {
  if (prioCountQueued) return;
  prioCountQueued = true;
  queueMicrotask(() => {
    prioCountQueued = false;
    const n = priorityCount(knownSessions().filter((s) => !s.archived), seen, since, marked), c = $("prio-count");
    if (!c) return;
    c.hidden = n === 0;
    if (c.textContent !== String(n)) c.textContent = String(n);
    const btn = c.closest("[data-side]");
    if (btn) { const label = n ? t("priority.tabCount", { count: n }) : t("priority.tab"); if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label); }
  });
}
/** A `sessions` event: rows may change group; unfolded asking rows look at their cards again; the tab's count. */
function prioOnActivity(e) {
  try { prioApplyStalled(JSON.parse(e.data)); } catch {}
  const asking = new Set(knownSessions().filter((s) => s.asking).map((s) => s.id));
  for (const id of [...prioOpen]) { if (!asking.has(id)) { prioOpen.delete(id); prioCards.delete(id); } else void prioLoad(id); }
  for (const id of [...prioCards.keys()]) if (!asking.has(id)) prioCards.delete(id);
  prioSyncCount();
  // (Stage 4.7l) a failed run's mark comes and goes in every view's row, not only with the next drawing of the list
  const marks = JSON.stringify(knownSessions().filter((s) => typeof s.failed === "string" || (Array.isArray(s.failedAgents) && s.failedAgents.length) || priorityStalled(s)).map((s) => [s.id, s.failed, s.failedAgents, s.stalled, s.stalledAgents]));
  const moved = marks !== prioMarks;
  prioMarks = marks;
  if ((sideView === "priority" || moved) && !prioTyping()) renderSessions();
}
let prioMarks = "";
App.onSse("sessions", prioOnActivity, { stream: "both", order: 157 }); // (Stage 4.1e) after onActivity (10) patched the rows
App.on("sessionOpen", (id) => { prioHold = prioLast[id] && prioLast[id] !== "needs" ? { [id]: prioLast[id] } : {}; }, 167);
App.on("relocalize", prioSyncCount, 277);
// a failed run or failed subagents: a mark in the row, in every view (the Priority view says why under it); (Stage 5.0j)
// so is the stall watch's word (a team member's own row, a parent's for its subagents)
function prioRowMark(s, line) {
  prioSyncCount();
  const failed = typeof s.failed === "string" || (Array.isArray(s.failedAgents) && s.failedAgents.length);
  if (!failed && !priorityStalled(s)) return;
  const m = icon("triangle-alert", failed ? "s-failed" : "s-failed s-stalled");
  m.setAttribute("role", "img");
  const l = typeof s.failed === "string" ? t("priority.failed", { why: s.failed }) : failed ? t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length }) : prioStalledText(s);
  m.setAttribute("aria-label", l);
  m.title = l;
  line.append(m);
}
App.on("sessionRow", prioRowMark, 17);
