/**
 * The SSH config guard (Stage 3.9c, D162; the wiki's SSH remote projects design §5.6, Q9): before every ssh the server
 * runs that reads a config (a master, `-G`, a hop's chain, the scan), the static read of the owner's config
 * (src/ssh/config-scan.ts: runs nothing) must be able to check it; a config it cannot (a program it cannot resolve to
 * an absolute file, a shell construct, an Include past its caps, a file that is not a regular one …) is config_error,
 * and every host waits until it is fixed. Nothing is cached: the config is read at each check.
 *
 * No project is compared any more (Stage 6.6a, D355; D354 did the same for gh, push and MCP): until then a LOCAL
 * project holding a folder ssh depends on ($PIAYN_HOME, ~/.ssh, a config's folders and programs, the agent socket's and
 * the clients' folders, piayn's SSH folders) latched every host unsafe_project, as a SANDBOXED agent could have changed
 * through its project folder what the next ssh would run on this machine. Since Stage 6.4a (D351) every project's agent
 * runs on this computer as the server's user, with the real HOME, SSH_AUTH_SOCK and every path the user can reach
 * (D348): it can write ~/.ssh, the config and $PIAYN_HOME whatever the list says, so the comparison protected nothing and
 * only stopped SSH while a project at ~ or / was listed. (A process that reaches only a project's folder, such as an
 * approved MCP server in docker with it mounted, already reaches this computer's execution through the folder's
 * contents: the server's git and the agent's commands run there; D354 took the same for MCP.) What keeps the server's
 * own ssh narrow stays: the fixed argv (src/ssh/argv.ts allowedSshArgs), the environment built from nothing (binary.ts
 * madeEnv), the pinned clients, the socket path's length, the approved `-G` hash, remote_is_server. (The reason
 * unsafe_project and the code ssh_unsafe_project are still listed, never made: the next name clean-up.)
 */
import { join } from "node:path";
import { scanSshConfig } from "./config-scan.ts";
import { SSH_PATHS } from "./types.ts";

export type SshGuardOptions = {
  /** $PIAYN_HOME (ssh's cwd, data/run/ssh: where a relative IdentityFile is taken from) */
  home: string;
  /** the server's environment (${VAR} of the config) */
  env: Record<string, string | undefined>;
  /** the account's pw_dir and name (what ~ and %u are to ssh) */
  userHome: string;
  user: string;
  /** PIAYN_SSH_CONFIG when set */
  config?: string;
};

export type GuardAnswer = { ok: true } | { ok: false; reason: "config_error"; detail: string };

export type SshGuard = {
  /** Before a config-reading spawn: the config's static check. */
  check(): GuardAnswer;
};

export function createSshGuard(o: SshGuardOptions): SshGuard {
  const run = join(o.home, SSH_PATHS.run);
  return {
    check: () => {
      const scan = scanSshConfig({ file: o.config, home: o.userHome, user: o.user, env: o.env, cwd: run });
      return scan.error ? { ok: false, reason: "config_error", detail: scan.error } : { ok: true };
    },
  };
}
