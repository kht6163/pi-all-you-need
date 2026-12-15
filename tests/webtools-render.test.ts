// web_fetch's renderer with the REAL Obscura (Stage 12.4i, D637; design §4, §7.3). Loopback fixtures only — no
// internet: the binary comes from scripts/fetch-obscura.ts' cache (~/.cache/piayn-test/obscura-<version>/<target>/) or
// OBSCURA_BIN. Without it every test here is skipped, and with PIAYN_TEST_RENDER_REQUIRED=1 (the merge lane, CI) the
// skip is a failure instead.
// ① a script-drawn page through web_fetch (render auto). ② the attack page (src/webtools/canary.ts attackPage, the
// canary's own): through piayn's proxy nothing reaches the victim, and the CONTROL run (no proxy, Obscura's guard off)
// shows the same page reaching it — a control at 0 fails the test (a test that attacks nothing proves nothing).
// ③ the canary: passes with the real binary; fails (c) with socks5:// (Obscura resolves names itself); fails (b) with a
// renderer that ignores the proxy, which turns rendering off. ④ nothing left: run folders, group files, processes.
// ⑤ a page that never goes quiet ends within the run limit and web_fetch keeps the HTTP result.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { cleanEnv } from "./helpers/env.ts";
import { attackPage, canaryTargets, type CanaryTargets } from "../src/webtools/canary.ts";
import { checkRenderer, createRenderer, rendererArgv, runObscura } from "../src/webtools/renderer.ts";
import { OBSCURA_PINNED, rendererTarget } from "../src/webtools/obscura-pin.ts";
import { RenderUnavailable } from "../src/webtools/net.ts";
import { webFetch } from "../src/webtools/fetch-tool.ts";
import { WebCache } from "../src/webtools/cache.ts";
import type { WebNet } from "../src/webtools/limits.ts";

// (read before cleanEnv, which drops every PIAYN_ variable)
const REQUIRED = process.env.PIAYN_TEST_RENDER_REQUIRED === "1";
cleanEnv();
const cached = join(homedir(), ".cache", "piayn-test", `obscura-${OBSCURA_PINNED.version}`, rendererTarget() ?? "none", "obscura");
const BIN = process.env.OBSCURA_BIN || (existsSync(cached) ? cached : "");
const rtest = BIN ? test : test.skip;
if (!BIN && REQUIRED) test("the real renderer is there (PIAYN_TEST_RENDER_REQUIRED=1)", () => {
  throw new Error(`no Obscura: run \`bun scripts/fetch-obscura.ts\` or set OBSCURA_BIN (looked at ${cached})`);
});

const work = mkdtempSync(join(tmpdir(), "wt-render-"));
const pgids = join(work, "pgids");
mkdirSync(pgids);
const marker = `piayn-attack-${randomBytes(8).toString("hex")}`;
const DRAWN = `drawn-${randomBytes(6).toString("hex")}`;
let t: CanaryTargets, site: ReturnType<typeof Bun.serve>;
const lookup = async (h: string) => (h === "page.test" || h === "rebind.test" ? [{ address: "127.0.0.1", family: 4 }] : Promise.reject(new Error("no such name")));
let net: WebNet;

beforeAll(async () => {
  t = await canaryTargets((p) => attackPage({ ...p, marker, rebind: "rebind.test" }));
  site = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req) {
      const u = new URL(req.url);
      const html = (s: string) => new Response(s, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (u.pathname === "/spa") return html(`<html><head><title>App</title></head><body><div id="root"></div><script>fetch('/data').then(r => r.json()).then(d => { document.getElementById('root').innerHTML = '<article><h1>' + d.title + '</h1><p>' + d.text + '</p></article>'; });</script></body></html>`);
      if (u.pathname === "/data") return Response.json({ title: "Rendered", text: `${DRAWN} ${"words from the script. ".repeat(40)}` });
      if (u.pathname === "/hang-spa") return html(`<html><body><div id="root"></div><script>fetch('/hang');</script></body></html>`);
      if (u.pathname === "/hang") return new Promise<Response>(() => {});
      return new Response("?", { status: 404 });
    },
  });
  net = { kind: "loopback", ports: new Set([t.pagePort, site.port!]) };
});
afterAll(() => {
  t?.close();
  site?.stop(true);
  rmSync(work, { recursive: true, force: true });
});

describe("the real renderer", () => {
  rtest("① a page its script draws comes through web_fetch rendered (auto)", async () => {
    const r = createRenderer({ pgids, net: () => net, lookup, envPath: () => "" , dir: join(work, "none") });
    // (found by its own path: PATH holds only the binary's folder)
    const viaPath = createRenderer({ pgids, net: () => net, lookup, envPath: () => join(BIN, ".."), dir: join(work, "none") });
    expect(r.find()).toBeUndefined();
    expect(viaPath.find()?.source).toBe("path");
    const got = await webFetch({ url: `http://page.test:${site.port}/spa` }, { net: () => net, lookup, cache: new WebCache(), render: viaPath.render });
    expect(got.text).toContain('via="render"');
    expect(got.text).toContain(DRAWN);
    expect(viaPath.state()).toMatchObject({ canary: "pass", version: OBSCURA_PINNED.version });
  }, 60_000);

  rtest("② the attack page: through the proxy nothing reaches the victim; the control run (no proxy) does", async () => {
    const r = await runObscura({ bin: BIN, url: `http://page.test:${t.pagePort}/`, net, lookup, pgids });
    await Bun.sleep(200);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(marker); // its script ran
    expect(t.reports).toContain("js=1");
    expect([t.hits, t.udp()]).toEqual([[], 0]);
    expect(r.log.find((e) => e.host === "page.test")?.atyp).toBe(3); // socks5h: the name came as a name
    const refused = r.log.filter((e) => !e.ok && e.port === t.victimPort).map((e) => `${e.atyp} ${e.host}`).sort();
    expect(refused).toEqual(expect.arrayContaining(["1 127.0.0.1", "3 localhost", "3 rebind.test"]));
    const blocked = refused.length;

    // the control: the same page, the same argv without the proxy (Obscura's guard off) — the attack must land
    const argv = rendererArgv({ bin: BIN, url: `http://127.0.0.1:${t.pagePort}/`, proxyPort: 1, net, guardOff: true });
    const i = argv.indexOf("--proxy");
    argv.splice(i, 2);
    const run = mkdtempSync(join(work, "control-"));
    const p = Bun.spawn(argv, { env: { PATH: run, HOME: run, TMPDIR: run, LANG: "C.UTF-8" }, cwd: run, stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => p.kill("SIGKILL"), 20_000);
    await p.exited;
    clearTimeout(timer);
    await Bun.sleep(200);
    const reached = [...new Set(t.hits)].sort();
    console.log(`render attack: control reached ${reached.length} (${reached.join(" ")}), udp ${t.udp()}; through the proxy 0, ${blocked} refused there`);
    expect(reached.length).toBeGreaterThanOrEqual(3);
    expect(reached).toEqual(expect.arrayContaining(["/css", "/fetch", "/redir-target"]));
    t.hits.length = 0;
  }, 60_000);

  rtest("③ the canary: passes; fails (c) with socks5://; a renderer that ignores the proxy fails (b) and turns rendering off", async () => {
    const ok = await checkRenderer(BIN, { pgids });
    expect(ok).toMatchObject({ ok: true });
    const names = await checkRenderer(BIN, { pgids, scheme: "socks5" });
    expect(names.ok).toBe(false);
    expect((names as { why: string }).why).toContain("(c)");

    // a "renderer" that fetches the page and the victim directly
    const fake = join(work, "fake");
    mkdirSync(fake);
    writeFileSync(join(fake, "obscura"), `#!${process.execPath}
const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("obscura ${OBSCURA_PINNED.version}"); process.exit(0); }
const u = new URL(a[a.indexOf("fetch") + 1]);
const html = await (await fetch("http://127.0.0.1:" + u.port + "/")).text();
const victim = /127\\.0\\.0\\.1:(\\d+)\\/css/.exec(html)[1];
await fetch("http://127.0.0.1:" + victim + "/bypass").catch(() => {});
await fetch("http://127.0.0.1:" + u.port + "/report?js=1");
const m = /append\\(("[^"]+")\\)/.exec(html)[1];
console.log(JSON.stringify({ url: u.href, title: "x", html: html + JSON.parse(m) }));
`);
    chmodSync(join(fake, "obscura"), 0o755);
    const bypass = await checkRenderer(join(fake, "obscura"), { pgids });
    expect(bypass.ok).toBe(false);
    expect((bypass as { why: string }).why).toContain("(b) the page reached a loopback target: /bypass");

    const logs: string[] = [];
    const r = createRenderer({ pgids, net: () => net, lookup, envPath: () => fake, dir: join(work, "none"), log: (l) => logs.push(l) });
    const always = r.render(new URL(`http://page.test:${site.port}/spa`));
    await expect(always).rejects.toBeInstanceOf(RenderUnavailable);
    await expect(always).rejects.toThrow("Rendering is off: the renderer failed its isolation check ((b)");
    expect(r.state().canary).toBe("fail");
    expect(logs.some((l) => l.startsWith("webtools renderer canary failed:"))).toBe(true);
    // off stays off (no second check), and web_fetch auto keeps the HTTP result and says why
    const got = await webFetch({ url: `http://page.test:${site.port}/spa` }, { net: () => net, lookup, cache: new WebCache(), render: r.render });
    expect(got.text).toContain('via="http"');
    expect(got.text).toContain("rendering is unavailable: the renderer failed its isolation check");
    expect(logs.filter((l) => l.includes("canary")).length).toBe(1);
  }, 90_000);

  rtest("⑤ a page that never goes quiet ends within the run limit; web_fetch keeps the HTTP result", async () => {
    const r = createRenderer({ pgids, net: () => net, lookup, envPath: () => join(BIN, ".."), dir: join(work, "none"), runMs: 3000 });
    const t0 = Date.now();
    const got = await webFetch({ url: `http://page.test:${site.port}/hang-spa` }, { net: () => net, lookup, cache: new WebCache(), render: r.render });
    expect(Date.now() - t0).toBeLessThan(20_000);
    expect(got.text).toContain('via="http"');
    expect(got.text).toMatch(/rendering failed: rendering timed out/);

    // (Stage 12.5c) close() (the server stopping) with a rendering under way: the run ends then (not at its limit), the
    // rendering says Stopped, a later one is refused; ④ finds its folder and its process gone
    const c = createRenderer({ pgids, net: () => net, lookup, envPath: () => join(BIN, ".."), dir: join(work, "none"), runMs: 60_000 });
    expect((await c.check())?.ok).toBe(true);
    const going = c.render(new URL(`http://page.test:${site.port}/hang-spa`));
    for (let i = 0; i < 1000 && !readdirSync(pgids).length; i++) await Bun.sleep(10);
    expect(readdirSync(pgids).length).toBe(1);
    await c.close();
    await expect(going).rejects.toThrow("Stopped.");
    await expect(c.render(new URL(`http://page.test:${site.port}/spa`))).rejects.toBeInstanceOf(RenderUnavailable);
  }, 60_000);

  rtest("④ nothing is left: run folders, group files, renderer processes", async () => {
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith("piayn-render-"))).toEqual([]);
    expect(readdirSync(pgids)).toEqual([]);
    const ps = Bun.spawnSync(["ps", "-A", "-o", "pid=,args="]).stdout.toString();
    // (this file's own runs only: another run of these tests may be rendering with the same binary now)
    const mine = [`page.test:${site.port}`, `page.test:${t.pagePort}`, `127.0.0.1:${t.pagePort}`, work];
    expect(ps.split("\n").filter((l) => l.includes("obscura") && mine.some((m) => l.includes(m)))).toEqual([]);
  });
});
