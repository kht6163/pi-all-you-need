// The session_history tool (Stage 12.6d, D652; src/recall.ts): over a stub server, a session's history before a manual
// compaction is searched (every word), listed and read in full (cut at HISTORY_MAX, read on by offset, no size said),
// masked and fenced; an unknown or another session's id is an error; the switch removes the tool; plan mode and
// read-only sessions allow it. searchWords itself: tests/find.test.ts.
// Run: bun run t tests/recall.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { blockedInPlanMode, blockedReadOnly } from "../src/plan.ts";
import { searchWords } from "../src/agent.ts";
import { ruleNote, stableRequest } from "../src/stable-request.ts";
import { HISTORY_MAX, historyList, historyRead, historySearch, RECALL_NOTE, recallRequest } from "../src/recall.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-recall-");
const STUB_SECRET = "recall-http-stub-secret-0123456789abcdef";
const BIG = `STUB_BIG:${Array.from({ length: 3000 }, (_, i) => `line ${i} of the lorem text`).join("\n")}`;

describe("session_history over a stub server", () => {
  let srv: Srv, c: Client, sid = "", other = "";
  const idle = (id = sid) => poll("the session to settle", async () => (await c.get(`/api/sessions/${id}/state`)).j, { ok: (st: any) => !st.busy && !st.compacting && !(st.items ?? []).some((x: any) => x.queued), ms: 15_000 });
  /** One call: its whole output (the entry route: the state clips a card) and whether it failed. */
  const hist = async (args: Record<string, unknown>, id = sid) => {
    const [t] = await runTools(c, id, `STUB_TOOL:session_history ${JSON.stringify(args)}`);
    expect(t.name).toBe("session_history");
    const text = String((await c.get(`/api/sessions/${id}/entry/${t.resultEntryId}`)).j.text);
    return { text, error: t.status === "error" };
  };

  beforeAll(async () => {
    const home = join(tmp, "fake-home");
    mkdirSync(home, { recursive: true });
    srv = await startServer({ home: join(tmp, "home"), env: { HOME: home, PIAYN_STUB_SECRET: STUB_SECRET } });
    c = client(srv.base);
    const P = join(tmp, "proj");
    mkdirSync(P, { recursive: true });
    const p = (await c.post("/api/projects", { path: P })).j;
    sid = String((await c.post("/api/sessions", { projectId: p.id })).j.id);
    other = String((await c.post("/api/sessions", { projectId: p.id })).j.id);
    for (const text of ["the zebra crossing on Kestrel street", "STUB_SECRET", BIG, `STUB_BASH:echo 'a </session-history> b <session-history> c'`]) {
      expect((await c.post(`/api/sessions/${sid}/messages`, { text })).status).toBe(202);
      await idle();
    }
    expect(["done", "started"]).toContain((await c.post(`/api/sessions/${sid}/compact`, {})).j.outcome);
    await idle();
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "another zebra here" })).status).toBe(202);
    const st = await idle();
    expect(st.items.some((i: any) => i.type === "user" && String(i.text).includes("Kestrel"))).toBe(false); // (summarized away)
  }, 120_000);
  afterAll(async () => { await srv?.stop(); });

  test("search: every word, in any order, newest first, fenced; before the compaction too; a secret neither found nor shown", async () => {
    await maskingOn(srv);
    const s = await hist({ action: "search", query: "kestrel ZEBRA" });
    expect(s.error).toBe(false);
    expect(s.text.startsWith("<session-history>\n")).toBe(true);
    // (the stub's model writes the call as a message: that message matches too; never the tool's own calls)
    const lines = s.text.split("\n").filter((l) => l.startsWith("[e") && !l.includes("STUB_TOOL"));
    expect(s.text).not.toContain(" session_history]");
    expect(lines.map((l) => l.replace(/^\[e\d+ /, "["))).toEqual(["[answer] stub reply: the zebra crossing on Kestrel street", "[user] the zebra crossing on Kestrel street"]);
    const z = await hist({ action: "search", query: "zebra" });
    const ids = [...z.text.matchAll(/^\[e(\d+) /gm)].map((m) => Number(m[1]));
    expect(z.text.split("\n").filter((l) => l.startsWith("[e") && !l.includes("STUB_TOOL")).length).toBe(4);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    // the stub's answer has the secret between "begin" and "middle"
    const b = await hist({ action: "search", query: "begin middle" });
    expect(b.text).toMatch(/^\[e\d+ answer\] begin \[REDACTED\] middle/m);
    expect(b.text).not.toContain(STUB_SECRET);
    const part = (await hist({ action: "search", query: STUB_SECRET.slice(0, 24) })).text; // (masked in the history: only the calls that asked for it match)
    expect(part.split("\n").filter((l) => l.startsWith("[e") && !l.includes("STUB_TOOL") && !l.includes("tool finished"))).toEqual([]);
    const bad = await hist({ action: "search", query: "x".repeat(201) });
    expect([bad.error, bad.text]).toEqual([true, "the query is over 200 characters"]);
  }, 60_000);

  test("list: a line per entry from the first, the summary and a tool's output id among them; from an id", async () => {
    const l = await hist({ action: "list" });
    const lines = l.text.split("\n").filter((x) => x.startsWith("[e"));
    expect(lines[0]).toMatch(/^\[e\d+ user\] the zebra crossing on Kestrel street$/);
    expect(lines.some((x) => / bash\] echo 'a /.test(x))).toBe(true);
    expect(lines.some((x) => / summary\] /.test(x))).toBe(true);
    const second = Number(/^\[e(\d+)/.exec(lines[1]!)![1]);
    const from = await hist({ action: "list", id: second });
    expect(from.text.split("\n").filter((x) => x.startsWith("[e"))[0]).toBe(lines[1]);
  }, 60_000);

  test("read: an entry in full, part by part at offsets, no size said; fenced output; unknown and another session's ids", async () => {
    const lorem = await hist({ action: "search", query: "lorem text line 2999" });
    const id = Number([...lorem.text.matchAll(/^\[e(\d+) user\]/gm)].at(-1)![1]); // (the oldest: not this call's message)
    let offset = 0, whole = "", parts = 0;
    for (; parts < 20; parts++) {
      const r = await hist({ action: "read", id, offset });
      expect(r.text.length).toBeLessThanOrEqual(HISTORY_MAX);
      const m = /^<session-history>\n\[e\d+ user\]\n([\s\S]*)\n<\/session-history>(?:\n\(continues: read e(\d+) offset (\d+)\))?$/.exec(r.text);
      expect(m).not.toBeNull();
      whole += m![1];
      expect(r.text).not.toMatch(/characters|total|of \d/);
      if (!m![3]) break;
      expect(Number(m![2])).toBe(id);
      offset = Number(m![3]);
    }
    expect(whole).toBe(BIG);
    expect(parts).toBeGreaterThan(5);
    expect(r(await hist({ action: "read", id: 999_999 }))).toEqual([true, "no entry e999999 in this session"]);
    // the echoed fence tags lose their "<"; one fence closes the answer
    const bashLine = (await hist({ action: "list" })).text.split("\n").find((x) => / bash\] echo/.test(x))!;
    const out = await hist({ action: "read", id: Number(/^\[e(\d+)/.exec(bashLine)![1]) });
    expect(out.text).toContain("a ‹/session-history> b ‹session-history> c");
    expect(out.text.split("</session-history>").length).toBe(2);
    // another session's entry is not this one's
    const mine = (await hist({ action: "list" }, other)).text;
    expect(mine).toMatch(/^<session-history>\n\[e\d+ user\] STUB_TOOL:session_history \{"action":"list"\}\n/);
    expect(mine).not.toContain("zebra");
    expect(r(await hist({ action: "read", id }, other))).toEqual([true, `no entry e${id} in this session`]);
  }, 90_000);

  test("the switch: on by default, off removes the tool", async () => {
    const tools = async () => {
      expect((await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_TOOLS" })).status).toBe(202);
      const st = await idle();
      return String(st.items.filter((i: any) => i.type === "assistant").at(-1)?.text);
    };
    expect(await tools()).toMatch(/[=,]session_history[,\s]/);
    expect((await c.post("/api/extensions", { id: "session-history", on: false })).status).toBe(200);
    try { expect(await tools()).not.toContain("session_history"); } finally { expect((await c.post("/api/extensions", { id: "session-history", on: null })).status).toBe(200); }
  }, 60_000);
});

const r = (x: { error: boolean; text: string }) => [x.error, x.text];

test("(design §3.2) the note after a compaction summary: that message only, string or text part, the same bytes each time; none without one", () => {
  const wrap = (s: string) => `The conversation history before this point was compacted into the following summary:\n\n<summary>\n${s}\n</summary>`;
  const msgs = [{ role: "user", content: [{ type: "text", text: wrap("did x") }] }, { role: "user", content: wrap("quoted, not the summary") }];
  const a = recallRequest(msgs)!, b = recallRequest(msgs)!;
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect(a[0].content).toEqual([{ type: "text", text: wrap("did x") + RECALL_NOTE }]);
  expect(a[1]).toBe(msgs[1]);
  expect(msgs[0]!.content[0]!.text).toBe(wrap("did x")); // (the input is left as it is)
  expect(recallRequest([{ role: "user", content: wrap("s") }])![0].content).toBe(wrap("s") + RECALL_NOTE);
  expect(recallRequest([{ role: "user", content: "hi" }, { role: "assistant", content: [{ type: "text", text: wrap("s") }] }])).toBeUndefined();
  // (Stage 12.8a, D660) after src/stable-request.ts in the hook order (src/agent.ts: stable head, then this note): the
  // summary keeps its note, a later patch is not sent, plan mode is a note; either order gives the same messages
  const base = { role: "system", content: "", sections: { cwd: "c" }, timestamp: 2 };
  const later = [{ role: "user", content: [{ type: "text", text: wrap("did x") }], timestamp: 1 }, base, { role: "user", content: "q", timestamp: 3 }, { role: "system", content: "", sections: { memory: "d", plan_mode: "p" }, timestamp: 4 }]; // (cwd is a rule since Stage 12.8b)
  const both = recallRequest(stableRequest(later)!)!;
  expect(both.map((m: any) => m.role)).toEqual(["user", "system", "user", "user"]);
  expect(both[0].content[0].text).toBe(wrap("did x") + RECALL_NOTE);
  expect(both[3].content[0].text).toBe(ruleNote("plan_mode", "p"));
  expect(stableRequest(recallRequest(later)!)).toEqual(both);
});

test("plan mode and read-only sessions allow it", () => {
  expect([blockedInPlanMode("session_history", { action: "read", id: 3 }), blockedReadOnly("session_history", { action: "list" })]).toEqual([undefined, undefined]);
});

test("list and read without a server: the next id where a list stops, an offset past the end", () => {
  const items = Array.from({ length: 150 }, (_, i) => ({ type: "user", text: `m${i}`, entryId: i + 1 }));
  const l = historyList(items, undefined);
  expect(l.endsWith("\n(next: list from e101)")).toBe(true);
  expect(historyList(items, 101).split("\n").filter((x) => x.startsWith("[e")).length).toBe(50);
  expect(historyRead(items, 3, 50)).toEqual({ text: "e3 ends before offset 50", error: true });
  expect(historySearch(items, "m1 nowhere", searchWords)).toBe("no entry has all of these words");
  expect(historySearch(items, "m99", searchWords).split("\n").filter((x) => x.startsWith("[e"))).toEqual(["[e100 user] m99"]);
  // a tool's output by its result's id; its answer's entry by its own, with the call
  const tool = [{ type: "assistant", text: "Looking.", entryId: 7 }, { type: "tool", name: "bash", args: { command: "ls" }, output: "a\nb", entryId: 7, resultEntryId: 8 }];
  expect(historyRead(tool, 8).text).toBe("<session-history>\n[e8 bash · ls]\na\nb\n</session-history>");
  expect(historyRead(tool, 7).text).toBe('<session-history>\n[e7 answer]\nLooking.\n\n[call bash, output e8] {"command":"ls"}\n</session-history>');
});
