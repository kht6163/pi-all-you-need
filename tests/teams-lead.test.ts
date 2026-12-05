// The team lead (Stage 9.5d, D450; after pi-pocket (MIT) #467 / #468 as its 0.33 line 51eca0ee / c86c76fc corrected
// it): the team_lead section (order 71) and a member's worker lines, end to end over HTTP with the stub model
// (STUB_SECTION echoes a section in effect). One server, one project, the "teams" switch on (off by default); the
// "team-lead" switch is on by default. The server decides who leads, not the model:
// - a session the user talks to: LEAD_TEXT (bytes pinned); a team member, a subagent (read-only too), PiP, a session in
//   plan mode: none; plan mode off again: back.
// - a member's team section ends with WORKER_TEXT (bytes pinned); the lead's team section is as before.
// - "team-lead" off: no team_lead, a member's team section as before; "teams" off: no team_lead whatever team-lead says.
// Run: bun run t tests/teams-lead.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { LEAD_TEXT, WORKER_TEXT } from "../src/teams.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, runTools, send, stateOf, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-teams-lead-");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: { PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_TEAM_GATE_MS: "1000" } });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
});
afterAll(async () => { await srv?.stop(); });

/** The model bytes, as pinned (a change here is a change of every lead's prompt: say it in the commit, D450). */
const LEAD_BYTES = `You lead: the user talks to you, and members do the long work.
- Answer first: before any tool call, say in 1 or 2 lines what you will do. When you start members, name each one, its task, its checks, and a rough time.
- Stay free: hand real work (more than a few quick tool calls) to a member, briefed with the checks to run, then end your turn; the user can follow and steer it.
- Read each answer before you report. Trust the checks a member says it ran: do not run them again. Add no review, audit, or test run the user did not ask for; if one seems needed, say what it costs in time and ask first.`;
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
    // (the lead's prompt grows by 601 characters and its tags, a member's by 334 and a newline)
    expect([LEAD_TEXT.length, WORKER_TEXT.length]).toEqual([601, 334]);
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
    expect(await section(lead, "team")).toBe(`Your agent team (the team tool; you are "lead"; a member's final answer to your message comes back by itself): lead-w (session ${m}). Their messages arrive as team messages.`);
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
