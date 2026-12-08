// The supervisor's net under systemd (Stage 6.4o, D350): src/service-cgroup.ts serviceCgroup (only as the main process
// of a piayn service: never in a tmux server's or a login session's scope, where the user's shells are) and reapCgroup
// on a fake cgroup folder (the processes are this test's own; each pid's cgroup comes from a map, so a pid listed but
// in another cgroup — one that came round again — and this process are left alone); supervise() stopping what a server
// left before it starts it again and (Stage 6.5l) before it exits on a stop, only when it was given the service's cgroup; a supervisor started here with
// INVOCATION_ID set does not take itself for one; (Stage 6.7e, D363) there a restart asked for is the whole unit's (an
// injected stand-in for systemctl's: no systemd). No real cgroup is written or read for its members, no systemd. Run:
//   bun test tests/service-cgroup.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cgroupMembers, cgroupPath, reapCgroup, type ServiceCgroup, serviceCgroup } from "../src/service-cgroup.ts";
import { supervise } from "../src/supervise.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { spawnServe } from "./helpers/server.ts";

cleanEnv();

// Linux only: a systemd service's cgroup (/proc/self/cgroup, cgroup.procs, /proc/<pid>/stat for a zombie) — macOS's
// service is a launchd agent without one (D350; its reap: tests/service-launchd.test.ts)
const LINUX_ONLY = process.platform === "linux";
if (!LINUX_ONLY) console.warn(`tests/service-cgroup.test.ts: the cgroup reap tests skipped on ${process.platform} (Linux only: systemd's cgroup and /proc)`);

const BUN = process.execPath;
const tmp = tmpHome("piayn-svcg-");
const ID = "0123456789abcdef0123456789abcdef";
const USER_SVC = "/user.slice/user-1000.slice/user@1000.service";
/** What systemd gives the process it starts for a unit (SYSTEMD_EXEC_PID: that process's own pid). */
const SYSTEMD = (pid = 4242) => ({ INVOCATION_ID: ID, SYSTEMD_EXEC_PID: String(pid) });
const alive = (pid: number) => { try { process.kill(pid, 0); return !/^\S+ \([^)]*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
/** Whether pid is still one of this file's marker sleeps (its command line has TAG: never another process's pid). */
const ours = (pid: number) => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(`.${TAG}`); } catch { return false; } };
/** pids this file started that may still run: killed at the end while they are still this file's. */
const started = new Set<number>();
afterAll(() => { for (const pid of started) if (ours(pid)) try { process.kill(pid, "SIGKILL"); } catch {} });
/** A pid no process can have (above Linux's largest pid_max, 2^22): one that is gone. */
const GONE = 2 ** 22 + 1;

/** A fake cgroup mount: <root><path>/cgroup.procs with `pids`. */
function fakeCgroup(name: string, path: string, pids: number[]): ServiceCgroup {
  const root = join(tmp, name);
  const dir = join(root, path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cgroup.procs"), pids.map((p) => `${p}\n`).join(""));
  return { unit: path.split("/").at(-1)!, path, dir };
}

describe("serviceCgroup: only as the main process of a piayn service", () => {
  const root = join(tmp, "probe");
  const probe = (path: string, o: { env?: Record<string, string>; parent?: string; line?: string } = {}) => {
    mkdirSync(join(root, path), { recursive: true });
    writeFileSync(join(root, path, "cgroup.procs"), "");
    return serviceCgroup({ env: o.env ?? SYSTEMD(), pid: 4242, selfCgroup: o.line ?? `0::${path}\n`, parentComm: o.parent ?? "systemd\n", root });
  };

  test("piayn.service (the user's or the system's) and piayn-<name>.service, started by systemd", () => {
    expect(probe(`${USER_SVC}/app.slice/piayn.service`)).toEqual({ unit: "piayn.service", path: `${USER_SVC}/app.slice/piayn.service`, dir: join(root, USER_SVC, "app.slice/piayn.service") });
    expect(probe(`${USER_SVC}/app.slice/piayn-test-17.service`)?.unit).toBe("piayn-test-17.service");
    expect(probe("/system.slice/piayn.service")?.unit).toBe("piayn.service");
  });

  test("never in a tmux server's or a login session's scope, another service, another parent or without systemd's id", () => {
    for (const path of [
      `${USER_SVC}/tmux-spawn-e646d539-cc70-4cdf-880b-982bca9d7800.scope`, // tmux 3.3+: its server's own scope (this host)
      "/user.slice/user-1000.slice/session-3.scope", // a login session (ssh, the console)
      `${USER_SVC}/app.slice/app-gnome-org.gnome.Terminal-1234.scope`,
      `${USER_SVC}/app.slice/tmux.service`, // a tmux server run as a service: the user's shells in its cgroup
      `${USER_SVC}/app.slice/piayn.scope`, `${USER_SVC}/init.scope`, `${USER_SVC}/app.slice`, "/user.slice",
      `${USER_SVC}/app.slice/piayn.service/sub`, `${USER_SVC}/app.slice/xpiayn.service`, `${USER_SVC}/app.slice/piayn@x.service`,
    ]) expect([path, probe(path)]).toEqual([path, undefined]);
    const svc = `${USER_SVC}/app.slice/piayn.service`;
    for (const id of ["", "x", ID.toUpperCase(), `${ID}0`]) expect([id, probe(svc, { env: { ...SYSTEMD(), INVOCATION_ID: id } })]).toEqual([id, undefined]);
    // systemd's variables inherited, not given: a daemon a shell inside the unit started (setsid nohup ... serve
    // --supervise), handed to the service manager when that shell ended (systemd --user is a subreaper): its parent is
    // "systemd" too, its pid is not SYSTEMD_EXEC_PID; or a systemd too old to set it (before 248)
    for (const env of [SYSTEMD(4243), { INVOCATION_ID: ID }, { INVOCATION_ID: ID, SYSTEMD_EXEC_PID: "" }, { INVOCATION_ID: ID, SYSTEMD_EXEC_PID: "04242" }]) expect([env, probe(svc, { env })]).toEqual([env, undefined]);
    for (const parent of ["bash\n", "tmux: server\n", "bun\n", "zsh\n", "systemd-run\n", ""]) expect([parent, probe(svc, { parent })]).toEqual([parent, undefined]);
    for (const line of ["", "1:name=systemd:/user.slice/piayn.service\n", "0::/\n", `0::${USER_SVC}/../piayn.service\n`, `0::relative/piayn.service\n`]) expect([line, probe(svc, { line })]).toEqual([line, undefined]);
    expect(serviceCgroup({ env: SYSTEMD(), pid: 4242, selfCgroup: `0::${USER_SVC}/app.slice/piayn.service\n`, parentComm: "systemd", root: join(tmp, "no-mount") })).toBeUndefined();
  });

  test.skipIf(!LINUX_ONLY)("this test process (started by bun test, in a tmux server's or a login session's scope): never, even with systemd's variables", () => {
    const own = cgroupPath(readFileSync("/proc/self/cgroup", "utf8"));
    expect(own).toBeDefined(); // cgroup v2, as on the hosts piayn runs on
    expect(serviceCgroup({ env: SYSTEMD(process.pid) })).toBeUndefined();
    expect(serviceCgroup({ env: { ...process.env, ...SYSTEMD(process.pid) } })).toBeUndefined();
    // the parent check alone keeps it out here; the unit name keeps it out of a scope even with a parent that is systemd
    if (!/^piayn(-[\w.-]+)?\.service$/.test(own!.split("/").at(-1)!)) expect(serviceCgroup({ env: SYSTEMD(process.pid), parentComm: "systemd" })).toBeUndefined();
  });
});

describe.skipIf(!LINUX_ONLY)("reapCgroup on a fake cgroup folder", () => {
  test("SIGTERM, then SIGKILL for one that ignores it, the cgroups below too; this process, its parent, a pid in another cgroup and one gone are left alone", async () => {
    const path = `${USER_SVC}/app.slice/piayn.service`;
    const term = Bun.spawn(["sleep", `61.${TAG}`]);
    const stubborn = Bun.spawn(["sh", "-c", `trap '' TERM; exec sleep 62.${TAG}`]);
    const below = Bun.spawn(["sleep", `63.${TAG}`]);
    const other = Bun.spawn(["sleep", `64.${TAG}`]); // listed, but its own cgroup is another one (the pid came round again)
    for (const p of [term, stubborn, below, other]) started.add(p.pid);
    await poll("the shell's exec", () => readFileSync(`/proc/${stubborn.pid}/comm`, "utf8").trim() === "sleep", { ms: 5000, every: 10 });
    const c = fakeCgroup("reap", path, [process.pid, process.ppid, term.pid, stubborn.pid, other.pid, GONE]);
    mkdirSync(join(c.dir, "sub"));
    writeFileSync(join(c.dir, "sub", "cgroup.procs"), `${below.pid}\n`);
    // the fake kernel: a child of this test is in the cgroup until bun has waited for it (then its pid may be another's)
    const mine = new Map([[term.pid, term], [stubborn.pid, stubborn], [below.pid, below]]);
    const where = new Map<number, string>([[process.pid, path], [process.ppid, path], [term.pid, path], [stubborn.pid, path], [GONE, path], [below.pid, `${path}/sub`], [other.pid, `${USER_SVC}/app.slice/other.service`]]);
    const o = { cgroupOf: (pid: number) => { const h = mine.get(pid); return h && (h.exitCode !== null || h.signalCode) ? undefined : where.get(pid); }, termMs: 400 };
    expect(cgroupMembers(c, o).sort()).toEqual([term.pid, stubborn.pid, below.pid].sort());
    const t0 = Date.now();
    const r = await reapCgroup(c, o);
    expect(r).toEqual({ termed: 3, killed: 1, left: [] });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400); // (the stubborn one had its time)
    await Promise.all([term.exited, stubborn.exited, below.exited]);
    expect([term.signalCode, stubborn.signalCode, below.signalCode]).toEqual(["SIGTERM", "SIGKILL", "SIGTERM"]);
    expect([alive(other.pid), alive(process.pid)]).toEqual([true, true]);
    other.kill("SIGKILL");
    // nothing left: at once, nothing sent
    expect(await reapCgroup(fakeCgroup("empty", path, [process.pid]), o)).toEqual({ termed: 0, killed: 0, left: [] });
  }, 20_000);
});

describe.skipIf(!LINUX_ONLY)("supervise() with the service's cgroup", () => {
  // run 1 starts a daemon of its own session (setsid: not the server's group, as `setsid nohup` from a tool), lists it in
  // the fake cgroup (the kernel would), says ready and exits 75; run 2 writes whether the daemon is still there, exits 0
  const child = join(tmp, "child.ts");
  writeFileSync(child, `
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const [count, procs, seen, tag] = process.argv.slice(2);
const n = (existsSync(count) ? Number(readFileSync(count, "utf8")) : 0) + 1;
writeFileSync(count, String(n));
process.send?.({ type: "ready" });
if (n === 1) {
  const d = spawn("sleep", ["65." + tag], { detached: true, stdio: "ignore" });
  d.unref();
  appendFileSync(procs, d.pid + "\\n");
  writeFileSync(seen + ".pid", String(d.pid));
  setTimeout(() => process.exit(75), 100);
} else {
  const pid = Number(readFileSync(seen + ".pid", "utf8"));
  let alive = true;
  try { process.kill(pid, 0); alive = !/^\\S+ \\([^)]*\\) Z/.test(readFileSync("/proc/" + pid + "/stat", "utf8")); } catch { alive = false; }
  writeFileSync(seen, alive ? "alive" : "gone");
  setTimeout(() => process.exit(0), 50);
}
`);
  const run = async (name: string, inService: boolean) => {
    const path = `${USER_SVC}/app.slice/piayn.service`;
    const c = fakeCgroup(name, path, [process.pid]);
    const count = join(tmp, `${name}-count`), seen = join(tmp, `${name}-seen`), lines: string[] = [];
    // the fake kernel: what the cgroup lists is in it while it is still this file's daemon (its pid never another's)
    const cgroupOf = (pid: number) => (readFileSync(join(c.dir, "cgroup.procs"), "utf8").split("\n").includes(String(pid)) && ours(pid) ? path : undefined);
    const exit = await supervise({
      cmd: [BUN, child, count, join(c.dir, "cgroup.procs"), seen, TAG], base: 10, log: (l) => lines.push(l.replace(/pid \d+/, "pid N")),
      cgroup: inService ? { unit: c.unit, reap: () => reapCgroup(c, { cgroupOf, termMs: 1000 }) } : undefined,
    });
    const daemon = Number(readFileSync(`${seen}.pid`, "utf8"));
    started.add(daemon);
    return { exit, runs: readFileSync(count, "utf8"), seen: readFileSync(seen, "utf8"), daemon, lines };
  };

  test("in the service: the daemon the server left is stopped before the server starts again, and said so", async () => {
    const r = await run("in", true);
    expect([r.exit, r.runs, r.seen, alive(r.daemon)]).toEqual([0, "2", "gone", false]);
    expect(r.lines).toEqual([
      "running as the systemd service piayn.service: what a server leaves in its cgroup is stopped before it starts again",
      "stopped 1 process the server left in piayn.service's cgroup",
      "restarting the server",
      "server up again (pid N)",
      "the server stopped (code 0); exiting",
    ]);
  }, 20_000);

  test("(Stage 6.5l, D354) in the service, a stop (KillMode=mixed: the SIGTERM is the supervisor's only): the server stops, then what it left is stopped before the supervisor exits", async () => {
    // the child: a daemon of its own session in the fake cgroup, ready, then the unit's stop (SIGTERM to the supervisor,
    // this test's process); it ends by the SIGTERM the supervisor passes on
    const stopper = join(tmp, "stopper.ts");
    writeFileSync(stopper, `
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
const [procs, seen, tag] = process.argv.slice(2);
const d = spawn("sleep", ["66." + tag], { detached: true, stdio: "ignore" });
d.unref();
appendFileSync(procs, d.pid + "\\n");
writeFileSync(seen + ".pid", String(d.pid));
process.send?.({ type: "ready" });
setTimeout(() => process.kill(process.ppid, "SIGTERM"), 100);
setInterval(() => {}, 1000);
`);
    const path = `${USER_SVC}/app.slice/piayn.service`;
    const c = fakeCgroup("stop", path, [process.pid]);
    const seen = join(tmp, "stop-seen"), lines: string[] = [];
    const cgroupOf = (pid: number) => (readFileSync(join(c.dir, "cgroup.procs"), "utf8").split("\n").includes(String(pid)) && ours(pid) ? path : undefined);
    const exit = await supervise({
      cmd: [BUN, stopper, join(c.dir, "cgroup.procs"), seen, TAG], base: 10, log: (l) => lines.push(l),
      cgroup: { unit: c.unit, reap: () => reapCgroup(c, { cgroupOf, termMs: 1000 }) },
    });
    const daemon = Number(readFileSync(`${seen}.pid`, "utf8"));
    started.add(daemon);
    expect([exit, alive(daemon)]).toEqual([0, false]);
    expect(lines).toEqual([
      "running as the systemd service piayn.service: what a server leaves in its cgroup is stopped before it starts again",
      "SIGTERM: stopping the server",
      "stopped 1 process the server left in piayn.service's cgroup",
    ]);
  }, 20_000);

  test("without it (a tmux window, a login shell): the daemon is left as before, nothing said", async () => {
    const r = await run("out", false);
    expect([r.exit, r.runs, r.seen, alive(r.daemon)]).toEqual([0, "2", "alive", true]);
    expect(r.lines).toEqual(["restarting the server", "server up again (pid N)", "the server stopped (code 0); exiting"]);
    if (ours(r.daemon)) process.kill(r.daemon, "SIGKILL");
  }, 20_000);
});

describe("(Stage 6.7e, D363) a restart asked for in the service: the whole unit's, by systemd", () => {
  // the child: says ready, writes what it was told (PIAYN_SUPERVISED_UNIT) for its run, run 1 exits 75 (a restart),
  // run 2 exits 0
  const kid = join(tmp, "unit-kid.ts");
  writeFileSync(kid, `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const [count, told] = process.argv.slice(2);
const n = (existsSync(count) ? Number(readFileSync(count, "utf8")) : 0) + 1;
writeFileSync(count, String(n));
appendFileSync(told, (process.env.PIAYN_SUPERVISED_UNIT || "-") + "\\n");
process.send?.({ type: "ready" });
setTimeout(() => process.exit(n === 1 ? 75 : 0), 50);
`);
  const none = async () => ({ termed: 0, killed: 0, left: [] as number[] });
  const go = async (name: string, restart: (() => Promise<{ ok: true } | { ok: false; why: string }>) | undefined, o: { fullRestartMs?: number; env?: Record<string, string> } = {}) => {
    const count = join(tmp, `${name}-count`), told = join(tmp, `${name}-told`), lines: string[] = [];
    const exit = await supervise({ cmd: [BUN, kid, count, told], base: 10, log: (l) => lines.push(l), env: o.env, fullRestartMs: o.fullRestartMs, cgroup: { unit: "piayn.service", reap: none, ...(restart ? { restart } : {}) } });
    return { exit, runs: readFileSync(count, "utf8"), told: readFileSync(told, "utf8"), lines };
  };

  test("systemd takes it: its stop's SIGTERM ends the supervisor; the server is not started again here; the child was told", async () => {
    let asked = 0;
    // (systemd's restart job: the stop's SIGTERM to the main process, this test's process running supervise())
    const r = await go("taken", async () => { asked++; setTimeout(() => process.kill(process.pid, "SIGTERM"), 50); return { ok: true }; });
    expect([r.exit, r.runs, r.told, asked]).toEqual([0, "1", "piayn.service\n", 1]);
    expect(r.lines).toEqual([
      "running as the systemd service piayn.service: what a server leaves in its cgroup is stopped before it starts again",
      "asking systemd to restart piayn.service, this supervisor too",
    ]);
  }, 20_000);

  test("systemd does not take it, or has not stopped the supervisor in time: the server is started again here, as before", async () => {
    const refused = await go("refused", async () => ({ ok: false, why: "systemctl exit 1: Failed to connect to bus" }));
    expect([refused.exit, refused.runs]).toEqual([0, "2"]);
    expect(refused.lines.slice(1, 4)).toEqual(["asking systemd to restart piayn.service, this supervisor too", "systemd did not take the restart (systemctl exit 1: Failed to connect to bus): starting the server again here", "restarting the server"]);
    const thrown = await go("thrown", async () => { throw new Error("no systemctl"); });
    expect([thrown.runs, thrown.lines[2]]).toEqual(["2", "systemd did not take the restart (no systemctl): starting the server again here"]);
    const late = await go("late", async () => ({ ok: true }), { fullRestartMs: 200 });
    expect([late.exit, late.runs]).toEqual([0, "2"]);
    expect(late.lines.slice(1, 3)).toEqual(["asking systemd to restart piayn.service, this supervisor too", "systemd has not restarted piayn.service within 0.2 s: starting the server again here"]);
  }, 20_000);

  test("without a restart to ask for (a tmux window, a login shell, the service's cgroup only): as before, and the child is never told, whatever its environment says", async () => {
    const r = await go("plain", undefined, { env: { ...process.env, PIAYN_SUPERVISED_UNIT: "piayn.service" } as Record<string, string> });
    expect([r.exit, r.runs, r.told]).toEqual([0, "2", "-\n-\n"]);
    expect(r.lines.slice(1).map((l) => l.replace(/pid \d+/, "pid N"))).toEqual(["restarting the server", "server up again (pid N)", "the server stopped (code 0); exiting"]);
  }, 20_000);

  test("a real server under a supervisor whose restart is the unit's: /api/me says service, and POST /api/restart asks systemd (here: a stand-in) instead of starting the server again", async () => {
    // spawnServe's program is a stand-in supervisor: supervise() with the service's restart, which records the ask and
    // then does what systemd's restart job does first (the stop's SIGTERM to the main process)
    const asked = join(tmp, "real-asked"), standIn = join(tmp, "stand-in.ts"), bin = join(tmp, "stand-in");
    writeFileSync(standIn, `
import { writeFileSync } from "node:fs";
import { supervise } from ${JSON.stringify(join(import.meta.dir, "..", "src", "supervise.ts"))};
const restart = async () => { writeFileSync(${JSON.stringify(asked)}, "asked"); setTimeout(() => process.kill(process.pid, "SIGTERM"), 100); return { ok: true as const }; };
process.exit(await supervise({ cmd: [process.execPath, ...process.argv.slice(2)], cgroup: { unit: "piayn-test-standin.service", reap: async () => ({ termed: 0, killed: 0, left: [] }), restart } }));
`);
    writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(BUN)} ${JSON.stringify(standIn)} "$@"\n`, { mode: 0o755 });
    const s = await spawnServe({ home: join(tmp, "real-home"), bin });
    try {
      await poll("the server", () => s.out().includes("piayn listening"), { ms: 30_000, every: 50 });
      const me = await (await fetch(`${s.base}/api/me`)).json() as any;
      expect([me.supervised, me.service]).toEqual([true, true]);
      const r = await fetch(`${s.base}/api/restart`, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: "{}" });
      expect(r.status).toBe(200);
      expect(await s.p.exited).toBe(0);
      expect(readFileSync(asked, "utf8")).toBe("asked");
      expect(s.out()).toContain("restart requested from the web UI (systemd restarts the whole service)");
      expect(s.out()).toContain("asking systemd to restart piayn-test-standin.service, this supervisor too");
      expect(s.out().split("piayn listening").length).toBe(2); // (one start: none here after it)
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 60_000);
});

describe("serve --supervise outside a service", () => {
  test("systemd's variables in its environment (inherited from a shell inside some unit) do not make it take its cgroup for a service's", async () => {
    const s = await spawnServe({ home: join(tmp, "home-inv"), args: ["--supervise"], env: { HOME: join(tmp, "fake-home"), ...SYSTEMD(process.pid) } });
    try {
      await poll("the server", () => s.out().includes("piayn listening"), { ms: 30_000, every: 50 });
      expect(s.out()).not.toContain("systemd service");
      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 60_000);
});
