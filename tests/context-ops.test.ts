// Manual compact / new context (reset) / per-session instructions (Stage 2.2d, src/agent.ts compactSession,
// compactOutcome, resetSession, setSessionInstructions, sessionInstructions; summarize's reset handoff, compacting,
// compactionFailure, instructions). The stub model reports the instructions section ("STUB_INSTRUCTIONS") and answers
// pi-durable's summarizer with "stub summary: focus=<...>"; no network.
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { maskingOn } from "./helpers/masking.ts";

const ctx = A.context;
const tmp = tmpHome("piayn-ctxops-");
const SECRET = "ctxops-known-secret-value-5d1e8a2f9c47b3";
registerSecret(SECRET, "context ops test secret");

type Opened = Awaited<ReturnType<typeof A.openAgent>>;
async function open(name: string): Promise<{ agent: Opened; close: () => Promise<void> }> {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", log: () => {} });
  agent.harness.resume();
  return { agent, close: async () => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); } };
}
const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
const state = (c: any) => summarizedState(c);
async function run(agent: Opened, c: any, text: string) { await send(agent, c, text); await c.waitForIdle(ctx); return state(c); }
const lastText = (s: any) => [...s.items].reverse().find((i: any) => i.type === "assistant")?.text;
async function refused(p: Promise<unknown>) { try { await p; } catch (e: any) { return { code: e.code, status: e.status, params: e.params, gone: e instanceof A.SessionGone }; } return null; }

describe("contextText: the shared input check", () => {
  test("absent / null is empty, non-strings 400, trimmed, over the cap 413 text_too_long {max}", () => {
    expect([A.contextText(undefined, "x", 5), A.contextText(null, "x", 5), A.contextText("  ab  ", "x", 5)]).toEqual(["", "", "ab"]);
    expect(A.contextText(` ${"a".repeat(5)} `, "x", 5)).toBe("aaaaa");
    for (const [raw, code, status] of [[42, "bad_text", 400], [{}, "bad_text", 400], ["a".repeat(6), "text_too_long", 413]] as const) {
      try { A.contextText(raw, "x", 5); throw new Error("no throw"); } catch (e: any) { expect([e instanceof A.ContextRefused, e.code, e.status]).toEqual([true, code, status]); }
    }
    try { A.contextText("a".repeat(6), "x", 5); } catch (e: any) { expect(e.params).toEqual({ max: 5 }); }
    expect([A.MAX_INSTRUCTIONS, A.MAX_HANDOFF]).toEqual([8000, 20000]);
  });
});

describe("instructions", () => {
  test("reach the prompt as the last section, read back masked, cleared with \"\"; unchanged text writes nothing", async () => {
    maskingOn();
    const { agent, close } = await open("instr");
    try {
      const c = await A.createSession(agent, tmp);
      expect(await A.sessionInstructions(c)).toEqual({ text: "", masked: false });
      expect(lastText(await run(agent, c, "STUB_INSTRUCTIONS"))).toBe("instructions=(none)");
      expect((await state(c)).instructions).toBe(false);
      expect(await A.setSessionInstructions(c, "  Answer in pirate speak.\nAlways.  ")).toBe("Answer in pirate speak.\nAlways.");
      expect((await c.agent(ctx)).instructions).toBe("Answer in pirate speak.\nAlways.");
      // no text in the state, only the flag
      const s0 = await state(c);
      expect(s0.instructions).toBe(true);
      expect(JSON.stringify(s0)).not.toContain("pirate");
      const s = await run(agent, c, "STUB_INSTRUCTIONS");
      expect(lastText(s)).toBe("instructions=Answer in pirate speak.\nAlways.");
      // the same text again: no configure (no new pi.system entry)
      const before = (await c.context(ctx)).entries.length;
      await A.setSessionInstructions(c, "Answer in pirate speak.\nAlways.");
      expect((await c.context(ctx)).entries.length).toBe(before);
      // a known secret is stored as [REDACTED] and never read back
      expect(await A.setSessionInstructions(c, `key ${SECRET} here`)).toBe("key [REDACTED] here");
      expect(String((await c.agent(ctx)).instructions)).not.toContain(SECRET);
      expect(lastText(await run(agent, c, "STUB_INSTRUCTIONS"))).toBe("instructions=key [REDACTED] here");
      // cleared
      expect(await A.setSessionInstructions(c, "   ")).toBe("");
      expect((await c.agent(ctx)).instructions).toBeUndefined();
      expect(lastText(await run(agent, c, "STUB_INSTRUCTIONS"))).toBe("instructions=(none)");
      expect((await state(c)).instructions).toBe(false);
      // refused before any write
      expect(await refused(A.setSessionInstructions(c, "a".repeat(A.MAX_INSTRUCTIONS + 1)))).toMatchObject({ code: "text_too_long", status: 413 });
      expect(await refused(A.setSessionInstructions(c, undefined))).toMatchObject({ code: "bad_text", status: 400 });
      expect(await A.sessionInstructions(c)).toEqual({ text: "", masked: false });
      // a value only the display mask hides (a URL password): the editor's text back unchanged keeps it; an edit that
      // keeps the hidden part is refused; one that retypes or removes it is stored
      const typed = "Use https://bot:hunter2secret@git.example.com/repo and ?token=abc123def please";
      expect(await A.setSessionInstructions(c, typed)).toBe("Use https://bot:[REDACTED]@git.example.com/repo and ?token=[REDACTED] please");
      const shown = await A.sessionInstructions(c);
      expect(shown).toEqual({ text: "Use https://bot:[REDACTED]@git.example.com/repo and ?token=[REDACTED] please", masked: true });
      const n = (await c.context(ctx)).entries.length;
      expect(await A.setSessionInstructions(c, `  ${shown.text}\n`)).toBe(shown.text);
      expect((await c.agent(ctx)).instructions).toBe(typed);
      expect((await c.context(ctx)).entries.length).toBe(n);
      expect(await refused(A.setSessionInstructions(c, `${shown.text} Thanks.`))).toMatchObject({ code: "instructions_masked", status: 400 });
      expect((await c.agent(ctx)).instructions).toBe(typed);
      expect(await A.setSessionInstructions(c, "Use https://bot:other2secret@git.example.com/repo please")).toBe("Use https://bot:[REDACTED]@git.example.com/repo please");
      expect((await c.agent(ctx)).instructions).toBe("Use https://bot:other2secret@git.example.com/repo please");
      // a stored known-secret [REDACTED] is plain text: kept in an edit, not refused
      expect(await A.setSessionInstructions(c, `key ${SECRET} here`)).toBe("key [REDACTED] here");
      expect(await A.sessionInstructions(c)).toEqual({ text: "key [REDACTED] here", masked: false });
      expect(await A.setSessionInstructions(c, "key [REDACTED] here, twice")).toBe("key [REDACTED] here, twice");
      // a deleted session
      await A.deleteSession(c);
      expect(await refused(A.setSessionInstructions(c, "x"))).toMatchObject({ gone: true });
    } finally { await close(); }
  }, 60000);
});

describe("new context (reset)", () => {
  test("the model no longer sees earlier messages; the handoff is its first message and shows under the note", async () => {
    maskingOn();
    const { agent, close } = await open("reset");
    try {
      const c = await A.createSession(agent, tmp);
      await run(agent, c, "remember the word walrus");
      await A.resetSession(c, `  carry on with the parser; token ${SECRET}  `);
      await c.waitForIdle(ctx);
      const s = await state(c);
      const note = s.items.find((i: any) => i.type === "note" && i.code === "reset");
      expect(note).toMatchObject({ code: "reset", handoff: "carry on with the parser; token [REDACTED]" });
      // the active context starts at the reset: the earlier exchange is gone from the model's context (and the view)
      expect(JSON.stringify(s.items)).not.toContain("walrus");
      const msgs = (await c.context(ctx)).messages.filter((m: any) => m.role !== "system");
      expect(JSON.stringify(msgs)).not.toContain("walrus");
      expect(JSON.stringify(msgs)).toContain("carry on with the parser");
      expect(JSON.stringify(msgs)).not.toContain(SECRET);
      // a plain reset: a note without a handoff
      await A.resetSession(c, "");
      await c.waitForIdle(ctx);
      const s2 = await state(c);
      expect(s2.items.filter((i: any) => i.type === "note" && i.code === "reset").map((i: any) => i.handoff)).toEqual([undefined]);
      expect(await refused(A.resetSession(c, "h".repeat(A.MAX_HANDOFF + 1)))).toMatchObject({ code: "text_too_long", status: 413, params: { max: A.MAX_HANDOFF } });
      // a long handoff is cut in the state (4000 characters + …), not in the context
      await A.resetSession(c, "y".repeat(5000));
      await c.waitForIdle(ctx);
      expect([...(await state(c)).items].reverse().find((i: any) => i.code === "reset").handoff).toBe(`${"y".repeat(4000)}…`);
    } finally { await close(); }
  }, 60000);

  test("while an answer runs it is placed at the next boundary (not refused)", async () => {
    const { agent, close } = await open("reset-busy");
    try {
      const c = await A.createSession(agent, tmp);
      // (Stage 7.9a) an answer held until its gate opens, not STUB_LONG:300 (the stub answers at once since Stage 7.8a)
      const held = gate(join(tmp, "holds"), "reset-busy");
      await send(agent, c, held.hold);
      for (let i = 0; i < 500 && !(await state(c)).busy; i++) await Bun.sleep(10);
      expect((await state(c)).busy).toBe(true);
      await A.resetSession(c, "after the answer");
      held.open();
      await c.waitForIdle(ctx);
      const s = await state(c);
      expect(s.items.some((i: any) => i.code === "reset" && i.handoff === "after the answer")).toBe(true);
    } finally { await close(); }
  }, 60000);
});

describe("manual compaction", () => {
  test("nothing to compact on a short session; a long one is summarized with the focus; a second one while it runs is refused", async () => {
    maskingOn();
    const { agent, close } = await open("compact");
    try {
      const c = await A.createSession(agent, tmp);
      await run(agent, c, "hello");
      const t0 = await A.compactSession(agent, c, undefined);
      expect(await A.compactOutcome(agent, t0)).toEqual({ outcome: "nothing" });
      expect((await state(c)).items.some((i: any) => i.code === "compaction")).toBe(false);
      // > keepRecentTokens (20000) before the kept tail: two ~100 KB messages with short answers, then a short exchange
      await run(agent, c, `STUB_BIG:${"lorem ipsum ".repeat(8000)}`);
      await run(agent, c, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`);
      await run(agent, c, "short one");
      const before = (await state(c)).usage.context;
      const t1 = await A.compactSession(agent, c, `  keep the parser plan; ${SECRET}  `);
      // the same task can be waited for again; a 0 ms wait says "started" unless it already settled
      expect(["started", "done"]).toContain((await A.compactOutcome(agent, t1, 0)).outcome);
      expect(await A.compactOutcome(agent, t1, 20000)).toEqual({ outcome: "done" });
      await c.waitForIdle(ctx);
      const s = await state(c);
      expect(s.items.some((i: any) => i.type === "note" && i.code === "compaction")).toBe(true);
      expect(s.compacting).toBe(false);
      expect(s.compactionFailure).toBeUndefined();
      expect(s.usage.context).toBeLessThan(before);
      // the summary entry: the stub names the focus it was given (masked before it was stored)
      const summary = JSON.stringify((await c.context(ctx)).messages);
      expect(summary).toContain("stub summary: focus=keep the parser plan; [REDACTED]");
      expect(summary).not.toContain(SECRET);
      // the session still answers
      expect(lastText(await run(agent, c, "after"))).toBe("stub reply: after");
      expect(await refused(A.compactSession(agent, c, "f".repeat(A.MAX_INSTRUCTIONS + 1)))).toMatchObject({ code: "text_too_long", status: 413 });
    } finally { await close(); }
  }, 120000);

  test("a second compaction while one runs: 409 compacting; the state says compacting", async () => {
    const { agent, close } = await open("compact-twice");
    try {
      const c = await A.createSession(agent, tmp);
      await run(agent, c, `STUB_BIG:${"lorem ipsum ".repeat(8000)}`);
      await run(agent, c, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`);
      await run(agent, c, "short one");
      const first = A.compactSession(agent, c, undefined);
      const second = A.compactSession(agent, c, undefined);
      const t = await first;
      // (the lock runs them one after the other: the second sees the first in pi.live compactions)
      expect(await refused(second)).toMatchObject({ code: "compacting", status: 409 });
      await A.compactOutcome(agent, t, 20000);
      await c.waitForIdle(ctx);
      expect((await state(c)).compacting).toBe(false);
    } finally { await close(); }
  }, 120000);
});

describe("summarize: compaction state from pi.live", () => {
  test("compacting, compactionFailure (masked, cut to 300), instructions flag", () => {
    maskingOn();
    const base = { entries: [], docs: { "pi.live": {}, "pi.agent": {} } };
    expect(A.summarize(base)).toMatchObject({ compacting: false, instructions: false });
    expect(A.summarize(base).compactionFailure).toBeUndefined();
    const s = A.summarize({ entries: [], docs: { "pi.agent": { instructions: "x" }, "pi.live": { compactions: [{ taskId: 7, reason: "manual", blocking: false, attempt: 1 }], compactionFailure: { taskId: 5, reason: "manual", error: `boom ${SECRET} ${"e".repeat(400)}` } } } });
    expect(s.compacting).toBe(true);
    expect(s.instructions).toBe(true);
    expect(s.compactionFailure.taskId).toBe(5);
    expect(s.compactionFailure.error).not.toContain(SECRET);
    expect(s.compactionFailure.error.length).toBe(300);
    expect(s.compactionFailure.error.startsWith("boom [REDACTED]")).toBe(true);
  });
});
