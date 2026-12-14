// The commands' shell and environment (Stage 6.3n, D348: moved out of src/sandbox.ts, gone since Stage 6.4e, D351): the tool environment (toolEnv: the bash tool's, run()'s and spawnLong()'s, the base of a
// project command's), every local project's command environment (hostToolEnv, HOST_PATH, HOST_ENV_PASS: src/host-mode.ts
// until Stage 6.6o, which moved them here as they were), a project's shell script (hostShellScript, its pidfile folder
// hostPidDir, its entry entry-host.sh). (Stage 10.5b c2, D512) The file helpers start with nothing in front of them any
// more (src/fs-pool.ts hostHelper); the commands' PATH is per OS (src/platform/path-env.ts hostPath).
//
// (Stage 6.5a, D353) The host mode itself is gone — the switch "host-projects" (Settings > Extensions), the decision
// and its guards (the data folder, the HOME, overlapping projects), POST /api/projects/:id/sandbox and the rows'
// `sandbox`; since Stage 7.0d (D377) projects.json's sandboxOff too (src/projects.ts neither reads nor writes it back).
// extensions.json's "host-projects" stays in the file, unlisted, as any choice of an id no switch has
// (src/features/extensions.ts).
import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { utf8Locale } from "./platform/index.ts";
import { hostPath } from "./platform/path-env.ts";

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

/**
 * The tool environment with `home` as HOME (the base of what hostToolEnv, below, gives every project's commands).
 * (Stage 11.6e, D579) TZ only when the server has one (a service has none: the system's zone, /etc/localtime — not
 * the Korean default the sandbox needed); LANG the UTF-8 locale this OS has (src/platform/index.ts utf8Locale).
 */
export function toolEnv(home: string): Record<string, string> {
  return { PATH: HOST_PATH, HOME: home, LANG: utf8Locale(), TERM: "dumb", ...(process.env.TZ ? { TZ: process.env.TZ } : {}) };
}

// The environment of every local project's commands (Stage 4.7c, D220: once a host-mode project's; Stage 6.4a, D351:
// every local project's tools run on this computer as the server's user, with the user's real HOME, the host's network
// and every path the user can reach): hostToolEnv, the PATH and the server's variables they get (HOST_PATH,
// HOST_ENV_PASS). src/project-runner.ts gives it to every project's shell (hostShellScript, below) and file helpers.

/**
 * The PATH of a project's command (as toolEnv's), so the same programs answer. (Stage 10.5b c2, D513) Per OS, read once:
 * Linux the fixed list it always was, macOS /etc/paths and /etc/paths.d with Homebrew's /opt/homebrew in front
 * (src/platform/path-env.ts hostPath); (Stage 11.1q, D573) the server's own PATH's absolute entries in front of either.
 */
export const HOST_PATH = hostPath();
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
  const env: Record<string, string> = { PATH: HOST_PATH, HOME: home, LANG: utf8Locale(), TERM: "dumb", ...(from.TZ ? { TZ: from.TZ } : {}) };
  if (user && SAFE_VALUE.test(user)) { env.USER = user; env.LOGNAME = user; }
  for (const k of HOST_ENV_PASS) { const v = from[k]; if (typeof v === "string" && SAFE_VALUE.test(v)) env[k] = v; }
  return env;
}

/**
 * A project's shell (Stage 4.7c, D220: a host-mode project's then; Stage 6.4a, D351: every local project's):
 * "$0 -c <command>" as the sandbox's was, but no bwrap:
 * the command runs on this computer in the folder it is started in, with exactly `env` (env -i: none of the server's
 * variables; the runners put the server's marker PIAYN_RUN=<nonce> in it, src/project-runner.ts), through
 * entry-host.sh (the server's umask, as it was started: piayn sets none, Stage 11.3f, D571). (Stage 10.5b, D513: the same script on Linux and macOS — it reads no kernel process file and starts no session or
 * parent-death helper.) It
 * leads its own process group and session because whoever starts it spawns it detached (run(), spawnLong(), pi-durable's
 * bash tool: tests/lifeline.test.ts pins it), and it writes its PID to <pgidDir>/host/<project id>/<pid> at once — the
 * pidfile's mtime is when that process started (src/platform/proc.ts samePidfile). What it leaves is ended by the
 * lifeline when the server dies, by the next start, and by ProjectRunners when the project is removed or the server
 * stops (src/reap.ts reapAll: its group, what is below it, what the lifeline saw, the marker). It calls no ps (one is
 * ~20 ms: every git the server runs goes through here). run() / spawnLong() and the bash tool all start commands
 * through it. (Stage 7.0a, D375: get() rewrites a script whose text changed, writeHostFiles writes entry-host.sh at
 * every start.) (Stage 12.1v, D624) Of the caller's environment one variable crosses: PIAYN_SESSION_TMP (a session's
 * temporary folder, src/session-tmp.ts; the bash tool puts it in) becomes TMPDIR, TMP and TEMP — the server's own
 * commands never set it.
 */
export function hostShellScript(runDir: string, pgidDir: string, env: Record<string, string>, id: string): string {
  const pairs = Object.entries(env).map(([k, v]) => q(`${k}=${v}`)).join(" ");
  return `#!/bin/bash
# Generated by piayn. A local project's shell: "$0 -c <command>" on this computer as it is.
printf '%s\\n' "$$" > ${q(hostPidDir(pgidDir, id))}/$$
exec /usr/bin/env -i ${pairs} \${PIAYN_SESSION_TMP:+"TMPDIR=$PIAYN_SESSION_TMP" "TMP=$PIAYN_SESSION_TMP" "TEMP=$PIAYN_SESSION_TMP"} /bin/bash ${q(join(runDir, "entry-host.sh"))} "$@"
`;
}
/** Where a local project's shell records its sessions (Stage 4.7c; a folder reapProcessGroups' file loop skips). */
export const hostPidDir = (pgidDir: string, id: string) => join(pgidDir, "host", id);
const ENTRY_HOST_SH = `#!/bin/bash
# Generated by piayn. The entry of every local project's shell: bash on this computer, the server's umask as it was started (files the agent writes get the default mode).
exec /bin/bash "$@"
`;
