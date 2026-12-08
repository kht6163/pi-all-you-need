// The session cache on the device, server side (Stage 4.3d, D206; src/device-cache.ts): the build (a hash of the code
// and package, so a cache lasts across a restart with the same code), the owner (the auth mode, the login token's hash
// and the home; never the token) and PIAYN_SESSION_CACHE=off, as /api/me's `cache`. The browser side:
// tests/ui-device-cache.test.ts and tests/e2e.d/device-cache.ts.
// Run: bun test tests/device-cache.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheOwner, deviceCacheInfo, deviceCacheOn, serverBuild } from "../src/device-cache.ts";
import { tmpHome } from "./helpers/env.ts";
import { piaynCli, startServer, type Srv } from "./helpers/server.ts";

const tmp = tmpHome("piayn-devcache-");
const sha = (s: string) => createHash("sha256").update(s).digest();

describe("build and owner (src/device-cache.ts)", () => {
  test("serverBuild: 16 hex digits, the same for the same files, another for a changed or added file", () => {
    const root = join(tmp, "code");
    mkdirSync(join(root, "src", "a"), { recursive: true });
    mkdirSync(join(root, "public"), { recursive: true });
    writeFileSync(join(root, "package.json"), "{}");
    writeFileSync(join(root, "src", "a", "x.ts"), "export const x = 1;");
    writeFileSync(join(root, "public", "page.js"), "1");
    const first = serverBuild(root);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(serverBuild(root)).toBe(first);
    writeFileSync(join(root, "src", "a", "x.ts"), "export const x = 2;");
    const changed = serverBuild(root);
    expect(changed).not.toBe(first);
    writeFileSync(join(root, "public", "y.js"), "");
    const added = serverBuild(root);
    expect(added).not.toBe(changed);
    writeFileSync(join(root, "bun.lock"), "lock");
    const locked = serverBuild(root);
    expect(locked).not.toBe(added);
    // a file outside what the build covers changes nothing
    writeFileSync(join(root, "notes.md"), "x");
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "tests", "t.ts"), "x");
    expect(serverBuild(root)).toBe(locked);
    expect(serverBuild()).toMatch(/^[0-9a-f]{16}$/); // this checkout
  });
  test("cacheOwner: 32 hex digits; another auth mode, token or home is another owner; the token's hash never shows", () => {
    const t1 = sha("one"), t2 = sha("two");
    const o = cacheOwner("token", t1, "/h");
    expect(o).toMatch(/^[0-9a-f]{32}$/);
    expect(cacheOwner("token", t1, "/h")).toBe(o);
    expect(new Set([o, cacheOwner("token", t2, "/h"), cacheOwner("token", t1, "/g"), cacheOwner("off", t1, "/h"), cacheOwner("token", undefined, "/h")]).size).toBe(5);
    expect(cacheOwner("off", t1, "/h")).toBe(cacheOwner("off", t2, "/h")); // auth off: a stored token is not used
    expect(t1.toString("hex")).not.toContain(o);
  });
  test("deviceCacheOn: off only for PIAYN_SESSION_CACHE=off (any case, spaces); deviceCacheInfo hashes the build once", () => {
    expect([undefined, "", "on", "1", "off", " OFF ", "Off"].map((v) => deviceCacheOn({ PIAYN_SESSION_CACHE: v }))).toEqual([true, true, true, true, false, false, false]);
    let token: Uint8Array | undefined = sha("a");
    const info = deviceCacheInfo({ auth: "token", tokenSha256: () => token, home: "/h", device: true });
    const a = info();
    token = sha("b");
    const b = info();
    expect(a.build).toBe(b.build);
    expect(a.owner).not.toBe(b.owner);
    expect(b).toEqual({ build: serverBuild(), owner: cacheOwner("token", sha("b"), "/h"), device: true });
  });
});

describe("/api/me cache (token mode, PIAYN_SESSION_CACHE=off)", () => {
  const home = join(tmp, "home");
  let s: Srv, token = "";
  const me = async (t: string) => fetch(`${s.base}/api/me`, { headers: { authorization: `Bearer ${t}` } });
  beforeAll(async () => {
    token = (await piaynCli(["token", "--home", home], { PIAYN_STUB: "1" })).out.trim();
    s = await startServer({ home, args: ["--auth", "token"], env: { PIAYN_SESSION_CACHE: "off" } });
  }, 40_000);
  afterAll(async () => { await s?.stop(); });
  test("the build, the owner of this token and home, device off; a new token is another owner", async () => {
    const r = await me(token);
    expect(r.status).toBe(200);
    const c = (await r.json()).cache;
    expect(c).toEqual({ build: serverBuild(), owner: cacheOwner("token", sha(token), home), device: false });
    const next = (await piaynCli(["token", "--home", home], { PIAYN_STUB: "1" })).out.trim();
    expect(next).not.toBe(token);
    expect((await me(token)).status).toBe(401);
    const c2 = (await (await me(next)).json()).cache;
    expect(c2.build).toBe(c.build);
    expect(c2.owner).toBe(cacheOwner("token", sha(next), home));
    expect(c2.owner).not.toBe(c.owner);
  });
});
