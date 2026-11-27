// The Ask card (Stage 4.1d, D192; src/ask.ts, src/features/ask.ts): the questions checked and flattened, the answers
// checked against the card, the reply lines, the board of waiting cards, the tool's refusals (a turn no person started,
// a subagent / team member, PiP) and its memo (an answer given is returned again, never asked twice); over HTTP: the
// card in /state and the list row's `asking`, an answer / a decline / a message in the chat / Stop, the route's
// refusals, plan mode, and a restart that shows the same card again and returns its answer once.
// Run: bun test tests/ask.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { AskBoard, askCall, ASK_MEMO, checkAnswers, CHAT, createAskTool, DECLINED, LINKED, normalizeQuestions, NOT_A_SESSION, replyOf, UNATTENDED, type AskCard } from "../src/ask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, stateOf, stubTools, waitReply } from "./helpers/http.ts";
import { appSource, fnBody, hooks, loadLib, publicSource } from "./helpers/source.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-ask-");
const options = [{ label: "Postgres", description: "One server" }, { label: "SQLite", description: "A file" }];
const QUESTIONS = [
  { header: "Database", question: "Which database?", options },
  { header: "Parts", question: "Which parts?", options: [...options, { label: "Redis" }], multiSelect: true },
];

describe("questions, answers and replies", () => {
  test("the questions are flattened to one line each and checked again", () => {
    const q = normalizeQuestions([{ header: " Data\nbase ", question: "Which\n\tdatabase?", options: [{ label: "A\u0000" }, { label: "B", description: "  " }] }]);
    expect(q).toEqual([{ header: "Data base", question: "Which database?", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }]);
    expect(normalizeQuestions([])).toContain("1 to 4");
    expect(normalizeQuestions([{ header: "A very long header", question: "Q?", options }])).toContain("header");
    expect(normalizeQuestions([{ header: "H", question: "Q?", options: [options[0]] }])).toContain("2 to 4");
    expect(normalizeQuestions([{ header: "H", question: "Q?", options: [options[0], options[0]] }])).toContain("same label");
  });
  test("an answer takes the card's labels and / or the person's own words, one line", () => {
    const card = { questions: normalizeQuestions(QUESTIONS) as any };
    expect(checkAnswers(card, [{ picked: ["SQLite"] }, { picked: ["Redis", "Postgres"], other: "and\nmore" }])).toEqual({ answers: [{ picked: ["SQLite"] }, { picked: ["Postgres", "Redis"], other: "and more" }] });
    expect(checkAnswers(card, [{ other: "MySQL" }, { other: "none" }])).toEqual({ answers: [{ picked: [], other: "MySQL" }, { picked: [], other: "none" }] });
    const err = (raw: unknown) => (checkAnswers(card, raw) as any).error as string;
    expect(err([{ picked: ["SQLite"] }])).toContain("list of 2");
    expect(err([{ picked: ["MySQL"] }, { picked: ["Redis"] }])).toContain("answer 1");
    expect(err([{ picked: ["SQLite", "Postgres"] }, { picked: ["Redis"] }])).toContain("one answer");
    expect(err([{ picked: ["SQLite"], other: "x" }, { picked: ["Redis"] }])).toContain("not both");
    expect(err([{ picked: ["SQLite"] }, { picked: ["Redis", "Redis"] }])).toContain("answer 2");
    expect(err([{ picked: ["SQLite"] }, {}])).toContain("pick an answer");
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
  test("the board: the same id waits on one card; settle, settle a session, abort", async () => {
    const b = new AskBoard(), changed: string[] = [];
    b.onChange((s) => changed.push(s));
    const card = (id: string, sessionId = "1"): AskCard => ({ id, sessionId, callId: id, questions: [], createdAt: 1 });
    const one = b.wait(card("t:1")), again = b.wait(card("t:1"));
    expect(b.list("1").map((c) => c.id)).toEqual(["t:1"]);
    expect(b.settle("2", "t:1", { kind: "declined" })).toBe(false); // another session's id
    expect(b.settle("1", "t:1", { kind: "declined" })).toBe(true);
    expect(await one).toEqual({ kind: "declined" });
    expect(await again).toEqual({ kind: "declined" });
    const ac = new AbortController(), gone = b.wait(card("t:2"), ac.signal);
    const c3 = b.wait(card("t:3"));
    expect(b.sessions()).toEqual(["1"]);
    ac.abort(new Error("stopped"));
    await expect(gone).rejects.toThrow("stopped");
    expect(b.list("1").map((c) => c.id)).toEqual(["t:3"]);
    expect(b.settleSession("1", { kind: "chat" })).toBe(1);
    expect(await c3).toEqual({ kind: "chat" });
    expect(b.sessions()).toEqual([]);
    expect(changed.length).toBe(6); // t:1 in and out, t:2 and t:3 in, t:2 aborted, t:3 out
  });
});

describe("the tool's refusals and memo (no server)", () => {
  const board = new AskBoard();
  const fakeApi = (meta: any, memo = new Map<string, unknown>()) => ({
    taskId: 7, callId: "call-1", conversationId: 5, meta,
    memo: async (name: string, ...rest: any[]) => { if (rest.length > 1) { memo.set(name, rest[0]); return rest[0]; } return memo.get(name); },
  });
  const tool: any = createAskTool({ board, meta: async (api: any) => api.meta });
  const run = (api: any) => tool.execute({ questions: QUESTIONS }, api, {});
  const live = { createdAt: 1 };
  test("a turn no person started, a subagent or team member, PiP: refused at once, no card", async () => {
    expect((await run(fakeApi({ ...live, mcpGate: { source: "schedule", at: 1 } }))).output[0].text).toBe(UNATTENDED("schedule"));
    expect((await run(fakeApi({ ...live, parent: { sessionId: "3", kind: "subagent" } }))).output[0].text).toBe(LINKED);
    expect((await run(fakeApi({ ...live, pip: true }))).output[0].text).toBe(NOT_A_SESSION);
    expect((await run(fakeApi(undefined))).output[0].text).toBe(NOT_A_SESSION);
    expect(board.sessions()).toEqual([]);
  });
  test("an answer is kept in the memo before it is returned; a rerun returns it without a card", async () => {
    const memo = new Map<string, unknown>();
    const p = run(fakeApi(live, memo));
    for (let i = 0; i < 100 && !board.list("5").length; i++) await Bun.sleep(5);
    const [card] = board.list("5");
    expect(card?.id).toBe("7:call-1");
    board.settle("5", card!.id, { kind: "answered", answers: [{ picked: ["SQLite"] }, { picked: [], other: "all" }] });
    const r = await p;
    expect(r.output[0].text).toBe('Database: SQLite\nParts: Other: "all"');
    expect((memo.get(ASK_MEMO) as any).text).toBe(r.output[0].text);
    const again = await run(fakeApi(live, memo));
    expect(again.output[0].text).toBe(r.output[0].text);
    expect(again.details).toEqual(r.details);
    expect(board.sessions()).toEqual([]);
  });
});

describe("the card's UI (lib.d/ask.js, app.d/ask.js)", () => {
  const L = loadLib(), card = { id: "t:1", questions: QUESTIONS.map((q) => ({ ...q, multiSelect: q.multiSelect === true })) };
  test("picks, own words, ready and the answers POST /ask takes", () => {
    let d = L.askDraft(card);
    expect(L.askReady(card, d)).toBe(false);
    d = L.askPick(card, d, 0, "Postgres");
    d = L.askPick(card, d, 0, "SQLite"); // a single choice: the second pick replaces the first
    d = L.askOther(card, d, 1, "  and\nmore ");
    expect(L.askReady(card, d)).toBe(true);
    d = L.askPick(card, d, 1, "Redis");
    d = L.askPick(card, d, 1, "Postgres");
    expect(L.askAnswers(card, d)).toEqual([{ picked: ["SQLite"] }, { picked: ["Postgres", "Redis"], other: "and more" }]);
    expect(L.askPick(card, d, 0, "SQLite").picked[0]).toEqual([]); // a second tap takes it back
    expect(L.askOther(card, d, 0, "MySQL").picked[0]).toEqual([]); // own words drop a single choice's pick
    expect(L.askOther(card, d, 1, "x").picked[1]).toEqual(["Redis", "Postgres"]); // not a multiple one's
    expect(L.askOther(card, d, 0, "y".repeat(900)).other[0].length).toBe(L.ASK_OTHER_MAX);
    expect(L.askSummary(card)).toBe("Which database? · Which parts?");
  });
  test("hooks at the allocated numbers; model text only as text", () => {
    const app = appSource(), frag = publicSource("app.d/ask.js");
    const at = (hook: string, f: (fn: string) => boolean) => hooks(app, hook).find((h) => f(h.fn))?.order;
    expect(at("state", (f) => f === "askState")).toBe(187);
    expect(at("sessionOpen", (f) => f.includes("askPaint()"))).toBe(187);
    expect(at("sessionClose", (f) => f.includes("askPaint()"))).toBe(177);
    expect(at("sessionForget", (f) => f.includes("askDrafts"))).toBe(67);
    expect(at("relocalize", (f) => f.includes("askPaint(true)"))).toBe(257);
    expect(at("toolCard", (f) => f === "askCallCard")).toBe(47);
    expect(frag).not.toContain("innerHTML");
    expect(frag).not.toContain("fillMarkdown");
    expect(frag).not.toContain(".style.");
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
    const bad = [
      { ...ok, callId: "2" }, // another call
      { ...ok, picked: [["SQLite"]], other: [""] }, // another number of questions
      { ...ok, picked: [["MySQL"], []] }, // a label the card does not offer
      { ...ok, picked: [["SQLite", "Postgres"], []] }, // two picks of a single choice
      { ...ok, other: ["mine", ""] }, // a single choice's pick and own words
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
  test("the page keeps, restores and forgets (a send, the session gone); only the server's state prunes (not the device cache)", () => {
    const app = appSource();
    expect(fnBody(app, "askState")).toContain("askStorePrune(store(), current, state.items, Date.now())");
    // askStorePrune is called from askState alone, which runs on the state hook: render(state, cached) returns before
    // emitting it, so a page drawn from the device cache never forgets an answer (after pi-pocket f8b1fd22)
    expect(app.split("askStorePrune(").length - 1).toBe(1);
    expect(fnBody(app, "render")).toMatch(/if \(cached\) return;\n\s*\/\/[^\n]*\n\s*App\.emit\("state", state\);/);
    expect(fnBody(app, "askCardNode")).toContain("askKept(card, askStoreRead(store(), sid)[card.id]) || askDraft(card)");
    expect(fnBody(app, "askSend")).toMatch(/askSent\.add\(key\);\n\s*askStoreDrop\(store\(\), sid, card\.id\);/);
    expect(hooks(app, "sessionForget").find((h) => h.fn.includes("askDrafts"))?.fn).toContain("askStoreDrop(store(), id)");
  });
});

describe("the Ask card over HTTP", () => {
  const HOME = join(tmp, "home");
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const askText = `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`;
  const state = (id: string) => stateOf(c, id);
  const card = (id: string, ms = 10_000) => pollState(c, id, (st) => st.asks?.[0], { ms, what: "the card" });
  const asked = async (id: string) => { expect((await c.post(`/api/sessions/${id}/messages`, { text: askText })).status).toBe(202); return card(id); };
  const answer = (id: string, body: unknown) => c.post(`/api/sessions/${id}/ask`, body);
  const start = async () => { s = await startServer({ home: HOME, seedProject: true }); c = client(s.base); };
  beforeAll(async () => {
    await start();
    pid = (await c.get("/api/projects")).j.projects[0].id;
  });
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
    const id = await asked(await newSession(c, { projectId: pid }));
    expect(id.questions.map((q: any) => q.header)).toEqual(["Database", "Parts"]);
    expect(id.questions[1]).toMatchObject({ multiSelect: true, options: [{ label: "Postgres", description: "One server" }, { label: "SQLite" }, { label: "Redis" }] });
    const sid = String((await c.get("/api/sessions")).j.sessions.find((r: any) => r.asking)?.id);
    const st = await state(sid);
    expect(st.busy).toBe(true);
    const tool = st.items.find((x: any) => x.type === "tool" && x.name === "ask");
    expect(tool.id).toBe(id.callId);
    // refusals: another card id, answers that do not fit, no Origin
    expect((await answer(sid, { id: "nope", answers: [] })).j.code).toBe("ask_gone");
    const bad = await answer(sid, { id: id.id, answers: [{ picked: ["MySQL"] }, { picked: ["Redis"] }] });
    expect(bad.status).toBe(400);
    expect(bad.j.code).toBe("bad_ask_answer");
    expect((await answer(sid, "x".repeat(17 * 1024))).status).toBe(413);
    expect((await c.post(`/api/sessions/${sid}/ask`, { id: id.id, decline: true }, { "content-type": "application/json" })).status).toBe(403);
    expect((await state(sid)).asks.length).toBe(1);
    expect((await answer(sid, { id: id.id, answers: [{ picked: ["SQLite"] }, { picked: ["Redis", "Postgres"], other: "a cache too" }] })).j).toEqual({ ok: true });
    const r = await waitReply(c, sid, "tool finished");
    expect(r.text).toContain('Database: SQLite\nParts: Postgres; Redis; Other: "a cache too"');
    expect(r.state.asks).toBeUndefined();
    const done = r.state.items.find((x: any) => x.type === "tool" && x.name === "ask");
    expect(done.ask.answers.map((a: any) => a.answer)).toEqual(["SQLite", 'Postgres; Redis; Other: "a cache too"']);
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
    for (let i = 0; i < 200 && ((await state(d)).asks || (await state(d)).busy); i++) await Bun.sleep(20);
    expect((await state(d)).asks).toBeUndefined();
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

  test("plan mode allows it", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    const k = await asked(id);
    expect((await answer(id, { id: k.id, answers: [{ other: "none" }, { picked: ["Redis"] }] })).status).toBe(200);
    expect((await waitReply(c, id, "tool finished")).text).toContain("Database: Other");
  });

  test("a restart shows the same card again; its answer is returned once, never asked again", async () => {
    const id = await newSession(c, { projectId: pid });
    const before = await asked(id);
    await s.stop();
    await start();
    const after = await card(id, 20_000);
    expect(after.id).toBe(before.id);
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
