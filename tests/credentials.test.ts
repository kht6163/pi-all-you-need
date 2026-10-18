// FileCredentialStore ($PIAYN_HOME/data/credentials.json). No network. Run: bun test tests/credentials.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CredentialsCorrupt, FileCredentialStore } from "../src/credentials.ts";
import { containsKnownSecret } from "../src/mask.ts";
import { credentialsPath, deviceId, deviceIdPath } from "../src/home.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_TEST_NET" && k !== "PIAYN_TEST_PORT" && k !== "PIAYN_BWRAP") delete process.env[k];

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { try { chmodSync(d, 0o700); } catch {} rmSync(d, { recursive: true, force: true }); } });
function tmp() { const d = mkdtempSync(join(tmpdir(), "piayn-cred-")); dirs.push(d); return d; }
const rnd = (tag: string) => `${tag}-${crypto.randomUUID().replace(/-/g, "")}`;
function store(dir = tmp()) {
  const lines: string[] = [];
  const s = new FileCredentialStore(join(dir, "credentials.json"), { log: (...a) => lines.push(a.map(String).join(" ")) });
  return { s, lines, path: join(dir, "credentials.json"), dir };
}

describe("FileCredentialStore", () => {
  test("paths: credentials.json and device-id live in data/; device-id is a stable 600 UUID", () => {
    const home = tmp();
    expect(credentialsPath(home)).toBe(join(home, "data", "credentials.json"));
    expect(deviceIdPath(home)).toBe(join(home, "data", "device-id"));
    require("node:fs").mkdirSync(join(home, "data"), { mode: 0o700 });
    const a = deviceId(home);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(deviceId(home)).toBe(a);
    expect(statSync(deviceIdPath(home)).mode & 0o777).toBe(0o600);
  });

  test("missing file reads empty; first write creates it at mode 600", async () => {
    const { s, path } = store();
    expect(await s.read("groq")).toBeUndefined();
    expect(await s.list()).toEqual([]);
    const key = rnd("gsk");
    await s.modify("groq", async () => ({ type: "api_key", key }));
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ groq: { type: "api_key", key } });
    expect(await s.read("groq")).toEqual({ type: "api_key", key });
  });

  test("a failed write leaves the target untouched and raises credentials_fs; a stray temp file is ignored", async () => {
    const { s, path, dir } = store();
    const key = rnd("k1");
    await s.modify("groq", async () => ({ type: "api_key", key }));
    const before = readFileSync(path, "utf8");
    writeFileSync(join(dir, "credentials.json.tmp-1-abcdef"), "{garbage", { mode: 0o600 }); // left by a crash
    chmodSync(dir, 0o500); // temp file cannot be created
    let err: any;
    try { await s.modify("openai", async () => ({ type: "api_key", key: rnd("k2") })); } catch (e) { err = e; }
    chmodSync(dir, 0o700);
    expect(err?.code).toBe("credentials_fs");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(await s.read("openai")).toBeUndefined();
    expect(await s.read("groq")).toEqual({ type: "api_key", key });
    expect(readdirSync(dir).filter((f) => f.includes(".tmp-") && f !== "credentials.json.tmp-1-abcdef")).toEqual([]);
  });

  test("concurrent modify calls on two providers both persist", async () => {
    const { s, path } = store();
    const a = rnd("ka"), b = rnd("kb");
    const slow = (k: string) => async () => { await Bun.sleep(20); return { type: "api_key" as const, key: k }; };
    await Promise.all([s.modify("groq", slow(a)), s.modify("mistral", slow(b)), s.modify("xai", async () => ({ type: "api_key", key: rnd("kc") }))]);
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(Object.keys(onDisk).sort()).toEqual(["groq", "mistral", "xai"]);
    expect(onDisk.groq.key).toBe(a);
    expect(onDisk.mistral.key).toBe(b);
  });

  test("modify: fn sees current, undefined leaves it, abort before persist writes nothing, delete removes", async () => {
    const { s, path } = store();
    const k = rnd("k");
    await s.modify("groq", async () => ({ type: "api_key", key: k }));
    let seen: any;
    expect(await s.modify("groq", async (cur) => { seen = cur; return undefined; })).toEqual({ type: "api_key", key: k });
    expect(seen).toEqual({ type: "api_key", key: k });
    const ac = new AbortController();
    const p = s.modify("groq", async () => { ac.abort(); return { type: "api_key", key: rnd("other") }; }, { signal: ac.signal });
    await expect(p).rejects.toBeDefined();
    await s.modify("x", async () => undefined); // drain the chain
    expect(JSON.parse(readFileSync(path, "utf8")).groq.key).toBe(k);
    await s.delete("groq");
    expect(await s.read("groq")).toBeUndefined();
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({});
  });

  test("a corrupt file is neither read nor overwritten; modify/delete raise credentials_corrupt; one log line, no contents", async () => {
    const { s, path, lines } = store();
    const secretish = rnd("sk-corrupt");
    writeFileSync(path, `{"groq": {"type":"api_key","key":"${secretish}"`, { mode: 0o600 });
    expect(s.load()).toBe(false);
    expect(s.corrupt).toBe(true);
    expect(await s.read("groq")).toBeUndefined();
    expect(await s.list()).toEqual([]);
    let err: any;
    try { await s.modify("groq", async () => ({ type: "api_key", key: rnd("new") })); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(CredentialsCorrupt);
    expect(err.code).toBe("credentials_corrupt");
    await expect(s.delete("groq")).rejects.toBeInstanceOf(CredentialsCorrupt);
    expect(readFileSync(path, "utf8")).toBe(`{"groq": {"type":"api_key","key":"${secretish}"`);
    expect(lines).toEqual(["credentials.json cannot be used: fix or remove it"]);
    expect(lines.join("\n")).not.toContain(secretish);
    // fixed by hand: picked up on the next read
    const good = rnd("good");
    writeFileSync(path, JSON.stringify({ groq: { type: "api_key", key: good } }), { mode: 0o600 });
    expect(await s.read("groq")).toEqual({ type: "api_key", key: good });
    expect(s.corrupt).toBe(false);
  });

  test("over the 1 MiB cap or not an object counts as corrupt", async () => {
    const { s, path } = store();
    writeFileSync(path, JSON.stringify({ pad: "x".repeat((1 << 20) + 10) }), { mode: 0o600 });
    expect(s.load()).toBe(false);
    const t = store();
    writeFileSync(t.path, "[]", { mode: 0o600 });
    expect(t.s.load()).toBe(false);
  });

  test("invalid entries are dropped with only id + reason logged, and kept on disk across rewrites", async () => {
    const { s, path, lines } = store();
    const v = rnd("leak");
    const raw = {
      good: { type: "api_key", key: rnd("ok") },
      badtype: { type: "password", value: v },
      bigkey: { type: "api_key", key: "k".repeat(16 * 1024 + 1) },
      badenv: { type: "api_key", env: { A: 1 } },
      manyenv: { type: "api_key", env: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`E${i}`, "v"])) },
      oauthbad: { type: "oauth", access: v, refresh: v, expires: "soon" },
      copilot: { type: "oauth", access: rnd("acc"), refresh: rnd("ref"), expires: 1, availableModelIds: ["a"] },
    };
    writeFileSync(path, JSON.stringify(raw), { mode: 0o600 });
    expect(s.load()).toBe(true);
    expect((await s.list()).map((e) => e.providerId).sort()).toEqual(["copilot", "good"]);
    expect((await s.read("copilot")) as any).toMatchObject({ availableModelIds: ["a"] });
    expect(await s.read("badtype")).toBeUndefined();
    expect(lines.length).toBe(5);
    for (const id of ["badtype", "bigkey", "badenv", "manyenv", "oauthbad"]) expect(lines.some((l) => l.includes(id))).toBe(true);
    expect(lines.join("\n")).not.toContain(v);
    await s.modify("groq", async () => ({ type: "api_key", key: rnd("g") }));
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(onDisk.badtype).toEqual(raw.badtype);
    expect(Object.keys(onDisk).length).toBe(8);
  });

  test("values are registered for masking on load and on modify (key, access, refresh, secret-named env)", async () => {
    const { s, path } = store();
    const key = rnd("loadkey"), access = rnd("acc"), refresh = rnd("ref"), envSecret = rnd("envsec"), account = rnd("acct");
    writeFileSync(path, JSON.stringify({
      groq: { type: "api_key", key },
      anthropic: { type: "oauth", access, refresh, expires: Date.now() + 1e6 },
      "cloudflare-workers-ai": { type: "api_key", env: { MY_API_TOKEN: envSecret, CLOUDFLARE_ACCOUNT_ID: account } },
    }), { mode: 0o600 });
    expect(containsKnownSecret(key)).toBe(false);
    await s.read("groq");
    for (const v of [key, access, refresh, envSecret]) expect(containsKnownSecret(`x ${v} y`)).toBe(true);
    expect(containsKnownSecret(account)).toBe(false); // config, not a secret
    const rotated = rnd("rotated"), rotatedRefresh = rnd("rotref");
    await s.modify("anthropic", async () => ({ type: "oauth", access: rotated, refresh: rotatedRefresh, expires: 5 }));
    expect(containsKnownSecret(rotated)).toBe(true);
    expect(containsKnownSecret(rotatedRefresh)).toBe(true);
  });

  test("list() holds no values; a modify returning an invalid shape is refused (bad_field) and writes nothing", async () => {
    const { s, path } = store();
    const key = rnd("listkey");
    await s.modify("groq", async () => ({ type: "api_key", key }));
    const l = await s.list();
    expect(l).toEqual([{ providerId: "groq", type: "api_key" }]);
    expect(JSON.stringify(l)).not.toContain(key);
    expect(s.peek("groq")).toBe("api_key");
    await expect(s.modify("x", async () => ({ type: "oauth", access: "a" }) as any)).rejects.toMatchObject({ code: "bad_field" });
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8")))).toEqual(["groq"]);
  });

  test("a hand edit is picked up on the next read (mtime/size)", async () => {
    const { s, path } = store();
    await s.modify("groq", async () => ({ type: "api_key", key: rnd("a") }));
    const b = rnd("bb-longer-value");
    writeFileSync(path, JSON.stringify({ groq: { type: "api_key", key: b } }), { mode: 0o600 });
    expect(await s.read("groq")).toEqual({ type: "api_key", key: b });
    rmSync(path);
    expect(await s.read("groq")).toBeUndefined();
    expect(existsSync(path)).toBe(false);
  });

  test("a transient read failure never lets a later modify drop the stored entries (stamp kept only after a good read)", async () => {
    const { s, path, lines } = store();
    const a = rnd("ka"), b = rnd("rb");
    writeFileSync(path, JSON.stringify({ a: { type: "api_key", key: a }, b: { type: "oauth", access: rnd("ac"), refresh: b, expires: 1 } }), { mode: 0o600 });
    chmodSync(path, 0o000);
    expect(s.load()).toBe(false); // logged, no throw at startup
    expect(lines.some((l) => l.includes("could not read credentials.json (EACCES)"))).toBe(true);
    await expect(s.read("a")).rejects.toMatchObject({ code: "credentials_fs" });
    await expect(s.modify("c", async () => ({ type: "api_key", key: rnd("kc") }))).rejects.toMatchObject({ code: "credentials_fs" });
    chmodSync(path, 0o600);
    expect(s.corrupt).toBe(false);
    expect(await s.read("a")).toEqual({ type: "api_key", key: a });
    await s.modify("c", async () => ({ type: "api_key", key: rnd("kc") }));
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(Object.keys(onDisk).sort()).toEqual(["a", "b", "c"]);
    expect(onDisk.b.refresh).toBe(b);

    // already loaded, then the file changes while unreadable: the change is still picked up afterwards
    const next = JSON.parse(readFileSync(path, "utf8"));
    next.d = { type: "api_key", key: rnd("kd") };
    writeFileSync(path, JSON.stringify(next));
    chmodSync(path, 0o000);
    await expect(s.list()).rejects.toMatchObject({ code: "credentials_fs" });
    expect(s.peek("a")).toBeUndefined();
    chmodSync(path, 0o600);
    expect((await s.list()).map((x) => x.providerId).sort()).toEqual(["a", "b", "c", "d"]);
    await s.delete("c");
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8"))).sort()).toEqual(["a", "b", "d"]);
  });
});
