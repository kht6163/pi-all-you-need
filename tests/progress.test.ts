// Plan progress (Stage 5.2d, D274; src/progress.ts, src/agent.ts progress jobs, src/features/progress.ts): the checklist
// counter (fences, quotes, depth, marks, caps, masking before the cut, the step now) and over HTTP with the stub model's
// echo ("stub reply: <the message>"): /state's progress, the list row, a newer checklist replacing the older one, an
// answer without one keeping it, a done list cleared by the person's next message, a tool round's own text
// (STUB_SAY_TOOL, the afterTools hook), the same key writing nothing, Hide, the `sessions` event's numbers, Running
// now's pill, a fork without it, a restart keeping it. Stage 11.9r (D598, D599; the progress tool of Stage 5.2e, D275,
// replaced): the todo tool over HTTP — on by default, its plan winning over the answers' (with `nodes`), its card,
// refusals changing nothing, set [] going back to them, plan mode allowing it and its words, scripts calling it (code mode
// on; only and its prompt cost: tests/prompt-budget.test.ts); what a call does: tests/todo.test.ts. Run: bun test tests/progress.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { scannedProgress } from "../src/agent.ts";
import { PLAN_APPROVED_TOOL, PLANNING, PLANNING_TODO } from "../src/plan.ts";
import { checklistOf, nowStep, parseChecklist, progressState, PROGRESS_SCAN, STEP_CHARS, STEPS_KEPT } from "../src/progress.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, runTools, sseEvents, stateOf, waitReply, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-progress-");
const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

describe("parseChecklist", () => {
  test("open, done (x or X) and blocked (~) items; other marks and lone items are no checklist", () => {
    const c = parseChecklist("Plan:\n- [x] read the code\n- [ ] fix the bug\n* [X] write a test\n+ [~] ask for keys\n- [-] not an item\n")!;
    expect(c.steps).toEqual([
      { text: "read the code", state: "done" }, { text: "fix the bug", state: "open" },
      { text: "write a test", state: "done" }, { text: "ask for keys", state: "blocked" },
    ]);
    expect([c.total, c.done, c.blocked]).toEqual([4, 2, 1]);
    expect(parseChecklist("only one:\n- [ ] alone")).toBeUndefined();
    expect(parseChecklist("no items at all")).toBeUndefined();
    expect(parseChecklist(undefined)).toBeUndefined();
  });

  test("numbered items (1. and 1)), and only the shallowest depth of the message", () => {
    const c = parseChecklist("1. [x] one\n   - [ ] nested, not counted\n2) [ ] two\n\t- [x] a tab is four, nested too\n")!;
    expect(c.steps.map((s) => s.text)).toEqual(["one", "two"]);
    // a numbered list without checkboxes holds a checklist below it: those count
    const d = parseChecklist("1. Setup\n   - [x] install\n   - [ ] configure\n2. Ship\n   - [ ] deploy\n")!;
    expect([d.total, d.done, d.steps.map((s) => s.text)]).toEqual([3, 1, ["install", "configure", "deploy"]]);
    // two lists in one message count together
    expect(parseChecklist("Done:\n- [x] a\n- [x] b\n\nLeft:\n- [ ] c\n")!.total).toBe(3);
    // a plain numbered plan (the old PLANNING) is no checklist
    expect(parseChecklist("1. read\n2. fix\n3. test\n")).toBeUndefined();
  });

  test("fenced code (``` and ~~~, a longer closing fence) and quoted lines are skipped", () => {
    const fenced = "```md\n- [ ] in a fence\n- [x] in a fence\n```\n~~~~\n- [ ] tilde\n~~~\n- [ ] still inside (the closing fence is shorter)\n~~~~~\n- [x] after\n- [ ] after too\n";
    expect(parseChecklist(fenced)!.steps.map((s) => s.text)).toEqual(["after", "after too"]);
    expect(parseChecklist("> - [ ] quoted\n> - [x] quoted\n- [ ] mine\n")).toBeUndefined();
    // a backtick "fence" whose info holds a backtick is inline code, not a fence
    expect(parseChecklist("```a`b\n- [ ] one\n- [x] two\n")!.total).toBe(2);
  });

  test("caps: every item counted, the first STEPS_KEPT names kept; names masked, then cut", () => {
    maskingOn();
    const many = Array.from({ length: 60 }, (_, i) => `- [${i < 10 ? "x" : " "}] step ${i + 1}`).join("\n");
    const c = parseChecklist(many)!;
    expect([c.total, c.done, c.steps.length]).toEqual([60, 10, STEPS_KEPT]);
    const masked = parseChecklist(`- [ ] use ${SECRET} here\n- [ ] ${"x".repeat(STEP_CHARS - 10)} ${SECRET}\n`)!;
    expect(masked.steps[0]!.text).toBe("use [REDACTED] here");
    expect(masked.steps[1]!.text.length).toBeLessThanOrEqual(STEP_CHARS);
    expect(masked.steps[1]!.text).toBe(`${"x".repeat(STEP_CHARS - 10)} …`); // (Stage 5.6s, maskClip: was "… [REDACTE…")
    expect(masked.steps.map((s) => s.text).join(" ")).not.toContain("ghp_");
  });

  test("the step now: the first open one, else the first blocked one; the key follows states and names", () => {
    expect(nowStep(checklistOf([{ text: "a", state: "done" }, { text: "b", state: "blocked" }, { text: "c", state: "open" }]).steps)).toEqual({ text: "c" });
    expect(nowStep(checklistOf([{ text: "a", state: "done" }, { text: "b", state: "blocked" }]).steps)).toEqual({ text: "b", blocked: true });
    expect(nowStep(checklistOf([{ text: "a", state: "done" }, { text: "b", state: "done" }]).steps)).toBeUndefined();
    const a = parseChecklist("- [ ] a\n- [ ] b")!, b = parseChecklist("- [x] a\n- [ ] b")!, again = parseChecklist("* [ ] a\n* [ ] b")!;
    expect([a.key === b.key, a.key === again.key]).toEqual([false, true]);
    expect(progressState({ ...b, at: 1, source: "answer" })).toEqual({ progress: { done: 1, total: 2, now: "b", source: "answer", steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }] } });
    expect(progressState(undefined)).toEqual({});
  });
});

describe("a session from before Stage 5.2d (no stored list)", () => {
  test("scannedProgress: the newest agent message with a checklist among the newest PROGRESS_SCAN entries, read again only when a newer entry came", async () => {
    let reads = 0;
    const assistant = (id: number, text: string) => ({ id, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text }], timestamp: id }] });
    let all: any[] = [assistant(3, "no list"), { id: 2, kind: "pi.user", model: [{ role: "user", content: "- [ ] a\n- [ ] b" }] }, assistant(1, "- [x] a\n- [ ] b")];
    const conv = { id: 777001, entries: async (_q: unknown, n: number, cursor?: number) => { reads++; const from = cursor ?? 0; return { items: all.slice(from, from + n), next: from + n < all.length ? from + n : undefined }; } };
    expect(await scannedProgress(conv)).toMatchObject({ done: 1, total: 2, entry: 1 });
    const before = reads;
    expect((await scannedProgress(conv))?.total).toBe(2);
    expect(reads).toBe(before + 1); // (only the newest page, to see nothing new came)
    // too far back: none
    all = [...Array.from({ length: PROGRESS_SCAN }, (_, i) => assistant(1000 - i, "plain")), assistant(1, "- [x] a\n- [ ] b")];
    expect(await scannedProgress(conv)).toBeUndefined();
  });
});

/** (Stage 11.7r) The todo tool's server (its own home: the switch it turns off), started once, at the latest by its
 * describe: the over-HTTP describe's beforeAll starts it beside its own. */
let toolServer: Promise<Srv> | undefined;
const startToolServer = () => (toolServer ??= startServer({ home: join(tmp, "tool"), seedProject: true }));

describe("over HTTP (the stub's echo)", () => {
  const HOME = join(tmp, "home");
  let s: Srv, c: Client, pid = "";
  const state = (id: string) => stateOf(c, id);
  const row = async (id: string) => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id);
  const say = async (id: string, text: string, want = "stub reply") => { expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202); return waitReply(c, id, want); };
  /** Polls until session `id`'s state's progress matches `want` (the job is detached from the run). */
  const progressIs = async (id: string, want: (p: any) => boolean, ms = 10_000) => {
    let st: any;
    await poll("the progress", async () => { st = await state(id); return !st.busy && want(st.progress); }, { ms, last: () => `${JSON.stringify(st?.progress)} ${s.log().split("\n").filter((l) => /progress/.test(l)).join(" / ")}` });
    return st.progress;
  };
  const logged = (line: string, ms = 10_000) => waitLog(s, line, ms);
  const count = (line: string) => s.log().split(line).length - 1;
  const start = async () => { s = await startServer({ home: HOME, seedProject: true }); c = client(s.base); };
  beforeAll(async () => {
    await Promise.all([start(), startToolServer()]);
    pid = (await c.get("/api/projects")).j.projects[0].id;
  }, 30_000);
  afterAll(() => s?.stop());

  test("an answer's checklist: /state, the list row, a newer one replacing it, one without a checklist keeping it", async () => {
    const id = await newSession(c, { projectId: pid });
    await say(id, "Plan:\n- [x] a\n- [ ] b\n- [~] c");
    expect(await progressIs(id, (p) => p?.total === 3)).toEqual({ done: 1, total: 3, blocked: 1, now: "b", source: "answer", steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }, { text: "c", state: "blocked" }] });
    expect((await row(id)).progress).toEqual({ done: 1, total: 3, blocked: 1, now: "b" }); // (Stage 10.0e: the step now, the sidebar row's)
    await say(id, "no list this time");
    expect((await state(id)).progress?.total).toBe(3);
    await say(id, "Now:\n- [x] a\n- [x] b\n- [ ] d\n- [ ] e");
    expect(await progressIs(id, (p) => p?.total === 4)).toMatchObject({ done: 2, now: "d" });
    expect((await row(id)).progress).toEqual({ done: 2, total: 4, now: "d" });
  }, 30_000);

  test("every step done: shown until the person's next message, which clears it", async () => {
    const id = await newSession(c, { projectId: pid });
    await say(id, "All:\n- [x] a\n- [x] b");
    expect(await progressIs(id, (p) => p?.done === 2)).toMatchObject({ done: 2, total: 2 });
    expect((await state(id)).progress.now).toBeUndefined();
    await say(id, "thanks");
    await progressIs(id, (p) => p === undefined);
    expect((await row(id)).progress).toBeUndefined();
  }, 30_000);

  test("a tool round's own words count (afterTools); the same list again writes nothing", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_SAY_TOOL:bash {"command":"echo hi","timeout":30}\nWorking:\n- [x] look\n- [ ] change` })).status).toBe(202);
    await waitReply(c, id, "tool finished");
    expect(await progressIs(id, (p) => p?.total === 2)).toMatchObject({ done: 1, now: "change" });
    await logged(`session ${id} progress 1/2`);
    await say(id, "Again:\n- [x] look\n- [ ] change");
    await say(id, "and once more");
    expect(count(`session ${id} progress `)).toBe(1);
  }, 30_000);

  test("Hide clears the lists (bad bodies refused); the `sessions` event carries the numbers", async () => {
    const id = await newSession(c, { projectId: pid });
    const ac = new AbortController();
    const events: any[] = [];
    await sseEvents(`${s.base}/api/sessions/events`, { signal: ac.signal, each: (e) => { if (e.event === "sessions") events.push(JSON.parse(e.data)); } });
    try {
      await say(id, "Steps:\n- [x] a\n- [ ] b\n- [ ] c");
      await progressIs(id, (p) => p?.total === 3);
      const until = Date.now() + 10_000;
      while (!events.some((e) => JSON.stringify(e.progress?.[id]) === '[1,3,0,"b"]')) { if (Date.now() > until) throw new Error(JSON.stringify(events).slice(-500)); await Bun.sleep(20); }
      for (const bad of [{}, { clear: false }, [], 5]) expect((await c.post(`/api/sessions/${id}/progress`, bad)).j.code).toBe("bad_progress");
      expect((await c.post(`/api/sessions/${id}/progress`, { clear: true })).status).toBe(200);
      expect((await state(id)).progress).toBeUndefined();
      expect((await row(id)).progress).toBeUndefined();
      while (!events.some((e) => e.progress?.[id] === 0)) { if (Date.now() > until) throw new Error(JSON.stringify(events).slice(-500)); await Bun.sleep(20); }
      expect((await c.post("/api/sessions/999999/progress", { clear: true })).status).toBe(404);
    } finally { ac.abort(); }
  }, 30_000);

  test("Running now shows a busy session's progress; a fork starts without it; a restart keeps it", async () => {
    const id = await newSession(c, { projectId: pid });
    await say(id, "Plan:\n- [x] a\n- [ ] b");
    await progressIs(id, (p) => p?.total === 2);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_BASH:sleep 2" })).status).toBe(202);
    const until = Date.now() + 10_000;
    let shown: any;
    while (!(shown = (await c.get("/api/running")).j.sessions.find((x: any) => x.id === id && x.checklist))) { if (Date.now() > until) throw new Error("not on the board"); await Bun.sleep(50); }
    expect(shown.checklist).toEqual({ done: 1, total: 2, now: "b" });
    await waitReply(c, id, "tool finished", 20_000);
    const answer = [...(await state(id)).items].reverse().find((x: any) => x.type === "assistant" && String(x.text).includes("- [x] a"));
    const fork = await c.post(`/api/sessions/${id}/fork`, { entryId: answer.entryId });
    expect(fork.status).toBe(201);
    expect((await state(String(fork.j.id))).progress).toBeUndefined();
    await s.stop();
    await start();
    expect((await state(id)).progress).toMatchObject({ done: 1, total: 2 });
    expect((await row(id)).progress).toEqual({ done: 1, total: 2, now: "b" });
  }, 60_000);
});

describe("the todo tool over HTTP (Stage 11.9r; the progress tool's, Stage 5.2e, before)", () => {
  let s: Srv, c: Client;
  const state = (id: string) => stateOf(c, id);
  const call = async (id: string, args: unknown) => (await runTools(c, id, `STUB_TOOL:todo ${JSON.stringify(args)}`))[0];
  const progressIs = async (id: string, want: (p: any) => boolean, ms = 10_000) => (await pollState(c, id, (st) => !st.busy && want(st.progress) && st, { ms, what: "the progress" })).progress;
  beforeAll(async () => { s = await startToolServer(); c = client(s.base); }, 30_000);
  afterAll(() => s?.stop());

  test("on by default: its plan wins over the answers', its card, refusals, set [] back to the answers'; plan mode; scripts call it; off: not offered", async () => {
    const id = await newSession(c);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "Answer:\n- [x] x\n- [x] y\n- [ ] z" })).status).toBe(202);
    await waitReply(c, id, "stub reply: Answer:");
    await progressIs(id, (p) => p?.source === "answer" && p.total === 3);
    const plan = [{ id: "read", title: "read the code", state: "done" }, { id: "fix", title: "fix it", after: ["read"] }, { id: "test", title: "run the tests", after: ["fix"], by: { subagent: "tester" } }];
    const t = await call(id, { set: plan });
    expect([t.status, String(t.output), t.progress]).toEqual(["done", 'Plan 1/3 (1 with others). Next for you: fix "fix it".', { done: 1, total: 3, now: "fix it" }]);
    const p = await progressIs(id, (x) => x?.source === "todo");
    expect(p).toMatchObject({ done: 1, total: 3, now: "fix it", steps: [{ text: "read the code", state: "done" }, { text: "fix it", state: "open" }, { text: "run the tests", state: "open" }] });
    expect(p.nodes).toEqual([{ id: "read", title: "read the code", state: "done", doneAt: expect.any(Number) }, { id: "fix", title: "fix it", state: "open", after: ["read"] }, { id: "test", title: "run the tests", state: "open", after: ["fix"], by: { subagent: "tester" }, since: expect.any(Number) }]);
    expect((await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id).progress).toEqual({ done: 1, total: 3, now: "fix it" });
    // a refused call changes nothing
    const bad = await call(id, { done: ["nine"] });
    expect([bad.status, String(bad.output)]).toEqual(["error", 'Plan not changed: done: "nine" is not a node of the plan (its nodes: read, fix, test; {} shows the plan).']);
    expect((await state(id)).progress).toMatchObject({ source: "todo", done: 1 });
    // mine done: the node now is the one handed off, with its owner's name (the list row's \"what it does\")
    expect(String((await call(id, { done: ["fix"] })).output)).toBe("Plan 2/3 (1 with others). None of yours is ready.");
    expect((await progressIs(id, (x) => x?.done === 2)).now).toBe("run the tests · tester");
    // (Stage 12.2b, D622) a decision: taken by the tool's schema, the same short answer, not in the session state
    const decided = await call(id, { decision: { fix: "kept the old API" } });
    expect([decided.status, String(decided.output)]).toEqual(["done", "Plan 2/3 (1 with others). None of yours is ready."]);
    expect(JSON.stringify((await state(id)).progress)).not.toContain("kept the old API");
    // {} lists it
    expect(String((await call(id, {})).output)).toBe('Plan 2/3:\n- read [done] "read the code"\n- fix [done] "fix it" after read\n- test [open] "run the tests" by subagent tester after fix');
    // a newer answer's checklist does not replace the plan
    const lines = () => s.log().split(`session ${id} progress `).length - 1, before = lines();
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "Other:\n- [ ] p\n- [ ] q" })).status).toBe(202);
    await waitReply(c, id, "stub reply: Other:");
    for (const until = Date.now() + 10_000; lines() === before; await Bun.sleep(20)) if (Date.now() > until) throw new Error("the answer's list was not stored");
    expect((await state(id)).progress).toMatchObject({ source: "todo", total: 3 });
    const cleared = await call(id, { set: [] });
    expect([String(cleared.output), cleared.progress]).toEqual(["Plan cleared.", { cleared: true }]);
    expect(await progressIs(id, (x) => x?.source === "answer")).toMatchObject({ total: 2, done: 0, now: "p" });
    // plan mode: allowed, and its section asks for the plan with the tool; the approval to keep it current
    expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    const inPlan = await call(id, { set: [{ id: "look", title: "look" }, { id: "propose", title: "propose", after: ["look"] }] });
    expect([inPlan.status, String(inPlan.output)]).toEqual(["done", 'Plan 0/2. Next for you: look "look".']);
    expect(PLANNING_TODO).not.toBe(PLANNING);
    expect((await c.post(`/api/sessions/${id}/plan`, { approve: true })).status).toBe(202);
    await waitReply(c, id, "stub reply: The plan is approved");
    expect([...(await state(id)).items].reverse().find((i: any) => i.type === "user")?.text).toBe(PLAN_APPROVED_TOOL);
    expect(PLAN_APPROVED_TOOL).toContain("todo tool");
    // a script calls it (code mode on, the default)
    const sc = (await runTools(c, id, 'STUB_CODE:return await tools.todo({ set: [{ id: "one", title: "one" }, { id: "two", title: "two", state: "done" }] })'))[0];
    expect([sc.name, sc.status, String(sc.output)]).toEqual(["codemode", "done", expect.stringContaining('Plan 1/2. Next for you: one "one".')]);
    expect(await progressIs(id, (x) => x?.total === 2 && x.done === 1 && x.source === "todo")).toMatchObject({ now: "one" });
    // off: not offered (the plan stays shown)
    expect((await c.post("/api/extensions", { id: "todo", on: false })).status).toBe(200);
    try {
      expect(String((await call(id, { set: [] })).output)).toContain("Tool todo is not available");
      expect((await state(id)).progress).toMatchObject({ source: "todo", total: 2 });
    } finally {
      expect((await c.post("/api/extensions", { id: "todo", on: null })).status).toBe(200);
    }
  }, 60_000);
});
