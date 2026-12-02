// ---- worktree-prep (Stage 6.8k, D365): a new session opens before its git worktree is made. POST /api/sessions
// {worktree: true, background: true} (app.js newSessionBody) answers once the session exists; app.js tookSession keeps
// it in sessionPrepares, and the header's pill says "Preparing its folder" (syncWorktreePill; the branch picker is shut
// meanwhile: branch.js branchPickable). A message can be written and sent: the server holds it until the folder is made
// (the notice says so). `event: worktree` (every stream) says how it ended: made, the pill shows its branch (and the new
// files too big to copy, as the POST used to say); not made, the server deleted the session: a tab showing it leaves it
// with the reason, and the tab that made it says so too; every list follows.

/** The last bodies kept by id (an answer that comes after its event: app.js tookSession). */
const WT_HEARD_MAX = 20;
/** event: worktree {id, branch, skipped?} | {id, failed: {error, code, params?}}. */
function wtPrepEvent(ev) {
  let b;
  try { b = JSON.parse(ev.data); } catch { return; }
  if (!b || typeof b.id !== "string") return;
  const id = b.id, mine = sessionPrepares.has(id);
  wtHeard.set(id, b);
  if (wtHeard.size > WT_HEARD_MAX) wtHeard.delete(wtHeard.keys().next().value);
  sessionPrepares.delete(id);
  if (b.failed && typeof b.failed === "object") {
    const say = () => t("worktree.prepareFailed", { error: requestErrorText(b.failed.code, b.failed.error, b.failed.params) });
    if (current === id) { sessionGone(); notice(say); } // (its stream ends: no `gone` after this one)
    else if (mine) notice(say);
  } else if (typeof b.branch === "string") {
    sessionWorktrees[id] = { branch: b.branch };
    if (noticeMsg && noticeMsg.wtWait === id) notice(""); // (its message starts now)
    if (current === id) {
      syncHeader(null);
      if (Number(b.skipped) > 0) notice(() => t("worktree.skipped", { count: Number(b.skipped) }), "info");
    }
  }
  refreshSessions().catch(() => {});
}
App.onSse("worktree", wtPrepEvent, { stream: "both", order: 183 }); // a new session's worktree made or not (Stage 6.8k)
/**
 * A message sent while the open session's folder is made: the server starts it after (the notice says so, once the send
 * is under way: the submit clears the notice line first, and a send it refuses says its own).
 */
function wtPrepSend(x) {
  if (x.phase !== "send" || !current || !$("wt-pill").classList.contains("preparing")) return;
  const msg = () => t("worktree.sendWaits");
  msg.wtWait = x.sid;
  queueMicrotask(() => { if (sending && sendHold && sendHold.sid === x.sid) notice(msg, "info"); });
}
App.on("composeText", wtPrepSend, 13);
