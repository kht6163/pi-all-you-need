// Spend's token limits (Stage 3.4i, D106): src/features/spend.ts (the send gate with `occupies: false`, its `until`, the
// state key `spend` 85, the mid-run stop with its transcript note, POST /api/spend/settings and POST
// /api/sessions/:id/spend) over src/spend.ts (limits and the cache-read setting in the piayn.spend doc, usedBy /
// todayUsed / limitsFor), and agent.ts registerSendGate's new option (sendMessage asks every gate, sendRefusal /
// sessionOccupied only the occupying ones).
// - On a stub agent (registerSpendRoutes with stand-ins for the server's route tables, its state push and its Stop):
//   the gate and its wait, a subagent's usage toward its parent's limit (a team member's not; a booking pushes every
//   conversation that shares the limit, Stage 3.5l), a mid-run stop (Stage 3.5m: a run that ended between stopOver's
//   read and its Stop gets no note and no second Stop; a subagent's crossing stops its working parent, with the note),
//   the cache-read setting, a deleted session's limit, the switch, limits kept across a restart and written before a
//   first scan ended, and the daily limit's day ending at the (offset) midnight.
// - Over HTTP (stub server): the refusal codes on a typed send, the bodies and their 400s, the state key only while a
//   limit applies, and a run that crosses a limit stopped once with its note (STUB_BASH: a tool call between two answers).
// - After a restart (Stage 3.5k, D119; a stub agent each): a send before the doc is read is refused 503 spend_loading
//   until the read (a daily limit alone is judged from the read doc before the scan); with a session limit stored, every
//   send until the scan saw the links (a parent over its limit only with its subagent's tokens, the subagent too); a doc
//   that cannot be read: the wait ends with the first load, not at once; closed: later sends wait for good. A server
//   restarted with a session over its limit keeps its resumed subagent report and its due scheduled messages (its own,
//   its subagent's) waiting (a typed send 409) until the limit is raised.
// Run: bun test tests/spend-limits.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { LiveDoc, UsageDoc } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { registerSpendRoutes } from "../src/features/spend.ts";
import { createSpendLedger, localDate, SpendDoc } from "../src/spend.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, stateOf, waitReply, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();
const tmp = tmpHome("piayn-spend-limits-");
const KEY = "piayn-stub/stub";
const until = (ok: () => boolean | Promise<boolean>, what: string, ms = 5000) => poll(what, ok, { ms, every: 10 });
/** Whether a promise settles within `ms` (a wait that must stay pending, or must end). */
const settles = (p: Promise<unknown> | undefined, ms: number) => Promise.race([p!.then(() => true, () => true), Bun.sleep(ms).then(() => false)]);
/** A harness whose piayn.spend doc read waits for `release` (Stage 3.5k: a send, a delete or a close before the read). */
const heldRead = (harness: any) => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const h = new Proxy(harness, { get: (t: any, k) => k === "snapshot" ? async (doc: any, ...rest: any[]) => { if (doc === SpendDoc) await held; return t.snapshot(doc, ...rest); } : typeof t[k] === "function" ? t[k].bind(t) : t[k] });
  return { harness: h, release };
};

/** Adds tokens to a conversation's pi.usage, as a response would (a ledger that runs books them a tick later). */
const addUsage = (c: any, d: { input?: number; output?: number; cacheRead?: number }) => c.commit(async (tx: any) => {
  const u = (await tx.doc(UsageDoc, c.id)).models, m = u[KEY];
  // (a new entry is set whole: the doc records the assignment, not later changes to the plain object)
  if (!m) u[KEY] = { input: d.input ?? 0, output: d.output ?? 0, cacheRead: d.cacheRead ?? 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  else { m.input += d.input ?? 0; m.output += d.output ?? 0; m.cacheRead += d.cacheRead ?? 0; }
}, A.context);

// ---- agent.ts: the gate option ----------------------------------------------------------------------------------------

describe("registerSendGate {occupies: false} (the stub agent) and the limits", () => {
  const dir = join(tmp, "agent");
  let agent: A.Agent;
  let spend: ReturnType<typeof registerSpendRoutes>;
  let offset = 0, on = true, pushes = 0;
  /** What the Stop stand-in answers (it always aborts): "ended" as server.ts stopRun when the run ended on its own first. */
  let stopMode: "stopped" | "ended" = "stopped";
  /** While set, the Stop stand-in waits for it before it aborts (the run still works meanwhile). */
  let stopHeld: Promise<void> | undefined;
  /** Each Stop's answer, indexed as `stops` (both pushed together; stopOver goes on as soon as it settles). */
  const stopCalls: Promise<boolean>[] = [];
  /** The sessions whose state was pushed one by one (refreshState), in order. */
  const pushed: string[] = [];
  let stateLoad: (conv: any) => Promise<Record<string, unknown>>;
  const routes = new Map<string, any>(), verbs = new Map<string, any>(), stops: string[] = [], logs: string[] = [];
  const listeners: ((v: { id: string; on: boolean }) => void)[] = [];
  const send = async (c: any, text: string) => { await A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, agent.chooseNext); await c.waitForIdle(A.context); };
  /** Starts a run without waiting for it (a STUB_BASH command keeps it working). */
  const start = (c: any, text: string) => A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
  const running = (c: any) => c.commit(async (tx: any) => (await tx.doc(LiveDoc, c.id)).run !== undefined, A.context) as Promise<boolean>;
  /** The transcript as the browser gets it (summarize). */
  const itemsOf = async (c: any) => { const v = await viewState(c, A.context); try { return A.summarize(v.value).items as any[]; } finally { v.dispose?.(); } };
  const spendNotes = async (c: any) => (await itemsOf(c)).filter((i) => i.type === "note" && String(i.code).startsWith("spend_"));
  const refused = (c: any) => A.sendMessage(c, "refused?", undefined, undefined, "steer", undefined, undefined, agent.chooseNext).then(() => undefined, (e) => e);
  const req = (method: string) => new Request("http://x/", { method });
  const postLimit = async (c: any, body: unknown) => {
    const r: Response = await verbs.get("spend")({ req: req("POST"), conv: c, smallJson: async () => ({ body }) });
    return { status: r.status, j: await r.json() as any };
  };
  const postSettings = async (body: unknown) => {
    const r: Response = await routes.get("/api/spend/settings")({ req: req("POST"), url: new URL("http://x/api/spend/settings"), smallJson: async () => ({ body }) });
    return { status: r.status, j: await r.json() as any };
  };
  /** Adds tokens to a conversation's pi.usage (addUsage), and waits for the ledger to book them. */
  const bump = async (c: any, d: { input?: number; output?: number; cacheRead?: number }) => {
    const before = spend.ledger.usedBy(String(c.id));
    await addUsage(c, d);
    await until(() => spend.ledger.usedBy(String(c.id)) !== before || !on, "booked");
  };
  const session = () => A.createSession(agent, { id: "pa", path: dir });
  const link = (c: any, parent: any, kind: string, name: string) => c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, c.id)).parent = { sessionId: String(parent.id), kind, name }; }, A.context);
  let s1: any;

  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, now: () => Date.now() + offset });
    agent.harness.resume();
    spend = registerSpendRoutes({
      route: (p: any, _o: any, h: any) => { routes.set(p, h); }, sessionRoute: (v: any, _o: any, h: any) => { verbs.set(v, h); },
      json: (status: number, body: unknown) => Response.json(body, { status }), log: (l: unknown) => logs.push(String(l)), agent,
      extensions: { isEnabled: () => on, onChange: (f: any) => { listeners.push(f); return () => {}; } } as any,
      registerState: (key, o) => { expect([key, o.order, o.hub]).toEqual(["spend", 85, true]); stateLoad = o.load; },
      refreshState: async (id) => { pushed.push(String(id)); },
      refreshStateAll: async () => { pushes++; },
      stopRun: (conv, id) => {
        stops.push(id);
        const p = (async () => { await stopHeld; await A.stopSession(conv); return stopMode === "stopped"; })();
        stopCalls.push(p);
        return p;
      },
      countAfterMs: 60_000, refreshAfterMs: 10,
    });
    await spend.start();
    s1 = await session();
    await send(s1, "first");
    await until(() => spend.ledger.usedBy(String(s1.id)) > 0, "the first answer booked"); // (booked a tick after its commit)
  }, 30000);
  afterAll(async () => {
    await spend?.close().catch(() => {});
    await agent?.harness.close(A.context).catch(() => {});
    await agent?.codemode.close().catch(() => {});
  });

  test("a non-occupying gate refuses a send but leaves sessionOccupied / sendRefusal alone; a default gate occupies", async () => {
    const id = String(s1.id);
    const off = A.registerSendGate((cid) => (cid === id ? new A.SendRefused("sample refusal", "sample_gate", 409) : undefined), { occupies: false });
    try {
      expect(((await refused(s1)) as A.SendRefused).code).toBe("sample_gate");
      expect([A.sendRefusal(id), await A.sessionOccupied(s1), await A.sessionWorking(s1)]).toEqual([undefined, false, false]);
    } finally { off(); }
    const occ = A.registerSendGate((cid) => (cid === id ? new A.SendRefused("sample refusal", "sample_gate", 409) : undefined));
    try { expect([A.sendRefusal(id)?.code, await A.sessionOccupied(s1)]).toEqual(["sample_gate", true]); } finally { occ(); }
    expect(await A.sessionOccupied(s1)).toBe(false);
  });

  test("a session limit: refused at it (409 spend_session_limit, not occupied); its wait ends on a raise; the state key only with a limit", async () => {
    const id = String(s1.id), used = spend.ledger.usedBy(id);
    expect(used).toBeGreaterThan(0);
    expect(await stateLoad(s1)).toEqual({});
    for (const bad of [0, -1, 1.5, "2m", 1e13, null as any]) {
      if (bad === null) continue;
      expect([bad, (await postLimit(s1, { limit: bad })).j.code]).toEqual([bad, "spend_bad_limit"]);
    }
    for (const body of [{}, { limit: 5, x: 1 }, [5], "5"]) expect((await postLimit(s1, body)).status).toBe(400);
    const set = await postLimit(s1, { limit: used });
    expect(set.status).toBe(200);
    expect(set.j).toMatchObject({ ok: true, limit: used, limitUsed: used, used, limits: { session: { of: id, used, limit: used } } });
    expect(await stateLoad(s1)).toEqual({ spend: { used, limit: used } });
    const e = (await refused(s1)) as A.SendRefused;
    expect([e instanceof A.SendRefused, e.code, e.status, e.message]).toEqual([true, "spend_session_limit", 409, `This session reached its token limit (${used} of ${used} tokens). Raise it in the session's Usage (⋯ > Usage) or with /spend and a number (/spend 3m).`]);
    expect([A.sendRefusal(id), await A.sessionOccupied(s1)]).toEqual([undefined, false]); // (its branch switch, worktree removal, project delete still work)
    expect(await settles(e.until, 50)).toBe(false);
    const p0 = pushes;
    await postLimit(s1, { limit: used * 100 });
    expect([await settles(e.until, 1000), pushes > p0]).toEqual([true, true]);
    await send(s1, "after the raise");
    await until(() => spend.ledger.usedBy(id) > used, "the answer after the raise booked");
    // removed: no key in the state, nothing refused
    expect((await postLimit(s1, { limit: null })).j.limit).toBeUndefined();
    expect([await stateLoad(s1), await refused(s1).then((x) => x)]).toEqual([{}, undefined]);
    await s1.waitForIdle(A.context);
  }, 30000);

  test("a subagent's usage counts toward its parent's limit (and its sends are refused with it); a team member's does not", async () => {
    const parent = await session(), child = await session(), sibling = await session(), member = await session();
    await link(child, parent, "subagent", "helper");
    await link(sibling, parent, "subagent", "checker");
    await link(member, parent, "team", "reviewer");
    await bump(parent, { input: 100 });
    await bump(child, { output: 400 });
    await bump(member, { output: 7000 });
    const pid = String(parent.id);
    expect(spend.ledger.usedBy(pid)).toBe(500);
    await postLimit(parent, { limit: 450 });
    const [ep, ec] = [(await refused(parent)) as A.SendRefused, (await refused(child)) as A.SendRefused];
    expect([ep.code, ec.code]).toEqual(["spend_session_limit", "spend_session_limit"]);
    // (the child's refusal says whose limit it is)
    expect([ep.message.startsWith("This session reached"), ec.message.startsWith("The session this one works for reached its token limit (500 of 450 tokens)")]).toEqual([true, true]);
    expect(await refused(member)).toBeUndefined(); // (its own session: no limit)
    await member.waitForIdle(A.context);
    expect(await stateLoad(child)).toEqual({ spend: { used: 500, limit: 450, of: pid } });
    // a booking pushes the state of every conversation that shares the limit (Stage 3.5l: the child's, its sibling's and
    // the parent's; the parent's booking both children's), not every open one's nor a team member's
    const p0 = pushes, n0 = pushed.length, all = [String(child.id), String(sibling.id), pid];
    await bump(child, { output: 1 });
    await until(() => all.every((x) => pushed.slice(n0).includes(x)), "the child's, its sibling's and the parent's state pushed");
    expect([pushes, pushed.slice(n0).includes(String(member.id))]).toEqual([p0, false]);
    expect(await stateLoad(sibling)).toEqual({ spend: { used: 501, limit: 450, of: pid } });
    const n1 = pushed.length;
    await bump(parent, { input: 1 });
    await until(() => all.every((x) => pushed.slice(n1).includes(x)), "the parent's and both children's state pushed");
    expect([pushes, pushed.slice(n1).includes(String(member.id))]).toEqual([p0, false]);
    expect([await A.sessionOccupied(parent), await A.sessionOccupied(child)]).toEqual([false, false]);
    // the parent's own view: its limit, its tokens toward it with the child's
    const v = await (await verbs.get("spend")({ req: req("GET"), conv: parent })).json();
    expect(v).toMatchObject({ limit: 450, limitUsed: 502, used: 502, children: [expect.objectContaining({ id: String(child.id), tokens: 401 }), expect.objectContaining({ id: String(sibling.id), tokens: 0 })] });
    // a deleted session's limit goes (its usage stays)
    await A.deleteSession(parent);
    await until(() => spend.ledger.limits().sessions[pid] === undefined, "the limit dropped");
    expect((await agent.harness.snapshot(SpendDoc, A.context) as any).limits.sessions[pid]).toBeUndefined();
    expect([await refused(child), await refused(sibling)]).toEqual([undefined, undefined]);
    await child.waitForIdle(A.context);
    await sibling.waitForIdle(A.context);
  }, 30000);

  test("a run that ended between stopOver's read and its Stop gets no note, and the same crossing is not stopped again", async () => {
    const c = await session(), id = String(c.id), s0 = stops.length;
    let release!: () => void;
    stopMode = "ended";
    stopHeld = new Promise<void>((r) => { release = r; });
    try {
      await start(c, "STUB_BASH:sleep 30");
      // the command runs, its first answer booked
      await until(async () => (await running(c)) && spend.ledger.usedBy(id) > 0, "the command runs", 15000);
      const used = spend.ledger.usedBy(id);
      await postLimit(c, { limit: used + 1 });
      await bump(c, { input: 10 });
      await until(() => stops.slice(s0).includes(id), "stopOver called the Stop");
      // the same crossing booked again while that Stop is under way (the run still works): no second Stop
      const n0 = pushed.length;
      await bump(c, { input: 10 });
      await until(() => pushed.slice(n0).includes(id), "the second booking handled");
      expect(await running(c)).toBe(true);
      release();
      // (stopOver awaited this answer before the test did: what it does next, the log line first, has run by now)
      expect(await stopCalls[s0]).toBe(false);
      expect([stops.slice(s0), logs.filter((l) => l.startsWith(`session ${id}: `) && l.includes("stopped at"))]).toEqual([[id], []]);
      await c.waitForIdle(A.context);
      expect(await spendNotes(c)).toEqual([]);
    } finally {
      release();
      [stopMode, stopHeld] = ["stopped", undefined];
      await A.stopSession(c).catch(() => {});
      await postLimit(c, { limit: null });
    }
  }, 30000);

  test("a subagent's crossing of its parent's limit stops the working parent, with the note in the parent", async () => {
    const parent = await session(), child = await session(), pid = String(parent.id), s0 = stops.length;
    await link(child, parent, "subagent", "crosser");
    try {
      await start(parent, "STUB_BASH:sleep 30");
      await until(async () => (await running(parent)) && spend.ledger.usedBy(pid) > 0, "the parent's command runs", 15000);
      const used = spend.ledger.usedBy(pid);
      expect((await postLimit(parent, { limit: used + 1 })).status).toBe(200);
      await send(child, "cross the parent's limit");
      await until(() => stops.slice(s0).includes(pid), "the parent stopped");
      await parent.waitForIdle(A.context);
      await until(async () => (await spendNotes(parent)).length > 0, "the parent's note");
      expect(logs).toContainEqual(expect.stringMatching(new RegExp(`^session ${pid}: stopped at the session token limit \\(\\d+ of ${used + 1} tokens\\)$`)));
      expect(await spendNotes(parent)).toEqual([expect.objectContaining({ code: "spend_session_stopped", params: { limit: used + 1, used: expect.any(Number) } })]);
      expect((await itemsOf(parent)).find((i) => i.type === "tool" && i.name === "bash")?.status).toBe("aborted"); // (not the 30 s command)
    } finally {
      [stopMode, stopHeld] = ["stopped", undefined];
      await A.stopSession(parent).catch(() => {});
      await postLimit(parent, { limit: null });
      await child.waitForIdle(A.context);
    }
  }, 30000);

  test("cache reads count toward the limits by default; \"exclude\" leaves them out (the wait ends on the change); bad settings 400", async () => {
    const c = await session(), id = String(c.id);
    await bump(c, { input: 10, cacheRead: 1000 });
    expect([spend.ledger.cacheReads(), spend.ledger.usedBy(id)]).toEqual(["count", 1010]);
    await postLimit(c, { limit: 500 });
    const e = (await refused(c)) as A.SendRefused;
    expect(e.code).toBe("spend_session_limit");
    for (const body of [{}, { cacheReads: "maybe" }, { daily: 0 }, { daily: "1m" }, { other: 1 }, { daily: 5, x: 1 }]) expect([body, (await postSettings(body)).j.code]).toEqual([body, "spend_bad_limit"]);
    const r = await postSettings({ cacheReads: "exclude" });
    expect([r.status, r.j.settings, r.j.limits.daily]).toEqual([200, { cacheReads: "exclude" }, null]);
    expect([await settles(e.until, 1000), spend.ledger.usedBy(id)]).toEqual([true, 10]);
    expect(await refused(c)).toBeUndefined();
    await c.waitForIdle(A.context);
    await postSettings({ cacheReads: "count" });
    await postLimit(c, { limit: null });
    // the views still show all four kinds
    expect((await (await routes.get("/api/spend")({ req: req("GET"), url: new URL("http://x/api/spend?days=1") })).json() as any).totals.cacheRead).toBeGreaterThanOrEqual(1000);
  }, 30000);

  test("the switch off: no gate and no state key, the waits end; on again: the limit applies", async () => {
    const c = await session();
    await bump(c, { input: 50 });
    await postLimit(c, { limit: 10 });
    const e = (await refused(c)) as A.SendRefused;
    on = false;
    for (const f of listeners) f({ id: "spend", on: false });
    expect([await settles(e.until, 1000), await stateLoad(c)]).toEqual([true, {}]);
    expect(await refused(c)).toBeUndefined();
    await c.waitForIdle(A.context);
    on = true;
    for (const f of listeners) f({ id: "spend", on: true });
    await until(async () => ((await refused(c)) as any)?.code === "spend_session_limit", "the limit again");
    await postLimit(c, { limit: null });
  }, 30000);

  test("limits survive a restart of the ledger; they are written before a first scan ended (the switch off at a first start)", async () => {
    await postLimit(s1, { limit: 123_456 });
    await postSettings({ daily: 9_999_999, cacheReads: "exclude" });
    const again = createSpendLedger({ harness: agent.harness, meta: A.SessionMeta, log: () => {} });
    await again.start();
    expect([again.limits().sessions[String(s1.id)], again.limits().daily, again.cacheReads()]).toEqual([123_456, 9_999_999, "exclude"]);
    await again.close();
    await postSettings({ daily: null, cacheReads: "count" });
    await postLimit(s1, { limit: null });
    // a home whose ledger never scanned (the switch off from its first start): the limit is in the doc, `since` still 0
    const dir2 = join(tmp, "agent2");
    mkdirSync(dir2, { recursive: true });
    const a2 = await A.openAgent({ stub: true, dbPath: join(dir2, "a.sqlite"), workspace: dir2, shellPath: "/bin/sh", modelId: "x", log: () => {} });
    try {
      const l2 = createSpendLedger({ harness: a2.harness, meta: A.SessionMeta, log: () => {}, enabled: () => false });
      await l2.start();
      await l2.setDailyLimit(42_000);
      await l2.close();
      const doc: any = await a2.harness.snapshot(SpendDoc, A.context);
      expect([doc.since, doc.limits.daily]).toEqual([0, 42_000]);
    } finally { await a2.harness.close(A.context).catch(() => {}); await a2.codemode.close().catch(() => {}); }
  }, 30000);

  test("a limited session deleted before the ledger's first load: its limit goes once the load is done (others stay)", async () => {
    const dir3 = join(tmp, "agent3");
    mkdirSync(dir3, { recursive: true });
    const a3 = await A.openAgent({ stub: true, dbPath: join(dir3, "a.sqlite"), workspace: dir3, shellPath: "/bin/sh", modelId: "x", log: () => {} });
    let sp3: ReturnType<typeof registerSpendRoutes> | undefined;
    try {
      const gone = await A.createSession(a3, { id: "pa", path: dir3 }), kept = await A.createSession(a3, { id: "pa", path: dir3 });
      const [g, k] = [String(gone.id), String(kept.id)];
      const l3 = createSpendLedger({ harness: a3.harness, meta: A.SessionMeta, log: () => {} });
      await l3.start();
      await l3.setSessionLimit(g, 5);
      await l3.setSessionLimit(k, 7);
      await l3.close();
      const held = heldRead(a3.harness);
      sp3 = registerSpendRoutes({
        route: () => {}, sessionRoute: () => {}, json: (status: number, body: unknown) => Response.json(body, { status }), log: () => {}, agent: new Proxy(a3, { get: (t: any, k) => (k === "harness" ? held.harness : t[k]) }),
        extensions: { isEnabled: () => true, onChange: () => () => {} } as any,
        registerState: () => {}, refreshState: async () => {}, refreshStateAll: async () => {}, stopRun: async () => false,
      });
      await A.deleteSession(gone); // (the doc read at registration has not ended yet)
      expect(sp3.ledger.limits().sessions).toEqual({});
      held.release();
      await sp3.start();
      expect(sp3.ledger.limits().sessions).toEqual({ [k]: 7 });
      expect((await a3.harness.snapshot(SpendDoc, A.context) as any).limits.sessions).toEqual({ [k]: 7 });
    } finally {
      await sp3?.close().catch(() => {});
      await a3.harness.close(A.context).catch(() => {});
      await a3.codemode.close().catch(() => {});
    }
  }, 30000);

  // last: it moves the clock to just before midnight
  test("the daily limit: every session refused (409 spend_daily_limit); its wait ends at the next local midnight, and today starts at 0", async () => {
    const c = await session();
    const d = new Date(Date.now());
    offset = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 300).getTime() - Date.now();
    const day0 = localDate(agent.now());
    await bump(c, { output: 30 });
    const today = spend.ledger.todayUsed();
    expect(today).toBeGreaterThanOrEqual(30);
    const r = await postSettings({ daily: today });
    expect(r.j.limits).toEqual({ daily: today, todayUsed: today });
    expect(await stateLoad(s1)).toEqual({ spend: { daily: { used: today, limit: today } } });
    const e1 = (await refused(c)) as A.SendRefused, e2 = (await refused(s1)) as A.SendRefused;
    expect([e1.code, e2.code, e1.status]).toEqual(["spend_daily_limit", "spend_daily_limit", 409]);
    const p0 = pushes;
    expect(await settles(e1.until, 3000)).toBe(true);
    expect(localDate(agent.now())).not.toBe(day0);
    expect([spend.ledger.todayUsed(), pushes > p0]).toEqual([0, true]);
    expect(await stateLoad(s1)).toEqual({ spend: { daily: { used: 0, limit: today } } });
    expect(await refused(c)).toBeUndefined();
    await c.waitForIdle(A.context);
    await postSettings({ daily: null });
    expect(await stateLoad(s1)).toEqual({});
    offset = 0;
  }, 30000);

  // last: it closes the routes. In the server's teardown spend.close() runs before the harness closes, which aborts the
  // waits of scheduled messages and reports; until then a settled wait would send them into a gate that let them pass.
  test("closed (before the harness): the gate still refuses and its waits stay pending", async () => {
    const c = await session();
    await bump(c, { input: 20 });
    await postLimit(c, { limit: 10 });
    const e = (await refused(c)) as A.SendRefused;
    expect(e.code).toBe("spend_session_limit");
    await spend.close();
    const again = (await refused(c)) as A.SendRefused;
    expect([await settles(e.until, 200), again?.code, await settles(again?.until, 50)]).toEqual([false, "spend_session_limit", false]);
  }, 30000);
});

// ---- over HTTP --------------------------------------------------------------------------------------------------------

describe("over HTTP: the refusals, the bodies, the state key, a run stopped at its limit", () => {
  let srv: Srv, c: Client;
  beforeAll(async () => {
    srv = await startServer({ home: join(tmp, "home"), seedProject: true });
    c = client(srv.base);
  }, 40_000);
  afterAll(() => srv?.stop());
  const tokensOf = (u: any) => u.input + u.output + u.cacheRead + u.cacheWrite;
  const spendOf = async (id: string) => (await c.get(`/api/sessions/${id}/spend`)).j;

  test("a typed send over a limit: 409 with the code; the state's `spend`; the settings route; GET /api/spend's limits", async () => {
    const a = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    await c.post(`/api/sessions/${a}/messages`, { text: "count me" });
    const used = tokensOf((await waitReply(c, a, "stub reply: count me")).state.usage);
    await until(async () => (await spendOf(a)).used === used, "booked");
    expect((await c.get(`/api/sessions/${a}/state`)).j.spend).toBeUndefined();
    expect((await c.post(`/api/sessions/${a}/spend`, { limit: "lots" })).j.code).toBe("spend_bad_limit");
    const r = await c.post(`/api/sessions/${a}/spend`, { limit: used });
    expect([r.status, r.j.limit, r.j.limitUsed]).toEqual([200, used, used]);
    expect((await c.get(`/api/sessions/${a}/state`)).j.spend).toEqual({ used, limit: used });
    const s = await c.post(`/api/sessions/${a}/messages`, { text: "refused" });
    expect([s.status, s.j.code]).toEqual([409, "spend_session_limit"]);
    // the daily limit (every session), then none
    expect((await c.post("/api/spend/settings", { daily: 0 })).status).toBe(400);
    expect((await c.post(`/api/sessions/${a}/spend`, { limit: null })).status).toBe(200);
    const d = await c.post("/api/spend/settings?days=7&by=session", { daily: 1 });
    expect([d.status, d.j.range.days, d.j.by, d.j.limits.daily, d.j.settings]).toEqual([200, 7, "session", 1, { cacheReads: "count" }]);
    const b = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    const sb = await c.post(`/api/sessions/${b}/messages`, { text: "refused too" });
    expect([sb.status, sb.j.code]).toEqual([409, "spend_daily_limit"]);
    expect((await c.get(`/api/sessions/${b}/state`)).j.spend).toMatchObject({ daily: { limit: 1 } });
    expect((await c.post("/api/spend/settings", { daily: null })).j.limits.daily).toBe(null);
    expect((await c.get("/api/spend")).j).toMatchObject({ limits: { daily: null }, settings: { cacheReads: "count" } });
    expect((await c.get(`/api/sessions/${b}/state`)).j.spend).toBeUndefined();
    expect((await c.get("/api/spend/settings")).status).toBe(405);
  }, 30000);

  test("a run that crosses its limit is stopped once, with a note in its transcript; its response still counts", async () => {
    const a = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    await c.post(`/api/sessions/${a}/messages`, { text: "warm up" });
    const used = tokensOf((await waitReply(c, a, "stub reply: warm up")).state.usage);
    await until(async () => (await spendOf(a)).used === used, "booked");
    await c.post(`/api/sessions/${a}/spend`, { limit: used + 1 });
    // a bash call between two answers: the first answer crosses the limit while the command runs
    expect((await c.post(`/api/sessions/${a}/messages`, { text: "STUB_BASH:sleep 60" })).status).toBe(202);
    let st: any;
    await until(async () => { st = (await c.get(`/api/sessions/${a}/state`)).j; return !st.busy && st.items.some((i: any) => i.code === "spend_session_stopped"); }, "stopped with its note", 15000);
    expect(st.items.find((i: any) => i.type === "tool" && i.name === "bash")?.status).toBe("aborted"); // (not the 60 s command)
    const notes = st.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("spend_"));
    expect(notes).toEqual([expect.objectContaining({ code: "spend_session_stopped", params: { limit: used + 1, used: expect.any(Number) } })]);
    expect(notes[0].params.used).toBeGreaterThan(used + 1);
    expect(st.spend.used).toBeGreaterThan(st.spend.limit);
    await waitLog(srv, `session ${a}: stopped at the session token limit`);
    await c.post(`/api/sessions/${a}/spend`, { limit: null });
  }, 30000);

  test("the daily limit crossed by one session's answer stops another session that works meanwhile, with its note", async () => {
    const a = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id, b = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    // a works (a 60 s command) and books nothing more while it runs
    expect((await c.post(`/api/sessions/${a}/messages`, { text: "STUB_BASH:sleep 60" })).status).toBe(202);
    await until(async () => (await c.get(`/api/sessions/${a}/state`)).j.items.some((i: any) => i.type === "tool" && i.name === "bash" && i.status !== "pending"), "the command runs", 15000);
    await until(async () => { const j = (await c.get("/api/spend")).j; return j.limits.todayUsed > 0 && (await spendOf(a)).used > 0; }, "a's first answer booked");
    // (Stage 5.0d, D263) a's queued message is held by the limit's Stop, not withdrawn
    expect((await c.post(`/api/sessions/${a}/messages`, { text: "after the limit", whenBusy: "followUp" })).status).toBe(202);
    const today = (await c.get("/api/spend")).j.limits.todayUsed;
    expect((await c.post("/api/spend/settings", { daily: today + 1 })).status).toBe(200);
    // b's answer crosses it
    expect((await c.post(`/api/sessions/${b}/messages`, { text: "cross the day" })).status).toBe(202);
    let st: any;
    await until(async () => { st = (await c.get(`/api/sessions/${a}/state`)).j; return !st.busy && st.items.some((i: any) => i.code === "spend_daily_stopped"); }, "a stopped with its note", 15000);
    expect(st.items.find((i: any) => i.type === "tool" && i.name === "bash")?.status).toBe("aborted");
    expect(st.items.filter((i: any) => String(i.code).startsWith("spend_"))).toEqual([expect.objectContaining({ code: "spend_daily_stopped", params: { limit: today + 1, used: expect.any(Number) } })]);
    expect([st.held?.map((h: any) => h.text), st.items.some((i: any) => i.queued)]).toEqual([["after the limit"], false]);
    await waitLog(srv, `session ${a}: stopped at the daily token limit`);
    expect((await c.post("/api/spend/settings", { daily: null })).j.limits.daily).toBe(null);
  }, 30000);
});

// ---- after a restart (Stage 3.5k, D119) --------------------------------------------------------------------------------

describe("after a restart: nothing passes a limit while the limits are read", () => {
  /** A stub agent of its own (the gate registry is the process's: each test closes its harness, which unregisters it). */
  const withAgent = async (name: string, f: (a: A.Agent, dir: string, reg: (harness: any) => ReturnType<typeof registerSpendRoutes>) => Promise<void>) => {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    const a = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {} });
    const sps: ReturnType<typeof registerSpendRoutes>[] = [];
    const reg = (harness: any) => {
      const sp = registerSpendRoutes({
        route: () => {}, sessionRoute: () => {}, json: (status: number, body: unknown) => Response.json(body, { status }), log: () => {},
        agent: new Proxy(a, { get: (t: any, k) => (k === "harness" ? harness : t[k]) }),
        extensions: { isEnabled: () => true, onChange: () => () => {} } as any,
        registerState: () => {}, refreshState: async () => {}, refreshStateAll: async () => {}, stopRun: async () => false,
      });
      sps.push(sp);
      return sp;
    };
    try {
      a.harness.resume();
      await f(a, dir, reg);
    } finally {
      for (const sp of sps) await sp.close().catch(() => {});
      await a.harness.close(A.context).catch(() => {});
      await a.codemode.close().catch(() => {});
    }
  };
  const sendTo = (a: A.Agent, c: any, text: string) => A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, a.chooseNext).then(() => undefined, (x) => x) as Promise<A.SendRefused | undefined>;
  const loadingMsg = "Token limits are still being read; try again in a moment.";

  test("a send before the doc is read: 503 spend_loading, its wait the read; a daily limit alone is judged from the read doc before the scan", async () => {
    await withAgent("agent-loading", async (a, dir, reg) => {
      const c = await A.createSession(a, { id: "pa", path: dir }), id = String(c.id);
      await addUsage(c, { input: 30 });
      // a doc already over its daily limit: today's 30 tokens booked (not the first scan's baseline), the limit 1
      const l = createSpendLedger({ harness: a.harness, meta: A.SessionMeta, log: () => {} });
      await l.start();
      await addUsage(c, { input: 30 });
      await until(() => l.todayUsed() === 30, "booked on today");
      await l.setDailyLimit(1);
      await l.close();
      expect((await a.harness.snapshot(SpendDoc, A.context) as any).days[localDate(Date.now())]).toBeDefined();
      // the doc read held until released (the harness stays the agent's)
      const { harness, release } = heldRead(a.harness);
      const sp = reg(harness);
      expect([sp.ledger.limitsKnown, sp.ledger.loadEnded]).toEqual([false, false]);
      const e = await sendTo(a, c, "too early");
      expect([e instanceof A.SendRefused, e?.code, e?.status, e?.message]).toEqual([true, "spend_loading", 503, loadingMsg]);
      expect(await settles(e!.until, 50)).toBe(false);
      release();
      expect(await settles(e!.until, 2000)).toBe(true);
      expect([sp.ledger.limitsKnown, sp.ledger.loadEnded, sp.ledger.scanned, sp.ledger.limits().daily]).toEqual([true, false, false, 1]);
      // read, not scanned yet (start comes after listen): a daily limit alone is judged from the mirror
      expect([(await sendTo(a, c, "after the read"))?.code, sp.ledger.limitsFor(id).daily]).toEqual(["spend_daily_limit", { used: 30, limit: 1 }]);
      await sp.start();
      expect([sp.ledger.scanned, (await sendTo(a, c, "scanned"))?.code]).toEqual([true, "spend_daily_limit"]);
      // a ledger closed while its read is held: the read settles (no wait hangs), the limits unknown
      const h2 = heldRead(a.harness);
      const l2 = createSpendLedger({ harness: h2.harness, meta: A.SessionMeta, log: () => {} });
      const read = l2.readLimits();
      expect(await settles(read, 50)).toBe(false);
      await l2.close();
      expect([await settles(read, 1000), await settles(l2.loadDone, 50), l2.limitsKnown]).toEqual([true, true, false]);
      h2.release();
    });
  }, 30000);

  test("a session limit stored: until the scan saw the links every send is 503 (a parent over its limit only with its subagent's tokens, the subagent itself); then 409", async () => {
    await withAgent("agent-links", async (a, dir, reg) => {
      const p = await A.createSession(a, { id: "pa", path: dir }), ch = await A.createSession(a, { id: "pa", path: dir }), other = await A.createSession(a, { id: "pa", path: dir });
      await ch.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, ch.id)).parent = { sessionId: String(p.id), kind: "subagent", name: "helper" }; }, A.context);
      await addUsage(p, { input: 100 });
      await addUsage(ch, { output: 400 });
      const pid = String(p.id);
      const l = createSpendLedger({ harness: a.harness, meta: A.SessionMeta, log: () => {} });
      await l.start();
      expect(l.usedBy(pid)).toBe(500);
      await l.setSessionLimit(pid, 101); // (its own 100 is under it; with its subagent's 400 it is over)
      await l.close();
      const sp = reg(a.harness);
      await sp.ledger.readLimits();
      // read, not scanned: the mirror has no links yet (the parent at its own 100, the subagent under no limit)
      expect([sp.ledger.limitsKnown, sp.ledger.scanned, sp.ledger.usedBy(pid)]).toEqual([true, false, 100]);
      const [ep, ec, eo] = [await sendTo(a, p, "parent"), await sendTo(a, ch, "child"), await sendTo(a, other, "other")];
      expect([ep?.code, ep?.status, ec?.code, eo?.code]).toEqual(["spend_loading", 503, "spend_loading", "spend_loading"]);
      expect([await settles(ep!.until, 50), await settles(ec!.until, 50)]).toEqual([false, false]);
      await sp.start();
      expect([await settles(ep!.until, 1000), await settles(ec!.until, 1000), sp.ledger.scanned]).toEqual([true, true, true]);
      const [rp, rc] = [await sendTo(a, p, "parent"), await sendTo(a, ch, "child")];
      expect([rp?.code, rp?.message.startsWith("This session reached its token limit (500 of 101 tokens)")]).toEqual(["spend_session_limit", true]);
      expect([rc?.code, rc?.message.startsWith("The session this one works for reached its token limit (500 of 101 tokens)")]).toEqual(["spend_session_limit", true]);
      expect(await sendTo(a, other, "other")).toBeUndefined(); // (no limit applies to it)
      await other.waitForIdle(A.context);
    });
  }, 30000);

  test("a doc that cannot be read: 503 whose wait ends with the first load (not at once), then open", async () => {
    await withAgent("agent-failed", async (a, dir, reg) => {
      const c = await A.createSession(a, { id: "pa", path: dir });
      const broken = new Proxy(a.harness, { get: (t: any, k) => k === "snapshot" ? async (doc: any, ...rest: any[]) => { if (doc === SpendDoc) throw new Error("sample read failure"); return t.snapshot(doc, ...rest); } : typeof t[k] === "function" ? t[k].bind(t) : t[k] });
      const sp = reg(broken);
      expect(await settles(sp.ledger.readLimits(), 1000)).toBe(true);
      expect([sp.ledger.limitsKnown, sp.ledger.loadEnded]).toEqual([false, false]);
      const e = await sendTo(a, c, "before the load");
      expect([e?.code, e?.status]).toEqual(["spend_loading", 503]);
      // (the read already settled: a wait that ended at once would send a resumed delivery round in a loop)
      expect(await settles(e!.until, 50)).toBe(false);
      void sp.start();
      expect(await settles(e!.until, 2000)).toBe(true);
      expect([sp.ledger.limitsKnown, sp.ledger.loadEnded]).toEqual([false, true]);
      expect(await sendTo(a, c, "after the load")).toBeUndefined(); // (a load that failed leaves the gate open)
      await c.waitForIdle(A.context);
    });
  }, 30000);

  test("closed before the read: the waits end, and every later send is refused with a wait that never ends", async () => {
    await withAgent("agent-closed", async (a, dir, reg) => {
      const c = await A.createSession(a, { id: "pa", path: dir });
      const { harness, release } = heldRead(a.harness);
      const sp = reg(harness);
      const e = await sendTo(a, c, "too early");
      expect(e?.code).toBe("spend_loading");
      await sp.close();
      expect(await settles(e!.until, 1000)).toBe(true); // (the waiter tries again: the closed gate keeps it)
      const again = await sendTo(a, c, "closed");
      expect([again?.code, await settles(again?.until, 50)]).toEqual(["spend_loading", false]);
      release();
    });
  }, 30000);

  test("a server restarted with a session over its limit (with its subagent's tokens): its resumed report and due schedules (its own, the subagent's) wait, a typed send 409", async () => {
    const home = join(tmp, "home-restart"), ENV = { PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_SCHEDULE_TICK_MS: "100" };
    let srv = await startServer({ home, seedProject: true, env: ENV });
    try {
      let c = client(srv.base);
      const st = (id: string) => stateOf(c, id);
      const reports = (s: any) => (s.items ?? []).filter((x: any) => x.type === "subagent-report");
      const scheduled = (s: any) => (s.items ?? []).filter((x: any) => x.type === "user" && x.scheduled);
      const p = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
      // a child that works a while: its report comes once the parent is at its limit (Stage 9.3e: its command waits for a
      // gate until the limit is set, not a paced answer that ends after 0.75 s; a command, not a held answer: the
      // child's tokens count, and a held answer has none)
      const held = gate(tmp, "spend-child");
      await c.post(`/api/sessions/${p}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "slow", message: `STUB_BASH:${held.cmd}` })}` });
      let child = "";
      await until(async () => { const s = await st(p); child = s.subagents?.[0]?.id ?? ""; return !!child && !s.busy; }, "spawned, the parent idle", 15000);
      expect((await st(child)).busy).toBe(true);
      const { used: used0, own } = (await c.get(`/api/sessions/${p}/spend`)).j;
      // the limit just above the parent's own tokens: only its child's answer puts it over (after the restart the doc
      // alone, before the scan saw the child's link, would count the parent's own tokens and nothing for the child)
      expect((await c.post(`/api/sessions/${p}/spend`, { limit: own + 1 })).status).toBe(200);
      // messages scheduled a minute ahead, into the parent and into the child: due after the restart (the clock moved on)
      expect((await c.post(`/api/sessions/${p}/schedules`, { when: "in 2m", zone: "UTC", text: "scheduled while over" })).status).toBe(201);
      expect((await c.post(`/api/sessions/${child}/schedules`, { when: "in 2m", zone: "UTC", text: "scheduled into the child" })).status).toBe(201);
      held.open();
      await until(async () => !!(await st(p)).subagents?.[0]?.answeredAt, "the child's report made", 20000);
      await Bun.sleep(300); // (the courier gathers 60 ms, then waits at the gate; a fixed wait: nothing to poll for, and a courier not there yet goes through sendInto after the restart too)
      expect(reports(await st(p))).toEqual([]);
      const used1 = (await c.get(`/api/sessions/${p}/spend`)).j.used;
      expect([used1 >= used0, used1 > own + 1, (await c.get(`/api/sessions/${p}/spend`)).j.own]).toEqual([true, true, own]);
      await srv.stop();
      srv = await startServer({ home, env: { ...ENV, PIAYN_CLOCK_OFFSET_MS: String(5 * 60_000) } });
      c = client(srv.base);
      await until(async () => (await c.get("/api/spend")).j.loaded === true, "loaded", 15000);
      await Bun.sleep(600); // (several schedule ticks; the courier resumed at once. A fixed wait: "nothing arrived" has no signal to poll)
      const s1 = await st(p), c1 = await st(child);
      expect([reports(s1).length, scheduled(s1).length, s1.busy, scheduled(c1).length, c1.busy]).toEqual([0, 0, false, 0, false]);
      expect((await c.get(`/api/sessions/${p}/spend`)).j.used).toBe(used1);
      const typed = await c.post(`/api/sessions/${p}/messages`, { text: "typed" });
      expect([typed.status, typed.j.code]).toEqual([409, "spend_session_limit"]);
      // raised: all three go on (they waited, not lost)
      await c.post(`/api/sessions/${p}/spend`, { limit: null });
      await until(async () => { const s = await st(p), cs = await st(child); return reports(s).length === 1 && scheduled(s).length === 1 && !s.busy && scheduled(cs).length === 1 && !cs.busy; }, "the report and the schedules after the raise", 20000);
    } finally { await srv.stop(); }
  }, 90000);
});
