// The old default project's sessions becoming a normal project (legacy.ts; Stage 3.0q: split out of
// server-projects.test.ts): no projectId / "default" -> one project "workspace" (idempotent second start, rename,
// delete with its sessions), no session -> nothing, a missing folder -> unavailable; and the production layout
// (PIAYN_HOME = ~/.piayn inside $HOME). The other legacy cases (which folder is used, a corrupt projects.json, counts
// past 1000 conversations) are in server-projects-legacy-edge.test.ts. Servers run with PIAYN_STUB=1 on 127.0.0.1
// (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/server-projects-legacy.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, sh, waitReply } from "./helpers/http.ts";
import { projectsFile, seedLegacy } from "./helpers/legacy.ts";
import { hostHomeOf, startServer, waitLog } from "./helpers/server.ts";

cleanEnv();

const tmp = tmpHome("piayn-sp-leg-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const SERVER_ENV = { HOME: testHome };

describe("the old default project's sessions become a normal project (legacy.ts)", () => {
  test("no projectId / \"default\" (active and archived) -> one project \"workspace\" (regular id, legacy mark); tools, HOME, uploads; a second start changes nothing; rename, recolor, delete with its sessions", async () => {
    const home = join(tmp, "home-mig");
    mkdirSync(join(home, "workspace"), { recursive: true, mode: 0o700 });
    const ws = realpathSync(join(home, "workspace"));
    const L = await seedLegacy(home, ws);
    mkdirSync(join(ws, "uploads", L.plain), { recursive: true });
    writeFileSync(join(ws, "uploads", L.plain, "old.png"), Buffer.from(PNG_1x1, "base64")); // stored by the old release
    expect(existsSync(projectsFile(home))).toBe(false);
    let s = await startServer({ home, env: SERVER_ENV });
    let pid = "";
    try {
      const c = client(s.base);
      const pj = (await c.get("/api/projects?counts=1")).j.projects;
      expect(pj).toHaveLength(1);
      pid = pj[0].id;
      expect(pid).toMatch(/^p[a-z0-9]{10}$/);
      expect(pj[0]).toMatchObject({ path: ws, name: "", defaultName: "workspace", available: true, sessions: { active: 2, archived: 1 } });
      const active = (await c.get("/api/sessions")).j.sessions, archived = (await c.get("/api/sessions?archived=1")).j.sessions;
      expect(Object.fromEntries(active.map((x: any) => [x.id, x.projectId]))).toEqual({ [L.plain]: pid, [L.dflt]: pid });
      expect(archived.map((x: any) => [x.id, x.projectId])).toEqual([[L.archived, pid]]);
      expect((await c.get(`/api/sessions?project=${pid}`)).j.sessions.map((x: any) => x.id).sort()).toEqual([L.plain, L.dflt].sort());
      expect((await c.get(`/api/sessions/${L.dflt}/state`)).j.projectId).toBe(pid);
      expect((await c.get(`/api/sessions/${L.deleted}/state`)).status).toBe(404);
      // the tools run in the folder on this computer, with the commands' HOME like every project (Stage 6.4a, D351)
      expect((await sh(c, L.plain, "pwd; echo $HOME")).output.trim()).toBe(`${ws}\n${hostHomeOf(home)}`);
      expect(existsSync(join(home, "homes", pid))).toBe(false);
      await c.post(`/api/sessions/${L.plain}/messages`, { text: "STUB_CWD" });
      expect((await waitReply(c, L.plain, "cwd=")).text).toBe(`cwd=${ws}`);
      // uploads: the old one is still shown (read from uploads/<id>), a new one goes to .piayn/uploads/<id>
      expect((await fetch(`${s.base}/api/sessions/${L.plain}/uploads/old.png`)).status).toBe(200);
      const up = await c.post(`/api/sessions/${L.plain}/uploads`, { name: "new.png", data: PNG_1x1 });
      expect([up.status, up.j.path]).toEqual([201, `.piayn/uploads/${L.plain}/new.png`]);
      const sent = await c.post(`/api/sessions/${L.plain}/messages`, { text: "see", attachments: [{ name: "old.png" }, { name: "new.png" }] });
      expect(sent.status).toBe(202);
      for (const end = Date.now() + 10000; (await c.get(`/api/sessions/${L.plain}/state`)).j.busy && Date.now() < end; ) await Bun.sleep(20);
      // a new session there stores its projectId like any other
      expect((await c.post("/api/sessions", { projectId: pid })).status).toBe(201);
      const disk = JSON.parse(readFileSync(projectsFile(home), "utf8"));
      expect(disk.projects).toEqual([expect.objectContaining({ id: pid, path: ws, name: "", color: null, legacy: "default" })]);
      expect(mode(projectsFile(home))).toBe("600");
      await waitLog(s, `legacy default project: 2 active and 1 archived session(s) now belong to project ${pid} (${ws}, added)`);
    } finally { await s.stop(); }
    // a second start: nothing to do, nothing written
    const before = readFileSync(projectsFile(home), "utf8"), mtime = statSync(projectsFile(home)).mtimeMs;
    s = await startServer({ home, env: SERVER_ENV });
    try {
      const c = client(s.base);
      expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toEqual([pid]);
      expect(readFileSync(projectsFile(home), "utf8")).toBe(before);
      expect(statSync(projectsFile(home)).mtimeMs).toBe(mtime);
      expect(s.log()).not.toContain("now belong");
      // an ordinary project now
      expect((await c.post(`/api/projects/${pid}/rename`, { name: "Old stuff" })).j.name).toBe("Old stuff");
      expect((await c.post(`/api/projects/${pid}/recolor`, { color: "green" })).j.color).toBe("green");
      const n = (await c.get("/api/projects?counts=1")).j.projects[0].sessions;
      expect(n).toEqual({ active: 3, archived: 1, trash: 1 }); // (Stage 13.1e: its deleted one, in the trash)
      const r = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete", expect: n });
      expect([r.status, r.j.deleted?.length, r.j.code]).toEqual([200, 4, undefined]);
      expect(r.j.deleted).toEqual(expect.arrayContaining([L.plain, L.dflt, L.archived]));
      expect((await c.get("/api/projects")).j.projects).toEqual([]);
      expect(JSON.parse(readFileSync(projectsFile(home), "utf8")).projects).toEqual([]);
      expect(existsSync(join(ws, "uploads", L.plain, "old.png"))).toBe(true); // the folder and its files stay
    } finally { await s.stop(); }
    // and it stays gone: the deleted sessions are no reason to migrate again
    s = await startServer({ home, env: SERVER_ENV });
    try {
      expect((await client(s.base).get("/api/projects")).j.projects).toEqual([]);
      expect(s.log()).not.toContain("now belong");
    } finally { await s.stop(); }
  }, 120000);

  test("no session of the old default project (a deleted one does not count): no project is created or written; how far the scan looked is (Stage 5.3f)", async () => {
    const home = join(tmp, "home-mig-none");
    mkdirSync(join(home, "workspace"), { recursive: true, mode: 0o700 });
    const L = await seedLegacy(home, realpathSync(join(home, "workspace")), { only: "deleted" });
    const s = await startServer({ home, env: SERVER_ENV });
    try {
      const c = client(s.base);
      expect((await c.get("/api/projects")).j.projects).toEqual([]);
      expect((await c.get("/api/sessions")).j.sessions).toEqual([]);
      expect(existsSync(projectsFile(home))).toBe(false);
      // the next start's scan stops at it (tests/legacy-scan.test.ts)
      const mark = join(home, "data", "legacy-scan.json");
      expect([JSON.parse(readFileSync(mark, "utf8")), mode(mark)]).toEqual([{ v: 1, noneThrough: Number(L.deleted) }, "600"]);
    } finally { await s.stop(); }
  }, 60000);

  test("the folder is gone: the project is still added (unavailable, project_missing), its sessions show up, its tools fail cleanly, deleting it works", async () => {
    const home = join(tmp, "home-mig-gone");
    mkdirSync(join(home, "workspace"), { recursive: true, mode: 0o700 });
    const ws = realpathSync(join(home, "workspace"));
    const L = await seedLegacy(home, ws);
    rmSync(ws, { recursive: true });
    const s = await startServer({ home, env: SERVER_ENV });
    try {
      const c = client(s.base);
      const pj = (await c.get("/api/projects?counts=1")).j.projects;
      expect(pj).toEqual([expect.objectContaining({ path: ws, available: false, reason: "project_missing", sessions: { active: 2, archived: 1, trash: 1 } })]);
      const pid = pj[0].id;
      expect((await c.get("/api/sessions")).j.sessions.map((x: any) => x.projectId)).toEqual([pid, pid]);
      const t = await sh(c, L.plain, "pwd");
      expect([t.status, t.output.includes("project_missing")]).toEqual(["error", true]);
      expect((await c.post("/api/sessions", { projectId: pid })).j).toMatchObject({ code: "project_unavailable", params: { reason: "project_missing" } });
      const r = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete" });
      expect([r.status, r.j.deleted.length]).toEqual([200, 3]);
      expect((await c.get("/api/projects")).j.projects).toEqual([]);
    } finally { await s.stop(); }
  }, 60000);
});

describe("the production layout: PIAYN_HOME = ~/.piayn (inside $HOME)", () => {
  test("its shape (no projects.json, sessions without projectId, ~/.piayn/workspace): migrated to ~/.piayn/workspace; $HOME itself can be a project (asked first) and shows .ssh / data, ~/.piayn and inside it cannot (Stage 6.5i); the start warns of such projects an older version took", async () => {
    const ph = join(tmp, "prodhome");
    const piayn = join(ph, ".piayn");
    mkdirSync(join(ph, "code", "app"), { recursive: true });
    mkdirSync(join(ph, ".ssh"), { recursive: true });
    writeFileSync(join(ph, ".ssh", "id_prod"), "PROD-FAKE-SSH-KEY\n");
    mkdirSync(join(piayn, "workspace"), { recursive: true, mode: 0o700 });
    mkdirSync(join(piayn, "homes"), { recursive: true, mode: 0o700 });
    const ws = realpathSync(join(piayn, "workspace"));
    const L = await seedLegacy(piayn, ws);
    const s = await startServer({ home: piayn, env: { ...SERVER_ENV, HOME: ph } });
    try {
      const c = client(s.base);
      const pj = (await c.get("/api/projects")).j.projects;
      expect(pj).toEqual([expect.objectContaining({ path: ws, available: true, display: "~/.piayn/workspace", defaultName: "workspace" })]);
      const sd = L.plain;
      expect((await sh(c, sd, "pwd")).output.trim()).toBe(ws);
      const a = await c.post("/api/projects", { path: join(ph, "code", "app") });
      expect([a.status, a.j.display]).toEqual([201, "~/code/app"]);
      expect((await sh(c, (await c.post("/api/sessions", { projectId: a.j.id })).j.id, "pwd")).output.trim()).toBe(join(ph, "code", "app"));
      // (all refused by the old deny list: credential_dir, piayn_state, piayn_home, home; Stage 6.5i, D354: ~/.piayn and
      // inside it again, but for the old default project's folder)
      mkdirSync(join(ws, "x"), { recursive: true });
      for (const [p, want] of [[join(ws, "x"), 201], [join(piayn, "logs"), 400], [piayn, 400]] as const) {
        expect([p, (await c.post("/api/projects", { path: p })).status]).toEqual([p, want]);
      }
      expect((await c.post("/api/projects", { path: ph })).j.code).toBe("project_holds_piayn_home");
      const hp = await c.post("/api/projects", { path: ph, holdsHome: true });
      expect([hp.status, hp.j.display, hp.j.available]).toEqual([201, "~", true]);
      // a bash tool in the $HOME project sees ~/.ssh and piayn's own data (no path masks)
      const sh2 = (await c.post("/api/sessions", { projectId: hp.j.id })).j.id;
      const seen = (await sh(c, sh2, `ls -a .ssh; cat .ssh/id_prod; ls .piayn/data; echo END`)).output;
      expect(seen).toContain("id_prod");
      expect(seen).toContain("PROD-FAKE-SSH-KEY");
      expect(seen).toContain("projects.json");
      expect((await c.get(`/api/fs?path=${encodeURIComponent(ws)}`)).status).toBe(200);
      expect((await c.get(`/api/fs?path=${encodeURIComponent(piayn)}`)).j.dirs.map((d: any) => d.name)).toContain("workspace");
      expect((await c.get(`/api/fs?path=${encodeURIComponent(join(piayn, "data"))}`)).status).toBe(200);
      expect((await c.get(`/api/fs?path=${encodeURIComponent(join(piayn, "logs"))}`)).status).toBe(200);
      await s.stop();
      // a project inside ~/.piayn that an older version added (written by hand here): the next start keeps it and warns,
      // and warns of the $HOME project; the old default project's folder and what is inside it are no warning
      const file = join(piayn, "data", "projects.json");
      const doc = JSON.parse(readFileSync(file, "utf8"));
      doc.projects.push({ id: "pinsidelogs", path: join(piayn, "logs"), name: "", color: null, createdAt: 1, lastUsed: 1 });
      writeFileSync(file, JSON.stringify(doc));
      const s2 = await startServer({ home: piayn, env: { ...SERVER_ENV, HOME: ph } });
      try {
        const log = await waitLog(s2, "warning: project pinsidelogs (");
        expect(log).toContain(`warning: project pinsidelogs (${join(piayn, "logs")}) is piayn's data folder or inside it`);
        expect(log).toContain(`warning: project ${hp.j.id} (${ph}) holds piayn's data folder ${piayn}`);
        expect(log.match(/warning: project p[a-z0-9]{10} \(/g)).toHaveLength(2);
        expect((await client(s2.base).get("/api/projects")).j.projects.find((x: any) => x.id === "pinsidelogs")).toMatchObject({ available: true });
      } finally { await s2.stop(); }
    } finally { await s.stop(); }
  }, 60000);
});
