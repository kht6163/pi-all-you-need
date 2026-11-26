// ---- the session's context by hand (Stage 2.2d): instructions, compact, a new context (POST /api/sessions/:id/
// instructions | compact | reset). Opened from the session ⋯ menu, the usage meter's context panel (app.d/context-panel.js,
// Stage 3.9i) and the instructions chip.
// #ctx-dialog is a modal like #confirm with a text field: Esc / the backdrop / Cancel close it, Tab stays inside, the
// form's submit runs o.submit(text, checked), which returns an error text function to show (the dialog stays open) or
// nothing. o.option {label, hint?, checked}: a checkbox under the text (its state is submit's `checked`).
let cx = null; // { o: {title, lead: () => [[class, text]], label?, ok, max, text, optional, option?}, opener, busy }
const CX_MAX = { instructions: 8000, compact: 8000, reset: 20000 }; // agent.ts MAX_INSTRUCTIONS / MAX_HANDOFF
function renderCtxDialog() {
  if (!cx) return;
  const o = cx.o;
  $("cx-title").textContent = o.title();
  $("cx-lead").replaceChildren(...o.lead().map(([cls, text]) => el("p", cls, text)));
  // a list the opener gives (scheduled messages): its rows, refilled only when they change (a focused Cancel stays)
  $("cx-list").hidden = !o.list;
  if (o.list) {
    const sig = `${I18N.locale()}|${JSON.stringify(o.listSig ? o.listSig() : null)}`;
    if ($("cx-list").__sig !== sig) { $("cx-list").__sig = sig; $("cx-list").replaceChildren(...o.list()); }
  }
  $("cx-label").textContent = o.label();
  $("cx-text").placeholder = o.placeholder ? o.placeholder() : "";
  $("cx-ok").textContent = o.ok();
  $("cx-cancel").textContent = t("ctx.cancel");
  $("cx-opt").hidden = !o.option;
  if (o.option) { $("cx-opt-text").textContent = o.option.label(); $("cx-opt").title = o.option.hint ? o.option.hint() : ""; }
  syncCtxCount();
  if (cx.msg) $("cx-msg").textContent = cx.msg();
}
App.on("state", (state) => { $("instr-chip").hidden = !state.instructions; }, 130);
App.on("sessionOpen", () => { $("instr-chip").hidden = true; }, 170);
App.on("sessionClose", () => { $("instr-chip").hidden = true; }, 130);
App.on("relocalize", renderCtxDialog, 200); // the open context dialog, if any (its typed text stays)
function syncCtxCount() {
  if (!cx) return;
  const n = $("cx-text").value.trim().length, max = cx.o.max;
  $("cx-count").textContent = t("ctx.count", { count: n, max });
  $("cx-count").classList.toggle("over", n > max);
  $("cx-ok").disabled = cx.busy || n > max;
}
function openCtxDialog(o) {
  closeCtxDialog();
  App.closeOverlays("open:ctx-dialog");
  const a = document.activeElement;
  cx = { o, opener: a && a !== document.body ? a : null, busy: false, msg: null };
  $("cx-text").value = o.text || "";
  $("cx-list").__sig = undefined;
  $("cx-opt-box").checked = !!(o.option && o.option.checked);
  $("cx-msg").textContent = "";
  renderCtxDialog();
  $("ctx-dialog").hidden = false;
  backStack.open("ctx-dialog", closeCtxDialog);
  $("app").inert = true;
  $("cx-text").focus();
}
function closeCtxDialog() {
  if (!cx) return;
  const { opener } = cx;
  cx = null;
  backStack.close("ctx-dialog");
  $("ctx-dialog").hidden = true;
  $("app").inert = false;
  syncInert();
  focusBack(opener);
}
App.overlay("ctx-dialog", { close: closeCtxDialog, closeOn: { login: 30 } });
$("cx-text").addEventListener("input", syncCtxCount);
$("cx-cancel").onclick = () => closeCtxDialog();
$("cx-backdrop").onclick = () => { if (cx && !cx.busy) closeCtxDialog(); };
$("ctx-dialog").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeCtxDialog(); }
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("cx-form").requestSubmit(); }
  // a list's buttons (scheduled messages: Cancel), the text field, the option when shown, and the two buttons (a
  // disabled OK is skipped; Cancel is always there)
  else if (e.key === "Tab") cycleTab(e, [...$("cx-list").querySelectorAll("button"), $("cx-text"), $("cx-opt-box"), $("cx-cancel"), $("cx-ok")].filter((x) => !x.disabled && !x.closest("[hidden]")));
});
$("cx-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!cx || cx.busy) return;
  const mine = cx, value = $("cx-text").value;
  if (value.trim().length > mine.o.max) return;
  mine.busy = true; mine.msg = null; $("cx-msg").textContent = ""; syncCtxCount();
  let err;
  try { err = await mine.o.submit(value, $("cx-opt-box").checked); } catch (x) { err = () => requestErrorText(x.code, x.message, x.params); }
  if (cx !== mine) return; // closed meanwhile (login, Esc)
  mine.busy = false;
  if (err) { mine.msg = err; $("cx-msg").textContent = err(); syncCtxCount(); $("cx-text").focus(); return; }
  closeCtxDialog();
};
/** The error of a request made from the dialog: a 401 already showed the login form (the dialog closed with it). */
const cxFailed = (err) => () => requestErrorText(err.code, err.message, err.params);
const sessionName = (id) => { const s = knownSessions().find((x) => x.id === String(id)); return s ? sessionTitle(s.title) : `#${id}`; };

async function editInstructions(id) {
  let cur = "", masked = false;
  try { const r = await api(`/api/sessions/${id}/instructions`); cur = String(r.text || ""); masked = r.masked === true; }
  catch (err) { if (!loggedOut(err)) notice(() => t("ctx.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("ctx.instructionsTitle", { title: name }),
    // parts hidden by the display mask: saving them unchanged keeps them; an edit must retype or remove them (server)
    lead: () => [["", t("ctx.instructionsLead")], ...(masked ? [["cf-warn", t("ctx.instructionsMasked")]] : []), ["cf-note", t("ctx.instructionsNote")]],
    label: () => t("ctx.instructionsLabel"),
    placeholder: () => t("ctx.instructionsPlaceholder"),
    ok: () => t("ctx.save"),
    max: CX_MAX.instructions, text: cur,
    submit: (text) => saveInstructions(id, text),
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "instructions", icon: "file", label: "menu.instructions", run: (s) => editInstructions(s.id) }), 80);
App.on("launcher", (L) => { if (current) L.act(t("menu.instructions"), "file", () => { leaveSettings(); editInstructions(current); }); }, 60);
/** POST the session's instructions ("" clears them) and say so; the error's text when it failed (the dialog's submit, /instructions). */
async function saveInstructions(id, text) {
  const name = sessionName(id);
  try {
    const r = await api(`/api/sessions/${id}/instructions`, { method: "POST", body: JSON.stringify({ text }) });
    notice(() => t(r.text ? "ctx.instructionsSaved" : "ctx.instructionsCleared", { title: name }), "info");
  } catch (err) { return cxFailed(err); }
}
/**
 * Manual compactions that were still summarizing when POST /compact answered (202 with their task id), by session id;
 * their end is told from the session's state (render -> watchCompaction), also for a session opened only later: its
 * compactionFailure with that task id -> failed, else compacting false -> compacted. Stop removes the entry (aborted).
 */
const compactPending = new Map(); // session id -> compaction task id
const seenFailures = new Map(); // session id -> the compactionFailure taskId already known (shown or there before)
function watchCompaction(state) {
  if (!current) return;
  if (compactPending.has(current)) compactEnded(current, compactPending.get(current), state);
  const f = state.compactionFailure, known = seenFailures.get(current); // (after compactEnded: it may have told f)
  const fid = f && typeof f.taskId === "number" ? f.taskId : null;
  // the first state of a session only learns the failure that is already there (it was shown before, or never ours)
  if (known === undefined) seenFailures.set(current, fid);
  else if (fid !== null && fid !== known) {
    seenFailures.set(current, fid);
    notice(() => t("ctx.compactFailed", { error: f.error || "" }));
  }
}
App.on("state", watchCompaction, 160);
/** Whether pending compaction `task` of session `id` has ended in `state` (then told once and forgotten). */
function compactEnded(id, task, state) {
  const f = state.compactionFailure;
  if (f && f.taskId === task) {
    compactPending.delete(id);
    if (seenFailures.get(id) !== task) { seenFailures.set(id, task); notice(() => t("ctx.compactFailed", { error: f.error || "" })); }
    return true;
  }
  if (state.compacting) return false;
  compactPending.delete(id);
  notice(() => t("ctx.compacted"), "info");
  return true;
}
function compactDialog(id) {
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("ctx.compactTitle", { title: name }),
    lead: () => [["", t("ctx.compactLead")], ["cf-note", t("ctx.compactNote")]],
    label: () => t("ctx.compactLabel"),
    placeholder: () => t("ctx.compactPlaceholder"),
    ok: () => t("ctx.compactOk"),
    max: CX_MAX.compact, text: "",
    submit: (text) => runCompact(id, text),
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "compact", icon: "shrink", label: "menu.compact", run: (s) => compactDialog(s.id) }), 120);
/** POST /compact (optional instructions) and tell how it went; the error's text when the request failed (dialog, /compact). */
async function runCompact(id, text) {
  let r;
  try { r = await api(`/api/sessions/${id}/compact`, { method: "POST", body: JSON.stringify(text.trim() ? { instructions: text } : {}) }); }
  catch (err) { return cxFailed(err); }
  if (r.outcome === "started") {
    const sid = String(id);
    compactPending.set(sid, r.task);
    // the open session's state may already have ended it (in the time this answer took): told from that state
    if (sid === current && lastState && !lastState.compacting && compactEnded(sid, r.task, lastState)) return;
    notice(() => t("ctx.compacting"), "info");
  }
  else if (r.outcome === "done") notice(() => t("ctx.compacted"), "info");
  else if (r.outcome === "nothing") notice(() => t("ctx.nothing"), "info");
  else if (r.outcome === "aborted") notice(() => t("ctx.compactAborted"), "info");
  else { const error = String(r.error || ""); notice(() => t("ctx.compactFailed", { error })); }
}
function resetDialog(id) {
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("ctx.resetTitle", { title: name }),
    lead: () => [["", t("ctx.resetLead")], ["cf-warn", t("ctx.resetWarn")], ["cf-note", t("ctx.resetNote")]],
    label: () => t("ctx.resetLabel"),
    placeholder: () => t("ctx.resetPlaceholder"),
    ok: () => t("ctx.resetOk"),
    max: CX_MAX.reset, text: "",
    submit: (text) => runReset(id, text),
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "reset", icon: "rotate-ccw", label: "menu.reset", run: (s) => resetDialog(s.id) }), 130);
/** POST /reset (optional handoff note); the error's text when it failed (the dialog's submit, /reset). */
async function runReset(id, text) {
  try { await api(`/api/sessions/${id}/reset`, { method: "POST", body: JSON.stringify(text.trim() ? { handoff: text } : {}) }); }
  catch (err) { return cxFailed(err); }
  notice(() => t("ctx.resetDone"), "info");
}
$("instr-chip").onclick = () => { if (current) editInstructions(current); };
