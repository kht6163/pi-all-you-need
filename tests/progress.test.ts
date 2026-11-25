// Plan progress (Stage 5.2d, D274; src/progress.ts, src/agent.ts progress jobs, src/features/progress.ts): the checklist
// counter (fences, quotes, depth, marks, caps, masking before the cut, the step now) and over HTTP with the stub model's
// echo ("stub reply: <the message>"): /state's progress, the list row, a newer checklist replacing the older one, an
// answer without one keeping it, a done list cleared by the person's next message, a tool round's own text
// (STUB_SAY_TOOL, the afterTools hook), the same key writing nothing, Hide, the `sessions` event's numbers, Running
// now's pill, a fork without it, a restart keeping it. Run: bun test tests/progress.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { scannedProgress } from "../src/agent.ts";
import { checklistOf, nowStep, parseChecklist, progressState, PROGRESS_SCAN, STEP_CHARS, STEPS_KEPT } from "../src/progress.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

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
