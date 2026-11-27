// ---- drafts and history (Stage 2.4e). Drafts: the composer text is written to localStorage (lib.js writeDraft:
// piayn.draft.<sid>, "new" with no session open) 400 ms after the last keystroke and at once on pagehide, a switch or a
// send; openSession and the no-session view read it back. History: ↑ in an empty box or at caret 0 recalls what
// was sent in the open session (its .msg-user bubbles, including loaded earlier ones), newest first, then this browser's
// ring of recent messages (piayn.sent, any session); ↓ on the last line comes forward and finally back to the draft.
// Not while an IME composes or the @ popup is open, nor with a selection or a modifier. No Ctrl+R search (the browser's
// reload stays). Adapted from pi-pocket (MIT) history.js / composer.js.
function scheduleDraft() {
  if (draftFor !== undefined && draftFor !== current) flushDraft();
  draftFor = current;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraft, 400);
}
function flushDraft() {
  clearTimeout(draftTimer);
  if (draftFor === undefined) return;
  const sid = draftFor;
  draftFor = undefined;
  // the composer still shows that session's text (its typed draft while ↑/↓ shows a recalled one), else its parked copy
  writeDraft(store(), sid, sid === current ? composerDraft() : texts.get(sid) || "");
}
addEventListener("pagehide", flushDraft);
App.on("sessionForget", (id) => { texts.delete(id); if (draftFor === id) { clearTimeout(draftTimer); draftFor = undefined; } writeDraft(store(), id, ""); }, 30); // its text, parked or stored, goes with it
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDraft(); });
/** The no-session view: put the stored "new" draft back into an empty composer (once per load, so a cleared one stays). */
function showNewDraft() {
  if (newDraftShown || current) return;
  newDraftShown = true;
  if (!text.value) { text.value = readDraft(store(), null); autosize(); syncComposer(); }
}
/**
 * Once per load, remove stored drafts of sessions that no longer exist (deleted from another tab, browser or the CLI
 * while this page was closed: only forgetSession here removes one). Only with complete lists: neither the active nor the
 * archived list stopped short at the server (its `more`, Stage 5.0b: a scan cap reached by subagent, archived or deleted
 * conversations leaves fewer than 200 rows that are still not all; the archived one is fetched for this if it was not
 * loaded). The open and parked sessions' drafts always stay.
 */
async function pruneStaleDrafts() {
  if (draftsPruned || sessionListFull(sessionList, sessionMore)) return;
  draftsPruned = true;
  let archived = archivedList, more = archivedMore;
  if (sideView !== "archived") { try { ({ sessions: archived, more } = await api("/api/sessions?archived=1")); } catch { return; } }
  if (!Array.isArray(archived) || sessionListFull(archived, more)) return;
  pruneDrafts(store(), [...sessionList, ...archived].map((s) => s.id).concat(current, shownFor, draftFor, [...texts.keys()]));
  if (!seenPruned) { seenPruned = true; pruneSeen(store(), [...sessionList, ...archived].map((s) => s.id).concat(current)); } // (row status marks too)
}
/** The open session's sent texts in the log, oldest first (queued ones are not sent yet). */
function sessionSent() {
  return [...$("col").querySelectorAll(".msg-user:not(.queued)")].map((n) => n.__text || "");
}
function historyKey(e) {
  if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || text.readOnly) return false; // (a message on its way: the box holds still)
  if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  if (!$("mention").hidden || !$("cmd").hidden || text.selectionStart !== text.selectionEnd) return false;
  const list = browsing ? browsing.list : historyList(current ? sessionSent() : [], readSent(store()));
  const r = browseHistory(browsing, e.key, text.value, text.selectionStart, list);
  if (!r) return false;
  e.preventDefault();
  if (!browsing) flushDraft(); // the typed draft is stored before the first recall replaces it in the box
  browsing = r.state && { ...r.state, list };
  text.value = r.text;
  text.setSelectionRange(r.text.length, r.text.length);
  autosize();
  syncComposer();
  closeMention(); closeCommands(); // (not stored as the draft: the typed one stays stored until the recalled text is edited)
  return true;
}
