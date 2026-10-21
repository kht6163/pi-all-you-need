/**
 * GitHub through the host's signed-in `gh` (Stage 3.3j, PR watch; adapted from pi-pocket (MIT) src/server/github.ts):
 * the ONE place where the piayn server runs a host binary (D101; docs/sandbox-security.md §4c). Everything else the agent
 * or a user runs stays in the project's bwrap sandbox.
 *
 * Guards (each one checked by tests/pr-watch.test.ts or tests/pr-watch-http.test.ts):
 * - Read-only argv, built by ONE function (`ghArgs`) from validated values (a repository `owner/name`, a PR number, a
 *   branch only ever as `--head=<branch>`, a login, a job id, an ISO time) and checked again by the runner
 *   (`allowedGhArgs`: the argv must be one `ghArgs` builds). First word `pr`, `api` or `run` only (an unknown first word
 *   could start a gh extension; gh refuses an alias named like a built-in). Nothing that writes: no `--method` / `-X`,
 *   no `-f` / `-F` / `--field` / `--raw-field` / `--input` (gh api turns a field into a POST), no `pr comment / review /
 *   merge / edit / close`, no `run rerun`.
 * - Never in a project or worktree: the cwd is an empty folder of the server's own (`$PIAYN_HOME/data/run/gh`, 700) and
 *   every call names its repository (`--repo` / `repos/<o>/<n>`), so gh has no reason to start git, and a git it starts
 *   anyway reads no repository config the sandboxed agent can write (core.fsmonitor, core.sshCommand, aliases, ...);
 *   GIT_CONFIG_* overrides turn those off besides. The session's remote and branch are read with the sandboxed git.
 * - Environment built, not inherited (`ghEnv`): PATH, HOME, LANG / LC_*, XDG_CONFIG_HOME, XDG_RUNTIME_DIR,
 *   DBUS_SESSION_BUS_ADDRESS (gh keeps its token in the keyring), GH_CONFIG_DIR, GH_TOKEN, GITHUB_TOKEN. Never GH_HOST,
 *   GH_REPO, GH_ENTERPRISE_TOKEN, GH_DEBUG, GH_*PAGER, BROWSER or the server's GIT_*: none can send gh to another host or
 *   repository. github.com only.
 * - No token ever read (no `gh auth token`); GH_TOKEN / GITHUB_TOKEN are registered with the secret masker, and
 *   everything gh prints passes maskAll (its gh[pousr]_ / github_pat_ patterns) before a log, the state, the browser or
 *   the model. Stdout is never logged; stderr only as one masked line.
 * - Limits: 60 s per call (job logs 120 s), then SIGKILL; stdout 4 MiB for JSON (over: refused, never parsed cut), job
 *   logs 8 MiB keeping the end; stderr 64 KiB; two gh processes at a time; GH_CALLS_PER_HOUR calls an hour in all.
 * - Not while a project holds what gh depends on (Stage 3.4z, D117; security review S1): every call is refused, before
 *   the budget and before any spawn, while ANY registered project's folder equals or contains $PIAYN_HOME, gh's config
 *   folder, gh's own folder, $XDG_RUNTIME_DIR or tmux's socket folder (`hostGuard`, computed from the project list at
 *   each call): that project's sandboxed agent could write gh's config (an `http_unix_socket` of its own: the token) or
 *   the server's files, whichever session asks. gh's working folder counts too (a project inside $PIAYN_HOME/data
 *   holding it), and a folder that does not exist yet is compared through its parents' links. The runner takes the
 *   project list, so no caller can leave it out; it checks again once a call has its slot (a call that waited for one
 *   of the two never spawns into a list that changed meanwhile). A host runner of Stage 3.5 (writes, host git) uses the
 *   same hostGuard.
 * - What such a project could have left behind (review of 3.4z): gh's config.yml / hosts.yml must not set
 *   `http_unix_socket` (`ghConfigUnsafe`, read before each spawn: the key, or a YAML escape that could spell it), and
 *   gh's file must be the one the server started with (`fileIdentity`: realpath, device, inode, size, mtime, ctime).
 *   A project that held gh's own folder keeps gh off until the server restarts (its gh cannot be checked).
 * Nothing here imports src/agent.ts or src/server.ts.
 */
import { chmodSync, closeSync, constants as fsc, fstatSync, lstatSync, mkdirSync, openSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { maskAll, registerSecret } from "./mask.ts";

/** Calls to gh an hour, in all (about 12% of GitHub's 5000/h REST quota; a look that finds none left waits). */
export const GH_CALLS_PER_HOUR = 600;
/** gh processes at a time. */
export const GH_CONCURRENCY = 2;
export const GH_TIMEOUT_MS = 60_000;
export const GH_LOG_TIMEOUT_MS = 120_000;
export const GH_JSON_MAX = 4 * 1024 * 1024;
export const GH_LOG_MAX = 8 * 1024 * 1024;
const STDERR_MAX = 64 * 1024;

/**
 * Why a call to gh failed: missing (no gh), signed_out, rate_limited, not_found, budget (our hourly budget),
 * unsafe_project (hostGuard: `params.project` is the project's name), unsafe_config (gh's config sets
 * http_unix_socket), changed (gh's file is not the one the server started with), failed.
 */
export type GhErrorKind = "missing" | "signed_out" | "rate_limited" | "not_found" | "budget" | "unsafe_project" | "unsafe_config" | "changed" | "failed";
export class GhError extends Error {
  constructor(readonly kind: GhErrorKind, message: string, readonly params?: { project: string; what: string }) { super(message); }
}
/** Runs gh with an argv `ghArgs` built; resolves to its stdout (RAW: mask before showing), rejects with a GhError. */
export type Gh = (args: readonly string[], signal?: AbortSignal) => Promise<string>;

// ---- names (github.com only)
/** A repository owner or name: what GitHub allows, never `.` / `..`, never a leading `-`. */
const SEGMENT = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/;
/** A login that may go into an API path (a bot's `name[bot]` never does: no `[`, `/`, `.`, `?`). */
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
/**
 * A branch as git allows it and as it may go into `--head=`: one line, no quote, no leading `-` / `/` / `.`, none of
 * `..`, `@{`, `//`, `/.`, no trailing `/` / `.` / `.lock`, and none of `\ ~ ^ : ? * [` (pi-pocket's BRANCH). Test the
 * length (at most 255) first: isBranch does.
 */
const BRANCH = /^(?![-/.])(?!.*(?:\.\.|@\{|\/\/|\/\.))(?!.*(?:[/.]|\.lock)$)(?!@$)[^\s\p{Cc}\p{Cf}\\~^:?*[\]"'`\u201c\u201d\u2018\u2019]{1,255}$/u;
export const isBranch = (b: unknown): b is string => typeof b === "string" && b.length > 0 && b.length <= 255 && BRANCH.test(b);
/** A PR number gh and GitHub take. */
export const isPrNumber = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= 999_999_999;
/** `owner/name` with both parts good. */
export const isRepo = (r: unknown): r is string => {
  if (typeof r !== "string" || r.length > 201) return false;
  const p = r.split("/");
  return p.length === 2 && p.every((s) => SEGMENT.test(s) && s !== "." && s !== "..");
};
/** `owner/name` from its parts (a `.git` suffix dropped); undefined when they will not do. */
function joined(owner: string, name: string): string | undefined {
  const r = `${owner}/${name.replace(/\.git$/, "")}`;
  return isRepo(r) ? r : undefined;
}

/**
 * A github.com repository as git remotes and people write it: `https://[user[:token]@]github.com/o/n(.git)` (or any page in it),
 * `git@github.com:o/n.git`, `ssh://git@github.com/o/n.git`. Another host, or anything else: undefined.
 */
export function parseRepo(text: string): string | undefined {
  if (typeof text !== "string" || text.length > 500) return undefined;
  const v = text.trim().replace(/\/+$/, "");
  // (userinfo allowed and dropped: https://x-access-token:<token>@github.com/o/n.git)
  let m = /^https:\/\/(?:[^@/\s]+@)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/i.exec(v);
  if (m) return joined(m[1]!, m[2]!);
  m = /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+)\/([^/\s]+)$/i.exec(v);
  if (m) return joined(m[1]!, m[2]!);
  return undefined;
}

/**
 * A pull request as people name it: `12`, `#12` (in the session's repository), `o/n#12`, or its address
 * (`https://github.com/o/n/pull/12`, anything after the number allowed). Undefined for anything else.
 */
export function parsePr(text: string): { repo?: string; number: number } | undefined {
  if (typeof text !== "string" || text.length > 300) return undefined;
  const v = text.trim();
  let m = /^#?(\d{1,9})$/.exec(v);
  if (m) return isPrNumber(Number(m[1])) ? { number: Number(m[1]) } : undefined;
  m = /^https:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d{1,9})(?:[/?#]\S*)?$/i.exec(v);
  if (!m) m = /^([^/\s#]+)\/([^/\s#]+)#(\d{1,9})$/.exec(v);
  if (!m) return undefined;
  const repo = joined(m[1]!, m[2]!), n = Number(m[3]);
  return repo && isPrNumber(n) ? { repo, number: n } : undefined;
}

/** Whether two repository names are the same repository (GitHub's names ignore case). */
export const sameRepo = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** A PR's web address. */
export const prUrl = (repo: string, n: number): string => `https://github.com/${repo}/pull/${n}`;

// ---- the allowlist
/** What `pr view` asks for (gh 2.101's field names). */
export const PR_FIELDS = "number,url,title,author,state,headRefName,headRefOid,baseRefName,isCrossRepository,headRepository,headRepositoryOwner,mergeable,statusCheckRollup,comments,reviews";
const PR_LIST_FIELDS = "number,url,headRepositoryOwner";
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const JOB = /^\d{1,20}$/;
const bad = (what: string): never => { throw new GhError("failed", `refused: ${what}`); };
const repoOk = (r: string) => (isRepo(r) ? r : bad("not a repository"));
const numberOk = (n: number) => (isPrNumber(n) ? String(n) : bad("not a pull request number"));

/**
 * Every argv piayn ever gives gh (read-only; values validated, refused rather than escaped). The runner refuses any
 * other (allowedGhArgs).
 */
export const ghArgs = {
  /** The repository as gh's account sees it: full_name, private, permissions, default_branch. */
  repo: (r: string): string[] => ["api", `repos/${repoOk(r)}`],
  /** Who gh is signed in as. */
  viewer: (): string[] => ["api", "user", "--jq", ".login"],
  /** The open PRs whose head branch is `b` (the `--head=` form: a branch can never be read as an option). */
  prByBranch: (r: string, b: string): string[] => ["pr", "list", "--repo", repoOk(r), `--head=${isBranch(b) ? b : bad("not a branch")}`, "--state", "open", "--json", PR_LIST_FIELDS, "--limit", "5"],
  /** One PR: its state, head, checks, comments and reviews. */
  prView: (r: string, n: number): string[] => ["pr", "view", numberOk(n), "--repo", repoOk(r), "--json", PR_FIELDS],
  /** The PR's comments on lines since `since`, newest first (past 100, the oldest page would hide every new one). */
  lineComments: (r: string, n: number, since: string): string[] => ["api", `repos/${repoOk(r)}/pulls/${numberOk(n)}/comments?per_page=100&sort=created&direction=desc&since=${encodeURIComponent(ISO.test(since) ? since : bad("not a time"))}`],
  /** Whether `login` can write to `r` (GitHub tells only an account that can push there). */
  permission: (r: string, login: string): string[] => ["api", `repos/${repoOk(r)}/collaborators/${LOGIN.test(login) ? login : bad("not a login")}/permission`],
  /** The failed steps' log of one GitHub Actions job. */
  jobLog: (r: string, job: string): string[] => ["run", "view", "--job", JOB.test(job) ? job : bad("not a job id"), "--log-failed", "--repo", repoOk(r)],
};

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const tryBuild = (f: () => string[]): string[] | undefined => { try { return f(); } catch { return undefined; } };
/** Whether `args` is exactly an argv `ghArgs` builds (the runner's own check; nothing else ever runs). */
export function allowedGhArgs(args: readonly string[]): boolean {
  if (!Array.isArray(args) || args.length < 2 || args.length > 12 || args.some((a) => typeof a !== "string" || a.length > 600 || a.includes("\0"))) return false;
  const [a0, a1] = args;
  let built: string[] | undefined;
  if (a0 === "api") {
    if (args.length === 4) built = ghArgs.viewer();
    else if (args.length === 2) {
      let m = /^repos\/([^/]+\/[^/]+)$/.exec(a1!);
      if (m) built = tryBuild(() => ghArgs.repo(m![1]!));
      else if ((m = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d{1,9})\/comments\?per_page=100&sort=created&direction=desc&since=([^&]+)$/.exec(a1!))) {
        let since = "";
        try { since = decodeURIComponent(m[3]!); } catch { return false; }
        built = tryBuild(() => ghArgs.lineComments(m![1]!, Number(m![2]), since));
      } else if ((m = /^repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(a1!))) built = tryBuild(() => ghArgs.permission(m![1]!, m![2]!));
    }
  } else if (a0 === "pr" && a1 === "list" && args.length === 11 && args[4]!.startsWith("--head=")) {
    built = tryBuild(() => ghArgs.prByBranch(args[3]!, args[4]!.slice("--head=".length)));
  } else if (a0 === "pr" && a1 === "view" && args.length === 7 && /^\d{1,9}$/.test(args[2]!)) {
    built = tryBuild(() => ghArgs.prView(args[4]!, Number(args[2])));
  } else if (a0 === "run" && a1 === "view" && args.length === 7) {
    built = tryBuild(() => ghArgs.jobLog(args[6]!, args[3]!));
  }
  return !!built && same(built, args);
}

// ---- the process
/** The variables gh may get from the server's environment (everything else is left out). */
const PASSED = ["PATH", "HOME", "LANG", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "GH_CONFIG_DIR", "GH_TOKEN", "GITHUB_TOKEN"];
/** gh's environment: the allowed variables of `from`, then fixed settings (no prompt, no pager, no colour, no update check, git defused). */
export function ghEnv(from: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) if (v !== undefined && (PASSED.includes(k) || /^LC_[A-Z_]+$/.test(k))) env[k] = v;
  Object.assign(env, {
    GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1", GH_SPINNER_DISABLED: "1",
    GH_PAGER: "cat", PAGER: "cat", NO_COLOR: "1", CLICOLOR: "0", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath",
    GIT_CONFIG_VALUE_1: "/dev/null", GIT_CONFIG_KEY_2: "core.sshCommand", GIT_CONFIG_VALUE_2: "/bin/false",
    // a git gh might start finds no repository at all (not one above the server's own folder, say a project at $HOME)
    GIT_DIR: "/nonexistent/piayn-gh.git", GIT_CEILING_DIRECTORIES: "/",
  });
  return env;
}

/**
 * The gh to run, found once when the server starts: PIAYN_GH (an absolute path to an executable file: the owner's
 * override, and the tests' fake; resolved with realpath, Stage 3.4z) or `gh` on the server's PATH (as found: a snap's
 * gh is a link that must keep its name; hostGuard checks the link's folder and its target's). Undefined: none (PR watch
 * answers prw_gh_missing).
 */
export function ghPath(from: Record<string, string | undefined> = process.env): string | undefined {
  const over = from.PIAYN_GH;
  if (over !== undefined && over !== "") {
    try { if (over.startsWith("/") && statSync(over).isFile() && (statSync(over).mode & 0o111)) return realpathSync(over); } catch {}
    return undefined;
  }
  // only absolute PATH entries: a relative one ("", ".", "bin") would be looked up from the server's cwd, which may be a
  // project folder the agent writes
  const path = (from.PATH ?? "").split(":").filter((d) => d.startsWith("/")).join(":");
  const found = path ? Bun.which("gh", { PATH: path, cwd: "/" }) : null;
  return found && found.startsWith("/") ? found : undefined;
}

// ---- the unsafe-project guard (Stage 3.4z, D117; security review S1)
/** A registered project as the guard sees it (src/projects.ts Project: its folder and its name). */
export type GuardedProject = { readonly path: string; readonly name: string };
/** A folder a host process of the server depends on, and what it is (for the log and the note: never shown as a path). */
export type HostPath = { path: string; what: string };
/** Which project made hostGuard refuse (its name: the one the user gave, else its folder's last part) and why. */
export type UnsafeProject = { project: string; what: string };
export type HostPathOptions = {
  /** $PIAYN_HOME (the server's data: projects.json, the sandbox's runtime folder, gh's cwd, Stage 3.5's mirrors). */
  home: string;
  /** The environments to read the folders from (gh's own and the server's: every folder named in any of them counts). */
  envs: readonly Record<string, string | undefined>[];
  /** The host binaries (gh; Stage 3.5: the host git): each one's folder, and its target's when it is a link. */
  binaries: readonly (string | undefined)[];
  /** The server's uid (tmux's socket folder /tmp/tmux-<uid>). */
  uid?: number;
  /** More folders of the server's own (gh's working folder; Stage 3.5's mirrors). */
  extra?: readonly HostPath[];
};

/**
 * A folder as the guard compares it: its realpath, links followed; a path that does not exist (yet) through its
 * deepest existing parent's realpath, the rest put back (a linked ~/.config whose gh folder is still to be made), a
 * dangling link through its target. Over PATH_MAX, or past 64 steps: the absolute path as written.
 */
const realOr = (p: string, steps = 0): string => {
  const a = resolve(p);
  try { return realpathSync(a); } catch {}
  if (a.length > 4096 || steps > 64) return a;
  try { return realOr(resolve(dirname(a), readlinkSync(a)), steps + 1); } catch {}
  const up = dirname(a);
  return up === a ? a : join(realOr(up, steps + 1), basename(a));
};
const abs = (v: string | undefined): string | undefined => (typeof v === "string" && v !== "" && isAbsolute(v) && !v.includes("\0") ? v : undefined);
/** Whether folder `outer` is `inner` or holds it (whole path segments: /tmp/tmux-1000x does not hold /tmp/tmux-1000). */
export const holds = (outer: string, inner: string): boolean => outer === inner || inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);

/**
 * The folders a project must not hold while the server runs gh (and, from Stage 3.5, a host git): $PIAYN_HOME; gh's
 * config folder ($GH_CONFIG_DIR, else $XDG_CONFIG_HOME/gh, else $HOME/.config/gh: hosts.yml, config.yml with its
 * http_unix_socket); gh's folder (and its target's when gh is a link: a gh the agent can replace); $XDG_RUNTIME_DIR and
 * the D-Bus socket's folder (the keyring that holds gh's token); tmux's socket folder (/tmp/tmux-<uid>, $TMUX_TMPDIR's,
 * the running tmux's: the `piayn` session). Each one as written and as its realpath.
 */
export function sensitiveHostPaths(o: HostPathOptions): HostPath[] {
  const out: HostPath[] = [];
  const add = (p: string | undefined, what: string) => {
    if (!p) return;
    for (const v of new Set([resolve(p), realOr(p)])) if (!out.some((x) => x.path === v)) out.push({ path: v, what });
  };
  add(abs(o.home), "PIAYN_HOME");
  for (const e of o.envs) {
    add(ghConfigDir(e), "gh's config folder");
    add(abs(e.XDG_RUNTIME_DIR), "XDG_RUNTIME_DIR");
    const bus = /(?:^|[,;:])path=([^,;]+)/.exec(e.DBUS_SESSION_BUS_ADDRESS ?? "")?.[1];
    add(abs(bus) && dirname(bus!), "the D-Bus socket's folder");
    if (o.uid !== undefined) add(join(abs(e.TMUX_TMPDIR) ?? "/tmp", `tmux-${o.uid}`), "tmux's socket folder");
    const tmux = abs((e.TMUX ?? "").split(",")[0]);
    add(tmux && dirname(tmux), "tmux's socket folder");
  }
  if (o.uid !== undefined) add(`/tmp/tmux-${o.uid}`, "tmux's socket folder");
  for (const x of o.extra ?? []) add(abs(x.path), x.what);
  for (const b of o.binaries) {
    if (!abs(b)) continue;
    add(dirname(b!), "gh's folder");
    add(dirname(realOr(b!)), "gh's folder");
  }
  return out;
}

/** A project's name for the log and the refusal: the one it was given, else its folder's last part (never the path). */
const nameOf = (p: GuardedProject): string => maskAll(String(p.name || basename(p.path) || "/")).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, 80) || "?";

/** The first project whose folder (as written, or its realpath) equals or holds one of `sensitive`; undefined: none. */
export function unsafeProject(projects: readonly GuardedProject[], sensitive: readonly HostPath[]): UnsafeProject | undefined {
  for (const p of projects) {
    if (typeof p?.path !== "string" || !isAbsolute(p.path)) continue;
    const folders = new Set([resolve(p.path), realOr(p.path)]);
    for (const s of sensitive) for (const f of folders) if (holds(f, s.path)) return { project: nameOf(p), what: s.what };
  }
  return undefined;
}

export type HostGuardOptions = Omit<HostPathOptions, "binaries"> & {
  /** The registered projects, read at each call (src/projects.ts ProjectStore.list). */
  projects: () => readonly GuardedProject[];
  binaries: () => readonly (string | undefined)[];
};
/**
 * The server-wide guard for every host process the server runs for GitHub (Stage 3.4z): a function that answers which
 * project makes it unsafe now (undefined: none), computed from the project list and the folders at each call (a few
 * realpath calls: no cache to go stale when a project is added or a link changes).
 */
export function hostGuard(o: HostGuardOptions): () => UnsafeProject | undefined {
  return () => unsafeProject(o.projects(), sensitiveHostPaths({ home: o.home, envs: o.envs, binaries: o.binaries(), uid: o.uid, extra: o.extra }));
}
/** The refusal hostGuard's answer becomes (kind unsafe_project; the name in its params, never a path). */
export const unsafeError = (u: UnsafeProject): GhError =>
  new GhError("unsafe_project", `refused: project "${u.project}" holds ${u.what}; gh is not run while it is a project`, { project: u.project, what: u.what });

/** gh's config folder as gh finds it in its environment: GH_CONFIG_DIR, else $XDG_CONFIG_HOME/gh, else ~/.config/gh. */
export function ghConfigDir(env: Record<string, string | undefined>): string | undefined {
  return abs(env.GH_CONFIG_DIR) ?? (abs(env.XDG_CONFIG_HOME) ? join(env.XDG_CONFIG_HOME!, "gh") : abs(env.HOME) ? join(env.HOME!, ".config", "gh") : undefined);
}
/** The most of gh's config.yml / hosts.yml read (a bigger one is refused). */
const CONFIG_MAX = 256 * 1024;
/**
 * Whether gh's config (config.yml, hosts.yml in `dir`) could send gh's requests to a socket: "config.yml" /
 * "hosts.yml" (which file), undefined when neither does. Refused: `unix_socket` anywhere (any case, any indent, a
 * comment too), a backslash (a YAML escape could spell the key), a NUL or a UTF-16 byte order mark, a file that is not a
 * regular one or is over CONFIG_MAX, one that cannot be read; a missing file is fine. Never logged or shown (hosts.yml
 * may hold the token).
 */
export function ghConfigUnsafe(dir: string | undefined): string | undefined {
  if (!dir) return undefined;
  for (const name of ["config.yml", "hosts.yml"]) {
    let fd: number;
    try { fd = openSync(join(dir, name), fsc.O_RDONLY | fsc.O_NONBLOCK); } // (a FIFO planted there never blocks the server)
    catch (e: any) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") continue; return name; }
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > CONFIG_MAX) return name;
      const buf = Buffer.alloc(CONFIG_MAX + 1);
      let n = 0;
      for (let got = 0; n <= CONFIG_MAX && (got = readSync(fd, buf, n, CONFIG_MAX + 1 - n, null)) > 0;) n += got;
      if (n > CONFIG_MAX) return name;
      const b = buf.subarray(0, n);
      if (b.includes(0) || (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xff && b[1] === 0xfe)) return name;
      const text = b.toString("latin1");
      if (/unix_socket/i.test(text) || text.includes("\\")) return name;
    } catch { return name; } finally { try { closeSync(fd); } catch {} }
  }
  return undefined;
}
/** A file as the runner pins it when it starts (its realpath, device, inode, size, mtime, ctime); undefined: none there. */
export function fileIdentity(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try { const r = realpathSync(path), s = statSync(r); return [r, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join("\0"); } catch { return undefined; }
}

/** One line of what gh said on stderr: masked, at most 300 characters. */
const said = (stderr: string): string => maskAll(stderr.trim().split("\n").filter((l) => l.trim()).at(-1) ?? "").replace(/\s+/g, " ").slice(0, 300);
/** What kind of failure gh's words say. */
export function ghErrorKind(text: string): GhErrorKind {
  if (/gh auth login|HTTP 401|authentication required|not logged in/i.test(text)) return "signed_out";
  if (/rate limit|HTTP 429|secondary rate/i.test(text)) return "rate_limited";
  if (/HTTP 404|not found|Could not resolve to a/i.test(text)) return "not_found";
  return "failed";
}

/**
 * A pipe read to its end: at most `max` bytes (keepTail: the last `max`, the rest drained), whether more came. `cut`
 * settles: the reading stops there (a process that left a child holding the pipe open does not keep it waiting).
 */
async function drain(stream: ReadableStream<Uint8Array>, max: number, keepTail: boolean, cut: Promise<void>, over?: () => void): Promise<{ text: string; more: boolean }> {
  const chunks: Uint8Array[] = [];
  let n = 0, more = false;
  const reader = stream.getReader();
  const stop = cut.then(() => "cut" as const);
  try {
    for (;;) {
      const got = await Promise.race([reader.read(), stop]);
      if (got === "cut") { await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      if (more && !keepTail) continue; // drained (the process is being killed)
      chunks.push(got.value);
      n += got.value.byteLength;
      while (n > max) {
        more = true;
        if (!keepTail) { over?.(); break; }
        const first = chunks[0]!, drop = n - max;
        if (first.byteLength <= drop) { chunks.shift(); n -= first.byteLength; } else { chunks[0] = first.subarray(drop); n -= drop; }
      }
    }
  } finally { try { reader.releaseLock(); } catch {} }
  return { text: new TextDecoder().decode(Buffer.concat(chunks)), more };
}
/** How long the pipes may stay open after gh exited (or was killed). */
const PIPE_GRACE_MS = 1000;

export type GhRunnerOptions = {
  /** The gh to run (ghPath()); undefined: every call fails "missing". */
  path: string | undefined;
  /** The empty folder gh runs in ($PIAYN_HOME/data/run/gh): made 700 when needed. */
  cwd: string;
  /** $PIAYN_HOME and the registered projects (read at each call): the unsafe-project guard (hostGuard, Stage 3.4z). */
  home: string;
  projects: () => readonly GuardedProject[];
  /** The server's environment for the guard's folders (default process.env; gh's own env is read too). */
  hostEnv?: Record<string, string | undefined>;
  uid?: number;
  env?: Record<string, string>;
  log?: (line: string) => void;
  perHour?: number;
  concurrency?: number;
  now?: () => number;
};

/** The runner (the server makes one at start): the allowlist check, the budget, two at a time, the limits. */
export function createGhRunner(o: GhRunnerOptions): Gh {
  const env = o.env ?? ghEnv();
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) if (env[k]) registerSecret(env[k], `${k} (gh)`);
  const unsafe = hostGuard({ home: o.home, projects: o.projects, envs: [env, o.hostEnv ?? process.env], binaries: () => [o.path], uid: o.uid ?? process.getuid?.(),
    extra: [{ path: o.cwd, what: "gh's working folder" }] });
  /** gh's file as the server started with it (a gh replaced since is never run: restart the server after checking it). */
  const pinned = fileIdentity(o.path);
  /** A project that held gh's own folder: gh stays off until the server restarts (that gh cannot be checked). */
  let heldGh: UnsafeProject | undefined;
  /** What refused last ("" once a call passes): logged once each, the project by name only, never a path or the config. */
  let refusedFor = "";
  const refuse = (key: string, line: string, e: GhError): never => {
    if (refusedFor !== key) { refusedFor = key; o.log?.(line); }
    throw e;
  };
  /** Everything that keeps gh from running now: before the budget, and again once the call has its slot. */
  const check = () => {
    const u = heldGh ?? unsafe();
    if (u) {
      if (u.what === "gh's folder") heldGh = u;
      refuse(`project:${u.project}`, `gh: not run while project "${u.project}" holds ${u.what} (remove that project, then check gh's config.yml, hosts.yml and the gh binary${u.what === "gh's folder" ? "; gh stays off until the server restarts" : ""})`, unsafeError(u));
    }
    if (o.path && fileIdentity(o.path) !== pinned) refuse("changed", "gh: not run: gh's file changed since the server started (check it, then restart the server)", new GhError("changed", "refused: gh's file changed since the server started; restart the server"));
    const bad = ghConfigUnsafe(ghConfigDir(env));
    if (bad) refuse(`config:${bad}`, `gh: not run: gh's ${bad} sets http_unix_socket (or cannot be checked): remove that line`, new GhError("unsafe_config", `refused: gh's ${bad} sets http_unix_socket (or cannot be checked)`));
    if (refusedFor) { refusedFor = ""; o.log?.("gh: runs again (no project holds what gh depends on; gh's config and file checked)"); }
  };
  const perHour = o.perHour ?? GH_CALLS_PER_HOUR, limit = o.concurrency ?? GH_CONCURRENCY, now = o.now ?? Date.now;
  const calls: number[] = [];
  let running = 0;
  const waiting: (() => void)[] = [];
  let told = false;
  const take = async (signal?: AbortSignal) => {
    while (running >= limit) {
      await new Promise<void>((resolve, reject) => {
        const go = () => { signal?.removeEventListener("abort", stop); resolve(); };
        const stop = () => { const i = waiting.indexOf(go); if (i >= 0) waiting.splice(i, 1); reject(signal!.reason); };
        waiting.push(go);
        signal?.addEventListener("abort", stop, { once: true });
      });
    }
    running++;
  };
  const give = () => { running--; waiting.shift()?.(); };
  return async (args, signal) => {
    if (!allowedGhArgs(args)) throw new GhError("failed", "refused: not an allowed gh call");
    // before the budget and any spawn: no gh while a project holds what it depends on (Stage 3.4z)
    check();
    if (!o.path) throw new GhError("missing", "gh is not installed for the server (or PIAYN_GH is not an executable file)");
    signal?.throwIfAborted();
    const t = now();
    while (calls.length && t - calls[0]! >= 3_600_000) calls.shift();
    if (calls.length >= perHour) throw new GhError("budget", `waiting: at most ${perHour} gh calls an hour`);
    calls.push(t);
    await take(signal);
    try {
      // again now that it has its slot: the project list (or gh's config) may have changed while it waited; a refusal
      // gives this call's budget back
      try { check(); } catch (e) { const i = calls.indexOf(t); if (i >= 0) calls.splice(i, 1); throw e; }
      if (!told) { told = true; o.log?.(`gh: ${o.path}`); }
      try { mkdirSync(o.cwd, { recursive: true, mode: 0o700 }); } catch {}
      // never through a link (a chmod or a cwd that follows one into somebody's folder)
      let own = false;
      try { own = lstatSync(o.cwd).isDirectory(); } catch {}
      if (!own) throw new GhError("failed", "refused: gh's working folder is not a folder of the server's own");
      try { chmodSync(o.cwd, 0o700); } catch {}
      const isLog = args[0] === "run";
      let p: ReturnType<typeof Bun.spawn>;
      try { p = Bun.spawn([o.path, ...args], { cwd: o.cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" }); }
      catch (e: any) { throw new GhError(e?.code === "ENOENT" ? "missing" : "failed", e?.code === "ENOENT" ? "gh is not installed for the server" : `gh could not start: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`); }
      let killed: "" | "timeout" | "abort" | "large" = "";
      const kill = (why: typeof killed) => { if (!killed) killed = why; try { p.kill("SIGKILL"); } catch {} };
      const timer = setTimeout(() => kill("timeout"), isLog ? GH_LOG_TIMEOUT_MS : GH_TIMEOUT_MS);
      const onAbort = () => kill("abort");
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const cut = p.exited.then(() => Bun.sleep(PIPE_GRACE_MS));
        const [out, err, code] = await Promise.all([
          drain(p.stdout as ReadableStream<Uint8Array>, isLog ? GH_LOG_MAX : GH_JSON_MAX, isLog, cut, () => kill("large")),
          drain(p.stderr as ReadableStream<Uint8Array>, STDERR_MAX, true, cut),
          p.exited,
        ]);
        if (killed === "abort") throw signal?.reason ?? new Error("aborted");
        if (killed === "timeout") throw new GhError("failed", "gh took too long");
        if (killed === "large") throw new GhError("failed", "gh's answer was too large");
        if (code !== 0) {
          const why = said(err.text) || `gh exited ${code}`;
          throw new GhError(ghErrorKind(why), why);
        }
        return out.text;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    } finally { give(); }
  };
}
