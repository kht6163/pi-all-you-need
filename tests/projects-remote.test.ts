// SSH remote projects in the project store (Stage 3.9b3, D160; the wiki's SSH remote projects design §4.2, §7.1): a
// second file (data/ssh/projects.json) so projects.json never holds a path of another machine (an older binary would
// read it as a local folder); one id space; list() is the local projects only (every walk that treats a path as this
// machine's: the host guards, the startup check, Archify, MCP) and listAll() the user's list; a remote project is
// checked by the SSH feature (unavailable ssh_off without it) and never reaches a local runner (ProjectRunners.get,
// Backends.get refuse it); folder overlap is per machine; a team start's cwd check goes through the project's io.
// Run: bun test tests/projects-remote.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Backends, type ProjectBackend } from "../src/backend.ts";
import { holds, sensitiveHostPaths } from "../src/github.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import { ProjectError, ProjectStore } from "../src/projects.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-projects-remote-");
let n = 0;
const H = "habcdefghij";

/** A home with one local project (its folder exists) and the given remote file content. */
function home(remote?: unknown) {
  const dir = join(tmp, `home-${++n}`);
  const ws = join(dir, "ws");
  mkdirSync(join(dir, "data", "ssh"), { recursive: true });
  mkdirSync(ws, { recursive: true });
  const file = join(dir, "data", "projects.json"), remoteFile = join(dir, SSH_PATHS.projects);
  writeFileSync(file, `${JSON.stringify({ v: 1, projects: [{ id: "plocalaaaaa", path: ws, name: "", color: null, createdAt: 1, lastUsed: 1 }] }, null, 2)}\n`);
  if (remote !== undefined) writeFileSync(remoteFile, typeof remote === "string" ? remote : JSON.stringify(remote));
  return { dir, ws, file, remoteFile };
}
const remoteDoc = (...projects: object[]) => ({ v: 1, projects });
const R = (o: object = {}) => ({ id: "premoteaaaa", host: H, path: "/home/u/proj", name: "", color: null, createdAt: 2, lastUsed: 2, ...o });

describe("the store: two files, one id space, list() local only", () => {
  test("load both; list() local, listAll() both, get() either; a remote row's checks come from the SSH feature (ssh_off without it)", () => {
    const h = home(remoteDoc(R(), R({ id: "plocalaaaaa", path: "/x" }), R({ id: "pbadhostaaa", host: "nothost" }), R({ id: "prelativeaa", path: "rel" }), R({ id: "pwinaaaaaaa", path: "C:\\Users\\u\\proj" })));
    const s = new ProjectStore({ file: h.file, remoteFile: h.remoteFile });
    s.load();
    expect(s.list().map((p) => p.id)).toEqual(["plocalaaaaa"]);
    expect(s.listAll().map((p) => [p.id, p.host ?? null, p.path])).toEqual([["plocalaaaaa", null, h.ws], ["premoteaaaa", H, "/home/u/proj"], ["pwinaaaaaaa", H, "C:\\Users\\u\\proj"]]);
    expect(s.knownIds().sort()).toEqual(["pbadhostaaa", "plocalaaaaa", "premoteaaaa", "prelativeaa", "pwinaaaaaaa"].sort()); // a bad row's notes stay
    const r = s.get("premoteaaaa")!;
    expect(s.check(r)).toEqual({ available: false, reason: "ssh_off" });
    expect(() => s.resolveChecked("premoteaaaa")).toThrow(ProjectError);
    s.setRemote({ check: () => ({ available: true }), hostName: () => "devbox" });
    expect(s.resolveChecked("premoteaaaa").host).toBe(H);
    expect(s.row(r)).toMatchObject({ id: "premoteaaaa", path: "/home/u/proj", display: "/home/u/proj", available: true, host: { id: H, name: "devbox" } });
    expect("host" in s.row(s.get("plocalaaaaa")!)).toBe(false);
    expect([...s.byPath().entries()]).toEqual([[h.ws, "plocalaaaaa"]]);
    expect([...s.byPath(H).entries()]).toEqual([["/home/u/proj", "premoteaaaa"], ["C:\\Users\\u\\proj", "pwinaaaaaaa"]]);
  });

  test("a conversation's cwd never matches a remote project, even one with the same path as a local folder", () => {
    const h = home();
    writeFileSync(h.remoteFile, JSON.stringify(remoteDoc(R({ path: h.ws }))));
    const s = new ProjectStore({ file: h.file, remoteFile: h.remoteFile });
    s.load();
    s.setRemote({ check: () => ({ available: true }) });
    expect(s.resolveFor({ conversationId: 1, cwd: h.ws }).id).toBe("plocalaaaaa");
    expect(s.resolveFor({ conversationId: 1, projectId: "premoteaaaa" }).host).toBe(H);
  });

  test("saving: projects.json keeps its exact shape with the local projects only; the remote file is written only when it exists or holds a project, never over an unreadable one", async () => {
    const h = home();
    const s = new ProjectStore({ file: h.file, remoteFile: h.remoteFile });
    s.load();
    const before = readFileSync(h.file, "utf8");
    s.rename("plocalaaaaa", "same");
    const after = JSON.parse(readFileSync(h.file, "utf8"));
    expect(Object.keys(after.projects[0])).toEqual(Object.keys(JSON.parse(before).projects[0]));
    expect(existsSync(h.remoteFile)).toBe(false); // no remote project, no file: nothing new on disk for a local-only home
    // with remote projects: each file its own rows
    writeFileSync(h.remoteFile, JSON.stringify(remoteDoc(R())));
    s.load();
    s.recolor("premoteaaaa", "green");
    s.touch("plocalaaaaa");
    expect(JSON.parse(readFileSync(h.file, "utf8")).projects.map((p: any) => p.id)).toEqual(["plocalaaaaa"]);
    expect(JSON.parse(readFileSync(h.remoteFile, "utf8")).projects).toEqual([{ id: "premoteaaaa", host: H, path: "/home/u/proj", name: "", color: "green", createdAt: 2, lastUsed: 2 }]);
    // an unreadable remote file: no remote project listed, local changes still work, the file is left as it was
    writeFileSync(h.remoteFile, "{broken");
    const logs: string[] = [];
    const t = new ProjectStore({ file: h.file, remoteFile: h.remoteFile, log: (l) => logs.push(l) });
    t.load();
    expect([t.remoteUnreadable, t.unreadable, t.listAll().length]).toEqual([true, false, 1]);
    t.rename("plocalaaaaa", "still works");
    expect(readFileSync(h.remoteFile, "utf8")).toBe("{broken");
    expect(logs.some((l) => l.includes("cannot be read"))).toBe(true);
    // remove of a remote project rewrites the remote file only
    writeFileSync(h.remoteFile, JSON.stringify(remoteDoc(R())));
    s.load();
    await s.remove("premoteaaaa", async () => ({ active: 0, archived: 0 }));
    expect(JSON.parse(readFileSync(h.remoteFile, "utf8")).projects).toEqual([]);
    expect(JSON.parse(readFileSync(h.file, "utf8")).projects.map((p: any) => p.id)).toEqual(["plocalaaaaa"]);
  });

  test("list() is this machine's projects alone: a remote project at / holds none of its sensitive folders (regression of the host guards, which walked it until 6.5j–6.6a; MCP's warnings still do)", () => {
    const h = home(remoteDoc(R({ path: "/" })));
    const s = new ProjectStore({ file: h.file, remoteFile: h.remoteFile });
    s.load();
    const sensitive = sensitiveHostPaths({ home: h.dir, envs: [{}], binaries: [] });
    const holding = (list: { path: string }[]) => list.filter((p) => sensitive.some((x) => holds(p.path, x.path)));
    expect(holding(s.list())).toEqual([]);
    expect(holding(s.listAll()).length).toBeGreaterThan(0); // (what listAll would have done)
  });
});

describe("a remote project never reaches a local runner", () => {
  test("ProjectRunners.get refuses it; Backends.get answers 409 ssh_off until the SSH feature gives remote backends", () => {
    const run = join(tmp, "run");
    mkdirSync(join(run, "pgids"), { recursive: true });
    const runners = new ProjectRunners({ runDir: run, pgids: join(run, "pgids"), helperJs: join(run, "fs-helper.js"), hostHome: join(tmp, "host-home"), hostEnv: (h) => hostToolEnv(h, {}) });
    try {
      expect(() => runners.get({ id: "premoteaaaa", path: tmp, host: H })).toThrow("is on an SSH host: it has no local runner");
      const b = new Backends(runners);
      const e = (() => { try { b.get({ id: "premoteaaaa", path: tmp, host: H }); } catch (x) { return x as ProjectError; } })()!;
      expect([e instanceof ProjectError, e.status, e.code, e.params]).toEqual([true, 409, "project_unavailable", { reason: "ssh_off" }]);
      const fake = { kind: "ssh" } as unknown as ProjectBackend;
      b.setRemote({ get: () => fake });
      expect(b.get({ id: "premoteaaaa", path: tmp, host: H })).toBe(fake);
      expect(b.get({ id: "plocalaaaaa", path: tmp }).kind).toBe("local");
    } finally { void runners.stop(); }
  });
});

describe("the server with a remote project in data/ssh/projects.json", () => {
  test("GET /api/projects lists it (unavailable ssh_off, its host); a local session's changes leave projects.json local-only", async () => {
    const dir = join(tmp, "srv");
    mkdirSync(join(dir, "data", "ssh"), { recursive: true });
    writeFileSync(join(dir, SSH_PATHS.projects), JSON.stringify(remoteDoc(R())));
    const srv = await startServer({ home: dir, seedProject: true });
    try {
      const c = client(srv.base);
      const r = await c.get("/api/projects");
      const rows = r.j.projects.map((p: any) => [p.id, p.available, p.reason ?? null, p.host?.id ?? null]);
      expect(rows).toEqual([[TEST_PROJECT, true, null, null], ["premoteaaaa", false, "ssh_off", H]]);
      const s = await c.post("/api/sessions", { projectId: TEST_PROJECT });
      expect(s.status).toBe(201);
      expect(JSON.parse(readFileSync(join(dir, "data", "projects.json"), "utf8")).projects.map((p: any) => p.id)).toEqual([TEST_PROJECT]);
      expect((await c.post("/api/sessions", { projectId: "premoteaaaa" })).j).toMatchObject({ code: "project_unavailable", params: { reason: "ssh_off" } });
    } finally { await srv.stop(); }
  }, 30_000);
});
