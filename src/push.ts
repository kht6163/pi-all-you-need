/**
 * Push (Stage 3.5d, D116; design push.md §3, §4.6, §7): the owner's "Push" of a session's branch to GitHub, the server
 * side without routes, switch or UI (Stage 3.5e: src/features/push.ts gives `enabled`, the session and its folder, the
 * shared gh read runner and the request's signal). User decisions (2026-10-23): build it with the switch off by default
 * (1 A); both auth modes, the peer address in the log (2: 1); no force, exactly one compare-and-swap lease form (3: 2);
 * any change under .github/workflows/** or .github/actions/** refused, push_ci_files (4: 1; Stage 3.7x: for a new branch
 * also against the default branch's tip, not only since the branch split from it).
 *
 * The flow (every git that touches GitHub or the agent's objects is src/git-host.ts's; the agent's repository is only
 * ever read with the project's git (project-runner.ts git()), in the session's folder, with GIT_NO_LAZY_FETCH=1):
 * - preview, stage 1 (no host git): the switch, the session (not a subagent's, not PiP's: its folder answers
 *   project_unavailable), the checks (gh's pin and config, git's file), the session not busy, the budget; the branch (`symbolic-ref`, whole name) and the
 *   remote (`origin` / `upstream`, github.com only) from the project's git; GitHub's view of the repository (gh `api
 *   repos/R`: full_name, push access, archived, private, size); the branch policy (never the default branch, any case;
 *   isPushBranch). Then the target against data/push.json: a first or changed target stops here (stage "target") until
 *   the owner types `o/n` again (review B1 (c): no host git for a repository nobody confirmed).
 * - preview, stage 2 (the project's lock, the target's own mirror data/push/<pid>/<owner>__<name>.git): the mirror
 *   checked (lstat allowlist, config bytes, size) or made; ls-remote (an existing branch piayn never pushed from this
 *   project: push_branch_exists; no default branch: push_empty_remote); fetch from GitHub (fsck off, review B5); the
 *   folder's commit (up to date / behind / no new commits); the folder's bundle (thin against the remote tips the
 *   folder has) into data/push/tmp/<hex>.bundle (run's stdoutTo, Stage 3.5c); its header read by the server (review
 *   A2); a fresh quarantine repository q fetching the bundle in the jail (fsck strict, one pack), q's files checked; the
 *   commit, ancestry, new roots, count, log, diffstat (paths: CI files refused, other config files warned; a new branch's
 *   CI paths against the default branch's tip too, Stage 3.7x), every new
 *   object listed and found IN the bundle's pack (self-containment, review B1 (b)), scanned (known secrets, the login
 *   token, GitHub token shapes: refused; Git LFS: refused; secret-like patterns: a warning to acknowledge; with the
 *   switch "secret-masking" off only Git LFS is looked for and no object's size refuses the push, Stage 13.0i); the pack
 *   moved into the mirror only when all passed.
 * - push: the token, the same commit, every warning kind acknowledged, the branch typed when its name looks like a
 *   deployment branch; the checks, the budget, the lock; the commit still in the mirror; GitHub's view again; the mirror
 *   checked; ls-remote again (the branch must be as previewed: push_remote_changed, reviews A6 / B10); then `git push`
 *   with `--force-with-lease=refs/heads/<b>:<previewed id or empty>`; the mirror's refs dropped; data/push.json; the
 *   transcript note; one log line with the peer.
 * Refusals are PushError {status, code, params}: English, fixed, nothing git or gh said (that goes to the server log,
 * masked, one line). Every text from the agent's objects shown in an answer is masked, its control characters made
 * visible (\u{…}) and cut.
 * Nothing here imports src/agent.ts or src/server.ts (the session and its folder come in as deps).
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants as fsc, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { BranchFolder } from "./features/branches.ts";
import { ghArgs, GhError, parseRemote, refHost, said, sameRepo, type Gh } from "./github.ts";
import { dropRefsInput, gitHostArgs, HEX40, isPushBranch, MIRROR_CONFIG, mirrorState, ownFolder, PUSH_MIRROR_MAX, PushError, quarantinePack, type GitHost, type GitResult } from "./git-host.ts";
import { writeFileAtomic } from "./home.ts";
import { checkSecrets, maskAll, maskExec, maskingOn, maskSecrets } from "./mask.ts";
import { git as projectGit, type RunResult } from "./project-runner.ts";
import { LEGACY_DEFAULT_ID, PROJECT_ID } from "./projects.ts";
import { RollingWindow } from "./rate.ts";
import { refuse } from "./refusal.ts";

export { PushError } from "./git-host.ts";

/** Previews and pushes an hour, in all. */
export const PUSH_PER_HOUR = 20;
/** How long a preview may be pushed. */
export const PUSH_PREVIEW_MS = 10 * 60_000;
/** Previews kept in all (one per session). */
export const PUSH_PREVIEWS_MAX = 8;
/** The most a bundle may be. */
export const PUSH_BUNDLE_MAX = 256 * 1024 * 1024;
/** The most one object may be to be scanned for secrets, and all of them together (nothing is with the masking switch off, Stage 13.0i). */
export const PUSH_OBJECT_MAX = 10 * 1024 * 1024;
export const PUSH_SCAN_MAX = 64 * 1024 * 1024;
/** Branches piayn pushed, kept per project (the newest). */
export const PUSH_BRANCHES_KEPT = 50;
/** The bundle's header at most (before its pack). */
const HEADER_MAX = 64 * 1024;
/** The transcript entry a push leaves (Stage 3.5e registers its view). */
export const PUSH_ENTRY_KIND = "piayn.push";
/** Branch names that look like deployment branches: the owner types the name to push them (design §4.6-13). */
export const PUSH_GUARDED_BRANCHES = /^(?:gh-pages|release.*|prod.*|production|deploy.*|staging|stable|develop|master|main|trunk)$/i;
/**
 * Paths a push never changes (user decision 4: GitHub Actions runs them with the repository's secrets): anything under
 * .github/workflows or .github/actions, and those entries themselves or `.github` itself (diff-tree -r lists a folder's
 * path only when it is not a folder on one side: a link or a submodule standing in for the folder, review fix).
 */
export const CI_REFUSED = /^\.github(?:$|\/(?:workflows|actions)(?:$|\/))/;
/** Paths a push changes only with the owner's acknowledgement. */
export const CI_WARNED = /^(?:\.github(?:\/|$)|\.husky(?:\/|$)|\.devcontainer(?:\/|$)|\.gitmodules$|\.vscode\/tasks\.json$)/; // (no `.`: a path may hold a line break)
/** A GitHub token's shape (review P6: refused even when it is not a known one). */
export const GITHUB_TOKEN_SHAPE = /(?:^|[^A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,255})(?![A-Za-z0-9_])/;
/** A GitHub token's shape in `text` while masking is on (Stage 13.0g, src/mask-switch.ts; off: never). */
export const githubTokenIn = (text: string): boolean => maskingOn() && GITHUB_TOKEN_SHAPE.test(text);
/** A Git LFS pointer file is smaller than this (its specification). */
const LFS_POINTER_MAX = 1024;
const LFS_POINTER = Buffer.from("version https://git-lfs.github.com/spec/v1\n");
/** A .gitattributes line asking for Git LFS. */
export const LFS_ATTR = /filter\s*=\s*lfs\b/;
export type PushWarning = { kind: "secret_like" | "ci_config" | "large_change"; sha7?: string; path?: string };
const ACK_KINDS = ["secret_like", "ci_config", "large_change"] as const;

// ---- what an answer may show
const visible = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
const cut = (s: string, n: number) => { const a = [...s]; return a.length > n ? `${a.slice(0, n - 1).join("")}…` : s; };
/** A text from the agent's objects as an answer shows it: masked, control characters visible, cut. */
export const shown = (s: string, n: number): string => cut(visible(maskAll(s)), n);

// ---- the server's record (data/push.json)
type Pushed = { name: string; sha: string; at: number };
type Target = { repo: string; confirmedAt: number; branches: Pushed[] };
type Store = { v: 1; projects: Record<string, Target> };
/** data/push.json, read defensively: anything odd is left out (fail closed: that target looks new and is typed again). */
function readStore(file: string): Store {
  const out: Store = { v: 1, projects: {} };
  let j: any;
  try { j = JSON.parse(readFileSync(file, "utf8")); } catch { return out; }
  if (!j || j.v !== 1 || typeof j.projects !== "object" || !j.projects) return out;
  for (const [pid, t] of Object.entries<any>(j.projects)) {
    if (!isPid(pid) || !t || typeof t.repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(t.repo) || !Number.isFinite(t.confirmedAt) || !Array.isArray(t.branches)) continue;
    const branches = t.branches.filter((b: any) => b && isPushBranch(b.name) && typeof b.sha === "string" && HEX40.test(b.sha) && Number.isFinite(b.at)).slice(-PUSH_BRANCHES_KEPT);
    out.projects[pid] = { repo: t.repo, confirmedAt: t.confirmedAt, branches };
  }
  return out;
}
/** A target's mirror folder name: `owner__name.git`, lower case (an owner never has `_`, so `__` is not ambiguous). */
const mirrorName = (repo: string) => `${repo.toLowerCase().replace("/", "__")}.git`;
const isPid = (p: unknown): p is string => typeof p === "string" && (PROJECT_ID.test(p) || p === LEGACY_DEFAULT_ID);

// ---- the bundle's header (review A2: never handed to git unless it is a v2 bundle of exactly that branch)
/**
 * The ref id of a bundle file at `path` whose header is exactly `# v2 git bundle`, at most 1000 prerequisite lines
 * `-<40 hex>[ comment]`, ONE ref line `<40 hex> refs/heads/<branch>`, an empty line, then `PACK` (the header at most
 * 64 KiB). Undefined: anything else (git would read a file that is not a bundle as a path to a repository).
 */
export function bundleHead(path: string, branch: string): string | undefined {
  let fd: number | undefined;
  const buf = Buffer.alloc(HEADER_MAX + 4);
  let n = 0;
  try {
    fd = openSync(path, "r");
    for (let got = 1; got > 0 && n < buf.length; n += got) got = readSync(fd, buf, n, buf.length - n, null);
  } catch { return undefined; } finally { if (fd !== undefined) { try { closeSync(fd); } catch {} } }
  const b = buf.subarray(0, n);
  const end = b.indexOf("\n\n");
  if (end < 0 || end + 2 > HEADER_MAX || b.toString("latin1", end + 2, end + 6) !== "PACK") return undefined;
  const lines = b.toString("latin1", 0, end).split("\n");
  if (lines[0] !== "# v2 git bundle") return undefined;
  let i = 1, prereqs = 0;
  for (; i < lines.length && lines[i]!.startsWith("-"); i++) {
    if (++prereqs > 1000 || !/^-[0-9a-f]{40}(?: [^\n]*)?$/.test(lines[i]!)) return undefined;
  }
  if (i !== lines.length - 1) return undefined; // exactly one ref line
  const m = /^([0-9a-f]{40}) refs\/heads\/(.+)$/.exec(lines[i]!);
  return m && m[2] === branch ? m[1] : undefined;
}

/**
 * A file's bytes read through one descriptor that never follows a link and never waits (O_NOFOLLOW | O_NONBLOCK):
 * only a regular file of the server's with one link, at most `max` bytes. Undefined: anything else.
 */
export function readPlainFile(path: string, max: number): Buffer | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, fsc.O_RDONLY | fsc.O_NOFOLLOW | fsc.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.() || st.size > max) return undefined;
    const buf = Buffer.alloc(st.size);
    let n = 0;
    for (let got = 1; got > 0 && n < buf.length; n += got) got = readSync(fd, buf, n, buf.length - n, null);
    return n === st.size ? buf : undefined;
  } catch { return undefined; } finally { if (fd !== undefined) { try { closeSync(fd); } catch {} } }
}

// ---- what git says, parsed strictly
const lines = (s: string) => s.split("\n").filter((l) => l !== "");
/** ls-remote's ids of exactly these branch names (it matches tails: `x/refs/heads/b` is not `b`). */
export function lsRemoteHeads(out: string, names: readonly string[]): Map<string, string> {
  const got = new Map<string, string>();
  for (const l of lines(out)) {
    const m = /^([0-9a-f]{40})\trefs\/heads\/([^\t]+)$/.exec(l);
    if (m && names.includes(m[2]!) && !got.has(m[2]!)) got.set(m[2]!, m[1]!);
  }
  return got;
}
/** diff-tree -r -z --raw --numstat: the new blob ids by path, the paths, the lines added and removed. */
export function parseDiffstat(out: string): { paths: string[]; blobs: Map<string, string>; added: number; removed: number } | undefined {
  const f = out.split("\0");
  const blobs = new Map<string, string>(), paths: string[] = [];
  let added = 0, removed = 0, i = 0;
  for (; i < f.length && f[i]!.startsWith(":"); i += 2) {
    const m = /^:[0-7]{6} [0-7]{6} [0-9a-f]{40} ([0-9a-f]{40}) [ACDMTUX]$/.exec(f[i]!);
    if (!m || f[i + 1] === undefined) return undefined;
    paths.push(f[i + 1]!);
    if (!/^0{40}$/.test(m[1]!)) blobs.set(m[1]!, f[i + 1]!);
  }
  for (; i < f.length; i++) {
    if (f[i] === "") continue;
    const m = /^(-|\d+)\t(-|\d+)\t/.exec(f[i]!);
    if (!m) return undefined;
    added += m[1] === "-" ? 0 : Number(m[1]);
    removed += m[2] === "-" ? 0 : Number(m[2]);
  }
  return { paths, blobs, added, removed };
}
/** log -z with six NUL-separated fields per commit. */
function parseLog(out: string): { sha7: string; subject: string; author: string; authorEmail: string; committer: string; committerEmail: string }[] | undefined {
  const f = out.split("\0");
  if (f.at(-1) === "") f.pop();
  if (f.length % 6) return undefined;
  const out2 = [];
  for (let i = 0; i < f.length; i += 6) {
    if (!/^[0-9a-f]{4,40}$/.test(f[i]!.replace(/^\n/, ""))) return undefined;
    out2.push({ sha7: f[i]!.replace(/^\n/, "").slice(0, 7), subject: shown(f[i + 1]!, 200), author: shown(f[i + 2]!, 80), authorEmail: shown(f[i + 3]!, 80), committer: shown(f[i + 4]!, 80), committerEmail: shown(f[i + 5]!, 80) });
  }
  return out2;
}
/** A push's porcelain line for refs/heads/<b>: its flag and summary (undefined: none). */
export function porcelainFor(out: string, branch: string): { flag: string; summary: string } | undefined {
  for (const l of lines(out)) {
    const m = /^([ +\-*!=])\t[^\t]*:refs\/heads\/([^\t]+)\t(.*)$/.exec(l);
    if (m && m[2] === branch) return { flag: m[1]!, summary: m[3]! };
  }
  return undefined;
}

// ---- the deps
export type PushSession = {
  /** The session works for another one (meta.parent of any kind): no push (prw_subagent's rule). */
  sub: boolean;
  /** Whether it is busy now (agent.ts sessionOccupied). */
  occupied(): boolean | Promise<boolean>;
  /** Its conversation (notePush writes the entry); absent: no entry (tests). */
  conv?: any;
};
export type PushDeps = {
  /** The switch (Stage 3.5e: `push`, off by default). */
  enabled(): boolean;
  /** The server's host git (createGitHost: the checks, the allowlist, the jail). */
  gitHost: GitHost;
  /** The server's gh read runner (shared with PR watch: one budget). */
  gh: Gh;
  /** The session (a PushError / coded error when there is none). */
  session(sid: string): Promise<PushSession>;
  /** The session's folder: its project's backend and cwd (PiP's: project_unavailable). */
  folderOf(sid: string): Promise<Pick<BranchFolder, "pid" | "runner" | "cwd">>;
  /** $PIAYN_HOME/data (data/push.json). */
  dataDir: string;
  log?: (line: string) => void;
  now?: () => number;
  perHour?: number;
  previewMs?: number;
  /** Tests: how often expired previews are looked for (default a minute). */
  tickMs?: number;
};
export type PushContext = { signal?: AbortSignal; peer?: string };
export type PushBody = { action?: unknown; remote?: unknown; token?: unknown; sha?: unknown; acks?: unknown; retype?: unknown };

type Preview = {
  token: string; stage: "target" | "ready"; sid: string; pid: string; repo: string; remote: "origin" | "upstream"; remotes: string[];
  branch: string; private: boolean; defaultBranch: string; target: "same" | "first" | "changed"; previousRepo?: string;
  sha?: string; remoteSha?: string; baseSha?: string; newBranch?: boolean; ahead?: number; mirror?: string;
  needs: { retype?: "repo" | "branch"; acks: string[] }; warningsHash?: string; expires: number;
  ac: AbortController; answer?: Record<string, unknown>;
  /** (Stage 13.0i) Whether its objects were scanned for secrets (the masking switch as the scan began). */
  scanned?: boolean;
  /** A push of this preview under way (claimed before its first await: a second request with the token is refused at once). */
  pushing?: boolean;
};
type Stage1 = {
  session: PushSession; f: Pick<BranchFolder, "pid" | "runner" | "cwd">; branch: string; remote: "origin" | "upstream"; remotes: string[];
  repo: string; private: boolean; defaultBranch: string; target: "same" | "first" | "changed"; previousRepo?: string; rec?: Target;
};

/** The model's note of a push (the entry's `model`). */
export function pushNoteText(d: { repo: string; branch: string; sha: string; count: number }): string {
  return `[note] The user pushed this folder's branch ${maskExec(d.branch)} (${d.sha.slice(0, 7)}, ${d.count} commit${d.count === 1 ? "" : "s"}) to ${maskExec(d.repo)} on GitHub. Later commits are not pushed until the user pushes again.`;
}
/**
 * A push entry's data as its transcript note shows it (Stage 3.5e: agent.ts's entry view, note code push_done): the
 * repository, the branch, the commit's first 7 hex, the commits and whether the branch was new; undefined when the
 * data is not a push's (nothing is shown).
 */
export function pushNote(d: any): { params: { repo: string; branch: string; sha7: string; count: number; kind: "new" | "ff" }; text: string } | undefined {
  if (!d || typeof d.repo !== "string" || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(d.repo) || !isPushBranch(d.branch) || typeof d.sha !== "string" || !HEX40.test(d.sha)) return undefined;
  if (!Number.isSafeInteger(d.count) || d.count < 0 || typeof d.newBranch !== "boolean") return undefined;
  const repo = maskAll(d.repo), branch = maskAll(d.branch), sha7 = d.sha.slice(0, 7);
  return { params: { repo, branch, sha7, count: d.count, kind: d.newBranch ? "new" : "ff" }, text: `Pushed ${branch} (${sha7}, ${d.count} commit${d.count === 1 ? "" : "s"}${d.newBranch ? ", a new branch" : ""}) to ${repo} on GitHub.` };
}
/** The transcript entry of a push (and the model's note). */
export async function notePush(conv: any, d: { repo: string; branch: string; sha: string; count: number; newBranch: boolean }): Promise<void> {
  const at = Date.now();
  await conv.submit({ type: "write", entry: { kind: PUSH_ENTRY_KIND, data: { ...d, at }, model: [{ role: "user", content: [{ type: "text", text: pushNoteText(d) }], timestamp: at }] } }, BACKGROUND_CONTEXT);
}

/** A failure as push answers it (a PushError, a coded error from the deps, gh's errors); an abort stays an abort. */
function asPushError(e: unknown): unknown {
  if (e instanceof PushError) return e;
  if (e instanceof GhError) {
    if (e.kind === "missing") return refuse(PushError, "push_gh_missing", "gh is not installed for the server", { status: 503 });
    if (e.kind === "signed_out") return refuse(PushError, "push_gh_signed_out", "gh is signed out for the server process (gh auth login)", { status: 503 });
    if (e.kind === "budget" || e.kind === "rate_limited") return refuse(PushError, "push_gh_busy", "GitHub is busy or the server's gh call budget is used up: try again later", { status: 429, params: { retryAfter: 60 } });
    if (e.kind === "not_found") return refuse(PushError, "push_no_access", "gh's account cannot see this repository", { status: 403 });
    if (e.kind === "unsafe_config") return refuse(PushError, "gh_unsafe_config", e.message, { status: 409 });
    if (e.kind === "changed") return refuse(PushError, "gh_changed", e.message, { status: 409 });
    return refuse(PushError, "push_failed", "GitHub could not be asked (see the server log)", { status: 502 });
  }
  const x = e as any;
  if (x && typeof x.status === "number" && typeof x.code === "string" && typeof x.message === "string") return refuse(PushError, x.code, x.message, { status: x.status, params: x.params });
  return e;
}

export type Push = {
  /** The route's one entry: {action: "preview" | "push" | "cancel", …} (400 bad_push for anything else). */
  request(sid: string, body: PushBody, ctx?: PushContext): Promise<Record<string, unknown>>;
  preview(sid: string, o: { remote?: "origin" | "upstream"; token?: string; retype?: string }, ctx?: PushContext): Promise<Record<string, unknown>>;
  push(sid: string, o: { token: string; sha: string; acks?: string[]; retype?: string }, ctx?: PushContext): Promise<Record<string, unknown>>;
  cancel(sid: string, token: string): Promise<{ ok: true; cancelled: boolean }>;
  /**
   * (Stage 9.9f, D477) What piayn pushed of branch `branch` from project `pid`, as data/push.json records it (the
   * target's repository, the commit, when), or undefined: a pull request is made only from a branch piayn pushed.
   */
  pushed(pid: string, branch: string): { repo: string; sha: string; at: number } | undefined;
  /** A removed project: its mirrors and its record go. */
  projectRemoved(pid: string): void;
  /** At start: data/push/tmp and data/push/home emptied; mirrors of unknown projects or of another target removed (never when the project list could not be read). */
  sweep(known: ReadonlySet<string>, unreadable: boolean): void;
  stop(): void;
};

export function createPush(d: PushDeps): Push {
  const gh = d.gitHost;
  const now = d.now ?? Date.now;
  const log = (l: string) => d.log?.(l);
  const storeFile = join(d.dataDir, "push.json");
  const previews = new Map<string, Preview>();
  const locked = new Set<string>();
  /** Refs a cancel or an expiry could not drop while the project's lock was held: project -> mirror -> sessions. */
  const owed = new Map<string, Map<string, Set<string>>>();
  const perHour = d.perHour ?? PUSH_PER_HOUR, previewMs = d.previewMs ?? PUSH_PREVIEW_MS;
  const calls = new RollingWindow(perHour, 3_600_000);

  // ---- limits
  const peek = () => {
    const t = now();
    if (calls.full(t)) throw refuse(PushError, "push_gh_busy", `at most ${perHour} pushes and previews an hour: try again later`, { status: 429, params: { retryAfter: calls.retryAfterSec(t) } });
  };
  const spend = () => { peek(); calls.add(now()); };
  const lock = async <T>(pid: string, f: () => Promise<T>): Promise<T> => {
    // (a preview just replaced or cancelled lets go within moments: wait for that, not for a real one)
    for (let i = 0; locked.has(pid) && i < 40; i++) await Bun.sleep(50);
    if (locked.has(pid)) throw refuse(PushError, "push_running", "a push or preview of this project is running", { status: 409 });
    locked.add(pid);
    try { return await f(); } finally { locked.delete(pid); payOwed(pid); }
  };
  const payOwed = (pid: string) => {
    const m = owed.get(pid);
    if (!m) return;
    owed.delete(pid);
    for (const [mirror, sids] of m) if (sids.size) void dropRefs(pid, mirror, [...sids]);
  };

  // ---- folders
  const pushDir = gh.pushDir;
  const projectDir = (pid: string) => { if (!isPid(pid)) throw refuse(PushError, "project_unavailable", "this session has no project", { status: 409, params: { reason: "project_removed" } }); return join(pushDir, pid); };
  const mirrorOf = (pid: string, repo: string) => join(projectDir(pid), mirrorName(repo));
  const rand = () => randomBytes(16).toString("hex");
  /** A mirror ready for a host step: checked (lstat allowlist, config, size), else removed and made again. */
  const ensureMirror = async (pid: string, mirror: string, signal: AbortSignal): Promise<{ size: number; made: boolean }> => {
    ownFolder(pushDir);
    ownFolder(projectDir(pid));
    let st: { problem?: string; size: number } | undefined;
    try { lstatSync(mirror); st = mirrorState(mirror); } catch {}
    if (st && !st.problem && st.size <= PUSH_MIRROR_MAX) return { size: st.size, made: false };
    if (st) {
      log(`push: mirror of project ${pid} made again (${st.problem ?? "over its size"})`);
      rmSync(mirror, { recursive: true, force: true });
    }
    const r = await gh.host("init", gitHostArgs.init(mirror), { signal });
    if (r.code !== 0) { logFail("init", r); throw failed(); }
    writeFileAtomic(join(mirror, "config"), MIRROR_CONFIG);
    const again = mirrorState(mirror);
    if (again.problem) { rmSync(mirror, { recursive: true, force: true }); throw failed(); }
    return { size: again.size, made: true };
  };
  /** Before a host step on a mirror that exists: the allowlist again (a problem now is never repaired mid-preview). */
  const checkMirror = (mirror: string) => {
    const st = mirrorState(mirror);
    if (st.problem) { log(`push: mirror ${mirror.slice(pushDir.length + 1)} refused (${st.problem}); it is made again at the next preview`); rmSync(mirror, { recursive: true, force: true }); throw refuse(PushError, "push_expired", "the preview is gone: preview again", { status: 409 }); }
    if (st.size > PUSH_MIRROR_MAX) { rmSync(mirror, { recursive: true, force: true }); throw refuse(PushError, "push_too_large", "the repository is too large to push from here", { status: 413 }); }
    return st;
  };
  const failed = () => refuse(PushError, "push_failed", "git failed (see the server log)", { status: 502 });
  const logFail = (what: string, r: GitResult | RunResult) => log(`push: ${what} failed (${r.code ?? ("timedOut" in r && r.timedOut ? "timeout" : "killed")}): ${said(r.stderr) || "no message"}`);
  /** A jail step that ran out of time or was killed (its address space, a signal): git failed, not the agent's objects (review fix). */
  const jailFailure = (what: string, r: GitResult): PushError | undefined => {
    if (r.code !== null || r.large || r.stopped) return undefined;
    logFail(what, r);
    return refuse(PushError, "push_failed", r.timedOut ? "git took too long: try again" : "git failed (see the server log)", { status: 502 });
  };

  // ---- the project's git (the agent's repository: only ever project-runner.ts git(), in the session's folder)
  const sbGit = (f: Stage1["f"], args: string[], signal?: AbortSignal, more: { timeoutMs?: number; maxBytes?: number; stdoutTo?: string } = {}) =>
    projectGit(f.runner, f.cwd, args, { env: { GIT_NO_LAZY_FETCH: "1" }, net: false, timeoutMs: more.timeoutMs ?? 10_000, maxBytes: more.maxBytes ?? 4096, signal, ...(more.stdoutTo ? { stdoutTo: more.stdoutTo } : {}) });

  // ---- stage 1
  const stage1 = async (sid: string, remoteWanted: "origin" | "upstream" | undefined, signal: AbortSignal | undefined, consume: boolean): Promise<Stage1> => {
    if (!d.enabled()) throw refuse(PushError, "push_off", "Push is turned off (Settings > Extensions)", { status: 409 });
    const session = await d.session(sid);
    const f = await d.folderOf(sid);
    if (session.sub) throw refuse(PushError, "push_subagent", "this session works for another one: push from that session", { status: 409 });
    gh.check(false);
    if (await session.occupied()) throw refuse(PushError, "push_busy", "the session is working: push when it is done", { status: 409 });
    if (consume) spend(); else peek();
    projectDir(f.pid);
    // the branch, whole (review B8: --short says heads/<b> when a tag has the same name)
    const head = await sbGit(f, ["symbolic-ref", "--quiet", "HEAD"], signal);
    const full = head.code === 0 ? head.stdout.trim() : "";
    if (!full.startsWith("refs/heads/")) throw refuse(PushError, "push_detached", "the folder is not on a branch", { status: 409 });
    const branch = full.slice("refs/heads/".length);
    if (!isPushBranch(branch)) throw refuse(PushError, "push_branch_name", "push takes branch names of ASCII letters, digits and . _ / - (at most 100)", { status: 400 });
    // the remotes: github.com only
    const urls: Record<string, string> = {};
    for (const name of ["origin", "upstream"] as const) {
      const r = await sbGit(f, ["remote", "get-url", name], signal);
      if (r.code === 0 && r.stdout.trim()) urls[name] = r.stdout.trim();
    }
    const refs = Object.fromEntries(Object.entries(urls).map(([k, v]) => [k, parseRemote(v)]));
    const remotes = (["origin", "upstream"] as const).filter((k) => refs[k] && refHost(refs[k]!) === undefined);
    const remote = remoteWanted ?? (urls.origin !== undefined ? "origin" : "upstream");
    const ref = refs[remote];
    if (!ref) throw refuse(PushError, "push_no_remote", `the folder has no GitHub remote "${remote}"`, { status: 404, params: { remote } });
    if (refHost(ref) !== undefined) throw refuse(PushError, "push_host_unsupported", "push goes to github.com only", { status: 409, params: { host: maskAll(refHost(ref)!) } });
    // GitHub's view (gh, the shared read runner)
    let info: any;
    try { info = JSON.parse(await d.gh(ghArgs.repo(ref.repo), signal)); } catch (e) { if (signal?.aborted) throw signal.reason; if (e instanceof SyntaxError) throw refuse(PushError, "push_failed", "GitHub's answer could not be read", { status: 502 }); throw asPushError(e); }
    const repo = typeof info?.full_name === "string" ? info.full_name : "";
    if (!sameRepo(repo, ref.repo)) throw refuse(PushError, "push_moved", "GitHub names this repository differently now (renamed or moved): update the remote", { status: 409, params: { repo: maskAll(ref.repo) } });
    if (!(info?.permissions?.push === true || info?.permissions?.admin === true)) throw refuse(PushError, "push_no_access", "gh's account cannot push to this repository", { status: 403 });
    if (info?.archived === true) throw refuse(PushError, "push_archived", "the repository is archived", { status: 409 });
    if (Number(info?.size) * 1024 > PUSH_MIRROR_MAX) throw refuse(PushError, "push_too_large", "the repository is too large to push from here", { status: 413 });
    const defaultBranch = typeof info?.default_branch === "string" ? info.default_branch : "";
    if (!defaultBranch || defaultBranch.length > 100 || !/^[A-Za-z0-9._/-]+$/.test(defaultBranch)) throw refuse(PushError, "push_failed", "GitHub's default branch could not be read", { status: 502 });
    if (branch.toLowerCase() === defaultBranch.toLowerCase()) throw refuse(PushError, "push_default_branch", "push never goes to the default branch: use another branch and a pull request", { status: 409, params: { branch: defaultBranch } });
    const rec = readStore(storeFile).projects[f.pid];
    const target = !rec ? "first" : sameRepo(rec.repo, ref.repo) ? "same" : "changed";
    return { session, f, branch, remote, remotes, repo: ref.repo, private: info?.private === true, defaultBranch, target, previousRepo: target === "changed" ? rec!.repo : undefined, rec };
  };

  const keep = (p: Preview) => {
    const old = previews.get(p.sid);
    if (old && old !== p) { old.ac.abort(refuse(PushError, "push_expired", "replaced by a newer preview", { status: 409 })); }
    previews.delete(p.sid);
    // at most PUSH_PREVIEWS_MAX: the oldest goes
    while (previews.size >= PUSH_PREVIEWS_MAX) { const [k, v] = previews.entries().next().value!; v.ac.abort(refuse(PushError, "push_expired", "replaced", { status: 409 })); previews.delete(k); }
    previews.set(p.sid, p);
  };

  // ---- stage 2
  const stage2 = async (p: Preview, s: Stage1, signal: AbortSignal): Promise<Record<string, unknown>> => {
    const mirror = mirrorOf(s.f.pid, s.repo);
    return lock(s.f.pid, async () => {
      const bundle = join(gh.tmpDir, `${rand()}.bundle`), q = join(gh.tmpDir, `q-${rand()}`);
      owed.get(s.f.pid)?.forEach((sids) => sids.delete(p.sid)); // (this fetch writes them again)
      let fetched = false;
      try {
        ownFolder(pushDir);
        ownFolder(gh.tmpDir);
        ownFolder(projectDir(s.f.pid));
        // two mirrors a project at most: this target's and the recorded target's (until a push confirms the change)
        for (const n of readdirSync(projectDir(s.f.pid))) if (n !== mirrorName(s.repo) && (!s.rec || n !== mirrorName(s.rec.repo))) rmSync(join(projectDir(s.f.pid), n), { recursive: true, force: true });
        const m0 = await ensureMirror(s.f.pid, mirror, signal);
        // what GitHub has now
        checkMirror(mirror);
        const ls = await gh.host("lsRemote", gitHostArgs.lsRemote(gh.remote, s.repo, s.branch, s.defaultBranch), { gitDir: mirror, signal });
        if (ls.code !== 0) throw remoteFailure("ls-remote", ls);
        const heads = lsRemoteHeads(ls.stdout, [s.branch, s.defaultBranch]);
        const remoteSha = heads.get(s.branch), baseSha = heads.get(s.defaultBranch);
        const ours = s.target === "same" && s.rec?.branches.some((b) => b.name === s.branch);
        if (remoteSha && !ours) throw refuse(PushError, "push_branch_exists", "the branch is on GitHub already and piayn did not push it from this project: push it from a terminal, or use a new branch", { status: 409, params: { branch: s.branch } });
        if (!baseSha) throw refuse(PushError, "push_empty_remote", "the repository on GitHub has no default branch yet (an empty repository): push its first commit from a terminal", { status: 409 });
        if (m0.size > PUSH_MIRROR_MAX) throw refuse(PushError, "push_too_large", "the repository is too large to push from here", { status: 413 });
        checkMirror(mirror);
        fetched = true;
        const fr = await gh.host("fetchRemote", gitHostArgs.fetchRemote(gh.remote, s.repo, p.sid, remoteSha ? s.branch : undefined, s.defaultBranch), { gitDir: mirror, signal });
        if (fr.code !== 0) throw remoteFailure("fetch", fr);
        checkMirror(mirror);
        // a quarantine repository: the jail's only writable place
        const qi = await gh.host("init", gitHostArgs.init(q), { signal });
        if (qi.code !== 0) { logFail("init", qi); throw failed(); }
        const jail = (step: Parameters<GitHost["jail"]>[0], args: string[], more: { bundle?: string; stdin?: string | Uint8Array; consume?: (c: Uint8Array) => Promise<boolean | void> } = {}) =>
          gh.jail(step, args, { q, mirror, signal, ...more });
        for (const x of [remoteSha, baseSha]) {
          if (!x) continue;
          const r = await jail("revParse", gitHostArgs.revParse(x));
          if (r.code !== 0 || r.stdout.trim() !== x) { logFail("rev-parse of the remote", r); throw failed(); }
        }
        // the folder's commit (only to choose the words: the mirror's checks below decide)
        const L = await sbGit(s.f, ["rev-parse", "--verify", "--quiet", `refs/heads/${s.branch}^{commit}`], signal);
        const local = L.code === 0 ? L.stdout.trim() : "";
        if (!HEX40.test(local)) throw refuse(PushError, "push_no_commits", "the folder's branch has no commit yet", { status: 409 });
        if (local === remoteSha) throw refuse(PushError, "push_up_to_date", "GitHub has this commit already", { status: 409 });
        if (remoteSha && (await sbGit(s.f, ["merge-base", "--is-ancestor", local, remoteSha], signal)).code === 0) throw refuse(PushError, "push_behind", "the folder's branch is behind GitHub's: pull first", { status: 409 });
        if (!remoteSha && (await sbGit(s.f, ["merge-base", "--is-ancestor", local, baseSha], signal)).code === 0) throw refuse(PushError, "push_no_commits", "the branch has no commits beyond the default branch", { status: 409 });
        const excl: string[] = [];
        for (const x of [remoteSha, baseSha]) if (x && (await sbGit(s.f, ["cat-file", "-e", `${x}^{commit}`], signal)).code === 0) excl.push(x);
        // the bundle: written by the server from the project git's stdout (removed in finally, whatever happened)
        const b = await sbGit(s.f, ["bundle", "create", "--quiet", "-", `refs/heads/${s.branch}`, ...excl.map((x) => `^${x}`)], signal, { timeoutMs: 300_000, maxBytes: PUSH_BUNDLE_MAX, stdoutTo: bundle });
        if (b.truncated) throw refuse(PushError, "push_too_large", "the commits to push are too large to push from here", { status: 413 });
        if (b.code !== 0) {
          if (/empty bundle/i.test(b.stderr)) throw refuse(PushError, "push_up_to_date", "GitHub has this commit already", { status: 409 });
          logFail("bundle create", b);
          throw failed();
        }
        let bst;
        try { bst = lstatSync(bundle); } catch {}
        if (!bst || !bst.isFile() || bst.isSymbolicLink() || bst.nlink !== 1 || bst.uid !== process.getuid?.()) throw refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 });
        const cand = bundleHead(bundle, s.branch);
        if (!cand) throw refuse(PushError, "push_bad_objects", "the commits could not be read (not a bundle of the branch)", { status: 422 });
        // the jail: the bundle checked strictly into q (one pack), then q's files checked on the host
        const fb = await jail("fetchBundle", gitHostArgs.fetchBundle(bundle, s.branch), { bundle });
        if (fb.code !== 0) {
          const jf = jailFailure("bundle fetch", fb);
          if (jf) throw jf;
          logFail("bundle fetch", fb);
          if (/lacks these prerequisite/i.test(fb.stderr)) throw refuse(PushError, "push_not_ff", "GitHub's branch moved: pull and preview again", { status: 409 });
          throw refuse(PushError, "push_bad_objects", "the commits did not pass git's checks", { status: 422 });
        }
        const qp = quarantinePack(q);
        if (typeof qp === "string") { log(`push: quarantine refused (${qp})`); throw refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 }); }
        // the index's bytes now, before any other jail step runs with q writable (review fix: never a path the jail
        // could have made a link, a FIFO or a device by the time the host reads it)
        const idx = qp ? readPlainFile(qp.idx, PUSH_BUNDLE_MAX) : undefined;
        if (qp && !idx) { log("push: quarantine refused (its index is not a plain file of the server's)"); throw refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 }); }
        if (m0.size + (qp?.size ?? 0) > PUSH_MIRROR_MAX) throw refuse(PushError, "push_too_large", "the repository is too large to push from here", { status: 413 });
        const rp = await jail("revParse", gitHostArgs.revParse(cand));
        const rpf = jailFailure("rev-parse", rp);
        if (rpf) throw rpf;
        const sha = rp.code === 0 ? rp.stdout.trim() : "";
        if (!HEX40.test(sha)) throw refuse(PushError, "push_bad_objects", "the branch does not name a commit", { status: 422 });
        if (sha === remoteSha) throw refuse(PushError, "push_up_to_date", "GitHub has this commit already", { status: 409 });
        const nots = [remoteSha, baseSha].filter((x): x is string => !!x);
        let base: string;
        if (remoteSha) {
          const a = await jail("isAncestor", gitHostArgs.isAncestor(remoteSha, sha));
          if (a.code !== 0) throw refuse(PushError, "push_not_ff", "the push would not be a fast-forward of GitHub's branch: pull (rebase or merge) and preview again", { status: 409 });
          base = remoteSha;
        } else {
          const mb = await jail("mergeBase", gitHostArgs.mergeBase(sha, baseSha));
          base = mb.code === 0 ? mb.stdout.trim() : "";
          if (!HEX40.test(base)) throw refuse(PushError, "push_unrelated", "the branch shares no history with the repository on GitHub", { status: 409 });
        }
        const roots = await jail("roots", gitHostArgs.roots(sha, nots));
        if (roots.code !== 0) { logFail("rev-list", roots); throw failed(); }
        if (lines(roots.stdout).length) throw refuse(PushError, "push_unrelated", "the push would add a commit with no parent (a new history)", { status: 409 });
        const cnt = await jail("count", gitHostArgs.count(sha, nots));
        const ahead = cnt.code === 0 && /^\d+\n?$/.test(cnt.stdout) ? Number(cnt.stdout) : NaN;
        if (!(ahead >= 1)) { logFail("rev-list --count", cnt); throw failed(); }
        const lg = await jail("log", gitHostArgs.log(sha, nots));
        const commits = lg.code === 0 ? parseLog(lg.stdout) : undefined;
        if (!commits) { logFail("log", lg); throw failed(); }
        const ds = await jail("diffstat", gitHostArgs.diffstat(base, sha));
        const stat = ds.code === 0 && !ds.large ? parseDiffstat(ds.stdout) : undefined;
        if (!stat) { logFail("diff-tree", ds); throw failed(); }
        const ci = stat.paths.filter((x) => CI_REFUSED.test(x));
        if (ci.length) throw refuse(PushError, "push_ci_files", "the push changes GitHub Actions workflows or actions: push those from a terminal", { status: 409, params: { paths: ci.slice(0, 10).map((x) => shown(x, 300)) } });
        // (Stage 3.7x) a new branch that starts from an older commit of the default branch: GitHub runs the PUSHED commit's
        // workflows, so they (and the actions) must be the default branch's as they are now — not what that older commit
        // had (since changed or removed on the default branch); the other config files there differ: warned. (A
        // fast-forward of a piayn-pushed branch: its diff is against what GitHub has on that branch already.)
        let tip: string[] = [];
        if (!remoteSha && base !== baseSha) {
          const cp = await jail("ciPaths", gitHostArgs.ciPaths(baseSha, sha));
          if (cp.code !== 0 || cp.large) { logFail("diff-tree of the CI paths", cp); throw failed(); }
          tip = cp.stdout.split("\0").filter(Boolean);
          const stale = tip.filter((x) => CI_REFUSED.test(x));
          if (stale.length) throw refuse(PushError, "push_ci_files", "the branch's GitHub Actions workflows or actions are not the default branch's (it starts from an older commit): rebase it onto the default branch, or push it from a terminal", { status: 409, params: { paths: stale.slice(0, 10).map((x) => shown(x, 300)), stale: 1 } });
        }
        const warnings: PushWarning[] = [];
        for (const x of new Set([...stat.paths, ...tip])) if (CI_WARNED.test(x) && warnings.filter((w) => w.kind === "ci_config").length < 20) warnings.push({ kind: "ci_config", path: shown(x, 300) });
        const lines2 = stat.added + stat.removed;
        if ((stat.paths.length > 50 && stat.paths.length > 50 * ahead) || (lines2 > 5000 && lines2 > 5000 * ahead)) warnings.push({ kind: "large_change" });
        // every object the push adds must be IN the bundle's pack (review B1 (b)), then each is scanned. (No pack at all:
        // git fetched nothing, the branch is whole in this target's mirror already: see quarantinePack)
        const ob = await jail("objects", gitHostArgs.objects(sha, nots));
        if (ob.code !== 0 || ob.large) { if (ob.large) throw refuse(PushError, "push_too_large", "the commits to push are too large to push from here", { status: 413 }); logFail("rev-list --objects", ob); throw failed(); }
        const ids = lines(ob.stdout).map((l) => l.split(" ", 1)[0]!); // (a git before 2.24 names each object after its id: never read)
        if (!ids.every((x) => HEX40.test(x))) throw failed();
        if (qp && idx) {
          const pi = await jail("packIndex", gitHostArgs.packIndex(), { stdin: idx });
          const pif = jailFailure("show-index", pi);
          if (pif) throw pif;
          if (pi.code !== 0 || pi.large) { logFail("show-index", pi); throw refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 }); }
          const inPack = new Set<string>();
          for (const l of lines(pi.stdout)) { const m = /^\d+ ([0-9a-f]{40})(?: \([0-9a-f]{8}\))?$/.exec(l); if (!m) throw refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 }); inPack.add(m[1]!); }
          if (!ids.every((x) => inPack.has(x))) {
            log(`push: session ${p.sid}: the bundle leans on objects it does not carry (refused)`);
            throw refuse(PushError, "push_bad_objects", "the commits need objects the bundle does not carry", { status: 422 });
          }
        }
        const scanned = maskingOn();
        const scan = await scanObjects(ids, stat.blobs, scanned, jail);
        if (scan.refusal) throw scan.refusal;
        warnings.push(...scan.warnings);
        // the branch's name and the acknowledgements
        const needs: Preview["needs"] = { ...(PUSH_GUARDED_BRANCHES.test(s.branch) ? { retype: "branch" as const } : {}), acks: [...new Set(warnings.map((w) => w.kind))] };
        // all passed: q's pack into the mirror (then q goes in finally); q checked again, the jail ran meanwhile
        const again = quarantinePack(q);
        if (typeof again === "string" || (again?.name ?? null) !== (qp?.name ?? null)) throw refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 });
        if (again) for (const [from, ext] of [[again.pack, "pack"], [again.idx, "idx"]] as const) {
          const to = join(mirror, "objects", "pack", `${again.name}.${ext}`);
          let there = false;
          try { lstatSync(to); there = true; } catch {}
          if (!there) renameSync(from, to);
        }
        checkMirror(mirror);
        const expires = now() + previewMs;
        Object.assign(p, { stage: "ready", sha, remoteSha, baseSha, newBranch: !remoteSha, ahead, mirror, needs, expires, scanned,
          warningsHash: createHash("sha256").update(JSON.stringify(warnings)).digest("hex") });
        const answer = {
          stage: "ready", token: p.token, repo: s.repo, remote: s.remote, remotes: s.remotes, private: s.private, defaultBranch: s.defaultBranch, branch: s.branch, sha,
          newBranch: !remoteSha, target: s.target, ...(s.previousRepo ? { previousRepo: s.previousRepo } : {}), ahead, commits: commits.slice(0, 20), more: Math.max(0, ahead - Math.min(20, commits.length)),
          diffstat: { files: stat.paths.length, added: stat.added, removed: stat.removed }, warnings, needs, expiresAt: expires,
        };
        p.answer = answer;
        return answer;
      } finally {
        // a preview that did not get ready (refused, failed, cancelled, aborted): its refs in the mirror go now, under
        // this lock (review fix: never beside another flow's ref transaction), with no signal (it may be aborted)
        if (fetched && p.stage !== "ready") { try { if (!mirrorState(mirror).problem) await gh.host("dropRefs", gitHostArgs.dropRefs(), { gitDir: mirror, stdin: dropRefsInput([p.sid]) }); } catch {} }
        rmSync(bundle, { force: true });
        rmSync(q, { recursive: true, force: true });
      }
    });
  };

  /** What a GitHub step's failure means (git's words only in the log). */
  const remoteFailure = (what: string, r: GitResult): PushError => {
    logFail(what, r);
    if (r.timedOut) return refuse(PushError, "push_failed", "GitHub took too long", { status: 502 });
    if (/GH008/.test(r.stderr)) return refuse(PushError, "push_lfs", "the commits use Git LFS: push them from a terminal with git-lfs", { status: 409 });
    if (/Authentication failed|could not read Username|HTTP 401|terminal prompts disabled|invalid credentials/i.test(r.stderr)) return refuse(PushError, "push_gh_signed_out", "GitHub refused gh's login (gh auth login, or check gh auth status)", { status: 503 });
    if (/HTTP 403|Permission to .* denied|403 Forbidden/i.test(r.stderr)) return refuse(PushError, "push_no_access", "gh's account cannot push to this repository", { status: 403 });
    if (/not found|HTTP 404/i.test(r.stderr)) return refuse(PushError, "push_no_access", "gh's account cannot see this repository", { status: 403 });
    return refuse(PushError, "push_failed", "GitHub could not be reached (see the server log)", { status: 502 });
  };

  /**
   * cat-file --batch over every new object, read as a stream: each header's size checked BEFORE its content is read
   * (over PUSH_OBJECT_MAX, or past PUSH_SCAN_MAX in all: unscannable), each object scanned with a pause between them.
   * (Stage 13.0i) `secrets` false (the masking switch is off): nothing is scanned for secrets, so no size refuses the
   * push. Git LFS alone is looked for, in what can show it (lfsCandidates), read in parts of PUSH_SCAN_MAX; the other
   * objects are not read.
   */
  const scanObjects = async (all: string[], blobPaths: Map<string, string>, secretsToo: boolean, jail: (step: "batchCheck" | "catBatch", args: string[], more: { stdin: string; consume?: (c: Uint8Array) => Promise<boolean | void> }) => Promise<GitResult>): Promise<{ refusal?: PushError; warnings: PushWarning[] }> => {
    const warnings: PushWarning[] = [];
    const secrets: { sha7: string; path?: string }[] = [];
    let refusal: PushError | undefined, total = 0, seen = 0;
    let pending = Buffer.alloc(0);
    let want: { id: string; type: string; size: number } | undefined;
    const attrs = new Set([...blobPaths].filter(([, path]) => path === ".gitattributes" || path.endsWith("/.gitattributes")).map(([id]) => id));
    const where = (id: string) => ({ sha7: id.slice(0, 7), ...(blobPaths.has(id) ? { path: shown(blobPaths.get(id)!, 300) } : {}) });
    const one = async (id: string, type: string, body: Buffer) => {
      seen++;
      let text: string;
      if (type === "tree") {
        // the names (a file name can be a secret too); the ids between them are binary
        const names: string[] = [];
        for (let i = 0; i < body.length;) { const sp = body.indexOf(0x20, i), nul = body.indexOf(0, sp); if (sp < 0 || nul < 0) break; names.push(body.toString("utf8", sp + 1, nul)); i = nul + 21; }
        text = names.join("\n");
      } else text = body.toString("utf8");
      if (type === "blob" && body.subarray(0, LFS_POINTER.length).equals(LFS_POINTER)) { refusal ??= refuse(PushError, "push_lfs", "the commits use Git LFS: push them from a terminal with git-lfs", { status: 409, params: { where: [where(id)] } }); return; }
      if (attrs.has(id) && LFS_ATTR.test(text)) { refusal ??= refuse(PushError, "push_lfs", "the commits use Git LFS: push them from a terminal with git-lfs", { status: 409, params: { where: [where(id)] } }); return; }
      const c = checkSecrets(text);
      if (c === "unscannable") { refusal ??= refuse(PushError, "push_unscannable", "an object could not be scanned for secrets", { status: 422, params: where(id) }); return; }
      if (c === "secret" || githubTokenIn(text)) { if (secrets.length < 20) secrets.push(where(id)); return; }
      if (await secretLike(text)) { if (warnings.filter((w) => w.kind === "secret_like").length < 20) warnings.push({ kind: "secret_like", ...where(id) }); }
    };
    const consume = async (chunk: Uint8Array): Promise<boolean> => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
      for (;;) {
        if (refusal) return false;
        if (!want) {
          const nl = pending.indexOf(0x0a);
          if (nl < 0) { if (pending.length > 200) { refusal = refuse(PushError, "push_bad_objects", "the commits could not be read", { status: 422 }); return false; } return true; }
          const h = pending.toString("latin1", 0, nl);
          pending = pending.subarray(nl + 1);
          const m = /^([0-9a-f]{40}) (blob|tree|commit|tag) (\d{1,12})$/.exec(h);
          if (!m) { refusal = refuse(PushError, "push_bad_objects", "an object is missing", { status: 422 }); return false; }
          const size = Number(m[3]);
          // the size first: never read an object past the limits
          if (size > PUSH_OBJECT_MAX) { refusal = refuse(PushError, "push_unscannable", "an object is too large to scan for secrets", { status: 422, params: { sha7: m[1]!.slice(0, 7), ...(blobPaths.has(m[1]!) ? { path: shown(blobPaths.get(m[1]!)!, 300) } : {}) } }); return false; }
          total += size;
          if (secretsToo && total > PUSH_SCAN_MAX) { refusal = refuse(PushError, "push_unscannable", "the commits are too large to scan for secrets", { status: 422 }); return false; }
          want = { id: m[1]!, type: m[2]!, size };
        }
        if (pending.length < want.size + 1) return true;
        const body = pending.subarray(0, want.size);
        pending = pending.subarray(want.size + 1);
        const w = want;
        want = undefined;
        await one(w.id, w.type, Buffer.from(body));
        await new Promise((r) => setImmediate(r)); // (the server's other requests between objects)
      }
    };
    let parts = [all];
    if (!secretsToo) {
      const c = await lfsCandidates(all, attrs, jail);
      if (c instanceof PushError) return { refusal: c, warnings };
      parts = c;
    }
    for (const ids of parts) {
      seen = 0;
      const r = await jail("catBatch", gitHostArgs.catBatch(), { stdin: ids.map((x) => `${x}\n`).join(""), consume });
      if (refusal) return { refusal, warnings };
      const rf = jailFailure("cat-file", r);
      if (rf) return { refusal: rf, warnings };
      if (r.code !== 0 || r.large || seen !== ids.length) { logFail("cat-file", r); return { refusal: secretsToo ? refuse(PushError, "push_unscannable", "the commits could not be scanned", { status: 422 }) : failed(), warnings }; }
    }
    if (secrets.length) return { refusal: refuse(PushError, "push_secret", "the commits hold a secret (a known value, the login token or a GitHub token): remove it from the history", { status: 409, params: { where: secrets.slice(0, 10) } }), warnings };
    return { warnings };
  };

  /**
   * (Stage 13.0i) The objects that can show Git LFS: a blob small enough to be a pointer (LFS_POINTER_MAX) and the pushed
   * .gitattributes files (`attrs`; one over PUSH_OBJECT_MAX is not read), in parts of at most PUSH_SCAN_MAX. From their
   * types and sizes: no content is read. An object that is not there refuses the push, as the scan does.
   */
  const lfsCandidates = async (ids: string[], attrs: ReadonlySet<string>, jail: (step: "batchCheck", args: string[], more: { stdin: string }) => Promise<GitResult>): Promise<string[][] | PushError> => {
    const r = await jail("batchCheck", gitHostArgs.batchCheck(), { stdin: ids.map((x) => `${x}\n`).join("") });
    const rf = jailFailure("cat-file --batch-check", r);
    if (rf) return rf;
    const rows = lines(r.stdout);
    if (r.code !== 0 || r.large || rows.length !== ids.length) { logFail("cat-file --batch-check", r); return failed(); }
    const parts: string[][] = [];
    let room = 0;
    for (const row of rows) {
      const m = /^([0-9a-f]{40}) (blob|tree|commit|tag) (\d{1,12})$/.exec(row);
      if (!m) return refuse(PushError, "push_bad_objects", "an object is missing", { status: 422 });
      const size = Number(m[3]);
      if (m[2] !== "blob" || size > (attrs.has(m[1]!) ? PUSH_OBJECT_MAX : LFS_POINTER_MAX)) continue;
      const cost = size + 64; // (its header line too)
      if (cost > room) { parts.push([]); room = PUSH_SCAN_MAX; }
      parts.at(-1)!.push(m[1]!);
      room -= cost;
    }
    return parts;
  };

  // ---- the API
  const preview: Push["preview"] = async (sid, o, ctx = {}) => {
    let mine: Preview | undefined;
    try {
      if (o.token !== undefined) {
        // the second call after a target check: everything again, and the same target the owner typed
        const p = previews.get(sid);
        if (!p || p.token !== o.token || p.stage !== "target") throw refuse(PushError, "push_no_preview", "no such preview: preview again", { status: 404 });
        mine = p;
        if (now() > p.expires) { previews.delete(sid); throw refuse(PushError, "push_expired", "the preview expired: preview again", { status: 409 }); }
        if (typeof o.retype !== "string" || o.retype.trim().toLowerCase() !== p.repo.toLowerCase()) throw refuse(PushError, "push_retype", "type the repository's owner/name to confirm it", { status: 400 });
        p.expires = Infinity; // (running: the timer leaves it alone; "ready" sets its expiry, review fix)
        const signal = AbortSignal.any([p.ac.signal, ...(ctx.signal ? [ctx.signal] : [])]);
        const s = await stage1(sid, p.remote, signal, true);
        if (!sameRepo(s.repo, p.repo) || s.branch !== p.branch || s.f.pid !== p.pid) { previews.delete(sid); throw refuse(PushError, "push_changed", "the folder's remote or branch changed: preview again", { status: 409 }); }
        return { preview: await stage2(p, s, signal) };
      }
      const ac = new AbortController();
      const signal = AbortSignal.any([ac.signal, ...(ctx.signal ? [ctx.signal] : [])]);
      const s = await stage1(sid, o.remote, signal, false);
      const p: Preview = {
        token: randomBytes(16).toString("base64url"), stage: "target", sid, pid: s.f.pid, repo: s.repo, remote: s.remote, remotes: s.remotes, branch: s.branch,
        private: s.private, defaultBranch: s.defaultBranch, target: s.target, previousRepo: s.previousRepo, needs: { acks: [] }, expires: Infinity, ac,
      };
      keep(p);
      mine = p;
      if (s.target !== "same") {
        p.expires = now() + previewMs;
        p.needs = { retype: "repo", acks: [] };
        return { preview: { stage: "target", token: p.token, repo: s.repo, private: s.private, target: s.target, ...(s.previousRepo ? { previousRepo: s.previousRepo } : {}), needs: p.needs, expiresAt: p.expires } };
      }
      spend();
      return { preview: await stage2(p, s, signal) };
    } catch (e) {
      // a failed preview is gone (a mistyped name may be typed again)
      if (mine && previews.get(sid) === mine && !(e instanceof PushError && e.code === "push_retype")) previews.delete(sid);
      throw asPushError(e);
    }
  };

  const push: Push["push"] = async (sid, o, ctx = {}) => {
    try {
      if (!d.enabled()) throw refuse(PushError, "push_off", "Push is turned off (Settings > Extensions)", { status: 409 });
      const p = previews.get(sid);
      if (!p || p.token !== o.token || p.stage !== "ready" || !p.sha || !p.mirror) throw refuse(PushError, "push_no_preview", "no such preview: preview again", { status: 404 });
      // (Stage 13.0i) made while the masking switch was off and it is on now: its commits were not scanned
      if (now() > p.expires || (maskingOn() && !p.scanned)) { previews.delete(sid); throw refuse(PushError, "push_expired", "the preview expired: preview again", { status: 409 }); }
      if (o.sha !== p.sha) throw refuse(PushError, "push_changed", "the previewed commit is not the one asked for: preview again", { status: 409 });
      const acks = new Set(o.acks ?? []);
      if (!p.needs.acks.every((k) => acks.has(k))) throw refuse(PushError, "push_ack", "acknowledge every warning first", { status: 400, params: { acks: p.needs.acks } });
      if (p.needs.retype === "branch" && o.retype !== p.branch) throw refuse(PushError, "push_retype", "type the branch's name to confirm it", { status: 400 });
      // one push a preview (a double submit, a second tab): claimed here, before any await, so a second request with the
      // token costs no budget, gh call or host git and is not told the branch moved by its own twin (review fix)
      if (p.pushing) throw refuse(PushError, "push_running", "this preview is being pushed", { status: 409 });
      p.pushing = true;
      try { return await pushClaimed(sid, p, ctx); } finally { p.pushing = false; }
    } catch (e) { throw asPushError(e); }
  };
  /** push's steps once the preview is claimed (p.pushing). */
  const pushClaimed = async (sid: string, p: Preview, ctx: PushContext) => {
    try {
      gh.check(true);
      const session = await d.session(sid);
      const f = await d.folderOf(sid);
      if (session.sub) throw refuse(PushError, "push_subagent", "this session works for another one: push from that session", { status: 409 });
      if (f.pid !== p.pid) throw refuse(PushError, "push_changed", "the session's project changed: preview again", { status: 409 });
      if (await session.occupied()) throw refuse(PushError, "push_busy", "the session is working: push when it is done", { status: 409 });
      spend();
      // only the request's own signal: a newer preview or a cancel replaces a preview, never stops a push mid-way (the
      // branch could be on GitHub with nothing recorded)
      const signal = ctx.signal ?? new AbortController().signal;
      return await lock(p.pid, async () => {
        const mirror = p.mirror!, q = join(gh.tmpDir, `q-${rand()}`);
        try {
          ownFolder(pushDir);
          ownFolder(gh.tmpDir);
          checkMirror(mirror);
          const qi = await gh.host("init", gitHostArgs.init(q), { signal });
          if (qi.code !== 0) { logFail("init", qi); throw failed(); }
          const ex = await gh.jail("catExists", gitHostArgs.catExists(p.sha!), { q, mirror, signal });
          if (ex.code !== 0) throw refuse(PushError, "push_expired", "the preview is gone: preview again", { status: 409 });
          // GitHub's view again (access, name)
          let info: any;
          try { info = JSON.parse(await d.gh(ghArgs.repo(p.repo), signal)); } catch (e) { if (signal.aborted) throw signal.reason; if (e instanceof SyntaxError) throw refuse(PushError, "push_failed", "GitHub's answer could not be read", { status: 502 }); throw asPushError(e); }
          if (!sameRepo(info?.full_name, p.repo)) throw refuse(PushError, "push_moved", "GitHub names this repository differently now (renamed or moved): update the remote", { status: 409, params: { repo: maskAll(p.repo) } });
          if (!(info?.permissions?.push === true || info?.permissions?.admin === true)) throw refuse(PushError, "push_no_access", "gh's account cannot push to this repository", { status: 403 });
          if (info?.archived === true) throw refuse(PushError, "push_archived", "the repository is archived", { status: 409 });
          // the branch on GitHub as previewed (reviews A6 / B10), then the push with the one lease form (user decision 3)
          checkMirror(mirror);
          const ls = await gh.host("lsRemote", gitHostArgs.lsRemote(gh.remote, p.repo, p.branch, p.defaultBranch), { gitDir: mirror, signal });
          if (ls.code !== 0) throw remoteFailure("ls-remote", ls);
          if (lsRemoteHeads(ls.stdout, [p.branch]).get(p.branch) !== p.remoteSha) throw refuse(PushError, "push_remote_changed", "the branch on GitHub changed since the preview: preview again", { status: 409 });
          checkMirror(mirror);
          let r: GitResult | undefined, thrown: unknown;
          try { r = await gh.host("push", gitHostArgs.push(gh.remote, p.repo, p.sha!, p.branch, p.remoteSha ?? ""), { gitDir: mirror, signal }); } catch (e) { thrown = e; }
          const line = r && porcelainFor(r.stdout, p.branch);
          if (r && /GH008/.test(r.stderr)) { logFail("push", r); throw refuse(PushError, "push_lfs", "the commits use Git LFS: push them from a terminal with git-lfs", { status: 409 }); }
          if (r && line?.flag === "!") {
            logFail("push", r);
            const reason = /non-fast-forward|fetch first/.test(line.summary) ? "non-fast-forward" : /stale info/.test(line.summary) ? "stale" : /protected/i.test(line.summary) ? "protected" : "other";
            throw refuse(PushError, "push_rejected", "GitHub refused the push", { status: 409, params: { reason } });
          }
          if (!r || r.code !== 0 || !line || !["*", " ", "="].includes(line.flag)) {
            // no clear answer (an abort, a timeout, a lost line): GitHub may have taken it all the same. Asked once more
            // with no signal: the previewed commit there is a push that landed, recorded like any other (review fix)
            let landed = false;
            try {
              checkMirror(mirror);
              const v = await gh.host("lsRemote", gitHostArgs.lsRemote(gh.remote, p.repo, p.branch, p.defaultBranch), { gitDir: mirror });
              landed = v.code === 0 && lsRemoteHeads(v.stdout, [p.branch]).get(p.branch) === p.sha;
            } catch {}
            if (!landed) { if (thrown !== undefined) throw thrown; throw remoteFailure("push", r!); }
            if (r) logFail("push", r);
            log(`push: session ${sid}: the push's answer was ${thrown !== undefined ? "cut off" : "unclear"} but GitHub has the previewed commit: recorded as pushed`);
          }
          // done: the mirror's refs of this session, the record, the note, the log
          try { checkMirror(mirror); await gh.host("dropRefs", gitHostArgs.dropRefs(), { gitDir: mirror, stdin: dropRefsInput([sid]) }); } catch {}
          const store = readStore(storeFile);
          const old = store.projects[p.pid];
          const changed = !old || !sameRepo(old.repo, p.repo);
          const t: Target = changed ? { repo: p.repo, confirmedAt: now(), branches: [] } : old!;
          t.branches = [...t.branches.filter((b) => b.name !== p.branch), { name: p.branch, sha: p.sha!, at: now() }].slice(-PUSH_BRANCHES_KEPT);
          store.projects[p.pid] = t;
          writeFileAtomic(storeFile, `${JSON.stringify(store)}\n`);
          if (changed) dropOtherMirrors(p.pid, mirror);
          if (previews.get(sid) === p) previews.delete(sid);
          if (session.conv) await notePush(session.conv, { repo: p.repo, branch: p.branch, sha: p.sha!, count: p.ahead ?? 0, newBranch: !!p.newBranch }).catch(() => {});
          log(`session ${sid}: pushed ${p.sha!.slice(0, 7)} to ${maskAll(p.repo)}:${maskAll(p.branch)} (${p.ahead} commit${p.ahead === 1 ? "" : "s"}, ${p.remoteSha ? "fast-forward" : "new branch"}) from ${maskAll(ctx.peer ?? "?")}`);
          const seg = (b: string) => b.split("/").map(encodeURIComponent).join("/");
          return { ok: true, pushed: { repo: p.repo, branch: p.branch, sha: p.sha, newBranch: !p.remoteSha, compareUrl: `https://github.com/${p.repo}/compare/${seg(p.defaultBranch)}...${seg(p.branch)}` } };
        } finally { rmSync(q, { recursive: true, force: true }); }
      });
    } catch (e) { throw asPushError(e); }
  };

  /** A changed target confirmed and pushed: the project's other mirrors go (their objects are another repository's). */
  const dropOtherMirrors = (pid: string, keepMirror: string) => {
    let names: string[] = [];
    try { names = readdirSync(projectDir(pid)); } catch {}
    for (const n of names) { const p = join(projectDir(pid), n); if (p !== keepMirror) rmSync(p, { recursive: true, force: true }); }
  };

  const cancel: Push["cancel"] = async (sid, token) => {
    const p = previews.get(sid);
    if (!p || p.token !== token) return { ok: true, cancelled: false };
    p.ac.abort(refuse(PushError, "push_expired", "cancelled", { status: 409 }));
    previews.delete(sid);
    if (p.mirror) await dropRefs(p.pid, p.mirror, [sid]);
    return { ok: true, cancelled: true };
  };
  /** The mirror's refs of these sessions, under the project's lock (review fix); while it is held: owed, dropped at its release. */
  const dropRefs = async (pid: string, mirror: string, sids: string[]) => {
    if (locked.has(pid)) {
      let m = owed.get(pid);
      if (!m) owed.set(pid, (m = new Map()));
      let set = m.get(mirror);
      if (!set) m.set(mirror, (set = new Set()));
      for (const x of sids) set.add(x);
      return;
    }
    await lock(pid, async () => { try { if (!mirrorState(mirror).problem) await gh.host("dropRefs", gitHostArgs.dropRefs(), { gitDir: mirror, stdin: dropRefsInput(sids) }); } catch {} }).catch(() => {});
  };

  const request: Push["request"] = async (sid, body, ctx) => {
    const bad = () => refuse(PushError, "bad_push", "bad push request", { status: 400 });
    if (!body || typeof body !== "object") throw bad();
    const str = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
    if (!str(body.token, 64) || !str(body.retype, 201) || !str(body.sha, 40)) throw bad();
    if (body.remote !== undefined && body.remote !== "origin" && body.remote !== "upstream") throw bad();
    if (body.acks !== undefined && !(Array.isArray(body.acks) && body.acks.length <= ACK_KINDS.length && body.acks.every((a) => (ACK_KINDS as readonly unknown[]).includes(a)))) throw bad();
    if (body.action === "preview") return preview(sid, { remote: body.remote as any, token: body.token as string | undefined, retype: body.retype as string | undefined }, ctx);
    if (body.action === "push") {
      if (typeof body.token !== "string" || typeof body.sha !== "string" || !HEX40.test(body.sha)) throw bad();
      return push(sid, { token: body.token, sha: body.sha, acks: body.acks as string[] | undefined, retype: body.retype as string | undefined }, ctx);
    }
    if (body.action === "cancel") { if (typeof body.token !== "string") throw bad(); return cancel(sid, body.token); }
    throw bad();
  };

  // expired previews: their refs go (a minute's timer)
  const timer = setInterval(() => {
    const t = now();
    for (const [sid, p] of [...previews]) {
      if (t <= p.expires) continue;
      previews.delete(sid);
      p.ac.abort(refuse(PushError, "push_expired", "expired", { status: 409 }));
      if (p.mirror) void dropRefs(p.pid, p.mirror, [sid]);
    }
  }, d.tickMs ?? 60_000);
  (timer as any).unref?.();

  const projectRemoved: Push["projectRemoved"] = (pid) => {
    if (!isPid(pid)) return;
    for (const [sid, p] of [...previews]) if (p.pid === pid) { p.ac.abort(refuse(PushError, "push_expired", "project removed", { status: 409 })); previews.delete(sid); }
    rmSync(join(pushDir, pid), { recursive: true, force: true });
    const store = readStore(storeFile);
    if (store.projects[pid]) { delete store.projects[pid]; try { writeFileAtomic(storeFile, `${JSON.stringify(store)}\n`); } catch {} }
  };

  const sweep: Push["sweep"] = (known, unreadable) => {
    // (data/push itself first: a link there is never followed)
    try { ownFolder(pushDir); for (const dir of [gh.tmpDir, gh.homeDir]) { rmSync(dir, { recursive: true, force: true }); ownFolder(dir); } } catch (e) { log(`push: ${(e as Error).message}`); return; }
    if (unreadable) { log("push: the project list could not be read: no mirror is removed"); return; }
    const store = readStore(storeFile);
    // (RV2 #11) a removed project's record a push that was running wrote again
    const gone = Object.keys(store.projects).filter((k) => !known.has(k));
    for (const k of gone) delete store.projects[k];
    if (gone.length) try { writeFileAtomic(storeFile, `${JSON.stringify(store)}\n`); } catch {}
    let names: string[] = [];
    try { names = readdirSync(pushDir); } catch {}
    for (const n of names) {
      if (n === "tmp" || n === "home") continue;
      const p = join(pushDir, n);
      if (!isPid(n) || !known.has(n)) { rmSync(p, { recursive: true, force: true }); continue; }
      const rec = store.projects[n];
      let mirrors: string[] = [];
      try { mirrors = readdirSync(p); } catch {}
      // (a mirror of a target confirmed but never pushed goes at the next start: the record names the target)
      for (const m of mirrors) if (!rec || m !== mirrorName(rec.repo)) rmSync(join(p, m), { recursive: true, force: true });
    }
  };

  const pushed: Push["pushed"] = (pid, branch) => {
    if (!isPid(pid) || !isPushBranch(branch)) return undefined;
    const t = readStore(storeFile).projects[pid];
    const b = t?.branches.find((x) => x.name === branch);
    return t && b ? { repo: t.repo, sha: b.sha, at: b.at } : undefined;
  };
  return { request, preview, push, cancel, pushed, projectRemoved, sweep, stop: () => { clearInterval(timer); for (const p of previews.values()) p.ac.abort(refuse(PushError, "push_expired", "stopped", { status: 409 })); previews.clear(); } };
}

/** A pattern-shaped secret (sk-…, ghp_…, a JWT, a bearer header, a URL password): a warning to acknowledge. */
async function secretLike(text: string): Promise<boolean> {
  if (!maskingOn()) return false; // (Stage 13.0g) the checks follow the switch "secret-masking"
  // in windows (maskSecrets is linear but a 10 MiB blob in one go blocks the server for seconds), overlapping by more
  // than any pattern's match
  const W = 1024 * 1024, OVER = 8192;
  for (let i = 0; i < text.length; i += W) {
    if (maskSecrets(text.slice(i, i + W + OVER)).count > 0) return true;
    if (i + W < text.length) await new Promise((r) => setImmediate(r));
  }
  return false;
}
