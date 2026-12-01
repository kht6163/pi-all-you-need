/**
 * GitHub through the host's signed-in `gh` (Stage 3.3j, PR watch; adapted from pi-pocket (MIT) src/server/github.ts):
 * the ONE place where the piayn server runs a host binary (D101; docs/sandbox-security.md §4c). Everything else the agent
 * or a user runs stays in the project's bwrap sandbox.
 *
 * Guards (each one checked by tests/pr-watch.test.ts or tests/pr-watch-http.test.ts):
 * - Read-only argv, built by ONE function (`ghArgs`) from validated values (a repository `owner/name`, a PR number, a
 *   branch only ever as `--head=<branch>`, a login, a job id, an ISO time) and checked again by the runner
 *   (`allowedGhArgs`: the argv must be one `ghArgs` builds). First word `pr`, `api` or `run` only, and `config` only as
 *   `config get -h <host> user` (the gate's local read, Stage 3.4j) (an unknown first word could start a gh extension;
 *   gh refuses an alias named like a built-in). Nothing that writes: no `--method` / `-X`,
 *   no `-f` / `-F` / `--field` / `--raw-field` / `--input` (gh api turns a field into a POST), no `pr comment / review /
 *   merge / edit / close`, no `run rerun`. (The one write argv is src/github-write.ts's, with its own allowlist and
 *   runner: neither allowlist takes the other's argv, Stage 3.5a.)
 * - Never in a project or worktree: the cwd is an empty folder of the server's own (`$PIAYN_HOME/data/run/gh`, 700) and
 *   every call names its repository (`--repo` / `repos/<o>/<n>`), so gh has no reason to start git, and a git it starts
 *   anyway reads no repository config the sandboxed agent can write (core.fsmonitor, core.sshCommand, aliases, ...);
 *   GIT_CONFIG_* overrides turn those off besides. The session's remote and branch are read with the sandboxed git.
 * - Environment built, not inherited (`ghEnv`): PATH, HOME, LANG / LC_*, XDG_CONFIG_HOME, XDG_RUNTIME_DIR,
 *   DBUS_SESSION_BUS_ADDRESS (gh keeps its token in the keyring), GH_CONFIG_DIR, GH_TOKEN, GITHUB_TOKEN. Never GH_HOST,
 *   GH_REPO, GH_ENTERPRISE_TOKEN, GITHUB_ENTERPRISE_TOKEN, GH_DEBUG, GH_*PAGER, BROWSER or the server's GIT_*: none can
 *   send gh to another host or repository; every argv names its repository itself, and its host when it is not
 *   github.com (GH_HOST is set to github.com, never taken from the server: gh's default host is always github.com).
 * - Hosts (Stage 3.4j, D107): github.com, and a GitHub Enterprise host only when gh has a stored login for it (the
 *   runner's gate: `gh config get -h H user`, a local read, cached; no login: GhError "host", nothing spawned for the
 *   call, no budget used). A host is a lowercase DNS name (`isHost`: no port, no IP, no userinfo, never a
 *   `*.github.com` name); an Enterprise host's calls and the gate run WITHOUT GH_TOKEN / GITHUB_TOKEN (gh would send those
 *   to github.com and *.ghe.com only, never to an Enterprise server: there gh uses its stored login for that host).
 * - No token read by these runners (no `gh auth token` in the read or write allowlist); GH_TOKEN / GITHUB_TOKEN are
 *   registered with the secret masker, and everything gh prints passes maskAll (its gh[pousr]_ / github_pat_ patterns)
 *   before a log, the state, the browser or the model. Stdout is never logged; stderr only as one masked line. (Stage
 *   6.4u, D352) The one read of gh's stored token is createGhTokenReader's, for the masking only: its own argv
 *   (ghTokenArgs, which neither allowlist takes), the server's checks, its answer registered and never returned to
 *   anything but src/host-keys.ts.
 * - Limits: 60 s per call (job logs 120 s), then SIGKILL; stdout 4 MiB for JSON (over: refused, never parsed cut), job
 *   logs 8 MiB keeping the end; stderr 64 KiB; two gh processes at a time; GH_CALLS_PER_HOUR calls an hour in all.
 * - Not while a project holds what gh depends on (Stage 3.4z, D117; security review S1): every call is refused, before
 *   the budget and before any spawn, while ANY registered project's folder equals or contains $PIAYN_HOME, gh's config
 *   folder, gh's own folder, $XDG_RUNTIME_DIR or tmux's socket folder (`hostGuard`, computed from the project list at
 *   each call): that project's sandboxed agent could write gh's config (an `http_unix_socket` of its own: the token) or
 *   the server's files, whichever session asks. gh's working folder counts too (a project inside $PIAYN_HOME/data
 *   holding it), and a folder that does not exist yet is compared through its parents' links. The runner takes the
 *   project list, so no caller can leave it out; it checks again once a call has its slot (a call that waited for one
 *   of the two never spawns into a list that changed meanwhile). The checks are one instance the server makes once
 *   (createGhChecks, Stage 3.5a, D115) and gives to every host runner: this read runner, the write runner
 *   (src/github-write.ts: ONE write argv, a PR comment the owner approved) and Stage 3.5's host git, so a latch is the
 *   server's.
 * - What such a project could have left behind (review of 3.4z): gh's config.yml / hosts.yml must not set
 *   `http_unix_socket` (`ghConfigUnsafe`, read before each spawn: the key, or a YAML escape that could spell it), and
 *   gh's file must be the one the server started with (`fileIdentity`: realpath, device, inode, size, mtime, ctime).
 *   A project that held gh's own folder keeps gh off until the server restarts (its gh cannot be checked).
 * Nothing here imports src/agent.ts or src/server.ts.
 */
import { chmodSync, closeSync, constants as fsc, fstatSync, lstatSync, mkdirSync, openSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { errLine, maskClip, registerSecret } from "./mask.ts";
import { Semaphore } from "./semaphore.ts";
import { PIPE_GRACE_MS } from "./stream-read.ts";
import { RollingWindow } from "./rate.ts";

/** Calls to gh an hour, in all (about 12% of GitHub's 5000/h REST quota; a look that finds none left waits). */
export const GH_CALLS_PER_HOUR = 600;
/** gh processes at a time. */
export const GH_CONCURRENCY = 2;
export const GH_TIMEOUT_MS = 60_000;
export const GH_LOG_TIMEOUT_MS = 120_000;
export const GH_JSON_MAX = 4 * 1024 * 1024;
export const GH_LOG_MAX = 8 * 1024 * 1024;
/** The most of gh's stderr kept (its end). Exported for the write runner (src/github-write.ts, Stage 3.5a). */
export const STDERR_MAX = 64 * 1024;

/**
 * Why a call to gh failed: missing (no gh), signed_out, rate_limited, not_found, budget (our hourly budget),
 * unsafe_project (hostGuard: `params.project` is the project's name), unsafe_config (gh's config sets
 * http_unix_socket), changed (gh's file is not the one the server started with), host (gh has no stored login for the
 * Enterprise host the call names: `host` is that host, Stage 3.4j), failed.
 */
export type GhErrorKind = "missing" | "signed_out" | "rate_limited" | "not_found" | "budget" | "unsafe_project" | "unsafe_config" | "changed" | "host" | "failed";
export class GhError extends Error {
  constructor(readonly kind: GhErrorKind, message: string, readonly params?: { project: string; what: string }, readonly host?: string) { super(message); }
}
/** Runs gh with an argv `ghArgs` built; resolves to its stdout (RAW: mask before showing), rejects with a GhError. */
export type Gh = (args: readonly string[], signal?: AbortSignal) => Promise<string>;

// ---- names (github.com, and GitHub Enterprise hosts: Stage 3.4j, D107)
/** The default host: never written as a host (no `--hostname github.com`, no `--repo github.com/o/n`). */
export const GITHUB = "github.com";
/** A repository on a host: `host` absent (or "github.com") = github.com; else a GitHub Enterprise host (isHost). */
export type RepoRef = { readonly host?: string; readonly repo: string };
/** A repository owner or name: what GitHub allows, never `.` / `..`, never a leading `-`. */
const SEGMENT = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/;
/**
 * A login that may go into an API path (a bot's `name[bot]` never does: no `[`, `/`, `.`, `?`). `_` is allowed (Stage
 * 3.4j): Enterprise managed users' and GHE.com logins end `_<shortcode>`.
 */
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
/** A lowercase DNS name with a dot and a letters-only last label: no port, no IP, no userinfo, no trailing dot. */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/**
 * A GitHub Enterprise host as piayn names it (Stage 3.4j): a lowercase DNS name (isHost's syntax), never github.com
 * itself (the default host) and never a `*.github.com` / `*.githubusercontent.com` name (no Enterprise server there).
 * Whether the server may reach it is the gh runner's gate: gh must have a stored login for it.
 */
export const isHost = (h: unknown): h is string =>
  typeof h === "string" && h.length >= 4 && h.length <= 253 && HOST.test(h) && h !== GITHUB && !/\.(?:github|githubusercontent)\.com$/.test(h);
/**
 * A host as remotes and addresses write it: "github.com" for github.com (also `www.github.com`, and in ssh forms
 * `ssh.github.com`), else the lowercase Enterprise host; undefined when it will not do (isHost).
 */
export function hostOf(raw: string, ssh = false): string | undefined {
  if (typeof raw !== "string" || raw.length > 253) return undefined;
  const h = raw.toLowerCase();
  if (h === GITHUB || h === "www.github.com" || (ssh && h === "ssh.github.com")) return GITHUB;
  return isHost(h) ? h : undefined;
}
/** The Enterprise host of a reference (canonical: undefined = github.com). */
export const refHost = (r: { host?: string }): string | undefined => (r.host && r.host !== GITHUB ? r.host : undefined);
/** A reference from a `RepoRef` or a bare `o/n` (github.com). */
const refOf = (r: string | RepoRef): RepoRef => (typeof r === "string" ? { repo: r } : r);
/** Whether two references are the same repository on the same host (GitHub's names ignore case). */
export const sameRef = (a: RepoRef | undefined, b: RepoRef | undefined): boolean =>
  !!a && !!b && sameRepo(a.repo, b.repo) && (refHost(a) ?? GITHUB).toLowerCase() === (refHost(b) ?? GITHUB).toLowerCase();
/** How a reference is written for gh's `--repo` and for people: `o/n` on github.com, `host/o/n` elsewhere. */
export const refName = (r: RepoRef): string => (refHost(r) ? `${refHost(r)}/${r.repo}` : r.repo);
/** A reference on `host` (github.com: no host field). */
const onHost = (host: string, repo: string): RepoRef => (host === GITHUB ? { repo } : { host, repo });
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
const remoteRef = (host: string | undefined, owner: string, name: string): RepoRef | undefined => {
  const repo = host ? joined(owner, name) : undefined;
  return repo ? onHost(host!, repo) : undefined;
};

/**
 * A repository as git remotes write it (Stage 3.4j; replaces 3.3j's github.com-only parseRepo):
 * `https://[user[:token]@]HOST[:443]/o/n(.git)` (or any page in it; the userinfo and https's own port dropped, any other
 * port refused), `[user@]HOST:o/n(.git)`
 * (scp form), `ssh://[user@]HOST[:port]/o/n(.git)` (the ssh port dropped). HOST is github.com (`{repo}`) or an
 * Enterprise host (`{host, repo}`, lowercase): what the host string says, never what it looks like
 * (`https://github.com.evil.example/o/n` is host github.com.evil.example, `https://github.com@evil.example/o/n` is
 * evil.example; the runner's gate refuses a host gh has no login for). `http://`, `git://`, `file://`, paths, a port
 * other than 443 in an https address, an IP, an ssh alias without a dot: undefined.
 */
export function parseRemote(text: string): RepoRef | undefined {
  if (typeof text !== "string" || text.length > 500) return undefined;
  const v = text.trim().replace(/\/+$/, "");
  let m = /^https:\/\/(?:[^@/\s]+@)?([^/@\s:?#]+)(?::443)?\/([^/\s?#]+)\/([^/\s#?]+)/i.exec(v);
  if (m) return remoteRef(hostOf(m[1]!), m[2]!, m[3]!);
  m = /^ssh:\/\/(?:[\w.-]{1,64}@)?([^/@\s:]+)(?::\d{1,5})?\/([^/\s]+)\/([^/\s]+)$/i.exec(v);
  if (m) return remoteRef(hostOf(m[1]!, true), m[2]!, m[3]!);
  m = /^(?:[\w.-]{1,64}@)?([^/@\s:]+):([^/\s:]+)\/([^/\s]+)$/.exec(v);
  if (m) return remoteRef(hostOf(m[1]!, true), m[2]!, m[3]!);
  return undefined;
}

/**
 * A pull request as people name it: `12`, `#12` (in the session's repository), `o/n#12`, `HOST/o/n#12`, or its address
 * (`https://HOST[:443]/o/n/pull/12`, anything after the number allowed; any other port refused). `host` only for an
 * Enterprise host (github.com and www.github.com: none). Undefined for anything else.
 */
export function parsePr(text: string): { host?: string; repo?: string; number: number } | undefined {
  if (typeof text !== "string" || text.length > 300) return undefined;
  const v = text.trim();
  let m = /^#?(\d{1,9})$/.exec(v);
  if (m) return isPrNumber(Number(m[1])) ? { number: Number(m[1]) } : undefined;
  let host: string | undefined = GITHUB;
  if ((m = /^https:\/\/([^/\s@:?#]+)(?::443)?\/([^/\s]+)\/([^/\s]+)\/pull\/(\d{1,9})(?:[/?#]\S*)?$/i.exec(v))) host = hostOf(m[1]!);
  else if ((m = /^([^/\s#]+)\/([^/\s#]+)\/([^/\s#]+)#(\d{1,9})$/.exec(v))) host = hostOf(m[1]!);
  else if ((m = /^()([^/\s#]+)\/([^/\s#]+)#(\d{1,9})$/.exec(v))) host = GITHUB;
  if (!m || !host) return undefined;
  const repo = joined(m[2]!, m[3]!), n = Number(m[4]);
  return repo && isPrNumber(n) ? { ...(host === GITHUB ? {} : { host }), repo, number: n } : undefined;
}

/** Whether two repository names are the same repository (GitHub's names ignore case). */
export const sameRepo = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** A PR's web address (on its host). */
export const prUrl = (r: string | RepoRef, n: number): string => { const ref = refOf(r); return `https://${refHost(ref) ?? GITHUB}/${ref.repo}/pull/${n}`; };
/**
 * A PR's address exactly as gh gives it, `https://HOST/o/n/pull/N` (HOST github.com or an Enterprise host, nothing
 * after the number): its parts, else undefined. Callers compare the reference with the one they asked about (sameRef).
 */
export function prUrlParts(u: unknown): { host?: string; repo: string; number: number } | undefined {
  if (typeof u !== "string" || u.length > 600) return undefined;
  const m = /^https:\/\/([a-z0-9.-]{1,253})\/([^/\s?#]{1,100})\/([^/\s?#]{1,100})\/pull\/(\d{1,9})$/.exec(u);
  if (!m || !(m[1] === GITHUB || isHost(m[1]))) return undefined;
  const repo = `${m[2]}/${m[3]}`, n = Number(m[4]);
  return isRepo(repo) && isPrNumber(n) ? { ...onHost(m[1]!, repo), number: n } : undefined;
}

// ---- the allowlist
/** What `pr view` asks for (gh 2.101's field names). */
export const PR_FIELDS = "number,url,title,author,state,headRefName,headRefOid,baseRefName,isCrossRepository,headRepository,headRepositoryOwner,mergeable,statusCheckRollup,comments,reviews";
const PR_LIST_FIELDS = "number,url,headRepositoryOwner";
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const JOB = /^\d{1,20}$/;
const bad = (what: string): never => { throw new GhError("failed", `refused: ${what}`); };
const repoOk = (r: string) => (isRepo(r) ? r : bad("not a repository"));
const numberOk = (n: number) => (isPrNumber(n) ? String(n) : bad("not a pull request number"));
const hostOk = (h: string) => (isHost(h) ? h : bad("not a host"));
/** A reference's parts for an argv: its Enterprise host (undefined: github.com) and its `o/n`, both checked. */
const parts = (r: string | RepoRef): { h: string | undefined; repo: string } => {
  const ref = refOf(r), h = refHost(ref);
  return { h: h === undefined ? undefined : hostOk(h), repo: repoOk(ref.repo) };
};
/** `gh api` on github.com (as 3.3j) or on host `h` (`--hostname h` right after `api`, its only place). */
const api = (h: string | undefined, ...rest: string[]): string[] => (h ? ["api", "--hostname", h, ...rest] : ["api", ...rest]);
/** A `--repo` value: `o/n` on github.com (as 3.3j), `h/o/n` elsewhere. */
const repoFlag = ({ h, repo }: { h: string | undefined; repo: string }): string => (h ? `${h}/${repo}` : repo);

/**
 * Every argv piayn ever gives gh (read-only; values validated, refused rather than escaped). The runner refuses any
 * other (allowedGhArgs). A reference is a `RepoRef` (or a bare `o/n`: github.com); for github.com every argv is the one
 * Stage 3.3j built (no `--hostname`, `--repo o/n`), for an Enterprise host H it names H once: `api --hostname H …` or
 * `--repo H/o/n` (Stage 3.4j). `--hostname github.com` and `--repo github.com/o/n` are never built.
 */
export const ghArgs = {
  /** The repository as gh's account sees it: full_name, private, permissions, default_branch. */
  repo: (r: string | RepoRef): string[] => { const p = parts(r); return api(p.h, `repos/${p.repo}`); },
  /** Who gh is signed in as (on `host`: github.com when absent). */
  viewer: (host?: string): string[] => api(refHost({ host }) === undefined ? undefined : hostOk(host!), "user", "--jq", ".login"),
  /** The open PRs whose head branch is `b` (the `--head=` form: a branch can never be read as an option). */
  prByBranch: (r: string | RepoRef, b: string): string[] => ["pr", "list", "--repo", repoFlag(parts(r)), `--head=${isBranch(b) ? b : bad("not a branch")}`, "--state", "open", "--json", PR_LIST_FIELDS, "--limit", "5"],
  /** One PR: its state, head, checks, comments and reviews. */
  prView: (r: string | RepoRef, n: number): string[] => ["pr", "view", numberOk(n), "--repo", repoFlag(parts(r)), "--json", PR_FIELDS],
  /** The PR's comments on lines since `since`, newest first (past 100, the oldest page would hide every new one). */
  lineComments: (r: string | RepoRef, n: number, since: string): string[] => { const p = parts(r); return api(p.h, `repos/${p.repo}/pulls/${numberOk(n)}/comments?per_page=100&sort=created&direction=desc&since=${encodeURIComponent(ISO.test(since) ? since : bad("not a time"))}`); },
  /**
   * The PR's reviews as GitHub's REST API has them (Stage 3.5t, D122): `user.type` says which a Bot wrote (gh's
   * `pr view --json reviews` does not). The first page only: the oldest 100.
   */
  reviews: (r: string | RepoRef, n: number): string[] => { const p = parts(r); return api(p.h, `repos/${p.repo}/pulls/${numberOk(n)}/reviews?per_page=100`); },
  /** Whether `login` can write to `r` (GitHub tells only an account that can push there). */
  permission: (r: string | RepoRef, login: string): string[] => { const p = parts(r); return api(p.h, `repos/${p.repo}/collaborators/${LOGIN.test(login) ? login : bad("not a login")}/permission`); },
  /** The failed steps' log of one GitHub Actions job. */
  jobLog: (r: string | RepoRef, job: string): string[] => ["run", "view", "--job", JOB.test(job) ? job : bad("not a job id"), "--log-failed", "--repo", repoFlag(parts(r))],
  /**
   * Whether gh has a stored login for Enterprise host `h` (Stage 3.4j, the runner's gate): gh's own config, read
   * locally (no network); the key is exactly `user` (never `oauth_token`). Never for github.com.
   */
  hostUser: (h: string): string[] => ["config", "get", "-h", hostOk(h), "user"],
};

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const tryBuild = (f: () => string[]): string[] | undefined => { try { return f(); } catch { return undefined; } };
/** A `--repo` value as a reference: `o/n` (github.com) or `H/o/n` (the builders check H and the rebuild compares). */
const flagRef = (v: string): RepoRef => { const p = v.split("/"); return p.length === 3 ? { host: p[0]!, repo: `${p[1]}/${p[2]}` } : { repo: v }; };
/** Whether `args` is exactly an argv `ghArgs` builds (the runner's own check; nothing else ever runs). */
export function allowedGhArgs(args: readonly string[]): boolean {
  if (!Array.isArray(args) || args.length < 2 || args.length > 12 || args.some((a) => typeof a !== "string" || a.length > 600 || a.includes("\0"))) return false;
  const [a0, a1] = args;
  let built: string[] | undefined;
  if (a0 === "api") {
    // an Enterprise host: `--hostname H` right after `api` (the builders put it nowhere else; the rebuild compares)
    const host = a1 === "--hostname" ? args[2]! : undefined;
    if (host !== undefined && !isHost(host)) return false;
    const rest = host !== undefined ? args.slice(3) : args.slice(1);
    const at = (repo: string): RepoRef => (host !== undefined ? { host, repo } : { repo });
    if (rest.length === 3) built = tryBuild(() => ghArgs.viewer(host));
    else if (rest.length === 1) {
      const p = rest[0]!;
      let m = /^repos\/([^/]+\/[^/]+)$/.exec(p);
      if (m) built = tryBuild(() => ghArgs.repo(at(m![1]!)));
      else if ((m = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d{1,9})\/comments\?per_page=100&sort=created&direction=desc&since=([^&]+)$/.exec(p))) {
        let since = "";
        try { since = decodeURIComponent(m[3]!); } catch { return false; }
        built = tryBuild(() => ghArgs.lineComments(at(m![1]!), Number(m![2]), since));
      } else if ((m = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d{1,9})\/reviews\?per_page=100$/.exec(p))) built = tryBuild(() => ghArgs.reviews(at(m![1]!), Number(m![2])));
      else if ((m = /^repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(p))) built = tryBuild(() => ghArgs.permission(at(m![1]!), m![2]!));
    }
  } else if (a0 === "pr" && a1 === "list" && args.length === 11 && args[4]!.startsWith("--head=")) {
    built = tryBuild(() => ghArgs.prByBranch(flagRef(args[3]!), args[4]!.slice("--head=".length)));
  } else if (a0 === "pr" && a1 === "view" && args.length === 7 && /^\d{1,9}$/.test(args[2]!)) {
    built = tryBuild(() => ghArgs.prView(flagRef(args[4]!), Number(args[2])));
  } else if (a0 === "run" && a1 === "view" && args.length === 7) {
    built = tryBuild(() => ghArgs.jobLog(flagRef(args[6]!), args[3]!));
  } else if (a0 === "config" && a1 === "get" && args.length === 5) {
    built = tryBuild(() => ghArgs.hostUser(args[3]!));
  }
  return !!built && same(built, args);
}
/**
 * The host an argv names (Stage 3.4j; pure): the `--hostname` value, or the first part of a three-part `--repo`, AS
 * WRITTEN (fail closed: a value that is not a host is returned too, never read as github.com — the runner refuses it;
 * allowedGhArgs already does). Undefined: no host named (github.com), or `config get` (a local read).
 */
export function argvHost(args: readonly string[]): string | undefined {
  if (args[0] === "api") return args[1] === "--hostname" ? String(args[2] ?? "") : undefined;
  if (args[0] !== "pr" && args[0] !== "run") return undefined;
  const i = args.indexOf("--repo");
  const p = i > 0 ? String(args[i + 1] ?? "").split("/") : [];
  return p.length === 3 ? p[0] : undefined;
}

// ---- the process
/**
 * The variables gh may get from the server's environment (everything else is left out). Never GH_ENTERPRISE_TOKEN /
 * GITHUB_ENTERPRISE_TOKEN (gh would sign in with it to any Enterprise host it is pointed at), GH_HOST, GH_REPO.
 */
const PASSED = ["PATH", "HOME", "LANG", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "GH_CONFIG_DIR", "GH_TOKEN", "GITHUB_TOKEN"];
/** The variables gh sends to github.com and to any `*.ghe.com` (gh help environment): never to an Enterprise host. */
const GITHUB_TOKENS = ["GH_TOKEN", "GITHUB_TOKEN"];
/**
 * gh's environment: the allowed variables of `from`, then fixed settings (no prompt, no pager, no colour, no update
 * check, git defused). For an Enterprise `host` (Stage 3.4j): without GH_TOKEN / GITHUB_TOKEN (an Enterprise host gets
 * gh's stored login for it, nothing else).
 */
export function ghEnv(from: Record<string, string | undefined> = process.env, host?: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) if (v !== undefined && (PASSED.includes(k) || /^LC_[A-Z_]+$/.test(k))) env[k] = v;
  Object.assign(env, {
    GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1", GH_SPINNER_DISABLED: "1",
    GH_PAGER: "cat", PAGER: "cat", NO_COLOR: "1", CLICOLOR: "0", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath",
    GIT_CONFIG_VALUE_1: "/dev/null", GIT_CONFIG_KEY_2: "core.sshCommand", GIT_CONFIG_VALUE_2: "/bin/false",
    // a git gh might start finds no repository at all (not one above the server's own folder, say a project at $HOME)
    GIT_DIR: "/nonexistent/piayn-gh.git", GIT_CEILING_DIRECTORIES: "/",
    // gh's default host pinned to github.com (Stage 3.4j review): without GH_HOST, gh takes the ONLY host in hosts.yml as
    // its default, so a gh signed in to one Enterprise host alone would send a github.com call (`api repos/o/n`, no
    // --hostname; `--repo o/n`) there. Never the server's own GH_HOST; an Enterprise call names its host in its argv.
    GH_HOST: GITHUB,
  });
  return refHost({ host }) ? withoutTokens(env) : env;
}
/** An environment without the github.com tokens (what an Enterprise host's call and the gate's `config get` get). */
const withoutTokens = (env: Record<string, string>): Record<string, string> => {
  const out = { ...env };
  for (const k of GITHUB_TOKENS) delete out[k];
  return out;
};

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
const nameOf = (p: GuardedProject): string => maskClip(String(p.name || basename(p.path) || "/"), 80, { tidy: (t) => t.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim() }) || "?";

/** The first project whose folder (as written, or its realpath) equals or holds one of `sensitive`; undefined: none. */
export function unsafeProject(projects: readonly GuardedProject[], sensitive: readonly HostPath[]): UnsafeProject | undefined {
  for (const p of projects) {
    if (typeof p?.path !== "string" || !isAbsolute(p.path)) continue;
    const folders = new Set([resolve(p.path), realOr(p.path)]);
    for (const s of sensitive) for (const f of folders) if (holds(f, s.path)) return { project: nameOf(p), what: s.what };
  }
  return undefined;
}
/**
 * Every (project, folder) pair unsafeProject would refuse for, in its order (the first is unsafeProject's answer; Stage
 * 3.7x): a latch ("gh's folder", git's folders) is decided from all of them, not only the first (a project that is the
 * user's $HOME holds $PIAYN_HOME first, and gh's ~/.local/bin too).
 */
export function unsafeProjects(projects: readonly GuardedProject[], sensitive: readonly HostPath[]): UnsafeProject[] {
  const out: UnsafeProject[] = [];
  for (const p of projects) {
    if (typeof p?.path !== "string" || !isAbsolute(p.path)) continue;
    const folders = new Set([resolve(p.path), realOr(p.path)]);
    for (const s of sensitive) if ([...folders].some((f) => holds(f, s.path))) out.push({ project: nameOf(p), what: s.what });
  }
  return out;
}
/**
 * The first project that lies INSIDE one of `dirs` (as written or its realpath, either side): D117's guard looks one way
 * only (a project holding a folder), so a folder whose contents a host process uses also refuses a project in it (Stage
 * 3.7x: gh's working folder, as push's review A4 did for data/push). Undefined: none.
 */
export function projectInside(projects: readonly GuardedProject[], dirs: readonly HostPath[]): UnsafeProject | undefined {
  const forms = dirs.flatMap((d) => (abs(d.path) ? [...new Set([resolve(d.path), realOr(d.path)])].map((path) => ({ path, what: d.what })) : []));
  for (const p of projects) {
    if (typeof p?.path !== "string" || !isAbsolute(p.path)) continue;
    const folders = new Set([resolve(p.path), realOr(p.path)]);
    for (const d of forms) for (const f of folders) if (holds(d.path, f)) return { project: nameOf(p), what: d.what };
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
/** hostGuard's every match (unsafeProjects): what a latch is decided from (Stage 3.7x). Empty: none. */
export function hostGuardAll(o: HostGuardOptions): () => UnsafeProject[] {
  return () => unsafeProjects(o.projects(), sensitiveHostPaths({ home: o.home, envs: o.envs, binaries: o.binaries(), uid: o.uid, extra: o.extra }));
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
    const text = readConfig(dir, name);
    if (text === null) continue;
    if (text === undefined || /unix_socket/i.test(text) || text.includes("\\")) return name;
  }
  return undefined;
}
/**
 * One of gh's config files as text (latin1): null when it is missing, undefined when it will not do (not a regular file,
 * over CONFIG_MAX, a NUL or a UTF-16 byte order mark, unreadable). Never logged or shown.
 */
function readConfig(dir: string, name: string): string | null | undefined {
  let fd: number;
  try { fd = openSync(join(dir, name), fsc.O_RDONLY | fsc.O_NONBLOCK); } // (a FIFO planted there never blocks the server)
  catch (e: any) { return e?.code === "ENOENT" || e?.code === "ENOTDIR" ? null : undefined; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > CONFIG_MAX) return undefined;
    const buf = Buffer.alloc(CONFIG_MAX + 1);
    let n = 0;
    for (let got = 0; n <= CONFIG_MAX && (got = readSync(fd, buf, n, CONFIG_MAX + 1 - n, null)) > 0;) n += got;
    if (n > CONFIG_MAX) return undefined;
    const b = buf.subarray(0, n);
    if (b.includes(0) || (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xff && b[1] === 0xfe)) return undefined;
    return b.toString("latin1");
  } catch { return undefined; } finally { try { closeSync(fd); } catch {} }
}
/**
 * Whether gh's hosts.yml (in `dir`) has Enterprise host `host` as a top-level key (Stage 3.4j review): `config get -h H
 * user` alone falls back to a top-level `user:` of config.yml for a host it does not know, which would make every host
 * look signed in. `host` passed isHost (no regular-expression character but `.`). Never logged or shown.
 */
export function ghHostListed(dir: string | undefined, host: string): boolean {
  if (!dir || !isHost(host)) return false;
  const text = readConfig(dir, "hosts.yml");
  if (typeof text !== "string") return false;
  const h = host.replace(/\./g, "\\.");
  return new RegExp(`^(?:${h}|"${h}"|'${h}'):[ \t]*(?:#[^\n]*)?\r?$`, "m").test(text);
}
/** A file as the runner pins it when it starts (its realpath, device, inode, size, mtime, ctime); undefined: none there. */
export function fileIdentity(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try { const r = realpathSync(path), s = statSync(r); return [r, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join("\0"); } catch { return undefined; }
}

/** One line of what gh said on stderr: masked, at most 300 characters. */
// (Stage 6.2h, D345: the last line is cut from the rest at a line break; maskClip lines hides a known value's part there)
export const said = (stderr: string): string => maskClip(stderr.trim().split("\n").filter((l) => l.trim()).at(-1) ?? "", 300, { tidy: (t) => t.replace(/\s+/g, " "), lines: "start" });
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
export async function drain(stream: ReadableStream<Uint8Array>, max: number, keepTail: boolean, cut: Promise<void>, over?: () => void): Promise<{ text: string; more: boolean }> {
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
/** How long the pipes may stay open after gh exited (or was killed): src/stream-read.ts's. */
export { PIPE_GRACE_MS } from "./stream-read.ts";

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
  /** The Enterprise host gate's asks an hour (default GH_HOST_ASKS_PER_HOUR; tests). */
  hostAsksPerHour?: number;
  /** Hosts the gate remembers (default HOSTS_KEPT; tests). */
  hostsKept?: number;
  /**
   * The server's one set of checks (Stage 3.5a, D115: createGhChecks, made with this runner's path, cwd and env): the
   * read runner, the write runner (src/github-write.ts) and a host git share its latch, its pin and its logged refusal.
   * Absent: the runner makes its own (tests, old callers; `home` and `projects` stay required).
   */
  checks?: GhChecks;
};

/**
 * What keeps gh from running now (Stage 3.5a: out of createGhRunner): `check()` throws the GhError, else returns. `path`,
 * `cwd` and `configDir` are what it was made for: a runner given these checks must run that gh, in that folder, with
 * that config (ghChecksFor), or the pin and the guard would have looked at another one.
 */
export type GhChecks = { check(): void; readonly path: string | undefined; readonly cwd: string; readonly configDir: string | undefined };
export type GhChecksOptions = Pick<GhRunnerOptions, "path" | "cwd" | "home" | "projects" | "hostEnv" | "uid" | "log"> & {
  /** gh's environment (default ghEnv()): its config folder is the one checked. */
  env?: Record<string, string>;
};
/**
 * The checks every host gh call passes (Stage 3.4z; Stage 3.5a, D115: one instance the server makes once and gives to
 * every runner, so a latch or a logged refusal is the server's, not one runner's): the unsafe-project guard
 * (hostGuard), gh's file as the server started with it (fileIdentity), gh's config without http_unix_socket
 * (ghConfigUnsafe). A project that held gh's own folder keeps gh off until the server restarts, for every runner
 * (Stage 3.7x: whatever else it held first, e.g. a project that is the user's $HOME). A project that lies inside gh's
 * working folder is refused too (Stage 3.7x: the guard only asks whether a project holds a folder).
 */
export function createGhChecks(o: GhChecksOptions): GhChecks {
  const env = o.env ?? ghEnv();
  const unsafe = hostGuardAll({ home: o.home, projects: o.projects, envs: [env, o.hostEnv ?? process.env], binaries: () => [o.path], uid: o.uid ?? process.getuid?.(),
    extra: [{ path: o.cwd, what: "gh's working folder" }] });
  /** A project inside gh's working folder (Stage 3.7x: D101's empty folder; push's host git runs there too). */
  const inside = () => projectInside(o.projects(), [{ path: o.cwd, what: "gh's working folder" }]);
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
    // (the latch from every match, not only the first: Stage 3.7x; the refusal names the first, or the latch once set)
    const was = heldGh, all = was ? [] : unsafe();
    heldGh ??= all.find((x) => x.what === "gh's folder");
    const u = was ?? all[0] ?? inside();
    if (u) {
      refuse(`project:${u.project}`, `gh: not run while project "${u.project}" holds ${u.what} (remove that project, then check gh's config.yml, hosts.yml and the gh binary${heldGh ? "; gh stays off until the server restarts" : ""})`, unsafeError(u));
    }
    if (o.path && fileIdentity(o.path) !== pinned) refuse("changed", "gh: not run: gh's file changed since the server started (check it, then restart the server)", new GhError("changed", "refused: gh's file changed since the server started; restart the server"));
    const bad = ghConfigUnsafe(ghConfigDir(env));
    if (bad) refuse(`config:${bad}`, `gh: not run: gh's ${bad} sets http_unix_socket (or cannot be checked): remove that line`, new GhError("unsafe_config", `refused: gh's ${bad} sets http_unix_socket (or cannot be checked)`));
    if (refusedFor) { refusedFor = ""; o.log?.("gh: runs again (no project holds what gh depends on; gh's config and file checked)"); }
  };
  return { check, path: o.path, cwd: o.cwd, configDir: ghConfigDir(env) };
}

/**
 * A runner's checks: the server's instance when given (refused at construction unless it was made for this runner's gh,
 * working folder and gh config), else its own.
 */
export function ghChecksFor(o: GhRunnerOptions, env: Record<string, string>): GhChecks {
  if (!o.checks) return createGhChecks({ path: o.path, cwd: o.cwd, home: o.home, projects: o.projects, env, hostEnv: o.hostEnv, uid: o.uid, log: o.log });
  if (o.checks.path !== o.path || o.checks.cwd !== o.cwd || o.checks.configDir !== ghConfigDir(env)) {
    throw new Error("gh runner: the shared checks were made for another gh, working folder or gh config");
  }
  return o.checks;
}

// ---- gh's stored token, for the masking (Stage 6.4u, D352; D348: the agent runs as the owner and can ask gh for it)
/** The token reader's asks an hour (src/host-keys.ts asks at start, when gh's hosts.yml changes and every 5 minutes). */
export const GH_TOKEN_ASKS_PER_HOUR = 120;
/** A token ask's time, then SIGKILL (a local read: the keyring or hosts.yml). */
export const GH_TOKEN_TIMEOUT_MS = 10_000;
/** A token as GitHub makes them (gho_…, ghp_…, github_pat_…, an Enterprise server's 40 hex): what the reader takes. */
export const GH_TOKEN_TEXT = /^[A-Za-z0-9_]{16,255}$/;
/**
 * `gh auth token` for host `h` ("github.com" or an Enterprise host, isHost) and, when given, account `user` (LOGIN):
 * the token gh keeps for it, read locally (gh's keyring or hosts.yml). `--no-refresh` (gh 2.103 on): gh would otherwise
 * refresh an expiring token over the network and store the new one; `noRefresh` false only for a gh that does not know
 * the flag (it said "unknown flag"), which predates refreshable tokens. Neither the read allowlist (allowedGhArgs) nor
 * the write one takes it: only createGhTokenReader runs it.
 */
export function ghTokenArgs(h: string, user?: string, noRefresh = true): string[] {
  if (h !== GITHUB && !isHost(h)) throw new GhError("failed", "refused: not a host");
  if (user !== undefined && !LOGIN.test(user)) throw new GhError("failed", "refused: not a login");
  return ["auth", "token", "--hostname", h, ...(user !== undefined ? ["--user", user] : []), ...(noRefresh ? ["--no-refresh"] : [])];
}
/** Whether `args` is exactly an argv ghTokenArgs builds (the token reader's own check). */
export function allowedGhTokenArgs(args: readonly string[]): boolean {
  if (!Array.isArray(args) || args.length < 4 || args.length > 7 || args.some((a) => typeof a !== "string")) return false;
  const noRefresh = args[args.length - 1] === "--no-refresh";
  const user = args[4] === "--user" ? args[5] : undefined;
  const built = tryBuild(() => ghTokenArgs(args[3]!, user, noRefresh));
  return !!built && same(built, args);
}
/** Reads the token gh stores for a host (and account); undefined when there is none to take. A signal kills the gh. */
export type GhTokenReader = (host: string, user?: string, signal?: AbortSignal) => Promise<string | undefined>;
/**
 * The stored-token reader (Stage 6.4u, D352): the token gh keeps for a host (and account), for src/host-keys.ts to
 * register with the masking (src/server.ts is the only one that makes it: tests/host-keys.test.ts). The server's checks
 * (the unsafe-project guard, gh's pinned file, gh's config: refused, undefined), its own budget
 * (GH_TOKEN_ASKS_PER_HOUR), one at a time, GH_TOKEN_TIMEOUT_MS then SIGKILL (and on the caller's signal), gh's
 * environment WITHOUT GH_TOKEN / GITHUB_TOKEN (gh would print that instead of the stored one; the runners register
 * them; never the Enterprise ones: ghEnv passes none), the runners' working folder (never through a link). Undefined
 * for anything but a token gh printed (exit 0, GH_TOKEN_TEXT on one line): none stored, signed out, gh missing, a
 * refusal. A gh that does not know `--no-refresh` (its stderr says so, nothing else of it is looked at) is asked once
 * more without it. What gh prints is never logged, returned elsewhere or put in an error; stderr is dropped.
 */
export function createGhTokenReader(o: { checks: GhChecks; env?: Record<string, string>; perHour?: number; timeoutMs?: number; now?: () => number }): GhTokenReader {
  const env = withoutTokens(o.env ?? ghEnv());
  // (as ghChecksFor: the checks looked at this gh's config)
  if (o.checks.configDir !== ghConfigDir(env)) throw new Error("gh token reader: the checks were made for another gh config");
  const calls = new RollingWindow(o.perHour ?? GH_TOKEN_ASKS_PER_HOUR, 3_600_000);
  const now = o.now ?? Date.now, timeoutMs = o.timeoutMs ?? GH_TOKEN_TIMEOUT_MS;
  const slots = new Semaphore(1);
  /** One gh: its token, "old" (it does not know --no-refresh), or undefined. */
  const once = async (path: string, args: string[], signal: AbortSignal | undefined): Promise<string | "old" | undefined> => {
    if (!allowedGhTokenArgs(args) || allowedGhArgs(args)) return undefined;
    const t = now();
    if (calls.full(t)) return undefined;
    calls.add(t);
    let p: ReturnType<typeof Bun.spawn>;
    try { p = Bun.spawn([path, ...args], { cwd: o.checks.cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" }); } catch { return undefined; }
    let killed = false;
    const kill = () => { killed = true; try { p.kill("SIGKILL"); } catch {} };
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    try {
      const cut = p.exited.then(() => Bun.sleep(PIPE_GRACE_MS));
      const [out, err, code] = await Promise.all([
        drain(p.stdout as ReadableStream<Uint8Array>, 64 * 1024, false, cut, kill),
        drain(p.stderr as ReadableStream<Uint8Array>, 8 * 1024, true, cut),
        p.exited,
      ]);
      if (killed || out.more) return undefined;
      if (code !== 0) return args.includes("--no-refresh") && /unknown flag:? --no-refresh/.test(err.text) ? "old" : undefined;
      const token = out.text.trim();
      return GH_TOKEN_TEXT.test(token) ? token : undefined;
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", kill); }
  };
  return async (host, user, signal) => {
    let args: string[];
    try { args = ghTokenArgs(host, user); } catch { return undefined; }
    const path = o.checks.path;
    if (!path || signal?.aborted) return undefined;
    await slots.take();
    try {
      try { o.checks.check(); } catch { return undefined; } // (the checks log a refusal once)
      try { mkdirSync(o.checks.cwd, { recursive: true, mode: 0o700 }); } catch {}
      let own = false;
      try { own = lstatSync(o.checks.cwd).isDirectory(); } catch {}
      if (!own) return undefined;
      try { chmodSync(o.checks.cwd, 0o700); } catch {}
      const got = await once(path, args, signal);
      if (got !== "old") return got;
      if (signal?.aborted) return undefined;
      const again = await once(path, ghTokenArgs(host, user, false), signal);
      return again === "old" ? undefined : again;
    } finally { slots.give(); }
  };
}

/** How long the gate trusts what `config get -h H user` said: signed in an hour, not signed in a minute. */
const HOST_OK_MS = 3_600_000, HOST_NO_MS = 60_000;
/** Hosts the gate remembers (a "not signed in" one dropped first, the oldest of them; a signed-in one only when all are). */
const HOSTS_KEPT = 100;
/**
 * The gate's asks an hour (each a gh process; not in GH_CALLS_PER_HOUR, but not unbounded: new host names cost one
 * each). Asking again about a host whose last answer was "signed in" takes none: names an agent makes up cannot use
 * them up for the hosts the owner signed gh in to (a host is "signed in" only by the owner's gh login).
 */
export const GH_HOST_ASKS_PER_HOUR = 60;
/** Errors exec threw for a gh that ran and exited non-zero (the gate reads those as "not signed in"; any other failure is not). */
const exitedErrors = new WeakSet<GhError>();

/**
 * The runner (the server makes one at start): the allowlist check, the guard, the Enterprise host gate (Stage 3.4j), the
 * budget, two at a time, the limits.
 */
export function createGhRunner(o: GhRunnerOptions): Gh {
  const env = o.env ?? ghEnv();
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) if (env[k]) registerSecret(env[k], `${k} (gh)`);
  // the guard, the pin, the config check (Stage 3.5a: the server's shared instance when given)
  const { check } = ghChecksFor(o, env);
  const perHour = o.perHour ?? GH_CALLS_PER_HOUR, now = o.now ?? Date.now;
  const calls = new RollingWindow(perHour, 3_600_000);
  const slots = new Semaphore(o.concurrency ?? GH_CONCURRENCY);
  /** gh's environment for an Enterprise host's call and for the gate's `config get` (Stage 3.4j): no github.com token. */
  const envHost = withoutTokens(env);
  /** What was logged once: "" the gh path (the first call), else each Enterprise host the gate found signed in. */
  const told = new Set<string>();
  const take = (signal?: AbortSignal) => slots.take(signal);
  const give = () => slots.give();
  /** One gh process: the budget (unless `budget` is false), a slot, the checks again, the limits. */
  const exec = async (args: readonly string[], signal: AbortSignal | undefined, envUsed: Record<string, string>, budget: boolean): Promise<string> => {
    signal?.throwIfAborted();
    let t: number | undefined;
    if (budget) {
      t = now();
      if (calls.full(t)) throw new GhError("budget", `waiting: at most ${perHour} gh calls an hour`);
      calls.add(t);
    }
    await take(signal);
    try {
      // again now that it has its slot: the project list (or gh's config) may have changed while it waited; a refusal
      // gives this call's budget back
      try { check(); } catch (e) { if (t !== undefined) calls.giveBack(t); throw e; }
      if (!told.has("")) { told.add(""); o.log?.(`gh: ${o.path}`); }
      try { mkdirSync(o.cwd, { recursive: true, mode: 0o700 }); } catch {}
      // never through a link (a chmod or a cwd that follows one into somebody's folder)
      let own = false;
      try { own = lstatSync(o.cwd).isDirectory(); } catch {}
      if (!own) throw new GhError("failed", "refused: gh's working folder is not a folder of the server's own");
      try { chmodSync(o.cwd, 0o700); } catch {}
      const isLog = args[0] === "run";
      let p: ReturnType<typeof Bun.spawn>;
      try { p = Bun.spawn([o.path!, ...args], { cwd: o.cwd, env: envUsed, stdin: "ignore", stdout: "pipe", stderr: "pipe" }); }
      catch (e: any) { throw new GhError(e?.code === "ENOENT" ? "missing" : "failed", e?.code === "ENOENT" ? "gh is not installed for the server" : `gh could not start: ${errLine(e)}`); }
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
          const e = new GhError(ghErrorKind(why), why);
          exitedErrors.add(e);
          throw e;
        }
        return out.text;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    } finally { give(); }
  };

  // ---- the Enterprise host gate (Stage 3.4j, D107): a host other than github.com only when gh has a stored login for it
  /** What `config get -h H user` said, per host: signed in (kept an hour) or not (kept a minute); at most HOSTS_KEPT. */
  const signed = new Map<string, { ok: boolean; at: number }>();
  /** First asks in flight, per host: simultaneous calls for a host share one `config get`. */
  const asking = new Map<string, Promise<boolean>>();
  /** When the gate asked gh (the last hour): at most hostAsks an hour. */
  const hostAsks = o.hostAsksPerHour ?? GH_HOST_ASKS_PER_HOUR, hostsKept = o.hostsKept ?? HOSTS_KEPT;
  const asks = new RollingWindow(hostAsks, 3_600_000);
  const signedIn = (h: string, signal?: AbortSignal): Promise<boolean> => {
    const t = now(), had = signed.get(h);
    if (had && t >= had.at && t - had.at < (had.ok ? HOST_OK_MS : HOST_NO_MS)) return Promise.resolve(had.ok);
    let p = asking.get(h);
    if (!p) {
      // (a host signed in when last asked is asked again outside the budget: see GH_HOST_ASKS_PER_HOUR)
      if (!had?.ok) {
        if (asks.full(t)) return Promise.reject(new GhError("budget", `waiting: at most ${hostAsks} gh sign-in checks an hour`));
        asks.add(t);
      }
      // its own process (a slot while it runs, no budget: a local read), with no github.com token, and BEFORE the call
      // takes a slot: a gate awaited while holding one could wait forever for the slot it needs. No caller's signal: it
      // is shared (an abort ends that caller's wait only; the ask ends by itself, 60 s at most)
      p = (async () => {
        // signed in: gh names its user there AND hosts.yml has the host (config get falls back to a top-level `user:`).
        // Not signed in only when gh ran and said so (exit non-zero, or no login); any other failure (a timeout, the
        // guard, gh missing) is thrown as it is and not remembered
        let ok: boolean;
        try { ok = LOGIN.test((await exec(ghArgs.hostUser(h), undefined, envHost, false)).trim()) && ghHostListed(ghConfigDir(envHost), h); }
        catch (e) { if (!(e instanceof GhError && exitedErrors.has(e))) throw e; ok = false; }
        signed.delete(h);
        signed.set(h, { ok, at: now() });
        // (made-up names never push out a signed-in host: the oldest "not signed in" goes first)
        while (signed.size > hostsKept) {
          let drop: string | undefined;
          for (const [k, v] of signed) if (!v.ok) { drop = k; break; }
          signed.delete(drop ?? signed.keys().next().value!);
        }
        if (ok && !told.has(h)) { told.add(h); o.log?.(`gh: ${o.path} (host ${h} signed in)`); }
        return ok;
      })().finally(() => asking.delete(h));
      asking.set(h, p);
    }
    if (!signal) return p;
    // (an abort stops this call's wait, not the shared ask)
    let stop = () => {};
    return Promise.race([p, new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason);
      if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
    })]).finally(() => signal.removeEventListener("abort", stop));
  };

  return async (args, signal) => {
    if (!allowedGhArgs(args)) throw new GhError("failed", "refused: not an allowed gh call");
    // before the budget and any spawn: no gh while a project holds what it depends on (Stage 3.4z)
    check();
    if (!o.path) throw new GhError("missing", "gh is not installed for the server (or PIAYN_GH is not an executable file)");
    signal?.throwIfAborted();
    // an Enterprise host: only one gh has a stored login for (before the budget and the call's own slot)
    const h = argvHost(args);
    if (h !== undefined && !isHost(h)) throw new GhError("failed", "refused: not an allowed gh call");
    if (h !== undefined && !(await signedIn(h, signal))) throw new GhError("host", `gh is not signed in to ${h}`, undefined, h);
    return exec(args, signal, h !== undefined || args[0] === "config" ? envHost : env, true);
  };
}
