// A session's git worktree made on an SSH host in one call (Stage 6.8d, D364): the fs-mode method worktreeAdd runs on
// the host the steps src/worktrees.ts createWorktree runs one by one for a local project — .git/info/exclude, git
// worktree prune, a free branch, a free folder, git worktree add, stash create / apply, the new files' list and copy —
// so a new worktree session waits for one round trip to the host instead of one channel and helper process per git
// command (each about three round trips, Stage 6.8a's count). A fork's source (the top level of the folder it is made
// from) is its first step (6.8e). worktreeCheck (6.8e) is checkWorktreeSupport's look in one call: the root's .git,
// git's rev-parse there, a .git above the root — the server decides from them as from its own calls.
// Each git runs as the run mode runs a command (src/ssh/remote-run.ts runCommand, in this process: its argv check,
// the root and cwd confined by real path, its own process group, a pidfile the reaper knows, the output caps, the
// timeout), with the argv and environment the server's run() gives an SSH host's git: GIT_REMOTE_ARGS + GIT_SAFE_ARGS
// before the step's fixed arguments, the host's login environment (the server sends what it captured, §6.8) under
// GIT_REMOTE_ENV + GIT_SAFE_ENV (+ the stash identity). Nothing of the argv comes from the request: the session id
// (digits), the source folder (confined to the root, a folder) or a fork's folder (each step's cwd is confined) and the
// copy cap are its only inputs. The steps' limits are the server's (src/git-safe.ts, project-runner.ts run()'s
// defaults: tests/ssh-worktree.test.ts pins them).
// A failure after git worktree add removes what was made (worktrees.ts discardWorktree's commands), as the server does.
// (Stage 6.9a, D368) With a claim (the server's nonce), the folder and the branch share one name, reserved by its claim
// (worktrees.ts claimPath: made new before git makes either; another make's claim of a name: the next one), and every
// step's pidfile nonce starts with the nonce, so what a killed helper left is the server's to find: it kills those
// steps (the reap mode's prefix) and drops the claim (worktrees.ts dropClaim). A failure's cleanup here runs only while
// the make's claim is there (its nonce), and removes it once the folder and the branch are gone; else the server does.
// The answer carries the failing step and git's RAW output: the server masks it (worktrees.ts why()).
// A helper that ends (its channel's stdin closed, the pool's deadline, idle) kills the steps still running
// (stopSteps, at its exit); one killed outright leaves their pidfiles to the reaper (§6.6).
// worktreeCheck runs on every host (a Windows one too, Stage 6.9c, D369: the look and the git step the server's calls
// one by one make there, its argv, environment and folder through the same runCommand, in one call instead of a file
// call and a command). worktreeAdd runs on posix hosts only: a Windows host answers not_supported and
// the server makes the worktree call by call — there every step's pidfile start time and process tracking run
// PowerShell synchronously (remote-os.ts windowsAdapter), so the steps a make runs at once would wait for each other in
// this one process where the steps one by one run them in processes of their own; that one call is faster there is
// not known (D369).
import { randomBytes } from "node:crypto";
import { GIT_REMOTE_ARGS, GIT_REMOTE_ENV, GIT_SAFE_ARGS, GIT_SAFE_ENV, GIT_STASH_IDENTITY, WORKTREE_LIST_BYTES, WORKTREE_SLOW_MS } from "../git-safe.ts";
import { NUM_ID } from "../ids.ts";
import type { ConfineFlavor } from "./confine.ts";
import type { OsAdapter } from "./remote-os.ts";
import { checkRunParams, runCommand, SERVER_ID, type RunIo } from "./remote-run.ts";
import { SSH_FRAME, SSH_LIMITS, type SshWorktreeStep } from "./types.ts";

declare const PIAYN_TEST_BUILD: boolean;
const testBuild = typeof PIAYN_TEST_BUILD !== "undefined" && PIAYN_TEST_BUILD;

/** run()'s defaults for a step that names none (src/project-runner.ts RUN_TIMEOUT_MS, RUN_MAX_BYTES). */
export const STEP_DEFAULTS = { timeoutMs: 10_000, maxBytes: 1024 * 1024 } as const;
/** The worktrees' folder under the root (src/worktrees.ts WORKTREES_DIR). */
export const WORKTREES_SUBDIR = ".piayn/worktrees";

/** What a git step gave: run()'s result, or the run mode's refusal (project_missing, project_replaced, bad_cwd, invalid). */
export type StepOut = { code: number | null; stdout: string; stderr: string; truncated: boolean; timedOut: boolean } | { refused: { code: string; message: string } };
const refusedOf = (s: StepOut) => ("refused" in s ? s.refused : undefined);

/** What the method needs of the fs helper it runs in (src/ssh/remote-fs.ts createRemoteFs). */
export type WorktreeFs = {
  root: string;
  flavor: ConfineFlavor;
  /** a folder's real path, confined to the root (throws outside it or when not a folder) */
  dirIn(p: unknown): Promise<string>;
  /** lstat / stat of an absolute path: its kind */
  kind(o: { path: string; follow?: boolean }): Promise<string>;
  /** whether a folder above the root has a .git */
  repoAbove(): Promise<boolean>;
  appendExclude(): Promise<unknown>;
  copyNew(o: { from: string; into: string; files: string[]; max: number }): Promise<{ skipped: string[] }>;
  /** a new file inside the root, its folders made (O_EXCL, no link followed) */
  newFile(path: string, text: string): Promise<void>;
  /** a small regular file's text (no link followed), else undefined; a file removed (a link: itself) */
  smallFile(path: string, max: number): Promise<string | undefined>;
  removeFile(path: string): Promise<void>;
};
export type WorktreeHost = { os: () => OsAdapter; home: () => string };

/** The kill functions of the steps running in this process (stopSteps). */
const running = new Set<() => void>();
/** Kills every step still running (their process groups): the helper's exit. */
export function stopSteps(): void { for (const k of [...running]) k(); }
/** The worktreeAdd calls not answered yet (endSteps waits for their cleanup). */
const inflight = new Set<Promise<unknown>>();
let ending = false;
/**
 * The helper ends (its stdin closed: the server cut the call off or is gone; idle; SIGTERM): the running steps killed,
 * no new step but a failure's cleanup, which the killed calls then do — a worktree made but not answered goes again,
 * as the server would have removed it. At most `ms` (then the exit kills what still runs).
 */
export async function endSteps(ms: number): Promise<void> {
  ending = true;
  stopSteps();
  if (!inflight.size) return;
  let t: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => { t = setTimeout(r, ms); })]);
  clearTimeout(t);
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** (Stage 6.9a) A claim's nonce (src/worktrees.ts CLAIM) and the file of a worktree name's claim in the worktrees' folder (worktrees.ts claimPath). */
export const CLAIM_NONCE = /^[0-9a-f]{32}$/;
export const claimFile = (name: string) => `.claim-${name}`;
/** A full object id (SHA-1 or SHA-256), as git stash create prints one. */
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** What a worktreeAdd answer holds beside its list of new files left out (its steps, the path, the branch). */
const ANSWER_ROOM = 64 * 1024;
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid" });
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** The run mode's io in this process: the output kept, the exit (or the refusal) answered once. */
function stepIo(): { io: RunIo; out: Promise<StepOut>; cancel(): void } {
  const parts = { stdout: [] as Uint8Array[], stderr: [] as Uint8Array[] };
  let resolve!: (v: StepOut) => void;
  const out = new Promise<StepOut>((r) => { resolve = r; });
  let onEnd: (() => void) | undefined;
  let cancelled = false;
  const bytes = (p: Uint8Array | string) => (typeof p === "string" ? new TextEncoder().encode(p) : p);
  const text = (l: Uint8Array[]) => new TextDecoder().decode(Buffer.concat(l));
  const io: RunIo = {
    send: (type, payload) => {
      if (type === SSH_FRAME.stdout) parts.stdout.push(bytes(payload));
      else if (type === SSH_FRAME.stderr) parts.stderr.push(bytes(payload));
      return true;
    },
    drain: (cb) => queueMicrotask(cb),
    finish: (type, payload) => {
      let v: any;
      try { v = JSON.parse(payload); } catch { v = undefined; }
      if (type === SSH_FRAME.exit && v) resolve({ code: v.code ?? null, stdout: text(parts.stdout), stderr: text(parts.stderr), truncated: v.truncated === true, timedOut: v.timedOut === true });
      else resolve({ refused: { code: String(v?.error?.code ?? "invalid"), message: String(v?.error?.message ?? "the step was refused") } });
    },
    frames: (_f, end) => { onEnd = end; if (cancelled) end(); },
  };
  return { io, out, cancel: () => { cancelled = true; onEnd?.(); } };
}

/** The worktreeAdd method over one fs helper's tools (`host`: the OS adapter and the account's home, the pidfiles' place). */
export function worktreeMethods(t: WorktreeFs, host: WorktreeHost) {
  const P = t.flavor.path;

  /**
   * One git step in `cwd` (inside the root): the server's argv and environment for an SSH host's git, run as the run
   * mode runs it. Its timeout is the step's, cut to what is left of the call's budget (none left: timed out, not run);
   * a cleanup step (`cleanup`) has its own timeout whole and still runs while the helper ends, no other step does.
   */
  async function git(ctx: Ctx, cwd: string, args: string[], o: { timeoutMs?: number; maxBytes?: number; env?: Record<string, string>; cleanup?: boolean } = {}): Promise<StepOut> {
    if (ending && !o.cleanup) return { refused: { code: "ssh_helper_failed", message: "the remote helper is ending" } };
    let timeoutMs = o.timeoutMs ?? STEP_DEFAULTS.timeoutMs;
    if (!o.cleanup) {
      const left = Math.floor(ctx.deadline - performance.now());
      if (left <= 0) return { code: null, stdout: "", stderr: "", truncated: false, timedOut: true };
      timeoutMs = Math.min(timeoutMs, left);
    }
    const v = checkRunParams({
      argv: ["git", ...GIT_REMOTE_ARGS, ...GIT_SAFE_ARGS, ...args], cwd: [cwd], root: t.root,
      env: { ...ctx.env, ...GIT_REMOTE_ENV, ...GIT_SAFE_ENV, ...(o.env ?? {}) }, stdin: false,
      timeoutMs, maxBytes: o.maxBytes ?? STEP_DEFAULTS.maxBytes, keepTail: false,
      // (a claimed make's: the claim and a step number, so the server can reap what a killed helper left, Stage 6.9a)
      nonce: ctx.claim ? `${ctx.claim}${(++ctx.steps).toString(16).padStart(8, "0")}` : randomBytes(16).toString("hex"), serverId: ctx.serverId,
    });
    if (!v.ok) return { refused: { code: "invalid", message: v.message } };
    const s = stepIo();
    running.add(s.cancel);
    try {
      // (no heartbeat comes in this process: the idle watchdog after the timeout, which ends the step first)
      await runCommand(v.value, s.io, host.os(), host.home(), { idleMs: v.value.timeoutMs + SSH_LIMITS.helperIdleMs, flavor: t.flavor });
      return await s.out;
    } finally { running.delete(s.cancel); }
  }

  /** A call's login environment and server id checked; its budget's end. */
  function context(o: any): Ctx {
    if (!o || typeof o !== "object") throw invalid("bad parameters");
    const env = o.env;
    if (!env || typeof env !== "object" || Array.isArray(env)) throw invalid("invalid environment");
    let size = 0;
    for (const [k, x] of Object.entries(env)) {
      if (!ENV_NAME.test(k) || typeof x !== "string" || x.includes("\0")) throw invalid(`invalid environment variable: ${k}`);
      size += k.length + x.length + 2;
    }
    if (size > SSH_LIMITS.envBytes) throw invalid("the environment is over its cap");
    if (typeof o.serverId !== "string" || !SERVER_ID.test(o.serverId)) throw invalid("invalid serverId");
    // (a test build may shorten the budget)
    const budget = testBuild && Number.isFinite(o.__budgetMs) ? Number(o.__budgetMs) : SSH_LIMITS.worktree.budgetMs;
    if (o.claim !== undefined && (typeof o.claim !== "string" || !CLAIM_NONCE.test(o.claim))) throw invalid("invalid claim");
    return { env: env as Record<string, string>, serverId: o.serverId as string, deadline: performance.now() + budget, claim: o.claim as string | undefined, steps: 0 };
  }

  /**
   * The request's inputs checked: the session id; the source folder (inside the root) or, for a fork, `from` (a folder
   * whose top level git answers: the source); the copy cap; the call's context.
   */
  async function inputs(o: any) {
    const ctx = context(o);
    const sessionId = o.sessionId;
    if (typeof sessionId !== "string" || !NUM_ID.test(sessionId)) throw invalid("invalid sessionId");
    if (o.from !== undefined ? typeof o.from !== "string" || o.source !== undefined : typeof o.source !== "string") throw invalid("invalid source");
    if (o.source !== undefined) await t.dirIn(o.source); // a folder inside the root (each step confines its cwd again)
    return { sessionId, source: o.source as string | undefined, from: o.from as string | undefined, max: clamp(o.max, 0, 50 * 1024 * 1024, 50 * 1024 * 1024), ctx };
  }

  /**
   * (Stage 6.8e) src/worktrees.ts checkWorktreeSupport's look, on this host in one call: the root's .git (lstat), git's
   * one rev-parse there (its whole result: the server reads its lines) or its refusal, whether a folder above the root
   * has a .git. The server decides from them as from its own calls. (Stage 6.9c, D369) On every host: its one git step
   * runs as the run mode runs the server's rev-parse there (the host's path flavor, its OS adapter), with the same argv,
   * environment and folder.
   */
  async function worktreeCheck(o: any) {
    const ctx = context(o);
    const [dotGit, rp, above] = await Promise.all([
      t.kind({ path: P.join(t.root, ".git") }),
      git(ctx, t.root, ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir", "--verify", "--quiet", "HEAD"]),
      t.repoAbove(),
    ]);
    const m = "refused" in rp ? rp.refused.message : "";
    const said = m.length <= SSH_LIMITS.worktree.messageChars ? m : `the check was refused (its message is over ${SSH_LIMITS.worktree.messageChars} characters)`;
    return { dotGit, above, ...("refused" in rp ? { refused: { code: rp.refused.code, message: said } } : { r: rp }) };
  }

  /** worktreeAdd, counted in flight (endSteps waits for it). */
  function tracked(o: any) {
    const p = worktreeAdd(o);
    inflight.add(p);
    p.then(() => inflight.delete(p), () => inflight.delete(p));
    return p;
  }

  /**
   * src/worktrees.ts createWorktree after its checks, on this host: {made: {path, branch, skipped}} or {failed: step, r
   * (git's result) | refused (the run mode's refusal) | message}; `steps` each step's time here, `carryMs` the carry's.
   */
  async function worktreeAdd(o: any) {
    // (a Windows host: the server's steps one by one, D369 — see the head of this file)
    if (t.flavor.name !== "posix") throw Object.assign(new Error("worktreeAdd needs a posix host"), { code: "not_supported" });
    const { sessionId, from, max, ctx, source: given } = await inputs(o);
    let source = given ?? ""; // (a fork's: git's answer, below)
    const root = t.root;
    const steps: { what: string; ms: number }[] = [];
    const timed = <T>(what: string, f: () => Promise<T>): Promise<T> => {
      const t0 = performance.now();
      return f().finally(() => { steps.push({ what, ms: Math.round(performance.now() - t0) }); });
    };
    let carryMs = 0;
    const done = (v: Record<string, unknown>) => ({ ...v, steps, carryMs });
    // a failed step's output: its start, as much as the server reads of it (worktrees.ts why(): 300 characters,
    // masked; a cut one with its end marked cut); a message over its cap: said so, never cut
    const keep = SSH_LIMITS.worktree.outputChars, most = SSH_LIMITS.worktree.messageChars;
    const kept = (r: Exclude<StepOut, { refused: unknown }>) =>
      (r.stdout.length <= keep && r.stderr.length <= keep ? r : { ...r, stdout: r.stdout.slice(0, keep), stderr: r.stderr.slice(0, keep), truncated: true });
    const said = (step: string, m: string) => (m.length <= most ? m : `the ${step} step failed (its message is over ${most} characters)`);
    const failed = (step: SshWorktreeStep, s: StepOut | undefined, message?: string) => {
      const ref = s && refusedOf(s);
      return done({
        failed: step, ...(ref ? { refused: { code: ref.code, message: said(step, ref.message) } } : s && !("refused" in s) ? { r: kept(s) } : {}),
        ...(message !== undefined ? { message: said(step, message) } : {}),
      });
    };
    const msgOf = (e: any) => String(e?.message ?? e);

    // ---- a fork's source: the top level of the folder it is made from (worktrees.ts: before anything else)
    if (from !== undefined) {
      const top = await timed("git rev-parse --show-toplevel", () => git(ctx, from, ["rev-parse", "--show-toplevel"]));
      if ("refused" in top || top.code !== 0) return failed("source", top);
      source = top.stdout.trim();
    }

    // ---- worktrees.ts: the exclude, prune, a free branch and (after the exclude) a free folder, at once
    const freeBranch = async (): Promise<{ name: string } | { refused: StepOut }> => {
      for (let n = 1; n < 100; n++) {
        const name = `piayn/${sessionId}${n === 1 ? "" : `-${n}`}`;
        const r = await git(ctx, root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
        if ("refused" in r) return { refused: r };
        // (free: git's "no such ref" only, Stage 6.9a — never a name that may exist)
        if (r.code === 1) return { name };
        if (r.code !== 0) throw new Error(`could not look up a branch name (git show-ref ${r.timedOut ? "timed out" : `exit ${r.code}`})`);
      }
      throw new Error("no free branch name");
    };
    const freeFolder = async (): Promise<string> => {
      for (let n = 1; n < 100; n++) {
        const p = P.join(root, WORKTREES_SUBDIR, `${sessionId}${n === 1 ? "" : `-${n}`}`);
        if (await t.kind({ path: p }) === "missing") return p;
      }
      throw new Error("no free worktree folder");
    };
    // (Stage 6.9a) claimed: worktrees.ts claimedName — one name for the folder and the branch, both free, its claim made
    // new (another make's claim of it: the next name)
    const claimed = async (): Promise<{ name: string; path: string } | { refused: StepOut }> => {
      for (let n = 1; n < 100; n++) {
        const name = `${sessionId}${n === 1 ? "" : `-${n}`}`, path = P.join(root, WORKTREES_SUBDIR, name);
        const [k, r] = await Promise.all([t.kind({ path }), git(ctx, root, ["show-ref", "--verify", "--quiet", `refs/heads/piayn/${name}`])]);
        if ("refused" in r) return { refused: r };
        if (r.code !== 0 && r.code !== 1) throw new Error(`could not look up a branch name (git show-ref ${r.timedOut ? "timed out" : `exit ${r.code}`})`);
        if (k !== "missing" || r.code === 0) continue;
        const text = `${JSON.stringify({ session: sessionId, nonce: ctx.claim, path, branch: `piayn/${name}` })}\n`;
        try { await t.newFile(P.join(root, WORKTREES_SUBDIR, claimFile(name)), text); return { name: `piayn/${name}`, path }; }
        catch (e: any) { if (e?.code !== "EEXIST" && e?.code !== "ELOOP") throw e; }
      }
      throw new Error("no free worktree name");
    };
    const excluded = timed("appendExclude", () => t.appendExclude());
    const [ex, pr, br, fo] = await Promise.allSettled([
      excluded,
      timed("git worktree prune", () => git(ctx, root, ["worktree", "prune"])),
      ctx.claim ? excluded.then(() => timed("claim", claimed)) : timed("git show-ref --verify", freeBranch),
      ctx.claim ? Promise.resolve("") : excluded.then(() => timed("kind", freeFolder)),
    ]);
    if (ex.status === "rejected") return failed("exclude", undefined, msgOf(ex.reason));
    if (pr.status === "rejected") return failed("prune", undefined, msgOf(pr.reason));
    if ("refused" in pr.value) return failed("prune", pr.value); // (its exit code is not looked at: only a refusal)
    if (br.status === "rejected") return failed(ctx.claim ? "claim" : "branch", undefined, msgOf(br.reason));
    if ("refused" in br.value) return failed("branch", br.value.refused);
    if (fo.status === "rejected") return failed("folder", undefined, msgOf(fo.reason));
    const named = br.value as { name: string; path?: string };
    const branch = named.name, path = named.path ?? String(fo.value);
    // (Stage 6.9a) this make's claim still there (its nonce): else the server dropped what the make left (it thought this
    // helper dead) and the names may be another make's now: nothing of them is this helper's to remove any more
    const claimAt = P.join(root, WORKTREES_SUBDIR, claimFile(P.basename(path)));
    const claimHeld = async () => {
      if (!ctx.claim) return true;
      try { return JSON.parse((await t.smallFile(claimAt, 4096)) ?? "null")?.nonce === ctx.claim; } catch { return false; }
    };
    const add = await timed("git worktree add", () => git(ctx, source, ["worktree", "add", "-q", "-b", branch, path, "HEAD"], { timeoutMs: WORKTREE_SLOW_MS }));
    if ("refused" in add || add.code !== 0) return failed("add", add);

    // ---- the carry: the new files' list beside the stash; a failure removes the folder and the branch
    const c0 = performance.now();
    const listed = timed("git ls-files --others", () => git(ctx, source, ["ls-files", "--others", "--exclude-standard", "-z"], { timeoutMs: WORKTREE_SLOW_MS, maxBytes: WORKTREE_LIST_BYTES }));
    listed.catch(() => undefined);
    const discard = async () => {
      // worktrees.ts discardWorktree: removeWorktree (its errors dropped), then the branch — also while the helper ends
      if (!await claimHeld()) return;
      let gone = true;
      try {
        if (await t.kind({ path, follow: true }) === "dir") {
          const r = await git(ctx, root, ["worktree", "remove", "--force", "--force", path], { timeoutMs: WORKTREE_SLOW_MS, cleanup: true });
          gone = !("refused" in r) && r.code === 0;
        }
        if (gone) await git(ctx, root, ["worktree", "prune"], { cleanup: true });
      } catch { gone = false; /* as removeWorktree's rejection: dropped */ }
      const b = await git(ctx, root, ["branch", "-D", "-q", branch], { cleanup: true }).catch(() => undefined);
      // (Stage 6.9a) both gone: so is the claim (it would only keep the names from other makes; a drop finds nothing)
      if (ctx.claim && gone && b && !("refused" in b) && b.code === 0) await t.removeFile(claimAt).catch(() => undefined);
    };
    const carryFailed = async (step: SshWorktreeStep, s: StepOut | undefined, message?: string) => {
      await timed("discard", discard).catch(() => undefined);
      carryMs = Math.round(performance.now() - c0);
      return failed(step, s, message);
    };
    const stash = await timed("git stash create", () => git(ctx, source, ["stash", "create"], { env: GIT_STASH_IDENTITY, timeoutMs: WORKTREE_SLOW_MS }));
    if ("refused" in stash || stash.code !== 0) return carryFailed("stash", stash);
    const changes = stash.stdout.trim();
    // (an object id only goes into the next argv: stash create prints nothing else)
    if (changes && !OBJECT_ID.test(changes)) return carryFailed("stash", undefined, "git stash create answered no object id");
    if (changes) {
      const apply = await timed("git stash apply", () => git(ctx, path, ["stash", "apply", "-q", changes], { env: GIT_STASH_IDENTITY, timeoutMs: WORKTREE_SLOW_MS }));
      if ("refused" in apply || apply.code !== 0) return carryFailed("apply", apply);
    }
    let l: StepOut;
    try { l = await listed; } catch (e) { return carryFailed("list", undefined, msgOf(e)); }
    if ("refused" in l || l.code !== 0 || l.truncated) return carryFailed("list", l);
    let skipped: string[];
    try { skipped = (await timed("copyNew", () => t.copyNew({ from: source, into: path, files: l.stdout.split("\0").filter(Boolean), max }))).skipped; }
    catch (e) { return carryFailed("copy", undefined, msgOf(e)); }
    // an answer over the line cap would reach the server as an error after the worktree was made: removed now, the
    // copy's failure with the words the cap's own error has (the steps one by one: copyNew's answer, the same cap)
    if (JSON.stringify(skipped).length > SSH_LIMITS.lineBytes - ANSWER_ROOM) return carryFailed("copy", undefined, "the answer is over the helper's line limit");
    carryMs = Math.round(performance.now() - c0);
    return done({ made: { path, branch, skipped, source } });
  }

  return { worktreeAdd: tracked, worktreeCheck };
}
/**
 * A worktreeAdd call's: the login environment, the pidfiles' server id, the end of its budget (performance.now()); the
 * claim (Stage 6.9a) and the steps run so far (their pidfiles' nonces).
 */
type Ctx = { env: Record<string, string>; serverId: string; deadline: number; claim?: string; steps: number };
