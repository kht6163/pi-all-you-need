// The archived sessions' cleanup (Stage 6.0l, D334; after pi-pocket (MIT) 0.30.0 #367): GET /api/cleanup?days= (the
// archived sessions not used for that long, the oldest first, each worktree's look and size: git and du through the
// project's backend) and POST /api/cleanup {ids, mode} (their worktrees only, as Remove worktree; or the sessions, as
// Delete), over a real repository on this computer; src/worktree-loss.ts folderBytes through a fake backend. Before 6.0l
// /api/cleanup answered 404. Run:
//   bun test tests/cleanup.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLEANUP_MAX } from "../src/features/cleanup.ts";
import { WIN32_PATHS } from "../src/path-flavor.ts";
import { folderBytes } from "../src/worktree-loss.ts";
import type { RunOptions, RunResult } from "../src/project-runner.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-cleanup-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hostGit = hostGitFor(testHome);
const ROOT_SRC = join(import.meta.dir, "..", "src");
// (Stage 11.7s) one server for the file: the 7.0d check below and the cleanup over HTTP (its home holds an old homes/ folder)
const home = join(tmp, "home"), homes = join(home, "homes");
let s: Srv, c: Client;
beforeAll(async () => {
  mkdirSync(join(homes, "ptestproj01"), { recursive: true });
  writeFileSync(join(homes, "ptestproj01", ".bash_history"), "ls\n");
  s = await startServer({ home, env: { HOME: testHome } });
  c = client(s.base);
}, 30000);
afterAll(async () => { await s?.stop(); });

describe("(Stage 7.0d, D377) the old per-project HOME folders' cleanup is gone", () => {
  test("GET / POST /api/cleanup/homes answer 404 and homes/<project id> folders stay as they are", async () => {
    expect([(await c.get("/api/cleanup/homes")).status, (await c.post("/api/cleanup/homes", {})).status]).toEqual([404, 404]);
    expect(readFileSync(join(homes, "ptestproj01", ".bash_history"), "utf8")).toBe("ls\n");
    expect(existsSync(join(ROOT_SRC, "old-homes.ts"))).toBe(false);
  });
});

describe("folderBytes through a backend", () => {
  const fake = (r: Partial<RunResult>, path?: unknown) => {
    const calls: { argv: readonly string[]; opts: RunOptions }[] = [];
    return { calls, b: { ...(path ? { path } : {}), run: async (argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> => { calls.push({ argv, opts }); return { code: 0, stdout: "", stderr: "", truncated: false, timedOut: false, ...r }; } } as any };
  };
  test("du -sk . in the folder (KiB to bytes); not known without du's number, on a failure, too slow, on a Windows host", async () => {
    const ok = fake({ stdout: "1234\t.\n" });
    expect(await folderBytes(ok.b, "/p/.piayn/worktrees/7")).toBe(1234 * 1024);
    expect(ok.calls.map((c) => [c.argv, c.opts.cwd, c.opts.timeoutMs])).toEqual([[["du", "-sk", "."], "/p/.piayn/worktrees/7", 5000]]);
    for (const r of [{ code: 1, stdout: "12\t.\n" }, { timedOut: true, code: null }, { stdout: "nothing" }]) expect(await folderBytes(fake(r).b, "/w")).toBeNull();
    const win = fake({ stdout: "1\t.\n" }, WIN32_PATHS);
    expect([await folderBytes(win.b, "C:\\p"), win.calls.length]).toEqual([null, 0]);
  });
});

describe.skipIf(!Bun.which("git"))("GET / POST /api/cleanup over HTTP (a local project's repository)", () => {
  const P = join(tmp, "repo");
  let pid = "";
  const id: Record<string, string> = {};
  const wt = (sid: string) => join(P, ".piayn", "worktrees", sid);
  test("setup: archived sessions (a dirty worktree, a clean one, none), an active one with a worktree", async () => {
    mkdirSync(P, { recursive: true });
    hostGit(P, ["init", "-q"]);
    writeFileSync(join(P, "a.txt"), "one\n");
    writeFileSync(join(P, ".gitignore"), ".env*\n");
    hostGit(P, ["add", "-A"]);
    hostGit(P, ["commit", "-q", "-m", "init"]);
    const r = await c.post("/api/projects", { path: P });
    pid = r.j.project?.id ?? r.j.id;
    for (const [name, worktree] of [["dirty", true], ["clean", true], ["plain", false], ["active", true]] as const) {
      const n = await c.post("/api/sessions", { projectId: pid, worktree });
      expect(n.status).toBe(201);
      id[name] = String(n.j.id);
      if (name !== "active") expect((await c.post(`/api/sessions/${id[name]}/archive`, { archived: true })).status).toBe(200);
    }
    writeFileSync(join(wt(id.dirty!), "a.txt"), "one\ntwo\n");
    writeFileSync(join(wt(id.dirty!), "new.txt"), "x".repeat(20_000));
    writeFileSync(join(wt(id.dirty!), ".env"), "KEY=1\n");
  }, 60000);

  test("the plan: the archived ones, oldest first, each worktree's look and size, added up; the active one not; days filters", async () => {
    let r = await c.get("/api/cleanup?days=0");
    expect(r.status).toBe(200);
    expect(r.j.sessions.map((x: any) => x.id)).toEqual([id.dirty, id.clean, id.plain]);
    const [d, k, p] = r.j.sessions;
    expect([d.projectId, d.worktree.branch, d.worktree.loss, typeof d.updatedAt]).toEqual([pid, `piayn/${id.dirty}`, { changes: { count: 2 }, env: { count: 1, paths: [".env"] } }, "number"]);
    expect([k.worktree.loss, p.worktree]).toEqual([{ changes: { count: 0 }, env: { count: 0, paths: [] } }, undefined]);
    expect([d.worktree.bytes >= 20_000, k.worktree.bytes > 0]).toEqual([true, true]);
    expect(r.j.totals).toEqual({ sessions: 3, worktrees: 2, changes: 2, env: 1, unknown: 0, bytes: d.worktree.bytes + k.worktree.bytes, bytesUnknown: 0 });
    expect([r.j.days, r.j.more]).toEqual([0, false]);
    r = await c.get("/api/cleanup?days=7"); // (all of them were used today)
    expect([r.status, r.j.sessions, r.j.totals.sessions]).toEqual([200, [], 0]);
    expect((await c.get("/api/cleanup")).j.days).toBe(30);
    for (const q of ["days=5", "days=-1", "days=x"]) expect([q, (await c.get(`/api/cleanup?${q}`)).j.code]).toEqual([q, "bad_days"]);
    expect((await c.get("/api/cleanup/nope")).status).toBe(404);
  }, 30000);

  test("a run's request is checked: ids (1 to CLEANUP_MAX numbers), mode", async () => {
    for (const body of [{}, { ids: [], mode: "sessions" }, { ids: ["1"], mode: "all" }, { ids: [1], mode: "sessions" }, { ids: ["x"], mode: "worktrees" }, { ids: Array.from({ length: CLEANUP_MAX + 1 }, (_, i) => String(i + 1)), mode: "sessions" }]) {
      const r = await c.post("/api/cleanup", body);
      expect([JSON.stringify(body).slice(0, 40), r.status, r.j.code]).toEqual([JSON.stringify(body).slice(0, 40), 400, "bad_cleanup"]);
    }
  });

  test("worktrees only: the archived one's folder goes (its empty branch too, the session kept), an active one stays (not_archived), one with none stays", async () => {
    const r = await c.post("/api/cleanup", { ids: [id.dirty, id.active, id.plain], mode: "worktrees" });
    // (Stage 13.1d) a session opened in the clean one's folder as another project: it stays (in_use)
    const op = await c.post("/api/projects", { path: wt(id.clean!) }), opid = String(op.j.project?.id ?? op.j.id);
    const os = await c.post("/api/sessions", { projectId: opid });
    expect(os.status).toBe(201);
    expect((await c.post("/api/cleanup", { ids: [id.clean], mode: "worktrees" })).j).toEqual({ done: [], stayed: [{ id: id.clean, why: "in_use" }] });
    // (Stage 13.3a, D674) in the trash, still restorable: the same
    expect((await c.post(`/api/sessions/${os.j.id}/delete`, {})).status).toBe(200);
    expect((await c.post("/api/cleanup", { ids: [id.clean], mode: "worktrees" })).j).toEqual({ done: [], stayed: [{ id: id.clean, why: "in_use" }] });
    expect(existsSync(wt(id.clean!))).toBe(true);
    expect((await c.post(`/api/projects/${opid}/remove`, { sessions: "delete" })).status).toBe(200);
    expect([r.status, r.j]).toEqual([200, { done: [id.dirty], stayed: [{ id: id.active, why: "not_archived" }, { id: id.plain, why: "no_worktree" }] }]);
    expect([existsSync(wt(id.dirty!)), existsSync(wt(id.active!))]).toEqual([false, true]);
    expect(hostGit(P, ["branch", "--list", `piayn/${id.dirty}`]).trim()).toBe(""); // (Stage 11.9t, D601: no commit of its own)
    const st = (await c.get(`/api/sessions/${id.dirty}/state`)).j;
    expect([st.worktree, st.archived ?? (await c.get("/api/sessions?archived=1")).j.sessions.some((x: any) => x.id === id.dirty)]).toEqual([undefined, true]);
    const plan = (await c.get("/api/cleanup?days=0")).j;
    expect([plan.totals.worktrees, plan.sessions.find((x: any) => x.id === id.dirty).worktree]).toEqual([1, undefined]);
  }, 30000);

  test("sessions: deleted as Delete does (in the trash: their worktrees go once deleted for good, empty branches too); one already gone stays (gone)", async () => {
    const r = await c.post("/api/cleanup", { ids: [id.clean, id.plain, "999999"], mode: "sessions" });
    expect([r.status, r.j]).toEqual([200, { done: [id.clean, id.plain], stayed: [{ id: "999999", why: "gone" }] }]);
    for (const x of [id.clean, id.plain]) expect((await c.get(`/api/sessions/${x}/state`)).status).toBe(404);
    expect(existsSync(wt(id.clean!))).toBe(true);
    expect((await c.post(`/api/trash/${id.clean}/purge`, {})).status).toBe(200);
    expect(existsSync(wt(id.clean!))).toBe(false);
    expect(hostGit(P, ["branch", "--list", `piayn/${id.clean}`]).trim()).toBe(""); // (Stage 11.9t, D601)
    expect((await c.get(`/api/sessions/${id.active}/state`)).status).toBe(200);
    await waitLog(s, "cleanup of archived sessions (sessions): 2 done, 1 stayed");
  }, 30000);
});
