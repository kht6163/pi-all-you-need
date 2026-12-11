// The server's side of the SSH remote helper's mcp mode (Stage 7.6c, D394; out of src/ssh/helper-client.ts in Stage
// 9.0h, D440 — the helper's side is src/ssh/remote-mcp.ts): mcpSpawn / mcpCall over an SshChannel — an MCP stdio
// server on the host for its whole life, and its ops (which, pin, resolve, prep, tidy, containers), each answer checked
// for its shape — and the same on a host (HelperHost: mcpStart, mcpWhich, mcpPin, ...). The channel, the frames, the
// helper command and the helper's checks are src/ssh/helper-client.ts's; nothing the helper sends is trusted.
import { isIP } from "node:net";
import { posix, win32 } from "node:path";
import { CONTAINER_LABEL, containerName, containerNameRe, containerTagOk, containerTail, scopeOk } from "../docker-names.ts";
import { encodeFrame, FrameError, frameJson, jsonFrame, type Frame } from "./frames.ts";
import { refuse } from "../refusal.ts";
import { MCP_SSH_SESSION, SSH_FRAME, SSH_LIMITS, SSH_MCP_LIMITS, type SshChannel } from "./types.ts";
import { HEX64, SHELL_ENV_NAME as ENV_NAME } from "../ids.ts";
import {
  broken, drainStderr, flavorOf, frameCall, hasNul, helperCommand, HelperError, helperFrames, isCount, newNonce, plainObj, readyOf, str,
  type HelperHost,
} from "./helper-client.ts";

// ---- mcp mode (Stage 7.6c, D394; the wave 7.6 design §4.1) ---------------------------------------------------------

/** Where the server runs: its neutral folder ~/.cache/piayn/<serverId>/mcp/cwd/<id>, or a remote project's root. */
export type McpCwd = { kind: "neutral"; id: string } | { kind: "project"; root: string };
/** A program file as the pin op answers it (the approval records it; spawn checks it again right before the start). */
export type McpPinned = { path: string; real: string; sha256: string; size: number; identity: string; exec: boolean };
/**
 * What prep made on the host: MCP's folders and the managed npmrc files (absolute paths there); (Stage 7.7d) the scope
 * of this account's pidfiles there (a docker run's container's label, src/ssh/remote-mcp.ts mcpScope).
 */
export type McpPrep = { home: string; dir: string; cwd?: string; npmrc: string; npmrcGlobal: string; npmCache: string; uvCache: string; python: string; scope: string };
/** The spawn's params frame (src/ssh/remote-mcp.ts checkMcpSpawn checks it again). */
export type McpSpawnParams = {
  op: "spawn"; argv: string[]; cwd: McpCwd; env: Record<string, string>; pin: Pick<McpPinned, "path" | "real" | "sha256" | "identity">[];
  nonce: string; serverId: string; host: string; termMs: number; id?: string; container?: string; root?: string;
};
/** (Stage 7.7b, D406) What tidy keeps (src/ssh/remote-mcp.ts mcpTidy) and what it did. */
export type McpTidyParams = { keep: string[]; npm: true | string[]; uv: boolean };
export type McpTidyResult = { removed: string[]; npx: number; caches: ("npm" | "uv")[]; all: boolean; busy: boolean };
/**
 * (Stage 7.7d, D407) What the op `containers` is given (src/ssh/remote-mcp.ts mcpContainers): the pinned docker, the
 * environment of its calls, names to keep; what it did: the containers removed (this home's), how many it found and left.
 */
export type McpContainersParams = { docker: Pick<McpPinned, "path" | "real" | "sha256" | "identity">; env: Record<string, string>; keep: string[] };
export type McpContainersResult = { removed: string[]; left: number };
/**
 * A spawn as its caller gives it: `env` the whole environment the server gets (the helper puts ownCommandEnv over it and
 * PIAYN_MCP_RUN=<nonce> last), `pin` the approved program files, `nonce` (32 hex; default a new one), `termMs` the time
 * between the first `k`'s SIGTERM and the kill, `id` (Stage 7.7b) the MCP server's id (its pidfile records it: tidy keeps
 * what a live run uses), `container` (Stage 7.7d, D407) the container a `docker run` names (src/docker-names.ts
 * containerName with the home's id on the host, the id and the nonce): the run's end removes it; `root` (Stage 7.7d) a
 * project folder the run names (`${project}`) while it runs elsewhere: checked there as a cwd project's.
 */
export type McpSpawnInput = {
  argv: readonly string[]; cwd: McpCwd; env: Record<string, string>; pin?: readonly Pick<McpPinned, "path" | "real" | "sha256" | "identity">[]; nonce?: string; termMs?: number; id?: string;
  container?: string; root?: string;
};
export type McpExit = { code: number | null; signal: string | null };
/** How a server's run ended: its exit (the `x` frame), or the channel's end without one (the master or the helper gone; `error`: a protocol violation, the channel killed). */
export type McpEnd = { exit: McpExit } | { closed: true; error?: string };
/** One server on the host (mcpSpawn): its streams, its stdin, its end. */
export type McpProc = {
  readonly nonce: string;
  /** the pinned files whose identity moved with the same bytes (the caller may record the new identity) */
  readonly moved: { path: string; identity: string }[];
  /** read it as it comes: what is not read holds the channel (backpressure up to the server) */
  readonly stdout: ReadableStream<Uint8Array>;
  /** what is not read past STDERR_QUEUE is dropped (onSkipped) */
  readonly stderr: ReadableStream<Uint8Array>;
  /** the server's stdin (in order; rejects once the channel is gone) */
  write(bytes: Uint8Array): Promise<void>;
  /** its stdin's end (`I`) */
  end(): void;
  /** `k`: the first asks (SIGTERM to its group, killed termMs later), a second kills; still no exit frame termMs + graceMs later: the channel is cut */
  terminate(): void;
  /** cuts the channel: the helper's watchdog kills everything at once */
  kill(): void;
  /** never rejects */
  readonly ended: Promise<McpEnd>;
};
export type McpSpawnOptions = {
  heartbeatMs?: number;
  /** after a terminate(), how long past termMs an exit frame may take (default 5 s) */
  graceMs?: number;
  /** how long the answer to the spawn may take (default 120 s: the pin's hashing included, as long as the pin op's) */
  readyMs?: number;
  /** the stderr dropped (the helper's caps, as it says so; or here: an unread stderr, more than the burst), as it happens */
  onSkipped?: (s: { bytes: number; lines: number }) => void;
  signal?: AbortSignal;
};
const NONCE32 = /^[0-9a-f]{32}$/;
const MCP_FOLDER = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * stderr this client takes from a helper: a burst of at most STDERR_BURST bytes (more than an SSH window and the pipes
 * hold after a stall), refilled at twice the helper's own cap a second; past it frames are dropped and counted (a
 * helper flooding stderr costs reading them, nothing more). What the consumer has not read yet: at most STDERR_QUEUE
 * (then dropped and counted), stdout STDOUT_QUEUE (then the channel is not read: the SSH window holds the helper).
 */
const STDERR_BURST = 4 * 1024 * 1024, STDERR_QUEUE = 1024 * 1024, STDOUT_QUEUE = 4 * 1024 * 1024;
/** The JSON of an `s` or `x` frame at most (bytes). */
const SMALL_FRAME = 256;
/** The codes a helper's refusal may carry (anything else is a broken helper: ssh_helper_failed), and the params kept. */
const MCP_SPAWN_CODES: ReadonlySet<string> = new Set(["invalid", "remote_unsupported", "unsafe_folder", "project_missing", "project_replaced", "pin_changed", "command_not_found", "spawn_failed"]);
const MCP_OP_CODES: ReadonlySet<string> = new Set(["invalid", "not_found", "not_a_file", "too_large", "dns_failed", "unsafe_folder", "unknown", "pin_changed", "docker_unavailable", "docker_failed", "spawn_failed"]);
function mcpRefusal(e: unknown, codes: ReadonlySet<string>, count?: number): unknown {
  if (!(e instanceof HelperError) || e.code === "ssh_helper_failed") return e;
  if (!codes.has(e.code)) return broken(`a refusal the mcp mode does not give: ${e.code}`);
  const p = (e.params as any)?.params;
  let params: Record<string, unknown> | undefined;
  if (e.code === "remote_unsupported" && ["linux", "darwin", "windows"].includes(p?.os)) params = { os: p.os };
  if ((e.code === "not_found" || e.code === "not_a_file" || e.code === "too_large") && Number.isInteger(p?.index) && p.index >= 0 && (count === undefined || p.index < count)) params = { index: p.index };
  if (e.code === "docker_unavailable" && (p?.reason === "down" || p?.reason === "denied")) params = { reason: p.reason };
  return refuse(HelperError, e.code, e.message, { params: params ? { params } : undefined });
}
/**
 * An IP literal as the SSH-host HTTP's address check (7.6e) may take it: no zone, an IPv4-mapped IPv6 address as the
 * IPv4 one, IPv6 in its short form; undefined: not one.
 */
export function plainIp(a: unknown): string | undefined {
  if (!str(a) || a.length > 45 || a.includes("%")) return undefined;
  const v = isIP(a);
  if (v === 4) return a;
  if (v !== 6) return undefined;
  let h: string;
  try { h = new URL(`http://[${a}]/`).hostname.slice(1, -1); } catch { return undefined; }
  const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (m) { const x = parseInt(m[1]!, 16), y = parseInt(m[2]!, 16); return `${x >> 8}.${x & 255}.${y >> 8}.${y & 255}`; }
  return h;
}

/** The spawn's params from its input, checked as the helper checks them (invalid argv, invalid environment variable...). */
export function mcpSpawnParams(o: McpSpawnInput & { serverId: string; host: string }): McpSpawnParams {
  const argv = [...o.argv];
  if (argv.length === 0 || argv.some((a) => typeof a !== "string" || hasNul(a)) || argv[0] === "" || argv[0]!.startsWith("-")) throw new Error("invalid argv");
  // the program: an absolute path or a bare name (a relative one with a folder would be the folder it runs in)
  if (!posix.isAbsolute(argv[0]!) && !win32.isAbsolute(argv[0]!) && /[\\/]/.test(argv[0]!)) throw new Error("invalid argv");
  const c = o.cwd;
  if (!(c?.kind === "neutral" && MCP_FOLDER.test(c.id)) && !(c?.kind === "project" && str(c.root) && !hasNul(c.root) && (posix.isAbsolute(c.root) || win32.isAbsolute(c.root)))) throw new Error("invalid cwd");
  for (const [k, v] of Object.entries(o.env)) if (!ENV_NAME.test(k) || typeof v !== "string" || hasNul(v)) throw new Error(`invalid environment variable: ${k}`);
  const nonce = o.nonce ?? newNonce();
  if (!NONCE32.test(nonce)) throw new Error("invalid nonce");
  const termMs = o.termMs ?? SSH_MCP_LIMITS.termMs.default;
  if (!Number.isInteger(termMs) || termMs < 0 || termMs > SSH_MCP_LIMITS.termMs.max) throw new Error("invalid termMs");
  const pin = (o.pin ?? []).map((x) => ({ path: x.path, real: x.real, sha256: x.sha256, identity: x.identity }));
  if (pin.length > SSH_MCP_LIMITS.names) throw new Error("invalid pin");
  if (o.id !== undefined && (!MCP_FOLDER.test(o.id) || (c.kind === "neutral" && c.id !== o.id))) throw new Error("invalid id");
  // (Stage 7.7d, D407) the container: this home's name for this server and run, the pinned docker's `run` with piayn's
  // tail before its image@sha256 (src/docker-names.ts containerTail; the helper checks the scope is its own); this home's
  // label or name in a run that names no container: refused
  if (o.container !== undefined) {
    const name = o.container;
    if (!containerTagOk(o.serverId) || o.id === undefined || name !== containerName(o.serverId, o.id, nonce) || !containerNameRe(o.serverId).test(name)
      || pin.length === 0 || argv[1] !== "run" || !containerTail(argv, name, o.serverId)) throw new Error("invalid container");
  } else if (containerTagOk(o.serverId) && argv.some((a) => a.includes(`${CONTAINER_LABEL}=${o.serverId}`) || a.includes(`piayn-mcp-${o.serverId}-`))) throw new Error("invalid container");
  if (o.root !== undefined && !(str(o.root) && !hasNul(o.root) && (posix.isAbsolute(o.root) || win32.isAbsolute(o.root)))) throw new Error("invalid root");
  return {
    op: "spawn", argv, cwd: c.kind === "neutral" ? { kind: "neutral", id: c.id } : { kind: "project", root: c.root }, env: { ...o.env }, pin, nonce, serverId: o.serverId, host: o.host, termMs,
    ...(o.id !== undefined ? { id: o.id } : {}), ...(o.container !== undefined ? { container: o.container } : {}), ...(o.root !== undefined ? { root: o.root } : {}),
  };
}

const isAbs = (flavor: "posix" | "win32") => (p: unknown): p is string => str(p) && !hasNul(p) && p.length <= 4096 && (flavor === "posix" ? posix : win32).isAbsolute(p);
export type McpOpParams = { op: "which"; names: string[]; path: string } | { op: "pin"; paths: string[]; optional?: true } | { op: "resolve"; name: string } | { op: "prep"; id?: string }
  | ({ op: "tidy" } & McpTidyParams) | ({ op: "containers" } & McpContainersParams);
/**
 * One mcp op on an open mcp-mode channel (frameCall), its answer checked for its shape (a violation: ssh_helper_failed;
 * a refusal: HelperError with the helper's code — invalid, not_found {index}, dns_failed, unsafe_folder...): which ->
 * name -> realpath | null; pin -> McpPinned[] (in order; `optional`: null for a path that is no file); resolve -> IP
 * literals; prep -> McpPrep; (Stage 7.7b) tidy -> McpTidyResult (removed: ids of the folders asked about only).
 */
export async function mcpCall(ch: SshChannel, params: McpOpParams & { nonce: string; serverId: string }, ms = 30_000, flavor: "posix" | "win32" = "posix"): Promise<unknown> {
  let v: any;
  try { v = await frameCall(ch, params, ms); } catch (e) { throw mcpRefusal(e, MCP_OP_CODES, params.op === "pin" ? params.paths.length : undefined); }
  const abs = isAbs(flavor);
  if (params.op === "which") {
    const found = v?.found;
    if (!Array.isArray(found) || found.length !== params.names.length || !found.every((x: any, i: number) => x?.name === params.names[i] && (x.path === null || abs(x.path)))) throw broken("a which answer of the wrong shape");
    return Object.fromEntries(found.map((x: any) => [x.name, x.path]));
  }
  if (params.op === "pin") {
    const files = v?.files;
    const one = (x: any, i: number) => (x === null ? params.optional === true : x?.path === params.paths[i] && abs(x.real) && str(x.sha256) && HEX64.test(x.sha256)
      && isCount(x.size) && str(x.identity) && x.identity.length <= 512 && typeof x.exec === "boolean");
    if (!Array.isArray(files) || files.length !== params.paths.length || !files.every(one)) throw broken("a pin answer of the wrong shape");
    return files.map((x: any) => (x === null ? null : { path: x.path, real: x.real, sha256: x.sha256, size: x.size, identity: x.identity, exec: x.exec } satisfies McpPinned));
  }
  if (params.op === "tidy") {
    const keep = new Set(params.keep);
    const ok = plainObj(v) && Object.keys(v).length === 5 && Array.isArray(v.removed) && v.removed.length <= 4096
      && v.removed.every((x: unknown) => str(x) && MCP_FOLDER.test(x) && !keep.has(x)) && isCount(v.npx) && Array.isArray(v.caches)
      && v.caches.every((x: unknown) => x === "npm" || x === "uv") && new Set(v.caches).size === v.caches.length && typeof v.all === "boolean" && typeof v.busy === "boolean";
    if (!ok) throw broken("a tidy answer of the wrong shape");
    return { removed: [...v.removed], npx: v.npx, caches: [...v.caches], all: v.all, busy: v.busy } satisfies McpTidyResult;
  }
  if (params.op === "containers") {
    // (Stage 7.7d) removed: this home's names only, none it was asked to keep
    const keep = new Set(params.keep), re = containerNameRe(params.serverId);
    const ok = plainObj(v) && Object.keys(v).length === 2 && Array.isArray(v.removed) && v.removed.length <= 256
      && v.removed.every((x: unknown) => str(x) && re.test(x) && !keep.has(x)) && new Set(v.removed).size === v.removed.length && isCount(v.left);
    if (!ok) throw broken("a containers answer of the wrong shape");
    return { removed: [...v.removed], left: v.left } satisfies McpContainersResult;
  }
  if (params.op === "resolve") {
    const a = v?.addresses;
    const ips = Array.isArray(a) && a.length <= SSH_MCP_LIMITS.addresses ? a.map(plainIp) : [];
    if (!ips.length || ips.some((x) => x === undefined)) throw broken("a resolve answer of the wrong shape");
    return [...new Set(ips as string[])];
  }
  // prep: the folders where they must be, below the home it names (the caller compares that home with the probe's)
  const J = flavor === "posix" ? posix.join : win32.join;
  const dir = abs(v?.home) ? J(v.home, ".cache", "piayn", params.serverId, "mcp") : "";
  const want: McpPrep = { home: v?.home, dir, ...(params.id !== undefined ? { cwd: J(dir, "cwd", params.id) } : {}), npmrc: J(dir, "npmrc"), npmrcGlobal: J(dir, "npmrc-global"),
    npmCache: J(dir, "cache", "npm"), uvCache: J(dir, "cache", "uv"), python: J(dir, "python"), scope: v?.scope };
  if (!dir || !plainObj(v) || !scopeOk(v.scope) || Object.keys(v).length !== Object.keys(want).length || !Object.entries(want).every(([k, x]) => v[k] === x)) throw broken("a prep answer of the wrong shape");
  return want;
}

function mcpExitOf(f: Frame): McpExit {
  const v = frameJson(f);
  const okCode = v?.code === null || (Number.isInteger(v?.code) && v.code >= -2_147_483_648 && v.code <= 2_147_483_647);
  const okSig = v?.signal === null || (typeof v?.signal === "string" && /^SIG[A-Z0-9]{1,16}$/.test(v.signal));
  if (!v || !okCode || !okSig) throw new FrameError("bad_json", "an exit frame of the wrong shape");
  return { code: v.code, signal: v.signal };
}

/**
 * Runs the spawn params on an open mcp-mode channel: resolves once the helper answered (a refusal: HelperError with its
 * code — remote_unsupported {os}, unsafe_folder, project_missing, project_replaced, pin_changed, command_not_found,
 * spawn_failed, invalid; anything else, a broken or silent helper: ssh_helper_failed) with the server's McpProc. Then
 * nothing the helper sends is trusted: `o`, `e`, `s` and `x` frames only, an `e` frame within the helper's caps, `s`
 * {stream: "stderr", bytes, lines} and `x` {code, signal} small; anything else kills the channel and ends the run as
 * closed with the error. stdout is read as the consumer reads it (STDOUT_QUEUE ahead: the SSH window then holds the
 * helper, which pauses the server); stderr past the burst or past what the consumer left unread is dropped and
 * counted (onSkipped); a cancelled stream's data is dropped. Heartbeats every heartbeatMs while it runs.
 */
export async function mcpSpawn(ch: SshChannel, params: McpSpawnParams, o: McpSpawnOptions = {}): Promise<McpProc> {
  drainStderr(ch);
  let outC!: ReadableStreamDefaultController<Uint8Array>, errC!: ReadableStreamDefaultController<Uint8Array>;
  let outGone = false, errGone = false, cut = false;
  let wantOut: (() => void) | undefined;
  const release = () => { const w = wantOut; wantOut = undefined; w?.(); };
  const stdout = new ReadableStream<Uint8Array>({ start: (c) => { outC = c; }, pull: release, cancel: () => { outGone = true; release(); } }, new ByteLengthQueuingStrategy({ highWaterMark: STDOUT_QUEUE }));
  const stderr = new ReadableStream<Uint8Array>({ start: (c) => { errC = c; }, cancel: () => { errGone = true; } }, new ByteLengthQueuingStrategy({ highWaterMark: STDERR_QUEUE }));
  const frames = helperFrames(ch, params.nonce)[Symbol.asyncIterator]();
  const readyT = setTimeout(() => ch.kill(), o.readyMs ?? 120_000);
  let moved: { path: string; identity: string }[];
  // (a stop while the answer is awaited: the channel's end makes the helper end what it started)
  const early = () => ch.kill();
  o.signal?.addEventListener("abort", early, { once: true });
  try {
    if (o.signal?.aborted) throw new Error("aborted");
    await ch.write(jsonFrame(SSH_FRAME.params, params));
    const first = await frames.next();
    if (first.done) throw broken("no answer");
    if (first.value.type !== SSH_FRAME.ready) throw new FrameError("unexpected", `frame ${first.value.type} before the answer`);
    const r = readyOf(first.value);
    if (!r.ok) throw mcpRefusal(refuse(HelperError, r.code, r.message, { params: r.extra as any }), MCP_SPAWN_CODES);
    const m = (r.value as any)?.moved;
    if (!Array.isArray(m) || m.length > params.pin.length || !m.every((x: any) => params.pin.some((p) => p.path === x?.path) && str(x.identity) && x.identity.length <= 512)) throw new FrameError("bad_json", "an answer of the wrong shape");
    moved = m.map((x: any) => ({ path: x.path, identity: x.identity }));
  } catch (e) {
    ch.kill();
    if (e instanceof HelperError) throw e;
    throw broken(String((e as any)?.message ?? e));
  } finally { clearTimeout(readyT); o.signal?.removeEventListener("abort", early); }

  let done = false, termed = false;
  let writes: Promise<void> = Promise.resolve();
  const queue = (b: Uint8Array): Promise<void> => {
    const w = writes.then(() => { if (done) throw new Error("the MCP server's channel is closed"); return ch.write(b); });
    writes = w.catch(() => {});
    return w;
  };
  const hb = setInterval(() => { void queue(encodeFrame(SSH_FRAME.heartbeat)).catch(() => {}); }, o.heartbeatMs ?? SSH_LIMITS.heartbeatMs);
  let cutT: ReturnType<typeof setTimeout> | undefined;
  const cutOff = () => { cut = true; ch.kill(); release(); };
  if (o.signal?.aborted) cutOff(); else o.signal?.addEventListener("abort", cutOff);
  // the stderr bucket (a monotonic clock: a clock stepped back takes nothing)
  let bucket = STDERR_BURST, at = performance.now();
  const take = (n: number) => {
    const now = performance.now();
    bucket = Math.min(STDERR_BURST, bucket + (Math.max(0, now - at) / 1000) * 2 * SSH_MCP_LIMITS.stderrPerSec);
    at = now;
    if (bucket < n) return false;
    bucket -= n;
    return true;
  };
  const ended = (async (): Promise<McpEnd> => {
    try {
      for (;;) {
        const n = await frames.next();
        if (n.done) return { closed: true };
        const f = n.value;
        if (f.type === SSH_FRAME.stdout) {
          if (outGone) continue;
          try { outC.enqueue(f.payload); } catch { outGone = true; continue; }
          while (!outGone && !cut && (outC.desiredSize ?? 1) <= 0) await new Promise<void>((r) => { wantOut = r; });
        } else if (f.type === SSH_FRAME.stderr) {
          if (f.payload.length > SSH_MCP_LIMITS.stderrPerSec + SSH_MCP_LIMITS.stderrLine + 1) throw new FrameError("too_large", `a stderr frame of ${f.payload.length} bytes`);
          if (errGone) continue;
          let kept = take(f.payload.length) && (errC.desiredSize ?? 1) > 0;
          if (kept) { try { errC.enqueue(f.payload); } catch { errGone = true; kept = false; } }
          if (!kept && !errGone) o.onSkipped?.({ bytes: f.payload.length, lines: 0 });
        } else if (f.type === SSH_FRAME.skipped) {
          if (f.payload.length > SMALL_FRAME) throw new FrameError("too_large", "a skipped frame too large");
          const v = frameJson(f);
          if (v?.stream !== "stderr" || !isCount(v.bytes) || !isCount(v.lines)) throw new FrameError("bad_json", "a skipped frame of the wrong shape");
          if (take(SMALL_FRAME)) o.onSkipped?.({ bytes: v.bytes, lines: v.lines });
        } else if (f.type === SSH_FRAME.exit) {
          if (f.payload.length > SMALL_FRAME) throw new FrameError("too_large", "an exit frame too large");
          return { exit: mcpExitOf(f) };
        } else throw new FrameError("unexpected", `frame ${f.type} during the run`);
      }
    } catch (e) {
      return { closed: true, error: String((e as any)?.message ?? e) };
    }
  })().then((end) => {
    done = true;
    clearInterval(hb); clearTimeout(cutT);
    o.signal?.removeEventListener("abort", cutOff);
    ch.kill();
    try { outC.close(); } catch {}
    try { errC.close(); } catch {}
    return end;
  });
  return {
    nonce: params.nonce, moved, stdout, stderr, ended,
    write: (bytes) => {
      let last: Promise<void> = Promise.resolve();
      for (let off = 0; off < bytes.length; off += 1024 * 1024) last = queue(encodeFrame(SSH_FRAME.stdin, bytes.subarray(off, off + 1024 * 1024)));
      return last;
    },
    end: () => { void queue(encodeFrame(SSH_FRAME.stdinEnd)).catch(() => {}); },
    terminate: () => {
      if (done) return;
      void queue(encodeFrame(SSH_FRAME.kill)).catch(() => {});
      if (!termed) { termed = true; cutT = setTimeout(cutOff, params.termMs + (o.graceMs ?? 5000)); }
    },
    kill: cutOff,
  };
}

// ---- the mcp mode on a host (Stage 7.6c, D394) ------------------------------------------------------------------------

/** An mcp op on a new short channel. */
async function mcpOpOn(h: HelperHost, params: McpOpParams, ms?: number): Promise<any> {
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "mcp"), kind: "short" });
  return mcpCall(ch, { ...params, nonce: newNonce(), serverId: h.serverId }, ms, flavorOf(h));
}
/** Each name's program by `path` (the account's login PATH): its realpath, or null. */
export const mcpWhich = (h: HelperHost, names: readonly string[], path: string): Promise<Record<string, string | null>> => mcpOpOn(h, { op: "which", names: [...names], path });
/** Each file's realpath, sha256, size and identity (in order; a missing one: HelperError not_found {params: {index}}). */
export function mcpPin(h: HelperHost, paths: readonly string[]): Promise<McpPinned[]>;
/** `optional` (Stage 7.6d): null for a path that is no file (a command's arguments that may name its scripts). */
export function mcpPin(h: HelperHost, paths: readonly string[], o: { optional: true }): Promise<(McpPinned | null)[]>;
export function mcpPin(h: HelperHost, paths: readonly string[], o: { optional?: boolean } = {}): Promise<(McpPinned | null)[]> {
  return mcpOpOn(h, { op: "pin", paths: [...paths], ...(o.optional ? { optional: true as const } : {}) }, 120_000);
}
/**
 * The host's own answer for a name (its resolver; plainIp literals, no two the same; dns_failed). An IP literal is
 * answered here (plainIp: one with a zone is invalid), with no channel.
 */
export async function mcpResolve(h: HelperHost, name: string): Promise<string[]> {
  if (str(name) && isIP(name) !== 0) {
    const ip = plainIp(name);
    if (ip === undefined) throw refuse(HelperError, "invalid", "an address with a zone or of another form");
    return [ip];
  }
  return mcpOpOn(h, { op: "resolve", name });
}
/** MCP's folders and managed npmrc files on the host; with `id`, that server's neutral folder too. */
export const mcpPrep = (h: HelperHost, id?: string): Promise<McpPrep> => mcpOpOn(h, { op: "prep", ...(id !== undefined ? { id } : {}) });
/** (Stage 7.7b, D406) What servers that are gone left in MCP's folder on the host, removed (src/ssh/remote-mcp.ts mcpTidy). */
export function mcpTidy(h: HelperHost, p: McpTidyParams): Promise<McpTidyResult> {
  if (!Array.isArray(p.keep) || !p.keep.every((x) => MCP_FOLDER.test(x)) || (p.npm !== true && !(Array.isArray(p.npm) && p.npm.every((x) => str(x) && !hasNul(x) && x.length > 0 && x.length <= 512)))) {
    return Promise.reject(new Error("invalid tidy parameters"));
  }
  return mcpOpOn(h, { op: "tidy", keep: [...p.keep], npm: p.npm === true ? true : [...p.npm], uv: p.uv === true }, 60_000);
}
/**
 * (Stage 7.7d, D407) What runs that are gone left in the host's docker, removed (src/ssh/remote-mcp.ts mcpContainers): a
 * short channel; its docker calls take up to 15 s each.
 */
export function mcpContainers(h: HelperHost, p: McpContainersParams): Promise<McpContainersResult> {
  return mcpOpOn(h, { op: "containers", docker: { path: p.docker.path, real: p.docker.real, sha256: p.docker.sha256, identity: p.docker.identity }, env: { ...p.env }, keep: [...p.keep] }, 90_000);
}
/** One server on the host: a long channel of the session MCP_SSH_SESSION (SSH_LIMITS.longRunsPerSession a host), mcpSpawn. */
export async function mcpStart(h: HelperHost, input: McpSpawnInput, o: McpSpawnOptions = {}): Promise<McpProc> {
  const params = mcpSpawnParams({ ...input, serverId: h.serverId, host: h.host });
  if (o.signal?.aborted) throw new Error("aborted");
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "mcp"), kind: "long", session: MCP_SSH_SESSION, ...(o.signal ? { signal: o.signal } : {}) });
  return mcpSpawn(ch, params, o);
}
