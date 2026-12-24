// The Ask card (Stage 4.1d, D192; src/ask.ts, src/features/ask.ts): the questions checked and flattened, the answers
// checked against the card, the reply lines, the tool's refusals (a subagent / team member, PiP; since Stage 10.6k,
// D526, a turn no person started asks too: a team report's, a webhook's, a background task's) and its memo (an answer given is returned again, never asked twice); since Stage 6.1d (D339) the call parks on
// its answer's signal (pi-durable 1.6: no invocation held, no card in the server's memory, no server-wide cap) and a
// wake reads the answer: in an agent, an answer that comes before the call parks, a second answer (duplicate) and one
// after the call ended (closed); over HTTP: the card in /state and the list row's `asking`, an answer / a decline / a
// message in the chat / Stop (the call's cancel), the route's refusals, plan mode, the switch turned off while a card
// waits, and a restart that keeps the same card (its time too) and returns its answer once.
// Run: bun test tests/ask.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineExtension, LiveDoc } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import * as Ask from "../src/ask.ts";
import { askCall, AskAnswer, askingOf, ASK_MEMO, checkAnswers, CHAT, createAskTool, DECLINED, LINKED, normalizeQuestions, NOT_A_SESSION, replyOf } from "../src/ask.ts";
import { parksCall } from "../src/codemode.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { personRequest } from "../src/mcp/tools.ts";
import { PRC_AUTO } from "../src/pr-comment.ts";
import { LEAD, MESSAGE_ENTRY_KIND } from "../src/teams.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, sseState, stateOf, stubTools, waitReply } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { loadLib } from "./helpers/source.ts";
import { callsIn, fileNode, fnNode } from "./helpers/fn-ast.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-ask-");
const options = [{ label: "Postgres", description: "One server" }, { label: "SQLite", description: "A file" }];
const QUESTIONS = [
  { header: "Database", question: "Which database?", options },
  { header: "Parts", question: "Which parts?", options: [...options, { label: "Redis" }] },
];
// (Stage 13.1a, D670) a call an older server took, or a model's habit: `multiSelect` is no longer in the schema, ignored
const OLD_QUESTIONS = QUESTIONS.map((q, i) => ({ ...q, multiSelect: i === 1 }));

describe("questions, answers and replies", () => {
  test("the questions are flattened to one line each and checked again", () => {
    const q = normalizeQuestions([{ header: " Data\nbase ", question: "Which\n\tdatabase?", multiSelect: true, options: [{ label: "A\u0000" }, { label: "B", description: "  " }] }]);
    expect(q).toEqual([{ header: "Data base", question: "Which database?", options: [{ label: "A" }, { label: "B" }] }]);
    expect(normalizeQuestions([])).toContain("1 to 4");
    expect(normalizeQuestions([{ header: "A very long header", question: "Q?", options }])).toContain("header");
    expect(normalizeQuestions([{ header: "H", question: "Q?", options: [options[0]] }])).toContain("2 to 4");
    expect(normalizeQuestions([{ header: "H", question: "Q?", options: [options[0], options[0]] }])).toContain("same label");
  });
  test("an answer takes the card's labels and / or the person's own words, one line", () => {
    const card = { questions: normalizeQuestions(QUESTIONS) as any };
    expect(checkAnswers(card, [{ picked: ["SQLite"] }, { picked: ["Redis", "Postgres"], other: "and\nmore" }])).toEqual({ answers: [{ picked: ["SQLite"] }, { picked: ["Postgres", "Redis"], other: "and more" }] });
    expect(checkAnswers(card, [{ other: "MySQL" }, { other: "none" }])).toEqual({ answers: [{ picked: [], other: "MySQL" }, { picked: [], other: "none" }] });
    // (Stage 13.1a, D670) every question takes several picks, and own words beside them
    expect(checkAnswers(card, [{ picked: ["SQLite", "Postgres"], other: "x" }, { picked: ["Redis"], other: "y" }])).toEqual({ answers: [{ picked: ["Postgres", "SQLite"], other: "x" }, { picked: ["Redis"], other: "y" }] });
    const err = (raw: unknown) => (checkAnswers(card, raw) as any).error as string;
    expect(err([{ picked: ["SQLite"] }])).toContain("list of 2");
    expect(err([{ picked: ["MySQL"] }, { picked: ["Redis"] }])).toContain("answer 1");
    expect(err([{ picked: ["SQLite"] }, { picked: ["Redis", "Redis"] }])).toContain("answer 2");
    expect(err([{ picked: ["SQLite"] }, {}])).toContain("pick an answer");
    expect(err([{ picked: [], other: " \n" }, { picked: ["Redis"] }])).toContain("answer 1: pick an answer");
    expect(err([{ picked: ["SQLite"] }, { other: "x".repeat(501) }])).toContain("500");
    // the error never carries a value
    expect(err([{ picked: ["SECRET-LABEL"] }, { picked: ["Redis"] }])).not.toContain("SECRET");
  });
  test("the reply is one `header: answer` line per question; declined and chat say so", () => {
    const qs = normalizeQuestions(QUESTIONS) as any;
    const r = replyOf(qs, { kind: "answered", answers: [{ picked: ["SQLite"] }, { picked: ["Postgres"], other: 'say "hi"' }] });
    expect(r.text).toBe(`Database: SQLite\nParts: Postgres; Other: "say 'hi'"`);
    expect(askCall({ ask: { answers: r.answers } })).toEqual({ answers: r.answers });
    expect(replyOf(qs, { kind: "declined" })).toEqual({ text: DECLINED, declined: "declined" });
    expect(replyOf(qs, { kind: "chat" }).text).toBe(CHAT);
    expect(askCall({ ask: { declined: "chat" } })).toEqual({ declined: "chat" });
    expect(askCall({ other: 1 })).toBeUndefined();
  });
  test("askingOf (Stage 6.1d): the sessions whose tool tasks sleep on the answer's signal, and those tasks", () => {
    const sleeping = (signals: any[]) => ({ status: "sleeping", phase: "parked", signals });
    const graph = { tasks: {
      "7": { kind: "pi.tool", conversationId: 5, state: sleeping([{ signal: AskAnswer.name, key: "c1" }]) },
      "9": { kind: "pi.tool", conversationId: 5, state: sleeping([{ signal: AskAnswer.name, key: "c2" }]) },
      "8": { kind: "pi.tool", conversationId: 6, state: { status: "running", phase: "execute" } },
      "10": { kind: "pi.tool", conversationId: 6, state: sleeping([{ signal: "other", key: "c3" }]) },
      "11": { kind: "piayn.schedule", conversationId: 7, state: { status: "sleeping", phase: "wait", until: 5 } },
    } };
    expect([...askingOf(graph)]).toEqual([["5", ["7", "9"]]]);
    expect([...askingOf(undefined)]).toEqual([]);
  });
});

describe("the tool's refusals, park and memo (no server)", () => {
  const fakeApi = (meta: any, o: { memo?: Map<string, unknown>; callId?: string; wake?: unknown; signal?: unknown; details?: unknown[] } = {}) => {
    const memo = o.memo ?? new Map<string, unknown>();
    return {
      taskId: 7, callId: o.callId ?? "call-1", conversationId: 5, meta, wake: o.wake, checkpoint: undefined,
      details: async (v: unknown) => { o.details?.push(v); },
      memo: async (name: string, ...rest: any[]) => { if (rest.length > 1) { if (!memo.has(name)) memo.set(name, rest[0]); return memo.get(name); } return memo.get(name); },
      readSignal: async (token: any, key: string) => (token === AskAnswer && key === (o.callId ?? "call-1") ? o.signal : undefined),
    };
  };
  const closed: string[] = [];
  const tool: any = createAskTool({ meta: async (api: any) => api.meta, closed: (sid, id) => closed.push(`${sid} ${id}`) });
  const run = (api: any) => tool.execute({ questions: QUESTIONS }, api, {});
  const live = { createdAt: 1 };
  // (Stage 10.6k, D526) before, a turn no person started (meta.mcpGate) was refused with "Not asked: no person is waiting"
  test("a turn no person started parks as any (a card); a subagent or team member, PiP: refused at once, no card", async () => {
    for (const source of ["schedule", "team", "webhook", "background", "unknown"]) {
      expect([source, await run(fakeApi({ ...live, mcpGate: { source, at: 1, pending: ["r"] } }))]).toEqual([source, { kind: "sleep", signals: [AskAnswer.key("call-1")] }]);
    }
    expect("UNATTENDED" in Ask).toBe(false);
    expect((await run(fakeApi({ ...live, mcpGate: { source: "team", at: 1 }, parent: { sessionId: "3", kind: "team" } }))).output[0].text).toBe(LINKED);
    expect((await run(fakeApi({ ...live, parent: { sessionId: "3", kind: "subagent" } }))).output[0].text).toBe(LINKED);
    expect((await run(fakeApi({ ...live, pip: true }))).output[0].text).toBe(NOT_A_SESSION);
    expect((await run(fakeApi(undefined))).output[0].text).toBe(NOT_A_SESSION);
  });
  // (Stage 10.6m, SR6 F1) the card says where a turn no person started came from: the source as the call asked, kept in
  // its details (the park stores them in its slot), read back by askSlots and sent by cardView; a person's turn: none
  test("the source of a turn no person started is kept in the call's details and read back onto its card; a person's turn has none", async () => {
    for (const source of Ask.ASK_AUTO) {
      const details: unknown[] = [];
      expect(await run(fakeApi({ ...live, mcpGate: { source, at: 1 } }, { details }))).toEqual({ kind: "sleep", signals: [AskAnswer.key("call-1")] });
      expect([source, details]).toEqual([source, [{ auto: source }]]);
    }
    const none: unknown[] = [];
    await run(fakeApi(live, { details: none }));
    await run(fakeApi({ ...live, mcpGate: { source: "person", at: 1 } }, { details: none })); // (never set so: not a source)
    expect(none).toEqual([]);
    expect([...Ask.ASK_AUTO]).toEqual([...PRC_AUTO]);
    const slot = (details?: unknown) => ({ name: "ask", status: "sleeping", taskId: 3, callId: "c", ...(details === undefined ? {} : { details }) });
    expect(Ask.askSlots({ tools: [slot({ auto: "webhook" }), slot(), slot({ auto: "elsewhere" }), slot({ ask: { answers: [] } })] }).map((s) => s.auto)).toEqual(["webhook", undefined, undefined, undefined]);
    const entry = { model: [{ role: "assistant", timestamp: 9, content: [{ type: "toolCall", id: "c", arguments: { questions: QUESTIONS } }] }] };
    const [card] = await Ask.askCards("5", { tools: [slot({ auto: "pr-watch" })] }, async () => ({ items: [entry] }));
    expect([card!.auto, Ask.cardView(card!).auto]).toEqual(["pr-watch", "pr-watch"]);
    const [plain] = await Ask.askCards("5", { tools: [slot()] }, async () => ({ items: [entry] }));
    expect("auto" in Ask.cardView(plain!)).toBe(false);
  });
  // (Stage 6.1d) before, the call waited in the server's memory (a board of at most 200 cards for the whole server)
  test("a fresh call parks at once on its answer's signal (key: the call's id); 201 of them, no cap; scripts cannot call it", async () => {
    const first = await Promise.race([run(fakeApi(live)), Bun.sleep(500).then(() => "still waiting")]);
    expect(first).toEqual({ kind: "sleep", signals: [AskAnswer.key("call-1")] });
    const many = await Promise.race([Promise.all(Array.from({ length: 201 }, (_, i) => run(fakeApi(live, { callId: `c${i}` })))), Bun.sleep(2000).then(() => [])]);
    expect([many.length, many.every((p: any, i: number) => p?.kind === "sleep" && p.signals[0].key === `c${i}`)]).toEqual([201, true]);
    expect([tool.callers, parksCall(tool)]).toEqual([["model"], true]);
    // the model's text (D158: fixed) no longer tells it not to ask in a turn no person started
    expect([tool.description.includes("no person"), tool.description.includes("decide yourself"), tool.description.startsWith("Ask the user 1-4 questions"), tool.description.includes("pick several"), JSON.stringify(tool.parameters).includes("multiSelect")]).toEqual([false, false, true, true, false]);
  });
  test("woken: the answer read from its signal, checked against the card, kept in the memo; a rerun returns it; Stop's cancel says so", async () => {
    const memo = new Map<string, unknown>();
    const answered = { kind: "value", value: { kind: "answered", answers: [{ picked: ["SQLite"] }, { picked: [], other: "all" }] } };
    const r = await run(fakeApi(live, { memo, wake: { reason: "signal", signal: AskAnswer.name, key: "call-1" }, signal: answered }));
    expect(r.output[0].text).toBe('Database: SQLite\nParts: Other: "all"');
    expect((memo.get(ASK_MEMO) as any).text).toBe(r.output[0].text);
    const again = await run(fakeApi(live, { memo }));
    expect([again.output[0].text, again.details]).toEqual([r.output[0].text, r.details]);
    // chat, declined; an answer that does not fit the card, or none: declined (never a value the card did not offer)
    const woken = (signal: unknown) => run(fakeApi(live, { wake: { reason: "signal" }, signal })).then((x: any) => x.output[0].text);
    expect(await woken({ kind: "value", value: { kind: "chat" } })).toBe(CHAT);
    expect(await woken({ kind: "value", value: { kind: "declined" } })).toBe(DECLINED);
    expect(await woken({ kind: "value", value: { kind: "answered", answers: [{ picked: ["MySQL"] }, { picked: ["UI"] }] } })).toBe(DECLINED);
    expect(await woken(undefined)).toBe(DECLINED);
    expect(await woken({ kind: "expired" })).toBe(DECLINED);
    await tool.cancel({ questions: QUESTIONS }, fakeApi(live, { callId: "call-9" }), {});
    expect(closed).toEqual(["5 7:call-9"]);
  });
});

// (Stage 6.1d, D339) the call parked on its answer's signal, in an agent: pi-durable delivers and keeps the answer
describe("the Ask call in an agent (signals)", () => {
  const ctx = A.context;
  test("an answer before the call parks wakes it at once; a second answer is a duplicate, one after the call ended is closed", async () => {
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let hold = true;
    // the tool's meta read is held (the call runs, not parked yet) while the first answer comes
    const ask = createAskTool({ meta: async () => { if (hold) await held; return { createdAt: 1 }; } });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, extraExtensions: [defineExtension({ name: "t-ask", tools: [ask as any] }) as any] } as any);
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      const slot = (status: string) => poll(`the ask slot ${status}`, async () => ((await agent.harness.snapshot(LiveDoc, c.id, ctx))?.tools ?? []).find((s: any) => s?.name === "ask" && s.status === status && s.taskId !== undefined), { ms: 10_000 });
      const lastTool = async () => [...(await summarizedState(c)).items].reverse().find((i: any) => i.type === "tool" && i.name === "ask");
      await A.sendMessage(c, `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`, { requestId: personRequest("ask-early"), choose: agent.chooseNext });
      const s1: any = await slot("running");
      expect(await agent.harness.signal(s1.taskId, AskAnswer, s1.callId, { kind: "answered", answers: [{ picked: ["Postgres"] }, { picked: ["Redis"] }] }, ctx)).toBe("delivered");
      release();
      await c.waitForIdle(ctx);
      expect(String((await lastTool())?.output)).toBe("Database: Postgres\nParts: Redis");
      expect(await agent.harness.signal(s1.taskId, AskAnswer, s1.callId, { kind: "declined" }, ctx)).toBe("closed");
      // parked first: delivered, then a duplicate
      hold = false;
      await A.sendMessage(c, `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`, { requestId: personRequest("ask-late"), choose: agent.chooseNext });
      const s2: any = await slot("sleeping");
      const value = { kind: "answered", answers: [{ picked: ["SQLite"] }, { picked: ["Postgres", "Redis"] }] };
      const [a, b] = await Promise.all([agent.harness.signal(s2.taskId, AskAnswer, s2.callId, value, ctx), agent.harness.signal(s2.taskId, AskAnswer, s2.callId, { kind: "chat" }, ctx)]);
      expect([a, b]).toEqual(["delivered", "duplicate"]);
      // a value the signal's schema refuses never reaches the call
      expect(await agent.harness.signal(s2.taskId, AskAnswer, s2.callId, { kind: "answered", answers: "x" } as any, ctx)).toBe("invalid");
      await c.waitForIdle(ctx);
      expect(String((await lastTool())?.output)).toBe("Database: SQLite\nParts: Postgres; Redis");
    } finally { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 30_000);
});

// (Stage 10.6k, D526, the user's decision 2026-12-08) a turn no person started (a team member's report, a webhook, a
// background task's report: the session's meta.mcpGate, src/mcp/tools.ts noteMcpOrigin) shows its card and waits for
// the answer as a person's turn does; a later report into the waiting turn (a steer) leaves the card as it is and comes
// after the answer. The meta is read as the server's agent reads it (src/agent.ts: the session's SessionMeta).
describe("a turn no person started asks (Stage 10.6k, D526)", () => {
  const ctx = A.context;
  let agent: any;
  beforeAll(async () => {
    const dir = join(tmp, "unattended");
    mkdirSync(dir, { recursive: true });
    const ask = createAskTool({ meta: (api: any) => api?.snapshot?.(A.SessionMeta, api.conversationId, ctx) });
    agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, extraExtensions: [defineExtension({ name: "t-ask", tools: [ask as any] }) as any] } as any);
    agent.harness.resume();
  });
  afterAll(async () => { await agent?.harness.close(ctx).catch(() => {}); await agent?.codemode.close().catch(() => {}); });
  const askText = `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`;
  const parked = (c: any) => poll("the ask card", async () => ((await agent.harness.snapshot(LiveDoc, c.id, ctx))?.tools ?? []).find((s: any) => s?.name === "ask" && s.status === "sleeping" && s.taskId !== undefined), { ms: 10_000 });
  const items = async (c: any) => (await summarizedState(c)).items as any[];
  const answer = { kind: "answered", answers: [{ picked: ["SQLite"] }, { picked: ["Redis"] }] };

  // a member's final answer as src/teams.ts's reporter sends it into the lead (its request id, its entry, a steer); the
  // stub lead's turn then asks (the text is the stub's call)
  const memberAnswer = (member: string, key: string) => ({ requestId: `team:answer:${member}:${key}`, whenBusy: "steer" as const, choose: agent.chooseNext, entry: { kind: MESSAGE_ENTRY_KIND, data: { from: `worker-${member}`, fromId: member, to: LEAD, note: "answer" } } });
  for (const [source, how] of [
    ["team", () => memberAnswer("m1", "k1")],
    ["webhook", () => ({ requestId: "hook-h1-1", whenBusy: "followUp" as const, choose: agent.chooseNext })],
    ["background", () => ({ requestId: "background:7", whenBusy: "steer" as const, choose: agent.chooseNext })],
  ] as const) {
    test(`started by ${source}${source === "team" ? " (a member's final answer wakes the lead)" : ""}: the call parks as a card and takes the answer`, async () => {
      const c: any = await A.createSession(agent, join(tmp, "unattended"));
      await A.sendMessage(c, askText, how() as any);
      const slot: any = await parked(c);
      expect((await agent.harness.snapshot(A.SessionMeta, c.id, ctx)).mcpGate?.source).toBe(source);
      // (Stage 10.6m) its card says so: the slot keeps the source the call asked with
      expect([slot.details?.auto, Ask.askSlots(await agent.harness.snapshot(LiveDoc, c.id, ctx))[0]?.auto]).toEqual([source, source]);
      expect(await agent.harness.signal(slot.taskId, AskAnswer, slot.callId, answer, ctx)).toBe("delivered");
      await c.waitForIdle(ctx);
      expect(String((await items(c)).find((i) => i.type === "tool" && i.name === "ask")?.output)).toBe("Database: SQLite\nParts: Redis");
    }, 30_000);
  }

  test("(Stage 10.6m) a person's turn: its card names no source", async () => {
    const c: any = await A.createSession(agent, join(tmp, "unattended"));
    await A.sendMessage(c, askText, { requestId: personRequest("ask-person"), choose: agent.chooseNext });
    const slot: any = await parked(c);
    expect([(await agent.harness.snapshot(A.SessionMeta, c.id, ctx)).mcpGate, slot.details?.auto]).toEqual([undefined, undefined]);
    expect(await agent.harness.signal(slot.taskId, AskAnswer, slot.callId, answer, ctx)).toBe("delivered");
    await c.waitForIdle(ctx);
  }, 30_000);

  // the server's "chat" decline is a person's message only (src/features/ask.ts onPersonMessage: src/features/messages.ts);
  // a member's report is a steer (src/teams.ts), placed after the tool round: it waits for the card's answer
  test("a lead's card from a member's answer waits through another member's answer (a steer); that one comes after the card's answer", async () => {
    const c: any = await A.createSession(agent, join(tmp, "unattended"));
    await A.sendMessage(c, askText, memberAnswer("m1", "k1") as any);
    const slot: any = await parked(c);
    await A.sendMessage(c, "member report two", memberAnswer("m2", "k1") as any);
    await Bun.sleep(300);
    expect(((await agent.harness.snapshot(LiveDoc, c.id, ctx))?.tools ?? []).find((s: any) => s?.callId === slot.callId)?.status).toBe("sleeping");
    expect(await agent.harness.signal(slot.taskId, AskAnswer, slot.callId, answer, ctx)).toBe("delivered");
    await poll("the report answered", async () => (await items(c)).some((i) => i.type === "assistant" && String(i.text).includes("stub reply: member report two")), { ms: 10_000 });
    const all = await items(c);
    const tool = all.findIndex((i) => i.type === "tool" && i.name === "ask");
    expect(String(all[tool]?.output)).toBe("Database: SQLite\nParts: Redis");
    expect(all.findIndex((i) => i.type === "assistant" && String(i.text).includes("stub reply: member report two"))).toBeGreaterThan(tool);
  }, 30_000);
});

describe("the card's UI (lib.d/ask.js, web/features/ask)", () => {
  const L = loadLib(), card = { id: "t:1", questions: QUESTIONS };
  test("picks, own words, ready and the answers POST /ask takes", () => {
    let d = L.askDraft(card);
    expect(L.askReady(card, d)).toBe(false);
    d = L.askPick(card, d, 0, "Postgres");
    d = L.askPick(card, d, 0, "SQLite"); // (Stage 13.1a, D670) a second pick joins the first, in every question
    expect(d.picked[0]).toEqual(["Postgres", "SQLite"]);
    d = L.askPick(card, d, 0, "Postgres"); // a second tap takes it back
    d = L.askOther(card, d, 1, "  and\nmore ");
    expect(L.askReady(card, d)).toBe(true);
    d = L.askPick(card, d, 1, "Redis");
    d = L.askPick(card, d, 1, "Postgres");
    expect(L.askAnswers(card, d)).toEqual([{ picked: ["SQLite"] }, { picked: ["Postgres", "Redis"], other: "and more" }]);
    const own = L.askOther(card, d, 0, "MySQL"); // own words keep the picks, a pick keeps the own words
    expect([own.picked[0], L.askPick(card, own, 0, "Postgres")]).toEqual([["SQLite"], { picked: [["SQLite", "Postgres"], ["Redis", "Postgres"]], other: ["MySQL", d.other[1]] }]);
    expect(L.askOther(card, d, 0, "y".repeat(900)).other[0].length).toBe(L.ASK_OTHER_MAX);
    expect(L.askSummary(card)).toBe("Which database? · Which parts?");
  });
  // (Stage 4.9p, D260) the answer not sent yet is kept in localStorage piayn.ask.<sid>
  const fakeStorage = () => {
    const m = new Map<string, string>();
    return { m, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
  };
  const kc = { ...card, callId: "1" };
  test("kept answers: written, read back as the card's draft, an empty draft forgotten, the newest 8 per session", () => {
    const s = fakeStorage(), now = 1_000_000;
    let d = L.askPick(kc, L.askDraft(kc), 0, "SQLite");
    d = L.askOther(kc, L.askPick(kc, d, 1, "Redis"), 1, "and docs");
    expect(L.askStoreWrite(s, "5", kc, d, now)).toBe(true);
    expect(JSON.parse(s.getItem("piayn.ask.5")!)).toEqual({ v: 1, cards: { "t:1": { callId: "1", picked: [["SQLite"], ["Redis"]], other: ["", "and docs"], at: now } } });
    expect(L.askKept(kc, L.askStoreRead(s, "5", now)["t:1"])).toEqual(d);
    // an empty draft: the card is forgotten, and with it the key
    L.askStoreWrite(s, "5", kc, L.askDraft(kc), now);
    expect(s.getItem("piayn.ask.5")).toBe(null);
    for (let i = 0; i < 10; i++) L.askStoreWrite(s, "5", { ...kc, id: `t:${i}`, callId: String(i) }, d, now + i);
    expect(Object.keys(L.askStoreRead(s, "5", now + 10)).sort()).toEqual(["t:2", "t:3", "t:4", "t:5", "t:6", "t:7", "t:8", "t:9"]);
    expect(L.ASK_KEEP_CARDS).toBe(8);
    // another version, broken JSON, a blocked storage: nothing kept, nothing thrown
    s.setItem("piayn.ask.6", JSON.stringify({ v: 2, cards: { "t:1": { at: now } } }));
    s.setItem("piayn.ask.7", "{");
    expect([L.askStoreRead(s, "6", now), L.askStoreRead(s, "7", now), L.askStoreRead(null, "5", now)]).toEqual([{}, {}, {}]);
    const blocked = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect([L.askStoreWrite(blocked, "5", kc, d, now), L.askStoreDrop(blocked, "5")]).toEqual([false, false]);
  });
  test("askKept: a kept answer that does not fit the card as it is now is dropped", () => {
    const ok = { callId: "1", picked: [["SQLite"], ["Redis", "Postgres"]], other: ["", "x"], at: 1 };
    expect(L.askKept(kc, ok)).toEqual({ picked: ok.picked, other: ok.other });
    const both = { ...ok, picked: [["SQLite", "Postgres"], []], other: ["mine", "x"] }; // (Stage 13.1a) several picks and own words
    expect(L.askKept(kc, both)).toEqual({ picked: both.picked, other: both.other });
    const bad = [
      { ...ok, callId: "2" }, // another call
      { ...ok, picked: [["SQLite"]], other: [""] }, // another number of questions
      { ...ok, picked: [["MySQL"], []] }, // a label the card does not offer
      { ...ok, picked: [[], ["Redis", "Redis"]] }, // twice
      { ...ok, other: ["", "y".repeat(L.ASK_OTHER_MAX + 1)] }, // too long
      { ...ok, other: ["", 5] }, null, "x", { ...ok, picked: "SQLite" },
    ];
    for (const b of bad) expect(L.askKept(kc, b)).toBe(null);
  });
  test("askStorePrune: the call's tool item ended (in the server's state), or 7 days: forgotten; running, pending, absent: kept", () => {
    const s = fakeStorage(), now = Date.now(), d = L.askPick(kc, L.askDraft(kc), 0, "SQLite");
    for (const [id, callId] of [["t:a", "a"], ["t:b", "b"], ["t:c", "c"], ["t:d", "d"]]) L.askStoreWrite(s, "5", { ...kc, id, callId }, d, now);
    L.askStoreWrite(s, "5", { ...kc, id: "t:old", callId: "old" }, d, now - L.ASK_KEEP_MS);
    const items = [{ type: "tool", id: "a", status: "done" }, { type: "tool", id: "b", status: "running" }, { type: "tool", id: "c", status: "pending" }, { type: "assistant", id: "d" }];
    expect(L.askStorePrune(s, "5", items, now)).toBe(2); // a (ended) and old (7 days)
    expect(Object.keys(L.askStoreRead(s, "5", now)).sort()).toEqual(["t:b", "t:c", "t:d"]);
    expect(L.askStorePrune(s, "5", [], now)).toBe(0);
    expect(L.askStorePrune(s, "9", items, now)).toBe(0);
    expect(L.ASK_KEEP_MS).toBe(7 * 24 * 60 * 60 * 1000);
    // one card or the session's all
    expect(L.askStoreDrop(s, "5", "t:b")).toBe(true);
    expect(Object.keys(L.askStoreRead(s, "5", now)).sort()).toEqual(["t:c", "t:d"]);
    L.askStoreDrop(s, "5");
    expect(s.getItem("piayn.ask.5")).toBe(null);
  });
  test("pruneDrafts forgets the kept answers of sessions no longer listed", () => {
    const s = fakeStorage(), d = L.askPick(kc, L.askDraft(kc), 0, "SQLite");
    for (const sid of ["1", "2"]) L.askStoreWrite(s, sid, kc, d, Date.now());
    expect(L.pruneDrafts(s, ["1"])).toBe(1);
    expect([s.getItem("piayn.ask.1") !== null, s.getItem("piayn.ask.2")]).toEqual([true, null]);
  });
  // (Stage 8.6g) the card is web/features/ask: its drawing, keeping, restoring and forgetting are tests/web-ask.test.tsx
  test("only the server's state prunes (not the device cache): askStorePrune only in askState, on the state hook", () => {
    // (Stage 8.9b, D439: read by the parser) one call in the store, in askState; askState on the state hook 187 prunes:
    // tests/web-ask.test.tsx "state 187: … an ended call's kept answer goes"
    const store = "web/features/ask/store.ts";
    expect(callsIn(fileNode(store)).filter((c) => c === "askStorePrune").length).toBe(1);
    expect(callsIn(fnNode(store, "askState"))).toContain("askStorePrune");
    // render(state, cached) returns before emitting the state hook, so a page drawn from the device cache never forgets
    // an answer (after pi-pocket f8b1fd22): tests/web-page-sessions.test.ts "drawState … a cached state stops after the log"
  });
});

describe("the Ask card over HTTP", () => {
  const HOME = join(tmp, "home");
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const askText = `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`;
  const state = (id: string) => stateOf(c, id);
  const card = (id: string, ms = 10_000) => pollState(c, id, (st) => st.asks?.[0], { ms, what: "the card" });
  const asked = async (id: string, questions: unknown = QUESTIONS) => { expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_TOOL:ask ${JSON.stringify({ questions })}` })).status).toBe(202); return card(id); };
  const answer = (id: string, body: unknown) => c.post(`/api/sessions/${id}/ask`, body);
  const SECRET = "ask-stub-secret-value-5e1d9c7a3b2f4068"; // (the server registers it: a known secret)
  const start = async () => { s = await startServer({ home: HOME, seedProject: true, env: { PIAYN_STUB_SECRET: SECRET } }); c = client(s.base); };
  beforeAll(async () => {
    await start();
    pid = (await c.get("/api/projects")).j.projects[0].id;
  }, 40_000);
  afterAll(() => s?.stop());

  test("offered while the switch is on (on by default), taken out while it is off", async () => {
    const id = await newSession(c, { projectId: pid });
    const tools = async () => { await c.post(`/api/sessions/${id}/messages`, { text: "STUB_TOOLS" }); return stubTools((await waitReply(c, id, "tools=")).text).names; };
    expect(await tools()).toContain("ask");
    expect((await c.post("/api/extensions", { id: "ask", on: false })).status).toBe(200);
    expect(await tools()).not.toContain("ask");
    expect((await c.post("/api/extensions", { id: "ask", on: null })).status).toBe(200);
    expect(await tools()).toContain("ask");
  });

  test("the card waits in /state and the list row; a checked answer goes back as one line per question", async () => {
    const id = await asked(await newSession(c, { projectId: pid }), OLD_QUESTIONS);
    expect(id.questions.map((q: any) => q.header)).toEqual(["Database", "Parts"]);
    expect(id.questions).toEqual(QUESTIONS); // (Stage 13.1a) an old call's multiSelect (false, true) is taken and left out
    const sid = String((await c.get("/api/sessions")).j.sessions.find((r: any) => r.asking)?.id);
    const st = await state(sid);
    expect(st.busy).toBe(true);
    const tool = st.items.find((x: any) => x.type === "tool" && x.name === "ask");
    expect(tool.id).toBe(id.callId);
    // refusals: another card id, answers that do not fit, no Origin
    expect((await answer(sid, { id: "nope", answers: [] })).j.code).toBe("ask_gone");
    expect((await answer(sid, { id: id.id, answers: [{ picked: [] }, { picked: ["Redis"] }] })).j.code).toBe("bad_ask_answer");
    const bad = await answer(sid, { id: id.id, answers: [{ picked: ["MySQL"] }, { picked: ["Redis"] }] });
    expect(bad.status).toBe(400);
    expect(bad.j.code).toBe("bad_ask_answer");
    expect((await answer(sid, "x".repeat(17 * 1024))).status).toBe(413);
    expect((await c.post(`/api/sessions/${sid}/ask`, { id: id.id, decline: true }, { "content-type": "application/json" })).status).toBe(403);
    expect((await state(sid)).asks.length).toBe(1);
    // (Stage 6.1d) two answers at once: one is taken, the other finds it answered (409)
    const both = await Promise.all([1, 2].map(() => answer(sid, { id: id.id, answers: [{ picked: ["SQLite", "Postgres"], other: "MySQL later" }, { picked: ["Redis"], other: "a cache too" }] })));
    expect(both.map((x) => [x.status, x.j.code ?? x.j.ok]).sort()).toEqual([[200, true], [409, "ask_gone"]]);
    const r = await waitReply(c, sid, "tool finished");
    expect(r.text).toContain('Database: Postgres; SQLite; Other: "MySQL later"\nParts: Redis; Other: "a cache too"');
    expect(r.state.asks).toBeUndefined();
    const done = r.state.items.find((x: any) => x.type === "tool" && x.name === "ask");
    expect(done.ask.answers.map((a: any) => a.answer)).toEqual(['Postgres; SQLite; Other: "MySQL later"', 'Redis; Other: "a cache too"']);
    expect((await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === sid).asking).toBeUndefined();
    expect((await answer(sid, { id: id.id, decline: true })).j.code).toBe("ask_gone"); // answered already
  });

  test("decline, a message in the chat instead, Stop", async () => {
    const a = await newSession(c, { projectId: pid });
    const ca = await asked(a);
    expect((await answer(a, { id: ca.id, decline: true })).status).toBe(200);
    expect((await waitReply(c, a, "tool finished")).text).toContain(DECLINED);
    const b = await newSession(c, { projectId: pid });
    await asked(b);
    expect((await c.post(`/api/sessions/${b}/messages`, { text: "use whatever is simplest" })).status).toBe(202);
    const items = (await waitReply(c, b, "use whatever is simplest")).state.items;
    const t = items.find((x: any) => x.type === "tool" && x.name === "ask");
    expect(t.ask).toEqual({ declined: "chat" });
    expect(t.output).toBe(CHAT);
    const d = await newSession(c, { projectId: pid });
    await asked(d);
    expect((await c.post(`/api/sessions/${d}/abort`, {})).status).toBe(200);
    await pollState(c, d, (st) => !st.asks && !st.busy, { what: "stopped" });
    // (Stage 6.1d) the parked call's cancel ran
    await waitLog(s, `session ${d}: ask card closed (its call was stopped)`);
  });

  // (Stage 10.6k, D526) only a person's message in the chat declines a waiting card as "chat": another service's message
  // (here a webhook's, as a member's report or a background task's) queues behind the card and comes after its answer
  test("a webhook's message while a card waits: the card stays, its answer goes back, the message comes next", async () => {
    const id = await newSession(c, { projectId: pid });
    const k = await asked(id);
    expect((await c.post("/api/extensions", { id: "webhooks", on: true })).status).toBe(200);
    try {
      const made = await c.post("/api/webhooks", { name: "Deploys", session: id, kind: "generic", instructions: "deploy report" });
      expect(made.status).toBe(201);
      const r = await fetch(`${s.base}${made.j.path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "deployed" }) });
      expect(r.status).toBe(202);
      const st = await state(id);
      expect([st.asks?.length, st.asks?.[0]?.id]).toEqual([1, k.id]);
      // (Stage 10.6m) a person's card: no source, and none once a webhook's message came behind it (kept as it asked)
      expect([k.auto, st.asks?.[0]?.auto]).toEqual([undefined, undefined]);
      expect((await answer(id, { id: k.id, answers: [{ picked: ["SQLite"] }, { picked: ["Redis"] }] })).status).toBe(200);
      const done = await waitReply(c, id, "[via webhook Deploys]");
      expect(done.text).toContain("stub reply: deploy report");
      const items: any[] = done.state.items;
      const tool = items.findIndex((x) => x.type === "tool" && x.name === "ask");
      expect([String(items[tool]?.output), items[tool]?.ask?.declined]).toEqual(["Database: SQLite\nParts: Redis", undefined]);
      expect(items.findIndex((x) => x.type === "assistant" && String(x.text).includes("tool finished: Database: SQLite"))).toBeGreaterThan(tool);
      expect(items.findIndex((x) => x.type === "assistant" && String(x.text).includes("[via webhook Deploys]"))).toBeGreaterThan(tool);
    } finally { expect((await c.post("/api/extensions", { id: "webhooks", on: null })).status).toBe(200); }
  }, 30_000);

  // (Stage 10.6m, SR6 F1 / S3) a webhook's message whose words make the model ask: the card names the webhook (GET /ask,
  // the Priority row's and the home's read, and /state); behind it the queue fills (MAX_QUEUED), then a post is refused
  // 409 with the same words to the poster as before, and the owner's log says an ask card waits
  test("a turn a webhook started: its card names the webhook; posts behind it fill the queue, then 409 and the log says the card waits", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post("/api/extensions", { id: "webhooks", on: true })).status).toBe(200);
    try {
      const made = await c.post("/api/webhooks", { name: "Issues", session: id, kind: "generic", instructions: `STUB_SAY_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}\nasking from a webhook` });
      expect(made.status).toBe(201);
      const post = (n: number) => fetch(`${s.base}${made.j.path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `issue ${n}` }) });
      expect((await post(0)).status).toBe(202);
      const k = await card(id);
      expect(k.auto).toBe("webhook");
      expect((await c.get(`/api/sessions/${id}/ask`)).j.asks.map((x: any) => [x.id, x.auto])).toEqual([[k.id, "webhook"]]);
      const got: number[] = [];
      for (let n = 1; n <= 11; n++) got.push((await post(n)).status);
      expect(got).toEqual([...Array(10).fill(202), 409]);
      await waitLog(s, new RegExp(`webhook \\S+: post not sent to session ${id} \\(queue_full: an ask card waits for an answer\\)`));
      // (Stage 13.2n) and so does the hook's card in Settings > Webhooks
      expect((await c.get("/api/webhooks")).j.hooks.find((h: any) => h.id === made.j.hook.id).refused).toMatchObject({ count: 1, why: "ask" });
      expect((await state(id)).asks?.map((x: any) => x.id)).toEqual([k.id]);
    } finally {
      expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
      expect((await c.post("/api/extensions", { id: "webhooks", on: null })).status).toBe(200);
    }
  }, 30_000);

  // (Stage 6.1d) the card is read from the parked call: the hub loads it again as the call parks, wakes and ends
  test("the open session's stream: the card comes, and goes once answered or Stopped", async () => {
    const id = await newSession(c, { projectId: pid });
    const ev = await sseState(s.base, id);
    try {
      for (const end of ["answer", "stop"]) {
        expect((await c.post(`/api/sessions/${id}/messages`, { text: askText })).status).toBe(202);
        const k = (await ev.until((x) => x.asks?.[0])).asks[0];
        expect([k.id.endsWith(`:${k.callId}`), k.questions.length]).toEqual([true, 2]);
        if (end === "answer") expect((await answer(id, { id: k.id, answers: [{ picked: ["SQLite"] }, { picked: ["Redis"] }] })).status).toBe(200);
        else expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
        await ev.until((x) => !x.asks && !x.busy);
      }
    } finally { ev.close(); }
  });

  // (Stage 6.1d, D339) a parked call needs its tool to run once woken: the switch turned off ends the waiting cards now
  test("the switch turned off while a card waits: the card ends, the session goes idle", async () => {
    const id = await newSession(c, { projectId: pid });
    await asked(id);
    try {
      expect((await c.post("/api/extensions", { id: "ask", on: false })).status).toBe(200);
      const st = await pollState(c, id, (x) => !x.asks && !x.busy && x, { what: "ended" });
      const t = st.items.find((x: any) => x.type === "tool" && x.name === "ask");
      // (the woken call no longer finds its tool: pi-durable ends it so)
      expect([t.status, String(t.output)]).toEqual(["error", "<harness>\n[error] Tool ask is not available\n</harness>"]);
      await waitLog(s, `session ${id}: 1 ask card(s) declined: the ask switch went off`);
    } finally { expect((await c.post("/api/extensions", { id: "ask", on: null })).status).toBe(200); }
  });

  // Stage 6.0g (D332, fail closed): a message is a person's only by its route's mark (src/mcp/tools.ts personRequest), so
  // every way a person sends must still make a turn that may ask (an unmarked one may not: tests/mcp-tools.test.ts,
  // tests/mcp-agent.test.ts). The run they come into is a held stub answer (tests/helpers/gate.ts).
  test("a person's paths (6.0g, D332): followUp, a steer into a run, Interrupt, a queued one edited and sent again, a held one sent, a resend's fork: each turn may ask", async () => {
    const post = async (id: string, body: Record<string, unknown>) => { const r = await c.post(`/api/sessions/${id}/messages`, body); expect([body.whenBusy, r.status]).toEqual([body.whenBusy, 202]); return r.j; };
    const live = (id: string) => pollState(c, id, (st) => st.busy && st.items.some((i: any) => i.type === "assistant" && i.live), { what: "the held run" });
    const asks = async (what: string, id: string) => {
      const k = await card(id);
      expect([what, typeof k.id, k.questions.length]).toEqual([what, "string", 2]);
      expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
      await pollState(c, id, (st) => !st.busy && !st.asks, { what: `${what}: stopped` });
    };
    const busy = async (name: string) => { const id = await newSession(c, { projectId: pid }); const g = gate(HOME, name); await post(id, { text: g.hold }); await live(id); return { id, g }; };
    // a follow-up into an idle session
    const f = await newSession(c, { projectId: pid });
    await post(f, { text: askText, whenBusy: "followUp" });
    await asks("followUp", f);
    // a steer into a run: it reaches the model once the held answer ends
    const s1 = await busy("paths-steer");
    await post(s1.id, { text: askText, whenBusy: "steer" });
    s1.g.open();
    await asks("steer", s1.id);
    // Interrupt
    const i1 = await busy("paths-interrupt");
    await post(i1.id, { text: askText, whenBusy: "interrupt" });
    await asks("interrupt", i1.id);
    // a queued one taken back to the box and sent again
    const e1 = await busy("paths-edit");
    const q = await post(e1.id, { text: askText, whenBusy: "followUp" });
    const back = await c.post(`/api/sessions/${e1.id}/queue/${q.id}`, { mode: "edit" });
    expect([back.status, back.j.text]).toEqual([200, askText]);
    await post(e1.id, { text: back.j.text, whenBusy: "followUp" });
    e1.g.open();
    await asks("edited", e1.id);
    // held by a Stop, then sent
    const h1 = await busy("paths-held");
    await post(h1.id, { text: askText, whenBusy: "followUp" });
    expect((await c.post(`/api/sessions/${h1.id}/abort`, {})).j.held).toBe(1);
    await pollState(c, h1.id, (st) => !st.busy && st.held?.[0]?.from === "person", { what: "held as a person's" });
    expect((await c.post(`/api/sessions/${h1.id}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    await asks("held", h1.id);
    // a resend's fork
    const r0 = await newSession(c, { projectId: pid });
    await post(r0, { text: "hello" });
    const u = (await waitReply(c, r0, "stub reply: hello")).state.items.find((i: any) => i.type === "user");
    const fork = await c.post(`/api/sessions/${r0}/resend`, { entryId: u.entryId, text: askText, requestId: "paths-resend" });
    expect(fork.status).toBe(201);
    await asks("resend", String(fork.j.id));
  }, 60_000);

  // (Stage 6.1d) the answer is a signal kept in the call's task: the person's own words are masked before it is stored
  test("own words holding a known secret: masked in the reply and never stored as they were", async () => {
    await maskingOn(s);
    const id = await newSession(c, { projectId: pid });
    const k = await asked(id);
    expect((await answer(id, { id: k.id, answers: [{ other: `use ${SECRET} here` }, { picked: ["Redis"] }] })).status).toBe(200);
    expect((await waitReply(c, id, "tool finished")).text).toContain('Database: Other: "use [REDACTED] here"');
    const raw = ["", "-wal"].map((x) => { try { return readFileSync(join(HOME, "data", `piayn.sqlite${x}`)).toString("latin1"); } catch { return ""; } }).join("");
    expect([raw.length > 0, raw.includes(SECRET)]).toEqual([true, false]);
  });

  test("plan mode allows it", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    const k = await asked(id);
    expect((await answer(id, { id: k.id, answers: [{ other: "none" }, { picked: ["Redis"] }] })).status).toBe(200);
    expect((await waitReply(c, id, "tool finished")).text).toContain("Database: Other");
  });

  // (Stage 6.1d, D339) before, the card was gone until the call ran again, then a new card with a new time (asked again)
  test("a restart keeps the card (the same id, the same time); its answer is returned once, never asked again", async () => {
    const id = await newSession(c, { projectId: pid });
    const before = await asked(id);
    await s.stop();
    await start();
    const after = await card(id, 20_000);
    expect([after.id, after.createdAt, after.questions]).toEqual([before.id, before.createdAt, before.questions]);
    expect((await answer(id, { id: after.id, answers: [{ picked: ["Postgres"] }, { picked: ["SQLite"] }] })).status).toBe(200);
    expect((await waitReply(c, id, "tool finished", 20_000)).text).toContain("Database: Postgres\nParts: SQLite");
    await s.stop();
    await start();
    await Bun.sleep(300);
    const st = await state(id);
    expect(st.asks).toBeUndefined();
    expect(st.items.filter((x: any) => x.type === "tool" && x.name === "ask").length).toBe(1);
    expect(st.items.filter((x: any) => x.type === "assistant" && x.text.includes("Database: Postgres")).length).toBe(1);
  }, 90_000);
});
