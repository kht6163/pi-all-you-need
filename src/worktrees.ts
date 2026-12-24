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
// ignored; copied by the backend, at most COPY_MAX_BYTES together). Ignored files (node_modules) are not copied.
// (Stage 11.9t, D601; until then "the branch stays when the worktree is removed") When the worktree is removed (Remove
// worktree, a deleted session's finish) the branch piayn made for it goes only when none of its commits is its own
// (src/worktree-life.ts settleBranch: all of them in another branch, a remote-tracking ref or a tag); one with commits of
// its own stays, with them, and so does a branch the agent switched the worktree to.
// (Stage 6.9a, D368) A make that does not end in the session (git worktree add failing, the server or an SSH host's
// helper killed meanwhile) leaves nothing of its own: before git makes them, the folder and the branch it picked are
// named in a claim (claimPath), and dropClaim removes what a claim names and nothing else, when git says it is so.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { ProjectBackend, RemoteWorktreeAdd, RemoteWorktreePlan } from "./backend.ts";
import { argChunks, GIT_SAFE_ENV, GIT_STASH_IDENTITY, includeLines, WORKTREE_INCLUDE, WORKTREE_LIST_BYTES, WORKTREE_SLOW_MS } from "./git-safe.ts";
import { REMOTE_NAME, refNameOk, refShape, type WorktreeBase } from "./worktree-settings.ts";
import { ENV_PATHSPECS, isEnvFile } from "./worktree-loss.ts";
import { COPY_MAX_BYTES } from "./fs-ops.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import { git, GIT_SAFE_ARGS, gitSafeEnv } from "./project-runner.ts";
import { anyPartKey, projectKeyOs, topIsKey } from "./platform/path-key.ts";
import { errLine, maskAll, maskClip } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";
import { NUM_ID } from "./ids.ts";
import { stubEnv } from "./stub-env.ts";
import { branchText, branchVerdict, keptText, listWorktrees, outcomeTotals, removeChecked, settleBranch, type RemoveOutcome } from "./worktree-life.ts";
import { WORKTREES_DIR, worktreeRootOf } from "./worktree-gone.ts";

export type Worktree = {
  /** The worktree's folder (<root>/.piayn/worktrees/<sessionId>, a real path). */
  path: string;
  branch: string;
  /** The folder it was made from (the project root, or a session's worktree for a fork); its HEAD is the base. */
  source: string;
};

// (Stage 11.9p) WORKTREES_DIR and worktreeRootOf live in the leaf src/worktree-gone.ts (the project runners read them)
export { WORKTREES_DIR, worktreeRootOf };
/** git worktree add and the copy of new files may take a while on a large checkout (run()'s default is 10 s). */
const SLOW_MS = WORKTREE_SLOW_MS;
/** stash create writes a commit object: the scratch HOME has no identity, and none should be the user's anyway. */
const IDENTITY = GIT_STASH_IDENTITY;

/**
 * A refusal with an HTTP status and a code for the UI. worktree_unavailable {reason}: not_git (no repository at the
 * root), not_toplevel (the root is a folder inside a repository), not_main (.git is a file: the root is itself a
 * worktree or a submodule), no_commits (HEAD does not exist yet).
 */
export class WorktreeError extends Refusal {}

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
/** The part of a backend the worktree code calls (`fs`: a claim's file, Stage 6.9a). */
type WtBackend = Pick<ProjectBackend, "kind" | "path" | "run" | "pathKind" | "repoAbove" | "batch"> & Partial<Pick<ProjectBackend, "fs">>;

/** (Stage 10.9i) Each repository's gate: the end of the last step waiting or running, by its git folder. */
const gates = new Map<string, Promise<void>>();
/**
 * (Stage 10.9i, D545; after pi-pocket (MIT) #523 ddaecfa5) `f` once every earlier step of the same repository's gate
 * has ended: one local repository's worktree steps (worktree add with its prune and claim, the carry's stash create,
 * stash apply and new-file list, worktree remove / prune, branch -D, branch -m, a claim's drop) one at a time across
 * its sessions (the session lock, src/features/worktree.ts, is each session's own). Two makes from one source at once
 * failed on .git/index.lock (both stash creates refresh the source's index): 4 of 30 rounds in
 * tests/worktree-gate.test.ts before. The key is the repository's git folder: a project root is its repository's top
 * with its own .git folder (checkSupport, not_main), so <root>/.git is git's common dir. A local project only: an SSH
 * host's helper makes a worktree in one call there. Not in it: a fetch (10.3a: up to 20 s of network, refs/remotes
 * only), the checks' rev-parse, the copy of the new and ignored files (files, no git lock), and every git the user or
 * an agent runs (their commands, not the server's). A step inside never takes the gate again (it would wait for itself).
 */
async function repoGate<T>(runner: Pick<WtBackend, "kind">, root: string, f: () => Promise<T>): Promise<T> {
  if (runner.kind !== "local") return f();
  const key = join(root, ".git");
  const before = gates.get(key) ?? Promise.resolve();
  let done!: () => void;
  const mine = new Promise<void>((r) => { done = r; });
  const tail = before.then(() => mine); // (`before` never rejects: each `mine` only resolves)
  gates.set(key, tail);
  await before;
  try { return await f(); } finally {
    done();
    if (gates.get(key) === tail) gates.delete(key);
  }
}

/** (Stage 11.9v, D604) The repository gate for a caller outside this module (the cleanup sheet's removals). */
export const withRepoGate = <T>(runner: Pick<WtBackend, "kind">, root: string, f: () => Promise<T>): Promise<T> => repoGate(runner, root, f);
/** (Stage 11.9v) The time one worktree removal's git may take. */
export const WORKTREE_REMOVE_MS = WORKTREE_SLOW_MS;

/**
 * (Stage 6.9a, D368) A worktree make's claim: a file <root>/.piayn/worktrees/.claim-<name> (one JSON line, ClaimText)
 * that reserves the folder <name> and the branch piayn/<name> (name: <sessionId> or <sessionId>-<n>, both picked
 * together) for the make holding the nonce in it. It is made new (never over another: O_EXCL, no link followed) once
 * the folder and the branch are free and before git makes either, by the make's own steps (createWorktree here, an SSH
 * host's helper in worktreeAdd): a make that finds a name's claim taken picks the next name, so while a claim is there
 * no other piayn make (another home's session of the same id) can make that folder or branch. It goes once the
 * session has the worktree (releaseClaim) or what the make left is gone (dropClaim), never before the folder and the
 * branch. The nonce (CLAIM, newClaim) is the server's: in the session's meta (worktreeClaim) from its first commit when
 * the worktree is made after (POST /api/sessions), so a server that stopped meanwhile finds the claim at its next
 * start; a fork's only in memory.
 */
export const CLAIM = /^[0-9a-f]{32}$/;
export const newClaim = (): string => randomBytes(16).toString("hex");
/** The claim of the folder name `name` (<sessionId>[-n]). */
export const claimPath = (P: PathFlavor, root: string, name: string): string => P.join(root, WORKTREES_DIR, `.claim-${name}`);
/** What a claim says: the session, the make's nonce, the folder and the branch it reserves. */
export type ClaimText = { session: string; nonce: string; path: string; branch: string };
/** A folder or branch name of session `sessionId`'s worktree: <id>, or <id>-2 ... <id>-99 (freeBranch, freeFolder). */
const ownName = (sessionId: string, name: string): boolean =>
  name === sessionId || (name.startsWith(`${sessionId}-`) && /^([2-9]|[1-9]\d)$/.test(name.slice(sessionId.length + 1)));
/** A claim's text read back: exactly what a make writes for `name` (its folder and branch), else undefined. */
function claimOf(text: unknown, P: PathFlavor, root: string, sessionId: string, name: string): ClaimText | undefined {
  let c: any;
  try { c = JSON.parse(String(text)); } catch { return undefined; }
  if (!c || typeof c !== "object" || c.session !== sessionId || typeof c.nonce !== "string" || !CLAIM.test(c.nonce)) return undefined;
  if (!ownName(sessionId, name) || c.path !== P.join(root, WORKTREES_DIR, name) || c.branch !== `piayn/${name}`) return undefined;
  return { session: c.session, nonce: c.nonce, path: c.path, branch: c.branch };
}
const failCode = (r: any) => String(r?.error?.code ?? "failed");
/** Makes the claim of `name` (its folder made when it is not there yet): true, or false when another make holds it. */
async function writeClaim(runner: WtBackend, root: string, name: string, c: ClaimText): Promise<boolean> {
  if (!runner.fs) throw new Error("no file calls for the worktree's claim");
  const P = runner.path ?? POSIX_PATHS, file = claimPath(P, root, name);
  const bytes = { __b64: Buffer.from(`${JSON.stringify(c)}\n`).toString("base64") };
  let r: any = await runner.fs.call("createNewFile", [file, bytes]);
  if (r?.ok !== true && r?.error?.code !== "already_exists") {
    // (the worktrees' folder not made yet: the project's first worktree)
    const d: any = await runner.fs.call("createDir", [P.join(root, WORKTREES_DIR), { recursive: true }]);
    if (d?.ok !== true) throw new Error(`could not record the worktree's names: ${failCode(d)}`);
    r = await runner.fs.call("createNewFile", [file, bytes]);
  }
  if (r?.ok === true) return true;
  if (r?.error?.code === "already_exists") return false;
  throw new Error(`could not record the worktree's names: ${failCode(r)}`);
}
/**
 * A claimed make's name (Stage 6.9a): the first <sessionId>[-n] whose folder and branch are both free and whose claim
 * this make then holds (git's "no such ref" only is a free branch: a failure to look never names one that may exist).
 */
async function claimedName(runner: WtBackend, root: string, sessionId: string, claim: string): Promise<{ path: string; branch: string }> {
  const P = runner.path ?? POSIX_PATHS;
  for (let n = 1; n < 100; n++) {
    const name = `${sessionId}${n === 1 ? "" : `-${n}`}`, path = P.join(root, WORKTREES_DIR, name), branch = `piayn/${name}`;
    const [kind, ref] = await Promise.all([runner.pathKind(path), git(runner, root, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])]);
    if (ref.code !== 0 && ref.code !== 1) throw new Error(`could not look up a branch name: ${why(ref)}`);
    if (kind !== "missing" || ref.code === 0) continue;
    if (await writeClaim(runner, root, name, { session: sessionId, nonce: claim, path, branch })) return { path, branch };
  }
  throw new Error("no free worktree name");
}
/**
 * The session has its worktree (`wt`, made with a claim): the claim goes (a failure leaves a file nothing drops: the
 * meta's nonce went with the attach; it only keeps the name from another home's make).
 */
export async function releaseClaim(runner: Pick<ProjectBackend, "fs" | "path">, root: string, sessionId: string, wt: Pick<Worktree, "path">): Promise<void> {
  const P = runner.path ?? POSIX_PATHS, base = P.join(root, WORKTREES_DIR);
  const name = wt.path.slice(base.length + 1);
  if (!NUM_ID.test(sessionId) || !ownName(sessionId, name) || wt.path !== P.join(base, name)) return;
  await runner.fs.call("remove", [claimPath(P, root, name), {}]);
}
/** What dropClaim found: no claim of the make's (nothing was made, or it is gone already), or what went and stayed. */
export type ClaimDrop = { claim: undefined } | { claim: ClaimText; removed: string[]; kept: string[] };
/** A drop for a log line ("" when there was no claim; masked: repository-controlled names). */
export const dropText = (d: ClaimDrop): string =>
  !d.claim ? "" : maskAll([d.removed.length ? `removed ${d.removed.join(", ")}` : "", d.kept.length ? `kept ${d.kept.join("; ")}` : ""].filter(Boolean).join("; ") || "nothing");

/**
 * (Stage 6.9a, D368) What session `sessionId`'s worktree make with nonce `claim` left, gone. The caller knows the
 * session never had that worktree (its make failed, it was deleted while it was made, its server stopped meanwhile).
 * The make's claim is the one of the session's names holding the nonce (one another make holds, or that cannot be
 * read, is not looked at); only what it reserves goes, and only when git says so:
 * - the folder when git, asked in it, says it is a worktree of this repository whose HEAD is the claimed branch (git
 *   worktree remove, forced: what it holds was carried from the source; one git half made, locked, too); a folder that
 *   is anything else stays;
 * - the branch (from the root) when no worktree has it checked out and another ref holds its commit (it has no commits
 *   of its own), deleted only at that commit (git update-ref -d <ref> <commit>); else it stays.
 * `stopSteps` (an SSH host whose helper died during the make): the steps it left running are killed first (their
 * pidfiles, src/ssh/remote-helper.ts reapDir). Then the claim goes. Throws when it cannot look or remove (the claim
 * stays, for a later try).
 */
export async function dropClaim(runner: WtBackend, root: string, sessionId: string, claim: string, o: { stopSteps?: boolean } = {}): Promise<ClaimDrop> {
  if (!NUM_ID.test(sessionId) || !CLAIM.test(claim)) throw new Error("bad claim");
  return repoGate(runner, root, () => dropClaimNow(runner, root, sessionId, claim, o));
}
async function dropClaimNow(runner: WtBackend, root: string, sessionId: string, claim: string, o: { stopSteps?: boolean }): Promise<ClaimDrop> {
  if (!runner.fs) throw new Error("no file calls for the worktree's claim");
  const P = runner.path ?? POSIX_PATHS, dir = P.join(root, WORKTREES_DIR);
  if (o.stopSteps) await runner.batch?.stopSteps?.(claim);
  // the make's claim: among the claims of the session's names, the one with its nonce
  const l: any = await runner.fs.call("listDir", [dir]);
  if (l?.ok !== true) {
    if (l?.error?.code === "not_found" || await runner.pathKind(dir) === "missing") return { claim: undefined };
    throw new Error(`could not list the worktrees' folder: ${failCode(l)}`);
  }
  let c: ClaimText | undefined, name = "";
  for (const e of Array.isArray(l.value) ? l.value : []) {
    const m = typeof e?.name === "string" && e.name.startsWith(".claim-") ? e.name.slice(7) : "";
    if (!m || !ownName(sessionId, m) || e.kind !== "file" || !(e.size <= 4096)) continue;
    const r: any = await runner.fs.call("readTextFile", [claimPath(P, root, m)]);
    const t = r?.ok === true ? claimOf(r.value, P, root, sessionId, m) : undefined;
    if (t?.nonce === claim) { c = t; name = m; break; }
  }
  if (!c) return { claim: undefined };
  const removed: string[] = [], kept: string[] = [];
  const same = (a: string, b: string) => (P === POSIX_PATHS ? a === b : P.same(a, b));
  // the folder: git's own answer in it (a folder without its .git file answers the root's repository: not it)
  const kind = await runner.pathKind(c.path);
  if (kind === "dir") {
    // (Stage 11.6f) no --path-format=absolute (git 2.31; an older one prints it back): the top level (as many lines as
    // the folder), the common folder as git says it (relative to the folder or absolute: resolved here), HEAD's ref last
    const id = await git(runner, c.path, ["rev-parse", "--show-toplevel", "--git-common-dir", "--symbolic-full-name", "HEAD"]);
    const n = c.path.split("\n").length;
    const lines = id.code === 0 && !id.timedOut ? id.stdout.split("\n") : [];
    if (lines.at(-1) === "") lines.pop();
    const head = lines.length > n + 1 ? lines.pop()!.trim() : "";
    const text = (l: string[]) => { const s = l.join("\n"); return P === POSIX_PATHS ? s : s.trim(); };
    if (head === `refs/heads/${c.branch}` && same(text(lines.slice(0, n)), c.path) && same(P.resolve(c.path, text(lines.slice(n))), P.join(root, ".git"))) {
      const rm = await git(runner, root, ["worktree", "remove", "--force", "--force", c.path], { timeoutMs: SLOW_MS });
      if (rm.code !== 0) throw new Error(`git worktree remove failed: ${why(rm)}`);
      removed.push("the folder");
    } else kept.push(`the folder ${c.path} (not that worktree)`);
  } else if (kind !== "missing") kept.push(`${c.path} (not a folder)`);
  // git's record of a folder gone (as removeWorktree; a record git half made and locked stays)
  const pr = await git(runner, root, ["worktree", "prune"]);
  if (pr.code !== 0) throw new Error(`git worktree prune failed: ${why(pr)}`);
  // (Stage 11.9t, D601) the branch by the one rule (src/worktree-life.ts branchVerdict: a commit only refs/stash or
  // notes hold is its own now — D368 counted every ref), deleted only at the tip it looked at
  const ref = `refs/heads/${c.branch}`;
  const v = await branchVerdict(runner, root, c.branch);
  if ("ok" in v) {
    const d = await git(runner, root, ["update-ref", "--no-deref", "-d", ref, v.tip]);
    if (d.code !== 0) throw new Error(`git update-ref failed: ${why(d)}`);
    removed.push(`the branch ${c.branch}`);
  } else if (v.why === "symbolic") kept.push(`the branch ${c.branch} (a symbolic ref)`); // (never a make's: its deletion would take its target)
  else if (v.why === "checked_out") kept.push(`the branch ${c.branch} (checked out)`);
  else if (v.why === "commits") kept.push(`the branch ${c.branch} (commits of its own)`);
  else if (v.why === "look_failed") throw new Error("git could not tell where the branch is");
  const gone: any = await runner.fs.call("remove", [claimPath(P, root, name), {}]);
  if (gone?.ok !== true) throw new Error(`could not remove the worktree's claim: ${failCode(gone)}`);
  return { claim: c, removed, kept };
}

const noStats = (): WorktreeStats => ({ checksMs: 0, addMs: 0, carryMs: 0, commands: 0, fileCalls: 0, calls: [] });
const GIT_WORDS = new Set(["worktree", "stash", "show-ref", "ls-files"]);
/** A command's name in the stats: git's subcommand (rev-parse with its options, these with their first word), a script's name. */
function callName(argv: readonly string[]): string {
  if (argv[0] === "/bin/bash") return `bash ${argv[3] ?? ""}`;
  if (argv[0] !== "git") return argv[0] ?? "";
  let rest = argv.slice(1 + GIT_SAFE_ARGS.length);
  while (rest[0] === "-c") rest = rest.slice(2); // (a fetch's own -c options, Stage 10.3a)
  if (rest[0] === "fetch") return "git fetch";
  return ["git", ...rest.slice(0, rest[0] === "rev-parse" ? rest.length : GIT_WORDS.has(rest[0] ?? "") ? 2 : 1)].join(" ");
}
/** `runner` with every call counted and timed into `st`. */
function tallied(runner: WtBackend, st: WorktreeStats): WtBackend {
  const time = <T>(what: string, file: boolean, p: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    if (file) st.fileCalls++; else st.commands++;
    return p().finally(() => { st.calls.push({ what, ms: Math.round(performance.now() - t0) }); });
  };
  const b = runner.batch, f = runner.fs;
  return {
    kind: runner.kind, path: runner.path,
    ...(f ? { fs: { call: ((m: string, ...a: any[]) => time(m, true, () => (f.call as any)(m, ...a))) as any, openReader: f.openReader } } : {}), // (a claim's file, Stage 6.9a)
    run: (argv, opts) => time(callName(argv), false, () => runner.run(argv, opts)),
    pathKind: (p, o) => time("pathKind", true, () => runner.pathKind(p, o)),
    repoAbove: () => time("repoAbove", true, () => runner.repoAbove()),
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
export async function checkWorktreeSupport(runner: WtBackend, root: string): Promise<WorktreeCheck> {
  const stats = noStats(), t0 = performance.now();
  const top = await checkSupport(tallied(runner, stats), root);
  stats.checksMs = Math.round(performance.now() - t0);
  return { root, top, stats };
}
async function checkSupport(runner: WtBackend, root: string): Promise<string> {
  const unavailable = (reason: string, message: string): never => { throw refuse(WorktreeError, "worktree_unavailable", message, { status: 400, params: { reason } }); };
  const P = runner.path ?? POSIX_PATHS; // (an SSH remote project on Windows: Windows paths; git there answers "/" ones, Stage 3.9e2)
  // (Stage 6.8c) the .git check and one git rev-parse at once, which answers in lines what three did in a row: the top
  // level (as many lines as the root has: a newline in a path), the common git folder, HEAD's id last. (Stage 11.6f)
  // The common folder as git says it, relative to the root (its cwd) or absolute, resolved here: --path-format=absolute
  // is git 2.31's (an older one prints it back). Without a HEAD (--quiet) it ends 1 after the first two; outside a repository it prints nothing. (Stage 6.8e) An SSH host's helper
  // looks at both, and above the root, in one call (a Windows host's too, Stage 6.9c, D369: read below as its calls one
  // by one are; undefined: it cannot, the calls one by one).
  const one = runner.batch?.worktreeCheck ? await runner.batch.worktreeCheck() : undefined;
  const [kind, rp] = one
    ? [{ status: "fulfilled", value: one.dotGit } as const, one.error ? { status: "rejected", reason: one.error } as const : { status: "fulfilled", value: one.r! } as const]
    : await Promise.allSettled([
      runner.pathKind(P.join(root, ".git")),
      git(runner, undefined, ["rev-parse", "--show-toplevel", "--git-common-dir", "--verify", "--quiet", "HEAD"]),
    ]);
  const repoAbove = one ? async () => one.above : () => runner.repoAbove();
  if (kind.status === "rejected") throw kind.reason;
  const dotGit = kind.value;
  if (dotGit !== "missing" && dotGit !== "dir") unavailable("not_main", "the project's .git is not a folder (a worktree or submodule of another repository)");
  if (rp.status === "rejected") throw rp.reason;
  const r = rp.value, n = root.split("\n").length;
  const lines = r.timedOut ? [] : r.stdout.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const text = (l: string[]) => { const s = l.join("\n"); return P === POSIX_PATHS ? s : s.trim(); };
  // (until Stage 6.4 the sandbox saw only the root: a repository above showed as none there; told apart by the backend)
  if (lines.length < n && await repoAbove()) unavailable("not_toplevel", "the project folder is inside a git repository, not its top");
  if (lines.length < n) unavailable("not_git", "the project folder is not a git repository");
  const head = r.code === 0 && lines.length > n + 1 ? lines.pop()! : "";
  const top = text(lines.slice(0, n)), common = P.resolve(root, text(lines.slice(n)));
  if (P === POSIX_PATHS ? top !== root : !P.same(top, root)) unavailable("not_toplevel", "the project folder is not the top of its git repository");
  if (dotGit !== "dir") unavailable("not_main", "the project's .git is not a folder (a worktree or submodule of another repository)");
  if (lines.length <= n || (P === POSIX_PATHS ? common !== join(root, ".git") : !P.same(common, P.join(root, ".git")))) unavailable("not_main", "the project's git folder is elsewhere");
  if (!head.trim()) unavailable("no_commits", "the repository has no commits yet: commit once, then try again");
  return top;
}

/**
 * "/.piayn/" in <root>/.git/info/exclude (appended once, never a tracked .gitignore): the main checkout's git status
 * does not list the worktrees (or the uploads folder), and `ls-files --others` never copies them into a new worktree.
 * Written by the project's run() on this computer (Stage 6.4a: the agent may have made info/exclude a link, which is
 * followed, as the agent's own tools could write there anyway, D348).
 */
/**
 * (Stage 12.0g, brief-dagfix DF3 7) The same for what piayn writes under <root>/.piayn/ in a project with no worktree yet
 * (a workflow's result files and scratch folders): only when the root has a .git folder (not a repository: nothing).
 */
export async function excludePiaynData(b: ProjectBackend): Promise<void> {
  const P = b.path ?? POSIX_PATHS;
  if ((await b.pathKind(P.join(b.root, ".git"))) !== "dir") return;
  await excludeDataFolder(b, b.root);
}
async function excludeDataFolder(runner: WtBackend, root: string): Promise<void> {
  if (runner.batch) return runner.batch.appendExclude(); // an SSH remote project: the host's helper (Stage 3.9e1; it may have no bash)
  const script = 'f=$1; mkdir -p -- "${f%/*}" || exit 1; [ -f "$f" ] && grep -qxF "/.piayn/" -- "$f" && exit 0; ' +
    '{ [ -s "$f" ] && [ -n "$(tail -c1 -- "$f")" ] && echo; echo "/.piayn/"; } >> "$f"';
  const r = await runner.run(["/bin/bash", "-c", script, "piayn-exclude", join(root, ".git", "info", "exclude")]);
  if (r.code !== 0) throw new Error(`could not update .git/info/exclude: ${why(r)}`);
}

/**
 * Copies the new files (untracked, not ignored) of the checkout at `from` into `into`, through the backend: regular
 * files only (no links, no devices), parent folders created, mode and times kept, at most `max` bytes together. git
 * lists them (listNew), the backend's file helper copies them: an SSH host's copyNew, a local project's copyInto
 * (src/fs-ops.ts copyIntoSync, D486: inside both checkouts, never through a link or over a file there), COPY_CHUNK
 * at a time. Returns the paths left out for size. (Stage 10.5c, D514: before, a local project's bash loop sized each
 * file with GNU stat's -c, which BSD stat refuses: on macOS no new file was carried, silently.)
 */
async function copyNewFiles(runner: WtBackend, from: string, into: string, max = COPY_MAX_BYTES, listed?: Promise<string[]>): Promise<string[]> {
  const files = await (listed ?? listNew(runner, from));
  // an SSH remote project (Stage 3.9e1): the host's helper copies them (it may have no bash)
  if (runner.batch) return (await runner.batch.copyNew({ from, into, files, max })).skipped;
  if (!runner.fs) throw new Error("could not copy the new files: the project has no file helper");
  const skipped: string[] = [];
  let left = max;
  for (let at = 0; at < files.length; at += COPY_CHUNK) {
    const a: any = await runner.fs.call("copyInto", [{ from, into, files: files.slice(at, at + COPY_CHUNK), max: left, maxFiles: COPY_CHUNK }]);
    if (a?.ok !== true) throw new Error(`could not copy the new files: ${String(a?.error?.message ?? a?.error?.code ?? "failed")}`);
    for (const c of Array.isArray(a.value?.copied) ? a.value.copied : []) if (Number.isFinite(c?.size)) left = Math.max(0, left - c.size);
    for (const s of Array.isArray(a.value?.skipped) ? a.value.skipped : []) if (s?.why === "size" && typeof s.path === "string") skipped.push(s.path);
  }
  return skipped;
}
/** Files one copyInto call of copyNewFiles takes (src/fs-ops.ts COPY_MAX_FILES: its own cap). */
const COPY_CHUNK = 1000;

/** Files a copy looks at, at most: one more than it copies (its `more`). */
const COPY_LIST_MAX = 1001;
/** git's NUL-separated list, a cut output's last piece left out (`cut`). */
const zList = (r: { stdout: string; truncated?: boolean }) => {
  const l = r.stdout.split("\0");
  const last = l.pop();
  return { list: l.filter(Boolean), cut: !!r.truncated || !!last };
};
/**
 * (Stage 10.3b, D486; design 03-security §3) The ignored files of the checkout `from` the plan names, copied into the new
 * worktree `into`: listed by git there (no network; ignored by the standard rules too: a new file git does not ignore
 * is the carry's), then copied by the backend's copyInto (src/fs-ops.ts copyIntoSync: confined to `into`, nothing
 * replaced, nothing through a link). Never throws: a failure is the answer's `failed` (the worktree stays).
 */
async function copyIgnoredFiles(runner: WtBackend, from: string, into: string, plan: WorktreeCopyPlan): Promise<{ copied: CopiedSummary; copiedFiles: CopiedFile[] }> {
  const failed = (why: string) => ({ copied: { count: 0, skipped: 0, failed: why }, copiedFiles: [] });
  try {
    const c = await copyCandidates(runner, from, plan);
    if ("failed" in c) return failed(c.failed);
    let files = c.files, more = c.more;
    if (!files.length) return { copied: { count: 0, skipped: 0, ...(more ? { more: true as const } : {}) }, copiedFiles: [] };
    if (!runner.fs) return failed("not_supported");
    // (Stage 10.3s, SR3 F1) ignored in the new worktree too: its .gitignore files are the base's, which may not ignore
    // a file the source ignores (.env) — a copy git does not ignore there would be a new file an `add -A` commits
    const kept = await ignoredIn(runner, into, files);
    if (!kept) return failed("list_failed");
    const notIgnored = files.length - kept.length;
    files = kept;
    if (!files.length) return { copied: { count: 0, skipped: notIgnored, ...(more ? { more: true as const } : {}) }, copiedFiles: [] };
    const a: any = await runner.fs.call("copyInto", [{ from, into, files, max: COPY_MAX_BYTES, maxFiles: COPY_LIST_MAX - 1 }]);
    if (a?.ok !== true) return failed(a?.error?.code === "not_supported" ? "not_supported" : "copy_failed");
    const v = a.value as { copied: CopiedFile[]; skipped: unknown[]; more: boolean };
    more ||= !!v.more;
    const copiedFiles = (Array.isArray(v.copied) ? v.copied : []).filter((x) => typeof x?.path === "string" && Number.isFinite(x.size) && Number.isFinite(x.mtimeMs)).map((x) => ({ path: x.path, size: x.size, mtimeMs: x.mtimeMs }));
    return { copied: { count: copiedFiles.length, skipped: notIgnored + (Array.isArray(v.skipped) ? v.skipped.length : 0), ...(more ? { more: true as const } : {}) }, copiedFiles };
  } catch { return failed("copy_failed"); }
}

/**
 * (Stage 10.4a, D490) The files a copy would take from the checkout `from` (copyIgnoredFiles' list step, the one function
 * both use): ignored there by the plan's rule and the standard rules, .piayn/ and .git left out, COPY_LIST_MAX at most
 * (`more`: some left out). Local git only (no network), no file's contents read. Not yet the last filter: whether the
 * new worktree's base ignores them too (ignoredIn) can only be asked of the worktree once it is there.
 */
async function copyCandidates(runner: WtBackend, from: string, plan: WorktreeCopyPlan, signal?: AbortSignal): Promise<{ files: string[]; more: boolean } | { failed: string }> {
  const failed = (why: string) => ({ failed: why });
  // (Stage 10.4v) a preview's signal ends its git (a local run's and an SSH host's alike)
  const opts = { timeoutMs: SLOW_MS, maxBytes: WORKTREE_LIST_BYTES, ...(signal ? { signal } : {}) };
  const P = runner.path ?? POSIX_PATHS;
  let listed: { list: string[]; cut: boolean }, fromStandard = false;
  if (plan.use === "custom" && !plan.patterns.length) return { files: [], more: false };
  // (Stage 10.3s, SR3 S1) the source's .worktreeinclude as the SSH helper reads it: a regular file of at most 64 KB,
  // its lines each an --exclude= (never --exclude-from: git would read a file of any size, under the lock)
  const patterns = plan.use === "custom" ? plan.patterns : await includeOf(runner, P.join(from, ".worktreeinclude"));
  if (patterns) {
    const r = await git(runner, from, ["ls-files", "-z", "--others", "--ignored", ...patterns.map((p) => `--exclude=${p}`)], opts);
    if (r.code !== 0) return failed("list_failed");
    listed = zList(r);
  } else {
    const r = await git(runner, from, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...ENV_PATHSPECS], { ...opts, env: { GIT_LITERAL_PATHSPECS: "0" } });
    if (r.code !== 0) return failed("list_failed");
    listed = zList(r);
    listed.list = listed.list.filter((p) => isEnvFile(p.slice(p.lastIndexOf("/") + 1)));
    fromStandard = true;
  }
  // (Stage 10.5s, SR5 S5) by the project's path key: `.Piayn/…` and `.GIT/…` are piayn's and git's own on macOS
  const os = projectKeyOs(runner.kind);
  let files = listed.list.filter((p) => !(p.includes("/") && topIsKey(os, p, ".piayn")) && !anyPartKey(os, p, ".git"));
  let more = listed.cut || files.length > COPY_LIST_MAX;
  files = files.slice(0, COPY_LIST_MAX);
  if (!fromStandard && files.length) {
    // the ones the standard rules ignore too (literal pathspecs: git()'s own; SR3 O4: in pieces, never past ARG_MAX)
    const ok = new Set<string>();
    for (const chunk of argChunks(files)) {
      if (signal?.aborted) return failed("list_failed");
      const r = await git(runner, from, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...chunk], opts);
      if (r.code !== 0) return failed("list_failed");
      for (const p of zList(r).list) ok.add(p);
    }
    files = files.filter((p) => ok.has(p));
  }
  return { files, more };
}

/** (Stage 10.4a, D490) GET /api/projects/:id/worktree's copyPreview: the copy's candidates, their sizes, the first COPY_PREVIEW_FILES. */
export type CopyPreview = { use: "auto" | "custom"; count: number; bytes: number; more?: true; over?: true; files: { path: string; size: number }[] };
export const COPY_PREVIEW_FILES = 20;
/**
 * (Stage 10.4a, D490) What a new worktree's copy would take from `root` now: copyCandidates (the copy's own list step),
 * each file's size by the backend's fileInfo (an lstat: never its contents; a link or a folder is not a file the copy
 * takes, it is left out), at most COPY_PREVIEW_MS in all — else undefined (no preview), as when git or the backend
 * cannot tell. `over`: past COPY_MAX_BYTES (the copy stops there). The last filter (the base's own ignores) is not in it.
 * (Stage 10.4v, SR4 S5) Past its time the work is ended, not left running: its git killed (the run's signal), no
 * more sizes asked. GET /worktree asks through copyPreviews (overlapping asks shared, an answer kept a while).
 */
export async function previewCopy(runner: WtBackend, root: string, plan: WorktreeCopyPlan, ms = COPY_PREVIEW_MS): Promise<CopyPreview | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new AbortController();
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(undefined); }, ms); });
  const work = (async (): Promise<CopyPreview | undefined> => {
    const c = await copyCandidates(runner, root, plan, stop.signal).catch(() => ({ failed: "list_failed" }));
    if ("failed" in c) return undefined;
    if (c.files.length && !runner.fs) return undefined;
    // (the copy takes COPY_LIST_MAX - 1 at most: copyInto's maxFiles)
    if (c.files.length >= COPY_LIST_MAX) { c.files = c.files.slice(0, COPY_LIST_MAX - 1); c.more = true; }
    const P = runner.path ?? POSIX_PATHS;
    const sizes = new Array<number>(c.files.length).fill(-1);
    let next = 0;
    const one = async () => {
      for (let i = next++; i < c.files.length && !stop.signal.aborted; i = next++) {
        const r: any = await runner.fs!.call("fileInfo", [P.join(root, c.files[i]!)]).catch(() => undefined);
        if (r?.ok === true && r.value?.kind === "file" && Number.isFinite(Number(r.value.size))) sizes[i] = Number(r.value.size);
      }
    };
    await Promise.all(Array.from({ length: Math.min(16, c.files.length) }, one));
    const files = c.files.map((path, i) => ({ path, size: sizes[i]! })).filter((f) => f.size >= 0);
    const bytes = files.reduce((n, f) => n + f.size, 0);
    return { use: plan.use, count: files.length, bytes, ...(c.more ? { more: true as const } : {}), ...(bytes > COPY_MAX_BYTES ? { over: true as const } : {}), files: files.slice(0, COPY_PREVIEW_FILES) };
  })();
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}
export const COPY_PREVIEW_MS = Number(stubEnv("PIAYN_COPY_PREVIEW_MS")) > 0 ? Number(stubEnv("PIAYN_COPY_PREVIEW_MS")) : 5_000;
/** (Stage 10.4v) How long a finished copy preview answers again GETs for the same project and rule. */
export const COPY_PREVIEW_KEEP_MS = 10_000;
/** (Stage 10.4v) Previews kept at most (the oldest dropped first). */
const COPY_PREVIEWS_KEPT = 64;
/**
 * (Stage 10.4v, SR4 S5) GET /worktree's copy previews (one per server): asks for the same `key` (the project), root
 * and rule while one is running share it, and its answer (none too, when it ran out of time) is kept `keepMs` from
 * its end — a sheet's re-renders and a second tab no longer walk the whole tree each.
 */
export function copyPreviews(o: { ms?: number; keepMs?: number; now?: () => number } = {}) {
  const keepMs = o.keepMs ?? COPY_PREVIEW_KEEP_MS, now = o.now ?? Date.now;
  const kept = new Map<string, { p: Promise<CopyPreview | undefined>; endedAt?: number }>();
  return (key: string, runner: WtBackend, root: string, plan: WorktreeCopyPlan): Promise<CopyPreview | undefined> => {
    const t = now();
    for (const [k, e] of kept) if (e.endedAt !== undefined && t - e.endedAt >= keepMs) kept.delete(k);
    const k = JSON.stringify([key, root, plan.use, plan.patterns]);
    const had = kept.get(k);
    if (had) return had.p;
    if (kept.size >= COPY_PREVIEWS_KEPT) kept.delete(kept.keys().next().value!);
    const e: { p: Promise<CopyPreview | undefined>; endedAt?: number } = { p: previewCopy(runner, root, plan, o.ms).catch(() => undefined) };
    void e.p.then(() => { e.endedAt = now(); });
    kept.set(k, e);
    return e.p;
  };
}

/** (Stage 10.3s, SR3 S1) A .worktreeinclude's patterns (src/git-safe.ts includeLines): a regular file of at most 64 KB, else undefined. */
async function includeOf(runner: WtBackend, at: string): Promise<string[] | undefined> {
  if (!runner.fs || await runner.pathKind(at) !== "file") return undefined;
  const info: any = await runner.fs.call("fileInfo", [at]).catch(() => undefined);
  if (info?.ok !== true || info.value?.kind !== "file" || !(Number(info.value.size) <= WORKTREE_INCLUDE.bytes)) return undefined;
  const r: any = await runner.fs.call("readTextFile", [at]).catch(() => undefined);
  return r?.ok === true && typeof r.value === "string" && Buffer.byteLength(r.value) <= WORKTREE_INCLUDE.bytes ? includeLines(r.value) : undefined;
}

/**
 * (Stage 10.3s, SR3 F1) Of `files` (paths relative to the new worktree `into`), the ones git ignores there by the
 * standard rules (the base's .gitignore files, info/exclude, core.excludesFile): `check-ignore --stdin -z`, which looks
 * at paths whether or not they are there yet. A path under a parent that is not a real folder there (a tracked link:
 * git would refuse the whole list) or one git would read as pathspec magic (":...") is left out, as one not ignored is.
 * undefined: git could not tell (nothing is copied).
 */
async function ignoredIn(runner: WtBackend, into: string, files: readonly string[]): Promise<string[] | undefined> {
  const P = runner.path ?? POSIX_PATHS;
  const parents = new Set<string>();
  for (const f of files) for (const d of parentsOf(f)) parents.add(d);
  const kinds = new Map<string, string>();
  await Promise.all([...parents].map(async (d) => { kinds.set(d, await runner.pathKind(P.join(into, d)).catch(() => "other")); }));
  const asked = files.filter((f) => !f.startsWith(":") && [...parentsOf(f)].every((d) => kinds.get(d) === "dir" || kinds.get(d) === "missing"));
  if (!asked.length) return [];
  const r = await git(runner, into, ["check-ignore", "--stdin", "-z"], { timeoutMs: SLOW_MS, maxBytes: WORKTREE_LIST_BYTES, env: { GIT_LITERAL_PATHSPECS: "0" }, stdin: `${asked.join("\0")}\0` });
  if ((r.code !== 0 && r.code !== 1) || r.timedOut || r.truncated) return undefined;
  const ok = new Set(zList(r).list);
  return asked.filter((f) => ok.has(f));
}
function* parentsOf(f: string): Generator<string> {
  for (let i = f.indexOf("/"); i > 0; i = f.indexOf("/", i + 1)) yield f.slice(0, i);
}

/**
 * (Stage 10.3b, D488) The worktree's branch renamed (made as piayn/<name>, the claim's: D368 stays as it is) once the
 * session has it, under the same lock: `git branch -m <old> <to>` (never -M: a branch of that name stays). `to` checked
 * by the caller (src/branches.ts checkBranchName). Answers git's line when it did not (the branch keeps its name).
 */
export async function renameWorktreeBranch(runner: WtBackend, root: string, wt: Worktree, to: string): Promise<string | undefined> {
  if (!refNameOk(to) || to.startsWith("-") || !wt.branch.startsWith("piayn/")) return "not a branch name git takes";
  const r = await repoGate(runner, root, () => git(runner, root, ["branch", "-m", wt.branch, to]));
  return r.code === 0 && !r.timedOut ? undefined : why(r);
}

/** The new files (untracked, not ignored) of the checkout at `from`, as git lists them (an SSH project's copy). */
async function listNew(runner: WtBackend, from: string): Promise<string[]> {
  const l = await git(runner, from, ["ls-files", "--others", "--exclude-standard", "-z"], { timeoutMs: SLOW_MS, maxBytes: WORKTREE_LIST_BYTES });
  if (l.code !== 0 || l.truncated) throw new Error(`could not list the new files: ${why(l)}`);
  return l.stdout.split("\0").filter(Boolean);
}

/**
 * A free branch name: piayn/<sessionId>, then piayn/<sessionId>-2, -3... (a branch kept from an earlier home). Free is
 * git's "no such ref" (exit 1) only: a failure to look (Stage 6.9a) never names a branch that may exist, which a failed
 * make's drop would then take for its own.
 */
async function freeBranch(runner: WtBackend, root: string, sessionId: string): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const name = `piayn/${sessionId}${n === 1 ? "" : `-${n}`}`;
    const r = await git(runner, root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
    if (r.code === 1) return name;
    if (r.code !== 0) throw new Error(`could not look up a branch name: ${why(r)}`);
  }
  throw new Error("no free branch name");
}

/** A free folder: <root>/.piayn/worktrees/<sessionId>, then <sessionId>-2... (a folder left by another home). */
async function freeFolder(runner: WtBackend, root: string, sessionId: string): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const p = (runner.path ?? POSIX_PATHS).join(root, WORKTREES_DIR, `${sessionId}${n === 1 ? "" : `-${n}`}`);
    if (await runner.pathKind(p) === "missing") return p;
  }
  throw new Error("no free worktree folder");
}

/**
 * (Stage 10.3a, D485) How a new worktree is made, beyond the defaults (base head, nothing fetched, the source's changes
 * carried): `base` a ref (its full name and its short one for answers, refs/heads/x -> x, refs/remotes/o/x -> o/x) made
 * at its commit; `fetch` that one branch from its remote first (the owner asked: fetch: true or the project's fetch);
 * `carry` false: the source's changes and new files stay where they are (a base other than head always).
 */
export type WorktreePlan = { base: { kind: "head" } | { kind: "ref"; ref: string; name: string }; fetch?: { remote: string; branch: string }; carry: boolean; copy?: WorktreeCopyPlan };
/**
 * (Stage 10.3b, D486) The ignored files a new worktree gets from its source: `auto` (the source's .worktreeinclude when
 * it is a regular file, else the env file rule of src/worktree-loss.ts) or `custom` patterns (gitignore syntax).
 */
export type WorktreeCopyPlan = { use: "auto" | "custom"; patterns: string[] };
/** A copied file as the worktree has it (meta.worktree.copied: worktree-loss does not count it while it is so). */
export type CopiedFile = { path: string; size: number; mtimeMs: number };
/** The copy's outcome for an answer: files copied, skipped (link, there already, size), `more` (past the cap), `failed`. */
export type CopiedSummary = { count: number; skipped: number; more?: true; failed?: string };
/** A make's answer beyond the worktree: the base's short name (a ref base), the fetch's failure (made from the cached ref), the copy. */
export type WorktreeMade = { worktree: Worktree; skipped: string[]; stats: WorktreeStats; base?: string; fetched?: { failed: FetchFailure }; copied?: CopiedSummary; copiedFiles?: CopiedFile[]; branchKept?: string; setup?: { status: string; code: number | null } };
export type FetchFailure = "fetch_failed" | "fetch_timeout" | "fetch_auth";
/** (Stage 10.3f) A make's step as `event: worktree {id, step}` says it: "add" after a fetch only (it is the first step otherwise), "copy" when the ignored files are copied one by one (an SSH host's helper copies them with the add). */
export type WorktreeMakeStep = "fetch" | "add" | "copy";
/** What a make tells its caller as it goes: a fetch that failed (its line for the log), each step as it starts (Stage 10.3f). */
type MakeHear = { fetchFailed?: (line: string) => void; step?: (s: WorktreeMakeStep) => void };
/** A fetch's time (design 03 §1: 20 s; PIAYN_WORKTREE_FETCH_MS: tests' shorter one). */
export const WORKTREE_FETCH_MS = Number(stubEnv("PIAYN_WORKTREE_FETCH_MS")) > 0 ? Number(stubEnv("PIAYN_WORKTREE_FETCH_MS")) : 20_000;
const FETCH_MAX_BYTES = 64 * 1024;
const shortRef = (ref: string) => ref.replace(/^refs\/(?:heads|remotes)\//, "");
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * (Stage 10.3a) A plan from the base asked for (POST /api/sessions, PiP, the project's settings), before the session
 * exists: `default` is what refs/remotes/origin/HEAD names (or <r>/HEAD when the repository has one remote r only);
 * a ref must exist now unless it is fetched first; a fetch needs a remote-tracking base whose remote git lists. Never
 * the network (the remotes' names and the refs are local). Throws WorktreeError 400 worktree_unavailable {reason:
 * no_such_base} and 400 bad_worktree {reason: fetch_needs_remote}.
 */
export async function planWorktree(runner: WtBackend, root: string, want: { base: WorktreeBase; fetch: boolean; carry: boolean }): Promise<WorktreePlan> {
  const none = () => refuse(WorktreeError, "worktree_unavailable", "there is no such base branch here", { status: 400, params: { reason: "no_such_base" } });
  if (want.base.kind === "head") return { base: { kind: "head" }, carry: want.carry };
  const rl = await git(runner, root, ["remote"]);
  const remotes = rl.code === 0 ? rl.stdout.split("\n").map((x) => x.trim()).filter((x) => REMOTE_NAME.test(x)) : [];
  let ref: string;
  if (want.base.kind === "default") {
    const head = async (r: string) => { const s = await git(runner, root, ["symbolic-ref", "-q", `refs/remotes/${r}/HEAD`]); return s.code === 0 ? s.stdout.trim() : ""; };
    ref = (remotes.includes("origin") ? await head("origin") : "") || (remotes.length === 1 ? await head(remotes[0]!) : "");
    if (!refShape(ref) || !ref.startsWith("refs/remotes/")) throw none();
  } else ref = want.base.ref;
  let fetch: WorktreePlan["fetch"];
  if (want.fetch) {
    // the remote: the longest listed name the ref starts with (a remote's name may hold "/"); the branch: the rest
    const r = ref.startsWith("refs/remotes/") ? remotes.filter((x) => ref.startsWith(`refs/remotes/${x}/`)).sort((a, b) => b.length - a.length)[0] : undefined;
    const branch = r ? ref.slice(`refs/remotes/${r}/`.length) : "";
    if (!r || !branch || !refNameOk(branch) || /^-|[:*+]/.test(branch)) throw refuse(WorktreeError, "bad_worktree", "a fetch needs a remote-tracking base branch", { status: 400, params: { reason: "fetch_needs_remote" } });
    fetch = { remote: r, branch };
  } else {
    const v = await git(runner, root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]); // (refs/…: no option; no --end-of-options, git 2.24's)
    if (v.code !== 0 || !SHA.test(v.stdout.trim())) throw none();
  }
  return { base: { kind: "ref", ref, name: shortRef(ref) }, ...(fetch ? { fetch } : {}), carry: false };
}

/**
 * (Stage 10.3a) A base by its short name (PiP's session_start): "HEAD" the source's HEAD, else the local branch of that
 * name, else the remote-tracking one (refs/heads/<n>, then refs/remotes/<n>). Throws WorktreeError 400
 * worktree_unavailable {reason: no_such_base}.
 */
export async function baseByName(runner: WtBackend, root: string, name: string): Promise<WorktreeBase> {
  if (name === "HEAD") return { kind: "head" };
  for (const ref of [`refs/heads/${name}`, `refs/remotes/${name}`]) {
    if (!refShape(ref)) continue;
    const v = await git(runner, root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (v.code === 0 && SHA.test(v.stdout.trim())) return { kind: "ref", ref };
  }
  throw refuse(WorktreeError, "worktree_unavailable", "there is no such base branch here", { status: 400, params: { reason: "no_such_base" } });
}

/** fetchBranch's environment over the command's (a local one's is host-shell.ts hostToolEnv; an SSH host's the login's). */
export const FETCH_ENV: Record<string, string> = { ...GIT_SAFE_ENV, GIT_NO_LAZY_FETCH: "1", SSH_ASKPASS_REQUIRE: "never" };
/**
 * fetchBranch's argv. (Stage 10.3s, SR3 O2a) An SSH host's login GIT_ALLOW_PROTOCOL would win over
 * protocol.ext.allow=never (ext:... lets an ext:: transport run): `env -u` drops it (run()'s env only adds; a local
 * command never has it, hostToolEnv; not on a Windows host, which has no env program). (SR3 O10) --no-prune, whatever
 * fetch.prune or remote.<r>.prune say. (Stage 11.1p, D572) --refmap=: the repository's own remote.<r>.fetch never maps
 * what comes into refs/heads (git's opportunistic update of the configured refspecs would make or move a local branch);
 * only the refspec given here moves a ref.
 */
export function fetchArgv(flavor: "posix" | "win32", f: { remote: string; branch: string }): string[] {
  const { remote: r, branch: b } = f;
  return [...(flavor === "win32" ? [] : ["env", "-u", "GIT_ALLOW_PROTOCOL"]), "git", ...GIT_SAFE_ARGS, "-c", "protocol.ext.allow=never", "-c", "protocol.fd.allow=never", "-c", "fetch.recurseSubmodules=false",
    "fetch", "--quiet", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "--upload-pack=git-upload-pack", "--refmap=",
    "--end-of-options", r, `+refs/heads/${b}:refs/remotes/${r}/${b}`];
}

/**
 * (Stage 10.3a, D485; design 03 §1) The owner's fetch of one branch before a new worktree: a user command's git (the
 * owner's global config, credential helper, url.insteadOf and ssh as their own `git fetch`), never asked for input
 * (no terminal prompt, no ssh askpass, stdin /dev/null), the repository's ext:: and fd:: transports refused on the
 * command line (protocol.<x>.allow: the last value wins) and its remote's uploadpack program replaced by
 * --upload-pack (NOT -c remote.<r>.uploadpack: for that key git takes the FIRST value, the repository's — "more than
 * one uploadpack given, using the first", git 2.53), no hooks or fsmonitor (GIT_SAFE_ARGS), no auto maintenance
 * after it, no tags, no submodules, nothing pruned, only refs/remotes/<r>/<b> moved; WORKTREE_FETCH_MS at most. Answers undefined, or why it failed
 * and git's last line (masked, URLs left out: one may hold a token) for the log.
 */
async function fetchBranch(runner: WtBackend, root: string, f: { remote: string; branch: string }): Promise<{ failed: FetchFailure; line: string } | undefined> {
  return fetchFailure(await runFetch(runner, fetchArgv(runner.path?.flavor ?? "posix", f), fetchRunOptions(root, WORKTREE_FETCH_MS)));
}

/**
 * (Stage 11.6f) A fetch argv run; a git that refuses an option it does not know (exit 129: --no-write-fetch-head and
 * --no-auto-maintenance are git 2.29's, --end-of-options 2.24's) runs it again without them, its auto gc off by
 * config instead — it writes FETCH_HEAD, as the owner's own fetch does. (The remote is a listed name, REMOTE_NAME: no
 * "-" first; the refspec starts with "+".)
 */
export async function runFetch(runner: Pick<WtBackend, "run">, argv: string[], opts: ReturnType<typeof fetchRunOptions>) {
  const r = await runner.run(argv, opts);
  if (r.code !== 129) return r;
  const at = argv.indexOf("fetch");
  const old = new Set(["--no-write-fetch-head", "--no-auto-maintenance", "--end-of-options"]);
  return runner.run([...argv.slice(0, at), "-c", "gc.auto=0", ...argv.slice(at).filter((a) => !old.has(a))], opts);
}

/**
 * (Stage 11.1n, D572) The branch pickers' fetch of one remote (src/branches.ts fetchFolder): fetchArgv's guards and env
 * (the same user-command git, never asked for input, --refmap= too), every branch of the remote `r` into
 * refs/remotes/<r>/*. Nothing else: no tags, no prune, no submodules, no FETCH_HEAD, no maintenance.
 */
export function fetchAllArgv(flavor: "posix" | "win32", r: string): string[] {
  return [...fetchArgv(flavor, { remote: r, branch: "*" }).slice(0, -3), "--end-of-options", r, `+refs/heads/*:refs/remotes/${r}/*`];
}
/** The picker fetch's run options: fetchBranch's (the network, a user command's env, output capped), `timeoutMs` its time. */
export const fetchRunOptions = (cwd: string, timeoutMs: number) => ({ cwd, env: FETCH_ENV, net: true, userCommand: true, timeoutMs, maxBytes: FETCH_MAX_BYTES });

/** A fetch's outcome: undefined when it went, else why (timeout, auth, the rest) and git's last line (masked, no URL). */
export function fetchFailure(res: { code: number | null; stdout: string; stderr: string; timedOut?: boolean }): { failed: FetchFailure; line: string } | undefined {
  if (res.code === 0 && !res.timedOut) return undefined;
  const text = `${res.stderr}\n${res.stdout}`;
  const failed: FetchFailure = res.timedOut ? "fetch_timeout" : /authentication failed|could not read (?:username|password)|terminal prompts disabled|permission denied|\b40[13]\b/i.test(text) ? "fetch_auth" : "fetch_failed";
  const last = text.split("\n").map((x) => x.trim()).filter(Boolean).at(-1) ?? `exit ${res.code}`;
  return { failed, line: maskClip(last.replace(/[A-Za-z][A-Za-z0-9+.-]*::?\/{0,2}\S+/g, "<url>"), 200) };
}

/**
 * Makes a worktree for session `sessionId` of the project at `root` (a real path), from `fromCwd` (default the root; a
 * fork passes its source session's worktree): branch piayn/<sessionId> at fromCwd's HEAD, fromCwd's uncommitted
 * changes and new files carried over. Checks support first (WorktreeError 400). Any later failure removes what was
 * made (folder, branch) and throws WorktreeError 500 worktree_failed. Returns the worktree, the new files left out
 * for size (repository-controlled paths: mask before showing them) and what it cost. `o.checked`: the caller's own
 * checkWorktreeSupport of this root (POST /api/sessions, Stage 6.8b): not made again, counted in; its top level is the
 * source's when fromCwd is the root (git's answer for the same folder: not asked again either).
 * `o.claim` (Stage 6.9a, D368; the backend's file calls needed): the folder and the branch share one name, reserved by
 * the make's claim before git makes either (claimPath); a make that fails then drops it (dropClaim: also the branch a
 * failed git worktree add left, and what an SSH host's helper that died left) with `o.dropWith()`'s backend (default
 * this one; undefined: not now, the caller keeps the nonce for later), and `o.dropped` hears what that removed or kept
 * ("" when nothing was claimed) and whether the claim is gone. On success the claim stays: the caller releases it
 * (releaseClaim) once the session has the worktree.
 */
export async function createWorktree(sbIn: WtBackend, root: string, sessionId: string, fromCwd: string = root, o: { checked?: WorktreeCheck; claim?: string; dropWith?: () => WtBackend | undefined; dropped?: (text: string, done: boolean) => void; plan?: WorktreePlan; fetchFailed?: (line: string) => void; step?: (s: WorktreeMakeStep) => void } = {}): Promise<WorktreeMade> {
  if (!NUM_ID.test(sessionId)) throw new Error(`bad session id ${sessionId}`);
  if (o.claim !== undefined && !CLAIM.test(o.claim)) throw new Error("bad claim");
  const stats = noStats();
  const checked = o.checked?.root === root ? o.checked : undefined;
  if (checked) Object.assign(stats, { ...checked.stats, calls: [...checked.stats.calls] });
  const runner = tallied(sbIn, stats);
  let t0 = performance.now();
  const rootTop = checked ? checked.top : await checkSupport(runner, root);
  const lap = () => { const now = performance.now(), ms = Math.round(now - t0); t0 = now; return ms; };
  const plan: WorktreePlan = o.plan ?? { base: { kind: "head" }, carry: true };
  const hear: MakeHear = { fetchFailed: o.fetchFailed, step: o.step };
  if (o.claim === undefined) return makeWorktree(runner, root, sessionId, fromCwd, rootTop, stats, lap, plan, hear);
  const claim = o.claim;
  let died = false;
  try {
    return await makeWorktree(runner, root, sessionId, fromCwd, rootTop, stats, lap, plan, hear, claim, () => { died = true; });
  } catch (e) {
    // (an SSH host's helper that never answered may have left its steps running: they are killed first)
    const by = o.dropWith ? o.dropWith() : sbIn;
    if (!by) o.dropped?.("not dropped (the host is not connected)", false);
    else {
      await dropClaim(by, root, sessionId, claim, { stopSteps: died }).then(
        (d) => o.dropped?.(dropText(d), true),
        (x) => o.dropped?.(`its claim stays (${errLine(x, 200)})`, false),
      );
    }
    throw e;
  }
}

/** createWorktree after its checks (`claim`: written before git makes anything; `died`: the host's helper never answered). */
async function makeWorktree(runner: WtBackend, root: string, sessionId: string, fromCwd: string, rootTop: string, stats: WorktreeStats, lap: () => number, plan: WorktreePlan, hear: MakeHear, claim?: string, died?: () => void): Promise<WorktreeMade> {
  // (Stage 6.8d, D364) an SSH host's helper makes it in one call, the same steps there (6.8e: a fork's source too); a
  // posix host (undefined: it cannot, the steps one by one below; a Windows host's steps stay one by one, D369 — see
  // src/ssh/remote-worktree.ts).
  // (Stage 10.3a, D485) the base: fetched first when asked (a failure is not the make's: the cached ref), then its
  // commit, which git worktree add gets (no name git could read as an option, no upstream set). (Stage 10.3c) Before
  // the host's helper too: the fetch is a run with the network (net: true; the helper's steps have none), the commit
  // the server's to fix.
  let at = "HEAD", fetched: WorktreeMade["fetched"];
  if (plan.base.kind === "ref") {
    if (plan.fetch) {
      hear.step?.("fetch");
      const f = await fetchBranch(runner, root, plan.fetch);
      if (f) { fetched = { failed: f.failed }; hear.fetchFailed?.(`${f.failed}: ${f.line}`); }
      hear.step?.("add");
    }
    const v = await git(runner, root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${plan.base.ref}^{commit}`]);
    const sha = v.stdout.trim();
    if (v.code !== 0 || !SHA.test(sha)) throw refuse(WorktreeError, "worktree_failed", "there is no such base branch here", { status: 500, params: { reason: "no_such_base" } });
    at = sha;
  }
  const extra = { ...(plan.base.kind === "ref" ? { base: plan.base.name } : {}), ...(fetched ? { fetched } : {}) };
  if (runner.batch?.worktreeAdd && (runner.path ?? POSIX_PATHS) === POSIX_PATHS) {
    stats.checksMs += lap();
    // (Stage 10.3c) any plan: the base's commit, no carry and the ignored files copied are the helper's too (a helper
    // that does not know them answers not_supported: the steps one by one below); custom without patterns: nothing
    const copy = plan.copy;
    const include = !copy ? undefined : copy.use === "auto" ? { use: "auto" as const } : copy.patterns.length ? { use: "custom" as const, patterns: copy.patterns } : undefined;
    const asked: RemoteWorktreePlan = { ...(at !== "HEAD" ? { at } : {}), ...(plan.carry ? {} : { carry: false as const }), ...(include ? { include } : {}) };
    let out: RemoteWorktreeAdd | undefined;
    try { out = await runner.batch.worktreeAdd({ ...(fromCwd !== root ? { from: fromCwd } : { source: rootTop }), sessionId, max: COPY_MAX_BYTES, ...(claim ? { claim } : {}), ...asked }); }
    catch (e) { died?.(); throw e; }
    if (out) {
      const made = remoteMade(out, root, sessionId, fromCwd !== root ? undefined : rootTop, stats, lap(), asked);
      const inc = "made" in out ? out.made.include : undefined;
      // (the copy's answer as copyIgnoredFiles gives it)
      const copied: Pick<WorktreeMade, "copied" | "copiedFiles"> = !copy ? {} : !inc ? { copied: { count: 0, skipped: 0 }, copiedFiles: [] }
        : { copied: { count: inc.copied.length, skipped: inc.skipped, ...(inc.more ? { more: true as const } : {}), ...(inc.failed ? { failed: inc.failed } : {}) }, copiedFiles: inc.copied };
      return { ...made, ...extra, ...copied };
    }
  }
  // the source: a folder inside the project; its own top level (the root, or a worktree of it)
  let source = rootTop;
  if (fromCwd !== root) {
    const top = await git(runner, fromCwd, ["rev-parse", "--show-toplevel"]);
    if (top.code !== 0) throw refuse(WorktreeError, "worktree_unavailable", "the source folder is not in the repository", { status: 400, params: { reason: "not_git" } });
    source = top.stdout.trim();
  }
  stats.checksMs += lap();
  // (Stage 10.9i, D545) from the prune to the carry's list of new files: in the repository's gate (repoGate)
  const { worktree, listed } = await repoGate(runner, root, () => addAndCarry(runner, root, sessionId, source, at, stats, lap, plan, claim));
  const path = worktree.path;
  // (Stage 10.3b, D486) the ignored files asked for, after the carry (other files: those are not ignored); never fatal
  const copyIgnored = async () => { if (!plan.copy) return {}; hear.step?.("copy"); return copyIgnoredFiles(runner, source, path, plan.copy); };
  if (!listed) return { worktree, skipped: [], stats, ...extra, ...await copyIgnored() }; // (no carry: the source's changes stay there)
  try {
    const skipped = await copyNewFiles(runner, source, path, COPY_MAX_BYTES, listed);
    stats.carryMs += lap();
    return { worktree, skipped, stats, ...extra, ...await copyIgnored() };
  } catch (e: any) {
    await discardWorktree(runner, root, worktree).catch(() => undefined);
    throw refuse(WorktreeError, "worktree_failed", String(e?.message ?? e), { status: 500 });
  }
}

/**
 * makeWorktree's steps in the repository's gate: the exclude, prune, the names, git worktree add; with the carry, the
 * source's changes (stash create, apply) and its new files' list (`listed`; undefined without the carry). A carry that
 * fails discards the worktree (still in the gate) and throws.
 */
async function addAndCarry(runner: WtBackend, root: string, sessionId: string, source: string, at: string, stats: WorktreeStats, lap: () => number, plan: WorktreePlan, claim?: string): Promise<{ worktree: Worktree; listed?: Promise<string[]> }> {
  // (Stage 6.8c) at once: none of the four waits for another's answer (an SSH host: one command's round trip for them
  // all). The two file calls one after the other: together a command's time, and a second call at once would start a
  // second file helper on the host.
  const excluded = excludeDataFolder(runner, root);
  // (Stage 6.9a) claimed: one name for the folder and the branch, its claim made (after the exclude: it is under .piayn/)
  const [ex, pr, br, fo] = await Promise.allSettled([
    excluded,
    git(runner, root, ["worktree", "prune"]), // a folder deleted behind git's back (crash, rm -rf) frees its name
    claim ? excluded.then(() => claimedName(runner, root, sessionId, claim)) : freeBranch(runner, root, sessionId),
    claim ? Promise.resolve(undefined) : excluded.then(() => freeFolder(runner, root, sessionId)),
  ]);
  if (ex.status === "rejected") throw refuse(WorktreeError, "worktree_failed", String(ex.reason?.message ?? ex.reason), { status: 500 });
  if (pr.status === "rejected") throw pr.reason; // (its exit code is not looked at: only a call that failed)
  if (br.status === "rejected") throw br.reason;
  if (fo.status === "rejected") throw fo.reason;
  const named = br.value as string | { path: string; branch: string };
  const branch = typeof named === "string" ? named : named.branch, path = typeof named === "string" ? fo.value! : named.path;
  // (git makes the branch first: a checkout that fails leaves it, which the claim's drop then takes, Stage 6.9a)
  const add = await git(runner, source, ["worktree", "add", "-q", "-b", branch, path, at], { timeoutMs: SLOW_MS });
  if (add.code !== 0) throw refuse(WorktreeError, "worktree_failed", `git worktree add failed: ${why(add)}`, { status: 500 });
  const worktree: Worktree = { path, branch, source };
  stats.addMs = lap();
  if (!plan.carry) return { worktree };
  // (Stage 6.8c) an SSH project's list of new files beside the stash (neither changes what the other reads)
  let listed = runner.batch ? listNew(runner, source) : undefined;
  listed?.catch(() => undefined); // awaited by the copy; never an unhandled rejection meanwhile
  try {
    // uncommitted changes to tracked files, as a commit object that changes nothing in the source; empty when none
    const stash = await git(runner, source, ["stash", "create"], { env: IDENTITY, timeoutMs: SLOW_MS });
    if (stash.code !== 0) throw new Error(`git stash create failed: ${why(stash)}`);
    const changes = stash.stdout.trim();
    if (changes) {
      const apply = await git(runner, path, ["stash", "apply", "-q", changes], { env: IDENTITY, timeoutMs: SLOW_MS });
      if (apply.code !== 0) throw new Error(`git stash apply failed: ${why(apply)}`);
    }
    // (a local project's list in the gate too: git reads the source's index while no other step writes it)
    if (!listed) { const files = await listNew(runner, source); listed = Promise.resolve(files); }
    stats.carryMs = lap();
    return { worktree, listed };
  } catch (e: any) {
    await discardNow(runner, root, worktree).catch(() => undefined);
    throw refuse(WorktreeError, "worktree_failed", String(e?.message ?? e), { status: 500 });
  }
}

/**
 * An SSH host's worktreeAdd answer (Stage 6.8d) as createWorktree's: the worktree (its folder and branch the ones the
 * steps would have picked: <root>/.piayn/worktrees/<id>[-n], piayn/<id>[-n]), or the error the steps one by one throw
 * for the step that failed — the exclude's and every step's after git worktree add as worktree_failed (the host removed
 * what was made), git worktree add's as worktree_failed, a refusal (`error`) or an fs step's message as such.
 * `ms`: the call's time; the carry's part is the host's.
 */
function remoteMade(out: RemoteWorktreeAdd, root: string, sessionId: string, source: string | undefined, stats: WorktreeStats, ms: number, asked: RemoteWorktreePlan = {}): { worktree: Worktree; skipped: string[]; stats: WorktreeStats } {
  stats.host = out.steps;
  stats.carryMs = Math.min(Math.max(0, Math.round(out.carryMs)), ms);
  stats.addMs = ms - stats.carryMs;
  const fail = (message: string) => refuse(WorktreeError, "worktree_failed", message, { status: 500 });
  if ("made" in out) {
    const { path, branch, skipped } = out.made;
    // (the source sent, or a fork's as git answered it there: a folder inside the root, fsAnswerCheck)
    if (source !== undefined && out.made.source !== source) throw fail("the host's helper answered another source than the one asked for");
    const ours = (name: string) => name === sessionId || (name.startsWith(`${sessionId}-`) && /^([2-9]|[1-9]\d)$/.test(name.slice(sessionId.length + 1)));
    const name = path.slice(join(root, WORKTREES_DIR).length + 1);
    if (path !== join(root, WORKTREES_DIR, name) || !ours(name) || !branch.startsWith("piayn/") || !ours(branch.slice(6))) throw fail("the host's helper answered another worktree than the one asked for");
    // (Stage 10.3c) the plan as asked (a helper that ignored one made another worktree: failed, its claim dropped)
    if (out.made.at !== asked.at || out.made.carry !== asked.carry || (out.made.include === undefined) !== (asked.include === undefined)) throw fail("the host's helper made the worktree with another plan than the one asked for");
    return { worktree: { path, branch, source: out.made.source }, skipped, stats };
  }
  const { failed, r, error, message } = out;
  if (failed === "source") {
    // (a fork's: git found no repository there; a refusal as run() throws it)
    if (r) throw refuse(WorktreeError, "worktree_unavailable", "the source folder is not in the repository", { status: 400, params: { reason: "not_git" } });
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

/** A removal done: the inner worktrees removed (and whether each one's branch went), the made branch's end. */
export type RemoveDone = Extract<RemoveOutcome, { removed: true }>;
/**
 * Removes a worktree's folder (forced: uncommitted changes in it go too) and prunes git's record of it. A folder
 * already gone is only pruned. (Stage 11.9p, D596) The worktrees of the repository inside it (an agent's `git worktree
 * add` there) go first with a plain remove, and only when none of them has anything to lose: else nothing is removed
 * (src/worktree-life.ts removeChecked) and it throws WorktreeError nested_worktrees (409, params {count, changes, env,
 * unknown, locked}); `discardNested` (Stage 11.9t, D602: the person saw that loss) removes them forced. (D601) The
 * removed inner ones' branches and `wt.made` (the branch piayn made; none: no branch is looked at) are deleted when
 * none of their commits is their own (settleBranch); the others stay. Throws on a failure (git's message, masked).
 */
export async function removeWorktree(runner: WtBackend, root: string, wt: Pick<Worktree, "path"> & { made?: string }, o: { discardNested?: boolean } = {}): Promise<RemoveDone> {
  return repoGate(runner, root, () => removeNow(runner, root, wt, o));
}
async function removeNow(runner: WtBackend, root: string, wt: Pick<Worktree, "path"> & { made?: string }, o: { discardNested?: boolean } = {}): Promise<RemoveDone> {
  const out = await removeChecked(runner, root, { path: wt.path, ...(wt.made ? { made: wt.made } : {}) }, { slowMs: SLOW_MS, ...(o.discardNested ? { discardNested: true } : {}) });
  if (out.removed) return out;
  if (out.why === "nested_changes" || out.why === "nested_locked") {
    const t = outcomeTotals(out);
    const which = out.nested.filter((l) => l.locked || !l.loss?.changes || !l.loss.env || l.loss.changes.count > 0 || l.loss.env.count > 0).map((l) => maskAll(l.path)).slice(0, 3).join(", ");
    throw refuse(WorktreeError, "nested_worktrees", `nothing removed: ${t.count === 1 ? "the worktree inside it has" : "worktrees inside it have"} uncommitted changes, ignored env files or a lock, or could not be checked (${which}${out.message ? `; ${out.message}` : ""})`, { status: 409, params: { ...t } });
  }
  throw new Error(out.message ?? "the worktree was not removed");
}

/**
 * (Stage 11.9w, D605; design-worktree-life §4.10) A session's worktree folder deleted outside piayn, made again on its
 * branch: in the repository's gate, git's record of it pruned, then `git worktree add <path> <branch>` (no -b: its
 * commits as they are; what was uncommitted in the folder is lost already). The folder must still be missing (409
 * worktree_not_gone). Answers `{ missing: true }` when the branch is gone too (the caller makes a new worktree), and
 * refuses 409 worktree_unavailable {reason: branch_checked_out} when another worktree has the branch now. Then the
 * ignored files of `o.copy` from the root (as a new worktree gets them, D486; never fatal). A failure of git worktree
 * add: WorktreeError 500 worktree_failed (nothing made).
 */
export async function remakeWorktree(runner: WtBackend, root: string, wt: { path: string; branch: string }, o: { copy?: WorktreeCopyPlan } = {}): Promise<{ missing: true } | { missing?: undefined; copied?: CopiedSummary; copiedFiles?: CopiedFile[] }> {
  if (!refNameOk(wt.branch) || wt.branch.startsWith("-")) return { missing: true };
  const added = await repoGate(runner, root, async () => {
    await git(runner, root, ["worktree", "prune"]);
    if (await runner.pathKind(wt.path) !== "missing") throw refuse(WorktreeError, "worktree_not_gone", "the worktree's folder is there", { status: 409 });
    const has = await git(runner, root, ["show-ref", "--verify", "--quiet", `refs/heads/${wt.branch}`]);
    if (has.code === 1) return false;
    if (has.code !== 0) throw refuse(WorktreeError, "worktree_failed", `could not look up the branch: ${why(has)}`, { status: 500 });
    const list = await listWorktrees(runner, root);
    if ("unknown" in list) throw refuse(WorktreeError, "worktree_failed", `could not list the worktrees: ${list.unknown}`, { status: 500 });
    if (list.entries.some((e) => e.branch === `refs/heads/${wt.branch}`)) throw refuse(WorktreeError, "worktree_unavailable", "another worktree has the branch checked out", { status: 409, params: { reason: "branch_checked_out" } });
    const add = await git(runner, root, ["worktree", "add", "-q", wt.path, wt.branch], { timeoutMs: SLOW_MS });
    if (add.code !== 0) throw refuse(WorktreeError, "worktree_failed", `git worktree add failed: ${why(add)}`, { status: 500 });
    return true;
  });
  if (!added) return { missing: true };
  return o.copy ? copyIgnoredFiles(runner, root, wt.path, o.copy) : {};
}

/**
 * Undoes a worktree a session never got: its folder and its branch — (Stage 13.2j) a branch with commits of its own (a
 * setup command's) stays (settleBranch, as any removal's). Answers what stayed, for the log ("": nothing).
 */
export async function discardWorktree(runner: WtBackend, root: string, wt: Worktree): Promise<string> {
  return repoGate(runner, root, () => discardNow(runner, root, wt));
}
async function discardNow(runner: WtBackend, root: string, wt: Worktree): Promise<string> {
  const done = await removeNow(runner, root, { path: wt.path }).catch(() => undefined);
  const branch = await settleBranch(runner, root, wt.branch);
  return `${branch.gone || branch.why === "missing" ? "" : `; ${branchText(wt.branch, { branch })}`}${keptText(done?.kept)}`;
}

