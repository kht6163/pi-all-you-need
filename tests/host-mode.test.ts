// Host-mode projects (Stage 4.7c, D220, src/host-mode.ts until Stage 6.6o, now src/host-shell.ts): a project whose sandbox the owner turned off ran its tools
// on this computer; since Stage 6.4a (D351) every local project does (tests/host-runner.test.ts: the runner itself),
// and since Stage 6.5a (D353) the switch "host-projects", its decision and guards, POST /api/projects/:id/sandbox and
// the rows' `sandbox` are gone; since Stage 7.0d (D377) projects.json's sandboxOff is not read or written back either
// (a file that has it loads; the next write drops it). In-process: the commands' environment, the stored setting. Over HTTP
// (one stub server): no switch, no route, no row field; the agent's bash and file tools on this computer, the preamble,
// what the server's account cannot read. HOME of the commands is always a temporary folder (PIAYN_HOST_HOME): no test
// runs anything with the developer's real HOME.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, pollState, runTools } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";
import { archifyRunEnv } from "../src/archify.ts";
import { HELPER_ENV } from "../src/fs-pool.ts";
import { HOST_PATH, hostToolEnv } from "../src/host-shell.ts";
import { utf8Locale } from "../src/platform/index.ts";
import { ProjectStore } from "../src/projects.ts";

cleanEnv();
// (Stage 10.6d) "On this computer": the command sees this process' pid (a pid namespace, the old sandbox's, would not;
// D348: none now) — on Linux and macOS, where there is no /proc/self/ns/pid
const SEES_US = `kill -0 ${process.pid} && echo sees-us`;

describe("the environment", () => {
  test("hostToolEnv: the PATH, HOME, the session's D-Bus / runtime / ssh agent variables; nothing else of the server's", () => {
    const env = hostToolEnv("/home/u", { PATH: "/evil", TZ: "UTC", XDG_RUNTIME_DIR: "/run/user/1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus", SSH_AUTH_SOCK: "bad\nvalue", PIAYN_KEY: "k", OPENAI_API_KEY: "s" });
    expect(env).toMatchObject({ PATH: HOST_PATH, HOME: "/home/u", LANG: utf8Locale(), TERM: "dumb", TZ: "UTC", XDG_RUNTIME_DIR: "/run/user/1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus" });
    expect(Object.keys(env).filter((k) => !["PATH", "HOME", "LANG", "TERM", "TZ", "USER", "LOGNAME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"].includes(k))).toEqual([]);
  });
  test("(Stage 11.6e, D579) no TZ of the server's: none (the system's zone, not Korea's); the UTF-8 locale this OS has", () => {
    const env = hostToolEnv("/home/u", {});
    expect(["TZ" in env, "TZ" in archifyRunEnv("/h", "/t", "/c") === !!process.env.TZ, env.LANG, archifyRunEnv("/h", "/t", "/c").LANG, HELPER_ENV.LANG]).toEqual([false, true, utf8Locale(), utf8Locale(), utf8Locale()]);
    expect([utf8Locale("darwin"), utf8Locale("linux")]).toEqual(["en_US.UTF-8", "C.UTF-8"]); // (macOS has no C.UTF-8)
    // perl takes it (a locale it lacks: "Setting locale failed" on every run); macOS on the CI
    const perl = Bun.which("perl", { PATH: env.PATH });
    if (!perl) return;
    const r = Bun.spawnSync([perl, "-MPOSIX", "-e", "print setlocale(LC_CTYPE)"], { env, stdout: "pipe", stderr: "pipe" });
    expect([r.stdout.toString(), r.stderr.toString()]).toEqual([env.LANG, ""]);
  });
});

describe("the old stored setting (projects.json sandboxOff, Stage 7.0d, D377)", () => {
  const root = tmpHome("hostmode-store");
  test("a file with it loads every project as before; it is not read, and the next write drops it, local and remote", () => {
    const ws = (n: string) => { const d = join(root, n); mkdirSync(d, { recursive: true }); return realpathSync(d); };
    const file = join(root, "data", "projects.json"), remoteFile = join(root, "data", "ssh", "projects.json");
    mkdirSync(join(root, "data", "ssh"), { recursive: true });
    const row = (id: string, path: string, sandboxOff?: unknown) => ({ id, path, name: "", color: null, createdAt: 1, lastUsed: 1, ...(sandboxOff === undefined ? {} : { sandboxOff }) });
    writeFileSync(file, JSON.stringify({ v: 1, projects: [row("paaaaaaaaaa", ws("a"), 5), row("pbbbbbbbbbb", ws("b"), "5"), row("pcccccccccc", ws("c"), -1), row("pdddddddddd", ws("d"), 1.5), row("peeeeeeeeee", ws("e"), true)] }));
    writeFileSync(remoteFile, JSON.stringify({ v: 1, projects: [{ id: "prrrrrrrrrr", host: "habcdefghij", path: "/home/u/p", name: "", color: null, createdAt: 1, lastUsed: 1, sandboxOff: 9 }] }));
    const s = new ProjectStore({ file, remoteFile });
    s.load();
    expect(s.listAll().map((p) => [p.id, "sandboxOff" in p])).toEqual(["paaaaaaaaaa", "pbbbbbbbbbb", "pcccccccccc", "pdddddddddd", "peeeeeeeeee", "prrrrrrrrrr"].map((id) => [id, false]));
    s.rename("pbbbbbbbbbb", "b2");
    s.rename("prrrrrrrrrr", "r2");
    const stored = JSON.parse(readFileSync(file, "utf8")).projects;
    expect([stored.map((p: any) => "sandboxOff" in p), stored[1].name]).toEqual([[false, false, false, false, false], "b2"]);
    expect(JSON.parse(readFileSync(remoteFile, "utf8")).projects.map((p: any) => ["sandboxOff" in p, p.name])).toEqual([[false, "r2"]]);
    expect("setSandboxOff" in s).toBe(false);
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
  }, 40_000);
  afterAll(() => srv?.stop());
  const ws = () => realpathSync(join(home, "workspace"));
  const bash = async (command: string) => {
    const [t] = await runTools(c, sid, `STUB_TOOL:bash ${JSON.stringify({ command })}`);
    return String(t.output);
  };
  const row = async () => ((await c.get("/api/projects")).j.projects as any[]).find((x) => x.id === TEST_PROJECT);

  test("(Stage 6.5a, D353) no switch, no route, no row field: the extensions list has no host-projects (its POST: 404), POST .../sandbox 404, rows have no sandbox, a project added stores none", async () => {
    const ext = (await c.get("/api/extensions")).j.extensions as any[];
    expect([ext.length > 0, ext.some((x) => x.id === "host-projects")]).toEqual([true, false]);
    const on = await c.post("/api/extensions", { id: "host-projects", on: true });
    expect([on.status, on.j.code]).toEqual([404, "unknown_extension"]);
    for (const body of [{ sandbox: false, path: ws() }, { sandbox: true }, {}]) {
      const r = await c.post(`/api/projects/${TEST_PROJECT}/sandbox`, body);
      expect([r.status, r.j.code]).toEqual([404, undefined]);
    }
    expect("sandbox" in (await row())).toBe(false);
    mkdirSync(join(outside, "added"), { recursive: true });
    const added = await c.post("/api/projects", { path: join(outside, "added") });
    try {
      expect([added.status, "sandbox" in added.j]).toEqual([201, false]);
      const stored = JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects.find((x: any) => x.id === added.j.id);
      expect([stored.path, "sandboxOff" in stored]).toEqual([realpathSync(join(outside, "added")), false]);
      await waitLog(srv, `project ${added.j.id} added: ${stored.path}`);
    } finally {
      expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    }
  });

  test("the agent's bash and file tools run on this computer; the preamble says so, with no word of a sandbox (Stage 6.5d)", async () => {
    const out = await bash(`${SEES_US}; ` + 'echo "HOME=$HOME"; hostname');
    expect(out).toContain("sees-us\n");
    expect(out).toContain(`HOME=${hostHome}`);
    expect(out).not.toContain("piayn-sandbox");
    const [w] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: join(outside, "w.txt"), content: "from the agent" })}`);
    expect([w.status, readFileSync(join(outside, "w.txt"), "utf8")]).toEqual(["done", "from the agent"]);
    const pre = await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_SECTION:preamble" });
    expect(pre.status).toBe(202);
    const last = await lastText();
    expect([last.includes("\nbash and the file tools act on this computer as its user (the user's HOME, the network, paths outside the project too)."), /sandbox/i.test(last)]).toEqual([true, false]);
    // (Stage 4.9o, D259) the same check-before-done line as a sandboxed project's preamble had (until Stage 6.4)
    expect(last).toContain("\nBefore you say work is done, check it: run its tests, build, or app, and read the result. Say plainly what you did not check; never claim a check you did not run.");
  });

  // Stage 4.7w (D233): the host-mode file helper (every local project's since Stage 6.4b) says permission_denied as
  // the sandboxed one did (D230)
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

  const lastText = () => pollState(c, sid, (st) => {
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant");
    return !st.busy && last && String(last.text).startsWith("preamble=") && String(last.text);
  }, { what: "the preamble answer" });
});
