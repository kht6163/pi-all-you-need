// The commands' shell and environment (Stage 6.3n, D348: moved out of src/sandbox.ts, gone since Stage 6.4e, D351): the tool environment (toolEnv: the bash tool's, run()'s and spawnLong()'s, the base of a
// project command's), every local project's command environment (hostToolEnv, HOST_PATH, HOST_ENV_PASS: src/host-mode.ts
// until Stage 6.6o, which moved them here as they were), a project's shell script (hostShellScript, its pidfile folder
// hostPidDir, its entry entry-host.sh) and the parent-death prefix of what the server starts (pdeathPrefix).
//
// (Stage 6.5a, D353) The host mode itself is gone — the switch "host-projects" (Settings > Extensions), the decision
// and its guards (the data folder, the HOME, overlapping projects), POST /api/projects/:id/sandbox and the rows'
// `sandbox`. projects.json's sandboxOff is still read and written back as it is (src/projects.ts: an older version
// going back finds its setting) and changes nothing; extensions.json's "host-projects" stays in the file, unlisted
// (src/features/extensions.ts keeps the choices of ids no switch has).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

// shellQuote: any string as one shell word (single quotes); ENTRY_HOST_SH: entry-host.sh (writeHostFiles writes it)
export { ENTRY_HOST_SH, q as shellQuote };

/**
 * (Stage 6.4a) The run folder (700), the pidfile folder (700) and entry-host.sh, which every project's shell script
 * runs (src/project-runner.ts ProjectRunners).
 */
export function writeHostFiles(runDir: string, pgidDir: string): void {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  mkdirSync(pgidDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(runDir, "entry-host.sh"), ENTRY_HOST_SH, { mode: 0o700 });
}

export const TOOL_ENV_ALLOWLIST = ["PATH", "HOME", "LANG", "TERM", "TZ"] as const;

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The tool environment with `home` as HOME (the base of what hostToolEnv, below, gives every project's commands). */
export function toolEnv(home: string): Record<string, string> {
  return {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    HOME: home,
    LANG: "C.UTF-8",
    TERM: "dumb",
    TZ: process.env.TZ ?? "Asia/Seoul",
  };
}

// The environment of every local project's commands (Stage 4.7c, D220: once a host-mode project's; Stage 6.4a, D351:
// every local project's tools run on this computer as the server's user, with the user's real HOME, the host's network
// and every path the user can reach): hostToolEnv, the PATH and the server's variables they get (HOST_PATH,
// HOST_ENV_PASS). src/project-runner.ts gives it to every project's shell (hostShellScript, below) and file helpers.

/** The PATH of a project's command (as toolEnv's), so the same programs answer. */
export const HOST_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/**
 * The server's variables a project's command gets as they are, when set (the user's session: gh's keyring over D-Bus,
 * an ssh agent): nothing else of the server's environment (provider keys, PIAYN_*) ever reaches the tools.
 */
export const HOST_ENV_PASS = ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK"] as const;
const SAFE_VALUE = /^[^\0\n]{1,4096}$/;

/** The environment of a project's command: PATH, the user's HOME, LANG, TERM, TZ, USER / LOGNAME, HOST_ENV_PASS. */
export function hostToolEnv(home: string, from: Record<string, string | undefined> = process.env): Record<string, string> {
  let user = "";
  try { user = userInfo().username; } catch {}
  const env: Record<string, string> = { PATH: HOST_PATH, HOME: home, LANG: "C.UTF-8", TERM: "dumb", TZ: from.TZ ?? "Asia/Seoul" };
  if (user && SAFE_VALUE.test(user)) { env.USER = user; env.LOGNAME = user; }
  for (const k of HOST_ENV_PASS) { const v = from[k]; if (typeof v === "string" && SAFE_VALUE.test(v)) env[k] = v; }
  return env;
}

/**
 * A project's shell (Stage 4.7c, D220: a host-mode project's then; Stage 6.4a, D351: every local project's):
 * "$0 -c <command>" as the sandbox's was, but no bwrap:
 * the command runs on this computer in the folder it is started in, with exactly `env` (env -i: none of the server's
 * variables), under setpriv --pdeathsig KILL when there is one (the server dying kills the leader), through
 * entry-host.sh (umask 022). It leads its own session (setsid) and records "pid pgid starttime" in
 * <pgidDir>/host/<project id>/<pid>: reapHostSessions kills every process still in that session (a background child
 * too, after the leader died) at the next start, and ProjectRunners when the project is removed or the server stops.
 * run() / spawnLong() and the bash tool all start commands through it. (Stage 7.0a, D375: the script's comment line
 * and entry-host.sh's no longer say "sandbox" or "host mode"; get() rewrites a script whose text changed, and
 * writeHostFiles writes entry-host.sh at every start.)
 */
export function hostShellScript(runDir: string, pgidDir: string, env: Record<string, string>, id: string): string {
  const setpriv = existsSync(SETPRIV) ? `${SETPRIV} --pdeathsig KILL -- ` : "";
  const pairs = Object.entries(env).map(([k, v]) => q(`${k}=${v}`)).join(" ");
  return `#!/bin/bash
# Generated by piayn. A local project's shell: "$0 -c <command>" on this computer as it is.
stat=$(cat /proc/$$/stat); rest=\${stat##*) }; read -r -a f <<< "$rest"
if [ "\${f[3]}" != "$$" ]; then exec /usr/bin/setsid -w "$0" "$@"; fi
printf '%s %s %s\\n' "$$" "\${f[2]}" "\${f[19]}" > ${q(hostPidDir(pgidDir, id))}/$$
exec ${setpriv}/usr/bin/env -i ${pairs} /bin/bash ${q(join(runDir, "entry-host.sh"))} "$@"
`;
}
/** Where a local project's shell records its sessions (Stage 4.7c; a folder reapProcessGroups' file loop skips). */
export const hostPidDir = (pgidDir: string, id: string) => join(pgidDir, "host", id);
const SETPRIV = "/usr/bin/setpriv";
/**
 * What goes in front of a program the server starts and that must die with it (Stage 5.8g, D314, for the bwraps then;
 * Stage 6.4b, D351: the file helpers, src/fs-pool.ts hostHelper): util-linux setpriv arms the parent-death signal
 * (SIGKILL), so the program dies with the server from its first instruction on, even a server killed outright. Only
 * that process: what it starts gets no such signal (the projects' commands are their session's: src/reap.ts, and the
 * service's cgroup, D350). Nothing when there is no setpriv (the server's start warns).
 */
export function pdeathPrefix(): string[] {
  return existsSync(SETPRIV) ? [SETPRIV, "--pdeathsig", "KILL", "--"] : [];
}
const ENTRY_HOST_SH = `#!/bin/bash
# Generated by piayn. The entry of every local project's shell: bash on this computer, umask 022 (files the agent writes are normal 644/755 files).
umask 022
exec /bin/bash "$@"
`;
