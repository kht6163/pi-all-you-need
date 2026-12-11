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
//   command_not_found, spawn_failed). The pidfile ~/.cache/piayn/<serverId>/run/<host>/<nonce>.json {pid, pgid, start, mcp:
//   true, desc, boot} is written before the spawn (pid null: the reaper sweeps the nonce) and as the tracker's memory
//   changes (atomically: a temporary file renamed over it).
//   The end: the channel's stdin ending, no frame for helperIdleMs (the server is gone), the helper's own exit or a
//   SIGHUP / SIGINT / SIGTERM to it kill at once; the first `k` sends SIGTERM to the server's group and kills termMs
//   later (a second `k`: at once); the server's own exit waits exitGraceMs for its output, then ends what it left. Killing is src/ssh/remote-tree.ts endTree: the group, the tree
//   below the server, what the tracker saw and what carries the nonce. Then the `x` frame {code, signal}, the pidfile gone.
// - which / pin / resolve / prep / tidy: one `r` frame (src/ssh/helper-client.ts mcpCall checks it again). (Stage 7.7b, D406)
//   tidy: what deleted servers left in MCP's folder (mcpTidy).
// (Stage 7.7b) The spawn names its server (`id`), and the pidfile records it: tidy keeps what a live run uses.
// (Stage 7.7d, D407) A docker server's run names its container (`container`: this home's name for the server and the
// run, src/docker-names.ts, in a `docker run` with this home's label): the pidfile records it, and the run's end removes
// it (`docker rm -f` by the pinned docker) — also when the SSH connection is gone. The op `containers` removes what runs
// that are gone left: this home's label and name, no live run's, nothing else (mcpContainers).
// (Stage 7.6h, D401) A Windows host: the server spawned directly, an .exe or .com only (never a batch file), in a job
// object the helper joined before (src/ssh/remote-winjob.ts; mcpOsOf), the pin and the file checked again right before
// the spawn; which by cmd.exe's rules (winWhichFile), pin's exec by the file's kind (WIN_EXEC).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns";
import {
  accessSync, chmodSync, closeSync, constants, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmdirSync, rmSync, statSync,
  unlinkSync, writeFileSync, type BigIntStats,
} from "node:fs";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import { CONTAINER_LABEL, CONTAINER_SCOPE_LABEL, containerName, containerNameRe, containerTagOk, containerTail, dockerTrouble } from "../docker-names.ts";
import { userInfo } from "node:os";
import { absoluteWin32Path, absoluteWin32PathEntries, ownCommandEnv, winProgramName } from "../search-path.ts";
import type { ConfineFlavor } from "./confine.ts";
import { hostFlavor, rootState } from "./remote-fs.ts";
import type { OsAdapter, TrackEvery, Tracking } from "./remote-os.ts";
import { noWinJob, openWinJob, type WinJob, type WinJobOpen } from "./remote-winjob.ts";
import { programFile, SERVER_ID, type RunIo } from "./remote-run.ts";
import { endTree, trackTree, type TreeOs, type TreeTracking } from "./remote-tree.ts";
import { SSH_FRAME, SSH_HOST_ID, SSH_LIMITS, SSH_MCP_LIMITS } from "./types.ts";
import type { HelperErrorCode } from "./helper-codes.ts";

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
  constructor(readonly code: HelperErrorCode, message: string, readonly params?: Record<string, unknown>) { super(message); }
}

export type McpCwdIn = { kind: "neutral"; id: string } | { kind: "project"; root: string };
export type McpPinIn = { path: string; real: string; sha256: string; identity: string };
export type McpSpawnIn = { op: "spawn"; argv: string[]; cwd: McpCwdIn; env: Record<string, string>; pin: McpPinIn[]; nonce: string; serverId: string; host: string; termMs: number; id?: string; container?: string; root?: string };

/** An absolute path of the host (Stage 7.6h: on Windows a drive's or a UNC one, not "\x", the folder's drive). */
const hostAbs = (p: string, flavor: ConfineFlavor) => (flavor.name === "win32" ? absoluteWin32Path(p) : flavor.path.isAbsolute(p));
const pinOk = (x: any, flavor: ConfineFlavor) => !!x && typeof x === "object" && isStr(x.path) && noNul(x.path) && hostAbs(x.path, flavor) && isStr(x.real) && noNul(x.real)
  && hostAbs(x.real, flavor) && isStr(x.sha256) && HEX64.test(x.sha256) && isStr(x.identity) && x.identity.length <= 512;

/** The spawn params as the helper checks them, or the reason they are refused. */
export function checkMcpSpawn(p: any, flavor: ConfineFlavor = hostFlavor()): { ok: true; value: McpSpawnIn } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  if (!p || typeof p !== "object" || p.op !== "spawn") return bad("bad parameters");
  const { argv, cwd, env, pin, nonce, serverId, host } = p;
  const termMs = p.termMs ?? SSH_MCP_LIMITS.termMs.default;
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 4096 || !argv.every((a) => isStr(a) && noNul(a)) || argv[0] === "" || argv[0].startsWith("-")) return bad("invalid argv");
  // the program: an absolute path or a bare name (a relative one with a folder would be the folder it runs in;
  // (Stage 7.6h) on Windows a drive's or a UNC path only: "\x" is the folder's drive, "C:x" that drive's folder)
  if (!flavor.path.isAbsolute(argv[0]) && /[\\/]/.test(argv[0])) return bad("invalid argv");
  if (flavor.name === "win32" && /[\\/:]/.test(argv[0]) && !absoluteWin32Path(argv[0])) return bad("invalid argv");
  let c: McpCwdIn;
  if (cwd?.kind === "neutral" && isStr(cwd.id) && FOLDER_ID.test(cwd.id)) c = { kind: "neutral", id: cwd.id };
  else if (cwd?.kind === "project" && isStr(cwd.root) && noNul(cwd.root) && hostAbs(cwd.root, flavor)) c = { kind: "project", root: cwd.root };
  else return bad("invalid cwd");
  if (!env || typeof env !== "object" || Array.isArray(env)) return bad("invalid environment");
  for (const [k, v] of Object.entries(env)) if (!ENV_NAME.test(k) || !isStr(v) || !noNul(v)) return bad(`invalid environment variable: ${k}`);
  if (!Array.isArray(pin) || pin.length > SSH_MCP_LIMITS.names || !pin.every((x) => pinOk(x, flavor))) return bad("invalid pin");
  if (!isStr(nonce) || !NONCE32.test(nonce)) return bad("invalid nonce");
  if (!isStr(serverId) || !SERVER_ID.test(serverId)) return bad("invalid serverId");
  if (!isStr(host) || !SSH_HOST_ID.test(host)) return bad("invalid host");
  if (!Number.isInteger(termMs) || termMs < 0 || termMs > SSH_MCP_LIMITS.termMs.max) return bad("invalid termMs");
  // (Stage 7.7b) the MCP server's id (its pidfile records it for tidy); a neutral folder is that server's own
  if (p.id !== undefined && (!isStr(p.id) || !FOLDER_ID.test(p.id) || (c.kind === "neutral" && c.id !== p.id))) return bad("invalid id");
  // (Stage 7.7d, D407) a docker run's container: this home's name for this server and this run (the tag is the home's id
  // here, serverId), the pinned docker's `run` with piayn's tail before its image@sha256 (--pull=never, the name, this
  // home's label, a scope's: runMcp checks it is this account's) — the run's end removes it by that name. This home's
  // label or name in a run that names no container: refused (no pidfile would name it; a sweep would take it)
  if (p.container !== undefined) {
    const name = p.container;
    const named = isStr(name) && containerTagOk(serverId) && isStr(p.id) && name === containerName(serverId, p.id, nonce) && containerNameRe(serverId).test(name);
    if (!named || pin.length === 0 || argv[1] !== "run" || !containerTail(argv, name, serverId)) return bad("invalid container");
  } else if (containerTagOk(serverId) && argv.some((a: string) => a.includes(`${CONTAINER_LABEL}=${serverId}`) || a.includes(`piayn-mcp-${serverId}-`))) return bad("invalid container");
  // (Stage 7.7d, the review) a project folder `${project}` names in a run elsewhere (cwd neutral): checked as a cwd project's
  if (p.root !== undefined && !(isStr(p.root) && noNul(p.root) && hostAbs(p.root, flavor))) return bad("invalid root");
  return {
    ok: true,
    value: {
      op: "spawn", argv: [...argv], cwd: c, env: { ...env }, pin: pin.map((x: McpPinIn) => ({ path: x.path, real: x.real, sha256: x.sha256, identity: x.identity })),
      nonce, serverId, host, termMs, ...(p.id !== undefined ? { id: p.id } : {}), ...(p.container !== undefined ? { container: p.container } : {}),
      ...(p.root !== undefined ? { root: p.root } : {}),
    },
  };
}

/**
 * (Stage 7.7d, D407, the review) The scope of this home's pidfiles on this host — what a sweep of this account can see
 * live: a random token kept beside them (~/.cache/piayn/<serverId>/scope, 600, made once: macOS, Windows and cloned
 * machines may share every other part), the machine (Linux's machine-id), the account (its uid, else its name), the
 * folder's realpath. A docker run's container carries it (CONTAINER_SCOPE_LABEL): two accounts or machines of one home
 * on one docker daemon never sweep each other's runs; a cache cleared (the pidfiles with it) gives a new scope, so the
 * runs it forgot are never taken either. 16 hex.
 */
export function mcpScope(home: string, serverId: string): string {
  ownDirs(home, serverId, []);
  const base = join(home, ".cache", "piayn", serverId);
  const token = scopeToken(join(base, "scope"));
  let real = base, machine = "", who = "";
  try { real = realpathSync(base); } catch {}
  if (process.platform === "linux") { try { machine = readFileSync("/etc/machine-id", "utf8").trim().slice(0, 64); } catch {} }
  if (typeof process.getuid === "function") who = String(process.getuid()); else { try { who = userInfo().username; } catch {} }
  return createHash("sha256").update([token, machine, who, real].join("\0")).digest("hex").slice(0, 16);
}
/**
 * The scope's token (32 hex): read; none there, made (a new file linked into place: two helpers at once agree on the
 * first); one that is not a token, replaced (renamed over: the scope changes, so a run started under the old one is
 * never swept — only left). A link or a folder there: unsafe_folder.
 */
function scopeToken(file: string): string {
  const read = (): string | undefined => {
    let st;
    try { st = lstatSync(file); } catch (e: any) { if (e?.code === "ENOENT") return undefined; throw new McpOpError("unsafe_folder", `cannot read ${file}`); }
    if (!st.isFile()) throw new McpOpError("unsafe_folder", `not a file of piayn's own (a link?): ${file}`);
    const t = st.size <= 256 ? readFileSync(file, "utf8").trim() : "";
    return /^[0-9a-f]{32}$/.test(t) ? t : "";
  };
  const had = read();
  if (had) return had;
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, randomBytes(16).toString("hex"), { mode: 0o600, flag: "wx" });
  try {
    if (had === "") renameSync(tmp, file); // (not a token: replaced)
    else { try { linkSync(tmp, file); } catch (e: any) { if (e?.code !== "EEXIST") throw e; } }
  } finally { rmSync(tmp, { force: true }); }
  const t = read();
  if (!t) throw new McpOpError("unsafe_folder", `cannot make ${file}`);
  return t;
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

/**
 * What prep makes and answers (the managed npm and uv configuration and caches: the design's §4.3); (Stage 7.7d) the
 * scope of this account's pidfiles (mcpScope: a docker run's container's label).
 */
export type McpPrep = { home: string; dir: string; cwd?: string; npmrc: string; npmrcGlobal: string; npmCache: string; uvCache: string; python: string; scope: string };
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
  return { home, dir: dir!, ...(cwd ? { cwd } : {}), npmrc: files[0]!, npmrcGlobal: files[1]!, npmCache: npmCache!, uvCache: uvCache!, python: python!, scope: mcpScope(home, serverId) };
}

// ---- tidy (Stage 7.7b, D406) -----------------------------------------------------------------------------------------

/** What tidy is asked to keep: the host's servers' ids, npm's cache (`true`: whole; else the packages in use), uv's. */
export type McpTidyIn = { keep: string[]; npm: true | string[]; uv: boolean };
/**
 * What tidy did: the neutral folders removed (ids, sorted), the _npx folders pruned, the caches removed whole, MCP's
 * whole folder removed; `busy`: a live run of a server not kept (made since the caller looked), or something that could
 * not be removed (a file in use) — the caller asks again later.
 */
export type McpTidyOut = { removed: string[]; npx: number; caches: ("npm" | "uv")[]; all: boolean; busy: boolean };
/** An npm package spec as the server writes one (src/mcp/remote-env.ts remoteLaunch: <package>@<version>). */
const SPEC = /^[^\0]{1,512}$/;
/** An _npx folder's name: npm's hash of the packages (16 hex today). */
const NPX_HASH = /^[0-9a-f]{8,64}$/;
const TIDY_MAX = 4096;

function checkTidy(p: any): McpTidyIn {
  const bad = () => new McpOpError("invalid", "invalid tidy parameters");
  if (!p || typeof p !== "object") throw bad();
  const { keep, npm, uv } = p;
  if (!Array.isArray(keep) || keep.length > TIDY_MAX || !keep.every((x) => isStr(x) && FOLDER_ID.test(x))) throw bad();
  if (npm !== true && !(Array.isArray(npm) && npm.length <= TIDY_MAX && npm.every((x) => isStr(x) && SPEC.test(x)))) throw bad();
  if (typeof uv !== "boolean") throw bad();
  return { keep: [...keep], npm: npm === true ? true : [...npm], uv };
}
/** A folder of piayn's own: "ok" (a real folder), "none" (not there), "link" (a link, or no folder). */
function folderState(p: string): "ok" | "none" | "link" {
  let st;
  try { st = lstatSync(p); } catch (e: any) { return e?.code === "ENOENT" ? "none" : "link"; }
  return st.isDirectory() ? "ok" : "link";
}
/**
 * The live MCP runs of this server's helpers: their pidfiles ({mcp: true}; one a helper that died left is gone at the next
 * connection's reap, before anything asks for tidy): the ids they record, and whether one records none (an older
 * helper's) or could not be read.
 */
function liveRuns(runDir: string): { ids: Set<string>; unknown: boolean } {
  const ids = new Set<string>(), records = runRecords(runDir);
  let unknown = records.unknown;
  for (const f of records.files) {
    let r: any;
    try {
      if (!lstatSync(f).isFile() || statSync(f).size > 1024 * 1024) { unknown = true; continue; }
      r = JSON.parse(readFileSync(f, "utf8"));
    } catch (e: any) {
      // (gone meanwhile: its run ended; unreadable: unknown until the next connection's reap removes it — a run's own
      // record is written whole and renamed over)
      if (e?.code !== "ENOENT") unknown = true;
      continue;
    }
    if (r?.mcp !== true) continue;
    if (isStr(r.id) && FOLDER_ID.test(r.id)) ids.add(r.id); else unknown = true;
  }
  return { ids, unknown };
}
/**
 * (Stage 11.6s, D581) The run records of every host entry of this server that reaches this home: each entry's folder
 * (runs/<host id>) and `runs` itself (a piayn before 11.6s's). `unknown`: a folder that is there but cannot be read
 * ((Stage 7.7d, the review) not empty), or something else by an entry's name.
 */
function runRecords(runs: string): { files: string[]; unknown: boolean } {
  const files: string[] = [];
  let unknown = false;
  const look = (dir: string, top: boolean) => {
    let names: string[] = [];
    try { names = readdirSync(dir); } catch (e: any) { if (e?.code !== "ENOENT") unknown = true; }
    for (const name of names) {
      if (/^[0-9a-f]{16,64}\.json$/.test(name)) files.push(join(dir, name));
      else if (top && SSH_HOST_ID.test(name)) {
        const st = folderState(join(dir, name));
        if (st === "ok") look(join(dir, name), false); else if (st === "link") unknown = true;
      }
    }
  };
  look(runs, true);
  return { files, unknown };
}
/**
 * Removes `root` and everything below it without following a link: each entry is lstat'ed, a real folder is emptied and
 * removed, anything else (a file, a link, a Windows junction — libuv's lstat, bun's and node's on Windows, reads one as a
 * link, and its unlink removes the junction itself) is unlinked. Not left to rmSync: what it does with a junction below
 * differs between runtimes and versions. false: something could not be removed (in use, no right).
 */
export function removeTree(root: string): boolean {
  const todo = [root], dirs: string[] = [];
  const gone = (e: any) => e?.code === "ENOENT";
  while (todo.length) {
    const p = todo.pop()!;
    let st;
    try { st = lstatSync(p); } catch (e) { if (gone(e)) continue; return false; }
    if (st.isDirectory() && !st.isSymbolicLink()) {
      dirs.push(p);
      try { for (const n of readdirSync(p)) todo.push(join(p, n)); } catch (e) { if (!gone(e)) return false; }
      continue;
    }
    try { unlinkSync(p); } catch (e: any) {
      if (gone(e)) continue;
      // (Windows: a read-only file; or a directory link whose unlink a runtime refuses: rmdir removes the link itself)
      try { if (e?.code === "EPERM" || e?.code === "EACCES") { if (st.isSymbolicLink()) rmdirSync(p); else { chmodSync(p, 0o666); unlinkSync(p); } } else return false; }
      catch { return false; }
    }
  }
  // (a folder is pushed after the one it is in: the reverse order empties the deepest first)
  for (let i = dirs.length - 1; i >= 0; i--) { try { rmdirSync(dirs[i]!); } catch (e) { if (!gone(e)) return false; } }
  return true;
}

/** The packages an _npx folder holds, as npm records them in its package.json (`_npx.packages`); undefined: unknown. */
function npxPackages(dir: string): string[] | undefined {
  try {
    const f = join(dir, "package.json");
    const st = lstatSync(f);
    if (!st.isFile() || st.size > 256 * 1024) return undefined;
    const v = JSON.parse(readFileSync(f, "utf8"))?._npx?.packages;
    return Array.isArray(v) && v.length > 0 && v.every(isStr) ? v : undefined;
  } catch { return undefined; }
}

/**
 * The tidy op (Stage 7.7b, D406): what servers that are gone left in MCP's folder ~/.cache/piayn/<serverId>/mcp, and
 * nothing outside it. <serverId>, mcp, cwd, cache, cache/npm and its _npx must each be a real folder or not there (a
 * link: unsafe_folder, nothing removed); every path is that folder joined with fixed names or a name checked here (a
 * server id, an npm hash), and removeTree never follows a link below what it removes (a link goes as a link). Another
 * process of the account that turns a checked folder into a link between the check and the removal is not stopped: it
 * has the account's rights anyway.
 * - cwd/<id>: the neutral folder of each id not in `keep` and of no live run (its pidfile's id);
 * - with no live run of a server not kept (else `busy`, every cache left as it is): npm `true` keeps npm's cache, `[]`
 *   removes it whole (the shared store too), a list removes the _npx folders whose recorded packages are none of
 *   them (one with no readable record is kept: npx may be writing it); uv false removes uv's cache and its pythons;
 * - nothing kept at all (no id, no package, no uv, no live run): MCP's whole folder (its npmrc files too; prep makes it
 *   again). The pidfiles (../run) are not MCP's folder.
 * A folder that could not be removed (a file in use) makes it `busy`.
 */
export function mcpTidy(home: string, serverId: string, params: unknown): McpTidyOut {
  const p = checkTidy(params);
  if (!SERVER_ID.test(serverId)) throw new McpOpError("invalid", "invalid serverId");
  const base = join(home, ".cache", "piayn", serverId);
  const dir = join(base, "mcp"), cwdDir = join(dir, "cwd"), cacheDir = join(dir, "cache");
  const npmDir = join(cacheDir, "npm"), npxDir = join(npmDir, "_npx");
  const out: McpTidyOut = { removed: [], npx: 0, caches: [], all: false, busy: false };
  const states = [base, dir, cwdDir, cacheDir, npmDir, npxDir].map(folderState);
  if (states.includes("link")) throw new McpOpError("unsafe_folder", "a folder of MCP's on this host is a link or no folder");
  if (states[0] === "none" || states[1] === "none") return out;
  const rm = (path: string): boolean => {
    if (removeTree(path)) return true;
    out.busy = true;
    return false;
  };
  /** a folder's names (one that cannot be read: none, and busy) */
  const names = (d: string): string[] => { try { return readdirSync(d).sort(); } catch { out.busy = true; return []; } };
  const live = liveRuns(join(base, "run"));
  const keep = new Set(p.keep);
  const other = live.unknown || [...live.ids].some((id) => !keep.has(id));
  if (other) out.busy = true;
  if (states[2] === "ok") {
    for (const name of names(cwdDir)) {
      if (!FOLDER_ID.test(name) || keep.has(name) || live.ids.has(name)) continue;
      if (rm(join(cwdDir, name))) out.removed.push(name);
    }
  }
  if (other) return out;
  if (p.npm !== true && states[4] === "ok") {
    if (p.npm.length === 0) { if (rm(npmDir)) out.caches.push("npm"); }
    else if (states[5] === "ok") {
      const used = new Set(p.npm);
      for (const name of names(npxDir)) {
        if (!NPX_HASH.test(name)) continue;
        const d = join(npxDir, name);
        if (folderState(d) !== "ok") continue;
        const pkgs = npxPackages(d);
        if (!pkgs || pkgs.some((x) => used.has(x))) continue;
        if (rm(d)) out.npx++;
      }
    }
  }
  if (!p.uv) {
    const had = [join(cacheDir, "uv"), join(dir, "python")].filter((x) => folderState(x) !== "none");
    if (had.length && had.every(rm)) out.caches.push("uv");
  }
  if (!keep.size && Array.isArray(p.npm) && !p.npm.length && !p.uv && !live.ids.size && !out.busy) out.all = rm(dir);
  return out;
}

// ---- containers (Stage 7.7d, D407) -----------------------------------------------------------------------------------

/** A docker call's time (this computer's docker calls take as long: src/mcp/install.ts), and a sweep's at most. */
export const DOCKER_CALL_MS = 15_000;
/** (the review) within the client's 90 s: ps, then inspects and removals while there is time for one more of each */
const SWEEP_MS = 45_000, SWEEP_MAX = 256;
/** What `containers` is asked: the pinned docker, the environment its calls get (the server built it), names to keep. */
export type McpContainersIn = { docker: McpPinIn; env: Record<string, string>; keep: string[] };
/** What it did: the containers removed (names, sorted), and how many it found and left (another's, a live run's, kept). */
export type McpContainersOut = { removed: string[]; left: number };

function checkContainers(p: any, serverId: string, flavor: ConfineFlavor): McpContainersIn {
  const bad = () => new McpOpError("invalid", "invalid containers parameters");
  if (!p || typeof p !== "object" || !containerTagOk(serverId) || !pinOk(p.docker, flavor)) throw bad();
  const env = p.env;
  if (!env || typeof env !== "object" || Array.isArray(env) || !Object.entries(env).every(([k, v]) => ENV_NAME.test(k) && isStr(v) && noNul(v))) throw bad();
  if (!Array.isArray(p.keep) || p.keep.length > TIDY_MAX || !p.keep.every((x: unknown) => isStr(x) && x.length <= 256)) throw bad();
  return { docker: { path: p.docker.path, real: p.docker.real, sha256: p.docker.sha256, identity: p.docker.identity }, env: { ...env }, keep: [...p.keep] };
}
/**
 * The containers the live MCP runs of this home name (their pidfiles' `container`: a helper that died left one the next
 * connection's reap removes); `unknown`: a pidfile that could not be read (it may be a live one's).
 */
function liveContainers(runDir: string): { names: Set<string>; unknown: boolean } {
  const names = new Set<string>();
  // (a folder that is there but cannot be read: unknown — a live run's record may be in it)
  const records = runRecords(runDir);
  let unknown = records.unknown;
  for (const p of records.files) {
    try {
      if (!lstatSync(p).isFile() || statSync(p).size > 1024 * 1024) { unknown = true; continue; }
      const r = JSON.parse(readFileSync(p, "utf8"));
      if (r?.mcp === true && isStr(r.container)) names.add(r.container);
    } catch (e: any) { if (e?.code !== "ENOENT") unknown = true; }
  }
  return { names, unknown };
}
type DockerOut = { code: number | null; stdout: string; stderr: string };
/** One docker call: its exit, stdout (up to `cap` characters) and stderr (64 KiB); killed after DOCKER_CALL_MS. */
function dockerCall(file: string, args: string[], o: { cwd: string; env: Record<string, string>; cap: number }): Promise<DockerOut> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    let out = "", err = "", done = false;
    const end = (code: number | null) => { if (!done) { done = true; clearTimeout(t); resolve({ code, stdout: out, stderr: err }); } };
    const t = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} end(null); }, DOCKER_CALL_MS);
    try { child = spawn(file, args, { cwd: o.cwd, env: o.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); } catch (e: any) { err = String(e?.code ?? "spawn failed"); return end(null); }
    child.stdout!.on("data", (c: Buffer) => { if (out.length < o.cap) out += c.toString("utf8").slice(0, o.cap - out.length); });
    child.stderr!.on("data", (c: Buffer) => { if (err.length < 65_536) err += c.toString("utf8").slice(0, 65_536 - err.length); });
    child.on("error", (e: any) => { err ||= String(e?.code ?? "error"); end(null); });
    child.on("close", (code) => end(code));
  });
}
/**
 * The containers op (Stage 7.7d, D407): what runs that are gone left in the host's docker, removed — by the pinned docker
 * only (checked before every call: another file is pin_changed, nothing more run; Windows: an .exe), with the
 * environment the server built (under ownCommandEnv, as a run's). `docker ps -aq --filter label=piayn.mcp=<this home's
 * id>`, then the live runs' containers (their pidfiles, read after it: a run's pidfile is written before its `docker
 * run` starts, so a live run's container that ps saw is in it), then each container's labels, name and id (`docker
 * container inspect`): removed by its full id only when its label is this home's id, its scope label this account's
 * (mcpScope: another account or machine of this home on the same daemon sees other pidfiles), its name this home's form
 * (src/docker-names.ts containerNameRe) and no live run or `keep` has it — another home's, another account's, another
 * program's (no such label or name), a live run's stay, whatever ps listed. A run folder or pidfile that cannot be read:
 * nothing removed. ps failing for its daemon: docker_unavailable {reason: down | denied} (src/docker-names.ts
 * dockerTrouble), any other way: docker_failed.
 */
export async function mcpContainers(home: string, serverId: string, params: unknown, os: OsAdapter, flavor: ConfineFlavor = hostFlavor()): Promise<McpContainersOut> {
  const p = checkContainers(params, serverId, flavor);
  const win = os.name === "windows";
  const pinned = () => { if (checkPins([p.docker]) === "pin_changed") throw new McpOpError("pin_changed", "the docker program is not the one that was approved"); };
  pinned();
  const file = p.docker.real;
  if (win && (!winProgramName(file) || (process.versions.bun !== undefined && !/\.exe$/i.test(file)))) throw new McpOpError("spawn_failed", "docker is not an .exe on this host");
  const scope = mcpScope(home, serverId);
  const cwd = join(home, ".cache", "piayn", serverId);
  const nodeFlags = process.versions.bun === undefined ? process.allowedNodeEnvironmentFlags : undefined;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(ownCommandEnv(p.env, { win, nodeFlags }))) if (typeof v === "string" && k !== RUN_MARK) env[k] = v;
  const call = (args: string[], cap: number) => { pinned(); return dockerCall(file, args, { cwd, env, cap }); };
  const ps = await call(["ps", "-aq", "--filter", `label=${CONTAINER_LABEL}=${serverId}`], 256 * 1024);
  if (ps.code !== 0) {
    const reason = dockerTrouble(`${ps.stderr}\n${ps.stdout}`);
    if (reason) throw new McpOpError("docker_unavailable", `docker cannot reach its daemon (${reason})`, { reason });
    throw new McpOpError("docker_failed", `docker ps failed (${ps.code === null ? "no exit" : `exit ${ps.code}`})`);
  }
  const ids = [...new Set(ps.stdout.split(/\r?\n/).map((x) => x.trim()).filter((x) => /^[0-9a-f]{12,64}$/.test(x)))].slice(0, SWEEP_MAX);
  const live = liveContainers(join(home, ".cache", "piayn", serverId, "run"));
  if (live.unknown) return { removed: [], left: ids.length };
  const re = containerNameRe(serverId), keep = new Set(p.keep);
  const removed: string[] = [];
  let left = 0;
  const until = Date.now() + SWEEP_MS;
  for (const id of ids) {
    if (Date.now() > until) { left++; continue; }
    const r = await call(["container", "inspect", "--format", "{{json .Config.Labels}}|{{.Name}}|{{.Id}}", id], 64 * 1024);
    if (r.code !== 0) continue; // (gone meanwhile)
    // labels | name | id, read from the right (a name or an id holds no "|"; a label's value may)
    const line = r.stdout.trim(), b2 = line.lastIndexOf("|"), b1 = line.lastIndexOf("|", b2 - 1);
    let labels: any;
    try { labels = JSON.parse(line.slice(0, b1)); } catch {}
    const name = line.slice(b1 + 1, b2).replace(/^\//, ""), full = line.slice(b2 + 1);
    const ours = b1 > 0 && !!labels && typeof labels === "object" && labels[CONTAINER_LABEL] === serverId && labels[CONTAINER_SCOPE_LABEL] === scope && re.test(name)
      && /^[0-9a-f]{12,64}$/.test(full) && full.startsWith(id);
    if (!ours || live.names.has(name) || keep.has(name) || Date.now() > until) { left++; continue; }
    // (by its full id: a short one or a name may resolve to another container)
    const rm = await call(["rm", "-f", full], 4096);
    if (rm.code === 0) removed.push(name); else left++;
  }
  return { removed: removed.sort(), left };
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
    // (Stage 7.6h) Windows: a file something runs or loads by its kind (WIN_EXEC; any other file an argument names is
    // data — a database the server writes would change the pin at every start — or a script pinnedOf keeps by name) —
    // posix: x for this account
    let exec = flavor.name === "win32" && WIN_EXEC.test(real);
    if (flavor.name !== "win32") { try { accessSync(real, constants.X_OK); exec = true; } catch {} }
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
    if (win) file = winWhichFile(name, path);
    else if (flavor.path.isAbsolute(name)) file = name;
    else if (!/[\\/]/.test(name)) file = programFile(name, { PATH: path }, { win });
    if (file === undefined) return { name, path: null };
    try {
      const real = realpathSync(file);
      if (!statSync(real).isFile()) return { name, path: null };
      if (!win) accessSync(real, constants.X_OK);
      return { name, path: real };
    } catch { return { name, path: null }; }
  });
}

/** (Stage 7.6h) The extensions cmd.exe tries for a name (PATHEXT's default order, of those a program may be). */
const WIN_EXTS = [".com", ".exe", ".bat", ".cmd"] as const;
/**
 * (Stage 7.6h, the review) A Windows file run or loaded by its kind: programs and batch files, PowerShell's and the
 * Windows Script Host's, libraries and packages a runtime loads (python's .pyz .pyc .pyd, java's .jar, node's .node).
 */
const WIN_EXEC = /\.(?:exe|com|bat|cmd|ps1|psm1|psd1|vbs|vbe|jse|wsf|wsh|msc|dll|cpl|scr|jar|pyz|pyc|pyd|node)$/i;
const regularFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
/**
 * (Stage 7.6h, D401) A name's file on a Windows host as cmd.exe finds it — what the owner means by `npx` there is
 * npx.cmd: in each of PATH's absolute entries (D373: never the folder it runs in; absoluteWin32PathEntries) the name as
 * it is when it ends in .com, .exe, .bat or .cmd; else the name as it is when it has another extension, then with .com,
 * .exe, .bat, .cmd; an absolute name (a drive's, a UNC one) the same way in its own folder; a relative name with a
 * folder or a drive ("C:x"): none. Which of them may run is the caller's (an .exe or .com only: winProgramName; the
 * server resolves npm's npx.cmd).
 */
export function winWhichFile(name: string, path: string, isFile: (p: string) => boolean = regularFile): string | undefined {
  const base = name.slice(Math.max(name.lastIndexOf("\\"), name.lastIndexOf("/")) + 1);
  // (one of the four as it is only: node.exe is never node.exe.com — the review)
  const tries = (n: string) => (/\.(?:com|exe|bat|cmd)$/i.test(base) ? [n] : [...(/\.[^.]+$/.test(base) ? [n] : []), ...WIN_EXTS.map((e) => `${n}${e}`)]);
  if (absoluteWin32Path(name)) return tries(name).find((f) => isFile(f));
  if (!base || base === "." || /[\\/:]/.test(name)) return undefined;
  for (const dir of absoluteWin32PathEntries(path)) {
    const hit = tries(`${/[\\/]$/.test(dir) ? dir : `${dir}\\`}${name}`).find((f) => isFile(f));
    if (hit) return hit;
  }
  return undefined;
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
  if (p.op === "tidy") {
    if (!isStr(p.serverId) || !SERVER_ID.test(p.serverId)) throw new McpOpError("invalid", "invalid serverId");
    return mcpTidy(home, p.serverId, p);
  }
  if (p.op === "containers") {
    if (!isStr(p.serverId) || !SERVER_ID.test(p.serverId)) throw new McpOpError("invalid", "invalid serverId");
    return mcpContainers(home, p.serverId, p, os, flavor);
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
 * adapter's tree (src/ssh/remote-tree.ts). (Stage 7.6h, D401) Windows: the server spawned directly (no cmd or
 * PowerShell; an .exe or .com only: winProgramName; npx.cmd is resolved by the server to the node and npx-cli.js it runs),
 * not detached (no process groups there; a detached console program would get a console of its own), in a job object
 * the helper joined first (src/ssh/remote-winjob.ts: everything it starts is born in it, and ends with it); a host where
 * no job can be made (a Constrained Language Mode, no PowerShell, nesting refused) ends it as the run mode does (D374:
 * the adapter's track, on WIN_TRACK's schedule, and killTree by the PID with its start).
 */
type McpOs = { win: false; tree: TreeOs } | { win: true; job: WinJobOpen };
function mcpOsOf(os: OsAdapter, o: McpRunOptions): McpOs | undefined {
  // (the keeper only for the helper itself: a job's end takes the process that joined it — never a test runner's)
  if (os.name === "windows") return { win: true, job: o.winJob ?? (o.helper ? (x) => openWinJob(x) : async () => noWinJob("in-process")) };
  return os.tree ? { win: false, tree: os.tree } : undefined;
}
/**
 * (Stage 7.6h) A Windows server's tracker without a job: every second for 10 s (what a server starts, it mostly starts
 * then), then every 15 s (each look is a PowerShell of a few hundred ms: a server lives for hours).
 */
const WIN_TRACK: TrackEvery = { first: 1000, firstFor: 10_000, every: 15_000 };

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
  /** (Stage 7.6h) a Windows host's job object (tests: a fake; default the keeper, src/ssh/remote-winjob.ts) */
  winJob?: WinJobOpen;
};
/** The stdin a server that writes nothing through may hold for STDIN_STALL_MS (over stdinHeld), and at most at all (4x). */
const STDIN_STALL_MS = 10_000;

/** Runs one server (the checked params) and reports it over io; resolves when the `x` frame is written. */
export async function runMcp(p: McpSpawnIn, io: RunIo, os: OsAdapter, home: string, o: McpRunOptions = {}): Promise<void> {
  const refuse = (code: HelperErrorCode, message: string, params?: Record<string, unknown>) => io.finish(SSH_FRAME.ready, json({ ok: false, error: { code, message, ...(params ? { params } : {}) } }));
  const mos = mcpOsOf(os, o);
  if (!mos) return refuse("remote_unsupported", "an MCP server cannot run on this host's platform", { os: os.name });
  const flavor = o.flavor ?? hostFlavor();
  // (Stage 7.7d, the review) a docker run's container carries this account's scope (its pidfiles: what a sweep here sees)
  if (p.container !== undefined) {
    let scope = "";
    try { scope = mcpScope(home, p.serverId); } catch (e: any) { if (e instanceof McpOpError) return refuse(e.code, e.message); throw e; }
    if (!containerTail(p.argv, p.container, p.serverId, scope)) return refuse("invalid", "invalid container");
  }

  // the pidfile before anything (pid null: a helper that dies now leaves the nonce to the reaper's sweep); (Stage 7.7b,
  // D406) with the server's id, before its folder is made: tidy keeps what a live run uses
  // (Stage 11.6s, D581) the host entry's folder (src/ssh/remote-run.ts)
  const pidDir = join(home, ".cache", "piayn", p.serverId, "run", p.host);
  const pidFile = join(pidDir, `${p.nonce}.json`), pidTmp = join(pidDir, `.${p.nonce}.tmp`);
  const boot = mos.win ? null : mos.tree.bootId?.() ?? null;
  const runId = p.id ?? (p.cwd.kind === "neutral" ? p.cwd.id : undefined);
  // (Stage 7.7d, D407) a docker run's container, named in the record before it can exist: a sweep never takes a live one
  const box = p.container;
  const record = (r: Record<string, unknown>) => {
    try { writeFileSync(pidTmp, json({ ...r, mcp: true, boot, ...(runId ? { id: runId } : {}), ...(box ? { container: box } : {}) }), { mode: 0o600 }); renameSync(pidTmp, pidFile); } catch { /* no record: the watchdog still ends it */ }
  };
  try { mkdirSync(pidDir, { recursive: true, mode: 0o700 }); } catch {}
  record({ pid: null, pgid: null, start: null, desc: [] });
  const dropRecord = () => { for (const f of [pidFile, pidTmp]) { try { rmSync(f, { force: true }); } catch {} } };
  /** a refusal before the spawn: no run, no record */
  const refuseEarly = (code: HelperErrorCode, message: string) => { dropRecord(); return refuse(code, message); };
  // (Stage 7.7d, the review) a container no record names would be a sweep's: none is started without its record
  if (box) {
    let named = false;
    try { named = JSON.parse(readFileSync(pidFile, "utf8"))?.container === box; } catch {}
    if (!named) return refuseEarly("spawn_failed", "the run's record could not be written");
  }

  let cwd: string;
  try {
    // (Stage 10.4u, SR4 S2) with an empty node_modules of its own: npm's local prefix (whose .npmrc it reads) stops there,
    // never climbing to ~ (this computer's src/mcp/host.ts neutralCwd)
    if (p.cwd.kind === "neutral") cwd = dirname(ownDirs(home, p.serverId, [["mcp", "cwd", p.cwd.id, "node_modules"]])[0]!);
    else {
      const state = rootState(p.cwd.root, flavor);
      if (state !== "ok") return refuseEarly(state, `the project folder is ${state === "project_missing" ? "gone" : "not the one that was added"}`);
      cwd = p.cwd.root;
    }
  } catch (e: any) {
    if (e instanceof McpOpError) return refuseEarly(e.code, e.message);
    dropRecord();
    throw e;
  }
  // (Stage 7.7d, the review) a project server's `${project}` in a run elsewhere: its folder still the one added
  if (p.root !== undefined && p.cwd.kind !== "project") {
    const state = rootState(p.root, flavor);
    if (state !== "ok") return refuseEarly(state, `the project folder is ${state === "project_missing" ? "gone" : "not the one that was added"}`);
  }
  // piayn's own command (D380-D390, as the run mode without `user`); the nonce first in the block (the Linux sweep reads
  // the first 256 KiB of an environment) and never overridden
  const nodeFlags = process.versions.bun === undefined ? process.allowedNodeEnvironmentFlags : undefined;
  const env: Record<string, string> = { [RUN_MARK]: p.nonce };
  for (const [k, v] of Object.entries(ownCommandEnv(p.env, { win: mos.win, nodeFlags }))) if (typeof v === "string" && k !== RUN_MARK) env[k] = v;
  /**
   * The file to start and the pin's answer, or a refusal: the pin checked; what runs is the pinned program itself, the
   * pin's first file (its checked realpath: a link turned since, or a program found earlier in PATH, is not); (Stage
   * 7.6h) on Windows an .exe or .com only (a .bat or .cmd goes to cmd.exe, which reads its line by other rules; a name
   * without an extension libuv extends: winProgramName). Windows asks it again right before the spawn: its job is made
   * in between, which takes a PowerShell's start.
   */
  const pick = (): { file: string; moved: { path: string; identity: string }[] } | { code: HelperErrorCode; message: string } => {
    const pinned = checkPins(p.pin);
    if (pinned === "pin_changed") return { code: "pin_changed", message: "a program file is not the one that was approved" };
    let file = programFile(p.argv[0]!, env, { win: mos.win });
    if (file === undefined) return { code: "command_not_found", message: `not found: ${p.argv[0]!.slice(0, 200)}` };
    if (p.pin.length) {
      let real = "";
      try { real = realpathSync(file); } catch {}
      if (real !== p.pin[0]!.real) return { code: "pin_changed", message: "the program that would run is not an approved file" };
      file = real;
    }
    // (a helper run by bun: an .exe only — bun 1.1-1.2 looks the file up again by its own rules, which may add an
    // extension to a .com; never to an .exe)
    if (mos.win && (!winProgramName(file) || (process.versions.bun !== undefined && !/\.exe$/i.test(file)))) {
      return { code: "spawn_failed", message: `${p.argv[0]!.slice(0, 200)} is not an .exe or .com: a Windows host starts no other file (a .bat or .cmd would go to cmd)` };
    }
    return { file, moved: pinned.moved };
  };
  let picked = pick();
  if ("code" in picked) return refuseEarly(picked.code, picked.message);

  // (Stage 7.6h) Windows: the job before the spawn — the helper is in it then, and the server is born in it
  let job: WinJob | undefined, keeper: WinJob | undefined;
  if (mos.win) {
    keeper = await mos.job({ helperPid: process.pid });
    job = keeper.job ? keeper : undefined;
  }
  /**
   * (the helper's own exit ends the keeper, after its last frame: a close now would end the job — the helper too; at the
   * exit, whatever made it — the `x` frame written, a protocol fault, the channel's stdout gone — the keeper is killed
   * (drop, the last exit listener: after onExit's below): its job handle closes, and what is still in the job ends with
   * this process)
   */
  const closeJob = () => { if (!o.helper) job?.close(); };
  if (keeper && !keeper.job) keeper.close();
  if (mos.win) {
    // (the file again, right before the spawn: the job took a while)
    picked = pick();
    if ("code" in picked) { dropRecord(); closeJob(); if (o.helper && keeper) { const k = keeper; process.once("exit", () => k.drop()); } return refuse(picked.code, picked.message); }
  }
  const file = picked.file;
  /**
   * (Stage 7.7d, D407) The container this run named: `docker rm -f <it>` by the program that ran it (the pinned docker)
   * with the run's environment — once, at most DOCKER_CALL_MS, waited for (the helper's exit too: a container outlives
   * the CLI that was killed). posix after everything the run started was ended (the CLI can no longer make it), Windows
   * before the job's end (no process may start in the job after it) or, without a job, after the kill. Its record goes
   * only after it. A container the CLI made just as it was killed on Windows, or one a helper that died left, is the
   * next sweep's (mcpContainers).
   */
  let boxDone = false;
  const rmBox = () => {
    if (!box || boxDone) return;
    boxDone = true;
    // ((the review) not by a docker file that changed meanwhile: the container is the next sweep's then; and without the
    // run's mark, so no nonce sweep takes the rm halfway)
    if (checkPins(p.pin) === "pin_changed") return;
    const rmEnv: Record<string, string> = { ...env };
    delete rmEnv[RUN_MARK];
    try { spawnSync(file, ["rm", "-f", box], { cwd, env: rmEnv, timeout: DOCKER_CALL_MS, killSignal: "SIGKILL", stdio: "ignore", windowsHide: true }); } catch {}
  };

  let child: ChildProcess;
  const notStarted = (e: any) => {
    dropRecord();
    closeJob();
    if (o.helper && keeper) { const k = keeper; process.once("exit", () => k.drop()); }
    if (e?.code === "ENOENT") return refuse("command_not_found", `not found: ${p.argv[0]!.slice(0, 200)}`);
    return refuse("spawn_failed", `cannot start ${p.argv[0]!.slice(0, 200)}: ${typeof e?.code === "string" ? e.code : "error"}`);
  };
  try {
    // detached (posix): its own process group (and session); argv0: the name it was given, as its argv[0]
    child = spawn(file, p.argv.slice(1), { argv0: p.argv[0], cwd, env, detached: !mos.win, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) { return notStarted(e); }
  if (child.pid === undefined) {
    const e = await new Promise<any>((r) => { child.once("error", r); child.once("spawn", () => r(undefined)); });
    if (e !== undefined) return notStarted(e);
  }
  const pid = child.pid!;
  let exited = false, ending = false, cleaned = false;
  // (listened for now: the Windows start time below is awaited, and the server may end meanwhile)
  const exitP = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.on("exit", (c, s) => { exited = true; resolve({ code: c, signal: s }); });
    child.on("error", () => {});
  });
  let start = job ? await job.start(pid) : os.startTime(pid);
  // (a server that ended meanwhile: node let its handle go, its PID may be another process's — whose start the keeper may
  // have read: none recorded, so no reaper kills by it)
  if (job && exited) start = undefined;
  const rec = (desc: ReadonlyMap<number, string>) => record({ pid, pgid: pid, start: start ?? null, desc: [...desc], ...(mos.win ? { job: !!job } : {}) });
  rec(new Map());
  io.send(SSH_FRAME.ready, json({ ok: true, value: { moved: picked.moved } }));

  const tracking: TreeTracking | undefined = mos.win || start === undefined ? undefined
    : trackTree(mos.tree, { pid, start }, { ...SSH_MCP_LIMITS.track, ...(o.track ?? {}), max: SSH_MCP_LIMITS.track.max, onChange: rec });
  // (Stage 7.6h) Windows without a job: the run mode's tracker (D374), on its own schedule
  const winTracked: Tracking | undefined = mos.win && !job ? os.track(pid, () => start, WIN_TRACK) : undefined;
  /**
   * Everything it started: posix the group (while it is the server's), the tree, what was seen, what carries the nonce;
   * Windows the job's processes but the helper, then the server by node's own handle if it is still there (the job's
   * end answered nothing, or missed it: no new process is needed — none may start in the job by then; the rest ends with
   * the keeper at the helper's exit); no job: the run mode's kill by the PID with its start, and what the tracker saw.
   */
  const endAll = (): void | Promise<void> => {
    try {
      if (!mos.win) {
        try {
          endTree(mos.tree, {
            pgid: pid, ...(start !== undefined ? (exited ? { groupStart: start } : { leader: { pid, start } }) : {}), ...(tracking ? { seen: tracking.seen } : {}), nonce: p.nonce,
          });
        } finally { rmBox(); }
      } else if (!job) { try { os.killTree(pid, { exited, ...(start !== undefined ? { start } : {}), ...(winTracked ? { tracked: winTracked } : {}) }); } finally { rmBox(); } }
      else { rmBox(); return job.end().then(() => { if (!exited) { try { child.kill("SIGKILL"); } catch {} } }); }
    } catch { /* (a look that failed: the watchdog, the job's close or the reaper next) */ }
  };
  /** Ends the server and everything it started; once while it runs. */
  const kill = () => { if (!ending && !exited) { ending = true; void endAll(); } };
  // (the helper's exit: posix ends what is left now; Windows with a job, its keeper's end does, when this process is gone)
  // ((Stage 7.7d) with a job: its container first, before the keeper's drop ends the job)
  const onExit = () => { if (!cleaned) { if (!job) { if (!exited) kill(); else void endAll(); } else rmBox(); dropRecord(); } };
  const onSignal = () => kill();
  const SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
  if (o.helper) { process.on("exit", onExit); for (const s of SIGNALS) process.on(s, onSignal); }
  if (o.helper && keeper) { const k = keeper; process.once("exit", () => k.drop()); }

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
        // posix: SIGTERM to its group; Windows has no polite signal for a program without a console of its own: with a
        // job the server itself ended (TerminateProcess, node's SIGTERM there), the rest of the job at its exit or
        // termMs later; without one everything at once (the run mode's kill walks below it while its handle is held:
        // after its exit, only what the tracker saw is known)
        if (mos.win && !job) return kill();
        if (mos.win) { try { child.kill("SIGTERM"); } catch {} } else { try { process.kill(-pid, "SIGTERM"); } catch {} }
        term = setTimeout(kill, p.termMs);
      } else kill();
    } else if (type !== SSH_FRAME.heartbeat) kill(); // a second params frame: a confused peer
  }, kill); // the channel's stdin ended: the server is gone

  // ---- the end ---------------------------------------------------------------------------------------------------
  const { code, signal } = await exitP;
  const grace = (ms: number) => new Promise<void>((r) => {
    if (ended >= 2) return r();
    const t = setTimeout(r, ms);
    onEnded = () => { clearTimeout(t); r(); };
  });
  await grace(SSH_LIMITS.exitGraceMs);
  // whatever it left: its group (its members keep the group's id), what the tracker saw, what carries the nonce;
  // (Windows) the job's processes
  await endAll();
  await grace(SSH_LIMITS.exitGraceMs);
  child.stdout?.destroy(); child.stderr?.destroy();
  clearTimeout(idle); clearTimeout(term); clearTimeout(told);
  tracking?.stop();
  winTracked?.stop();
  cleaned = true;
  if (o.helper) { process.off("exit", onExit); for (const s of SIGNALS) process.off(s, onSignal); }
  sendGate(gate.flush());
  dropRecord();
  closeJob();
  // (Windows: a server this helper ended reads as killed, as on posix — TerminateProcess leaves an exit code, no signal)
  io.finish(SSH_FRAME.exit, json(mos.win && ending ? { code: null, signal: "SIGKILL" } : { code, signal }));
}
