// The SSH remote helper (Stage 3.9d, D163; the wiki's SSH remote projects design §6): the one program piayn runs on a
// remote host, bundled by the server (src/ssh/helper-client.ts buildRemoteHelper: Bun.build target node, ESM, one
// file named by its content hash) and run by node >= 20 or bun >= 1.2 as `<runtime> .cache/piayn/helper/<sha12>.mjs
// <mode>` from the account's home (bun with the argument that loads none of the .env files there, Stage 7.3e, D383).
// The mode is argv[2] (SSH_HELPER_MODES); every input after it comes on stdin, so the remote command string holds
// nothing but the fixed template's hex token, mode name, checked runtime path and that fixed argument (§6.2).
// Every mode first writes the sync line `piayn-sync <nonce>` (the nonce comes in its first input): the client drops
// what the login shell printed before it.
// - fs: the file helper (src/ssh/remote-fs.ts), JSON lines; its worktreeAdd (src/ssh/remote-worktree.ts, Stage 6.8d) runs
//   git steps as the run mode runs a command.
// - run: one command (src/ssh/remote-run.ts), binary frames.
// - browse: the folder picker on this host (src/fs-browse.ts, "~" the account's home), an `r` frame with the answer;
//   its op authorize adds a public key to the account's authorized_keys (src/ssh/remote-keys.ts, 3.9d2).
// - env: the login environment (§6.8) — the login shell re-runs this helper as env-dump, which prints the sync line and
//   process.env as JSON; only what follows that line is read (a profile's output before it is ignored).
// - reap: kills the command groups of pidfiles whose helper died (§6.6); with a prefix (Stage 6.9a, D368) only those whose
//   nonce starts with it (the steps of one worktree make, its claim's: their helper died while the others still run).
// - hash: the bundle's own sha256 (the install check); its file touched (in use: Stage 11.4q, src/lsp/remote.ts tidyScript).
// - mcp (Stage 7.6c, D394): an MCP stdio server on the host for its whole life, binary frames, or one of its ops (which,
//   pin, resolve, prep) answered in an `r` frame (src/ssh/remote-mcp.ts); (Stage 7.6e, D398) op reach: one connection to
//   an HTTP MCP server's checked address from this host (src/ssh/remote-reach.ts); (Stage 7.6i, D405) op relay: that
//   server's connections carried over the channel when the host's sshd refuses forwardings (src/ssh/remote-relay.ts);
//   (Stage 7.7b, D406) op tidy; (Stage 7.7d, D407) op containers: what docker MCP runs that are gone left in the
//   host's docker (this home's label and name only), and a docker run's container removed at its run's end.
// - bg (Stage 12.3m, D629): a session's background task (src/ssh/remote-bg.ts): op start (its keeper started as
//   `bg keep <serverId> <host> <task>`, detached), watch (its output followed over the channel), stop, sweep.
// It runs with the remote account's full rights: what it is sent is checked here too (paths confined to the project
// root, argv as run() checks it), and what it answers is checked again by the server, which trusts none of it.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmdirSync, rmSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { spawn } from "node:child_process";
import { noEnvFileArgs } from "../bun-env.ts";
import { utf8Locale } from "../platform/index.ts";
import { browseDirs, makeDir, normalizeInputPath, ProjectError } from "../fs-browse.ts";
import { encodeFrame, FrameDecoder, frameJson, NONCE, SyncStripper, syncLine, TO_HELPER } from "./frames.ts";
import { fsMode, type FsTools } from "./remote-fs.ts";
import { authorizeKey, KeyError } from "./remote-keys.ts";
import { hostAdapter, type OsAdapter } from "./remote-os.ts";
import { checkMcpSpawn, McpOpError, mcpOp, runMcp } from "./remote-mcp.ts";
import { checkHostTarget, reachTarget } from "./remote-reach.ts";
import { relayMode } from "./remote-relay.ts";
import { BgOpError, bgKeep, bgStart, bgStop, bgSweep, bgWatch, checkBgStart } from "./remote-bg.ts";
import { checkRunParams, runCommand, SERVER_ID, type RunIo } from "./remote-run.ts";
import { endTree } from "./remote-tree.ts";
import { endSteps, stopSteps, worktreeMethods } from "./remote-worktree.ts";
import { SSH_FRAME, SSH_HELPER_MODES, SSH_HOST_ID, SSH_LIMITS, SSH_RUNTIME_POSIX } from "./types.ts";
import type { HelperErrorCode } from "./helper-codes.ts";

declare const PIAYN_TEST_BUILD: boolean;
const testBuild = typeof PIAYN_TEST_BUILD !== "undefined" && PIAYN_TEST_BUILD;

const home = () => process.env.HOME || homedir();

// ---- frame I/O ------------------------------------------------------------------------------------------------------

/** The frame modes' stdin and stdout: the params frame first, then the rest to whoever subscribes. */
function frameIo(): { params: Promise<any>; io: RunIo } {
  const dec = new FrameDecoder(TO_HELPER);
  let resolveParams!: (v: any) => void;
  const params = new Promise<any>((r) => { resolveParams = r; });
  let got = false;
  let sub: ((type: string, payload: Uint8Array) => void) | undefined;
  let onEnd: (() => void) | undefined;
  const early: { type: string; payload: Uint8Array }[] = [];
  let endedEarly = false;
  process.stdin.on("data", (chunk: Uint8Array) => {
    let frames;
    try { frames = dec.push(chunk); } catch { process.exit(3); } // a protocol violation: the server kills the channel too
    for (const f of frames) {
      if (!got) {
        if (f.type !== SSH_FRAME.params) process.exit(3);
        got = true;
        try { resolveParams(frameJson(f)); } catch { process.exit(3); }
        continue;
      }
      if (sub) sub(f.type, f.payload); else early.push(f);
    }
  });
  process.stdin.on("end", () => { if (!got) process.exit(2); if (onEnd) onEnd(); else endedEarly = true; });
  // the channel is gone (the run mode's command and the mcp mode's server end with this exit: their exit hooks, Stage
  // 10.6ag — a killed client closes both ends at once and this may come before stdin's end)
  process.stdout.on("error", () => process.exit(4));
  const io: RunIo = {
    send: (type, payload) => process.stdout.write(encodeFrame(type, payload)),
    drain: (cb) => process.stdout.once("drain", cb),
    finish: (type, payload) => {
      const t = setTimeout(() => process.exit(0), 2000); // a stdout that never drains must not keep the helper
      process.stdout.write(encodeFrame(type, payload), () => { clearTimeout(t); process.exit(0); });
    },
    frames: (f, end) => {
      sub = f;
      onEnd = end;
      for (const x of early.splice(0)) f(x.type, x.payload);
      if (endedEarly) end();
    },
  };
  return { params, io };
}

/** The params frame of a frame mode with its nonce checked; the sync line written. */
async function boot(): Promise<{ p: any; io: RunIo }> {
  const { params, io } = frameIo();
  const p = await params;
  if (!p || typeof p.nonce !== "string" || !NONCE.test(p.nonce)) process.exit(2);
  process.stdout.write(syncLine(p.nonce));
  return { p, io };
}

const answer = (io: RunIo, v: unknown) => io.finish(SSH_FRAME.ready, JSON.stringify({ ok: true, value: v }));
const refuse = (io: RunIo, code: HelperErrorCode, message: string, extra: Record<string, unknown> = {}) =>
  io.finish(SSH_FRAME.ready, JSON.stringify({ ok: false, error: { code, message, ...extra } }));

// ---- modes ----------------------------------------------------------------------------------------------------------

async function run(os: OsAdapter) {
  const { p, io } = await boot();
  const v = checkRunParams(p);
  if (!v.ok) return refuse(io, "invalid", v.message);
  await runCommand(v.value, io, os, home(), { helper: true, idleMs: testBuild && Number.isFinite(p.__idleMs) ? Number(p.__idleMs) : undefined });
}

/**
 * (Stage 7.6c, D394) The mcp mode: a spawn runs the server (the test build takes __idleMs, __trackMs, __stdinHeld and
 * __stdinStallMs);
 * any other op answers once.
 */
async function mcp(os: OsAdapter) {
  const { p, io } = await boot();
  if (p?.op === "spawn") {
    const v = checkMcpSpawn(p);
    if (!v.ok) return refuse(io, "invalid", v.message);
    const hook = (k: string) => (testBuild && Number.isFinite(p[k]) ? Number(p[k]) : undefined);
    const track = hook("__trackMs");
    return runMcp(v.value, io, os, home(), {
      helper: true, idleMs: hook("__idleMs"), stdinHeld: hook("__stdinHeld"), stdinStallMs: hook("__stdinStallMs"),
      ...(track !== undefined ? { track: { first: track, every: track, firstFor: 0 } } : {}),
    });
  }
  // (Stage 7.6e) reach: one connection to the target, this host's addresses; (Stage 7.6i) relay: until the channel ends
  if (p?.op === "reach" || p?.op === "relay") {
    const v = checkHostTarget(p);
    if (!v.ok) return refuse(io, "invalid", v.message);
    if (p.op === "reach") return answer(io, await reachTarget(v.value));
    return relayMode(v.value, io, { ...(testBuild && Number.isFinite(p.__idleMs) ? { idleMs: Number(p.__idleMs) } : {}), exit: (c) => process.exit(c) });
  }
  try { return answer(io, await mcpOp(p, os, home())); } catch (e: any) {
    if (e instanceof McpOpError) return refuse(io, e.code, e.message, e.params ? { params: e.params } : {});
    return refuse(io, "unknown", String(e?.message ?? e));
  }
}

/** (Stage 12.3m, D629) The bg mode: a background task's start, watch, stop, sweep (src/ssh/remote-bg.ts; the test build takes __tickMs). */
async function bg(os: OsAdapter) {
  const { p, io } = await boot();
  try {
    if (p?.op === "start") return answer(io, await bgStart(checkBgStart(p), os, home()));
    if (p?.op === "stop") return answer(io, await bgStop(p, os, home()));
    if (p?.op === "sweep") return answer(io, bgSweep(p, os, home()));
    if (p?.op === "watch") return await bgWatch(p, io, home(), { ...(testBuild && Number.isFinite(p.__tickMs) ? { tickMs: Number(p.__tickMs) } : {}) });
    return refuse(io, "invalid", "unknown bg op");
  } catch (e: any) {
    if (e instanceof BgOpError) return refuse(io, e.code, e.message);
    return refuse(io, "unknown", String(e?.message ?? e));
  }
}

async function browse() {
  const { p, io } = await boot();
  const o = { home: home() };
  try {
    if (p.op === "authorize") return answer(io, { result: authorizeKey(home(), p.line, hostAdapter()) });
    if (p.op === "list") return answer(io, browseDirs(p.path ?? undefined, p.hidden === true, new Map(), o));
    if (p.op === "mkdir") return answer(io, makeDir(p.path, new Map(), o));
    if (p.op === "normalize") return answer(io, { path: normalizeInputPath(p.path, o) });
    return refuse(io, "invalid", "unknown browse op");
  } catch (e: any) {
    if (e instanceof KeyError) return refuse(io, e.code, e.message);
    if (e instanceof ProjectError) return refuse(io, e.code as HelperErrorCode, e.message, { status: e.status, ...(e.params ? { params: e.params } : {}) });
    return refuse(io, "unknown", String(e?.message ?? e));
  }
}

/** What the login environment loses and gets (§6.8): no SSH_* or shell state, a dumb terminal, no pager, a UTF-8 locale. */
export function cleanEnv(env: Record<string, unknown>): Record<string, string> {
  const DROP = new Set(["PWD", "OLDPWD", "SHLVL", "_", "PS1", "PROMPT_COMMAND"]);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || v.includes("\0")) continue; // BASH_FUNC_x%%, odd names
    if (k.startsWith("SSH_") || DROP.has(k)) continue;
    out[k] = v;
  }
  out.TERM = "dumb"; out.PAGER = "cat"; out.GIT_PAGER = "cat";
  if (!out.LANG) out.LANG = utf8Locale(); // (this host's OS: macOS has no C.UTF-8, Stage 11.6e, D579)
  return out;
}

/**
 * The login shell's line that runs this helper again as env-dump: the runtime (`bun`: its version; undefined: node) with
 * the argument that loads no .env (Stage 7.3e, D383, src/bun-env.ts noEnvFileArgs: the shell runs it in the account's
 * home, whose .env bun would put into the dump, the login environment), the bundle, the mode, the nonce.
 */
export function envDumpLine(rt: string, me: string, nonce: string, bun: string | undefined): string {
  return ["exec", `'${rt}'`, ...noEnvFileArgs(bun === undefined ? "node" : "bun", bun ?? "", "posix"), `'${me}'`, "env-dump", nonce].join(" ");
}
/** The env-dump line's two paths (single-quoted there, posix and fish alike): plain characters only (D525: "@" too). */
export const envDumpPathsOk = (rt: string, me: string): boolean => SSH_RUNTIME_POSIX.test(rt) && /^\/[A-Za-z0-9/._+@-]{1,1024}$/.test(me);
/** The posix login shell's environment: `$SHELL -lc 'exec <runtime> [<no .env>] <this bundle> env-dump <nonce>'`. */
function loginEnv(nonce: string): Promise<Record<string, unknown> | undefined> {
  const shell = process.env.SHELL;
  const rt = process.execPath, me = process.argv[1] ?? "";
  // the shell parses this one string: only plain characters, single-quoted (posix and fish quote alike)
  if (!shell || !isAbsolute(shell) || !envDumpPathsOk(rt, me)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let child;
    try { child = spawn(shell, ["-lc", envDumpLine(rt, me, nonce, (process.versions as any).bun)], { cwd: home(), stdio: ["ignore", "pipe", "ignore"], detached: true }); }
    catch { return resolve(undefined); }
    const strip = new SyncStripper(nonce, SSH_LIMITS.envBytes);
    const parts: Uint8Array[] = [];
    let size = 0, finished = false;
    const end = (v: Record<string, unknown> | undefined) => {
      if (finished) return;
      finished = true;
      clearTimeout(t);
      try { process.kill(-child.pid!, "SIGKILL"); } catch {}
      resolve(v);
    };
    const t = setTimeout(() => end(undefined), SSH_LIMITS.envMs);
    child.on("error", () => end(undefined));
    child.stdout!.on("data", (chunk: Uint8Array) => {
      let rest: Uint8Array | undefined;
      try { rest = strip.push(chunk); } catch { return end(undefined); }
      if (!rest) return;
      parts.push(rest);
      size += rest.length;
      if (size > SSH_LIMITS.envBytes) end(undefined);
    });
    child.stdout!.on("end", () => {
      if (!strip.synced) return end(undefined);
      try {
        const v = JSON.parse(Buffer.concat(parts).toString("utf8"));
        end(v && typeof v === "object" && !Array.isArray(v) ? v : undefined);
      } catch { end(undefined); }
    });
  });
}

async function env(os: OsAdapter) {
  const { p, io } = await boot();
  const login = os.envSource === "login" ? await loginEnv(p.nonce) : undefined;
  if (login) return answer(io, { env: cleanEnv(login), source: "login" });
  // the login shell could not be read (or Windows: sshd gives the user's environment): the helper's own
  const own = cleanEnv(process.env);
  return answer(io, { env: os.envSource === "login" ? { HOME: own.HOME ?? home(), PATH: own.PATH ?? "/usr/bin:/bin", LANG: own.LANG! } : own, source: os.envSource === "login" ? "fallback" : "process" });
}

function envDump() {
  const nonce = process.argv[3] ?? "";
  if (!NONCE.test(nonce)) process.exit(2);
  process.stdout.write(`${syncLine(nonce)}${JSON.stringify(process.env)}\n`, () => process.exit(0));
}

/**
 * pidfiles of runs whose helper is gone: the group is killed when its leader is the recorded process (same start).
 * `prefix` (Stage 6.9a): only the pidfiles whose nonce starts with it. (Stage 7.6c, D394) An MCP server's ({mcp: true}):
 * everything it started too (src/ssh/remote-tree.ts endTree: its group while the leader is itself, what the tracker saw
 * and recorded in `desc` that is still itself, and what carries its nonce) — counted when anything of it was there;
 * one of another boot (its start times count from that boot: they may name other processes now) only removed; one the
 * process table could not be read for kept for the next reap. (Stage 7.6h, D401) A Windows host's ({mcp: true, job}):
 * its job ended with its helper (the keeper's job handle closed: src/ssh/remote-winjob.ts); what a server without a job
 * left goes as a run's (killTree by its PID with its start, D374).
 */
export function reapDir(dir: string, os: OsAdapter, prefix = ""): { killed: number; removed: number } {
  let killed = 0, removed = 0;
  let names: string[];
  try { names = readdirSync(dir); } catch { return { killed, removed }; }
  for (const name of names) {
    if (!/^[0-9a-f]{16,64}\.json$/.test(name) || !name.startsWith(prefix)) continue;
    const file = join(dir, name);
    try {
      const r = JSON.parse(readFileSync(file, "utf8"));
      const pid = Number(r?.pid);
      const own = Number.isInteger(pid) && pid > 1 && r.pgid === pid && typeof r.start === "string" && os.startTime(pid) === r.start && os.groupOf(pid) === pid;
      if (r?.mcp === true && os.tree) {
        const boot = os.tree.bootId?.();
        if (typeof r.boot !== "string" || boot === undefined || r.boot === boot) {
          const seen = new Map<number, string>();
          for (const d of Array.isArray(r.desc) ? r.desc.slice(0, 4096) : []) {
            if (Array.isArray(d) && Number.isInteger(d[0]) && d[0] > 1 && typeof d[1] === "string" && d[1].length <= 128) seen.set(d[0], d[1]);
          }
          const end = endTree(os.tree, { ...(own ? { pgid: pid, leader: { pid, start: r.start } } : {}), seen, nonce: name.slice(0, -5) });
          if (own || end.killed > 0) killed++;
          if (!end.looked) continue; // (kept: the next reap looks again)
        }
      } else if (own) {
        os.killTree(pid, { start: r.start }); // (Stage 6.9s: Windows kills it by its PID only while the list shows that start)
        killed++;
      }
    } catch { /* unreadable: removed */ }
    rmSync(file, { force: true });
    removed++;
  }
  return { killed, removed };
}

async function reap(os: OsAdapter) {
  const { p, io } = await boot();
  if (typeof p.serverId !== "string" || !SERVER_ID.test(p.serverId)) return refuse(io, "invalid", "invalid serverId");
  // (Stage 6.9a) one worktree make's steps: its claim (32 hex), the start of their nonces
  if (p.prefix !== undefined && (typeof p.prefix !== "string" || !/^[0-9a-f]{32}$/.test(p.prefix))) return refuse(io, "invalid", "invalid prefix");
  // (Stage 11.6s, D581) this host entry's folder: another entry that reaches this home runs its own now. And the
  // server's folder itself, where a piayn before 11.6s recorded every entry's runs: that server is gone
  if (typeof p.host !== "string" || !SSH_HOST_ID.test(p.host)) return refuse(io, "invalid", "invalid host");
  const runs = join(home(), ".cache", "piayn", p.serverId, "run");
  // (Stage 11.8d) `drop`: the entry is being removed — its folder goes too once nothing in it is left (a record kept
  // because its process could not be judged keeps it)
  if (p.drop !== undefined && (p.drop !== true || p.prefix !== undefined)) return refuse(io, "invalid", "invalid drop");
  const own = reapDir(join(runs, p.host), os, p.prefix ?? ""), old = reapDir(runs, os, p.prefix ?? "");
  if (p.drop) try { rmdirSync(join(runs, p.host)); } catch { /* not there, or not empty */ }
  answer(io, { killed: own.killed + old.killed, removed: own.removed + old.removed });
}

async function hash() {
  const { io } = await boot();
  let sha256 = "";
  try { sha256 = createHash("sha256").update(readFileSync(process.argv[1] ?? "")).digest("hex"); } catch {}
  // (Stage 11.4q, AU3 #12) the bundle marked in use (asked at every connection): a newer one's install keeps it
  try { const now = new Date(); utimesSync(process.argv[1] ?? "", now, now); } catch {}
  answer(io, { sha256, runtime: process.execPath, version: process.version, bun: (process.versions as any).bun ?? null });
}

// ---- entry ----------------------------------------------------------------------------------------------------------

/** The helper process: the mode of argv[2] (the bundle's entry, src/ssh/remote-main.ts, calls it). */
export async function main() {
  const mode = process.argv[2];
  if (!(SSH_HELPER_MODES as readonly (string | undefined)[]).includes(mode)) process.exit(64);
  if (mode === "env-dump") return envDump();
  if (mode === "fs") {
    // (Stage 6.8d) the worktree's git steps run in this process: when it ends (stdin, idle, SIGTERM) they are killed and
    // a worktree made but not answered is removed (endSteps); any other exit kills them; a SIGKILL leaves their
    // pidfiles to the reaper
    process.on("exit", stopSteps);
    let os: OsAdapter | undefined;
    return fsMode((t: FsTools) => worktreeMethods(t, { os: () => (os ??= hostAdapter()), home }), () => endSteps(SSH_LIMITS.worktree.endMs));
  }
  if (mode === "browse") return browse();
  if (mode === "hash") return hash();
  const os = hostAdapter();
  if (mode === "run") return run(os);
  if (mode === "env") return env(os);
  if (mode === "reap") return reap(os);
  if (mode === "mcp") return mcp(os);
  // (Stage 12.3m) the keeper of a background task: its arguments only, no channel (no sync line, no frames)
  if (mode === "bg") return process.argv[3] === "keep" ? bgKeep(process.argv.slice(4), os, home()) : bg(os);
}
