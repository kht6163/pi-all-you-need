// Stage 11.2a (D565): [Update] / [Restart] "when idle" (src/drain.ts, src/features/drain.ts, the routes' when=idle).
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workingConversations } from "../src/activity.ts";
import { Drain, type DrainCounts } from "../src/drain.ts";
import { createRestartGate, registerAboutRoutes } from "../src/features/about.ts";
import { holdSends, registerDrainRoutes } from "../src/features/drain.ts";
import { registerUpdateRoutes } from "../src/features/update.ts";
import { sendRefusal } from "../src/session-send.ts";

const until = async (f: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await Bun.sleep(5); return f(); };
const zero: DrainCounts = { sessions: 0, background: 0, skills: 0 };

/** A drain over counts the test sets, with a run that records its calls and the hold. */
function harness(o: { maxMs?: number; run?: () => Promise<any> } = {}) {
  const st = { counts: { ...zero } as DrainCounts, holds: 0, held: false, runs: 0, readsWhileHeld: [] as DrainCounts[], afterHold: undefined as DrainCounts | undefined, events: [] as any[] };
  const gate = createRestartGate();
  const drain = new Drain({
    counts: () => { if (st.held && st.afterHold) { const c = st.afterHold; st.afterHold = undefined; return c; } return st.counts; },
    gate, log: () => {}, pollMs: 10, maxMs: o.maxMs ?? 60_000,
    hold: () => { st.holds++; st.held = true; return () => { st.held = false; }; },
    onChange: (v) => st.events.push(v),
  });
  const run = o.run ?? (async () => { st.runs++; return { ok: true as const }; });
  return { st, gate, drain, run };
}

describe("Drain", () => {
  test("nothing at work: the run goes at once, behind the hold; the gate stays (the process restarts)", async () => {
    const { st, gate, drain, run } = harness();
    expect(drain.begin("update", run, "v2026.1.2")).toMatchObject({ waiting: { kind: "update", tag: "v2026.1.2", phase: "waiting" } });
    expect(await until(() => st.runs === 1)).toBe(true);
    expect([st.holds, st.held, gate.busy(), drain.view().waiting?.phase]).toEqual([1, true, "update", "applying"]);
  });

  test("busy: waits; once idle the run goes; another begin meanwhile is refused (the gate)", async () => {
    const { st, gate, drain, run } = harness();
    st.counts = { sessions: 2, background: 1, skills: 0 };
    drain.begin("restart", run);
    await Bun.sleep(60);
    expect([st.runs, st.holds, gate.busy()]).toEqual([0, 0, "restart"]);
    expect(drain.view()).toMatchObject({ counts: { sessions: 2, background: 1 }, waiting: { kind: "restart", phase: "waiting" } });
    expect(drain.begin("update", run)).toBeUndefined();
    st.counts = { ...zero };
    expect(await until(() => st.runs === 1)).toBe(true);
    expect(st.holds).toBe(1);
  });

  test("the race: a run that starts between the idle look and the hold keeps it waiting (the hold goes again)", async () => {
    const { st, drain, run } = harness();
    st.afterHold = { sessions: 1, background: 0, skills: 0 }; // the look after the hold sees a run
    drain.begin("update", run, "v1");
    expect(await until(() => st.holds >= 1)).toBe(true);
    await Bun.sleep(5);
    // the first hold went without a run; with the counts 0 the next look runs it
    expect(await until(() => st.runs === 1)).toBe(true);
    expect(st.holds).toBe(2);
  });

  test("the limit: nothing forced — it ends as timeout with the counts, the gate goes; [Cancel] too; [Now] runs while busy", async () => {
    const a = harness({ maxMs: 30 });
    a.st.counts = { sessions: 1, background: 0, skills: 1 };
    a.drain.begin("update", a.run, "v1");
    expect(await until(() => !a.drain.active())).toBe(true);
    expect(a.st.runs).toBe(0);
    expect(a.gate.busy()).toBeUndefined();
    expect(a.drain.view().last).toMatchObject({ kind: "update", tag: "v1", why: "timeout", counts: { sessions: 1, skills: 1 } });

    const b = harness();
    b.st.counts = { sessions: 1, background: 0, skills: 0 };
    b.drain.begin("restart", b.run);
    expect(b.drain.cancel()).toBe(true);
    expect([b.gate.busy(), b.drain.view().last?.why, b.drain.cancel(), b.drain.goNow()]).toEqual([undefined, "cancelled", false, false]);
    await Bun.sleep(40);
    expect(b.st.runs).toBe(0);

    const c = harness();
    c.st.counts = { sessions: 3, background: 2, skills: 0 };
    c.drain.begin("restart", c.run);
    expect(c.drain.goNow()).toBe(true);
    expect(await until(() => c.st.runs === 1)).toBe(true);
    expect(c.drain.cancel()).toBe(false); // (applying: not cancelled)
  });

  test("a run that fails lets the hold and the gate go and says why", async () => {
    const { st, gate, drain } = harness({ run: async () => ({ ok: false, code: "restart_start", error: "no" }) });
    drain.begin("restart", async () => ({ ok: false as const, code: "restart_start", error: "the new code does not load" }));
    expect(await until(() => !drain.active())).toBe(true);
    expect([st.held, gate.busy()]).toEqual([false, undefined]);
    expect(drain.view().last).toMatchObject({ kind: "restart", why: "failed", code: "restart_start", error: "the new code does not load" });
  });
});

describe("what is waited for", () => {
  test("workingConversations: every live non-background task's conversation, a subagent's (owned) too", () => {
    const graph = { tasks: { 1: { conversationId: 5, conversations: [9] }, 2: { conversationId: 9 }, 3: { conversationId: 7, background: true }, 4: { conversationId: 11 } } };
    expect([...workingConversations(graph)].sort()).toEqual(["11", "5", "9"]);
    expect(workingConversations(undefined).size).toBe(0);
  });

  test("holdSends: every send refused with server_restarting (until settles at release); released: none", async () => {
    const release = holdSends();
    const r = sendRefusal("42");
    expect([r?.code, r?.status]).toEqual(["server_restarting", 409]);
    let settled = false;
    void r!.until!.then(() => { settled = true; });
    release();
    await Bun.sleep(0);
    expect([settled, sendRefusal("42")]).toEqual([true, undefined]);
  });
});

describe("routes", () => {
  const json = (s: number, b: unknown) => Response.json(b, { status: s });
  const routes = () => {
    const m = new Map<string, (c: any) => Promise<Response>>();
    return { m, route: ((path: string, _o: unknown, h: any) => { m.set(path, h); }) as any };
  };
  const body = (b: unknown) => ({ smallJson: async () => ({ body: b }) });

  test("POST /api/restart?when=idle: busy, 202 waiting (no restart yet); /api/drain now runs it; not busy: at once as before", async () => {
    const gate = createRestartGate();
    let counts = { sessions: 1, background: 0, skills: 0 }, restarts = 0;
    const drain = new Drain({ counts: () => counts, gate, hold: () => () => {}, log: () => {}, pollMs: 10 });
    const { m, route } = routes();
    registerAboutRoutes({ route, json, log: () => {}, supervised: true, service: false, restart: () => { restarts++; }, prepareRestart: async () => ({ ok: true, installed: false }), gate, drain } as any);
    registerDrainRoutes({ route, json, drain });
    const post = (q = "") => m.get("/api/restart")!({ req: new Request(`http://127.0.0.1/api/restart${q}`, { method: "POST" }) });
    const r = await post("?when=idle");
    expect([r.status, await r.json()]).toMatchObject([202, { ok: true, waiting: true, drain: { counts: { sessions: 1 }, waiting: { kind: "restart" } } }]);
    expect((await post()).status).toBe(409); // restart_busy: the drain holds the gate
    const g = await (await m.get("/api/drain")!({ req: new Request("http://127.0.0.1/api/drain") })).json();
    expect(g).toMatchObject({ waiting: { kind: "restart", phase: "waiting" } });
    const now = await m.get("/api/drain")!({ req: new Request("http://127.0.0.1/api/drain", { method: "POST" }), ...body({ action: "now" }) });
    expect(now.status).toBe(200);
    expect(await until(() => restarts === 1)).toBe(true);
    expect((await m.get("/api/drain")!({ req: new Request("http://127.0.0.1/api/drain", { method: "POST" }), ...body({ action: "cancel" }) })).status).toBe(409);
    // nothing at work: ?when=idle restarts at once (200, the old answer)
    const gate2 = createRestartGate(), d2 = new Drain({ counts: () => ({ sessions: 0, background: 0, skills: 0 }), gate: gate2, hold: () => () => {}, log: () => {} });
    const r2 = routes();
    registerAboutRoutes({ route: r2.route, json, log: () => {}, supervised: true, service: false, restart: () => { restarts++; }, prepareRestart: async () => ({ ok: true, installed: false }), gate: gate2, drain: d2 } as any);
    const a = await r2.m.get("/api/restart")!({ req: new Request("http://127.0.0.1/api/restart?when=idle", { method: "POST" }) });
    expect([a.status, await a.json()]).toEqual([200, { ok: true }]);
    expect(await until(() => restarts === 2)).toBe(true);
  });

  test("POST /api/update/apply {when: idle}: busy, 202 and no git yet; idle, the update runs then; a bad when: 400", async () => {
    const gate = createRestartGate();
    let counts = { sessions: 0, background: 2, skills: 0 }, applied: string[] = [], restarts = 0;
    const drain = new Drain({ counts: () => counts, gate, hold: () => () => {}, log: () => {}, pollMs: 10 });
    const status = { available: true, latest: { tag: "v2026.1.2" } };
    const update = { idle: async () => {}, status: () => status, setApplying: () => {}, refreshDisk: () => {}, setLast: () => {} };
    const updater = { check: async () => ({ ok: true }), apply: async (tag: string) => { applied.push(tag); return { from: {}, to: { tag }, installed: false }; } };
    const { m, route } = routes();
    const dataDir = mkdtempSync(join(tmpdir(), "piayn-drain-"));
    try {
      registerUpdateRoutes({ route, json, log: () => {}, update: update as any, updater: updater as any, gate, dataDir, supervised: true, service: false, restart: () => { restarts++; }, drain });
      const post = (b: unknown) => m.get("/api/update/apply")!({ req: new Request("http://127.0.0.1/api/update/apply", { method: "POST" }), ...body(b) });
      expect((await post({ tag: "v2026.1.2", when: "later" })).status).toBe(400);
      const r = await post({ tag: "v2026.1.2", when: "idle" });
      expect([r.status, (await r.json()).waiting]).toEqual([202, true]);
      await Bun.sleep(40);
      expect(applied).toEqual([]);
      expect((await post({ tag: "v2026.1.2" })).status).toBe(409); // update_busy while it waits
      counts = { sessions: 0, background: 0, skills: 0 };
      expect(await until(() => restarts === 1)).toBe(true);
      expect(applied).toEqual(["v2026.1.2"]);
    } finally { rmSync(dataDir, { recursive: true, force: true }); }
  });
});
