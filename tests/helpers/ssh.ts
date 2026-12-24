// SSH for tests (Stage 3.9a, D167; the wiki's SSH remote projects design §10): the fake ssh (tests/fixtures/fake-ssh)
// behind a wrapper that carries its settings, and the one place a test server gets PIAYN_SSH / PIAYN_SSH_CONFIG /
// PIAYN_SSH_SELF (sshEnv). A test never reaches ~/.ssh or a real host: the fake runs every "remote" command on this
// machine in a fake remote home, and the private sshd (tests/helpers/sshd.ts) listens on 127.0.0.1 only with its own
// keys and config. tests/helpers.test.ts checks that no other test file gives these variables a value.
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { psBin } from "../../src/platform/index.ts";
import type { HelperRuntime } from "../../src/ssh/helper-client.ts";
import { ROOT } from "./env.ts";

/** The fake ssh client (a bun script; run it through fakeSsh's wrapper so that its settings reach it from a server). */
export const FAKE_SSH = join(ROOT, "tests", "fixtures", "fake-ssh");
/** The first line of every ssh config a test hands a server (sshEnv refuses any other file). */
export const SSH_CONFIG_MARK = "# piayn test ssh config (tests/helpers/ssh.ts)";
const WRAPPER_MARK = "# piayn fake ssh wrapper (tests/helpers/ssh.ts)";

export type FakeSshOptions = {
  /** FAKE_SSH_FAIL (see the fixture's header); fail() changes it while the test runs */
  fail?: string;
  /** check host keys against UserKnownHostsFile (FAKE_SSH_HOSTKEYS=check) */
  hostKeys?: boolean;
  /** FAKE_SSH_AUTH: key | password:<s> | kbd:<s> | passphrase:<s> */
  auth?: string;
  /** one remote home for every host (default <dir>/remote/<host>) */
  home?: string;
  /** the remote account's login shell: sh | bash | cmd | powershell */
  shell?: "sh" | "bash" | "cmd" | "powershell";
  /** the version -V prints */
  version?: string;
  user?: string;
  /** the remote PATH (default /usr/local/bin:/usr/bin:/bin) */
  path?: string;
  /** the ssh config's body (after the marker line): Host blocks for the fake's -G and master */
  config?: string;
  /** (Stage 10.6r) what `uname -s` says on the host (FAKE_SSH_UNAME): "Darwin" makes a macOS host */
  uname?: string;
};
/** (Stage 10.6r, D527) A call of the host's fake security (tests/fixtures/fake-security): its argv and its connection. */
export type FakeSecurityCall = { argv: string[]; conn: string };

export type FakeSshCall = { t: number; pid: number; mode: string; argv: string[]; cwd: string; env: string[]; home: string | null; path: string | null; dest?: string; command?: string; op?: string; forward?: string; answered?: boolean; root?: string };

export type FakeSsh = {
  kind: "fake";
  /** the wrapper to run as ssh (PIAYN_SSH) */
  bin: string;
  /** the fake's state folder (FAKE_SSH_DIR) */
  dir: string;
  /** the config (PIAYN_SSH_CONFIG) */
  config: string;
  /** what ~ means to the fake client */
  clientHome: string;
  /** the default remote home of a host name */
  remoteHome: (host: string) => string;
  /** every call so far (the fake's log) */
  calls: () => FakeSshCall[];
  /** replaces the failure list (read on every call) */
  fail: (text: string) => void;
  /** (Stage 10.6v) what `uname -s` says from the next connection on (FAKE_SSH_UNAME's form; read on every call) */
  uname: (spec: string) => void;
  /**
   * (Stage 10.6r) the host's fake security (/usr/bin/security there): its state folder (`password`, `settings`, `hang`,
   * `<conn>.unlocked`) and its calls
   */
  security: { dir: string; calls: () => FakeSecurityCall[] };
};

let n = 0;
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** A fake ssh in a fresh folder under `root` (a tmpHome): its wrapper, config, client and remote homes, log. */
export function fakeSsh(root: string, o: FakeSshOptions = {}): FakeSsh {
  const dir = join(root, `fake-ssh-${process.pid}-${++n}`);
  for (const d of ["bin", "client", "remote", "security"]) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 });
  const config = join(dir, "config");
  writeFileSync(config, `${SSH_CONFIG_MARK}\n${o.config ?? ""}\n`, { mode: 0o600 });
  const vars: Record<string, string | undefined> = {
    FAKE_SSH_DIR: dir, FAKE_SSH_FAIL: o.fail, FAKE_SSH_HOSTKEYS: o.hostKeys ? "check" : undefined, FAKE_SSH_AUTH: o.auth,
    FAKE_SSH_HOME: o.home, FAKE_SSH_SHELL: o.shell, FAKE_SSH_VERSION: o.version, FAKE_SSH_USER: o.user, FAKE_SSH_PATH: o.path,
    FAKE_SSH_UNAME: o.uname,
  };
  const lines = Object.entries(vars).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${q(v!)}; export ${k}`);
  const bin = join(dir, "bin", "ssh");
  writeFileSync(bin, `#!/bin/sh\n${WRAPPER_MARK}\n${lines.join("\n")}\nexec ${q(FAKE_SSH)} "$@"\n`, { mode: 0o700 });
  chmodSync(bin, 0o700);
  return {
    kind: "fake", bin, dir, config, clientHome: join(dir, "client"),
    remoteHome: (host) => o.home ?? join(dir, "remote", host),
    calls: () => existsSync(join(dir, "log")) ? readFileSync(join(dir, "log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [],
    fail: (text) => writeFileSync(join(dir, "fail"), text),
    uname: (spec) => writeFileSync(join(dir, "uname"), spec),
    security: {
      dir: join(dir, "security"),
      calls: () => existsSync(join(dir, "security", "log")) ? readFileSync(join(dir, "security", "log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [],
    },
  };
}

/** What a test server needs to use an SSH test target: its ssh, its config, and PIAYN_SSH_SELF set to "allow" (the target is this machine; a tests' knob, so with PIAYN_STUB=1). */
export type SshTarget = { kind: "fake" | "sshd"; bin: string; config: string };

/**
 * The server environment for an SSH test target (the only place a test sets these variables). Refuses a config that
 * is not one of the test helpers' files under the OS temp folder, and an ssh that is neither a fake's wrapper nor the
 * system ssh with a private sshd's config. Both sides compared as real paths (Stage 10.6e): macOS' /tmp is a link to
 * /private/tmp, and the helpers make their files under the real path.
 */
export function sshEnv(t: SshTarget): Record<string, string> {
  const tmp = realpathSync(tmpdir());
  const under = (f: string) => { try { return realpathSync(f).startsWith(`${tmp}/`); } catch { return false; } };
  if (!under(t.config) || !readFileSync(t.config, "utf8").startsWith(`${SSH_CONFIG_MARK}\n`)) throw new Error(`sshEnv: ${t.config} is not a test ssh config`);
  if (t.kind === "fake" && !(under(t.bin) && readFileSync(t.bin, "utf8").split("\n")[1] === WRAPPER_MARK)) throw new Error(`sshEnv: ${t.bin} is not a fake ssh wrapper`);
  if (t.kind === "sshd" && t.bin !== "/usr/bin/ssh") throw new Error(`sshEnv: a private sshd runs with /usr/bin/ssh, not ${t.bin}`);
  return { PIAYN_SSH: t.bin, PIAYN_SSH_CONFIG: t.config, PIAYN_SSH_SELF: "allow", PIAYN_STUB: "1" };
}

const versions = new Map<string, string>();
/**
 * A helper runtime of this machine as the probe would give it (src/ssh/helper-client.ts HelperRuntime, Stage 7.3e):
 * the kind from the file name, the version from `<path> --version` (once per path).
 */
export function helperRuntime(path: string): HelperRuntime {
  const kind = /^bun/.test(basename(path)) ? "bun" : "node";
  let version = versions.get(path);
  if (version === undefined) {
    version = /(\d+\.\d+\.\d+)/.exec(Bun.spawnSync([path, "--version"], { env: { PATH: "/usr/bin:/bin" } }).stdout.toString())?.[1] ?? "";
    versions.set(path, version);
  }
  return { path, kind, version };
}

const PS = psBin() ?? "/bin/ps";
const psField = (pid: number, field: string): string | undefined => {
  if (!(Number.isSafeInteger(pid) && pid > 0)) return undefined;
  const p = Bun.spawnSync([PS, "-o", `${field}=`, "-p", String(pid)], { env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 });
  const s = p.stdout.toString().trim();
  return p.exitCode === 0 && s !== "" ? s : undefined;
};
/**
 * (Stage 10.6e) Whether a process runs (a zombie does not), from ps — the SSH tests' look at the processes a fake host
 * or a master left, on Linux and macOS (was /proc/<pid>/stat). The test's own ps, not src/platform/proc.ts psRun (some
 * tests count that one's calls).
 */
export const procRunning = (pid: number): boolean => { const s = psField(pid, "stat"); return s !== undefined && !s.startsWith("Z"); };
/** (Stage 10.6e) A process' command line as ps shows it (its arguments joined by blanks), or undefined when it is gone. */
export const procArgs = (pid: number): string | undefined => psField(pid, "args");
/** (Stage 10.6e) A process' parent, or 0 when it is gone. */
export const procParent = (pid: number): number => Number(psField(pid, "ppid") ?? 0);

/**
 * (Stage 10.6e) The fake host is this machine: its login shell (`$SHELL -lc`, the helper's env-dump) reads this
 * machine's /etc/profile, and macOS' runs path_helper, which puts /etc/paths (/usr/local/bin, /usr/bin, /bin, ...)
 * before the fake's PATH. The PATH that login ends with from `path` in `home` (what a remote project captures).
 */
export function fakeLoginPath(home: string, path = "/usr/local/bin:/usr/bin:/bin"): string {
  mkdirSync(home, { recursive: true });
  const me = process.env.USER ?? "user";
  const p = Bun.spawnSync(["/bin/sh", "-lc", 'printf "%s" "$PATH"'], { cwd: home, env: { HOME: home, USER: me, LOGNAME: me, SHELL: "/bin/sh", PATH: path }, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 });
  return p.stdout.toString();
}
/**
 * (Stage 10.6e) A fake host account whose login PATH is `path` itself, in that order (a test that puts its own
 * programs first): its ~/.profile sets it, after this machine's /etc/profile (see fakeLoginPath).
 */
export function keepLoginPath(home: string, path: string): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, ".profile"), `PATH=${q(path)}; export PATH\n`);
}
/** A string as a RegExp that matches it alone. */
export const reText = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The environment of a test's own ssh call (no agent, a fixed PATH): the server's made env has the same keys (§5.1; its PATH is the server's since Stage 6.6d). */
export function sshCallEnv(home: string): Record<string, string> {
  return { HOME: home, USER: process.env.USER ?? "user", LOGNAME: process.env.USER ?? "user", PATH: "/usr/bin:/bin", LANG: "C" };
}
