// The stall watch (Stage 5.0g, D265; src/stall.ts stallStep and helpers, src/features/stall-watch.ts, src/subagents.ts
// tellStalled / putReports): the pure core (told once a quiet spell, a new spell after progress, a wait for a person or a
// provider's limit is no quiet time, a message starts the wait over, a call's own timeout, a stored mark after a
// restart, output counts as progress), then over HTTP with the stub model: a subagent at work with no progress is
// reported to its idle parent once (which starts a run), and once more after it made progress and stalled again. Run:
//   bun test tests/stall-watch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { LiveDoc } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { refuse } from "../src/refusal.ts";
import { callTimeoutMs, clock, progressPrint, stallStep, waitingOn, type StallItem } from "../src/stall.ts";
import { stalledText } from "../src/subagents.ts";
import { TeamDoc, teamStalledText } from "../src/teams.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, pollState, stateOf, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

const MIN = 60_000;
const SOFT = 30 * MIN;

describe("the pure core", () => {
  const item = (o: Partial<StallItem> = {}): StallItem => ({ key: "7", print: "p", lastAt: 0, ...o });

  test("told once a quiet spell; progress starts a new spell; marks while stalled", () => {
    let s = stallStep({}, [item()], 0, SOFT);
    expect([s.tell, s.marks]).toEqual([[], []]);
    s = stallStep(s.seen, [item()], 29 * MIN, SOFT);
    expect(s.tell).toEqual([]);
    s = stallStep(s.seen, [item()], 31 * MIN, SOFT);
    expect(s.tell).toEqual([{ key: "7", since: 0, quiet: 31 * MIN, mark: { since: 0, told: true, print: "p" } }]);
    expect(s.marks).toEqual([{ key: "7", since: 0 }]);
    // the mark stored (the watch writes it with the news): not told again, still marked
    const stored = s.tell[0]!.mark;
    s = stallStep(s.seen, [item({ stored })], 50 * MIN, SOFT);
    expect([s.tell, s.marks]).toEqual([[], [{ key: "7", since: 0 }]]);
    // progress (another print): a new spell from now, told again 30 min later
    s = stallStep(s.seen, [item({ stored, print: "q" })], 51 * MIN, SOFT);
    expect([s.tell, s.marks]).toEqual([[], []]);
    s = stallStep(s.seen, [item({ stored, print: "q" })], 81 * MIN, SOFT);
    expect(s.tell.map((t) => [t.since, t.quiet])).toEqual([[51 * MIN, 30 * MIN]]);
    // one no longer at work leaves what was seen
    expect(stallStep(s.seen, [], 82 * MIN, SOFT).seen).toEqual({});
  });

  test("a wait for a person or a provider's limit is no stall and no quiet time; a message starts the wait over", () => {
    let s = stallStep({}, [item()], 0, SOFT);
    for (let m = 1; m <= 40; m++) s = stallStep(s.seen, [item({ paused: true })], m * MIN, SOFT);
    expect(s.tell).toEqual([]);
    // the wait ended a minute ago: quiet for 1 min, not 41
    s = stallStep(s.seen, [item()], 41 * MIN, SOFT);
    expect([s.tell, s.marks]).toEqual([[], []]);
    expect(stallStep(s.seen, [item()], 71 * MIN, SOFT).tell.map((t) => t.since)).toEqual([40 * MIN]);
    // a message to it at 20 min: the spell starts then
    let m = stallStep({}, [item()], 0, SOFT);
    m = stallStep(m.seen, [item({ askedAt: 20 * MIN })], 31 * MIN, SOFT);
    expect(m.tell).toEqual([]);
    expect(stallStep(m.seen, [item({ askedAt: 20 * MIN })], 50 * MIN, SOFT).tell.map((t) => t.since)).toEqual([20 * MIN]);
    // the transcript's own last activity counts too
    expect(stallStep(m.seen, [item({ lastAt: 25 * MIN })], 50 * MIN, SOFT).tell).toEqual([]);
  });

  test("a call with its own timeout (3600 s) is not told at 30 min, only past its timeout", () => {
    let s = stallStep({}, [item({ timeoutMs: 3600_000 })], 0, SOFT);
    s = stallStep(s.seen, [item({ timeoutMs: 3600_000 })], 31 * MIN, SOFT);
    expect([s.tell, s.marks]).toEqual([[], []]);
    expect(stallStep(s.seen, [item({ timeoutMs: 3600_000 })], 61 * MIN, SOFT).tell.length).toBe(1);
  });

  test("after a restart (nothing seen yet) a stored told mark goes on, whatever the print: marked at once, not told twice", () => {
    const stored = { since: 5 * MIN, told: true as const, print: "p" };
    const s = stallStep({}, [item({ stored })], 90 * MIN, SOFT);
    expect([s.tell, s.marks, s.seen]).toEqual([[], [{ key: "7", since: 5 * MIN }], { "7": { print: "p", at: 5 * MIN } }]);
    // (Stage 5.6a, D291) another print (a restart changes the generation's attempt, no progress): the same spell
    const t = stallStep({}, [item({ stored, print: "x" })], 90 * MIN, SOFT);
    expect([t.tell, t.marks, t.seen]).toEqual([[], [{ key: "7", since: 5 * MIN }], { "7": { print: "x", at: 5 * MIN } }]);
    // progress since: its transcript's last activity or a message after the mark starts a new spell
    expect(stallStep({}, [item({ stored, print: "x", lastAt: 80 * MIN })], 90 * MIN, SOFT).marks).toEqual([]);
    expect(stallStep({}, [item({ stored, print: "x", askedAt: 70 * MIN })], 90 * MIN, SOFT).marks).toEqual([]);
    // the next look's print change is progress, as ever
    expect(stallStep(t.seen, [item({ stored, print: "y" })], 91 * MIN, SOFT).marks).toEqual([]);
    // (Stage 13.2c) a mark not told yet (its message did not go, or a crash hid that it did): the same spell, told
    // (Stage 13.3c) at the next look, if it still made no progress: before the restart it may have, by its output only
    const untold = { since: 5 * MIN, print: "p" };
    const u = stallStep({}, [item({ stored: untold })], 90 * MIN, SOFT);
    expect([u.tell, u.marks]).toEqual([[], [{ key: "7", since: 5 * MIN }]]);
    expect(stallStep(u.seen, [item({ stored: untold })], 91 * MIN, SOFT).tell.map((t) => t.since)).toEqual([5 * MIN]);
    const over = stallStep(u.seen, [item({ stored: untold, print: "q" })], 91 * MIN, SOFT);
    expect([over.tell, over.marks]).toEqual([[], []]);
    // (the same of a told one's entries since: a call whose output goes on is no stall)
    const v = stallStep({}, [item({ stored, lastAt: 40 * MIN })], 90 * MIN, SOFT);
    expect(v.tell).toEqual([]);
    expect(stallStep(v.seen, [item({ stored, lastAt: 40 * MIN, print: "q" })], 91 * MIN, SOFT).tell).toEqual([]);
    expect(stallStep(v.seen, [item({ stored, lastAt: 40 * MIN })], 91 * MIN, SOFT).tell.map((t) => t.since)).toEqual([40 * MIN]);
    // one from the future starts from now
    expect(stallStep({}, [item({ stored: { ...stored, since: 95 * MIN } })], 90 * MIN, SOFT).marks).toEqual([]);
  });

  test("the print follows a call's output, the run, the answer and compactions; what it waits on; a call's timeout", () => {
    const live = { run: { taskId: 3, turns: 1 }, generation: { attempt: 1 }, tools: [{ callId: "c1", name: "bash", status: "running", output: "ab" }] };
    const p = progressPrint(live);
    expect(progressPrint(structuredClone(live))).toBe(p);
    expect(progressPrint({ ...live, tools: [{ ...live.tools[0], output: "abc" }] })).not.toBe(p);
    expect(progressPrint({ ...live, tools: [{ ...live.tools[0], droppedBytes: 9 }] })).not.toBe(p);
    expect(progressPrint({ ...live, run: { taskId: 4, turns: 1 } })).not.toBe(p);
    expect(progressPrint({ ...live, generation: { attempt: 1, message: { content: "x" } } })).not.toBe(p);
    expect(progressPrint({ ...live, compactions: [{}] })).not.toBe(p);
    expect([waitingOn(live), waitingOn({ generation: { attempt: 2, retry: { at: 1, error: "x" } } }), waitingOn({})])
      .toEqual([{ what: "its bash call", callId: "c1" }, { what: "a retry of its model request" }, { what: "its model" }]);
    const entries = [{ model: [{ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "x", timeout: 3600 } }, { type: "toolCall", id: "c2", name: "bash", arguments: { command: "y" } }] }] }];
    expect([callTimeoutMs(entries, "c1"), callTimeoutMs(entries, "c2"), callTimeoutMs(entries, undefined), callTimeoutMs(undefined, "c1")]).toEqual([3_600_000, undefined, undefined, undefined]);
    expect(clock(Date.UTC(2026, 0, 1, 14, 5))).toBe("14:05 UTC");
    expect(teamStalledText("rev", "9", 31 * MIN, "its bash call", Date.UTC(2026, 0, 1, 14, 5))).toBe('Team member "rev" (session 9) stalled: no progress for 31 min, waiting on its bash call since 14:05 UTC. Nothing was stopped: wait, send to it, or tell the user.');
    expect(stalledText("tests", 31 * MIN, "its bash call", Date.UTC(2026, 0, 1, 14, 5))).toBe("[subagent tests stalled: no progress for 31 min, waiting on its bash call since 14:05 UTC. Nothing was stopped and its report still comes by itself: wait, message it, or stop it]");
  });
});

cleanEnv();
const tmp = tmpHome("piayn-stall-");

// (Stage 13.2c) in-process: the lead's session takes no message as its member stalls
describe("a team member's stall a send gate holds", () => {
  test("not marked told until it went; the next look sends it, once (a crash before the mark too); one over meanwhile does not go", async () => {
    const dir = join(tmp, "inproc");
    mkdirSync(dir, { recursive: true });
    const agent: any = await A.openAgent({ stub: true, dbPath: join(dir, "s.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, teams: true, extensions: { isEnabled: (id: string) => id === "teams" } });
    const work = gate(dir, "stall-work");
    let shut = true, lead: any;
    const never = Promise.withResolvers<void>();
    const off = A.registerSendGate((cid: string) => (shut && lead && cid === String(lead.id) ? refuse(A.SendRefused, "spend_daily_limit", "the day's limit", { status: 409, extra: { until: never.promise } }) : undefined));
    try {
      agent.harness.resume();
      const conv: any = await A.createSession(agent, { id: "p1", path: dir });
      const { id } = await A.sendMessage(conv, `STUB_TOOL:team ${JSON.stringify({ action: "start", name: "mate", message: "hi" })}`) as any;
      await (await agent.harness.submission(Number(id), A.context)).wait(A.context);
      const rec = async () => ((await agent.harness.snapshot(TeamDoc, conv.id, A.context)) as any).members.mate;
      const mate = String((await rec()).sessionId);
      const items = async () => (await summarizedState(conv)).items as any[];
      await poll("its answer at the lead", async () => (await items()).some((x) => x.type === "team-message" && x.note === "answer"));
      await A.sendMessage(await agent.harness.conversation(Number(mate), A.context), work.hold);
      const live = () => agent.harness.snapshot(LiveDoc, Number(mate), A.context) as Promise<any>;
      await poll("the member at work", async () => (await live())?.generation?.message);
      let print = "";
      await poll("its answer waits", async () => { const p = progressPrint(await live()); const same = p === print; print = p; return same; }, { every: 100 });
      const since = Date.now();
      const news = (o: { since?: number; print?: string } = {}) => [{ name: "mate", sessionId: mate, quiet: 31 * MIN, on: "its model", mark: { since: o.since ?? since, told: true as const, print: o.print ?? print } }];
      const stalls = async () => (await items()).filter((x) => x.type === "team-message" && x.note === "stalled").length;
      lead = conv;
      expect(await agent.tellTeamStalled(String(conv.id), news())).toEqual([]);
      expect([(await rec()).stall, await stalls()]).toEqual([{ since, print }, 0]);
      // the gate opens: the next look's goes; told: not again
      shut = false;
      expect(await agent.tellTeamStalled(String(conv.id), news())).toEqual(["mate"]);
      expect([(await rec()).stall, await stalls()]).toEqual([{ since, told: true, print }, 1]);
      expect(await agent.tellTeamStalled(String(conv.id), news())).toEqual([]);
      // a crash between the send and the mark: sent again under the same id, there once
      await conv.commit(async (tx: any) => { delete (await tx.doc(TeamDoc, conv.id)).members.mate.stall.told; }, A.context);
      expect(await agent.tellTeamStalled(String(conv.id), news())).toEqual(["mate"]);
      expect([(await rec()).stall.told, await stalls()]).toEqual([true, 1]);
      // progress since the look, then its work stopped: neither is told
      expect(await agent.tellTeamStalled(String(conv.id), news({ since: since + 1, print: "older" }))).toEqual([]);
      await A.stopSession(await agent.harness.conversation(Number(mate), A.context));
      await poll("the member stopped", async () => (await live())?.run === undefined);
      expect(await agent.tellTeamStalled(String(conv.id), news({ since: since + 2 }))).toEqual([]);
      expect(await stalls()).toBe(1);
    } finally { off(); work.open(); await agent.harness.close(A.context).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 60_000);
});

describe("over HTTP (stub server)", () => {
  const fakeHome = join(tmp, "fake-home");
  mkdirSync(fakeHome, { recursive: true });
  // a child at work counts as stalled after STALLED ms (Stage 7.8c: 1 s, was 1.5 s; Stage 10.6ay: 600 ms — still many
  // times a child's own start, its model's turn and its bash call starting, so no start counts as a stall); the watch
  // looks every 100 ms. QUIET: "nothing more comes" is checked that long, more than the stalled time and a look.
  const STALLED = 600, QUIET = STALLED + 200;
  const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_SUBAGENT_STALLED_MS: String(STALLED), PIAYN_STALL_LOOK_MS: "100" };
  let srv: Srv, c: Client;
  beforeAll(async () => {
    srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: ENV });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
  }, 30_000);
  afterAll(async () => { await srv?.stop(); });
  const state = (id: string) => stateOf(c, id);
  const until = <T>(id: string, pick: (st: any) => T, ms = 20_000) => pollState(c, id, pick, { ms, every: 30 });
  /** Each report of the parent's transcript, one per child and message: [name, status]. */
  const told = (st: any): [string, string][] => (st.items ?? []).filter((x: any) => x.type === "subagent-report").flatMap((x: any) => x.reports.map((r: any) => [r.name, r.status]));
  const stalledOf = (st: any, name: string) => (st.items ?? []).filter((x: any) => x.type === "subagent-report" && x.text.includes(`[subagent ${name} stalled: no progress for `)).length;
  const bash = (command: string, timeout?: number) => `STUB_CALLS:${JSON.stringify([["bash", { command, ...(timeout ? { timeout } : {}) }]])}`;
  const rowOf = async (cl: Client, id: string) => (await cl.get("/api/sessions")).j.sessions.find((r: any) => r.id === id);
  /** (Stage 5.6a) The subagent tool's list of every child of `parent`, called by its agent (it waits for the answer). */
  const listAll = async (parent: string): Promise<string> => {
    const tools = (s: any) => (s.items ?? []).filter((x: any) => x.type === "tool" && x.name === "subagent");
    const before = tools(await state(parent)).length;
    expect((await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "list", name: "all" })}` })).status).toBe(202);
    const t = await until(parent, (s) => { const t = tools(s); return t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
    return String(t.output);
  };
  /** (Stage 5.6a) The parent's session on the subagents board. */
  const boardOf = async (parent: string) => { const b = (await c.get("/api/subagents/board")).j; return { now: b.now, s: b.sessions.find((s: any) => s.id === parent) }; };

  test("a stalled child is told to its idle parent once (a run starts); progress, then a new stall, is told again", async () => {
    const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    const parent = String(r.j.id);
    // one sleeps (no output: no progress); the other writes some output once its first stall was told (Stage 5.4d: it
    // waits for a gate the test opens then, not for 3 s; more than the 128 characters the bash tool's masker holds
    // back), then sleeps (a new spell)
    const talk = gate(join(tmp, "home", "workspace"), "talker");
    const spawns = [["subagent", { action: "spawn", name: "sleeper", message: bash(`sleep 30.${TAG}`) }], ["subagent", { action: "spawn", name: "talker", message: bash(`${talk.cmd}; seq 1 300; sleep 30.${TAG}`) }]];
    expect((await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_CALLS:${JSON.stringify(spawns)}` })).status).toBe(202);
    await until(parent, (s) => stalledOf(s, "talker") >= 1, 30_000);
    talk.open();
    const st = await until(parent, (s) => !s.busy && stalledOf(s, "sleeper") >= 1 && stalledOf(s, "talker") >= 2 && s, 30_000);
    // the idle parent's model read the news (a run started: the stub echoes it)
    expect(st.items.some((x: any) => x.type === "assistant" && String(x.text).startsWith("stub reply: [subagent ") && String(x.text).includes(" stalled: no progress for "))).toBe(true);
    // a while longer (more than the stalled time and a look): the sleeper still once, the talker twice
    await Bun.sleep(QUIET);
    const after = await state(parent);
    expect([stalledOf(after, "sleeper"), stalledOf(after, "talker")]).toEqual([1, 2]);
    expect(told(after).filter(([, s]) => s === "stalled").length).toBe(3);
    const text = after.items.find((x: any) => x.type === "subagent-report" && x.text.includes("[subagent sleeper stalled")).text;
    expect(text).toMatch(/\[subagent sleeper stalled: no progress for \d+ s, waiting on its bash call since \d\d:\d\d UTC\. Nothing was stopped and its report still comes by itself: wait, message it, or stop it\]/);
    await waitLog(srv, `session ${parent}: subagent sleeper stalled (no progress), its parent told`);
    // nothing was stopped: both still work
    const kids = (after.subagents ?? []).map((s: any) => s.status);
    expect(kids).toEqual(["working", "working"]);
    // (Stage 5.0j) the parent's list row and its Running now row name the stalled subagents
    const row = async () => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === parent);
    expect([...(await row()).stalledAgents].sort()).toEqual(["sleeper", "talker"]);
    expect((await row()).stalled).toBeUndefined();
    const rn = (await c.get("/api/running")).j.sessions.find((r: any) => r.id === parent);
    expect([[...rn.stalledAgents].sort(), rn.linked]).toEqual([["sleeper", "talker"], true]);
    // (Stage 5.6a, D291) the board and the list say what the watch says, with since when
    const { s: bs } = await boardOf(parent);
    expect(bs.agents.map((a: any) => [a.name, typeof a.stalled])).toEqual([["sleeper", "number"], ["talker", "number"]]);
    // (Stage 11.9s, D600) the parent's linkedProgress carries the same mark (the map's cards)
    const lps = (await state(parent)).linkedProgress ?? {};
    expect(bs.agents.map((a: any) => lps[a.id]?.stalled)).toEqual(bs.agents.map((a: any) => a.stalled));
    const listed = await listAll(parent);
    expect(listed).toMatch(new RegExp(`^sleeper \\(session \\d+\\): working; .*; last activity \\d+ s ago; stalled: no progress since \\d\\d:\\d\\d UTC$`, "m"));
    expect(listed).toMatch(/^talker \(session \d+\): working; .*; stalled: no progress since \d\d:\d\d UTC$/m);
    for (const name of ["sleeper", "talker"]) {
      await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "stop", name })}` });
      await until(parent, (s) => !s.busy && (s.subagents ?? []).find((x: any) => x.name === name)?.status === "stopped");
    }
    // stopped: the marks go at once
    expect((await row()).stalledAgents).toBeUndefined();
  }, 60_000);

  // (Stage 5.6a, D291) one judgement: the board and list judged by the last activity alone (a call's own timeout unseen)
  test("(5.6a) the board and the list mark a stall only when the watch does: a call with its own timeout is none", async () => {
    const parent = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const spawns = [["subagent", { action: "spawn", name: "patient", message: bash(`sleep 30.${TAG}`, 60) }], ["subagent", { action: "spawn", name: "stuck", message: bash(`sleep 30.${TAG}`) }]];
    expect((await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_CALLS:${JSON.stringify(spawns)}` })).status).toBe(202);
    await poll("the watch marks stuck", async () => (await rowOf(c, parent))?.stalledAgents?.includes("stuck"), { ms: 30_000 });
    // patient's transcript quiet well past the stalled time (1.8 times it): still no mark, its call runs up to 60 s
    const { s } = await poll("patient quiet for 1.8 x STALLED", async () => { const b = await boardOf(parent); const p = b.s?.agents.find((a: any) => a.name === "patient"); return p?.state === "working" && p.lastAt && b.now - p.lastAt >= 1.8 * STALLED ? b : undefined; }, { ms: 20_000 });
    expect(s.agents.map((a: any) => [a.name, a.state, typeof a.stalled])).toEqual([["patient", "working", "undefined"], ["stuck", "working", "number"]]);
    const listed = await listAll(parent);
    expect(listed).toMatch(/^patient \(session \d+\): working; .*; last activity \d+ s ago$/m);
    expect(listed).toMatch(/^stuck \(session \d+\): working; .*; stalled: no progress since \d\d:\d\d UTC$/m);
    expect((await rowOf(c, parent)).stalledAgents).toEqual(["stuck"]);
    for (const name of ["patient", "stuck"]) {
      await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "stop", name })}` });
      await until(parent, (s) => !s.busy && (s.subagents ?? []).find((x: any) => x.name === name)?.status === "stopped");
    }
  }, 60_000);

  // (Stage 5.6a, D291, D265 supplement) the first look runs when the server starts; the stored spell goes on
  test("(5.6a) after a restart a stall told before it is marked again at once (the next look is 10 min away), not told twice", async () => {
    const h = join(tmp, "home-restart");
    const held = gate(join(tmp, "holds"), "held");
    let s2 = await startServer({ home: h, seedProject: true, env: ENV });
    try {
      let c2 = client(s2.base);
      const parent = String((await c2.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
      expect((await c2.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "held", message: held.hold })}` })).status).toBe(202);
      await pollState(c2, parent, (st) => !st.busy && stalledOf(st, "held") === 1, { ms: 30_000, every: 30 });
      await poll("marked before the restart", async () => (await rowOf(c2, parent))?.stalledAgents?.includes("held"), { ms: 10_000 });
      await s2.stop();
      s2 = await startServer({ home: h, env: { ...ENV, PIAYN_STALL_LOOK_MS: "600000" } });
      c2 = client(s2.base);
      await poll("marked again after the restart", async () => (await rowOf(c2, parent))?.stalledAgents?.includes("held"), { ms: 15_000 });
      expect(stalledOf(await stateOf(c2, parent), "held")).toBe(1);
    } finally { held.open(); await s2.stop(); }
  }, 90_000);

  test("(5.0i) a stalled team member is told to its lead once, as a team message from it; the relay count stays", async () => {
    const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    const lead = String(r.j.id);
    expect((await c.post(`/api/sessions/${lead}/messages`, { text: `STUB_TOOL:team ${JSON.stringify({ action: "start", name: "mate", message: "hi" })}` })).status).toBe(202);
    const mate = await until(lead, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "team-message" && x.note === "answer") && s.team?.members?.[0]?.id);
    // a person's command in the member (whoever starts its run, it is watched): no output, no progress
    expect((await c.post(`/api/sessions/${mate}/messages`, { text: bash(`sleep 30.${TAG}`) })).status).toBe(202);
    const stalls = (st: any) => (st.items ?? []).filter((x: any) => x.type === "team-message" && x.note === "stalled");
    const st = await until(lead, (s) => !s.busy && stalls(s).length === 1 && s, 30_000);
    expect(stalls(st)[0]).toMatchObject({ from: "mate", fromId: mate, to: "lead" });
    expect(stalls(st)[0].text).toMatch(new RegExp(`^Team member "mate" \\(session ${mate}\\) stalled: no progress for \\d+ s, waiting on its bash call since \\d\\d:\\d\\d UTC\\. Nothing was stopped: wait, send to it, or tell the user\\.$`));
    await Bun.sleep(QUIET);
    const after = await state(lead);
    expect(stalls(after).length).toBe(1);
    await waitLog(srv, `session ${lead}: team member mate stalled (no progress), its lead told`);
    // (Stage 5.0j) the member's own row says since when; its lead's row names nobody (one place, not counted twice)
    const rows = (await c.get("/api/sessions")).j.sessions;
    const mrow = rows.find((r: any) => r.id === mate), lrow = rows.find((r: any) => r.id === lead);
    expect([typeof mrow.stalled, mrow.stalled <= Date.now(), lrow.stalled, lrow.stalledAgents]).toEqual(["number", true, undefined, undefined]);
    expect((await c.get("/api/running")).j.sessions.find((r: any) => r.id === mate).stalled).toBe(mrow.stalled);
    expect((await c.post(`/api/sessions/${mate}/abort`, {})).status).toBe(200);
  }, 60_000);
  // (Stage 5.2i, was tests/workflows.test.ts' own server with these stall times) a workflow's node
  test("a stalled workflow node is told once per run: its parent gets one workflow report naming the node, not a subagent's", async () => {
    const parent = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const wf = (op: string, extra: Record<string, unknown> = {}) => `STUB_TOOL:subagent ${JSON.stringify({ action: "workflow", workflow: { op, ...extra } })}`;
    await c.post(`/api/sessions/${parent}/messages`, { text: wf("guide") });
    await until(parent, (g) => !g.busy && g.items.some((x: any) => x.type === "tool" && x.status === "done"));
    await c.post(`/api/sessions/${parent}/messages`, { text: wf("start", { nodes: [{ id: "slow", brief: bash(`sleep 6.${TAG}`), writes: ["scratch/**"] }] }) });
    const all = (st: any): string[] => (st.items ?? []).filter((x: any) => x.type === "subagent-report").map((r: any) => String(r.text ?? ""));
    const st = await until(parent, (s) => all(s).some((t) => t.startsWith("[workflow wf1: node slow stalled")) && s, 30_000);
    expect(all(st).find((t) => t.startsWith("[workflow wf1: node slow stalled"))).toMatch(/^\[workflow wf1: node slow stalled: no progress for \d+ s, waiting on .+ since \d\d:\d\d UTC\. Nothing was stopped and the run's report still comes by itself: wait, send the node more \(op send\), or cancel it\]/);
    expect(all(st).some((t) => t.startsWith("[subagent wf1-slow"))).toBe(false);
    await c.post(`/api/sessions/${parent}/workflows/wf1/cancel`, {});
  }, 60_000);
});
