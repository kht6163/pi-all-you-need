// Host keys (Stage 3.9c2, D169; the wiki's SSH remote projects design §4.1b, §5.9, Q8, T5): fingerprints as ssh-keygen
// shows them, what the trusted files say about a key (plain and hashed names; the owner's file first), piayn's own
// known_hosts (plain lines with the host's mark, replace, a host's removal); the scan and trust with the fake ssh's
// host keys (an unknown key, a ProxyJump hop first, a rotated key in piayn's file -> replace, in the owner's file ->
// refused, a scan kept 5 minutes on a fake clock, a key not scanned; Stage 10.6ab: a trust while a connection runs,
// its stale host-key failure not latched, a key that is really not trusted latched by the next start); and with the private sshd: a first sight scanned
// without any login attempt, trusted, connected, the owner's known_hosts left byte for byte.
// Run:
//   bun test tests/ssh-hostkeys.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprint, keyLines, knownState, namesMatch, PiaynKnownHosts } from "../src/ssh/hostkeys.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_LIMITS, SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeSsh, sshEnv, type SshTarget } from "./helpers/ssh.ts";
import { poll } from "./helpers/poll.ts";
import { privateSshd, sshdAvailable } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-hostkeys-");
const rigs: SshTransport[] = [];
afterAll(async () => { for (const t of rigs) await t.close().catch(() => {}); });
const KEYGEN = "/usr/bin/ssh-keygen";
let n = 0;
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e?.code ?? String(e); } };

function rig(target: SshTarget, o: { now?: () => number } = {}) {
  const home = join(tmp, `home-${++n}`);
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const t = createSshTransport({ home, hosts, enabled: () => true, log: (l) => logs.push(l), env: sshEnv(target), ...o });
  rigs.push(t);
  const add = async (dest: string) => { const r = await t.resolve({ dest }); return (await hosts.add({ dest }, { approved: r.hash, addedBy: "t" })).id; };
  return { home, hosts, t, logs, add, file: join(home, SSH_PATHS.knownHosts) };
}

describe("keys and files", () => {
  test("a fingerprint is ssh-keygen's; key lines skip markers and junk; names plain, listed or hashed (|1|salt|hash)", () => {
    const k = join(tmp, "k");
    Bun.spawnSync([KEYGEN, "-q", "-t", "ed25519", "-N", "", "-f", k]);
    const pub = readFileSync(`${k}.pub`, "utf8").trim().split(" ");
    const lf = Bun.spawnSync([KEYGEN, "-lf", `${k}.pub`]).stdout.toString().split(" ")[1];
    expect(fingerprint(pub[1]!)).toBe(lf!);
    const kh = join(tmp, "kh");
    writeFileSync(kh, `# c\n@revoked * ${pub[0]} ${pub[1]}\nbad line\n[h.example]:2201,10.0.0.9 ${pub[0]} ${pub[1]}\n`);
    expect(keyLines(readFileSync(kh, "utf8")).map((l) => l.names)).toEqual(["[h.example]:2201,10.0.0.9"]);
    expect([namesMatch("[h.example]:2201,10.0.0.9", "10.0.0.9"), namesMatch("[h.example]:2201", "h.example")]).toEqual([true, false]);
    const plain = join(tmp, "kh-plain");
    writeFileSync(plain, `[h.example]:2201,10.0.0.9 ${pub[0]} ${pub[1]}\n`);
    Bun.spawnSync([KEYGEN, "-q", "-H", "-f", plain]);
    const hashed = keyLines(readFileSync(plain, "utf8"));
    expect(hashed.length).toBe(2);
    expect(hashed.every((l) => l.names.startsWith("|1|"))).toBe(true);
    expect([hashed.some((l) => namesMatch(l.names, "[h.example]:2201")), hashed.some((l) => namesMatch(l.names, "other"))]).toEqual([true, false]);
  });

  test("knownState: same, changed (the old fingerprint and whose file: the owner's first), no; piayn's file: trust, replace, forget a host's own lines", () => {
    const a = "AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", b = "AAAAC3NzaC1lZDI1NTE5AAAAIBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
    const owner = join(tmp, "owner_kh"), mine = join(tmp, "mine", "known_hosts");
    writeFileSync(owner, `h1 ssh-ed25519 ${a}\n`);
    const files = { owner: [owner, join(tmp, "missing")], piayn: mine };
    expect(knownState({ host: "h1", type: "ssh-ed25519", b64: a }, files)).toEqual({ known: "same" });
    expect(knownState({ host: "h1", type: "ssh-ed25519", b64: b }, files)).toEqual({ known: "changed", previous: fingerprint(a), source: "owner" });
    expect(knownState({ host: "h1", type: "ssh-rsa", b64: b }, files)).toEqual({ known: "no" });
    const k = new PiaynKnownHosts(mine);
    k.trust("haaaaaaaaaa", [{ host: "[h2]:22", type: "ssh-ed25519", b64: a }], false);
    k.trust("hbbbbbbbbbb", [{ host: "[h2]:22", type: "ssh-ed25519", b64: a }], false); // another host, the same machine: its own line
    expect(statSync(mine).mode & 0o777).toBe(0o600);
    expect(knownState({ host: "[h2]:22", type: "ssh-ed25519", b64: b }, { owner: [], piayn: mine })).toEqual({ known: "changed", previous: fingerprint(a), source: "piayn" });
    k.trust("haaaaaaaaaa", [{ host: "[h2]:22", type: "ssh-ed25519", b64: b }], true);
    expect(readFileSync(mine, "utf8")).toBe(`[h2]:22 ssh-ed25519 ${b} piayn:haaaaaaaaaa\n`);
    k.trust("hbbbbbbbbbb", [{ host: "[h3]:22", type: "ssh-ed25519", b64: a }], false);
    k.forget("haaaaaaaaaa");
    expect(readFileSync(mine, "utf8")).toBe(`[h3]:22 ssh-ed25519 ${a} piayn:hbbbbbbbbbb\n`);
    expect(() => k.trust("haaaaaaaaaa", [{ host: "x y", type: "ssh-ed25519", b64: a }], false)).toThrow("not a key line");
  });
});

describe("scan and trust (the fake ssh's host keys)", () => {
  test("unknown -> scan (no login) -> trust -> connected; a rotated key: replace in piayn's file; in the owner's file: refused (fix it in a terminal)", async () => {
    // (every scanned host names its known_hosts: -G's default is the account's ~/.ssh, which a test never reads)
    const ownerKh = join(tmp, `owner-kh-${++n}`);
    writeFileSync(ownerKh, "");
    const f = fakeSsh(tmp, { hostKeys: true, config: `Host devbox\n  HostName 192.0.2.60\n  Port 2201\n  UserKnownHostsFile ${ownerKh}\n` });
    const r = rig(f);
    const id = await r.add("devbox");
    expect(await r.t.connect(id)).toMatchObject({ state: "latched", reason: "host_key_unknown" });
    const keys = await r.t.scan(id);
    expect(keys.map((k) => [k.host, k.type, k.known])).toEqual([["[192.0.2.60]:2201", "ssh-ed25519", "no"]]);
    expect(keys[0]!.sha256).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    const scan = f.calls().filter((c) => c.mode === "direct").at(-1)!;
    for (const o of ["StrictHostKeyChecking=accept-new", "PubkeyAuthentication=no", "PasswordAuthentication=no", "ControlPath=none", "GlobalKnownHostsFile=/dev/null"]) expect([o, scan.argv.includes(o)]).toEqual([o, true]);
    expect(readdirOf(join(r.home, SSH_PATHS.run)).filter((x) => x.startsWith("scan-"))).toEqual([]); // the temp file went
    expect(await code(r.t.trust(id, ["SHA256:nope"], false))).toBe("ssh_stale");
    await r.t.trust(id, [keys[0]!.sha256], false);
    expect(readFileSync(r.file, "utf8")).toBe(`[192.0.2.60]:2201 ${keys[0]!.type} ${keys[0]!.b64} piayn:${id}\n`);
    expect(r.t.state(id)!.state).toBe("idle"); // the latch cleared
    expect((await r.t.connect(id)).state).toBe("ready");
    expect(await code(r.t.trust(id, [keys[0]!.sha256], false))).toBe("ssh_stale"); // a scan is used once
    // the host's key rotates: changed (piayn's file holds the old one) -> replace
    await r.t.disconnect(id);
    f.fail("rotate");
    expect(await r.t.connect(id)).toMatchObject({ state: "latched", reason: "host_key_changed" });
    const changed = await r.t.scan(id);
    expect(changed.map((k) => [k.known, k.source, k.previous])).toEqual([["changed", "piayn", keys[0]!.sha256]]);
    expect(await code(r.t.trust(id, [changed[0]!.sha256], false))).toBe("ssh_stale"); // replace: true is needed
    await r.t.trust(id, [changed[0]!.sha256], true);
    expect(readFileSync(r.file, "utf8").trim().split("\n")).toEqual([`[192.0.2.60]:2201 ${changed[0]!.type} ${changed[0]!.b64} piayn:${id}`]);
    expect((await r.t.connect(id)).state).toBe("ready");
    // the owner's own known_hosts holds the old key: piayn never writes it
    await r.t.disconnect(id);
    writeFileSync(ownerKh, `[192.0.2.60]:2201 ${keys[0]!.type} ${keys[0]!.b64}\n`);
    const r2 = rig(f);
    const id2 = await r2.add("devbox");
    const owner = await r2.t.scan(id2);
    expect(owner.map((k) => [k.known, k.source])).toEqual([["changed", "owner"]]);
    expect(await code(r2.t.trust(id2, [owner[0]!.sha256], true))).toBe("ssh_host_key_changed");
    expect(readFileSync(ownerKh, "utf8")).toBe(`[192.0.2.60]:2201 ${keys[0]!.type} ${keys[0]!.b64}\n`);
    // removal takes the host's lines
    await r.t.forget(id);
    expect(readFileSync(r.file, "utf8")).toBe("");
    f.fail("");
  });

  test("a ProxyJump hop first: its key alone while it is unknown; trusted, the target's next", async () => {
    const f = fakeSsh(tmp, { hostKeys: true, config: `Host *\n  UserKnownHostsFile ${join(tmp, "none-kh")}\nHost target\n  HostName 192.0.2.61\n  ProxyJump jump\nHost jump\n  HostName 192.0.2.62\n` });
    const r = rig(f);
    const id = await r.add("target");
    const first = await r.t.scan(id);
    expect(first.map((k) => [k.host, k.known])).toEqual([["192.0.2.62", "no"]]);
    await r.t.trust(id, [first[0]!.sha256], false);
    const second = await r.t.scan(id);
    expect(second.map((k) => [k.host, k.known])).toEqual([["192.0.2.62", "same"], ["192.0.2.61", "no"]]);
    await r.t.trust(id, second.map((k) => k.sha256), false); // (a "same" key is not written again)
    expect(readFileSync(r.file, "utf8").trim().split("\n").length).toBe(2);
    expect((await r.t.connect(id)).state).toBe("ready");
  });

  // (Stage 10.6ab) the add route's first connection runs while the owner scans and trusts the key (an API client, an
  // agent, load): the start read the key files before the trust, so its host-key failure is stale; a [test] joins it.
  // The fake's hostkey_hold keeps that failure until hostkey-go exists: the order is fixed, not timed.
  const raced = async (o: { rotate: boolean }) => {
    const f = fakeSsh(tmp, { hostKeys: true, fail: "hostkey_hold", config: `Host devbox\n  HostName 192.0.2.64\n  UserKnownHostsFile ${join(tmp, "none-kh")}\n` });
    const r = rig(f);
    const id = await r.add("devbox");
    const first = r.t.connect(id, { interactive: true }); // the add route's (void transport.connect)
    await poll("the first master's host-key check", () => f.calls().some((c) => c.mode === "hostkey_held"));
    const keys = await r.t.scan(id);
    if (o.rotate) f.fail("hostkey_hold rotate"); // the host shows another key than the one scanned: really not trusted
    await r.t.trust(id, [keys[0]!.sha256], false);
    const test = r.t.connect(id, { interactive: true }); // [test]: joins the start in flight
    writeFileSync(join(f.dir, "hostkey-go"), "");
    const [a, b] = await Promise.all([first, test]);
    return { a, b, r, id, masters: f.calls().filter((c) => c.mode === "master").length };
  };

  test("a trust while the add's first connection runs: its stale host_key_unknown is not latched, the [test] that joined it ends ready", async () => {
    const { a, b, r, id, masters } = await raced({ rotate: false });
    expect([a.state, b.state, a.reason ?? null, b.reason ?? null]).toEqual(["ready", "ready", null, null]);
    expect(masters).toBe(2); // the stale start, then one that read the trusted key
    expect(r.logs.some((l) => l.includes("host_key_unknown") && l.includes("trusted while"))).toBe(true);
    await r.t.disconnect(id);
  });

  test("a trust while a connection runs, and the host's key is not the trusted one: the next start latches host_key_changed (no connection, no more tries)", async () => {
    const { a, b, r, id, masters } = await raced({ rotate: true });
    expect([a.state, a.reason, b.state, b.reason]).toEqual(["latched", "host_key_changed", "latched", "host_key_changed"]);
    expect(masters).toBe(2); // one more start than before the trust, not a loop
    expect(r.t.live(id)).toBe(false);
    // a start that no trust raced latches its own host-key failure as before
    expect(await r.t.connect(id)).toMatchObject({ state: "latched", reason: "host_key_changed" });
  });

  test("a scan is kept SSH_LIMITS.scanKeepMs (fake clock): older, trust is ssh_stale", async () => {
    const f = fakeSsh(tmp, { hostKeys: true, config: `Host devbox\n  HostName 192.0.2.63\n  UserKnownHostsFile ${join(tmp, "none-kh")}\n` });
    const clock = { now: Date.now() };
    const r = rig(f, { now: () => clock.now });
    const id = await r.add("devbox");
    const keys = await r.t.scan(id);
    clock.now += SSH_LIMITS.scanKeepMs + 1;
    expect(await code(r.t.trust(id, [keys[0]!.sha256], false))).toBe("ssh_stale");
    expect(existsSync(r.file)).toBe(false);
  });
});

const readdirOf = (d: string): string[] => { try { return readdirSync(d); } catch { return []; } };

describe.skipIf(!sshdAvailable)("with the private sshd: a host seen for the first time", () => {
  test("the scan gets its key (ssh-keygen's fingerprint) without a login attempt; trusted, the master connects; the owner's known_hosts untouched", async () => {
    const s = await privateSshd(tmp, { knownHost: false });
    try {
      const ownerBefore = readFileSync(s.knownHosts);
      const r = rig(s);
      const id = await r.add(s.alias);
      expect(await r.t.connect(id)).toMatchObject({ state: "latched", reason: "host_key_unknown" });
      const keys = await r.t.scan(id);
      const want = Bun.spawnSync([KEYGEN, "-lf", "-"], { stdin: new TextEncoder().encode(`${s.hostKey}\n`) }).stdout.toString().split(" ")[1];
      expect(keys.map((k) => [k.host, k.type, k.sha256, k.known])).toEqual([[`[127.0.0.1]:${s.port}`, "ssh-ed25519", want, "no"]]);
      expect(s.log()).not.toMatch(/Accepted|Failed (?:publickey|password)/); // no login was tried
      await r.t.trust(id, [keys[0]!.sha256], false);
      expect((await r.t.connect(id)).state).toBe("ready");
      expect(readFileSync(s.knownHosts).equals(ownerBefore)).toBe(true);
      await r.t.disconnect(id);
    } finally { await s.stop(); }
  }, 30_000);
});
