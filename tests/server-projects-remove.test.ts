// Removing a project together with its sessions (Stage 3.0q: split out of server-projects.test.ts):
// POST /api/projects/:id/remove {sessions: "delete"} and its refusals (project_in_use without the flag, project_busy
// while a session works or runs a "!" command, project_changed when the counts moved, bad modes), open streams getting `gone`, what stays
// (the folder, uploads, other projects), and 401 under --auth token. The server runs with PIAYN_STUB=1 on 127.0.0.1
// (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/server-projects-remove.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bwrapAvailable } from "../src/sandbox.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client } from "./helpers/http.ts";
import { piaynCli, startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();

const tmp = tmpHome("piayn-sp-rm-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const SERVER_ENV = { HOME: testHome };

describe("delete a project together with its sessions (POST /api/projects/:id/remove {sessions: \"delete\"})", () => {
  const home = join(tmp, "home-del");
  const D = join(tmp, "projDel"), E = join(tmp, "projDelBusy"), F = join(tmp, "projDelOther"), S = join(tmp, "projDelShell");
  for (const d of [D, E, F, S]) mkdirSync(d, { recursive: true });
  writeFileSync(join(D, "keep.txt"), "KEEP\n");
  let s: Srv;
  let c: ReturnType<typeof client>;
  const ids = async (archived = false) => (await c.get(`/api/sessions${archived ? "?archived=1" : ""}`)).j.sessions.map((x: any) => x.id);

  test("start; without the flag the old rule holds (409 project_in_use); a bad mode 400; \"default\" is no project (404)", async () => {
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    const d = (await c.post("/api/projects", { path: D })).j;
    const sd = (await c.post("/api/sessions", { projectId: d.id })).j.id;
    let r = await c.post(`/api/projects/${d.id}/remove`, {});
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_in_use", { active: 1, archived: 0 }]);
    r = await c.post(`/api/projects/${d.id}/remove`, { sessions: "keep" });
    expect([r.status, r.j.code]).toEqual([400, "bad_remove_mode"]);
    r = await c.post("/api/projects/default/remove", { sessions: "delete" });
    expect([r.status, r.j.code]).toEqual([404, "no_such_project"]);
    r = await c.post("/api/projects/pzzzzzzzzzz/remove", { sessions: "delete" });
    expect([r.status, r.j.code]).toEqual([404, "no_such_project"]);
    expect(await ids()).toContain(sd);
  }, 40000);

  test("with it: the project and every session (active and archived) go, open streams get `gone`; the folder, uploads and other projects stay; the sandbox is released", async () => {
    const d = (await c.get("/api/projects")).j.projects.find((p: any) => p.path === D);
    const f = (await c.post("/api/projects", { path: F })).j;
    const sd1 = (await c.get(`/api/sessions?project=${d.id}`)).j.sessions[0].id;
    const sd2 = (await c.post("/api/sessions", { projectId: d.id })).j.id;
    const sd3 = (await c.post("/api/sessions", { projectId: d.id })).j.id;
    await c.post(`/api/sessions/${sd3}/archive`, { archived: true });
    const sf = (await c.post("/api/sessions", { projectId: f.id })).j.id;
    const sf2 = (await c.post("/api/sessions", { projectId: f.id })).j.id;
    expect((await c.post(`/api/sessions/${sd1}/uploads`, { name: "pic.png", data: PNG_1x1 })).status).toBe(201);
    expect(existsSync(join(home, "data", "run", "sh", d.id))).toBe(true); // the upload made its sandbox
    expect((await c.get("/api/projects?counts=1")).j.projects.find((p: any) => p.id === d.id).sessions).toEqual({ active: 2, archived: 1 });
    // a stream of a session about to be deleted
    const ev = await fetch(`${s.base}/api/sessions/${sd2}/events`);
    const reader = (ev.body as ReadableStream<Uint8Array>).getReader();
    let got = "";
    const gone = (async () => { const dec = new TextDecoder(); const until = Date.now() + 10000; while (!got.includes("event: gone") && Date.now() < until) { const { value, done } = await reader.read(); if (done) break; got += dec.decode(value); } })();
    for (const end = Date.now() + 5000; !got && Date.now() < end; ) await Bun.sleep(20); // subscribed: its first event arrived
    const r = await c.post(`/api/projects/${d.id}/remove`, { sessions: "delete" });
    expect([r.status, r.j.ok, [...r.j.deleted].sort()]).toEqual([200, true, [sd1, sd2, sd3].sort()]);
    await gone;
    expect(got).toContain("event: gone");
    for (const id of [sd1, sd2, sd3]) expect([id, (await c.get(`/api/sessions/${id}/state`)).status]).toEqual([id, 404]);
    expect(await ids()).toEqual(expect.arrayContaining([sf, sf2]));
    for (const id of [sd1, sd2, sd3]) { expect(await ids()).not.toContain(id); expect(await ids(true)).not.toContain(id); }
    const left = (await c.get("/api/projects?counts=1")).j.projects;
    expect(left.map((p: any) => p.id)).toEqual([f.id]);
    expect(left.find((p: any) => p.id === f.id).sessions).toEqual({ active: 2, archived: 0 });
    expect(readFileSync(join(D, "keep.txt"), "utf8")).toBe("KEEP\n");
    expect(existsSync(join(D, ".piayn", "uploads", sd1, "pic.png"))).toBe(true); // uploads are kept, like a session delete
    expect(existsSync(join(home, "data", "run", "sh", d.id))).toBe(false);
    expect((await c.get(`/api/sessions?project=${d.id}`)).j.code).toBe("no_such_project");
    await waitLog(s, `project ${d.id} removed from the list with 3 session(s)`);
    // deleting a project with no sessions works with the flag too
    const g = (await c.post("/api/projects", { path: D })).j;
    expect((await c.post(`/api/projects/${g.id}/remove`, { sessions: "delete" })).j).toEqual({ ok: true, deleted: [] });
  }, 60000);

  test("refused while one of its sessions works (409 project_busy): nothing is deleted; once idle it goes", async () => {
    const e = (await c.post("/api/projects", { path: E })).j;
    const s1 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    const s2 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    expect((await c.post(`/api/sessions/${s1}/messages`, { text: "STUB_BASH:sleep 1" })).status).toBe(202);
    const r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete" });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_busy", { busy: 1 }]);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toContain(e.id);
    expect(await ids()).toEqual(expect.arrayContaining([s1, s2]));
    for (const end = Date.now() + 10000; (await c.get(`/api/sessions/${s1}/state`)).j.busy && Date.now() < end; ) await Bun.sleep(20);
    const ok = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete" });
    expect([ok.status, [...ok.j.deleted].sort()]).toEqual([200, [s1, s2].sort()]);
  }, 60000);

  test.skipIf(!bwrapAvailable())("refused while one of its sessions runs a \"!\" command (409 project_busy, Stage 3.3a): nothing is deleted; once it stops the project goes", async () => {
    const e = (await c.post("/api/projects", { path: S })).j;
    const s1 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    const shell = async () => !!(await c.get(`/api/sessions/${s1}/state`)).j.shell;
    expect((await c.post(`/api/sessions/${s1}/shell`, { command: `sleep 30.${TAG}` })).status).toBe(202);
    for (let i = 0; i < 200 && !(await shell()); i++) await Bun.sleep(20);
    const r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete" });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_busy", { busy: 1 }]);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toContain(e.id);
    expect(await ids()).toContain(s1);
    expect((await c.post(`/api/sessions/${s1}/shell/stop`, {})).j).toEqual({ ok: true, stopped: true });
    for (let i = 0; i < 200 && (await shell()); i++) await Bun.sleep(20);
    const ok = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete" });
    expect([ok.status, ok.j.deleted]).toEqual([200, [s1]]);
  }, 60000);

  test("expect {active, archived}: refused with the fresh counts when the sessions changed (409 project_changed, nothing deleted); bad expect 400; matching counts delete", async () => {
    const e = (await c.post("/api/projects", { path: E })).j;
    const s1 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    const s2 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    await c.post(`/api/sessions/${s2}/archive`, { archived: true });
    // the dialog showed 1 active, 0 archived; meanwhile another tab made s2 (and archived it)
    let r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete", expect: { active: 1, archived: 0 } });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_changed", { active: 1, archived: 1 }]);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toContain(e.id);
    expect(await ids()).toContain(s1);
    expect(await ids(true)).toContain(s2);
    // only the split changed (unarchived elsewhere): still refused
    await c.post(`/api/sessions/${s2}/archive`, { archived: false });
    r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete", expect: { active: 1, archived: 1 } });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_changed", { active: 2, archived: 0 }]);
    for (const bad of [{ active: -1, archived: 0 }, { active: 1.5, archived: 0 }, { active: "2", archived: 0 }, { active: 2 }, null, [2, 0]]) {
      r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete", expect: bad });
      expect([JSON.stringify(bad), r.status, r.j.code]).toEqual([JSON.stringify(bad), 400, "bad_remove_mode"]);
    }
    r = await c.post(`/api/projects/${e.id}/remove`, { expect: { active: 2, archived: 0 } }); // expect needs sessions "delete"
    expect([r.status, r.j.code]).toEqual([400, "bad_remove_mode"]);
    expect(await ids()).toEqual(expect.arrayContaining([s1, s2]));
    r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete", expect: { active: 2, archived: 0 } });
    expect([r.status, [...r.j.deleted].sort()]).toEqual([200, [s1, s2].sort()]);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).not.toContain(e.id);
  }, 60000);

  afterAll(async () => { await s?.stop(); });

  test("--auth token: remove answers 401 without the token", async () => {
    const h = join(tmp, "home-del-tok");
    expect(piaynCli(["token", "--home", h], { HOME: testHome }).code).toBe(0);
    const st = await startServer({ home: h, env: SERVER_ENV, args: ["--auth", "token"] });
    try {
      const r = await client(st.base).post("/api/projects/pabcdefghij/remove", { sessions: "delete" });
      expect(r.status).toBe(401);
    } finally { await st.stop(); }
  }, 60000);
});
