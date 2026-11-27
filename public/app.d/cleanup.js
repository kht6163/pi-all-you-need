"use strict";
// ---- cleanup (Stage 6.0k, D333; after pi-pocket (MIT) 0.30.0 6e1ba440 · a602728b): what a delete loses with a worktree.
// A session in its own git worktree loses the folder when it is deleted (src/worktrees.ts removeWorktree, forced): its
// uncommitted changes and the files git ignores, env files among them, go with it. The delete confirmation says so
// before Delete (hook deleteConfirm 6: GET /api/sessions/:id/worktree, looked at in the project's sandbox or on its SSH
// host), and a project delete's says it for all its sessions (settings-projects.js deleteProject: GET
// /api/cleanup/worktrees?project=). Delete still deletes (the user's decision): the lines warn, they do not refuse. A
// confirmation waits CLEANUP_WAIT_MS for the answer, then opens with a "checking" line that the answer redraws
// (renderConfirm); a look that failed or a part that could not be checked says so (never "nothing").
const { cleanupSessionLines, cleanupTotalLines } = window.PiaynLib;
/** How long a confirmation waits for the worktree's answer before it opens (deleteConfirm's own limit is 1.5 s). */
const CLEANUP_WAIT_MS = 1200;
/**
 * A look for a confirmation: GET `path`; me.r is undefined until it answers, then its body (false: the error `absent`
 * — the session has no worktree after all; null: another failure), and the open confirmation is drawn again.
 */
function cleanupAsk(path, absent) {
  const me = { r: undefined };
  me.done = api(path).then((r) => { me.r = r; }, (err) => { me.r = absent && err && err.code === absent ? false : null; }).then(() => { renderConfirm(); });
  return me;
}
/** The look's answer, or CLEANUP_WAIT_MS, whichever comes first. */
const cleanupSoon = (me) => Promise.race([me.done, new Promise((r) => setTimeout(r, CLEANUP_WAIT_MS))]);
const cleanupLine = ([cls, key, params]) => [cls, t(key, params)];
/** A session in its own worktree: three line slots (what goes with the folder), each a line or none, as the look says. */
function cleanupDeleteLines(s, add) {
  if (!(s && s.worktree && s.worktree.branch)) return;
  const me = cleanupAsk(`/api/sessions/${encodeURIComponent(s.id)}/worktree`, "no_worktree"), soon = cleanupSoon(me);
  for (let i = 0; i < 3; i++) add(soon.then(() => () => { const l = cleanupSessionLines(me.r)[i]; return l ? cleanupLine(l) : null; }));
}
App.on("deleteConfirm", cleanupDeleteLines, 6);
/** A project delete's look (deleteProject): every session's worktree, added up. */
function cleanupProjectAsk(pid) { return cleanupAsk(`/api/cleanup/worktrees?project=${encodeURIComponent(pid)}`); }
/** Its lines, drawn again when the answer comes. */
function cleanupProjectLines(me) { return cleanupTotalLines(me.r).map(cleanupLine); }
