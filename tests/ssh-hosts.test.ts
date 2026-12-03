// The SSH hosts store (Stage 3.9c, D161; the wiki's SSH remote projects design §4.1, §4.3): data/ssh/hosts.json (600
// in a 700 folder, written atomically, {v, serverId, hosts}), every field's check with its SSH_ERRORS code and params,
// the same target twice (host_exists {id, name}), the cap (too_many_hosts), an edit of what may change, a removal while
// remote projects use the host (host_in_use {count}), changes one at a time, and an unreadable file (nothing listed,
// ssh_unreadable 503, never written over).
// Run:
//   bun test tests/ssh-hosts.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SshError } from "../src/ssh/errors.ts";
import { checkChannels, checkDest, checkIdle, checkName, checkPort, checkRuntime, checkShell, checkUser, SshHosts } from "../src/ssh/hosts.ts";
import { SSH_ERRORS, SSH_HOST_ID, SSH_LIMITS } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-hosts-");
let n = 0;
const HASH = "a".repeat(64);
const store = () => {
  const file = join(tmp, `home-${++n}`, "data", "ssh", "hosts.json");
  const logs: string[] = [];
  const s = new SshHosts({ file, log: (l) => logs.push(l) });
  s.load();
  return { s, file, logs };
};
/** The code (and params) a check throws. */
const refusal = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof SshError) return [e.code, e.status, e.params ?? null]; throw e; } return null; };

describe("the field checks (SSH_ERRORS codes)", () => {
  test("destination, user, port, name, runtime, channels, idle minutes, shell", () => {
    expect(checkDest("u@devbox")).toBe("u@devbox");
    for (const d of ["", "-x", "a b", "h%h", "u@v@h", "a/b", 7, null]) expect([d, refusal(() => checkDest(d))]).toEqual([d, ["bad_dest", 400, null]]);
    expect([checkUser(undefined), checkUser(""), checkUser("alice")]).toEqual([undefined, undefined, "alice"]);
    expect(refusal(() => checkUser("a b"))).toEqual(["bad_user", 400, null]);
    expect(refusal(() => checkUser("alice", "bob@devbox"))).toEqual(["bad_user", 400, null]); // two users
    expect([checkPort(undefined), checkPort(2222)]).toEqual([undefined, 2222]);
    for (const p of [0, 65536, 22.5, "22"]) expect([p, refusal(() => checkPort(p))]).toEqual([p, ["bad_port", 400, null]]);
    expect([checkName(undefined, "u@devbox"), checkName("  My box ", "x")]).toEqual(["devbox", "My box"]);
    for (const v of ["a\nb", "x".repeat(41), "   ", "\u202e", 5]) expect(refusal(() => checkName(v, "d"))).toEqual(["bad_host_name", 400, { max: 40 }]);
    expect([checkRuntime("/usr/local/bin/bun"), checkRuntime("C:\\Program Files\\nodejs\\node.exe")]).toEqual(["/usr/local/bin/bun", "C:\\Program Files\\nodejs\\node.exe"]);
    for (const v of ["bun", "/a b", "/a/../b", "~/bun"]) expect([v, refusal(() => checkRuntime(v))]).toEqual([v, ["bad_runtime", 400, null]]);
    expect(checkChannels(8)).toBe(8);
    for (const v of [0, 65, 2.5]) expect(refusal(() => checkChannels(v))).toEqual(["bad_channels", 400, { min: 1, max: 64 }]);
    for (const v of [0, 481]) expect(refusal(() => checkIdle(v))).toEqual(["bad_idle", 400, { min: 1, max: 480 }]);
    expect(checkShell("pwsh")).toBe("pwsh");
    expect(refusal(() => checkShell("cmd"))).toEqual(["bad_host_shell", 400, null]);
    // every code used here is the contract's, with its status
    for (const c of ["bad_dest", "bad_user", "bad_port", "bad_host_name", "bad_runtime", "bad_channels", "bad_idle", "bad_host_shell"] as const) expect(SSH_ERRORS[c].status).toBe(400);
  });
});

describe("SshHosts", () => {
  test("add: an id of the contract's shape, the fields kept, the file 600 in a 700 folder with a serverId; read back the same", async () => {
    const { s, file } = store();
    const h = await s.add({ dest: "devbox", user: "alice", port: 2222, name: "Dev", channels: 6, idleMin: 30, shell: "auto", runtime: "/usr/bin/node" }, { approved: HASH, addedBy: "100.64.0.1", now: 5 });
    expect(SSH_HOST_ID.test(h.id)).toBe(true);
    expect(h).toEqual({ id: h.id, dest: "devbox", name: "Dev", user: "alice", port: 2222, runtime: "/usr/bin/node", channels: 6, idleMin: 30, shell: "auto", approved: HASH, createdAt: 5, addedBy: "100.64.0.1" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(file, "..")).mode & 0o777).toBe(0o700);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect([doc.v, /^[0-9a-f]{16}$/.test(doc.serverId), doc.hosts.length]).toEqual([1, true, 1]);
    expect(readdirSync(join(file, "..")).filter((f) => f.includes(".tmp-"))).toEqual([]); // atomic: no temp file left
    const again = new SshHosts({ file });
    again.load();
    expect([again.list(), again.server()]).toEqual([[h], doc.serverId]);
  });

  test("the same target twice: host_exists {id, name}; another port or user is another host; the cap: too_many_hosts {max}", async () => {
    const { s } = store();
    const a = await s.add({ dest: "devbox" }, { approved: HASH, addedBy: "x" });
    await expect(s.add({ dest: "devbox", name: "again" }, { approved: HASH, addedBy: "x" })).rejects.toMatchObject({ code: "host_exists", status: 409, params: { id: a.id, name: "devbox" } });
    await s.add({ dest: "devbox", port: 2222 }, { approved: HASH, addedBy: "x" });
    await s.add({ dest: "devbox", user: "bob" }, { approved: HASH, addedBy: "x" });
    for (let i = s.list().length; i < SSH_LIMITS.hosts; i++) await s.add({ dest: `h${i}` }, { approved: HASH, addedBy: "x" });
    await expect(s.add({ dest: "one-more" }, { approved: HASH, addedBy: "x" })).rejects.toMatchObject({ code: "too_many_hosts", params: { max: 32 } });
    // two adds at once of one destination: one wins (one at a time, no check-then-act race)
    const { s: t } = store();
    const both = await Promise.allSettled([t.add({ dest: "race" }, { approved: HASH, addedBy: "x" }), t.add({ dest: "race" }, { approved: HASH, addedBy: "x" })]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  test("edit: name, runtime, channels, idle, shell (null clears); the destination never; approve; remove refused while projects use it (host_in_use {count})", async () => {
    const { s } = store();
    const h = await s.add({ dest: "devbox", channels: 4 }, { approved: HASH, addedBy: "x" });
    const e = await s.edit(h.id, { name: "Renamed", channels: null, idleMin: 60, dest: "other" } as any);
    expect([e.name, e.channels, e.idleMin, e.dest]).toEqual(["Renamed", undefined, 60, "devbox"]);
    await expect(s.edit(h.id, { channels: 99 })).rejects.toMatchObject({ code: "bad_channels" });
    await expect(s.edit("hnosuchhost", { name: "x" })).rejects.toMatchObject({ code: "no_such_host", status: 404 });
    expect((await s.approve(h.id, "b".repeat(64))).approved).toBe("b".repeat(64));
    await expect(s.remove(h.id, () => 2)).rejects.toMatchObject({ code: "host_in_use", status: 409, params: { count: 2 } });
    await s.remove(h.id, () => 0);
    expect(s.list()).toEqual([]);
  });

  test("an unreadable file: nothing listed, every change ssh_unreadable 503, the file never written over; a bad row is skipped, logged", async () => {
    for (const text of ["{not json", JSON.stringify({ v: 2, hosts: [] }), JSON.stringify({ v: 1, serverId: "x", hosts: [] })]) {
      const { file } = store();
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      const logs: string[] = [];
      const s = new SshHosts({ file, log: (l) => logs.push(l) });
      s.load();
      expect([s.unreadable, s.list(), logs.some((l) => l.includes("cannot be read"))]).toEqual([true, [], true]);
      await expect(s.add({ dest: "devbox" }, { approved: HASH, addedBy: "x" })).rejects.toMatchObject({ code: "ssh_unreadable", status: 503 });
      expect(readFileSync(file, "utf8")).toBe(text);
    }
    const { file } = store();
    mkdirSync(join(file, ".."), { recursive: true });
    const good = { id: "habcdefghij", name: "ok", dest: "ok", approved: HASH, createdAt: 1, addedBy: "x" };
    writeFileSync(file, JSON.stringify({ v: 1, serverId: "0123456789abcdef", hosts: [good, { ...good, id: "hbadbadbadb", dest: "-x" }, { ...good, id: "hkkkkkkkkkk" }, { ...good, id: "NOTANID" }] }));
    const logs: string[] = [];
    const s = new SshHosts({ file, log: (l) => logs.push(l) });
    s.load();
    expect([s.unreadable, s.list().map((h) => h.id), logs.length]).toEqual([false, ["habcdefghij"], 3]);
    // (wave 7.6) the skipped rows' ids are still known (the MCP routes keep their servers until the next save drops them)
    expect(s.knownIds()).toEqual(["habcdefghij", "hbadbadbadb", "hkkkkkkkkkk"]);
    expect(existsSync(file)).toBe(true);
  });
});
