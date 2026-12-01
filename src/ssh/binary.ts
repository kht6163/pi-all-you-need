/**
 * The host's ssh and sftp clients (Stage 3.9c, D161; the wiki's SSH remote projects design §5.1): found once when the
 * transport starts, run by their realpath and pinned by identity (src/github.ts fileIdentity, the 3.7x `git.real` rule:
 * a found path that is a link in a folder a project could hold would otherwise be swapped by turning the link), version
 * checked with `ssh -V` (>= SSH_MIN_VERSIONS.openssh: every fixed option of §5.2 exists from 8.7). No client: every host
 * is latched client_missing; an old one: client_too_old.
 *
 * Every ssh / sftp the server runs gets the made environment (madeEnv) and the run folder data/run/ssh as its cwd —
 * never the server's own environment (secrets, PIAYN_*, the developer's settings), the gh runner's rule; of it only
 * SSH_AUTH_SOCK and (Stage 6.6d, D359) PATH.
 */
import { existsSync, realpathSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { fileIdentity } from "../github.ts";
import { SSH_ENV, SSH_MIN_VERSIONS } from "./types.ts";

/** A client found: the path as found, the realpath that runs, its identity when found (fileIdentity). */
export type SshBin = { path: string; real: string; identity: string };

/** setpriv (util-linux): `--pdeathsig KILL` makes a master and a channel client die with the server (src/mcp/host.ts). */
export const SETPRIV = "/usr/bin/setpriv";
export const setprivPath = (): string | undefined => (existsSync(SETPRIV) ? SETPRIV : undefined);

const executable = (p: string) => { try { const s = statSync(p); return s.isFile() && (s.mode & 0o111) !== 0; } catch { return false; } };

/**
 * ssh or sftp: the override variable (an absolute path to an executable file: the owner's pick, the tests' fakes) or the
 * name on the server's PATH (absolute entries only: a relative one would be looked up from the server's cwd), then
 * realpath'd and pinned. Undefined: none (an override that is not one counts as none: never a fallback to PATH).
 */
export function findClient(name: "ssh" | "sftp", from: Record<string, string | undefined> = process.env): SshBin | undefined {
  const over = from[name === "ssh" ? SSH_ENV.bin : SSH_ENV.sftp];
  let found: string | undefined;
  if (over !== undefined && over !== "") {
    if (over.startsWith("/") && executable(over)) found = over;
  } else {
    const path = (from.PATH ?? "").split(":").filter((d) => d.startsWith("/")).join(":");
    const w = path ? Bun.which(name, { PATH: path, cwd: "/" }) : null;
    if (w && w.startsWith("/")) found = w;
  }
  if (!found) return undefined;
  let real: string;
  try { real = realpathSync(found); } catch { return undefined; }
  // the real path goes into a ProxyCommand string (the ProxyJump chain, §5.3): plain characters only
  if (!/^\/[A-Za-z0-9._+/-]+$/.test(real)) return undefined;
  const identity = fileIdentity(real);
  return identity ? { path: found, real, identity } : undefined;
}
/** Whether the client is still the file the transport found (a client replaced since is never run: restart the server). */
export const stillPinned = (b: SshBin): boolean => fileIdentity(b.real) === b.identity;

/** `OpenSSH_10.2p1 Ubuntu-…` (ssh -V's line on stderr) -> [10, 2]; undefined: not OpenSSH. */
export function parseVersion(text: string): [number, number] | undefined {
  const m = /OpenSSH_(?:for_Windows_)?(\d+)\.(\d+)/.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}
export function versionOk(v: readonly [number, number]): boolean {
  const [a, b] = SSH_MIN_VERSIONS.openssh;
  return v[0] > a || (v[0] === a && v[1] >= b);
}
export const MIN_VERSION_TEXT = SSH_MIN_VERSIONS.openssh.join(".");

/**
 * The PATH of every ssh / sftp the server runs and of what they start (Stage 6.6d, D359): the server's own, its absolute
 * entries each once (an empty entry, "." or a relative one would be looked up from the run folder), so the owner's
 * config can name a program (a ProxyCommand's `cloudflared`, a Match exec's) as their terminal would find it; then
 * /usr/bin and /bin when it lacks them (never less than before). Until 6.6d it was /usr/bin:/bin always: the static
 * config check (Stage 3.9c, D162) resolved a bare name there, and that check is gone since Stage 6.6c (D358).
 */
export function madePath(from: Record<string, string | undefined> = process.env): string {
  const dirs = (from.PATH ?? "").split(":").filter((d) => d.startsWith("/") && !/\p{Cc}/u.test(d));
  return [...new Set([...dirs, "/usr/bin", "/bin"])].join(":");
}

/**
 * The environment of every ssh / sftp the server runs (§5.1): HOME (the account's pw_dir, not $HOME), USER, LOGNAME,
 * PATH (madePath: the server's), LANG=C, and SSH_AUTH_SOCK when the server has one (the owner's agent). Nothing else of
 * the server's environment. `extra`: the askpass relay's variables (3.9c2), set by the master only.
 */
export function madeEnv(from: Record<string, string | undefined> = process.env, extra: Record<string, string> = {}): Record<string, string> {
  const u = userInfo();
  const env: Record<string, string> = { HOME: u.homedir, USER: u.username, LOGNAME: u.username, PATH: madePath(from), LANG: "C" };
  const sock = from.SSH_AUTH_SOCK;
  if (sock && sock.startsWith("/") && !sock.includes("\0")) env.SSH_AUTH_SOCK = sock;
  return { ...env, ...extra };
}

/** The client as the transport sees it at start: usable, or the latched reason every host gets. */
export type ClientState =
  | { ok: true; ssh: SshBin; sftp?: SshBin; version: string }
  | { ok: false; reason: "client_missing" }
  | { ok: false; reason: "client_too_old"; params: { version: string; min: string } };

/**
 * Finds ssh (and sftp) and checks ssh's version: `ssh -V` run by its realpath with the made env in `cwd` (10 s). A
 * client that does not answer like OpenSSH is missing; an older one is too old.
 */
export async function checkClient(o: { from?: Record<string, string | undefined>; cwd: string }): Promise<ClientState> {
  const from = o.from ?? process.env;
  const ssh = findClient("ssh", from);
  if (!ssh) return { ok: false, reason: "client_missing" };
  let text = "";
  try {
    const p = Bun.spawn([ssh.real, "-V"], { cwd: o.cwd, env: madeEnv(from), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, 10_000);
    const [out, err] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text(), p.exited]);
    clearTimeout(t);
    text = `${err}\n${out}`.slice(0, 4096);
  } catch { return { ok: false, reason: "client_missing" }; }
  const v = parseVersion(text);
  if (!v) return { ok: false, reason: "client_missing" };
  const version = v.join(".");
  if (!versionOk(v)) return { ok: false, reason: "client_too_old", params: { version, min: MIN_VERSION_TEXT } };
  return { ok: true, ssh, sftp: findClient("sftp", from), version };
}
