"use strict";
// What deleting sessions loses with their worktrees (Stage 6.0k, D333; after pi-pocket (MIT) 0.30.0 6e1ba440 ·
// a602728b): the confirmation lines of a session delete (GET /api/sessions/:id/worktree) and of a project delete (GET
// /api/cleanup/worktrees?project=, added up). A worktree goes with its uncommitted changes and the files git ignores
// (env files: keys in no commit); the lines say what goes, and Delete still deletes (the user's decision). A part the
// server could not look at says so (never "nothing"). Each line is [class, key, params] for public/app.d/cleanup.js.
(function (root) {
  const api = root.PiaynLib;
  /**
   * A session's lines from its answer `r`: undefined (still asking: one note), null (the ask failed: one warning),
   * false (it has no worktree of its own: none), else {branch, loss}: a note that the folder goes and the branch stays,
   * then a warning for its uncommitted changes and one for the env files git ignores (each: how many, or that it could
   * not be checked). A folder already gone: none.
   */
  function cleanupSessionLines(r) {
    if (r === undefined) return [["cf-note", "cleanup.wtChecking"]];
    if (r === null) return [["cf-warn", "cleanup.wtUnknown"]];
    if (!r || !r.loss || r.loss.gone) return [];
    const { changes, env } = r.loss, out = [["cf-note", "cleanup.wtNote", { branch: String(r.branch || "") }]];
    if (!changes) out.push(["cf-warn", "cleanup.wtChangesUnknown"]);
    else if (changes.count > 0) out.push(["cf-warn", changes.more ? "cleanup.wtChangesMore" : "cleanup.wtChanges", { count: changes.count }]);
    if (!env) out.push(["cf-warn", "cleanup.wtEnvUnknown"]);
    else if (env.count > 0) {
      const paths = (Array.isArray(env.paths) ? env.paths : []).map(String);
      out.push(["cf-warn", "cleanup.wtEnv", { count: env.count, paths: paths.join(", ") + (env.count > paths.length ? ", …" : "") }]);
    }
    return out;
  }
  /**
   * Several sessions' lines from the totals `tot` ({worktrees, changes, changesMore?, env, unknown}): undefined (asking:
   * a note), null (failed: a warning), no worktree: none; else a note of how many folders go, then a warning each for
   * the changes, the env files and the worktrees not checked.
   */
  function cleanupTotalLines(tot) {
    if (tot === undefined) return [["cf-note", "cleanup.totalChecking"]];
    if (!tot || typeof tot !== "object") return [["cf-warn", "cleanup.totalFailed"]];
    const n = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
    if (!n(tot.worktrees)) return [];
    const out = [["cf-note", "cleanup.total", { count: n(tot.worktrees) }]];
    if (n(tot.changes)) out.push(["cf-warn", tot.changesMore ? "cleanup.totalChangesMore" : "cleanup.totalChanges", { count: n(tot.changes) }]);
    if (n(tot.env)) out.push(["cf-warn", "cleanup.totalEnv", { count: n(tot.env) }]);
    if (n(tot.unknown)) out.push(["cf-warn", "cleanup.totalUnknown", { count: n(tot.unknown) }]);
    return out;
  }
  Object.assign(api, { cleanupSessionLines, cleanupTotalLines });
})(typeof window !== "undefined" ? window : globalThis);
