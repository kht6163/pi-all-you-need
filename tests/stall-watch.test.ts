// The stall watch (Stage 5.0g, D265; src/stall.ts stallStep and helpers, src/features/stall-watch.ts, src/subagents.ts
// tellStalled / putReports): the pure core (told once a quiet spell, a new spell after progress, a wait for a person or a
// provider's limit is no quiet time, a message starts the wait over, a call's own timeout, a stored mark after a
// restart, output counts as progress), then over HTTP with the stub model: a subagent at work with no progress is
// reported to its idle parent once (which starts a run), and once more after it made progress and stalled again. Run:
//   bun test tests/stall-watch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { callTimeoutMs, clock, progressPrint, stallStep, waitingOn, type StallItem } from "../src/stall.ts";
import { stalledText } from "../src/subagents.ts";
import { teamStalledText } from "../src/teams.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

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

  test("after a restart (nothing seen yet) a stored mark with the same print goes on: not told twice", () => {
    const stored = { since: 5 * MIN, told: true as const, print: "p" };
    const s = stallStep({}, [item({ stored })], 90 * MIN, SOFT);
    expect([s.tell, s.marks, s.seen]).toEqual([[], [{ key: "7", since: 5 * MIN }], { "7": { print: "p", at: 5 * MIN } }]);
    // another print (it moved on before the restart): a new spell from now
    const t = stallStep({}, [item({ stored, print: "x" })], 90 * MIN, SOFT);
    expect([t.tell, t.marks]).toEqual([[], []]);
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

describe("over HTTP (stub server)", () => {
  cleanEnv();
  const tmp = tmpHome("piayn-stall-");
  const fakeHome = join(tmp, "fake-home");
  mkdirSync(fakeHome, { recursive: true });
  // a child at work counts as stalled after 1.5 s; the watch looks every 200 ms
  const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_SUBAGENT_STALLED_MS: "1500", PIAYN_STALL_LOOK_MS: "200" };
  let srv: Srv, c: Client;
  beforeAll(async () => {
    srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: ENV });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
  }, 30_000);
  afterAll(async () => { await srv?.stop(); });
  const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
  async function until<T>(id: string, pick: (st: any) => T, ms = 20_000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const st = await state(id);
      const v = pick(st);
      if (v) return v;
      if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(st).slice(-1500)}`);
      await Bun.sleep(30);
    }
  }
  /** Each report of the parent's transcript, one per child and message: [name, status]. */
  const told = (st: any): [string, string][] => (st.items ?? []).filter((x: any) => x.type === "subagent-report").flatMap((x: any) => x.reports.map((r: any) => [r.name, r.status]));
  const stalledOf = (st: any, name: string) => (st.items ?? []).filter((x: any) => x.type === "subagent-report" && x.text.includes(`[subagent ${name} stalled: no progress for `)).length;
  const bash = (command: string) => `STUB_CALLS:${JSON.stringify([["bash", { command }]])}`;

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
    // a while longer: the sleeper still once, the talker twice
    await Bun.sleep(1500);
    const after = await state(parent);
    expect([stalledOf(after, "sleeper"), stalledOf(after, "talker")]).toEqual([1, 2]);
    expect(told(after).filter(([, s]) => s === "stalled").length).toBe(3);
    const text = after.items.find((x: any) => x.type === "subagent-report" && x.text.includes("[subagent sleeper stalled")).text;
    expect(text).toMatch(/\[subagent sleeper stalled: no progress for \d+ s, waiting on its bash call since \d\d:\d\d UTC\. Nothing was stopped and its report still comes by itself: wait, message it, or stop it\]/);
    expect(srv.log()).toContain(`session ${parent}: subagent sleeper stalled (no progress), its parent told`);
    // nothing was stopped: both still work
    const kids = (after.subagents ?? []).map((s: any) => s.status);
    expect(kids).toEqual(["working", "working"]);
    // (Stage 5.0j) the parent's list row and its Running now row name the stalled subagents
    const row = async () => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === parent);
    expect([...(await row()).stalledAgents].sort()).toEqual(["sleeper", "talker"]);
    expect((await row()).stalled).toBeUndefined();
    const rn = (await c.get("/api/running")).j.sessions.find((r: any) => r.id === parent);
    expect([[...rn.stalledAgents].sort(), rn.linked]).toEqual([["sleeper", "talker"], true]);
    for (const name of ["sleeper", "talker"]) {
      await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "stop", name })}` });
      await until(parent, (s) => !s.busy && (s.subagents ?? []).find((x: any) => x.name === name)?.status === "stopped");
    }
    // stopped: the marks go at once
    expect((await row()).stalledAgents).toBeUndefined();
  }, 60_000);

  test("(5.0i) a stalled team member is told to its lead once, as a team message from it; the relay count stays", async () => {
    const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    const lead = String(r.j.id);
    expect((await c.post(`/api/sessions/${lead}/messages`, { text: `STUB_TOOL:team ${JSON.stringify({ action: "start", name: "mate", message: "hi" })}` })).status).toBe(202);
    const mate = await until(lead, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "team-message" && x.note === "answer") && s.team?.members?.[0]?.id);
    // a person's command in the member (whoever starts its run, it is watched): no output, no progress; (a person
    // wrote: the relay count is 0, and the stall's message leaves it so)
    expect((await c.post(`/api/sessions/${mate}/messages`, { text: bash(`sleep 30.${TAG}`) })).status).toBe(202);
    const relay = (await state(lead)).team.relay.sent;
    expect(relay).toBe(0);
    const stalls = (st: any) => (st.items ?? []).filter((x: any) => x.type === "team-message" && x.note === "stalled");
    const st = await until(lead, (s) => !s.busy && stalls(s).length === 1 && s, 30_000);
    expect(stalls(st)[0]).toMatchObject({ from: "mate", fromId: mate, to: "lead" });
    expect(stalls(st)[0].text).toMatch(new RegExp(`^Team member "mate" \\(session ${mate}\\) stalled: no progress for \\d+ s, waiting on its bash call since \\d\\d:\\d\\d UTC\\. Nothing was stopped: wait, send to it, or tell the user\\.$`));
    await Bun.sleep(1500);
    const after = await state(lead);
    expect([stalls(after).length, after.team.relay.sent]).toEqual([1, relay]);
    expect(srv.log()).toContain(`session ${lead}: team member mate stalled (no progress), its lead told`);
    // (Stage 5.0j) the member's own row says since when; its lead's row names nobody (one place, not counted twice)
    const rows = (await c.get("/api/sessions")).j.sessions;
    const mrow = rows.find((r: any) => r.id === mate), lrow = rows.find((r: any) => r.id === lead);
    expect([typeof mrow.stalled, mrow.stalled <= Date.now(), lrow.stalled, lrow.stalledAgents]).toEqual(["number", true, undefined, undefined]);
    expect((await c.get("/api/running")).j.sessions.find((r: any) => r.id === mate).stalled).toBe(mrow.stalled);
    expect((await c.post(`/api/sessions/${mate}/abort`, {})).status).toBe(200);
  }, 60_000);
});
