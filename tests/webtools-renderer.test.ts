// The renderer's install and settings (Stage 12.4l, D637; design §4.4, §6.4, §7.3) — no internet, no real Obscura: a
// fake release (a .tar.gz the test builds, its `obscura` a script printing a version) served on loopback through the
// manifest pin (PIAYN_WEB_RENDERER_MANIFEST). The ustar reader's refusals; the install (sha256 match: its place, 755,
// no .part; mismatch: nothing; a redirect off loopback refused; busy; remove), no download without a manifest on a test
// server; the finding order (the owner's path, piayn's install, PATH's absolute entries); the fixed argv; the routes
// (GET's renderer, the owner's path refused or saved, install, unverified version, remove); (12.5c) a server that stops
// while the install's canary runs ends that run and removes its folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { tarFile, TarRefused } from "../src/webtools/tar.ts";
import { RendererInstaller, rendererManifest } from "../src/webtools/install.ts";
import { findRenderer, installedPath, rendererArgv } from "../src/webtools/renderer.ts";
import { OBSCURA_PINNED, rendererTarget } from "../src/webtools/obscura-pin.ts";
import { WebtoolsRefused } from "../src/webtools/errors.ts";

cleanEnv();
const tmp = tmpHome("wt-renderer-");
const target = rendererTarget()!;

/** One ustar entry. */
function entry(name: string, body: Uint8Array, type = "0", link = ""): Uint8Array {
  const h = new Uint8Array(512);
  const put = (s: string, off: number, len: number) => h.set(new TextEncoder().encode(s).subarray(0, len), off);
  put(name, 0, 100);
  put("0000755\0", 100, 8); put("0000000\0", 108, 8); put("0000000\0", 116, 8);
  put(body.length.toString(8).padStart(11, "0") + "\0", 124, 12);
  put("00000000000\0", 136, 12);
  put(type, 156, 1); put(link, 157, 100); put("ustar\0", 257, 6); put("00", 263, 2);
  h.fill(32, 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  const pad = new Uint8Array(Math.ceil(body.length / 512) * 512);
  pad.set(body);
  const out = new Uint8Array(512 + pad.length);
  out.set(h); out.set(pad, 512);
  return out;
}
const tar = (...parts: Uint8Array[]) => { const all = [...parts, new Uint8Array(1024)]; const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of all) { out.set(p, o); o += p.length; } return out; };
const enc = (s: string) => new TextEncoder().encode(s);
const VERSION = `0.0.${randomBytes(2).readUInt16BE(0)}`;
const script = (v: string) => enc(`#!/bin/sh\necho "obscura ${v}"\n`);

describe("the ustar reader", () => {
  test("the file by its base name at any depth; refused: .., an absolute name, a link, too large; none: undefined", () => {
    const ok = tar(entry("obscura-x/", new Uint8Array(), "5"), entry("obscura-x/README", enc("hi")), entry("obscura-x/obscura", enc("BIN")));
    expect(new TextDecoder().decode(tarFile(ok, "obscura", 1000))).toBe("BIN");
    expect(tarFile(tar(entry("a/other", enc("x"))), "obscura", 1000)).toBeUndefined();
    const refused = (t: Uint8Array, max = 1000) => { try { tarFile(t, "obscura", max); return "taken"; } catch (e) { return e instanceof TarRefused ? e.message : String(e); } };
    expect(refused(tar(entry("../obscura", enc("x"))))).toContain("refused entry name");
    expect(refused(tar(entry("/tmp/obscura", enc("x"))))).toContain("refused entry name");
    expect(refused(tar(entry("x/obscura", new Uint8Array(), "2", "/bin/sh")))).toContain("refused entry type 2");
    expect(refused(tar(entry("x/obscura", enc("0123456789"))), 5)).toContain("too large");
    const bad = tar(entry("x/obscura", enc("x")));
    bad[0] = 0x41;
    expect(refused(bad)).toContain("bad header checksum");
  });
});

describe("the install (a fake release on loopback)", () => {
  let rel: ReturnType<typeof Bun.serve>;
  const gz = gzipSync(tar(entry(`obscura-${VERSION}/obscura`, script(VERSION))));
  const sha = createHash("sha256").update(gz).digest("hex");
  const manifest = (file: string, path: string, sum = sha) => { writeFileSync(file, JSON.stringify({ version: VERSION, assets: { [target]: { url: `http://127.0.0.1:${rel.port}${path}`, sha256: sum, size: gz.length } } })); return file; };
  let slow: (() => void) | undefined;
  beforeAll(() => {
    rel = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(req) {
        const p = new URL(req.url).pathname;
        if (p === "/slow") await new Promise<void>((r) => { slow = r; });
        if (p === "/away") return new Response(null, { status: 302, headers: { location: `http://localhost:${rel.port}/r.tgz` } });
        return new Response(gz);
      },
    });
  });
  afterAll(() => { rel.stop(true); });

  test("sha256 match: its place, 755, no .part; mismatch and a redirect off 127.0.0.1: nothing; busy; remove", async () => {
    const dir = join(tmp, "data-ok", "webtools");
    const logs: string[] = [];
    const env = { PIAYN_WEB_NET: "off", PIAYN_WEB_RENDERER_MANIFEST: manifest(join(tmp, "m-ok.json"), "/r.tgz") };
    const ins = new RendererInstaller({ dir, log: (l) => logs.push(l), env });
    const exe = installedPath(dir, target, VERSION)!;
    expect(ins.pinned()).toEqual({ version: VERSION, path: exe });
    await ins.start().done;
    expect(ins.state()).toEqual({ state: "idle" });
    expect(statSync(exe).mode & 0o777).toBe(0o755);
    expect(readFileSync(exe, "utf8")).toContain(`obscura ${VERSION}`);
    expect(existsSync(`${exe}.part`)).toBe(false);
    ins.remove();
    expect(existsSync(join(dir, `obscura-${VERSION}`))).toBe(false);
    expect(() => ins.remove()).toThrow(WebtoolsRefused);

    const bad = new RendererInstaller({ dir, log: () => {}, env: { ...env, PIAYN_WEB_RENDERER_MANIFEST: manifest(join(tmp, "m-bad.json"), "/r.tgz", "0".repeat(64)) } });
    await bad.start().done;
    expect(bad.state()).toMatchObject({ state: "failed", why: "web_renderer_hash_mismatch" });
    expect(existsSync(exe)).toBe(false);
    const away = new RendererInstaller({ dir, log: () => {}, env: { ...env, PIAYN_WEB_RENDERER_MANIFEST: manifest(join(tmp, "m-away.json"), "/away") } });
    await away.start().done;
    expect(away.state()).toMatchObject({ state: "failed", why: "web_renderer_download_failed", detail: expect.stringContaining("refused download address http://localhost") });
    expect(existsSync(exe)).toBe(false);

    const busy = new RendererInstaller({ dir, log: () => {}, env: { ...env, PIAYN_WEB_RENDERER_MANIFEST: manifest(join(tmp, "m-slow.json"), "/slow") } });
    const first = busy.start();
    let code: unknown;
    try { busy.start(); } catch (e) { code = (e as WebtoolsRefused).code; }
    expect(code).toBe("web_renderer_busy");
    expect(busy.state().state).toBe("installing");
    while (!slow) await Bun.sleep(10);
    slow();
    await first.done;
    expect(existsSync(exe)).toBe(true);
  });

  test("no manifest on a test server (PIAYN_WEB_NET set): no download, no_asset; the pinned release otherwise", () => {
    expect(rendererManifest({ PIAYN_WEB_NET: "off" })).toBeUndefined();
    expect(rendererManifest({})).toBe(OBSCURA_PINNED);
    const ins = new RendererInstaller({ dir: join(tmp, "none"), log: () => {}, env: { PIAYN_WEB_NET: "off" } });
    let code: unknown;
    try { ins.start(); } catch (e) { code = (e as WebtoolsRefused).code; }
    expect(code).toBe("web_renderer_no_asset");
    for (const a of Object.values(OBSCURA_PINNED.assets)) expect(a.url).toMatch(/^https:\/\/github\.com\/h4ckf0r0day\/obscura\/releases\/download\/v0\.2\.9\/obscura-[a-z0-9_]+-(linux|macos)-no-render\.tar\.gz$/);
  });
});

describe("finding and the argv", () => {
  test("the owner's path, then piayn's install, then PATH's absolute entries; the fixed argv", () => {
    const mk = (d: string) => { mkdirSync(d, { recursive: true }); const p = join(d, "obscura"); writeFileSync(p, script("1")); chmodSync(p, 0o755); return p; };
    const own = mk(join(tmp, "own")), mine = mk(join(tmp, "mine")), onPath = mk(join(tmp, "bin"));
    expect(findRenderer({ setting: own, installed: mine, envPath: join(tmp, "bin") })).toEqual({ path: own, source: "setting" });
    expect(findRenderer({ setting: join(tmp, "gone"), installed: mine, envPath: join(tmp, "bin") })).toEqual({ path: mine, source: "piayn" });
    expect(findRenderer({ envPath: `bin:${join(tmp, "bin")}` })).toEqual({ path: onPath, source: "path" });
    expect(findRenderer({ envPath: "bin" })).toBeUndefined(); // (a relative entry is never taken)
    const argv = rendererArgv({ bin: "/x/obscura", url: "https://example.com/", proxyPort: 4000, net: { kind: "public" } });
    expect(argv).toContain("socks5h://127.0.0.1:4000");
    expect(argv.indexOf("--v8-flags")).toBeLessThan(argv.indexOf("fetch"));
    for (const no of ["--allow-private-network", "--stealth", "--identity", "--storage-dir", "--obey-robots"]) expect([no, argv.includes(no)]).toEqual([no, false]);
    expect(argv.some((a) => a.startsWith("socks5://"))).toBe(false);
  });
});

describe("the routes (stub server)", () => {
  let srv: Srv | undefined, rel: ReturnType<typeof Bun.serve>, left: number | undefined;
  const home = join(tmp, "home"), srvTmp = join(tmp, "srv-tmp");
  // (12.5c) the release's obscura: its --version; a run (the install's canary) writes its pid into its TMPDIR and waits
  const gz = gzipSync(tar(entry("o/obscura", enc(`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "obscura ${VERSION}"; exit 0; fi\necho $$ > "$TMPDIR/pid.part" && /bin/mv "$TMPDIR/pid.part" "$TMPDIR/pid"\nexec /bin/sleep 60\n`))));
  beforeAll(async () => {
    mkdirSync(srvTmp);
    rel = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(gz) });
    const m = join(tmp, "m-srv.json");
    writeFileSync(m, JSON.stringify({ version: VERSION, assets: { [target]: { url: `http://127.0.0.1:${rel.port}/r.tgz`, sha256: createHash("sha256").update(gz).digest("hex"), size: gz.length } } }));
    srv = await startServer({ home, env: { PIAYN_WEB_RENDERER_MANIFEST: m, TMPDIR: srvTmp } });
  }, 30_000);
  afterAll(async () => {
    await srv?.stop();
    rel?.stop(true);
    if (left) try { process.kill(-left, "SIGKILL"); } catch {} // (a run the stop left: its own group)
  });

  test("GET's renderer; the owner's path refused or saved (unverified); install, then remove", async () => {
    const c = client(srv!.base);
    const info = async () => (await c.get("/api/webtools")).j.renderer;
    expect(await info()).toMatchObject({ state: "none", pinned: false, pinnedVersion: VERSION, canary: "untested" });
    expect((await c.post("/api/webtools/renderer", { path: "obscura" })).j.code).toBe("web_renderer_bad_path");
    const other = join(tmp, "notobscura");
    writeFileSync(other, "#!/bin/sh\necho hello\n");
    chmodSync(other, 0o755);
    expect((await c.post("/api/webtools/renderer", { path: other })).j.code).toBe("web_renderer_not_obscura");
    const own = join(tmp, "own-srv", "obscura");
    mkdirSync(join(tmp, "own-srv"));
    writeFileSync(own, script("9.9.9"));
    chmodSync(own, 0o755);
    const saved = await c.post("/api/webtools/renderer", { path: own });
    expect([saved.status, saved.j.version]).toEqual([200, "9.9.9"]);
    expect(await info()).toMatchObject({ state: "installed", source: "setting", path: own, setting: own, pinned: false });
    expect(JSON.parse(readFileSync(join(home, "data", "webtools.json"), "utf8")).renderer).toEqual({ path: own });
    expect((await c.post("/api/webtools/renderer", { path: "" })).status).toBe(200);
    expect((await c.del("/api/webtools/renderer")).j.code).toBe("web_renderer_none");

    const go = await c.post("/api/webtools/renderer/install", {});
    expect(go.status).toBe(202);
    let r: any;
    for (let i = 0; i < 200 && (r = await info()).state === "installing"; i++) await Bun.sleep(25);
    expect(r).toMatchObject({ state: "installed", source: "piayn", path: installedPath(join(home, "data", "webtools"), target, VERSION) });
    // (12.5c) the install's canary is rendering now (its run waits)
    const pidOf = () => readdirSync(srvTmp).map((n) => join(srvTmp, n, "tmp", "pid")).find((f) => existsSync(f));
    let pidFile: string | undefined;
    for (let i = 0; i < 400 && !(pidFile = pidOf()); i++) await Bun.sleep(25);
    expect(pidFile).toBeDefined();
    const pid = Number(readFileSync(pidFile!, "utf8"));
    left = pid;
    expect((await c.del("/api/webtools/renderer")).status).toBe(200);
    expect((await info()).state).toBe("none");

    // the server stops with that run under way: the run is ended (its group), its folder removed before the server exits
    const s = srv!;
    srv = undefined;
    await s.stop();
    expect(readdirSync(srvTmp)).toEqual([]);
    const alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
    expect(alive(pid)).toBe(false);
    left = undefined;
  }, 30_000);
});
