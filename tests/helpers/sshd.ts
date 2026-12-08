// A private sshd for the SSH tests that need a real OpenSSH (Stage 3.9a, D167; the wiki's SSH remote projects design
// §10; the feasibility spike's setup.sh is its model). It runs /usr/sbin/sshd -D as this user (no root, no PAM) on
// 127.0.0.1 and a free port, with its own host key, client key, authorized_keys, known_hosts and a client config (the
// SSH_CONFIG_MARK file a server gets as PIAYN_SSH_CONFIG). The client config names every file ssh would otherwise take
// from ~/.ssh (UserKnownHostsFile, GlobalKnownHostsFile, IdentityFile with IdentitiesOnly, IdentityAgent none): -F alone
// still reads ~/.ssh/known_hosts and id_* (review I19). A ForceCommand wrapper gives every session a fake remote home
// (HOME, the cwd, SHELL): nothing a test runs "remotely" writes to the developer's home. Skip the test when sshdAvailable
// is false.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { freePort } from "./server.ts";
import { SSH_CONFIG_MARK, sshCallEnv } from "./ssh.ts";

export const SSHD = "/usr/sbin/sshd";
export const REAL_SSH = "/usr/bin/ssh";
const KEYGEN = "/usr/bin/ssh-keygen";
/** sftp-server: Debian's OpenSSH package, or macOS' (Stage 10.6e) */
const SFTP_SERVER = ["/usr/lib/openssh/sftp-server", "/usr/libexec/sftp-server"].find((f) => existsSync(f)) ?? "/usr/lib/openssh/sftp-server";
/** Whether this machine can run a private sshd (OpenSSH server, client and ssh-keygen installed). */
export const sshdAvailable = existsSync(SSHD) && existsSync(REAL_SSH) && existsSync(KEYGEN);

export type SshdOptions = {
  /** the alias in the client config (default piayn-sshd-<n>) */
  alias?: string;
  /** write the host key into the client's known_hosts (default true; false: a host seen for the first time) */
  knownHost?: boolean;
  /** sshd MaxSessions (default 10) */
  maxSessions?: number;
  /** the account's shell in the fake remote home (SHELL and what runs a command) */
  shell?: "sh" | "bash";
  /** junk the session prints on stdout before the command (as a .bashrc may) */
  motd?: boolean;
  /** the client key's passphrase (default none) */
  passphrase?: string;
  /** reach this sshd through another one (ProxyJump): the client config holds both hosts */
  via?: PrivateSshd;
  /** (Stage 7.6e) more sshd_config lines, e.g. "AllowTcpForwarding no" (a host that refuses forwardings) */
  extra?: string[];
};

export type PrivateSshd = {
  kind: "sshd";
  /** the ssh to run (PIAYN_SSH) */
  bin: string;
  alias: string;
  port: number;
  dir: string;
  /** the client config (PIAYN_SSH_CONFIG) */
  config: string;
  /** its Host block (for a config that reaches another sshd through this one) */
  hostBlock: string;
  /** the fake remote home every session gets */
  home: string;
  knownHosts: string;
  clientKey: string;
  /** the host key's public line ("ssh-ed25519 AAAA...") */
  hostKey: string;
  /** what sshd logged (LogLevel VERBOSE) */
  log: () => string;
  /** an ssh call against it with the test's own made env: [stdout, stderr, exit code] */
  ssh: (args: string[], o?: { stdin?: string; timeoutMs?: number }) => Promise<{ out: string; err: string; code: number }>;
  stop: () => Promise<void>;
};

let n = 0;
const run = (argv: string[]) => {
  const p = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`${argv[0]} failed: ${p.stderr.toString()}`);
  return p.stdout.toString();
};
const portOpen = (port: number) => new Promise<boolean>((res) => {
  const s = connect({ host: "127.0.0.1", port });
  s.on("connect", () => { s.destroy(); res(true); });
  s.on("error", () => res(false));
});

/** Starts a private sshd under `root` (a tmpHome); stop() it in afterAll. */
export async function privateSshd(root: string, o: SshdOptions = {}): Promise<PrivateSshd> {
  if (!sshdAvailable) throw new Error("privateSshd: no OpenSSH server on this machine (check sshdAvailable first)");
  const id = `${process.pid}-${++n}`;
  const alias = o.alias ?? `piayn-sshd-${id}`;
  const dir = join(root, `sshd-${id}`);
  const keys = join(dir, "keys"), home = join(dir, "home");
  mkdirSync(keys, { recursive: true, mode: 0o700 });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  run([KEYGEN, "-q", "-t", "ed25519", "-N", "", "-C", "piayn-test-host", "-f", join(keys, "host")]);
  run([KEYGEN, "-q", "-t", "ed25519", "-N", o.passphrase ?? "", "-C", "piayn-test-client", "-f", join(keys, "client")]);
  writeFileSync(join(keys, "authorized_keys"), readFileSync(join(keys, "client.pub")), { mode: 0o600 });
  const hostKey = readFileSync(join(keys, "host.pub"), "utf8").trim().split(/\s+/).slice(0, 2).join(" ");
  const shell = o.shell === "bash" ? "/bin/bash" : "/bin/sh";
  const force = join(dir, "session.sh");
  writeFileSync(force, [
    "#!/bin/sh",
    "# every session of the private sshd: the fake remote home, the account's shell; sftp goes to sftp-server",
    `HOME='${home}'; SHELL='${shell}'; export HOME SHELL`,
    'cd "$HOME" || exit 1',
    `case "$SSH_ORIGINAL_COMMAND" in internal-sftp|sftp|*/sftp-server) exec '${SFTP_SERVER}' ;; esac`,
    o.motd ? "printf 'Welcome to the private sshd!\\nLast login: never\\n'" : "",
    `exec '${shell}' -c "$SSH_ORIGINAL_COMMAND"`,
    "",
  ].join("\n"), { mode: 0o700 });
  const me = process.env.USER ?? run(["/usr/bin/id", "-un"]).trim();
  const hostBlock = (port: number) => [
    `Host ${alias}`, "  HostName 127.0.0.1", `  Port ${port}`, `  User ${me}`, `  IdentityFile ${join(keys, "client")}`,
    "  IdentitiesOnly yes", "  IdentityAgent none", `  UserKnownHostsFile ${join(keys, "known_hosts")}`, "  GlobalKnownHostsFile /dev/null",
    ...(o.via ? [`  ProxyJump ${o.via.alias}`] : []), "",
  ].join("\n");
  const logs: string[] = [];
  for (let attempt = 1; ; attempt++) {
    const port = freePort();
    writeFileSync(join(dir, "sshd_config"), [
      `Port ${port}`, "ListenAddress 127.0.0.1", `HostKey ${join(keys, "host")}`, `AuthorizedKeysFile ${join(keys, "authorized_keys")}`,
      "PidFile none", "UsePAM no", "StrictModes no", "PasswordAuthentication no", "KbdInteractiveAuthentication no",
      "PubkeyAuthentication yes", `MaxSessions ${o.maxSessions ?? 10}`, "LogLevel VERBOSE", "PerSourcePenalties no",
      "X11Forwarding no", "PermitUserEnvironment no", ...(o.extra ?? []), `ForceCommand ${force}`, "Subsystem sftp internal-sftp", "",
    ].join("\n"));
    const p = Bun.spawn([SSHD, "-D", "-e", "-f", join(dir, "sshd_config")], { stdout: "ignore", stderr: "pipe", env: { PATH: "/usr/bin:/bin" } });
    (async () => { for await (const c of p.stderr as ReadableStream<Uint8Array>) logs.push(new TextDecoder().decode(c)); })();
    let up = false;
    for (let i = 0; i < 100 && p.exitCode === null; i++) { if (await portOpen(port)) { up = true; break; } await Bun.sleep(30); }
    if (!up) {
      p.kill("SIGKILL");
      if (attempt < 3) continue;
      throw new Error(`private sshd did not start: ${logs.join("")}`);
    }
    // known_hosts: this host (unless a first sight is wanted), and the hop's when it goes through one
    const kh = [...(o.knownHost === false ? [] : [`[127.0.0.1]:${port} ${hostKey}`]), ...(o.via ? [readFileSync(o.via.knownHosts, "utf8").trim()] : [])];
    writeFileSync(join(keys, "known_hosts"), kh.filter(Boolean).map((l) => `${l}\n`).join(""), { mode: 0o600 });
    const block = hostBlock(port);
    // a hop's own block keeps its own known_hosts file; this config uses one list (the hop's lines were copied above)
    const via = o.via ? o.via.hostBlock.replace(/UserKnownHostsFile .*/, `UserKnownHostsFile ${join(keys, "known_hosts")}`) : "";
    const config = join(dir, "client_config");
    writeFileSync(config, `${SSH_CONFIG_MARK}\n${block}${via}`, { mode: 0o600 });
    const sshd: PrivateSshd = {
      kind: "sshd", bin: REAL_SSH, alias, port, dir, config, hostBlock: block, home, knownHosts: join(keys, "known_hosts"), clientKey: join(keys, "client"), hostKey,
      log: () => logs.join(""),
      ssh: async (args, so = {}) => {
        const c = Bun.spawn([REAL_SSH, "-F", config, "-o", "BatchMode=yes", ...args], { cwd: dir, env: sshCallEnv(join(dir, "client-home")), stdin: so.stdin === undefined ? "ignore" : new TextEncoder().encode(so.stdin), stdout: "pipe", stderr: "pipe" });
        const t = setTimeout(() => c.kill("SIGKILL"), so.timeoutMs ?? 15_000);
        const [o1, e1, code] = await Promise.all([new Response(c.stdout as any).text(), new Response(c.stderr as any).text(), c.exited]);
        clearTimeout(t);
        return { out: o1, err: e1, code };
      },
      stop: async () => { p.kill("SIGTERM"); await Promise.race([p.exited, Bun.sleep(3000).then(() => p.kill("SIGKILL"))]); },
    };
    return sshd;
  }
}
