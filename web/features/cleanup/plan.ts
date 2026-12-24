// What deleting sessions loses with their worktrees (Stage 6.0k, D333; after pi-pocket (MIT) 0.30.0 6e1ba440 ·
// a602728b): the confirmation lines of a session delete (GET /api/sessions/:id/worktree) and of a project delete (GET
// /api/cleanup/worktrees?project=, added up). A worktree goes with its uncommitted changes and the files git ignores
// (env files: keys in no commit); the lines say what goes, and Delete still deletes (the user's decision). A part the
// server could not look at says so (never "nothing"). Each line is [class, key, params].
// Stage 6.0l (D334): the archived sessions' cleanup sheet's pieces (cleanupPlanView, cleanupRowMarks, cleanupBatches).
// (Moved from web/lib/cleanup.ts in Stage 8.2j: only this feature uses them.)

export type Line = [cls: string, key: string, params?: Record<string, unknown>];

const num = (v: any): number => (Number.isSafeInteger(v) && v > 0 ? v : 0);
/**
 * (Stage 13.1n) Whether the answer `r` says the session's worktree folder stays at its finish: a worktree inside it, not
 * one the session made (loss.nested.made goes first), has something to lose, is locked or was not checked (D596).
 */
export function nestedKeeps(r: any): boolean {
  const n = r?.loss?.gone ? null : r?.loss?.nested;
  return !!n && !!(num(n.changes) || num(n.env) || num(n.unknown) || num(n.locked));
}

/**
 * A session's lines from its answer `r`: undefined (still asking: one note), null (the ask failed: one warning),
 * false (it has no worktree of its own: none), else {branch, loss}: a note that the folder goes and the branch stays,
 * then a warning for its uncommitted changes and one for the env files git ignores (each: how many, or that it could
 * not be checked), then the worktrees inside it (Stage 13.1n: the ones the session made with something to lose, then the
 * others) — five at most (./store.ts DELETE_LINES). When the folder stays (nestedKeeps) nothing of its own is lost: that
 * it stays, and the ones the session made inside it, which go all the same. A folder already gone: none.
 */
export function cleanupSessionLines(r: any): Line[] {
  if (r === undefined) return [["cf-note", "cleanup.wtChecking"]];
  if (r === null) return [["cf-warn", "cleanup.wtUnknown"]];
  if (!r || !r.loss || r.loss.gone) return [];
  const n = r.loss.nested, made = num(n?.made?.count);
  const madeLine: Line = ["cf-warn", "cleanup.wtNestedMade", { count: made }];
  if (nestedKeeps(r)) return [["cf-warn", "cleanup.wtNestedKept"], ...(made ? [madeLine] : [])];
  const { changes, env } = r.loss, out: Line[] = [["cf-note", "cleanup.wtNote", { branch: String(r.branch || "") }]];
  if (!changes) out.push(["cf-warn", "cleanup.wtChangesUnknown"]);
  else if (changes.count > 0) out.push(["cf-warn", changes.more ? "cleanup.wtChangesMore" : "cleanup.wtChanges", { count: changes.count }]);
  if (!env) out.push(["cf-warn", "cleanup.wtEnvUnknown"]);
  else if (env.count > 0) {
    const paths = (Array.isArray(env.paths) ? env.paths : []).map(String);
    out.push(["cf-warn", "cleanup.wtEnv", { count: env.count, paths: paths.join(", ") + (env.count > paths.length ? ", …" : "") }]);
  }
  const m = n?.made, lost = !!(num(m?.changes) || num(m?.env) || num(m?.unknown)), clean = num(n?.count) + (lost ? 0 : made);
  if (lost) out.push(madeLine);
  if (clean) out.push(["cf-note", "cleanup.wtNested", { count: clean }]);
  return out;
}
/**
 * Several sessions' lines from the totals `tot` ({worktrees, changes, changesMore?, env, unknown, made?}): undefined (asking:
 * a note), null (failed: a warning), no worktree: none; else a note of how many folders go, then a warning each for
 * the changes, the env files and the worktrees not checked.
 */
export function cleanupTotalLines(tot: any): Line[] {
  if (tot === undefined) return [["cf-note", "cleanup.totalChecking"]];
  if (!tot || typeof tot !== "object") return [["cf-warn", "cleanup.totalFailed"]];
  const n = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
  if (!n(tot.worktrees)) return [];
  const out: Line[] = [["cf-note", "cleanup.total", { count: n(tot.worktrees) }]];
  if (n(tot.made)) out.push(["cf-note", "cleanup.totalMade", { count: n(tot.made) }]); // (Stage 13.1e: a project's)
  if (n(tot.changes)) out.push(["cf-warn", tot.changesMore ? "cleanup.totalChangesMore" : "cleanup.totalChanges", { count: n(tot.changes) }]);
  if (n(tot.env)) out.push(["cf-warn", "cleanup.totalEnv", { count: n(tot.env) }]);
  if (n(tot.unknown)) out.push(["cf-warn", "cleanup.totalUnknown", { count: n(tot.unknown) }]);
  return out;
}
// ---- the archived sessions' cleanup (Stage 6.0l, D334; after pi-pocket (MIT) 0.30.0 #367): GET /api/cleanup's plan
/** The ages the sheet offers (days not used; 0: any), in its order, and the one it starts on. */
export const CLEANUP_AGES = [7, 30, 90, 0];
export { CLEANUP_AGE_FIRST } from "./store.ts"; // (Stage 10.9c: the store's, which is in the first chunk; this module is not)
/** How many sessions one POST /api/cleanup takes: the sheet shows its progress between them. */
export const CLEANUP_BATCH = 10;

export type PlanSession = { id: string; title?: string; projectId?: string; updatedAt?: number; worktree?: { branch: string; bytes?: number | null; loss?: any } | null };
export type PlanView = {
  sessions: PlanSession[];
  ids: string[];
  worktreeIds: string[];
  bytes: number;
  bytesUnknown: number;
  more: boolean;
  totals: { worktrees: number; changes: number; changesMore: boolean; env: number; unknown: number };
};
/**
 * What the sheet acts on in a plan: every session's id (Delete), those with a worktree of their own (Remove worktrees),
 * and the totals (what is missing counts 0).
 */
export function cleanupPlanView(plan: any): PlanView {
  const sessions: PlanSession[] = plan && Array.isArray(plan.sessions) ? plan.sessions.filter((s: any) => s && typeof s.id === "string") : [];
  const n = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0), tot = (plan && plan.totals) || {};
  return {
    sessions,
    ids: sessions.map((s) => s.id),
    worktreeIds: sessions.filter((s) => s.worktree).map((s) => s.id),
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
export function cleanupRowMarks(s: any): Line[] {
  const w = s && s.worktree;
  if (!w || (w.loss && w.loss.gone)) return [];
  const l = w.loss;
  if (!l || !l.changes || !l.env) return [["cu-warn", "cleanup.rowUnknown"]];
  const out: Line[] = [];
  if (l.changes.count > 0) out.push(["cu-warn", "cleanup.rowChanges", { count: l.changes.count }]);
  if (l.env.count > 0) out.push(["cu-warn", "cleanup.rowEnv", { count: l.env.count }]);
  return out;
}
/** `ids` in batches of `n` (one POST each), in order. */
export function cleanupBatches<T>(ids: T[], n = CLEANUP_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += n) out.push(ids.slice(i, i + n));
  return out;
}

// ---- (Stage 11.2d, D568) the sessions left without their parent: GET /api/cleanup/orphans
export type OrphanSession = { id: string; title?: string; projectId?: string; updatedAt?: number; kind?: "member" | "subagent"; why?: "parent_deleted" | "team_ended"; name?: string; parent?: { id: string; title?: string; trash?: boolean }; busy?: boolean };
/** What the sheet acts on in the orphans' plan: every row, the ids it takes (not those at work), how many are at work. */
export function orphanPlanView(plan: any): { sessions: OrphanSession[]; ids: string[]; busy: number; more: boolean } {
  const sessions: OrphanSession[] = plan && Array.isArray(plan.sessions) ? plan.sessions.filter((s: any) => s && typeof s.id === "string") : [];
  return { sessions, ids: sessions.filter((s) => s.busy !== true).map((s) => s.id), busy: sessions.filter((s) => s.busy === true).length, more: !!(plan && plan.more) };
}
/** One orphan's line under its title, [key, params]: a member (its name, its lead) or a subagent (its parent); the parent #id when its title is gone. */
export function orphanLine(s: OrphanSession): [string, Record<string, unknown>] {
  const parent = s.parent?.title || `#${s.parent?.id ?? "?"}`;
  return s.kind === "member" ? ["cleanup.orphanMember", { name: s.name ?? "", parent }] : ["cleanup.orphanSubagent", { parent }];
}
/** Its marks, [class, key] each: its parent in the trash (restoring it brings this one back), its team ended (its lead there), at work. */
export function orphanMarks(s: OrphanSession): [string, string][] {
  const out: [string, string][] = [];
  if (s.parent?.trash) out.push(["cu-warn", "cleanup.orphanInTrash"]);
  else if (s.why === "team_ended") out.push(["cu-warn", "cleanup.orphanEnded"]);
  if (s.busy) out.push(["cu-warn", "cleanup.orphanBusy"]);
  return out;
}
