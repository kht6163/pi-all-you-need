// The commands' shell and environment (Stage 6.3n, D348: moved out of src/sandbox.ts, gone since Stage 6.4e, D351): the tool environment (toolEnv: the bash tool's, run()'s and spawnLong()'s, the base of a
// project command's), every local project's command environment (hostToolEnv, HOST_PATH, HOST_ENV_PASS: src/host-mode.ts
// until Stage 6.6o, which moved them here as they were), a project's shell script (hostShellScript, its pidfile folder
// hostPidDir, its entry entry-host.sh) and the parent-death prefix of the file helpers (pdeathPrefix; Stage 10.5b's c2
// removes it).
//
// (Stage 6.5a, D353) The host mode itself is gone — the switch "host-projects" (Settings > Extensions), the decision
// and its guards (the data folder, the HOME, overlapping projects), POST /api/projects/:id/sandbox and the rows'
// `sandbox`; since Stage 7.0d (D377) projects.json's sandboxOff too (src/projects.ts neither reads nor writes it back).
// extensions.json's "host-projects" stays in the file, unlisted, as any choice of an id no switch has
// (src/features/extensions.ts).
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
 * variables; the runners put the server's marker PIAYN_RUN=<nonce> in it, src/project-runner.ts), through
 * entry-host.sh (umask 022). (Stage 10.5b, D513: the same script on Linux and macOS — no /proc, setsid or setpriv.) It
 * leads its own process group and session because whoever starts it spawns it detached (run(), spawnLong(), pi-durable's
 * bash tool: tests/lifeline.test.ts pins it), and it writes its PID to <pgidDir>/host/<project id>/<pid> at once — the
 * pidfile's mtime is when that process started (src/platform/proc.ts samePidfile). What it leaves is ended by the
 * lifeline when the server dies, by the next start, and by ProjectRunners when the project is removed or the server
 * stops (src/reap.ts reapAll: its group, what is below it, what the lifeline saw, the marker). It calls no ps (one is
 * ~20 ms: every git the server runs goes through here). run() / spawnLong() and the bash tool all start commands
 * through it. (Stage 7.0a, D375: get() rewrites a script whose text changed, writeHostFiles writes entry-host.sh at
 * every start.)
 */
export function hostShellScript(runDir: string, pgidDir: string, env: Record<string, string>, id: string): string {
  const pairs = Object.entries(env).map(([k, v]) => q(`${k}=${v}`)).join(" ");
  return `#!/bin/bash
# Generated by piayn. A local project's shell: "$0 -c <command>" on this computer as it is.
printf '%s\\n' "$$" > ${q(hostPidDir(pgidDir, id))}/$$
exec /usr/bin/env -i ${pairs} /bin/bash ${q(join(runDir, "entry-host.sh"))} "$@"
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
