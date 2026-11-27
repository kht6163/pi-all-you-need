// ---- scheduled messages (Stage 2.5k; Stage 5.0m, D268: a sheet with a card editor, after pi-pocket (MIT) 297bfa2a
// web/sheets/schedules.js, 38e83028, 2cca5517, 7546264c). POST /api/sessions/:id/schedules {when, zone} or {text, next?,
// every?, zone}, PUT /schedules/<id> {text?, next?, every?, zone?, revision}, POST /schedules/<id> {paused}, DELETE
// /schedules/<id> (src/features/schedules.ts). The state's schedules [{id, text, next, every?, zone, createdAt, runs,
// skipped?, paused?, revision?}] (absent: none) come with /state and the SSE state. The header's #sched-chip shows how
// many wait and opens the sheet (as do the session ⋯ menu, the launcher and /schedule): quick add in words at the top
// ("in 30m check the build") and New; a card per schedule (when, the message, skipped, a Paused badge, Pause / Resume).
// A card opens its editor in its place: the message (6 rows), When (Once / On days / Every, buttons with aria-pressed;
// Every may run only between two times), quick chips, the next times it goes out (lib.d/schedules.js schedPreview),
// Save, Cancel, Pause / Resume, Delete (asked again in the editor). (Stage 6.0p, D335) A repeat's editor has "Compact
// first" (compactBefore: each sending starts on the last run and what was said since), and its card says it. The editor's draft is never rebuilt from a state
// push: an edit elsewhere (another revision) or the schedule gone says so and turns Save off. Its time (and this
// browser's zone) is sent only when it changed. A phone gets the sheet at the bottom, full width.
const SCHED_MAX = 4100; // schedules.ts MAX_SCHEDULE_TEXT, plus the time in front (quick add)
const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };
const { schedDraft, schedDraftTime, schedTimeKey, schedPreview, schedQuickParts, schedCountdown, schedSoonest, SCHED_TEXT_MAX } = window.PiaynLib;
/** The open sheet: {sid, items, opener, edit: {id ("" for a new one), base, draft, key0, node, busy, del, msg, state, cur} | null, msg}. */
let sch = null;
/** The server's clock minus this browser's (Stage 5.0n, noteServerClock: from the lists' `now`; 0 until then). */
let schClockOffset = 0;
const serverNow = () => Date.now() + schClockOffset;

/**
 * (Stage 5.0n; after pi-pocket (MIT) d92fc3da, 1c008285, a53da81e) The server's clock: the session list's and the
 * `sessions` events' `now` (app.js refreshSessions / onActivity) against this browser's, so a countdown is right on a
 * device whose clock is off.
 */
function noteServerClock(at) { if (typeof at === "number" && Number.isFinite(at) && at > 0) schClockOffset = at - Date.now(); }
/** The open session's schedules the chip counts down for; the one timer (a second) while something counts down and the tab shows. */
let schChipList = [], schTimer = 0;
/** The schedule chip for the open session's state; an open sheet of this session follows the state. */
function syncSchedules(state) {
  const n = current ? scheduleCount(state) : 0, chip = $("sched-chip");
  schChipList = n ? state.schedules : [];
  chip.hidden = !n;
  if (n) {
    // (Stage 5.0n) "3 scheduled · 12:04" to the soonest one not paused; all paused: "3 paused" (a phone: the countdown only)
    const txt = t(schedSoonest(schChipList) === null ? "sched.chipPaused" : "sched.chip", { count: n });
    if ($("sched-chip-text").textContent !== txt) $("sched-chip-text").textContent = txt;
    chip.title = t("sched.chipTitle", { count: n });
    chip.setAttribute("aria-label", chip.title);
  }
  if (sch && sch.sid === current) { sch.items = (state && state.schedules) || []; schRender(); }
  schTick();
}
App.on("state", syncSchedules, 150);
App.on("sessionOpen", () => { $("sched-chip").hidden = true; }, 190);
App.on("sessionClose", () => { $("sched-chip").hidden = true; }, 150);
/** The countdowns now (the chip's, the open sheet's cards'), and the timer on or off. */
function schTick() {
  const now = serverNow();
  // a hidden chip (no session, another one opening) counts nothing down: the timer stops with it
  const soon = $("sched-chip").hidden ? null : schedSoonest(schChipList), cd = $("sched-chip-count");
  cd.hidden = soon === null;
  if (soon !== null) { const v = schedCountdown(soon - now); if (cd.textContent !== v) cd.textContent = v; }
  const cards = sch ? [...$("sch-list").querySelectorAll(".sch-count[data-next]")] : [];
  for (const c of cards) { const v = schedCountdown(Number(c.dataset.next) - now); if (c.textContent !== v) c.textContent = v; }
  const want = soon !== null || cards.length > 0;
  if (want && !schTimer) schTimer = App.tick(schTick); // (a hidden tab is not ticked: at once when it shows)
  else if (!want && schTimer) { schTimer(); schTimer = 0; }
}
/** A route's answer {schedules?}: the open session's state and an open sheet take it until the stream's state brings it. */
function takeSchedules(sid, list) {
  const items = Array.isArray(list) ? list : [];
  if (sid === current && lastState) { lastState = { ...lastState }; if (items.length) lastState.schedules = items; else delete lastState.schedules; syncSchedules(lastState); }
  else if (sch && sch.sid === sid) { sch.items = items; schRender(); }
}
/** Set up `text` ("<when> <message>") in session `sid`; a notice says when it goes out. Throws the request's error. */
async function postSchedule(sid, text) {
  const zone = browserZone();
  const r = await api(`/api/sessions/${sid}/schedules`, { method: "POST", body: JSON.stringify({ when: text, ...(zone ? { zone } : {}) }) });
  takeSchedules(sid, r.schedules);
  const s = r.schedule;
  if (s) notice(() => { const w = scheduleWhen(s, I18N.locale()); return w.repeat ? t("sched.addedRepeat", { repeat: t(w.repeat.key, w.repeat.params), next: w.next }) : t("sched.added", { next: w.next }); }, "info");
  return r;
}
/** The session ⋯ menu, the chip, the launcher and /schedule open session `id`'s sheet. */
function editSchedules(id) { return openSchedules(String(id)); }
// /schedule <when> <message>: set one up; /schedule alone opens the session's scheduled messages
App.command("schedule", async (arg, sid) => {
  if (!String(arg ?? "").trim()) { editSchedules(sid); return; }
  await postSchedule(sid, arg);
});
App.on("sessionMenu", (menu) => menu.item({ act: "schedules", icon: "clock", label: "menu.schedules", run: (s) => editSchedules(s.id) }), 110);
App.on("launcher", (L) => { if (current) L.act(t("sched.launcher"), "clock", () => { leaveSettings(); editSchedules(current); }, { keywords: "schedule scheduled messages later repeat pause resume" }); }, 113);
$("sched-chip").onclick = () => { if (current) editSchedules(current); };

// ---- the sheet -----------------------------------------------------------------------------------------------------------
function schBuild() {
  const { box, back, panel } = sheetFrame({ id: "sched-sheet", box: "sch-board", panel: "sch-pnl", tag: "section", title: "sch-title", focusable: true });
  const head = el("div", "sch-head");
  const title = el("h2", "cf-title sch-title");
  title.id = "sch-title";
  title.append(icon("clock"), el("span", "sch-title-text"));
  const close = el("button", "icon-btn sch-close");
  close.id = "sch-close";
  close.type = "button";
  close.append(icon("x"));
  close.onclick = () => closeSchedules(true);
  head.append(title, close);
  const quick = el("form", "sch-quick");
  quick.id = "sch-quick";
  const qi = el("input", "input sch-quick-input");
  qi.id = "sch-quick-text";
  qi.autocomplete = "off";
  qi.spellcheck = false;
  qi.maxLength = SCHED_MAX;
  const add = el("button", "btn btn-primary btn-sm sch-add");
  add.id = "sch-add";
  add.type = "submit";
  quick.append(qi, add);
  quick.onsubmit = (e) => { e.preventDefault(); schQuickAdd(); };
  const lead = el("p", "sch-lead");
  lead.id = "sch-lead";
  const help = el("p", "sch-help");
  help.id = "sch-help";
  const tools = el("div", "sch-tools");
  const nb = el("button", "btn btn-outline btn-sm sch-new");
  nb.id = "sch-new";
  nb.type = "button";
  nb.append(icon("plus"), el("span"));
  nb.onclick = () => schEdit("");
  tools.append(nb);
  const msg = el("p", "sch-msg");
  msg.id = "sch-msg";
  msg.setAttribute("role", "status");
  const list = el("ul", "sch-list");
  list.id = "sch-list";
  panel.append(head, lead, quick, help, tools, msg, list);
  document.body.append(box);
  back.onclick = () => { if (!(sch && sch.edit && sch.edit.busy)) closeSchedules(true); };
  box.addEventListener("keydown", (e) => {
    // (Stage 5.5p, D289) the focus stays in the sheet, as in the other sheets
    if (e.key === "Tab" && !e.isComposing && sch) { trapTab(e, [...panel.querySelectorAll("button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])")].filter((n) => n.getClientRects().length)); return; }
    if (e.key !== "Escape" || e.isComposing || !sch) return;
    e.preventDefault(); e.stopPropagation();
    // Esc leaves an open editor first (its card gets the focus), then the sheet
    if (sch.edit) { if (!sch.edit.busy) { const id = sch.edit.id; schEditEnd(); schFocusCard(id); } }
    else closeSchedules(true);
  });
}
schBuild();
function schLabel() {
  if (!sch) return;
  document.querySelector("#sch-title .sch-title-text").textContent = t("sched.title", { title: sessionName(sch.sid) });
  $("sch-close").setAttribute("aria-label", t("sched.close"));
  $("sch-close").title = t("sched.close");
  $("sch-quick-text").placeholder = t("sched.placeholder");
  $("sch-quick-text").setAttribute("aria-label", t("sched.label"));
  $("sch-add").textContent = t("sched.add");
  $("sch-lead").textContent = t("sched.lead");
  $("sch-help").textContent = t("sched.help");
  document.querySelector("#sch-new span").textContent = t("sched.new");
  $("sch-msg").textContent = sch.msg ? sch.msg() : "";
}
/**
 * Open session `id`'s scheduled messages (the open one's from its state, another's fetched first: GET /state); `card`
 * (Stage 5.6l: a line of the session's incoming sheet): that schedule's card focused instead of the quick add.
 */
async function openSchedules(id, card) {
  let items = [];
  if (id === current && lastState) items = lastState.schedules || [];
  else {
    try { items = (await api(`/api/sessions/${id}/state`)).schedules || []; }
    catch (err) { if (!loggedOut(err)) notice(() => t("ctx.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  }
  if (!sch) {
    const opener = sheetOpener();
    sch = { sid: id, items, opener, edit: null, msg: null };
    sheetShow($("sched-sheet"), "schedules", () => closeSchedules(true));
  } else Object.assign(sch, { sid: id, items, edit: null, msg: null });
  $("sch-quick-text").value = "";
  schLabel();
  schRender();
  if (card && $("sch-list").querySelector(`[data-sch-edit="${CSS.escape(String(card))}"]`)) schFocusCard(String(card));
  else $("sch-quick-text").focus();
}
function closeSchedules(refocus) {
  if (!sch) return;
  const { opener } = sch;
  sch = null;
  sheetHide($("sched-sheet"), "schedules", () => { $("sch-list").replaceChildren(); schTick(); });
  if (refocus) focusBack(opener);
}
App.overlay("schedules", { close: () => closeSchedules(), closeOn: { login: 73, hashchange: 33, "open:overlay": 23, "open:launcher": 33, "open:settings": 33, settings: 33 } });
App.on("relocalize", () => { if (sch) { schLabel(); if (sch.edit) schEditorFill(); for (const n of [...$("sch-list").children]) if (!sch.edit || n !== sch.edit.node) n.remove(); schRender(); } }, 273);
/** The sheet's message line (a refusal); null clears it. */
function schSay(fn) { if (!sch) return; sch.msg = fn; $("sch-msg").textContent = fn ? fn() : ""; }
async function schQuickAdd() {
  if (!sch) return;
  const v = $("sch-quick-text").value.trim(), sid = sch.sid;
  if (!v) { schSay(() => t("err.bad_schedule")); return; }
  $("sch-add").disabled = true;
  try { await postSchedule(sid, v); if (sch && sch.sid === sid) { $("sch-quick-text").value = ""; schSay(null); } }
  catch (err) { if (sch) schSay(() => requestErrorText(err.code, err.message, err.params)); }
  finally { $("sch-add").disabled = false; }
}

/** The list: a card per schedule (soonest first, as the state has them); the open editor in its card's place (kept, not rebuilt). */
function schRender() {
  if (!sch) return;
  const e = sch.edit;
  if (e && e.id !== "") {
    // the schedule changed elsewhere (another revision) or went (sent, cancelled): said, and Save is off
    const now = sch.items.find((s) => String(s.id) === e.id) || null;
    e.state = !now ? "gone" : (Number(now.revision) || 0) !== (Number(e.base.revision) || 0) ? "changed" : "";
    e.cur = now;
    schEditorSync();
  }
  const out = [];
  if (e && (e.id === "" || !e.cur)) out.push(e.node);
  // a card is drawn again only when its schedule changed (or the language did: relocalize empties the list)
  const old = new Map([...$("sch-list").children].filter((n) => n.dataset && n.dataset.sig).map((n) => [n.dataset.id, n]));
  for (const s of sch.items) {
    if (e && e.id === String(s.id)) { out.push(e.node); continue; }
    const sig = JSON.stringify(s), had = old.get(String(s.id));
    out.push(had && had.dataset.sig === sig ? had : schCard(s, sig));
  }
  if (!out.length) out.push(el("li", "sch-empty", t("sched.none")));
  const list = $("sch-list");
  // the same nodes in the same order: nothing to do (a focused button stays)
  if (out.length === list.children.length && out.every((n, i) => n === list.children[i])) return;
  const keep = document.activeElement && list.contains(document.activeElement) ? document.activeElement : null;
  list.replaceChildren(...out);
  if (keep && keep.isConnected) keep.focus();
  schTick();
}
/** One card: when (and how it repeats), skipped, Paused, the message; Pause / Resume beside it. */
function schCard(s, sig) {
  const li = el("li", "sch-card");
  li.dataset.id = String(s.id);
  li.dataset.sig = sig;
  if (s.paused) li.dataset.paused = "";
  const w = scheduleWhen(s, I18N.locale());
  const main = el("button", "sch-card-main");
  main.type = "button";
  main.dataset.schEdit = String(s.id);
  main.setAttribute("aria-label", t("sched.editOne", { text: String(s.text || "").slice(0, 80) }));
  const top = el("span", "sch-when-line");
  top.append(el("span", "sch-when", w.repeat ? t("sched.whenRepeat", { repeat: t(w.repeat.key, w.repeat.params), next: w.next }) : t("sched.whenOnce", { next: w.next })));
  if (s.paused) top.append(el("span", "sch-badge", t("sched.paused")));
  else { const c = el("span", "sch-count", schedCountdown(Number(s.next) - serverNow())); c.dataset.next = String(Number(s.next) || 0); c.title = t("sched.countTitle"); top.append(c); } // (Stage 5.0n)
  main.append(top);
  // (D268, plan #11) a paused one-time message whose time passed goes out as soon as it is resumed: said beside Resume
  const late = s.paused && !s.every && Number(s.next) <= serverNow();
  // (Stage 4.9m, D257) a repeat that skipped turns while its last message waited: how many, and the last one
  if (w.skipped) { const k = el("span", "sch-skipped", t("sched.skipped", w.skipped)); k.title = t("sched.skippedWhy"); main.append(k); }
  // (Stage 6.0p, D335) a repeat that compacts before each sending
  if (s.every && s.compactBefore) { const k = el("span", "sch-compacts", t("sched.compacts")); k.title = t("sched.ed.compactHint"); main.append(k); }
  main.append(el("span", "sch-text", s.text));
  main.onclick = () => schEdit(String(s.id));
  const acts = el("div", "sch-card-acts");
  const p = el("button", "btn btn-outline btn-sm sch-pause", t(s.paused ? "sched.resume" : "sched.pause"));
  p.type = "button";
  p.dataset.schPause = String(s.id);
  p.onclick = () => schPause(String(s.id), !s.paused, p);
  if (late) { const n = el("span", "sch-late", t("sched.resumeSendsNow")); n.id = `sch-late-${s.id}`; p.setAttribute("aria-describedby", n.id); acts.append(n); }
  acts.append(p);
  li.append(main, acts);
  return li;
}
function schFocusCard(id) {
  const b = (id && document.querySelector(`#sch-list [data-sch-edit="${CSS.escape(String(id))}"]`)) || $("sch-new");
  if (b) b.focus();
}
async function schPause(id, paused, btn) {
  if (!sch) return;
  const sid = sch.sid;
  if (btn) btn.disabled = true;
  try {
    const r = await api(`/api/sessions/${sid}/schedules/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ paused }) });
    takeSchedules(sid, r.schedules);
    // (D268) a one-time message whose time passed while paused goes out at once
    const past = !paused && r.schedule && !r.schedule.every && r.schedule.next <= serverNow();
    notice(() => t(paused ? "sched.pausedNote" : past ? "sched.resumedNow" : "sched.resumedNote"), "info");
  } catch (err) { if (sch) schSay(() => requestErrorText(err.code, err.message, err.params)); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
}

// ---- the card editor -----------------------------------------------------------------------------------------------------
/** Open the editor for schedule `id` in its card's place ("" for a new one, at the top); another open editor ends. */
function schEdit(id) {
  if (!sch || (sch.edit && sch.edit.busy)) return;
  const s = id ? sch.items.find((x) => String(x.id) === id) : undefined;
  if (id && !s) return;
  const draft = schedDraft(s, serverNow());
  const node = el("li", "sch-card sch-editing");
  sch.edit = { id, base: s ? { ...s } : null, draft, key0: s ? schedTimeKey(draft) : "", node, busy: false, del: false, msg: null, state: "", cur: s || null };
  schEditorFill();
  schRender();
  const ta = node.querySelector(".sch-ed-text");
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  node.scrollIntoView({ block: "nearest" });
}
function schEditEnd() { if (!sch) return; sch.edit = null; schRender(); }
/** A toggle button (aria-pressed). */
function schToggle(text, pressed, onClick, cls) {
  const b = el("button", `seg-btn${cls ? ` ${cls}` : ""}`, text);
  b.type = "button";
  b.setAttribute("aria-pressed", String(!!pressed));
  b.onclick = onClick;
  return b;
}
/** The day toggles (0 Sunday … 6 Saturday, in the UI language, Monday first). */
function schDays(key, picked, onChange) {
  const box = el("div", "seg sch-days");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", t("sched.ed.dayList"));
  const names = window.PiaynLib.dayNames(I18N.locale());
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    const b = schToggle(names[d], picked.includes(d), () => { const set = new Set(picked); if (set.has(d)) set.delete(d); else set.add(d); onChange([...set].sort((a, c) => a - c)); }, "sch-day");
    b.dataset.uiKey = `${key}:${d}`;
    box.append(b);
  }
  return box;
}
/** A field of the draft (date, time, number) in the app's input look. */
function schField(key, type, label, value, onInput, extra) {
  const f = uiInput({ key, value, type, label, oninput: onInput, ...(extra || {}) });
  f.classList.add("sch-field", `sch-field-${type}`);
  return f;
}
/** (Re)build the editor's controls from its draft (a structural change: kind, a toggle; typing only updates the draft). */
function schEditorFill() {
  if (!sch || !sch.edit) return;
  const e = sch.edit, d = e.draft, node = e.node;
  const keep = keepFocus(node, "uiKey");
  const kids = [];
  const ta = el("textarea", "input sch-ed-text");
  ta.rows = 6;
  ta.maxLength = SCHED_TEXT_MAX;
  ta.value = d.text;
  ta.dataset.uiKey = "sch-text";
  ta.setAttribute("aria-label", t("sched.ed.text"));
  ta.placeholder = t("sched.ed.textPlaceholder");
  ta.oninput = () => { d.text = ta.value; schEditorSync(); };
  kids.push(ta);
  const when = el("div", "sch-ed-row");
  when.append(el("span", "sch-ed-label", t("sched.ed.when")));
  const seg = el("div", "seg sch-kind");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", t("sched.ed.when"));
  for (const k of ["once", "days", "every"]) {
    const b = schToggle(t(`sched.ed.kind.${k}`), d.kind === k, () => { if (d.kind !== k) { d.kind = k; schEditorFill(); } });
    b.dataset.uiKey = `sch-kind:${k}`;
    seg.append(b);
  }
  when.append(seg);
  kids.push(when);
  const body = el("div", "sch-ed-time");
  if (d.kind === "once") {
    const row = el("div", "sch-ed-fields");
    row.append(schField("sch-date", "date", t("sched.ed.date"), d.date, (v) => { d.date = v; schEditorSync(); }),
      schField("sch-time", "time", t("sched.ed.time"), d.time, (v) => { d.time = v; schEditorSync(); }));
    body.append(row);
    const chips = el("div", "sch-chips");
    for (const q of ["in30m", "in2h", "tomorrow9"]) {
      const b = el("button", "btn btn-outline btn-sm sch-chip", t(`sched.ed.${q}`));
      b.type = "button";
      b.dataset.uiKey = `sch-q:${q}`;
      b.onclick = () => { Object.assign(d, schedQuickParts(q, serverNow())); schEditorFill(); };
      chips.append(b);
    }
    body.append(chips);
  } else if (d.kind === "days") {
    body.append(schDays("sch-days", d.days, (v) => { d.days = v; schEditorFill(); }));
    const row = el("div", "sch-ed-fields");
    row.append(schField("sch-time", "time", t("sched.ed.time"), d.time, (v) => { d.time = v; schEditorSync(); }));
    body.append(row);
  } else {
    const row = el("div", "sch-ed-fields");
    row.append(el("span", "sch-ed-label", t("sched.ed.every")),
      schField("sch-amount", "number", t("sched.ed.amount"), String(d.amount), (v) => { d.amount = v === "" ? "" : Number(v); schEditorSync(); }, { min: 1, max: 10000 }));
    const units = el("div", "seg sch-units");
    units.setAttribute("role", "group");
    units.setAttribute("aria-label", t("sched.ed.unit"));
    for (const u of ["minutes", "hours", "days"]) {
      const b = schToggle(t(`sched.ed.unit.${u}`), d.unit === u, () => { if (d.unit !== u) { d.unit = u; schEditorFill(); } });
      b.dataset.uiKey = `sch-unit:${u}`;
      units.append(b);
    }
    row.append(units);
    body.append(row);
    body.append(uiCheck("sch-win", t("sched.ed.between"), t("sched.ed.betweenHint"), d.win, (on) => { d.win = on; schEditorFill(); }));
    if (d.win) {
      const w = el("div", "sch-ed-fields");
      w.append(schField("sch-from", "time", t("sched.ed.from"), d.from, (v) => { d.from = v; schEditorSync(); }),
        el("span", "sch-ed-dash", "–"),
        schField("sch-to", "time", t("sched.ed.to"), d.to, (v) => { d.to = v; schEditorSync(); }));
      body.append(w, schDays("sch-wdays", d.wdays, (v) => { d.wdays = v; schEditorFill(); }));
    }
  }
  kids.push(body);
  // (Stage 6.0p, D335) a repeat only: a one-time message has no run before it to compact
  if (d.kind !== "once") kids.push(uiCheck("sch-compact", t("sched.ed.compact"), t("sched.ed.compactHint"), d.compact, (on) => { d.compact = on; schEditorSync(); }));
  const prev = el("p", "sch-ed-preview");
  prev.setAttribute("aria-live", "polite");
  const warn = el("p", "sch-ed-warn");
  warn.setAttribute("role", "status");
  kids.push(prev, warn);
  const acts = el("div", "sch-ed-acts");
  const save = el("button", "btn btn-primary btn-sm sch-save", t("sched.ed.save"));
  save.type = "button";
  save.dataset.uiKey = "sch-save";
  save.onclick = () => schSave();
  const cancel = el("button", "btn btn-outline btn-sm sch-cancel", t("sched.ed.cancel"));
  cancel.type = "button";
  cancel.dataset.uiKey = "sch-cancel";
  cancel.onclick = () => { if (e.busy) return; const id = e.id; schEditEnd(); schFocusCard(id); };
  acts.append(save, cancel);
  if (e.id) {
    const pause = el("button", "btn btn-outline btn-sm sch-ed-pause");
    pause.type = "button";
    pause.dataset.uiKey = "sch-pause";
    pause.onclick = () => schPause(e.id, !(e.cur && e.cur.paused), pause);
    const del = el("button", "btn btn-outline btn-sm sch-delete");
    del.type = "button";
    del.dataset.uiKey = "sch-delete";
    del.onclick = () => schDelete();
    acts.append(el("span", "sch-ed-gap"), pause, del);
  }
  const msg = el("p", "sch-ed-msg");
  msg.setAttribute("role", "alert");
  kids.push(acts, msg);
  node.replaceChildren(...kids);
  schEditorSync();
  keep();
}
/** Set an element's text only when it changes (a live region reads a new text once). */
const schText = (n, txt) => { if (n && n.textContent !== txt) n.textContent = txt; };
/** The editor's lines that follow its draft and the schedule: the preview, the warning, the buttons' state and words. */
function schEditorSync() {
  if (!sch || !sch.edit) return;
  const e = sch.edit, node = e.node;
  const time = schedDraftTime(e.draft);
  const prev = node.querySelector(".sch-ed-preview");
  if (prev) {
    // its own zone while its time is as it was (a clock time means that zone's clock), else this browser's (Save sends it)
    const zone = e.id && e.cur && e.cur.zone && schedTimeKey(e.draft) === e.key0 ? e.cur.zone : browserZone(), lang = I18N.locale();
    const times = schedPreview(time, serverNow(), zone, 3);
    schText(prev, time.error ? t(time.error) : times.length ? t("sched.ed.preview", { times: times.map((at) => scheduleWhen({ next: at, zone }, lang).next).join(" · ") }) : t("sched.ed.previewNone"));
    prev.classList.toggle("bad", !!time.error || !times.length);
  }
  const warn = node.querySelector(".sch-ed-warn");
  if (warn) {
    const late = e.cur && e.cur.paused && !e.cur.every && Number(e.cur.next) <= serverNow();
    const txt = e.state === "gone" ? t("sched.ed.gone") : e.state === "changed" ? t("sched.ed.changed") : e.cur && e.cur.paused ? `${t("sched.ed.pausedNote")}${late ? ` ${t("sched.resumeSendsNow")}` : ""}` : "";
    schText(warn, txt);
    warn.hidden = !txt;
  }
  const timeBad = !!time.error && (!e.id || schedTimeKey(e.draft) !== e.key0);
  const save = node.querySelector(".sch-save");
  if (save) save.disabled = e.busy || !!e.state || !e.draft.text.trim() || timeBad;
  const pause = node.querySelector(".sch-ed-pause");
  if (pause) { schText(pause, t(e.cur && e.cur.paused ? "sched.resume" : "sched.pause")); pause.disabled = e.busy || e.state === "gone"; }
  const del = node.querySelector(".sch-delete");
  if (del) { schText(del, t(e.del ? "sched.ed.deleteSure" : "sched.ed.delete")); del.classList.toggle("sch-danger", e.del); del.disabled = e.busy || e.state === "gone"; }
  schText(node.querySelector(".sch-ed-msg"), e.msg ? e.msg() : "");
  const cancel = node.querySelector(".sch-cancel");
  if (cancel) cancel.disabled = e.busy;
}
async function schSave() {
  if (!sch || !sch.edit || sch.edit.busy) return;
  const e = sch.edit, sid = sch.sid, d = e.draft;
  const text = d.text.trim();
  const time = !e.id || schedTimeKey(d) !== e.key0 ? schedDraftTime(d) : null;
  if (time && time.error) { e.msg = () => t(time.error); schEditorSync(); return; }
  const zone = browserZone();
  let body;
  // (Stage 6.0p, D335) compactBefore: a repeat's (the server keeps it for a repeat only)
  const compact = d.kind !== "once" && !!d.compact;
  if (!e.id) body = { text, ...time, ...(zone ? { zone } : {}), ...(compact ? { compactBefore: true } : {}) };
  else {
    body = { revision: Number(e.base.revision) || 0 };
    // the text as the state shows it (display-masked) is sent only when it was changed
    if (text !== String(e.base.text || "").trim()) body.text = text;
    if (time) Object.assign(body, time, zone ? { zone } : {});
    if (compact !== (e.base.compactBefore === true)) body.compactBefore = compact;
    if (body.text === undefined && !time && body.compactBefore === undefined) { const id = e.id; schEditEnd(); schFocusCard(id); return; }
  }
  e.busy = true; e.msg = null; schEditorSync();
  try {
    const r = e.id
      ? await api(`/api/sessions/${sid}/schedules/${encodeURIComponent(e.id)}`, { method: "PUT", body: JSON.stringify(body) })
      : await api(`/api/sessions/${sid}/schedules`, { method: "POST", body: JSON.stringify(body) });
    if (sch && sch.edit === e) sch.edit = null;
    takeSchedules(sid, r.schedules);
    if (sch) schRender();
    notice(() => t(e.id ? "sched.saved" : "sched.created"), "info");
    if (sch && sch.sid === sid) schFocusCard(r.schedule ? String(r.schedule.id) : "");
  } catch (err) {
    if (!sch || sch.edit !== e) return;
    e.busy = false;
    e.msg = () => requestErrorText(err.code, err.message, err.params);
    schEditorSync();
  }
}
/** Delete, asked again in the editor (the first press turns the button into "Delete it?"). */
async function schDelete() {
  if (!sch || !sch.edit || sch.edit.busy) return;
  const e = sch.edit, sid = sch.sid;
  if (!e.del) { e.del = true; schEditorSync(); return; }
  e.busy = true; schEditorSync();
  try {
    const r = await api(`/api/sessions/${sid}/schedules/${encodeURIComponent(e.id)}`, { method: "DELETE" });
    if (sch && sch.edit === e) sch.edit = null;
    takeSchedules(sid, r.schedules);
    notice(() => t("sched.cancelled"), "info");
    if (sch) { schRender(); schFocusCard(""); }
  } catch (err) {
    if (!sch || sch.edit !== e) return;
    e.busy = false; e.del = false;
    e.msg = () => requestErrorText(err.code, err.message, err.params);
    schEditorSync();
  }
}
