/**
 * Update apply (Stage 10.9o, D549): [Update] in Settings > General > About moves THIS piayn checkout to the newest
 * release's tag — the server's only git in its own checkout. Never a project's; on a stub server only PIAYN_UPDATE_ROOT
 * (src/update.ts updateRoot), so a test server never moves the worktree it runs from.
 *
 * Steps (each git a fixed argv, UPDATE_GIT_ARGS below):
 * - preflight: a git checkout whose top level is the root (not a tarball unpacked inside another repository), no merge /
 *   rebase / cherry-pick under way, HEAD on `main` (how "branch") or detached at a release tag (how "detached"), no
 *   tracked file changed (untracked files are left alone: a merge that would overwrite one refuses by itself). A
 *   refusal names its reason and what to run by hand (`params.commands`).
 * - fetch: the one tag from the fixed URL (src/update.ts UpdateSource.git: https://github.com/<repo>.git, a stub's
 *   loopback http), refs/tags/<tag>:refs/tags/<tag> without "+" (a local tag of that name on another object is never
 *   overwritten: update_tag_mismatch), https only (http for a stub's loopback), no credential helper, no extra header,
 *   no redirect, ext / fd / file transports refused, objects checked, the repository's uploadpack replaced
 *   (--upload-pack: git takes the repository's first), no tags or submodules, no FETCH_HEAD, no maintenance; 120 s.
 *   (Stage 10.9w, SR13 S1) The header, cookie, redirect and TLS keys also limited to that URL: git takes a key for a URL
 *   over a plain one whatever their order (urlmatch), so the checkout's http.<url>.* would win over a plain -c; a
 *   stalled transfer ends itself (http.lowSpeedLimit/Time, as src/git-host.ts's push).
 * - verify: the tag's id against GitHub's API (GET <api>/git/ref/tags/<tag>: what the checkout's own .git/config —
 *   url.insteadOf, http.proxy — could have swapped is caught; an accident guard, not a boundary: whoever writes that
 *   config writes src/ as well), the tagged commit's package.json version = the tag's, HEAD an ancestor of it.
 * - move: `main` fast-forwarded (merge --ff-only), or a new detached checkout of the tag; written down first
 *   (data/update.json `last`; Stage 10.9w, SR13 O1: as {ok: false, pending: true, code: "update_unchecked"} until the
 *   check is over; Stage 13.3e: from before the git starts — a server that died meanwhile leaves it so, and unfinished()
 *   says at the next start what the disk is then), then src/deps.ts prepareRestart (D454: bun install when bun.lock differs, the code on
 *   disk loads). It failing: back to the commit before (reset --keep / checkout --detach), the dependencies checked
 *   again; nothing on disk that would not start. (Stage 13.2f) Either of these failing too is in `last` and the answer
 *   (rolledBack false, depsRestored false), and unfinished() gives GET /api/update what to run by hand.
 *   (Stage 13.2q) A move that failed: HEAD at the release all the same: undone as after a failed check; files changed
 *   with HEAD at the old commit: recorded (update_move, rolledBack false), unfinished() says it; else only refused
 *   (Stage 13.3e: the record from before the move taken back).
 * Every git: the server's git found in PATH's absolute entries, GIT_SAFE_ARGS (no fsmonitor, no hooks, no pager or
 * colour), a made environment (no global or system config: a public repository needs no credentials, and the owner's
 * url.insteadOf https -> ssh is not taken; LANG=C; no prompt, no askpass; none of the server's GIT_* variables; (Stage
 * 11.1j, SR16 F4) HOME piayn's own empty folder $PIAYN_HOME/data/run/update-home (700, UpdaterOptions.gitHome): the
 * server's ~/.netrc, which libcurl reads for a 401, is never sent), cwd the
 * root, stdin closed, output capped; (Stage 10.9w, SR13 F1) its own process group, SIGKILLed whole at the time limit
 * (a fetch's remote helper with it), the pipes given PIPE_GRACE_MS after the git ended and no more (something that left
 * the group still holding them), and the server's marker PIAYN_RUN in its environment (the lifeline ends what carries
 * it when the server dies; src/lifeline.ts). Trust is a hand-run `git pull`'s: the tag is not signed (D549); the confirmation
 * is not a boundary (D348).
 * (Stage 10.9o P2, D551) The checks start with how piayn was installed (src/install-kind.ts): a bun global package goes
 * the package way instead (src/update-package.ts: `bun add -g` of the release, no git), with UpdaterOptions.pkg; an
 * unpacked archive is update_not_git as before.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { checkDeps, INSTALL_ENV_PASS, detailOf, type EnsureResult, type PrepareResult } from "./deps.ts";
import { GIT_SAFE_ARGS } from "./git-safe.ts";
import { installKind } from "./install-kind.ts";
import { maskClip } from "./mask.ts";
import { absolutePathEntries, FALLBACK_PATH } from "./search-path.ts";
import { RUN_MARK } from "./platform/proc.ts";
import { groupOrphaned } from "./reap.ts";
import { refuse } from "./refusal.ts";
import type { RunMark } from "./run-mark.ts";
import { PIPE_GRACE_MS } from "./stream-read.ts";
import { RELEASE_TAG, type UpdateSource } from "./update.ts";
import { pkgVersion } from "./version.ts";
import { ApplyError, applyPackage, packagePreflight, SUPERVISOR_PATHS, unfinishedPackage, type PackageDone, type PackageInstaller, type PackageRecord } from "./update-package.ts";
import type { UpdateApply, UpdateLast, UpdateStatus, UpdateStep, UpdateUnfinished } from "./shared/update.ts";

/** A read's time limit (rev-parse, status, cat-file, ...). */
export const UPDATE_GIT_MS = 10_000;
export const UPDATE_FETCH_MS = 120_000;
export const UPDATE_MOVE_MS = 60_000;
/** The most of a git's stdout kept (a status list, package.json). */
export const UPDATE_OUT_MAX = 64 * 1024;
/** The release's package.json read from the tag: at most this much. */
export const UPDATE_PKG_MAX = 64 * 1024;
/** What a supervisor that stays (tmux, a shell) runs (src/update-package.ts: a package install compares their bytes). */
export { ApplyError, SUPERVISOR_PATHS };

/**
 * The fetch's options before its subcommand (the loopback fake of a stub adds protocol.http.allow). credential.helper=
 * empties every helper, a URL's too (helpers are a list); the http keys are taken by urlmatch, the most specific
 * winning and a tie going to the later (the command line): so each also limited to the fetch's fixed URL (its whole
 * path: no key of the checkout can be more specific). fetch.fsckObjects: it wins over transfer.fsckObjects.
 */
export function fetchConfig(source: Pick<UpdateSource, "git" | "loopback">): string[] {
  const u = source.git;
  // (a fixed, checked URL — src/update.ts updateSource; "=" would end -c's key, a space or control character is no URL)
  if (!/^[\x21-\x7e]+$/.test(u) || u.includes("=")) throw new Error("not a URL to fetch from");
  return [
    "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", ...(source.loopback ? ["-c", "protocol.http.allow=always"] : []),
    "-c", "protocol.ext.allow=never", "-c", "protocol.fd.allow=never", "-c", "protocol.file.allow=never",
    "-c", "credential.helper=", "-c", "http.extraHeader=", "-c", "http.followRedirects=false", "-c", "http.sslVerify=true", "-c", "http.cookieFile=",
    "-c", `http.${u}.extraHeader=`, "-c", `http.${u}.followRedirects=false`, "-c", `http.${u}.sslVerify=true`, "-c", `http.${u}.cookieFile=`,
    "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60",
    "-c", "transfer.fsckObjects=true", "-c", "fetch.fsckObjects=true", "-c", "fetch.recurseSubmodules=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false",
  ];
}
/** The fetch of one tag (after GIT_SAFE_ARGS). */
export function fetchArgs(source: UpdateSource, tag: string): string[] {
  if (!RELEASE_TAG.test(tag)) throw new Error("not a release tag");
  // (not --quiet: a refusal's reason, "would clobber existing tag", is on stderr only then; Stage 11.6t, any git: no
  // --no-auto-maintenance — fetchConfig's gc.auto / maintenance.auto say it —, no --end-of-options — the URL is http(s)://)
  return [...fetchConfig(source), "fetch", "--no-progress", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head",
    "--upload-pack=git-upload-pack", source.git, `refs/tags/${tag}:refs/tags/${tag}`];
}

type Env = Readonly<Record<string, string | undefined>>;
/**
 * The update git's environment: made, not the server's (see the head of this file); `mark`: the server's run nonce;
 * `home`: its HOME (Stage 11.1j, SR16 F4: piayn's own empty folder, gitHomeDir — never the server's: libcurl sends
 * $HOME/.netrc's credentials to a host that asks).
 */
export function updateGitEnv(env: Env, mark: string | undefined, home: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of INSTALL_ENV_PASS) { const v = env[k]; if (v !== undefined && v !== "" && k !== "LANG" && k !== "LC_ALL" && k !== "LC_CTYPE") out[k] = v; }
  Object.assign(out, {
    PATH: absolutePathEntries(env.PATH).join(":") || FALLBACK_PATH, HOME: home, LANG: "C", LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1",
    GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never",
  });
  if (mark && /^[0-9a-f]{32}$/.test(mark)) out[RUN_MARK] = mark;
  return out;
}

/** (Stage 11.1j, SR16 F4) A git's HOME folder: made when missing (700); a link or a file there: thrown. */
export function gitHomeDir(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("the git's home is not a folder");
  if ((st.mode & 0o777) !== 0o700) chmodSync(dir, 0o700);
  return dir;
}

/** A pipe's first `max` bytes until its end, or `cut` (what still holds it after the git: cancelled), or `over`. */
async function readPipe(stream: ReadableStream<Uint8Array>, max: number, cut: Promise<unknown>): Promise<{ buf: Buffer; over: boolean }> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  const stop = cut.then(() => "cut" as const);
  try {
    for (;;) {
      const got = await Promise.race([reader.read(), stop]);
      if (got === "cut") { await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      n += got.value.byteLength;
      if (n > max) { await reader.cancel().catch(() => {}); return { buf: Buffer.alloc(0), over: true }; }
      chunks.push(got.value);
    }
  } catch {}
  return { buf: Buffer.concat(chunks), over: false };
}

/** (Stage 13.2q) From SIGTERM to SIGKILL (GitRunOptions.term). */
const TERM_GRACE_MS = 2000;
export type GitRunOptions = {
  cwd: string;
  env: Record<string, string>;
  /** The git's HOME (gitHomeDir: made or checked before it starts). */
  home: string;
  ms: number;
  /** stdout's and stderr's caps. */
  max: number;
  errMax: number;
  /** Its stdin (none: closed). */
  stdin?: Buffer;
  /** (Stage 13.2q) At the time limit SIGTERM first, SIGKILL TERM_GRACE_MS later: a git that writes the checkout takes its index.lock away. */
  term?: boolean;
  onSpawn?: (pid: number) => void;
  /** Looked at every `every` ms while it runs: true kills the group (src/skills/git.ts: a fetch's folder past its size). */
  stop?: { every: number; when: () => boolean };
};
/** over: past its cap (that pipe then empty); stopped: `stop` fired. */
export type GitPipes = { code: number; out: Buffer; err: Buffer; outOver: boolean; errOver: boolean; timedOut: boolean; stopped: boolean };

/**
 * One git (the update's and src/skills/git.ts's): `bin` with `args`, the made environment, output capped; its own process
 * group, SIGKILLed whole at `ms` (SR13 F1: a fetch's remote helper held the pipes after its git was killed, and the read
 * waited for their end for ever). The wait is for the git's exit; then what it left in its group is killed and the pipes
 * get PIPE_GRACE_MS, no more. A spawn that fails: code 127, its message in `err`.
 */
export async function runGit(bin: string, args: string[], o: GitRunOptions): Promise<GitPipes> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    gitHomeDir(o.home);
    proc = Bun.spawn([bin, ...args], { cwd: o.cwd, env: o.env, stdin: o.stdin ?? "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  } catch (e: any) { return { code: 127, out: Buffer.alloc(0), err: Buffer.from(String(e?.message ?? e)), outOver: false, errOver: false, timedOut: false, stopped: false }; }
  const pid = proc.pid;
  try { o.onSpawn?.(pid); } catch {}
  let timedOut = false, stopped = false;
  // (not reaped yet: the group is still ours)
  const kill = (sig: NodeJS.Signals = "SIGKILL") => { try { process.kill(-pid, sig); } catch {} try { proc.kill(sig); } catch {} };
  let hard: ReturnType<typeof setTimeout> | undefined;
  const t = setTimeout(() => { timedOut = true; if (!o.term) return kill(); kill("SIGTERM"); hard = setTimeout(kill, TERM_GRACE_MS); }, o.ms);
  const w = o.stop ? setInterval(() => { if (!stopped && o.stop!.when()) { stopped = true; kill(); } }, o.stop.every) : undefined;
  const exited = proc.exited.then(() => {});
  const cut = exited.then(() => Bun.sleep(PIPE_GRACE_MS));
  const reads = Promise.all([readPipe(proc.stdout as ReadableStream<Uint8Array>, o.max, cut), readPipe(proc.stderr as ReadableStream<Uint8Array>, o.errMax, cut)]);
  await exited;
  clearTimeout(t);
  clearTimeout(hard);
  if (w) clearInterval(w);
  // (reaped: a member keeps the group id from being reused, so a group without its leader is still this one's)
  if (groupOrphaned(pid)) { try { process.kill(-pid, "SIGKILL"); } catch {} }
  const [out, err] = await reads;
  // (Stage 11.6t) a git before 2.29 refuses --no-write-fetch-head (exit 129, usage): the same fetch without it, FETCH_HEAD written
  if (proc.exitCode === 129 && !timedOut && !stopped && args.includes("--no-write-fetch-head")) return runGit(bin, args.filter((x) => x !== "--no-write-fetch-head"), o);
  return { code: proc.exitCode ?? 128, out: out.over ? Buffer.alloc(0) : out.buf, err: err.over ? Buffer.alloc(0) : err.buf, outOver: out.over, errOver: err.over, timedOut, stopped };
}

/** A git checkout's refusals: their sentences (null: none — the code is the message). */
const CHECKOUT_ERRORS = {
  update_stale: null,
  update_off: "this server does not update its install (a stub server: PIAYN_UPDATE_BUN and PIAYN_UPDATE_NPM)",
  update_no_git: "git was not found",
  update_not_git: "piayn's folder is not a git checkout of its own (an unpacked archive): download the release instead",
  update_busy_repo: "a merge, rebase or cherry-pick is under way in piayn's checkout",
  update_branch: "piayn's checkout is on another branch than main",
  update_detached: "piayn's checkout is detached at a commit that is not a release",
  update_dirty: "piayn's checkout has changed files",
  update_not_ff: "piayn's checkout has commits the release does not have",
  update_none: "piayn's checkout is at that release already",
  update_fetch: "the release could not be fetched",
  update_tag_mismatch: "the fetched release is not the one GitHub lists",
  update_move: "the checkout could not be moved to the release",
} as const;
type CheckoutErrorCode = keyof typeof CHECKOUT_ERRORS;
/** A code's sentence (a package preflight's code too: the code itself when the table has none). */
const sentence = (code: string): string => (CHECKOUT_ERRORS as Record<string, string | null>)[code] ?? code;
const refused = (code: CheckoutErrorCode, params?: Record<string, unknown>, status = 409) => refuse(ApplyError, code, sentence(code), { status, params });

/** What to run by hand in piayn's folder (no paths). */
export function handCommands(tag: string, o: { branch?: string; shallow?: boolean } = {}): string[] {
  return [
    ...(o.branch ? ["git checkout main"] : []), // (not switch: git 2.23's)
    "git status",
    ...(o.shallow ? ["git fetch --unshallow origin"] : []),
    `git fetch origin tag ${tag} --no-tags`,
    `git merge --ff-only ${tag}`,
  ];
}

export type Preflight = { ok: true; how: "branch" | "detached"; head: string; branch?: string; shallow: boolean } | { ok: true; how: "package"; via: "npm" | "github" } | { ok: false; code: string; params: Record<string, unknown> };

export type UpdaterOptions = {
  root: string;
  source: UpdateSource;
  env: Env;
  log?: (line: string) => void;
  /** GitHub's REST GET (src/update.ts getGithubJson with the book's limits). */
  getJson: (url: string) => Promise<unknown>;
  /** src/deps.ts prepareRestart of the root; onCheck: the start check begins (after the dependencies). */
  prepare: (onCheck: () => void) => Promise<PrepareResult>;
  /** After a roll back that followed an install: the old bun.lock's dependencies again (best effort). */
  ensureDeps: () => Promise<EnsureResult>;
  /**
   * (Stage 10.9w) The server's run marker: PIAYN_RUN in every update git's environment (src/lifeline.ts sweeps it;
   * Stage 12.1k, D616: given as each git starts).
   */
  mark?: RunMark;
  /** (Stage 11.1j, SR16 F4) Every update git's HOME: piayn's own empty folder ($PIAYN_HOME/data/run/update-home). */
  gitHome: string;
  /**
   * (D551) A bun global package's install: who installs (src/update-package.ts packageInstaller; none: update_off — a
   * stub server without PIAYN_UPDATE_BUN / PIAYN_UPDATE_NPM), the install's cwd ($PIAYN_HOME/data/run/update), when a
   * release was published (the book's list: a GitHub install's gate). Tests: installMs, fetch.
   */
  pkg?: { installer?: PackageInstaller; runDir: string; published?: (tag: string) => number | undefined; installMs?: number; fetch?: typeof fetch };
  /** Tests: shorter limits. */
  gitMs?: number; fetchMs?: number; moveMs?: number;
};

/** over: stdout or stderr was longer than the cap (that text is then ""). */
export type GitResult = { code: number; out: string; err: string; timedOut?: boolean; over?: boolean };
export type GitDone = { from: { sha: string; version: string; branch?: string }; to: { sha: string; tag: string }; installed: boolean; supervisorChanged: boolean; how: "branch" | "detached" };
export type ApplyDone = GitDone | PackageDone;
export type GitRecord = { from: GitDone["from"]; to: GitDone["to"]; ok: boolean; pending?: true; code?: string; rolledBack?: boolean; depsRestored?: false };

export function createUpdater(o: UpdaterOptions) {
  const log = o.log ?? (() => {});
  if (typeof o.gitHome !== "string" || !isAbsolute(o.gitHome)) throw new Error("the update git's home is an absolute folder");
  const env = updateGitEnv(o.env, undefined, o.gitHome);
  const gitBin = (): string | undefined => { try { return Bun.which("git", { PATH: env.PATH!, cwd: "/" }) ?? undefined; } catch { return undefined; } };

  /** One git in the root (runGit): GIT_SAFE_ARGS, the made environment, stdin closed, output capped. */
  async function git(args: string[], ms = o.gitMs ?? UPDATE_GIT_MS, max = UPDATE_OUT_MAX, term = false): Promise<GitResult> {
    const bin = gitBin();
    if (!bin) throw refused("update_no_git", undefined, 409);
    const r = await runGit(bin, [...GIT_SAFE_ARGS, ...args], { cwd: o.root, env: updateGitEnv(o.env, o.mark?.give(), o.gitHome), home: o.gitHome, ms, max, errMax: max, term });
    return { code: r.code, out: r.out.toString("utf8"), err: r.err.toString("utf8"), ...(r.timedOut ? { timedOut: true } : {}), ...(r.outOver || r.errOver ? { over: true } : {}) };
  }
  /** A git that moves the checkout (UPDATE_MOVE_MS). */
  const mover = (args: string[]) => git(args, o.moveMs ?? UPDATE_MOVE_MS, UPDATE_OUT_MAX, true);
  const line = (r: GitResult) => maskClip(((`${r.err}\n${r.out}`.split("\n").map((x) => x.trim()).filter(Boolean).at(-1)) ?? `exit ${r.code}`).replace(/[A-Za-z][A-Za-z0-9+.-]*::?\/{0,2}\S+/g, "<url>"), 200);
  // (every ref given here is HEAD, refs/tags/<release tag> or a commit id: none starts with "-")
  const sha = async (ref: string) => { const r = await git(["rev-parse", "--verify", "--quiet", ref]); const s = r.out.trim(); return r.code === 0 && /^[0-9a-f]{40,64}$/.test(s) ? s : undefined; };

  async function preflight(tag: string): Promise<Preflight> {
    const no = (code: CheckoutErrorCode, params: Record<string, unknown> = {}): Preflight => ({ ok: false, code, params: { ...params, commands: handCommands(tag, params as any) } });
    // (D551) a bun global package: no git — the package's checks
    const k = installKind(o.root);
    if (k.kind === "package") {
      if (!o.pkg?.installer) return { ok: false, code: "update_off", params: {} };
      const p = packagePreflight(k, tag, o.source.repo);
      return p.ok ? { ok: true, how: "package", via: p.via } : { ok: false, code: p.code, params: p.params };
    }
    if (!gitBin()) return no("update_no_git");
    if (!existsSync(o.root)) return no("update_not_git");
    const top = await git(["rev-parse", "--show-toplevel"]);
    let same = false;
    try { same = top.code === 0 && realpathSync(top.out.trim()) === realpathSync(o.root); } catch {}
    if (!same) return { ok: false, code: "update_not_git", params: {} };
    const shallow = (await git(["rev-parse", "--is-shallow-repository"])).out.trim() === "true";
    // (Stage 10.9w, SR13 O5) a revert, a sequence of picks or reverts and a bisect too
    const paths = await git(["rev-parse", ...["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer", "BISECT_LOG"].flatMap((p) => ["--git-path", p])]);
    if (paths.code !== 0) return { ok: false, code: "update_not_git", params: {} };
    for (const p of paths.out.split("\n").map((x) => x.trim()).filter(Boolean)) if (existsSync(isAbsolute(p) ? p : resolve(o.root, p))) return no("update_busy_repo");
    const sym = await git(["symbolic-ref", "-q", "HEAD"]);
    let how: "branch" | "detached";
    let branch: string | undefined;
    if (sym.code === 0) {
      const ref = sym.out.trim();
      if (ref !== "refs/heads/main") return no("update_branch", { branch: maskClip(ref.replace(/^refs\/heads\//, ""), 100) });
      how = "branch"; branch = "main";
    } else {
      const tags = await git(["tag", "--points-at", "HEAD", "--list", "v*"]);
      if (!tags.out.split("\n").some((t) => RELEASE_TAG.test(t.trim()))) return no("update_detached");
      how = "detached";
    }
    const head = await sha("HEAD^{commit}");
    if (!head) return { ok: false, code: "update_not_git", params: {} };
    const st = await git(["status", "--porcelain=v1", "-z", "--untracked-files=no", "--ignore-submodules=all"]);
    // (Stage 10.9w, SR13 S2) a list longer than the cap: more changed files than it holds, never "none"
    if (st.over) return no("update_dirty", { count: "many", files: [] });
    if (st.code !== 0) return no("update_dirty", { count: 0, files: [] });
    // -z entries "XY path"; a rename or copy is followed by its old path as an entry of its own
    const changed: string[] = [];
    const parts = st.out.split("\0");
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i]!;
      if (e.length < 4) continue;
      changed.push(e.slice(3));
      if (e[0] === "R" || e[0] === "C") i++;
    }
    if (changed.length) return no("update_dirty", { count: changed.length, files: changed.slice(0, 5).map((f) => maskClip(f, 200)) });
    return { ok: true, how, head, ...(branch ? { branch } : {}), shallow };
  }

  /** The release's package.json version at commit `t` (undefined: none or unreadable). */
  async function versionAt(t: string): Promise<string | undefined> {
    const r = await git(["cat-file", "blob", `${t}:package.json`], o.gitMs ?? UPDATE_GIT_MS, UPDATE_PKG_MAX);
    if (r.code !== 0) return undefined;
    try { const v = JSON.parse(r.out)?.version; return typeof v === "string" ? v : undefined; } catch { return undefined; }
  }
  async function supervisorChanged(prev: string, t: string): Promise<boolean> {
    const r = await git(["diff", "--quiet", prev, t, "--", ...SUPERVISOR_PATHS]);
    return r.code !== 0;
  }

  /**
   * Moves the checkout to `tag` (see the head of this file). step(): each step as it starts; record(): the update as far
   * as it is, written before the move and after the check (undefined: nothing was changed, the record is taken back).
   * ApplyError on a refusal (409), a fetch or verify failure (502), a failed move (500), a failed check (409
   * update_check_failed {stage, detail, rolledBack}).
   */
  async function apply(tag: string, hooks: { step: (s: UpdateStep) => void; record: (r: GitRecord | PackageRecord | undefined) => void }): Promise<ApplyDone> {
    if (!RELEASE_TAG.test(tag)) throw refused("update_stale");
    // (D551) a bun global package: reinstalled at the release (src/update-package.ts)
    const kind = installKind(o.root);
    if (kind.kind === "package") {
      const pk = o.pkg;
      if (!pk?.installer) throw refused("update_off");
      return applyPackage({ root: o.root, kind, tag, source: o.source, getJson: o.getJson, installer: pk.installer, runDir: pk.runDir, env: o.env, ...(o.mark ? { mark: o.mark } : {}), log, published: pk.published, prepare: o.prepare, hooks, installMs: pk.installMs, fetch: pk.fetch });
    }
    const pre = await preflight(tag);
    if (!pre.ok) throw refuse(ApplyError, pre.code, sentence(pre.code), { status: 409, params: pre.params });
    if (pre.how === "package") throw refused("update_not_git"); // (installKind said otherwise a moment ago)
    const fromVersion = (() => { try { return String(JSON.parse(readFileSync(join(o.root, "package.json"), "utf8")).version ?? ""); } catch { return ""; } })();
    const from = { sha: pre.head, version: fromVersion, ...(pre.branch ? { branch: pre.branch } : {}) };
    // fetch: the one tag
    hooks.step("fetch");
    const f = await git(fetchArgs(o.source, tag), o.fetchMs ?? UPDATE_FETCH_MS, UPDATE_OUT_MAX);
    if (f.code !== 0 || f.timedOut) {
      const text = `${f.err}\n${f.out}`;
      const clobber = /would clobber existing tag|\[rejected\]|already exists/i.test(text);
      log(`update: fetch of ${tag} failed (${f.timedOut ? "timeout" : `exit ${f.code}`}): ${line(f)}`);
      throw refused(clobber ? "update_tag_mismatch" : "update_fetch", { line: line(f), detail: detailOf(text), ...(clobber ? { local: true } : {}), ...(f.timedOut ? { timeout: true } : {}) }, 502);
    }
    // verify: GitHub's id of the tag, the commit, its version, fast-forward
    hooks.step("verify");
    const ref: any = await o.getJson(`${o.source.api}/git/ref/tags/${encodeURIComponent(tag)}`);
    const apiSha = typeof ref?.object?.sha === "string" && /^[0-9a-f]{40,64}$/.test(ref.object.sha) ? ref.object.sha : undefined;
    const got = await sha(`refs/tags/${tag}`);
    if (!apiSha || !got || apiSha !== got) {
      log(`update: ${tag} fetched as ${got ?? "nothing"}, GitHub lists ${apiSha ?? "nothing"}: not used`);
      throw refused("update_tag_mismatch", { fetched: got ?? null, listed: apiSha ?? null }, 502);
    }
    const t = await sha(`refs/tags/${tag}^{commit}`);
    if (!t) throw refused("update_tag_mismatch", { fetched: got }, 502);
    const v = await versionAt(t);
    if (v !== tag.slice(1)) throw refused("update_tag_mismatch", { version: v ?? null }, 502);
    if (t === pre.head) throw refused("update_none");
    const anc = await git(["merge-base", "--is-ancestor", pre.head, t]);
    if (anc.code !== 0) throw refused("update_not_ff", { shallow: pre.shallow, commands: handCommands(tag, { shallow: pre.shallow }) });
    // move
    hooks.step("move");
    const to = { sha: t, tag };
    const own = await strays(pre.head, t); // (the person's: git refuses to write over them, before it moves anything)
    hooks.record({ from, to, ok: false, pending: true, code: "update_unchecked" }); // (the server may end in the middle) the check's result replaces it
    const mv = pre.how === "branch"
      ? await mover(["merge", "--ff-only", "--no-stat", "--quiet", t])
      : await mover(["checkout", "--quiet", "--detach", t, "--"]);
    /** Back at the commit before, the old bun.lock's packages too when they may have changed; recorded. */
    const undo = async (code: "update_move" | "update_check_failed", installed: boolean): Promise<{ rolledBack: boolean; depsRestored?: false }> => {
      const rolledBack = await rollBack(pre.how, pre.head, t).catch(() => false);
      // (Stage 13.2f) said in the record and the answer when the old bun.lock's packages did not come back
      let left: { depsRestored?: false } = {};
      if (rolledBack && installed) {
        left = { depsRestored: false };
        try { const d = await o.ensureDeps(); if (d.ok) left = {}; else log(`update: after the roll back the dependencies still differ: ${d.error}`); } catch (e: any) { log(`update: after the roll back the dependency check failed: ${e?.message ?? e}`); }
      }
      hooks.record({ from, to, ok: false, code, rolledBack, ...left });
      return { rolledBack, ...left };
    };
    const now = await sha("HEAD");
    if (mv.code !== 0 || now !== t) {
      log(`update: moving to ${tag} failed: ${line(mv)}`);
      // (Stage 13.2q) a git that failed late moved HEAD all the same: undone; one that stopped among the files: recorded
      let left: { rolledBack?: boolean; depsRestored?: false } = {};
      if (now === t) left = await undo("update_move", true);
      else if (now !== pre.head || !(await clean()) || (await strays(pre.head, t))?.some((f) => !own?.includes(f))) {
        left = { rolledBack: false };
        hooks.record({ from, to, ok: false, code: "update_move", rolledBack: false });
      } else hooks.record(undefined);
      throw refused("update_move", { line: line(mv), detail: detailOf(`${mv.err}\n${mv.out}`), ...left }, 500);
    }
    log(`update: piayn's checkout moved from ${from.sha.slice(0, 12)} to ${tag} (${t.slice(0, 12)})`);
    // the dependencies and the code on disk (D454)
    hooks.step("deps");
    let ready: PrepareResult;
    try { ready = await o.prepare(() => hooks.step("check")); } catch (e: any) {
      ready = { ok: false, code: "restart_start", installed: false, error: `the check failed: ${e?.message ?? e}`, detail: "" };
    }
    if (!ready.ok) {
      const left = await undo("update_check_failed", ready.installed);
      log(`update: ${tag} not kept (${ready.code}: ${ready.error})${left.rolledBack ? "; back at the commit before" : "; NOT rolled back"}`);
      // (Stage 10.9u) restart_deps_wait: an install of that release's bun.lock failed less than a minute ago (retryInSec s)
      const deps = ready.code !== "restart_start";
      throw refuse(ApplyError, "update_check_failed", `the release does not ${deps ? "get its dependencies" : "start"}: ${ready.error}`, { status: 409, params: { stage: deps ? "deps" : "start", detail: ready.detail, ...left, installed: ready.installed, ...(ready.retryInSec !== undefined ? { retryInSec: ready.retryInSec } : {}) } });
    }
    hooks.record({ from, to, ok: true });
    return { from, to, installed: ready.installed, supervisorChanged: await supervisorChanged(pre.head, t).catch(() => false), how: pre.how };
  }

  /** No tracked file changed. */
  const clean = async () => { const r = await git(["status", "--porcelain=v1", "--untracked-files=no", "--ignore-submodules=all"]); return r.code === 0 && !r.over && !r.out.trim(); };

  /** Back to `prev`, only when HEAD is still `t` (a person may have moved it meanwhile). */
  async function rollBack(how: "branch" | "detached", prev: string, t: string): Promise<boolean> {
    if ((await sha("HEAD")) !== t) return false;
    const r = how === "branch"
      ? await mover(["reset", "--quiet", "--keep", prev])
      : await mover(["checkout", "--quiet", "--detach", prev, "--"]);
    const ok = (await sha("HEAD")) === prev && (r.code === 0 || (await clean())); // (Stage 13.2q: one that failed late went back all the same)
    if (!ok) log(`update: the roll back to ${prev.slice(0, 12)} failed: ${line(r)}`);
    return ok;
  }

  /** GET /api/update's `apply` (no network: the checks before the fetch). */
  async function check(tag: string): Promise<UpdateApply> {
    try {
      const p = await preflight(tag);
      if (!p.ok) return { ok: false, code: p.code, params: p.params };
      return p.how === "package" ? { ok: true, how: "package", via: p.via } : { ok: true, how: p.how };
    } catch (e: any) {
      if (e instanceof ApplyError) return { ok: false, code: e.code, params: e.params ?? {} };
      return { ok: false, code: "update_not_git", params: {} };
    }
  }

  /** Paths of a git's -z list (undefined: it failed, or the list is longer than 1 MiB). */
  const paths = async (args: string[]) => { const r = await git(args, undefined, 1 << 20); return r.code === 0 && !r.over ? r.out.split("\0").filter(Boolean) : undefined; };
  /** (Stage 13.3n) The untracked files that lie where the commit `other` has a file and `here` (HEAD) none (undefined: not known). */
  async function strays(here: string, other: string): Promise<string[] | undefined> {
    const only = await paths(["diff", "-z", "--name-only", "--no-renames", "--diff-filter=A", here, other, "--"]);
    return only?.length ? paths(["ls-files", "-z", "--others", "--exclude-standard", "--", ...only.map((f) => `:(literal)${f}`)]) : only;
  }
  /**
   * (Stage 13.2q) Whether a git that stopped in the middle left files between the two commits, HEAD (`here`) and `other`
   * (`mixed`: a changed file that is one of those they differ in; Stage 13.3n: or one only `other` has, untracked —
   * what the person keeps elsewhere does not count), and the stash that lets a git move again (keeping what the person
   * changed): -u for the untracked ones, which the move would refuse to overwrite. known: every git answered.
   */
  async function mixture(here: string, other: string): Promise<{ mixed: boolean; known: boolean; stash: string[] }> {
    const between = await paths(["diff", "-z", "--name-only", "--no-renames", here, other, "--"]);
    const changed = await paths(["diff", "-z", "--name-only", "--no-renames", "HEAD", "--"]);
    const left = await strays(here, other);
    const set = new Set(between);
    const mixed = !changed || (changed.length > 0 && (!between || changed.some((f) => set.has(f)))) || !!left?.length;
    return { mixed, known: !!between && !!left, stash: !left || left.length ? ["git stash -u"] : !changed || changed.length ? ["git stash"] : [] };
  }

  /**
   * (Stage 13.3e) The checkout's index.lock when there is one: with it every shown git is refused. A git that was killed
   * leaves it. Never removed here: it may be a git's that runs now (the page says to look first).
   */
  async function lockLeft(): Promise<{ lock?: string }> {
    const r = await git(["rev-parse", "--git-path", "index.lock"]);
    const p = r.out.trim();
    return r.code === 0 && p && existsSync(resolve(o.root, p)) ? { lock: maskClip(p, 300) } : {};
  }

  /**
   * (Stage 13.2f) What the last [Update] left that a restart may not come up with (src/shared/update.ts), as the disk is
   * now: gone once someone put it right. The commands only while HEAD is where the update left it (on another branch,
   * `git reset` would move that one; a commit made since would be left behind).
   * (Stage 13.3e) settled(last): nothing is left on disk — `last` as it is to be kept from now on, so that what the
   * person changes later in a file of the release is not taken for this failure.
   */
  async function unfinished(s: Pick<UpdateStatus, "last" | "applying" | "restartNeeded">, settled?: (last: UpdateLast) => void): Promise<UpdateUnfinished | undefined> {
    const last = s.last;
    if (!last || last.ok || s.applying) return undefined;
    const pkg = installKind(o.root).kind !== "checkout";
    if (!last.from.sha) return pkg ? unfinishedPackage(o.root, last, s.restartNeeded, settled) : undefined;
    if (pkg) return undefined;
    const from = last.from.sha, to = last.to.sha!, install = "bun install --frozen-lockfile";
    if (last.rolledBack ? last.depsRestored !== false : last.rolledBack === undefined && !last.pending) return undefined;
    try {
      const at = await sha("HEAD");
      if (!at) return last.rolledBack ? undefined : { what: "back" };
      if (at === from) {
        // (Stage 13.2q) the old commit, with some of the new files when the move or the roll back stopped in the middle
        const m = last.rolledBack ? undefined : await mixture(from, to);
        if (m?.mixed) return { what: "back", ...(await lockLeft()), commands: [...m.stash, install] };
        if (!checkDeps(o.root).ok) return { what: "deps", commands: [install] };
        const { pending: _p, depsRestored: _d, ...rest } = last;
        if (!m || m.known) settled?.({ ...rest, rolledBack: true });
        return undefined;
      }
      if (last.rolledBack) return undefined; // (moved on since: that commit's packages are not this update's)
      // a version this server started with does start (an update cut off by the server's end) — unless package.json is
      // the old one again under the new HEAD: a roll back that stopped in the middle (Stage 13.2q)
      if (!s.restartNeeded && pkgVersion(o.root) !== last.from.version) {
        if (!last.pending) return undefined;
        // (Stage 13.3e) or one the server's end cut off before it came to package.json
        const m = at === to ? await mixture(to, from) : undefined;
        if (!m?.mixed) {
          const { pending: _p, ...rest } = last;
          if (!m || m.known) settled?.(rest);
          return undefined;
        }
      }
      // a commit made on the release while it was checked: no command (each would leave that commit behind)
      if (at !== to) return (await git(["merge-base", "--is-ancestor", to, at])).code === 0 ? { what: "back" } : undefined;
      const sym = await git(["symbolic-ref", "-q", "HEAD"]);
      const on = sym.code === 0 ? sym.out.trim() : "";
      if (on !== (last.from.branch ? `refs/heads/${last.from.branch}` : "")) return { what: "back" };
      return { what: "back", ...(await lockLeft()), commands: [...(await mixture(to, from)).stash, on === "" ? `git checkout --detach ${from}` : `git reset --keep ${from}`, install] };
    } catch { return last.rolledBack ? undefined : { what: "back" }; } // (no git any more)
  }

  return { preflight, apply, check, git, unfinished };
}
export type Updater = ReturnType<typeof createUpdater>;
