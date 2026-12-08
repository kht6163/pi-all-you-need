// The old default project's sessions, the remaining cases (legacy.ts; Stage 3.0q: split out of
// server-projects.test.ts): the folder the sessions recorded wins (PIAYN_WORKSPACE is gone, --workspace exits 2; an
// empty $PIAYN_HOME/workspace loses; a moved home falls back to it), counts / remove / ?project= past 1000
// conversations, and a corrupt projects.json (never overwritten, nothing migrated). The describe title is the one in
// server-projects-legacy.test.ts. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp PIAYN_HOME and
// HOME. Run:
//   bun test tests/server-projects-legacy-edge.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, sh } from "./helpers/http.ts";
import { seedLegacy } from "./helpers/legacy.ts";
import { piaynCli, startServer, waitLog } from "./helpers/server.ts";

cleanEnv();

const tmp = tmpHome("piayn-sp-edge-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });

const SERVER_ENV = { HOME: testHome };

describe("the old default project's sessions become a normal project (legacy.ts)", () => {
  test("PIAYN_WORKSPACE is gone: the folder the sessions recorded (their cwd) is used; the env is ignored, --workspace exits 2", async () => {
    const home = join(tmp, "home-migr2");
    const OLD = join(tmp, "proj-oldws");
    mkdirSync(OLD, { recursive: true });
    writeFileSync(join(OLD, "marker.txt"), "old-ws\n");
    const L = await seedLegacy(home, realpathSync(OLD)); // the old release ran with PIAYN_WORKSPACE=OLD
    const s = await startServer({ home, env: { ...SERVER_ENV, PIAYN_WORKSPACE: join(tmp, "elsewhere") } });
    try {
      const c = client(s.base);
      const pj = (await c.get("/api/projects")).j.projects;
      expect(pj).toEqual([expect.objectContaining({ path: realpathSync(OLD), defaultName: "proj-oldws", available: true })]);
      expect((await sh(c, L.plain, "cat marker.txt")).output).toContain("old-ws");
      expect(existsSync(join(home, "workspace"))).toBe(false);
      expect(existsSync(join(tmp, "elsewhere"))).toBe(false);
    } finally { await s.stop(); }
    const r = piaynCli(["serve", "--home", join(tmp, "home-flag"), "--workspace", OLD], { HOME: testHome });
    expect(r.code).toBe(2);
    expect(r.out).toContain("--workspace was removed");
    expect(existsSync(join(tmp, "home-flag"))).toBe(false); // refused before the home is created
  }, 60000);

  test("the folder the sessions recorded (PIAYN_WORKSPACE) wins over an existing, empty $PIAYN_HOME/workspace; a moved home (recorded folder gone) falls back to $PIAYN_HOME/workspace", async () => {
    // an older `piayn init` / `token` without PIAYN_WORKSPACE created <home>/workspace empty; `serve` used OLD
    const home = join(tmp, "home-prio");
    const OLD = join(tmp, "proj-prio-old");
    mkdirSync(OLD, { recursive: true });
    writeFileSync(join(OLD, "marker.txt"), "real-ws\n");
    mkdirSync(join(home, "workspace"), { recursive: true, mode: 0o700 });
    const L = await seedLegacy(home, realpathSync(OLD));
    let s = await startServer({ home, env: SERVER_ENV });
    try {
      const c = client(s.base);
      expect((await c.get("/api/projects")).j.projects).toEqual([expect.objectContaining({ path: realpathSync(OLD), available: true })]);
      expect((await sh(c, L.plain, "cat marker.txt")).output).toContain("real-ws");
    } finally { await s.stop(); }
    // moved home: the recorded folder no longer exists, <home>/workspace does
    const home2 = join(tmp, "home-prio-moved");
    const GONE = join(tmp, "proj-prio-gone");
    mkdirSync(GONE, { recursive: true });
    mkdirSync(join(home2, "workspace"), { recursive: true, mode: 0o700 });
    await seedLegacy(home2, realpathSync(GONE));
    rmSync(GONE, { recursive: true });
    s = await startServer({ home: home2, env: SERVER_ENV });
    try {
      expect((await client(s.base).get("/api/projects")).j.projects).toEqual([expect.objectContaining({ path: realpathSync(join(home2, "workspace")), available: true })]);
    } finally { await s.stop(); }
  }, 60000);

  test("more than 1000 conversations (deleted ones too): counts stay complete, an empty project can be removed, ?project= finds old sessions", async () => {
    const home = join(tmp, "home-cap");
    const P = join(tmp, "proj-cap"), Q = join(tmp, "proj-cap-q"), R = join(tmp, "proj-cap-r");
    for (const d of [P, Q, R]) mkdirSync(d, { recursive: true });
    // (Stage 10.6ay, wave 10.6 SW W3) the 1001 sessions of R and the 800 deletes go over HTTP eight at a time (were one
    // by one, most of this file's time): the same routes, the server's commits one after another as before
    const s = await startServer({ home, env: SERVER_ENV });
    try {
      const c = client(s.base);
      const p = (await c.post("/api/projects", { path: P })).j.id;
      const q = (await c.post("/api/projects", { path: Q })).j.id;
      const rr = (await c.post("/api/projects", { path: R })).j.id;
      const old = (await c.post("/api/sessions", { projectId: q })).j.id;
      const deleted: number[] = [];
      for (let i = 0; i < 1001; i += 8) {
        await Promise.all(Array.from({ length: Math.min(8, 1001 - i) }, async (_, k) => {
          const id = (await c.post("/api/sessions", { projectId: rr })).j.id;
          if (i + k < 800) deleted.push((await c.post(`/api/sessions/${id}/delete`, {})).status);
        }));
      }
      expect([deleted.length, deleted.every((x) => x === 200)]).toEqual([800, true]);
      const r = (await c.get("/api/projects?counts=1")).j;
      expect(r.countsComplete).toBe(true);
      const counts = Object.fromEntries(r.projects.map((x: any) => [x.id, x.sessions]));
      expect(counts).toEqual({ [rr]: { active: 201, archived: 0 }, [p]: { active: 0, archived: 0 }, [q]: { active: 1, archived: 0 } });
      // the global list is full (200) and does not reach the old session; the per-project list does
      const all = (await c.get("/api/sessions")).j.sessions;
      expect([all.length, all.some((x: any) => x.id === old)]).toEqual([200, false]);
      expect((await c.get(`/api/sessions?project=${q}`)).j.sessions.map((x: any) => x.id)).toEqual([old]);
      expect((await c.get(`/api/sessions?project=${rr}`)).j.sessions.length).toBe(200);
      expect((await c.post(`/api/projects/${p}/remove`, {})).status).toBe(200);
      const rq = await c.post(`/api/projects/${q}/remove`, {});
      expect([rq.status, rq.j.code, rq.j.params]).toEqual([409, "project_in_use", { active: 1, archived: 0 }]);
    } finally { await s.stop(); }
  }, 180000);

  test("a corrupt projects.json: no project, never overwritten; the old default's sessions are not migrated (no project, tools refused)", async () => {
    const home = join(tmp, "home-corrupt");
    mkdirSync(join(home, "workspace"), { recursive: true, mode: 0o700 });
    const L = await seedLegacy(home, realpathSync(join(home, "workspace")));
    writeFileSync(join(home, "data", "projects.json"), "{oops", { mode: 0o600 });
    const s = await startServer({ home, env: SERVER_ENV });
    try {
      const c = client(s.base);
      const r = await c.get("/api/projects");
      expect([r.j.unreadable, r.j.projects]).toEqual([true, []]);
      mkdirSync(join(tmp, "projD"), { recursive: true });
      expect((await c.post("/api/projects", { path: join(tmp, "projD") })).j.code).toBe("projects_unreadable");
      expect((await c.post("/api/projects", { path: join(tmp, "projD") })).status).toBe(503);
      expect((await c.post("/api/sessions", {})).j.code).toBe("project_required");
      expect((await c.get("/api/sessions")).j.sessions.map((x: any) => x.projectId)).toEqual(["", ""]);
      const t = await sh(c, L.plain, "pwd");
      expect([t.status, t.output.includes("project_removed")]).toEqual(["error", true]);
      await waitLog(s, "projects.json cannot be read; not migrated");
    } finally { await s.stop(); }
    expect(readFileSync(join(home, "data", "projects.json"), "utf8")).toBe("{oops");
  }, 60000);
});
