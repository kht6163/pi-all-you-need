// A team member's own worktree (Stage 11.9u, D603; design-worktree-life §4.5, design-fix §4.5): team start {worktree:
// true} -> piayn makes the member a git worktree of its own from the lead's folder's HEAD (the lead's uncommitted changes
// stay with the lead), the member works there (its cwd, its branch, the list line), the answer says where it came from,
// how many changes stayed behind and that it has no installed dependencies (no setup command); a project that cannot
// have worktrees refuses and makes nothing (no member, the relay count as it was); a make that fails deletes the member
// (not in the trash) and gives the relay count back; the member's delete and purge take its folder. Over HTTP with the
// stub model; the "teams" switch on. Run: bun run t tests/teams-worktree.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, send, stateOf, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-teams-wt-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_TEAM_GATE_MS: "1000" };
const hostGit = hostGitFor(fakeHome, { trim: true });
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: ENV });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
}, 40_000);
afterAll(async () => { await srv?.stop(); });

const until = <T>(id: string, pick: (st: any) => T, ms = 15_000) => pollState(c, id, pick, { ms });
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const done = (t: any) => t.status !== "pending" && t.status !== "running";
/** Runs one team tool call in `id` (a person's message), returns its tool card once done. */
async function call(id: string, args: unknown) {
  const before = tools(await stateOf(c, id)).length;
  await send(c, id, `STUB_TOOL:team ${JSON.stringify(args)}`);
  return until(id, (st) => { const t = tools(st); return !st.busy && t.length > before && done(t[t.length - 1]) ? t[t.length - 1] : undefined; });
}
const sidOf = (t: any) => /\(session (\d+)\)/.exec(String(t.output))?.[1] ?? "";
const listedIds = async () => ((await c.get("/api/sessions")).j.sessions as any[]).map((x) => x.id);
const relay = async (lead: string) => ((await c.get(`/api/sessions/${lead}/team`)).j);
/** A git project of its own (a.txt and d/b.txt committed, on branch `topic`), registered; [its id, its real path]. */
async function gitProject(name: string): Promise<[string, string]> {
  const proj = join(tmp, name);
  mkdirSync(join(proj, "d"), { recursive: true });
  writeFileSync(join(proj, "a.txt"), "a\n");
  writeFileSync(join(proj, "d", "b.txt"), "b\n");
  hostGit(proj, ["init"]);
  hostGit(proj, ["checkout", "-b", "topic"]);
  hostGit(proj, ["add", "."]);
  hostGit(proj, ["commit", "-m", "init"]);
  const pr = await c.post("/api/projects", { path: proj });
  expect(pr.status).toBe(201);
  return [String(pr.j.id), realpathSync(proj)];
}
const leadIn = async (pid: string) => String((await c.post("/api/sessions", { projectId: pid })).j.id);

describe("a team member's own worktree (Stage 11.9u, D603)", () => {
  test("start {worktree: true}: its own worktree from the lead's HEAD, without the lead's uncommitted change; the answer, the list line; its delete and purge take the folder", async () => {
    if (!Bun.which("git")) return;
    const [pid, proj] = await gitProject("wtproj");
    const head = hostGit(proj, ["rev-parse", "--short", "HEAD"]);
    writeFileSync(join(proj, "a.txt"), "changed by the lead\n"); // (an uncommitted change: stays with the lead)
    const lead = await leadIn(pid);
    const t = await call(lead, { action: "start", name: "w-one", message: "hi", worktree: true, cwd: "d" });
    const m = sidOf(t);
    expect(t.status).toBe("done");
    expect(String(t.output)).toStartWith(`Started w-one (session ${m}) in its own worktree on branch piayn/${m}, in d (from topic at ${head}; your 1 uncommitted change is not in it: commit what it needs first) on `);
    expect(String(t.output)).toEndWith(" This worktree has no installed dependencies (the project has no setup command): install them before you run tests or builds there.");
    const wtPath = join(proj, ".piayn", "worktrees", m);
    // the member: its own worktree (not the lead's: it has none), its folder d inside it, the committed file only
    const ms = await until(m, (s) => s.worktree?.branch && s);
    expect(ms.worktree).toEqual({ branch: `piayn/${m}` });
    expect(readFileSync(join(wtPath, "a.txt"), "utf8")).toBe("a\n");
    expect(readFileSync(join(proj, "a.txt"), "utf8")).toBe("changed by the lead\n");
    await until(m, (s) => !s.busy && s.items.some((x: any) => x.type === "assistant"));
    await send(c, m, "STUB_CWD");
    await until(m, (s) => !s.busy && s.items.findLast((x: any) => x.type === "assistant")?.text === `cwd=${wtPath}/d`);
    // the list names its worktree; the lead's checkout is untouched (still on topic)
    const ls = await call(lead, { action: "list" });
    expect(String(ls.output)).toContain(`w-one (session ${m}, worktree piayn/${m}, in d): `);
    expect(hostGit(proj, ["symbolic-ref", "--short", "HEAD"])).toBe("topic");
    // GET /team: not in the lead's worktree (it has its own)
    expect((await relay(lead)).members).toEqual([{ name: "w-one", id: m, inWorktree: false }]);
    // its delete (in the trash) keeps the folder until the purge finishes it
    expect((await c.post(`/api/sessions/${m}/delete`, {})).status).toBe(200);
    expect(existsSync(wtPath)).toBe(true);
    expect((await c.post(`/api/trash/${m}/purge`, {})).status).toBe(200);
    for (let i = 0; i < 100 && existsSync(wtPath); i++) await Bun.sleep(50);
    expect(existsSync(wtPath)).toBe(false);
    // a start without worktree is as before (the lead's folder)
    const plain = await call(lead, { action: "start", name: "w-plain", message: "hi" });
    expect(String(plain.output)).toMatch(/^Started w-plain \(session \d+\) on /);
    expect(String(plain.output)).not.toContain("worktree");
  }, 60_000);

  test("a project that cannot have worktrees: refused before anything exists (no member, the relay count as it was); a bad value: refused", async () => {
    const lead = await leadIn(TEST_PROJECT);
    const t = await call(lead, { action: "start", name: "w-none", message: "hi", worktree: true });
    expect(t.status).toBe("error");
    expect(String(t.output)).toStartWith("A worktree cannot be made in this project: ");
    expect(String(t.output)).toEndWith("Do not work around it: tell the user.");
    const bad = await call(lead, { action: "start", name: "w-bad", message: "hi", worktree: "yes" });
    expect([bad.status, bad.output]).toEqual(["error", expect.any(String)]);
    expect((await relay(lead)).members ?? []).toEqual([]);
    expect((await c.get(`/api/sessions/${lead}/state`)).j.team?.relay?.sent ?? 0).toBe(0);
  }, 30_000);

  test("a make that fails: the member is deleted (not in the trash), its record marked deleted, the relay count given back", async () => {
    if (!Bun.which("git")) return;
    const [pid, proj] = await gitProject("failproj");
    mkdirSync(join(proj, ".piayn"), { recursive: true });
    writeFileSync(join(proj, ".piayn", "worktrees"), "a file where the worktrees' folder goes\n");
    const lead = await leadIn(pid);
    const before = await listedIds();
    const t = await call(lead, { action: "start", name: "w-fail", message: "hi", worktree: true });
    expect(t.status).toBe("error");
    expect(String(t.output)).toMatch(/^w-fail was not started: its worktree could not be made \(.+\)\. Do not work around it: tell the user\.$/);
    expect((await listedIds()).filter((x) => !before.includes(x))).toEqual([]);
    const st = await until(lead, (s) => s.team?.members?.length && s);
    expect(st.team.relay.sent).toBe(0);
    expect(st.team.members.map((x: any) => [x.name, x.status])).toEqual([["w-fail", "deleted"]]);
    const m = String(st.team.members[0].id);
    expect((await c.post(`/api/trash/${m}/restore`, {})).status).not.toBe(200); // (finished at once: never in the trash)
    expect(await listedIds()).not.toContain(m);
    // the name can be used again
    const again = await call(lead, { action: "start", name: "w-fail", message: "hi" });
    expect(String(again.output)).toMatch(/^Started w-fail \(session \d+\) on /);
  }, 60_000);
});
