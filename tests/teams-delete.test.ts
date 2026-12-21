// A lead's delete and its members outside its worktree (Stage 11.2c, D567, D97 decision 6 partly reversed): POST
// /api/sessions/:id/delete {members: true} takes the members along (in the trash, `by` the lead, so the lead's restore
// brings them back); without it they stay as before (their link marked `ended`, D124), and the lead's restore takes that
// mark away again (the team's rows back under the lead). GET /team says which members are at work (`busy`). Over HTTP
// with the stub model; the "teams" switch on. Run: bun run t tests/teams-delete.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, newSession, pollState, send, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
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
async function start(lead: string, name: string, more: { message?: string; cwd?: string } = {}): Promise<string> {
  const before = tools(await c.get(`/api/sessions/${lead}/state`).then((r) => r.j)).length;
  await send(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "start", name, message: "hi", ...more })}`);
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
    expect((await rowOf(a))?.link).toEqual({ kind: "team", sessionId: lead, name: "stay-a", ended: true }); // (Stage 11.3d, D570: none before)
    expect((await c.post(`/api/trash/${lead}/restore`, {})).status).toBe(200);
    await until(a, (s) => s.team?.lead?.gone === false && s);
    expect((await rowOf(a))?.link).toEqual({ kind: "team", sessionId: lead, name: "stay-a" });
    expect((await c.get(`/api/sessions/${lead}/team`)).j).toEqual({ role: "lead", members: [{ name: "stay-a", id: a, inWorktree: false }] });
    // {members: false} is the same as none
    expect((await c.post(`/api/sessions/${lead}/delete`, { members: false })).status).toBe(200);
    await until(a, (s) => s.team?.lead?.gone && s);
    expect((await listedIds()).includes(a)).toBe(true);
  }, 60_000);

  // (Stage 12.9b, D662; user decision Q2, D567 partly reversed) a worktree the lead's bash made (its meta.madeWorktrees)
  // is its worktree too: a member working in it goes with the lead (GET /team says so). A worktree a member's bash made
  // that another live member works in stays at the maker's finish (kept), and goes once that one is gone.
  test("a member in a worktree the lead's bash made goes with it; a member's made worktree another works in stays until that one goes", async () => {
    const R = join(tmp, "repo"), git = hostGitFor(fakeHome);
    mkdirSync(R, { recursive: true });
    git(R, ["init", "-q"]);
    git(R, ["commit", "-q", "--allow-empty", "-m", "init"]);
    const p = await c.post("/api/projects", { path: R });
    expect(p.status).toBe(201);
    const lead = await newSession(c, { projectId: p.j.project?.id ?? p.j.id });
    const bash = async (cmd: string) => { await send(c, lead, `STUB_BASH:${cmd}`); await until(lead, (s) => !s.busy && s); };
    await bash("git status"); // (the repository's first look: a baseline)
    const lx = join(realpathSync(R), ".wt", "lx"), my = join(realpathSync(R), ".wt", "my");
    await bash(`git worktree add -q -b lead/x ${lx}`);
    await waitLog(srv, `session ${lead} made worktree lx`);
    const a = await start(lead, "in-lead", { cwd: ".wt/lx" });
    const b = await start(lead, "maker", { message: `STUB_BASH:git worktree add -q -b mk/y ${my}` });
    await waitLog(srv, `session ${b} made worktree my`);
    const d = await start(lead, "in-made", { cwd: ".wt/my" });
    const team = (await c.get(`/api/sessions/${lead}/team`)).j.members as any[];
    expect(team.map((m) => [m.id, m.inWorktree])).toEqual([[a, true], [b, false], [d, false]]);
    // (Stage 12.9c) the delete confirmation's count (web/features/cleanup/lines.ts cleanupMadeLine): the lead's made lx;
    // of the members' only `in-lead`'s (inWorktree above: none of its own) — b's `my` is not taken along
    const n = (await c.get(`/api/cleanup/session-worktrees?id=${lead}`)).j;
    expect([n.own, n.made, n.children, [...n.members].sort((x: any, y: any) => Number(x.id) - Number(y.id))]).toEqual([0, 1, { own: 0, made: 0 }, [{ id: a, own: 0, made: 0 }, { id: b, own: 0, made: 1 }, { id: d, own: 0, made: 0 }]]);
    // the maker for good: its worktree stays while `in-made` works there
    expect((await c.post(`/api/sessions/${b}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${b}/purge`, {})).status).toBe(200);
    await waitLog(srv, `session ${b}: the worktree ${my} it made kept: 1 session(s) still work in it`);
    expect(existsSync(my)).toBe(true);
    // the lead: `in-lead` goes with it (in the trash, by the lead), `in-made` stays
    expect((await c.post(`/api/sessions/${lead}/delete`, {})).status).toBe(200);
    await waitLog(srv, `session ${a} deleted (team member in-lead of deleted session ${lead}, in its worktree)`);
    expect((await trashItem(a))?.by).toBe(lead);
    expect((await listedIds()).includes(d)).toBe(true);
    // `in-made` for good: the maker's kept worktree goes (looked at again), its empty branch with it
    expect((await c.post(`/api/sessions/${d}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${d}/purge`, {})).status).toBe(200);
    await poll("the maker's worktree gone", () => !existsSync(my), { ms: 15_000 });
    expect(git(R, ["branch", "--list", "mk/y"]).trim()).toBe("");
    // (Stage 12.9e, D662 D2) the lead for good: its `lx` goes though `in-lead` worked in it — that one went to the trash
    // with it (deleted: not a session at work), purged with it
    expect(existsSync(lx)).toBe(true);
    const pr = await c.post(`/api/trash/${lead}/purge`, {});
    expect([pr.status, pr.j.purged]).toEqual([200, expect.arrayContaining([lead, a])]);
    await waitLog(srv, `session ${lead}: removed the worktree ${lx} it made (branch lead/x deleted: its commits are all in other branches)`);
    expect(existsSync(lx)).toBe(false);
  }, 90_000);

  test("a bad members value: 400, nothing deleted", async () => {
    const lead = await newSession(c);
    const r = await c.post(`/api/sessions/${lead}/delete`, { members: "yes" });
    expect([r.status, r.j.code]).toEqual([400, "bad_delete"]);
    expect((await listedIds()).includes(lead)).toBe(true);
  });
});
const listedIds = async () => (await rows()).map((x) => x.id);

// (Stage 11.2d, D568) The sessions left without their parent: GET /api/cleanup/orphans lists them (a lead's members whose
// lead is deleted or whose team ended, a hidden subagent or workflow node whose parent is deleted: a delete that failed);
// POST /api/cleanup/orphans {ids} puts them in the trash with `by` = the parent, so the parent's restore brings them back
// (with their team link: the `ended` mark goes). One at work stays (busy); one that is no orphan (any more) stays.
describe("the orphans' cleanup (Stage 11.2d, D568)", () => {
  test("orphanOf: a deleted parent, an ended team; not a top-level session, a live parent, PiP's, a deleted one", async () => {
    const { orphanOf } = await import("../src/features/cleanup.ts");
    const live = { createdAt: 1 }, gone = { createdAt: 1, deletedAt: 2 };
    const member = (ended?: number) => ({ createdAt: 1, parent: { kind: "team", sessionId: "4", name: "a", ...(ended ? { ended } : {}) } });
    const sub = { createdAt: 1, parent: { sessionId: "4", name: "s" } };
    expect([orphanOf(member(), gone), orphanOf(member(), undefined), orphanOf(member(5), live), orphanOf(sub, gone)]).toEqual([
      { why: "parent_deleted", parent: "4", kind: "member" }, { why: "parent_deleted", parent: "4", kind: "member" },
      { why: "team_ended", parent: "4", kind: "member" }, { why: "parent_deleted", parent: "4", kind: "subagent" },
    ]);
    expect([orphanOf(member(), live), orphanOf(sub, live), orphanOf({ createdAt: 1 }, undefined), orphanOf({ ...sub, pip: true }, gone), orphanOf({ ...sub, deletedAt: 3 }, gone), orphanOf({ createdAt: 1, parent: { sessionId: "x" } }, undefined)])
      .toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  test("GET lists a member left by its deleted lead; POST: in the trash by the lead (another stays: not an orphan); the lead's restore brings it back in the team", async () => {
    const lead = await newSession(c);
    await c.post(`/api/sessions/${lead}/rename`, { title: "Orphan lead" });
    const a = await start(lead, "orph-a");
    const plain = await newSession(c);
    expect((await c.post(`/api/sessions/${lead}/delete`, {})).status).toBe(200);
    await until(a, (s) => s.team?.lead?.gone && s);
    const g = await c.get("/api/cleanup/orphans");
    expect(g.status).toBe(200);
    const row = (g.j.sessions as any[]).find((x) => x.id === a);
    expect(row).toMatchObject({ id: a, kind: "member", name: "orph-a", why: "parent_deleted", parent: { id: lead, title: "Orphan lead", trash: true } });
    expect((g.j.sessions as any[]).some((x) => x.id === plain || x.id === lead)).toBe(false);
    const r = await c.post("/api/cleanup/orphans", { ids: [a, plain] });
    expect([r.status, r.j.done, r.j.stayed]).toEqual([200, [a], [{ id: plain, why: "not_orphan" }]]);
    expect((await trashItem(a))?.by).toBe(lead);
    expect(((await c.get("/api/cleanup/orphans")).j.sessions as any[]).some((x) => x.id === a)).toBe(false);
    const back = await c.post(`/api/trash/${lead}/restore`, {});
    expect([back.status, [...back.j.restored].sort()]).toEqual([200, [lead, a].sort()]);
    expect((await rowOf(a))?.link).toEqual({ kind: "team", sessionId: lead, name: "orph-a" });
    await until(lead, (s) => s.team?.members?.find((m: any) => m.name === "orph-a")?.status === "idle");
  }, 60_000);

  test("a bad body: 400 bad_cleanup", async () => {
    for (const body of [{}, { ids: [] }, { ids: ["x"] }]) expect([(await c.post("/api/cleanup/orphans", body)).status, (await c.post("/api/cleanup/orphans", body)).j.code]).toEqual([400, "bad_cleanup"]);
  });
});
