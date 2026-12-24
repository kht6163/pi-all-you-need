// The branch picker and switching (Stage 3.1e, src/branches.ts, src/features/branches.ts; decisions D87): unit
// (elsewhereOf, HeadCache.forget) and over HTTP against a stub server (PIAYN_STUB=1, random port, temp PIAYN_HOME and
// HOME): GET /branches lists the session folder's local branches (current first, then newest), POST switches or makes
// one from HEAD; a session in its own worktree switches only its worktree and sees the root's branch as checked out
// elsewhere, a session in the project root switches the shared folder and every other session there is told; refusals
// (busy, another root session busy, uncommitted changes, invalid names, unknown / existing / in-use branches, no git),
// the transcript notes and the model's view of them (STUB_NOTES), the branch pill's state over SSE, masking.
// Run: bun test tests/branches.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { HEAD_FRESH_MS, HeadCache } from "../src/branch.ts";
import { elsewhereOf } from "../src/branches.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, sseState, stateOf, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();

const tmp = tmpHome("piayn-branches-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const SECRET = "branches-http-stub-secret-0123456789abcdef";
/** Host git for the test's own setup and checks (the server runs the project's git, project-runner.ts git()). */
const hostGit = hostGitFor(testHome, { trim: true });
const headOfRepo = (cwd: string) => hostGit(cwd, ["symbolic-ref", "--short", "HEAD"]);
const at = (s: number) => ({ GIT_COMMITTER_DATE: `${s} +0000`, GIT_AUTHOR_DATE: `${s} +0000` });

describe("unit", () => {
  test("elsewhereOf: the project root, a session's worktree (its id), another worktree", () => {
    expect(elsewhereOf("/p", "/p")).toEqual({ where: "root" });
    expect(elsewhereOf("/p", "/p/.piayn/worktrees/12")).toEqual({ where: "session", sessionId: "12" });
    expect(elsewhereOf("/p", "/p/.piayn/worktrees/12-2")).toEqual({ where: "session" });
    expect(elsewhereOf("/p", "/elsewhere/wt")).toEqual({ where: "other" });
  });
  test("HeadCache.forget: drops the keys under a prefix only; the next get reads again", async () => {
    let reads = 0;
    const c = new HeadCache(() => 0, async () => ({ branch: `r${++reads}` }));
    const o = { fs: { call: async () => ({}) }, root: "/x" };
    await c.get("p1\0", o); await c.get("p1\0/wt", o); await c.get("p2\0", o);
    expect(reads).toBe(3);
    c.forget("p1\0");
    expect(await c.get("p2\0", o)).toEqual({ branch: "r3" });
    expect(await c.get("p1\0", o)).toEqual({ branch: "r4" });
    expect(await c.get("p1\0/wt", o)).toEqual({ branch: "r5" });
  });
});

describe.skipIf(!hasGit)("GET / POST /api/sessions/:id/branches", () => {
  const home = join(tmp, "home");
  const G = join(tmp, "repo");
  const READ_FAIL = join(tmp, "live-read-fail"); // (13.1d) the reads its lines name fail while it is there (src/live-folders.ts)
  let s: Srv, c: Client, pid = "";
  let A = "", B = "", W = "";
  afterAll(async () => { await s?.stop(); });
  beforeAll(async () => {
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "one\n");
    hostGit(G, ["init", "-q"]);
    hostGit(G, ["add", "-A"]);
    hostGit(G, ["commit", "-qm", "init"], at(1_700_000_000));
    hostGit(G, ["branch", "dev"]);
    hostGit(G, ["switch", "-q", "-c", "feature/x"]);
    writeFileSync(join(G, "a.txt"), "two\n");
    hostGit(G, ["commit", "-qam", "feature work"], at(1_700_100_000));
    hostGit(G, ["switch", "-q", "main"]);
    hostGit(G, ["branch", `key-${SECRET}`, "dev"]);
    s = await startServer({ home: maskingOn(home), env: { HOME: testHome, PIAYN_STUB_SECRET: SECRET, PIAYN_LIVE_READ_FAIL: READ_FAIL } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: G });
    pid = p.j.project?.id ?? p.j.id;
    const mk = async (worktree = false) => { const r = await c.post("/api/sessions", { projectId: pid, ...(worktree ? { worktree: true } : {}) }); expect(r.status).toBe(201); return String(r.j.id); };
    A = await mk(); B = await mk(); W = await mk(true);
  }, 60000);

  const branches = (id: string) => c.get(`/api/sessions/${id}/branches`);
  const sw = (id: string, body: unknown) => c.post(`/api/sessions/${id}/branches`, body);
  const state = (id: string) => stateOf(c, id);
  const idle = (id: string) => pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { what: `session ${id} settled` });
  const notes = async (id: string) => (await state(id)).items.filter((i: any) => i.type === "note" && String(i.code).startsWith("branch_")).map((i: any) => [i.code, i.params]);
  const stubNotes = async (id: string) => {
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_NOTES" })).status).toBe(202);
    const st = await idle(id);
    return String([...st.items].reverse().find((i: any) => i.type === "assistant")?.text);
  };

  test("a root session: its folder's branches, current first then newest, the worktree session's branch elsewhere, a secret name masked", async () => {
    const r = await branches(A);
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ folder: "root", shared: 1, head: { branch: "main" }, more: 0, changed: 0 });
    expect(r.j.upstream).toBeUndefined(); // main tracks nothing (Stage 3.2c)
    const names = r.j.branches.map((b: any) => b.name);
    expect(names[0]).toBe("main");
    expect(r.j.branches[0]).toMatchObject({ current: true, subject: "init" });
    expect(names.indexOf("feature/x")).toBeLessThan(names.indexOf("dev")); // newer commit first
    const own = r.j.branches.find((b: any) => b.name === `piayn/${W}`);
    expect(own).toMatchObject({ current: false, elsewhere: { where: "session", sessionId: W } });
    const masked = r.j.branches.filter((b: any) => b.masked);
    expect(masked.length).toBe(1);
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
  });

  test("a worktree session: its worktree's branches; the root's branch is elsewhere; no shared count", async () => {
    const r = await branches(W);
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ folder: "worktree", head: { branch: `piayn/${W}` } });
    expect(r.j.shared).toBeUndefined();
    expect(r.j.upstream).toBeUndefined();
    expect(r.j.branches[0]).toMatchObject({ name: `piayn/${W}`, current: true });
    expect(r.j.branches.find((b: any) => b.name === "main")).toMatchObject({ elsewhere: { where: "root" } });
  });

  test("invalid names and bodies: 400 bad_branch; unknown 404; in use 409; existing 409; the same branch is no change", async () => {
    for (const name of ["-x", "a..b", "a b", "@{-1}", "@", "x.lock", "", "a~1", "x".repeat(201), 5, null]) {
      const r = await sw(A, { name });
      expect([name, r.status, r.j.code]).toEqual([name, 400, "bad_branch"]);
    }
    expect((await sw(A, { name: "dev", create: "yes" })).j.code).toBe("bad_branch");
    expect((await sw(A, [])).j.code).toBe("bad_branch");
    expect((await sw(A, { name: "nope" })).j).toMatchObject({ code: "no_such_branch" });
    expect((await sw(A, { name: "nope" })).status).toBe(404);
    const used = await sw(A, { name: `piayn/${W}` });
    expect([used.status, used.j.code, used.j.params]).toEqual([409, "branch_in_use", { where: "session", sessionId: W }]);
    const fromWt = await sw(W, { name: "main" });
    expect([fromWt.status, fromWt.j.code, fromWt.j.params]).toEqual([409, "branch_in_use", { where: "root" }]);
    expect((await sw(A, { name: "dev", create: true })).j.code).toBe("branch_exists");
    expect((await sw(A, { name: "main" })).j).toEqual({ ok: true, changed: false, created: false, from: "main", branch: "main", notified: 0 });
    expect(headOfRepo(G)).toBe("main");
    expect(await notes(A)).toEqual([]);
    expect((await c.call(`/api/sessions/${A}/branches`, { method: "PUT", headers: { origin: s.base, "content-type": "application/json" }, body: "{}" })).status).toBe(405);
    expect((await branches("99999")).status).toBe(404);
  }, 30000);

  test("uncommitted changes refuse a switch (HEAD and the file stay); a new branch from HEAD keeps them", async () => {
    writeFileSync(join(G, "a.txt"), "dirty\n");
    writeFileSync(join(G, "untracked.txt"), "new\n"); // untracked files do not count
    expect((await branches(A)).j.changed).toBe(1);
    const r = await sw(A, { name: "dev" });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "uncommitted_changes", { count: 1 }]);
    expect(headOfRepo(G)).toBe("main");
    const made = await sw(A, { name: "topic", create: true });
    expect(made.j).toEqual({ ok: true, changed: true, created: true, from: "main", branch: "topic", notified: 1 });
    expect(headOfRepo(G)).toBe("topic");
    expect(readFileSync(join(G, "a.txt"), "utf8")).toBe("dirty\n");
    hostGit(G, ["checkout", "--", "a.txt"]);
    expect(await notes(A)).toEqual([["branch_created", { from: "main", to: "topic" }]]);
    expect(await notes(B)).toEqual([["branch_switched_by", { from: "main", to: "topic", session: A }]]);
  }, 30000);

  test("a root switch: the project folder changes, both root sessions get a note their model sees, the pill follows over SSE; the worktree is untouched", async () => {
    // B's stream is open before the switch: its state brings the new branch without a reload
    const sse = await sseState(s.base, B);
    const seen = (want: string, ms = 8000) => sse.until((st) => st.branch === want, ms);
    await seen("topic");
    const wtHead = hostGit(join(G, ".piayn/worktrees", W), ["symbolic-ref", "--short", "HEAD"]);
    const r = await sw(A, { name: "dev" });
    expect(r.j).toEqual({ ok: true, changed: true, created: false, from: "topic", branch: "dev", notified: 1 });
    expect(headOfRepo(G)).toBe("dev");
    await seen("dev", HEAD_FRESH_MS - 500); // at once (headsChanged), not by the hub's trailing read
    sse.close();
    expect(hostGit(join(G, ".piayn/worktrees", W), ["symbolic-ref", "--short", "HEAD"])).toBe(wtHead);
    expect((await state(A)).branch).toBe("dev");
    expect((await notes(A)).at(-1)).toEqual(["branch_switched", { from: "topic", to: "dev" }]);
    expect((await notes(B)).at(-1)).toEqual(["branch_switched_by", { from: "topic", to: "dev", session: A }]);
    expect(await notes(W)).toEqual([]);
    expect(await stubNotes(A)).toContain("[note] The user switched this session's folder from topic to the git branch dev.");
    expect(await stubNotes(B)).toContain(`[note] Session ${A} switched this folder (shared with this session) from topic to the git branch dev.`);
  }, 30000);

  test("a worktree session switches only its worktree; its note, its model sees it", async () => {
    const wt = join(G, ".piayn/worktrees", W);
    const made = await sw(W, { name: "w-topic", create: true });
    expect(made.j).toMatchObject({ ok: true, changed: true, created: true, from: `piayn/${W}`, branch: "w-topic", notified: 0, session: { id: W, worktree: { branch: "w-topic" } }, sharers: [] });
    expect(hostGit(wt, ["symbolic-ref", "--short", "HEAD"])).toBe("w-topic");
    // its meta follows: the list row and /state name the branch its worktree is on
    expect((await state(W)).worktree).toEqual({ branch: "w-topic" });
    expect((await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === W).worktree).toEqual({ branch: "w-topic" });
    expect(headOfRepo(G)).toBe("dev");
    const back = await sw(W, { name: `piayn/${W}` });
    expect(back.j).toMatchObject({ ok: true, changed: true, branch: `piayn/${W}` });
    expect(hostGit(wt, ["symbolic-ref", "--short", "HEAD"])).toBe(`piayn/${W}`);
    expect(await notes(W)).toEqual([["branch_created", { from: `piayn/${W}`, to: "w-topic" }], ["branch_switched", { from: "w-topic", to: `piayn/${W}` }]]);
    expect(await stubNotes(W)).toContain(`[note] The user made the git branch w-topic from piayn/${W} and switched this session's folder to it.`);
    expect((await notes(A)).length).toBe(2); // the root sessions were not told
  }, 30000);

  // (Stage 13.1d, D663 widened) before: only the owner's subagents and team members counted, the switch and the removal went on
  test("a session opened in the worktree's folder as another project: switch and Remove worktree are 409 sessions_in_folder, a read failing 409 sessions_unread, nothing changed; that session deleted, both go on", async () => {
    const V = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id), wt = join(G, ".piayn", "worktrees", V);
    const p = await c.post("/api/projects", { path: wt });
    expect(p.status).toBe(201);
    const o = String((await c.post("/api/sessions", { projectId: String(p.j.project?.id ?? p.j.id) })).j.id);
    const refused = async (code: string, params?: unknown) => {
      for (const r of [await sw(V, { name: "v-topic", create: true }), await c.del(`/api/sessions/${V}/worktree`)]) expect([r.status, r.j.code, r.j.params]).toEqual([409, code, params]);
      expect([headOfRepo(wt), hostGit(G, ["branch", "--list", "v-topic"])]).toEqual([`piayn/${V}`, ""]);
    };
    // (Stage 13.2i) which one: its title and project, archived or not
    expect((await c.post(`/api/sessions/${o}/rename`, { title: "The other one" })).status).toBe(200);
    const name = V; // (no name of its own: its folder's)
    await refused("sessions_in_folder", { count: 1, title: "The other one", project: name, archived: 0, more: 0 });
    expect((await c.post(`/api/sessions/${o}/archive`, { archived: true })).status).toBe(200);
    await refused("sessions_in_folder", { count: 1, title: "The other one", project: name, archived: 1, more: 0 });
    expect((await c.post(`/api/sessions/${o}/delete`, {})).status).toBe(200);
    writeFileSync(READ_FAIL, `meta ${A}\n`);
    await refused("sessions_unread");
    rmSync(READ_FAIL);
    // (Stage 13.3a, D674) in the trash it can still come back: the folder is not removed under it (before: it went with its
    // changes), a switch goes on as before; restored it is a session there again; deleted for good, the removal goes on
    writeFileSync(join(wt, "new.txt"), "not committed\n");
    const held = async (code: string, params: unknown) => { const r = await c.del(`/api/sessions/${V}/worktree`); expect([r.status, r.j.code, r.j.params, existsSync(join(wt, "new.txt"))]).toEqual([409, code, params, true]); };
    await held("trash_in_folder", { count: 1, title: "The other one", project: name, more: 0 });
    expect((await sw(V, { name: "v-topic", create: true })).j).toMatchObject({ ok: true, changed: true });
    expect((await c.post(`/api/trash/${o}/restore`, {})).status).toBe(200);
    await held("sessions_in_folder", { count: 1, title: "The other one", project: name, archived: 1, more: 0 });
    for (const x of [`sessions/${o}/delete`, `trash/${o}/purge`]) expect((await c.post(`/api/${x}`, {})).status).toBe(200);
    expect((await c.del(`/api/sessions/${V}/worktree`)).status).toBe(200);
    expect(existsSync(wt)).toBe(false);
    expect((await c.post(`/api/sessions/${V}/delete`, {})).status).toBe(200); // (it works in the root now: not one of the next tests' sessions)
  }, 30000);

  test("busy: the session working (an answer, or a \"!\" command) is 409 session_busy, another root session working is 409 sessions_busy; nothing switches", async () => {
    const refusedBoth = async () => {
      const own = await sw(A, { name: "main" });
      expect([own.status, own.j.code]).toEqual([409, "session_busy"]);
      const other = await sw(B, { name: "main" });
      expect([other.status, other.j.code, other.j.params]).toEqual([409, "sessions_busy", { busy: 1, title: "At work", project: basename(G), archived: 0, more: 0 }]); // (Stage 13.3d: which one)
      expect(headOfRepo(G)).toBe("dev");
    };
    expect((await c.post(`/api/sessions/${A}/rename`, { title: "At work" })).status).toBe(200);
    expect((await c.post(`/api/sessions/${A}/messages`, { text: `STUB_BASH:sleep 30.${TAG}` })).status).toBe(202);
    for (let i = 0; i < 200 && !(await state(A)).busy; i++) await Bun.sleep(20);
    await refusedBoth();
    // a worktree session does not wait for the root's sessions
    expect((await sw(W, { name: `piayn/${W}` })).j.changed).toBe(false);
    expect((await c.post(`/api/sessions/${A}/abort`, {})).status).toBe(200);
    await idle(A);
    // a "!" command running in a session counts too (Stage 3.2i, agent.ts sendRefusal): the checkout would change the
    // files under it, and it holds the session lock only while it starts
    expect((await c.post(`/api/sessions/${A}/shell`, { command: `sleep 30.${TAG}` })).status).toBe(202);
    for (let i = 0; i < 200 && !(await state(A)).shell; i++) await Bun.sleep(20);
    await refusedBoth();
    expect((await c.post(`/api/sessions/${A}/shell/stop`, {})).j).toEqual({ ok: true, stopped: true });
    for (let i = 0; i < 200 && (await state(A)).shell; i++) await Bun.sleep(20);
    expect((await sw(B, { name: "main" })).j).toMatchObject({ ok: true, changed: true, notified: 1 });
    expect(headOfRepo(G)).toBe("main");
  }, 30000);

  test("two quick root switches run one after the other; every root session's last note names the branch the folder is on", async () => {
    const [x, y] = await Promise.all([sw(A, { name: "dev" }), sw(B, { name: "feature/x" })]);
    expect([x.status, y.status]).toEqual([200, 200]);
    const last = headOfRepo(G);
    expect(["dev", "feature/x"]).toContain(last);
    for (const id of [A, B]) expect((await notes(id)).at(-1)?.[1]).toMatchObject({ to: last });
    expect((await sw(A, { name: "main" })).j).toMatchObject({ ok: true, changed: true });
  }, 30000);

  test("a folder that is not the top of a git repository: 400 branch_unavailable; the log has no secret", async () => {
    const P = join(tmp, "plain");
    mkdirSync(P, { recursive: true });
    const p = await c.post("/api/projects", { path: P });
    const sid = String((await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
    for (const r of [await branches(sid), await sw(sid, { name: "x", create: true })]) expect([r.status, r.j.code, r.j.params]).toEqual([400, "branch_unavailable", { reason: "not_git" }]);
    await waitLog(s, `session ${A}: switched to the branch dev (from topic) in the project folder; 1 other session(s) told`);
    expect(s.log()).not.toContain(SECRET);
    for (const b of c.bodies) expect(b).not.toContain(SECRET);
  });

  test("a project inside the repository shares its folder: its sessions count, are told, and its pill is read again", async () => {
    const N = join(G, "nested");
    mkdirSync(N, { recursive: true });
    writeFileSync(join(N, "n.txt"), "untracked\n");
    const p = await c.post("/api/projects", { path: N });
    const nid = String((await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
    expect((await branches(A)).j.shared).toBe(2);
    expect((await branches(W)).j.shared).toBeUndefined();
    const r = await sw(A, { name: "dev" });
    expect(r.j).toMatchObject({ ok: true, changed: true, branch: "dev", notified: 2 });
    expect((await notes(nid)).at(-1)).toEqual(["branch_switched_by", { from: "main", to: "dev", session: A }]);
    expect(await notes(W)).toHaveLength(2); // a session worktree is its own checkout: not told
  });

  test("upstream (Stage 3.2c): the current branch's upstream and ahead / behind from local refs only (no fetch); none for a branch without one; a secret name masked", async () => {
    const R = join(tmp, "remote.git"), U = join(tmp, "tracked"), U2 = join(tmp, "other-clone");
    mkdirSync(R, { recursive: true });
    mkdirSync(U, { recursive: true });
    hostGit(R, ["init", "-q", "--bare"]);
    writeFileSync(join(U, "u.txt"), "one\n");
    hostGit(U, ["init", "-q"]);
    hostGit(U, ["add", "-A"]);
    hostGit(U, ["commit", "-qm", "first"], at(1_700_000_000));
    hostGit(U, ["remote", "add", "origin", R]);
    hostGit(U, ["push", "-q", "-u", "origin", "main"]);
    const p = await c.post("/api/projects", { path: U });
    const sid = String((await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
    const up = async () => (await branches(sid)).j.upstream;
    expect(await up()).toEqual({ name: "origin/main", ahead: 0, behind: 0 });
    writeFileSync(join(U, "u.txt"), "two\n");
    hostGit(U, ["commit", "-qam", "local"], at(1_700_000_100));
    expect(await up()).toEqual({ name: "origin/main", ahead: 1, behind: 0 });
    // the remote moves on: the picker still counts what the folder's refs say (it never fetches) until a fetch brings it
    hostGit(tmp, ["clone", "-q", R, U2]);
    writeFileSync(join(U2, "v.txt"), "x\n");
    hostGit(U2, ["add", "-A"]);
    hostGit(U2, ["commit", "-qm", "remote work"], at(1_700_000_200));
    hostGit(U2, ["push", "-q", "origin", "main"]);
    expect(await up()).toEqual({ name: "origin/main", ahead: 1, behind: 0 });
    hostGit(U, ["fetch", "-q", "origin"]);
    expect(await up()).toEqual({ name: "origin/main", ahead: 1, behind: 1 });
    expect((await state(sid)).upstream).toBeUndefined(); // only the picker's GET counts (not the state the pill follows)
    // a new branch tracks nothing; a detached HEAD has none
    expect((await sw(sid, { name: "solo", create: true })).j).toMatchObject({ ok: true, created: true });
    expect(await up()).toBeUndefined();
    hostGit(U, ["switch", "-q", "--detach", "main"]);
    expect((await branches(sid)).j).toMatchObject({ head: { detached: expect.any(String) } });
    expect(await up()).toBeUndefined();
    hostGit(U, ["switch", "-q", "solo"]);
    // an upstream whose name holds a secret: masked like the branch names
    hostGit(U, ["branch", `up-${SECRET}`, "main"]);
    hostGit(U, ["branch", "-q", "-u", `up-${SECRET}`]);
    const r = await branches(sid);
    expect(r.j.upstream).toMatchObject({ ahead: 0, behind: 0 });
    expect(r.j.upstream.name).not.toContain(SECRET);
    expect(r.j.upstream.name).toContain("up-");
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
  }, 30000);
});
