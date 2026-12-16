// The remote env (Stage 3.9e1, D165; the wiki's SSH remote projects design §7.3): src/ssh/env.ts createRemoteEnv over
// the fake ssh's master (in-process: a transport, src/ssh/remote.ts and its probe), checked by pi-durable's env
// conformance suite. Skipped there: openDirReader and watch (not_supported in piayn, as for a local project), and
// "binary reader follows symlinks unless noFollow refuses the final one" (the helper confines a path by its real path
// before it opens it, as createConfinedEnv does locally: a link inside the project is followed). Plus what the
// suite does not cover: options.env never sets the host's PATH / TZ / HOME, an exec without a window writes no spill
// (Stage 6.4s, D352: before, the whole output went to a new folder under the server's spill folder), cleanup() kills
// what runs, and a host that cannot be reached gives
// clean ssh_<reason> errors from every kind of call while the env itself is still built.
// Run:
//   bun test tests/ssh-remote-env.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createEnvConformance } from "@earendil-works/pi-durable/testing";
import type { Project } from "../src/projects.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeLoginPath, fakeSsh, reText, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-remote-env-");
const home = join(tmp, "home");
const spill = join(home, "data", "run", "spill");
const ctx = BACKGROUND_CONTEXT;
let f: FakeSsh, t: SshTransport, remote: SshRemote, hostId = "", rhome = "";
const projects: Project[] = [];
let n = 0;

beforeAll(async () => {
  // the server user's public key (next to the IdentityFile): an ed25519 line with a blob naming its type
  const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]).toString("base64");
  mkdirSync(join(tmp, "keys"), { recursive: true });
  writeFileSync(join(tmp, "keys", "id_test.pub"), `ssh-ed25519 ${blob} test@piayn\n`);
  f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.91\n  IdentityFile ${join(tmp, "keys", "id_test")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
  rhome = f.remoteHome("192.0.2.91");
  mkdirSync(rhome, { recursive: true });
  mkdirSync(spill, { recursive: true, mode: 0o700 });
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  t = createSshTransport({ home, hosts, enabled: () => true, log: () => {}, env: sshEnv(f) });
  remote = createSshRemote({ transport: t, hosts, projects: { get: (id) => projects.find((p) => p.id === id), listAll: () => projects }, enabled: () => true, log: () => {}, spillDir: spill, env: sshEnv(f) });
  const r = await t.resolve({ dest: "devbox" });
  hostId = (await hosts.add({ dest: "devbox" }, { approved: r.hash, addedBy: "t" })).id;
  expect((await t.connect(hostId)).state).toBe("ready");
}, 60_000);
afterAll(async () => { remote?.stop(); await t?.close(); });

/** A new remote project in a fresh folder of the fake remote home, and its env. */
function fresh(): { p: Project; env: any; dir: string } {
  const dir = join(rhome, `p${++n}`);
  mkdirSync(dir, { recursive: true });
  const p: Project = { id: `penv${String(n).padStart(7, "0")}`, path: realpathSync(dir), name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: hostId };
  projects.push(p);
  return { p, env: remote.env(p, { cwd: p.path }), dir: p.path };
}

const assertions = {
  ok: (v: unknown, m?: string) => expect(Boolean(v), m).toBe(true),
  strictEqual: (a: unknown, b: unknown) => expect(a).toBe(b),
  deepEqual: (a: unknown, b: unknown) => expect(a).toEqual(b),
  partialDeepEqual: (a: unknown, b: unknown) => expect(a).toMatchObject(b as any),
  greaterThan: (a: number, b: number) => expect(a).toBeGreaterThan(b),
  rejects: async (p: Promise<unknown>, s: string) => { await expect(p).rejects.toThrow(s); },
};
const SKIPPED = /directory reader|^watch |binary reader follows symlinks unless noFollow/;

describe("pi-durable's env conformance over the fake ssh", () => {
  const cases = createEnvConformance({
    assertions,
    withEnv: async (use) => { const { p, env } = fresh(); try { await use(env); } finally { remote.release(p.id); } },
  });
  // (Stage 7.9c) the cases SKIPPED names are left out of the list, not listed as skipped (they never run here)
  for (const k of cases) if (!SKIPPED.test(k.name)) test(k.name, () => k.run(), k.timeoutMs ?? 30_000);
});

describe("beyond the suite", () => {
  test("the env: its id, cwd, roots, home, piaynRemote; options.env never sets PATH / TZ / HOME; LANG stays the host's", async () => {
    const { env, dir } = fresh();
    expect([env.id, env.cwd, env.piaynRoot, env.piaynContextRoot, env.piaynHome, env.piaynRemote]).toEqual([`ssh:${hostId}`, dir, dir, dir, rhome, { hostId, name: "devbox" }]);
    let out = "";
    const r = await env.exec("echo $HOME $TZ $FOO; echo $PATH", { env: { PATH: "/evil", TZ: "Mars/Base", HOME: "/nowhere", FOO: "bar" }, onOutput: (s: string) => { out += s; } }, ctx);
    expect(r.ok && r.value.exitCode).toBe(0);
    // (no TZ: echo drops the empty word; the PATH is the login shell's: this machine's /etc/profile may change it, Stage 10.6e)
    expect(out).toMatch(new RegExp(`^${rhome} bar\\n${reText(fakeLoginPath(rhome))}(:|\\n)`));
  });

  test("an exec without a window past its spill thresholds: all of it streamed, no spill (Stage 6.4s, D352; before: the whole output in a new folder under the spill folder)", async () => {
    const { env } = fresh();
    let seen = "";
    const r = await env.exec("seq 1 3000", { spill: { afterBytes: 100, afterLines: 10 }, onOutput: (s: string) => { seen += s; } }, ctx);
    expect([r.ok, r.value.exitCode, "spillPath" in r.value]).toEqual([true, 0, false]);
    expect(seen).toBe(`${Array.from({ length: 3000 }, (_, i) => i + 1).join("\n")}\n`);
    expect(readdirSync(spill, { recursive: true })).toEqual([]);
  });

  test("flushDir (pi-durable 1.8.0's FileSystem method, Stage 9.6b, D452) over the helper: a folder ok, a file not_directory, a folder outside the root permission_denied", async () => {
    const { env, dir } = fresh();
    writeFileSync(join(dir, "f.txt"), "x");
    expect((await env.flushDir(".", ctx)).ok).toBe(true);
    const file = await env.flushDir("f.txt", ctx);
    expect(file.ok ? "ok" : file.error.code).toBe("not_directory");
    const outside = await env.flushDir(rhome, ctx);
    expect(outside.ok ? "ok" : outside.error.code).toBe("permission_denied");
    // (Stage 12.6b, D650) as a local project's: the reach and where a scratch file goes
    expect(outside.ok ? "ok" : outside.error.message).toEndWith(" — read, write and edit reach only files under the project; give a path inside it (a scratch file: the folder the session_tmp section names)");
  });

  test("the key installer (3.9c2's install-key): the public key into the host's authorized_keys, once", async () => {
    const pub = (await t.publicKey(hostId))!;
    expect((await t.installKey(hostId, pub.sha256)).sha256).toBe(pub.sha256);
    await t.installKey(hostId, pub.sha256);
    const ak = readFileSync(join(rhome, ".ssh", "authorized_keys"), "utf8");
    expect(ak.split("\n").filter((l) => l.startsWith("ssh-ed25519 ")).length).toBe(1);
  });

  test("cleanup() ends what the env runs; a callback that throws: callback_error", async () => {
    const { env } = fresh();
    const running = env.exec("sleep 30", {}, ctx);
    await Bun.sleep(300);
    await env.cleanup(ctx);
    expect((await running).error?.code).toBe("aborted");
    const r = await env.exec("echo x", { onOutput: () => { throw new Error("boom"); } }, ctx);
    expect(r.error?.code).toBe("callback_error");
  }, 20_000);

  test("the host unreachable: the env is still built; every kind of call fails with ssh_unreachable", async () => {
    const { p } = fresh();
    f.fail("unreachable");
    await t.disconnect(hostId);
    try {
      const env = remote.env(p, { cwd: p.path });
      const read = await env.readTextFile("x.txt", ctx);
      expect([read.ok, read.error?.message]).toEqual([false, expect.stringContaining("ssh_unreachable")]);
      const ex = await env.exec("echo x", {}, ctx);
      expect([ex.ok, ex.error?.code, ex.error?.message]).toEqual([false, "unknown", expect.stringContaining("ssh_unreachable")]);
      await expect(remote.get(p).run(["true"])).rejects.toMatchObject({ code: "ssh_unreachable" });
      expect(remote.check(p)).toEqual({ available: false, reason: "ssh_unreachable" });
    } finally {
      f.fail("");
      expect((await t.connect(hostId)).state).toBe("ready");
    }
    expect(remote.check(p)).toEqual({ available: true });
    expect(existsSync(spill)).toBe(true);
  }, 60_000);
});

(sshdAvailable ? describe : describe.skip)("a real round trip (the private sshd)", () => {
  let d: PrivateSshd, t2: SshTransport, r2: SshRemote;
  const list: Project[] = [];
  afterAll(async () => { r2?.stop(); await t2?.close(); await d?.stop(); });
  test("probe, the helper installed over the host's sftp, the env's files and a windowed exec, run() with git", async () => {
    d = await privateSshd(tmp);
    const h2 = join(tmp, "hs"); // (short: the ControlPath fits macOS' 86 bytes under /private/tmp/pX/…, Stage 10.6e)
    const hosts = new SshHosts({ file: join(h2, SSH_PATHS.hosts) });
    hosts.load();
    const logs: string[] = [];
    t2 = createSshTransport({ home: h2, hosts, enabled: () => true, log: (l) => logs.push(l), env: sshEnv(d) });
    mkdirSync(join(h2, "spill"), { recursive: true, mode: 0o700 });
    r2 = createSshRemote({ transport: t2, hosts, projects: { get: (id) => list.find((p) => p.id === id), listAll: () => list }, enabled: () => true, log: (l) => logs.push(l), spillDir: join(h2, "spill"), env: sshEnv(d) });
    const r = await t2.resolve({ dest: d.alias });
    const id = (await hosts.add({ dest: d.alias }, { approved: r.hash, addedBy: "t" })).id;
    expect((await t2.connect(id)).state).toBe("ready");
    // (the private sshd is this machine: Linux, or macOS — Stage 10.6e)
    const os = process.platform === "darwin" ? "darwin" : "linux";
    expect(hosts.get(id)!.platform).toMatchObject({ os, flavor: "posix", family: "posix", home: d.home });
    expect(logs.some((l) => l.includes(`helper ready (${os}`))).toBe(true);
    const dir = join(d.home, "proj");
    mkdirSync(dir, { recursive: true });
    const p: Project = { id: "psshdproj01", path: realpathSync(dir), name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: id };
    list.push(p);
    const env: any = r2.env(p, { cwd: p.path });
    expect((await env.writeFile("x.txt", "over sshd\n", ctx)).ok).toBe(true);
    expect((await env.readTextFile("x.txt", ctx)).value).toBe("over sshd\n");
    let out = "", skipped = 0;
    const ex = await env.exec("seq 1 5000; pwd", { window: { maxBytes: 100, maxLines: 3, minIntervalMs: 0, bytesPerSecond: 1e9 }, onOutput: (s: string, _c: unknown, i: any) => { if (i.skipped) { skipped += i.skipped.newlines; out = ""; } out += s; } }, ctx);
    expect([ex.ok && ex.value.exitCode, out.endsWith(`4999\n5000\n${p.path}\n`), skipped > 4000]).toEqual([0, true, true]);
    const g = await r2.get(p).run(["git", "--version"]);
    expect([g.code, g.stdout]).toEqual([0, expect.stringMatching(/^git version /)]);
  }, 60_000);
});
