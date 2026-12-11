// related: whole-tree tests/ src/
// `piayn service ...` on macOS (Stage 10.5i, D516): a launchd LaunchAgent (src/service-launchd.ts). Run here on Linux with
// the OS given (io.platform "darwin", io.uid), the fake launchctl (tests/helpers/launchctl.ts: PIAYN_LAUNCHCTL) and the
// agents folder in the test's own folder (PIAYN_LAUNCH_AGENTS_DIR): no real launchctl, no ~/Library/LaunchAgents. The
// fake's bootstrap runs a pretend server that holds the service home's lock (server-lock), and this file's own
// 127.0.0.1 listener answers its address. Run:
//   bun test tests/service-launchd.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, closeSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { SERVE_PORT, serviceCommand, SERVICE_ENV } from "../src/service.ts";
import { agentsDir, THROTTLE_S, throttleS, launchdLabel, launchdService, launchdSupervision, LIFELINE_WAIT_MS, LOG_KEEP, LOG_MAX, openOwnLog, parsePrint, PLIST_HEADER, plistServe, plistText, readPlist, reapLeft, rotateLog, shownPlistDiff, xmlText } from "../src/service-launchd.ts";
import { ROTATE_MS, supervise } from "../src/supervise.ts";
import { LAUNCHCTL, launchctlArgs, launchctlProgram } from "../src/service-ctl.ts";
import { acquireLock } from "../src/lock.ts";
import { cleanEnv, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { fakeLaunchd, type FakeLaunchd } from "./helpers/launchctl.ts";
import { NO_SYSTEMCTL } from "./helpers/server.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const made: FakeLaunchd[] = [];
afterAll(() => { for (const f of made) f.end(); });
// (Stage 11.9l, D595) answers queued here go first, one a request: a piayn still starting (src/early-listen.ts)
const queued: Response[] = [];
const starting = (phase: string, n: number) => { for (let i = 0; i < n; i++) queued.push(Response.json({ error: "piayn is starting", code: "server_starting", phase }, { status: 503, headers: { "retry-after": "1" } })); };
const web = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => queued.shift() ?? Response.json({ version: "fake" }) });
afterAll(() => web.stop(true));
const tmp = tmpHome("piayn-launchd-");

type World = { dir: string; home: string; agents: string; ld: FakeLaunchd; serverHome: string; plist: string };
let n = 0;
function world(): World {
  const dir = join(tmp, `w${++n}`), home = join(dir, "home"), agents = join(dir, "agents");
  mkdirSync(home, { recursive: true });
  const ld = fakeLaunchd(join(dir, "launchd"));
  made.push(ld);
  const serverHome = join(dir, "piayn-home");
  mkdirSync(join(serverHome, "data"), { recursive: true });
  ld.set("server-lock", join(serverHome, "data", "piayn.lock"));
  return { dir, home, agents, ld, serverHome, plist: join(agents, "local.piayn.plist") };
}
const LIVE = (w: World) => ["--home", w.serverHome, "--host", "127.0.0.1", "--port", String(web.port)];
async function run(w: World, args: string[], env: Record<string, string | undefined> = {}, stop?: AbortSignal) {
  let out = "", err = "";
  const code = await serviceCommand(args, {
    exec: BUN, repo: ROOT, cwd: w.home, platform: "darwin", uid: 501,
    env: { PATH: "/usr/bin:/bin", HOME: w.home, PIAYN_LAUNCH_AGENTS_DIR: w.agents, ...w.ld.env, PIAYN_STUB: "1", PIAYN_SERVICE_LOOK_MS: "50", PIAYN_SERVICE_WAIT_MS: "8000", ...env },
    out: (t) => { out += t; }, err: (t) => { err += t; }, ...(stop ? { stop } : {}),
  } as any);
  return { code, out, err };
}
/** launchctl's calls but the looks (print of the job: how many depends on timing). */
const steps = (w: World, label = "local.piayn") => w.ld.verbs().filter((v) => v !== `print gui/501/${label}`);

describe("the plist", () => {
  const spec = { label: "local.piayn", exec: "/Users/u/.bun/bin/bun", repo: "/Users/u/p i&ayn", serve: ["--host", "127.0.0.1", "--port", "8790", "--allowed-host", `a<b>"c'`], env: { PATH: "/opt/homebrew/bin:rel:/usr/bin:/opt/homebrew/bin", PIAYN_MODEL: "m&m", CLIPROXYAPI_API_KEY: "sk-secret", PIAYN_THINKING: "" }, log: "/Users/u/.piayn/logs/service.log" };
  test("plistText: the program, its checkout, the serve options, SERVICE_ENV only (PATH's absolute entries once), the keys launchd needs, XML-escaped", () => {
    expect(plistText(spec)).toBe([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      PLIST_HEADER,
      "<!-- Change it with `piayn service install ...` again: it writes this file and loads it into launchd again. -->",
      '<plist version="1.0">',
      "<dict>",
      "\t<key>Label</key>",
      "\t<string>local.piayn</string>",
      "\t<key>ProgramArguments</key>",
      "\t<array>",
      "\t\t<string>/Users/u/.bun/bin/bun</string>",
      "\t\t<string>/Users/u/p i&amp;ayn/bin/piayn.ts</string>",
      "\t\t<string>serve</string>",
      "\t\t<string>--supervise</string>",
      "\t\t<string>--host</string>",
      "\t\t<string>127.0.0.1</string>",
      "\t\t<string>--port</string>",
      "\t\t<string>8790</string>",
      "\t\t<string>--allowed-host</string>",
      "\t\t<string>a&lt;b&gt;&quot;c&apos;</string>",
      "\t</array>",
      "\t<key>WorkingDirectory</key>",
      "\t<string>/Users/u/p i&amp;ayn</string>",
      "\t<key>EnvironmentVariables</key>",
      "\t<dict>",
      "\t\t<key>PATH</key>",
      "\t\t<string>/opt/homebrew/bin:/usr/bin</string>",
      "\t\t<key>PIAYN_MODEL</key>",
      "\t\t<string>m&amp;m</string>",
      "\t</dict>",
      "\t<key>RunAtLoad</key>",
      "\t<true/>",
      "\t<key>KeepAlive</key>",
      "\t<dict>",
      "\t\t<key>SuccessfulExit</key>",
      "\t\t<false/>",
      "\t</dict>",
      "\t<key>ThrottleInterval</key>",
      "\t<integer>10</integer>",
      "\t<key>ExitTimeOut</key>",
      "\t<integer>30</integer>",
      "\t<key>ProcessType</key>",
      "\t<string>Interactive</string>",
      "\t<key>LimitLoadToSessionType</key>",
      "\t<string>Aqua</string>",
      "\t<key>StandardOutPath</key>",
      "\t<string>/Users/u/.piayn/logs/service.log</string>",
      "\t<key>StandardErrorPath</key>",
      "\t<string>/Users/u/.piayn/logs/service.log</string>",
      "</dict>",
      "</plist>",
      "",
    ].join("\n"));
    expect(plistText(spec)).not.toContain("sk-secret");
  });
  test("what a plist cannot hold is refused: control characters, a newline, a lone surrogate, U+FFFE; a relative program", () => {
    for (const bad of ["a\x01b", "a\nb", "a\rb", "a\ud800b", "a\ufffeb"]) {
      expect(() => xmlText("x", bad)).toThrow("a plist cannot hold");
      expect(() => plistText({ ...spec, serve: ["--model", bad] })).toThrow("a plist cannot hold");
    }
    expect(xmlText("x", "tab\there")).toBe("tab\there");
    expect(() => plistText({ ...spec, exec: "bun" })).toThrow("must be absolute");
    expect(() => plistText({ ...spec, log: "logs/x" })).toThrow("must be absolute");
  });
  test("readPlist and plistServe read it back: the address, the home and the log (options first, then its environment, then serve's defaults)", () => {
    const top = readPlist(plistText(spec)) as any;
    expect(top.ProgramArguments.at(-1)).toBe(`a<b>"c'`);
    expect([top.RunAtLoad, top.KeepAlive, top.ThrottleInterval, top.EnvironmentVariables.PIAYN_MODEL]).toEqual([true, { SuccessfulExit: false }, 10, "m&m"]);
    expect(plistServe(plistText(spec), "/Users/u")).toEqual({ host: "127.0.0.1", port: 8790, home: "/Users/u/.piayn", log: "/Users/u/.piayn/logs/service.log" });
    expect(plistServe(plistText({ ...spec, serve: [], env: { PIAYN_PORT: "9001", PIAYN_HOME: "/h" } }), "/Users/u")).toEqual({ host: "127.0.0.1", port: 9001, home: "/h", log: spec.log });
    expect(plistServe(plistText({ ...spec, serve: [] }), "/Users/u")).toMatchObject({ host: "127.0.0.1", port: SERVE_PORT, home: "/Users/u/.piayn" });
    for (const bad of ["", "<plist><dict><key>x</key></dict></plist>", "not xml", plistText({ ...spec, serve: ["--port", "70000"] })]) expect(plistServe(bad, "/u")).toBeUndefined();
  });
  test("(Stage 10.6bc) ThrottleInterval: 10 s; PIAYN_SERVICE_THROTTLE_S (1-10, whole) under PIAYN_STUB=1 only (the smoke) — an install's plist without the stub is the product's", async () => {
    expect(THROTTLE_S).toBe(10);
    expect((readPlist(plistText(spec)) as any).ThrottleInterval).toBe(10);
    expect((readPlist(plistText({ ...spec, throttle: 2 })) as any).ThrottleInterval).toBe(2);
    expect([{}, { PIAYN_SERVICE_THROTTLE_S: "2" }, { PIAYN_STUB: "1" }, { PIAYN_STUB: "0", PIAYN_SERVICE_THROTTLE_S: "2" }, { PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "2" },
      { PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "1" }, { PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "0" }, { PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "11" },
      { PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "1.5" }, { PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "x" }].map(throttleS)).toEqual([10, 10, 10, 10, 2, 1, 10, 10, 10, 10]);
    // what `service print` (the plist install writes) says: the knob without PIAYN_STUB changes nothing
    const w = world();
    const plain = await run(w, ["print", ...LIVE(w)], { PIAYN_STUB: undefined, PIAYN_SERVICE_THROTTLE_S: "2" });
    const stub = await run(w, ["print", ...LIVE(w)], { PIAYN_SERVICE_THROTTLE_S: "2" });
    expect([plain.code, (readPlist(plain.out) as any).ThrottleInterval, stub.code, (readPlist(stub.out) as any).ThrottleInterval]).toEqual([0, 10, 0, 2]);
    expect(stub.out.replace("<integer>2</integer>", "<integer>10</integer>")).toBe(plain.out);
  });
  test("shownPlistDiff: an environment value piayn does not write (added by hand) is not shown", () => {
    const a = plistText(spec);
    const b = a.replace("\t</dict>\n\t<key>RunAtLoad", "\t\t<key>MY_KEY</key>\n\t\t<string>sk-by-hand</string>\n\t</dict>\n\t<key>RunAtLoad");
    const d = shownPlistDiff(b, plistText({ ...spec, serve: [] })).join("\n");
    expect(d).not.toContain("sk-by-hand");
    expect(d).toContain("- \t\t<key>MY_KEY</key>");
    expect(d).toContain("(a value piayn does not write: not shown)");
    expect(d).toContain("- \t\t<string>8790</string>");
  });
  test("the label (PIAYN_SERVICE_LABEL: a check's only) and the agents folder (PIAYN_LAUNCH_AGENTS_DIR, absolute, else ~/Library/LaunchAgents)", () => {
    expect(launchdLabel({})).toBe("local.piayn");
    expect(launchdLabel({ PIAYN_SERVICE_LABEL: "local.piayn-test-x1" })).toBe("local.piayn-test-x1");
    for (const bad of ["local.piayn", "com.evil", "local.piayn-test-", "local.piayn-test-a b"]) expect(() => launchdLabel({ PIAYN_SERVICE_LABEL: bad })).toThrow("PIAYN_SERVICE_LABEL");
    expect(agentsDir({ HOME: "/Users/u" })).toBe("/Users/u/Library/LaunchAgents");
    expect(agentsDir({ HOME: "/Users/u", PIAYN_LAUNCH_AGENTS_DIR: "/t/a" })).toBe("/t/a");
    expect(() => agentsDir({ HOME: "/Users/u", PIAYN_LAUNCH_AGENTS_DIR: "a" })).toThrow("absolute");
  });
});

describe("launchctl (src/service-ctl.ts)", () => {
  test("launchctlArgs: the only shapes piayn runs, in gui/<uid>, a piayn label, an absolute .plist", () => {
    expect(launchctlArgs({ verb: "print", uid: 501 })).toEqual(["print", "gui/501"]);
    expect(launchctlArgs({ verb: "print", uid: 501, label: "local.piayn" })).toEqual(["print", "gui/501/local.piayn"]);
    expect(launchctlArgs({ verb: "bootout", uid: 0, label: "local.piayn-test-a" })).toEqual(["bootout", "gui/0/local.piayn-test-a"]);
    expect(launchctlArgs({ verb: "kickstart", uid: 501, label: "local.piayn", kill: true })).toEqual(["kickstart", "-k", "gui/501/local.piayn"]);
    expect(launchctlArgs({ verb: "bootstrap", uid: 501, plist: "/a/local.piayn.plist" })).toEqual(["bootstrap", "gui/501", "/a/local.piayn.plist"]);
    expect(() => launchctlArgs({ verb: "print", uid: 501, label: "com.apple.Finder" })).toThrow("not a piayn label");
    expect(() => launchctlArgs({ verb: "enable", uid: -1, label: "local.piayn" })).toThrow("not a uid");
    expect(() => launchctlArgs({ verb: "bootstrap", uid: 501, plist: "a.plist" })).toThrow("not a plist path");
    expect(() => launchctlArgs({ verb: "bootstrap", uid: 501, plist: "/a/b" })).toThrow("not a plist path");
    expect(() => launchctlArgs({ verb: "remove", uid: 501, label: "local.piayn" } as any)).toThrow("not one piayn runs");
  });
  test("launchctlProgram: PIAYN_LAUNCHCTL (absolute) when set, else /bin/launchctl when there (never PATH's)", () => {
    expect(launchctlProgram({ PIAYN_LAUNCHCTL: "/x/launchctl" })).toBe("/x/launchctl");
    expect(() => launchctlProgram({ PIAYN_LAUNCHCTL: "launchctl" })).toThrow("absolute");
    expect(LAUNCHCTL).toBe("/bin/launchctl");
    expect(launchctlProgram({ PATH: join(tmp, "nothing") })).toBe(existsSync("/bin/launchctl") ? "/bin/launchctl" : undefined);
  });
  // (Stage 10.8h) the fixtures are a Mac's own output (a test label running /bin/sleep; names and paths taken out): one
  // running, one after a SIGTERM with KeepAlive (spawn scheduled, a terminating signal and no exit code, no pid). Their
  // nested coalition blocks have a `state = active` of their own: never the job's
  test("parsePrint: the job's state, pid, plist, runs, last exit code and last terminating signal (nested blocks skipped)", () => {
    const text = readFileSync(join(ROOT, "tests", "fixtures", "launchctl-print.txt"), "utf8");
    expect(text).toContain("\tresource coalition = {\n\t\tID = 63971\n\t\ttype = resource\n\t\tstate = active\n");
    expect(parsePrint(text)).toEqual({ path: "/Users/someone/work/lo/local.piayn-test-lo.plist", state: "running", runs: 1, pid: 61693, lastExit: "(never exited)" });
    const killed = readFileSync(join(ROOT, "tests", "fixtures", "launchctl-print-sigterm.txt"), "utf8");
    expect(parsePrint(killed)).toEqual({ path: "/Users/someone/work/lo/local.piayn-test-lo.plist", state: "spawn scheduled", runs: 1, lastSignal: "Terminated: 15" });
    expect(parsePrint("gui/501/local.piayn = {\n\tstate = not running\n\targuments = {\n\t\tpid = 3\n\t}\n\tlast exit code = (never exited)\n}\n")).toEqual({ state: "not running", lastExit: "(never exited)" });
  });
});

describe("piayn service on macOS (the fake launchctl)", () => {
  test("install, to the end: print, the GUI domain, enable, bootstrap; the plist (0644), the log (0600); the address answers with the home's lock held", async () => {
    const w = world();
    const r = await run(w, ["install", ...LIVE(w)]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(steps(w)).toEqual(["print gui/501", "enable gui/501/local.piayn", `bootstrap gui/501 ${w.plist}`]);
    expect(w.ld.verbs()[0]).toBe("print gui/501/local.piayn");
    expect(w.ld.paths().every((p) => p === "/usr/bin:/bin")).toBe(true); // (ctlEnv: never the caller's PATH)
    expect(statSync(w.plist).mode & 0o777).toBe(0o644);
    const log = join(w.serverHome, "logs", "service.log");
    expect(statSync(log).mode & 0o777).toBe(0o600);
    expect(readFileSync(w.plist, "utf8")).toContain(`<string>${log}</string>`);
    expect(w.ld.job("local.piayn")).toMatchObject({ path: w.plist, state: "running", runs: 1 });
    expect(r.out).toContain(`wrote ${w.plist}`);
    expect(r.out).toContain(`piayn runs as the launchd agent local.piayn at http://127.0.0.1:${web.port}/`);

    // the same again while it runs: nothing to do (no bootout, no bootstrap)
    const again = await run(w, ["install", ...LIVE(w)]);
    expect([again.code, again.out.includes("is already this agent"), steps(w).length]).toEqual([0, true, 3]);
    // another option: the plist replaced (the diff), the old job booted out and gone, then loaded again
    const changed = await run(w, ["install", ...LIVE(w), "--model", "x/y"]);
    expect([changed.code, changed.err]).toEqual([0, ""]);
    expect(changed.out).toContain("+ \t\t<string>--model</string>");
    expect(steps(w).slice(3)).toEqual(["bootout gui/501/local.piayn", "enable gui/501/local.piayn", `bootstrap gui/501 ${w.plist}`]);
    expect(w.ld.job("local.piayn")).toMatchObject({ state: "running", runs: 2 });

    // restart: kickstart -k; stop: bootout (the plist stays); status: 3 then; start: bootstrap again; uninstall: bootout, no plist
    // (Stage 11.9l, D595) a 503 server_starting is not up: the wait says each phase once and goes on
    starting("deps", 3);
    starting("start", 2);
    const re = await run(w, ["restart"]);
    expect([re.code, queued.length, re.out.endsWith("piayn is starting (checking and installing its dependencies) ...\npiayn is starting ...\npiayn runs at http://127.0.0.1:" + web.port + "/ (local.piayn)\n")]).toEqual([0, 0, true]);
    expect(steps(w).at(-1)).toBe("kickstart -k gui/501/local.piayn");
    expect(w.ld.job("local.piayn").runs).toBe(3);
    starting("start", 1);
    const st = await run(w, ["status"]);
    expect([st.code, st.out.split("\n")[0]]).toEqual([0, `gui/501/local.piayn: running, pid ${w.ld.job("local.piayn").pid}, last exit code (never exited), 3 runs`]);
    expect(st.out).toContain(`address http://127.0.0.1:${web.port}/: starting (start)`);
    expect((await run(w, ["status"])).out).toContain(`address http://127.0.0.1:${web.port}/: answers`);
    const stop = await run(w, ["stop"]);
    expect([stop.code, steps(w).at(-1), existsSync(w.plist), w.ld.job("local.piayn").path]).toEqual([0, "bootout gui/501/local.piayn", true, undefined]);
    expect(stop.out).toContain("loads it again at your next login");
    expect((await run(w, ["status"])).code).toBe(3);
    const start = await run(w, ["start"]);
    expect([start.code, steps(w).slice(-3)]).toEqual([0, ["print gui/501", "enable gui/501/local.piayn", `bootstrap gui/501 ${w.plist}`]]);
    const un = await run(w, ["uninstall"]);
    expect([un.code, steps(w).at(-1), existsSync(w.plist), w.ld.job("local.piayn").path]).toEqual([0, "bootout gui/501/local.piayn", false, undefined]);
    const un2 = await run(w, ["uninstall"]);
    expect([un2.code, un2.out]).toEqual([0, `no agent at ${w.plist} and none loaded as gui/501/local.piayn: nothing to remove\n`]);
    expect((await run(w, ["status"])).code).toBe(1);
  }, 30_000);

  // (Stage 10.5r, SR5 O4) launchd has no cgroup: a bootout ends the job's group only, so what the server left outside it
  // (a recorded group) stayed until the next start — or for good after an uninstall
  test("(SR5 O4) stop and uninstall reap what the agent's server left (its home's recorded groups) once after the bootout; not while another piayn holds the home", async () => {
    const w = world();
    expect((await run(w, ["install", ...LIVE(w)])).code).toBe(0);
    const pgids = join(w.serverHome, "data", "run", "pgids");
    mkdirSync(pgids, { recursive: true });
    const left = () => {
      const p = Bun.spawn(["sleep", "60.41"], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
      writeFileSync(join(pgids, `t-${p.pid}`), `${p.pid} ${p.pid}\n`); // (src/reap.ts: the pid, its group; the mtime names it)
      return p;
    };
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const a = left();
    const stop = await run(w, ["stop"]);
    expect([stop.code, stop.err]).toEqual([0, ""]);
    expect(stop.out).toContain("stopped 1 process the agent's server left");
    await a.exited;
    expect(alive(a.pid)).toBe(false);
    expect((await run(w, ["start"])).code).toBe(0);
    const b = left();
    const un = await run(w, ["uninstall"]);
    expect([un.code, un.err, un.out.includes("stopped 1 process the agent's server left"), existsSync(w.plist)]).toEqual([0, "", true, false]);
    await b.exited;
    // another piayn holds the home after the bootout (here: this process; the pretend server locks another file): its
    // processes are its own — nothing is reaped
    w.ld.set("server-lock", join(w.dir, "elsewhere.lock"));
    expect((await run(w, ["install", ...LIVE(w)], { PIAYN_SERVICE_WAIT_MS: "300" })).code).toBe(1); // (loaded; not "up": the home's lock is not its)
    const again = acquireLock(join(w.serverHome, "data", "piayn.lock"));
    try {
      const c = left();
      const un2 = await run(w, ["uninstall"]);
      expect([un2.code, un2.out.includes("is in use by another piayn"), alive(c.pid)]).toEqual([0, true, true]);
      c.kill("SIGKILL");
    } finally { again.release(); }
  }, 30_000);

  test("print shows the plist; a check's label (PIAYN_SERVICE_LABEL) is its own plist and job", async () => {
    const w = world();
    const p = await run(w, ["print", "--port", "9"]);
    expect([p.code, p.out.split("\n")[2], existsSync(w.agents)]).toEqual([0, PLIST_HEADER, false]);
    const label = "local.piayn-test-q7";
    const r = await run(w, ["install", ...LIVE(w)], { PIAYN_SERVICE_LABEL: label });
    expect(r.code).toBe(0);
    expect(existsSync(join(w.agents, `${label}.plist`))).toBe(true);
    expect(steps(w, label)).toEqual(["print gui/501", `enable gui/501/${label}`, `bootstrap gui/501 ${join(w.agents, `${label}.plist`)}`]);
    expect((await run(w, ["uninstall"], { PIAYN_SERVICE_LABEL: label })).code).toBe(0);
  }, 20_000);

  test("no GUI domain (a Mac used over ssh only): exit 2, says so, nothing written", async () => {
    const w = world();
    w.ld.set("gui", undefined);
    const r = await run(w, ["install", ...LIVE(w)]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("launchd has no GUI domain gui/501 here");
    expect(r.err).toContain("Log in on the Mac's screen once");
    expect([existsSync(w.agents), existsSync(join(w.serverHome, "logs"))]).toEqual([false, false]);
  });

  test("the home held by another piayn: refused, nothing written (D362)", async () => {
    const w = world();
    const holder = Bun.spawn([BUN, "--no-env-file", join(ROOT, "tests", "fixtures", "hold-lock.ts"), join(w.serverHome, "data", "piayn.lock"), "20000"], { stdout: "pipe" });
    try {
      const reader = holder.stdout.getReader();
      await reader.read();
      const r = await run(w, ["install", ...LIVE(w)]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`is in use by another piayn (pid ${holder.pid})`);
      expect(existsSync(w.agents)).toBe(false);
      expect(steps(w)).toEqual([]);
    } finally { holder.kill("SIGKILL"); await holder.exited; }
  });

  test("a plist piayn did not write: not replaced or removed without --force", async () => {
    const w = world();
    mkdirSync(w.agents, { recursive: true });
    writeFileSync(w.plist, "<plist><dict/></plist>\n");
    const r = await run(w, ["install", ...LIVE(w)]);
    expect([r.code, r.err.split("\n")[0]]).toEqual([1, `piayn: ${w.plist} is there and differs (piayn did not write it); not replaced (--force replaces it):`]);
    const u = await run(w, ["uninstall"]);
    expect([u.code, u.err]).toEqual([1, `piayn: ${w.plist} (piayn did not write it): not removed (--force removes it)\n`]);
    expect(readFileSync(w.plist, "utf8")).toBe("<plist><dict/></plist>\n");
    expect((await run(w, ["uninstall", "--force"])).code).toBe(0);
    expect(existsSync(w.plist)).toBe(false);
  });

  test("a server that exits at once: install says launchd's state and the log's last lines, exit 1; the agent stays", async () => {
    const w = world();
    w.ld.set("start-exit", "3");
    mkdirSync(join(w.serverHome, "logs"), { recursive: true });
    writeFileSync(join(w.serverHome, "logs", "service.log"), "old line\npiayn: the home is in use\n");
    const r = await run(w, ["install", ...LIVE(w)]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("launchd says it is not running, last exit code 3");
    expect(r.out).toContain("launchd: not running, last exit code 3");
    expect(r.out).toContain("piayn: the home is in use\n");
    expect(existsSync(w.plist)).toBe(true);
  });

  // (Stage 10.8h) status says how the job last ended: an exit code, or the signal that ended it (launchd prints no exit
  // code then); a Mac's own print output, given whole by the fake (jobs/<label>.print)
  test("status: a job a signal ended says so (spawn scheduled, last ended by signal Terminated: 15), exit 3; a running one its pid", async () => {
    const w = world();
    const fixture = (name: string) => readFileSync(join(ROOT, "tests", "fixtures", name), "utf8");
    w.ld.set("jobs/local.piayn.path", w.plist);
    w.ld.set("jobs/local.piayn.print", fixture("launchctl-print-sigterm.txt"));
    const killed = await run(w, ["status"]);
    expect([killed.code, killed.out.split("\n").slice(0, 2)]).toEqual([3, ["gui/501/local.piayn: spawn scheduled, last ended by signal Terminated: 15, 1 run", "  plist: /Users/someone/work/lo/local.piayn-test-lo.plist"]]);
    w.ld.set("jobs/local.piayn.print", fixture("launchctl-print.txt"));
    const running = await run(w, ["status"]);
    expect([running.code, running.out.split("\n")[0]]).toEqual([0, "gui/501/local.piayn: running, pid 61693, last exit code (never exited), 1 run"]);
  });

  test("logs: the log's last -n lines; -f follows what is added (and a cut log from its start)", async () => {
    const w = world();
    expect((await run(w, ["logs"])).code).toBe(1); // (not installed)
    expect((await run(w, ["install", ...LIVE(w)])).code).toBe(0);
    const log = join(w.serverHome, "logs", "service.log");
    appendFileSync(log, "one\ntwo\nthree\n");
    expect(await run(w, ["logs", "-n", "2"])).toEqual({ code: 0, out: "two\nthree\n", err: "" });
    const stop = new AbortController();
    let out = "";
    const following = serviceCommand(["logs", "-f", "-n", "1"], { exec: BUN, repo: ROOT, cwd: w.home, platform: "darwin", uid: 501, env: { HOME: w.home, PIAYN_LAUNCH_AGENTS_DIR: w.agents, ...w.ld.env }, out: (t) => { out += t; }, err: () => {}, stop: stop.signal } as any);
    // (its first look, a launchctl print, comes before the tail: under load that is more than a moment)
    for (let i = 0; i < 200 && !out.includes("three"); i++) await Bun.sleep(25);
    appendFileSync(log, "four\n");
    for (let i = 0; i < 200 && !out.includes("four"); i++) await Bun.sleep(25);
    writeFileSync(log, "cut\n");
    for (let i = 0; i < 200 && !out.includes("cut"); i++) await Bun.sleep(25);
    stop.abort();
    expect(await following).toBe(0);
    expect(out).toBe("three\nfour\ncut\n");
  }, 20_000);

  test("install notes the projects macOS keeps from a launchd agent (TCC: Desktop, Documents, Downloads, iCloud Drive)", async () => {
    const w = world();
    writeFileSync(join(w.serverHome, "data", "projects.json"), JSON.stringify({ v: 1, projects: [{ path: join(w.home, "Documents", "a") }, { path: join(w.home, "code", "b") }, { path: join(w.home, "Library", "Mobile Documents", "c") }, { path: join(w.home, "Documents", "r"), host: "h1" }] }));
    const r = await run(w, ["install", ...LIVE(w)]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`these projects will not open (EPERM) — ${join(w.home, "Documents", "a")}, ${join(w.home, "Library", "Mobile Documents", "c")}.`);
  });

  test("Linux is unchanged: the platform linux goes to systemd (its fake absent: systemctl is not there)", async () => {
    const w = world();
    let err = "";
    const code = await serviceCommand(["status"], { exec: BUN, repo: ROOT, cwd: w.home, platform: "linux", env: { HOME: w.home, ...NO_SYSTEMCTL, ...w.ld.env }, out: () => {}, err: (t) => { err += t; } });
    expect([code, err.includes(`could not run ${NO_SYSTEMCTL.PIAYN_SYSTEMCTL}`), w.ld.verbs()]).toEqual([1, true, []]);
  });
});

describe("lint", () => {
  const files = (d: string, ext: RegExp): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`, ext) : ext.test(e.name) ? [`${d}/${e.name}`] : []));
  test("only tests/helpers/launchctl.ts and tests/helpers/server.ts (NO_LAUNCHCTL) give PIAYN_LAUNCHCTL a value (and this file, to launchctlProgram)", () => {
    const giving = new RegExp(`PIAYN_${"LAUNCHCTL"}\\s*[:=](?!=)|\\["PIAYN_${"LAUNCHCTL"}"\\]\\s*=(?!=)`);
    expect(files("tests", /\.(ts|tsx)$/).filter((f) => f !== "tests/service-launchd.test.ts" && giving.test(readFileSync(join(ROOT, f), "utf8"))).sort()).toEqual(["tests/helpers/launchctl.ts", "tests/helpers/server.ts"]);
  }, TREE_LINT_MS);
  test("in src/ and bin/ only src/service-ctl.ts names /bin/launchctl, and nothing spawns a launchctl", () => {
    const named = /["'`]\/bin\/launchctl["'`]/, spawned = /spawn(Sync)?\(\s*\[\s*["'`][^"'`]*launchctl/;
    const all = [...files("src", /\.(ts|mjs)$/), ...files("bin", /\.ts$/)];
    expect(all.filter((f) => named.test(readFileSync(join(ROOT, f), "utf8")))).toEqual(["src/service-ctl.ts"]);
    expect(all.filter((f) => spawned.test(readFileSync(join(ROOT, f), "utf8")))).toEqual([]);
    expect(SERVICE_ENV as readonly string[]).not.toContain("PIAYN_LAUNCHCTL");
  }, TREE_LINT_MS);
});

describe("(c2) the supervisor as the launchd agent's main process", () => {
  const PRINT = (pid: number) => `gui/501/local.piayn = {\n\tstate = running\n\tpid = ${pid}\n}\n`;
  const yes = { env: { XPC_SERVICE_NAME: "local.piayn" }, pid: 4242, ppid: 1, uid: 501, print: async () => PRINT(4242) };
  test("launchdService: all three or nothing — launchd's child, XPC_SERVICE_NAME a piayn label, print's pid this one", async () => {
    expect(await launchdService(yes)).toEqual({ label: "local.piayn", uid: 501 });
    expect(await launchdService({ ...yes, env: { XPC_SERVICE_NAME: "local.piayn-test-z9" } })).toEqual({ label: "local.piayn-test-z9", uid: 501 });
    for (const no of [{ ppid: 77 }, { env: {} }, { env: { XPC_SERVICE_NAME: "com.apple.Terminal" } }, { env: { XPC_SERVICE_NAME: "0" } }, { print: async () => PRINT(4243) }, { print: async () => undefined }, { print: async () => { throw new Error("x"); } }, { uid: -1 }]) {
      expect(await launchdService({ ...yes, ...no } as any)).toBeUndefined();
    }
    // (its own print, /bin/launchctl, only where there is none — Linux: it never says yes; a test never runs a Mac's real
    // launchctl, Stage 10.6d)
    if (!existsSync(LAUNCHCTL)) expect(await launchdService({ env: { XPC_SERVICE_NAME: "local.piayn" }, ppid: 1, uid: 501 })).toBeUndefined();
  });

  test("a server that crashed: what it left (a recorded group, a detached sleep, an MCP run's process; reapAll) is reaped before it starts again, and said so; not without the agent", async () => {
    const kid = join(tmp, "ld-kid.ts");
    writeFileSync(kid, `
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [run, count, seen, mcpNonce] = process.argv.slice(2);
const n = (existsSync(count) ? Number(readFileSync(count, "utf8")) : 0) + 1;
writeFileSync(count, String(n));
process.send?.({ type: "ready" });
if (n === 1) {
  const d = spawn("sleep", ["60.31"], { detached: true, stdio: "ignore" });
  d.unref();
  mkdirSync(join(run, "pgids"), { recursive: true });
  writeFileSync(join(run, "pgids", "t-" + d.pid), d.pid + " " + d.pid + "\\n"); // (src/reap.ts: the pid, its group; the mtime names it)
  // (and one with no pidfile, a command's marker only: PIAYN_RUN=<this run's nonce>)
  const m = spawn("sleep", ["60.32"], { detached: true, stdio: "ignore", env: { PATH: process.env.PATH, PIAYN_RUN: readFileSync(join(run, "lifeline", "nonces"), "utf8").trim() } });
  m.unref();
  // (Stage 10.5e c2) an MCP server's, by its run's marker only: PIAYN_MCP_RUN=<the nonce of a data/run/mcp/runs/<nonce>.json>
  const r = spawn("sleep", ["60.33"], { detached: true, stdio: "ignore", env: { PATH: process.env.PATH, PIAYN_MCP_RUN: mcpNonce } });
  r.unref();
  writeFileSync(seen + ".pid", d.pid + " " + m.pid + " " + r.pid);
  setTimeout(() => process.kill(process.pid, "SIGKILL"), 100);
} else {
  const alive = readFileSync(seen + ".pid", "utf8").split(" ").map((p) => { try { process.kill(Number(p), 0); return "alive"; } catch { return "gone"; } });
  writeFileSync(seen, alive.join(" "));
  setTimeout(() => process.exit(0), 50);
}
`);
    const go = async (name: string, inAgent: boolean) => {
      const run = join(tmp, `${name}-run`), count = join(tmp, `${name}-count`), seen = join(tmp, `${name}-seen`), lines: string[] = [];
      // (Stage 11.8s, FX8) this run's own nonces, as a server's are: the reap ends every process of this uid carrying
      // one, so a fixed one also ended the marked sleeps of this test running at the same time elsewhere (another
      // worktree, the merge lane) — "stopped 5 processes"
      const nonce = randomBytes(16).toString("hex"), mcpNonce = randomBytes(16).toString("hex");
      mkdirSync(join(run, "lifeline"), { recursive: true });
      writeFileSync(join(run, "lifeline", "nonces"), `${nonce}\n`);
      mkdirSync(join(run, "mcp", "runs"), { recursive: true });
      writeFileSync(join(run, "mcp", "runs", `${mcpNonce}.json`), "{}"); // (its name is read, never what it says)
      const sup = await launchdSupervision({ run, log: join(tmp, `${name}.log`), probe: { ...yes, pid: process.pid, print: async () => PRINT(process.pid), ...(inAgent ? {} : { ppid: 999 }) } });
      expect(!!sup).toBe(inAgent);
      const exit = await supervise({ cmd: [BUN, kid, run, count, seen, mcpNonce], base: 10, log: (l) => lines.push(l.replace(/pid \d+/, "pid N")), cgroup: sup });
      const r = { exit, seen: readFileSync(seen, "utf8"), lines };
      for (const p of readFileSync(`${seen}.pid`, "utf8").split(" ")) try { process.kill(Number(p), "SIGKILL"); } catch {}
      return r;
    };
    const r = await go("agent", true);
    expect([r.exit, r.seen]).toEqual([0, "gone gone gone"]);
    expect(r.lines).toEqual([
      "running as the launchd agent local.piayn: what a server leaves (its recorded process groups) is stopped before it starts again",
      "stopped 3 processes the server left (the launchd agent local.piayn: its recorded process groups, SIGKILL)",
      "the server stopped (SIGKILL); starting it again in 0.01 s",
      "server up again (pid N)",
      "the server stopped (code 0); exiting",
    ]);
    const out = await go("plain", false);
    expect([out.exit, out.seen]).toEqual([0, "alive alive alive"]);
  }, 20_000);

  test("reapLeft waits for the old server's lifeline (data/run/lifeline/pid) first, at most LIFELINE_WAIT_MS", async () => {
    const run = join(tmp, "life-run");
    mkdirSync(join(run, "lifeline"), { recursive: true });
    const life = Bun.spawn(["sleep", "0.4"]);
    writeFileSync(join(run, "lifeline", "pid"), `${life.pid} 1\n`);
    let at = 0;
    const t0 = Date.now();
    expect(await reapLeft(run, { reap: () => { at = Date.now() - t0; return { killed: [7, 8] }; } })).toEqual({ termed: 0, killed: 2, left: [] });
    expect(at).toBeGreaterThanOrEqual(300);
    const stuck = Bun.spawn(["sleep", "30"]);
    writeFileSync(join(run, "lifeline", "pid"), `${stuck.pid} 1\n`);
    const t1 = Date.now();
    await reapLeft(run, { waitMs: 200, reap: () => ({ killed: [] }) });
    expect(Date.now() - t1).toBeLessThan(1500);
    stuck.kill("SIGKILL");
    expect(LIFELINE_WAIT_MS).toBe(3000);
  });

  // (Stage 10.6d) the program is always given: without it the kickstart is a Mac's real /bin/launchctl's
  test("a restart from the app: kickstart -k of its own job, by the program given (/bin/launchctl unless a test's), never PIAYN_LAUNCHCTL's", async () => {
    const ld = fakeLaunchd(join(tmp, "kick"));
    made.push(ld);
    const given = fakeLaunchd(join(tmp, "kick-given"));
    made.push(given);
    const label = "local.piayn-test-k1";
    mkdirSync(join(tmp, "kick-agents"), { recursive: true });
    writeFileSync(join(tmp, "kick-agents", `${label}.plist`), plistText({ label, exec: BUN, repo: ROOT, serve: [], env: {}, log: join(tmp, "kick.log") }));
    ld.set(`jobs/${label}.path`, join(tmp, "kick-agents", `${label}.plist`));
    const probe = { ...yes, env: { XPC_SERVICE_NAME: label } };
    // PIAYN_LAUNCHCTL in the job's environment chooses nothing: a program that is not there says so, the one given runs
    const absent = join(tmp, "kick-none", "launchctl");
    const viaEnv = await launchdSupervision({ run: tmp, log: join(tmp, "kick.log"), env: { XPC_SERVICE_NAME: label, ...ld.env }, probe, program: absent });
    expect(await viaEnv!.restart()).toEqual({ ok: false, why: `launchctl is not at ${absent}` });
    // (no program: /bin/launchctl — looked at only where there is none, Linux)
    if (!existsSync(LAUNCHCTL)) {
      const plain = await launchdSupervision({ run: tmp, log: join(tmp, "kick.log"), env: { XPC_SERVICE_NAME: label, ...ld.env }, probe });
      expect(await plain!.restart()).toEqual({ ok: false, why: `launchctl is not at ${LAUNCHCTL}` });
    }
    given.set(`jobs/${label}.path`, join(tmp, "kick-agents", `${label}.plist`));
    const viaGiven = await launchdSupervision({ run: tmp, log: join(tmp, "kick.log"), env: { XPC_SERVICE_NAME: label, ...ld.env }, probe, program: given.env.PIAYN_LAUNCHCTL });
    expect(await viaGiven!.restart()).toEqual({ ok: true });
    expect([ld.verbs(), given.verbs()]).toEqual([[], [`kickstart -k gui/501/${label}`]]);
    const sup = await launchdSupervision({ run: tmp, log: join(tmp, "kick.log"), env: { XPC_SERVICE_NAME: label }, probe, program: ld.env.PIAYN_LAUNCHCTL });
    expect(await sup!.restart()).toEqual({ ok: true });
    expect(ld.verbs()).toEqual([`kickstart -k gui/501/${label}`]);
    expect(ld.job(label).runs).toBe(1);
  });

  test("service.log is cut when over 10 MiB: its last 1 MiB to service.log.1 (0600), the log emptied; the supervisor cuts at its start", async () => {
    expect([LOG_MAX, LOG_KEEP, ROTATE_MS]).toEqual([10 << 20, 1 << 20, 3_600_000]);
    const log = join(tmp, "rot.log");
    writeFileSync(log, "x".repeat(100));
    expect([rotateLog(log, 100, 10), readFileSync(log, "utf8").length, existsSync(`${log}.1`)]).toEqual([false, 100, false]);
    writeFileSync(log, `${"a".repeat(95)}tail-`);
    appendFileSync(log, "1");
    expect(rotateLog(log, 100, 6)).toBe(true);
    expect([readFileSync(log, "utf8"), readFileSync(`${log}.1`, "utf8"), statSync(`${log}.1`).mode & 0o777]).toEqual(["", "tail-1", 0o600]);
    expect(rotateLog(join(tmp, "none.log"))).toBe(false);
    // (Stage 10.5r, SR5 S4) a link put in the log's place: never followed — the file it points at is neither cut nor
    // re-moded; the link goes and a new log is made (0600); a log launchd made with its umask is made 0600 again
    const victim = join(tmp, "victim.txt");
    writeFileSync(victim, `${"v".repeat(200)}\n`, { mode: 0o644 });
    rmSync(log, { force: true });
    symlinkSync(victim, log);
    expect(rotateLog(log, 100, 6)).toBe(false);
    expect([readFileSync(victim, "utf8").length, statSync(victim).mode & 0o777, lstatSync(log).isSymbolicLink(), lstatSync(log).isFile(), statSync(log).mode & 0o777, readFileSync(log, "utf8")]).toEqual([201, 0o644, false, true, 0o600, ""]);
    chmodSync(log, 0o644);
    expect([rotateLog(log, 100, 6), statSync(log).mode & 0o777]).toEqual([false, 0o600]);
    rmSync(log);
    symlinkSync(victim, log);
    closeSync(openOwnLog(log)); // (install's open of the log)
    expect([readFileSync(victim, "utf8").length, statSync(victim).mode & 0o777, lstatSync(log).isFile(), statSync(log).mode & 0o777]).toEqual([201, 0o644, true, 0o600]);
    let turns = 0;
    const kid = join(tmp, "rot-kid.ts");
    writeFileSync(kid, "process.send?.({ type: \"ready\" }); setTimeout(() => process.exit(0), 20);\n");
    expect(await supervise({ cmd: [BUN, kid], base: 10, log: () => {}, rotate: () => { turns++; } })).toBe(0);
    expect(turns).toBe(1);
  });
});
