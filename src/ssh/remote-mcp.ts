// The remote helper's mcp mode (Stage 7.6c, D394; the wave 7.6 design §4.1, §4.2): an MCP stdio server the owner
// approved, run on the host with the account's rights, and the ops the server asks before it. Bundled into the helper
// (node built-ins only). The params frame says which:
// - spawn: one server for its whole life. Not the run mode's (src/ssh/remote-run.ts runCommand) limits: no output cap
//   over its life (the server's LineSplitter caps a message), no timeout; its stdout goes out in `o` frames as it comes
//   (paused while the channel drains), its stdin in `i` frames (more than SSH_MCP_LIMITS.stdinHeld held unwritten while
//   nothing went through for 10 s, or 4x that at all: a server that reads nothing is killed), `I` its end. stderr is cut
//   here, before it crosses SSH: a line at stderrLine bytes, a second at stderrPerSec, what is dropped counted in `s`
//   frames {stream, bytes, lines} (at the latest a second later).
//   Before the spawn: the folder (cwd neutral: ~/.cache/piayn/<serverId>/mcp/cwd/<id>, made 700, a link there refused;
//   project: the root as rootState checks it), the pin (each approved file's realpath and identity, its sha256 when the
//   identity moved: another file or other bytes is pin_changed; the same bytes is answered in `moved`), the environment
//   (the params' — the server built it from the host's login environment — under ownCommandEnv: piayn's own command,
//   D380-D390; PIAYN_MCP_RUN=<nonce> first, never overridden), the file (argv[0] absolute or a bare name, programFile: a
//   bare name from PATH's absolute entries only, D373; with a pin, the file found must be a pinned one and its checked
//   realpath is what is started, argv[0] still the name given).
//   A refusal is the `r` frame's (remote_unsupported, unsafe_folder, project_missing, project_replaced, pin_changed,
//   command_not_found, spawn_failed). The pidfile ~/.cache/piayn/<serverId>/run/<nonce>.json {pid, pgid, start, mcp:
//   true, desc, boot} is written before the spawn (pid null: the reaper sweeps the nonce) and as the tracker's memory
//   changes (atomically: a temporary file renamed over it).
//   The end: the channel's stdin ending, no frame for helperIdleMs (the server is gone), the helper's own exit or a
//   SIGHUP / SIGINT / SIGTERM to it kill at once; the first `k` sends SIGTERM to the server's group and kills termMs
//   later (a second `k`: at once); the server's own exit waits exitGraceMs for its output, then ends what it left. Killing is src/ssh/remote-tree.ts endTree: the group, the tree
//   below the server, what the tracker saw and what carries the nonce. Then the `x` frame {code, signal}, the pidfile gone.
// - which / pin / resolve / prep: one `r` frame (src/ssh/helper-client.ts mcpCall checks it again).
// A Windows host is refused (remote_unsupported {os}) where mcpOsOf answers none: Stage 7.6h puts its spawn (no cmd or
// PowerShell, npx.cmd and uvx resolved) and its process-tree end there.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns";
import { accessSync, chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, type BigIntStats } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { ownCommandEnv } from "../search-path.ts";
import type { ConfineFlavor } from "./confine.ts";
import { hostFlavor, rootState } from "./remote-fs.ts";
import type { OsAdapter } from "./remote-os.ts";
import { programFile, SERVER_ID, type RunIo } from "./remote-run.ts";
import { endTree, trackTree, type TreeOs, type TreeTracking } from "./remote-tree.ts";
import { SSH_FRAME, SSH_LIMITS, SSH_MCP_LIMITS } from "./types.ts";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A folder's name of the server's own (an MCP server id: src/mcp/types.ts MCP_ID is one of these). */
const FOLDER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
/** The mcp mode's nonce: the server's newNonce (src/mcp/procs.ts), 32 hex — the reaper's prefix and the sweep take it whole. */
const NONCE32 = /^[0-9a-f]{32}$/;
/** A host name as resolve takes it (an IP literal goes through isIP). */
const HOST_NAME = /^(?!-)[A-Za-z0-9._-]{1,253}$/;
export const RUN_MARK = "PIAYN_MCP_RUN";
const isStr = (v: unknown): v is string => typeof v === "string";
const noNul = (s: string) => !s.includes("\0");
const json = (v: unknown) => JSON.stringify(v);

/** A refusal of an op (its code and params go into the `r` frame). */
export class McpOpError extends Error {
  constructor(readonly code: string, message: string, readonly params?: Record<string, unknown>) { super(message); }
}

export type McpCwdIn = { kind: "neutral"; id: string } | { kind: "project"; root: string };
export type McpPinIn = { path: string; real: string; sha256: string; identity: string };
export type McpSpawnIn = { op: "spawn"; argv: string[]; cwd: McpCwdIn; env: Record<string, string>; pin: McpPinIn[]; nonce: string; serverId: string; termMs: number };

const pinOk = (x: any, flavor: ConfineFlavor) => !!x && typeof x === "object" && isStr(x.path) && noNul(x.path) && flavor.path.isAbsolute(x.path) && isStr(x.real) && noNul(x.real)
  && flavor.path.isAbsolute(x.real) && isStr(x.sha256) && HEX64.test(x.sha256) && isStr(x.identity) && x.identity.length <= 512;

/** The spawn params as the helper checks them, or the reason they are refused. */
export function checkMcpSpawn(p: any, flavor: ConfineFlavor = hostFlavor()): { ok: true; value: McpSpawnIn } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  if (!p || typeof p !== "object" || p.op !== "spawn") return bad("bad parameters");
  const { argv, cwd, env, pin, nonce, serverId } = p;
  const termMs = p.termMs ?? SSH_MCP_LIMITS.termMs.default;
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 4096 || !argv.every((a) => isStr(a) && noNul(a)) || argv[0] === "" || argv[0].startsWith("-")) return bad("invalid argv");
  // the program: an absolute path or a bare name (a relative one with a folder would be the folder it runs in)
  if (!flavor.path.isAbsolute(argv[0]) && /[\\/]/.test(argv[0])) return bad("invalid argv");
  let c: McpCwdIn;
  if (cwd?.kind === "neutral" && isStr(cwd.id) && FOLDER_ID.test(cwd.id)) c = { kind: "neutral", id: cwd.id };
  else if (cwd?.kind === "project" && isStr(cwd.root) && noNul(cwd.root) && flavor.path.isAbsolute(cwd.root)) c = { kind: "project", root: cwd.root };
  else return bad("invalid cwd");
  if (!env || typeof env !== "object" || Array.isArray(env)) return bad("invalid environment");
  for (const [k, v] of Object.entries(env)) if (!ENV_NAME.test(k) || !isStr(v) || !noNul(v)) return bad(`invalid environment variable: ${k}`);
  if (!Array.isArray(pin) || pin.length > SSH_MCP_LIMITS.names || !pin.every((x) => pinOk(x, flavor))) return bad("invalid pin");
  if (!isStr(nonce) || !NONCE32.test(nonce)) return bad("invalid nonce");
  if (!isStr(serverId) || !SERVER_ID.test(serverId)) return bad("invalid serverId");
  if (!Number.isInteger(termMs) || termMs < 0 || termMs > SSH_MCP_LIMITS.termMs.max) return bad("invalid termMs");
  return {
    ok: true,
    value: {
      op: "spawn", argv: [...argv], cwd: c, env: { ...env }, pin: pin.map((x: McpPinIn) => ({ path: x.path, real: x.real, sha256: x.sha256, identity: x.identity })),
      nonce, serverId, termMs,
    },
  };
}

// ---- folders and files ----------------------------------------------------------------------------------------------

/**
 * ~/.cache/piayn/<serverId> and the folders `rel` names below it, made 700 one part at a time, each a real folder (a
 * link anywhere there: unsafe_folder). Above it (~/.cache, ~/.cache/piayn) is the account's: a link there is its choice
 * (the helper's own bundle lives there too). Answers the last folder of each.
 */
export function ownDirs(home: string, serverId: string, rel: readonly (readonly string[])[]): string[] {
  const base = join(home, ".cache", "piayn", serverId);
  const own = (d: string) => {
    try { mkdirSync(d, { mode: 0o700 }); } catch (e: any) { if (e?.code !== "EEXIST") throw new McpOpError("unsafe_folder", `cannot make ${d}: ${e?.code ?? e}`); }
    let st;
    try { st = lstatSync(d); } catch { throw new McpOpError("unsafe_folder", `cannot make ${d}`); }
    if (!st.isDirectory()) throw new McpOpError("unsafe_folder", `not a folder of piayn's own (a link?): ${d}`);
    try { chmodSync(d, 0o700); } catch {}
  };
  try { mkdirSync(join(home, ".cache", "piayn"), { recursive: true, mode: 0o700 }); } catch {}
  own(base);
  return rel.map((parts) => {
    let d = base;
    for (const part of parts) { d = join(d, part); own(d); }
    return d;
  });
}

/** What prep makes and answers (the managed npm and uv configuration and caches: the design's §4.3). */
export type McpPrep = { home: string; dir: string; cwd?: string; npmrc: string; npmrcGlobal: string; npmCache: string; uvCache: string; python: string };
/**
 * MCP's folders on the host (700) and the managed npmrc files (empty, 600, made when missing and kept as the owner left
 * them otherwise: npm's user and global config, two files — npm 11 refuses one loaded as both, Stage 3.7r); with `id`
 * the server's neutral folder too.
 */
export function mcpPrep(home: string, serverId: string, id?: string): McpPrep {
  if (id !== undefined && (!isStr(id) || !FOLDER_ID.test(id))) throw new McpOpError("invalid", "invalid id");
  const [dir, npmCache, uvCache, python, , cwd] = ownDirs(home, serverId, [["mcp"], ["mcp", "cache", "npm"], ["mcp", "cache", "uv"], ["mcp", "python"], ["mcp", "cwd"], ...(id ? [["mcp", "cwd", id]] : [])]);
  const files = [join(dir!, "npmrc"), join(dir!, "npmrc-global")];
  for (const f of files) {
    try { writeFileSync(f, "", { mode: 0o600, flag: "wx" }); } catch (e: any) { if (e?.code !== "EEXIST") throw new McpOpError("unsafe_folder", `cannot make ${f}`); }
    let st;
    try { st = lstatSync(f); } catch { throw new McpOpError("unsafe_folder", `cannot make ${f}`); }
    if (!st.isFile()) throw new McpOpError("unsafe_folder", `not a file of piayn's own (a link?): ${f}`);
  }
  return { home, dir: dir!, ...(cwd ? { cwd } : {}), npmrc: files[0]!, npmrcGlobal: files[1]!, npmCache: npmCache!, uvCache: uvCache!, python: python! };
}

/** A file's identity (device, inode, size, change times): the same string while nothing touched it. */
const identityOf = (st: BigIntStats) => [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(":");
/** sha256 of a file, read 1 MiB at a time. */
function fileSha(path: string): string {
  const fd = openSync(path, "r");
  try {
    const h = createHash("sha256");
    const buf = Buffer.alloc(1024 * 1024);
    for (let n = readSync(fd, buf, 0, buf.length, null); n > 0; n = readSync(fd, buf, 0, buf.length, null)) h.update(buf.subarray(0, n));
    return h.digest("hex");
  } finally { closeSync(fd); }
}
/** A pinned file: its realpath, sha256, size, identity, and (Stage 7.6d) whether this account may run it (posix x). */
export type McpPinned = { path: string; real: string; sha256: string; size: number; identity: string; exec: boolean };
/**
 * The pin op: each path's realpath, sha256, size, identity and exec (a missing one, not a file, too large: refused by
 * its index; `optional` (Stage 7.6d: a command's arguments that may name its scripts): null for one that is no file).
 */
export function mcpPinFiles(paths: unknown, flavor: ConfineFlavor = hostFlavor(), optional = false): (McpPinned | null)[] {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > SSH_MCP_LIMITS.names || !paths.every((p) => isStr(p) && noNul(p) && p.length <= 4096 && flavor.path.isAbsolute(p))) throw new McpOpError("invalid", "invalid paths");
  return paths.map((path: string, index) => {
    let real: string, st: BigIntStats;
    try { real = realpathSync(path); st = statSync(real, { bigint: true }); } catch {
      if (optional) return null;
      throw new McpOpError("not_found", `not found: ${path.slice(0, 300)}`, { index });
    }
    if (!st.isFile()) { if (optional) return null; throw new McpOpError("not_a_file", `not a file: ${path.slice(0, 300)}`, { index }); }
    if (st.size > BigInt(SSH_MCP_LIMITS.pinBytes)) {
      // (optional: an argument naming a large data file is no program to pin; the program itself, index 0, is refused)
      if (optional && index > 0) return null;
      throw new McpOpError("too_large", `over ${SSH_MCP_LIMITS.pinBytes} bytes: ${path.slice(0, 300)}`, { index });
    }
    let exec = flavor.name === "win32";
    if (!exec) { try { accessSync(real, constants.X_OK); exec = true; } catch {} }
    return { path, real, sha256: fileSha(real), size: Number(st.size), identity: identityOf(st), exec };
  });
}
/**
 * The pin checked right before the spawn: each file's realpath is still the approved one and its identity the same —
 * else its sha256 must be (then `moved` says the new identity). "pin_changed": another file, other bytes, gone.
 */
export function checkPins(pins: readonly McpPinIn[]): "pin_changed" | { moved: { path: string; identity: string }[] } {
  const moved: { path: string; identity: string }[] = [];
  for (const x of pins) {
    let real: string, st: BigIntStats;
    try { real = realpathSync(x.path); st = statSync(real, { bigint: true }); } catch { return "pin_changed"; }
    if (real !== x.real || !st.isFile()) return "pin_changed";
    const id = identityOf(st);
    if (id === x.identity) continue;
    if (st.size > BigInt(SSH_MCP_LIMITS.pinBytes)) return "pin_changed";
    let sha = "";
    try { sha = fileSha(real); } catch { return "pin_changed"; }
    if (sha !== x.sha256) return "pin_changed";
    moved.push({ path: x.path, identity: id });
  }
  return { moved };
}

/**
 * The which op: each name's program as the account's login PATH (`path`, the host's captured one) finds it — an
 * absolute name as it is, a bare one in PATH's absolute entries only (programFile, D373), a relative one with a folder
 * none — answered by its realpath when it is a file this account may run; else null.
 */
export function mcpWhich(names: unknown, path: unknown, win: boolean, flavor: ConfineFlavor = hostFlavor()): { name: string; path: string | null }[] {
  if (!Array.isArray(names) || names.length === 0 || names.length > SSH_MCP_LIMITS.names || !names.every((n) => isStr(n) && n.length > 0 && n.length <= 4096 && noNul(n))) throw new McpOpError("invalid", "invalid names");
  if (!isStr(path) || path.length > 65_536 || !noNul(path)) throw new McpOpError("invalid", "invalid PATH");
  return names.map((name: string) => {
    let file: string | undefined;
    if (flavor.path.isAbsolute(name)) file = name;
    else if (!/[\\/]/.test(name) && !(win && name.includes(":"))) file = programFile(name, { PATH: path }, { win });
    if (file === undefined) return { name, path: null };
    try {
      const real = realpathSync(file);
      if (!statSync(real).isFile()) return { name, path: null };
      if (!win) accessSync(real, constants.X_OK);
      return { name, path: real };
    } catch { return { name, path: null }; }
  });
}

/** The resolve op (the remote HTTP's, 7.6e): the host's own answer for a name, IP literals only, within resolveMs. */
export function mcpResolve(name: unknown): Promise<string[]> {
  if (!isStr(name) || (isIP(name) === 0 && !HOST_NAME.test(name))) return Promise.reject(new McpOpError("invalid", "invalid host name"));
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new McpOpError("dns_failed", `no answer for ${name} in time`)), SSH_MCP_LIMITS.resolveMs);
    lookup(name, { all: true, verbatim: true }, (err, list) => {
      clearTimeout(t);
      if (err) return rej(new McpOpError("dns_failed", `cannot resolve ${name}: ${(err as any).code ?? err.message}`));
      const out = [...new Set((list ?? []).map((a) => a.address))].filter((a) => isIP(a) !== 0).slice(0, SSH_MCP_LIMITS.addresses);
      if (!out.length) return rej(new McpOpError("dns_failed", `no address for ${name}`));
      res(out);
    });
  });
}

/** The frame-answered ops (one `r` frame); a refusal throws McpOpError. */
export async function mcpOp(p: any, os: OsAdapter, home: string): Promise<unknown> {
  const win = os.name === "windows";
  const flavor = hostFlavor(win ? "win32" : "posix");
  if (!p || typeof p !== "object") throw new McpOpError("invalid", "bad parameters");
  if (p.op === "which") return { found: mcpWhich(p.names, p.path, win, flavor) };
  if (p.op === "pin") return { files: mcpPinFiles(p.paths, flavor, p.optional === true) };
  if (p.op === "resolve") return { addresses: await mcpResolve(p.name) };
  if (p.op === "prep") {
    if (!isStr(p.serverId) || !SERVER_ID.test(p.serverId)) throw new McpOpError("invalid", "invalid serverId");
    return mcpPrep(home, p.serverId, p.id ?? undefined);
  }
  throw new McpOpError("invalid", "unknown mcp op");
}

// ---- stderr ---------------------------------------------------------------------------------------------------------

/** A UTF-8 cut at most `max` bytes into `b` that splits no character. */
function utf8Cut(b: Uint8Array, max: number): number {
  if (b.length <= max) return b.length;
  let n = max;
  while (n > 0 && (b[n]! & 0xc0) === 0x80) n--;
  return n;
}
export type GateOut = { data: Uint8Array } | { skipped: { bytes: number; lines: number } };
/**
 * stderr as it crosses: each line's first `lineMax` bytes (its newline kept), at most `perSec` bytes a second (a piece
 * over the second's share dropped whole — but the newline of a line whose start was sent, so lines never merge); what
 * is dropped is counted and announced before the next data, when the caller asks (counts) and at the end (flush).
 * Every byte in is either sent or counted. `now`: a monotonic clock (performance.now).
 */
export class StderrGate {
  private lineLen = 0;
  private lineLost = false;
  private lineSent = false;
  private winAt = -Infinity;
  private winSent = 0;
  private skipBytes = 0;
  private skipLines = 0;
  constructor(private lineMax: number = SSH_MCP_LIMITS.stderrLine, private perSec: number = SSH_MCP_LIMITS.stderrPerSec) {}
  push(chunk: Uint8Array, now: number): GateOut[] {
    if (!(now - this.winAt < 1000 && now >= this.winAt)) { this.winAt = now; this.winSent = 0; }
    const out: GateOut[] = [];
    let keep: Uint8Array[] = [];
    const flushKeep = () => { if (keep.length) { out.push({ data: Buffer.concat(keep) }); keep = []; } };
    const announce = () => { if (this.skipBytes || this.skipLines) { flushKeep(); out.push({ skipped: { bytes: this.skipBytes, lines: this.skipLines } }); this.skipBytes = 0; this.skipLines = 0; } };
    for (let i = 0; i < chunk.length;) {
      const nl = chunk.indexOf(10, i);
      const end = nl === -1 ? chunk.length : nl + 1;
      const content = chunk.subarray(i, nl === -1 ? end : nl);
      const take = content.subarray(0, utf8Cut(content, Math.max(0, this.lineMax - this.lineLen)));
      this.lineLen += content.length;
      const pieceLen = take.length + (nl === -1 ? 0 : 1);
      if (this.winSent + pieceLen > this.perSec) {
        if (nl !== -1 && this.lineSent) {
          // the line's start went: its end goes too (one byte over the share), the rest of it is counted
          announce();
          keep.push(NEWLINE);
          this.skipBytes += content.length;
        } else this.skipBytes += end - i;
        this.lineLost = true;
      } else {
        announce();
        if (take.length) { keep.push(take); this.lineSent = true; }
        if (nl !== -1) keep.push(NEWLINE);
        this.winSent += pieceLen;
        if (take.length < content.length) { this.skipBytes += content.length - take.length; this.lineLost = true; }
      }
      if (nl !== -1) { if (this.lineLost) this.skipLines++; this.lineLen = 0; this.lineLost = false; this.lineSent = false; }
      i = end;
    }
    flushKeep();
    return out;
  }
  /** Whether drops wait to be announced. */
  get waiting(): boolean { return this.skipBytes > 0 || this.skipLines > 0; }
  /** The drops counted so far (the line being cut is counted when it ends). */
  counts(): GateOut[] {
    if (!this.waiting) return [];
    const s = { skipped: { bytes: this.skipBytes, lines: this.skipLines } };
    this.skipBytes = 0; this.skipLines = 0;
    return [s];
  }
  /** What is still to announce at the end (a line cut that never ended counts as one). */
  flush(): GateOut[] {
    if (this.lineLost) { this.skipLines++; this.lineLost = false; }
    return this.counts();
  }
}
const NEWLINE = new Uint8Array([10]);

// ---- spawn ----------------------------------------------------------------------------------------------------------

/**
 * What the mcp mode needs of the host OS to run a server and end everything it started: posix (Linux, macOS) the
 * adapter's tree (src/ssh/remote-tree.ts). Windows: none yet — Stage 7.6h puts here its spawn (no cmd or PowerShell;
 * npx.cmd and uvx resolved to what they run) and its end (a Job Object or taskkill /T, chosen by measuring; the
 * adapter's track / killTree are the run mode's).
 */
type McpOs = { tree: TreeOs; win: false };
function mcpOsOf(os: OsAdapter): McpOs | undefined {
  return os.name !== "windows" && os.tree ? { tree: os.tree, win: false } : undefined;
}

export type McpRunOptions = {
  /**
   * The watchdog's idle time (default SSH_LIMITS.helperIdleMs); the tracker's looks; the stdin held at most and how long
   * it may be held without a write going through before the server is killed (tests).
   */
  idleMs?: number; track?: { first: number; firstFor: number; every: number }; stdinHeld?: number; stdinStallMs?: number; flavor?: ConfineFlavor;
  /**
   * This process is the helper (src/ssh/remote-helper.ts): its exit before the server's end (the channel's stdout gone:
   * frameIo exits) and a SIGHUP, SIGINT or SIGTERM to it end the server first, so nothing waits for the next reap.
   */
  helper?: boolean;
};
/** The stdin a server that writes nothing through may hold for STDIN_STALL_MS (over stdinHeld), and at most at all (4x). */
const STDIN_STALL_MS = 10_000;

/** Runs one server (the checked params) and reports it over io; resolves when the `x` frame is written. */
export async function runMcp(p: McpSpawnIn, io: RunIo, os: OsAdapter, home: string, o: McpRunOptions = {}): Promise<void> {
  const refuse = (code: string, message: string, params?: Record<string, unknown>) => io.finish(SSH_FRAME.ready, json({ ok: false, error: { code, message, ...(params ? { params } : {}) } }));
  const mos = mcpOsOf(os);
  if (!mos) return refuse("remote_unsupported", "an MCP server on a Windows host is not supported yet", { os: os.name });
  const flavor = o.flavor ?? hostFlavor();
  let cwd: string;
  try {
    if (p.cwd.kind === "neutral") cwd = ownDirs(home, p.serverId, [["mcp", "cwd", p.cwd.id]])[0]!;
    else {
      const state = rootState(p.cwd.root, flavor);
      if (state !== "ok") return refuse(state, `the project folder is ${state === "project_missing" ? "gone" : "not the one that was added"}`);
      cwd = p.cwd.root;
    }
  } catch (e: any) {
    if (e instanceof McpOpError) return refuse(e.code, e.message);
    throw e;
  }
  const pinned = checkPins(p.pin);
  if (pinned === "pin_changed") return refuse("pin_changed", "a program file is not the one that was approved");
  // piayn's own command (D380-D390, as the run mode without `user`); the nonce first in the block (the Linux sweep reads
  // the first 256 KiB of an environment) and never overridden
  const nodeFlags = process.versions.bun === undefined ? process.allowedNodeEnvironmentFlags : undefined;
  const env: Record<string, string> = { [RUN_MARK]: p.nonce };
  for (const [k, v] of Object.entries(ownCommandEnv(p.env, { win: mos.win, nodeFlags }))) if (typeof v === "string" && k !== RUN_MARK) env[k] = v;
  let file = programFile(p.argv[0]!, env, { win: mos.win });
  if (file === undefined) return refuse("command_not_found", `not found: ${p.argv[0]!.slice(0, 200)}`);
  // what runs is the pinned program itself, the pin's first file (its checked realpath: a link turned since, or a
  // program found earlier in PATH, is not)
  if (p.pin.length) {
    let real = "";
    try { real = realpathSync(file); } catch {}
    if (real !== p.pin[0]!.real) return refuse("pin_changed", "the program that would run is not an approved file");
    file = real;
  }

  // the pidfile before the spawn (pid null: a helper that dies now leaves the nonce to the reaper's sweep)
  const pidDir = join(home, ".cache", "piayn", p.serverId, "run");
  const pidFile = join(pidDir, `${p.nonce}.json`), pidTmp = join(pidDir, `.${p.nonce}.tmp`);
  const boot = mos.tree.bootId?.() ?? null;
  const record = (r: Record<string, unknown>) => {
    try { writeFileSync(pidTmp, json({ ...r, mcp: true, boot }), { mode: 0o600 }); renameSync(pidTmp, pidFile); } catch { /* no record: the watchdog still ends it */ }
  };
  try { mkdirSync(pidDir, { recursive: true, mode: 0o700 }); } catch {}
  record({ pid: null, pgid: null, start: null, desc: [] });
  const dropRecord = () => { for (const f of [pidFile, pidTmp]) { try { rmSync(f, { force: true }); } catch {} } };

  let child: ChildProcess;
  const notStarted = (e: any) => {
    dropRecord();
    if (e?.code === "ENOENT") return refuse("command_not_found", `not found: ${p.argv[0]!.slice(0, 200)}`);
    return refuse("spawn_failed", `cannot start ${p.argv[0]!.slice(0, 200)}: ${typeof e?.code === "string" ? e.code : "error"}`);
  };
  try {
    // detached: its own process group (and session); argv0: the name it was given, as its argv[0]
    child = spawn(file, p.argv.slice(1), { argv0: p.argv[0], cwd, env, detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) { return notStarted(e); }
  if (child.pid === undefined) {
    const e = await new Promise<any>((r) => { child.once("error", r); child.once("spawn", () => r(undefined)); });
    if (e !== undefined) return notStarted(e);
  }
  const pid = child.pid!;
  const start = os.startTime(pid);
  const rec = (desc: ReadonlyMap<number, string>) => record({ pid, pgid: pid, start: start ?? null, desc: [...desc] });
  rec(new Map());
  io.send(SSH_FRAME.ready, json({ ok: true, value: { moved: pinned.moved } }));

  const tracking: TreeTracking | undefined = start === undefined ? undefined
    : trackTree(mos.tree, { pid, start }, { ...SSH_MCP_LIMITS.track, ...(o.track ?? {}), max: SSH_MCP_LIMITS.track.max, onChange: rec });
  let exited = false, ending = false, cleaned = false;
  /** Everything it started: the group (while it is the server's), the tree, what was seen, what carries the nonce. */
  const endAll = () => endTree(mos.tree, {
    pgid: pid, ...(start !== undefined ? (exited ? { groupStart: start } : { leader: { pid, start } }) : {}), ...(tracking ? { seen: tracking.seen } : {}), nonce: p.nonce,
  });
  /** Ends the server and everything it started; once while it runs. */
  const kill = () => { if (!ending && !exited) { ending = true; endAll(); } };
  const onExit = () => { if (!cleaned) { if (!exited) kill(); else endAll(); dropRecord(); } };
  const onSignal = () => kill();
  const SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
  if (o.helper) { process.on("exit", onExit); for (const s of SIGNALS) process.on(s, onSignal); }

  // ---- output ----------------------------------------------------------------------------------------------------
  let paused = false;
  const pause = () => {
    if (paused) return;
    paused = true;
    child.stdout?.pause(); child.stderr?.pause();
    io.drain(() => { paused = false; child.stdout?.resume(); child.stderr?.resume(); });
  };
  const sendBytes = (type: typeof SSH_FRAME.stdout | typeof SSH_FRAME.stderr, bytes: Uint8Array) => {
    for (let off = 0; off < bytes.length; off += 1024 * 1024) if (!io.send(type, bytes.subarray(off, off + 1024 * 1024))) pause();
  };
  const gate = new StderrGate();
  let told: ReturnType<typeof setTimeout> | undefined;
  const sendGate = (items: GateOut[]) => {
    for (const x of items) {
      if ("data" in x) sendBytes(SSH_FRAME.stderr, x.data);
      else if (!io.send(SSH_FRAME.skipped, json({ stream: "stderr", ...x.skipped }))) pause();
    }
    // drops followed by silence are announced a second later, not at the next line hours on
    if (gate.waiting && told === undefined) told = setTimeout(() => { told = undefined; if (!cleaned) sendGate(gate.counts()); }, 1000);
  };
  let ended = 0;
  let onEnded = () => {};
  const streamEnd = () => { if (++ended === 2) onEnded(); };
  child.stdout!.on("data", (c: Uint8Array) => sendBytes(SSH_FRAME.stdout, c)).on("end", streamEnd).on("error", streamEnd);
  child.stderr!.on("data", (c: Uint8Array) => sendGate(gate.push(c, performance.now()))).on("end", streamEnd).on("error", streamEnd);
  child.stdin!.on("error", () => {});

  // ---- the server's frames and the watchdog ----------------------------------------------------------------------
  const held = o.stdinHeld ?? SSH_MCP_LIMITS.stdinHeld;
  const stallMs = o.stdinStallMs ?? STDIN_STALL_MS;
  // the bytes given to the child's stdin and not written yet, by each write's callback (bun's writableLength stays 0),
  // and when one last went through: over `held` a server that took nothing for stallMs is killed (one that reads
  // slowly while the channel back is congested is not), over 4x `held` any
  let pending = 0, wrote = performance.now();
  const idleMs = o.idleMs ?? SSH_LIMITS.helperIdleMs;
  let idle: ReturnType<typeof setTimeout> | undefined, term: ReturnType<typeof setTimeout> | undefined;
  const touch = () => { clearTimeout(idle); idle = setTimeout(kill, idleMs); };
  touch();
  io.frames((type, payload) => {
    touch();
    if (type === SSH_FRAME.stdin) {
      const s = child.stdin;
      if (s && !s.writableEnded && !s.destroyed) {
        const n = payload.length;
        if (pending === 0) wrote = performance.now();
        pending += n;
        s.write(payload, () => { pending -= n; wrote = performance.now(); });
        if (pending > held * 4 || (pending > held && performance.now() - wrote > stallMs)) kill();
      }
    } else if (type === SSH_FRAME.stdinEnd) child.stdin?.end();
    else if (type === SSH_FRAME.kill) {
      if (term === undefined && !exited) {
        try { process.kill(-pid, "SIGTERM"); } catch {}
        term = setTimeout(kill, p.termMs);
      } else kill();
    } else if (type !== SSH_FRAME.heartbeat) kill(); // a second params frame: a confused peer
  }, kill); // the channel's stdin ended: the server is gone

  // ---- the end ---------------------------------------------------------------------------------------------------
  const { code, signal } = await new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.on("exit", (c, s) => { exited = true; resolve({ code: c, signal: s }); });
    child.on("error", () => {});
  });
  const grace = (ms: number) => new Promise<void>((r) => {
    if (ended >= 2) return r();
    const t = setTimeout(r, ms);
    onEnded = () => { clearTimeout(t); r(); };
  });
  await grace(SSH_LIMITS.exitGraceMs);
  // whatever it left: its group (its members keep the group's id), what the tracker saw, what carries the nonce
  endAll();
  await grace(SSH_LIMITS.exitGraceMs);
  child.stdout?.destroy(); child.stderr?.destroy();
  clearTimeout(idle); clearTimeout(term); clearTimeout(told);
  tracking?.stop();
  cleaned = true;
  if (o.helper) { process.off("exit", onExit); for (const s of SIGNALS) process.off(s, onSignal); }
  sendGate(gate.flush());
  dropRecord();
  io.finish(SSH_FRAME.exit, json({ code, signal }));
}
