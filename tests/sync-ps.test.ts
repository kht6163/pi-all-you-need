// (Stage 10.5l) No synchronous ps on a request path or in the server's own kills: a ps through spawnSync stops the
// event loop 20-50 ms (MP2b: what broke the e2e ssh module). Settings > LSP's memory, an MCP / endpoint request's
// refused targets (DevTools), a project's release, the runners' stop, the 60 s prune and the kill of a command whose
// leader ended read ps without blocking. The egress refusal stays whole: a check with no fresh look waits for one.
import { afterAll, afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdirSync, readFileSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as proc from "../src/platform/proc.ts";
import * as fetchMod from "../src/mcp/fetch.ts";
import { LspManager } from "../src/lsp/manager.ts";
import { killGroup } from "../src/project-runner.ts";
import { tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { testHostRunner } from "./helpers/runner.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-syncps-");
// (loaded so: the file runs on the code before this change too, to show what fails there)
const reapAsync: any = await import("../src/reap-async.ts").catch(() => ({}));
const h = await testHostRunner(join(tmp, "runner"));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** (Stage 10.6d) A zombie (killed, not reaped yet): ps' state Z, on Linux and macOS. Bun.spawnSync: not psRun, which syncPs counts. */
const zombie = (pid: number) => Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim().startsWith("Z");
const strays: number[] = [];
afterAll(() => { for (const p of strays) try { process.kill(p, "SIGKILL"); } catch {} });

/** Counts the synchronous ps calls (src/platform/proc.ts psRun) while `f` runs. */
async function syncPs<T>(f: () => Promise<T>): Promise<{ calls: number; value: T }> {
  const spy = spyOn(proc, "psRun");
  try { const value = await f(); return { calls: spy.mock.calls.length, value }; } finally { spy.mockRestore(); }
}

describe("the request paths ask no synchronous ps", () => {
  afterEach(() => (fetchMod as any).resetDevtoolsLook?.());

  test("Settings > LSP (list): the local servers' memory from one ps read without blocking", async () => {
    const m = new LspManager({ log() {}, enabled: () => true });
    const fake = (pid: number) => ({ status: () => ({ pid }), backend: { kind: "local" }, state: "running" });
    (m as any).insts.set("a", fake(process.pid));
    (m as any).insts.set("b", fake(process.ppid));
    const { calls, value } = await syncPs(() => m.list());
    expect(calls).toBe(0);
    expect(value.map((s: any) => s.memoryMB > 0)).toEqual([true, true]);
  });

  test("an MCP request: no synchronous ps; with no fresh look it waits for one (the loop runs meanwhile) and refuses a DevTools port", async () => {
    const port = 41000 + (process.pid % 900);
    let ticks = 0;
    const tick = setInterval(() => ticks++, 5);
    // a slow ps without blocking: 150 ms, then a browser with that DevTools port
    const slow = spyOn(proc, "psRunAsync").mockImplementation(async () => { await Bun.sleep(150); return { status: 0, stdout: `/opt/chrome --remote-debugging-port=${port}\n` }; });
    const sent: string[] = [];
    try {
      const f = fetchMod.createMcpFetch({ origin: `http://127.0.0.1:${port}`, net: "loopback", callMaxMs: 5000, env: {}, home: { root: tmp, data: join(tmp, "data") }, baseFetch: async (u) => { sent.push(u); return new Response("{}"); } });
      const t0 = ticks;
      const { calls, value } = await syncPs(() => f(`http://127.0.0.1:${port}/mcp`, { method: "POST", body: "{}" }).then(() => "sent", (e) => String(e?.code ?? e)));
      expect({ calls, value, sent: sent.length }).toEqual({ calls: 0, value: "mcp_self_target", sent: 0 });
      expect(ticks - t0).toBeGreaterThan(5); // the event loop ran while ps did
    } finally { slow.mockRestore(); clearInterval(tick); }
  });

  test("the endpoints' and an SSH host's refused targets (serviceTargets, selfTargets): no synchronous ps", async () => {
    const { calls, value } = await syncPs(async () => [await fetchMod.serviceTargets(), await fetchMod.selfTargets({ root: tmp, data: join(tmp, "data"), env: {} })]);
    expect(calls).toBe(0);
    expect(value.map((t) => t.ports.has(9222))).toEqual([true, true]);
  });

  test("a DevTools port seen once stays refused when a later ps fails; an older look is never used", async () => {
    const port = 42000 + (process.pid % 900);
    let n = 0;
    const runAsync: proc.OsRunAsync = async () => (++n === 1 ? { status: 0, stdout: `chrome --remote-debugging-port ${port}\n` } : { status: 1, stdout: "" });
    const now = Date.now();
    expect(await fetchMod.devtoolsPortsNow({ runAsync, ps: "/bin/ps", now })).toEqual([port]);
    expect(fetchMod.devtoolsPortsNow({ runAsync, ps: "/bin/ps", now: now + 100 })).toEqual([port]); // fresh: at once
    const later = fetchMod.devtoolsPortsNow({ runAsync, ps: "/bin/ps", now: now + fetchMod.DEVTOOLS_FRESH_MS + 1 });
    expect(later).toBeInstanceOf(Promise); // stale: a new look, waited for
    expect(await later).toEqual([port]); // that ps failed: the ports seen before
    expect(n).toBe(2);
  });
});

describe("the runners' reaps and kills ask no synchronous ps on the loop", () => {
  test("release() kills what the project's shell left (a worker's ps), the loop asks none; stop() too", async () => {
    const { runners, project, env } = h;
    const out = join(project.path, "bg");
    const pending = (env() as any).exec(`sleep 6017 > /dev/null 2>&1 & echo $! > ${out}; wait`, {}, { abortSignal: new AbortController().signal }).catch(() => {});
    await poll("the child's pid", () => existsSync(out) && readFileSync(out, "utf8").trim() !== "", { ms: 5000 });
    const child = Number(readFileSync(out, "utf8"));
    strays.push(child);
    expect(alive(child)).toBe(true);
    const { calls } = await syncPs(() => runners.release(project.id));
    expect(calls).toBe(0);
    await poll("the background child killed", () => !alive(child) || zombie(child), { ms: 3000 });
    await pending;
    runners.get(project);
    const again = await syncPs(() => runners.stop());
    expect(again.calls).toBe(0);
  });

  test("the 60 s prune: a pidfile whose process is gone goes, on a table read without blocking; no pidfile: no ps", async () => {
    const dir = join(tmp, "prune");
    mkdirSync(dir, { recursive: true });
    const asyncPs = spyOn(proc, "psRunAsync");
    try {
      expect((await syncPs(() => reapAsync.pruneDeadAsync(dir))).value).toEqual({ killed: [], pruned: 0 });
      expect(asyncPs.mock.calls.length).toBe(0);
      const done = Bun.spawn(["true"]);
      await done.exited;
      const f = join(dir, `x-${done.pid}`);
      writeFileSync(f, `${done.pid} ${done.pid}\n`);
      const old = new Date(Date.now() - 3_600_000);
      utimesSync(f, old, old);
      const { calls, value } = await syncPs(() => reapAsync.pruneDeadAsync(dir));
      expect({ calls, pruned: value.pruned, kept: value.kept, file: existsSync(f) }).toEqual({ calls: 0, pruned: 1, kept: undefined, file: false });
      expect(asyncPs.mock.calls.length).toBe(1);
    } finally { asyncPs.mockRestore(); }
  });

  test("killGroup of a command whose leader ended: its group's member killed, no synchronous ps", async () => {
    const p = Bun.spawn(["/bin/sh", "-c", "sleep 6018 > /dev/null 2>&1 & echo $!"], { detached: true, stdout: "pipe" });
    const child = Number((await new Response(p.stdout).text()).trim());
    strays.push(child);
    await p.exited;
    const gone = () => !alive(child) || zombie(child);
    const { calls } = await syncPs(async () => { killGroup(p as any); await poll("the group's member killed", gone, { ms: 3000 }); });
    expect(calls).toBe(0);
  });
});

test("the files of this change call no synchronous ps (a request path, a server kill)", () => {
  const SYNC = /\b(procStat|psRun|psTable|groupHasMembers|rssTreeKb|reapAll|reapHostSessions|reapProcessGroups|hostTree|parentPid|argsOf|startupEnvNames|endTree|spawnSync|execFileSync|devtoolsPortsSync)\b(?!Async|OrNone)/g;
  const code = (f: string) => readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/ \/\/ .*$/gm, "");
  for (const f of ["src/lsp/manager.ts", "src/mcp/fetch.ts", "src/mcp/ssh-http.ts", "src/endpoints.ts", "src/project-runner.ts", "src/features/projects.ts"]) {
    expect(`${f}: ${[...code(f).matchAll(SYNC)].map((m) => m[1]).join(",")}`).toBe(`${f}: `);
  }
  // the server: its start's reap only (before it listens); the prune is reap-async's
  const server = [...code("src/server.ts").matchAll(SYNC)].map((m) => m[1]);
  expect(server).toEqual(["reapProcessGroups", "reapProcessGroups"]); // the import and the start-up reap
  expect(code("src/server.ts")).toMatch(/setInterval\(\(\) => \{ if \(!pruning\) \{ pruning = true; void pruneDeadAsync\(/);
});
