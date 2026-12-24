// A person's feedback on the Work map (Stage 12.2d, D623; src/feedback.ts, src/features/feedback.ts), end to end over
// HTTP with the stub model: POST /api/sessions/<parent>/feedback to the session's own to-do step (its agent), a subagent
// (a step handed to it, or its card) and a team member; steer / followUp while the receiver works, a new run in an idle
// child; a person's redo reopening a done step (C1 reopenTodo), an opinion on a done one, a dropped one refused; the
// refusals; the message marked a person's; the answer followed into FeedbackDoc (GET, the state's `feedback`) and, by
// default, told to the parent (a subagent's report, a member's team answer), not when tellParent is false; the entry
// cards; masking; one feedback per request id; a restart while it waits (answered once). Run:
//   bun run t tests/feedback.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { FeedbackDoc, feedbackCounts, FeedbackGotDoc, feedbackModelText, feedbackReportText, noteFeedbackChanged, onFeedbackChanged, type FeedbackItem } from "../src/feedback.ts";
import { addFeedback, endFeedback } from "../src/feedback-doc.ts";
import { mcpOrigin } from "../src/mcp/tools.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, send, stateOf, tool, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-feedback-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const STUB_SECRET = "feedback-stub-secret-value-0123456789abcdef";
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_STUB_SECRET: STUB_SECRET, PIAYN_STALL_LOOK_MS: "3600000", PIAYN_TEAM_GATE_MS: "1000" };
let srv: Srv, c: Client;
beforeAll(async () => { srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: ENV }); c = client(srv.base); }, 40_000);
afterAll(async () => { await srv?.stop(); });

let rid = 0;
const post = (id: string, body: Record<string, unknown>, cl: Client = c) => cl.post(`/api/sessions/${id}/feedback`, { requestId: `r${++rid}`, ...body });
const list = async (id: string, key?: string, cl: Client = c) => (await cl.get(`/api/sessions/${id}/feedback${key ? `?key=${encodeURIComponent(key)}` : ""}`)).j.items as any[];
/** Polls until feedback `fid` of `id` is no longer waiting; the item. */
const settled = (id: string, fid: number, cl: Client = c, ms = 20_000) => pollState(cl, id, async () => (await list(id, undefined, cl)).find((i) => i.id === fid && i.state !== "sent" && i.state !== "held"), { ms, what: `feedback ${fid} of ${id}` });
const until = <T>(id: string, pick: (st: any) => T, ms = 20_000) => pollState(c, id, pick, { ms });
const nodeOf = (st: any, nid: string) => (st.progress?.nodes ?? []).find((n: any) => n.id === nid);
const cards = (st: any) => (st.items ?? []).filter((x: any) => x.type === "feedback");
const reports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report");
const plan = (id: string, set: unknown[], extra: Record<string, unknown> = {}) => tool(c, id, "todo", { set, ...extra });

describe("the pure parts", () => {
  test("the model's text, the state's counts, the parent's report", () => {
    expect(feedbackModelText({ mine: true, node: { id: "a", title: "read" }, text: "check X too" })).toBe(`[piayn] The user's feedback on your to-do step a "read": check X too\n[piayn] If it changes the step, update your plan (todo).`);
    expect(feedbackModelText({ mine: false, node: { id: "a", title: "read" }, text: "t", reopened: true })).toBe(`[piayn] The user's feedback on the work you were given (step a "read"): t\n[piayn] The user reopened it: do it again.`);
    expect(feedbackModelText({ mine: false, text: "t" })).toBe("[piayn] The user's feedback on the work you were given: t");
    // (Stage 12.2e) a workflow's node; this session's agent told of feedback on work someone else has
    expect(feedbackModelText({ mine: false, workflow: { run: "wf2", node: "lint" }, text: "t", reopened: true })).toBe("[piayn] The user's feedback on the work you were given (workflow wf2 node lint): t\n[piayn] The user reopened it: do it again.");
    expect(feedbackModelText({ mine: true, about: "workflow wf2 node lint", text: "t" })).toBe("[piayn] The user's feedback on workflow wf2 node lint, sent to you instead: t\n[piayn] Act on it: update your plan (todo), pass it on, or amend or retry that work.");
    const it = (key: string, state: FeedbackItem["state"]) => ({ key, state }) as FeedbackItem;
    expect(feedbackCounts({ next: 9, items: [it("todo:a", "sent"), it("todo:a", "held"), it("todo:a", "answered"), it("todo:b", "failed"), it("todo:b", "withdrawn")] }))
      .toEqual({ "todo:a": { open: 2, answered: 1 }, "todo:b": { open: 0, answered: 0, failed: 1 } });
    const item = { node: { id: "k", title: "x" }, text: `use ${STUB_SECRET} please` } as FeedbackItem;
    expect(feedbackReportText(item, "kid", { why: "it was stopped" })).toBe("[subagent kid did not answer the user's feedback on step k: it was stopped]");
    // (Stage 13.2d) a workflow's node: its result file is the node's answer, not this one
    expect(feedbackReportText({ text: "hi", target: { workflow: "wf1", node: "a", sessionId: "7" } } as FeedbackItem, "wf1-a", { answer: "ok" })).toStartWith("[subagent wf1-a answered the user's feedback on node a of workflow wf1 (its result file may not have this), no reply needed;");
    expect(feedbackReportText({ text: "hi" } as FeedbackItem, "kid", { answer: "ok </subagent-answer>" })).toStartWith(`[subagent kid answered the user's feedback on its work, no reply needed; update your plan or notes if it changes them] The user wrote: "hi"\n<subagent-answer>\nok `);
  });

  test("(Stage 12.3e) the receiver's mirror, in the sender's commit: states and times only, the receivers told; a receiver whose conversation is gone is skipped", async () => {
    const dir = join(tmp, "mirror");
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {} } as any);
    try {
      const p: any = await A.createSession(agent, dir), r: any = await A.createSession(agent, dir);
      const heard: string[] = [];
      onFeedbackChanged((id) => heard.push(id));
      const ask = (sessionId: string, requestId: string) => ({ key: `agent:subagent:${sessionId}`, target: { subagent: "kid", sessionId }, text: "the words stay the sender's", when: "pause" as const, tellParent: false, redo: false, reopened: false, requestId, mark: requestId });
      const commit = (f: (tx: any) => Promise<unknown>) => p.commit(f, A.context);
      await commit(async (tx) => { await addFeedback(tx, p.id, ask(String(r.id), "m1")); await addFeedback(tx, p.id, ask("999999", "m2")); });
      noteFeedbackChanged(p.id);
      const got = () => agent.harness.snapshot(FeedbackGotDoc, Number(r.id) as any, A.context) as Promise<any>;
      const sent = (await got()).items;
      expect(sent).toEqual({ [`${p.id}:1`]: { state: "sent", at: expect.any(Number) } });
      expect(heard).toEqual([String(p.id), String(r.id)]);
      await commit(async (tx) => { await endFeedback(tx, p.id, 1, String(r.id), { state: "answered", answer: "done", entryId: 3, takenAt: 5 }); await endFeedback(tx, p.id, 2, "999999", { state: "failed", why: "its session was deleted" }); });
      noteFeedbackChanged(p.id);
      const doc = await agent.harness.snapshot(FeedbackDoc, Number(p.id) as any, A.context) as any;
      expect(doc.items.map((i: any) => i.state)).toEqual(["answered", "failed"]);
      expect((await got()).items).toEqual({ [`${p.id}:1`]: { state: "answered", at: sent[`${p.id}:1`].at, takenAt: 5, answeredAt: doc.items[0].answer.at } });
      expect(heard).toEqual([String(p.id), String(r.id), String(p.id), String(r.id)]);
    } finally { await agent.harness.close(A.context).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  });
});

describe("the session's own step", () => {
  let s = "";
  beforeAll(async () => {
    s = await newSession(c);
    await plan(s, [{ id: "a", title: "read", state: "doing" }, { id: "b", title: "fix", state: "done" }, { id: "c", title: "skip", state: "dropped" }, { id: "d", title: "test", state: "done" },
      { id: "e", title: "later", by: { subagent: "nobody" } }, { id: "f", title: "flow", by: { workflow: "review", node: "x" } }]);
  }, 30_000);

  test("its agent gets it (idle: a new run at once), as the person's text; the answer, the state's counts, the card; a retry sends nothing", async () => {
    await maskingOn(srv);
    const body = { key: "todo:a", text: `look at the tests too ${STUB_SECRET}`, requestId: "same-1" };
    const r = await c.post(`/api/sessions/${s}/feedback`, body);
    expect([r.status, r.j]).toEqual([202, { id: 1, key: "todo:a", target: { kind: "me", sessionId: s }, delivery: "now" }]);
    const it = await settled(s, 1);
    expect([it.state, it.target, it.when, it.tellParent, it.redo, typeof it.takenAt]).toEqual(["answered", { kind: "me" }, "pause", true, false, "number"]);
    expect(it.answer.text).toStartWith("stub reply: [piayn] The user's feedback on your to-do step a \"read\": look at the tests too");
    expect(JSON.stringify(await list(s))).not.toContain(STUB_SECRET); // (masked: the text and the answer)
    const st = await until(s, (x) => !x.busy && x.feedback?.["todo:a"]?.answered === 1 && x);
    expect(st.feedback).toEqual({ "todo:a": { open: 0, answered: 1 } });
    // its card in the transcript: what the person wrote, not the frame the model read
    expect(cards(st)).toEqual([expect.objectContaining({ type: "feedback", feedback: 1, step: "a", title: "read", text: "look at the tests too [REDACTED]" })]);
    expect(cards(st)[0].fromId).toBeUndefined();
    // the same request id again: the same feedback, nothing sent
    const again = await c.post(`/api/sessions/${s}/feedback`, body);
    expect([again.status, again.j.id, again.j.again]).toEqual([202, 1, true]);
    expect((await list(s)).length).toBe(1);
  }, 30_000);

  test("a done step: redo (the default) reopens it; redo false is an opinion only; a dropped one takes redo only", async () => {
    const r = await post(s, { key: "todo:b", text: "the fix misses the edge case" });
    expect([r.status, r.j.reopened, r.j.target.kind]).toEqual([202, true, "me"]);
    const st = await until(s, (x) => nodeOf(x, "b")?.state === "doing" && x);
    expect(nodeOf(st, "b").reopened).toBe(1);
    expect((await settled(s, r.j.id)).answer.text).toContain("The user reopened it: do it again.");
    const o = await post(s, { key: "todo:d", text: "fine, just noting", redo: false });
    expect([o.status, o.j.reopened]).toEqual([202, undefined]);
    await settled(s, o.j.id);
    expect(nodeOf(await stateOf(c, s), "d").state).toBe("done");
    const d = await post(s, { key: "todo:c", text: "x", redo: false });
    expect([d.status, d.j.code]).toEqual([409, "feedback_dropped"]);
  }, 30_000);

  test("refusals", async () => {
    const codes = async (body: Record<string, unknown>) => { const r = await post(s, body); return [r.status, r.j.code]; };
    // (Stage 12.2e) a workflow's node: none here (no such run), a to-do node handed to a run not started
    expect(await codes({ key: "wf:wf1:lint", text: "x" })).toEqual([404, "feedback_no_node"]);
    expect(await codes({ key: "wf:lint", text: "x" })).toEqual([400, "feedback_bad_key"]);
    expect(await codes({ key: "todo:f", text: "x" })).toEqual([409, "feedback_no_owner"]);
    expect(await codes({ key: "todo:a", text: "x", to: "elsewhere" })).toEqual([400, "feedback_bad_body"]);
    expect(await codes({ key: "todo:e", text: "x" })).toEqual([409, "feedback_no_owner"]);
    expect(await codes({ key: "todo:zz", text: "x" })).toEqual([404, "feedback_no_node"]);
    expect(await codes({ key: "agent:subagent:99999", text: "x" })).toEqual([404, "feedback_no_node"]);
    expect(await codes({ key: "bogus", text: "x" })).toEqual([400, "feedback_bad_key"]);
    expect(await codes({ key: "todo:a", text: "  " })).toEqual([400, "feedback_text_required"]);
    expect(await codes({ key: "todo:a", text: "x".repeat(4001) })).toEqual([400, "feedback_too_long"]);
    expect(await codes({ key: "todo:a", text: "x", when: "now" })).toEqual([400, "feedback_bad_body"]);
    expect(await codes({ key: "todo:a", text: "x", redo: "yes" })).toEqual([400, "feedback_bad_body"]);
    const noId = await c.post(`/api/sessions/${s}/feedback`, { key: "todo:a", text: "x" });
    expect([noId.status, noId.j.code]).toEqual([400, "bad_request_id"]);
    expect((await c.post(`/api/sessions/999999/feedback`, { key: "todo:a", text: "x", requestId: "g" })).status).toBe(404);
  });
});

describe("a subagent", () => {
  let p = "", kid = "";
  beforeAll(async () => {
    p = await newSession(c);
    await tool(c, p, "subagent", { action: "spawn", name: "kid", message: "hello" });
    kid = await until(p, (st) => (st.subagents ?? []).find((x: any) => x.name === "kid")?.id);
    await until(p, (st) => !st.busy && reports(st).length === 1);
    await plan(p, [{ id: "k", title: "build", by: { subagent: "kid" }, state: "done" }]);
  }, 40_000);

  test("its step's feedback: reopened (open, handed), a new run in the idle child, answered; the parent is told and shows its card", async () => {
    const r = await post(p, { key: "todo:k", text: "rebuild with -O2" });
    expect([r.status, r.j.target, r.j.delivery, r.j.reopened]).toEqual([202, { kind: "subagent", name: "kid", sessionId: kid }, "now", true]);
    const it = await settled(p, r.j.id);
    expect([it.state, it.answer.sessionId]).toEqual(["answered", kid]);
    expect(it.answer.text).toStartWith(`stub reply: [piayn] The user's feedback on the work you were given (step k "build"): rebuild with -O2`);
    // the child: its card (from the parent), then its answer; (Stage 12.3e) its state's mirror of where it stands
    const ks = await stateOf(c, kid);
    expect(cards(ks)).toEqual([expect.objectContaining({ feedback: r.j.id, step: "k", text: "rebuild with -O2", fromId: p, reopened: true })]);
    expect(ks.feedbackGot).toEqual({ [`${p}:${r.j.id}`]: { state: "answered", at: it.at, takenAt: it.takenAt, answeredAt: it.answer.at } });
    expect(JSON.stringify(ks.feedbackGot)).not.toContain("rebuild");
    // the parent: its display card, the node handed again, the report of the answer
    const ps = await until(p, (st) => !st.busy && reports(st).length === 2 && st);
    expect(cards(ps)).toEqual([expect.objectContaining({ feedback: r.j.id, step: "k", to: { kind: "subagent", name: "kid", sessionId: kid } })]);
    expect(nodeOf(ps, "k").state).toBe("open");
    expect(reports(ps)[1].text).toStartWith(`[subagent kid answered the user's feedback on step k, no reply needed; update your plan or notes if it changes them] The user wrote: "rebuild with -O2"\n<subagent-answer>\nstub reply:`);
  }, 30_000);

  test("its card's feedback with tellParent false: answered, nothing told to the parent", async () => {
    const before = reports(await stateOf(c, p)).length;
    const r = await post(p, { key: `agent:subagent:${kid}`, text: "just a note", tellParent: false });
    expect([r.status, r.j.target.name]).toEqual([202, "kid"]);
    expect((await settled(p, r.j.id)).state).toBe("answered");
    await Bun.sleep(300); // (the courier gathers 50 ms here: a report would be there by now)
    expect(reports(await stateOf(c, p)).length).toBe(before);
  }, 30_000);

  test("while the child works: \"after\" queues it as a followUp, \"pause\" as a steer; both answered once its work ends", async () => {
    const g = gate(join(tmp, "home", "workspace"), "kid-busy");
    await send(c, kid, g.hold);
    await until(kid, (st) => st.busy && st.items.some((x: any) => x.type === "assistant" && x.live));
    const a = await post(p, { key: `agent:subagent:${kid}`, text: "after you finish", when: "after", tellParent: false });
    const b = await post(p, { key: `agent:subagent:${kid}`, text: "at your next pause", tellParent: false });
    expect([a.j.delivery, b.j.delivery]).toEqual(["followUp", "steer"]);
    const q = await until(kid, (st) => { const qd = st.items.filter((i: any) => i.queued); return qd.length === 2 && qd; });
    expect(q.map((i: any) => [i.mode, i.text.split(": ").pop()])).toEqual([["followUp", "after you finish"], ["steer", "at your next pause"]]);
    // (Stage 12.3e) the child's mirror: both sent while they wait
    const got = (st: any) => [a.j.id, b.j.id].map((f) => st.feedbackGot?.[`${p}:${f}`]?.state);
    expect(got(await stateOf(c, kid))).toEqual(["sent", "sent"]);
    // (D332) each goes out under a person's request id, which its follower sleeps on (no invocation while it waits)
    const recs = (await c.get("/api/debug/tasks?kind=piayn.feedback-follower")).j.records as any[];
    const keys = [`person:feedback:r${rid - 1}`, `person:feedback:r${rid}`];
    expect(keys.map((k) => [mcpOrigin(k), recs.some((x) => x.status === "sleeping" && JSON.stringify(x.signals).includes(k))])).toEqual([["person", true], ["person", true]]);
    g.open();
    expect([(await settled(p, a.j.id)).state, (await settled(p, b.j.id)).state]).toEqual(["answered", "answered"]);
    expect(got(await stateOf(c, kid))).toEqual(["answered", "answered"]);
  }, 40_000);

  test("another session reaches no child of this one; a deleted child is refused (send it to this session's agent)", async () => {
    const other = await newSession(c);
    const r = await post(other, { key: `agent:subagent:${kid}`, text: "x" });
    expect([r.status, r.j.code]).toEqual([404, "feedback_no_node"]);
    expect((await list(other)).length).toBe(0);
    expect((await c.post(`/api/sessions/${kid}/delete`, {})).status).toBe(200);
    const g = await post(p, { key: "todo:k", text: "x" });
    expect([g.status, g.j.code, g.j.params]).toEqual([409, "feedback_target_gone", { name: "kid" }]);
    // (Stage 12.2e) the alternative: to this session's agent, told what it is about; nothing reopened
    const m = await post(p, { key: "todo:k", text: "pick it up yourself", to: "main" });
    expect([m.status, m.j.target, m.j.toMain, m.j.reopened]).toEqual([202, { kind: "me", sessionId: p }, true, undefined]);
    const it = await settled(p, m.j.id);
    expect([it.key, it.toMain, it.target]).toEqual(["todo:k", true, { kind: "me" }]);
    expect(it.answer.text).toStartWith(`stub reply: [piayn] The user's feedback on your to-do step k "build" (handed to subagent kid), sent to you instead: pick it up yourself`);
  }, 30_000);
});

describe("a team member", () => {
  test("its card's feedback: answered; its lead is told as a team answer", async () => {
    expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
    const lead = await newSession(c);
    await tool(c, lead, "team", { action: "start", name: "mate", message: "hi" });
    const mate = await until(lead, (st) => !st.busy && st.team?.members?.[0]?.status === "idle" && st.team.members[0].id);
    const r = await post(lead, { key: `agent:team:${mate}`, text: "use the shared helper" });
    expect([r.status, r.j.target]).toEqual([202, { kind: "team", name: "mate", sessionId: mate }]);
    const it = await settled(lead, r.j.id);
    expect(it.answer.text).toContain("use the shared helper");
    const told = await until(lead, (st) => !st.busy && st.items.find((x: any) => x.type === "team-message" && x.from === "mate" && String(x.lead ?? "").includes("feedback")));
    expect(told.note).toBe("answer");
    expect(told.lead).toStartWith(`The user sent team member "mate" feedback on its work: "use the shared helper".`);
  }, 40_000);
});

describe("a restart while it waits", () => {
  test("the follower goes on after the restart: answered once", async () => {
    const h2 = join(tmp, "home-restart");
    let s2 = await startServer({ home: h2, seedProject: true, env: ENV });
    try {
      let c2 = client(s2.base);
      const g = gate(join(h2, "workspace"), "restart");
      const s = String((await c2.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
      await tool(c2, s, "todo", { set: [{ id: "a", title: "read", state: "doing" }] });
      // (Stage 12.3e) a subagent held at work too: its feedback waits in it across the restart
      await tool(c2, s, "subagent", { action: "spawn", name: "kid", message: g.hold });
      const kid = await pollState(c2, s, (st) => (st.subagents ?? []).find((x: any) => x.name === "kid")?.id, { ms: 20_000 });
      await pollState(c2, kid, (st) => st.busy && st.items.some((x: any) => x.type === "assistant" && x.live), { ms: 20_000 });
      await c2.post(`/api/sessions/${s}/messages`, { text: g.hold });
      await pollState(c2, s, (st) => st.busy && st.items.some((x: any) => x.type === "assistant" && x.live), { ms: 20_000 });
      const r = await post(s, { key: "todo:a", text: "after the restart", when: "after" }, c2);
      expect([r.status, r.j.delivery]).toEqual([202, "followUp"]);
      const k = await post(s, { key: `agent:subagent:${kid}`, text: "the child after the restart", when: "after", tellParent: false }, c2);
      expect([k.status, k.j.delivery]).toEqual([202, "followUp"]);
      await pollState(c2, s, (st) => st.items.some((i: any) => i.queued), { ms: 20_000 });
      await pollState(c2, kid, (st) => st.items.some((i: any) => i.queued), { ms: 20_000 });
      expect((await stateOf(c2, kid)).feedbackGot).toEqual({ [`${s}:${k.j.id}`]: { state: "sent", at: expect.any(Number) } });
      await s2.stop();
      g.open();
      s2 = await startServer({ home: h2, env: ENV });
      c2 = client(s2.base);
      const it = await settled(s, r.j.id, c2, 30_000);
      expect([it.state, it.answer.text]).toEqual(["answered", expect.stringContaining("after the restart")]);
      const ik = await settled(s, k.j.id, c2, 30_000);
      expect((await stateOf(c2, kid)).feedbackGot).toEqual({ [`${s}:${k.j.id}`]: { state: "answered", at: ik.at, takenAt: ik.takenAt, answeredAt: ik.answer.at } });
      const st = await pollState(c2, s, (x) => !x.busy && x, { ms: 20_000 });
      expect(cards(st).length).toBe(2); // (its own step's message, and the display card of the child's)
      expect((await list(s, undefined, c2)).length).toBe(2);
    } finally { await s2.stop(); }
  }, 90_000);
});
