/**
 * The SSH unsafe-project guard (Stage 3.9c, D162; the wiki's SSH remote projects design §5.6, Q9, T3): before every
 * ssh the server runs that reads a config (a master, `-G`, a hop's chain, the scan), no LOCAL project may hold a folder
 * that ssh depends on — an agent in that project could change the config (a ProxyCommand, a Match exec, an Include),
 * a program or library it runs, a key or known_hosts file, or reach the master's control socket, and the next ssh would
 * run its change on this machine.
 *
 * The machinery is src/github.ts's (sensitiveHostPaths' folders: $PIAYN_HOME, XDG_RUNTIME_DIR, D-Bus, tmux; every
 * match by unsafeProjects, the 3.7x rule that a latch is decided from all of them; projectInside), with the SSH list:
 * the static config scan's folders (src/ssh/config-scan.ts), the agent socket's folder, the ssh and sftp binaries'
 * folders (and their targets'), the piayn app folder (the remote helper bundle's source, review S13), and the SSH data
 * and run folders (a project inside data/ssh or data/run/ssh is refused too). A config the scan cannot check is a
 * config_error. Local projects only (ProjectStore.list(): a remote project's path is not this machine's).
 *
 * Channels and -O read no config: before them only $PIAYN_HOME is checked again (homeCheck: the control sockets).
 * Nothing is cached: the project list, the links and the config are read at each check.
 */
import { join } from "node:path";
import { projectInside, sensitiveHostPaths, unsafeProjects, type GuardedProject, type HostPath, type UnsafeProject } from "../github.ts";
import { scanSshConfig } from "./config-scan.ts";
import { SSH_PATHS } from "./types.ts";

export type SshGuardOptions = {
  /** $PIAYN_HOME */
  home: string;
  /** the piayn checkout the server runs from */
  appDir: string;
  /** the local projects, read at each check (ProjectStore.list) */
  projects: () => readonly GuardedProject[];
  /** the server's environment (the agent socket, XDG_RUNTIME_DIR, D-Bus, tmux, ${VAR} of the config) */
  env: Record<string, string | undefined>;
  /** the account's pw_dir and name (what ~ and %u are to ssh) */
  userHome: string;
  user: string;
  /** PIAYN_SSH_CONFIG when set */
  config?: string;
  /** the clients' paths as found and their realpaths (read at each check) */
  binaries: () => readonly (string | undefined)[];
  uid?: number;
};

export type GuardAnswer =
  | { ok: true }
  | { ok: false; reason: "unsafe_project"; params: UnsafeProject }
  | { ok: false; reason: "config_error"; detail: string };

export type SshGuard = {
  /** Before a config-reading spawn: the full check. */
  check(): GuardAnswer;
  /** Before a channel or -O: $PIAYN_HOME (and the SSH folders) only. */
  homeCheck(): GuardAnswer;
  /** The folders the full check compares (tests, the log). */
  folders(): { list: HostPath[]; error?: string; matchExec: boolean };
};

export function createSshGuard(o: SshGuardOptions): SshGuard {
  const run = join(o.home, SSH_PATHS.run), data = join(o.home, "data", "ssh");
  const own: HostPath[] = [{ path: data, what: "piayn's SSH folder" }, { path: run, what: "piayn's SSH run folder" }];
  const folders = () => {
    const scan = scanSshConfig({ file: o.config, home: o.userHome, user: o.user, env: o.env, cwd: run });
    const extra: HostPath[] = [...scan.folders, { path: o.appDir, what: "the piayn app folder" }, ...own];
    const sock = o.env.SSH_AUTH_SOCK;
    if (sock && sock.startsWith("/")) extra.push({ path: join(sock, ".."), what: "the ssh agent socket's folder" });
    for (const b of o.binaries()) if (b && b.startsWith("/")) extra.push({ path: join(b, ".."), what: "the ssh client's folder" });
    const list = sensitiveHostPaths({ home: o.home, envs: [o.env], binaries: [], uid: o.uid, extra });
    return { list, error: scan.error, matchExec: scan.matchExec };
  };
  const answer = (all: UnsafeProject[], inside: UnsafeProject | undefined): GuardAnswer => {
    const u = all[0] ?? inside;
    return u ? { ok: false, reason: "unsafe_project", params: u } : { ok: true };
  };
  return {
    check: () => {
      const f = folders();
      const projects = o.projects();
      // a project holding a folder wins over a config error: the owner can fix that one without reading the config
      const unsafe = answer(unsafeProjects(projects, f.list), projectInside(projects, own));
      if (!unsafe.ok) return unsafe;
      return f.error ? { ok: false, reason: "config_error", detail: f.error } : { ok: true };
    },
    homeCheck: () => {
      const projects = o.projects();
      const list = sensitiveHostPaths({ home: o.home, envs: [], binaries: [], extra: own });
      return answer(unsafeProjects(projects, list), projectInside(projects, own));
    },
    folders,
  };
}
