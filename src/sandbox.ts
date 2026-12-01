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
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { archifyBinds, archifyEnv } from "./archify.ts";
import { designBinds } from "./design/mounts.ts";
import { lspBinds } from "./lsp/bundle.ts";
import { ENTRY_HOST_SH, pdeathPrefix, shellQuote as q, toolEnv } from "./host-shell.ts";
import { FS_CALL_TIMEOUT_MS, HelperPool, type HelperProc, type PoolOptions } from "./fs-pool.ts";
// What stays when the sandbox goes (wave 6.3 track T2, D348) has its own modules; this one exports it again:
export { groupHasMembers, processStartTime, reapHostSessions, reapProcessGroups } from "./reap.ts"; // the reapers (Stage 6.3m)
export { hostPidDir, hostShellScript, pdeathPrefix, TOOL_ENV_ALLOWLIST, toolEnv } from "./host-shell.ts"; // the commands' shell and environment (Stage 6.3n)
export { buildFsHelper, FS_CALL_TIMEOUT_MS, FS_HELPER_MAX, HelperBudget, HelperStartError, ReaderLease } from "./fs-pool.ts"; // the file helper pool (Stage 6.3o)
export type { HelperProc, HelperSpawn, PoolOptions } from "./fs-pool.ts";
export { ownExecFailure, spillFailure } from "./spill-env.ts"; // the spill (Stage 6.3p)
export { builtinPath, confinePath, createConfinedEnv, cwdInside, withBuiltinReads, workspaceConfiner } from "./confined-env.ts"; // the tools' env (Stage 6.3p)

export const PROXY_PORT = 3128;
export type SandboxNet = "proxy" | "allowlist" | "off";
/** Default sandbox network mode: the one line to change (e.g. to "allowlist"). --sandbox-net / PIAYN_SANDBOX_NET override it. */
export const DEFAULT_SANDBOX_NET: SandboxNet = "proxy";

const ETC_FILES = [
  "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/passwd", "/etc/group", "/etc/ssl",
  "/etc/ca-certificates", "/etc/alternatives", "/etc/ld.so.cache", "/etc/localtime", "/etc/os-release", "/etc/mime.types",
];

/** The sandbox's HOME of a project (bound from $PIAYN_HOME/homes/<id>). */
export const SCRATCH_HOME = "/run/piayn/home";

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

/** The local helper: bun in a bwrap sandbox that binds only this project's root (no network). */
function spawnBwrap(helperJs: string, layout: SandboxLayout | undefined): HelperProc {
  if (!layout) throw new Error("file helper: no sandbox layout");
  const args = bwrapArgs({ ...layout, net: "off" }, { ...toolEnv(layout.workspace), HOME: "/tmp" },
    ["--ro-bind", helperJs, "/run/piayn/fs-helper.js"]);
  return Bun.spawn([...pdeathPrefix(), "/usr/bin/env", "-i", bwrapPath(), ...args, process.execPath, "/run/piayn/fs-helper.js", layout.workspace], {
    stdin: "pipe", stdout: "pipe", stderr: "ignore",
  }) as unknown as HelperProc;
}
/**
 * A sandboxed project's file helpers (Stage 6.3o: the pool is src/fs-pool.ts HelperPool): they start in bwrap over
 * helperJs and layout (spawnBwrap) unless `pool.spawn` is given (a host-mode project's helper, a test's).
 */
export class SandboxFs extends HelperPool {
  constructor(private helperJs: string, private layout: SandboxLayout | undefined, log: (s: string) => void = () => {}, timeoutMs = FS_CALL_TIMEOUT_MS, pool: PoolOptions = {}) {
    super(log, timeoutMs, { ...pool, spawn: pool.spawn ?? (async () => spawnBwrap(helperJs, layout)) });
  }
  /** One bwrap helper, outside the pool (tests/fixtures/sandbox-stand-in.ts). */
  private spawnBwrap(): HelperProc { return spawnBwrap(this.helperJs, this.layout); }
}
