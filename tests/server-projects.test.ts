// Projects over HTTP and in the sandbox: /api/projects*, /api/fs*, sessions per project, per-project confinement
// (a tool in project A cannot see project B, or $PIAYN_HOME and ~/.ssh outside A; inside a project nothing is hidden), umask, "~" refusal, uploads per project, remove
// rules and delete together with the sessions, a deleted project folder, the migration of pre-project sessions, and the shared helper budget.
// Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/server-projects.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-sp-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(join(testHome, ".ssh"), { recursive: true });
writeFileSync(join(testHome, ".ssh", "id_test"), "SSH-PRIVATE-KEY-MATERIAL\n");
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string, env: Record<string, string> = {}, args: string[] = []): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", ...env })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port), ...args], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const { value, done } = await Promise.race([reader.read(), Bun.sleep(500).then(() => ({ value: undefined, done: false }))]) as any;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)} ${(await new Response(p.stderr as any).text()).slice(0, 600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}
const J = { "content-type": "application/json" };
function client(base: string) {
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  return {
    get: (path: string) => call(path),
    post: (path: string, body: unknown, headers: Record<string, string> = { origin: base, ...J }) => call(path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }),
  };
}
/** Sends a message and waits until the session is idle with every tool finished; returns the tool items. */
async function run(c: ReturnType<typeof client>, id: string, text: string): Promise<any[]> {
  const before = ((await c.get(`/api/sessions/${id}/state`)).j.items ?? []).filter((x: any) => x.type === "tool").length;
  const r = await c.post(`/api/sessions/${id}/messages`, { text });
  expect(r.status).toBe(202);
  for (let i = 0; i < 200; i++) {
    const st = (await c.get(`/api/sessions/${id}/state`)).j;
    const tools = (st.items ?? []).filter((x: any) => x.type === "tool");
    if (!st.busy && tools.length > before && tools.every((t: any) => t.status !== "pending" && t.status !== "running")) return tools.slice(before);
    await Bun.sleep(100);
  }
  throw new Error(`tool did not finish: ${JSON.stringify((await c.get(`/api/sessions/${id}/state`)).j).slice(-800)}`);
}
async function waitReply(c: ReturnType<typeof client>, id: string, want: string) {
  let st: any = {};
  for (let i = 0; i < 100; i++) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
    if (!st.busy && last && String(last.text ?? JSON.stringify(last)).includes(want)) return { text: String(last.text), state: st };
    await Bun.sleep(100);
  }
  throw new Error(`no reply containing ${want}: ${JSON.stringify(st).slice(-500)}`);
}
const sh = (c: ReturnType<typeof client>, id: string, cmd: string) => run(c, id, `STUB_BASH:${cmd}`).then((t) => t[0]);
const tool = (c: ReturnType<typeof client>, id: string, name: string, args: unknown) => run(c, id, `STUB_TOOL:${name} ${JSON.stringify(args)}`).then((t) => t[0]);

describe("projects over HTTP", () => {
  const home = join(tmp, "home1");
  const A = join(tmp, "projA"), B = join(tmp, "projB");
  mkdirSync(A, { recursive: true });
  mkdirSync(B, { recursive: true });
  writeFileSync(join(B, "b-secret.txt"), "PROJECT-B-ONLY\n");
  let s: Srv;
  let c: ReturnType<typeof client>;
  let a: any, b: any;

  test("start; GET /api/projects: the default project and the colors", async () => {
    s = await startServer(home);
    c = client(s.base);
    const r = await c.get("/api/projects");
    expect(r.status).toBe(200);
    expect(r.j.colors).toEqual(["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"]);
    expect(r.j.projects).toHaveLength(1);
    expect(r.j.projects[0]).toMatchObject({ id: "default", isDefault: true, path: realpathSync(join(home, "workspace")), available: true, name: "", colorAuto: true });
    expect(r.j.unreadable).toBe(false);
  }, 40000);

  test("POST /api/projects: add, duplicates, no path rules (home, $PIAYN_HOME, data/, nested, /tmp), missing, relative, bad color; 415 / 403 Origin / 413 / 404 id / 405", async () => {
    let r = await c.post("/api/projects", { path: A });
    expect(r.status).toBe(201);
    a = r.j;
    expect(a).toMatchObject({ path: A, isDefault: false, available: true, defaultName: "projA" });
    expect(a.id).toMatch(/^p[a-z0-9]{10}$/);
    r = await c.post("/api/projects", { path: B, name: "Bee", color: "red" });
    expect([r.status, r.j.name, r.j.color, r.j.colorAuto]).toEqual([201, "Bee", "red", false]);
    b = r.j;
    expect((await c.post("/api/projects", { path: `${A}/` })).j).toMatchObject({ code: "project_exists", params: { id: a.id } });
    expect((await c.post("/api/projects", { path: join(A, "sub") })).status).toBe(404);
    mkdirSync(join(A, "sub"), { recursive: true });
    // every one of these was refused by the old deny list (home, piayn_home, piayn_data, credential_dir, nested, runtime);
    // added, then removed again (no sessions) so the rest of the suite sees projA and projB only
    for (const p of [testHome, home, join(home, "data"), join(testHome, ".ssh"), join(A, "sub"), "/tmp"]) {
      const x = await c.post("/api/projects", { path: p });
      expect([p, x.status, x.j.available]).toEqual([p, 201, true]);
      expect((await c.post(`/api/projects/${x.j.id}/remove`, {})).status).toBe(200);
    }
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
    expect((await c.post("/api/projects/default/rename", { name: "Scratch" })).j.name).toBe("Scratch");
    r = await c.get("/api/projects?counts=1");
    expect(r.j.projects.map((p: any) => [p.id, p.sessions])).toEqual([["default", { active: 0, archived: 0 }], [a.id, { active: 0, archived: 0 }], [b.id, { active: 0, archived: 0 }]]);
    expect(r.j.countsComplete).toBe(true);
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
    expect((await c.get("/api/fs?path=/")).j.parent).toBeNull();
    r = await c.post("/api/fs/mkdir", { path: join(tmp, "projC") });
    expect([r.status, r.j.path, r.j.writable]).toEqual([201, join(tmp, "projC"), true]);
    expect((await c.post("/api/fs/mkdir", { path: join(tmp, "projC") })).j.code).toBe("path_exists");
    expect((await c.post("/api/fs/mkdir", { path: join(A, "inner") })).status).toBe(201); // inside a project: fine
    expect((await c.post("/api/fs/mkdir", { path: join(home, "data", "x") })).status).toBe(201); // inside piayn's data/: fine
    expect((await c.post("/api/fs", {})).status).toBe(405);
  });

  let sa = "", sb = "", sd = "";
  test("POST /api/sessions {projectId}; rows and /state carry projectId; ?project= filters", async () => {
    let r = await c.post("/api/sessions", { projectId: a.id });
    expect([r.status, r.j.projectId]).toEqual([201, a.id]);
    sa = r.j.id;
    sb = (await c.post("/api/sessions", { projectId: b.id })).j.id;
    r = await c.post("/api/sessions", "");
    expect([r.status, r.j.projectId]).toEqual([201, "default"]);
    sd = r.j.id;
    expect((await c.post("/api/sessions", { projectId: "pzzzzzzzzzz" })).j.code).toBe("no_such_project");
    expect((await c.post("/api/sessions", { projectId: 7 })).status).toBe(404);
    const rows = (await c.get("/api/sessions")).j.sessions;
    expect(Object.fromEntries(rows.map((x: any) => [x.id, x.projectId]))).toEqual({ [sa]: a.id, [sb]: b.id, [sd]: "default" });
    expect((await c.get(`/api/sessions?project=${a.id}`)).j.sessions.map((x: any) => x.id)).toEqual([sa]);
    expect((await c.get("/api/sessions?project=default")).j.sessions.map((x: any) => x.id)).toEqual([sd]);
    expect((await c.get("/api/sessions?project=pzzzzzzzzzz")).status).toBe(404);
    expect((await c.get(`/api/sessions/${sa}/state`)).j.projectId).toBe(a.id);
    expect((await c.get(`/api/sessions/${sd}/state`)).j.projectId).toBe("default");
    const p = (await c.get("/api/projects")).j.projects.find((x: any) => x.id === a.id);
    expect(p.lastUsed).toBeGreaterThanOrEqual(a.lastUsed);
  });

  test("tools run in the session's project: pwd, HOME, umask 022, '~' refused, nothing outside is visible", async () => {
    expect((await sh(c, sa, "pwd")).output.trim()).toBe(A);
    expect((await sh(c, sd, "pwd")).output.trim()).toBe(realpathSync(join(home, "workspace")));
    expect((await sh(c, sa, "echo $HOME; touch ~/.cache-probe && echo homeok")).output).toContain("/run/piayn/home\nhomeok");
    expect(readdirIds(join(home, "homes"))).toContain(a.id);
    expect((await sh(c, sa, "echo hi > made-by-bash.txt; mkdir -p d1")).status).toBe("done");
    expect(mode(join(A, "made-by-bash.txt"))).toBe("644");
    expect(mode(join(A, "d1"))).toBe("755");
    expect((await tool(c, sa, "write", { path: "made-by-write.txt", content: "w\n" })).status).toBe("done");
    expect(mode(join(A, "made-by-write.txt"))).toBe("644");
    const tilde = await tool(c, sa, "read", { path: "~/x.txt" });
    expect(tilde.status).toBe("error");
    expect(tilde.output).toContain("relative to the project");
    // the default project keeps "~" = its root
    writeFileSync(join(home, "workspace", "in-ws.txt"), "WS-FILE\n");
    expect((await tool(c, sd, "read", { path: "~/in-ws.txt" })).output).toContain("WS-FILE");
    // escapes from A: project B, PIAYN_HOME, the real ~/.ssh, by bash and by the file tools
    const out = (await sh(c, sa, `cat ${B}/b-secret.txt; ls ${B}; ls ${home}; cat ${home}/data/projects.json; cat ${testHome}/.ssh/id_test; ls ${join(home, "workspace")}; echo END`)).output;
    expect(out).toContain("END");
    for (const leak of ["PROJECT-B-ONLY", "projects.json\n", "\"projects\"", "SSH-PRIVATE", "in-ws.txt"]) expect([leak, out.includes(leak)]).toEqual([leak, false]);
    for (const p of [join(B, "b-secret.txt"), join(home, "data", "projects.json"), join(testHome, ".ssh", "id_test"), "../projB/b-secret.txt"]) {
      const r = await tool(c, sa, "read", { path: p });
      expect([p, r.status]).toEqual([p, "error"]);
      expect(r.output).not.toContain("PROJECT-B-ONLY");
    }
    // a symlink planted in A that points at B is not followed by the file tools, and shows nothing in bash
    expect((await sh(c, sa, `ln -s ${B} toB; cat toB/b-secret.txt; echo END`)).output).not.toContain("PROJECT-B-ONLY");
    expect((await tool(c, sa, "read", { path: "toB/b-secret.txt" })).status).toBe("error");
  }, 120000);

  test("uploads land in the project: A/.piayn/uploads/<id>, workspace/uploads/<id>; thumbnails for both", async () => {
    let r = await c.post(`/api/sessions/${sa}/uploads`, { name: "pic.png", data: PNG_1x1 });
    expect([r.status, r.j.path]).toEqual([201, `.piayn/uploads/${sa}/pic.png`]);
    expect(existsSync(join(A, ".piayn", "uploads", sa, "pic.png"))).toBe(true);
    expect(mode(join(A, ".piayn", "uploads", sa, "pic.png"))).toBe("644");
    r = await c.post(`/api/sessions/${sd}/uploads`, { name: "pic.png", data: PNG_1x1 });
    expect([r.status, r.j.path]).toEqual([201, `uploads/${sd}/pic.png`]);
    expect(existsSync(join(home, "workspace", "uploads", sd, "pic.png"))).toBe(true);
    for (const id of [sa, sd]) {
      const img = await fetch(`${s.base}/api/sessions/${id}/uploads/pic.png`);
      expect([img.status, img.headers.get("content-type")]).toEqual([200, "image/png"]);
    }
    // the message note names the project-relative path
    const sent = await c.post(`/api/sessions/${sa}/messages`, { text: "see", attachments: [{ name: "pic.png" }] });
    expect(sent.status).toBe(202);
  }, 60000);

  test("remove: refused while sessions exist (also archived), allowed after delete; the folder stays", async () => {
    let r = await c.post(`/api/projects/${b.id}/remove`, {});
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_in_use", { active: 1, archived: 0 }]);
    await c.post(`/api/sessions/${sb}/archive`, { archived: true });
    expect((await c.post(`/api/projects/${b.id}/remove`, {})).j.params).toEqual({ active: 0, archived: 1 });
    expect((await c.post("/api/projects/default/remove", {})).j.code).toBe("project_default");
    await c.post(`/api/sessions/${sb}/delete`, {});
    r = await c.post(`/api/projects/${b.id}/remove`, {});
    expect([r.status, r.j.ok]).toEqual([200, true]);
    expect(existsSync(join(B, "b-secret.txt"))).toBe(true);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toEqual(["default", a.id]);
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

const readdirIds = (d: string) => (existsSync(d) ? require("node:fs").readdirSync(d) as string[] : []);

describe("delete a project together with its sessions (POST /api/projects/:id/remove {sessions: \"delete\"})", () => {
  const home = join(tmp, "home-del");
  const D = join(tmp, "projDel"), E = join(tmp, "projDelBusy"), F = join(tmp, "projDelOther");
  for (const d of [D, E, F]) mkdirSync(d, { recursive: true });
  writeFileSync(join(D, "keep.txt"), "KEEP\n");
  let s: Srv;
  let c: ReturnType<typeof client>;
  const ids = async (archived = false) => (await c.get(`/api/sessions${archived ? "?archived=1" : ""}`)).j.sessions.map((x: any) => x.id);

  test("start; without the flag the old rule holds (409 project_in_use); a bad mode 400; the default 400", async () => {
    s = await startServer(home);
    c = client(s.base);
    const d = (await c.post("/api/projects", { path: D })).j;
    const sd = (await c.post("/api/sessions", { projectId: d.id })).j.id;
    let r = await c.post(`/api/projects/${d.id}/remove`, {});
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_in_use", { active: 1, archived: 0 }]);
    r = await c.post(`/api/projects/${d.id}/remove`, { sessions: "keep" });
    expect([r.status, r.j.code]).toEqual([400, "bad_remove_mode"]);
    r = await c.post("/api/projects/default/remove", { sessions: "delete" });
    expect([r.status, r.j.code]).toEqual([400, "project_default"]);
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
    const sdef = (await c.post("/api/sessions", {})).j.id;
    expect((await c.post(`/api/sessions/${sd1}/uploads`, { name: "pic.png", data: PNG_1x1 })).status).toBe(201);
    expect(existsSync(join(home, "data", "run", "sh", d.id))).toBe(true); // the upload made its sandbox
    expect((await c.get("/api/projects?counts=1")).j.projects.find((p: any) => p.id === d.id).sessions).toEqual({ active: 2, archived: 1 });
    // a stream of a session about to be deleted
    const ev = await fetch(`${s.base}/api/sessions/${sd2}/events`);
    const reader = (ev.body as ReadableStream<Uint8Array>).getReader();
    let got = "";
    const gone = (async () => { const dec = new TextDecoder(); const until = Date.now() + 10000; while (!got.includes("event: gone") && Date.now() < until) { const { value, done } = await reader.read(); if (done) break; got += dec.decode(value); } })();
    await Bun.sleep(200);
    const r = await c.post(`/api/projects/${d.id}/remove`, { sessions: "delete" });
    expect([r.status, r.j.ok, [...r.j.deleted].sort()]).toEqual([200, true, [sd1, sd2, sd3].sort()]);
    await gone;
    expect(got).toContain("event: gone");
    for (const id of [sd1, sd2, sd3]) expect([id, (await c.get(`/api/sessions/${id}/state`)).status]).toEqual([id, 404]);
    expect(await ids()).toEqual(expect.arrayContaining([sf, sdef]));
    for (const id of [sd1, sd2, sd3]) { expect(await ids()).not.toContain(id); expect(await ids(true)).not.toContain(id); }
    const left = (await c.get("/api/projects?counts=1")).j.projects;
    expect(left.map((p: any) => p.id)).toEqual(["default", f.id]);
    expect(left.find((p: any) => p.id === f.id).sessions).toEqual({ active: 1, archived: 0 });
    expect(readFileSync(join(D, "keep.txt"), "utf8")).toBe("KEEP\n");
    expect(existsSync(join(D, ".piayn", "uploads", sd1, "pic.png"))).toBe(true); // uploads are kept, like a session delete
    expect(existsSync(join(home, "data", "run", "sh", d.id))).toBe(false);
    expect((await c.get(`/api/sessions?project=${d.id}`)).j.code).toBe("no_such_project");
    expect(s.log()).toContain(`project ${d.id} removed from the list with 3 session(s)`);
    // deleting a project with no sessions works with the flag too
    const g = (await c.post("/api/projects", { path: D })).j;
    expect((await c.post(`/api/projects/${g.id}/remove`, { sessions: "delete" })).j).toEqual({ ok: true, deleted: [] });
  }, 60000);

  test("refused while one of its sessions works (409 project_busy): nothing is deleted; once idle it goes", async () => {
    const e = (await c.post("/api/projects", { path: E })).j;
    const s1 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    const s2 = (await c.post("/api/sessions", { projectId: e.id })).j.id;
    expect((await c.post(`/api/sessions/${s1}/messages`, { text: "STUB_BASH:sleep 3" })).status).toBe(202);
    const r = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete" });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_busy", { busy: 1 }]);
    expect((await c.get("/api/projects")).j.projects.map((p: any) => p.id)).toContain(e.id);
    expect(await ids()).toEqual(expect.arrayContaining([s1, s2]));
    for (let i = 0; i < 100 && (await c.get(`/api/sessions/${s1}/state`)).j.busy; i++) await Bun.sleep(100);
    const ok = await c.post(`/api/projects/${e.id}/remove`, { sessions: "delete" });
    expect([ok.status, [...ok.j.deleted].sort()]).toEqual([200, [s1, s2].sort()]);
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
    const tok = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), "token", "--home", h], { env: { ...process.env, HOME: testHome } });
    expect(tok.exitCode).toBe(0);
    const st = await startServer(h, {}, ["--auth", "token"]);
    try {
      const r = await client(st.base).post("/api/projects/pabcdefghij/remove", { sessions: "delete" });
      expect(r.status).toBe(401);
    } finally { await st.stop(); }
  }, 60000);
});

describe("migration: sessions created before projects", () => {
  test("a session without projectId lists as default and runs in the workspace", async () => {
    const home = join(tmp, "home-mig");
    mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
    mkdirSync(join(home, "workspace"), { recursive: true, mode: 0o700 });
    const ws = realpathSync(join(home, "workspace"));
    // what the previous release did: createConversation with cwd = workspace, meta without projectId
    const { openAgent, createSession, SessionMeta, context } = await import("../src/agent.ts");
    const agent = await openAgent({ stub: true, dbPath: join(home, "data", "piayn.sqlite"), workspace: ws, modelId: "x", log() {} });
    const conv: any = await createSession(agent, ws);
    const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context);
    expect(meta.projectId).toBeUndefined();
    expect((await conv.agent(context)).cwd).toBe(ws);
    await agent.harness.close(context);
    const s = await startServer(home);
    try {
      const c = client(s.base);
      const rows = (await c.get("/api/sessions")).j.sessions;
      expect(rows).toEqual([expect.objectContaining({ id: String(conv.id), projectId: "default" })]);
      expect((await sh(c, String(conv.id), "pwd")).output.trim()).toBe(ws);
      expect((await c.get(`/api/projects?counts=1`)).j.projects[0].sessions).toEqual({ active: 1, archived: 0 });
    } finally { await s.stop(); }
  }, 60000);

  test("a pre-project session whose cwd is a folder added later as a project stays in the default project; removing that project never moves it", async () => {
    const home = join(tmp, "home-migr2");
    const OLD = join(tmp, "proj-oldws");
    mkdirSync(OLD, { recursive: true });
    writeFileSync(join(OLD, "marker.txt"), "old-ws\n");
    // the previous release with PIAYN_WORKSPACE=OLD: the session's conversation cwd is OLD, its meta has no projectId
    let s = await startServer(home, { PIAYN_WORKSPACE: OLD });
    let c = client(s.base);
    const id = (await c.post("/api/sessions", {})).j.id as string;
    expect((await sh(c, id, "pwd")).output.trim()).toBe(realpathSync(OLD));
    await s.stop();
    s = await startServer(home);
    try {
      c = client(s.base);
      const ws = realpathSync(join(home, "workspace"));
      const add = await c.post("/api/projects", { path: OLD });
      expect(add.status).toBe(201);
      // list, counts and the tools agree: the session is a default-project session
      expect((await c.get("/api/sessions")).j.sessions).toEqual([expect.objectContaining({ id, projectId: "default" })]);
      const counts = Object.fromEntries((await c.get("/api/projects?counts=1")).j.projects.map((p: any) => [p.id, p.sessions]));
      expect(counts).toEqual({ default: { active: 1, archived: 0 }, [add.j.id]: { active: 0, archived: 0 } });
      expect((await sh(c, id, "pwd")).output.trim()).toBe(ws);
      // the model is told the folder its tools run in (not the stored conversation cwd)
      await c.post(`/api/sessions/${id}/messages`, { text: "STUB_CWD" });
      expect((await waitReply(c, id, "cwd=")).text).toBe(`cwd=${ws}`);
      expect((await c.post(`/api/projects/${add.j.id}/remove`, {})).status).toBe(200);
      expect((await sh(c, id, "pwd")).output.trim()).toBe(ws);
      expect(s.log()).not.toContain("matches no project");
    } finally { await s.stop(); }
  }, 90000);

  test("more than 1000 conversations (deleted ones too): counts stay complete, an empty project can be removed, ?project= finds old sessions", async () => {
    const home = join(tmp, "home-cap");
    const P = join(tmp, "proj-cap"), Q = join(tmp, "proj-cap-q");
    mkdirSync(P, { recursive: true });
    mkdirSync(Q, { recursive: true });
    const s = await startServer(home);
    try {
      const c = client(s.base);
      const p = (await c.post("/api/projects", { path: P })).j.id;
      const q = (await c.post("/api/projects", { path: Q })).j.id;
      const old = (await c.post("/api/sessions", { projectId: q })).j.id;
      for (let i = 0; i < 1001; i++) {
        const id = (await c.post("/api/sessions", {})).j.id;
        if (i < 800) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
      }
      const r = (await c.get("/api/projects?counts=1")).j;
      expect(r.countsComplete).toBe(true);
      const counts = Object.fromEntries(r.projects.map((x: any) => [x.id, x.sessions]));
      expect(counts).toEqual({ default: { active: 201, archived: 0 }, [p]: { active: 0, archived: 0 }, [q]: { active: 1, archived: 0 } });
      // the global list is full (200) and does not reach the old session; the per-project list does
      const all = (await c.get("/api/sessions")).j.sessions;
      expect([all.length, all.some((x: any) => x.id === old)]).toEqual([200, false]);
      expect((await c.get(`/api/sessions?project=${q}`)).j.sessions.map((x: any) => x.id)).toEqual([old]);
      expect((await c.get("/api/sessions?project=default")).j.sessions.length).toBe(200); // the UI loads the default group too
      expect((await c.post(`/api/projects/${p}/remove`, {})).status).toBe(200);
      const rq = await c.post(`/api/projects/${q}/remove`, {});
      expect([rq.status, rq.j.code, rq.j.params]).toEqual([409, "project_in_use", { active: 1, archived: 0 }]);
    } finally { await s.stop(); }
  }, 180000);

  test("a corrupt projects.json: the server starts with the default only and never overwrites it", async () => {
    const home = join(tmp, "home-corrupt");
    mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, "data", "projects.json"), "{oops", { mode: 0o600 });
    const s = await startServer(home);
    try {
      const c = client(s.base);
      const r = await c.get("/api/projects");
      expect([r.j.unreadable, r.j.projects.map((p: any) => p.id)]).toEqual([true, ["default"]]);
      mkdirSync(join(tmp, "projD"), { recursive: true });
      expect((await c.post("/api/projects", { path: join(tmp, "projD") })).j.code).toBe("projects_unreadable");
      expect((await c.post("/api/projects", { path: join(tmp, "projD") })).status).toBe(503);
      expect((await c.post("/api/sessions", {})).status).toBe(201);
      expect(s.log()).toContain("projects.json");
    } finally { await s.stop(); }
    expect(readFileSync(join(home, "data", "projects.json"), "utf8")).toBe("{oops");
  }, 60000);
});

describe("the production layout: PIAYN_HOME = ~/.piayn (inside $HOME)", () => {
  test("starts; the default project works in ~/.piayn/workspace; $HOME itself and ~/.piayn can be projects and show .ssh / data", async () => {
    const ph = join(tmp, "prodhome");
    const piayn = join(ph, ".piayn");
    mkdirSync(join(ph, "code", "app"), { recursive: true });
    mkdirSync(join(ph, ".ssh"), { recursive: true });
    writeFileSync(join(ph, ".ssh", "id_prod"), "PROD-FAKE-SSH-KEY\n");
    const s = await startServer(piayn, { HOME: ph });
    try {
      const c = client(s.base);
      const ws = realpathSync(join(piayn, "workspace"));
      expect((await c.get("/api/projects")).j.projects[0]).toMatchObject({ id: "default", path: ws, available: true, display: "~/.piayn/workspace" });
      const sd = (await c.post("/api/sessions", {})).j.id;
      expect((await sh(c, sd, "pwd")).output.trim()).toBe(ws);
      const out = (await sh(c, sd, `cat ../data/projects.json ${piayn}/data/projects.json; ls -a ${piayn}; ls ${ph}; echo END`)).output;
      expect(out).toContain("END");
      for (const leak of ["\"projects\"", "logs", "code"]) expect([leak, out.includes(leak)]).toEqual([leak, false]);
      const a = await c.post("/api/projects", { path: join(ph, "code", "app") });
      expect([a.status, a.j.display]).toEqual([201, "~/code/app"]);
      expect((await sh(c, (await c.post("/api/sessions", { projectId: a.j.id })).j.id, "pwd")).output.trim()).toBe(join(ph, "code", "app"));
      mkdirSync(join(ws, "x"), { recursive: true });
      // (all refused by the old deny list: credential_dir, piayn_state, piayn_home, home)
      for (const p of [join(ws, "x"), join(piayn, "logs"), piayn]) {
        if (p === join(ws, "x")) mkdirSync(p, { recursive: true });
        expect([p, (await c.post("/api/projects", { path: p })).status]).toEqual([p, 201]);
      }
      const hp = await c.post("/api/projects", { path: ph });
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
    } finally { await s.stop(); }
  }, 60000);
});

describe("ProjectSandboxes: per-project pools, shared helper budget", () => {
  test("two projects used at once never exceed the budget; a budget waiter in B proceeds when A frees a helper; stop() leaves no helper", async () => {
    const { buildFsHelper } = await import("../src/sandbox.ts");
    const { ProjectSandboxes } = await import("../src/project-sandbox.ts");
    const run = join(tmp, "psb", "run");
    mkdirSync(join(run, "pgids"), { recursive: true });
    const helperJs = join(run, "fs-helper.js");
    await buildFsHelper(helperJs, true);
    const PA = join(tmp, "psbA"), PB = join(tmp, "psbB");
    mkdirSync(PA, { recursive: true });
    mkdirSync(PB, { recursive: true });
    const sbs = new ProjectSandboxes({ runDir: run, pgids: join(run, "pgids"), helperJs, net: "off", homesDir: join(tmp, "psb", "homes"), budget: 3, poolMax: 2, poolIdle: 1 });
    try {
      const a = sbs.get({ id: "paaaaaaaaaa", path: PA, isDefault: false });
      const b = sbs.get({ id: "pbbbbbbbbbb", path: PB, isDefault: false });
      expect(existsSync(join(run, "sh", "paaaaaaaaaa"))).toBe(true);
      expect(mode(join(run, "sh", "paaaaaaaaaa"))).toBe("700");
      let peak = 0;
      const watch = setInterval(() => { peak = Math.max(peak, sbs.budget.used, sbs.helpers); }, 10);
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
      // the helpers see their own root only
      const la = await a.fs.call("listDir", [PA]);
      const lb = await a.fs.call("listDir", [PB]);
      expect([la.ok, lb.ok]).toEqual([true, false]);
      expect(sbs.pools).toBe(2);
    } finally {
      const pids = sbs.helperPids();
      sbs.stop();
      await Bun.sleep(300);
      const alive = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
      expect(alive).toEqual([]);
      expect(sbs.helpers).toBe(0);
    }
  }, 60000);
});
