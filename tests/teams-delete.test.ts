// A lead's delete and its members outside its worktree (Stage 11.2c, D567, D97 decision 6 partly reversed): POST
// /api/sessions/:id/delete {members: true} takes the members along (in the trash, `by` the lead, so the lead's restore
// brings them back); without it they stay as before (their link marked `ended`, D124), and the lead's restore takes that
// mark away again (the team's rows back under the lead). GET /team says which members are at work (`busy`). Over HTTP
// with the stub model; the "teams" switch on. Run: bun run t tests/teams-delete.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, send, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-teams-delete-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_TEAM_GATE_MS: "1000" };
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: ENV });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
}, 40_000);
afterAll(async () => { await srv?.stop(); });

const until = <T>(id: string, pick: (st: any) => T, ms = 15_000) => pollState(c, id, pick, { ms });
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const notes = (st: any) => (st.items ?? []).filter((x: any) => x.type === "team-message" && x.note).map((x: any) => x.from);
/** The lead starts `name`; the member's id once its first answer came back. */
async function start(lead: string, name: string): Promise<string> {
  const before = tools(await c.get(`/api/sessions/${lead}/state`).then((r) => r.j)).length;
  await send(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "start", name, message: "hi" })}`);
  const t = await until(lead, (st) => { const ts = tools(st); const x = ts[ts.length - 1]; return !st.busy && ts.length > before && x.status !== "pending" && x.status !== "running" ? x : undefined; });
  const id = /\(session (\d+)\)/.exec(String(t.output))?.[1] ?? "";
  expect(id).not.toBe("");
  await until(lead, (s) => !s.busy && notes(s).includes(name));
  return id;
}
const rows = async () => (await c.get("/api/sessions")).j.sessions as any[];
const rowOf = async (id: string) => (await rows()).find((x) => x.id === id);
const trashItem = async (id: string) => ((await c.get("/api/trash")).j.items as any[]).find((x) => x.id === id);

describe("a lead's delete and its members outside its worktree (Stage 11.2c, D567)", () => {
  test("{members: true}: they go with it (in the trash, by the lead); the lead's restore brings them back, in the team again", async () => {
    const lead = await newSession(c);
    const a = await start(lead, "go-a"), b = await start(lead, "go-b");
    expect((await c.post(`/api/sessions/${lead}/delete`, { members: true })).status).toBe(200);
    await waitLog(srv, `session ${b} deleted (team member go-b of deleted session ${lead}, asked)`);
    const listed = (await rows()).map((x) => x.id);
    expect([listed.includes(a), listed.includes(b)]).toEqual([false, false]);
    expect([(await trashItem(a))?.by, (await trashItem(b))?.by]).toEqual([lead, lead]);
    const r = await c.post(`/api/trash/${lead}/restore`, {});
    expect([r.status, [...r.j.restored].sort()]).toEqual([200, [lead, a, b].sort()]);
    expect((await rowOf(a))?.link).toEqual({ kind: "team", sessionId: lead, name: "go-a" });
    const ls = await until(lead, (s) => s.team?.members?.length === 2 && s.team.members.every((m: any) => m.status !== "deleted") && s);
    expect(ls.team.members.map((m: any) => m.name)).toEqual(["go-a", "go-b"]);
  }, 60_000);

  test("no option (the API as before): they stay, ended; the lead's restore takes the mark away (link and team back)", async () => {
    const lead = await newSession(c);
    const a = await start(lead, "stay-a");
    expect((await c.post(`/api/sessions/${lead}/delete`, {})).status).toBe(200);
    await until(a, (s) => s.team?.lead?.gone && s);
    expect((await rowOf(a))?.link).toBeUndefined();
    expect((await c.post(`/api/trash/${lead}/restore`, {})).status).toBe(200);
    await until(a, (s) => s.team?.lead?.gone === false && s);
    expect((await rowOf(a))?.link).toEqual({ kind: "team", sessionId: lead, name: "stay-a" });
    expect((await c.get(`/api/sessions/${lead}/team`)).j).toEqual({ role: "lead", members: [{ name: "stay-a", id: a, inWorktree: false }] });
    // {members: false} is the same as none
    expect((await c.post(`/api/sessions/${lead}/delete`, { members: false })).status).toBe(200);
    await until(a, (s) => s.team?.lead?.gone && s);
    expect((await listedIds()).includes(a)).toBe(true);
  }, 60_000);

  test("a bad members value: 400, nothing deleted", async () => {
    const lead = await newSession(c);
    const r = await c.post(`/api/sessions/${lead}/delete`, { members: "yes" });
    expect([r.status, r.j.code]).toEqual([400, "bad_delete"]);
    expect((await listedIds()).includes(lead)).toBe(true);
  });
});
const listedIds = async () => (await rows()).map((x) => x.id);
