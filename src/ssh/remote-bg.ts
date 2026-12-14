// The SSH remote helper's bg mode (Stage 12.3m, D629): a session's background task on a Linux or macOS host (the
// server's side is src/ssh/helper-bg.ts; src/features/background.ts runs it as it runs a local one).
// - op start: the task's folder ~/.cache/piayn/<serverId>/bg/<host>/<task>/ (700) gets spec.json (600: argv, folder,
//   environment, the log's size, the server's boot id), and this bundle runs again detached as `bg keep <serverId>
//   <host> <task>` (its own session, no stdio): the keeper. It reads the spec and removes it, starts the command in a
//   process group of its own (as the run mode, D373 programFile; the user's command: the login environment as given)
//   and writes state.json {pid, start, keeper, keeperStart, boot}. The answer comes once state.json is there.
//   The keeper is no child of the helper or of sshd's session: a connection that drops leaves the task running.
// - Its output (stdout and stderr in the order they come) goes into the folder's pieces o-<first byte>, two at most,
//   each half the server's log size: what the server did not read while it was away is kept up to that size, as the
//   server's own log keeps it. When the command ends the keeper waits for the rest of its output (exitGraceMs), kills
//   what is left of its group (as the run mode), and writes exit.json {code, signal}; then it exits.
// - op watch: one channel of a host follows the server's tasks there from the byte each was read to: `o` frames (the
//   task's 32 hex, then its bytes), `s` {t, skipped} for bytes no piece keeps any more, `x` {t, code, signal} once it
//   ended and all of it was sent (its folder removed then), or {t, gone: true} for a task whose folder is not there.
//   Until the channel's stdin ends.
// - op stop: the task's group, while state.json's pid is still that process (its start time) and leads its group:
//   SIGINT first when the server gives a grace, then SIGKILL. Its end comes through the watch.
// - op sweep (each connection's probe): the tasks of another boot (a server that stopped or crashed: they are lost,
//   as a local task's group dies with its server) and those the server names (a stop that could not reach the host)
//   killed, the keeper too, and their folders removed; a folder with no state.json a minute old (a keeper that never
//   started) removed.
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { noEnvFileArgs } from "../bun-env.ts";
import type { ConfineFlavor } from "./confine.ts";
import { hostFlavor, rootState } from "./remote-fs.ts";
import type { HelperErrorCode } from "./helper-codes.ts";
import type { OsAdapter } from "./remote-os.ts";
import { programFile, SERVER_ID, type RunIo } from "./remote-run.ts";
import { SSH_FRAME, SSH_HOST_ID, SSH_LIMITS } from "./types.ts";

/** A task's id on the host: the server's 32 hex. */
export const BG_TASK = /^[0-9a-f]{32}$/;
/** The server run's id (src/ssh/helper-bg.ts BG_BOOT). */
export const BG_BOOT_RE = /^[0-9a-f]{16,64}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isStr = (v: unknown): v is string => typeof v === "string";
const noNul = (s: string) => !s.includes("\0");
/** The size of the host's log a task may ask for (the server's BG_LOG_BYTES is 8 MiB). */
export const BG_HOST_MAX_BYTES = 256 * 1024 * 1024;

/** A refusal of an op: its code is one of the helper's (src/ssh/helper-codes.ts). */
export class BgOpError extends Error { constructor(readonly code: HelperErrorCode, message: string) { super(message); } }
const bad = (m: string) => new BgOpError("invalid", m);

/** The folder of this server's tasks for this host entry. */
export const bgRoot = (home: string, serverId: string, host: string) => join(home, ".cache", "piayn", serverId, "bg", host);

/** The fields every op names: this server and host entry (checked). */
function whose(p: any): { serverId: string; host: string } {
  if (!isStr(p?.serverId) || !SERVER_ID.test(p.serverId)) throw bad("invalid serverId");
  if (!isStr(p?.host) || !SSH_HOST_ID.test(p.host)) throw bad("invalid host");
  return { serverId: p.serverId, host: p.host };
}

export type BgStartIn = { argv: string[]; cwd: string[]; root: string; env: Record<string, string>; t: string; boot: string; bytes: number; serverId: string; host: string };
export function checkBgStart(p: any): BgStartIn {
  const w = whose(p);
  const { argv, cwd, root, env, t, boot, bytes } = p;
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 100_000 || !argv.every((a) => isStr(a) && noNul(a)) || argv[0] === "" || argv[0].startsWith("-")) throw bad("invalid argv");
  if (!Array.isArray(cwd) || cwd.length > 8 || !cwd.every((c) => isStr(c) && noNul(c))) throw bad("invalid cwd");
  if (!isStr(root) || !noNul(root)) throw bad("invalid root");
  if (!env || typeof env !== "object" || Array.isArray(env)) throw bad("invalid environment");
  for (const [k, v] of Object.entries(env)) if (!ENV_NAME.test(k) || !isStr(v) || !noNul(v)) throw bad(`invalid environment variable: ${k}`);
  if (!isStr(t) || !BG_TASK.test(t)) throw bad("invalid task");
  if (!isStr(boot) || !BG_BOOT_RE.test(boot)) throw bad("invalid boot");
  if (!Number.isInteger(bytes) || bytes < 2 || bytes > BG_HOST_MAX_BYTES) throw bad("invalid bytes");
  return { ...w, argv, cwd, root, env: env as Record<string, string>, t, boot, bytes };
}

/** Why a command did not start, as a shell says it (its code only: the message is not cut here, nor sent whole). */
const whyNot = (e: any) => (e?.code === "ENOENT" ? "command not found" : `cannot start it (${typeof e?.code === "string" && /^[A-Z0-9_]{1,20}$/.test(e.code) ? e.code : "error"})`);
const readJson = (file: string): any => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; } };
/** Whole or not there (a reader never sees half of it). */
const writeJson = (file: string, v: unknown) => { const tmp = `${file}.tmp`; writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 }); renameSync(tmp, file); };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** op start: the keeper started for the task; resolves with its pid once it ran the command (or could not). */
export async function bgStart(p: BgStartIn, os: OsAdapter, home: string, o: { flavor?: ConfineFlavor; waitMs?: number } = {}): Promise<{ pid: number | null }> {
  if (os.name === "windows") throw new BgOpError("not_supported", "background tasks need a Linux or macOS host");
  const flavor = o.flavor ?? hostFlavor();
  const state = rootState(p.root, flavor);
  if (state !== "ok") throw new BgOpError(state, `the project folder is ${state === "project_missing" ? "gone" : "not the one that was added"}`);
  let cwd = p.cwd.length ? undefined : p.root;
  for (const c of p.cwd) {
    try {
      const real = await realpath(flavor.path.resolve(p.root, c));
      if (flavor.inside(real, p.root) && (await stat(real)).isDirectory()) { cwd = real; break; }
    } catch { /* the next one */ }
  }
  if (cwd === undefined) throw new BgOpError("bad_cwd", `not a folder in the project: ${p.cwd[0]}`);
  const top = bgRoot(home, p.serverId, p.host), dir = join(top, p.t);
  mkdirSync(top, { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 }); // (throws when it is there: a task id is never used twice)
  writeJson(join(dir, "spec.json"), { argv: p.argv, cwd, env: p.env, bytes: p.bytes, boot: p.boot });
  const bun = (process.versions as any).bun as string | undefined;
  const k = spawn(process.execPath, [...noEnvFileArgs(bun === undefined ? "node" : "bun", bun ?? "", "posix"), process.argv[1] ?? "", "bg", "keep", p.serverId, p.host, p.t], { cwd: dir, detached: true, stdio: "ignore" });
  k.on("error", () => {});
  k.unref();
  const until = Date.now() + (o.waitMs ?? 15_000);
  while (Date.now() < until) {
    const s = readJson(join(dir, "state.json"));
    if (s) return { pid: Number.isInteger(s.pid) ? s.pid : null };
    if (k.exitCode !== null) break;
    await sleep(20);
  }
  try { process.kill(k.pid!, "SIGKILL"); } catch {}
  rmSync(dir, { recursive: true, force: true });
  throw new BgOpError("unknown", "the task's keeper did not start");
}

/** The pieces of a task's log: their first bytes, in order. */
function pieces(dir: string): number[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  return names.map((n) => /^o-(\d{1,15})$/.exec(n)).filter((m): m is RegExpExecArray => !!m).map((m) => Number(m[1])).sort((a, b) => a - b);
}

/** The keeper (`bg keep <serverId> <host> <task>`): runs the task's command until it ends (see the head comment). */
export async function bgKeep(args: string[], os: OsAdapter, home: string): Promise<void> {
  const [serverId, host, t] = args;
  if (!isStr(serverId) || !SERVER_ID.test(serverId) || !isStr(host) || !SSH_HOST_ID.test(host) || !isStr(t) || !BG_TASK.test(t)) process.exit(2);
  const dir = join(bgRoot(home, serverId, host), t);
  const spec = readJson(join(dir, "spec.json"));
  rmSync(join(dir, "spec.json"), { force: true });
  if (!spec || !Array.isArray(spec.argv) || typeof spec.cwd !== "string" || !Number.isInteger(spec.bytes)) process.exit(2);
  const half = Math.max(1, Math.floor(spec.bytes / 2));
  let total = 0, fd = openSync(join(dir, "o-0"), "a", 0o600), inPiece = 0;
  const put = (b: Uint8Array | string) => {
    const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b;
    // (a piece is never more than half: a big chunk is cut across pieces)
    for (let off = 0; off < bytes.length;) {
      const part = bytes.subarray(off, off + (half - inPiece));
      try { writeSync(fd, part); } catch { return; }
      off += part.length; total += part.length; inPiece += part.length;
      if (inPiece < half) continue;
      try { closeSync(fd); } catch {}
      fd = openSync(join(dir, `o-${total}`), "a", 0o600);
      inPiece = 0;
      // (two pieces: this one and the one before)
      const ps = pieces(dir);
      for (const s of ps.slice(0, Math.max(0, ps.length - 2))) rmSync(join(dir, `o-${s}`), { force: true });
    }
  };
  const done = (code: number | null, signal: string | null) => {
    try { closeSync(fd); } catch {}
    writeJson(join(dir, "exit.json"), { code, signal });
    process.exit(0);
  };
  const me = { keeper: process.pid, keeperStart: os.startTime(process.pid) ?? null, boot: spec.boot };
  const env: Record<string, string> = spec.env && typeof spec.env === "object" ? spec.env : {};
  const file = programFile(spec.argv[0], env, { win: false });
  const notStarted = (why: string, code: number) => {
    writeJson(join(dir, "state.json"), { pid: null, start: null, ...me });
    put(`piayn: ${String(spec.argv[0]).slice(0, 200)}: ${why}\n`);
    done(code, null);
  };
  if (file === undefined) return notStarted("command not found", 127);
  let child;
  try { child = spawn(file, spec.argv.slice(1), { argv0: spec.argv[0], cwd: spec.cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e: any) { return notStarted(whyNot(e), 126); }
  if (child.pid === undefined) {
    const e = await new Promise<any>((r) => { child.once("error", r); child.once("spawn", () => r(undefined)); });
    if (e !== undefined) return notStarted(whyNot(e), e?.code === "ENOENT" ? 127 : 126);
  }
  const pid = child.pid!;
  const start = os.startTime(pid);
  writeJson(join(dir, "state.json"), { pid, pgid: pid, start: start ?? null, ...me });
  let ended = 0, onEnded = () => {};
  const streamEnd = () => { if (++ended === 2) onEnded(); };
  child.stdout!.on("data", put).on("end", streamEnd).on("error", streamEnd);
  child.stderr!.on("data", put).on("end", streamEnd).on("error", streamEnd);
  // (a SIGTERM or SIGHUP to the keeper ends the task first: nothing is left without its keeper)
  for (const s of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(s, () => { os.killTree(pid, { start }); });
  const exit = await new Promise<{ code: number | null; signal: string | null }>((r) => { child.on("exit", (code, signal) => r({ code, signal })); child.on("error", () => {}); });
  const grace = (ms: number) => new Promise<void>((r) => {
    if (ended >= 2) return r();
    const timer = setTimeout(r, ms);
    onEnded = () => { clearTimeout(timer); r(); };
  });
  await grace(SSH_LIMITS.exitGraceMs);
  os.killTree(pid, { exited: true, start }); // (what the command left behind in its group)
  await grace(SSH_LIMITS.exitGraceMs);
  child.stdout?.destroy(); child.stderr?.destroy();
  done(exit.code, exit.signal);
}

const ownLeader = (os: OsAdapter, pid: unknown, start: unknown): pid is number =>
  Number.isInteger(pid) && (pid as number) > 1 && typeof start === "string" && os.startTime(pid as number) === start && os.groupOf(pid as number) === pid;

/** op stop: the task's group (SIGINT first when `graceMs`, then SIGKILL); whether it was there to stop. */
export async function bgStop(p: any, os: OsAdapter, home: string): Promise<{ stopped: boolean }> {
  const w = whose(p);
  if (!isStr(p.t) || !BG_TASK.test(p.t)) throw bad("invalid task");
  const graceMs = p.graceMs === undefined ? 0 : p.graceMs;
  if (!Number.isInteger(graceMs) || graceMs < 0 || graceMs > 600_000) throw bad("invalid graceMs");
  const dir = join(bgRoot(home, w.serverId, w.host), p.t);
  const s = readJson(join(dir, "state.json"));
  if (!s || !ownLeader(os, s.pid, s.start)) return { stopped: false };
  if (graceMs > 0) {
    try { process.kill(-s.pid, "SIGINT"); } catch {}
    const until = Date.now() + graceMs;
    while (Date.now() < until && ownLeader(os, s.pid, s.start)) await sleep(50);
  }
  if (ownLeader(os, s.pid, s.start)) os.killTree(s.pid, { start: s.start });
  return { stopped: true };
}

/** op sweep: another boot's tasks and the named ones killed and removed (see the head comment). */
export function bgSweep(p: any, os: OsAdapter, home: string, now = Date.now()): { killed: number; removed: number } {
  const w = whose(p);
  if (!isStr(p.boot) || !BG_BOOT_RE.test(p.boot)) throw bad("invalid boot");
  const stop = p.stop === undefined ? [] : p.stop;
  if (!Array.isArray(stop) || stop.length > 4096 || !stop.every((x: unknown) => isStr(x) && BG_TASK.test(x))) throw bad("invalid stop");
  const named = new Set<string>(stop);
  const top = bgRoot(home, w.serverId, w.host);
  let names: string[];
  try { names = readdirSync(top); } catch { return { killed: 0, removed: 0 }; }
  let killed = 0, removed = 0;
  for (const name of names) {
    if (!BG_TASK.test(name)) continue;
    const dir = join(top, name);
    const s = readJson(join(dir, "state.json"));
    if (!s) {
      let old = false;
      try { old = now - statSync(dir).mtimeMs > 60_000; } catch {}
      if (old) { rmSync(dir, { recursive: true, force: true }); removed++; }
      continue;
    }
    if (s.boot === p.boot && !named.has(name)) continue;
    if (ownLeader(os, s.pid, s.start)) { os.killTree(s.pid, { start: s.start }); killed++; }
    // (its keeper leads a group of its own: setsid)
    if (Number.isInteger(s.keeper) && s.keeper > 1 && typeof s.keeperStart === "string" && os.startTime(s.keeper) === s.keeperStart) os.killTree(s.keeper, { start: s.keeperStart });
    rmSync(dir, { recursive: true, force: true });
    removed++;
  }
  return { killed, removed };
}

const PER_TICK = 256 * 1024;
const enc = new TextEncoder();

/**
 * op watch: the named tasks followed from their bytes until the channel's stdin ends (see the head comment). `tickMs`
 * the looks' spacing (tests: shorter).
 */
export async function bgWatch(p: any, io: RunIo, home: string, o: { tickMs?: number } = {}): Promise<void> {
  const w = whose(p);
  if (!Array.isArray(p.tasks) || p.tasks.length > 4096) throw bad("invalid tasks");
  const at = new Map<string, number>();
  for (const x of p.tasks) {
    if (!x || !isStr(x.t) || !BG_TASK.test(x.t) || !Number.isSafeInteger(x.at) || x.at < 0) throw bad("invalid tasks");
    at.set(x.t, x.at);
  }
  const top = bgRoot(home, w.serverId, w.host);
  let open = true;
  io.frames(() => {}, () => { open = false; process.exit(0); });
  io.send(SSH_FRAME.ready, JSON.stringify({ ok: true }));
  const send = async (type: Parameters<RunIo["send"]>[0], payload: Uint8Array | string) => {
    if (!io.send(type, payload)) await new Promise<void>((r) => io.drain(r));
  };
  const tick = o.tickMs ?? 200;
  const buf = new Uint8Array(PER_TICK);
  while (open) {
    for (const [t, from] of [...at]) {
      const dir = join(top, t);
      // (its end read first: every byte written before it is in the pieces when they are read below)
      const exit = readJson(join(dir, "exit.json"));
      const ps = pieces(dir);
      if (!ps.length) {
        let there = true;
        try { statSync(dir); } catch { there = false; }
        if (!there) { await send(SSH_FRAME.exit, JSON.stringify({ t, gone: true })); at.delete(t); }
        continue;
      }
      let pos = from;
      if (pos < ps[0]!) { await send(SSH_FRAME.skipped, JSON.stringify({ t, skipped: ps[0]! - pos })); pos = ps[0]!; }
      let sent = 0, end = pos;
      for (let i = 0; i < ps.length && sent < PER_TICK; i++) {
        const first = ps[i]!, next = ps[i + 1];
        if (next !== undefined && next <= pos) continue;
        let fd: number;
        try { fd = openSync(join(dir, `o-${first}`), "r"); } catch { break; }
        try {
          for (;;) {
            const n = readSync(fd, buf, 0, Math.min(buf.length, PER_TICK - sent), pos - first);
            if (n <= 0) break;
            const frame = new Uint8Array(32 + n);
            frame.set(enc.encode(t), 0);
            frame.set(buf.subarray(0, n), 32);
            await send(SSH_FRAME.stdout, frame);
            pos += n; sent += n;
            if (sent >= PER_TICK) break;
          }
        } finally { closeSync(fd); }
        end = pos;
      }
      at.set(t, end);
      if (exit && sent < PER_TICK) {
        // (all of it sent: nothing more comes once exit.json is there)
        await send(SSH_FRAME.exit, JSON.stringify({ t, code: Number.isInteger(exit.code) ? exit.code : null, signal: typeof exit.signal === "string" ? exit.signal.slice(0, 32) : null }));
        at.delete(t);
        rmSync(dir, { recursive: true, force: true });
      }
    }
    await sleep(tick);
  }
}
