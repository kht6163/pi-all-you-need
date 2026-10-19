// `piayn serve --supervise` and POST /api/restart (Stage 2.5g): src/supervise.ts nextStep (restart at once on 75,
// backoff 1 s, 2 s, 4 s ... 30 s after crashes, reset after a stable run, the codes that end it) and supervise() with a
// small stand-in child; a real supervised server (PIAYN_STUB=1, temp PIAYN_HOME and HOME, 127.0.0.1, random port)
// restarted from the API, after a SIGKILL, and stopped with SIGTERM; /api/restart's refusals on a plain serve; the
// Settings > General button (lib.js restartedServer, texts in every language, index.html / app.js source checks). Run:
//   bun test tests/supervise.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childArgs, MAX_BACKOFF_MS, nextStep, RESTART_CODE, STABLE_MS, supervise, type SuperviseState } from "../src/supervise.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-sv-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });

describe("nextStep", () => {
  const st = (o: Partial<SuperviseState> = {}): SuperviseState => ({ failures: 0, everReady: true, quitting: false, ...o });
  const crash = (s: SuperviseState, ranMs = 1000) => nextStep(s, { code: 1, signal: null, ranMs });

  test("exit 75 restarts at once and keeps the failure count", () => {
    expect(nextStep(st({ failures: 3 }), { code: RESTART_CODE, signal: null, ranMs: 10 })).toEqual({ action: "restart", delay: 0, failures: 3 });
    // (75 also restarts a server that never reported ready: it asked for it)
    expect(nextStep(st({ everReady: false }), { code: RESTART_CODE, signal: null, ranMs: 10 }).action).toBe("restart");
  });

  test("crashes back off 1 s, 2 s, 4 s ... capped at 30 s; a run of 60 s or more starts again at 1 s", () => {
    let s = st();
    const delays: number[] = [];
    for (let i = 0; i < 8; i++) {
      const step = crash(s);
      if (step.action !== "restart") throw new Error("expected a restart");
      delays.push(step.delay);
      s = { ...s, failures: step.failures };
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, MAX_BACKOFF_MS, MAX_BACKOFF_MS, MAX_BACKOFF_MS]);
    expect(crash(s, STABLE_MS)).toEqual({ action: "restart", delay: 1000, failures: 1 });
    expect(crash(s, STABLE_MS - 1)).toMatchObject({ delay: MAX_BACKOFF_MS });
    // a signal from outside (kill -9, the OOM killer) is a crash too
    expect(nextStep(st(), { code: null, signal: "SIGKILL", ranMs: 5 })).toMatchObject({ action: "restart", delay: 1000 });
    expect(nextStep(st(), { code: 70, signal: null, ranMs: 5 }, 50)).toMatchObject({ action: "restart", delay: 50 });
  });

  test("ends on exit 0, usage (2) and lock (3) codes, a failed first start, and while stopping", () => {
    expect(nextStep(st(), { code: 0, signal: null, ranMs: 5 })).toMatchObject({ action: "exit", code: 0 });
    expect(nextStep(st(), { code: 2, signal: null, ranMs: 5 })).toMatchObject({ action: "exit", code: 2 });
    expect(nextStep(st(), { code: 3, signal: null, ranMs: 5 })).toMatchObject({ action: "exit", code: 3 });
    expect(nextStep(st({ everReady: false }), { code: 1, signal: null, ranMs: 5 })).toMatchObject({ action: "exit", code: 1 });
    expect(nextStep(st({ quitting: true }), { code: 1, signal: null, ranMs: 5 })).toMatchObject({ action: "exit", code: 1 });
    expect(nextStep(st({ quitting: true }), { code: null, signal: "SIGKILL", ranMs: 5 })).toMatchObject({ action: "exit", code: 0 });
  });

  test("childArgs drops --supervise only", () => {
    expect(childArgs(["serve", "--supervise", "--port", "1", "--home", "/x"])).toEqual(["serve", "--port", "1", "--home", "/x"]);
  });
});

describe("supervise() with a stand-in child", () => {
  // run n (a counter file): 1 exits 75 without ready, 2 says ready then crashes, 3 says ready then exits 0
  const script = join(tmp, "child.ts");
  writeFileSync(script, `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const f = process.argv[2];
const n = (existsSync(f) ? Number(readFileSync(f, "utf8")) : 0) + 1;
writeFileSync(f, String(n));
if (process.env.PIAYN_SUPERVISED !== "1") process.exit(9);
if (n === 1) process.exit(75);
process.send?.({ type: "ready" });
setTimeout(() => process.exit(n === 2 ? 1 : 0), 50);
`);

  test("restart, crash with backoff, then a clean exit ends it", async () => {
    const counter = join(tmp, "count");
    const lines: string[] = [];
    const t0 = Date.now();
    const code = await supervise({ cmd: [BUN, script, counter], base: 300, log: (l) => lines.push(l) });
    expect(code).toBe(0);
    expect(readFileSync(counter, "utf8")).toBe("3");
    expect(lines[0]).toBe("restarting the server");
    expect(lines[1]).toMatch(/^the server stopped \(code 1\); starting it again in 0\.3 s$/);
    expect(lines.at(-1)).toMatch(/^the server stopped \(code 0\); exiting$/);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300);
  });

  test("a child that fails before it was ever up ends supervision with its code", async () => {
    const bad = join(tmp, "bad.ts");
    writeFileSync(bad, "process.exit(1);\n");
    const lines: string[] = [];
    expect(await supervise({ cmd: [BUN, bad], base: 10, log: (l) => lines.push(l) })).toBe(1);
    expect(lines).toEqual(["the server could not start (code 1); exiting"]);
  });
});

// ---- a real server ----------------------------------------------------------------------------------------------
type Proc = { p: ReturnType<typeof Bun.spawn>; base: string; out: () => string };
function spawnServe(home: string, extra: string[], env: Record<string, string> = {}): Proc {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", ...env })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port), ...extra], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  (async () => { try { for await (const c of p.stdout as ReadableStream<Uint8Array>) out += dec.decode(c); } catch {} })();
  (async () => { try { for await (const c of p.stderr as ReadableStream<Uint8Array>) out += dec.decode(c); } catch {} })();
  return { p, base: `http://127.0.0.1:${port}`, out: () => out };
}
async function waitFor(what: string, cond: () => boolean | Promise<boolean>, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await cond()) return; await Bun.sleep(50); }
  throw new Error(`timed out waiting for ${what}`);
}
/** pids of the "piayn listening" lines, in order (the log stamp's [pid N]). */
const listening = (out: string) => [...out.matchAll(/\[pid (\d+)\] piayn listening/g)].map((m) => Number(m[1]));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const me = async (base: string) => { try { const r = await fetch(`${base}/api/me`); return r.ok ? await r.json() : null; } catch { return null; } };
const restart = (base: string, headers: Record<string, string> = { origin: base, "content-type": "application/json" }, method = "POST") =>
  fetch(`${base}/api/restart`, { method, headers, body: method === "POST" ? "{}" : undefined }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));

describe("serve --supervise", () => {
  test("POST /api/restart, a SIGKILL and SIGTERM", async () => {
    const s = spawnServe(join(tmp, "home-sv"), ["--supervise"], { PIAYN_SUPERVISE_BACKOFF_MS: "50" });
    try {
      await waitFor("the first start", () => listening(s.out()).length === 1);
      const first = (await me(s.base))!;
      expect(first.supervised).toBe(true);
      expect(typeof first.boot).toBe("string");
      const [pid1] = listening(s.out());
      expect(pid1).not.toBe(s.p.pid); // the server is the supervisor's child

      expect(await restart(s.base)).toEqual({ status: 200, j: { ok: true } });
      await waitFor("the restart", () => listening(s.out()).length === 2);
      const pid2 = listening(s.out())[1];
      expect(pid2).not.toBe(pid1);
      await waitFor("the old process to end", () => !alive(pid1));
      await waitFor("the new process to answer", async () => { const m = await me(s.base); return !!m && m.boot !== first.boot; });
      expect(s.out()).toContain("restart requested from the web UI");
      expect(s.out()).toContain("restarting the server");

      process.kill(pid2, "SIGKILL"); // a crash: started again after the (50 ms) backoff
      await waitFor("the start after the crash", () => listening(s.out()).length === 3);
      expect(s.out()).toMatch(/the server stopped \(SIGKILL\); starting it again in 0\.05 s/);
      const pid3 = listening(s.out())[2];
      await waitFor("the new process to answer", async () => !!(await me(s.base)));

      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
      expect(alive(pid3)).toBe(false); // the supervisor waited for its child
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 90000);

  test("SIGUSR2 to the supervisor restarts the server", async () => {
    const s = spawnServe(join(tmp, "home-usr2"), ["--supervise"]);
    try {
      await waitFor("the first start", () => listening(s.out()).length === 1);
      s.p.kill("SIGUSR2");
      await waitFor("the restart", () => listening(s.out()).length === 2);
      s.p.kill("SIGINT");
      expect(await s.p.exited).toBe(0);
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 60000);

  test("bad settings exit 2 in the supervisor, before any child", async () => {
    const s = spawnServe(join(tmp, "home-bad"), ["--supervise", "--thinking", "bogus"]);
    expect(await s.p.exited).toBe(2);
    await waitFor("the usage error", () => s.out().includes("--thinking must be one of"), 5000);
    expect(s.out()).not.toContain("[supervisor");
  });

  test("a held lock (exit 3) ends supervision", async () => {
    const home = join(tmp, "home-lock");
    const a = spawnServe(home, []);
    try {
      await waitFor("the plain server", () => listening(a.out()).length === 1);
      const b = spawnServe(home, ["--supervise"]);
      expect(await b.p.exited).toBe(3);
      await waitFor("the supervisor's last line", () => b.out().includes("the server cannot start (code 3); exiting"), 5000);
    } finally { a.p.kill("SIGTERM"); await a.p.exited; }
  }, 60000);
});

describe("POST /api/restart without --supervise", () => {
  test("409 not_supervised; the usual Origin / content-type / method checks", async () => {
    const s = spawnServe(join(tmp, "home-plain"), []);
    try {
      await waitFor("the server", () => listening(s.out()).length === 1);
      expect((await me(s.base))!.supervised).toBe(false);
      expect(await restart(s.base)).toMatchObject({ status: 409, j: { code: "not_supervised" } });
      expect((await restart(s.base, { "content-type": "application/json" })).status).toBe(403); // no Origin
      expect((await restart(s.base, { origin: "http://evil.example", "content-type": "application/json" })).status).toBe(403);
      expect((await restart(s.base, { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await restart(s.base, {}, "GET")).status).toBe(405);
      expect(alive(s.p.pid)).toBe(true);
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
  }, 60000);

  test("PIAYN_SUPERVISED=1 alone (no IPC channel, no supervisor): not supervised, 409, still running", async () => {
    const s = spawnServe(join(tmp, "home-flag"), [], { PIAYN_SUPERVISED: "1" });
    try {
      await waitFor("the server", () => listening(s.out()).length === 1);
      expect((await me(s.base))!.supervised).toBe(false);
      expect(await restart(s.base)).toMatchObject({ status: 409, j: { code: "not_supervised" } });
      expect(alive(s.p.pid)).toBe(true);
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
  }, 60000);
});

describe("Settings > General > Restart server", () => {
  for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
  require("../public/i18n.js");
  require("../public/lib.js");
  const UI = (globalThis as any).PiaynLib;
  const I18N = (globalThis as any).PiaynI18n;

  test("restartedServer: an ok answer with another boot id", () => {
    expect(UI.restartedServer("a", { ok: true, boot: "b" })).toBe(true);
    expect(UI.restartedServer("a", { ok: true, boot: "a" })).toBe(false);
    expect(UI.restartedServer(undefined, { ok: true, boot: "b" })).toBe(true);
    expect([UI.restartedServer("a", null), UI.restartedServer("a", { ok: true }), UI.restartedServer("a", { boot: "b" }), UI.restartedServer("a", { ok: true, boot: "" })]).toEqual([false, false, false, false]);
  });

  test("texts in every language", () => {
    const was = I18N.locale(); // (the dictionaries are shared with the other test files: put it back)
    for (const loc of I18N_LOCALES) {
      I18N.setLocale(loc);
      for (const k of ["settings.restart", "settings.restart.hint", "settings.restart.button", "settings.restart.confirm", "settings.restart.waiting", "settings.restart.timeout", "err.not_supervised"]) {
        expect(I18N.has(k)).toBe(true);
        expect(I18N.t(k)).not.toBe(k);
      }
      expect(I18N.t("settings.restart.error", { error: "x" })).toContain("x");
    }
    // only the clicking tab reloads (app.js): the hint must not promise that every open page does
    I18N.setLocale("en");
    expect(I18N.t("settings.restart.hint")).toContain("reload other open pages and devices by hand");
    I18N.setLocale(was);
  });

  test("index.html / app.js: a hidden card shown from /api/me supervised; POST /api/restart, then a reload", () => {
    const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
    const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
    expect(html).toMatch(/<section id="sg-restart-card"[^>]* hidden>/);
    expect(html).toContain('id="sg-restart"');
    expect(app).toContain('$("sg-restart-card").hidden = !me.supervised');
    expect(app).toContain('api("/api/restart", { method: "POST"');
    expect(app).toMatch(/restartedServer\(before, me\)\) \{ location\.reload\(\)/);
  });
});
