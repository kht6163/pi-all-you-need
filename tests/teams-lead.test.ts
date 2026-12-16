// The team lead (Stage 9.5d, D450; after pi-pocket (MIT) #467 / #468 as its 0.33 line 51eca0ee / c86c76fc corrected
// it): the team_lead section (order 71) and a member's worker lines, end to end over HTTP with the stub model
// (STUB_SECTION echoes a section in effect). One server, one project, the "teams" switch on (off by default); the
// "team-lead" switch is on by default. The server decides who leads, not the model:
// - a session the user talks to: LEAD_TEXT (bytes pinned); a team member, a subagent (read-only too), PiP, a session in
//   plan mode: none; plan mode off again: back.
// - a member's team section ends with WORKER_TEXT (bytes pinned); the lead's team section is as before.
// - "team-lead" off: no team_lead, a member's team section as before; "teams" off: no team_lead whatever team-lead says.
// - (Stage 9.5e) team stop: the lead stops a member at work (held by a gate): its run aborted, the lead's message
//   queued there withdrawn, the reason in its transcript (a note) and in the lead's list; no report comes for what was
//   stopped, nothing counted; a message after it is answered as before. A member's stop, an unknown name and an idle
//   member are refused or do nothing.
// Run: bun run t tests/teams-lead.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { LEAD_TEXT, WORKER_TEXT } from "../src/teams.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, runTools, send, stateOf, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

setDefaultTimeout(30_000); // (Stage 12.3x) twice its waits' longest cap (15 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-teams-lead-");
let srv: Srv, c: Client;
/** The project's folder (TEST_PROJECT): the gates' flags go there. */
const WS = join(tmp, "home", "workspace");
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: { PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_TEAM_GATE_MS: "1000" } });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
}, 40_000);
afterAll(async () => { await srv?.stop(); });

/** The model bytes, as pinned (a change here is a change of every lead's prompt: say it in the commit, D450). (Stage
 * 10.9h, D543: the "Answer first" line as pi-pocket (MIT) 0.33.1 4d584ebd / 800ccd67 says it: delegate in the same turn.
 * Stage 12.6e, D654: the criteria, side by side only what shares no decisions, one deliverable per member, a verifier.) */
const LEAD_BYTES = `You lead: the user talks to you, and members do the long work.
- Answer first (after 1 or 2 quick reads if you are not sure of live facts): say in 1 or 2 lines what you will do, then call the team tool's start in the same turn, before you end it. Name each member, its task, its checks, and a rough time; for a UI or a feature, also the criteria that decide it is done.
- Stay free: hand real work (more than a few quick tool calls) to a member, briefed with the checks to run, then end your turn; the user can follow and steer it. Parts that share no decisions (separate files, no common design choice) go to members side by side; a step the next one waits on that takes a few calls, do yourself. One deliverable per member: split a long job into members one after another.
- Read each answer before you report. Do not run a member's checks again, and add no review, audit, or test run the user did not ask for. When you named criteria, a member's report is a claim: before you call the work done, have a read-only verifier subagent judge each criterion pass or fail with its check commands (checks); say what it costs.`;
const WORKER_BYTES = "Do the task your lead gives you; its newest message wins. Run the checks it names (none named: the ones that cover your change) once, and again only after a change they cover. Add no review, audit, or test run of your own. Before your final answer, send the lead only a blocker or a changed expectation that affects its next decision.";

/** The session's answer to STUB_SECTION:<key> ("(none)": not in effect). */
async function section(id: string, key: string): Promise<string> {
  const want = `${key}=`;
  const mine = (st: any) => (st.items ?? []).filter((x: any) => x.type === "assistant" && String(x.text ?? "").startsWith(want));
  const before = mine(await stateOf(c, id)).length;
  await send(c, id, `STUB_SECTION:${key}`);
  const st = await pollState(c, id, (s) => !s.busy && mine(s).length > before && s, { ms: 15_000 });
  return String(mine(st).at(-1).text).slice(want.length);
}
const switchTo = async (id: string, on: boolean | null) => expect((await c.post("/api/extensions", { id, on })).status).toBe(200);
/** The session id a tool's answer names ("(session N"). */
const sidOf = (t: any) => /\(session (\d+)/.exec(String(t.output))?.[1] ?? "";
/** The lead starts member `name` and waits until its first answer came back (the lead idle again). */
async function startMember(lead: string, name: string): Promise<string> {
  const [t] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "start", name, message: "hello" })}`);
  expect([t.status, String(t.output)]).toEqual(["done", expect.stringContaining(`Started ${name} (session `)]);
  await pollState(c, lead, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "team-message" && x.from === name && x.note) && s, { ms: 15_000 });
  return sidOf(t);
}

describe("the team_lead section and the worker lines (Stage 9.5d, D450)", () => {
  test("the texts' bytes; the switch is listed, on by default", async () => {
    expect([LEAD_TEXT, WORKER_TEXT]).toEqual([LEAD_BYTES, WORKER_BYTES]);
    // (the lead's prompt grows by 1,120 characters and its tags, a member's by 334 and a newline; Stage 10.9h: 601 -> 688;
    // Stage 12.6e, D654: 688 -> 1,120)
    expect([LEAD_TEXT.length, WORKER_TEXT.length]).toEqual([1120, 334]);
    const list: any[] = (await c.get("/api/extensions")).j.extensions;
    expect(list.find((e) => e.id === "team-lead")).toMatchObject({ on: true, default: true });
    // beside teams in Settings > Extensions (the server's order)
    const ids = list.map((e) => e.id);
    expect(ids.indexOf("teams") - ids.indexOf("team-lead")).toBe(1);
  });

  test("a session the user talks to leads; a member, a subagent (read-only too) and PiP do not; plan mode takes it away until it ends", async () => {
    const lead = await newSession(c);
    expect(await section(lead, "team_lead")).toBe(LEAD_BYTES);
    const m = await startMember(lead, "lead-w");
    const [sa, ro] = await Promise.all(["lead-sa", "lead-ro"].map(async (name, i) => {
      const parent = await newSession(c);
      const [t] = await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name, message: "hello", ...(i ? { toolset: "read-only" } : {}) })}`);
      expect(t.status).toBe("done");
      const id = sidOf(t);
      await pollState(c, id, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "assistant") && s, { ms: 15_000 });
      return id;
    }));
    const pip = String((await c.post("/api/pip/open", {})).j.id);
    expect(await Promise.all([m, sa, ro, pip].map((id) => section(id, "team_lead")))).toEqual(["(none)", "(none)", "(none)", "(none)"]);
    // the member's team section: its sentence, then the worker lines; the lead's as before
    expect(await section(m, "team")).toBe(`You are "lead-w" in the agent team led by session ${lead} ("lead"). The other members: none. Send with the team tool; their messages arrive as team messages.\n${WORKER_BYTES}`);
    expect(await section(lead, "team")).toBe(`Your agent team (the team tool; you are "lead"; a member's final answer to your message comes back by itself, again when its background task wakes it): lead-w (session ${m}). Their messages arrive as team messages.`);
    // plan mode (the team tool is blocked there): none; off again: back (a patch each way)
    expect((await c.post(`/api/sessions/${lead}/plan`, { on: true })).status).toBe(200);
    expect(await section(lead, "team_lead")).toBe("(none)");
    expect((await c.post(`/api/sessions/${lead}/plan`, { on: false })).status).toBe(200);
    expect(await section(lead, "team_lead")).toBe(LEAD_BYTES);
  });

  test("team-lead off: no team_lead, a member's team section as before; teams off: no team_lead whatever team-lead says", async () => {
    const lead = await newSession(c);
    const m = await startMember(lead, "off-w");
    const plain = `You are "off-w" in the agent team led by session ${lead} ("lead"). The other members: none. Send with the team tool; their messages arrive as team messages.`;
    try {
      await switchTo("team-lead", false);
      expect([await section(lead, "team_lead"), await section(m, "team")]).toEqual(["(none)", plain]);
      await switchTo("team-lead", null); // (back to the default: on)
      expect([await section(lead, "team_lead"), await section(m, "team")]).toEqual([LEAD_BYTES, `${plain}\n${WORKER_BYTES}`]);
      await switchTo("teams", false);
      expect([await section(lead, "team_lead"), await section(m, "team")]).toEqual(["(none)", "(none)"]);
    } finally {
      await switchTo("team-lead", null);
      await switchTo("teams", true);
    }
  });
});

describe("team stop (Stage 9.5e, D450)", () => {
  const team = (lead: string, args: Record<string, unknown>) => runTools(c, lead, `STUB_TOOL:team ${JSON.stringify(args)}`).then((t) => t[0]);
  /** The end-of-run reports the lead got from `name`. */
  const reports = (st: any, name: string) => (st.items ?? []).filter((x: any) => x.type === "team-message" && x.from === name && x.note).map((x: any) => x.note);

  test("the lead stops a member at work: its run aborted, its queued message withdrawn, the reason in both records, no report; a later message is answered", async () => {
    const lead = await newSession(c);
    const work = gate(WS, "stop-work");
    try {
      const t = await team(lead, { action: "start", name: "stop-w", message: `STUB_BASH:${work.cmd}` });
      expect(t.status).toBe("done");
      const m = sidOf(t);
      await pollState(c, m, (s) => s.busy && (s.items ?? []).some((x: any) => x.type === "tool" && x.status === "running") && s, { ms: 15_000 });
      // a second message waits in its queue
      expect((await team(lead, { action: "send", to: "stop-w", message: "more" })).status).toBe("done");
      await pollState(c, m, (s) => (s.items ?? []).some((x: any) => x.queued) && s, { ms: 10_000 });
      const s = await team(lead, { action: "stop", name: "stop-w", reason: "the plan\nchanged" });
      expect([s.status, s.output]).toEqual(["done", "Stopped stop-w: its current run is aborted; 1 message waiting in its queue was withdrawn. No answer comes back for this stop; send to stop-w to give it more work."]);
      // the member: idle, nothing queued, the note; the lead: nothing counted, its list says it
      const ms = await pollState(c, m, (x) => !x.busy && !(x.items ?? []).some((i: any) => i.queued) && (x.items ?? []).some((i: any) => i.type === "note" && i.code === "team_stopped_why") && x, { ms: 10_000 });
      expect(ms.items.filter((i: any) => i.type === "note" && i.code?.startsWith("team_stopped")).map((i: any) => [i.params, i.text])).toEqual([[{ why: "the plan changed" }, "The team's lead stopped this session's work: the plan changed"]]);
      expect((await stateOf(c, lead)).team.relay.sent).toBe(0); // (the person's message that asked for it reset the count; the stop counted nothing)
      const l = await team(lead, { action: "list" });
      expect(String(l.output)).toMatch(new RegExp(`^stop-w \\(session ${m}\\): idle, stopped by you at \\d\\d:\\d\\d UTC \\(the plan changed\\)$`, "m"));
      // no report for the stopped run nor the withdrawn message (a report goes out within 50 ms here: half a second of none)
      await Bun.sleep(500);
      expect(reports(await stateOf(c, lead), "stop-w")).toEqual([]);
      // a message after the stop is answered as before
      expect((await team(lead, { action: "send", to: "stop-w", message: "hello again" })).status).toBe("done");
      await pollState(c, lead, (x) => reports(x, "stop-w").length === 1 && x, { ms: 15_000 });
      expect(reports(await stateOf(c, lead), "stop-w")).toEqual(["answer"]);
      // nothing at work now: nothing to stop (nothing recorded)
      await pollState(c, m, (x) => !x.busy && x, { ms: 10_000 });
      expect((await team(lead, { action: "stop", name: "stop-w" })).output).toBe("stop-w is not at work and has nothing queued: nothing to stop.");
      // a member cannot stop; an unknown name is refused
      const [own] = await runTools(c, m, `STUB_TOOL:team ${JSON.stringify({ action: "stop", name: "stop-w" })}`);
      expect([own.status, own.output]).toEqual(["error", 'Only the lead stops members: send to "lead" if one should stop.']);
      const none = await team(lead, { action: "stop", name: "nobody" });
      expect([none.status, none.output]).toEqual(["error", "No member named nobody: stop one the list action names."]);
    } finally { work.open(); }
  }, 60_000);
});
