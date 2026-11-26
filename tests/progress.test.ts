// Plan progress (Stage 5.2d, D274; src/progress.ts, src/agent.ts progress jobs, src/features/progress.ts): the checklist
// counter (fences, quotes, depth, marks, caps, masking before the cut, the step now) and over HTTP with the stub model's
// echo ("stub reply: <the message>"): /state's progress, the list row, a newer checklist replacing the older one, an
// answer without one keeping it, a done list cleared by the person's next message, a tool round's own text
// (STUB_SAY_TOOL, the afterTools hook), the same key writing nothing, Hide, the `sessions` event's numbers, Running
// now's pill, a fork without it, a restart keeping it. Stage 5.2e (D275): the progress tool (what a call does, refusals
// that change nothing, its card), off by default, its list winning over the answers', set [] going back to them, plan
// mode and read-only sessions allowing it, scripts calling it (code mode on and only), the approval's words while it is
// on, and what it adds to the prompt in the three code modes (at most TOOL_PROMPT_MAX). Run: bun test tests/progress.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scannedProgress } from "../src/agent.ts";
import { blockedInPlanMode, blockedReadOnly, PLAN_APPROVED, PLAN_APPROVED_TOOL } from "../src/plan.ts";
import { applyProgressCall, checklistOf, nowStep, parseChecklist, progressCall, progressReply, progressState, PROGRESS_SCAN, STEP_CHARS, STEPS_KEPT, TOOL_STEPS } from "../src/progress.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, runTools, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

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
    const many = Array.from({ length: 60 }, (_, i) => `- [${i < 10 ? "x" : " "}] step ${i + 1}`).join("\n");
    const c = parseChecklist(many)!;
    expect([c.total, c.done, c.steps.length]).toEqual([60, 10, STEPS_KEPT]);
    const masked = parseChecklist(`- [ ] use ${SECRET} here\n- [ ] ${"x".repeat(STEP_CHARS - 10)} ${SECRET}\n`)!;
    expect(masked.steps[0]!.text).toBe("use [REDACTED] here");
    expect(masked.steps[1]!.text.length).toBeLessThanOrEqual(STEP_CHARS);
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

describe("over HTTP (the stub's echo)", () => {
  const HOME = join(tmp, "home");
  let s: Srv, c: Client, pid = "";
  const newSession = async () => String((await c.post("/api/sessions", { projectId: pid })).j.id);
  const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
  const row = async (id: string) => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id);
  const say = async (id: string, text: string, want = "stub reply") => { expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202); return waitReply(c, id, want); };
  /** Polls until session `id`'s state's progress matches `want` (the job is detached from the run). */
  const progressIs = async (id: string, want: (p: any) => boolean, ms = 10_000) => {
    const until = Date.now() + ms;
    for (;;) {
      const st = await state(id);
      if (!st.busy && want(st.progress)) return st.progress;
      if (Date.now() > until) throw new Error(`progress: ${JSON.stringify(st.progress)} ${s.log().split("\n").filter((l) => /progress/.test(l)).join(" / ")}`);
      await Bun.sleep(20);
    }
  };
  const logged = async (line: string, ms = 10_000) => {
    const until = Date.now() + ms;
    while (!s.log().includes(line)) { if (Date.now() > until) throw new Error(`not logged: ${line}`); await Bun.sleep(20); }
  };
  const count = (line: string) => s.log().split(line).length - 1;
  const start = async () => { s = await startServer({ home: HOME, seedProject: true }); c = client(s.base); };
  beforeAll(async () => {
    await start();
    pid = (await c.get("/api/projects")).j.projects[0].id;
  }, 30_000);
  afterAll(() => s?.stop());

  test("an answer's checklist: /state, the list row, a newer one replacing it, one without a checklist keeping it", async () => {
    const id = await newSession();
    await say(id, "Plan:\n- [x] a\n- [ ] b\n- [~] c");
    expect(await progressIs(id, (p) => p?.total === 3)).toEqual({ done: 1, total: 3, blocked: 1, now: "b", source: "answer", steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }, { text: "c", state: "blocked" }] });
    expect((await row(id)).progress).toEqual({ done: 1, total: 3, blocked: 1 });
    await say(id, "no list this time");
    expect((await state(id)).progress?.total).toBe(3);
    await say(id, "Now:\n- [x] a\n- [x] b\n- [ ] d\n- [ ] e");
    expect(await progressIs(id, (p) => p?.total === 4)).toMatchObject({ done: 2, now: "d" });
    expect((await row(id)).progress).toEqual({ done: 2, total: 4 });
  }, 30_000);

  test("every step done: shown until the person's next message, which clears it", async () => {
    const id = await newSession();
    await say(id, "All:\n- [x] a\n- [x] b");
    expect(await progressIs(id, (p) => p?.done === 2)).toMatchObject({ done: 2, total: 2 });
    expect((await state(id)).progress.now).toBeUndefined();
    await say(id, "thanks");
    await progressIs(id, (p) => p === undefined);
    expect((await row(id)).progress).toBeUndefined();
  }, 30_000);

  test("a tool round's own words count (afterTools); the same list again writes nothing", async () => {
    const id = await newSession();
    expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_SAY_TOOL:bash {"command":"echo hi","timeout":30}\nWorking:\n- [x] look\n- [ ] change` })).status).toBe(202);
    await waitReply(c, id, "tool finished");
    expect(await progressIs(id, (p) => p?.total === 2)).toMatchObject({ done: 1, now: "change" });
    await logged(`session ${id} progress 1/2`);
    await say(id, "Again:\n- [x] look\n- [ ] change");
    await say(id, "and once more");
    expect(count(`session ${id} progress `)).toBe(1);
  }, 30_000);

  test("Hide clears the lists (bad bodies refused); the `sessions` event carries the numbers", async () => {
    const id = await newSession();
    const ac = new AbortController();
    const events: any[] = [];
    void (async () => {
      try {
        const r = await fetch(`${s.base}/api/sessions/events`, { signal: ac.signal });
        const reader = (r.body as ReadableStream<Uint8Array>).getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const p of parts) if (/^event: sessions$/m.test(p)) events.push(JSON.parse(/^data: (.*)$/m.exec(p)![1]!));
        }
      } catch {}
    })();
    try {
      await say(id, "Steps:\n- [x] a\n- [ ] b\n- [ ] c");
      await progressIs(id, (p) => p?.total === 3);
      const until = Date.now() + 10_000;
      while (!events.some((e) => JSON.stringify(e.progress?.[id]) === "[1,3,0]")) { if (Date.now() > until) throw new Error(JSON.stringify(events).slice(-500)); await Bun.sleep(20); }
      for (const bad of [{}, { clear: false }, [], 5]) expect((await c.post(`/api/sessions/${id}/progress`, bad)).j.code).toBe("bad_progress");
      expect((await c.post(`/api/sessions/${id}/progress`, { clear: true })).status).toBe(200);
      expect((await state(id)).progress).toBeUndefined();
      expect((await row(id)).progress).toBeUndefined();
      while (!events.some((e) => e.progress?.[id] === 0)) { if (Date.now() > until) throw new Error(JSON.stringify(events).slice(-500)); await Bun.sleep(20); }
      expect((await c.post("/api/sessions/999999/progress", { clear: true })).status).toBe(404);
    } finally { ac.abort(); }
  }, 30_000);

  test("Running now shows a busy session's progress; a fork starts without it; a restart keeps it", async () => {
    const id = await newSession();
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
    expect((await row(id)).progress).toEqual({ done: 1, total: 2 });
  }, 60_000);
});

describe("the progress tool (Stage 5.2e)", () => {
  test("applyProgressCall: set replaces (all open), marks by number; refusals change nothing", () => {
    const three = applyProgressCall(undefined, { set: ["a", "b", "c"], done: [1], blocked: [3] });
    expect(three).toEqual({ steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }, { text: "c", state: "blocked" }] });
    const was = (three as any).steps;
    expect(applyProgressCall(was, { done: [2], open: [1] })).toEqual({ steps: [{ text: "a", state: "open" }, { text: "b", state: "done" }, { text: "c", state: "blocked" }] });
    expect(was[0].state).toBe("done"); // (not changed in place)
    expect(applyProgressCall(was, { set: [] })).toEqual({ steps: null });
    expect(applyProgressCall(was, {})).toEqual({ steps: was });
    for (const [w, a, why] of [
      [undefined, { done: [1] }, /no list yet/], [undefined, {}, /no list yet/], [was, { done: [4] }, /step 4 is not on the list \(1 to 3\)/], [was, { done: [0] }, /step 0/],
      [was, { done: [1], blocked: [1] }, /step 1 is marked twice/], [was, { done: ["1"] }, /lists of step numbers/], [was, { set: "a" }, /set must be/],
      [was, { set: Array.from({ length: TOOL_STEPS + 1 }, () => "x") }, /set must be/], [was, { set: ["a", " "] }, /set must be/],
    ] as const) expect((applyProgressCall(w as any, a) as any).refuse).toMatch(why);
    expect(progressReply(checklistOf((three as any).steps))).toBe("Progress 1/3 (1 blocked); next: 2. b.");
    expect(progressReply(checklistOf([{ text: "a", state: "done" }, { text: "b", state: "blocked" }]))).toBe("Progress 1/2 (1 blocked); blocked: 2. b.");
    expect(progressReply(undefined)).toMatch(/^Progress cleared/);
    expect([progressCall({ progress: null }), progressCall({ progress: { done: 1, total: 2, now: `x ${SECRET}` } }), progressCall({}), progressCall({ progress: { done: 3, total: 2 } })])
      .toEqual([{ cleared: true }, { done: 1, total: 2, now: "x [REDACTED]" }, undefined, undefined]);
  });

  test("plan mode and read-only sessions allow it; the approval's words while it is on", () => {
    expect(blockedInPlanMode("progress", { set: ["a"] })).toBeUndefined();
    expect(blockedReadOnly("progress", { set: ["a"] })).toBeUndefined();
    expect(PLAN_APPROVED_TOOL).toBe("The plan is approved. Go ahead and carry it out, and keep its steps current with the progress tool.");
    expect(PLAN_APPROVED).not.toBe(PLAN_APPROVED_TOOL);
  });

  const HOME = join(tmp, "tool");
  let s: Srv, c: Client;
  const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
  const newSession = async () => String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  const call = async (id: string, args: unknown) => (await runTools(c, id, `STUB_TOOL:progress ${JSON.stringify(args)}`))[0];
  const progressIs = async (id: string, want: (p: any) => boolean, ms = 10_000) => {
    const until = Date.now() + ms;
    for (;;) {
      const st = await state(id);
      if (!st.busy && want(st.progress)) return st.progress;
      if (Date.now() > until) throw new Error(`progress: ${JSON.stringify(st.progress)}`);
      await Bun.sleep(20);
    }
  };
  beforeAll(async () => { s = await startServer({ home: HOME, seedProject: true }); c = client(s.base); }, 30_000);
  afterAll(() => s?.stop());

  test("off by default; on: its list wins over the answers', its card, refusals, set [] back to the answers'; scripts call it", async () => {
    const id = await newSession();
    expect(String((await call(id, { set: ["a", "b"] })).output)).toContain("Tool progress is not available");
    expect((await c.post("/api/extensions", { id: "progress", on: true })).status).toBe(200);
    try {
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "Answer:\n- [x] x\n- [x] y\n- [ ] z" })).status).toBe(202);
      await waitReply(c, id, "stub reply: Answer:");
      await progressIs(id, (p) => p?.source === "answer" && p.total === 3);
      const t = await call(id, { set: ["read", "fix", "test"], done: [1] });
      expect([t.status, String(t.output), t.progress]).toEqual(["done", "Progress 1/3; next: 2. fix.", { done: 1, total: 3, now: "fix" }]);
      expect(await progressIs(id, (p) => p?.source === "tool")).toMatchObject({ done: 1, total: 3, now: "fix" });
      expect((await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id).progress).toEqual({ done: 1, total: 3 });
      // a refused call changes nothing
      const bad = await call(id, { done: [9] });
      expect([bad.status, String(bad.output)]).toEqual(["error", "Progress not changed: step 9 is not on the list (1 to 3)."]);
      expect((await state(id)).progress).toMatchObject({ source: "tool", done: 1 });
      // a newer answer's checklist does not replace the tool's list
      const lines = () => s.log().split(`session ${id} progress `).length - 1, before = lines();
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "Other:\n- [ ] p\n- [ ] q" })).status).toBe(202);
      await waitReply(c, id, "stub reply: Other:");
      for (const until = Date.now() + 10_000; lines() === before; await Bun.sleep(20)) if (Date.now() > until) throw new Error("the answer's list was not stored");
      expect((await state(id)).progress).toMatchObject({ source: "tool", total: 3 });
      const cleared = await call(id, { set: [] });
      expect(cleared.progress).toEqual({ cleared: true });
      expect(await progressIs(id, (p) => p?.source === "answer")).toMatchObject({ total: 2, done: 0, now: "p" });
      // plan mode: allowed
      expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
      const inPlan = await call(id, { set: ["look", "propose"] });
      expect([inPlan.status, String(inPlan.output)]).toEqual(["done", "Progress 0/2; next: 1. look."]);
      // the approval asks to keep the steps with the tool
      expect((await c.post(`/api/sessions/${id}/plan`, { approve: true })).status).toBe(202);
      await waitReply(c, id, "stub reply: The plan is approved");
      expect([...(await state(id)).items].reverse().find((i: any) => i.type === "user")?.text).toBe(PLAN_APPROVED_TOOL);
      // a script calls it (code mode on, the default)
      const sc = (await runTools(c, id, 'STUB_CODE:return await tools.progress({ set: ["one", "two"], done: [2] })'))[0];
      expect([sc.name, sc.status, String(sc.output)]).toEqual(["codemode", "done", expect.stringContaining("Progress 1/2; next: 1. one.")]);
      expect(await progressIs(id, (p) => p?.total === 2 && p.done === 1 && p.source === "tool")).toMatchObject({ now: "one" });
    } finally {
      expect((await c.post("/api/extensions", { id: "progress", on: null })).status).toBe(200);
    }
  }, 60_000);
});

/** At most this many characters more in a new session's first request with the switch on (Stage 5.2e; measured: see the log). */
const TOOL_PROMPT_MAX = 850;
describe("the progress tool's cost in the prompt (Stage 5.2e)", () => {
  const servers: Srv[] = [];
  afterAll(async () => { for (const x of servers) await x.stop(); });
  /** A new session's first request on `srv`: its sections' and tools' characters, all of them (Pi's own tools too: the same on both sides). */
  const total = async (c: Client) => {
    const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_PROMPT_SIZES" })).status).toBe(202);
    const sizes = JSON.parse((await waitReply(c, id, "sizes=", 20_000)).text.slice("sizes=".length));
    return { n: [...Object.values(sizes.sections), ...Object.values(sizes.tools)].reduce((a: number, b: any) => a + Number(b), 0) as number, tools: Object.keys(sizes.tools) };
  };
  test(`with the switch on, at most ${TOOL_PROMPT_MAX} more characters in code mode off, on and only; scripts call it in only`, async () => {
    const run = async (mode: string, args: string[]) => {
      const srv = await startServer({ home: join(tmp, `cost-${mode}`), seedProject: true, args });
      servers.push(srv);
      const c = client(srv.base);
      const off = await total(c);
      expect((await c.post("/api/extensions", { id: "progress", on: true })).status).toBe(200);
      const on = await total(c);
      return { mode, c, more: on.n - off.n, offered: on.tools.includes("progress") };
    };
    const got = await Promise.all([run("off", ["--code-mode", "off"]), run("on", []), run("only", ["--code-mode", "only"])]);
    console.log(`progress tool prompt cost: ${got.map((g) => `${g.mode} +${g.more}`).join(", ")} (max ${TOOL_PROMPT_MAX})`);
    for (const g of got) expect([g.mode, g.more > 0, g.more <= TOOL_PROMPT_MAX]).toEqual([g.mode, true, true]);
    // (Stage 5.3a) the switch's description in every language says about as much: a number no smaller than the largest
    // cost, at most 15% over it (it said 800 for +569 / +585 / +463)
    const most = Math.max(...got.map((g) => g.more));
    for (const l of ["ko", "en", "ja", "zh-CN"]) {
      const desc = /"ext\.progress\.desc": "([^"]*)"/.exec(readFileSync(join(ROOT, "public", "i18n", `${l}.js`), "utf8"))![1]!;
      const n = Number(/(\d{3,})/.exec(desc)?.[1]);
      expect([l, n >= most, n <= most * 1.15]).toEqual([l, true, true]);
    }
    expect(got.map((g) => g.offered)).toEqual([true, true, false]); // (only: a script's tool, in the codemode section)
    const only = got[2]!.c;
    const id = String((await only.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const sc = (await runTools(only, id, 'STUB_CODE:return await tools.progress({ set: ["a", "b"] })'))[0];
    expect(String(sc.output)).toContain("Progress 0/2; next: 1. a.");
  }, 90_000);
});
