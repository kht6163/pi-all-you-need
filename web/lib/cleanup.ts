// What deleting sessions loses with their worktrees (Stage 6.0k, D333; after pi-pocket (MIT) 0.30.0 6e1ba440 ·
// a602728b): the confirmation lines of a session delete (GET /api/sessions/:id/worktree) and of a project delete (GET
// /api/cleanup/worktrees?project=, added up). A worktree goes with its uncommitted changes and the files git ignores
// (env files: keys in no commit); the lines say what goes, and Delete still deletes (the user's decision). A part the
// server could not look at says so (never "nothing"). Each line is [class, key, params] for public/app.d/cleanup.js.
// Stage 6.0l (D334): the archived sessions' cleanup sheet's pieces (cleanupPlanView, cleanupRowMarks, cleanupBatches).
export function install(root: any): void {
  const api = root.PiaynLib;
  /**
   * A session's lines from its answer `r`: undefined (still asking: one note), null (the ask failed: one warning),
   * false (it has no worktree of its own: none), else {branch, loss}: a note that the folder goes and the branch stays,
   * then a warning for its uncommitted changes and one for the env files git ignores (each: how many, or that it could
   * not be checked). A folder already gone: none.
   */
  function cleanupSessionLines(r: any) {
    if (r === undefined) return [["cf-note", "cleanup.wtChecking"]];
    if (r === null) return [["cf-warn", "cleanup.wtUnknown"]];
    if (!r || !r.loss || r.loss.gone) return [];
    const { changes, env } = r.loss, out: any[] = [["cf-note", "cleanup.wtNote", { branch: String(r.branch || "") }]];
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
  function cleanupTotalLines(tot: any) {
    if (tot === undefined) return [["cf-note", "cleanup.totalChecking"]];
    if (!tot || typeof tot !== "object") return [["cf-warn", "cleanup.totalFailed"]];
    const n = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
    if (!n(tot.worktrees)) return [];
    const out = [["cf-note", "cleanup.total", { count: n(tot.worktrees) }]];
    if (n(tot.changes)) out.push(["cf-warn", tot.changesMore ? "cleanup.totalChangesMore" : "cleanup.totalChanges", { count: n(tot.changes) }]);
    if (n(tot.env)) out.push(["cf-warn", "cleanup.totalEnv", { count: n(tot.env) }]);
    if (n(tot.unknown)) out.push(["cf-warn", "cleanup.totalUnknown", { count: n(tot.unknown) }]);
    return out;
  }
  // ---- the archived sessions' cleanup (Stage 6.0l, D334; after pi-pocket (MIT) 0.30.0 #367): GET /api/cleanup's plan
  /** The ages the sheet offers (days not used; 0: any), in its order, and the one it starts on. */
  const CLEANUP_AGES = [7, 30, 90, 0];
  const CLEANUP_AGE_FIRST = 30;
  /** How many sessions one POST /api/cleanup takes: the sheet shows its progress between them. */
  const CLEANUP_BATCH = 10;
  /**
   * What the sheet acts on in a plan: every session's id (Delete), those with a worktree of their own (Remove worktrees),
   * and the totals (what is missing counts 0).
   */
  function cleanupPlanView(plan: any) {
    const sessions = plan && Array.isArray(plan.sessions) ? plan.sessions.filter((s: any) => s && typeof s.id === "string") : [];
    const n = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0), tot = (plan && plan.totals) || {};
    return {
      sessions,
      ids: sessions.map((s: any) => s.id),
      worktreeIds: sessions.filter((s: any) => s.worktree).map((s: any) => s.id),
      bytes: n(tot.bytes),
      bytesUnknown: n(tot.bytesUnknown),
      more: !!(plan && plan.more),
      totals: { worktrees: n(tot.worktrees), changes: n(tot.changes), changesMore: !!tot.changesMore, env: n(tot.env), unknown: n(tot.unknown) },
    };
  }
  /**
   * One row's worktree marks, [class, key, params] each: its uncommitted changes and its env files git ignores when
   * there are any, or that they were not checked; none for a row without a worktree or with its folder gone.
   */
  function cleanupRowMarks(s: any) {
    const w = s && s.worktree;
    if (!w || (w.loss && w.loss.gone)) return [];
    const l = w.loss;
    if (!l || !l.changes || !l.env) return [["cu-warn", "cleanup.rowUnknown"]];
    const out = [];
    if (l.changes.count > 0) out.push(["cu-warn", "cleanup.rowChanges", { count: l.changes.count }]);
    if (l.env.count > 0) out.push(["cu-warn", "cleanup.rowEnv", { count: l.env.count }]);
    return out;
  }
  /** `ids` in batches of `n` (one POST each), in order. */
  function cleanupBatches(ids: any, n = CLEANUP_BATCH) {
    const out = [];
    for (let i = 0; i < ids.length; i += n) out.push(ids.slice(i, i + n));
    return out;
  }
  Object.assign(api, { cleanupSessionLines, cleanupTotalLines, CLEANUP_AGES, CLEANUP_AGE_FIRST, CLEANUP_BATCH, cleanupPlanView, cleanupRowMarks, cleanupBatches });
}
