// The branch picker and switching (Stage 3.1e; adapted from pi-pocket (MIT) src/server/branches.ts branchesIn /
// validBranchName / switchBranch). The header shows what a session's folder has checked out (src/branch.ts, read from
// HEAD without git); this lists the folder's local branches and switches it to one, or to a new branch made from HEAD.
// The folder is the session's: its own worktree (<root>/.piayn/worktrees/<sid>, Stage 2.3b) when it has one, else the
// project root, which every session of the project without a worktree shares (the route warns about it and tells each
// of them). Every git command runs in the project's folder through project-runner.ts git() (GIT_SAFE_ARGS / ENV: no
// hooks, no fsmonitor, no prompt). Rules (decisions D87): the folder is the top of its own repository (the header's rule,
// branch.ts: a folder inside a repository shows no branch); a branch another worktree has checked out is listed with
// where (git refuses it there); a switch to another branch is refused while tracked files have uncommitted changes (no
// stash, no force: untracked files go along, and git itself refuses one the switch would overwrite); a new branch from
// HEAD keeps the changes as they are (nothing is lost, so it is not refused). Text is RAW: the route masks it.
import { parseStatus } from "./changes.ts";
import { maskClip } from "./mask.ts";
import type { ProjectBackend } from "./backend.ts";
import { git } from "./project-runner.ts";
import { worktreeRootOf } from "./worktrees.ts";
import type { Head } from "./branch.ts";
import { Refusal } from "./refusal.ts";
import { NUM_ID } from "./ids.ts";

/**
 * A refusal with an HTTP status and a code for the UI: branch_unavailable {reason: not_git} (the folder is not the top
 * of a git repository), bad_branch (a name git does not take), no_such_branch, branch_exists, branch_in_use {where,
 * sessionId?} (checked out in another worktree), uncommitted_changes {count}, switch_failed (git's words, masked).
 */
export class BranchError extends Refusal {
  constructor(status: number, code: string, message: string, params?: Record<string, unknown>) { super(code, status, message, params); }
}

/** Where a branch is checked out when it is not this folder: the project root, a session's worktree, another worktree. */
export type Elsewhere = { where: "root" | "session" | "other"; sessionId?: string };
export type LocalBranch = {
  name: string;
  /** This folder has it checked out. */
  current: boolean;
  /** Its last commit's time (ms); absent for a branch with no commits yet. */
  at?: number;
  subject?: string;
  /** Checked out in another worktree: git switches to it only there. */
  elsewhere?: Elsewhere;
};
/**
 * The current branch's upstream (Stage 3.2c): its name ("origin/main", or a local branch) and how many commits HEAD has
 * that it has not (ahead) and it has that HEAD has not (behind), from the folder's own refs: what the last fetch left
 * there, never the network.
 */
export type Upstream = { name: string; ahead: number; behind: number };
export type BranchList = {
  head?: Head;
  /** Absent: a detached HEAD, a branch with no upstream, or one whose upstream ref is gone. */
  upstream?: Upstream;
  /** The current branch first, then the rest newest first; at most MAX_BRANCHES. */
  branches: LocalBranch[];
  /** Branches left out past MAX_BRANCHES. */
  more: number;
  /** Tracked files with uncommitted changes (a switch to another branch is refused while there are any). */
  changed: number;
};

/** The most branches a list has (the picker filters what it has). */
export const MAX_BRANCHES = 500;
/** The longest branch name taken (git's own limit is the file system's). */
export const BRANCH_NAME_MAX = 200;
const GIT_MS = 15_000;
/** The most an upstream count may take (a long divergence): past it the picker shows none rather than wait. */
const UPSTREAM_MS = 5_000;

/** git's stderr for an error: masked, one line, capped, without its hints. */
const why = (r: { stderr: string; stdout: string; code: number | null; timedOut: boolean }) =>
  r.timedOut ? "timed out" : maskClip((r.stderr || r.stdout || `exit ${r.code}`).split("\n").filter((l) => !/^\s*hint:/.test(l)).join(" ").replace(/^(?:error|fatal): /, "").trim().replace(/\s+/g, " "), 300);

const run = (runner: ProjectBackend, cwd: string, args: string[]) => git(runner, cwd, args, { timeoutMs: GIT_MS });

/** The folder must be the top of its own repository (as the header reads it), else BranchError 400 branch_unavailable. */
async function checkFolder(runner: ProjectBackend, cwd: string): Promise<void> {
  const top = await run(runner, cwd, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0 || top.stdout.trim() !== cwd) throw new BranchError(400, "branch_unavailable", "this session's folder is not the top of a git repository", { reason: "not_git" });
}

/** What the folder has checked out: its branch (one with no commits yet too), else the commit (7 characters). */
async function headIn(runner: ProjectBackend, cwd: string): Promise<Head | undefined> {
  const ref = await run(runner, cwd, ["symbolic-ref", "-q", "--short", "HEAD"]);
  if (ref.code === 0 && ref.stdout.trim()) return { branch: ref.stdout.trim() };
  const sha = await run(runner, cwd, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return sha.code === 0 && /^[0-9a-f]{40,64}$/.test(sha.stdout.trim()) ? { detached: sha.stdout.trim().slice(0, 7) } : undefined;
}

/** A head as one word for notes and answers: the branch, or the commit. */
export const headLabel = (h: Head | undefined): string => !h ? "" : "branch" in h ? h.branch : h.detached;

/** Where another worktree's folder is: the project root, a session's worktree (its id when the folder names one), other. */
export function elsewhereOf(root: string, path: string): Elsewhere {
  if (path === root) return { where: "root" };
  const wt = worktreeRootOf(root, path);
  if (!wt) return { where: "other" };
  const name = wt.slice(wt.lastIndexOf("/") + 1);
  return NUM_ID.test(name) ? { where: "session", sessionId: name } : { where: "session" };
}

/**
 * `git for-each-ref` of refs/heads (or `ref`: one branch, or refs/remotes, Stage 10.3a) with NUL-ended fields: name
 * (without refs/heads/ or refs/remotes/), the full ref, time, subject, worktree path. A remote's symbolic HEAD is left out.
 */
export async function localRefs(runner: ProjectBackend, cwd: string, ref = "refs/heads"): Promise<{ name: string; ref: string; at: number; subject: string; worktree: string }[]> {
  const fields = ["%(refname)", "%(committerdate:unix)", "%(subject)", "%(worktreepath)"];
  const r = await run(runner, cwd, ["for-each-ref", "--sort=-committerdate", `--format=${fields.join("%00")}%00`, ref]);
  if (r.code !== 0) throw new BranchError(409, "switch_failed", `git for-each-ref failed: ${why(r)}`);
  const values = r.stdout.split("\0"), out = [];
  for (let i = 0; i + fields.length <= values.length; i += fields.length) {
    // git ends each ref's line with a newline, which starts the next one's first field
    const [first = "", at = "", subject = "", worktree = ""] = values.slice(i, i + fields.length);
    const full = first.replace(/^\n/, "");
    const pre = full.startsWith("refs/heads/") ? "refs/heads/" : full.startsWith("refs/remotes/") ? "refs/remotes/" : "";
    if (!pre || (pre === "refs/remotes/" && full.endsWith("/HEAD"))) continue;
    out.push({ name: full.slice(pre.length), ref: full, at: Number(at) * 1000, subject, worktree });
  }
  return out;
}

/** Tracked files with uncommitted changes (staged or not) in the folder. */
async function changedCount(runner: ProjectBackend, cwd: string): Promise<number> {
  const r = await run(runner, cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--ignore-submodules=dirty"]);
  if (r.code !== 0) throw new BranchError(409, "switch_failed", `git status failed: ${why(r)}`);
  return parseStatus(r.stdout).length;
}

/**
 * The current branch's upstream and HEAD's distance from it (Stage 3.2c; decisions D89), read from local refs only:
 * `rev-parse @{upstream}` names it, `rev-list --left-right --count HEAD...@{upstream}` counts both sides. No fetch (the
 * counts are as of the last fetch someone ran) and no network. undefined, not an error, for a detached HEAD, a branch
 * with no commits or no upstream, an upstream whose ref is gone, a count over UPSTREAM_MS.
 */
async function upstreamOf(runner: ProjectBackend, cwd: string): Promise<Upstream | undefined> {
  const name = await git(runner, cwd, ["rev-parse", "--verify", "--quiet", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], { timeoutMs: UPSTREAM_MS });
  const up = name.stdout.trim();
  if (name.code !== 0 || !up || up.includes("\n")) return undefined;
  const n = await git(runner, cwd, ["rev-list", "--left-right", "--count", "HEAD...@{upstream}", "--"], { timeoutMs: UPSTREAM_MS });
  const m = /^(\d+)\s+(\d+)\s*$/.exec(n.stdout);
  return n.code === 0 && m ? { name: up, ahead: Number(m[1]), behind: Number(m[2]) } : undefined;
}

/**
 * (Stage 10.3a, D485) A project's branches for a new worktree's base (GET /api/projects/:id/branches): its root's
 * HEAD, the local and the remote-tracking branches newest first (`q`: those whose name holds it, any case), at most
 * MAX_BRANCHES each; from the local refs only (what the last fetch left: never the network, D89). RAW text.
 */
export async function projectBranches(runner: ProjectBackend, root: string, q = ""): Promise<{ head?: Head; local: LocalBranch[]; remote: { name: string; ref: string; at?: number; subject?: string }[]; more: number }> {
  const [head, heads, remotes] = await Promise.all([headIn(runner, root), localRefs(runner, root), localRefs(runner, root, "refs/remotes")]);
  const want = q.toLowerCase(), hit = (n: string) => !want || n.toLowerCase().includes(want);
  const own = head && "branch" in head ? head.branch : undefined;
  const row = (b: { name: string; ref: string; at: number; subject: string }) => ({ name: b.name, ref: b.ref, ...(b.at > 0 ? { at: b.at } : {}), ...(b.subject ? { subject: b.subject } : {}) });
  const local = heads.filter((b) => hit(b.name)).map((b) => ({ ...row(b), current: b.name === own, ...(b.worktree && b.worktree !== root ? { elsewhere: elsewhereOf(root, b.worktree) } : {}) }));
  const remote = remotes.filter((b) => hit(b.name)).map(row);
  return { ...(head ? { head } : {}), local: local.slice(0, MAX_BRANCHES), remote: remote.slice(0, MAX_BRANCHES), more: Math.max(0, local.length - MAX_BRANCHES) + Math.max(0, remote.length - MAX_BRANCHES) };
}

/** The folder `cwd` (the session's: its worktree or `root`)'s local branches, for the picker. */
export async function listBranches(runner: ProjectBackend, root: string, cwd: string): Promise<BranchList> {
  await checkFolder(runner, cwd);
  const [head, refs, changed, upstream] = await Promise.all([headIn(runner, cwd), localRefs(runner, cwd), changedCount(runner, cwd), upstreamOf(runner, cwd)]);
  const own = head && "branch" in head ? head.branch : undefined;
  const all: LocalBranch[] = refs.map((b) => {
    const current = b.name === own;
    return { name: b.name, current, ...(b.at > 0 ? { at: b.at } : {}), ...(b.subject ? { subject: b.subject } : {}), ...(b.worktree && !current && b.worktree !== cwd ? { elsewhere: elsewhereOf(root, b.worktree) } : {}) };
  });
  // a branch with no commits yet has no ref to list
  if (own !== undefined && !all.some((b) => b.current)) all.unshift({ name: own, current: true });
  all.sort((a, b) => Number(b.current) - Number(a.current)); // stable: the rest stay newest first
  return { ...(head ? { head } : {}), ...(upstream && own !== undefined ? { upstream } : {}), branches: all.slice(0, MAX_BRANCHES), more: Math.max(0, all.length - MAX_BRANCHES), changed };
}

/**
 * A branch name git takes (`git check-ref-format --branch`), else BranchError 400 bad_branch. Refused before git sees
 * it: not a string, empty, too long, starting with "-" (an option), control characters, "@{" (git would expand
 * `@{-1}` to the branch checked out before), "@" alone (git takes it, but reads it as HEAD: a branch of that name could
 * never be switched back to).
 */
export async function checkBranchName(runner: ProjectBackend, cwd: string, name: unknown): Promise<string> {
  const bad = () => new BranchError(400, "bad_branch", "that is not a valid branch name");
  if (typeof name !== "string" || name === "" || name.length > BRANCH_NAME_MAX || name.startsWith("-") || /[\x00-\x20\x7f]/.test(name) || name.includes("@{") || name === "@") throw bad();
  const r = await run(runner, cwd, ["check-ref-format", "--branch", name]);
  if (r.code !== 0 || r.stdout.trim() !== name) throw bad();
  return name;
}

export type SwitchResult = { from?: Head; to: string; created: boolean; changed: boolean };

/**
 * Switches the folder `cwd` (in the project at `root`) to the local branch `name`, or (`create`) to a new branch `name`
 * made from HEAD. A switch to the branch it has is no change. The caller holds the session lock and checked that no
 * session works in the folder.
 */
export async function switchBranch(runner: ProjectBackend, root: string, cwd: string, o: { name: unknown; create?: boolean }): Promise<SwitchResult> {
  await checkFolder(runner, cwd);
  const name = await checkBranchName(runner, cwd, o.name);
  const from = await headIn(runner, cwd);
  const exists = (await run(runner, cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`])).code === 0;
  const fromField = from ? { from } : {};
  if (o.create) {
    if (exists || (from && "branch" in from && from.branch === name)) throw new BranchError(409, "branch_exists", "a branch with that name exists already");
    const r = await run(runner, cwd, ["switch", "-q", "-c", name]);
    if (r.code !== 0) throw new BranchError(409, "switch_failed", `git switch failed: ${why(r)}`);
    return { ...fromField, to: name, created: true, changed: true };
  }
  if (from && "branch" in from && from.branch === name) return { ...fromField, to: name, created: false, changed: false };
  if (!exists) throw new BranchError(404, "no_such_branch", "there is no such branch");
  const [ref] = await localRefs(runner, cwd, `refs/heads/${name}`);
  if (ref?.worktree && ref.worktree !== cwd) throw new BranchError(409, "branch_in_use", "that branch is checked out in another worktree", { ...elsewhereOf(root, ref.worktree) });
  const changed = await changedCount(runner, cwd);
  if (changed > 0) throw new BranchError(409, "uncommitted_changes", "the folder has uncommitted changes: commit or undo them first", { count: changed });
  const r = await run(runner, cwd, ["switch", "-q", "--no-guess", name]);
  if (r.code !== 0) throw new BranchError(409, "switch_failed", `git switch failed: ${why(r)}`);
  return { ...fromField, to: name, created: false, changed: true };
}
