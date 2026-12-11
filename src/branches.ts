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
import { fetchAllArgv, fetchFailure, fetchRunOptions, runFetch, worktreeRootOf } from "./worktrees.ts";
import { REMOTE_NAME } from "./worktree-settings.ts";
import type { Head } from "./branch.ts";
import { Refusal, refuse } from "./refusal.ts";
import { NUM_ID } from "./ids.ts";
import { stubEnv } from "./stub-env.ts";

/**
 * A refusal with an HTTP status and a code for the UI: branch_unavailable {reason: not_git} (the folder is not the top
 * of a git repository), bad_branch (a name git does not take), no_such_branch, branch_exists, branch_in_use {where,
 * sessionId?} (checked out in another worktree), uncommitted_changes {count}, switch_failed (git's words, masked).
 */
export class BranchError extends Refusal {
  static override mask = "message" as const;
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
/**
 * (Stage 11.1n, D572) A remote-tracking branch with no local branch of its name: `name` "<remote>/<branch>" (what
 * POST {track} takes), its remote and branch.
 */
export type RemoteBranch = { name: string; remote: string; branch: string; at?: number; subject?: string };
export type BranchList = {
  head?: Head;
  /** (Stage 11.1n) The remote-tracking branches with no local branch of their name, newest first; at most MAX_BRANCHES. */
  remote: RemoteBranch[];
  /** Remote branches left out past MAX_BRANCHES. */
  remoteMore: number;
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
  if (top.code !== 0 || top.stdout.trim() !== cwd) throw refuse(BranchError, "branch_unavailable", "this session's folder is not the top of a git repository", { status: 400, params: { reason: "not_git" } });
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
  let r = await run(runner, cwd, ["for-each-ref", "--sort=-committerdate", `--format=${fields.join("%00")}%00`, ref]);
  let held: Map<string, string> | undefined;
  if (r.code !== 0) {
    // (Stage 11.6f) a git before 2.23 has no %(worktreepath): the branches checked out, from git worktree list
    const wl = await run(runner, cwd, ["worktree", "list", "--porcelain"]);
    r = await run(runner, cwd, ["for-each-ref", "--sort=-committerdate", `--format=${fields.slice(0, 3).join("%00")}%00%00`, ref]);
    held = new Map();
    let at = "";
    if (wl.code === 0) for (const l of wl.stdout.split("\n")) { if (l.startsWith("worktree ")) at = l.slice(9); else if (l.startsWith("branch ")) held.set(l.slice(7), at); }
  }
  if (r.code !== 0) throw refuse(BranchError, "switch_failed", `git for-each-ref failed: ${why(r)}`, { status: 409 });
  const values = r.stdout.split("\0"), out = [];
  for (let i = 0; i + fields.length <= values.length; i += fields.length) {
    // git ends each ref's line with a newline, which starts the next one's first field
    const [first = "", at = "", subject = "", worktree = ""] = values.slice(i, i + fields.length);
    const full = first.replace(/^\n/, "");
    const pre = full.startsWith("refs/heads/") ? "refs/heads/" : full.startsWith("refs/remotes/") ? "refs/remotes/" : "";
    if (!pre || (pre === "refs/remotes/" && full.endsWith("/HEAD"))) continue;
    out.push({ name: full.slice(pre.length), ref: full, at: Number(at) * 1000, subject, worktree: held?.get(full) ?? worktree });
  }
  return out;
}

/** The folder's remotes as git lists them, those whose name can be a ref component (REMOTE_NAME) only. */
async function remotesIn(runner: ProjectBackend, cwd: string): Promise<string[]> {
  const r = await run(runner, cwd, ["remote"]);
  if (r.code !== 0) throw refuse(BranchError, "switch_failed", `git remote failed: ${why(r)}`, { status: 409 });
  return r.stdout.split("\n").map((x) => x.trim()).filter((x) => REMOTE_NAME.test(x));
}
/** "<remote>/<branch>" split at the longest listed remote it starts with (a remote's name may hold "/"), or undefined. */
function splitTrack(name: string, remotes: string[]): { remote: string; branch: string } | undefined {
  const r = remotes.filter((x) => name.startsWith(`${x}/`) && name.length > x.length + 1).sort((a, b) => b.length - a.length)[0];
  return r ? { remote: r, branch: name.slice(r.length + 1) } : undefined;
}

/** (Stage 11.1n) The most remotes one fetch asks, in git's order (the rest: `skipped`). */
export const MAX_FETCH_REMOTES = 8;
/** One remote's fetch time (PIAYN_BRANCH_FETCH_MS: tests'), and the whole fetch's. */
export const BRANCH_FETCH_MS = Number(stubEnv("PIAYN_BRANCH_FETCH_MS")) > 0 ? Number(stubEnv("PIAYN_BRANCH_FETCH_MS")) : 60_000;
const BRANCH_FETCH_TOTAL_MS = 2 * BRANCH_FETCH_MS;
/** The repositories a picker's fetch runs in now (their callers' keys: project id and root). */
const fetching = new Set<string>();

/**
 * (Stage 11.1n, D572) The branch pickers' Fetch: `git fetch` of each remote of the folder `cwd` (at most
 * MAX_FETCH_REMOTES, one after the other; worktrees.ts fetchAllArgv: refs/remotes/<r>/* only, the user's own
 * credentials, never a prompt), BRANCH_FETCH_MS each and BRANCH_FETCH_TOTAL_MS in all. One at a time per `key` (the
 * repository: a second one while it runs is BranchError 409 fetch_running). Refusals: 409 fetch_no_remote; after
 * every remote was tried, the first failure's 502 fetch_failed / fetch_auth / fetch_timeout {remote, line} (masked,
 * no URL). The local branches, HEAD and files never change: nothing to lock, no note.
 */
export async function fetchFolder(key: string, runner: ProjectBackend, cwd: string): Promise<{ remotes: string[]; skipped: number }> {
  if (fetching.has(key)) throw refuse(BranchError, "fetch_running", "a fetch of this repository is running already", { status: 409 });
  fetching.add(key);
  try {
    await checkFolder(runner, cwd);
    const all = await remotesIn(runner, cwd);
    if (!all.length) throw refuse(BranchError, "fetch_no_remote", "this repository has no remote to fetch from", { status: 409 });
    const remotes = all.slice(0, MAX_FETCH_REMOTES), end = Date.now() + BRANCH_FETCH_TOTAL_MS, done: string[] = [];
    let first: { remote: string; failed: string; line: string } | undefined;
    for (const r of remotes) {
      const left = Math.min(BRANCH_FETCH_MS, end - Date.now());
      const res = left > 0 ? await runFetch(runner, fetchAllArgv(runner.path?.flavor ?? "posix", r), fetchRunOptions(cwd, left)) : { code: null, stdout: "", stderr: "", timedOut: true };
      const f = fetchFailure(res);
      if (!f) done.push(r);
      else first ??= { remote: r, ...f };
    }
    if (first) throw refuse(BranchError, first.failed, `git fetch ${first.remote} failed: ${first.line}`, { status: 502, params: { remote: first.remote, line: first.line, fetched: done.length } });
    return { remotes: done, skipped: all.length - remotes.length };
  } finally { fetching.delete(key); }
}

/** Tracked files with uncommitted changes (staged or not) in the folder. */
async function changedCount(runner: ProjectBackend, cwd: string): Promise<number> {
  const r = await run(runner, cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--ignore-submodules=dirty"]);
  if (r.code !== 0) throw refuse(BranchError, "switch_failed", `git status failed: ${why(r)}`, { status: 409 });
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
  const [head, refs, changed, upstream, tracking, remotes] = await Promise.all([headIn(runner, cwd), localRefs(runner, cwd), changedCount(runner, cwd), upstreamOf(runner, cwd), localRefs(runner, cwd, "refs/remotes"), remotesIn(runner, cwd)]);
  const own = head && "branch" in head ? head.branch : undefined;
  const locals = new Set(refs.map((b) => b.name));
  if (own !== undefined) locals.add(own);
  const remote: RemoteBranch[] = [];
  for (const b of tracking) {
    const sp = splitTrack(b.name, remotes);
    if (sp && !locals.has(sp.branch)) remote.push({ name: b.name, ...sp, ...(b.at > 0 ? { at: b.at } : {}), ...(b.subject ? { subject: b.subject } : {}) });
  }
  const all: LocalBranch[] = refs.map((b) => {
    const current = b.name === own;
    return { name: b.name, current, ...(b.at > 0 ? { at: b.at } : {}), ...(b.subject ? { subject: b.subject } : {}), ...(b.worktree && !current && b.worktree !== cwd ? { elsewhere: elsewhereOf(root, b.worktree) } : {}) };
  });
  // a branch with no commits yet has no ref to list
  if (own !== undefined && !all.some((b) => b.current)) all.unshift({ name: own, current: true });
  all.sort((a, b) => Number(b.current) - Number(a.current)); // stable: the rest stay newest first
  return { ...(head ? { head } : {}), ...(upstream && own !== undefined ? { upstream } : {}), branches: all.slice(0, MAX_BRANCHES), more: Math.max(0, all.length - MAX_BRANCHES), changed, remote: remote.slice(0, MAX_BRANCHES), remoteMore: Math.max(0, remote.length - MAX_BRANCHES) };
}

/**
 * A branch name git takes (`git check-ref-format --branch`), else BranchError 400 bad_branch. Refused before git sees
 * it: not a string, empty, too long, starting with "-" (an option), control characters, "@{" (git would expand
 * `@{-1}` to the branch checked out before), "@" alone (git takes it, but reads it as HEAD: a branch of that name could
 * never be switched back to).
 */
export async function checkBranchName(runner: ProjectBackend, cwd: string, name: unknown): Promise<string> {
  const bad = () => refuse(BranchError, "bad_branch", "that is not a valid branch name", { status: 400 });
  if (typeof name !== "string" || name === "" || name.length > BRANCH_NAME_MAX || name.startsWith("-") || /[\x00-\x20\x7f]/.test(name) || name.includes("@{") || name === "@") throw bad();
  const r = await run(runner, cwd, ["check-ref-format", "--branch", name]);
  if (r.code !== 0 || r.stdout.trim() !== name) throw bad();
  return name;
}

export type SwitchResult = { from?: Head; to: string; created: boolean; changed: boolean; track?: string };

/**
 * Switches the folder `cwd` (in the project at `root`) to the local branch `name`, or (`create`) to a new branch `name`
 * made from HEAD. A switch to the branch it has is no change. The caller holds the session lock and checked that no
 * session works in the folder.
 */
export async function switchBranch(runner: ProjectBackend, root: string, cwd: string, o: { name?: unknown; create?: boolean; track?: unknown }): Promise<SwitchResult> {
  await checkFolder(runner, cwd);
  if (o.track !== undefined) return trackBranch(runner, cwd, o.track);
  const name = await checkBranchName(runner, cwd, o.name);
  const from = await headIn(runner, cwd);
  const exists = (await run(runner, cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`])).code === 0;
  const fromField = from ? { from } : {};
  if (o.create) {
    if (exists || (from && "branch" in from && from.branch === name)) throw refuse(BranchError, "branch_exists", "a branch with that name exists already", { status: 409 });
    // (Stage 11.6f) checkout, not switch (git 2.23's): the same here — a checked name, a local branch, "--" after it
    const r = await run(runner, cwd, ["checkout", "-q", "-b", name, "--"]);
    if (r.code !== 0) throw refuse(BranchError, "switch_failed", `git checkout failed: ${why(r)}`, { status: 409 });
    return { ...fromField, to: name, created: true, changed: true };
  }
  if (from && "branch" in from && from.branch === name) return { ...fromField, to: name, created: false, changed: false };
  if (!exists) throw refuse(BranchError, "no_such_branch", "there is no such branch", { status: 404 });
  const [ref] = await localRefs(runner, cwd, `refs/heads/${name}`);
  if (ref?.worktree && ref.worktree !== cwd) throw refuse(BranchError, "branch_in_use", "that branch is checked out in another worktree", { status: 409, params: { ...elsewhereOf(root, ref.worktree) } });
  const changed = await changedCount(runner, cwd);
  if (changed > 0) throw refuse(BranchError, "uncommitted_changes", "the folder has uncommitted changes: commit or undo them first", { status: 409, params: { count: changed } });
  const r = await run(runner, cwd, ["checkout", "-q", name, "--"]); // (refs/heads/<name> exists: no guess from a remote)
  if (r.code !== 0) throw refuse(BranchError, "switch_failed", `git checkout failed: ${why(r)}`, { status: 409 });
  return { ...fromField, to: name, created: false, changed: true };
}

/**
 * (Stage 11.1n, D572) A remote branch picked: `track` "<remote>/<branch>" (a listed remote, the longest that fits)
 * becomes the local branch <branch> tracking refs/remotes/<track>, switched to (`git switch -c <branch> --track`). The
 * files change as in a switch: refused while tracked files have uncommitted changes. BranchError 400 bad_branch, 404
 * no_such_branch (no such remote or remote-tracking ref), 409 branch_exists, uncommitted_changes, switch_failed.
 */
async function trackBranch(runner: ProjectBackend, cwd: string, track: unknown): Promise<SwitchResult> {
  const bad = () => refuse(BranchError, "bad_branch", "that is not a valid branch name", { status: 400 });
  if (typeof track !== "string" || track === "" || track.length > BRANCH_NAME_MAX + 101 || track.startsWith("-") || /[\x00-\x20\x7f]/.test(track) || track.includes("@{")) throw bad();
  const sp = splitTrack(track, await remotesIn(runner, cwd));
  if (!sp) throw refuse(BranchError, "no_such_branch", "there is no such remote branch", { status: 404 });
  const name = await checkBranchName(runner, cwd, sp.branch);
  const ref = `refs/remotes/${track}`;
  if ((await run(runner, cwd, ["check-ref-format", ref])).code !== 0) throw bad();
  if ((await run(runner, cwd, ["show-ref", "--verify", "--quiet", ref])).code !== 0) throw refuse(BranchError, "no_such_branch", "there is no such remote branch", { status: 404 });
  const from = await headIn(runner, cwd);
  if ((await run(runner, cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`])).code === 0 || (from && "branch" in from && from.branch === name)) throw refuse(BranchError, "branch_exists", "a branch with that name exists already", { status: 409 });
  const changed = await changedCount(runner, cwd);
  if (changed > 0) throw refuse(BranchError, "uncommitted_changes", "the folder has uncommitted changes: commit or undo them first", { status: 409, params: { count: changed } });
  const r = await run(runner, cwd, ["checkout", "-q", "--track", "-b", name, ref, "--"]);
  if (r.code !== 0) throw refuse(BranchError, "switch_failed", `git checkout failed: ${why(r)}`, { status: 409 });
  return { ...(from ? { from } : {}), to: name, created: true, changed: true, track };
}
