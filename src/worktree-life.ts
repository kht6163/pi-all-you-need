// A worktree's removal and the worktrees inside it (Stage 11.9p, D596; the smallest part of the design
// .wt/notes/11.8/design-worktree-life.md §4.2–4.3, its names and definitions: wave 11.8 W1 adds the branch rule, `made`,
// the forced discard of inner ones and the other paths to it). An agent may make worktrees of the project's repository
// inside its session's worktree (`git worktree add .worktrees/x`, ignored or not). `git worktree remove --force --force`
// of the outer one takes its folder whole, theirs with it: their uncommitted changes, new files and ignored env files
// went without a word (X4 (1)), and prune then dropped their records. Every removal of a session's worktree
// (src/worktrees.ts removeWorktree: Remove worktree, a deleted session's finish, the archived sessions' cleanup) now
// looks first: git's own list (worktree list --porcelain) gives every worktree inside the outer folder, any depth (by
// git's path and by real path); one with something to lose (src/worktree-loss.ts worktreeLoss: uncommitted changes,
// ignored env files, a part not known), locked, or a list git did not give whole refuses the whole removal — nothing
// is removed. Else the inner ones go deepest first with a plain `git worktree remove` (no force: git looks again, and
// a locked one is refused by git before 2.31 shows `locked`), each looked at again right before (a plain remove of one
// takes the ignored worktrees inside it too, X4 (2) edge c); then the outer one as before (forced: its own loss the
// person saw in the delete confirmation, D333). Their branches stay. All of it runs in the caller's repository gate
// (src/worktrees.ts repoGate, D545). Every git through the project's backend (this computer, or an SSH host's run mode).
// git 2.17 at least: `--porcelain` (2.7), `-z` only from 2.36 (exit 129 before: asked again without it), the `locked`
// and `prunable` lines from 2.31 (without them a lock is git's refusal of the plain remove).
import type { ProjectBackend } from "./backend.ts";
import { maskAll, maskClip } from "./mask.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import { projectKeyOs, sameKey, withinKey } from "./platform/path-key.ts";
import { git } from "./project-runner.ts";
import { worktreeLoss, type WorktreeLoss } from "./worktree-loss.ts";

/** The part of a backend this module calls. */
export type WtBackend = Pick<ProjectBackend, "kind" | "path" | "run" | "pathKind"> & Partial<Pick<ProjectBackend, "fs" | "realpath">>;

/** One entry of `git worktree list --porcelain` (-z, or without it before git 2.36). */
export type WtEntry = { path: string; head?: string; branch?: string; detached?: true; bare?: true; locked?: { reason?: string }; prunable?: true; main?: true };

/** git's first line of a failure (masked: repository-controlled text), or its exit code. */
const said = (x: { stderr: string; stdout: string; code: number | null }) => maskClip(String(x.stderr || x.stdout).trim().split("\n")[0] || `exit ${x.code}`, 300);
/** The list's output at most (a repository of thousands of worktrees is not one piayn removes in). */
const LIST_MAX_BYTES = 1024 * 1024;
/** Inner worktrees removed at most in one removal (more: refused, look_failed). */
export const NESTED_MAX = 50;

/** The entries of porcelain output: `sep` "\0" (-z) or "\n"; undefined when a line is not one git 2.17–2.53 writes. */
export function parsePorcelain(out: string, sep: "\0" | "\n"): WtEntry[] | undefined {
  const fields = out.split(sep);
  const entries: WtEntry[] = [];
  let cur: WtEntry | undefined;
  for (const f of fields) {
    if (f === "") { cur = undefined; continue; }
    const sp = f.indexOf(" "), key = sp === -1 ? f : f.slice(0, sp), val = sp === -1 ? undefined : f.slice(sp + 1);
    if (key === "worktree" && val) { cur = { path: val, ...(entries.length ? {} : { main: true as const }) }; entries.push(cur); continue; }
    if (!cur) return undefined;
    if (key === "HEAD" && val) cur.head = val;
    else if (key === "branch" && val) cur.branch = val;
    else if (key === "detached" && val === undefined) cur.detached = true;
    else if (key === "bare" && val === undefined) cur.bare = true;
    else if (key === "locked") cur.locked = val ? { reason: val } : {};
    else if (key === "prunable") cur.prunable = true;
    else return undefined; // (a path with a newline without -z, or a line of a newer git: not read as anything)
  }
  return entries;
}

/** The repository's worktrees (git's list), or why they are not known. */
export async function listWorktrees(r: WtBackend, root: string): Promise<{ entries: WtEntry[] } | { unknown: string }> {
  let z = true;
  let res = await git(r, root, ["worktree", "list", "--porcelain", "-z"], { maxBytes: LIST_MAX_BYTES });
  if (res.code === 129) { z = false; res = await git(r, root, ["worktree", "list", "--porcelain"], { maxBytes: LIST_MAX_BYTES }); } // (before git 2.36)
  if (res.code !== 0 || res.truncated || res.timedOut) return { unknown: `git worktree list failed: ${said(res)}` };
  const entries = parsePorcelain(res.stdout, z ? "\0" : "\n");
  return entries ? { entries } : { unknown: "git worktree list answered a line piayn does not read" };
}

/**
 * The entries inside `outer` (not `outer` itself, not the main worktree, not a bare one): by git's path, or by real path
 * (`reals`: each entry's and the outer's, when known). `os`: whose path key compares (src/platform/path-key.ts).
 */
export function nestedIn(entries: readonly WtEntry[], outer: string, P: PathFlavor = POSIX_PATHS, os = projectKeyOs("local"), reals: Map<string, string> = new Map()): WtEntry[] {
  const inside = (p: string, d: string) => (withinKey(os, p, d) || P.within(p, d)) && !(sameKey(os, p, d) || P.same(p, d));
  const outerReal = reals.get(outer) ?? outer;
  return entries.filter((e) => !e.main && !e.bare && (inside(e.path, outer) || inside(reals.get(e.path) ?? e.path, outerReal)));
}

/** What the worktrees inside a worktree would lose (the delete confirmation, D333's loss.nested). */
export type NestedLoss = { count: number; changes: number; env: number; unknown: number; locked: number };
/** One inner worktree as looked at: its folder, its loss (null: not known), whether git says it is locked. */
export type NestedLook = { path: string; loss: WorktreeLoss | null; locked?: true };

/**
 * Why a removal stayed (RemoveOutcome's `why`, the server's own: the routes send nested_worktrees or
 * worktree_remove_failed, a deleted session's finish logs it).
 */
export const REMOVE_ERRORS = { nested_changes: null, nested_locked: null, look_failed: null, remove_failed: null } as const;
export type RemoveErrorCode = keyof typeof REMOVE_ERRORS;
export type RemoveOutcome =
  | { removed: true; nested: { path: string; branch?: string }[] }
  | { removed: false; why: RemoveErrorCode; nested: NestedLook[]; message?: string };

const depth = (P: PathFlavor, p: string) => P.resolve(p).split(/[\\/]+/).filter(Boolean).length;
/** Whether an inner one loses something (or is not known). */
const loses = (l: NestedLook) => !l.loss || !l.loss.changes || !l.loss.env || l.loss.changes.count > 0 || l.loss.env.count > 0;

/** The real paths of `paths` through the backend (one that does not resolve: none). */
async function realsOf(r: WtBackend, paths: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!r.realpath) return out;
  await Promise.all(paths.map(async (p) => { const x = await r.realpath!(p).catch(() => undefined); if (x) out.set(p, x); }));
  return out;
}

/**
 * The worktrees inside `outer` whose folder is there (a record whose folder is gone holds nothing: prune's), each looked
 * at: its loss and lock. undefined + why when git's list is not known.
 */
export async function lookNested(r: WtBackend, root: string, outer: string): Promise<{ looks: NestedLook[]; entries: WtEntry[] } | { unknown: string }> {
  const l = await listWorktrees(r, root);
  if ("unknown" in l) return l;
  const P = r.path ?? POSIX_PATHS;
  const reals = await realsOf(r, [outer, ...l.entries.map((e) => e.path)]);
  const inner = nestedIn(l.entries, outer, P, projectKeyOs(r.kind), reals);
  if (inner.length > NESTED_MAX) return { unknown: `more than ${NESTED_MAX} worktrees inside it` };
  const there = (await Promise.all(inner.map(async (e) => ((await r.pathKind(e.path, { follow: true }).catch(() => "other")) === "missing" ? undefined : e)))).filter((e): e is WtEntry => !!e);
  const looks = await Promise.all(there.map(async (e): Promise<NestedLook> => ({
    path: e.path, loss: await worktreeLoss(r, e.path).catch(() => null), ...(e.locked ? { locked: true as const } : {}),
  })));
  return { looks, entries: there };
}

/** The totals the delete confirmation shows (D333's loss.nested); a list not known counts as one unknown. */
export async function nestedLoss(r: WtBackend, root: string, outer: string): Promise<NestedLoss> {
  if (await r.pathKind(outer, { follow: true }).catch(() => "other") !== "dir") return { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 };
  const n = await lookNested(r, root, outer);
  if ("unknown" in n) return { count: 0, changes: 0, env: 0, unknown: 1, locked: 0 };
  return totals(n.looks);
}
const totals = (looks: readonly NestedLook[]): NestedLoss => ({
  count: looks.length,
  changes: looks.reduce((s, l) => s + (l.loss?.changes?.count ?? 0), 0),
  env: looks.reduce((s, l) => s + (l.loss?.env?.count ?? 0), 0),
  unknown: looks.filter((l) => !l.loss || !l.loss.changes || !l.loss.env).length,
  locked: looks.filter((l) => l.locked).length,
});
/** A refusal's totals (the 409's params). */
export const outcomeTotals = (o: Extract<RemoveOutcome, { removed: false }>): NestedLoss => totals(o.nested);

/**
 * Removes the worktree `outer.path` (forced, then prune) once every worktree inside it is gone: the inner ones are
 * removed first, deepest first, each with a plain `git worktree remove` — only when none of them loses anything, is
 * locked or could not be looked at; else nothing is removed (`removed: false` with why and what was looked at). A folder
 * already gone is only pruned. Inside the caller's repository gate.
 */
export async function removeChecked(r: WtBackend, root: string, outer: { path: string }, o: { slowMs: number }): Promise<RemoveOutcome> {
  const P = r.path ?? POSIX_PATHS;
  const removed: { path: string; branch?: string }[] = [];
  if (await r.pathKind(outer.path, { follow: true }) === "dir") {
    const first = await lookNested(r, root, outer.path);
    if ("unknown" in first) return { removed: false, why: "look_failed", nested: [], message: first.unknown };
    if (first.looks.some(loses)) return { removed: false, why: "nested_changes", nested: first.looks };
    if (first.looks.some((l) => l.locked)) return { removed: false, why: "nested_locked", nested: first.looks };
    const branchOf = new Map(first.entries.map((e) => [e.path, e.branch?.replace(/^refs\/heads\//, "")]));
    const order = [...first.looks].sort((a, b) => depth(P, b.path) - depth(P, a.path));
    for (const one of order) {
      // looked at again right before: what is inside it now (none: the deeper ones went first), its own loss
      const again = await lookNested(r, root, one.path);
      if ("unknown" in again) return { removed: false, why: "look_failed", nested: first.looks, message: again.unknown };
      if (again.looks.length) return { removed: false, why: "nested_changes", nested: again.looks, message: `a worktree appeared inside ${maskAll(one.path)}` };
      const loss = await worktreeLoss(r, one.path).catch(() => null);
      if (loses({ path: one.path, loss })) return { removed: false, why: "nested_changes", nested: [{ path: one.path, loss }] };
      const rm = await git(r, root, ["worktree", "remove", one.path], { timeoutMs: o.slowMs });
      if (rm.code !== 0) return { removed: false, why: "remove_failed", nested: first.looks, message: `git worktree remove ${maskAll(one.path)} failed: ${said(rm)}` };
      removed.push({ path: one.path, ...(branchOf.get(one.path) ? { branch: branchOf.get(one.path) } : {}) });
    }
    if (removed.length) {
      const last = await lookNested(r, root, outer.path);
      if ("unknown" in last) return { removed: false, why: "look_failed", nested: [], message: last.unknown };
      if (last.looks.length) return { removed: false, why: "nested_changes", nested: last.looks, message: "a worktree appeared inside it" };
    }
    const rm = await git(r, root, ["worktree", "remove", "--force", "--force", outer.path], { timeoutMs: o.slowMs });
    if (rm.code !== 0) return { removed: false, why: "remove_failed", nested: [], message: `git worktree remove failed: ${said(rm)}` };
  }
  const p = await git(r, root, ["worktree", "prune"]);
  if (p.code !== 0) return { removed: false, why: "remove_failed", nested: [], message: `git worktree prune failed: ${said(p)}` };
  return { removed: true, nested: removed };
}
