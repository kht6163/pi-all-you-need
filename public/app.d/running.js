"use strict";
// ---- the Running now board (Stage 4.5a, D208; after pi-pocket (MIT) 0.28.0-beta.2–3 web/running-board.js, 0ad80528
// and its follow-ups a15227cd … 4dc9d650, a smaller part): every session at work and every scheduled message on one page
// over the app (a modal: #app inert, a back-stack layer — Esc, Back, the backdrop and Close close it; no route of its
// own). Stage 5.6b (D291): one modal, #rn-board, with two tabs (#rn-tabs): "Sessions" (this board, #rn-pane-sessions)
// and "Subagents" (the subagents board, its pane #sb-board filled by app.d/subagents-board.js, which loads after this
// file: boardShow / boardHide / boardEnd). One layer whichever tab shows (switching adds no history); only the tab shown
// asks its server again (the other's timer stops: `away`); the tabs' badges are the sessions at work (the sidebar
// button's count) and the subagents that need you (every listed row's failedAgents, the Priority view's). The
// sessions tab's line counts the sessions at work (not those with only a schedule) and
// the scheduled messages. "Coming up": a timeline of the next 24 hours, a lane per session with its scheduled messages
// as pins (a repeat expanded RUNNING_TIMES times at most, lib.d/running.js runningTimes), the time on the schedule's
// own clock with its zone's name when it is not this browser's, and what goes out next as a snippet. Under it a row per
// session: those at work (its title opens it, its folder, the message its run works on as a snippet, Busy and a Stop
// pill — POST /api/sessions/<id>/abort), then the idle ones that have schedules, each with its next three. Opened from
// the launcher and the sidebar's button beside its close (its count: the listed sessions at work). Data: GET
// /api/running (src/features/running.ts), asked again while it shows: on the `sessions` event, when a stream
// (re)opens, and on a timer (5 s while one works, 15 s otherwise; none while the tab is hidden). Each request is
// numbered: an answer a newer request passed is not shown, and the board kept for the next opening (shown at once
// while it asks again) is the answer to the newest request (runningTake). A request with no answer after RN_STALE_MS
// stops holding the next. Server strings go in as text only; pin places are data-x steps (no inline styles: CSP).
// Stage 5.8u (D320): a row's title previews that session over the board (app.d/peek.js, one layer more; closed: the
// board again); its Go to session opens it (Ctrl/⌘+click or a new tab: the link's href).
const { runningView, runningRows, runningCounts, runningTimeline, runningSnippet, runningFolder, runningZoneName, runningClock, runningIn, runningTake } = window.PiaynLib;
const rnPhone = matchMedia("(max-width: 699px)");
/** How often the board asks again while one works / otherwise; how long an answer may take before the next ask goes anyway. */
const RN_EVERY_MS = 5000, RN_IDLE_MS = 15000, RN_STALE_MS = 15000;
/** This browser's time zone: a schedule in another one says its zone's name. */
const rnHere = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } })();
// while the board shows: { opener, tab ("sessions" | "subagents", Stage 5.6b), away (another tab shows: nothing asked),
// view (lib runningView), offset (server - local ms), fresh (an answer since it
// opened), error, timer, due, asked (the newest request's number), inflight (when it was sent; 0: none), again, sig, msg,
// lit (a session picked on the timeline), stopping (ids whose Stop was sent), tick }
let rn = null;
/** Every request is numbered; the board kept for the next opening is the newest request's answer ({seq, value: {view, offset}}). */
let rnSeq = 0, rnKept = null, rnCountQueued = false;

/** (Stage 5.6b) The tabs: their ids, panes and labels. */
const RN_TABS = [["sessions", "rn-pane-sessions", "rn.tabSessions"], ["subagents", "sb-board", "rn.tabSubagents"]];
function buildRunning() {
  const { box, back, panel } = sheetFrame({ id: "rn-board", box: "rn-board", panel: "rn-panel", tag: "section", title: "rn-title", focusable: true });
  const head = el("div", "rn-head");
  const titles = el("div", "rn-titles");
  const title = el("h2", "cf-title rn-title");
  title.id = "rn-title";
  title.append(icon("activity"), el("span", "rn-title-text"));
  titles.append(title);
  // (Stage 5.6b, D291) the two tabs: a tablist, each with its count
  const tabs = el("div", "rn-tabs");
  tabs.id = "rn-tabs";
  tabs.setAttribute("role", "tablist");
  for (const [tab, pane] of RN_TABS) {
    const b = el("button", "rn-tab");
    b.type = "button";
    b.id = `rn-tab-${tab}`;
    b.dataset.tab = tab;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-controls", pane);
    const n = el("span", "rn-tab-n");
    n.hidden = true;
    n.setAttribute("aria-hidden", "true");
    b.append(el("span", "rn-tab-label"), n);
    tabs.append(b);
  }
  const close = el("button", "icon-btn rn-close");
  close.id = "rn-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(titles, tabs, close);
  const sessions = el("div", "rn-pane");
  sessions.id = "rn-pane-sessions";
  sessions.setAttribute("role", "tabpanel");
  sessions.setAttribute("aria-labelledby", "rn-tab-sessions");
  const sub = el("p", "rn-sub");
  sub.id = "rn-sub";
  const body = el("div", "rn-body");
  const tl = el("section", "rn-tl");
  tl.id = "rn-tl";
  tl.setAttribute("aria-labelledby", "rn-tl-title");
  const mx = el("div", "rn-matrix");
  mx.id = "rn-matrix";
  mx.setAttribute("role", "list");
  body.append(tl, mx);
  // the outcome of a Stop that failed: one live region, written only when its text changes
  const msg = el("p", "rn-msg");
  msg.id = "rn-msg";
  msg.setAttribute("role", "status");
  sessions.append(sub, body, msg);
  // the subagents tab's pane: app.d/subagents-board.js fills it (buildBoard)
  const agents = el("div", "sb-pane");
  agents.id = "sb-board";
  agents.setAttribute("role", "tabpanel");
  agents.setAttribute("aria-labelledby", "rn-tab-subagents");
  agents.hidden = true;
  panel.append(head, sessions, agents);
  document.body.append(box);
  back.onclick = () => closeRunning(true);
  close.onclick = () => closeRunning(true);
  box.addEventListener("keydown", rnKey);
  box.addEventListener("click", rnClick);
  // the sidebar's way in: beside its close button
  const b = el("button", "icon-btn rn-btn");
  b.id = "rn-btn";
  b.type = "button";
  b.setAttribute("aria-haspopup", "dialog");
  const n = el("span", "rn-btn-count");
  n.id = "rn-btn-count";
  n.hidden = true;
  n.setAttribute("aria-hidden", "true");
  b.append(icon("activity"), n);
  b.onclick = () => { leaveSettings(); openRunning(); };
  $("side-close").before(b);
}
buildRunning();
function labelRunning() {
  document.querySelector("#rn-title .rn-title-text").textContent = t("rn.title");
  $("rn-close").setAttribute("aria-label", t("rn.close"));
  $("rn-close").title = t("rn.close");
  $("rn-matrix").setAttribute("aria-label", t("rn.sessions"));
  $("rn-tabs").setAttribute("aria-label", t("rn.tabs"));
  for (const [tab, , key] of RN_TABS) $(`rn-tab-${tab}`).querySelector(".rn-tab-label").textContent = t(key);
  rnSyncCount(true);
}
labelRunning();

/** The server's clock now (the answer's `now` moved by the local time since it came). */
function rnNow() { return Date.now() + (rn ? rn.offset : 0); }
/** "in 2 hours" (Intl.RelativeTimeFormat in the UI's language). */
function rnIn(ms) { const [n, unit] = runningIn(ms); return I18N.relative(n, unit); }
/** A schedule's time on its own clock, with its zone's name when that is not this browser's. */
function rnWhen(at, zone, now) {
  const z = runningZoneName(zone, at, rnHere);
  return `${runningClock(at, zone, I18N.locale(), now)}${z ? ` ${z}` : ""}`;
}
/** A schedule's repeat in words (the schedules list's: sched.every* / sched.daily / …), or "once". */
function rnRepeat(s) { const w = scheduleWhen(s, I18N.locale()); return w.repeat ? t(w.repeat.key, w.repeat.params) : t("rn.once"); }

function renderRunning() {
  if (!rn) return;
  const view = rn.view, now = rnNow(), phone = rnPhone.matches;
  const sig = I18N.locale() + JSON.stringify([view, rn.error, rn.fresh, phone, rn.msg, rn.lit, [...rn.stopping], Math.floor(now / 60000)]);
  if (rn.sig === sig) return;
  rn.sig = sig;
  // the focus is kept by its key across the render
  const keep = keepFocus($("rn-board"), "rnKey");
  const rows = view ? runningRows(view) : [];
  const c = runningCounts(rows, view);
  const sub = !view ? "" : [t("rn.sub", { work: c.work, scheduled: c.scheduled }), ...(view.more.sessions ? [t("rn.moreSessions", { count: view.more.sessions })] : []), ...(rn.fresh ? [] : [t("rn.refreshing")])].join(" · ");
  if ($("rn-sub").textContent !== sub) $("rn-sub").textContent = sub;
  $("rn-board").dataset.fresh = rn.fresh ? "1" : "0";
  renderRunningTimeline(rows, now);
  renderRunningMatrix(rows, now);
  if ($("rn-msg").textContent !== rn.msg) $("rn-msg").textContent = rn.msg;
  keep({ scroll: false });
}
/** "Coming up": what goes out next, the axis (now, the 3-hour ticks on this browser's clock), a lane per session. */
function renderRunningTimeline(rows, now) {
  const box = $("rn-tl");
  if (!rn.view) { box.replaceChildren(); box.hidden = true; return; }
  box.hidden = false;
  const tl = runningTimeline(rows, now);
  const head = el("div", "rn-tl-head");
  const h = el("h3", "rn-tl-title", t("rn.timeline"));
  h.id = "rn-tl-title";
  const next = el("p", "rn-tl-next");
  if (tl.next) {
    next.append(el("span", "rn-tl-when", t("rn.next", { when: rnWhen(tl.next.at, tl.next.zone, now), in: rnIn(tl.next.at - now) })), el("span", "rn-tl-text", runningSnippet(tl.next.text, 120)));
    next.title = tl.next.text;
  } else next.textContent = t("rn.nextNone");
  head.append(h, next);
  const grid = el("div", "rn-tl-grid");
  const axis = el("div", "rn-axis");
  axis.setAttribute("aria-hidden", "true");
  const nowMark = el("span", "rn-now", t("rn.now"));
  nowMark.dataset.x = "0";
  axis.append(nowMark);
  for (const k of tl.ticks) {
    const tick = el("span", "rn-tick", k.day ? I18N.dateTime(new Date(k.at), { weekday: "short" }) : I18N.dateTime(new Date(k.at), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
    tick.dataset.x = String(k.x);
    if (k.day) tick.dataset.day = "1";
    axis.append(tick);
  }
  grid.append(el("span", "rn-axis-name"), axis);
  for (const lane of tl.lanes) {
    const name = el("span", "rn-lane-name", sessionTitle(lane.title));
    name.title = sessionTitle(lane.title);
    const track = el("div", "rn-track");
    track.dataset.sid = lane.id;
    if (rn.lit === lane.id) track.dataset.lit = "1";
    if (lane.more) { track.dataset.more = "1"; track.title = t("rn.goesOn"); }
    for (const p of lane.pins) {
      const pin = el("button", "rn-pin");
      pin.type = "button";
      pin.dataset.x = String(p.x);
      pin.dataset.kind = p.repeat ? "repeat" : "once";
      pin.dataset.pin = p.sid;
      pin.dataset.rnKey = `pin:${p.key}:${p.x}`;
      const when = `${rnWhen(p.at, p.zone, now)} · ${rnIn(p.at - now)}`;
      const label = t("rn.pin", { text: runningSnippet(p.text, 80), when }) + (p.count > 1 ? ` (+${p.count - 1})` : "");
      pin.setAttribute("aria-label", label);
      pin.title = label;
      if (p.count > 1) pin.append(el("span", "rn-pin-n", String(p.count)));
      track.append(pin);
    }
    grid.append(name, track);
  }
  if (!tl.lanes.length) grid.append(el("p", "rn-tl-empty", t("rn.timelineEmpty")));
  box.replaceChildren(head, grid);
}
/** A row per session: at work (its title, folder, the message its run works on, Busy and Stop), then idle with schedules. */
function renderRunningMatrix(rows, now) {
  const box = $("rn-matrix");
  if (!rn.view) { box.replaceChildren(el("p", "rn-empty", rn.error ? t("rn.failed", { error: rn.error }) : t("rn.loading"))); return; }
  const out = [];
  if (rn.error) out.push(el("p", "rn-empty rn-stale", t("rn.failed", { error: rn.error })));
  if (!rows.length) out.push(el("p", "rn-empty", t("rn.empty")));
  for (const r of rows) {
    const title = sessionTitle(r.title);
    const row = el("div", "rn-row");
    row.setAttribute("role", "listitem");
    row.dataset.sid = r.id;
    row.dataset.state = r.busy ? "busy" : r.linked ? "linked" : "idle";
    if (rn.lit === r.id) row.dataset.lit = "1";
    const who = el("div", "rn-who");
    const link = el("a", "rn-name");
    link.href = `#${r.id}`;
    link.dataset.go = r.id;
    // (Stage 5.8u, D320) a plain click previews it over the board (app.d/peek.js); a new tab: its href
    link.dataset.peek = r.id;
    link.dataset.peekName = title;
    link.dataset.peekKind = "session";
    link.dataset.rnKey = `go:${r.id}`;
    link.title = t("rn.openSession", { title });
    link.append(el("span", "rn-name-text", title));
    who.append(link);
    if (r.folder) { const f = el("span", "rn-folder", runningFolder(r.folder, 56)); f.title = r.folder; who.append(f); }
    const pills = el("div", "rn-pills");
    const pill = (kind, text) => { const p = el("span", "rn-pill", text); p.dataset.kind = kind; pills.append(p); return p; };
    if (r.busy) pill("busy", t("rn.busy"));
    if (r.linked) pill("linked", t("rn.linked"));
    if (r.limited) pill("limited", t("rn.limited"));
    if (r.asking) pill("asking", t("rn.asking"));
    // (Stage 5.0j, D265) the stall watch's word: no progress since …, or its stalled subagents (Stage 5.6c, D291: the
    // Priority view's words, lib.d/priority.js priorityStalledText)
    if (r.stalled || r.stalledAgents.length) pill("stalled", t("rn.stalled")).title = window.PiaynLib.priorityStalledText(r);
    // (Stage 5.2d, D274) its plan progress: the numbers, the step now in the title
    if (r.checklist) pill("checklist", t("progress.rn", { done: r.checklist.done, total: r.checklist.total })).title = r.checklist.now ? t(r.checklist.nowBlocked ? "progress.blockedNow" : "progress.now", { step: r.checklist.now }) : t("progress.allDone");
    if (!r.work) pill("idle", t("rn.idle"));
    if (r.archived) pill("archived", t("rn.archived"));
    if (r.busy) {
      const stop = el("button", "rn-stop");
      stop.type = "button";
      stop.dataset.stop = r.id;
      stop.dataset.rnKey = `stop:${r.id}`;
      stop.disabled = rn.stopping.has(r.id);
      stop.setAttribute("aria-label", t("rn.stopTitle", { title }));
      stop.title = t("rn.stopTitle", { title });
      stop.append(icon("circle-stop"), el("span", "", t("rn.stop")));
      pills.append(stop);
    }
    who.append(pills);
    row.append(who);
    const work = el("div", "rn-work");
    if (r.prompt && r.prompt.text) {
      const p = el("p", "rn-prompt");
      p.append(el("span", "rn-label", t("rn.workingOn")), el("span", "rn-prompt-text", runningSnippet(r.prompt.text, 160)));
      p.title = r.prompt.text;
      work.append(p);
    } else if (r.linked && !r.agents) work.append(el("p", "rn-note", t("rn.linkedNote")));
    // (Stage 5.2c, D273) its run so far ("turn 4 (12 tools) · what it does · 3m"; the board draws once a minute)
    if (r.progress) {
      const parts = window.PiaynLib.subagentProgressText(r.progress, now, { coarse: true });
      if (parts.length) {
        const p = el("p", "rn-progress");
        for (const part of parts) p.append(el("span", `rn-progress-${part.kind}`, part.text));
        work.append(p);
      }
    }
    // its subagents and members by state, "3 working · 1 queued · 2 done" (in place of the linked note)
    if (r.agents) {
      const a = el("p", "rn-agents");
      a.append(el("span", "rn-label", t("rn.agents")), el("span", "rn-agents-text", window.PiaynLib.subagentGroupText(r.agents)));
      work.append(a);
    }
    // (Stage 5.2l, D276) its workflows under way: "Workflow auth · wave 2/4 · 3/8 done, 2 running"
    for (const w of r.workflows || []) work.append(el("p", "rn-wf", window.PiaynLib.runningWorkflowText(w)));
    if (work.childNodes.length) row.append(work);
    if (r.schedules.length) {
      const list = el("ul", "rn-scheds");
      list.setAttribute("aria-label", t("rn.scheduled"));
      for (const s of r.schedules.slice(0, 3)) {
        const li = el("li", "rn-sched");
        const w = el("span", "rn-when", rnWhen(s.next, s.zone, now));
        w.title = `${s.zone} · ${rnIn(s.next - now)}`;
        li.append(w, el("span", "rn-rep", rnRepeat(s)));
        // (Stage 4.9m, D257) a repeat that skipped turns while its last message waited
        if (s.skipped) { const k = el("span", "rn-skip", t("rn.skipped", { count: s.skipped })); k.title = t("sched.skippedWhy"); li.append(k); }
        // (Stage 5.0l, D268) paused by a person: it sends nothing (no pin on the timeline); its Pause is in the schedules sheet
        if (s.paused) li.append(el("span", "rn-paused", t("rn.paused")));
        li.append(el("span", "rn-text", runningSnippet(s.text, 100)));
        li.title = s.text;
        list.append(li);
      }
      if (r.schedules.length > 3) list.append(el("li", "rn-sched-more", t("rn.schedMore", { count: r.schedules.length - 3 })));
      row.append(list);
    }
    out.push(row);
  }
  box.replaceChildren(...out);
}

/** A pin picked: its session's row is lit and brought into view. */
function rnLight(sid) {
  rn.lit = rn.lit === sid ? "" : sid;
  renderRunning();
  const row = $("rn-matrix").querySelector(`.rn-row[data-sid="${CSS.escape(sid)}"]`);
  if (row && rn.lit) row.scrollIntoView({ block: "nearest" });
}
function rnClick(e) {
  if (!rn || e.target.closest("#sb-board")) return; // (the subagents tab's clicks are its own: sbClick)
  const tab = e.target.closest("#rn-tabs .rn-tab");
  if (tab) { rnShowTab(tab.dataset.tab); return; }
  const go = e.target.closest("a[data-go]");
  if (go) { if (go.dataset.go === current) { e.preventDefault(); closeRunning(false); } return; } // (another: the link's hashchange)
  const b = e.target.closest("button");
  if (!b || !$("rn-board").contains(b)) return;
  if (b.dataset.stop) rnStop(b.dataset.stop);
  else if (b.dataset.pin) rnLight(b.dataset.pin);
}
function rnKey(e) {
  if (!rn || e.isComposing || e.keyCode === 229) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRunning(true); return; }
  // the focus stays in the panel: the shown tab's stops (the tab not chosen is out of the Tab order: arrows reach it)
  if (e.key === "Tab") { trapTab(e, [...document.querySelectorAll('#rn-board .rn-panel :is(button:not([disabled]), a[href], input:not([disabled])):not([tabindex="-1"])')].filter((n) => n.getClientRects().length)); return; }
  // (Stage 5.6b) the tabs: ← → (round), Home, End move to the other tab and show it
  const tab = e.target.closest && e.target.closest("#rn-tabs .rn-tab");
  if (!tab || e.altKey || e.ctrlKey || e.metaKey || !rnTabKey(e.key)) return;
  e.preventDefault();
  const ids = RN_TABS.map(([id]) => id), i = ids.indexOf(tab.dataset.tab);
  const to = e.key === "Home" ? ids[0] : e.key === "End" ? ids[ids.length - 1] : ids[(i + (e.key === "ArrowLeft" ? -1 : 1) + ids.length) % ids.length];
  rnShowTab(to);
  $(`rn-tab-${to}`).focus();
}
const rnTabKey = (k) => k === "ArrowLeft" || k === "ArrowRight" || k === "Home" || k === "End";
/** Stop a session's run (its Stop pill); the board asks again soon. */
async function rnStop(id) {
  if (!rn || rn.stopping.has(id)) return;
  const me = rn;
  me.stopping.add(id);
  me.msg = "";
  renderRunning();
  try { await api(`/api/sessions/${encodeURIComponent(id)}/abort`, { method: "POST" }); }
  catch (err) { if (rn !== me) return; me.stopping.delete(id); me.msg = t("rn.stopFailed", { error: requestErrorText(err.code || "", err.message, err.params) }); renderRunning(); return; }
  runningSoon();
}

/** Ask for the board (one request at a time, unless the one on its way is older than RN_STALE_MS), then again by the timer. */
async function loadRunning() {
  const me = rn;
  if (!me) return;
  if (me.away) { clearTimeout(me.timer); me.due = 0; return; } // (Stage 5.6b) another tab shows: rnShowTab asks when this one does
  if (me.inflight && Date.now() - me.inflight < RN_STALE_MS) { me.again = true; return; }
  clearTimeout(me.timer);
  me.due = 0;
  // a hidden tab asks nothing (the next timer, or the tab shown again, asks)
  if (document.hidden) { rnLater(me, RN_IDLE_MS); return; }
  const seq = ++rnSeq;
  me.asked = seq;
  me.inflight = Date.now();
  let view = null, failed = null;
  try { view = runningView(await api("/api/running")); } catch (err) { failed = err; }
  if (view) rnKept = runningTake(rnKept, seq, { view, offset: view.now ? view.now - Date.now() : 0 });
  if (rn !== me || me.asked !== seq) return; // the board closed, or a newer request of it passed this one
  me.inflight = 0;
  if (view) {
    me.view = view;
    me.offset = view.now ? view.now - Date.now() : 0;
    me.error = "";
    me.fresh = true;
    for (const id of [...me.stopping]) if (!view.sessions.some((s) => s.id === id && s.busy)) me.stopping.delete(id);
  } else me.error = requestErrorText(failed.code || "", failed.message, failed.params);
  renderRunning();
  if (me.again) { me.again = false; loadRunning(); return; }
  // (Stage 4.8g, D243) an ask an event set while this request was on its way (runningSoon) stays: this answer may be
  // from before that event (the board showed a session at work that had stopped until the next timer, 5-15 s)
  if (me.due || me.away) return;
  rnLater(me, me.view && me.view.sessions.some((s) => s.busy || s.linked) ? RN_EVERY_MS : RN_IDLE_MS);
}
function rnLater(me, ms) { pollLater(me, ms, loadRunning); }
/** Ask again soon (an event said something changed): one waiting ask, never put off by the next event. */
function runningSoon() { pollSoon(rn, loadRunning); }

/** Opens the board on `tab` ("sessions", the default, or "subagents": openBoard); open already: shows that tab. */
function openRunning(tab = "sessions") {
  if (rn) { rnShowTab(tab); return; }
  const opener = sheetOpener();
  // the last board shows at once while it asks again
  const kept = rnKept && rnKept.value;
  rn = { opener, tab: "", away: false, view: kept ? kept.view : null, offset: kept ? kept.offset : 0, fresh: false, error: "", timer: 0, due: 0, asked: 0, inflight: 0, again: false, sig: "", msg: "", lit: "", stopping: new Set(), tick: setInterval(renderRunning, 15000) };
  sheetShow($("rn-board"), "running-now", () => closeRunning(true));
  rnShowTab(tab);
  // (a phone's keyboard comes up only when asked for: the subagents tab's search takes the focus on a wide screen)
  (rn.tab === "subagents" && desktop() ? document.querySelector('#sb-board [data-ui-key="sb-q"]') : $("rn-close")).focus();
  if (rn.tab === "sessions") loadRunning();
}
/**
 * (Stage 5.6b, D291) Shows tab `tab` of the open board: its tab chosen, its pane shown, the other's asks stopped (its
 * view kept for when it shows again), this one's drawn and asked for. No history: the board is one layer.
 */
function rnShowTab(tab) {
  if (!rn) return;
  const to = tab === "subagents" ? "subagents" : "sessions";
  if (rn.tab === to) return;
  rn.tab = to;
  $("rn-board").dataset.tab = to;
  for (const [id, pane] of RN_TABS) {
    const b = $(`rn-tab-${id}`), on = id === to;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    $(pane).hidden = !on;
  }
  if (to === "subagents") {
    rn.away = true;
    clearTimeout(rn.timer);
    rn.due = 0;
    boardShow();
    return;
  }
  boardHide();
  const back = rn.away;
  rn.away = false;
  rn.sig = "";
  renderRunning();
  if (back) loadRunning(); // (the first showing asks from openRunning, after the focus is placed)
}
/** (Stage 5.6b) The tab the board shows: "sessions", "subagents", or "" when it is closed. */
function runningTab() { return rn ? rn.tab : ""; }
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeRunning(refocus) {
  if (!rn) return;
  const { opener } = rn;
  clearTimeout(rn.timer);
  clearInterval(rn.tick);
  rn = null;
  boardEnd(); // (Stage 5.6b) the subagents tab's state goes with it
  sheetHide($("rn-board"), "running-now", () => { for (const id of ["rn-tl", "rn-matrix", "rn-msg"]) $(id).replaceChildren(); $("rn-sub").textContent = ""; delete $("rn-board").dataset.tab; });
  if (refocus) focusBack(opener);
}
/** The sidebar button's count: the listed sessions at work (a run of their own, or their linked sessions'); once per task. */
function rnSyncCount(now) {
  if (rnCountQueued && !now) return;
  rnCountQueued = true;
  const run = () => {
    rnCountQueued = false;
    const shown = knownSessions().filter((s) => s && !s.archived);
    const ids = new Set(shown.filter((s) => s.busy || s.linkedBusy).map((s) => s.id));
    const n = ids.size, c = $("rn-btn-count"), b = $("rn-btn");
    c.hidden = n === 0;
    if (c.textContent !== String(n)) c.textContent = String(n);
    const label = n ? t("rn.openCount", { count: n }) : t("rn.open");
    if (b.getAttribute("aria-label") !== label) { b.setAttribute("aria-label", label); b.title = label; }
    // (Stage 5.6b, D291) the tabs' counts: the same sessions at work; the subagents that need you (every row's failedAgents)
    const needs = new Set(shown.flatMap((s) => (Array.isArray(s.failedAgents) ? s.failedAgents.map((a) => `${s.id}:${a}`) : []))).size;
    rnTabCount("sessions", n, n ? `${t("rn.tabSessions")} · ${t("rn.tabAtWork", { count: n })}` : t("rn.tabSessions"));
    rnTabCount("subagents", needs, needs ? `${t("rn.tabSubagents")} · ${t("rn.tabNeeds", { count: needs })}` : t("rn.tabSubagents"));
  };
  if (now) run(); else queueMicrotask(run);
}
/** A tab's count (0: none shown) and its name with the count's meaning (aria-label, title). */
function rnTabCount(tab, n, label) {
  const b = $(`rn-tab-${tab}`), c = b.querySelector(".rn-tab-n");
  c.hidden = n === 0;
  if (c.textContent !== String(n)) c.textContent = String(n);
  if (b.getAttribute("aria-label") !== label) { b.setAttribute("aria-label", label); b.title = label; }
}
App.overlay("running-now", { close: () => closeRunning(), closeOn: { login: 82, hashchange: 42, "open:overlay": 42, "open:launcher": 52, "open:settings": 62, settings: 52 } });
rnPhone.addEventListener("change", () => { if (rn) { rn.sig = ""; renderRunning(); } });
document.addEventListener("visibilitychange", () => { if (rn && !rn.away && !document.hidden) runningSoon(); }); // (a hidden tab asked nothing)
// a session started or stopped working, or a stream (re)opened: the button's count, and the board asks again soon (its tab shown)
function onRunningActivity() { rnSyncCount(); if (rn && !rn.away) runningSoon(); }
App.onSse("sessions", onRunningActivity, { stream: "both", order: 132 }); // (Stage 4.5a) after onActivity (10) patched the rows
App.onSse("open", onRunningActivity, { stream: "both", order: 142 }); // (Stage 4.5a: events may have been missed)
App.on("sessionRow", () => rnSyncCount(), 22); // (the list drawn again: the rows it counts)
App.on("relocalize", () => { labelRunning(); if (rn) { rn.sig = ""; renderRunning(); } }, 292);
App.on("launcher", (L) => L.act(t("rn.menu"), "activity", () => { leaveSettings(); openRunning(); }, { keywords: "running now at work busy stop scheduled schedules timeline" }), 72);
