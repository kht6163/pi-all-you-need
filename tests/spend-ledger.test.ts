// Spend ledger (Stage 3.4g, D106): src/spend.ts (the piayn.spend doc, booking pi.usage increases per day / model /
// conversation from harness.observeCommits, the first-start baseline, the restart and switch-off gap, decreases that
// never subtract, forks at zero, subagents folded into their session, pruning) and src/features/spend.ts (GET /api/spend,
// GET /api/sessions/:id/spend, the "spend" switch, which also stops the price book). Stub model, no prices (NO_PRICES):
// a response's tokens are "unpriced"; the priced booking (cost.total in pi.usage) is committed to pi.usage directly here,
// the agent storing that cost is tests/prices.test.ts's. The stub-agent describe opens its ledger through a harness
// wrapper (`hooks`: a gate before a snapshot, a commit that fails) for the races and failures.
// Run: bun test tests/spend-ledger.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AssistantEntry, UsageDoc } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { extensions } from "../src/features/extensions.ts";
import { spendQuery } from "../src/features/spend.ts";
import { createPriceBook } from "../src/prices.ts";
import { CHECKPOINT_EVERY, createSpendLedger, daysBefore, KEEP_DAYS, KEEP_DETAIL_DAYS, localDate, MAX_ROWS, rowTokens, SPEND_EXTENSION, SpendDoc, usageRows, type Row, type SpendLedger } from "../src/spend.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();
const tmp = tmpHome("piayn-spend-");
const KEY = "piayn-stub/stub";
const DAY = 86_400_000;

// ---- pure helpers ---------------------------------------------------------------------------------------------------

describe("helpers", () => {
  test("usageRows: both buckets (tools as tool:<name>), integer counts and micro-dollars, nothing that sets a prototype", () => {
    const u = (n: number, cost: number) => ({ input: n, output: 2 * n, cacheRead: 3, cacheWrite: 0.4, totalTokens: 0, cost: { total: cost } });
    const rows = usageRows({ models: { [KEY]: u(10, 0.0000125), "x/y": { input: -5, output: NaN, cost: {} } }, tools: { web: u(1, 0), ["__proto__"]: u(1, 1) } });
    expect(rows).toEqual({ [KEY]: [10, 20, 3, 0, 13, 0], "x/y": [0, 0, 0, 0, 0, 0], "tool:web": [1, 2, 3, 0, 0, 0], "tool:__proto__": [1, 2, 3, 0, 1_000_000, 0] });
    expect(Object.getPrototypeOf(usageRows(JSON.parse('{"models":{"__proto__":{"input":1,"output":1,"cost":{"total":0}}}}')))).toBe(Object.prototype);
    expect(usageRows(JSON.parse('{"models":{"__proto__":{"input":1,"output":1,"cost":{"total":0}}}}'))).toEqual({});
    for (const v of [null, undefined, {}, { models: "x" }]) expect(usageRows(v)).toEqual({});
    expect(rowTokens([1, 2, 3, 4, 99, 7])).toBe(10);
  });
  test("local dates and calendar days back; the query defaults", () => {
    const t = new Date(2026, 2, 31, 10).getTime();
    expect([localDate(t), daysBefore(t, 0), daysBefore(t, 1), daysBefore(t, 31), daysBefore(new Date(2026, 0, 1, 0, 5).getTime(), 1)]).toEqual(["2026-03-31", "2026-03-31", "2026-03-30", "2026-02-28", "2025-12-31"]);
    const q = (s: string) => spendQuery(new URL(`http://x/api/spend${s}`));
    expect([q(""), q("?days=7&by=session"), q("?days=30&by=project"), q("?days=0"), q("?days=5&by=x"), q("?days=&by=")]).toEqual([
      { days: 1, by: "model" }, { days: 7, by: "session" }, { days: 30, by: "project" }, { days: 0, by: "model" }, { days: 1, by: "model" }, { days: 1, by: "model" },
    ]);
  });
  test("the switch: registered at 45, on by default; off stops the price book (no pricing, no refresh)", async () => {
    expect(extensions.get(SPEND_EXTENSION)).toEqual({ id: "spend", order: 45, default: true });
    let on = true;
    const book = createPriceBook({ file: join(tmp, "prices.json"), stub: true, url: "http://127.0.0.1:9/api.json", active: () => on });
    expect([book.isOn(), book.status().active]).toEqual([true, true]);
    on = false;
    expect([book.isOn(), book.priceFor("anthropic", "claude-opus-4-6"), book.status().active, book.status().on]).toEqual([false, undefined, false, true]);
    expect(await book.refresh().catch((e) => [e.code, e.status])).toEqual(["prices_off", 409]);
    book.close();
  });
  // (Stage 4.9c; after pi-pocket (MIT) 27ab7ce3) pi-durable 1.5 detaches an observer that throws for good: one bad commit
  // must not end the ledger's bookings
  test("a commit the observer cannot read is logged, not thrown (the observer stays attached)", () => {
    let advance: ((pub: any) => void) | undefined;
    const logs: string[] = [];
    const ledger = createSpendLedger({ harness: { observeCommits: (o: any) => { advance = o.advance; return { detach: () => {} }; } }, meta: A.SessionMeta, log: (l: string) => logs.push(l) });
    expect(() => advance!({ changes: 5 })).not.toThrow();
    expect(() => advance!({ changes: [null] })).not.toThrow();
    expect(logs.length).toBe(2);
    expect(logs[0]).toStartWith("spend: a commit was not read (");
    ledger.close?.();
  });
  test(`a view lists at most ${MAX_ROWS} rows, the rest one "other" row (by model and by session; the sums stay whole)`, () => {
    const ledger = createSpendLedger({ harness: { observeCommits: () => ({ detach: () => {} }) }, meta: A.SessionMeta, log: () => {} });
    const day: { m: Record<string, Row>; c: Record<string, Row> } = { m: {}, c: {} };
    for (let i = 1; i <= MAX_ROWS + 1; i++) { day.m[`p/m${i}`] = [i, 1, 0, 0, i, 0]; day.c[String(i)] = [i, 1, 0, 0, i, 0]; }
    (ledger.state() as any).days[localDate(Date.now())] = day;
    const total = ((MAX_ROWS + 1) * (MAX_ROWS + 2)) / 2 + MAX_ROWS + 1;
    for (const by of ["model", "session"] as const) {
      const sum = ledger.summary({ days: 1, by });
      expect(sum.rows.length).toBe(MAX_ROWS);
      expect(sum.rows[0]).toMatchObject({ tokens: MAX_ROWS + 2 }); // the largest first
      expect(sum.rows.at(-1)).toMatchObject({ key: "other", other: 2, tokens: 1 + 1 + 2 + 1, costMicro: 3 }); // the two smallest
      expect([sum.totals.tokens, sum.rows.reduce((n: number, r: any) => n + r.tokens, 0)]).toEqual([total, total]);
    }
  });
});

// ---- the ledger on a stub agent ---------------------------------------------------------------------------------------

describe("the ledger (stub agent)", () => {
  const dir = join(tmp, "agent");
  let agent: A.Agent;
  let ledger: SpendLedger | undefined;
  let offset = 0;
  let on = true;
  const logs: string[] = [];
  const now = () => Date.now() + offset;
  /** The harness the ledger sees: the agent's, with `hooks` before and after a snapshot (args: def, id) and before a commit. */
  type Hook = (def: any, id: any) => Promise<void> | void;
  const hooks: { snapshot?: Hook; snapshotRead?: Hook; commit?: () => Promise<void> | void } = {};
  const wrapped = () => new Proxy(agent.harness, {
    get(t: any, k) {
      const v = Reflect.get(t, k, t);
      if (typeof v !== "function") return v;
      if (k === "snapshot") return async (...a: any[]) => { await hooks.snapshot?.(a[0], a[1]); const r = await v.apply(t, a); await hooks.snapshotRead?.(a[0], a[1]); return r; };
      if (k === "commit") return async (...a: any[]) => { await hooks.commit?.(); return v.apply(t, a); };
      return v.bind(t);
    },
  });
  const open = () => createSpendLedger({ harness: wrapped(), meta: A.SessionMeta, log: (l) => logs.push(l), now, enabled: () => on, countAfterMs: 60_000 });
  const send = async (c: any, text: string) => { await A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, agent.chooseNext); await c.waitForIdle(A.context); };
  const usage = async (c: any) => { const r = usageRows(await agent.harness.snapshot(UsageDoc, c.id, A.context))[KEY]; return r ? rowTokens(r) : 0; };
  const today = () => localDate(now());
  const day = (cid?: any, date = today()) => { const d = ledger!.state().days[date]; const r = cid === undefined ? d?.m[KEY] : d?.c?.[String(cid)]; return r ? rowTokens(r) : 0; };
  const sessionIn = async (projectId: string) => A.createSession(agent, { id: projectId, path: dir });
  const link = (c: any, parent: any, kind: string, name: string) => c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, c.id)).parent = { sessionId: String(parent.id), kind, name }; }, A.context);
  let s1: any, s0: any;
  /** Both sessions' usage before tracking; the doc and the logs after a stop during the first scan. */
  let before = 0, beforeS1 = 0, afterStop: any = "unread";
  const stopLogs: string[] = [];

  // Two sessions with usage, a ledger stopped during its first scan (between them), then the real first start (every
  // test after the first one works with the shared ledger and s1, and runs alone with -t).
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {} });
    agent.harness.resume();
    s1 = await sessionIn("pa");
    await send(s1, "before tracking");
    s0 = await sessionIn("pa");
    await send(s0, "before tracking too");
    beforeS1 = await usage(s1);
    before = beforeS1 + (await usage(s0));
    let release!: () => void, reached!: () => void;
    const atS0 = new Promise<void>((r) => (reached = r)), gate = new Promise<void>((r) => (release = r));
    hooks.snapshot = async (def, id) => { if (def === UsageDoc && Number(id) === s0.id) { reached(); await gate; } };
    const stopped = open();
    const starting = stopped.start();
    await atS0; // s1 is scanned (counted in memory), s0 not yet
    await stopped.close();
    release();
    await starting;
    delete hooks.snapshot;
    afterStop = await agent.harness.snapshot(SpendDoc, A.context);
    stopLogs.push(...logs.splice(0));
    ledger = open();
    await ledger.start();
  }, 30000);
  afterAll(async () => {
    await ledger?.close().catch(() => {});
    await agent?.harness.close(A.context).catch(() => {});
    await agent?.codemode.close().catch(() => {});
  });

  test("first start: what the ledgers hold is the baseline (nobody's day), also after a stop during an earlier first scan (it wrote nothing); each later response is booked on today per model and conversation", async () => {
    expect(beforeS1).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(beforeS1);
    // the stopped first scan: no doc, no "counting from now"; the start after it is a first start (nothing "recovered")
    expect([afterStop ?? null, stopLogs.filter((l) => l.startsWith("spend: counting"))]).toEqual([null, []]);
    expect(logs.filter((l) => l.startsWith("spend: recovered"))).toEqual([]);
    const L = ledger!;
    const st = L.state();
    expect(st.since).toBeGreaterThan(0);
    expect(rowTokens(st.baseline[KEY]!)).toBe(before);
    expect(rowTokens(st.counted[String(s1.id)]![KEY]!)).toBe(beforeS1);
    expect(st.days).toEqual({});
    expect(logs.join("\n")).toContain("spend: counting from now");
    expect((await agent.harness.snapshot(SpendDoc, A.context))?.since).toBe(st.since); // the first start is written at once
    let sum = L.summary({ days: 1, by: "model" });
    expect([sum.totals.tokens, sum.rows, sum.before]).toEqual([0, [], undefined]);
    sum = L.summary({ days: 0, by: "model" });
    expect([sum.totals.tokens, sum.before?.tokens, sum.before?.since, sum.rows]).toEqual([before, before, st.since, []]);

    await send(s1, "tracked");
    const after = await usage(s1);
    await L.flush();
    expect(day()).toBe(after - beforeS1);
    expect(day(s1.id)).toBe(after - beforeS1);
    const row = L.state().days[today()]!.m[KEY]!;
    expect([row[4], row[5]]).toEqual([0, after - beforeS1]); // no price: cost 0, every token unpriced
    sum = L.summary({ days: 1, by: "model" });
    expect(sum.rows).toEqual([{ key: KEY, input: row[0], output: row[1], cacheRead: row[2], cacheWrite: row[3], tokens: after - beforeS1, costMicro: 0, unpriced: after - beforeS1 }]);
    expect(sum.series).toEqual([{ date: today(), tokens: after - beforeS1, costMicro: 0 }]);
    expect(L.summary({ days: 7, by: "model" }).series.map((x) => x.date)).toEqual([6, 5, 4, 3, 2, 1, 0].map((n) => daysBefore(now(), n)));
    // the session view is lifetime (from pi.usage, before tracking included)
    expect(L.session(String(s1.id))).toMatchObject({ used: after, own: after, children: [] });
    // written: the doc holds the mirror
    const doc: any = await agent.harness.snapshot(SpendDoc, A.context);
    expect(doc.days).toEqual(L.state().days);
    expect(doc.counted[String(s1.id)]).toEqual(L.state().counted[String(s1.id)]);
  }, 30000);

  test("a fork starts at zero; a subagent folds into its session; a team member and PiP are rows of their own; totals agree by model, session and project", async () => {
    const t0 = day();
    const fork: any = await A.forkSession(agent, s1, (await viewState(s1, A.context)).value.entries.at(-1).id, { id: "pa", path: dir });
    expect(await usage(fork)).toBe(0); // pi.usage is fork: "initial"
    await send(fork, "in the fork");
    const sub: any = await sessionIn("pa");
    await link(sub, s1, "subagent", "helper");
    await send(sub, "subagent work");
    const member: any = await sessionIn("pb");
    await link(member, s1, "team", "mate");
    await send(member, "member work");
    const pip: any = await sessionIn("pa");
    await pip.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, pip.id)).pip = true; }, A.context);
    await send(pip, "pip work");
    await ledger!.flush();
    const [f, s, m, p] = [await usage(fork), await usage(sub), await usage(member), await usage(pip)];
    expect(day(fork.id)).toBe(f);
    expect(day() - t0).toBe(f + s + m + p);
    const bySession = ledger!.summary({ days: 1, by: "session" });
    const rowOf = (c: any) => bySession.rows.find((r: any) => r.key === String(c.id)) as any;
    expect(rowOf(s1)).toMatchObject({ tokens: day(s1.id) + s, folded: 1, projectId: "pa" });
    expect(rowOf(sub)).toBeUndefined();
    expect(rowOf(member)).toMatchObject({ tokens: m, team: true, projectId: "pb", lead: String(s1.id) });
    expect(rowOf(pip)).toMatchObject({ tokens: p, pip: true });
    // (Stage 6.0q, D336; pi-pocket c8fbc1a8) the team's total by session, with no limit set: the lead (its subagents
    // folded in, counted once) first, then its members by their names; by model and project there are no teams
    expect(bySession.teams).toEqual([expect.objectContaining({ lead: String(s1.id), tokens: rowOf(s1).tokens + m, costMicro: rowOf(s1).costMicro + rowOf(member).costMicro,
      members: [expect.objectContaining({ key: String(s1.id), tokens: rowOf(s1).tokens, role: "lead", folded: 1 }), expect.objectContaining({ key: String(member.id), role: "member", name: "mate", tokens: m, team: true })] })]);
    expect(bySession.teams![0].members[1].lead).toBeUndefined(); // (the row's lead id is the team's)
    expect(ledger!.summary({ days: 1, by: "model" }).teams).toBeUndefined();
    expect(rowOf(fork)).toMatchObject({ tokens: f, title: expect.stringContaining("fork") });
    const byProject = ledger!.summary({ days: 1, by: "project" }, { projectOf: (meta) => agent.projectOf(meta), projectName: (id) => ({ pa: "Alpha" } as any)[id] });
    expect(byProject.rows.map((r: any) => [r.key, r.title, r.removed])).toEqual([["pa", "Alpha", undefined], ["pb", "", true]].sort((a, b) => (a[0] === "pa" ? -1 : 1)));
    const totals = ["model", "session", "project"].map((by) => ledger!.summary({ days: 1, by: by as any }));
    for (const t of totals) expect([t.totals.tokens, t.rows.reduce((n: number, r: any) => n + r.tokens, 0)]).toEqual([day(), day()]);
    // the session view: its subagent folded in, listed by its link's name; the member is not its child
    const view = ledger!.session(String(s1.id));
    expect(view.used).toBe(view.own + s);
    expect(view.children).toEqual([{ id: String(sub.id), name: "helper", tokens: s }]);
    expect(view.models.map((r: any) => r.key)).toEqual([KEY]);
    expect(ledger!.rootOf(String(sub.id))).toBe(String(s1.id));
    expect(ledger!.rootOf(String(member.id))).toBe(String(member.id));
  }, 30000);

  test("a deleted session keeps its rows, labelled deleted", async () => {
    const gone: any = await sessionIn("pa");
    await send(gone, "soon deleted");
    await A.deleteSession(gone);
    await ledger!.flush();
    expect(ledger!.summary({ days: 1, by: "session" }).rows.find((r: any) => r.key === String(gone.id))).toMatchObject({ tokens: await usage(gone), deleted: true });
    expect(ledger!.summary({ days: 0, by: "session" }).rows.find((r: any) => r.key === String(gone.id))).toMatchObject({ deleted: true });
  }, 30000);

  test("a decrease (a retired or reset ledger) never subtracts; growth after it counts", async () => {
    await ledger!.flush();
    const t0 = day(), c0 = day(s1.id);
    // input and the cache counts go down, output up by 5: only the 5 is booked
    // (pi-ai 1.5's stub can report input 0, all of it cached: input then stays 0)
    let out = 0, inp = 0;
    await s1.commit(async (tx: any) => { const u = (await tx.doc(UsageDoc, s1.id)).models[KEY]; inp = u.input = Math.min(u.input, 1); out = u.output += 5; u.cacheRead = 0; u.cacheWrite = 0; }, A.context);
    await ledger!.flush();
    expect([day() - t0, day(s1.id) - c0]).toEqual([5, 5]);
    expect(rowTokens(ledger!.state().counted[String(s1.id)]![KEY]!)).toBe(inp + out);
    await send(s1, "after the reset");
    await ledger!.flush();
    expect(day(s1.id) - c0).toBe(5 + (await usage(s1)) - (inp + out));
    // retired (a null value): nothing subtracted, counted emptied; a new ledger then counts from zero
    const c1 = day(s1.id);
    await s1.commit(async (tx: any) => { await tx.retireDoc(UsageDoc, s1.id); }, A.context);
    await ledger!.flush();
    expect([day(s1.id), ledger!.state().counted[String(s1.id)]]).toEqual([c1, undefined]);
    await send(s1, "after retirement");
    await ledger!.flush();
    expect(day(s1.id) - c1).toBe(await usage(s1));
  }, 30000);

  test("close writes what is booked (a clean stop leaves nothing to recover)", async () => {
    await send(s1, "booked, then closed");
    await ledger!.close();
    const doc: any = await agent.harness.snapshot(SpendDoc, A.context);
    expect(doc.counted[String(s1.id)]).toEqual(ledger!.state().counted[String(s1.id)]);
    expect(rowTokens(doc.counted[String(s1.id)][KEY])).toBe(await usage(s1));
    logs.length = 0;
    ledger = open();
    await ledger.start();
    expect(logs.filter((l) => l.startsWith("spend: recovered"))).toEqual([]);
  }, 30000);

  test("a crash before the write: the next start books the gap on today and says so; the switch off books nothing, on again books the gap", async () => {
    await ledger!.flush();
    const c0 = day(s1.id), u0 = await usage(s1);
    await send(s1, "booked in memory only");
    await ledger!.close({ flush: false }); // (as a crash: the booking was never written)
    logs.length = 0;
    ledger = open();
    await ledger.start();
    const gap = (await usage(s1)) - u0;
    expect(gap).toBeGreaterThan(0);
    expect(day(s1.id)).toBe(c0 + gap);
    expect(logs).toContain(`spend: recovered ${gap} tokens from 1 conversation`);

    on = false;
    const c1 = day(s1.id), u1 = await usage(s1);
    await send(s1, "while off");
    await ledger.flush();
    expect(day(s1.id)).toBe(c1);
    on = true;
    logs.length = 0;
    await ledger.resume();
    const gap2 = (await usage(s1)) - u1;
    expect(day(s1.id)).toBe(c1 + gap2);
    expect(logs).toContain(`spend: recovered ${gap2} tokens from 1 conversation`);
  }, 30000);

  test("a ledger change committed while the start's scan runs (after the scan read it) is read again before the scan ends and booked once", async () => {
    await ledger!.close();
    const u0 = await usage(s1), c0 = day(s1.id);
    // the scan reads s1's ledger, then 7 more output tokens are committed before the scan goes on
    let raised = false;
    hooks.snapshotRead = async (def, id) => {
      if (def !== UsageDoc || Number(id) !== s1.id || raised) return;
      raised = true;
      await s1.commit(async (tx: any) => { (await tx.doc(UsageDoc, s1.id)).models[KEY].output += 7; }, A.context);
    };
    try {
      logs.length = 0;
      ledger = open();
      await ledger.start();
    } finally { delete hooks.snapshotRead; }
    expect(raised).toBe(true);
    await ledger.flush();
    expect(logs).toContain("spend: recovered 7 tokens from 1 conversation"); // the read-again pass (a queued value logs nothing)
    expect([day(s1.id) - c0, (await usage(s1)) - u0]).toEqual([7, 7]);
    expect(rowTokens(ledger.state().counted[String(s1.id)]![KEY]!)).toBe(await usage(s1));
  }, 30000);

  test("a priced increase books its cost (micro-dollars) and no unpriced tokens; tokens with no cost change are unpriced", async () => {
    await ledger!.flush();
    const r0 = [...(ledger!.state().days[today()]?.m[KEY] ?? [0, 0, 0, 0, 0, 0])], k0 = [...ledger!.state().counted[String(s1.id)]![KEY]!];
    const raise = (out: number, cost: number) => s1.commit(async (tx: any) => {
      const u = (await tx.doc(UsageDoc, s1.id)).models[KEY];
      u.output += out;
      u.cost = { ...u.cost, total: (u.cost?.total ?? 0) + cost };
    }, A.context);
    await raise(10, 0.000123);
    await ledger!.flush();
    let r = ledger!.state().days[today()]!.m[KEY]!, k = ledger!.state().counted[String(s1.id)]![KEY]!;
    expect([r[1] - r0[1]!, r[4] - r0[4]!, r[5] - r0[5]!, k[5] - k0[5]!]).toEqual([10, 123, 0, 0]);
    await raise(4, 0);
    await ledger!.flush();
    r = ledger!.state().days[today()]!.m[KEY]!; k = ledger!.state().counted[String(s1.id)]![KEY]!;
    expect([r[1] - r0[1]!, r[4] - r0[4]!, r[5] - r0[5]!, k[5] - k0[5]!]).toEqual([14, 123, 4, 4]);
    const row = ledger!.summary({ days: 1, by: "session" }).rows.find((x: any) => x.key === String(s1.id)) as any;
    expect(row.costMicro).toBeGreaterThanOrEqual(123);
  }, 30000);

  test("a cost the provider billed (pi-ai usage.cost.totalFromProvider on the response's entry) is booked as billed (Stage 4.7m)", async () => {
    const sb = await sessionIn("pbilled");
    const cid = String(sb.id);
    // a response as pi-durable records it: pi.usage grows and its pi.assistant entry is appended in the same commit
    const respond = (out: number, cost: number, fromProvider?: boolean) => sb.commit(async (tx: any) => {
      const doc = await tx.doc(UsageDoc, sb.id);
      doc.models[KEY] ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
      const u = doc.models[KEY]; // (the draft's, so the changes below are recorded)
      u.output += out; u.totalTokens += out; u.cost = { ...u.cost, total: u.cost.total + cost };
      const usageOf = { input: 0, output: out, cacheRead: 0, cacheWrite: 0, totalTokens: out, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost, ...(fromProvider === undefined ? {} : { totalFromProvider: fromProvider }) } };
      await tx.appendEntry(AssistantEntry, sb.id, { model: [{ role: "assistant", content: [{ type: "text", text: "x" }], api: "a", provider: "piayn-stub", model: "stub", usage: usageOf, stopReason: "stop", timestamp: 1 } as any] });
    }, A.context);
    await respond(10, 0.0002, true);
    await ledger!.flush();
    const own = () => ledger!.state().days[today()]!.c![cid]!;
    expect([own()[4], own()[6]]).toEqual([200, 200]);
    expect(ledger!.costOf(cid)).toEqual({ costMicro: 200, billedMicro: 200 });
    expect(ledger!.summary({ days: 1, by: "session" }).rows.find((r: any) => r.key === cid)).toMatchObject({ costMicro: 200, billedMicro: 200 });
    // an estimate (false, or no flag: an older pi-ai) adds cost, not billed: part of it is billed now
    await respond(5, 0.0001, false);
    await respond(5, 0.00005);
    await ledger!.flush();
    expect([own()[4], own()[6]]).toEqual([350, 200]);
    expect(ledger!.costOf(cid)).toEqual({ costMicro: 350, billedMicro: 200 });
    expect(ledger!.session(cid).models.find((r: any) => r.key === KEY)).toMatchObject({ costMicro: 350, billedMicro: 200 });
    // the meter's mark (agent.ts usageSummary with the ledger's costOf)
    const view = { docs: { "pi.usage": await agent.harness.snapshot(UsageDoc, sb.id, A.context) }, entries: [] };
    expect(A.usageSummary(view, { billed: () => ledger!.costOf(cid) }).billed).toBe("part");
    expect(A.usageSummary(view, { billed: () => ({ costMicro: 350, billedMicro: 350 }) }).billed).toBe("all");
    expect("billed" in A.usageSummary(view, {})).toBe(false);
    // an increase whose commit has no billed response entry (a compaction's, a tool's, PiP's summary) stays an estimate
    await sb.commit(async (tx: any) => { const u = (await tx.doc(UsageDoc, sb.id)).models[KEY]; u.output += 1; u.cost = { ...u.cost, total: u.cost.total + 0.00001 }; }, A.context);
    await ledger!.flush();
    expect([own()[4], own()[6]]).toEqual([360, 200]);
    // the stored rows: a 7th number only where something was billed (rows written before Stage 4.7m have six)
    expect(ledger!.state().counted[String(s0.id)]?.[KEY]?.length ?? 6).toBe(6);
  }, 30000);

  test("a failed write keeps the changes owed: the next write stores them", async () => {
    await ledger!.flush();
    await send(s1, "written later");
    let failed = false;
    hooks.commit = () => { if (!failed) { failed = true; throw new Error("disk full"); } };
    try {
      logs.length = 0;
      await ledger!.flush();
    } finally { delete hooks.commit; }
    expect(failed).toBe(true);
    expect(logs).toEqual(["spend: not written (disk full); kept for the next write"]);
    let doc: any = await agent.harness.snapshot(SpendDoc, A.context);
    expect(doc.counted[String(s1.id)]).not.toEqual(ledger!.state().counted[String(s1.id)]);
    await ledger!.flush();
    doc = await agent.harness.snapshot(SpendDoc, A.context);
    expect([doc.days, doc.counted]).toEqual([ledger!.state().days, ledger!.state().counted]);
  }, 30000);

  test("a booking that lands while a write waits for its turn goes to the next write (a day and counted are written from one instant)", async () => {
    await send(s1, "queued write");
    await ledger!.flush();
    await send(s1, "written next");
    const cid = String(s0.id), date = today();
    const c0 = ledger!.state().days[date]?.c?.[cid], k0 = structuredClone(ledger!.state().counted[cid]);
    let landed = false;
    // the write has taken its values; before its commit runs, s0's ledger grows and is booked
    hooks.commit = async () => {
      if (landed) return;
      landed = true;
      await s0.commit(async (tx: any) => { (await tx.doc(UsageDoc, s0.id)).models[KEY].output += 3; }, A.context);
      for (let i = 0; i < 200 && ledger!.state().counted[cid]?.[KEY]?.[1] === k0?.[KEY]?.[1]; i++) await Bun.sleep(5);
    };
    try { await ledger!.flush(); } finally { delete hooks.commit; }
    expect(landed).toBe(true);
    let doc: any = await agent.harness.snapshot(SpendDoc, A.context);
    expect([doc.days[date]?.c?.[cid], doc.counted[cid]]).toEqual([c0, k0]); // neither the day nor counted has it yet
    expect(rowTokens(ledger!.state().days[date]!.c![cid]!) - (c0 ? rowTokens(c0) : 0)).toBe(3);
    await ledger!.flush();
    doc = await agent.harness.snapshot(SpendDoc, A.context);
    expect([doc.days[date].c[cid], doc.counted[cid]]).toEqual([ledger!.state().days[date]!.c![cid], ledger!.state().counted[cid]]);
  }, 30000);

  test("days: a clock a day on books on that date; detail goes after 35 days and day totals after 400 (in the doc too)", async () => {
    const first = today();
    await send(s1, "today");
    await ledger!.flush();
    offset = DAY;
    await send(s1, "tomorrow");
    await ledger!.flush();
    expect(day(s1.id)).toBeGreaterThan(0);
    expect(today()).not.toBe(first);
    expect(ledger!.summary({ days: 7, by: "model" }).series.filter((x) => x.tokens > 0).map((x) => x.date)).toEqual([first, today()]);

    offset = (KEEP_DETAIL_DAYS + 1) * DAY;
    await send(s1, "a month on");
    await ledger!.flush();
    expect(ledger!.state().days[first]?.c).toBeUndefined();
    expect(ledger!.state().days[first]?.m[KEY]).toBeDefined();
    offset = (KEEP_DAYS + 2) * DAY;
    await send(s1, "a year on");
    await ledger!.flush();
    expect(ledger!.state().days[first]).toBeUndefined();
    expect(Object.keys(ledger!.state().days)).toEqual(expect.arrayContaining([today()]));
    expect(Object.keys(ledger!.state().days).every((d) => d >= daysBefore(now(), KEEP_DAYS))).toBe(true);
    const doc: any = await agent.harness.snapshot(SpendDoc, A.context);
    expect(doc.days).toEqual(ledger!.state().days);
    offset = 0;
  }, 30000);

  test(`the doc's stored revisions stay bounded: a write after ${CHECKPOINT_EVERY - 1} deltas is a whole base, which drops the earlier ones`, async () => {
    await ledger!.flush();
    const db = new Database(join(dir, "a.sqlite"), { readonly: true });
    try {
      const table = (suffix: string) => (db.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?`).all(`%${suffix}`) as any[]).map((r) => r.name).find((n: string) => n.endsWith(suffix))!;
      const docs = table("documents"), revs = table("document_revisions");
      const id = (db.query(`SELECT id FROM ${docs} WHERE kind = ? AND scope_kind = 'session'`).get("piayn.spend") as any).id; // (kinds are plain text since pi-durable 1.8.0's schema 3; JSON before, Stage 9.6b)
      const count = () => (db.query(`SELECT COUNT(*) AS n FROM ${revs} WHERE document_id = ?`).get(id) as any).n as number;
      let most = 0;
      for (let i = 0; i < 2 * CHECKPOINT_EVERY + 3; i++) {
        await s1.commit(async (tx: any) => { (await tx.doc(UsageDoc, s1.id)).models[KEY].output += 1; }, A.context);
        await ledger!.flush();
        most = Math.max(most, count());
      }
      expect([most > 2, most <= CHECKPOINT_EVERY]).toEqual([true, true]); // deltas between the bases, never more
      expect((db.query(`SELECT kind FROM ${revs} WHERE document_id = ? ORDER BY seq LIMIT 1`).get(id) as any).kind).toBe("base");
    } finally { db.close(); }
    const doc: any = await agent.harness.snapshot(SpendDoc, A.context);
    expect([doc.days, doc.counted]).toEqual([ledger!.state().days, ledger!.state().counted]);
  }, 30000);
});

// ---- over HTTP ------------------------------------------------------------------------------------------------------

describe("over HTTP: /api/spend and /api/sessions/:id/spend", () => {
  let srv: Srv, c: Client;
  const home = join(tmp, "home");
  beforeAll(async () => {
    srv = await startServer({ home, seedProject: true });
    c = client(srv.base);
  }, 40_000);
  afterAll(() => srv?.stop());
  const tokensOf = (u: any) => u.input + u.output + u.cacheRead + u.cacheWrite;
  const spendUntil = async (q: string, ok: (j: any) => boolean) => {
    let j: any;
    for (let i = 0; i < 250; i++) { j = (await c.get(`/api/spend${q}`)).j; if (ok(j)) return j; await Bun.sleep(20); }
    throw new Error(`spend never matched: ${JSON.stringify(j).slice(0, 600)}`);
  };

  test("two sessions' usage is today's total, by model, session and project; a session's own view; methods; a delete keeps the rows", async () => {
    const a = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    const b = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    await c.post(`/api/sessions/${a}/messages`, { text: "spend one" });
    const ua = tokensOf((await waitReply(c, a, "stub reply: spend one")).state.usage);
    await c.post(`/api/sessions/${b}/messages`, { text: "spend two" });
    const ub = tokensOf((await waitReply(c, b, "stub reply: spend two")).state.usage);
    const j = await spendUntil("?days=1", (x) => x.totals?.tokens === ua + ub);
    expect(j).toMatchObject({ ok: true, enabled: true, loaded: true, by: "model", range: { days: 1 }, prices: { on: true, fetchable: false, active: true } });
    expect(j.rows).toEqual([expect.objectContaining({ key: KEY, tokens: ua + ub, costMicro: 0, unpriced: ua + ub })]);
    expect(j.range.from).toBe(j.range.to);
    const bs = (await c.get("/api/spend?days=7&by=session")).j;
    expect(bs.rows.map((r: any) => [r.key, r.tokens, r.projectId]).sort()).toEqual([[a, ua, TEST_PROJECT], [b, ub, TEST_PROJECT]].sort());
    const bp = (await c.get("/api/spend?days=30&by=project")).j;
    expect(bp.rows).toEqual([expect.objectContaining({ key: TEST_PROJECT, tokens: ua + ub })]);
    const all = (await c.get("/api/spend?days=0&by=session")).j;
    expect([all.totals.tokens, all.before]).toEqual([ua + ub, undefined]); // the home had no usage before its first start
    expect((await c.get("/api/spend?days=9&by=nope")).j).toMatchObject({ range: { days: 1 }, by: "model" });
    const own = (await c.get(`/api/sessions/${a}/spend`)).j;
    expect(own).toMatchObject({ ok: true, enabled: true, used: ua, own: ua, children: [] });
    expect(own.models).toEqual([expect.objectContaining({ key: KEY, tokens: ua })]);
    expect((await c.post("/api/spend", {})).status).toBe(405);
    expect((await c.call(`/api/sessions/${a}/spend`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(405); // (POST sets its limit: Stage 3.4i, tests/spend-limits.test.ts)
    expect((await c.get("/api/sessions/999999/spend")).status).toBe(404);
    // a deleted session: 404 for its own view, its row stays (labelled) in the totals
    expect((await c.post(`/api/sessions/${b}/delete`, {})).status).toBe(200);
    expect((await c.get(`/api/sessions/${b}/spend`)).status).toBe(404);
    const after = (await c.get("/api/spend?days=1&by=session")).j;
    expect(after.totals.tokens).toBe(ua + ub);
    expect(after.rows.find((r: any) => r.key === b)).toMatchObject({ tokens: ub, deleted: true });
  }, 30000);

  test("the switch off: nothing booked and the price book inactive; on again: the gap is booked; a restart keeps the totals", async () => {
    const base = (await c.get("/api/spend?days=1")).j.totals.tokens;
    const a = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    expect((await c.post("/api/extensions", { id: "spend", on: false })).status).toBe(200);
    let j = (await c.get("/api/spend")).j;
    expect([j.enabled, j.prices.active]).toEqual([false, false]);
    await c.post(`/api/sessions/${a}/messages`, { text: "while off" });
    const ua = tokensOf((await waitReply(c, a, "stub reply: while off")).state.usage);
    // (nothing booked while off: the gap below is all of it, "recovered" when the switch is on again)
    expect((await c.post("/api/extensions", { id: "spend", on: null })).status).toBe(200);
    j = await spendUntil("?days=1", (x) => x.totals?.tokens === base + ua);
    expect([j.enabled, j.prices.active]).toEqual([true, true]);
    await waitLog(srv, `spend: recovered ${ua} tokens from 1 conversation`);
    // a clean stop writes what is booked; the next start finds nothing to recover
    await srv.stop();
    srv = await startServer({ home });
    c = client(srv.base);
    j = await spendUntil("?days=1", (x) => x.loaded === true);
    expect(j.totals.tokens).toBe(base + ua);
    expect(srv.log()).not.toContain("spend: recovered");
    expect(srv.log()).not.toContain("spend: counting from now");
  }, 60000);
});
