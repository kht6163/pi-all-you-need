// A worktree's removal, the worktrees inside it and their branches (Stage 11.9p, D596; Stage 11.9t, D601·D602; design
// .wt/notes/11.8/design-worktree-life.md §2·§4.2–4.4, design-fix.md §4.3–4.5). An agent may make worktrees of the
// project's repository inside its session's worktree (`git worktree add .worktrees/x`, ignored or not). `git worktree
// remove --force --force` of the outer one takes its folder whole, theirs with it: their uncommitted changes, new files
// and ignored env files went without a word (X4 (1)), and prune then dropped their records. Every removal of a
// session's worktree (src/worktrees.ts removeWorktree: Remove worktree, a deleted session's finish, the archived
// sessions' cleanup) now looks first: git's own list (worktree list --porcelain) gives every worktree inside the outer
// folder, any depth (by git's path and by real path); one with something to lose (src/worktree-loss.ts worktreeLoss:
// uncommitted changes, ignored env files, a part not known), locked, or a list git did not give whole refuses the whole
// removal — nothing is removed. Else the inner ones go deepest first with a plain `git worktree remove` (no force: git
// looks again, and a locked one is refused by git before 2.31 shows `locked`), each looked at again right before (a
// plain remove of one takes the ignored worktrees inside it too, X4 (2) edge c); then the outer one as before (forced:
// its own loss the person saw in the delete confirmation, D333). `discardNested` (D602: the person saw the inner ones'
// loss and chose to lose it) removes the inner ones forced instead, deepest first, looked at again before each step
// (a locked one too from git 2.20; an older git refuses: remove_failed).
// (Stage 11.9t, D601) The branches: one removed inner worktree's (any name) and the outer one's `made` (the branch
// piayn made for the session, src/session-base.ts SessionWorktree.made: one the agent switched the worktree to is not
// it) go by settleBranch: only when none of their commits is their own — `git rev-list --count <tip> --not
// --exclude=<short name> --branches --remotes --tags` is 0 (the SHORT name: `--exclude` applies to --branches' names
// without refs/heads/; with the full name nothing is excluded, the branch holds its own tip and every branch would
// count 0, X4 (2) edge d), it is checked out in no worktree, it is not a symbolic ref; then `update-ref --no-deref -d
// <ref> <tip>` (a tip that moved meanwhile: git refuses, it stays). refs/stash, refs/piayn/* and notes hold nothing
// (they are not --branches --remotes --tags). One rev-list a branch (18–26 ms on 5,258 refs; for-each-ref --contains
// took 0.5–1.6 s, X4 (2)). All of it runs in the caller's repository gate (src/worktrees.ts repoGate, D545). Every git
// through the project's backend (this computer, or an SSH host's run mode, one step a channel).
// (Stage 13.1c, D671) A worktree on a detached HEAD: its commits in no branch, remote-tracking branch or tag had only its
// HEAD, which goes with it. Right before each folder goes (inner or outer, forced too) they get a branch
// (keepCommits: piayn/kept-<hash>), and so do those a bisect, rebase, merge, cherry-pick or revert in progress there names
// (Stage 13.2j; 13.3d: with the HEAD on a branch too); one that cannot be looked at or made keeps the folder (look_failed).
// git 2.17 at least: `--porcelain` (2.7), `-z` only from 2.36 (exit 129 before: asked again without it), the `locked`
// and `prunable` lines from 2.31 (without them a lock is git's refusal of the plain remove), rev-list --exclude (1.9).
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
/** The commits on no branch looked at in one removal, at most this much of git's list (some 100,000). */
const ALONE_MAX_BYTES = 8 * LIST_MAX_BYTES;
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
  | { removed: true; nested: { path: string; branch?: string; branchGone: boolean }[]; branch?: BranchEnd; /** (D671) the branches made for commits only a detached HEAD had */ kept?: string[] }
  | { removed: false; why: RemoveErrorCode; nested: NestedLook[]; message?: string };

/** Why a branch stays (settleBranch). */
export type BranchKeptWhy = "commits" | "checked_out" | "symbolic" | "missing" | "moved" | "look_failed";
/** What became of a branch: deleted, or kept and why (`unique`: its own commits, with "commits"). */
export type BranchEnd = { name: string; gone: true } | { name: string; gone: false; why: BranchKeptWhy; unique?: number };
/** Whether a branch may go: its tip, or why not. */
export type BranchVerdict = { tip: string; ok: true } | { tip?: string; why: BranchKeptWhy; unique?: number };

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** `--exclude`'s pattern of a branch's short name (wildmatch: its special characters taken as themselves). */
export const excludeOf = (short: string): string => short.replace(/[*?[\\]/g, (c) => `\\${c}`);

/**
 * Whether branch `branch` (its short name) may be deleted: it exists, is not a symbolic ref, is checked out in no
 * worktree (`entries`: git's list as looked at, else asked here) and has no commit of its own (above). Throws never.
 */
export async function branchVerdict(r: WtBackend, root: string, branch: string, o: { entries?: readonly WtEntry[] } = {}): Promise<BranchVerdict> {
  const ref = `refs/heads/${branch}`;
  const tipRes = await git(r, root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const tip = tipRes.stdout.trim();
  if (tipRes.code === 1 || (tipRes.code === 0 && !tip)) return { why: "missing" };
  if (tipRes.code !== 0 || !SHA.test(tip)) return { why: "look_failed" };
  const [sym, list, count] = await Promise.all([
    git(r, root, ["symbolic-ref", "-q", ref]),
    o.entries ? Promise.resolve({ entries: [...o.entries] }) : listWorktrees(r, root),
    git(r, root, ["rev-list", "--count", tip, "--not", `--exclude=${excludeOf(branch)}`, "--branches", "--remotes", "--tags"]),
  ]);
  if (sym.code === 0) return { tip, why: "symbolic" }; // (never deleted: its deletion would take its target)
  if (sym.code !== 1 || "unknown" in list) return { tip, why: "look_failed" };
  if (list.entries.some((e) => e.branch === ref)) return { tip, why: "checked_out" };
  const n = Number(count.stdout.trim());
  if (count.code !== 0 || !Number.isSafeInteger(n)) return { tip, why: "look_failed" };
  return n === 0 ? { tip, ok: true } : { tip, why: "commits", unique: n };
}

/** Deletes branch `branch` when branchVerdict says it may go, at the tip it looked at (CAS). Inside the repository gate. */
export async function settleBranch(r: WtBackend, root: string, branch: string, o: { entries?: readonly WtEntry[] } = {}): Promise<BranchEnd> {
  const v = await branchVerdict(r, root, branch, o);
  if (!("ok" in v)) return { name: branch, gone: false, why: v.why, ...(v.unique !== undefined ? { unique: v.unique } : {}) };
  const d = await git(r, root, ["update-ref", "--no-deref", "-d", `refs/heads/${branch}`, v.tip]);
  return d.code === 0 ? { name: branch, gone: true } : { name: branch, gone: false, why: "moved" };
}

/**
 * The branch of a session's worktree that piayn made (D601): its meta's `made`; a worktree attached before 11.9t has
 * none — its branch then only when it is the session's own name (piayn/<id> or piayn/<id>-<n>), else none (the
 * branch picker or an agent's checkout may have put another one there).
 */
export function madeBranch(wt: { branch: string; made?: string }, sessionId: string): string | undefined {
  if (typeof wt.made === "string" && wt.made) return wt.made;
  if (!/^\d+$/.test(sessionId)) return undefined;
  return new RegExp(`^piayn/${sessionId}(?:-\\d+)?$`).test(wt.branch) ? wt.branch : undefined;
}

/** How many folders deep a path is (the deeper worktree goes first). */
export const depth = (P: PathFlavor, p: string) => P.resolve(p).split(/[\\/]+/).filter(Boolean).length;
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
export async function lookNested(r: WtBackend, root: string, outer: string, o: { from?: string } = {}): Promise<{ looks: NestedLook[]; entries: WtEntry[] } | { unknown: string }> {
  const l = await listWorktrees(r, root);
  if ("unknown" in l) return l;
  const P = r.path ?? POSIX_PATHS;
  const reals = await realsOf(r, [outer, ...l.entries.map((e) => e.path)]);
  const inner = nestedIn(l.entries, outer, P, projectKeyOs(r.kind), reals);
  if (inner.length > NESTED_MAX) return { unknown: `more than ${NESTED_MAX} worktrees inside it` };
  const there = (await Promise.all(inner.map(async (e) => ((await r.pathKind(e.path, { follow: true }).catch(() => "other")) === "missing" ? undefined : e)))).filter((e): e is WtEntry => !!e);
  const looks = await Promise.all(there.map(async (e): Promise<NestedLook> => ({
    path: e.path, loss: await worktreeLoss(r, e.path, o.from ? { from: o.from } : {}).catch(() => null), ...(e.locked ? { locked: true as const } : {}),
  })));
  return { looks, entries: there };
}

/**
 * The totals the delete confirmation shows (D333's loss.nested); a list not known counts as one unknown. (Stage 13.1n)
 * `madePaths`: the worktrees the session's commands made (src/worktree-track.ts recordedPaths), which its finish removes
 * first, forced: the ones inside `outer` are apart, in `made`, there when any is.
 */
export async function nestedLoss(r: WtBackend, root: string, outer: string, madePaths: readonly string[] = []): Promise<NestedLoss & { made?: NestedLoss }> {
  if (await r.pathKind(outer, { follow: true }).catch(() => "other") !== "dir") return { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 };
  const n = await lookNested(r, root, outer);
  if ("unknown" in n) return { count: 0, changes: 0, env: 0, unknown: 1, locked: 0 };
  const P = r.path ?? POSIX_PATHS, isMade = (l: NestedLook) => madePaths.some((m) => P.same(m, l.path));
  const made = n.looks.filter(isMade);
  return { ...totals(n.looks.filter((l) => !isMade(l))), ...(made.length ? { made: totals(made) } : {}) };
}
/**
 * (Stage 13.2a) Whether a worktree that does not go itself is inside one of `going` (the folders a project's delete
 * removes; removeChecked keeps the outer one when it would lose something). Git's list not known: true.
 */
export async function othersInside(r: WtBackend, root: string, going: readonly string[]): Promise<boolean> {
  if (!going.length) return false;
  const l = await listWorktrees(r, root);
  if ("unknown" in l) return true;
  const P = r.path ?? POSIX_PATHS, os = projectKeyOs(r.kind);
  const reals = await realsOf(r, [...going, ...l.entries.map((e) => e.path)]), real = (p: string) => reals.get(p) ?? p;
  const goes = (e: WtEntry) => going.some((g) => P.same(g, e.path) || sameKey(os, real(g), real(e.path)));
  const others = l.entries.filter((e) => !e.prunable && !goes(e));
  return going.some((g) => nestedIn(others, g, P, os, reals).length > 0);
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
 * (Stage 13.2j) The files in a worktree's git folder that name the commits an operation in progress there started from or
 * takes (a finished one's ORIG_HEAD is not among them). A bisect's good and bad ones are its refs/bisect/, what a rebase
 * --rebase-merges has made so far its refs/rewritten/. (Stage 13.3d) The todos: the commits a cherry-pick or revert of
 * several has not taken yet, and those a person added to a rebase's (its own are its orig-head's; REBASE_HEAD: the one it
 * stopped at, out of the todo by then). (Stage 13.3l) The autostashes: the uncommitted changes `--autostash` put away, a
 * stash commit (`git stash apply <its branch>` brings them back) on the HEAD it was made on.
 */
const IN_PROGRESS = ["BISECT_START", "rebase-merge/orig-head", "rebase-apply/orig-head", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "sequencer/todo", "rebase-merge/git-rebase-todo", "rebase-merge/autostash", "rebase-apply/autostash", "MERGE_AUTOSTASH"] as const;
/** A todo's lines at most, and the reflog's looked through for a rebase's start (more: not known, the folder stays). */
export const TODO_MAX = 5000;
const REFLOG_MAX = 1000;
type Failed = { stderr: string; stdout: string; code: number | null };
const unread = (why: string): Failed => ({ stderr: why, stdout: "", code: null });

/** (Stage 13.3d) The commits a todo's line names, as it names them (a label too: git says it is none); undefined: a line not read. */
function todoNames(line: string): string[] | undefined {
  const [cmd = "", ...rest] = line.trim().split(/\s+/), args = rest.filter((x) => !/^-[Cc]$/.test(x)); // (fixup -C <commit>, merge -C <commit> <label>)
  if (line.includes("\0")) return undefined; // (cut short by a crash)
  if (!cmd || /^[#;@!$%^&|:]/.test(cmd) || /^(?:x|exec|b|break|noop|l|label|u|update-ref)$/.test(cmd)) return []; // (the comment characters git picks from)
  if (/^(?:p|pick|revert|r|reword|e|edit|s|squash|f|fixup|d|drop)$/.test(cmd)) return args.length ? args.slice(0, 1) : undefined;
  if (/^(?:m|merge|t|reset)$/.test(cmd)) return args.slice(0, args.includes("#") ? args.indexOf("#") : undefined);
  return undefined;
}
/**
 * (Stage 13.3d) The commit a rebase in progress takes its commits from, when its orig-head is empty: where the HEAD was
 * before the rebase's start (its reflog), only when ORIG_HEAD, which the start sets, says the same one: a rebase of a
 * commit named to it (`git rebase main <commit>`) starts from another. "(start)": what the older `rebase --apply` writes
 * (before git 2.39) has none, and its ORIG_HEAD may be the wrong one. undefined: not known.
 */
async function beforeRebase(r: WtBackend, root: string, path: string): Promise<string | undefined> {
  const log = await git(r, root, ["-C", path, "reflog", "show", "--format=%gs", "-n", String(REFLOG_MAX), "HEAD"]);
  const said = log.stdout.split("\n"), i = said.findIndex((x) => /^(?!commit).*\((?:start|finish|abort)\): /.test(x));
  if (log.code !== 0 || i < 0 || !said[i]!.includes("(start): checkout ")) return undefined;
  const at = await git(r, root, ["-C", path, "rev-parse", "ORIG_HEAD^{commit}", `HEAD@{${i + 1}}^{commit}`]);
  const [orig = "", before] = at.stdout.split("\n").map((x) => x.trim());
  return at.code === 0 && SHA.test(orig) && orig === before ? orig : undefined;
}
/**
 * The commits the operations in progress in the worktree at `path` name. The files are read with git (`diff --no-index`,
 * as src/changes.ts reads a new file): rev-parse does not read rebase-merge/orig-head, and the backend's fs reads inside
 * the project's folder only, where a repository's git folder need not be. `--text`: a repository's .gitattributes
 * (`* binary`) would leave the content out.
 */
async function inProgress(r: WtBackend, root: string, path: string): Promise<{ tips: string[] } | { what: string; res: Failed }> {
  const refs = await git(r, root, ["-C", path, "for-each-ref", "--format=%(objectname)", "refs/bisect", "refs/rewritten"]);
  if (refs.code !== 0) return { what: "the look at the bisect", res: refs };
  const names = refs.stdout.split("\n").map((x) => x.trim()).filter((x) => SHA.test(x));
  const at = await git(r, root, ["-C", path, "rev-parse", ...IN_PROGRESS.flatMap((f) => ["--git-path", f])]);
  const files = at.stdout.split("\n").map((x) => x.replace(/\r$/, "")).filter(Boolean);
  if (at.code !== 0 || files.length !== IN_PROGRESS.length) return { what: "the look at the git folder", res: at };
  const P = r.path ?? POSIX_PATHS;
  const kinds = await Promise.all(files.map((f) => r.pathKind(P.resolve(path, f)).catch(() => "other")));
  for (const [i, name] of IN_PROGRESS.entries()) {
    // (rebase --quit leaves REBASE_HEAD behind: a finished one's)
    if (kinds[i] === "missing" || (name === "REBASE_HEAD" && kinds[IN_PROGRESS.indexOf("rebase-merge/orig-head")] === "missing")) continue;
    const res = await git(r, root, ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--", "/dev/null", P.resolve(path, files[i]!)]);
    const no = (x: Failed) => ({ what: `the read of ${name}`, res: x });
    if (res.truncated) return no(unread("it is too long"));
    const lines = res.stdout.split("\n");
    // (Stage 13.2t) an empty file names no commit: git read it (exit 1; 128 when it cannot) and says a new file, no content.
    // A rebase's orig-head, a cherry-pick's todo and an autostash are never empty: which commits it was to take (or bring
    // back) is then not known, the folder stays — but for a rebase whose start tells (beforeRebase)
    if (res.code === 1 && lines[1]?.startsWith("new file mode ") && !lines.some((l) => /^(?:@@|\+\+\+|Binary files) /.test(l))) {
      const before = name.endsWith("/orig-head") ? await beforeRebase(r, root, path) : undefined;
      if (before) names.push(before);
      else if (/(?:orig-head|^sequencer\/todo|autostash)$/i.test(name)) return no(unread("it is empty"));
      continue;
    }
    const said = lines.slice(lines.findIndex((l) => l.startsWith("@@")) + 1).filter((l) => l.startsWith("+")).map((l) => l.slice(1).trim());
    if (res.code !== 1 || !said.length) return no(res);
    if (name.endsWith("todo")) {
      const named = said.map(todoNames);
      if (said.length > TODO_MAX) return no(unread(`it has more than ${TODO_MAX} lines`));
      if (!named.every((x) => x !== undefined)) return no(unread("it has a line piayn does not read"));
      names.push(...named.flat());
      continue;
    }
    const shas = said.filter((l) => SHA.test(l));
    // (a bisect started on a branch names the branch: its commits are the branch's)
    if (shas.length !== said.length && name !== "BISECT_START") return no(res);
    names.push(...shas);
  }
  // (Stage 13.3d) all asked of git at once (a todo's are often abbreviated); one it does not have (gone with a gc) cannot be lost
  const asked = [...new Set(names)];
  if (!asked.length) return { tips: [] };
  const res = await git(r, root, ["-C", path, "cat-file", "--batch-check=%(objectname)"], { stdin: asked.map((x) => `${x}^{commit}\n`).join("") });
  const tips = res.stdout.split("\n").filter(Boolean), what = "the look at the commits an operation in progress names";
  if (res.code !== 0) return { what, res };
  if (res.truncated || tips.length !== asked.length || !tips.every((x) => SHA.test(x) || x.endsWith(" missing"))) return { what, res: unread("git does not tell one of them") };
  return { tips: tips.filter((x) => SHA.test(x)) };
}

/**
 * (Stage 13.1c, D671) Before the worktree at `path` goes: when its HEAD is detached and has commits no branch,
 * remote-tracking branch or tag has, a new branch piayn/kept-<the commit's first 12 digits> on it (never a session's
 * piayn/<id>); (Stage 13.2j) so do the commits an operation in progress there names (inProgress: a bisect's or a stopped
 * rebase's HEAD is not the work's end; Stage 13.3d: a merge's or cherry-pick's on a branch too); (Stage 13.2t) one that is
 * an ancestor of another gets no branch of its own. `kept`: the names; `unknown`: not looked at or not made — the folder
 * must stay.
 */
async function keepCommits(r: WtBackend, root: string, path: string): Promise<{ kept: string[] } | { unknown: string }> {
  const sym = await git(r, root, ["-C", path, "symbolic-ref", "-q", "HEAD"]);
  const no = (what: string, x: Failed) => ({ unknown: `${what} of ${maskAll(path)} failed: ${said(x)}` });
  if (sym.code !== 0 && sym.code !== 1) return no("the look at the HEAD", sym);
  const tips = new Set<string>();
  if (sym.code === 1) { // (on a branch: its commits are the branch's)
    const head = await git(r, root, ["-C", path, "rev-parse", "--verify", "HEAD^{commit}"]);
    if (head.code !== 0 || !SHA.test(head.stdout.trim())) return no("the look at the detached HEAD", head);
    tips.add(head.stdout.trim());
  }
  const op = await inProgress(r, root, path);
  if ("what" in op) return no(op.what, op.res);
  for (const x of op.tips) tips.add(x);
  const kept: string[] = [];
  if (!tips.size) return { kept };
  // every commit on no branch, remote-tracking branch or tag, with its parents: a tip that is a parent there is in another's line
  const alone = await git(r, root, ["rev-list", "--parents", "--stdin", "--not", "--branches", "--remotes", "--tags"], { stdin: [...tips].map((x) => `${x}\n`).join(""), maxBytes: ALONE_MAX_BYTES });
  const rows = alone.stdout.split("\n").filter(Boolean).map((l) => l.trim().split(" "));
  if (alone.code !== 0) return no("the look for commits on no branch", alone);
  if (alone.truncated || !rows.flat().every((x) => SHA.test(x))) return no("the look for commits on no branch", unread("git's answer is too long, or not one piayn reads"));
  const own = new Set(rows.map((x) => x[0]!)), under = new Set(rows.flatMap((x) => x.slice(1)));
  for (const sha of tips) {
    if (!own.has(sha) || under.has(sha)) continue;
    const name = `piayn/kept-${sha.slice(0, 12)}`;
    const made = await git(r, root, ["update-ref", `refs/heads/${name}`, sha, ""]); // ("": it must not exist)
    if (made.code !== 0) return no(`making the branch ${name} for the commits on no branch`, made);
    kept.push(name);
  }
  return { kept };
}

/**
 * Removes the worktree `outer.path` (forced, then prune) once every worktree inside it is gone: the inner ones are
 * removed first, deepest first, each with a plain `git worktree remove` — only when none of them loses anything, is
 * locked or could not be looked at; else nothing is removed (`removed: false` with why and what was looked at).
 * `discardNested` (D602, the person saw their loss): the inner ones go forced (`--force --force`: a locked one too from
 * git 2.20), still deepest first and looked at again before each. A folder already gone is only pruned. Then (D601)
 * the removed inner ones' branches and the outer one's `made` branch go by settleBranch (the outer one's branch when it
 * is another, the agent's, stays: not looked at). Inside the caller's repository gate. `plainOuter` (Stage 11.9v, D604:
 * the cleanup sheet's worktree with nothing to lose) removes the outer one with a plain remove too (git refuses one with
 * changes meanwhile: remove_failed); `from` (its root: one outside the project's folder) looks with git -C from there.
 * (D671) `kept`: the branches keepCommits made, right before each folder went.
 */
export async function removeChecked(r: WtBackend, root: string, outer: { path: string; made?: string }, o: { slowMs: number; discardNested?: boolean; plainOuter?: boolean; from?: string }): Promise<RemoveOutcome> {
  const P = r.path ?? POSIX_PATHS;
  const at = o.from ? { from: o.from } : {};
  const removed: { path: string; branch?: string }[] = [], kept: string[] = [];
  const force = !!o.discardNested;
  if (await r.pathKind(outer.path, { follow: true }) === "dir") {
    const first = await lookNested(r, root, outer.path, at);
    if ("unknown" in first) return { removed: false, why: "look_failed", nested: [], message: first.unknown };
    if (!force && first.looks.some(loses)) return { removed: false, why: "nested_changes", nested: first.looks };
    if (!force && first.looks.some((l) => l.locked)) return { removed: false, why: "nested_locked", nested: first.looks };
    const branchOf = new Map(first.entries.map((e) => [e.path, e.branch?.replace(/^refs\/heads\//, "")]));
    const order = [...first.looks].sort((a, b) => depth(P, b.path) - depth(P, a.path));
    for (const one of order) {
      // looked at again right before: what is inside it now (none: the deeper ones went first), its own loss
      const again = await lookNested(r, root, one.path, at);
      if ("unknown" in again) return { removed: false, why: "look_failed", nested: first.looks, message: again.unknown };
      if (again.looks.length) return { removed: false, why: "nested_changes", nested: again.looks, message: `a worktree appeared inside ${maskAll(one.path)}` };
      if (!force) {
        const loss = await worktreeLoss(r, one.path, at).catch(() => null);
        if (loses({ path: one.path, loss })) return { removed: false, why: "nested_changes", nested: [{ path: one.path, loss }] };
      }
      const keep = await keepCommits(r, root, one.path);
      if ("unknown" in keep) return { removed: false, why: "look_failed", nested: first.looks, message: keep.unknown };
      kept.push(...keep.kept);
      const rm = await git(r, root, ["worktree", "remove", ...(force ? ["--force", "--force"] : []), one.path], { timeoutMs: o.slowMs });
      if (rm.code !== 0) {
        const old = force && one.locked ? " (a git before 2.20 does not remove a locked worktree: unlock it in a terminal, then try again)" : "";
        return { removed: false, why: "remove_failed", nested: first.looks, message: `git worktree remove ${maskAll(one.path)} failed: ${said(rm)}${old}` };
      }
      removed.push({ path: one.path, ...(branchOf.get(one.path) ? { branch: branchOf.get(one.path) } : {}) });
    }
    if (removed.length) {
      const last = await lookNested(r, root, outer.path, at);
      if ("unknown" in last) return { removed: false, why: "look_failed", nested: [], message: last.unknown };
      if (last.looks.length) return { removed: false, why: "nested_changes", nested: last.looks, message: "a worktree appeared inside it" };
    }
    const keep = await keepCommits(r, root, outer.path);
    if ("unknown" in keep) return { removed: false, why: "look_failed", nested: [], message: keep.unknown };
    kept.push(...keep.kept);
    const rm = await git(r, root, ["worktree", "remove", ...(o.plainOuter ? [] : ["--force", "--force"]), outer.path], { timeoutMs: o.slowMs });
    if (rm.code !== 0) return { removed: false, why: "remove_failed", nested: [], message: `git worktree remove failed: ${said(rm)}` };
  }
  const p = await git(r, root, ["worktree", "prune"]);
  if (p.code !== 0) return { removed: false, why: "remove_failed", nested: [], message: `git worktree prune failed: ${said(p)}` };
  // (D601) the branches: git's list once, after the removals (a branch still checked out elsewhere stays)
  const wanted = [...removed.map((x) => x.branch).filter((b): b is string => !!b), ...(outer.made ? [outer.made] : [])];
  const after = wanted.length ? await listWorktrees(r, root) : { entries: [] as WtEntry[] };
  const settle = async (b: string): Promise<BranchEnd> => ("unknown" in after ? { name: b, gone: false, why: "look_failed" } : settleBranch(r, root, b, { entries: after.entries }));
  const nested: { path: string; branch?: string; branchGone: boolean }[] = [];
  for (const x of removed) nested.push({ ...x, branchGone: x.branch ? (await settle(x.branch)).gone : false });
  return { removed: true, nested, ...(outer.made ? { branch: await settle(outer.made) } : {}), ...(kept.length ? { kept } : {}) };
}

/** (Stage 11.9t, D601) A removal's branch in a log line (masked: repository-controlled names). */
export function branchText(branch: string, done: { branch?: BranchEnd }): string {
  const b = done.branch;
  if (!b) return `branch ${maskAll(branch)} kept`;
  if (b.gone) return `branch ${maskAll(b.name)} deleted: its commits are all in other branches${b.name === branch ? "" : `; branch ${maskAll(branch)} kept`}`;
  const why = b.why === "commits" ? `${b.unique ?? "some"} commit(s) only there` : b.why.replace(/_/g, " ");
  return `branch ${maskAll(b.name)} kept: ${why}${b.name === branch ? "" : `; branch ${maskAll(branch)} kept`}`;
}
/** (Stage 13.1c, D671) The branches a removal made for commits on no branch, in a log line ("" without any). */
export const keptText = (kept: readonly string[] | undefined): string => (kept?.length ? `; its commits on no branch kept on ${kept.join(", ")}` : "");
