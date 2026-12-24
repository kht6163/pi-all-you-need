// Heavy background tasks take turns (Stage 10.9g, D542; after pi-pocket (MIT) 0.33 a0bb2a90 #493): a start with
// heavy: true takes one of the server's heavy slots (the setting, default 1), else waits — its record "starting" with
// `waiting`, nothing spawned, so no quiet clock runs — and starts by itself when a slot frees. A stop, the session's
// agent stop (D540), a deleted session and the server's stop take a waiting one out of the line (no slot kept, the next
// one starts). Tasks without heavy are not in the line. The tool's schema with its heavy parameter is pinned here (the
// tool's bytes changed once in 10.9g). BackgroundTasks on a real project runner, its session's place stubbed (no
// server, no agent; notify off: no courier).
// Run: bun run t tests/background-heavy.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import * as BGS from "../src/background.ts";
import * as FBG from "../src/features/background.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { testRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-bgheavy-");
const B: any = BGS;

describe("heavy tasks: the tool and the texts", () => {
  test("the tool's parameters: heavy with its one line (pinned bytes); a start passes it on; a waiting one's answer and outcome", async () => {
    const got: any[] = [];
    const waiting: BGS.BgRecord = { id: "bgw1", sid: "1", command: "make", cwd: "/p", startedAt: Date.now(), status: "starting", code: null, notify: true, readAt: 0, quietMinutes: 60, quietMs: 3_600_000, heavy: true, waiting: true } as any;
    const tool: any = BGS.createBackgroundTool({ start: async (...a: any[]) => { got.push(a); return waiting; }, read: async () => undefined, list: async () => [waiting], stop: async () => undefined });
    expect(JSON.stringify(tool.parameters.properties.heavy)).toBe(JSON.stringify({ type: "boolean", description: "start: true for a build or test run that loads the machine; heavy tasks start one at a time, so it may wait for its turn" }));
    expect(Object.keys(tool.parameters.properties)).toEqual(["action", "command", "notify", "quietMinutes", "id", "heavy"]);
    const text = (r: any) => r.output[0].text;
    const started = text(await tool.execute({ action: "start", command: "make", heavy: true }, { conversationId: "1" }));
    expect(started).toBe("Queued bgw1 in /p: it waits for a heavy slot (other heavy tasks run now) and starts by itself; its quiet limit counts from then. You get a message when it ends. It is stopped if it prints nothing for 60 minutes (quietMinutes 0: never). Read what it prints with action output, id bgw1.");
    await tool.execute({ action: "start", command: "ls" }, { conversationId: "1" });
    expect(got.map((a) => a[4])).toEqual([true, false]);
    expect(text(await tool.execute({ action: "list" }, { conversationId: "1" }))).toStartWith("bgw1: waiting for a heavy slot, for ");
    expect(BGS.bgOutcome({ status: "starting", code: null })).toBe("starting");
  });
});

const R = await testRunner(tmp);

describe("heavy tasks: on a project runner", () => {
  const logs: string[] = [];
  const all: any[] = [];
  const make = (name: string) => {
    class T extends (FBG as any).BackgroundTasks {
      protected async place(cid: string) { return { sid: String(Number(cid)), cwd: R.ws, backend: R.runner }; }
    }
    const t: any = new T({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true }, log: (l: string) => logs.push(l), dataDir: join(tmp, name), agent: () => { throw new Error("no agent here"); } });
    t.quietMinutes = 0;
    all.push(t);
    return t;
  };
  afterAll(async () => { for (const t of all) await t.close?.(); await R.runners.stop(); });
  const st = (t: any, sid: string, id: string) => t.find(sid, id);
  const until = (what: string, t: any, sid: string, id: string, ok: (r: any) => boolean) => poll(what, () => st(t, sid, id), { ok, ms: 15000 });
  const said = (t: any, sid: string, id: string, text: string) => poll(`${id} said ${text}`, () => t.output(st(t, sid, id)).text, { ok: (x: string) => x.includes(text), ms: 15000 });

  test("two heavy: the second waits (starting, waiting, nothing spawned) until the first ends, then starts by itself; one without heavy is not held", async () => {
    const t = make("one");
    const a = await t.start("7", "echo a-on; sleep 30", false, undefined, true);
    await said(t, "7", a.id, "a-on");
    const b = await t.start("8", "echo b-ran", false, undefined, true);
    expect([b.status, b.waiting, b.heavy, b.pid]).toEqual(["starting", true, true, undefined]);
    expect(t.view(b)).toMatchObject({ status: "starting", heavy: true, waiting: true });
    expect(t.heavyCounts()).toEqual({ running: 1, waiting: 1 });
    // a task without heavy starts at once, and its end frees nothing
    const plain = await t.start("8", "echo plain-ran", false);
    expect(plain.status).toBe("running");
    await until("plain ended", t, "8", plain.id, (r) => r.status === "exited");
    await Bun.sleep(300);
    expect(st(t, "8", b.id)).toMatchObject({ status: "starting", waiting: true });
    expect(t.output(st(t, "8", b.id)).text).toBe("");
    // the first ends (an agent's stop): the second starts and runs to its end
    await t.stop("7", a.id);
    await until("b ended", t, "8", b.id, (r) => r.status === "exited");
    expect(st(t, "8", b.id).waiting).toBeUndefined();
    expect(t.output(st(t, "8", b.id)).text).toBe("b-ran\n");
    expect(t.heavyCounts()).toEqual({ running: 0, waiting: 0 });
  }, 30000);

  test("the setting at 2: two heavy run at once; a third waits; a higher setting starts it now; the setting is kept in background.json", async () => {
    const t = make("two");
    t.setSettings({ heavy: 2 });
    const a = await t.start("7", "echo a-on; sleep 30", false, undefined, true);
    const b = await t.start("7", "echo b-on; sleep 30", false, undefined, true);
    const c = await t.start("7", "echo c-on; sleep 30", false, undefined, true);
    expect([a.status, b.status, c.status, c.waiting]).toEqual(["running", "running", "starting", true]);
    await said(t, "7", b.id, "b-on");
    t.setSettings({ heavy: 3 });
    await said(t, "7", c.id, "c-on");
    expect(t.heavyCounts()).toEqual({ running: 3, waiting: 0 });
    const again = make("two");
    expect(again.heavy).toBe(3);
    for (const x of [a, b, c]) await t.stop("7", x.id);
  }, 30000);

  test("a stop of a waiting one: stopped without a spawn, out of the line, the next waiting one starts in turn; stopSession and dropSession take theirs out; the server's stop marks them lost", async () => {
    const t = make("three");
    const a = await t.start("7", "echo a-on; sleep 30", false, undefined, true);
    const b = await t.start("7", "echo b-ran", false, undefined, true);
    const c = await t.start("7", "echo c-ran", false, undefined, true);
    expect([b.waiting, c.waiting]).toEqual([true, true]);
    const r = await t.stop("7", b.id, "person");
    expect(r).toMatchObject({ status: "stopped", by: "person", told: true, code: null });
    expect(r.waiting).toBeUndefined();
    expect(t.heavyCounts()).toEqual({ running: 1, waiting: 1 });
    await t.stop("7", a.id);
    await until("c ended", t, "7", c.id, (x) => x.status === "exited");
    expect(t.output(st(t, "7", b.id)).text).toBe(""); // (b never ran)
    // the session's agent stop (D540) counts and ends its waiting ones; another session's stays in line
    const d = await t.start("9", "echo d-on; sleep 30", false, undefined, true);
    const e = await t.start("10", "echo e-ran", false, undefined, true);
    const f = await t.start("9", "echo f-ran", false, undefined, true);
    expect(await t.stopSession("9")).toEqual({ stopped: 2, dropped: 0 });
    expect([st(t, "9", d.id).status, st(t, "9", f.id).status, st(t, "9", f.id).told]).toEqual(["stopped", "stopped", true]);
    await until("e ended", t, "10", e.id, (x) => x.status === "exited");
    // a deleted session's waiting one goes with it
    const g = await t.start("11", "echo g-on; sleep 30", false, undefined, true);
    const h = await t.start("12", "echo h-ran", false, undefined, true);
    expect(h.waiting).toBe(true);
    await t.dropSession("12");
    expect([t.find("12", h.id), t.heavyCounts()]).toEqual([undefined, { running: 1, waiting: 0 }]);
    // the server's stop: the waiting one is lost, never spawned
    const i = await t.start("11", "echo i-ran", false, undefined, true);
    await t.close();
    expect([st(t, "11", g.id).status, st(t, "11", i.id).status, st(t, "11", i.id).waiting, t.heavyCounts().waiting]).toEqual(["lost", "lost", undefined, 0]);
  }, 40000);

  test("a waiting one with a short quiet limit is not stopped as quiet: its clock starts at its spawn", async () => {
    process.env.PIAYN_BG_QUIET_UNIT_MS = "200";
    let t: any, real: any;
    try {
      real = make("four-real"); // (Stage 11.8m, FX7) without PIAYN_STUB=1 the tests' knob is not read
      process.env.PIAYN_STUB = "1";
      t = make("four");
    } finally { delete process.env.PIAYN_BG_QUIET_UNIT_MS; delete process.env.PIAYN_STUB; }
    expect([real.quietUnitMs, t.quietUnitMs]).toEqual([60_000, 200]);
    await real.close();
    const a = await t.start("7", "echo a-on; sleep 30", false, 0, true);
    const b = await t.start("7", "echo b-on; sleep 2; echo b-done", false, 2, true);
    expect(b.waiting).toBe(true);
    await Bun.sleep(1200); // (three quiet limits of b's)
    expect(st(t, "7", b.id)).toMatchObject({ status: "starting", waiting: true });
    await t.stop("7", a.id);
    await said(t, "7", b.id, "b-on");
    await until("b ended", t, "7", b.id, (x) => !BGS.bgLive(x.status));
    expect(st(t, "7", b.id).status).toBe("quiet"); // (its own clock, once it ran: 2 s of nothing past its 400 ms)
    expect(B.bgOutcome({ status: "starting", code: null, waiting: true })).toBe("waiting for a heavy slot");
  }, 30000);
});

describe("(Stage 13.1k) a stop while the spawn is on its way", () => {
  /** A task whose backend answers its spawn when the test says so; what was told, the process the spawn answers. */
  const starting = async (name: string, sid: string, o: { heavy?: boolean } = {}) => {
    const came = Promise.withResolvers<void>(), go = Promise.withResolvers<void>();
    const told: string[] = [];
    let proc: any;
    const backend = { spawn: async (...a: any[]) => { came.resolve(); await go.promise; proc = await (R.runner as any).spawn(...a); return proc; } };
    const t: any = new (class extends (FBG as any).BackgroundTasks {
      protected async place(cid: string) { return { sid: String(Number(cid)), cwd: R.ws, backend }; }
      tellSoon(s: string) { told.push(s); }
    })({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true }, log: () => {}, dataDir: join(tmp, name), agent: () => { throw new Error("no agent here"); } });
    t.quietMinutes = 0;
    const started = t.start(sid, "echo on; sleep 30", true, undefined, o.heavy);
    await came.promise;
    const id: string = t.of(sid)[0].id;
    expect(t.find(sid, id).status).toBe("starting");
    /** The spawn answers: its start's record, once its process is gone. */
    const answer = async () => { go.resolve(); const r = await started; await proc.exited; return r; };
    return { t, id, told, answer };
  };

  test("the tool's stop, a person's and the session's: its process killed as the spawn answers, the record stopped, told as a running one's stop", async () => {
    for (const [name, stop, by, told] of [
      ["spawn-agent", (t: any, id: string) => t.stop("7", id), undefined, []],
      ["spawn-person", (t: any, id: string) => t.stop("7", id, "person"), "person", ["7"]],
      ["spawn-session", async (t: any) => (await t.stopSession("7")).stopped, undefined, []],
    ] as const) {
      const s = await starting(name, "7", { heavy: true });
      const stopped = stop(s.t, s.id);
      const r = await s.answer();
      const got = await stopped;
      expect([name, name === "spawn-session" ? got : got.status]).toEqual([name, name === "spawn-session" ? 1 : "stopped"]);
      expect([name, r.status, r.by, r.told, s.told, s.t.heavyCounts().running]).toEqual([name, "stopped", by, !told.length, [...told], 0]);
      await s.t.close();
    }
  }, 40000);

  test("(13.1p) the tool's stop of a spawn slower than its wait: the answer says the stop is asked for, not that it ended; stopped as the spawn answers", async () => {
    const s = await starting("spawn-slow", "7");
    const tool: any = BGS.createBackgroundTool(s.t.toolDeps());
    const stop = async () => (await tool.execute({ action: "stop", id: s.id }, { conversationId: "7" })).output[0].text;
    const sleep = Bun.sleep;
    let said = "";
    try {
      Bun.sleep = ((ms: any) => sleep(ms === 5000 ? 0 : ms)) as any; // (its wait for the spawn, over at once)
      said = await stop();
    } finally { Bun.sleep = sleep; }
    expect(said).toBe(`${s.id} is still starting: its stop is asked for, and it is stopped as soon as it has started. Check it with action list.`);
    expect((await s.answer()).status).toBe("stopped");
    expect([await stop(), s.told]).toEqual([`Stopped ${s.id}.`, []]);
    await s.t.close();
  }, 40000);

  test("a deleted session's: its process killed, no record and no log left, nothing told", async () => {
    const s = await starting("spawn-drop", "7");
    const dropped = s.t.dropSession("7");
    await s.answer();
    await dropped;
    expect([s.t.of("7"), s.t.running(), s.told]).toEqual([[], [], []]);
    expect(readdirSync(join(tmp, "spawn-drop", "background", "logs"))).toEqual([]);
    await s.t.close();
  }, 40000);
});

describe("(Stage 11.2b, D566) tasks a restart cut off: told once after it", () => {
  test("the server's stop marks the agent's running and waiting tasks lost and untold (a kind's own stays told); a crash's (load) the same; the message says what to do", async () => {
    const t = new (class extends (FBG as any).BackgroundTasks {
      protected async place(cid: string) { return { sid: String(Number(cid)), cwd: R.ws, backend: R.runner }; }
    })({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true }, log: () => {}, dataDir: join(tmp, "lost"), agent: () => { throw new Error("no agent here"); } }) as any;
    t.quietMinutes = 0;
    const a = await t.start("21", "echo a-on; sleep 30", false, undefined, true);
    const b = await t.start("21", "echo b-ran", true, undefined, true);
    await poll("a on", () => t.output(t.find("21", a.id)).text, { ok: (x: string) => x.includes("a-on"), ms: 15000 });
    await t.close();
    expect([t.find("21", a.id), t.find("21", b.id)].map((r: any) => [r.status, r.told])).toEqual([["lost", false], ["lost", false]]);
    // a crash: the records still say running when the next server loads them; a kind's (it resumes by itself) stays told
    const file = join(tmp, "crash", "background", "tasks.json");
    require("node:fs").mkdirSync(join(tmp, "crash", "background"), { recursive: true });
    const rec = (id: string, kind?: string) => ({ id, sid: "22", command: "sleep 9", cwd: "/p", startedAt: 1, status: "running", code: null, notify: false, readAt: 0, ...(kind ? { kind } : {}) });
    require("node:fs").writeFileSync(file, JSON.stringify([rec("bgc1"), rec("bgc2", "antigravity")]));
    const c: any = new (FBG as any).BackgroundTasks({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true }, log: () => {}, dataDir: join(tmp, "crash"), agent: () => { throw new Error("no agent here"); } });
    expect([c.find("22", "bgc1"), c.find("22", "bgc2")].map((r: any) => [r.status, r.told])).toEqual([["lost", false], ["lost", true]]);
    c.closing = true; // (no courier: no agent here)
    const msg = BGS.bgMessage(t.find("21", a.id), "a-on\n");
    expect(msg).toContain("ended when the piayn server stopped or restarted");
    expect(msg).toContain("not stopped by a person");
    expect(msg).toContain("this is a case where running an interrupted command again is allowed");
  }, 40000);
});
