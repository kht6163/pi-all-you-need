// The remote helper's run mode (Stage 3.9d, D163; the wiki's SSH remote projects design §6.5): one argv in the
// project's folder for the server's run() (src/project-sandbox.ts RunOptions / RunResult) and the bash tool's exec.
// - The command is spawned detached, so it leads its own process group; a pidfile ~/.cache/piayn/<serverId>/run/
//   <nonce>.json {pid, pgid, start} lets the reaper (§6.6) kill it if this helper dies first.
// - The output caps are applied here, before anything crosses SSH: the first (or with keepTail the last) maxBytes of
//   each stream, the rest read and dropped (truncated). With `window` (the bash tool, pi-durable tool.js outputWindow)
//   only the tail of the combined output is sent, at most every minIntervalMs, and what is dropped is announced in an
//   `s` frame ({stream, skipped}: the ShellOutputSkip of the decoded text) just before the chunk it precedes.
// - Watchdog: the channel's stdin ending (the server cancelled, its client was killed, the master dropped), a `k`
//   frame, timeoutMs, or no frame for helperIdleMs (the heartbeat lost) SIGKILLs the group.
// - After the main process exits the helper waits SSH_LIMITS.exitGraceMs for the rest of the output (the pipes' end),
//   then kills the group anyway: a `cmd &` left behind would hold the channel until the timeout (locally the bwrap pid
//   namespace takes it down). Then the `x` frame, the pidfile removed, exit. A process that left the group (setsid)
//   survives: the documented remaining risk.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { ConfineFlavor } from "./confine.ts";
import { SSH_FRAME, SSH_LIMITS, type SshFrameType, type SshRunExit } from "./types.ts";
import { hostFlavor, rootState } from "./remote-fs.ts";
import type { OsAdapter } from "./remote-os.ts";
import { realpath, stat } from "node:fs/promises";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A server id as a file name: piayn's own (data/ssh/hosts.json serverId). */
export const SERVER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isStr = (v: unknown): v is string => typeof v === "string";
const noNul = (s: string) => !s.includes("\0");

export type RunWindow = { maxBytes: number; maxLines: number; minIntervalMs: number };
/** The checked parameters (SshRunParams plus the server id of the pidfile's folder). */
export type RunIn = {
  argv: string[]; cwd: string[]; root: string; env?: Record<string, string>; stdin: boolean; timeoutMs: number;
  maxBytes: number; keepTail: boolean; window?: RunWindow; nonce: string; serverId: string;
};

/** The parameters as run() checks them (src/project-sandbox.ts), or the reason they are refused. */
export function checkRunParams(p: any): { ok: true; value: RunIn } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  if (!p || typeof p !== "object") return bad("bad parameters");
  const { argv, cwd, root, env, stdin, timeoutMs, maxBytes, keepTail, window, nonce, serverId } = p;
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 100_000 || !argv.every((a) => isStr(a) && noNul(a)) || argv[0] === "" || argv[0].startsWith("-")) return bad("invalid argv");
  if (!Array.isArray(cwd) || cwd.length > 8 || !cwd.every((c) => isStr(c) && noNul(c))) return bad("invalid cwd");
  if (!isStr(root) || !noNul(root)) return bad("invalid root");
  if (env !== undefined) {
    if (!env || typeof env !== "object" || Array.isArray(env)) return bad("invalid environment");
    for (const [k, v] of Object.entries(env)) if (!ENV_NAME.test(k) || !isStr(v) || !noNul(v)) return bad(`invalid environment variable: ${k}`);
  }
  if (typeof stdin !== "boolean" || typeof keepTail !== "boolean") return bad("bad parameters");
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) return bad("invalid timeoutMs");
  if (!Number.isInteger(maxBytes) || maxBytes < 0 || maxBytes > 1024 * 1024 * 1024) return bad("invalid maxBytes");
  if (window !== undefined) {
    const w = window;
    if (!w || !Number.isInteger(w.maxBytes) || w.maxBytes < 1 || w.maxBytes > SSH_LIMITS.frameBytes - 4 || !Number.isInteger(w.maxLines) || w.maxLines < 1
      || !Number.isFinite(w.minIntervalMs) || w.minIntervalMs < 0 || w.minIntervalMs > 60_000 || keepTail) return bad("invalid window");
  }
  if (!isStr(nonce) || !/^[0-9a-f]{16,64}$/.test(nonce)) return bad("invalid nonce");
  if (!isStr(serverId) || !SERVER_ID.test(serverId)) return bad("invalid serverId");
  return { ok: true, value: { argv, cwd, root, env, stdin, timeoutMs, maxBytes, keepTail, window: window && { maxBytes: window.maxBytes, maxLines: window.maxLines, minIntervalMs: window.minIntervalMs }, nonce, serverId } };
}

/** UTF-8 byte length of a string as TextEncoder writes it (a lone surrogate is U+FFFD: 3 bytes). */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
const newlines = (s: string) => { let n = 0; for (let i = s.indexOf("\n"); i !== -1; i = s.indexOf("\n", i + 1)) n++; return n; };

/**
 * Where the kept tail of `text` starts when it is more than the window: the shortest suffix that is still more than
 * the window (more than maxBytes bytes, or more than maxLines newlines), so the omitted part can never be in the
 * caller's kept tail (pi-durable ShellOutputInfo.skipped). 0: nothing can be omitted.
 */
export function windowCut(text: string, maxBytes: number, maxLines: number): number {
  let byBytes = -1;
  let bytes = 0;
  for (let i = text.length; i > 0;) {
    let j = i - 1;
    const c = text.charCodeAt(j);
    if ((c & 0xfc00) === 0xdc00 && j > 0 && (text.charCodeAt(j - 1) & 0xfc00) === 0xd800) j--;
    bytes += utf8Length(text.slice(j, i));
    i = j;
    if (bytes > maxBytes) { byBytes = i; break; }
  }
  let byLines = -1;
  for (let i = text.length - 1, n = 0; i >= 0; i--) if (text.charCodeAt(i) === 10 && ++n > maxLines) { byLines = i; break; }
  return Math.max(byBytes, byLines, 0);
}

export type RunIo = {
  /** Writes a frame; false: wait for drain() before more output. */
  send(type: SshFrameType, payload: Uint8Array | string): boolean;
  drain(cb: () => void): void;
  /** Writes the last frame and exits the process. */
  finish(type: SshFrameType, payload: string): void;
  /** Subscribes to the frames after params, and the end of the channel's stdin. */
  frames(onFrame: (type: string, payload: Uint8Array) => void, onEnd: () => void): void;
};

const json = (v: unknown) => JSON.stringify(v);

/** Runs one command (the checked params) and reports it over io; resolves when the `x` frame is written. */
export async function runCommand(p: RunIn, io: RunIo, os: OsAdapter, home: string, o: { idleMs?: number; flavor?: ConfineFlavor } = {}): Promise<void> {
  const refuse = (code: string, message: string) => io.finish(SSH_FRAME.ready, json({ ok: false, error: { code, message } }));
  const flavor = o.flavor ?? hostFlavor();
  const state = rootState(p.root, flavor);
  if (state !== "ok") return refuse(state, `the project folder is ${state === "project_missing" ? "gone" : "not the one that was added"}`);
  // the first candidate that is an existing folder inside the root by real path (run()'s cwd check); none: refused
  let cwd = p.cwd.length ? undefined : p.root;
  for (const c of p.cwd) {
    try {
      const real = await realpath(flavor.path.resolve(p.root, c));
      if (flavor.inside(real, p.root) && (await stat(real)).isDirectory()) { cwd = real; break; }
    } catch { /* the next one */ }
  }
  if (cwd === undefined) return refuse("bad_cwd", `not a folder in the project: ${p.cwd[0]}`);

  let child: ChildProcess;
  const notStarted = (e: any) => {
    // as a shell reports a command it cannot start (run() execs through bash: 127 / 126)
    io.send(SSH_FRAME.ready, json({ ok: true }));
    // within the caps like any output (the server kills a helper that sends more than it promised)
    let msg: Uint8Array = Buffer.from(`piayn: ${p.argv[0]!.slice(0, 200)}: ${e?.code === "ENOENT" ? "command not found" : String(e?.message ?? e).slice(0, 200)}\n`);
    const cap = p.window ? p.window.maxBytes : p.maxBytes;
    const cut = msg.length > cap;
    if (cut) msg = msg.subarray(0, cap);
    if (msg.length) io.send(SSH_FRAME.stderr, msg);
    io.finish(SSH_FRAME.exit, json({ code: e?.code === "ENOENT" ? 127 : 126, signal: null, truncated: cut && !p.window, timedOut: false } satisfies SshRunExit));
  };
  try {
    child = spawn(p.argv[0]!, p.argv.slice(1), {
      cwd, env: p.env ?? process.env, detached: os.name !== "windows", windowsHide: true,
      stdio: [p.stdin ? "pipe" : "ignore", "pipe", "pipe"],
    });
  } catch (e: any) {
    return notStarted(e);
  }
  if (child.pid === undefined) {
    // node reports a failed start as an "error" event (and no pid)
    const e = await new Promise<any>((r) => { child.once("error", r); child.once("spawn", () => r(undefined)); });
    if (e !== undefined) return notStarted(e);
  }
  io.send(SSH_FRAME.ready, json({ ok: true }));
  const pid = child.pid;
  const untrack = pid !== undefined ? os.track(pid) : () => {};
  const pidDir = `${home}/.cache/piayn/${p.serverId}/run`;
  const pidFile = `${pidDir}/${p.nonce}.json`;
  if (pid !== undefined) {
    try {
      mkdirSync(pidDir, { recursive: true, mode: 0o700 });
      writeFileSync(pidFile, json({ pid, pgid: pid, start: os.startTime(pid) ?? null }), { mode: 0o600 });
    } catch { /* no pidfile: the watchdog still kills it; only the reaper cannot */ }
  }

  let killed = false, timedOut = false, truncated = false, exited = false;
  let code: number | null = null, signal: string | null = null;
  const kill = () => { if (pid !== undefined) { killed ||= !exited; os.killTree(pid); } };

  // ---- output ------------------------------------------------------------------------------------------------
  const sent = { stdout: 0, stderr: 0 };
  const tails = { stdout: [] as Uint8Array[], stderr: [] as Uint8Array[] };
  const kept = { stdout: 0, stderr: 0 };
  const typeOf = (s: "stdout" | "stderr") => (s === "stdout" ? SSH_FRAME.stdout : SSH_FRAME.stderr);
  let paused = false;
  const pause = () => {
    if (paused) return;
    paused = true;
    child.stdout?.pause(); child.stderr?.pause();
    io.drain(() => { paused = false; child.stdout?.resume(); child.stderr?.resume(); });
  };
  const sendChunked = (type: SshFrameType, bytes: Uint8Array) => {
    for (let off = 0; off < bytes.length; off += 1024 * 1024) if (!io.send(type, bytes.subarray(off, off + 1024 * 1024))) pause();
  };
  // window mode: the decoded text of both streams in arrival order, sent at most every minIntervalMs
  const w = p.window;
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  let pending: { stream: "stdout" | "stderr"; text: string }[] = [];
  let pendingBytes = 0, pendingLines = 0, lastFlush = 0;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    lastFlush = Date.now();
    if (!pending.length || !w) return;
    const parts = pending;
    const over = pendingBytes > w.maxBytes || pendingLines > w.maxLines;
    pending = []; pendingBytes = 0; pendingLines = 0;
    const text = over ? parts.map((x) => x.text).join("") : "";
    const cut = over ? windowCut(text, w.maxBytes, w.maxLines) : 0;
    if (cut > 0) {
      const last = parts[parts.length - 1]!.stream;
      const skipped = text.slice(0, cut);
      io.send(SSH_FRAME.skipped, json({ stream: last, skipped: { bytes: utf8Length(skipped), newlines: newlines(skipped), endsWithNewline: skipped.endsWith("\n") } }));
      if (!io.send(typeOf(last), text.slice(cut))) pause();
      return;
    }
    // within the window: every piece as it came, neighbours of one stream merged
    const merged: typeof parts = [];
    for (const x of parts) { const m = merged[merged.length - 1]; if (m && m.stream === x.stream) m.text += x.text; else merged.push({ ...x }); }
    for (const x of merged) if (!io.send(typeOf(x.stream), x.text)) pause();
  };
  const addText = (stream: "stdout" | "stderr", text: string) => {
    if (!text) return;
    pending.push({ stream, text });
    pendingBytes += utf8Length(text);
    pendingLines += newlines(text);
    if (!flushTimer) flushTimer = setTimeout(flush, Math.max(0, lastFlush + w!.minIntervalMs - Date.now()));
  };
  const onData = (stream: "stdout" | "stderr") => (chunk: Uint8Array) => {
    if (w) { addText(stream, decoders[stream].decode(chunk, { stream: true })); return; }
    if (p.keepTail) {
      const t = tails[stream];
      t.push(chunk);
      kept[stream] += chunk.length;
      while (t.length > 1 && kept[stream] - t[0]!.length >= p.maxBytes) { kept[stream] -= t.shift()!.length; truncated = true; }
      return;
    }
    const left = p.maxBytes - sent[stream];
    if (left <= 0) { if (chunk.length) truncated = true; return; }
    const take = chunk.length <= left ? chunk : chunk.subarray(0, left);
    if (take.length < chunk.length) truncated = true;
    sent[stream] += take.length;
    sendChunked(typeOf(stream), take);
  };
  let ended = 0;
  let onEnded = () => {};
  const streamEnd = () => { if (++ended === 2) onEnded(); };
  child.stdout!.on("data", onData("stdout")).on("end", streamEnd).on("error", streamEnd);
  child.stderr!.on("data", onData("stderr")).on("end", streamEnd).on("error", streamEnd);
  child.stdin?.on("error", () => {});

  // ---- watchdog ----------------------------------------------------------------------------------------------
  const idleMs = o.idleMs ?? SSH_LIMITS.helperIdleMs;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = () => { clearTimeout(idle); idle = setTimeout(kill, idleMs); };
  touch();
  const timer = setTimeout(() => { timedOut = true; kill(); }, p.timeoutMs);
  io.frames((type, payload) => {
    touch();
    if (type === SSH_FRAME.stdin) { if (child.stdin && !child.stdin.writableEnded) child.stdin.write(payload); }
    else if (type === SSH_FRAME.stdinEnd) child.stdin?.end();
    else if (type === SSH_FRAME.kill) kill();
    else if (type !== SSH_FRAME.heartbeat) kill(); // a second params frame: a confused peer
  }, () => kill()); // the channel's stdin ended: the server is gone or cancelled (the watchdog)

  // ---- the end ----------------------------------------------------------------------------------------------
  const exitedP = new Promise<void>((resolve) => {
    child.on("exit", (c, s) => { exited = true; code = c; signal = s; resolve(); });
    child.on("error", () => {});
  });
  await exitedP;
  const grace = (ms: number) => new Promise<void>((r) => {
    if (ended >= 2) return r();
    const t = setTimeout(r, ms);
    onEnded = () => { clearTimeout(t); r(); };
  });
  await grace(SSH_LIMITS.exitGraceMs);
  if (pid !== undefined) os.killTree(pid); // whatever the command left behind in its group
  await grace(SSH_LIMITS.exitGraceMs);
  child.stdout?.destroy(); child.stderr?.destroy();
  clearTimeout(timer); clearTimeout(idle);
  if (w) { for (const s of ["stdout", "stderr"] as const) addText(s, decoders[s].decode()); flush(); }
  if (p.keepTail) {
    for (const s of ["stdout", "stderr"] as const) {
      let all = concat(tails[s]);
      if (all.length > p.maxBytes) { all = all.subarray(all.length - p.maxBytes); truncated = true; }
      sendChunked(typeOf(s), all);
    }
  }
  untrack();
  if (pid !== undefined) { try { rmSync(pidFile, { force: true }); } catch {} }
  const exit: SshRunExit = { code: killed ? null : code, signal: killed ? "SIGKILL" : signal, truncated, timedOut };
  io.finish(SSH_FRAME.exit, json(exit));
}

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
