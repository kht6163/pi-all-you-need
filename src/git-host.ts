/**
 * The host git of push (Stage 3.5d, D116; design push.md §4; docs/sandbox-security.md, push's section): the server's
 * third kind of host execution after the read-only gh (D101) and the approved MCP servers (D133). It runs git with a
 * FIXED argv allowlist, only ever on a bare repository the server made itself (a mirror per project and target
 * `data/push/<pid>/<owner>__<name>.git`, or a fresh quarantine repository `data/push/tmp/q-<hex>` per preview), never on
 * a repository the agent can write, and writes to GitHub in one step only (push).
 *
 * Two kinds of step (§4.1, §4.4), both started by src/host-launch.ts hostSpawn (Stage 6.3f, D349): under /bin/sh's
 * ulimit (ulimitPrefix: file size PUSH_MIRROR_MAX, 256 files, address space 2 GiB — Stage 10.5e c2, D520: no prlimit,
 * no setpriv, the same code on Linux and macOS, which sets no memory cap), in its own process group (detached) with a
 * group file data/run/pgids/push-<pid> (trackPid: the lifeline, the boot reap and the 60 s prune end what a dead server
 * left), killed as a group (git-remote-https and gh's credential helper too):
 * - `host`: init, ls-remote, fetch from GitHub, push, update-ref of the mirror's own refs. Its cwd is gh's empty working
 *   folder (data/run/gh), its HOME the empty data/push/home (no ~/.netrc, review A3).
 * - `jail` (the name kept): everything that parses objects the agent made (the bundle fetch, rev-parse, merge-base,
 *   rev-list, log, diff-tree, cat-file, show-index), on the quarantine repository with the mirror's objects as an
 *   alternate (the server's own environment variable), cwd and HOME the quarantine repository, gitJailEnv only: no gh,
 *   no token, no D-Bus, no protocol but the bundle's file one, no credential helper. Until Stage 6.3f it ran in a bwrap
 *   jail (no network, nothing of the computer but /usr, the quarantine repository and the mirror read-only); since D348
 *   (the agent has the server account's rights) that jail no longer kept anything from the agent, and the steps' checks
 *   (CI paths, secrets, the CAS lease, LFS, the allowlists below) are the owner's review of what goes out, not a
 *   boundary (D349).
 *
 * Every argv is one the builders (`gitHostArgs`) make from checked values, and the runner rebuilds it again before any
 * spawn (`allowedGitHostArgs`): 40-hex object ids, branch names isPushBranch takes (`refs/heads/<b>` whole), the URL the
 * server makes (`https://github.com/<o>/<n>.git`; tests: a loopback http base), paths under data/push. Never
 * `--upload-pack`, `--receive-pack`, `--exec`, `-o`, `--mirror`, `--all`, `--tags`, `--force`, `--delete`, `--prune`, a
 * `+` on a push refspec; the one lease form is `--force-with-lease=refs/heads/<b>:<the previewed remote id or empty>`
 * (user decision 3: a compare-and-swap, never a history overwrite: the server checked the pushed commit descends from it).
 * (Stage 11.6z, D584) git 2.17 or newer: a git older than a step's one newer option (exit 129) runs that argv without it
 * (NEWER, the only other form the runner takes).
 *
 * The fixed prefix (gitHostPrefix: hooks, fsmonitor, attributes, askpass, ssh, proxies, alternates commands, bundle URIs,
 * commit-graph / multi-pack-index / bitmaps / reverse indexes, redirects, cookies, extra headers, every protocol but the
 * step's, every credential helper but gh's scoped to the remote's origin) and environment (gitHostEnv: built from ghEnv,
 * every GIT_* replaced, PATH /usr/bin:/bin) are pinned byte for byte by tests/git-host.test.ts. The order of the two
 * credential settings matters (review S2): `credential.helper=` first clears every helper, then the scoped one.
 *
 * Checks (each call, and again right before each spawn): the server's shared gh checks (createGhChecks, Stage 3.5a:
 * gh's pinned file, gh's config), then push's own: git's file must be the one found at start, and its path (a link,
 * maybe) must still lead to it (push_git_changed). Both places run git's real file, never the path as found. (Stage
 * 6.5j, D354: the projects are no longer compared — D117's guard and push's own, no project holding data/push, gh's
 * working folder, git's folder or git's helpers folder, none inside data/push, and the git latch of Stage 3.7x, kept a
 * sandboxed agent from planting what this git would read; every project's agent runs as the server's user since 6.4a.
 * The mirrors' own checks (mirrorState: no link anywhere, the server's uid, its own names, MIRROR_CONFIG's bytes)
 * stay.)
 * Nothing here imports src/agent.ts or src/server.ts.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { drain, fileIdentity, ghEnv, GhError, holds, isBranch, isRepo, PIPE_GRACE_MS, STDERR_MAX, type GhChecks } from "./github.ts";
import { writeFileAtomic } from "./home.ts";
import { errLine, maskAll, registerSecret } from "./mask.ts";
import { hostSpawn, type HostProc } from "./host-launch.ts";
import { Semaphore } from "./semaphore.ts";
import { Refusal, refuse } from "./refusal.ts";
import { absolutePathEntries } from "./search-path.ts";
import { hostOs, type Os } from "./platform/index.ts";
import { darwinGitPin, nodePinFs, type PinFs } from "./platform/git-pin.ts";

/** The most a mirror holds (bytes of its files; also the host git's file size, ulimit -f): over it, the mirror is made again. */
export const PUSH_MIRROR_MAX = 2 * 1024 * 1024 * 1024;
/** The address space every host and jail git gets (ulimit -v; macOS enforces none). */
export const GIT_HOST_AS = 2 * 1024 * 1024 * 1024;
/** Host and jail gits at a time, in all. */
export const GIT_HOST_CONCURRENCY = 2;
/**
 * The oldest git push runs (Stage 11.6z, D584; 2.38 until then, for safe.bareRepository alone, which an older git ignores:
 * every step names its repository with --git-dir). 2.17 is Ubuntu 18.04's; below it GIT_HOST_CONFIG loses more than
 * defense in depth (core.hooksPath 2.9, protocol.allow 2.12, http.followRedirects 2.13). A git older than a step's one
 * newer option runs it without (NEWER).
 */
export const GIT_MIN_VERSION: readonly [number, number] = [2, 17];
/** The shell the limits are set in (POSIX: Linux's dash, macOS's bash 3.2 in POSIX mode). */
const SH = "/bin/sh";
/**
 * (Stage 10.5e c2, D520) The prefix every host and jail git runs under: `/bin/sh -c <script> <hard|soft> <git> <args…>`.
 * The numbers are in the script (never the environment); -v counts KiB; `exec` keeps the PID and start time the
 * pidfile names. Linux is `hard` (a limit that cannot be set: git does not run); macOS `soft` (it does not enforce an
 * address space: -v may fail there, git runs with the other two). `fsize` must be whole KiB.
 * -f's block is the shell's (Stage 10.5p): POSIX says 512 bytes and dash, zsh and bash 5 in POSIX mode count so (`ulimit
 * -f 8` lets 4096 bytes be written, the 4097th is SIGXFSZ), but bash out of POSIX mode counts 1024 — and macOS's /bin/sh,
 * bash 3.2, does in POSIX mode too (measured on a Mac: `/bin/sh -c 'ulimit -f 8'` let 8192 bytes be written, so the
 * mirror's 2 GiB was 4 GiB there). The script picks the block: 1024 in a bash out of POSIX mode or older than 5, else 512.
 */
export function ulimitPrefix(os: Os | undefined, fsize = PUSH_MIRROR_MAX, as = GIT_HOST_AS): string[] {
  if (!Number.isSafeInteger(fsize) || fsize <= 0 || fsize % 1024 || !Number.isSafeInteger(as) || as <= 0 || as % 1024) throw new Error("ulimitPrefix: not whole blocks");
  const block = 'b=512; if [ -n "${BASH_VERSION-}" ]; then case ":$SHELLOPTS:" in *:posix:*) case "${BASH_VERSINFO-0}" in [1-4]) b=1024;; esac;; *) b=1024;; esac; fi';
  return [SH, "-c", `${block}; ulimit -f $((${fsize} / b)) && ulimit -n 256 && { ulimit -v ${as / 1024} || [ "$0" = soft ]; } && exec "$@"`, os === "darwin" ? "soft" : "hard"];
}

/** A push refusal: the HTTP status, the code the page shows, an English message, params (never a path or git's words). */
export class PushError extends Refusal {}

// ---- names
export const HEX40 = /^[0-9a-f]{40}$/;
const SID = /^[0-9]{1,15}$/;
const ASCII_REF = /^[A-Za-z0-9._/-]{1,100}$/;
/**
 * A branch push takes (design §5.3, review P4): ASCII letters, digits and `._/-`, 1–100 characters, a name git takes
 * (isBranch), never `refs/…`, `heads/…`, `tags/…`, `remotes/…`, never HEAD, never 40 or 64 hex (an object id), and
 * nothing the secret masker would hide.
 */
export function isPushBranch(b: unknown): b is string {
  return typeof b === "string" && ASCII_REF.test(b) && isBranch(b) && !/^(?:refs|heads|tags|remotes)\//.test(b) && b !== "HEAD"
    && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(b) && maskAll(b) === b;
}
/** A branch name as it may stand in an argv (a remote's default branch: what GitHub allows, ASCII only). */
const isRefName = (b: unknown): b is string => typeof b === "string" && ASCII_REF.test(b) && isBranch(b) && !b.startsWith("-");

/** Where push sends: GitHub, or (tests only) a loopback http server. The three always change together (design §8.2). */
export type GitRemote = { readonly base: string; readonly protocol: "https" | "http"; readonly credential: string };
export const GITHUB_REMOTE: GitRemote = { base: "https://github.com/", protocol: "https", credential: "https://github.com" };
const LOOPBACK = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})\/$/;
/**
 * The remote from its base address: undefined or "" -> GitHub; `http://127.0.0.1:<port>/` (tests: git-http-backend
 * behind a local server) -> that, with protocol http and the helper scoped to that origin. Anything else throws (never a
 * `file:` remote: a local push runs the receiving repository's hooks on the host, review P2).
 */
export function gitRemote(base?: string): GitRemote {
  if (base === undefined || base === "") return GITHUB_REMOTE;
  const m = LOOPBACK.exec(base);
  const port = m ? Number(m[1]) : 0;
  if (!m || port < 1 || port > 65535) throw new Error("push remote: only http://127.0.0.1:<port>/ may replace GitHub");
  return { base, protocol: "http", credential: base.slice(0, -1) };
}
/** The address of `o/n` on the remote (`https://github.com/<o>/<n>.git`). */
export function remoteUrl(remote: GitRemote, repo: string): string {
  if (!isRepo(repo)) throw refuse(PushError, "push_failed", "refused: not a repository", { status: 502 });
  return `${remote.base}${repo}.git`;
}
/** The repository of a URL remoteUrl made (undefined: not one). */
const repoOfUrl = (remote: GitRemote, url: string): string | undefined => {
  if (!url.startsWith(remote.base) || !url.endsWith(".git")) return undefined;
  const r = url.slice(remote.base.length, -4);
  return isRepo(r) ? r : undefined;
};

// ---- the steps
type Where = "host" | "jail";
/** The protocol a step may use: none, the remote's (https; tests http), or file (the bundle). */
type Proto = "none" | "remote" | "file";
export type GitStep = "init" | "lsRemote" | "fetchRemote" | "fetchBundle" | "revParse" | "catExists" | "isAncestor" | "mergeBase" | "count" | "roots" | "log"
  | "diffstat" | "ciPaths" | "objects" | "batchCheck" | "catBatch" | "packIndex" | "push" | "dropRefs";
const KiB = 1024, MiB = 1024 * 1024;
/** Where each step runs, its protocol, its time limit and its stdout cap (design §4.1). */
export const GIT_STEPS: Record<GitStep, { where: Where; proto: Proto; timeoutMs: number; max: number }> = {
  init: { where: "host", proto: "none", timeoutMs: 10_000, max: 4 * KiB },
  lsRemote: { where: "host", proto: "remote", timeoutMs: 30_000, max: 64 * KiB },
  fetchRemote: { where: "host", proto: "remote", timeoutMs: 600_000, max: 64 * KiB },
  fetchBundle: { where: "jail", proto: "file", timeoutMs: 300_000, max: 64 * KiB },
  revParse: { where: "jail", proto: "none", timeoutMs: 30_000, max: 4 * KiB },
  catExists: { where: "jail", proto: "none", timeoutMs: 30_000, max: 4 * KiB },
  isAncestor: { where: "jail", proto: "none", timeoutMs: 30_000, max: 4 * KiB },
  mergeBase: { where: "jail", proto: "none", timeoutMs: 30_000, max: 4 * KiB },
  count: { where: "jail", proto: "none", timeoutMs: 30_000, max: 4 * KiB },
  roots: { where: "jail", proto: "none", timeoutMs: 30_000, max: 64 * KiB },
  log: { where: "jail", proto: "none", timeoutMs: 30_000, max: 1 * MiB },
  diffstat: { where: "jail", proto: "none", timeoutMs: 60_000, max: 8 * MiB },
  ciPaths: { where: "jail", proto: "none", timeoutMs: 60_000, max: 1 * MiB },
  objects: { where: "jail", proto: "none", timeoutMs: 120_000, max: 32 * MiB },
  // (at most 61 bytes for each id `objects` gave in 41: never more than this)
  batchCheck: { where: "jail", proto: "none", timeoutMs: 120_000, max: 48 * MiB },
  // (a stream: the caller's consumer reads it and keeps its own budget; this cap is a last bound)
  catBatch: { where: "jail", proto: "none", timeoutMs: 300_000, max: 80 * MiB },
  packIndex: { where: "jail", proto: "none", timeoutMs: 30_000, max: 32 * MiB },
  push: { where: "host", proto: "remote", timeoutMs: 300_000, max: 64 * KiB },
  dropRefs: { where: "host", proto: "none", timeoutMs: 30_000, max: 4 * KiB },
};

const refused = (what: string): never => { throw refuse(PushError, "push_failed", `refused: ${what}`, { status: 502 }); };
const hex = (h: string) => (HEX40.test(h) ? h : refused("not an object id"));
const hexes = (hs: readonly string[]) => (hs.length <= 2 ? hs.map(hex) : refused("too many excluded commits"));
const sid = (s: string) => (SID.test(s) ? s : refused("not a session id"));
const branchRef = (b: string) => (isPushBranch(b) ? `refs/heads/${b}` : refused("not a branch push takes"));
const anyRef = (b: string) => (isRefName(b) ? `refs/heads/${b}` : refused("not a branch"));
const plainPath = (p: string) => (typeof p === "string" && isAbsolute(p) && !/[\0\n\r]/.test(p) && resolve(p) === p ? p : refused("not a path"));
const urlOk = (remote: GitRemote, repo: string) => remoteUrl(remote, repo);
/** ciPaths' pathspecs: what src/push.ts's CI_REFUSED and CI_WARNED look at (plain names: no glob, no magic). */
export const CI_PATHSPECS: readonly string[] = [".github", ".husky", ".devcontainer", ".gitmodules", ".vscode/tasks.json"];

/**
 * Every argv tail push gives git (after the fixed prefix; `init` has none). Values are checked, never escaped: a bad
 * one throws PushError push_failed. The runner rebuilds each argv with these before it spawns anything.
 */
export const gitHostArgs = {
  /** A new empty bare repository (a mirror, or a quarantine repository), no template: no hooks, no description. */
  init: (dir: string): string[] => ["init", "--bare", "--quiet", "--template=", plainPath(dir)],
  /** The remote's ids of `branch` and of its default branch (lines kept only when the whole name matches: ls-remote matches tails). */
  lsRemote: (remote: GitRemote, repo: string, branch: string, def: string): string[] => {
    const b = branchRef(branch), d = anyRef(def);
    return ["ls-remote", "--heads", urlOk(remote, repo), ...(b === d ? [b] : [b, d])];
  },
  /** The remote's branch and default branch into the mirror's own refs for this session (fsck off: review B5). */
  fetchRemote: (remote: GitRemote, repo: string, s: string, branch: string | undefined, def: string | undefined): string[] => {
    const specs = [...(branch !== undefined ? [`+${branchRef(branch)}:refs/piayn/s${sid(s)}/remote`] : []), ...(def !== undefined ? [`+${anyRef(def)}:refs/piayn/s${sid(s)}/base`] : [])];
    if (!specs.length) refused("nothing to fetch");
    return ["-c", "fetch.fsckObjects=false", "-c", "transfer.fsckObjects=false", "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", urlOk(remote, repo), ...specs];
  },
  /**
   * The bundle into the quarantine repository, strictly checked (fsck), kept as one pack (unpackLimit 1). (No fetch
   * takes --no-auto-gc, 2.23: the prefix's gc.auto=0 and maintenance.auto=false say the same to every git.)
   */
  fetchBundle: (bundle: string, branch: string): string[] => [
    "-c", "transfer.fsckObjects=true", "-c", "fetch.fsckObjects=true", "-c", "fetch.unpackLimit=1", "-c", "transfer.unpackLimit=1",
    "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", plainPath(bundle), `+${branchRef(branch)}:refs/piayn/head`,
  ],
  /** The commit an id names (a tag peeled; a blob or tree: fails). */
  revParse: (h: string): string[] => ["rev-parse", "--verify", "--quiet", `${hex(h)}^{commit}`],
  /** Whether a commit is there (push: the previewed id still in the mirror). */
  catExists: (h: string): string[] => ["cat-file", "-e", `${hex(h)}^{commit}`],
  isAncestor: (a: string, b: string): string[] => ["merge-base", "--is-ancestor", hex(a), hex(b)],
  mergeBase: (a: string, b: string): string[] => ["merge-base", hex(a), hex(b)],
  count: (h: string, nots: readonly string[]): string[] => ["rev-list", "--count", hex(h), "--not", ...hexes(nots)],
  /** Commits without a parent the push would add (review P1b: a new root). */
  roots: (h: string, nots: readonly string[]): string[] => ["rev-list", "--max-parents=0", hex(h), "--not", ...hexes(nots)],
  /** The newest 21 commits the push adds: abbreviated id, subject, author name and mail, committer name and mail, NUL-separated. */
  log: (h: string, nots: readonly string[]): string[] => ["log", "-z", "--no-decorate", "--no-show-signature", "--format=%h%x00%s%x00%an%x00%ae%x00%cn%x00%ce", "-n", "21", hex(h), "--not", ...hexes(nots)],
  /** What changes between base and the pushed commit: blob ids with their paths (--raw), and lines (--numstat). */
  diffstat: (base: string, h: string): string[] => ["diff-tree", "-r", "-z", "--no-renames", "--raw", "--numstat", hex(base), hex(h)],
  /**
   * The CI and config paths that differ between the default branch's tip and the pushed commit (names only; Stage 3.7x:
   * a new branch from an older commit carries that commit's workflows). The pathspecs match each entry itself too (a
   * link or a submodule standing in for `.github`).
   */
  ciPaths: (base: string, h: string): string[] => ["diff-tree", "-r", "-z", "--no-renames", "--name-only", hex(base), hex(h), "--", ...CI_PATHSPECS],
  /** Every object the push adds (ids only: names never parsed; an old git's names after the id are cut by the reader). */
  objects: (h: string, nots: readonly string[]): string[] => ["rev-list", "--objects", "--no-object-names", hex(h), "--not", ...hexes(nots)],
  /** Objects' types and sizes (stdin: their ids), no content read. */
  batchCheck: (): string[] => ["cat-file", "--batch-check"],
  /** Objects' contents (stdin: their ids), a stream. */
  catBatch: (): string[] => ["cat-file", "--batch"],
  /** The ids a pack index holds (stdin: the quarantine pack's .idx). */
  packIndex: (): string[] => ["show-index"],
  /** The push: one commit to one branch, the one lease form (user decision 3), no hooks, no tags, no signing. */
  push: (remote: GitRemote, repo: string, h: string, branch: string, lease: string): string[] => {
    const b = branchRef(branch);
    if (lease !== "") hex(lease);
    return ["push", "--porcelain", "--no-verify", "--no-follow-tags", "--no-recurse-submodules", "--no-signed", `--force-with-lease=${b}:${lease}`, urlOk(remote, repo), `${hex(h)}:${b}`];
  },
  /** Deletes the mirror's refs of sessions (stdin: dropRefsInput). */
  dropRefs: (): string[] => ["update-ref", "--stdin"],
};
/** update-ref's stdin for dropRefs: the remote / base refs of the sessions given. */
export const dropRefsInput = (sids: readonly string[]): string => sids.map(sid).flatMap((s) => [`delete refs/piayn/s${s}/remote\n`, `delete refs/piayn/s${s}/base\n`]).join("");
const DROP_INPUT = /^(?:delete refs\/piayn\/s[0-9]{1,15}\/(?:remote|base)\n){1,200}$/;

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const tryBuild = (f: () => string[]): string[] | undefined => { try { return f(); } catch { return undefined; } };
const after = (a: string | undefined, p: string) => (a !== undefined && a.startsWith(p) ? a.slice(p.length) : "\0");
const notsOf = (args: readonly string[], from: number) => args.slice(from);
/**
 * (Stage 11.6z, D584) A step's one option an older git refuses (exit 129, nothing done), and where it stands in the
 * builder's argv: the runner then runs that argv without it, once. --no-write-fetch-head (2.29; without it the server's
 * own mirror or quarantine repository gets a FETCH_HEAD nothing reads), --no-object-names (2.24; the reader takes each
 * line's id).
 */
const NEWER: Partial<Record<GitStep, { opt: string; at: number }>> = {
  fetchRemote: { opt: "--no-write-fetch-head", at: 7 },
  fetchBundle: { opt: "--no-write-fetch-head", at: 11 },
  objects: { opt: "--no-object-names", at: 2 },
};
/** A builder's argv without its step's NEWER option (undefined: none there). */
export function olderGitArgs(step: GitStep, args: readonly string[]): string[] | undefined {
  const n = NEWER[step];
  return n && args[n.at] === n.opt ? [...args.slice(0, n.at), ...args.slice(n.at + 1)] : undefined;
}
/**
 * Whether `args` is exactly an argv gitHostArgs builds for `step` (with this remote; paths under `pushDir`), or that argv
 * without the step's NEWER option (olderGitArgs): the runner's own check, rebuilt and compared. Nothing else is ever
 * spawned.
 */
export function allowedGitHostArgs(step: GitStep, args: readonly string[], o: { remote: GitRemote; pushDir: string }): boolean {
  if (builtArgs(step, args, o)) return true;
  const n = NEWER[step];
  return !!n && Array.isArray(args) && args[n.at] !== n.opt && builtArgs(step, [...args.slice(0, n.at), n.opt, ...args.slice(n.at)], o);
}
function builtArgs(step: GitStep, args: readonly string[], o: { remote: GitRemote; pushDir: string }): boolean {
  if (!Array.isArray(args) || args.length < 1 || args.length > 40 || args.some((a) => typeof a !== "string" || a.length > 4096 || /[\0\n\r]/.test(a))) return false;
  const under = (p: string | undefined) => typeof p === "string" && p !== o.pushDir && holds(o.pushDir, p);
  const A = gitHostArgs;
  let built: string[] | undefined;
  switch (step) {
    case "init": built = under(args[4]) ? tryBuild(() => A.init(args[4]!)) : undefined; break;
    case "lsRemote": {
      const repo = repoOfUrl(o.remote, args[2] ?? "");
      if (repo) built = tryBuild(() => A.lsRemote(o.remote, repo, after(args[3], "refs/heads/"), after(args[4] ?? args[3], "refs/heads/")));
      break;
    }
    case "fetchRemote": {
      const repo = repoOfUrl(o.remote, args[9] ?? "");
      const specs = args.slice(10);
      const m = specs.map((s) => /^\+refs\/heads\/(.+):refs\/piayn\/s([0-9]+)\/(remote|base)$/.exec(s));
      if (repo && m.length >= 1 && m.length <= 2 && m.every(Boolean)) {
        const b = m.find((x) => x![3] === "remote")?.[1], d = m.find((x) => x![3] === "base")?.[1];
        built = tryBuild(() => A.fetchRemote(o.remote, repo, m[0]![2]!, b, d));
      }
      break;
    }
    case "fetchBundle": built = under(args[12]) ? tryBuild(() => A.fetchBundle(args[12]!, /^\+refs\/heads\/(.+):refs\/piayn\/head$/.exec(args[13] ?? "")?.[1] ?? "\0")) : undefined; break;
    case "revParse": built = tryBuild(() => A.revParse((args[3] ?? "").replace(/\^\{commit\}$/, ""))); break;
    case "catExists": built = tryBuild(() => A.catExists((args[2] ?? "").replace(/\^\{commit\}$/, ""))); break;
    case "isAncestor": built = tryBuild(() => A.isAncestor(args[2] ?? "", args[3] ?? "")); break;
    case "mergeBase": built = tryBuild(() => A.mergeBase(args[1] ?? "", args[2] ?? "")); break;
    case "count": built = tryBuild(() => A.count(args[2] ?? "", notsOf(args, 4))); break;
    case "roots": built = tryBuild(() => A.roots(args[2] ?? "", notsOf(args, 4))); break;
    case "log": built = tryBuild(() => A.log(args[7] ?? "", notsOf(args, 9))); break;
    case "diffstat": built = tryBuild(() => A.diffstat(args[6] ?? "", args[7] ?? "")); break;
    case "ciPaths": built = tryBuild(() => A.ciPaths(args[5] ?? "", args[6] ?? "")); break;
    case "objects": built = tryBuild(() => A.objects(args[3] ?? "", notsOf(args, 5))); break;
    case "batchCheck": built = A.batchCheck(); break;
    case "catBatch": built = A.catBatch(); break;
    case "packIndex": built = A.packIndex(); break;
    case "push": {
      const repo = repoOfUrl(o.remote, args[7] ?? "");
      const lease = /^--force-with-lease=refs\/heads\/(.+):([0-9a-f]{40}|)$/.exec(args[6] ?? "");
      const spec = /^([0-9a-f]{40}):refs\/heads\/(.+)$/.exec(args[8] ?? "");
      if (repo && lease && spec) built = tryBuild(() => A.push(o.remote, repo, spec[1]!, spec[2]!, lease[2]!));
      break;
    }
    case "dropRefs": built = A.dropRefs(); break;
  }
  return !!built && same(built, args);
}

// ---- the prefix and the environments
/** Settings every git push runs gets, in this order (design §4.3; pinned byte for byte by tests/git-host.test.ts). */
export const GIT_HOST_CONFIG: readonly string[] = [
  "core.hooksPath=/dev/null", "core.fsmonitor=false", "core.attributesFile=/dev/null", "core.askPass=",
  "core.sshCommand=/bin/false", "core.gitProxy=", "core.alternateRefsCommand=", "safe.bareRepository=explicit",
  "gc.auto=0", "maintenance.auto=false", "pack.threads=1", "core.deltaBaseCacheLimit=32m", "core.bigFileThreshold=8m",
  "core.packedGitWindowSize=32m", "core.packedGitLimit=256m",
  "core.commitGraph=false", "core.multiPackIndex=false", "pack.useBitmaps=false", "push.useBitmaps=false",
  "fetch.writeCommitGraph=false", "pack.writeReverseIndex=false",
  "fetch.recurseSubmodules=false", "submodule.recurse=false",
  "transfer.bundleURI=false", "fetch.bundleURI=", "push.followTags=false", "push.gpgSign=false", "push.recurseSubmodules=no",
  "http.followRedirects=false", "http.lowSpeedLimit=1000", "http.lowSpeedTime=60",
  // (not http.sslCAInfo= / http.sslCAPath=, as the design had them: an empty CA file makes every https request fail,
  // "Problem with the SSL CA cert" — tried against a local TLS server. Nothing can set them anyway: no global or system
  // config, no GIT_SSL_* variable, a mirror config the server writes and compares)
  "http.proxy=", "http.sslVerify=true", "http.extraHeader=", "http.cookieFile=",
  "http.emptyAuth=false",
];
/** A gh path as it may stand inside the helper's single quotes (`sh -c` runs a `!` helper). */
const GH_PATH = /^\/[A-Za-z0-9._+/-]+$/;
/**
 * The fixed prefix before a step's argv: the repository, no replace refs, GIT_HOST_CONFIG, then the protocols (all
 * refused but the step's) and the credential helpers (all cleared, then gh's scoped to the remote's origin: remote steps
 * only). `gh` must match GH_PATH (else no helper: the caller refuses push_gh_missing first).
 */
export function gitHostPrefix(gitDir: string, proto: Proto, remote: GitRemote, gh?: string): string[] {
  const out = [`--git-dir=${plainPath(gitDir)}`, "--no-replace-objects"];
  for (const c of GIT_HOST_CONFIG) out.push("-c", c);
  out.push("-c", "protocol.allow=never");
  if (proto !== "none") out.push("-c", `protocol.${proto === "file" ? "file" : remote.protocol}.allow=always`);
  out.push("-c", "credential.helper=", "-c", "credential.useHttpPath=false");
  if (proto === "remote" && gh !== undefined) {
    if (!GH_PATH.test(gh)) refused("gh's path");
    out.push("-c", `credential.${remote.credential}.helper=!'${gh}' auth git-credential`);
  }
  return out;
}
/** The fixed git variables of every host and jail git (§4.3). */
const GIT_FIXED: Record<string, string> = {
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false",
  GIT_PROTOCOL_FROM_USER: "0", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_OPTIONAL_LOCKS: "0",
};
/** What gh's credential helper needs that a step with no remote never gets. */
const GH_ONLY = /^(?:GH_|GITHUB_TOKEN$|DBUS_SESSION_BUS_ADDRESS$|XDG_RUNTIME_DIR$)/;
/**
 * A host git's environment (built, never inherited): ghEnv(`from`) (gh is the credential helper) with every GIT_* and
 * XDG_CONFIG_HOME dropped, HOME = `pushHome` (the server's empty folder: no ~/.netrc, review A3), GH_CONFIG_DIR = the
 * config folder the server's gh checks were made for (gh finds it although HOME changed), PATH /usr/bin:/bin, LC_ALL=C,
 * the fixed GIT_* and GIT_ALLOW_PROTOCOL (the step's protocol; "" = none). A step with no remote gets no gh variable,
 * token, D-Bus or runtime folder at all.
 */
export function gitHostEnv(proto: Proto, remote: GitRemote, o: { from: Record<string, string | undefined>; pushHome: string; ghConfigDir: string | undefined }): Record<string, string> {
  const env = ghEnv(o.from);
  for (const k of Object.keys(env)) if (k.startsWith("GIT_") || k === "XDG_CONFIG_HOME" || (proto !== "remote" && GH_ONLY.test(k))) delete env[k];
  delete env.PAGER;
  if (proto === "remote" && o.ghConfigDir) env.GH_CONFIG_DIR = o.ghConfigDir;
  return { ...env, HOME: o.pushHome, PATH: "/usr/bin:/bin", LC_ALL: "C", ...GIT_FIXED, GIT_ALLOW_PROTOCOL: proto === "none" ? "" : proto === "file" ? "file" : remote.protocol };
}
/**
 * A jail step git's environment (its whole environment): PATH, LANG, LC_ALL, HOME = the quarantine repository, the
 * fixed GIT_*, GIT_ALLOW_PROTOCOL, and the mirror's objects as the alternate (the server's value, never a repository's
 * config). No gh, no token, no D-Bus, nothing of the server's environment.
 */
export function gitJailEnv(proto: Proto, q: string, mirror: string): Record<string, string> {
  return { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C", HOME: q, ...GIT_FIXED, GIT_ALLOW_PROTOCOL: proto === "file" ? "file" : "", GIT_ALTERNATE_OBJECT_DIRECTORIES: join(mirror, "objects") };
}

// ---- the binary
/**
 * The git to run, found when the server starts: PIAYN_GIT (an absolute path to an executable file) or `git` on the
 * server's PATH (absolute entries only), resolved with realpath, which must be under /usr/. (Until Stage 6.3f because
 * the jail saw /usr only; kept in D349 because a file under /usr is root's: a git found in a folder of the user's on
 * the PATH, ~/.local/bin say, is one any agent could have put there before the server started, and push runs it with
 * gh's credential helper.) macOS (Stage 10.5e c2, D520, src/platform/git-pin.ts): never PATH's — the Command Line
 * Tools' or Xcode's git in a chain of root's folders (or PIAYN_GIT naming one), never /usr/bin/git (xcrun's shim) or
 * homebrew's. `o`: tests (the OS, a pretend file system for macOS).
 */
export function gitHostPath(from: Record<string, string | undefined> = process.env, o: { os?: Os; fs?: PinFs } = {}): { path: string; real: string } | undefined {
  if ((o.os ?? hostOs()) === "darwin") return darwinGitPin(from.PIAYN_GIT, o.fs ?? nodePinFs);
  let found: string | undefined;
  const over = from.PIAYN_GIT;
  if (over !== undefined && over !== "") {
    try { if (over.startsWith("/") && statSync(over).isFile() && (statSync(over).mode & 0o111)) found = over; } catch {}
  } else {
    const path = absolutePathEntries(from.PATH).join(":");
    const w = path ? Bun.which("git", { PATH: path, cwd: "/" }) : null;
    if (w && w.startsWith("/")) found = w;
  }
  if (!found) return undefined;
  let real: string;
  try { real = realpathSync(found); } catch { return undefined; }
  return real.startsWith("/usr/") && /^\/[A-Za-z0-9._+/-]+$/.test(real) ? { path: found, real } : undefined;
}
/** `git version 2.53.0…` -> whether it is at least GIT_MIN_VERSION. */
export function gitVersionOk(text: string): boolean {
  const m = /^git version (\d+)\.(\d+)/.exec(text.trim());
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > GIT_MIN_VERSION[0] || (a === GIT_MIN_VERSION[0] && b >= GIT_MIN_VERSION[1]);
}

// ---- the server's own folders
/** The mirror's config, as the server writes it after init (compared byte for byte before every host step). */
export const MIRROR_CONFIG = "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = true\n";
const MIRROR_HEAD = /^ref: refs\/heads\/[A-Za-z0-9._-]{1,100}\n$/;
const MIRROR_DIRS = /^(?:refs|refs\/heads|refs\/tags|refs\/piayn|refs\/piayn\/s[0-9]{1,15}|objects|objects\/info|objects\/pack|objects\/[0-9a-f]{2})$/;
// (FETCH_HEAD: what a git before 2.29 writes after the server's own fetch, NEWER; nothing reads it)
const MIRROR_FILES = /^(?:HEAD|FETCH_HEAD|config|description|packed-refs|refs\/piayn\/s[0-9]{1,15}\/(?:remote|base)|objects\/[0-9a-f]{2}\/[0-9a-f]{38}|objects\/pack\/pack-[0-9a-f]{40}\.(?:pack|idx))$/;
const WALK_MAX = 200_000;
/**
 * A mirror as the host finds it (lstat only, links never followed; design §4.4, reviews A1 / B2): `problem` when
 * anything is not on the allowlist (a link anywhere, a file or folder of another name: commit-graph, multi-pack-index,
 * bitmaps, reverse indexes, .keep / .promisor, tmp_*, hooks, info, alternates, shallow, …), not the server's (uid), the
 * config not MIRROR_CONFIG or HEAD not a plain symbolic ref; `size`: its files' bytes.
 */
export function mirrorState(dir: string, uid = process.getuid?.()): { problem?: string; size: number } {
  let size = 0, n = 0;
  const walk = (rel: string): string | undefined => {
    const abs = rel ? join(dir, rel) : dir;
    let st;
    try { st = lstatSync(abs); } catch { return `cannot read ${rel || "."}`; }
    if (++n > WALK_MAX) return "too many files";
    if (uid !== undefined && st.uid !== uid) return `${rel || "."} is not the server's`;
    if (st.isSymbolicLink()) return `${rel || "."} is a link`;
    if (st.isDirectory()) {
      if (rel && !MIRROR_DIRS.test(rel)) return `unexpected folder ${rel}`;
      let names: string[];
      try { names = readdirSync(abs); } catch { return `cannot read ${rel || "."}`; }
      if (rel === "objects/info" && names.length) return "objects/info is not empty";
      for (const name of names) { const p = walk(rel ? `${rel}/${name}` : name); if (p) return p; }
      return undefined;
    }
    if (!st.isFile() || !MIRROR_FILES.test(rel)) return `unexpected file ${rel}`;
    if (st.nlink !== 1) return `${rel} has other links`;
    size += st.size;
    return undefined;
  };
  const problem = walk("");
  if (problem) return { problem, size };
  try {
    if (readFileSync(join(dir, "config"), "latin1") !== MIRROR_CONFIG) return { problem: "config is not the server's", size };
    if (!MIRROR_HEAD.test(readFileSync(join(dir, "HEAD"), "latin1"))) return { problem: "HEAD is not the server's", size };
  } catch { return { problem: "config or HEAD missing", size }; }
  return { size };
}
const PACK_NAME = /^pack-([0-9a-f]{40})\.(pack|idx)$/;
/**
 * A quarantine repository after the bundle fetch (design §4.1): under `objects/` only `info/` (empty) and `pack/` with
 * exactly one `pack-<40 hex>.pack` / `.idx` pair, regular files of the server's with one link each; nothing else (no
 * loose object, .keep, .rev, .bitmap, .promisor, tmp_*, commit-graph, multi-pack-index, link). The rest of the
 * repository (config, refs) is never read. A string says what is wrong. null: `pack/` empty, nothing else either (git
 * fetched nothing: every object of the bundle's branch is in the mirror already, from an earlier preview of the same
 * target that passed, or from that target's GitHub).
 */
export function quarantinePack(q: string, uid = process.getuid?.()): { pack: string; idx: string; name: string; size: number } | string | null {
  const isDir = (p: string) => { try { const s = lstatSync(p); return s.isDirectory() && !s.isSymbolicLink() && (uid === undefined || s.uid === uid); } catch { return false; } };
  if (!isDir(q) || !isDir(join(q, "objects"))) return "not a folder of the server's";
  let top: string[], packs: string[];
  try { top = readdirSync(join(q, "objects")).sort(); } catch { return "objects unreadable"; }
  if (top.some((n) => n !== "info" && n !== "pack")) return "unexpected objects";
  if (top.includes("info") && (!isDir(join(q, "objects", "info")) || readdirSync(join(q, "objects", "info")).length)) return "objects/info is not empty";
  if (!top.includes("pack") || !isDir(join(q, "objects", "pack"))) return "no pack";
  try { packs = readdirSync(join(q, "objects", "pack")).sort(); } catch { return "pack unreadable"; }
  if (!packs.length) return null;
  const m = packs.map((n) => PACK_NAME.exec(n));
  if (packs.length !== 2 || !m[0] || !m[1] || m[0][1] !== m[1][1] || m[0][2] !== "idx" || m[1][2] !== "pack") return "not one pack and its index";
  let size = 0;
  for (const n of packs) {
    let st;
    try { st = lstatSync(join(q, "objects", "pack", n)); } catch { return "pack unreadable"; }
    if (!st.isFile() || st.nlink !== 1 || (uid !== undefined && st.uid !== uid)) return "not a plain file of the server's";
    size += st.size;
  }
  const name = `pack-${m[0][1]}`;
  return { pack: join(q, "objects", "pack", `${name}.pack`), idx: join(q, "objects", "pack", `${name}.idx`), name, size };
}

// ---- the runner
export type GitResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean; large: boolean; stopped: boolean };
export type GitHostOptions = {
  /** $PIAYN_HOME's data folder (data/push, data/run/gh) and run folder (data/run/pgids). */
  dataDir: string;
  runDir: string;
  /** The server's one set of gh checks (src/github.ts createGhChecks, Stage 3.5a): its gh path is the credential helper. */
  checks: GhChecks;
  /** The server's environment (default process.env): the gh variables come from it. */
  env?: Record<string, string | undefined>;
  /** Where pushes go (default GitHub; tests: gitRemote("http://127.0.0.1:<port>/")). */
  remote?: GitRemote;
  /** The git found at start (default gitHostPath(env)); null: none (tests of the missing git). */
  git?: { path: string; real: string } | null;
  /** The OS the limits are set for (default this one's; ulimitPrefix). */
  os?: Os;
  log?: (line: string) => void;
  concurrency?: number;
  /** Tests: shorter time limits per step. */
  timeouts?: Partial<Record<GitStep, number>>;
  /** Tests: what each spawn ran (where, its whole argv, its environment). */
  onSpawn?: (where: Where, argv: readonly string[], env: Record<string, string>) => void;
};
export type GitRun = {
  /** The repository: a mirror or a quarantine repository (init: the folder made). */
  gitDir?: string;
  stdin?: string | Uint8Array;
  signal?: AbortSignal;
  /** catBatch: the stream's consumer (false: stop reading, the git is killed, `stopped` set). */
  consume?: (chunk: Uint8Array) => Promise<boolean | void>;
};
export type GitJailRun = GitRun & { q: string; mirror: string; bundle?: string };
export type GitHost = {
  readonly git: string | undefined;
  readonly execPath: string | undefined;
  readonly remote: GitRemote;
  readonly pushDir: string;
  readonly tmpDir: string;
  readonly homeDir: string;
  /** The checks and the pins (throws PushError); `remote`: a step that runs gh's credential helper. */
  check(remote: boolean): void;
  /** A host step: init (its folder in gitDir), lsRemote, fetchRemote, push, dropRefs. */
  host(step: GitStep, args: readonly string[], o: GitRun): Promise<GitResult>;
  /** A jail step on quarantine repository `q` with mirror `mirror` read-only (fetchBundle: `bundle` read-only too). */
  jail(step: GitStep, args: readonly string[], o: GitJailRun): Promise<GitResult>;
  /** The URL of `o/n` on this host's remote. */
  url(repo: string): string;
};

/** A shared gh check's refusal as push answers it. */
export function pushErrorOf(e: unknown): PushError {
  if (e instanceof PushError) return e;
  if (e instanceof GhError) {
    if (e.kind === "unsafe_config") return refuse(PushError, "gh_unsafe_config", e.message, { status: 409 });
    if (e.kind === "changed") return refuse(PushError, "gh_changed", e.message, { status: 409 });
  }
  return refuse(PushError, "push_failed", "git could not be run (see the server log)", { status: 502 });
}

/** The server's host git for push (it makes one): the git found now, the checks, the allowlist, the limits. */
export function createGitHost(o: GitHostOptions): GitHost {
  const from = o.env ?? process.env;
  const remote = o.remote ?? GITHUB_REMOTE;
  const pushDir = join(o.dataDir, "push"), tmpDir = join(pushDir, "tmp"), homeDir = join(pushDir, "home");
  const ghCwd = join(o.runDir, "gh"), pgids = join(o.runDir, "pgids");
  const found = o.git === undefined ? gitHostPath(from) : o.git ?? undefined;
  // git's helpers folder and version, asked once (no repository, no config: an empty environment, cwd /)
  let execPath: string | undefined, versionOk = false;
  const limits = ulimitPrefix(o.os ?? hostOs());
  if (found && executable(SH)) {
    const env = { PATH: "/usr/bin:/bin", HOME: "/nonexistent", LC_ALL: "C", ...GIT_FIXED };
    const ask = (arg: string) => { try { const r = spawnSync(found.real, [arg], { cwd: "/", env, encoding: "utf8", timeout: 10_000 }); return r.status === 0 ? r.stdout.trim() : ""; } catch { return ""; } };
    versionOk = gitVersionOk(ask("--version"));
    const ep = ask("--exec-path");
    execPath = isAbsolute(ep) && !/[\0\n]/.test(ep) ? ep : undefined;
  }
  const git = found && versionOk && execPath ? found : undefined;
  // git's file, and what its path (a link, maybe) leads to: a link repointed since start is push_git_changed (Stage 3.7x;
  // the host and the jail both run git.real, never the path as found)
  const pinned = fileIdentity(git?.real), pinnedPath = fileIdentity(git?.path);
  const gh = o.checks.path;
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) if (from[k]) registerSecret(from[k], `${k} (gh)`);
  const check = (needsGh: boolean) => {
    if (!git) throw refuse(PushError, "push_git_missing", `git ${GIT_MIN_VERSION.join(".")} or newer of root's is not there for the server (Linux: under /usr; macOS: the Command Line Tools' or Xcode's, not /usr/bin/git's shim)`, { status: 503 });
    try { o.checks.check(); } catch (e) { throw pushErrorOf(e); }
    if (fileIdentity(git.real) !== pinned || fileIdentity(git.path) !== pinnedPath) throw refuse(PushError, "push_git_changed", "refused: git's file changed since the server started; restart the server", { status: 409 });
    if (needsGh && (!gh || !GH_PATH.test(gh))) throw refuse(PushError, "push_gh_missing", "gh is not installed for the server (it signs push in to GitHub)", { status: 503 });
    if (needsGh && !o.checks.configDir) throw refuse(PushError, "push_gh_missing", "gh's config folder is not known to the server", { status: 503 });
  };

  // two at a time (host and jail together)
  const slots = new Semaphore(o.concurrency ?? GIT_HOST_CONCURRENCY);
  const take = (signal?: AbortSignal) => slots.take(signal);
  const give = () => slots.give();

  /**
   * One git (host-launch.ts hostSpawn: sh's ulimit, its own group and group file): its output read (a consumer, or
   * up to the step's cap), killed with its group on time, abort, a cap or a stop, and when it ends (what it left).
   */
  const spawnRead = async (step: GitStep, args: string[], cwd: string, env: Record<string, string>, r: GitRun) => {
    const s = GIT_STEPS[step];
    const stdin = r.stdin === undefined ? "ignore" as const : typeof r.stdin === "string" ? new TextEncoder().encode(r.stdin) : r.stdin;
    const launch = { argv: [git!.real, ...args], env, cwd, pgids, tag: "push", prefix: limits, stdin };
    let h: HostProc;
    try { h = hostSpawn(launch); }
    catch (e: any) { throw refuse(PushError, "push_git_missing", `git could not start: ${errLine(e)}`, { status: 503 }); }
    const p = h.proc;
    let why = "" as "" | "timeout" | "abort" | "large" | "stop"; // (set in a callback: tsc must not narrow it to "")
    const stop = (w: typeof why) => { if (!why) why = w; h.kill(); };
    const timer = setTimeout(() => stop("timeout"), o.timeouts?.[step] ?? s.timeoutMs);
    const onAbort = () => stop("abort");
    if (r.signal?.aborted) onAbort(); else r.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      o.onSpawn?.(s.where, h.argv, env);
      const cut = p.exited.then(() => Bun.sleep(PIPE_GRACE_MS));
      const out = r.consume ? consumeAll(p.stdout as ReadableStream<Uint8Array>, s.max, cut, r.consume, (w) => stop(w)) : drain(p.stdout as ReadableStream<Uint8Array>, s.max, false, cut, () => stop("large")).then((d) => d.text);
      const [stdout, err, code] = await Promise.all([out, drain(p.stderr as ReadableStream<Uint8Array>, STDERR_MAX, true, cut), p.exited]);
      if (why === "abort") throw r.signal?.reason ?? new Error("aborted");
      return { code: why ? null : code, stdout, stderr: err.text, timedOut: why === "timeout", large: why === "large", stopped: why === "stop" };
    } finally {
      clearTimeout(timer);
      r.signal?.removeEventListener("abort", onAbort);
      h.kill(); // (what a finished leader left in its group; nothing once all is gone)
      h.release();
    }
  };

  const host = async (step: GitStep, args: readonly string[], r: GitRun): Promise<GitResult> => {
    const s = GIT_STEPS[step];
    if (!s || s.where !== "host" || !allowedGitHostArgs(step, args, { remote, pushDir })) throw refuse(PushError, "push_failed", "refused: not an allowed git call", { status: 502 });
    if (step !== "init" && !(typeof r.gitDir === "string" && holds(pushDir, r.gitDir) && r.gitDir !== pushDir)) throw refuse(PushError, "push_failed", "refused: not a repository of the server's", { status: 502 });
    if (step === "dropRefs" && !(typeof r.stdin === "string" && DROP_INPUT.test(r.stdin))) throw refuse(PushError, "push_failed", "refused: not an allowed git input", { status: 502 });
    check(s.proto === "remote");
    r.signal?.throwIfAborted();
    await take(r.signal);
    try {
      check(s.proto === "remote"); // again with the slot: gh's config or git's file may have changed while it waited
      ownFolder(ghCwd);
      ownFolder(pushDir); // (before its home: a data/push planted as a link is never followed)
      ownFolder(homeDir);
      const env = gitHostEnv(s.proto, remote, { from, pushHome: homeDir, ghConfigDir: o.checks.configDir });
      const prefix = step === "init" ? [] : gitHostPrefix(r.gitDir!, s.proto, remote, s.proto === "remote" ? gh : undefined);
      const res = await spawnRead(step, [...prefix, ...args], ghCwd, env, r);
      const older = res.code === 129 ? olderGitArgs(step, args) : undefined;
      return older ? await spawnRead(step, [...prefix, ...older], ghCwd, env, r) : res;
    } finally { give(); }
  };

  const jail = async (step: GitStep, args: readonly string[], r: GitJailRun): Promise<GitResult> => {
    const s = GIT_STEPS[step];
    if (!s || s.where !== "jail" || !allowedGitHostArgs(step, args, { remote, pushDir })) throw refuse(PushError, "push_failed", "refused: not an allowed git call", { status: 502 });
    const mine = (p: string | undefined) => typeof p === "string" && holds(pushDir, p) && p !== pushDir && resolve(p) === p;
    if (!mine(r.q) || !mine(r.mirror) || (step === "fetchBundle" ? !mine(r.bundle) || args.at(-2) !== r.bundle : r.bundle !== undefined)) throw refuse(PushError, "push_failed", "refused: not a repository of the server's", { status: 502 });
    check(false);
    r.signal?.throwIfAborted();
    await take(r.signal);
    try {
      check(false);
      // (Stage 6.3f, D349: on the host as a host step is, with the jail's environment, in the quarantine repository,
      // which must be a folder already: init made it; never followed through a link)
      let isDir = false;
      try { const st = lstatSync(r.q); isDir = st.isDirectory() && !st.isSymbolicLink(); } catch {}
      if (!isDir) throw refuse(PushError, "push_failed", "refused: not a repository of the server's", { status: 502 });
      const prefix = gitHostPrefix(r.q, s.proto, remote), env = gitJailEnv(s.proto, r.q, r.mirror);
      const res = await spawnRead(step, [...prefix, ...args], r.q, env, r);
      const older = res.code === 129 ? olderGitArgs(step, args) : undefined;
      return older ? await spawnRead(step, [...prefix, ...older], r.q, env, r) : res;
    } finally { give(); }
  };

  return { git: git?.path, execPath, remote, pushDir, tmpDir, homeDir, check, host, jail, url: (repo) => remoteUrl(remote, repo) };
}

/** A folder of the server's own (made 700; never through a link: refused). */
export function ownFolder(dir: string): void {
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch {}
  let ok = false;
  try { const st = lstatSync(dir); ok = st.isDirectory() && !st.isSymbolicLink(); } catch {}
  if (!ok) throw refuse(PushError, "push_failed", "refused: a push folder is not a folder of the server's", { status: 502 });
  try { chmodSync(dir, 0o700); } catch {}
}
const executable = (p: string) => { try { return statSync(p).isFile() && (statSync(p).mode & 0o111) !== 0; } catch { return false; } };

/** A stream given to a consumer chunk by chunk (it may stop it); at most `max` bytes; `cut` ends the wait. */
async function consumeAll(stream: ReadableStream<Uint8Array>, max: number, cut: Promise<void>, consume: (c: Uint8Array) => Promise<boolean | void>, stop: (why: "large" | "stop") => void): Promise<string> {
  const reader = stream.getReader();
  const ended = cut.then(() => "cut" as const);
  let n = 0, done = false;
  try {
    for (;;) {
      const got = await Promise.race([reader.read(), ended]);
      if (got === "cut") { await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      if (done) continue; // drained (the process is being killed)
      n += got.value.byteLength;
      if (n > max) { done = true; stop("large"); continue; }
      if ((await consume(got.value)) === false) { done = true; stop("stop"); }
    }
  } finally { try { reader.releaseLock(); } catch {} }
  return "";
}
