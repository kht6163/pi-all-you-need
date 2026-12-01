// The environment of every local project's commands (Stage 4.7c, D220: once a host-mode project's; Stage 6.4a, D351:
// every local project's tools run on this computer as the server's user, with the user's real HOME, the host's network
// and every path the user can reach): hostToolEnv, the PATH and the server's variables they get (HOST_PATH,
// HOST_ENV_PASS). src/project-sandbox.ts gives it to every project's shell (src/host-shell.ts) and file helpers.
//
// Stage 6.5a (D353): the host mode itself is gone — the switch "host-projects" (Settings > Extensions), the decision
// and its guards (the data folder, the HOME, overlapping projects), POST /api/projects/:id/sandbox and the rows'
// `sandbox`. projects.json's sandboxOff is still read and written back as it is (src/projects.ts: an older version
// going back finds its setting) and changes nothing; extensions.json's "host-projects" stays in the file, unlisted
// (src/features/extensions.ts keeps the choices of ids no switch has).
import { userInfo } from "node:os";

/** The PATH of a project's command (as src/host-shell.ts toolEnv's), so the same programs answer. */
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
