// Projects over HTTP (Stage 3.0q: split out of server-projects.test.ts): /api/projects*, /api/fs*, sessions per project,
// the tools in the session's project on this computer (Stage 6.4a, D351: its folder, the commands' HOME, the server's umask, no
// confinement), the project's AGENTS.md, uploads per project, remove rules, a deleted project folder, and the shared
// helper budget (ProjectRunners). There is no default project:
// a session always needs a project (400 project_required). The server runs with PIAYN_STUB=1 on 127.0.0.1 (random
// port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/server-projects-http.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, J, sh, tool, waitReply } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { hostHomeOf, startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();

const tmp = tmpHome("piayn-sp-http-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const testHome = join(tmp, "fake-home");
mkdirSync(join(testHome, ".ssh"), { recursive: true });
writeFileSync(join(testHome, ".ssh", "id_test"), "SSH-PRIVATE-KEY-MATERIAL\n");
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const SERVER_ENV = { HOME: testHome };

describe("projects over HTTP", () => {
  const home = join(tmp, "home1");
  const A = join(tmp, "projA"), B = join(tmp, "projB");
  mkdirSync(A, { recursive: true });
  mkdirSync(B, { recursive: true });
  writeFileSync(join(B, "b-secret.txt"), "PROJECT-B-ONLY\n");
  let s: Srv;
  let c: ReturnType<typeof client>;
  let a: any, b: any;
  // (Stage 6.4g) stopped whatever a test did: started by the first test, its stop() at the last test's end was skipped
  // whenever a test before it failed, and the server lived on (stop() a second time just waits for the exit)
  afterAll(async () => { await s?.stop(); });

  test("start; GET /api/projects: no project at all (no default), the colors; no workspace folder is made", async () => {
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    const r = await c.get("/api/projects");
    expect(r.status).toBe(200);
    expect(r.j.colors).toEqual(["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"]);
    expect(r.j.projects).toEqual([]);
    expect(r.j.unreadable).toBe(false);
    expect(existsSync(join(home, "workspace"))).toBe(false);
    expect(existsSync(join(home, "data", "projects.json"))).toBe(false); // nothing to migrate: nothing written
    // a session needs a project
    for (const body of ["", {}, { projectId: "" }, { projectId: null }, { projectId: 7 }, []]) {
      const x = await c.post("/api/sessions", body);
      expect([JSON.stringify(body), x.status, x.j.code]).toEqual([JSON.stringify(body), 400, "project_required"]);
    }
    expect((await c.post("/api/sessions", { projectId: "default" })).j.code).toBe("no_such_project");
  }, 40000);

  test("POST /api/projects: add, duplicates, no path rules but $PIAYN_HOME's (home, nested; $PIAYN_HOME and data/ refused, a folder holding it asked first: Stage 6.5i), missing, relative, bad color; 415 / 403 Origin / 413 / 404 id / 405", async () => {
    let r = await c.post("/api/projects", { path: A });
    expect(r.status).toBe(201);
    a = r.j;
    expect(a).toMatchObject({ path: A, available: true, defaultName: "projA" });
    expect("isDefault" in a).toBe(false);
    expect(a.id).toMatch(/^p[a-z0-9]{10}$/);
    r = await c.post("/api/projects", { path: B, name: "Bee", color: "red" });
    expect([r.status, r.j.name, r.j.color, r.j.colorAuto]).toEqual([201, "Bee", "red", false]);
    b = r.j;
    expect((await c.post("/api/projects", { path: `${A}/` })).j).toMatchObject({ code: "project_exists", params: { id: a.id } });
    expect((await c.post("/api/projects", { path: join(A, "sub") })).status).toBe(404);
    mkdirSync(join(A, "sub"), { recursive: true });
    // every one of these was refused by the old deny list (home, credential_dir, nested); added, then removed again (no
    // sessions) so the rest of the suite sees projA and projB only
    for (const p of [testHome, join(testHome, ".ssh"), join(A, "sub")]) {
      const x = await c.post("/api/projects", { path: p });
      expect([p, x.status, x.j.available]).toEqual([p, 201, true]);
      expect((await c.post(`/api/projects/${x.j.id}/remove`, {})).status).toBe(200);
    }
    // (Stage 6.5i, D354) $PIAYN_HOME and a folder inside it: never, said again with holdsHome
    for (const p of [home, join(home, "data"), join(home, "data", "run")]) {
      for (const body of [{ path: p }, { path: p, holdsHome: true }]) {
        const x = await c.post("/api/projects", body);
        expect([JSON.stringify(body), x.status, x.j.code]).toEqual([JSON.stringify(body), 400, "project_in_piayn_home"]);
      }
    }
    // a folder that holds it (/, the test's temp folder): 409 first, nothing added; added when the request says so
    for (const p of ["/", tmp]) {
      const x = await c.post("/api/projects", { path: p });
      expect([p, x.status, x.j.code]).toEqual([p, 409, "project_holds_piayn_home"]);
      const y = await c.post("/api/projects", { path: p, holdsHome: true });
      expect([p, y.status, y.j.available]).toEqual([p, 201, true]);
      await waitLog(s, `project ${y.j.id}: it holds piayn's data folder (confirmed; from `);
      expect((await c.post(`/api/projects/${y.j.id}/remove`, {})).status).toBe(200);
    }
    expect((await c.get("/api/projects")).j.projects.map((x: any) => x.path)).toEqual([A, B]);
    expect((await c.post("/api/projects", { path: "projA" })).j.code).toBe("path_not_absolute");
    expect((await c.post("/api/projects", { path: join(tmp, "x"), color: "#fff" })).j.code).toBe("bad_color");
    expect((await c.post("/api/projects", { path: A }, { origin: s.base })).status).toBe(415);
    expect((await c.post("/api/projects", { path: A }, { origin: "http://evil.example", ...J })).status).toBe(403);
    expect((await c.post("/api/projects", { path: A }, { ...J })).status).toBe(403);
    expect((await c.post("/api/projects", { path: "x".repeat(9000) })).status).toBe(413);
    expect((await c.post("/api/projects/NOPE/rename", { name: "x" })).status).toBe(404);
    expect((await c.post("/api/projects/pzzzzzzzzzz/rename", { name: "x" })).j.code).toBe("no_such_project");
    expect((await c.get(`/api/projects/${a.id}/rename`)).status).toBe(405);
  });

  test("rename / recolor; GET ?counts=1", async () => {
    let r = await c.post(`/api/projects/${a.id}/rename`, { name: "  Alpha  " });
    expect([r.status, r.j.name]).toEqual([200, "Alpha"]);
    expect((await c.post(`/api/projects/${a.id}/rename`, { name: "x".repeat(81) })).j.code).toBe("bad_name");
    r = await c.post(`/api/projects/${a.id}/recolor`, { color: "cyan" });
    expect([r.j.color, r.j.colorAuto]).toEqual(["cyan", false]);
    r = await c.post(`/api/projects/${a.id}/recolor`, { color: null });
    expect(r.j.colorAuto).toBe(true);
    expect((await c.post(`/api/projects/${a.id}/recolor`, { color: "pink" })).j.code).toBe("bad_color");
    expect((await c.post("/api/projects/default/rename", { name: "Scratch" })).status).toBe(404); // no default project
    r = await c.get("/api/projects?counts=1");
    expect(r.j.projects.map((p: any) => [p.id, p.sessions])).toEqual([[a.id, { active: 0, archived: 0 }], [b.id, { active: 0, archived: 0 }]]);
    expect(mode(join(home, "data", "projects.json"))).toBe("600");
  });

  test("GET /api/fs and POST /api/fs/mkdir", async () => {
    let r = await c.get("/api/fs");
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ path: testHome, display: "~", writable: true });
    expect(r.j.allowed).toBeUndefined();
    r = await c.get(`/api/fs?path=${encodeURIComponent(tmp)}`);
    expect(r.j.dirs.find((d: any) => d.name === "projA")).toMatchObject({ writable: true, projectId: a.id });
    expect(r.j.dirs.find((d: any) => d.name === "fake-home")).toMatchObject({ writable: true });
    // piayn's data/ and a credential folder are listed like any other folder
    expect((await c.get(`/api/fs?path=${encodeURIComponent(join(home, "data"))}`)).j.path).toBe(join(home, "data"));
    expect((await c.get(`/api/fs?path=${encodeURIComponent(testHome)}&hidden=1`)).j.dirs.map((d: any) => d.name)).toContain(".ssh");
    expect((await c.get(`/api/fs?path=${encodeURIComponent(join(testHome, ".ssh"))}`)).status).toBe(200);
    expect((await c.get(`/api/fs?path=${encodeURIComponent(join(tmp, "nope"))}`)).status).toBe(404);
    // a folder the server cannot read is a 403 with its code, never a 500 (Stage 4.7r pins it: pi-pocket (MIT) cd013d55's
    // fix; piayn's picker answered so since Stage 3.9b1, fs-browse.ts canOpen / pathError); root reads anything
    if (process.getuid?.() !== 0) {
      const locked = join(tmp, "locked-folder");
      mkdirSync(locked, { mode: 0o000 });
      try {
        const l = await c.get(`/api/fs?path=${encodeURIComponent(locked)}`);
        expect([l.status, l.j.code]).toEqual([403, "path_no_access"]);
      } finally { chmodSync(locked, 0o700); }
    }
    expect((await c.get("/api/fs?path=/")).j.parent).toBeNull();
    r = await c.post("/api/fs/mkdir", { path: join(tmp, "projC") });
    expect([r.status, r.j.path, r.j.writable]).toEqual([201, join(tmp, "projC"), true]);
    expect((await c.post("/api/fs/mkdir", { path: join(tmp, "projC") })).j.code).toBe("path_exists");
    expect((await c.post("/api/fs/mkdir", { path: join(A, "inner") })).status).toBe(201); // inside a project: fine
    expect((await c.post("/api/fs/mkdir", { path: join(home, "data", "x") })).status).toBe(201); // inside piayn's data/: fine
    // a typed path whose parents are missing ("Create it" in the picker): made with them (mkdir -p), "~" expanded
    r = await c.post("/api/fs/mkdir", { path: "~/typed/new/deep" });
    expect([r.status, r.j.path, r.j.display]).toEqual([201, join(testHome, "typed", "new", "deep"), "~/typed/new/deep"]);
    expect((await c.post("/api/fs/mkdir", { path: "~/typed/new" })).status).toBe(409);
    expect((await c.post("/api/fs/mkdir", { path: `${tmp}/q1/../q2` })).j.code).toBe("bad_path");
    expect(existsSync(join(tmp, "q1"))).toBe(false);
    expect((await c.post("/api/fs", {})).status).toBe(405);
  });

  let sa = "", sb = "";
  test("POST /api/sessions {projectId}; rows and /state carry projectId; ?project= filters", async () => {
    let r = await c.post("/api/sessions", { projectId: a.id });
    expect([r.status, r.j.projectId]).toEqual([201, a.id]);
    sa = r.j.id;
    sb = (await c.post("/api/sessions", { projectId: b.id })).j.id;
    r = await c.post("/api/sessions", "");
    expect([r.status, r.j.code]).toEqual([400, "project_required"]);
    expect((await c.post("/api/sessions", { projectId: "pzzzzzzzzzz" })).j.code).toBe("no_such_project");
    expect((await c.post("/api/sessions", { projectId: 7 })).j.code).toBe("project_required");
    const rows = (await c.get("/api/sessions")).j.sessions;
    expect(Object.fromEntries(rows.map((x: any) => [x.id, x.projectId]))).toEqual({ [sa]: a.id, [sb]: b.id });
    expect((await c.get(`/api/sessions?project=${a.id}`)).j.sessions.map((x: any) => x.id)).toEqual([sa]);
    expect((await c.get("/api/sessions?project=default")).status).toBe(404);
    expect((await c.get("/api/sessions?project=pzzzzzzzzzz")).status).toBe(404);
    expect((await c.get(`/api/sessions/${sa}/state`)).j.projectId).toBe(a.id);
    const p = (await c.get("/api/projects")).j.projects.find((x: any) => x.id === a.id);
    expect(p.lastUsed).toBeGreaterThanOrEqual(a.lastUsed);
  });

  test("tools run in the session's project on this computer (Stage 6.4a): pwd, HOME the commands' own, the server's umask (the test's: piayn sets none, D571), '~' that HOME, no confinement", async () => {
    expect((await sh(c, sa, "pwd")).output.trim()).toBe(A);
    const hh = hostHomeOf(home);
    expect((await sh(c, sa, "echo $HOME; touch ~/.cache-probe && echo homeok")).output).toContain(`${hh}\nhomeok`);
    expect(existsSync(join(hh, ".cache-probe"))).toBe(true);
    expect(existsSync(join(home, "homes", a.id))).toBe(false); // (no scratch HOME of its own any more)
    expect((await sh(c, sa, "echo hi > made-by-bash.txt; mkdir -p d1")).status).toBe("done");
    expect(mode(join(A, "made-by-bash.txt"))).toBe((0o666 & ~process.umask()).toString(8));
    expect(mode(join(A, "d1"))).toBe((0o777 & ~process.umask()).toString(8));
    expect((await tool(c, sa, "write", { path: "made-by-write.txt", content: "w\n" })).status).toBe("done");
    expect(mode(join(A, "made-by-write.txt"))).toBe((0o666 & ~process.umask()).toString(8));
    writeFileSync(join(hh, "x.txt"), "in the commands' HOME\n");
    const tilde = await tool(c, sa, "read", { path: "~/x.txt" });
    expect([tilde.status, String(tilde.output).includes("in the commands' HOME")]).toEqual(["done", true]);
    // paths outside the project are the host's, by bash and by the file tools (D348: the agent has the owner's rights)
    expect((await sh(c, sa, `cat ${B}/b-secret.txt`)).output).toContain("PROJECT-B-ONLY");
    expect(String((await tool(c, sa, "read", { path: "../projB/b-secret.txt" })).output)).toContain("PROJECT-B-ONLY");
  }, 120000);

  test("the project's AGENTS.md is in the system prompt (project_context, masked); a project without one has none", async () => {
    await maskingOn(s);
    writeFileSync(join(A, "AGENTS.md"), `Project A rules: run make check.\nkey sk-ant-api03-${"K".repeat(40)}\n`);
    try {
      await c.post(`/api/sessions/${sa}/messages`, { text: "STUB_CONTEXT" });
      const t = (await waitReply(c, sa, "context=")).text;
      expect(t).toContain("Project instructions from the project's context files");
      expect(t).toContain(`<file path="${realpathSync(A)}/AGENTS.md">\nProject A rules: run make check.`);
      expect(t).not.toContain("K".repeat(40));
      await c.post(`/api/sessions/${sb}/messages`, { text: "STUB_CONTEXT" });
      expect((await waitReply(c, sb, "context=")).text).toBe("context=(none)");
    } finally { rmSync(join(A, "AGENTS.md"), { force: true }); }
   }, 60000);
  test("uploads land in the project: A/.piayn/uploads/<id>; thumbnails", async () => {
    let r = await c.post(`/api/sessions/${sa}/uploads`, { name: "pic.png", data: PNG_1x1 });
    expect([r.status, r.j.path]).toEqual([201, `.piayn/uploads/${sa}/pic.png`]);
    expect(existsSync(join(A, ".piayn", "uploads", sa, "pic.png"))).toBe(true);
    expect(mode(join(A, ".piayn", "uploads", sa, "pic.png"))).toBe((0o666 & ~process.umask()).toString(8)); // (an ordinary file: the default mode, D571)
    const img = await fetch(`${s.base}/api/sessions/${sa}/uploads/pic.png`);
    expect([img.status, img.headers.get("content-type")]).toEqual([200, "image/png"]);
    // only the project's own place: a file under A/uploads/<id> (the old default project's place) is not served
    mkdirSync(join(A, "uploads", sa), { recursive: true });
    writeFileSync(join(A, "uploads", sa, "other.png"), Buffer.from(PNG_1x1, "base64"));
    expect((await fetch(`${s.base}/api/sessions/${sa}/uploads/other.png`)).status).toBe(404);
    // the message note names the project-relative path
    const sent = await c.post(`/api/sessions/${sa}/messages`, { text: "see", attachments: [{ name: "pic.png" }] });
    expect(sent.status).toBe(202);
  }, 60000);

  test("remove: refused while sessions exist (also archived), allowed after delete; the folder stays", async () => {
    let r = await c.post(`/api/projects/${b.id}/remove`, {});
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_in_use", { active: 1, archived: 0 }]);
    await c.post(`/api/sessions/${sb}/archive`, { archived: true });
    expect((await c.post(`/api/projects/${b.id}/remove`, {})).j.params).toEqual({ active: 0, archived: 1 });
    expect((await c.post("/api/projects/default/remove", {})).j.code).toBe("no_such_project");
    await c.post(`/api/sessions/${sb}/delete`, {});
    r = await c.post(`/api/projects/${b.id}/remove`, {});
    expect([r.status, r.j.ok]).toEqual([200, true]);
    expect(existsSync(join(B, "b-secret.txt"))).toBe(true);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toEqual([a.id]);
  });

  test("a deleted project folder: a clean tool error, 409 for new sessions and uploads, the server stays up", async () => {
    const C = join(tmp, "projC");
    const cp = (await c.post("/api/projects", { path: C })).j;
    const sc = (await c.post("/api/sessions", { projectId: cp.id })).j.id;
    rmSync(C, { recursive: true });
    const t = await sh(c, sc, "pwd");
    expect(t.status).toBe("error");
    expect(t.output).toContain("project_missing");
    expect((await c.get("/api/me")).status).toBe(200);
    expect((await c.post("/api/sessions", { projectId: cp.id })).j).toMatchObject({ code: "project_unavailable", params: { reason: "project_missing" } });
    expect((await c.post(`/api/sessions/${sc}/uploads`, { name: "a.txt", data: "aGk=" })).j.code).toBe("project_unavailable");
    expect((await c.get("/api/projects")).j.projects.find((p: any) => p.id === cp.id)).toMatchObject({ available: false, reason: "project_missing" });
    // the other projects still work
    expect((await sh(c, sa, "pwd")).output.trim()).toBe(A);
    await s.stop();
  }, 60000);
});

describe("ProjectRunners: one helper pool for every project (Stage 6.4b)", () => {
  test("two projects' calls at once share the pool and never exceed its helpers; a waiter proceeds when a helper is free; stop() leaves no helper", async () => {
    const { buildFsHelper } = await import("../src/fs-pool.ts");
    const { ProjectRunners } = await import("../src/project-runner.ts");
    const run = join(tmp, "psb", "run");
    mkdirSync(join(run, "pgids"), { recursive: true });
    const helperJs = join(run, "fs-helper.js");
    await buildFsHelper(helperJs, true);
    const PA = join(tmp, "psbA"), PB = join(tmp, "psbB");
    mkdirSync(PA, { recursive: true });
    mkdirSync(PB, { recursive: true });
    const runners = new ProjectRunners({ runDir: run, pgids: join(run, "pgids"), helperJs, hostHome: testHome, poolMax: 3, poolIdle: 1 });
    try {
      const a = runners.get({ id: "paaaaaaaaaa", path: PA });
      const b = runners.get({ id: "pbbbbbbbbbb", path: PB });
      expect(existsSync(join(run, "sh", "paaaaaaaaaa"))).toBe(true);
      expect(mode(join(run, "sh", "paaaaaaaaaa"))).toBe("700");
      expect([a.fs === b.fs, a.fs === runners.fs]).toEqual([true, true]);
      let peak = 0;
      const watch = setInterval(() => { peak = Math.max(peak, runners.helpers); }, 10);
      const calls = [
        a.fs.call("__sleep", [600]), a.fs.call("__sleep", [600]),
        b.fs.call("__sleep", [600]), b.fs.call("__sleep", [600]),
      ];
      const t0 = Date.now();
      const rs = await Promise.all(calls);
      clearInterval(watch);
      expect(rs.every((r) => r?.ok)).toBe(true);
      expect(peak).toBeLessThanOrEqual(3);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(1100); // the fourth call had to wait for a helper
      // (the helpers run on this computer: any path)
      const la = await a.fs.call("listDir", [PA]);
      const lb = await a.fs.call("listDir", [PB]);
      expect([la.ok, lb.ok]).toEqual([true, true]);
      expect(runners.pools).toBe(2);
      // a project released: its entry goes, the pool stays for the others
      await runners.release("paaaaaaaaaa");
      expect([runners.pools, (await b.fs.call("listDir", [PB])).ok]).toEqual([1, true]);
    } finally {
      const pids = runners.helperPids();
      await runners.stop();
      const isAlive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
      for (const end = Date.now() + 3000; pids.some(isAlive) && Date.now() < end; ) await Bun.sleep(20);
      const alive = pids.filter(isAlive);
      expect(alive).toEqual([]);
      expect(runners.helpers).toBe(0);
    }
  }, 60000);
});
