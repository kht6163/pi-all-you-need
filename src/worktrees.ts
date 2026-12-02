// Per-session git worktrees (Stage 2.3b; adapted from pi-pocket (MIT) src/server/worktrees.ts). A session can work in
// a git worktree of its own, on a branch of its own, so several sessions of one project work in parallel without
// clobbering each other's files. Unlike pi-pocket (which keeps worktrees in its data folder), the worktree lives INSIDE
// the project root, at <root>/.piayn/worktrees/<sessionId>: until Stage 6.4 the project's bwrap sandbox bound only the
// root, and the worktree and its administrative folder (<root>/.git/worktrees/<name>) are inside it: no mount changed.
// Hence the requirement: the project root is the repository's top level with a real .git folder (not a worktree or a
// submodule of a repository elsewhere, whose git dir the sandbox could not see).
// Every git command runs on this computer through project-runner.ts git() (no hooks, no fsmonitor, no
// prompt): the repository's config and hooks are the agent's to write. A worktree starts with the source folder as it
// is: its HEAD, its uncommitted changes to tracked files (stash create + stash apply) and its new files (untracked, not
// ignored; copied by the backend, at most MAX_COPIED_BYTES together). Ignored files (node_modules) are not copied.
// The branch stays when the worktree is removed (Remove worktree, session delete): its commits are the session's work.
import { join } from "node:path";
import type { ProjectBackend, RemoteWorktreeAdd } from "./backend.ts";
import { GIT_STASH_IDENTITY, WORKTREE_LIST_BYTES, WORKTREE_SLOW_MS } from "./git-safe.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import { git, GIT_SAFE_ARGS, gitSafeEnv } from "./project-runner.ts";
import { maskClip } from "./mask.ts";
import { Refusal } from "./refusal.ts";
import { NUM_ID } from "./ids.ts";

export type Worktree = {
  /** The worktree's folder (<root>/.piayn/worktrees/<sessionId>, a real path). */
  path: string;
  branch: string;
  /** The folder it was made from (the project root, or a session's worktree for a fork); its HEAD is the base. */
  source: string;
};

/** Where the worktrees of a project live, relative to its root; "/.piayn/" goes into .git/info/exclude. */
export const WORKTREES_DIR = ".piayn/worktrees";
/** Bytes of new (untracked) files a new worktree gets, all together; a file that would go past it is left out. */
export const MAX_COPIED_BYTES = 50 * 1024 * 1024;
/** git worktree add and the copy of new files may take a while on a large checkout (run()'s default is 10 s). */
const SLOW_MS = WORKTREE_SLOW_MS;
/** stash create writes a commit object: the scratch HOME has no identity, and none should be the user's anyway. */
const IDENTITY = GIT_STASH_IDENTITY;

/**
 * A refusal with an HTTP status and a code for the UI. worktree_unavailable {reason}: not_git (no repository at the
 * root), not_toplevel (the root is a folder inside a repository), not_main (.git is a file: the root is itself a
 * worktree or a submodule), no_commits (HEAD does not exist yet).
 */
export class WorktreeError extends Refusal {
  constructor(status: number, code: string, message: string, params?: Record<string, unknown>) { super(code, status, message, params); }
}

/**
 * What a new worktree cost (Stage 6.8a, D364): each phase's time and the backend calls made, in the order they ended.
 * An SSH remote project's command is a new channel and a new helper process on the host (src/ssh/remote.ts run()), its
 * file call one message to the resident file helper; a local project's are a process here and a host check.
 */
export type WorktreeStats = {
  /** checkWorktreeSupport (also the one a caller made before) and the source's top level */
  checksMs: number;
  /** .git/info/exclude, prune, a free branch and folder, git worktree add */
  addMs: number;
  /** the source's uncommitted changes (stash create, apply) and new files (their list, the copy) */
  carryMs: number;
  commands: number;
  fileCalls: number;
  calls: { what: string; ms: number }[];
  /** (Stage 6.8d) an SSH host's worktreeAdd: each of its steps' time on the host (not counted in calls) */
  host?: { what: string; ms: number }[];
};
/** checkWorktreeSupport's answer: the root it checked, git's top level there, what the check cost. */
export type WorktreeCheck = { root: string; top: string; stats: WorktreeStats };
/** The part of a backend the worktree code calls. */
type WtBackend = Pick<ProjectBackend, "kind" | "path" | "run" | "pathKind" | "repoAbove" | "batch">;

const noStats = (): WorktreeStats => ({ checksMs: 0, addMs: 0, carryMs: 0, commands: 0, fileCalls: 0, calls: [] });
const GIT_WORDS = new Set(["worktree", "stash", "show-ref", "ls-files"]);
/** A command's name in the stats: git's subcommand (rev-parse with its options, these with their first word), a script's name. */
function callName(argv: readonly string[]): string {
  if (argv[0] === "/bin/bash") return `bash ${argv[3] ?? ""}`;
  if (argv[0] !== "git") return argv[0] ?? "";
  const rest = argv.slice(1 + GIT_SAFE_ARGS.length);
  return ["git", ...rest.slice(0, rest[0] === "rev-parse" ? rest.length : GIT_WORDS.has(rest[0] ?? "") ? 2 : 1)].join(" ");
}
/** `sb` with every call counted and timed into `st`. */
function tallied(sb: WtBackend, st: WorktreeStats): WtBackend {
  const time = <T>(what: string, file: boolean, p: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    if (file) st.fileCalls++; else st.commands++;
    return p().finally(() => { st.calls.push({ what, ms: Math.round(performance.now() - t0) }); });
  };
  const b = sb.batch;
  return {
    kind: sb.kind, path: sb.path,
    run: (argv, opts) => time(callName(argv), false, () => sb.run(argv, opts)),
    pathKind: (p, o) => time("pathKind", true, () => sb.pathKind(p, o)),
    repoAbove: () => time("repoAbove", true, () => sb.repoAbove()),
    ...(b ? { batch: {
      copyNew: (o) => time("copyNew", true, () => b.copyNew(o)), appendExclude: () => time("appendExclude", true, () => b.appendExclude()), countNew: (c, p) => b.countNew(c, p),
      ...(b.worktreeAdd ? { worktreeAdd: (o: Parameters<NonNullable<typeof b.worktreeAdd>>[0]) => time("worktreeAdd", true, () => b.worktreeAdd!(o)) } : {}),
      ...(b.worktreeCheck ? { worktreeCheck: () => time("worktreeCheck", true, () => b.worktreeCheck!()) } : {}),
    } } : {}),
  };
}
/** The stats for a log line: "checks 412 ms, worktree add 1830 ms, carry 210 ms; 17 calls: 14 commands, 3 file calls". */
export const statsText = (s: WorktreeStats): string =>
  `checks ${s.checksMs} ms, worktree add ${s.addMs} ms, carry ${s.carryMs} ms; ${s.commands + s.fileCalls} calls: ${s.commands} commands, ${s.fileCalls} file calls`;

/**
 * git's stderr for a log line or an error: masked, one line, capped. A capped output (`truncated`: run()'s cap, an SSH
 * host's worktreeAdd answer keeps each stream's start, Stage 6.8d) is masked as cut at its end.
 */
const why = (r: { stderr: string; stdout: string; code: number | null; timedOut: boolean; truncated?: boolean }) => {
  if (r.timedOut) return "timed out";
  const out = r.stderr || r.stdout;
  return maskClip((out || `exit ${r.code}`).trim().replace(/\s+/g, " "), 300, out && r.truncated ? { cut: "end" } : {});
};

/**
 * Can the project at `root` (a real path, the backend's root) have worktrees? Its .git is a folder (checked by the
 * backend, lstat: a link is refused too), git's top level is the root, and HEAD exists. Throws WorktreeError 400
 * worktree_unavailable {reason} otherwise.
 */
export async function checkWorktreeSupport(sb: WtBackend, root: string): Promise<WorktreeCheck> {
  const stats = noStats(), t0 = performance.now();
  const top = await checkSupport(tallied(sb, stats), root);
  stats.checksMs = Math.round(performance.now() - t0);
  return { root, top, stats };
}
async function checkSupport(sb: WtBackend, root: string): Promise<string> {
  const refuse = (reason: string, message: string) => { throw new WorktreeError(400, "worktree_unavailable", message, { reason }); };
  const P = sb.path ?? POSIX_PATHS; // (an SSH remote project on Windows: Windows paths; git there answers "/" ones, Stage 3.9e2)
  // (Stage 6.8c) the .git check and one git rev-parse at once, which answers in lines what three did in a row: the top
  // level, the common git folder (each as many lines as the root has: a newline in a path), HEAD's id. Without a HEAD
  // (--quiet) it ends 1 after the first two; outside a repository it prints nothing. (Stage 6.8e) An SSH host's helper
  // looks at both, and above the root, in one call (a posix host; undefined: it cannot, the calls one by one).
  const one = sb.batch?.worktreeCheck && P === POSIX_PATHS ? await sb.batch.worktreeCheck() : undefined;
  const [kind, rp] = one
    ? [{ status: "fulfilled", value: one.dotGit } as const, one.error ? { status: "rejected", reason: one.error } as const : { status: "fulfilled", value: one.r! } as const]
    : await Promise.allSettled([
      sb.pathKind(P.join(root, ".git")),
      git(sb, undefined, ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir", "--verify", "--quiet", "HEAD"]),
    ]);
  const repoAbove = one ? async () => one.above : () => sb.repoAbove();
  if (kind.status === "rejected") throw kind.reason;
  const dotGit = kind.value;
  if (dotGit !== "missing" && dotGit !== "dir") refuse("not_main", "the project's .git is not a folder (a worktree or submodule of another repository)");
  if (rp.status === "rejected") throw rp.reason;
  const r = rp.value, n = root.split("\n").length;
  const lines = r.timedOut ? [] : r.stdout.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const part = (i: number) => { const s = lines.slice(i * n, (i + 1) * n).join("\n"); return P === POSIX_PATHS ? s : s.trim(); };
  // (until Stage 6.4 the sandbox saw only the root: a repository above showed as none there; told apart by the backend)
  if (lines.length < n && await repoAbove()) refuse("not_toplevel", "the project folder is inside a git repository, not its top");
  if (lines.length < n) refuse("not_git", "the project folder is not a git repository");
  const top = part(0), common = part(1);
  if (P === POSIX_PATHS ? top !== root : !P.same(top, root)) refuse("not_toplevel", "the project folder is not the top of its git repository");
  if (dotGit !== "dir") refuse("not_main", "the project's .git is not a folder (a worktree or submodule of another repository)");
  if (lines.length < 2 * n || (P === POSIX_PATHS ? common !== join(root, ".git") : !P.same(common, P.join(root, ".git")))) refuse("not_main", "the project's git folder is elsewhere");
  if (r.code !== 0 || lines.length !== 2 * n + 1 || !lines[2 * n]) refuse("no_commits", "the repository has no commits yet: commit once, then try again");
  return top;
}

/**
 * "/.piayn/" in <root>/.git/info/exclude (appended once, never a tracked .gitignore): the main checkout's git status
 * does not list the worktrees (or the uploads folder), and `ls-files --others` never copies them into a new worktree.
 * Written by the project's run() on this computer (Stage 6.4a: the agent may have made info/exclude a link, which is
 * followed, as the agent's own tools could write there anyway, D348).
 */
async function excludeDataFolder(sb: WtBackend, root: string): Promise<void> {
  if (sb.batch) return sb.batch.appendExclude(); // an SSH remote project: the host's helper (Stage 3.9e1; it may have no bash)
  const script = 'f=$1; mkdir -p -- "${f%/*}" || exit 1; [ -f "$f" ] && grep -qxF "/.piayn/" -- "$f" && exit 0; ' +
    '{ [ -s "$f" ] && [ -n "$(tail -c1 -- "$f")" ] && echo; echo "/.piayn/"; } >> "$f"';
  const r = await sb.run(["/bin/bash", "-c", script, "piayn-exclude", join(root, ".git", "info", "exclude")]);
  if (r.code !== 0) throw new Error(`could not update .git/info/exclude: ${why(r)}`);
}

/**
 * Copies the new files (untracked, not ignored) of the checkout at `from` into `into`, through the backend: regular
 * files only (no links, no devices), parent folders created, mode and times kept, at most `max` bytes together. The file
 * list goes from git straight into the loop (no output cap can cut it). Returns the paths left out for size.
 */
async function copyNewFiles(sb: WtBackend, from: string, into: string, max = MAX_COPIED_BYTES, listed?: Promise<string[]>): Promise<string[]> {
  if (sb.batch) {
    // an SSH remote project (Stage 3.9e1): git lists the new files (listNew, started before), the host's helper copies
    // them (it may have no bash)
    return (await sb.batch.copyNew({ from, into, files: await (listed ?? listNew(sb, from)), max })).skipped;
  }
  const script = 'set -o pipefail; dst=$1; max=$2; shift 2; total=0; ' +
    'git "$@" ls-files --others --exclude-standard -z | while IFS= read -r -d "" f; do ' +
    '[ -f "$f" ] && [ ! -L "$f" ] || continue; size=$(stat -c %s -- "$f") || continue; ' +
    'if [ $((total + size)) -gt "$max" ]; then printf "%s\\0" "$f"; continue; fi; ' +
    'case "$f" in */*) mkdir -p -- "$dst/${f%/*}" || exit 1;; esac; cp -p -- "$f" "$dst/$f" || exit 1; total=$((total + size)); done';
  const r = await sb.run(["/bin/bash", "-c", script, "piayn-copy", into, String(max), ...GIT_SAFE_ARGS], { cwd: from, env: gitSafeEnv(sb), timeoutMs: SLOW_MS });
  if (r.code !== 0) throw new Error(`could not copy the new files: ${why(r)}`);
  return r.stdout.split("\0").filter(Boolean);
}

/** The new files (untracked, not ignored) of the checkout at `from`, as git lists them (an SSH project's copy). */
async function listNew(sb: WtBackend, from: string): Promise<string[]> {
  const l = await git(sb, from, ["ls-files", "--others", "--exclude-standard", "-z"], { timeoutMs: SLOW_MS, maxBytes: WORKTREE_LIST_BYTES });
  if (l.code !== 0 || l.truncated) throw new Error(`could not list the new files: ${why(l)}`);
  return l.stdout.split("\0").filter(Boolean);
}

/** A free branch name: piayn/<sessionId>, then piayn/<sessionId>-2, -3... (a branch kept from an earlier home). */
async function freeBranch(sb: WtBackend, root: string, sessionId: string): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const name = `piayn/${sessionId}${n === 1 ? "" : `-${n}`}`;
    const r = await git(sb, root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
    if (r.code !== 0) return name;
  }
  throw new Error("no free branch name");
}

/** A free folder: <root>/.piayn/worktrees/<sessionId>, then <sessionId>-2... (a folder left by another home). */
async function freeFolder(sb: WtBackend, root: string, sessionId: string): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const p = (sb.path ?? POSIX_PATHS).join(root, WORKTREES_DIR, `${sessionId}${n === 1 ? "" : `-${n}`}`);
    if (await sb.pathKind(p) === "missing") return p;
  }
  throw new Error("no free worktree folder");
}

/**
 * Makes a worktree for session `sessionId` of the project at `root` (a real path), from `fromCwd` (default the root; a
 * fork passes its source session's worktree): branch piayn/<sessionId> at fromCwd's HEAD, fromCwd's uncommitted
 * changes and new files carried over. Checks support first (WorktreeError 400). Any later failure removes what was
 * made (folder, branch) and throws WorktreeError 500 worktree_failed. Returns the worktree, the new files left out
 * for size (repository-controlled paths: mask before showing them) and what it cost. `o.checked`: the caller's own
 * checkWorktreeSupport of this root (POST /api/sessions, Stage 6.8b): not made again, counted in; its top level is the
 * source's when fromCwd is the root (git's answer for the same folder: not asked again either).
 */
export async function createWorktree(sbIn: WtBackend, root: string, sessionId: string, fromCwd: string = root, o: { checked?: WorktreeCheck } = {}): Promise<{ worktree: Worktree; skipped: string[]; stats: WorktreeStats }> {
  if (!NUM_ID.test(sessionId)) throw new Error(`bad session id ${sessionId}`);
  const stats = noStats();
  const checked = o.checked?.root === root ? o.checked : undefined;
  if (checked) Object.assign(stats, { ...checked.stats, calls: [...checked.stats.calls] });
  const sb = tallied(sbIn, stats);
  let t0 = performance.now();
  const rootTop = checked ? checked.top : await checkSupport(sb, root);
  const lap = () => { const now = performance.now(), ms = Math.round(now - t0); t0 = now; return ms; };
  // (Stage 6.8d, D364) an SSH host's helper makes it in one call, the same steps there (6.8e: a fork's source too); a
  // posix host (undefined: it cannot, the steps one by one below)
  if (sbIn.batch?.worktreeAdd && (sbIn.path ?? POSIX_PATHS) === POSIX_PATHS) {
    stats.checksMs += lap();
    const out = await sb.batch!.worktreeAdd!({ ...(fromCwd !== root ? { from: fromCwd } : { source: rootTop }), sessionId, max: MAX_COPIED_BYTES });
    if (out) return remoteMade(out, root, sessionId, fromCwd !== root ? undefined : rootTop, stats, lap());
  }
  // the source: a folder inside the project; its own top level (the root, or a worktree of it)
  let source = rootTop;
  if (fromCwd !== root) {
    const top = await git(sb, fromCwd, ["rev-parse", "--show-toplevel"]);
    if (top.code !== 0) throw new WorktreeError(400, "worktree_unavailable", "the source folder is not in the repository", { reason: "not_git" });
    source = top.stdout.trim();
  }
  stats.checksMs += lap();
  // (Stage 6.8c) at once: none of the four waits for another's answer (an SSH host: one command's round trip for them
  // all). The two file calls one after the other: together a command's time, and a second call at once would start a
  // second file helper on the host.
  const excluded = excludeDataFolder(sb, root);
  const [ex, pr, br, fo] = await Promise.allSettled([
    excluded,
    git(sb, root, ["worktree", "prune"]), // a folder deleted behind git's back (crash, rm -rf) frees its name
    freeBranch(sb, root, sessionId),
    excluded.then(() => freeFolder(sb, root, sessionId)),
  ]);
  if (ex.status === "rejected") throw new WorktreeError(500, "worktree_failed", String(ex.reason?.message ?? ex.reason));
  if (pr.status === "rejected") throw pr.reason; // (its exit code is not looked at: only a call that failed)
  if (br.status === "rejected") throw br.reason;
  if (fo.status === "rejected") throw fo.reason;
  const branch = br.value, path = fo.value;
  const add = await git(sb, source, ["worktree", "add", "-q", "-b", branch, path, "HEAD"], { timeoutMs: SLOW_MS });
  if (add.code !== 0) throw new WorktreeError(500, "worktree_failed", `git worktree add failed: ${why(add)}`);
  const worktree: Worktree = { path, branch, source };
  stats.addMs = lap();
  // (Stage 6.8c) an SSH project's list of new files beside the stash (neither changes what the other reads)
  const listed = sb.batch ? listNew(sb, source) : undefined;
  listed?.catch(() => undefined); // awaited below; never an unhandled rejection meanwhile
  try {
    // uncommitted changes to tracked files, as a commit object that changes nothing in the source; empty when none
    const stash = await git(sb, source, ["stash", "create"], { env: IDENTITY, timeoutMs: SLOW_MS });
    if (stash.code !== 0) throw new Error(`git stash create failed: ${why(stash)}`);
    const changes = stash.stdout.trim();
    if (changes) {
      const apply = await git(sb, path, ["stash", "apply", "-q", changes], { env: IDENTITY, timeoutMs: SLOW_MS });
      if (apply.code !== 0) throw new Error(`git stash apply failed: ${why(apply)}`);
    }
    const skipped = await copyNewFiles(sb, source, path, MAX_COPIED_BYTES, listed);
    stats.carryMs = lap();
    return { worktree, skipped, stats };
  } catch (e: any) {
    await discardWorktree(sb, root, worktree).catch(() => undefined);
    throw new WorktreeError(500, "worktree_failed", String(e?.message ?? e));
  }
}

/**
 * An SSH host's worktreeAdd answer (Stage 6.8d) as createWorktree's: the worktree (its folder and branch the ones the
 * steps would have picked: <root>/.piayn/worktrees/<id>[-n], piayn/<id>[-n]), or the error the steps one by one throw
 * for the step that failed — the exclude's and every step's after git worktree add as worktree_failed (the host removed
 * what was made), git worktree add's as worktree_failed, a refusal (`error`) or an fs step's message as such.
 * `ms`: the call's time; the carry's part is the host's.
 */
function remoteMade(out: RemoteWorktreeAdd, root: string, sessionId: string, source: string | undefined, stats: WorktreeStats, ms: number): { worktree: Worktree; skipped: string[]; stats: WorktreeStats } {
  stats.host = out.steps;
  stats.carryMs = Math.min(Math.max(0, Math.round(out.carryMs)), ms);
  stats.addMs = ms - stats.carryMs;
  const fail = (message: string) => new WorktreeError(500, "worktree_failed", message);
  if ("made" in out) {
    const { path, branch, skipped } = out.made;
    // (the source sent, or a fork's as git answered it there: a folder inside the root, fsAnswerCheck)
    if (source !== undefined && out.made.source !== source) throw fail("the host's helper answered another source than the one asked for");
    const ours = (name: string) => name === sessionId || (name.startsWith(`${sessionId}-`) && /^([2-9]|[1-9]\d)$/.test(name.slice(sessionId.length + 1)));
    const name = path.slice(join(root, WORKTREES_DIR).length + 1);
    if (path !== join(root, WORKTREES_DIR, name) || !ours(name) || !branch.startsWith("piayn/") || !ours(branch.slice(6))) throw fail("the host's helper answered another worktree than the one asked for");
    return { worktree: { path, branch, source: out.made.source }, skipped, stats };
  }
  const { failed, r, error, message } = out;
  if (failed === "source") {
    // (a fork's: git found no repository there; a refusal as run() throws it)
    if (r) throw new WorktreeError(400, "worktree_unavailable", "the source folder is not in the repository", { reason: "not_git" });
    throw error ?? new Error(String(message ?? "the source step failed"));
  }
  const said = String(error?.message ?? message ?? `the ${failed} step failed`);
  const text = (head: string) => (r ? `${head}: ${why(r)}` : said);
  switch (failed) {
    case "exclude": throw fail(said);
    case "prune": case "branch": case "folder": throw error ?? new Error(said);
    case "add": if (r) throw fail(`git worktree add failed: ${why(r)}`); throw error ?? new Error(said);
    case "stash": throw fail(text("git stash create failed"));
    case "apply": throw fail(text("git stash apply failed"));
    case "list": throw fail(text("could not list the new files"));
    default: throw fail(said);
  }
}

/**
 * Removes a worktree's folder (forced: uncommitted changes in it go too) and prunes git's record of it. The branch
 * stays, with whatever was committed on it. A folder already gone is only pruned. Throws on a failure (git's message,
 * masked).
 */
export async function removeWorktree(sb: WtBackend, root: string, wt: Pick<Worktree, "path">): Promise<void> {
  if (await sb.pathKind(wt.path, { follow: true }) === "dir") {
    const r = await git(sb, root, ["worktree", "remove", "--force", "--force", wt.path], { timeoutMs: SLOW_MS });
    if (r.code !== 0) throw new Error(`git worktree remove failed: ${why(r)}`);
  }
  const p = await git(sb, root, ["worktree", "prune"]);
  if (p.code !== 0) throw new Error(`git worktree prune failed: ${why(p)}`);
}

/** Undoes a worktree a session never got: its folder and its branch. */
export async function discardWorktree(sb: WtBackend, root: string, wt: Worktree): Promise<void> {
  await removeWorktree(sb, root, wt).catch(() => undefined);
  await git(sb, root, ["branch", "-D", "-q", wt.branch]);
}

/** Whether `cwd` is a session worktree folder of the project at `root` (or inside one): its top folder, else undefined. */
export function worktreeRootOf(root: string, cwd: string, P: PathFlavor = POSIX_PATHS): string | undefined {
  if (P !== POSIX_PATHS) {
    // (an SSH remote project's Windows paths, Stage 3.9e2: the same rule, without case)
    const b = P.join(root, WORKTREES_DIR);
    if (!P.within(cwd, b) || P.same(cwd, b)) return undefined;
    const n = P.relative(b, cwd).split(/[\\/]/)[0];
    return n ? P.join(b, n) : undefined;
  }
  const base = join(root, WORKTREES_DIR) + "/";
  if (!cwd.startsWith(base)) return undefined;
  const name = cwd.slice(base.length).split("/")[0];
  return name ? base + name : undefined;
}
