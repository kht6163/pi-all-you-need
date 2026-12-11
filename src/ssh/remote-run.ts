// The remote helper's run mode (Stage 3.9d, D163; the wiki's SSH remote projects design §6.5): one argv in the
// project's folder for the server's run() (src/project-runner.ts RunOptions / RunResult) and the bash tool's exec.
// - A command named without a folder (the server's git, rmdir) is started from PATH's absolute entries only, never from
//   the project folder it runs in (Stage 6.9r, D373, programFile: a repository's own git or git.exe).
// - (Stage 7.1m, D380) The server's own command also gets only those entries in its PATH, its loader's lists and git's
//   paths (src/search-path.ts ownCommandEnv; Windows: NoDefaultCurrentDirectoryInExePath too), so what it starts by
//   name or loads — git's filter drivers (git-lfs), git-<sub>, a /bin/sh script's tar — is not the project's either; a
//   run the params mark `user` (the bash tool, !cmd, a goal's check, a background task: the user's own commands,
//   D351) keeps the login environment as it is. (Stage 7.4e-7.5b, D385-D389) The runtimes' file and data variables
//   likewise, on Windows by its rules (what git starts there from the account's config).
// - The command is spawned detached, so it leads its own process group; a pidfile ~/.cache/piayn/<serverId>/run/
//   <host>/<nonce>.json {pid, pgid, start} lets the reaper (§6.6) kill it if this helper dies first. (Stage 11.6s, D581)
//   <host> is the host entry's id: two entries that reach one home (two names of one machine, a shared NFS home) each
//   reap only what their own earlier connections left.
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
import { accessSync, constants, lstatSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { absolutePathEntries, absoluteWin32PathEntries, envPath, ownCommandEnv } from "../search-path.ts";
import type { ConfineFlavor } from "./confine.ts";
import { SSH_FRAME, SSH_HOST_ID, SSH_LIMITS, type SshFrameType, type SshRunExit } from "./types.ts";
import { hostFlavor, rootState } from "./remote-fs.ts";
import type { OsAdapter } from "./remote-os.ts";
import type { HelperErrorCode } from "./helper-codes.ts";
import { realpath, stat } from "node:fs/promises";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A server id as a file name: piayn's own (data/ssh/hosts.json serverId). */
export const SERVER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isStr = (v: unknown): v is string => typeof v === "string";
const noNul = (s: string) => !s.includes("\0");

export type RunWindow = { maxBytes: number; maxLines: number; minIntervalMs: number };
/** The checked parameters (SshRunParams plus the server id and the host entry's id of the pidfile's folder). */
export type RunIn = {
  argv: string[]; cwd: string[]; root: string; env?: Record<string, string>; stdin: boolean; timeoutMs: number;
  maxBytes: number; keepTail: boolean; window?: RunWindow; nonce: string; serverId: string; host: string; user?: true;
};

/** The parameters as run() checks them (src/project-runner.ts), or the reason they are refused. */
export function checkRunParams(p: any): { ok: true; value: RunIn } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  if (!p || typeof p !== "object") return bad("bad parameters");
  const { argv, cwd, root, env, stdin, timeoutMs, maxBytes, keepTail, window, nonce, serverId, host, user } = p;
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
  if (!isStr(host) || !SSH_HOST_ID.test(host)) return bad("invalid host");
  if (user !== undefined && typeof user !== "boolean") return bad("bad parameters");
  return { ok: true, value: { argv, cwd, root, env, stdin, timeoutMs, maxBytes, keepTail, window: window && { maxBytes: window.maxBytes, maxLines: window.maxLines, minIntervalMs: window.minIntervalMs }, nonce, serverId, host, ...(user ? { user: true as const } : {}) } };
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

/**
 * posix: a regular file this account may execute (execvp passes over a folder or a file without x and goes on);
 * "denied": a regular file it may not (execvp's EACCES when nothing else is found).
 */
const posixFile = (p: string): boolean | "denied" => {
  try { if (!statSync(p).isFile()) return false; } catch { return false; }
  try { accessSync(p, constants.X_OK); return true; } catch { return "denied"; }
};
/** Windows: anything there that is not a folder (libuv's GetFileAttributesW test; a link to a folder is a folder). */
const win32File = (p: string) => {
  try { lstatSync(p); } catch { return false; }
  try { return !statSync(p).isDirectory(); } catch { return true; }
};
/** The environment's PATH (Windows: any spelling, the first of them in sort order — node keeps that one for the child). */
export const pathOf = envPath;

/**
 * (Stage 6.9r, D373) The file a run starts for argv[0], or undefined: none. A name with a folder in it (posix "/";
 * Windows also "\" or a drive's ":") is the caller's choice, started as it is. A bare name is looked up in the
 * absolute entries of the run's PATH only (src/search-path.ts): the runtimes look it up from the spawn's folder too —
 * the project, whose files a repository brings — on posix for PATH's "." and relative entries (node also for an empty
 * one), on Windows first of all (libuv's search_path; NoDefaultCurrentDirectoryInExePath only in newer libuv, and in
 * the helper's environment): a repository's git.exe would run as the server's git, around core.hooksPath=/dev/null.
 * In the order the OS looks: posix the first regular file this account may execute (execvp; none, but one it may not:
 * that one, so the start fails with EACCES as before), Windows libuv's, each entry's name as it is when it has an
 * extension, then name.com, then name.exe. Without a PATH in the run's environment: posix node's default
 * /usr/bin:/bin, Windows the helper's own PATH (`parentPath`, as libuv).
 */
export function programFile(name: string, env: Record<string, string | undefined>, o: { win: boolean; isFile?: (path: string) => boolean | "denied"; parentPath?: string }): string | undefined {
  const isFile = o.isFile ?? (o.win ? win32File : posixFile);
  if (!o.win) {
    if (name.includes("/")) return name;
    let denied: string | undefined;
    for (const dir of absolutePathEntries(pathOf(env, false) ?? "/usr/bin:/bin")) {
      const k = isFile(`${dir}/${name}`);
      if (k === true) return `${dir}/${name}`;
      if (k === "denied") denied ??= `${dir}/${name}`;
    }
    return denied;
  }
  if (/[\\/:]/.test(name)) return name;
  if (name === "" || name === ".") return undefined;
  const dot = name.indexOf(".");
  const names = [...(dot !== -1 && dot < name.length - 1 ? [name] : []), ...["com", "exe"].map((e) => (name.endsWith(".") ? `${name}${e}` : `${name}.${e}`))];
  for (const dir of absoluteWin32PathEntries(pathOf(env, true) ?? o.parentPath ?? pathOf(process.env, true))) {
    const at = /[\\/:]$/.test(dir) ? dir : `${dir}\\`;
    for (const n of names) if (isFile(`${at}${n}`) === true) return `${at}${n}`;
  }
  return undefined;
}

/** Runs one command (the checked params) and reports it over io; resolves when the `x` frame is written. */
export async function runCommand(p: RunIn, io: RunIo, os: OsAdapter, home: string, o: { idleMs?: number; flavor?: ConfineFlavor; helper?: boolean } = {}): Promise<void> {
  const refuse = (code: HelperErrorCode, message: string) => io.finish(SSH_FRAME.ready, json({ ok: false, error: { code, message } }));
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
  // (Stage 7.1m, D380) the server's own command: PATH's absolute entries only, for it and for what it starts by name;
  // the user's own command (`user`): the login environment as it is. (Stage 7.4h, D387) NODE_OPTIONS keeps no option
  // this runtime's node does not take (the language servers run on it, src/ssh/remote.ts lspHost); bun reads none.
  const win = os.name === "windows";
  const nodeFlags = process.versions.bun === undefined ? process.allowedNodeEnvironmentFlags : undefined;
  const env = p.user ? (p.env ?? process.env) : ownCommandEnv(p.env ?? process.env, { win, parentPath: pathOf(process.env, true), nodeFlags });
  // (Stage 6.9r, D373) the file the OS starts: a bare name from PATH's absolute entries only, never from the folder
  const file = programFile(p.argv[0]!, env, { win });
  if (file === undefined) return notStarted({ code: "ENOENT" });
  try {
    // argv0: the command still sees the name it was given as its argv[0]; the runtime starts `file` (node: libuv's file;
    // bun 1.1-1.2's node:child_process hands `file` to Bun.spawn as its argv0, the executable, and the name as cmd[0])
    child = spawn(file, p.argv.slice(1), {
      argv0: p.argv[0], cwd, env, detached: !win, windowsHide: true,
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
  // (Stage 6.9s, D374) the start time, read while node holds the command's handle (its PID still its own): the
  // pidfile's, and what the Windows tracker checks the PID against. (Stage 10.6ag) bun on macOS reaps a command that
  // ended at once already inside spawn or on a thread of its own (bun's src/spawn/process.rs watch_or_reap): then it
  // is gone, the start undefined and the pidfile's null (the reaper leaves that one)
  let start: string | undefined;
  const tracked = pid !== undefined ? os.track(pid, () => start) : undefined;
  const pidDir = `${home}/.cache/piayn/${p.serverId}/run/${p.host}`;
  const pidFile = `${pidDir}/${p.nonce}.json`;
  if (pid !== undefined) {
    start = os.startTime(pid);
    try {
      mkdirSync(pidDir, { recursive: true, mode: 0o700 });
      // (Stage 11.5b) whole or not there: a reap removes a <nonce>.json it cannot parse and passes over this name (as the mcp mode's)
      const tmp = `${pidDir}/.${p.nonce}.tmp`;
      writeFileSync(tmp, json({ pid, pgid: pid, start: start ?? null }), { mode: 0o600 });
      renameSync(tmp, pidFile);
    } catch { /* no pidfile: the watchdog still kills it; only the reaper cannot */ }
  }

  let killed = false, timedOut = false, truncated = false, exited = false;
  let code: number | null = null, signal: string | null = null;
  // (Stage 6.9s) `exited`: node has let the command's handle go, its PID may be another process's (Windows: no taskkill
  // by it); `tracked`: this command's own look at its descendants (another command in this helper may get its PID)
  const kill = () => { if (pid !== undefined) { killed ||= !exited; os.killTree(pid, { exited, start, tracked }); } };
  // (Stage 10.6ag) `helper`: the helper's own exit while the command runs ends its group as the channel's end does (a
  // killed client closes the channel's two ends at once and the helper may see its output fail first: exit 4,
  // src/ssh/remote-helper.ts frameIo; a protocol violation: 3) — before, the command lived on until the next reap
  const onExit = () => { if (exited) return; kill(); if (pid !== undefined) { try { rmSync(pidFile, { force: true }); } catch {} } };
  if (o.helper) process.on("exit", onExit);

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
  /** cut from `pending` and not told yet (the next flush's skipped frame) */
  let skipped = { bytes: 0, newlines: 0, endsWithNewline: false };
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  /** pending past the window: only its window kept (one piece, of the last stream), what was cut counted */
  const trim = () => {
    const text = pending.map((x) => x.text).join("");
    const cut = windowCut(text, w!.maxBytes, w!.maxLines);
    if (cut <= 0) return;
    const s = text.slice(0, cut), kept = text.slice(cut);
    skipped = { bytes: skipped.bytes + utf8Length(s), newlines: skipped.newlines + newlines(s), endsWithNewline: s.endsWith("\n") };
    pending = [{ stream: pending[pending.length - 1]!.stream, text: kept }];
    pendingBytes = utf8Length(kept); pendingLines = newlines(kept);
  };
  const flush = () => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    lastFlush = Date.now();
    if (!pending.length || !w) return;
    if (pendingBytes > w.maxBytes || pendingLines > w.maxLines) trim();
    const parts = pending, told = skipped;
    pending = []; pendingBytes = 0; pendingLines = 0; skipped = { bytes: 0, newlines: 0, endsWithNewline: false };
    if (told.bytes > 0) {
      const last = parts[parts.length - 1]!.stream;
      io.send(SSH_FRAME.skipped, json({ stream: last, skipped: told }));
      if (!io.send(typeOf(last), parts.map((x) => x.text).join(""))) pause();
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
    // (a fast command between two flushes: held to its window, not whole — 1 GB/s is 100 MB a flush)
    if (pendingBytes > 4 * w!.maxBytes) trim();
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
  if (pid !== undefined) os.killTree(pid, { exited: true, start, tracked }); // whatever the command left behind in its group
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
  tracked?.stop();
  if (o.helper) process.off("exit", onExit);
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
