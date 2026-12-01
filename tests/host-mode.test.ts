// Host-mode projects (Stage 4.7c, D220, src/host-mode.ts): a project whose sandbox the owner turned off ran its tools
// on this computer; since Stage 6.4a (D351) every local project does (tests/host-runner.test.ts: the runner itself),
// and the switch, the setting and its guards are kept (rows, route; wave 6.5 removes them) without changing how
// anything runs. In-process: the decision (switch, setting, the $PIAYN_HOME guard), the host environment, the stored
// setting. Over HTTP (one stub server): POST /api/projects/:id/sandbox (switch, confirmation, remote, guard), the rows,
// the agent's bash and file tools on this computer whatever they say, the preamble. HOME of the commands is always a
// temporary folder (PIAYN_HOST_HOME): no test runs anything with the developer's real HOME.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, pollState, runTools } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";
import { createHostModes, HOST_PATH, hostToolEnv } from "../src/host-mode.ts";
import { ProjectStore } from "../src/projects.ts";

cleanEnv();
const OUR_PIDNS = readlinkSync("/proc/self/ns/pid");

describe("the decision and the environment", () => {
  test("switch, setting, guards: active only with all; remote never; data folder, HOME and overlapping projects keep it sandboxed", () => {
    let on = false;
    const list: any[] = [{ id: "pa", path: "/work/a", name: "a", sandboxOff: 5 }, { id: "pb", path: "/work/b", name: "b" }];
    const m = createHostModes({ isEnabled: () => on, projects: () => list, data: "/srv/piayn/data", home: "/home/u" });
    expect([m.state(list[0]), m.state(list[1]), m.blockedFor(list[1])]).toEqual([{ set: true, active: false, reason: "switch_off" }, { set: false, active: false, reason: "switch_off" }, { reason: "switch_off" }]);
    on = true;
    expect([m.active(list[0]), m.active(list[1]), m.state(list[1]), m.blockedFor(list[1])]).toEqual([true, false, { set: false, active: false }, undefined]);
    expect(m.active({ id: "pr", path: "/x", name: "", host: "habcdefghij", sandboxOff: 1 })).toBe(false); // an SSH remote project
    // a local project that holds piayn's data folder, or lies inside it: every project runs sandboxed
    for (const path of ["/srv", "/srv/piayn/data/run"]) {
      list.push({ id: "pc", path, name: "c" });
      expect([m.state(list[0]), m.blockedFor(list[1])]).toEqual([{ set: true, active: false, reason: "unsafe_project", project: "c" }, { reason: "unsafe_project", project: "c" }]);
      list.pop();
    }
    list.push({ id: "pw", path: "/srv/piayn/workspace", name: "ws" }); // elsewhere in $PIAYN_HOME: fine
    expect(m.active(list[0])).toBe(true);
    list.pop();
    // a sandboxed project that holds the HOME of host commands (its dotfiles): every project; one set off itself: fine
    list.push({ id: "ph", path: "/home", name: "home" });
    expect(m.state(list[0])).toEqual({ set: true, active: false, reason: "unsafe_project", project: "home" });
    list[2].sandboxOff = 7;
    expect([m.active(list[0]), m.active(list[2])]).toEqual([true, true]);
    list.pop();
    // a sandboxed project that holds a host-mode project's folder or lies inside it: that project only
    for (const path of ["/work", "/work/a/sub"]) {
      list.push({ id: "po", path, name: "o" });
      expect([m.state(list[0]), m.blockedFor(list[0]), m.state(list[1])]).toEqual([{ set: true, active: false, reason: "overlap", project: "o" }, { reason: "overlap", project: "o" }, { set: false, active: false, ...(path === "/work" ? { reason: "overlap", project: "o" } : {}) }]);
      list.pop();
    }
    // to a fixed point: a project set off that an overlap keeps sandboxed counts as sandboxed for one inside it
    list.push({ id: "py", path: "/work/a/y", name: "y" }, { id: "pz", path: "/work/a/z", name: "z", sandboxOff: 2 });
    expect([m.state(list[0]), m.state(list[3])]).toEqual([{ set: true, active: false, reason: "overlap", project: "y" }, { set: true, active: false, reason: "overlap", project: "a" }]);
  });

  test("hostToolEnv: the PATH, HOME, the session's D-Bus / runtime / ssh agent variables; nothing else of the server's", () => {
    const env = hostToolEnv("/home/u", { PATH: "/evil", TZ: "UTC", XDG_RUNTIME_DIR: "/run/user/1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus", SSH_AUTH_SOCK: "bad\nvalue", PIAYN_KEY: "k", OPENAI_API_KEY: "s" });
    expect(env).toMatchObject({ PATH: HOST_PATH, HOME: "/home/u", LANG: "C.UTF-8", TERM: "dumb", TZ: "UTC", XDG_RUNTIME_DIR: "/run/user/1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus" });
    expect(Object.keys(env).filter((k) => !["PATH", "HOME", "LANG", "TERM", "TZ", "USER", "LOGNAME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"].includes(k))).toEqual([]);
  });
});

describe("the stored setting (projects.json sandboxOff)", () => {
  const root = tmpHome("hostmode-store");
  test("only a positive whole number is a setting; set and cleared atomically; an SSH remote project has none (400)", () => {
    const ws = (n: string) => { const d = join(root, n); mkdirSync(d, { recursive: true }); return realpathSync(d); };
    const file = join(root, "data", "projects.json"), remoteFile = join(root, "data", "ssh", "projects.json");
    mkdirSync(join(root, "data", "ssh"), { recursive: true });
    const row = (id: string, path: string, sandboxOff?: unknown) => ({ id, path, name: "", color: null, createdAt: 1, lastUsed: 1, ...(sandboxOff === undefined ? {} : { sandboxOff }) });
    writeFileSync(file, JSON.stringify({ v: 1, projects: [row("paaaaaaaaaa", ws("a"), 5), row("pbbbbbbbbbb", ws("b"), "5"), row("pcccccccccc", ws("c"), -1), row("pdddddddddd", ws("d"), 1.5), row("peeeeeeeeee", ws("e"), true)] }));
    writeFileSync(remoteFile, JSON.stringify({ v: 1, projects: [{ id: "prrrrrrrrrr", host: "habcdefghij", path: "/home/u/p", name: "", color: null, createdAt: 1, lastUsed: 1, sandboxOff: 9 }] }));
    const s = new ProjectStore({ file, remoteFile });
    s.load();
    expect(s.listAll().map((p) => p.sandboxOff ?? null)).toEqual([5, null, null, null, null, null]);
    s.setSandboxOff("pbbbbbbbbbb", true);
    const set = s.get("pbbbbbbbbbb")!.sandboxOff!;
    expect(Number.isSafeInteger(set) && set > 0).toBe(true);
    s.setSandboxOff("paaaaaaaaaa", false);
    const stored = JSON.parse(readFileSync(file, "utf8")).projects;
    expect([stored[0].sandboxOff, stored[1].sandboxOff, "sandboxOff" in stored[2]]).toEqual([undefined, set, false]);
    expect(() => s.setSandboxOff("prrrrrrrrrr", true)).toThrow("no sandbox on this computer");
    expect(JSON.parse(readFileSync(remoteFile, "utf8")).projects[0].sandboxOff).toBeUndefined(); // (a remote row never keeps one)
  });
});

describe("over HTTP", () => {
  const root = tmpHome("hostmode-srv");
  const home = join(root, "home"), hostHome = join(root, "hosthome"), outside = join(root, "outside");
  let srv: Srv, c: ReturnType<typeof client>, sid: string;
  beforeAll(async () => {
    for (const d of [home, hostHome, outside]) mkdirSync(d, { recursive: true });
    srv = await startServer({ home, seedProject: true, env: { PIAYN_HOST_HOME: hostHome } });
    c = client(srv.base);
    const s = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    expect(s.status).toBe(201);
    sid = s.j.id;
  });
  afterAll(() => srv?.stop());
  const ws = () => realpathSync(join(home, "workspace"));
  const sandboxOff = (body: unknown) => c.post(`/api/projects/${TEST_PROJECT}/sandbox`, body);
  const bash = async (command: string) => {
    const [t] = await runTools(c, sid, `STUB_TOOL:bash ${JSON.stringify({ command })}`);
    return String(t.output);
  };
  const row = async () => ((await c.get("/api/projects")).j.projects as any[]).find((x) => x.id === TEST_PROJECT);

  test("refused while the switch is off, for a wrong confirmation or body; then on: stored, the row says so, logged", async () => {
    expect((await row()).sandbox).toEqual({ set: false, active: false, reason: "switch_off" });
    expect([(await sandboxOff({ sandbox: false, path: ws() })).j.code]).toEqual(["host_projects_off"]);
    expect((await c.post("/api/extensions", { id: "host-projects", on: true })).status).toBe(200);
    expect((await row()).sandbox).toEqual({ set: false, active: false });
    const bad = await Promise.all([sandboxOff({ sandbox: false, path: `${ws()}/` }), sandboxOff({ sandbox: false }), sandboxOff({ sandbox: "no" })]);
    expect(bad.map((r) => [r.status, r.j.code])).toEqual([[400, "sandbox_confirm"], [400, "sandbox_confirm"], [400, "bad_sandbox"]]);
    const ok = await sandboxOff({ sandbox: false, path: ws() });
    expect([ok.status, ok.j.sandbox]).toEqual([200, { set: true, active: true }]);
    const stored = JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects.find((x: any) => x.id === TEST_PROJECT);
    expect(Number.isSafeInteger(stored.sandboxOff) && stored.sandboxOff > 0).toBe(true);
    expect((await row()).sandbox).toEqual({ set: true, active: true });
    await waitLog(srv, `project ${TEST_PROJECT}: sandbox OFF`, 3000);
    await waitLog(srv, /sandbox OFF .*from 127\.0\.0\.1/);
  });

  test("the agent's bash and file tools run on this computer; the preamble says there is no sandbox", async () => {
    const out = await bash('readlink /proc/self/ns/pid; echo "HOME=$HOME"; hostname');
    expect(out).toContain(OUR_PIDNS);
    expect(out).toContain(`HOME=${hostHome}`);
    expect(out).not.toContain("piayn-sandbox");
    const [w] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: join(outside, "w.txt"), content: "from the agent" })}`);
    expect([w.status, readFileSync(join(outside, "w.txt"), "utf8")]).toEqual(["done", "from the agent"]);
    const pre = await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_SECTION:preamble" });
    expect(pre.status).toBe(202);
    const last = await lastText();
    expect([last.includes("This project runs without a sandbox"), last.includes("bash runs in a sandbox")]).toEqual([true, false]);
    // (Stage 4.9o, D259) the same check-before-done line as a sandboxed project's preamble
    expect(last).toContain("\nBefore you say work is done, check it: run its tests, build, or app, and read the result. Say plainly what you did not check; never claim a check you did not run.");
  });

  // Stage 4.7w (D233): the host-mode file helper says permission_denied as the sandboxed one does (D230)
  test.skipIf(process.getuid?.() === 0)("what the server's account cannot read: /tree and /view 403 folder_no_access, /view, /raw and /html 403 file_no_access", async () => {
    const dir = join(ws(), "locked"), file = join(ws(), "locked.txt"), png = join(ws(), "locked.png"), page = join(ws(), "locked.html");
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, "hidden\n");
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    writeFileSync(page, "<p>page</p>");
    for (const p of [dir, file, png, page]) chmodSync(p, 0o000);
    const q = (verb: string, p: string) => c.get(`/api/sessions/${sid}/${verb}?path=${encodeURIComponent(p)}`);
    const NO_DIR = { error: "the server cannot read this folder", code: "folder_no_access" }, NO_FILE = { error: "the server cannot read this file", code: "file_no_access" };
    try {
      expect((await row()).sandbox).toEqual({ set: true, active: true });
      const got = await Promise.all([q("tree", "locked"), q("view", "locked"), q("view", "locked.txt"), q("raw", "locked.png"), q("html", "locked.html"), q("download", "locked.txt")]);
      expect(got.map((r) => [r.status, r.j])).toEqual([[403, NO_DIR], [403, NO_DIR], [403, NO_FILE], [403, NO_FILE], [403, NO_FILE], [403, NO_FILE]]);
    } finally {
      for (const p of [dir, file, png, page]) chmodSync(p, 0o755);
    }
    expect([(await q("view", "locked.txt")).j.text, (await q("raw", "locked.png")).status]).toEqual(["hidden\n", 200]);
    // (Stage 5.0p) the download reads through the host-mode helper too: the bytes as they are (a locked file: 403 above's code)
    const dl = await fetch(`${srv.base}/api/sessions/${sid}/download?path=locked.png`);
    expect([dl.status, Buffer.from(await dl.arrayBuffer()).equals(readFileSync(png))]).toEqual([200, true]);
    for (const p of [dir, file, png, page]) rmSync(p, { recursive: true, force: true });
  });

  test("the switch changes no command (Stage 6.4a): off, the row says switch_off and the same project still runs on this computer", async () => {
    expect((await c.post("/api/extensions", { id: "host-projects", on: false })).status).toBe(200);
    expect((await row()).sandbox).toEqual({ set: true, active: false, reason: "switch_off" });
    const out = await bash("readlink /proc/self/ns/pid; hostname");
    expect([out.includes(OUR_PIDNS), out.includes("piayn-sandbox")]).toEqual([true, false]);
    const [w] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: join(outside, "z.txt"), content: "yes" })}`);
    expect([w.status, readFileSync(join(outside, "z.txt"), "utf8")]).toEqual(["done", "yes"]);
    // (Stage 4.7d) a project added while the switch is off is not set off
    mkdirSync(join(outside, "while-off"), { recursive: true });
    const added = await c.post("/api/projects", { path: join(outside, "while-off") });
    expect([added.status, added.j.sandbox]).toEqual([201, { set: false, active: false, reason: "switch_off" }]);
    expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    expect((await c.post("/api/extensions", { id: "host-projects", on: true })).status).toBe(200);
    expect(await bash("readlink /proc/self/ns/pid")).toContain(OUR_PIDNS);
  });

  test("a project added while the switch is on starts without a sandbox (stored, logged); one inside it turned back on: the row says host_overlap, it still runs on this computer", async () => {
    mkdirSync(join(ws(), "sub"), { recursive: true });
    const added = await c.post("/api/projects", { path: join(ws(), "sub") });
    // (Stage 4.7d, D221) set off at once; both run on the host (no sandboxed project overlaps either)
    expect([added.status, added.j.sandbox]).toEqual([201, { set: true, active: true }]);
    const stored = JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects.find((x: any) => x.id === added.j.id);
    expect(Number.isSafeInteger(stored.sandboxOff) && stored.sandboxOff > 0).toBe(true);
    // (Stage 4.7v) the server's log comes through its stdout pipe: the line can land after the answer (under load it did)
    const addedLine = new RegExp(`project ${added.j.id} added without the sandbox .*from 127\\.0\\.0\\.1`);
    await waitLog(srv, addedLine);
    expect((await row()).sandbox).toEqual({ set: true, active: true });
    try {
      const on = await c.post(`/api/projects/${added.j.id}/sandbox`, { sandbox: true });
      expect([on.status, on.j.sandbox]).toEqual([200, { set: false, active: false }]); // (it could be turned off again)
      expect((await row()).sandbox).toEqual({ set: true, active: false, reason: "overlap", project: "sub" });
      expect(await bash("readlink /proc/self/ns/pid")).toContain(OUR_PIDNS);
      const r = await sandboxOff({ sandbox: false, path: ws() });
      expect([r.status, r.j.code, r.j.params?.project]).toEqual([409, "host_overlap", "sub"]);
    } finally {
      expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    }
    expect((await row()).sandbox).toEqual({ set: true, active: true });
  });

  test("a project that holds piayn's data folder: every row says unsafe_project and none may be turned off; {sandbox: true} always works; nothing runs differently", async () => {
    const added = await c.post("/api/projects", { path: root, holdsHome: true }); // (it holds the server's home: Stage 6.5i asks first)
    expect(added.status).toBe(201);
    try {
      expect((await row()).sandbox).toEqual({ set: true, active: false, reason: "unsafe_project", project: basename(root) });
      const r = await sandboxOff({ sandbox: false, path: ws() });
      expect([r.status, r.j.code, typeof r.j.params?.project]).toEqual([409, "host_unsafe_project", "string"]);
      expect(await bash("readlink /proc/self/ns/pid")).toContain(OUR_PIDNS);
    } finally {
      expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    }
    expect((await row()).sandbox.active).toBe(true);
    const back = await sandboxOff({ sandbox: true });
    expect([back.status, back.j.sandbox]).toEqual([200, { set: false, active: false }]);
    expect(await bash("readlink /proc/self/ns/pid")).toContain(OUR_PIDNS);
  });

  const lastText = () => pollState(c, sid, (st) => {
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant");
    return !st.busy && last && String(last.text).startsWith("preamble=") && String(last.text);
  }, { what: "the preamble answer" });
});
