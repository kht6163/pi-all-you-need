// `piayn serve` supervised (--supervise; the default since Stage 10.9l, D547 — --no-supervise is the one process) and
// POST /api/restart (Stage 2.5g): src/supervise.ts nextStep (restart at once on 75,
// backoff 1 s, 2 s, 4 s ... 30 s after crashes, reset after a stable run, the codes that end it) and supervise() with a
// small stand-in child; a real supervised server (PIAYN_STUB=1, temp PIAYN_HOME and HOME, 127.0.0.1, random port)
// restarted from the API, after a SIGKILL, and stopped with SIGTERM; /api/restart's refusals on a plain serve; the
// Settings > General button (lib.js restartedServer, texts in every language, index.html / app.js source checks). Run:
//   bun test tests/supervise.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { childArgs, createStopWatchdog, MAX_BACKOFF_MS, nextStep, RESTART_CODE, serverChildEnv, STABLE_MS, startupNames, STOP_KILL_MS, supervise, type SuperviseState } from "../src/supervise.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { reapAfterExit, serverEnv, spawnServe } from "./helpers/server.ts";
import { htmlSource, loadLib, withLocale } from "./helpers/source.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = tmpHome("piayn-sv-");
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

  test("serverChildEnv: a BUN_OPTIONS the supervisor was not started with (only .env gave it) stays empty; not known: as it is (Stage 7.4f)", () => {
    const env = { BUN_OPTIONS: "--preload ./x.ts", A: "1" };
    expect(serverChildEnv(env, new Set(["A"]))).toEqual({ BUN_OPTIONS: "", A: "1" });
    expect(serverChildEnv(env, new Set(["A", "BUN_OPTIONS"]))).toEqual(env);
    expect(serverChildEnv(env, undefined)).toEqual(env);
    expect(serverChildEnv({ A: "1" }, new Set())).toEqual({ A: "1" });
    // (this process's own start: what the test runner was given, not what it set since)
    process.env.PIAYN_SV_SET_LATER = "1";
    try { expect([startupNames()?.has("PATH"), startupNames()?.has("PIAYN_SV_SET_LATER")]).toEqual([true, false]); } finally { delete process.env.PIAYN_SV_SET_LATER; }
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

  test("SIGUSR2 while the child starts waits for its ready (Stage 5.1o: it used to kill the child before its handler, and a first start that dies ends supervision)", async () => {
    // run 1 says ready (and takes SIGUSR2) only after 300 ms: a SIGUSR2 before that would end it (no handler yet)
    const child = join(tmp, "slow.ts");
    writeFileSync(child, `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [f, mark] = process.argv.slice(2);
const n = (existsSync(f) ? Number(readFileSync(f, "utf8")) : 0) + 1;
writeFileSync(f, String(n));
writeFileSync(mark + n, "");
setTimeout(() => {
  process.on("SIGUSR2", () => process.exit(75));
  process.send?.({ type: "ready" });
  if (n === 2) setTimeout(() => process.exit(0), 50);
}, n === 1 ? 300 : 0);
setTimeout(() => {}, 10000);
`);
    const counter = join(tmp, "count-slow");
    const mark = join(tmp, "started-");
    const lines: string[] = [];
    const run = supervise({ cmd: [BUN, child, counter, mark], base: 10, log: (l) => lines.push(l) });
    await poll("the first child", () => existsSync(mark + 1), { ms: 10000, every: 50 });
    process.kill(process.pid, "SIGUSR2"); // to the supervisor (this process), which passes it on
    expect([await run, readFileSync(counter, "utf8")]).toEqual([0, "2"]);
    expect(lines.map((l) => l.replace(/pid \d+/, "pid N"))).toEqual(["restarting the server", "server up again (pid N)", "the server stopped (code 0); exiting"]);
  });

  test("a child that fails before it was ever up ends supervision with its code", async () => {
    const bad = join(tmp, "bad.ts");
    writeFileSync(bad, "process.exit(1);\n");
    const lines: string[] = [];
    expect(await supervise({ cmd: [BUN, bad], base: 10, log: (l) => lines.push(l) })).toBe(1);
    expect(lines).toEqual(["the server could not start (code 1); exiting"]);
  });

  // (Stage 6.0c, D330; pi-pocket 0.31 beta #395) run 1 says ready, then that it is stopping with code <argv 3>, then
  // <argv 4>: "hang" (a teardown that never ends: it ends itself after 20 s, for an old supervisor) or "crash" (exit 1);
  // run 2 says ready and exits 0
  const stopping = join(tmp, "stopping.ts");
  writeFileSync(stopping, `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [f, code, then] = process.argv.slice(2);
const n = (existsSync(f) ? Number(readFileSync(f, "utf8")) : 0) + 1;
writeFileSync(f, String(n));
process.send?.({ type: "ready" });
if (n === 1) setTimeout(() => {
  process.send?.({ type: "stopping", code: Number(code) });
  writeFileSync(f + ".pid", String(process.pid));
  if (then === "crash") setTimeout(() => process.exit(1), 50);
  else setTimeout(() => process.exit(9), 20000);
}, 50);
else setTimeout(() => process.exit(0), 50);
`);
  const stopRun = async (name: string, code: number, then: "hang" | "crash") => {
    const counter = join(tmp, `count-${name}`), lines: string[] = [];
    const t0 = Date.now();
    const exit = await supervise({ cmd: [BUN, stopping, counter, String(code), then], base: 10, stopMs: 300, log: (l) => lines.push(l.replace(/pid \d+/, "pid N")) });
    return { exit, runs: readFileSync(counter, "utf8"), lines, ms: Date.now() - t0, first: Number(readFileSync(`${counter}.pid`, "utf8")) };
  };

  test("a child that said it is stopping (75) and does not exit is killed after stopMs, and starts again at once (Stage 6.0c, D330)", async () => {
    const r = await stopRun("hang75", RESTART_CODE, "hang");
    expect([r.exit, r.runs]).toEqual([0, "2"]);
    expect(r.lines).toEqual(["the server did not stop within 0.3 s after it said it was stopping (code 75): killed it", "restarting the server", "server up again (pid N)", "the server stopped (code 0); exiting"]);
    expect(alive(r.first)).toBe(false);
    expect(r.ms).toBeGreaterThanOrEqual(300);
  }, 15_000);

  test("stopping with 0 and hanging: killed, and supervision ends with 0; a crash after saying it keeps its own code (Stage 6.0c)", async () => {
    const stop = await stopRun("hang0", 0, "hang");
    expect([stop.exit, stop.runs]).toEqual([0, "1"]);
    expect(stop.lines).toEqual(["the server did not stop within 0.3 s after it said it was stopping (code 0): killed it", "the server stopped (code 0); exiting"]);
    const crash = await stopRun("crash", RESTART_CODE, "crash");
    expect([crash.exit, crash.runs]).toEqual([0, "2"]);
    expect(crash.lines[0]).toBe("the server stopped (code 1); starting it again in 0.01 s");
    expect(crash.lines.join("\n")).not.toContain("killed it");
  }, 15_000);
});

describe("createStopWatchdog (Stage 6.0c, D330; pi-pocket 3d2506b7)", () => {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const schedule = (fn: () => void, ms: number) => { const t = { fn, ms, live: true }; timers.push(t); return () => { t.live = false; }; };
  const fire = () => { for (const t of timers.splice(0)) if (t.live) t.fn(); };

  test("a normal exit, a crash or another signal before the time cancels the kill and stays as it was", () => {
    for (const [code, signal] of [[75, null], [1, null], [null, "SIGABRT"], [null, "SIGKILL"]] as const) {
      let kills = 0;
      const w = createStopWatchdog(() => { kills++; return true; }, { ms: 1000, schedule });
      w.noteStopping(75);
      expect(timers.at(-1)!.ms).toBe(1000);
      expect(w.resolveExit(code, signal)).toEqual({ code, signal });
      fire();
      expect(kills).toBe(0);
    }
  });

  test("only its own kill that ended the child by SIGKILL gives the announced code; the first code counts; no timer without one", () => {
    for (const intended of [0, 75]) for (const sent of [true, false]) for (const [code, signal, hard] of [[null, "SIGKILL", true], [null, "SIGABRT", false], [0, null, false], [1, null, false]] as const) {
      let kills = 0;
      const w = createStopWatchdog(() => { kills++; return sent; }, { ms: 1000, schedule });
      w.noteStopping(intended);
      w.noteStopping(23);
      expect(timers.filter((t) => t.live).length).toBe(1);
      fire();
      expect(kills).toBe(1);
      expect(w.resolveExit(code, signal)).toEqual(sent && hard ? { code: intended, signal: null } : { code, signal });
    }
    const quiet = createStopWatchdog(() => { throw new Error("no kill"); }, { schedule });
    expect(quiet.resolveExit(null, "SIGKILL")).toEqual({ code: null, signal: "SIGKILL" });
    expect(timers.length).toBe(0);
    expect(STOP_KILL_MS).toBe(30_000);
  });
});

// ---- a real server ----------------------------------------------------------------------------------------------
/** `piayn serve` with a temp HOME and `extra` arguments (tests/helpers/server.ts spawnServe: a picked port, out() = stdout + stderr). */
const serveProc = (home: string, extra: string[], env: Record<string, string> = {}) => spawnServe({ home, args: extra, env: { HOME: testHome, ...env } });
/** pids of the "piayn listening" lines, in order (the log stamp's [pid N]). */
const listening = (out: string) => [...out.matchAll(/\[pid (\d+)\] piayn listening/g)].map((m) => Number(m[1]));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const me = async (base: string) => { try { const r = await fetch(`${base}/api/me`); return r.ok ? await r.json() : null; } catch { return null; } };
const restart = (base: string, headers: Record<string, string> = { origin: base, "content-type": "application/json" }, method = "POST") =>
  fetch(`${base}/api/restart`, { method, headers, body: method === "POST" ? "{}" : undefined }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));

describe("serve --supervise", () => {
  test("POST /api/restart, a SIGKILL and SIGTERM", async () => {
    const s = await serveProc(join(tmp, "home-sv"), ["--supervise"], { PIAYN_SUPERVISE_BACKOFF_MS: "50" });
    try {
      await poll("the first start", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      const first = (await me(s.base))!;
      expect(first.supervised).toBe(true);
      expect(typeof first.boot).toBe("string");
      const [pid1] = listening(s.out());
      expect(pid1).not.toBe(s.p.pid); // the server is the supervisor's child

      expect(await restart(s.base)).toEqual({ status: 200, j: { ok: true } });
      await poll("the restart", () => listening(s.out()).length === 2, { ms: 30_000, every: 50 });
      const pid2 = listening(s.out())[1];
      expect(pid2).not.toBe(pid1);
      await poll("the old process to end", () => !alive(pid1), { ms: 30_000, every: 50 });
      await poll("the new process to answer", async () => { const m = await me(s.base); return !!m && m.boot !== first.boot; }, { ms: 30_000, every: 50 });
      expect(s.out()).toContain("restart requested from the web UI");
      expect(s.out()).toContain("restarting the server");

      process.kill(pid2, "SIGKILL"); // a crash: started again after the (50 ms) backoff
      await poll("the start after the crash", () => listening(s.out()).length === 3, { ms: 30_000, every: 50 });
      expect(s.out()).toMatch(/the server stopped \(SIGKILL\); starting it again in 0\.05 s/);
      const pid3 = listening(s.out())[2];
      await poll("the new process to answer", async () => !!(await me(s.base)), { ms: 30_000, every: 50 });

      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
      expect(alive(pid3)).toBe(false); // the supervisor waited for its child
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 90000);

  test("POST /api/restart of a server whose exit never ends: the supervisor kills it after its stop watch and starts it again (Stage 6.0c, D330)", async () => {
    // a preload (the supervised child only, its first run): process.exit(75) does not end the process (pi-pocket #395: a
    // closed server whose exit waits on a stuck file call); it ends by itself after 60 s (an old supervisor waits for it)
    const entered = join(tmp, "hang-entered"), expired = join(tmp, "hang-expired"), preload = join(tmp, "hang-exit.ts");
    writeFileSync(preload, `
import { existsSync, writeFileSync } from "node:fs";
if (process.env.PIAYN_SUPERVISED === "1" && !existsSync(${JSON.stringify(entered)})) {
  const exit = process.exit.bind(process);
  process.exit = ((code?: number) => {
    if (code !== 75) return exit(code);
    writeFileSync(${JSON.stringify(entered)}, String(process.pid));
    setTimeout(() => { writeFileSync(${JSON.stringify(expired)}, ""); exit(code); }, 60_000);
  }) as typeof process.exit;
}
`);
    const s = await serveProc(join(tmp, "home-hang"), ["--supervise"], { PIAYN_SUPERVISE_STOP_MS: "1000", PIAYN_SUPERVISE_BACKOFF_MS: "50", BUN_OPTIONS: `--preload ${preload}` });
    let pid1 = 0;
    try {
      await poll("the first start", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      [pid1] = listening(s.out());
      expect(await restart(s.base)).toEqual({ status: 200, j: { ok: true } });
      await poll("the exit that hangs", () => existsSync(entered), { ms: 30_000, every: 50 });
      expect(readFileSync(entered, "utf8")).toBe(String(pid1));
      await poll("the start after the kill", () => listening(s.out()).length === 2, { ms: 30_000, every: 50 });
      expect(alive(pid1)).toBe(false);
      expect(existsSync(expired)).toBe(false);
      expect(s.out()).toContain("the server did not stop within 1 s after it said it was stopping (code 75): killed it");
      expect(s.out()).toContain("restarting the server");
      expect(s.out()).not.toMatch(/starting it again in/); // the announced 75, not a crash's backoff
      await poll("the new process to answer", async () => !!(await me(s.base)), { ms: 30_000, every: 50 });
      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
    } finally {
      s.p.kill("SIGKILL");
      await s.p.exited;
      if (pid1 && alive(pid1)) process.kill(pid1, "SIGKILL");
    }
  }, 90000);

  test("the server it starts reads no .env itself: it has the environment the supervisor read, as a plain serve reads it (Stage 7.4f, D386)", async () => {
    // bun reads .env, .env.<NODE_ENV> and .env.local in the folder it starts in, filling the variables it was not given.
    // The supervisor did, with no NODE_ENV (.env.development); its child, given NODE_ENV=production by .env, read
    // .env.production too, and the PIAYN_SUPERVISED_UNIT the supervisor takes out (said by it alone) came back from .env.
    // A BUN_OPTIONS in .env is read by neither a plain serve nor the supervisor (bun reads it before .env), but the
    // child got it in its environment and took it (a preload ran). And an --env-file in the account's own BUN_OPTIONS,
    // which bun loads with --no-env-file too, must not give the child back what the supervisor took out.
    const cwd = join(tmp, "dotenv-folder");
    mkdirSync(cwd, { recursive: true });
    const marking = join(tmp, "dotenv-marking.ts"), dumping = join(tmp, "dotenv-dump.ts"), envFile = join(tmp, "dotenv-account.env");
    writeFileSync(join(cwd, ".env"), `NODE_ENV=production\nPIAYN_PROBE_ENV=env\nPIAYN_SUPERVISED_UNIT=piayn-fake.service\nBUN_OPTIONS="--preload ${marking}"\n`);
    writeFileSync(join(cwd, ".env.development"), "PIAYN_PROBE_DEVELOPMENT=development\n");
    writeFileSync(join(cwd, ".env.production"), "PIAYN_PROBE_PRODUCTION=production\n");
    writeFileSync(envFile, "PIAYN_SUPERVISED_UNIT=from-env-file.service\nPIAYN_PROBE_FILE=file\n");
    const KEYS = ["NODE_ENV", "PIAYN_PROBE_ENV", "PIAYN_PROBE_DEVELOPMENT", "PIAYN_PROBE_PRODUCTION", "PIAYN_PROBE_FILE", "PIAYN_SUPERVISED_UNIT"];
    // (the folder's bunfig.toml preloads, for each server process but not the supervisor, a dump of the variables it
    // started with and whether .env's BUN_OPTIONS preload ran)
    writeFileSync(join(cwd, "bunfig.toml"), `preload = [${JSON.stringify(dumping)}]\n`);
    writeFileSync(marking, "(globalThis as any).__piaynMarked = true;\n");
    writeFileSync(dumping, `if (!process.argv.includes("--supervise")) setTimeout(() => require("node:fs").writeFileSync(process.env.PIAYN_PROBE_DUMP!, JSON.stringify({ ...Object.fromEntries(${JSON.stringify(KEYS)}.map((k) => [k, process.env[k] ?? null])), marked: !!(globalThis as any).__piaynMarked })), 0);\n`);
    const run = async (name: string, args: string[], env: Record<string, string> = {}) => {
      const dump = join(tmp, `dotenv-${name}.json`);
      const s = await spawnServe({ home: join(tmp, `home-dotenv-${name}`), args, cwd, env: { HOME: testHome, NODE_ENV: undefined, BUN_OPTIONS: undefined, PIAYN_PROBE_DUMP: dump, ...env } });
      try {
        await poll(`${name}: the server up`, () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
        const m = (await me(s.base))!;
        return { env: JSON.parse(readFileSync(dump, "utf8")), service: m.service };
      } finally { s.p.kill("SIGTERM"); await s.p.exited; }
    };
    const plain = await run("plain", []);
    expect(plain.env).toEqual({ NODE_ENV: "production", PIAYN_PROBE_ENV: "env", PIAYN_PROBE_DEVELOPMENT: "development", PIAYN_PROBE_PRODUCTION: null, PIAYN_PROBE_FILE: null, PIAYN_SUPERVISED_UNIT: "piayn-fake.service", marked: false });
    expect(await run("supervised", ["--supervise"])).toEqual({ env: { ...plain.env, PIAYN_SUPERVISED_UNIT: "" }, service: false });
    // (an explicit file takes the place of bun's own list: the .env files are not read then)
    const withFile = await run("plain-file", [], { BUN_OPTIONS: `--env-file=${envFile}` });
    expect([withFile.env.PIAYN_PROBE_FILE, withFile.env.PIAYN_SUPERVISED_UNIT]).toEqual(["file", "from-env-file.service"]);
    expect(await run("supervised-file", ["--supervise"], { BUN_OPTIONS: `--env-file=${envFile}` })).toEqual({ env: { ...withFile.env, PIAYN_SUPERVISED_UNIT: "" }, service: false });
  }, 60_000);

  test("SIGUSR2 to the supervisor restarts the server", async () => {
    const s = await serveProc(join(tmp, "home-usr2"), ["--supervise"]);
    try {
      await poll("the first start", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      s.p.kill("SIGUSR2");
      await poll("the restart", () => listening(s.out()).length === 2, { ms: 30_000, every: 50 });
      s.p.kill("SIGINT");
      expect(await s.p.exited).toBe(0);
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 60000);

  test("bad settings exit 2 in the supervisor, before any child", async () => {
    const s = await serveProc(join(tmp, "home-bad"), ["--supervise", "--thinking", "bogus"]);
    expect(await s.p.exited).toBe(2);
    await poll("the usage error", () => s.out().includes("--thinking must be one of"), { ms: 5000, every: 50 });
    expect(s.out()).not.toContain("[supervisor");
  });

  test("a held lock (exit 3) ends supervision", async () => {
    const home = join(tmp, "home-lock");
    const a = await serveProc(home, []);
    try {
      await poll("the plain server", () => listening(a.out()).length === 1, { ms: 30_000, every: 50 });
      const b = await serveProc(home, ["--supervise"]);
      expect(await b.p.exited).toBe(3);
      await poll("the supervisor's last line", () => b.out().includes("the server cannot start (code 3); exiting"), { ms: 5000, every: 50 });
    } finally { a.p.kill("SIGTERM"); await a.p.exited; }
  }, 60000);
});

// (Stage 10.9l, D547) serve's default is supervised; --no-supervise is the one process
/** The pids of this home's `bin/piayn.ts serve` processes (the supervisor and its server; nothing else runs that line). */
const serveProcs = (home: string) => {
  const r = Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,args="], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  return r.stdout.toString().split("\n").filter((l) => l.includes("bin/piayn.ts serve") && l.includes(` --home ${home} `)).map((l) => Number(l.trim().split(/\s+/)[0])).sort((a, b) => a - b);
};
describe("serve's default: supervised (Stage 10.9l, D547)", () => {
  test("no flag: the server is the supervisor's child (/api/me supervised), its address line once, no supervisor under it; SIGTERM stops both", async () => {
    const home = join(tmp, "home-def");
    const s = await spawnServe({ home, supervise: "default", env: { HOME: testHome } });
    try {
      await poll("the first start", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      const [pid] = listening(s.out());
      expect(pid).not.toBe(s.p.pid);
      expect((await me(s.base))!.supervised).toBe(true);
      // the child supervises nothing (PIAYN_SUPERVISED=1 and the IPC channel): two processes, one address line
      expect(serveProcs(home)).toEqual([s.p.pid, pid].sort((a, b) => a - b));
      expect(s.out().match(/piayn listening on /g)?.length).toBe(1);
      expect(s.out()).not.toContain("[supervisor"); // a start that went well: the supervisor says nothing
      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
      expect(alive(pid)).toBe(false);
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 60_000);

  test("--no-supervise: one process, not supervised; PIAYN_SUPERVISED=1 left in the shell does not stop a no-flag serve from supervising", async () => {
    const plain = await spawnServe({ home: join(tmp, "home-nosv"), args: ["--no-supervise"], env: { HOME: testHome } });
    try {
      await poll("the plain server", () => listening(plain.out()).length === 1, { ms: 30_000, every: 50 });
      expect(listening(plain.out())).toEqual([plain.p.pid]);
      expect((await me(plain.base))!.supervised).toBe(false);
      expect(await restart(plain.base)).toMatchObject({ status: 409, j: { code: "not_supervised" } });
    } finally { plain.p.kill("SIGTERM"); await plain.p.exited; }
    const left = await spawnServe({ home: join(tmp, "home-left"), supervise: "default", env: { HOME: testHome, PIAYN_SUPERVISED: "1" } });
    try {
      await poll("the supervised server", () => listening(left.out()).length === 1, { ms: 30_000, every: 50 });
      expect(listening(left.out())[0]).not.toBe(left.p.pid);
      expect((await me(left.base))!.supervised).toBe(true);
    } finally { left.p.kill("SIGTERM"); await left.p.exited; }
  }, 60_000);

  test("--supervise with --no-supervise: exit 2 before the home", () => {
    const home = join(tmp, "home-both");
    const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--port", "0", "--supervise", "--no-supervise"], { env: serverEnv(join(tmp, "home-both-env"), { HOME: testHome }), stdout: "pipe", stderr: "pipe", timeout: 20_000 });
    expect([r.exitCode, r.stderr.toString().includes("--supervise and --no-supervise"), existsSync(home)]).toEqual([2, true, false]);
  }, 30_000);

  test("a held home (exit 3), a taken port (exit 4), an address not up (exit 1): the supervisor ends with the code, the server started once", async () => {
    const once = (out: string, code: number, last: string) => [out.split("\n").filter((l) => l.startsWith("piayn: ")).length, out.split(last).length - 1, /starting it again|restarting the server/.test(out), code];
    const home = join(tmp, "home-def-lock");
    const a = await spawnServe({ home, args: ["--no-supervise"], env: { HOME: testHome } });
    try {
      await poll("the plain server", () => listening(a.out()).length === 1, { ms: 30_000, every: 50 });
      const b = await spawnServe({ home, supervise: "default", env: { HOME: testHome } });
      const code = await b.p.exited;
      await poll("the supervisor's last line", () => b.out().includes("(code 3); exiting"), { ms: 5000, every: 50 });
      expect(once(b.out(), code, "the server cannot start (code 3); exiting")).toEqual([1, 1, false, 3]);
    } finally { a.p.kill("SIGTERM"); await a.p.exited; }
    const held = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      const c = await spawnServe({ home: join(tmp, "home-def-port"), supervise: "default", port: held.port, env: { HOME: testHome } });
      const code = await c.p.exited;
      await poll("the supervisor's last line", () => c.out().includes("(code 4); exiting"), { ms: 5000, every: 50 });
      expect(once(c.out(), code, "the server cannot start (code 4); exiting")).toEqual([1, 1, false, 4]);
    } finally { held.stop(true); }
    // (a Tailscale address this computer does not have: EADDRNOTAVAIL before the first start completed)
    const LATE = "100.64.0.1";
    if (Object.values(networkInterfaces()).flat().some((x) => x?.address === LATE)) return;
    const d = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", join(tmp, "home-def-late"), "--host", LATE, "--port", "18793"], { env: serverEnv(join(tmp, "home-def-late"), { HOME: testHome }), stdout: "pipe", stderr: "pipe" });
    const reaped = reapAfterExit(d, join(tmp, "home-def-late"));
    const [out, err, code] = await Promise.all([new Response(d.stdout).text(), new Response(d.stderr).text(), d.exited]);
    await reaped;
    expect(once(out + err, code, "the server could not start (code 1); exiting")).toEqual([1, 1, false, 1]);
  }, 90_000);

  test("Ctrl+C in a terminal (SIGINT to the foreground process group: the server and the supervisor both): exit 0, nothing left, one shutdown", async () => {
    const home = join(tmp, "home-ctrlc");
    // (Stage 10.9v) the server paused 300 ms right after its address line (PIAYN_STUB_LISTEN_HOLD_MS), as a busy core
    // can: the signals land then, and it still shuts down by its own handler (they came after the line: a signal
    // ended it by the default action — no shutdown line, the supervisor still exit 0)
    const s = await spawnServe({ home, supervise: "default", env: { HOME: testHome, PIAYN_STUB_LISTEN_HOLD_MS: "300" } });
    let pid = 0;
    try {
      await poll("the server", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      [pid] = listening(s.out());
      expect(pid).not.toBe(s.p.pid);
      // (the terminal's line discipline sends the group's every process the signal: the server gets one from it and
      // one the supervisor passes on, and stops once)
      process.kill(pid, "SIGINT");
      s.p.kill("SIGINT");
      expect(await s.p.exited).toBe(0);
      expect(alive(pid)).toBe(false);
      expect(serveProcs(home)).toEqual([]);
      await poll("the shutdown line", () => s.out().includes("SIGINT: shutting down"), { ms: 5000, every: 50, last: () => s.out() });
      expect([s.out().split("SIGINT: shutting down").length - 1, s.out().split("piayn listening on ").length - 1]).toEqual([1, 1]);
    } finally {
      s.p.kill("SIGKILL");
      await s.p.exited;
      if (pid && alive(pid)) process.kill(pid, "SIGKILL");
    }
  }, 60_000);
});

describe("POST /api/restart without --supervise", () => {
  test("409 not_supervised; the usual Origin / content-type / method checks", async () => {
    const s = await serveProc(join(tmp, "home-plain"), []);
    try {
      await poll("the server", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      expect((await me(s.base))!.supervised).toBe(false);
      expect(await restart(s.base)).toMatchObject({ status: 409, j: { code: "not_supervised" } });
      expect((await restart(s.base, { "content-type": "application/json" })).status).toBe(403); // no Origin
      expect((await restart(s.base, { origin: "http://evil.example", "content-type": "application/json" })).status).toBe(403);
      expect((await restart(s.base, { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await restart(s.base, {}, "GET")).status).toBe(405);
      expect(alive(s.p.pid)).toBe(true);
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
  }, 60000);

  test("PIAYN_SUPERVISED=1 alone (no IPC channel, no supervisor) with --no-supervise: not supervised, 409, still running", async () => {
    const s = await serveProc(join(tmp, "home-flag"), [], { PIAYN_SUPERVISED: "1" });
    try {
      await poll("the server", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      expect((await me(s.base))!.supervised).toBe(false);
      expect(await restart(s.base)).toMatchObject({ status: 409, j: { code: "not_supervised" } });
      expect(alive(s.p.pid)).toBe(true);
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
  }, 60000);
});

describe("Settings > General > Restart server", () => {
  for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
  require("./helpers/i18n.ts");
  const UI = loadLib();
  const I18N = (globalThis as any).PiaynI18n;

  test("restartedServer: an ok answer with another boot id", () => {
    expect(UI.restartedServer("a", { ok: true, boot: "b" })).toBe(true);
    expect(UI.restartedServer("a", { ok: true, boot: "a" })).toBe(false);
    expect(UI.restartedServer(undefined, { ok: true, boot: "b" })).toBe(true);
    expect([UI.restartedServer("a", null), UI.restartedServer("a", { ok: true }), UI.restartedServer("a", { boot: "b" }), UI.restartedServer("a", { ok: true, boot: "" })]).toEqual([false, false, false, false]);
  });

  test("texts in every language", () => {
    for (const loc of I18N_LOCALES) withLocale(loc, () => {
      for (const k of ["settings.restart", "settings.restart.hint", "settings.restart.hintService", "settings.restart.button", "settings.restart.confirm", "settings.restart.waiting", "settings.restart.timeout", "err.not_supervised", "settings.restart.checking", "err.restart_deps", "err.restart_start", "err.restart_busy"]) {
        expect(I18N.has(k)).toBe(true);
        expect(I18N.t(k)).not.toBe(k);
      }
      expect(I18N.t("settings.restart.error", { error: "x" })).toContain("x");
    });
    // only the clicking tab reloads (app.js): the hint must not promise that every open page does
    expect(withLocale("en", () => I18N.t("settings.restart.hint"))).toContain("reload other open pages and devices by hand");
    // (Stage 6.7e, D363) as a systemd service: the supervisor too, enough after an update of piayn or its dependencies
    expect(withLocale("en", () => I18N.t("settings.restart.hintService"))).toContain("its supervising process too");
    // (Stage 9.7b, D454) bun install is no longer the owner's: the restart runs it when the dependencies changed
    expect(withLocale("en", () => I18N.t("settings.restart.hintService"))).toContain("(git pull; bun install runs by itself when needed)");
    expect(withLocale("en", () => I18N.t("settings.restart.hint"))).toContain("if the new code would not start, the server keeps running and says why");
    expect(withLocale("ko", () => I18N.t("settings.restart.hintService"))).toContain("감독 프로세스까지");
    // (Stage 10.9l, D547) /api/me says a service, not which: the words fit systemd's and launchd's; a server that is not
    // supervised was started with --no-supervise (the default is supervised)
    for (const loc of I18N_LOCALES) withLocale(loc, () => {
      expect([loc, I18N.t("settings.restart.hintService").includes("systemd"), I18N.t("settings.restart.hintService").includes("launchd")]).toEqual([loc, true, true]);
      expect([loc, I18N.t("err.not_supervised").includes("--no-supervise")]).toEqual([loc, true]);
    });
  });

  test("Settings > General's card (React since Stage 8.7g, web/features/general): hidden unless /api/me says supervised; POST /api/restart, then a reload", () => {
    const pane = readFileSync(join(ROOT, "web", "features", "general", "GeneralPane.tsx"), "utf8");
    // (behaviour: tests/web-general.test.tsx)
    expect(pane).toContain('<section id="sg-restart-card" className="card st-card" aria-labelledby="sg-restart-h" hidden={!me?.supervised}>');
    expect(pane).toContain('<button id="sg-restart" className="btn btn-outline" type="button" disabled={busy || waiting}');
    // (Stage 6.7e) the text as /api/me's service says: the whole service's restart, or the server's
    expect(pane).toContain('const hint = me?.service ? "settings.restart.hintService" : "settings.restart.hint";');
    expect(pane).toContain('await api("/api/restart", { method: "POST", body: "{}" });');
    expect(pane).toContain("if (restartedServer(before, next)) { location.reload(); return; }");
    expect(htmlSource()).not.toContain('id="sg-restart-card"');
  });
});
