// Tool isolation (all via bubblewrap; nothing to install on Debian 13):
// - bash runs in bwrap: only /usr (ro), a few /etc files (ro) and ONE project folder (rw, nothing inside it hidden) exist (plus the
//   project's scratch HOME from $PIAYN_HOME/homes/<id>); private pid/ipc/uts/user/cgroup
//   AND network namespaces; the environment is cleared to an allowlist. --die-with-parent + the private pid namespace
//   mean killing the sandbox's outer process (or the server) kills every child and grandchild, even setsid/nohup ones.
// - Network: the sandbox has its own netns (only lo). In "proxy" mode the server's egress proxy (netproxy.ts) is
//   bind-mounted as a unix socket and a tiny forwarder inside the netns exposes it on 127.0.0.1:3128 there (never on
//   the host); HTTP(S)_PROXY point at it. In "off" mode there is no socket and no proxy: no network at all.
// - Every sandbox leads its own process group and records "pid pgid starttime" in a pidfile; on startup we SIGKILL
//   leftover groups, but only when the leader still has the same pgid and start time (a reused PID is never hit).
// - read/write/edit: host-side realpath confinement for clear errors, then the actual I/O runs in a long-lived helper
//   inside an identical sandbox (fs-helper.ts), so a symlink swapped after the check cannot reach the host fs (TOCTOU).
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { lstat, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { err, ExecutionError, FileError, ok } from "@earendil-works/pi-durable/env";
import { ONE_LINE } from "./fence.ts";
import { maskClip } from "./mask.ts";
import { ARCHIFY_MOUNT, archifyBinds, archifyEnv, archifyReal } from "./archify.ts";
import { designBinds } from "./design/mounts.ts";
import { lspBinds } from "./lsp/bundle.ts";

export const TOOL_ENV_ALLOWLIST = ["PATH", "HOME", "LANG", "TERM", "TZ"] as const;
export const PROXY_PORT = 3128;
export type SandboxNet = "proxy" | "allowlist" | "off";
/** Default sandbox network mode: the one line to change (e.g. to "allowlist"). --sandbox-net / PIAYN_SANDBOX_NET override it. */
export const DEFAULT_SANDBOX_NET: SandboxNet = "proxy";

const ETC_FILES = [
  "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/passwd", "/etc/group", "/etc/ssl",
  "/etc/ca-certificates", "/etc/alternatives", "/etc/ld.so.cache", "/etc/localtime", "/etc/os-release", "/etc/mime.types",
];

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** The sandbox's HOME of a project (bound from $PIAYN_HOME/homes/<id>). */
export const SCRATCH_HOME = "/run/piayn/home";

/** The tool environment; `home` is HOME inside the sandbox (SCRATCH_HOME for a project; the root for a layout without a home: tests). */
export function toolEnv(home: string): Record<string, string> {
  return {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    HOME: home,
    LANG: "C.UTF-8",
    TERM: "dumb",
    TZ: process.env.TZ ?? "Asia/Seoul",
  };
}

function proxyEnv(): Record<string, string> {
  const url = `http://127.0.0.1:${PROXY_PORT}`;
  return {
    HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, NO_PROXY: "", no_proxy: "",
    npm_config_proxy: url, npm_config_https_proxy: url, NODE_USE_ENV_PROXY: "1",
  };
}

/** The one place the bwrap binary is resolved (used by the bash sandbox script, the file helper and the probe). */
let bwrapResolved: string | undefined;
export function bwrapPath(): string {
  if (bwrapResolved) return bwrapResolved;
  const found = process.env.PIAYN_BWRAP ?? Bun.which("bwrap", { PATH: "/usr/bin:/bin:/usr/local/bin" });
  if (!found) throw new Error("bubblewrap (bwrap) not found");
  bwrapResolved = realpathSync(found);
  return bwrapResolved;
}

export function bwrapAvailable(): boolean {
  let bin: string;
  try { bin = bwrapPath(); } catch { return false; }
  const r = Bun.spawnSync([bin, "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib",
    "--symlink", "usr/lib64", "/lib64", "--unshare-all", "--die-with-parent", "/bin/true"]);
  return r.exitCode === 0;
}

const FORWARDER_PY = `# In-sandbox TCP -> unix-socket forwarder (runs inside the sandbox netns only).
import os, socket, sys, threading
port, path = int(sys.argv[1]), sys.argv[2]
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", port)); s.listen(64)
if os.fork(): os._exit(0)  # the parent returns once we are listening
def pipe(a, b):
    try:
        while True:
            d = a.recv(65536)
            if not d: break
            b.sendall(d)
    except OSError: pass
    finally:
        try: b.shutdown(socket.SHUT_WR)
        except OSError: pass
def handle(c):
    u = socket.socket(socket.AF_UNIX)
    try: u.connect(path)
    except OSError: c.close(); return
    t = threading.Thread(target=pipe, args=(u, c), daemon=True); t.start()
    pipe(c, u); t.join(); c.close(); u.close()
while True:
    c, _ = s.accept(); threading.Thread(target=handle, args=(c,), daemon=True).start()
`;
import { mapInto, POSIX_PATHS } from "./path-flavor.ts";

// Node 20 (the box's /usr/bin/node) ignores HTTP(S)_PROXY for its built-in fetch. This preload, loaded only in the
// sandbox via NODE_OPTIONS, points fetch's global dispatcher at the proxy using the undici copy that npm already ships
// (no installs, no network on load). If that undici is missing it does nothing. https:// is tunnelled with
// CONNECT :443; proxyTunnel:false sends http:// as a plain absolute-form request (the proxy forces Host to the URL's host
// and one request per connection), so http:// also works in allowlist mode, where CONNECT :80 is refused.
const NODE_PROXY_PRELOAD = `"use strict";
try {
  const u = require("/usr/local/lib/node_modules/npm/node_modules/undici");
  if (typeof u.EnvHttpProxyAgent === "function") {
    const emit = process.emitWarning;
    process.emitWarning = function (w, ...rest) {
      const code = typeof rest[0] === "object" ? rest[0] && rest[0].code : rest[1];
      if (code === "UNDICI-EHPA") return;
      return emit.call(process, w, ...rest);
    };
    u.setGlobalDispatcher(new u.EnvHttpProxyAgent({ proxyTunnel: false }));
    process.emitWarning = emit;
  }
} catch {}
`;

const ENTRY_SH = `#!/bin/bash
# In-sandbox entry: start the proxy forwarder when the proxy socket is mounted, then run the command.
if [ -S /run/piayn/proxy.sock ]; then
  /usr/bin/python3 -S /run/piayn/fwd.py ${PROXY_PORT} /run/piayn/proxy.sock </dev/null >/dev/null 2>&1 || echo "piayn: proxy forwarder failed to start" >&2
fi
# The server runs with umask 077 (its own state); files the agent writes in a project are normal 644/755 files.
umask 022
exec /bin/bash "$@"
`;

/**
 * `workspace` is the project root (the field kept its old name): the one host folder bound read-write. `home`: the
 * project's scratch HOME ({src: $PIAYN_HOME/homes/<id>, dst: SCRATCH_HOME}; ProjectSandboxes always sets it). Absent
 * (tests with a bare layout only): HOME is the root. `readOnly`: more host folders a command sandbox binds read-only at
 * their own paths, after the root (Stage 3.9m: the repository an Archify finalize checks evidence in; never one that
 * holds the root, which would hide it); the file helper never gets them.
 */
export type SandboxLayout = { workspace: string; net: SandboxNet; proxySocket?: string; runDir: string; home?: { src: string; dst: string }; readOnly?: readonly string[] };
/** HOME inside the sandbox for this layout. */
export const sandboxHome = (l: Pick<SandboxLayout, "workspace" | "home">) => l.home?.dst ?? l.workspace;

/**
 * bwrap arguments shared by the bash sandbox and the file helper. The project root is bound read-write as it is: no
 * path inside it is hidden (piayn's own files and credential folders included, user's decision). A root of "/" is
 * bound first (with the host's /etc and /bin as they are), so /usr (read-only), /proc, /dev, /tmp and /run still go
 * over it (the host's /tmp and /run are therefore not visible in a "/" project); any other root is
 * bound after them (a project at /tmp or /usr shows the real folder). Known limit: a project at /run itself cannot
 * start (bwrap would have to create /run/piayn, where the entry script and scratch HOME go, in the host's /run).
 */
export function bwrapArgs(l: SandboxLayout, env: Record<string, string>, extraBinds: string[] = [], chdir = l.workspace): string[] {
  const top = l.workspace === "/";
  return [
    ...(top ? ["--bind", "/", "/"] : []),
    "--ro-bind", "/usr", "/usr",
    // (with "/" bound, the host's own /bin, /lib and /etc are already there: re-creating them can fail, e.g. on a
    // symlinked /etc/localtime)
    ...(top ? [] : ["--symlink", "usr/bin", "/bin", "--symlink", "usr/sbin", "/sbin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
      ...ETC_FILES.flatMap((f) => ["--ro-bind-try", f, f])]),
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/run",
    ...(top ? [] : ["--bind", l.workspace, l.workspace]),
    ...(l.home ? ["--bind", l.home.src, l.home.dst] : []),
    ...extraBinds,
    "--chdir", chdir,
    "--unshare-all", "--die-with-parent", "--new-session", "--hostname", "piayn-sandbox",
    "--clearenv", ...Object.entries(env).flatMap(([k, v]) => ["--setenv", k, v]),
  ];
}

/**
 * bwrap arguments of a command sandbox (the bash tool's shell, ProjectSandboxes.run): the layout's environment (plus
 * the proxy variables and binds when it uses the proxy) and entry.sh at /run/piayn/entry.sh. The command follows as
 * "/bin/bash /run/piayn/entry.sh <bash args>". `chdir`: its working directory (default the root; a path inside it).
 */
export function commandBwrapArgs(runDir: string, l: SandboxLayout, chdir = l.workspace): string[] {
  const useProxy = l.net !== "off" && l.proxySocket !== undefined; // proxy and allowlist modes both use the proxy
  const env = { ...toolEnv(sandboxHome(l)), ...archifyEnv(), ...(useProxy ? { ...proxyEnv(), NODE_OPTIONS: "--require /run/piayn/node-proxy.cjs" } : {}) };
  const binds = [
    "--ro-bind", join(runDir, "entry.sh"), "/run/piayn/entry.sh",
    ...archifyBinds(), // the built-in Archify skill and Chrome, read-only (src/archify.ts)
    ...designBinds(), // design mode's check runner and skill, read-only (Stage 4.0e, src/design/mounts.ts)
    ...lspBinds(), // the language servers piayn ships, read-only (Stage 3.9p, src/lsp/bundle.ts)
    ...(l.readOnly ?? []).flatMap((p) => ["--ro-bind", p, p]),
    ...(useProxy ? ["--ro-bind", join(runDir, "fwd.py"), "/run/piayn/fwd.py", "--ro-bind", join(runDir, "node-proxy.cjs"), "/run/piayn/node-proxy.cjs",
      "--bind", l.proxySocket!, "/run/piayn/proxy.sock"] : []),
  ];
  return bwrapArgs(l, env, binds, chdir);
}

/** The bash tool's shell script for one layout: records its pidfile, then execs bwrap. */
export function sandboxShellScript(runDir: string, pgidDir: string, l: SandboxLayout): string {
  return `#!/bin/bash
# Generated by piayn. Shell for the bash tool of one project: "$0 -c <command>".
stat=$(cat /proc/$$/stat); rest=\${stat##*) }; read -r -a f <<< "$rest"
# Must lead its own process group (and session) so the group can be killed as a unit. When not a group leader,
# setsid(1) calls setsid() in place (same PID) before exec'ing us again.
if [ "\${f[2]}" != "$$" ]; then exec /usr/bin/setsid "$0" "$@"; fi
printf '%s %s %s\\n' "$$" "\${f[2]}" "\${f[19]}" > ${q(pgidDir)}/$$
# env -i: not even bwrap itself (pid 1 in the sandbox, readable via /proc/1/environ) keeps any inherited variable.
exec ${pdeathPrefix().map((a) => `${q(a)} `).join("")}/usr/bin/env -i ${q(bwrapPath())} ${commandBwrapArgs(runDir, l).map(q).join(" ")} /bin/bash /run/piayn/entry.sh "$@"
`;
}
/**
 * A host-mode project's shell (Stage 4.7c, D220, src/host-mode.ts): "$0 -c <command>" as the sandbox's, but no bwrap:
 * the command runs on this computer in the folder it is started in, with exactly `env` (env -i: none of the server's
 * variables), under setpriv --pdeathsig KILL when there is one (the server dying kills the leader), through
 * entry-host.sh (umask 022). It leads its own session (setsid) and records "pid pgid starttime" in
 * <pgidDir>/host/<project id>/<pid>: reapHostSessions kills every process still in that session (a background child
 * too, after the leader died) at the next start, and ProjectSandboxes when the project's mode changes, it is removed or
 * the server stops (the kill switch). run() / spawnLong() and the bash tool all start commands through it.
 */
export function hostShellScript(runDir: string, pgidDir: string, env: Record<string, string>, id: string): string {
  const setpriv = existsSync(SETPRIV) ? `${SETPRIV} --pdeathsig KILL -- ` : "";
  const pairs = Object.entries(env).map(([k, v]) => q(`${k}=${v}`)).join(" ");
  return `#!/bin/bash
# Generated by piayn. Shell of a project whose sandbox is off (host mode): "$0 -c <command>" on this computer as it is.
stat=$(cat /proc/$$/stat); rest=\${stat##*) }; read -r -a f <<< "$rest"
if [ "\${f[3]}" != "$$" ]; then exec /usr/bin/setsid -w "$0" "$@"; fi
printf '%s %s %s\\n' "$$" "\${f[2]}" "\${f[19]}" > ${q(hostPidDir(pgidDir, id))}/$$
exec ${setpriv}/usr/bin/env -i ${pairs} /bin/bash ${q(join(runDir, "entry-host.sh"))} "$@"
`;
}
/** Where a host-mode project's shell records its sessions (Stage 4.7c; a folder the sandbox reaper's file loop skips). */
export const hostPidDir = (pgidDir: string, id: string) => join(pgidDir, "host", id);
const SETPRIV = "/usr/bin/setpriv";
/**
 * What goes in front of every bwrap the server starts (Stage 5.8g, D314: the bash tool's shell, the file helper, run()
 * and spawnLong(); push's jail has its own): util-linux setpriv arms the parent-death signal, so the outer bwrap dies
 * with the server from its first instruction on. bwrap's own --die-with-parent arms it only after its clone() (the
 * first millisecond or two after the spawn, longer under load): a server that died before that left the whole sandbox
 * running with PPID 1, its command too. Nothing when there is no setpriv (as hostShellScript). It cannot cover the
 * sandbox's pid 1: a clone() clears the signal and bwrap arms it there only once its setup is done (and only after its
 * parent wrote it a go-ahead: an outer bwrap gone before that leaves it waiting for good), so a server that dies
 * meanwhile still leaves that one behind, with PPID 1, its command running (fwd.py keeps it for good); the next start
 * kills those (Stage 5.8h, sandbox-orphans.ts).
 */
export function pdeathPrefix(): string[] {
  return existsSync(SETPRIV) ? [SETPRIV, "--pdeathsig", "KILL", "--"] : [];
}
const ENTRY_HOST_SH = `#!/bin/bash
# Host-mode entry (Stage 4.7c): no sandbox and no proxy forwarder; files the agent writes are normal 644/755 files.
umask 022
exec /bin/bash "$@"
`;
/** Writes the shared in-sandbox files (fwd.py, entry.sh, node-proxy.cjs) and host mode's entry-host.sh to runDir. */
export function writeSandboxFiles(runDir: string, pgidDir: string): void {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  mkdirSync(pgidDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(runDir, "fwd.py"), FORWARDER_PY, { mode: 0o600 });
  writeFileSync(join(runDir, "entry.sh"), ENTRY_SH, { mode: 0o700 });
  writeFileSync(join(runDir, "node-proxy.cjs"), NODE_PROXY_PRELOAD, { mode: 0o600 });
  writeFileSync(join(runDir, "entry-host.sh"), ENTRY_HOST_SH, { mode: 0o700 });
}
/** Writes the shared files and the shell script (default runDir/sandbox-sh; projects use run/sh/<id>). Returns its path. */
export function writeSandboxShell(runDir: string, pgidDir: string, l: SandboxLayout, path = join(runDir, "sandbox-sh")): string {
  writeSandboxFiles(runDir, pgidDir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, sandboxShellScript(runDir, pgidDir, l), { mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
}

function procStat(pid: number): { pgid: number; start: string } | undefined {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
    return { pgid: Number(f[2]), start: f[19] };
  } catch {
    return undefined;
  }
}
export const processStartTime = (pid: number) => procStat(pid)?.start;

/**
 * Kill sandbox process groups recorded in pgidDir. With onlyDead=true, only prune pidfiles of processes that are gone.
 * A group is killed only if its leader is alive with the recorded pgid and start time.
 */
export function reapProcessGroups(pgidDir: string, onlyDead = false): { killed: number[]; pruned: number } {
  const killed: number[] = [];
  let pruned = 0;
  if (!existsSync(pgidDir)) return { killed, pruned };
  for (const name of readdirSync(pgidDir)) {
    const file = join(pgidDir, name);
    let content = "";
    try { content = readFileSync(file, "utf8"); } catch { continue; }
    const [pid, pgid, start] = content.trim().split(" ");
    const live = procStat(Number(pid));
    // Only a group whose leader is the recorded PID, with the recorded start time, and never our own group.
    const same = live !== undefined && pgid === pid && String(live.pgid) === pgid && live.start === start && Number(pgid) !== procStat(process.pid)?.pgid;
    if (same && onlyDead) continue;
    if (same) {
      try { process.kill(-Number(pgid), "SIGKILL"); killed.push(Number(pgid)); } catch {}
    }
    rmSync(file, { force: true });
    pruned++;
  }
  // (Stage 4.7c) the host-mode projects' sessions
  const h = reapHostSessions(join(pgidDir, "host"), { onlyDead });
  return { killed: [...killed, ...h.killed], pruned: pruned + h.pruned };
}

/** Every process's pid, process group, session and start time (one /proc scan; a process gone meanwhile is skipped). */
function procTable(): { pid: number; pgrp: number; sid: number; start: number }[] {
  const out: { pid: number; pgrp: number; sid: number; start: number }[] = [];
  let names: string[] = [];
  try { names = readdirSync("/proc"); } catch { return out; }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const s = readFileSync(`/proc/${n}/stat`, "utf8");
      const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
      out.push({ pid: Number(n), pgrp: Number(f[2]), sid: Number(f[3]), start: Number(f[19]) });
    } catch {}
  }
  return out;
}
/** Whether a process other than `pgid` itself is in process group `pgid` (a killed leader's group signal is safe then). */
export function groupHasMembers(pgid: number): boolean {
  return procTable().some((p) => p.pgrp === pgid && p.pid !== pgid);
}

/**
 * The host-mode projects' sessions (Stage 4.7c, hostShellScript): `root` holds one folder per project (or is that
 * folder with `one`), each with "pid pgid starttime" files. A session's processes are those whose session id is the
 * recorded pid: the leader when it is alive with the recorded start time, and every other one that started at or after
 * it (a session id cannot be taken by a new process while one of its members lives). A leader alive with another start
 * time is another process (the pid came round again): nothing is killed. Never this server's own session or group.
 * onlyDead (the periodic prune): a file stays while its session has a process (so a later start can still reap it).
 */
export function reapHostSessions(root: string, o: { onlyDead?: boolean; one?: boolean } = {}): { killed: number[]; pruned: number } {
  const killed: number[] = [];
  let pruned = 0;
  if (!existsSync(root)) return { killed, pruned };
  let dirs: string[];
  try { dirs = o.one ? [root] : readdirSync(root).map((d) => join(root, d)); } catch { return { killed, pruned }; }
  let table: ReturnType<typeof procTable> | undefined;
  const self = procStat(process.pid);
  let selfSid = -1;
  try { const s = readFileSync("/proc/self/stat", "utf8"); selfSid = Number(s.slice(s.lastIndexOf(")") + 2).split(" ")[3]); } catch {}
  for (const dir of dirs) {
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const file = join(dir, name);
      let content = "";
      try { content = readFileSync(file, "utf8"); } catch { continue; }
      const [pidS, , startS] = content.trim().split(" ");
      const pid = Number(pidS), start = Number(startS);
      if (!Number.isSafeInteger(pid) || pid <= 1 || !Number.isFinite(start)) { rmSync(file, { force: true }); pruned++; continue; }
      table ??= procTable();
      const leader = table.find((p) => p.pid === pid);
      const reused = leader !== undefined && leader.start !== start;
      const members = reused ? [] : table.filter((p) => p.sid === pid && p.start >= start && p.sid !== selfSid && p.pgrp !== self?.pgid && p.pid !== process.pid);
      if (o.onlyDead && members.length) continue;
      if (!o.onlyDead) for (const m of members) { try { process.kill(m.pid, "SIGKILL"); killed.push(m.pid); } catch {} }
      rmSync(file, { force: true });
      pruned++;
    }
  }
  return { killed, pruned };
}

/**
 * realpath-based confinement: resolves p against cwd and fails unless it stays inside root (symlinks followed).
 * "~" / "~/x" mean `tilde` (a layout whose HOME is its root: tests only); with tilde null (every project, whose HOME
 * is a scratch folder the file tools cannot see) they are refused.
 */
export async function confinePath(rootReal: string, cwd: string, p: string, tilde: string | null = rootReal): Promise<string> {
  if (typeof p !== "string" || p.includes("\0")) throw new Error("invalid path");
  const isTilde = /^~(?=$|\/)/.test(p);
  if (isTilde && tilde === null) throw new Error(`path outside the project: ${p} (use a path relative to the project)`);
  const abs = resolve(cwd, isTilde ? p.replace(/^~(?=$|\/)/, tilde!) : p);
  const tail: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      const real = await realpath(cur); // throws for a dangling symlink
      const full = tail.length ? join(real, ...tail.slice().reverse()) : real;
      if (!inside(full, rootReal)) throw new Error(`path outside the project: ${p}`);
      return full;
    } catch (e: any) {
      if (e?.message?.startsWith("path outside")) throw e;
      if (e?.code === "ENOENT") {
        try { if ((await lstat(cur)).isSymbolicLink()) throw new Error(`path outside the project: ${p} (dangling symlink)`); }
        catch (e2: any) { if (e2?.message?.startsWith("path outside")) throw e2; }
        const parent = dirname(cur);
        if (parent === cur) throw new Error(`path outside the project: ${p}`);
        tail.push(basename(cur));
        cur = parent;
        continue;
      }
      throw e;
    }
  }
}

export const FS_CALL_TIMEOUT_MS = 30_000;

/** Build the fs helper bundle. Test builds keep the `__sleep` RPC; production builds drop it (dead-code eliminated). */
export async function buildFsHelper(outFile: string, test = false): Promise<void> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "fs-helper.ts")], target: "bun",
    define: { PIAYN_TEST_BUILD: test ? "true" : "false" }, minify: { syntax: true },
  });
  if (!built.success) throw new Error(`cannot bundle fs helper: ${built.logs.map(String).join("; ")}`);
  writeFileSync(outFile, await built.outputs[0]!.text(), { mode: 0o600 });
}

export const FS_HELPER_MAX = 8;
const FS_HELPER_MAX_IDLE = 2;
const FS_HELPER_READY_MS = 10_000;
/** A binary reader that is never closed gives its helper back after this long (the helper is killed). */
const FS_READER_IDLE_MS = 60_000; // an open binary reader unused this long is reclaimed

/**
 * A running helper as the pool drives it (Stage 3.9b1): a Bun subprocess (the local bwrap helper) or anything with the
 * same four parts (the SSH remote helper's channel, 3.9e). stdin takes one JSON line per request; stdout answers lines.
 */
export type HelperProc = {
  readonly pid?: number;
  readonly stdin: { write(s: string): unknown; flush?(): unknown; end?(): unknown };
  readonly stdout: ReadableStream<Uint8Array>;
  readonly exited: Promise<number | null>;
  kill(signal?: number | NodeJS.Signals): void;
};
/** Starts one helper. It may wait (an SSH channel waits for its host and a slot): the ready timer starts after it resolves. */
export type HelperSpawn = () => Promise<HelperProc>;
/** A helper that could not start for a reason of its own (e.g. ssh_busy): call() answers with this code instead of "unknown". */
export class HelperStartError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

type Helper = { proc: HelperProc; ready: Promise<void>; cb?: (r: any) => void; pending?: number; dead: boolean; leased: boolean; budgeted?: boolean; ping?: ReturnType<typeof setInterval> };
/**
 * spawn: how a helper starts (default: the bwrap helper over helperJs and layout). The rest is for a helper the pool
 * cannot trust like its own sandboxed one (the SSH remote helper, 3.9e; off by default, the local protocol is unchanged):
 * - strict: an answer's id must be the pending request's (a late or extra line kills the helper instead of answering
 *   the next request), and `check(m, r)` must accept the answer's shape;
 * - lineMax: a longer stdout line kills the helper (the client's own cap, whatever the helper promised);
 * - pingMs: a {"m":"ping"} line this often on every live helper (the remote helper exits after a while without input).
 * A helper that says {"ready": false, "reason"} fails its start at once, in every mode.
 */
export type PoolOptions = {
  max?: number; maxIdle?: number; readyMs?: number; readerMs?: number; budget?: HelperBudget;
  spawn?: HelperSpawn; strict?: boolean; check?: (m: string, r: any) => boolean; lineMax?: number; pingMs?: number;
};

/**
 * One cap on file helpers across every project's pool (ProjectSandboxes): a pool starts a helper only when both its own
 * `max` and the shared budget allow it. A pool that finds the budget full first stops an idle helper of another pool;
 * if there is none it waits until any pool gives a helper back (every waiter re-checks; no wake-up is lost).
 */
export class HelperBudget {
  used = 0;
  private waiters: Array<() => void> = [];
  readonly pools = new Set<SandboxFs>();
  constructor(readonly max: number) {}
  take(): boolean { if (this.used >= this.max) return false; this.used++; return true; }
  give(): void { this.used = Math.max(0, this.used - 1); this.notify(); }
  /** Wakes every waiter (each re-checks its own pool and the budget). */
  notify(): void { for (const w of this.waiters.splice(0)) w(); }
  wait(): Promise<void> { return new Promise((r) => this.waiters.push(r)); }
  /** Stops one idle helper of another pool; true if one was stopped (its slot is free now). */
  reclaim(except: SandboxFs): boolean {
    for (const p of this.pools) if (p !== except && p._dropIdle()) return true;
    return false;
  }
}

/** One helper exclusively owned by an open binary reader: every reader call goes to that helper only. */
export class ReaderLease {
  closed = false;
  private why = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private pool: SandboxFs, private h: Helper, readonly handle: number) {
    this.arm();
  }
  /** Forced reclaim after `readerMs` without use (measured from the last call, not from open); logged. */
  private arm() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.closed) return;
      this.closed = true;
      this.why = `idle for ${this.pool.readerMs / 1000}s, reclaimed`;
      this.pool.log(`fs binary reader ${this.handle} ${this.why}`);
      this.pool._kill(this.h, "idle binary reader reclaimed", false); // not a helper failure: no backoff
    }, this.pool.readerMs);
    (this.timer as any).unref?.();
  }
  private queue: Promise<unknown> = Promise.resolve();
  /** The helper serves one request at a time: calls on one reader are serialized. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }
  private closedError() {
    return { ok: false, error: { code: "invalid", message: this.why ? `reader is closed (${this.why})` : "reader is closed" } };
  }
  call(m: string, a: unknown[]): Promise<any> {
    return this.serial(async () => {
      if (this.closed) return this.closedError();
      if (this.h.dead) { this.why ||= "its helper is gone"; this.finish(); return this.closedError(); }
      clearTimeout(this.timer); // no reclaim while a call is in flight (the call has its own deadline)
      const r = await this.pool._send(this.h, m, a);
      if (this.h.dead) { this.why ||= "its helper is gone"; this.finish(); } // timeout / crash: its descriptors died with it
      else this.arm();
      return r;
    });
  }
  /** Close the reader in the helper, then return the helper to the pool (or kill it if the close fails). */
  close(): Promise<void> {
    return this.serial(async () => {
      if (this.closed) return;
      if (!this.h.dead) {
        const r = await this.pool._send(this.h, "r.close", [this.handle]);
        if (!r?.ok && !this.h.dead) this.pool._kill(this.h, "reader close failed", false);
      }
      this.finish();
    });
  }
  private finish() {
    if (this.closed && !this.h.leased) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.h.leased = false;
    this.pool._release(this.h);
  }
}

/**
 * File-operation helpers running inside the sandbox (no network). Each helper serves ONE call at a time (a small
 * pool: up to `max` helpers, `maxIdle` kept warm), so a call that times out or a helper that prints an unparsable
 * line only takes down that call: the helper is killed and other calls continue on their own helpers. An open binary
 * reader leases one helper exclusively until it is closed (or errors/times out), so its handle is always valid there
 * and its descriptor dies with the helper at worst. Abnormal helper deaths in the last minute delay the next start
 * (100 ms doubling up to 5 s); a slot is reserved during that wait, so the pool never exceeds `max`.
 */
export class SandboxFs {
  private idle: Helper[] = [];
  private all = new Set<Helper>();
  private reserved = 0;
  private waiters: Array<() => void> = [];
  private wakers: Array<() => void> = [];
  private recentFailures: number[] = [];
  private next = 1;
  private stopped = false;
  private max: number;
  private maxIdle: number;
  private readyMs: number;
  readonly readerMs: number;
  private budget: HelperBudget | undefined;
  private startHelper: HelperSpawn;
  private strict: boolean;
  private check: ((m: string, r: any) => boolean) | undefined;
  private lineMax: number;
  private pingMs: number;
  restarts = 0;
  /** Last acquire (ms); ProjectSandboxes stops pools unused for a while. */
  lastUsed = Date.now();
  /** helperJs / layout: the local bwrap helper (unused when pool.spawn is given). */
  constructor(private helperJs: string, private layout: SandboxLayout | undefined, readonly log: (s: string) => void = () => {}, private timeoutMs = FS_CALL_TIMEOUT_MS, pool: PoolOptions = {}) {
    this.max = pool.max ?? FS_HELPER_MAX;
    this.maxIdle = pool.maxIdle ?? FS_HELPER_MAX_IDLE;
    this.readyMs = pool.readyMs ?? FS_HELPER_READY_MS;
    this.readerMs = pool.readerMs ?? FS_READER_IDLE_MS;
    this.budget = pool.budget;
    this.startHelper = pool.spawn ?? (async () => this.spawnBwrap());
    this.strict = pool.strict ?? false;
    this.check = pool.check;
    this.lineMax = pool.lineMax ?? Infinity;
    this.pingMs = pool.pingMs ?? 0;
    this.budget?.pools.add(this);
  }
  /** Helpers serving a call or leased to a reader (not idle). */
  get active() { return this.all.size - this.idle.length; }
  get isStopped() { return this.stopped; }
  /** Internal (HelperBudget). Stops one idle helper; true if there was one. */
  _dropIdle(): boolean {
    const h = this.idle.pop();
    if (!h) return false;
    this._kill(h, "budget reclaim", false);
    return true;
  }

  /** Current restart delay in ms. */
  backoffMs(now = Date.now()): number {
    this.recentFailures = this.recentFailures.filter((t) => now - t < 60_000);
    const k = this.recentFailures.length;
    return k === 0 ? 0 : Math.min(5000, 100 * 2 ** (k - 1));
  }
  get helpers() { return this.all.size; }
  /** Helpers alive plus slots reserved for helpers being started (never above `max`). */
  get slots() { return this.all.size + this.reserved; }
  /** Process ids of the live helpers' outer processes (tests). */
  get helperPids() { return [...this.all].map((h) => h.proc.pid).filter((p): p is number => typeof p === "number"); }

  /** Internal (ReaderLease). Kills a helper; abnormal deaths count once toward the backoff. */
  _kill(h: Helper, why: string, abnormal = true) {
    if (h.dead) return;
    h.dead = true;
    this.all.delete(h);
    this.idle = this.idle.filter((x) => x !== h);
    if (abnormal) { this.log(`fs helper killed: ${why}`); this.restarts++; this.recentFailures.push(Date.now()); }
    clearInterval(h.ping);
    const cb = h.cb; h.cb = undefined;
    cb?.({ ok: false, error: { code: "unknown", message: `file helper restarted (${why})` } });
    try { h.proc.kill(9); } catch {}
    this.waiters.shift()?.();
    if (h.budgeted) { h.budgeted = false; this.budget?.give(); }
  }

  /** The local helper: bun in a bwrap sandbox that binds only this project's root (no network). */
  private spawnBwrap(): HelperProc {
    if (!this.layout) throw new Error("file helper: no sandbox layout");
    const args = bwrapArgs({ ...this.layout, net: "off" }, { ...toolEnv(this.layout.workspace), HOME: "/tmp" },
      ["--ro-bind", this.helperJs, "/run/piayn/fs-helper.js"]);
    return Bun.spawn([...pdeathPrefix(), "/usr/bin/env", "-i", bwrapPath(), ...args, process.execPath, "/run/piayn/fs-helper.js", this.layout.workspace], {
      stdin: "pipe", stdout: "pipe", stderr: "ignore",
    }) as unknown as HelperProc;
  }

  /** Starts a helper (the spawn may wait: an SSH channel); its ready timer starts once the process is there. */
  private async spawn(): Promise<Helper> {
    const proc = await this.startHelper();
    let resolveReady!: () => void;
    let rejectReady!: (e: Error) => void;
    const readyP = new Promise<void>((r, j) => { resolveReady = r; rejectReady = j; });
    const h: Helper = { proc, ready: readyP, dead: false, leased: false };
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    h.ready = Promise.race([
      readyP,
      proc.exited.then(() => { throw new Error("file helper failed to start"); }),
      new Promise<never>((_, rej) => { readyTimer = setTimeout(() => rej(new Error(`file helper not ready after ${this.readyMs / 1000}s`)), this.readyMs); }),
    ]).finally(() => clearTimeout(readyTimer));
    h.ready.catch(() => {});
    this.all.add(h);
    if (this.pingMs > 0) {
      h.ping = setInterval(() => { try { proc.stdin.write(`${JSON.stringify({ m: "ping" })}\n`); proc.stdin.flush?.(); } catch {} }, this.pingMs);
      (h.ping as any).unref?.();
    }
    (async () => {
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of proc.stdout) {
        buf += dec.decode(chunk, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          if (line.length > this.lineMax) { this._kill(h, "response line too long"); return; }
          let msg: any;
          try { msg = JSON.parse(line); } catch { this._kill(h, "unparsable response"); return; }
          if (msg?.ready === true) { resolveReady(); continue; }
          if (msg?.ready === false) {
            const reason = typeof msg.reason === "string" && /^[a-z_]{1,40}$/.test(msg.reason) ? msg.reason : "helper_failed";
            rejectReady(new HelperStartError(reason, `file helper refused to start (${reason})`));
            continue;
          }
          if (this.strict && (h.pending === undefined || msg?.id !== h.pending)) { this._kill(h, "unexpected response id"); return; }
          const cb = h.cb; h.cb = undefined; h.pending = undefined;
          cb?.(msg?.r);
        }
        if (buf.length > this.lineMax) { this._kill(h, "response line too long"); return; }
      }
    })().catch(() => this._kill(h, "stdout error"));
    proc.exited.then((code) => { if (!h.dead) this._kill(h, `exited (${code})`); });
    return h;
  }

  private async acquire(): Promise<Helper> {
    this.lastUsed = Date.now();
    for (;;) {
      if (this.stopped) throw new Error("file helper stopped");
      const h = this.idle.pop();
      if (h && !h.dead) return h;
      if (this.slots < this.max) {
        const b = this.budget;
        if (b && !b.take() && !(b.reclaim(this) && b.take())) { await b.wait(); continue; }
        this.reserved++; // hold the slot through the backoff wait and the start
        let n: Helper | undefined;
        try {
          const wait = this.backoffMs();
          if (wait) {
            await new Promise<void>((r) => {
              const wake = () => { clearTimeout(t); r(); };
              const t = setTimeout(() => { this.wakers = this.wakers.filter((w) => w !== wake); r(); }, wait);
              this.wakers.push(wake); // stop() wakes it
            });
          }
          if (this.stopped) throw new Error("file helper stopped");
          n = await this.spawn();
          // stopped while the spawn waited: drop it (its budget slot goes back in the finally, as for a failed spawn)
          if (this.stopped) { this._kill(n, "stop", false); n = undefined; throw new Error("file helper stopped"); }
          if (b) n.budgeted = true;
        } finally {
          this.reserved--;
          if (b && !n) b.give(); // stopped during the backoff wait: the budget slot was never used
        }
        try { await n.ready; } catch (e) { this._kill(n, String((e as any)?.message ?? e)); throw e; } // counted once, in _kill
        return n;
      }
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }

  /** Internal (ReaderLease). Back to the idle list, to a waiter, or killed when surplus. */
  _release(h: Helper) {
    if (h.dead || h.leased) return;
    const w = this.waiters.shift();
    if (w) { this.idle.push(h); w(); return; }
    if (this.idle.length < this.maxIdle && !this.stopped) { this.idle.push(h); this.budget?.notify(); } // a budget waiter may reclaim it
    else this._kill(h, "surplus", false);
  }

  /**
   * Internal. One request on one helper with the per-call deadline; on timeout the helper is killed. `c`: the call's
   * cwd candidates (the remote helper's confinement, §6.4; absent from the line when not given, as the local helper has
   * always been sent).
   */
  _send(h: Helper, m: string, a: unknown[], c?: readonly string[]): Promise<any> {
    const id = this.next++;
    const enc = (v: unknown) => (v instanceof Uint8Array ? { __b64: Buffer.from(v).toString("base64") } : v);
    return new Promise((res) => {
      if (h.dead) return res({ ok: false, error: { code: "unknown", message: "file helper is gone" } });
      const timer = setTimeout(() => {
        h.cb = undefined;
        res({ ok: false, error: { code: "timeout", message: `file operation ${m} timed out after ${this.timeoutMs / 1000}s` } });
        this._kill(h, `${m} timed out`);
      }, this.timeoutMs);
      h.pending = id;
      h.cb = (r) => {
        clearTimeout(timer);
        if (this.check && !this.check(m, r)) {
          res({ ok: false, error: { code: "unknown", message: `file helper answered ${m} in a wrong shape` } });
          this._kill(h, `${m}: wrong answer shape`);
          return;
        }
        res(r);
      };
      try {
        h.proc.stdin.write(`${JSON.stringify(c === undefined ? { id, m, a: a.map(enc) } : { id, m, a: a.map(enc), c })}\n`);
        h.proc.stdin.flush?.();
      } catch {
        this._kill(h, "stdin closed");
      }
    });
  }

  async call(m: string, a: unknown[], c?: readonly string[]): Promise<any> {
    if (m.startsWith("r.") || m === "openBinaryReader") return { ok: false, error: { code: "invalid", message: `${m}: use openReader()` } };
    let h: Helper;
    try { h = await this.acquire(); } catch (e: any) {
      return { ok: false, error: { code: startCode(e), message: String(e?.message ?? e) } };
    }
    const r = await this._send(h, m, a, c);
    this._release(h);
    return r;
  }

  /** Open a binary reader on a helper it owns exclusively until close(); errors give the helper back at once. */
  async openReader(path: string, options: unknown, c?: readonly string[]): Promise<{ ok: true; lease: ReaderLease } | { ok: false; error: any }> {
    let h: Helper;
    try { h = await this.acquire(); } catch (e: any) {
      return { ok: false, error: { code: startCode(e), message: String(e?.message ?? e) } };
    }
    h.leased = true;
    const r = await this._send(h, "openBinaryReader", [path, options ?? null], c);
    if (!r?.ok) { h.leased = false; this._release(h); return { ok: false, error: r?.error }; }
    return { ok: true, lease: new ReaderLease(this, h, r.value.handle) };
  }

  stop() {
    this.stopped = true;
    for (const h of [...this.all]) this._kill(h, "stop", false);
    for (const w of this.waiters.splice(0)) w();
    for (const w of this.wakers.splice(0)) w();
    this.budget?.pools.delete(this);
    this.budget?.notify();
  }
}

/** The code of a helper that could not be acquired: its own (HelperStartError), else "unknown" (as always). */
const startCode = (e: unknown) => (e instanceof HelperStartError ? e.code : "unknown");

const decodeValue = (v: any): any => {
  if (v && typeof v === "object") {
    if (typeof v.__b64 === "string") return new Uint8Array(Buffer.from(v.__b64, "base64"));
    if (Array.isArray(v)) return v.map(decodeValue);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decodeValue(x)]));
  }
  return v;
};
const toResult = (r: any) => (r?.ok ? ok(decodeValue(r.value)) : err(new FileError(r?.error?.code ?? "unknown", r?.error?.message ?? "file helper error", r?.error?.path)));

/** Defense in depth: the confined path must be inside the project root (nothing inside it is hidden). */
function checkInside(full: string, rootReal: string, original: string): string {
  if (inside(full, rootReal)) return full;
  throw new Error(`path outside the project: ${original}`);
}

const PATH_METHODS = ["absolutePath", "readTextFile", "readTextLines", "readBinaryFile", "writeFile", "appendFile", "truncateFile",
  "flushFile", "fileInfo", "listDir", "canonicalPath", "exists", "createDir", "remove"];

/** Temp-name parts may not contain path separators or "..": a prefix like "../" would escape the temp directory. */
const SAFE_NAME_PART = /^[A-Za-z0-9._-]{0,64}$/;
const safeNamePart = (v: unknown) => v === undefined || v === null || (typeof v === "string" && SAFE_NAME_PART.test(v) && !v.includes(".."));

/** The error code of a failed file or process call (ENOENT, EACCES, ENOSPC ...), from it or its causes. */
function errnoOf(e: unknown): string | undefined {
  for (let x: any = e, i = 0; x && typeof x === "object" && i < 5; x = x.cause, i++) if (typeof x.code === "string" && /^E[A-Z0-9]+$/.test(x.code)) return x.code;
  return undefined;
}
/**
 * (Stage 6.2z, D346) What a failure of the server's spill folder says ($PIAYN_HOME/data/run/spill: the bash tool's whole
 * output past pi-durable's spill thresholds, locally and for an SSH host's exec without a window): its error code only.
 * Node's message names the folder or a file in it ("ENOTDIR: not a directory, mkdtemp '<folder>/tmp-XXXXXX'"), this
 * server's path outside the sandbox, and it went to the model, the stored result and the card (pi-durable's "Failed to
 * preserve complete shell output: <message>"); the server's log keeps it.
 */
export function spillFailure(e: unknown): string {
  const code = errnoOf(e);
  return `${SPILL_UNUSABLE}${code ? ` (${code})` : ""}`;
}
const SPILL_UNUSABLE = "the server's spill folder could not be used";
/** pi-durable's words before a spill's failure (env/node.js failSpill; src/ssh/env.ts's too). */
const PRESERVE_FAILED = "Failed to preserve complete shell output: ";
/** A failure's message for the server's log: masked, on one line. */
const logLine = (e: unknown) => maskClip(String((e as any)?.message ?? e), 400, ONE_LINE);

/**
 * NodeExecutionEnv whose temp/spill files go to spillDir (700) instead of the host /tmp (without one: the host's, as
 * NodeExecutionEnv's), and whose own failures name none of the server's files (Stage 6.2z, D346): the spill folder
 * (spillFailure) and the project's shell script (data/run/sh/<id>: "Custom shell path not found: <path>", a spawn
 * error "EACCES: permission denied, posix_spawn '<path>'"); the whole message goes to `log`.
 */
class SpillEnv extends NodeExecutionEnv {
  readonly #shell: string;
  readonly #spillDir: string | undefined;
  constructor(opts: ConstructorParameters<typeof NodeExecutionEnv>[0], spillDir: string | undefined, private log?: (line: string) => void) {
    super(opts);
    this.#shell = String(opts?.shellPath ?? "");
    // (as the paths in Node's messages are: joined, so normalized)
    this.#spillDir = spillDir ? resolve(spillDir) : undefined;
  }
  #spillFailed(e: unknown) {
    this.log?.(`spill folder: ${logLine(e)}`);
    return err(new FileError("unknown", spillFailure(e)));
  }
  override async createTempDir(prefix: string | undefined, context: any): Promise<any> {
    if (!safeNamePart(prefix)) return err(new FileError("permission_denied", "invalid temp prefix"));
    if (this.#spillDir === undefined) return super.createTempDir(prefix, context);
    try { return ok(await mkdtemp(join(this.#spillDir, prefix ?? "tmp-"))); } catch (e) { return this.#spillFailed(e); }
  }
  /** pi-durable's (a new folder, an empty file in it), its failure as createTempDir's. */
  override async createTempFile(o: { prefix?: string; suffix?: string } | undefined, context: any): Promise<any> {
    if (this.#spillDir === undefined) return super.createTempFile(o, context);
    const dir = await this.createTempDir("tmp-", context);
    if (!dir.ok) return dir;
    const file = join(dir.value, `${o?.prefix ?? ""}${randomUUID()}${o?.suffix ?? ""}`);
    try { await writeFile(file, ""); return ok(file); } catch (e) { return this.#spillFailed(e); }
  }
  /** pi-durable's exec, its own failures as ownExecFailure says them. */
  override async exec(command: string | readonly string[], options: any, context: any): Promise<any> {
    const r: any = await super.exec(command, options, context);
    if (r?.ok !== false) return r;
    const own = ownExecFailure(r.error, { spillDir: this.#spillDir, shell: this.#shell });
    if (!own) return r;
    this.log?.(`${own.what}: ${logLine(r.error)}`);
    return err(own.error);
  }
}

/**
 * (Stage 6.2z, D346) An exec failure of the server's own files, as the tool gets it: the spill (pi-durable's "Failed to
 * preserve complete shell output: <Node's message>", e.g. the spill file's stream "EACCES: permission denied, open
 * '<file>'"; or any message naming the folder) or the shell script ("Custom shell path not found: <path>", a spawn error
 * of that path): the same code and spill path, the error code only. Undefined for any other failure, which stays as it is
 * ("Working directory does not exist: <the project's folder>", exit codes, timeouts; review).
 */
export function ownExecFailure(e: any, o: { spillDir?: string; shell?: string }): { what: "spill folder" | "shell"; error: ExecutionError } | undefined {
  const msg = String(e?.message ?? "");
  const spill = !msg.startsWith(PRESERVE_FAILED + SPILL_UNUSABLE)
    && (msg.startsWith(PRESERVE_FAILED) || (!!o.spillDir && msg.includes(o.spillDir)));
  const shell = !spill && !!o.shell
    && ((e?.code === "shell_unavailable" && msg === `Custom shell path not found: ${o.shell}`) || (e?.code === "spawn_error" && e?.cause?.path === o.shell));
  if (!spill && !shell) return undefined;
  const code = errnoOf(e);
  const x = new ExecutionError(e?.code ?? "unknown", spill ? `${PRESERVE_FAILED}${spillFailure(e)}` : `The project's shell could not be started (${code ?? e?.code ?? "error"})`);
  if (typeof e?.spillPath === "string") x.spillPath = e.spillPath;
  return { what: spill ? "spill folder" : "shell", error: x };
}

/**
 * Host-side path check shared by the tools' env and the upload routes (src/upload.ts): realpath confinement into the
 * project root. safe(p) returns the resolved absolute path or throws.
 */
export function workspaceConfiner(root: string, opts: { tilde?: boolean; cwd?: string } = {}) {
  const rootReal = realpathSync(root);
  const tilde = opts.tilde === false ? null : rootReal;
  // relative paths resolve against cwd (a folder inside the root: a session's worktree), else the root
  const base = opts.cwd ?? rootReal;
  return { rootReal, safe: async (p: string) => checkInside(await confinePath(rootReal, base, p, tilde), rootReal, p) };
}

/**
 * The real path of `cwd` when it is an existing folder inside the project root `rootReal`, else the root (a session's
 * worktree removed behind its back: its tools fall back to the root instead of failing every call).
 */
export function cwdInside(rootReal: string, cwd: string | undefined): string {
  if (cwd === undefined) return rootReal;
  try {
    const real = realpathSync(cwd);
    return inside(real, rootReal) && statSync(real).isDirectory() ? real : rootReal;
  } catch { return rootReal; }
}

/**
 * The ExecutionEnv handed to tools: file ops confined to the project root + executed in that project's sandbox helper;
 * commands run via the project's shell script. `homePath`: HOME inside the sandbox (default: the root; only a bare
 * agent in tests); with another HOME (a scratch home the file tools cannot see) "~" paths are refused. The env answers
 * `piaynHome` with it (the bash tool's environment).
 * `unconfined` (Stage 4.7c, D220: a host-mode project, src/host-mode.ts): the file tools take any path the user can
 * reach (relative ones against the session's folder, "~" the user's HOME = homePath), the commands' folder may be
 * outside the root too; the env answers `piaynHostMode` true (the preamble says so).
 */
export function createConfinedEnv(root: string, shellPath: string, opts: { fs?: SandboxFs; spillDir?: string; homePath?: string; cwd?: string; contextRoot?: string; unconfined?: boolean; log?: (line: string) => void } = {}) {
  const rootReal0 = realpathSync(root);
  const homePath = opts.homePath ?? rootReal0;
  // the session's folder (Stage 2.3b: its worktree, inside the root); confinement stays the root
  const cwdReal = cwdInside(rootReal0, opts.cwd);
  const confiner = workspaceConfiner(root, { tilde: homePath === rootReal0, cwd: cwdReal });
  const rootReal = confiner.rootReal;
  const safe = opts.unconfined ? hostPathOf(cwdReal, homePath) : confiner.safe;
  const nodeOpts = { cwd: cwdReal, shellPath, shellEnv: toolEnv(homePath) as any };
  // inside the sandbox the root is bound at `root` (the same path unless the root's path has a symlink)
  const inSandbox = mapInto(POSIX_PATHS, rootReal, root);
  const inner: any = new SpillEnv(nodeOpts, opts.spillDir || undefined, opts.log);
  const denied = (path: string, e: any) => err(new FileError("permission_denied", String(e?.message ?? e), path));
  const fs = opts.fs;
  return new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === "piaynHome") return homePath;
      if (prop === "piaynHostMode") return opts.unconfined === true;
      if (prop === "piaynRoot") return rootReal; // the project folder (context-files.ts never reads above it)
      // where the context files' walk stops (a worktree's own top folder: its AGENTS.md, not the root's copy too; the
      // root's file is still read when the worktree top has none, context-files.ts find)
      // (only while the cwd is inside it: a worktree gone behind the session's back falls back to the root for both)
      if (prop === "piaynContextRoot") return opts.contextRoot !== undefined && inside(cwdReal, opts.contextRoot) ? opts.contextRoot : rootReal;
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const name = String(prop);
      const f = confined(target, name, value);
      return READ_METHODS.includes(name) ? builtinRead(target, value, f, cwdReal) : f;
    },
  });
  /** The method `name` of the inner env as the tools get it: paths confined to the project root, run in its sandbox. */
  function confined(target: any, name: string, value: any) {
      if (PATH_METHODS.includes(name)) {
        return async (path: string, ...rest: unknown[]) => {
          let s: string;
          try { s = await safe(path); } catch (e) { return denied(path, e); }
          if (!fs) return value.call(target, s, ...rest);
          return toResult(await fs.call(name, [s, ...rest.slice(0, -1)]));
        };
      }
      if (name === "openBinaryReader") {
        return async (path: string, options: unknown, context: unknown) => {
          let s: string;
          try { s = await safe(path); } catch (e) { return denied(path, e); }
          if (!fs) return value.call(target, s, options, context);
          const r = await fs.openReader(s, options);
          if (!r.ok) return toResult(r);
          const { lease } = r;
          const h = lease.handle;
          return ok({
            info: async () => toResult(await lease.call("r.info", [h])),
            read: async (offset: number, length: number) => toResult(await lease.call("r.read", [h, offset, length])),
            scanLines: async (o: unknown) => toResult(await lease.call("r.scanLines", [h, o])),
            close: async () => { await lease.close(); },
          });
        };
      }
      if (name === "renameFile") {
        return async (a: string, b: string, ...rest: unknown[]) => {
          let sa: string, sb: string;
          try { sa = await safe(a); sb = await safe(b); } catch (e) { return denied(`${a} -> ${b}`, e); }
          if (!fs) return value.call(target, sa, sb, ...rest);
          return toResult(await fs.call("renameFile", [sa, sb]));
        };
      }
      if (name === "openTextLineReader" || name === "openDirReader" || name === "watch") {
        return async () => err(new FileError("not_supported", `${name} is disabled in piayn`));
      }
      if (name === "joinPath") return value.bind(target);
      if (name === "createTempDir") {
        return (prefix: unknown, context: unknown) => safeNamePart(prefix) ? value.call(target, prefix, context) : err(new FileError("permission_denied", "invalid temp prefix"));
      }
      if (name === "createTempFile") {
        return (o: any, context: unknown) => safeNamePart(o?.prefix) && safeNamePart(o?.suffix) ? value.call(target, o, context) : err(new FileError("permission_denied", "invalid temp file name"));
      }
      if (name === "exec") {
        // argv form would bypass the shell (and thus the sandbox): quote it into a shell command instead.
        // The sandbox shell starts at the root (bwrap --chdir): a session working elsewhere (its worktree) gets a cd
        // first, to the env's cwd or a folder inside the root the caller asked for (else the env's cwd).
        return (command: string | readonly string[], options: any, context: any) => {
          let cmd = typeof command === "string" ? command : command.map(q).join(" ");
          let dir = cwdReal;
          if (typeof options?.cwd === "string") {
            try { const real = realpathSync(resolve(cwdReal, options.cwd)); if ((opts.unconfined || inside(real, rootReal)) && statSync(real).isDirectory()) dir = real; } catch {}
          }
          // (a host-mode project, Stage 4.7c: the folder as it is, inside the root or not)
          if (dir !== rootReal) cmd = `cd -- ${q(opts.unconfined ? dir : inSandbox(dir))} || exit 1\n${cmd}`;
          return value.call(target, cmd, { ...(options ?? {}), cwd: rootReal }, context);
        };
      }
      return value.bind(target);
  }
}

/**
 * A host-mode project's path check (Stage 4.7c): none — the path as the user means it, absolute ("~" the user's HOME,
 * relative ones against `cwd`). Only a path that is not a string or holds NUL is refused.
 */
function hostPathOf(cwd: string, home: string): (p: string) => Promise<string> {
  return async (p: string) => {
    if (typeof p !== "string" || p.includes("\0")) throw new Error("invalid path");
    return resolve(cwd, /^~(?=$|\/)/.test(p) ? p.replace(/^~(?=$|\/)/, home) : p);
  };
}

/**
 * An SSH remote project's env (Stage 3.9m, src/ssh/env.ts) with read methods that also answer the built-in package
 * from this machine (builtinRead over a local NodeExecutionEnv): the skill's own files are piayn's, the project's on
 * its host. `cwd`: where a relative path resolves (the remote session's folder; "/" for a Windows host: only the
 * mount's absolute paths).
 */
export function withBuiltinReads<T extends Record<string, any>>(env: T, cwd: string): T {
  const local: any = new NodeExecutionEnv({ cwd: "/" } as any);
  for (const name of READ_METHODS) {
    const regular = env[name];
    if (typeof regular !== "function" || typeof local[name] !== "function") continue;
    (env as any)[name] = builtinRead(local, local[name], regular.bind(env), cwd);
  }
  return env;
}

/** The file tools' methods that only read: they may also read the built-in read-only folder (builtinRead). */
const READ_METHODS = ["absolutePath", "canonicalPath", "readTextFile", "readTextLines", "readBinaryFile", "fileInfo", "listDir", "exists", "openBinaryReader"];

/**
 * A path under ARCHIFY_MOUNT (absolute, or relative to `cwd`; normalized) as the host path of the built-in Archify
 * package (src/archify.ts), when it stays inside the package by realpath (a missing one: by its normalized path, so the
 * read reports it missing); undefined for any other path or with no package.
 */
export function builtinPath(path: string, cwd: string): { host: string; pkg: string } | undefined {
  const full = resolve(cwd, path);
  if (!inside(full, ARCHIFY_MOUNT)) return undefined;
  const pkg = archifyReal();
  if (!pkg) return undefined;
  const host = join(pkg, relative(ARCHIFY_MOUNT, full));
  let real = host;
  try { real = realpathSync(host); } catch {}
  return inside(real, pkg) ? { host: real, pkg } : undefined;
}

/**
 * A read method that answers a path under ARCHIFY_MOUNT from the host copy (piayn's own read-only files: no sandbox
 * helper, no project confinement), host paths in the answer named as the sandbox sees them; any other path goes to
 * `regular` (the confined method). Writes under the mount stay refused (outside the project).
 */
function builtinRead(target: any, value: any, regular: (...a: any[]) => any, cwd: string) {
  return async (path: unknown, ...rest: unknown[]) => {
    const b = typeof path === "string" ? builtinPath(path, cwd) : undefined;
    if (!b) return regular(path, ...rest);
    const named = (v: any): any => typeof v === "string" ? (inside(v, b.pkg) ? join(ARCHIFY_MOUNT, relative(b.pkg, v)) : v)
      : Array.isArray(v) ? v.map(named) : v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, named(x)])) : v;
    const r = await value.call(target, b.host, ...rest);
    if (r && typeof r === "object" && "ok" in r) return r.ok ? ok(named(r.value)) : err(new FileError(r.error?.code ?? "unknown", String(r.error?.message ?? "").split(b.pkg).join(ARCHIFY_MOUNT), path as string));
    return r;
  };
}
