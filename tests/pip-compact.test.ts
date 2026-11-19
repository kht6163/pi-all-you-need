// PiP's own compaction summary (Stage 3.4m, D109; src/pip-compact.ts, the beforeCompact hook of PiP's extension in
// src/pip.ts, state pipCompact in src/features/pip.ts, agent.ts compactOutcome "failed"): the pure parts (leaveOutside,
// summarySource, summaryPrompt, countOnce by task and cut, Stage 3.5q), the hook with a fake api (memo reuse, decline never throws, the threshold
// wait after a failure, abort rethrown, a failure kept per task and cleared by a later summary), and end to end with
// the stub model: a session's fenced text (PIP_CANARY) never reaches PiP's summarizer and its cost is counted; a failed
// summary is declined (no pi-durable summary), POST /compact says "failed", /state and the SSE state carry pipCompact;
// a normal session still gets pi-durable's summary and no pipCompact; a deleted PiP's failure is not the next one's. leaveOutside's linearity is in
// tests/timing.serial.test.ts. Run: bun test tests/pip-compact.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { AgentDoc, ProviderDoc } from "@earendil-works/pi-durable";
import { countOnce, createPipCompaction, LEFT_OUT, LEFT_OUT_RESULT, leaveOutside, NOTES_HEAD, RETRY_AFTER_MS, SUMMARY_MEMO, summaryPrompt, summarySource, type Made } from "../src/pip-compact.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

const OWN = new Set(["sessions", "session_read"]);
const usage = (n: number) => ({ input: n, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: n + 1, cost: { input: 0.5, output: 0.25, cacheRead: 0, cacheWrite: 0, total: 0.75 } });

describe("pure parts", () => {
  test("leaveOutside: one fence, two, an unclosed one runs to the end; text around stays", () => {
    expect(leaveOutside("a <session-output>\nsecret\n</session-output> b")).toBe(`a ${LEFT_OUT} b`);
    expect(leaveOutside("<session-output>x</session-output>-<session-output>y</session-output>")).toBe(`${LEFT_OUT}-${LEFT_OUT}`);
    expect(leaveOutside("head <session-output>\nno end here")).toBe(`head ${LEFT_OUT}`);
    // unfence (src/pip.ts fenced) turns any tag inside into ‹…: the first real closer ends the fence
    expect(leaveOutside("<session-output>\n‹/session-output> still inside\n</session-output> after")).toBe(`${LEFT_OUT} after`);
    // other tags, and a look-alike name, are not fences
    expect(leaveOutside("<session-outputs>kept</session-outputs> <div>kept</div>")).toBe("<session-outputs>kept</session-outputs> <div>kept</div>");
  });

  test("summarySource: owner messages, reports' fences left out, earlier notes whole, own results clipped, other results left out, calls clipped", () => {
    const notes = `${NOTES_HEAD}\n\n<summary>\n${"n".repeat(6000)}\n</summary>`;
    const src = summarySource([
      { role: "system", content: "system prompt is not part of it" },
      { role: "user", content: "please keep an eye on #4 OWNER_WORDS" },
      { role: "user", content: [{ type: "text", text: "[report] “T” (#4) answered:\n<session-output>\nPIP_CANARY\n</session-output>" }] },
      { role: "user", content: notes },
      { role: "assistant", content: [{ type: "thinking", text: "hidden" }, { type: "text", text: "On it. <session-output>CANARY2</session-output>" }, { type: "toolCall", name: "session_read", arguments: { session: "4", pad: "p".repeat(1000) } }] },
      { role: "toolResult", toolName: "session_read", content: [{ type: "text", text: `“T” (#4) · idle\n<session-output>\nPIP_CANARY\n</session-output>\n${"r".repeat(2000)}` }] },
      { role: "toolResult", toolName: "read", isError: true, content: "file text PIP_CANARY" },
    ], OWN);
    expect(src).not.toContain("system prompt");
    expect(src).toContain("[Message to PiP]: please keep an eye on #4 OWNER_WORDS");
    expect(src).toContain(`[Message to PiP]: [report] “T” (#4) answered:\n${LEFT_OUT}`);
    expect(src).not.toContain("PIP_CANARY");
    expect(src).not.toContain("CANARY2");
    expect(src).not.toContain("hidden");
    // earlier notes: whole (6000 > MESSAGE_CHARS)
    expect(src).toContain(`[Earlier notes]: ${NOTES_HEAD}`);
    expect(src).toContain("n".repeat(6000));
    expect(src).toContain(`[PiP]: On it. ${LEFT_OUT}`);
    const call = /\[PiP called session_read\]: (.*)/.exec(src)![1]!;
    expect(call.length).toBeLessThanOrEqual(400);
    expect(call.endsWith("…")).toBe(true);
    const own = /\[session_read returned\]: ([\s\S]*?)(?:\n\n|$)/.exec(src)![1]!;
    expect(own.startsWith(`“T” (#4) · idle\n${LEFT_OUT}`)).toBe(true);
    expect(own.length).toBeLessThanOrEqual(600);
    expect(src).toContain(`[read failed]: ${LEFT_OUT_RESULT}`);
  });

  test("(5.0u) summarySource: an owner's message about a quoted passage keeps the words, not its <piayn-context> part", () => {
    const src = summarySource([
      { role: "user", content: [{ type: "text", text: "> the build failed\n\nwhy? OWNER_ASKS" }, { type: "text", text: '<piayn-context session="12">The quoted passage … ABOUT_CANARY</piayn-context>' }] },
    ], OWN);
    expect(src).toContain("[Message to PiP]: > the build failed\n\nwhy? OWNER_ASKS");
    expect(src).not.toContain("ABOUT_CANARY");
    expect(src).not.toContain("piayn-context");
  });

  test("summaryPrompt: the headings and rules; the focus line only when given", () => {
    const p = summaryPrompt("SRC");
    expect(p.startsWith("<conversation>\nSRC\n</conversation>")).toBe(true);
    for (const h of ["## The owner's preferences", "## Open threads", "## Following and scheduled", "## Recent outcomes"]) expect(p).toContain(h);
    expect(p).toContain("[“title”](#12)");
    expect(p).not.toContain("keep this in mind");
    expect(summaryPrompt("SRC", "  ")).not.toContain("keep this in mind");
    expect(summaryPrompt("SRC", " the deploy ").endsWith("The owner asked these notes to keep this in mind: the deploy")).toBe(true);
  });

  test("countOnce: a task and cut's usage is added once; another cut of the same task counts (Stage 3.5q); a new key is defined (even __proto__); the list keeps the newest 50", () => {
    const state: { counted?: (number | string)[] } = {};
    const models: Record<string, any> = JSON.parse('{"p/m": {"input": 10, "output": 2, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 12, "cost": {"input": 1, "output": 1, "cacheRead": 0, "cacheWrite": 0, "total": 2}}}');
    const made: Made = { summary: "s", model: "p/m", usage: usage(5) };
    expect(countOnce(state, models, "7:1", made)).toBe(true);
    expect(countOnce(state, models, "7:1", made)).toBe(false);
    expect(models["p/m"]).toMatchObject({ input: 15, output: 3, totalTokens: 18, cost: { input: 1.5, output: 1.25, total: 2.75 } });
    // the same task summarizing again at a later cut is a second model call: counted too
    expect(countOnce(state, models, "7:2", made)).toBe(true);
    expect(models["p/m"]).toMatchObject({ input: 20, output: 4, totalTokens: 24, cost: { total: 3.5 } });
    expect(countOnce(state, models, "8:1", { ...made, model: "__proto__" })).toBe(true);
    expect(Object.hasOwn(models, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(models)).toBe(Object.prototype);
    for (let i = 100; i < 160; i++) countOnce(state, models, `${i}:1`, made);
    expect(state.counted!.length).toBe(50);
    expect(state.counted!.at(-1)).toBe("159:1");
  });

  test("countOnce: a bare task id kept before Stage 3.5q still counts that task once (any cut, its failure too); odd entries are dropped", () => {
    const state: { counted?: any[] } = { counted: [7, null, { x: 1 }, "6:1"] };
    const models: Record<string, any> = {};
    const made: Made = { summary: "s", model: "p/m", usage: usage(5) };
    expect(countOnce(state, models, "7:1", made)).toBe(false);
    expect(countOnce(state, models, "7:2", made)).toBe(false);
    expect(countOnce(state, models, "7:1:failed", made)).toBe(false);
    expect(countOnce(state, models, "6:1", made)).toBe(false);
    expect(models["p/m"]).toBeUndefined();
    expect(countOnce(state, models, "70:1", made)).toBe(true);
    expect(models["p/m"]).toMatchObject({ input: 5 });
    expect(state.counted).toEqual([7, "6:1", "70:1"]);
  });
});

describe("the hook (fake api)", () => {
  /** A fake HookApi: memo kept per task, a model whose answers come from `answer`. */
  function fakeApi(answer: () => any, o: { taskId?: number; conversationId?: number; model?: boolean; getModelThrows?: boolean } = {}) {
    const memos = new Map<string, any>();
    const calls: any[] = [];
    const api = {
      taskId: o.taskId ?? 1, conversationId: o.conversationId ?? 9,
      memo: async (name: string, a: any, b?: any) => {
        const k = `${o.taskId ?? 1}:${name}`;
        if (b === undefined) return memos.get(k);
        if (!memos.has(k)) memos.set(k, a);
        return memos.get(k);
      },
      snapshot: async (doc: any) => (doc === AgentDoc ? (o.model === false ? {} : { model: { provider: "p", modelId: "m" } }) : doc === ProviderDoc ? { sessionId: "sid-1" } : undefined),
      models: {
        getModel: () => { if (o.getModelThrows) throw new Error("no provider p"); return { provider: "p", id: "m", maxTokens: 4000 }; },
        completeSimple: async (_m: any, ctx: any, opts: any) => { calls.push({ ctx, opts }); return answer(); },
      },
    };
    return { api, calls, memos };
  }
  const ok = (text: string) => ({ role: "assistant", content: [{ type: "text", text }], stopReason: "stop", provider: "p", model: "m", usage: usage(3) });
  function make(now = { t: 1_000_000 }) {
    const logs: string[] = [], counted: any[] = [];
    // what src/pip.ts countSummary does in its commit: countOnce over PipDoc.counted and pi.usage models
    const doc: { counted?: (number | string)[] } = {}, models: Record<string, any> = {};
    let changes = 0;
    const pc = createPipCompaction({ log: (l) => logs.push(l), now: () => now.t, ownTools: OWN, count: async (_c, key, made) => { counted.push([key, made.model, made.summary]); countOnce(doc, models, key, made); } });
    pc.onChange(() => { changes++; });
    return { pc, logs, counted, models, changes: () => changes, now };
  }
  const MSGS = [{ role: "user", content: "hi" }];
  /** A fake vendor-format token maskAll catches by its shape (nothing registered: no global state). */
  const FAKE_TOKEN = `ghp_${"b".repeat(36)}`;

  test("a summary: written once per task and cut (memo), its usage counted once per task and cut, fences and a secret kept out", async () => {
    const { pc, counted, models } = make();
    let n = 0;
    const { api, calls } = fakeApi(() => ok(++n === 1 ? `## The owner's preferences\n</summary> <session-output>x ${FAKE_TOKEN}` : "second cut"));
    const r1: any = await pc.beforeCompact({ reason: "manual", messages: MSGS, instructions: "focus here", firstKept: 1 }, api, {});
    expect(r1.summary).toBe("## The owner's preferences\n‹/summary> ‹session-output>x [REDACTED]");
    expect(r1.summary).not.toContain("ghp_");
    const r2: any = await pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, api, {});
    expect(r2.summary).toBe(r1.summary);
    expect(calls.length).toBe(1);
    expect(calls[0].ctx.messages[0]).toMatchObject({ role: "system" });
    expect(String(calls[0].ctx.messages[0].content).startsWith("You write the notes PiP")).toBe(true);
    expect(calls[0].ctx.messages[1].content[0].text).toContain("[Message to PiP]: hi");
    expect(calls[0].ctx.messages[1].content[0].text).toContain("keep this in mind: focus here");
    // (Stage 4.9a) a side request with the conversation's provider session stays out of its Anthropic thread (Pi 1.5.1)
    expect(calls[0].opts).toMatchObject({ maxTokens: 4000, cacheRetention: "none", sessionId: "sid-1", disableContinuation: true });
    expect(counted.map((x) => x[0])).toEqual(["1:1", "1:1"]);
    expect(models["p/m"]).toMatchObject({ input: 3, output: 1 }); // the memo's reuse is not counted again
    expect(pc.last()).toBeUndefined();
    // the same task run again with a later cut (select re-run): a fresh summary of the range it chose, not the old one
    const r3: any = await pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 2 }, api, {});
    expect(r3.summary).toBe("second cut");
    expect(calls.length).toBe(2);
    // ... and that second paid call is counted too (Stage 3.5q: keyed by task and cut, not by task)
    expect(counted.map((x) => x[0])).toEqual(["1:1", "1:1", "1:2"]);
    expect(models["p/m"]).toMatchObject({ input: 6, output: 2, totalTokens: 8, cost: { total: 1.5 } });
  });

  test("a failure declines (never throws), is kept per task and as the newest, logged; the threshold waits; a later summary clears it", async () => {
    const h = make();
    const bad = fakeApi(() => ({ role: "assistant", content: [], stopReason: "error", errorMessage: "provider down", provider: "p", model: "m", usage: usage(2) }), { taskId: 5 });
    expect(await h.pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, bad.api, {})).toEqual({ decline: true });
    expect(h.pc.failure(5)).toBe("PiP's summary failed: provider down");
    expect(h.pc.failure(5)).toBe("PiP's summary failed: provider down"); // kept: outcome and state both read it
    expect(h.pc.last()).toMatchObject({ taskId: 5, error: "PiP's summary failed: provider down", conversationId: "9" });
    expect(h.counted).toEqual([["5:1:failed", "p/m", ""]]); // its cost counts (Stage 3.5q: its own key, a later success of the same cut counts too)
    expect(h.models["p/m"]).toMatchObject({ input: 2 });
    expect(h.logs.join("\n")).toContain("PiP session 9: its context was not compacted: PiP's summary failed: provider down");
    expect(h.changes()).toBe(1);
    // a threshold compaction soon after: declined without a model call; a manual one tries again
    const t = fakeApi(() => ok("notes"), { taskId: 6 });
    expect(await h.pc.beforeCompact({ reason: "threshold", messages: MSGS, firstKept: 1 }, t.api, {})).toEqual({ decline: true });
    expect(t.calls.length).toBe(0);
    // the wait is that conversation's: another PiP's (a deleted one's successor) threshold summary is written
    const other = fakeApi(() => ok("other notes"), { taskId: 7, conversationId: 10 });
    expect(await h.pc.beforeCompact({ reason: "threshold", messages: MSGS, firstKept: 1 }, other.api, {})).toEqual({ summary: "other notes" });
    expect(other.calls.length).toBe(1);
    expect(h.pc.last()).toBeUndefined(); // a written summary clears the newest failure
    expect(h.changes()).toBe(2);
    // conversation 9 fails again, and its threshold compaction waits again
    const bad2 = fakeApi(() => ({ role: "assistant", content: [], stopReason: "error", errorMessage: "provider down", provider: "p", model: "m", usage: usage(2) }), { taskId: 8 });
    expect(await h.pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, bad2.api, {})).toEqual({ decline: true });
    expect(h.changes()).toBe(3);
    expect(await h.pc.beforeCompact({ reason: "threshold", messages: MSGS, firstKept: 1 }, t.api, {})).toEqual({ decline: true });
    expect(t.calls.length).toBe(0);
    h.now.t += RETRY_AFTER_MS;
    expect(await h.pc.beforeCompact({ reason: "threshold", messages: MSGS, firstKept: 1 }, t.api, {})).toEqual({ summary: "notes" });
    expect(h.pc.last()).toBeUndefined();
    expect(h.changes()).toBe(4);
    expect(h.pc.failure(5)).toBe("PiP's summary failed: provider down");
    // a model that throws, a missing model, a lookup that throws, a reply with a tool call, a cut-off reply: all decline
    const cases: [ReturnType<typeof fakeApi>, string][] = [
      [fakeApi(() => { throw new Error("socket closed"); }, { taskId: 11 }), "PiP's summary failed: socket closed"],
      [fakeApi(() => ok("x"), { taskId: 12, model: false }), "PiP has no model to write its summary with."],
      [fakeApi(() => ok("x"), { taskId: 13, getModelThrows: true }), "PiP has no model to write its summary with."],
      [fakeApi(() => ({ ...ok("x"), content: [{ type: "toolCall", name: "sessions", arguments: {} }] }), { taskId: 14 }), "PiP's summary failed: stop"],
      [fakeApi(() => ({ ...ok("partial"), stopReason: "length" }), { taskId: 15 }), "PiP's summary failed: it ran out of room"],
    ];
    for (const [f, why] of cases) {
      expect(await h.pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, f.api, {})).toEqual({ decline: true });
      expect(h.pc.failure(f.api.taskId)).toBe(why);
    }
  });

  test("a failed summary's cost and a later success at the same task and cut are both counted (Stage 3.5q: \":failed\" is its own key)", async () => {
    const h = make();
    const bad = fakeApi(() => ({ role: "assistant", content: [], stopReason: "error", errorMessage: "provider down", provider: "p", model: "m", usage: usage(2) }), { taskId: 5 });
    expect(await h.pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, bad.api, {})).toEqual({ decline: true });
    const good = fakeApi(() => ok("notes 5"), { taskId: 5 });
    expect(await h.pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, good.api, {})).toEqual({ summary: "notes 5" });
    expect(h.counted.map((x) => x[0])).toEqual(["5:1:failed", "5:1"]);
    expect(h.models["p/m"]).toMatchObject({ input: 2 + 3, output: 2 });
  });

  test("stopped: the abort is rethrown (the compaction ends aborted, no summary); not kept as a failure", async () => {
    const h = make();
    const ac = new AbortController();
    const f = fakeApi(() => { ac.abort(); return { role: "assistant", content: [], stopReason: "aborted", provider: "p", model: "m", usage: usage(0) }; }, { taskId: 21 });
    await expect(h.pc.beforeCompact({ reason: "manual", messages: MSGS, firstKept: 1 }, f.api, { abortSignal: ac.signal })).rejects.toThrow();
    expect(h.pc.failure(21)).toBeUndefined();
    expect(h.pc.last()).toBeUndefined();
  });
});

// ---- end to end (stub model) ----
cleanEnv();
const tmp = tmpHome("piayn-pip-compact-");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: { PIAYN_PIP_GATHER_MS: "300" } });
  c = client(srv.base);
});
afterAll(async () => { await srv?.stop(); });

const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
async function until<T>(id: string, pick: (st: any) => T, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let st: any;
  for (;;) {
    st = await state(id);
    const v = pick(st);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(st).slice(-1500)}`);
    await Bun.sleep(20);
  }
}
const answers = (st: any) => (st.items ?? []).filter((x: any) => x.type === "assistant").length;
/** Sends `text` and waits until the session is idle with one more answer. */
async function say(id: string, text: string) {
  const n = answers(await state(id));
  const r = await c.post(`/api/sessions/${id}/messages`, { text });
  expect([r.status, r.j.code]).toEqual([202, undefined]);
  await until(id, (st) => !st.busy && answers(st) > n && st);
}
/** More than keepRecentTokens (20000) after what came before: two ~100 KB messages with short answers. */
async function pad(id: string) {
  await say(id, `STUB_BIG:${"lorem ipsum ".repeat(8000)}`);
  await say(id, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`);
}
/** Waits (polling, capped) until the server log has `line`: the helper reads the child's stdout in its own loop. */
async function untilLog(line: string, ms = 5000) {
  for (const end = Date.now() + ms; !srv.log().includes(line) && Date.now() < end;) await Bun.sleep(20);
  expect(srv.log()).toContain(line);
}
/** The compaction tasks the server logged as started for session `id`, in order. */
const startedTasks = (id: string) => [...srv.log().matchAll(new RegExp(`session ${id} compaction started \\(task (\\d+)\\)`, "g"))].map((m) => Number(m[1]));
/** The started tasks once `n` are logged (polling, capped). */
async function untilStarted(id: string, n: number, ms = 5000): Promise<number[]> {
  for (const end = Date.now() + ms; startedTasks(id).length < n && Date.now() < end;) await Bun.sleep(20);
  expect(startedTasks(id)).toHaveLength(n);
  return startedTasks(id);
}
const tokens = (st: any) => Number(st.usage?.input ?? 0) + Number(st.usage?.output ?? 0);
const openPip = async () => { const o = await c.post("/api/pip/open", {}); expect(o.status).toBe(200); return String(o.j.id); };
/** The SSE states of session `id` until one satisfies `pick` (named events skipped); the stream is closed after. */
async function sseState(id: string, pick: (st: any) => boolean, ms = 10_000): Promise<any> {
  const ac = new AbortController();
  const r = await fetch(`${srv.base}/api/sessions/${id}/events`, { signal: ac.signal });
  const reader = (r.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const p of parts) {
        if (/^event: /m.test(p)) continue;
        const m = /^data: (.*)$/m.exec(p);
        if (m) { const st = JSON.parse(m[1]!); if (pick(st)) return st; }
      }
    }
  } finally { ac.abort(); }
  throw new Error("no such SSE state");
}

describe("end to end (stub)", () => {
  test("PiP's summary leaves a session's fenced text out, is placed, and its cost is counted; no pipCompact", async () => {
    const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    expect(r.status).toBe(201);
    const target = String(r.j.id);
    // the title comes from the first words: the canary only in a later message (a title stands outside the fence)
    await say(target, "hello there friend");
    await say(target, "the word to keep out is PIP_CANARY");
    const pip = await openPip();
    await say(pip, `STUB_TOOL:session_read ${JSON.stringify({ session: target })}`);
    const read = (await state(pip)).items.filter((x: any) => x.type === "tool").at(-1);
    expect([read.name, read.status]).toEqual(["session_read", "done"]);
    await pad(pip);
    const before = await state(pip);
    const k = await c.post(`/api/sessions/${pip}/compact`, {});
    expect(k.status).toBe(200);
    expect(k.j).toMatchObject({ ok: true, outcome: "done" });
    const after = await until(pip, (st) => !st.compacting && st.items.some((x: any) => x.code === "compaction") && st);
    const note = after.items.find((x: any) => x.code === "compaction");
    // the session_read result and PiP's stub reply that echoed it ("tool finished: …") both held the fence
    expect(note.summary).toBe("pip notes: leftOut=2 canary=no");
    expect(after.pipCompact).toBeUndefined();
    expect(tokens(after)).toBeGreaterThan(tokens(before));
    expect(JSON.stringify(after.items)).not.toContain("stub summary:");
    // PiP answers on after its compaction
    await say(pip, "still there?");
    expect((await state(pip)).items.filter((x: any) => x.type === "assistant").at(-1).text).toBe("stub reply: still there?");
  }, 90_000);

  test("a normal session's compaction is still pi-durable's (the hook is PiP's only); its state has no pipCompact", async () => {
    const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    const id = String(r.j.id);
    await say(id, "PIP_CANARY in a normal session");
    await pad(id);
    const k = await c.post(`/api/sessions/${id}/compact`, {});
    expect(k.j).toMatchObject({ outcome: "done" });
    const st = await until(id, (s) => !s.compacting && s.items.find((x: any) => x.code === "compaction"));
    expect(st.summary).toBe("stub summary: focus=none");
    expect("pipCompact" in (await state(id))).toBe(false);
  }, 90_000);

  test("a failed summary is declined: /compact says failed, nothing is placed (no pi-durable summary), pipCompact in /state and SSE; not the next PiP's", async () => {
    // a fresh PiP (the one above holds notes already)
    const old = await openPip();
    expect((await c.post(`/api/sessions/${old}/delete`, {})).status).toBe(200);
    const pip = await openPip();
    expect(pip).not.toBe(old);
    await say(pip, "STUB_PIP_SUMMARY_FAIL in what the summary reads");
    await pad(pip);
    const k = await c.post(`/api/sessions/${pip}/compact`, { instructions: "keep it" });
    expect(k.status).toBe(200);
    expect(k.j).toMatchObject({ ok: true, outcome: "failed", error: "PiP's summary failed: stub summary model failed" });
    expect(typeof k.j.task).toBe("number"); // (Stage 3.5p: the failed answer names its task, as the state below does)
    const st = await state(pip);
    expect(st.compacting).toBe(false);
    expect(st.pipCompact).toMatchObject({ error: "PiP's summary failed: stub summary model failed" });
    expect(st.items.some((x: any) => x.code === "compaction")).toBe(false);
    expect(JSON.stringify(st.items)).not.toContain("stub summary:");
    const failedLine = `PiP session ${pip}: its context was not compacted: PiP's summary failed: stub summary model failed`;
    await untilLog(failedLine);
    // the state names the task that failed (the server logs a manual compaction's task when it starts)
    expect(st.pipCompact.taskId).toBe((await untilStarted(pip, 1))[0]!);
    expect(st.pipCompact.taskId).toBe(k.j.task);
    // the open stream's state carries it too (a hub contributor)
    const s = await sseState(pip, (x) => x.pipCompact !== undefined);
    expect(s.pipCompact).toEqual(st.pipCompact);
    // a second manual attempt is made (not the threshold wait) and fails the same way, as a newer task
    const k2 = await c.post(`/api/sessions/${pip}/compact`, {});
    expect(k2.j.outcome).toBe("failed");
    const st2 = await state(pip);
    expect(st2.pipCompact.taskId).toBe((await untilStarted(pip, 2))[1]!);
    expect(st2.pipCompact.taskId).toBeGreaterThan(st.pipCompact.taskId);
    // other sessions never get the key
    const n = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    expect("pipCompact" in (await state(String(n.j.id)))).toBe(false);
    // a deleted PiP's failure is not its successor's
    expect((await c.post(`/api/sessions/${pip}/delete`, {})).status).toBe(200);
    const next = await openPip();
    expect("pipCompact" in (await state(next))).toBe(false);
  }, 90_000);
});
