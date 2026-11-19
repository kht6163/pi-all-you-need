// Host-mode projects (Stage 4.7c, D220, src/host-mode.ts): a project whose sandbox the owner turned off runs its tools
// on this computer. In-process: the decision (switch, setting, the $PIAYN_HOME guard), the host environment, a
// ProjectSandboxes entry in host mode (run(), its process-group kill, spawnLong, the file helper and unconfined paths,
// the mode switching back, the server's git without the user's global config — Stage 4.7h), and the sandboxed default
// unchanged. Over HTTP (one stub server): POST
// /api/projects/:id/sandbox (switch, confirmation, remote, guard), the rows, the agent's bash and file tools, the
// preamble, the switch as a kill switch. HOME of host-mode commands is always a temporary folder (PIAYN_HOST_HOME /
// hostHome): no test runs anything with the developer's real HOME.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";
import { createHostModes, HOST_PATH, hostToolEnv } from "../src/host-mode.ts";
import { git, gitSafeEnv, ProjectSandboxes } from "../src/project-sandbox.ts";
import { ProjectStore } from "../src/projects.ts";
import { buildFsHelper, createConfinedEnv, hostPidDir, hostShellScript, reapProcessGroups } from "../src/sandbox.ts";

cleanEnv();
const OUR_PIDNS = readlinkSync("/proc/self/ns/pid");
const until = async (f: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await Bun.sleep(15); }
};
const alive = (pid: number) => existsSync(`/proc/${pid}`) && !/^\S+ \S+ Z/.test((() => { try { return readFileSync(`/proc/${pid}/stat`, "utf8").replace(/\(.*\)/, "x"); } catch { return "1 x Z"; } })());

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

describe("ProjectSandboxes in host mode", () => {
  const root = tmpHome("hostmode-sb");
  const run = join(root, "run"), pgids = join(run, "pgids"), proj = join(root, "proj"), outside = join(root, "outside"), hostHome = join(root, "hosthome");
  for (const d of [pgids, proj, outside, hostHome]) mkdirSync(d, { recursive: true });
  const p = { id: "phostmode01", path: realpathSync(proj) };
  let host = true;
  let sbs: ProjectSandboxes;
  beforeAll(async () => {
    const helperJs = join(run, "fs-helper.js");
    await buildFsHelper(helperJs);
    process.env.HOSTMODE_LEAK = "leaked"; // a server variable that must not reach a host-mode command
    sbs = new ProjectSandboxes({ runDir: run, pgids, helperJs, net: "off", homesDir: join(root, "homes"), hostMode: () => host, hostHome });
  });
  afterAll(() => { sbs.stop(); delete process.env.HOSTMODE_LEAK; });

  test("run(): on this computer (our pid namespace), in the folder, the host environment only, HOME the given one", async () => {
    const sb = sbs.get(p);
    expect(sb.unsandboxed?.env.HOME).toBe(hostHome);
    const r = await sb.run(["bash", "-c", 'readlink /proc/self/ns/pid; pwd; echo "HOME=$HOME LEAK=${HOSTMODE_LEAK:-none} PIAYN=$(env | grep -c ^PIAYN_)"; hostname; umask'], { timeoutMs: 10_000 });
    const [ns, pwd, vars, name, umask] = r.stdout.trim().split("\n");
    expect([r.code, ns, pwd, vars, name === "piayn-sandbox", umask]).toEqual([0, OUR_PIDNS, p.path, `HOME=${hostHome} LEAK=none PIAYN=0`, false, "0022"]);
    expect(readFileSync(sb.shellPath, "utf8")).not.toContain("bwrap");
    expect((await sb.lspHost!()).bundle).not.toStartWith("/run/piayn"); // the packages' own folder: nothing is mounted
  });

  test("a timeout kills the whole process group, a background child too", async () => {
    const sb = sbs.get(p);
    const out = join(proj, "bgpid");
    const t0 = Date.now();
    const r = await sb.run(["bash", "-c", `sleep 30 & echo $! > ${out}; wait`], { timeoutMs: 600 });
    expect([r.timedOut, r.code, Date.now() - t0 < 5000]).toEqual([true, null, true]);
    const pid = Number(readFileSync(out, "utf8"));
    await until(() => !alive(pid), 3000, "the background sleep to die");
    expect(readdirSync(pgids).length).toBeGreaterThan(0); // its shell script's pidfile (the startup reaper's)
  });

  test("the file helper runs on the host; a host-mode env takes paths outside the root and \"~\", a sandboxed one refuses them", async () => {
    const sb = sbs.get(p);
    const env: any = createConfinedEnv(p.path, sb.shellPath, { fs: sb.fs, homePath: sb.homePath, unconfined: true });
    expect(env.piaynHostMode).toBe(true);
    const w = await env.writeFile(join(outside, "x.txt"), "outside", {});
    expect([w.ok, readFileSync(join(outside, "x.txt"), "utf8")]).toEqual([true, "outside"]);
    writeFileSync(join(hostHome, "h.txt"), "in home");
    const rh = await env.readTextFile("~/h.txt", {});
    expect([rh.ok, rh.value]).toEqual([true, "in home"]);
    const confined: any = createConfinedEnv(p.path, sb.shellPath, { fs: sb.fs, homePath: sb.homePath });
    expect([(await confined.writeFile(join(outside, "y.txt"), "no", {})).ok, existsSync(join(outside, "y.txt")), confined.piaynHostMode]).toEqual([false, false, false]);
    // (the tools pass a context last: the env drops it)
    // the bash tool's own shell (NodeExecutionEnv over the project's script) runs on the host too
    let seen = "";
    const ex = await env.exec("readlink /proc/self/ns/pid", { onOutput: (t: string) => { seen += t; } }, { abortSignal: new AbortController().signal });
    expect([ex.ok, seen.trim()]).toEqual([true, OUR_PIDNS]);
  });

  test("release() (the kill switch) kills what the project's shell runs on this computer: the agent's bash and its background child", async () => {
    const sb = sbs.get(p);
    const env: any = createConfinedEnv(p.path, sb.shellPath, { fs: sb.fs, homePath: sb.homePath, unconfined: true });
    const out = join(proj, "ks");
    const pending = env.exec(`sleep 60 > /dev/null 2>&1 & echo $! > ${out}; wait`, {}, { abortSignal: new AbortController().signal });
    await until(() => existsSync(out) && readFileSync(out, "utf8").trim() !== "", 5000, "the child's pid");
    const child = Number(readFileSync(out, "utf8"));
    expect(alive(child)).toBe(true);
    sbs.release(p.id);
    await until(() => !alive(child), 3000, "the background child killed");
    await pending; // (the bash call ends: killed)
  });

  test("a session whose leader is gone: kept by the periodic prune, killed by the startup reaper; another process's pid is left alone", async () => {
    const sb = sbs.get(p);
    const out = join(proj, "orphan");
    const r = await sb.run(["bash", "-c", `sleep 60 > /dev/null 2>&1 & echo $! > ${out}`]);
    expect(r.code).toBe(0); // the leader is gone, its child is still in its session
    const child = Number(readFileSync(out, "utf8"));
    reapProcessGroups(pgids, true);
    expect(alive(child)).toBe(true);
    // a pidfile whose pid now belongs to another process (another start time): nothing is killed
    const other = Bun.spawn(["sleep", "30"], { detached: true } as any);
    writeFileSync(join(hostPidDir(pgids, p.id), String(other.pid)), `${other.pid} ${other.pid} 1\n`);
    const reaped = reapProcessGroups(pgids);
    expect(reaped.killed).toContain(child);
    expect(reaped.killed).not.toContain(other.pid);
    await until(() => !alive(child), 3000, "the orphan killed");
    expect(alive(other.pid)).toBe(true);
    other.kill(9);
  });

  test("spawnLong(): a kill ends its whole group; lspHost() names the packages' own folder", async () => {
    const sb = sbs.get(p);
    const out = join(proj, "long");
    const long = await sb.spawn!(["bash", "-c", `sleep 30 & echo $! > ${out}; wait`]);
    await until(() => existsSync(out) && readFileSync(out, "utf8").trim() !== "", 5000, "the child's pid");
    const child = Number(readFileSync(out, "utf8"));
    long.kill();
    expect(await long.exited).toBeNull();
    await until(() => !alive(child), 3000, "the child killed");
  });

  test("the shell script quotes its environment: a HOME with a quote, spaces and $(...) arrives as it is, nothing runs", () => {
    const weird = join(root, "we'ird $(touch PWNED) home");
    mkdirSync(weird, { recursive: true });
    const sh = join(run, "sh-weird");
    mkdirSync(hostPidDir(pgids, "pweird00001"), { recursive: true });
    writeFileSync(sh, hostShellScript(run, pgids, hostToolEnv(weird), "pweird00001"), { mode: 0o700 });
    const r = Bun.spawnSync([sh, "-c", 'printf %s "$HOME"'], { cwd: proj }); // (not detached: the script makes its own session)
    expect([r.exitCode, r.stdout.toString(), existsSync(join(proj, "PWNED")), existsSync(join(root, "PWNED"))]).toEqual([0, weird, false, false]);
  });

  test("the server's git reads no global config on this computer (Stage 4.7h): a driver in ~/.gitconfig or ~/.config/git/config runs for the agent's git, never for git(); an SSH host's git keeps its own", async () => {
    const sb = sbs.get(p);
    const repo = join(proj, "gitrepo"), xdg = join(hostHome, ".config", "git"), marks = [join(root, "drv-home"), join(root, "drv-xdg")];
    const plain = (args: string[]) => {
      const r = Bun.spawnSync(["git", ...args], { cwd: repo, env: { PATH: HOST_PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
      if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
    };
    mkdirSync(repo, { recursive: true });
    mkdirSync(xdg, { recursive: true });
    try {
      plain(["init", "-q"]);
      writeFileSync(join(repo, ".gitattributes"), "a.txt filter=pa\nb.txt filter=pb\n");
      for (const f of ["a.txt", "b.txt"]) writeFileSync(join(repo, f), "one\n");
      plain(["add", "-A"]);
      plain(["commit", "-q", "-m", "one"]);
      for (const f of ["a.txt", "b.txt"]) writeFileSync(join(repo, f), "one\ntwo\n");
      // the user's global config, both places git reads it: a clean filter that leaves a mark when it runs
      const filter = (name: string, mark: string) => `[filter "${name}"]\n\tclean = "touch '${mark}'; cat"\n`;
      writeFileSync(join(hostHome, ".gitconfig"), filter("pa", marks[0]));
      writeFileSync(join(xdg, "config"), filter("pb", marks[1]));
      // the server's git: the diff reads both changed files (changes.ts numstat), sees no driver, runs nothing
      const d = await git(sb, repo, ["diff", "--numstat", "--no-ext-diff", "--no-textconv"]);
      expect([d.code, d.stdout.trim().split("\n").map((l) => l.split("\t").slice(0, 2).join(" ") + " " + l.split("\t")[2])]).toEqual([0, ["1 0 a.txt", "1 0 b.txt"]]);
      expect((await git(sb, repo, ["config", "--get-regexp", "^filter\\."])).code).toBe(1); // (no such key: none read)
      expect(marks.map(existsSync)).toEqual([false, false]);
      // the agent's own git (its bash, the user's HOME): the user's config as it is — both drivers run
      expect((await sb.run(["bash", "-c", "git diff --numstat >/dev/null"], { cwd: repo })).code).toBe(0);
      expect(marks.map(existsSync)).toEqual([true, true]);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(join(hostHome, ".gitconfig"), { force: true });
      rmSync(join(hostHome, ".config"), { recursive: true, force: true });
    }
    // the environment by backend: every local git has it (the sandbox's too: the agent's scratch HOME), an SSH host's not
    const seen: Record<string, string | undefined>[] = [];
    const fake = (kind?: "local" | "ssh") => ({ ...(kind ? { kind } : {}), run: async (_a: readonly string[], o?: { env?: Record<string, string> }) => { seen.push(o?.env ?? {}); return { code: 0, stdout: "", stderr: "", truncated: false, timedOut: false }; } });
    for (const k of ["local", "ssh", undefined] as const) await git(fake(k), undefined, ["status"], { env: { X: "1" } });
    expect(seen.map((e) => [e.GIT_CONFIG_GLOBAL ?? null, e.GIT_CONFIG_NOSYSTEM, e.X])).toEqual([["/dev/null", "1", "1"], [null, "1", "1"], ["/dev/null", "1", "1"]]);
    expect([gitSafeEnv({ kind: "local" }).GIT_CONFIG_GLOBAL, gitSafeEnv({ kind: "ssh" }).GIT_CONFIG_GLOBAL]).toEqual(["/dev/null", undefined]);
  });

  test("the mode changes: the entry is replaced (a long process of the old mode stops) and commands run sandboxed again", async () => {
    const sb = sbs.get(p);
    const long = await sb.spawn!(["sleep", "30"]);
    expect(long.pid && alive(long.pid)).toBe(true);
    host = false;
    const sandboxed = sbs.get(p);
    expect([sandboxed === sb, sandboxed.unsandboxed]).toEqual([false, undefined]);
    expect(await long.exited).toBeNull();
    const r = await sandboxed.run(["bash", "-c", "readlink /proc/self/ns/pid; hostname"]);
    const [ns, name] = r.stdout.trim().split("\n");
    expect([ns === OUR_PIDNS, name]).toEqual([false, "piayn-sandbox"]);
    expect(readFileSync(sandboxed.shellPath, "utf8")).toContain("bwrap");
    host = true;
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
    await until(() => srv.log().includes(`project ${TEST_PROJECT}: sandbox OFF`), 3000, "the log line");
    expect(srv.log()).toMatch(/sandbox OFF .*from 127\.0\.0\.1/);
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

  test("the switch is a kill switch: off, the same project runs sandboxed (row reason switch_off); on again, on the host", async () => {
    expect((await c.post("/api/extensions", { id: "host-projects", on: false })).status).toBe(200);
    expect((await row()).sandbox).toEqual({ set: true, active: false, reason: "switch_off" });
    const out = await bash("readlink /proc/self/ns/pid; hostname");
    expect([out.includes(OUR_PIDNS), out.includes("piayn-sandbox")]).toEqual([false, true]);
    const [w] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: join(outside, "z.txt"), content: "no" })}`);
    expect([w.status, existsSync(join(outside, "z.txt"))]).toEqual(["error", false]);
    // (Stage 4.7d) a project added while the switch is off is not set off
    mkdirSync(join(outside, "while-off"), { recursive: true });
    const added = await c.post("/api/projects", { path: join(outside, "while-off") });
    expect([added.status, added.j.sandbox]).toEqual([201, { set: false, active: false, reason: "switch_off" }]);
    expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    expect((await c.post("/api/extensions", { id: "host-projects", on: true })).status).toBe(200);
    expect(await bash("readlink /proc/self/ns/pid")).toContain(OUR_PIDNS);
  });

  test("a project added while the switch is on starts without a sandbox (stored, logged); one inside it turned back on: this project runs sandboxed (host_overlap)", async () => {
    mkdirSync(join(ws(), "sub"), { recursive: true });
    const added = await c.post("/api/projects", { path: join(ws(), "sub") });
    // (Stage 4.7d, D221) set off at once; both run on the host (no sandboxed project overlaps either)
    expect([added.status, added.j.sandbox]).toEqual([201, { set: true, active: true }]);
    const stored = JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects.find((x: any) => x.id === added.j.id);
    expect(Number.isSafeInteger(stored.sandboxOff) && stored.sandboxOff > 0).toBe(true);
    // (Stage 4.7v) the server's log comes through its stdout pipe: the line can land after the answer (under load it did)
    const addedLine = new RegExp(`project ${added.j.id} added without the sandbox .*from 127\\.0\\.0\\.1`);
    await until(() => addedLine.test(srv.log()), 10_000, "the added line in the log");
    expect((await row()).sandbox).toEqual({ set: true, active: true });
    try {
      const on = await c.post(`/api/projects/${added.j.id}/sandbox`, { sandbox: true });
      expect([on.status, on.j.sandbox]).toEqual([200, { set: false, active: false }]); // (it could be turned off again)
      expect((await row()).sandbox).toEqual({ set: true, active: false, reason: "overlap", project: "sub" });
      expect(await bash("hostname")).toContain("piayn-sandbox");
      const r = await sandboxOff({ sandbox: false, path: ws() });
      expect([r.status, r.j.code, r.j.params?.project]).toEqual([409, "host_overlap", "sub"]);
    } finally {
      expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    }
    expect((await row()).sandbox).toEqual({ set: true, active: true });
  });

  test("a project that holds piayn's data folder: every project runs sandboxed and none may turn it off; {sandbox: true} always works", async () => {
    const added = await c.post("/api/projects", { path: root }); // (it holds the server's home)
    expect(added.status).toBe(201);
    try {
      expect((await row()).sandbox).toEqual({ set: true, active: false, reason: "unsafe_project", project: basename(root) });
      const r = await sandboxOff({ sandbox: false, path: ws() });
      expect([r.status, r.j.code, typeof r.j.params?.project]).toEqual([409, "host_unsafe_project", "string"]);
      expect(await bash("hostname")).toContain("piayn-sandbox");
    } finally {
      expect((await c.post(`/api/projects/${added.j.id}/remove`, {})).status).toBe(200);
    }
    expect((await row()).sandbox.active).toBe(true);
    const back = await sandboxOff({ sandbox: true });
    expect([back.status, back.j.sandbox]).toEqual([200, { set: false, active: false }]);
    expect(await bash("hostname")).toContain("piayn-sandbox");
  });

  async function lastText(): Promise<string> {
    const end = Date.now() + 10_000;
    for (;;) {
      const st = (await c.get(`/api/sessions/${sid}/state`)).j;
      const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant");
      if (!st.busy && last && String(last.text).startsWith("preamble=")) return String(last.text);
      if (Date.now() > end) throw new Error("no preamble answer");
      await Bun.sleep(20);
    }
  }
});
