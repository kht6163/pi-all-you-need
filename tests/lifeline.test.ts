// The lifeline and the reap on ps (Stage 10.5b, D512·D513; the wave 10.5 design, plan A §2's pinned tests 1-7): what
// Linux loses and keeps once the commands' shell runs without setsid, /proc or setpriv (the same code as on macOS).
//  1. a server killed outright: within 1 s nothing of its commands is left — one in its group, one that left it
//     (coreutils timeout), one that left its session (setsid), a background task (the old code's parent-death signal
//     ended the leaders only);
//  2. the server and its lifeline killed together: the next start reaps them ("startup: reaped N" — Stage 10.6ai: in every
//     try of that start, a try whose listen failed after its reap included — Stage 10.6bd: however many tries it took);
//  3. a lifeline killed alone: the server says so and starts another, and 1 still holds;
//  4. a ps that cannot be used: no pidfile (nor .seen) is removed, the reaper says why;
//  5. who a pidfile names: a process whose start lies outside the pidfile's write is not killed, one inside is; this
//     process, its ancestors and their group never;
//  6. the shell leads its group: the bash tool, !cmd, run() and spawnLong() ($$ is its group's id), the runner's
//     spawns are detached;
//  7. a killed run ends what left its group below it (timeout 600 sleep);
//  8. (Stage 10.7b) a lifeline whose reap could not read ps (it did not finish) reads it again, over what was there at
//     the death only.
// (Stage 10.6d) The same shapes on Linux and macOS (no timeout or setsid command there): tests/fixtures/own-group (a
// process that leaves its group for one of its own and runs the command as its child there, as coreutils timeout) and
// tests/fixtures/own-session (setsid(1): a session of its own, the same pid).
// Run:
//   bun test tests/lifeline.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { lookBelow, writeSeen } from "../src/lifeline.ts";
import { ProjectRunners, run, spawnLong, type ProjectRunner } from "../src/project-runner.ts";
import type { ProcTable, TreeOs } from "../src/platform/proc.ts";
import { dirPidfiles, reapAll, SEEN } from "../src/reap.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { callSites, propOf, shape } from "./helpers/ts-calls.ts";
import { client, sh, tool } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-lifeline-");
const CODE_OFF = ["--code-mode", "off"];
const OWN_GROUP = join(ROOT, "tests", "fixtures", "own-group"), OWN_SESSION = join(ROOT, "tests", "fixtures", "own-session");
/** own-group's command line as ps shows it (a #! script: its interpreter, the script, the arguments). */
const ownGroupLine = (cmd: string) => `/usr/bin/perl ${OWN_GROUP} ${cmd}`;

/** The live processes whose command line is exactly `want` (ps; a zombie's is [name] <defunct>). */
function pidsOf(want: string): number[] {
  const r = spawnSync("/bin/ps", ["-A", "-ww", "-o", "pid=,args="], { encoding: "utf8" });
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s(.*)$/.exec(l)).filter((m) => m && m[2] === want).map((m) => Number(m![1]));
}
/**
 * Which of `want` (exact command lines) still run: one ps for all of them. (A ps per name made each look of 1 four ps —
 * under load more of the 1 s than the lifeline's reap, and the timeout's "last" a later ps than the look it judged.)
 */
function left(want: readonly string[]): string[] {
  const r = spawnSync("/bin/ps", ["-A", "-ww", "-o", "args="], { encoding: "utf8" });
  const live = new Set(r.stdout.split("\n").map((l) => l.trim()));
  return want.filter((m) => live.has(m));
}
const marks: string[] = [];
const sleeper = (n: number) => { const m = `sleep ${n}.${TAG}`; marks.push(m); return m; };
afterAll(() => { for (const m of marks) for (const pid of pidsOf(m)) try { process.kill(pid, "SIGKILL"); } catch {} });

/** A stub server (code mode off: the background tool) with a session in its test project. */
async function stubServer(home: string) {
  const srv = await startServer({ home, seedProject: true, args: CODE_OFF });
  const c = client(srv.base);
  const s = await c.post("/api/sessions", { projectId: TEST_PROJECT });
  expect(s.status).toBe(201);
  return { srv, c, sid: String(s.j.id) };
}
const lifelinePid = (home: string) => Number(readFileSync(join(realpathSync(home), "data", "run", "lifeline", "pid"), "utf8").trim().split(/\s+/)[0]);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Starts the four kinds of 1 (sleep 60<n>1..4) and answers their command lines once all run. */
async function leaveFour(c: ReturnType<typeof client>, sid: string, n: number): Promise<string[]> {
  const [inGroup, leftGroup, leftSession, bg] = [1, 2, 3, 4].map((k) => sleeper(6000 + n * 10 + k));
  const t = await sh(c, sid, `${inGroup} > /dev/null 2>&1 & '${OWN_GROUP}' ${leftGroup} > /dev/null 2>&1 & '${OWN_SESSION}' ${leftSession} > /dev/null 2>&1 & echo started`);
  expect([t.status, String(t.output)]).toEqual(["done", expect.stringContaining("started")]);
  const b = await tool(c, sid, "background", { action: "start", command: bg });
  expect(String(b.output)).toMatch(/Started bg/);
  const all = [inGroup!, leftGroup!, leftSession!, bg!];
  await poll("the four running", () => all.every((m) => pidsOf(m).length === 1), { ms: 10_000 });
  return all;
}

describe("a server that dies (1, 3: its lifeline)", () => {
  const home = join(tmp, "one", "home");
  let srv: Srv | undefined;
  afterAll(async () => { await srv?.stop().catch(() => {}); });

  test("3: its lifeline killed alone is started again (a log line); 1: the server SIGKILLed, within 1 s nothing of its commands is left", async () => {
    const s = await stubServer(home);
    srv = s.srv;
    const first = lifelinePid(home);
    expect(alive(first)).toBe(true);
    process.kill(first, "SIGKILL");
    await poll("another lifeline", () => { const p = lifelinePid(home); return p !== first && alive(p) ? p : undefined; }, { ms: 5000 });
    await waitLog(srv, `lifeline ${first} ended`);
    const all = await leaveFour(s.c, s.sid, 1);
    const pid = new Map(all.map((m) => [m, pidsOf(m)[0]!]));
    process.kill(srv.pid, "SIGKILL");
    const at = Date.now();
    let rest: string[] = all, psAt = 0;
    // (Stage 10.5u) a signal 0 a look, ps only when one still answers (a killed orphan is a zombie until its new parent
    // reaps it) and at most every 200 ms: a ps every 20 ms took the one core of a loaded run from the lifeline's reap
    const gone = () => {
      const up = all.filter((m) => alive(pid.get(m)!));
      if (up.length && Date.now() - psAt >= 200) { psAt = Date.now(); rest = left(up); } else rest = up;
      return rest.length === 0;
    };
    await poll("nothing left", gone, { ms: 1000, every: 20, last: () => rest });
    expect(Date.now() - at).toBeLessThan(1500);
    srv = undefined;
  }, 60_000);
});

describe("a server and its lifeline killed together (2)", () => {
  const servers: Srv[] = [];
  afterAll(async () => { for (const srv of servers) await srv.stop().catch(() => {}); });

  /**
   * A server and its lifeline killed, the next start on the same home; the first `steals` tries that get past their reap
   * lose their port (see below). Answers what the start's tries reaped together.
   */
  async function killedThenStarted(name: string, n: number, steals: number) {
    const home = join(tmp, name, "home");
    const s = await stubServer(home);
    const all = await leaveFour(s.c, s.sid, n);
    process.kill(lifelinePid(home), "SIGKILL");
    process.kill(s.srv.pid, "SIGKILL");
    // (Stage 10.5p) the test helper's own reap once a server exited takes what its pidfiles name (and their .seen): it
    // runs when this process sees the exit — stop() waits for that (no signal: it has exited). A fixed 300 ms sleep let it
    // run late, under load after the look below, and the next start then had nothing to reap (n 0).
    await s.srv.stop();
    // the one that left its session carries the marker only — unless the lifeline's look had put it in a .seen already
    // (a look a second): then the helper's reap took it
    const markerOnly = pidsOf(all[2]!).length === 1;
    // (Stage 10.6ai) the next start's first try loses its port after its reap: another process takes the port between the
    // server's own check (src/bind.ts checkPort, before the reap) and its listen, as a parallel run's server picking the
    // same free port did (Linux CI run 48017966266: "reaped 0" — startServer's exit 4 and a new port; the reap was in the
    // first try's output). In order, by signals: that try's lifeline names it (data/run/lifeline/pid, after the reap), it
    // is stopped, its port (the latest pick) taken, it goes on and its listen fails.
    // (Stage 10.6bd) Not the only loss: another try's free port can be taken the same way by a parallel run (Linux CI run
    // 48070337683: [3, 2] — the second try's too), and a try can lose it before its reap (checkPort). So the port taken
    // is the stopped try's own (the first pick's was another try's once the first try had lost its own), and the tries
    // are counted, not pinned: every try but the last exited 4, the stopped ones after their reap.
    const ports: number[] = [], stopped: number[] = [], at: number[] = [], busy: ReturnType<typeof Bun.listen>[] = [];
    const old = s.srv.pid;
    const taking = poll(`the next start's tries past their reap (${steals})`, () => {
      let p = 0;
      try { p = Number(readFileSync(join(realpathSync(home), "data", "run", "lifeline", "pid"), "utf8").trim().split(/\s+/)[1]); } catch {}
      if (ports.length && p > 1 && p !== old && !stopped.includes(p) && alive(p)) {
        process.kill(p, "SIGSTOP");
        try { busy.push(Bun.listen({ hostname: "127.0.0.1", port: ports.at(-1)!, socket: { data() {} } })); } finally { process.kill(p, "SIGCONT"); }
        stopped.push(p);
        at.push(ports.length - 1);
      }
      return stopped.length === steals ? true : undefined;
    }, { ms: 30_000, every: 5, last: () => ({ ports, stopped }) });
    taking.catch(() => {}); // (awaited below; a start that failed must not leave it unhandled)
    let srv: Srv;
    try {
      srv = await startServer({ home, args: CODE_OFF, pickPort: (free) => { ports.push(free()); return ports.at(-1)!; } });
      servers.push(srv);
      await taking;
    } finally { for (const b of busy) b.stop(true); }
    const picks = ports.length, before = srv.before ?? [];
    expect([picks >= steals + 1, before.length, at.every((k) => k < picks - 1)]).toEqual([true, picks - 1, true]);
    // each stopped try failed after its reap: its output has the reap's line
    for (const k of at) expect(before[k]).toMatch(/startup: reaped \d+ leftover/);
    // what every try of the start reaped (the one that served, and those whose listen failed after their reap)
    await waitLog(srv, /startup: reaped \d+ leftover/);
    const sum = [...before, srv.log()].reduce((k, l) => k + Number(/startup: reaped (\d+) leftover/.exec(l)?.[1] ?? 0), 0);
    if (markerOnly) expect(sum).toBeGreaterThanOrEqual(1);
    let rest: string[] = all;
    await poll("nothing left", () => (rest = left(all)).length === 0, { ms: 3000, last: () => rest });
    return { picks, before };
  }

  test("the next start reaps what they left (its log: reaped N), its first try losing its port after its reap", async () => {
    await killedThenStarted("two", 2, 1);
  }, 60_000);

  // (Stage 10.6bd) a parallel run's taking (Linux CI run 48070337683) stood in for: the second try's port is taken too
  test("the same when the second try loses its port as well: three tries, the reap summed over all", async () => {
    const { picks, before } = await killedThenStarted("two-b", 3, 2);
    expect([picks, before.length]).toEqual([3, 2]);
  }, 60_000);
});

// (Stage 10.7b, FX48) A lifeline whose reap could not read ps at its server's death kept everything and ended: what the
// server left ran on until the next start. Under load a ps takes more than its 5 s (psRun's timeout: "/bin/ps did not
// finish" — the test helper's reap of FX32's variant of 2 on one loaded core, 5.4 s; a lifeline's reap is the same
// reapAll). In order, by a ps of the test's (PIAYN_LIFELINE_PS, a stub's switch) whose first call does not finish — the
// reap's table (no marker sweep, PIAYN_LIFELINE_NO_MARKS=1: one ps a look; the pidfile finds what hostRun left): the
// lifeline reads it again.
describe("a lifeline whose reap cannot read ps at first (8)", () => {
  const procs: number[] = [];
  afterAll(() => { for (const pid of procs) try { process.kill(pid, "SIGKILL"); } catch {} });
  const SLOW_PS = `#!/bin/sh
# tests/lifeline.test.ts 8: the ps of the lifeline's reap; its first <hangs> calls do not finish (killed at their timeout)
d=$(dirname "$0")
n=$(cat "$d/count" 2>/dev/null || echo 0)
echo $((n + 1)) > "$d/count"
[ "$n" -lt "$(cat "$d/hangs")" ] && exec /bin/sleep 59
exec /bin/ps "$@"
`;

  /** The stand-in (tests/fixtures/lifeline-stand-in.ts hostrun) with the slow ps, once its launch runs. */
  async function slowStandIn(name: string) {
    const dir = join(tmp, name), run = join(dir, "run"), fake = join(dir, "ps", "ps");
    mkdirSync(join(dir, "ps"), { recursive: true });
    writeFileSync(join(dir, "ps", "hangs"), "1\n");
    writeFileSync(fake, SLOW_PS, { mode: 0o755 });
    const names = [`sleep 6021.${TAG}`, `sleep 6022.${TAG}`];
    marks.push(...names);
    const p = Bun.spawn([process.execPath, join(ROOT, "tests", "fixtures", "lifeline-stand-in.ts"), "hostrun", run, TAG], {
      env: { PATH: "/usr/bin:/bin", HOME: tmp, PIAYN_STUB: "1", PIAYN_LIFELINE_PS: fake, PIAYN_LIFELINE_PS_MS: "1000", PIAYN_LIFELINE_NO_MARKS: "1" }, stdout: "pipe", stderr: "pipe",
    });
    procs.push(p.pid);
    const first = await Promise.race([p.stdout.getReader().read(), Bun.sleep(30_000).then(() => undefined)]);
    const line = first && !first.done ? new TextDecoder().decode(first.value) : "";
    if (!line.includes("started")) throw new Error(`the stand-in did not start: ${line} ${await new Response(p.stderr).text()}`);
    const life = JSON.parse(line.trim().split("\n")[0]!).lifeline as number;
    procs.push(life);
    await poll("running", () => names.every((n) => pidsOf(n).length === 1), { ms: 10_000 });
    return { dir, run, names, p, life };
  }

  test("8: the server SIGKILLed while the reap's ps does not finish: the lifeline reads it again and nothing is left; its log says why", async () => {
    const { dir, run, names, p, life } = await slowStandIn("eight");
    process.kill(p.pid, "SIGKILL");
    await poll("the lifeline ended", () => !alive(life), { ms: 45_000 });
    const log = readFileSync(join(run, "lifeline", "log"), "utf8");
    expect([left(names), Number(readFileSync(join(dir, "ps", "count"), "utf8")) >= 2, log]).toEqual([[], true, expect.stringMatching(/ps unusable \(.*did not finish\)/)]);
    expect(log).toMatch(/reaped [1-9]\d* process/);
  }, 60_000);

  // what is tried again is only what was there at the death: a pidfile written again since (its PID a new server's
  // command now) is that server's
  test("8: a pidfile written again while the first ps hangs is not taken by the next try", async () => {
    const { dir, run, names, p, life } = await slowStandIn("eight-b");
    const pidfile = join(run, "pgids", readdirSync(join(run, "pgids")).find((n) => /^test-\d+$/.test(n))!);
    process.kill(p.pid, "SIGKILL");
    await poll("the first ps hanging", () => existsSync(join(dir, "ps", "count")), { ms: 10_000, every: 10 });
    await Bun.sleep(20); // (a new mtime: whole ms)
    writeFileSync(pidfile, readFileSync(pidfile, "utf8"));
    await poll("the lifeline ended", () => !alive(life), { ms: 45_000 });
    const log = readFileSync(join(run, "lifeline", "log"), "utf8");
    expect([left(names), log]).toEqual([names, expect.stringMatching(/reaped 0 process\(es\) \[\], pruned 0 pidfile\(s\) \(try 2\)/)]);
    for (const n of names) for (const pid of pidsOf(n)) process.kill(pid, "SIGKILL");
  }, 60_000);
});

// ---- the reaper itself (4, 5): pidfiles in a folder, a table of our own, the signals recorded ----------------------

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** ps' lstart (C locale, UTC) of a date. */
const lstart = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, "0"); return `${WD[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${d.getUTCFullYear()}`; };
const T0 = Date.UTC(2026, 11, 7, 8, 0, 0);
/** A pidfile `name` holding `pid`, written at `ms`. */
function pidfile(dir: string, pid: number, ms: number, name = String(pid)): string {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, name);
  writeFileSync(f, `${pid}\n`);
  utimesSync(f, ms / 1000, ms / 1000);
  return f;
}

describe("the reaper (4, 5)", () => {
  // (Stage 10.5k, MX2b) the lifeline's look checks the pidfile, then writes its .seen: a release between the two (the
  // pidfile, then its .seen removed) left the .seen (push-http's push-<pid>.seen under load)
  test("a release between the lifeline's check and its .seen write leaves no .seen; with the pidfile there, it is written", () => {
    const dir = join(tmp, "seen-race");
    const f = pidfile(dir, 4300, Date.now(), "push-4300");
    const release = () => { rmSync(f, { force: true }); rmSync(`${f}${SEEN}`, { force: true }); };
    writeSeen(f, new Map([[4301, "Mon Dec  7 08:00:00 2026"]]), release);
    expect([existsSync(f), existsSync(`${f}${SEEN}`)]).toEqual([false, false]);
    const g = pidfile(dir, 4302, Date.now(), "push-4302");
    writeSeen(g, new Map([[4303, "Mon Dec  7 08:00:00 2026"]]));
    expect(readFileSync(`${g}${SEEN}`, "utf8")).toBe("4303\tMon Dec  7 08:00:00 2026\n");
    writeSeen(f, new Map([[4301, "x"]])); // its pidfile gone: nothing written
    expect(existsSync(`${f}${SEEN}`)).toBe(false);
  });

  // (Stage 10.8h, FX48 H2) a .seen written in place (truncated, then written) was empty for a moment: a server and its
  // lifeline killed together then left the next start an empty memory (a process without a marker lost for good)
  test("a .seen is replaced whole, never emptied in place: a reader that opened the old one reads all of it; its temporary name is no pidfile and a left one is swept", () => {
    const dir = join(tmp, "seen-whole");
    const f = pidfile(dir, 4310, Date.now(), "push-4310");
    writeSeen(f, new Map([[4311, "Mon Dec  7 08:00:00 2026"]]));
    const fd = openSync(`${f}${SEEN}`, "r");
    try {
      writeSeen(f, new Map([[4312, "Mon Dec  7 08:00:01 2026"], [4313, "Mon Dec  7 08:00:02 2026"]]));
      const buf = Buffer.alloc(4096);
      expect(buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString()).toBe("4311\tMon Dec  7 08:00:00 2026\n");
    } finally { closeSync(fd); }
    expect(readFileSync(`${f}${SEEN}`, "utf8")).toBe("4312\tMon Dec  7 08:00:01 2026\n4313\tMon Dec  7 08:00:02 2026\n");
    expect(readdirSync(dir).sort()).toEqual(["push-4310", `push-4310${SEEN}`]);
    // a lifeline killed between its write and the rename leaves <pidfile>.tmp.seen: no pidfile, swept with the .seen
    // files whose pidfile is gone
    const left = join(tmp, "seen-left");
    mkdirSync(left, { recursive: true });
    writeFileSync(join(left, `push-4320.tmp${SEEN}`), "4321\tMon Dec  7 08:00:00 2026\n");
    expect(dirPidfiles(left)).toEqual([]);
    reapAll(left, { run: () => ({ status: 1, stdout: "" }) });
    expect(readdirSync(left)).toEqual([]);
  });

  test("4: a ps that cannot be used keeps every pidfile and its .seen, and says why", () => {
    const root = join(tmp, "four");
    const f = pidfile(join(root, "host", "p1"), 4242, Date.now());
    writeFileSync(`${f}${SEEN}`, `4243\tMon Dec  7 08:00:00 2026\n`);
    const g = pidfile(root, 4244, Date.now(), "mcp-4244");
    const r = reapAll(root, { run: () => ({ status: 1, stdout: "" }), nonces: ["a".repeat(32)] });
    expect([r.killed, r.pruned, r.kept]).toEqual([[], 0, expect.stringMatching(/^reap: ps unusable \(.*exited 1\): 2 pidfile\(s\) kept$/)]);
    expect([existsSync(f), existsSync(`${f}${SEEN}`), existsSync(g)]).toEqual([true, true, true]);
    expect(reapAll(root, { ps: null }).kept).toMatch(/^reap: ps unusable \(no ps in \/bin or \/usr\/bin\): 2 pidfile\(s\) kept$/);
  });

  test("5: the pidfile's mtime names the process; this process, its ancestors and their group are never signalled", () => {
    const root = join(tmp, "five"), dir = join(root, "host", "p1");
    // this process 900 (group 800), its parent 800, init; a command 300 (its group) with a child 301 that left it;
    // 400: a PID whose pidfile was written an hour before its process started; 500: a group whose leader is gone
    const table: ProcTable = new Map([
      [1, { ppid: 0, pgid: 1, uid: 1000, start: lstart(T0 - 86_400_000) }],
      [800, { ppid: 1, pgid: 800, uid: 1000, start: lstart(T0 - 60_000) }],
      [900, { ppid: 800, pgid: 800, uid: 1000, start: lstart(T0 - 50_000) }],
      [300, { ppid: 800, pgid: 300, uid: 1000, start: lstart(T0) }],
      [301, { ppid: 300, pgid: 301, uid: 1000, start: lstart(T0 + 2000) }],
      [400, { ppid: 1, pgid: 400, uid: 1000, start: lstart(T0) }],
      [501, { ppid: 1, pgid: 500, uid: 1000, start: lstart(T0 + 1000) }],
    ]);
    pidfile(dir, 300, T0 + 200); // the same process (lstart within [mtime - 5 s, mtime + 1 s])
    pidfile(dir, 400, T0 - 3_600_000); // another process now
    pidfile(dir, 500, T0); // gone, its group has a member
    pidfile(dir, 800, T0 - 60_000 + 100); // our parent, named by its own pidfile
    pidfile(dir, 900, T0 - 50_000 + 100); // ourselves
    pidfile(dir, 1, T0, "init"); // pid 1: not a pidfile
    const sent: string[] = [];
    const tree: TreeOs = { table: () => table, marked: () => [] };
    const r = reapAll(root, { tree, self: 900, signal: (pid, sig) => { sent.push(`${pid} ${sig}`); } });
    const killed = sent.filter((s) => s.endsWith("SIGKILL")).map((s) => Number(s.split(" ")[0]));
    expect(killed.sort((a, b) => a - b)).toEqual([-500, -300, 300, 301, 501]);
    expect(sent.filter((s) => /^-?(1|400|800|900) /.test(s))).toEqual([]);
    expect([r.killed.sort((a, b) => a - b), r.pruned]).toEqual([[300, 301, 501], 6]);
  });

  // (Stage 10.5k) 1's second: a lifeline's reap is ps after ps (no /proc), so it ends every pidfile and every marker in
  // ONE endTree whose first look is the table it read anyway, and that end looks no more than it must (the second
  // marker read against the look that found nothing new, which the kills check against). An end per pidfile and per
  // marker looked 3-4 times each and killed only after all its looks: 15 ps for 1's four sleeps (~25 ms each idle,
  // 100-150 ms under load: over 1 s); now 4 (2 tables, 2 environment tables).
  test("1: one end for all: three pidfiles and two markers take 2 looks, every SIGKILL after the last", () => {
    const root = join(tmp, "one-end"), dir = join(root, "host", "p1");
    const table: ProcTable = new Map([
      [1, { ppid: 0, pgid: 1, uid: 1000, start: lstart(T0 - 86_400_000) }],
      [900, { ppid: 1, pgid: 900, uid: 1000, start: lstart(T0 - 50_000) }],
      [300, { ppid: 1, pgid: 300, uid: 1000, start: lstart(T0) }], // a shell, alive
      [301, { ppid: 300, pgid: 301, uid: 1000, start: lstart(T0 + 1000) }], // what left its group below it
      [601, { ppid: 1, pgid: 600, uid: 1000, start: lstart(T0) }], // the group of a shell that ended
      [700, { ppid: 1, pgid: 700, uid: 1000, start: lstart(T0) }], // another shell, alive
      [710, { ppid: 1, pgid: 710, uid: 1000, start: lstart(T0 + 500) }], // what it saw (.seen), orphaned
      [650, { ppid: 1, pgid: 650, uid: 1000, start: lstart(T0 + 800) }], // carries a marker only (setsid)
    ]);
    pidfile(dir, 300, T0 + 200);
    pidfile(dir, 600, T0 + 200);
    const f = pidfile(dir, 700, T0 + 200);
    writeFileSync(`${f}${SEEN}`, `710\t${lstart(T0 + 500)}\n`);
    const steps: string[] = [];
    const tree: TreeOs = { table: () => { steps.push("look"); return table; }, marked: (n) => { steps.push("marks"); return n === "a".repeat(32) ? [650] : []; } };
    const r = reapAll(root, { tree, self: 900, nonces: ["a".repeat(32), "b".repeat(32)], signal: (pid, sig) => { if (sig === "SIGKILL") steps.push(`kill ${pid}`); } });
    expect([steps.filter((s) => s === "look").length, steps.filter((s) => s === "marks").length]).toEqual([2, 4]); // (a tree given: one read a marker)
    const lastLook = steps.lastIndexOf("look");
    expect(steps.findIndex((s) => s.startsWith("kill"))).toBeGreaterThan(lastLook);
    expect([r.killed.sort((a, b) => a - b), r.pruned]).toEqual([[300, 301, 601, 650, 700, 710], 3]);
    expect(steps.filter((s) => /^kill -/.test(s)).sort()).toEqual(["kill -300", "kill -600", "kill -700"]);
  });

  // (Stage 10.5u, SR5 F1) the lifeline's look put a gone leader's whole group in .seen (no process held the group's id),
  // and the reap then took its members for ours by their exact start: someone else's group that got the id once ours
  // ended. Now as the reap's ourGroup: only members started within the pidfile's window; the whole group while the
  // leader is itself
  test("5: a look takes a gone leader's group members only when they started within its pidfile's window", () => {
    const table: ProcTable = new Map([
      [1, { ppid: 0, pgid: 1, uid: 1000, start: lstart(T0 - 86_400_000) }],
      [401, { ppid: 1, pgid: 400, uid: 1000, start: lstart(T0 + 1000) }], // the shell's `sleep &`, its shell ended
      [402, { ppid: 1, pgid: 400, uid: 1000, start: lstart(T0 + 60_000) }], // a later group with the same id
      [403, { ppid: 402, pgid: 403, uid: 1000, start: lstart(T0 + 61_000) }], // below it
      [500, { ppid: 1, pgid: 500, uid: 1000, start: lstart(T0) }], // a leader still itself
      [501, { ppid: 1, pgid: 500, uid: 1000, start: lstart(T0 + 60_000) }],
    ]);
    const gone = { pid: 400, start: "", seen: new Map<number, string>(), leads: false, mtimeMs: T0 + 200 };
    expect([...lookBelow(table, gone).keys()]).toEqual([401]);
    expect([...lookBelow(table, { ...gone, start: lstart(T0) }).keys()]).toEqual([401]); // (seen alive once, gone now)
    expect([...lookBelow(table, { pid: 500, start: lstart(T0), seen: new Map(), leads: true, mtimeMs: T0 + 200 }).keys()]).toEqual([501]);
  });

  // (Stage 10.5u) a lifeline's reap under load: 4 ps (table, environment, table, environment) of 150-450 ms each on a
  // loaded core came before its first SIGKILL. Now one ps a look reads both, and what the lifeline held (stopped) the
  // moment its server died is killed right after the first — only while that table says it is ours. (Stage 10.5y) So is
  // what that table finds and confirms ours whose children a later look still finds: it carries the marker or is in a
  // group ended here — under load, a marked process the lifeline had not seen yet waited for the second ps (150-450 ms)
  test("1: one ps a look for the table and the markers; what was held, marked or in our group is killed after the first, what is not ours continued", () => {
    const root = join(tmp, "held"), dir = join(root, "host", "p1");
    const N = "c".repeat(32), uid = process.getuid!();
    const rows: [number, number, number, number, string, string][] = [
      [1, 0, 1, 0, lstart(T0 - 86_400_000), "/sbin/init"],
      [900, 1, 900, uid, lstart(T0 - 50_000), "bun lifeline.js"],
      [300, 1, 300, uid, lstart(T0), "bash entry-host.sh"], // a shell, alive (held: its pidfile)
      [301, 300, 301, uid, lstart(T0 + 1000), "timeout 600 sleep 1"], // below it, left its group: found by the first table
      [700, 1, 700, uid, lstart(T0), "bash entry-host.sh"], // another, held by its start
      [650, 1, 650, uid, lstart(T0 + 800), `timeout 600 sleep 2 PIAYN_RUN=${N}`], // a marker only: found by the first table
      [651, 650, 650, uid, lstart(T0 + 800), "sleep 2"], // (10.5aa) its child, the marker hidden (macOS' /bin/sleep)
      [610, 1, 600, uid, lstart(T0 + 1000), "sleep 3"], // the group of a shell that ended (its pidfile's window)
      [999, 1, 999, uid, lstart(T0 + 3000), "vim"], // held by a start it no longer has: someone else's now
      [555, 1, 555, uid, lstart(T0 - 40_000), "another group"],
    ];
    pidfile(dir, 300, T0 + 200);
    pidfile(dir, 700, T0 + 200);
    pidfile(dir, 600, T0 + 200);
    const out = rows.map(([p, pp, g, u, s, a]) => `${String(p).padStart(7)} ${String(pp).padStart(7)} ${String(g).padStart(7)} ${String(u).padStart(5)} ${s} ${a}`).join("\n") + "\n";
    const steps: string[] = [];
    const run = (_f: string, a: string[]) => { steps.push(a.includes("e") && a.join(" ").includes("lstart") ? "ps both" : `ps ${a.join(" ")}`); return { status: 0, stdout: out }; };
    const held = { pids: new Map<number, string | undefined>([[300, undefined], [700, lstart(T0)], [999, lstart(T0 + 1)]]), groups: [300, 700, 555] };
    const r = reapAll(root, { run, ps: "/bin/ps", os: "linux", self: 900, nonces: [N], held, signal: (pid, sig) => steps.push(`${sig} ${pid}`) });
    expect(steps.filter((s) => s.startsWith("ps"))).toEqual(["ps both", "ps both"]);
    const second = steps.lastIndexOf("ps both");
    for (const k of ["SIGKILL 300", "SIGKILL 700", "SIGKILL -300", "SIGKILL -700", "SIGKILL 650", "SIGKILL 610"]) expect(steps.indexOf(k)).toBeLessThan(second);
    for (const k of ["SIGSTOP 650", "SIGSTOP 610"]) expect(steps.indexOf(k)).toBeLessThan(steps.indexOf(`SIGKILL ${k.slice(8)}`));
    // (10.5aa) stopped with its marked parent before that one is killed, so it is not left re-parented to launchd
    expect(steps.indexOf("SIGSTOP 651")).toBeGreaterThan(-1);
    expect(steps.indexOf("SIGSTOP 651")).toBeLessThan(steps.indexOf("SIGKILL 650"));
    expect(steps.indexOf("SIGKILL 651")).toBeGreaterThan(-1);
    // (below a held one, left its group, no marker seen: what it forked before its SIGSTOP has no link the next look
    // finds once it died — after the next table)
    expect(steps.indexOf("SIGKILL 301")).toBeGreaterThan(second);
    expect(steps.indexOf("SIGKILL -600")).toBeGreaterThan(second);
    expect(steps.filter((s) => / (999|-555)$/.test(s))).toEqual(["SIGCONT -555", "SIGCONT 999"]);
    expect([r.killed.sort((a, b) => a - b), r.pruned]).toEqual([[300, 301, 610, 650, 651, 700], 3]);
  });
});

// ---- the shell (6) and a kill (7), in this process --------------------------------------------------------------

describe("the commands' shell (6, 7)", () => {
  const runDir = join(tmp, "six", "run"), P = join(tmp, "six", "proj");
  let runners: ProjectRunners, runner: ProjectRunner;
  beforeAll(() => {
    mkdirSync(P, { recursive: true });
    runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), hostHome: P, hostEnv: (h) => ({ PATH: "/usr/bin:/bin", HOME: h }) });
    runner = runners.get({ id: "plifeline01", path: realpathSync(P) });
  });
  afterAll(() => runners?.stop());
  const LEADS = 'echo "$(ps -o pgid= -p $$ | tr -d " ") $$"';
  const leads = (out: string) => { const [g, p] = out.trim().split(" "); return g === p && Number(p) > 1; };

  test("6: run(), spawnLong() and the script as pi-durable starts it lead their group; the runner's spawns are detached", async () => {
    expect(leads((await run(runner, ["bash", "-c", LEADS])).stdout)).toBe(true);
    const long = await spawnLong(runner, ["bash", "-c", LEADS]);
    expect(leads(await new Response(long.stdout).text())).toBe(true);
    await long.exited;
    // (Stage 11.7b, D585: the calls as the parser reads them)
    const spawns = callSites("src/project-runner.ts").filter((c) => c.callee === "Bun.spawn" && shape(c.args[0]) === "cmd");
    expect(spawns.map((c) => shape(propOf(c.args[1], "detached")))).toStrictEqual(["true", "true"]); // (strict: an undefined is an element)
    const script = readFileSync(runner.shellPath, "utf8");
    expect(script).not.toMatch(/\/proc|setsid|setpriv/);
  });

  test("7: an aborted run ends what left its group below it (timeout 600 sleep)", async () => {
    const m = sleeper(6015);
    const ac = new AbortController();
    const p = run(runner, ["bash", "-c", `'${OWN_GROUP}' ${m} & wait`], { signal: ac.signal });
    await poll("the sleep", () => pidsOf(m).length === 1 && pidsOf(ownGroupLine(m)).length === 1, { ms: 5000 });
    ac.abort();
    expect(await p).toMatchObject({ code: null, timedOut: false });
    await poll("own-group and its sleep gone", () => pidsOf(m).length === 0 && pidsOf(ownGroupLine(m)).length === 0, { ms: 3000 });
  });

  // (Stage 10.5b c2) the kill stops what it finds and looks again until nothing new turns up (src/ssh/remote-tree.ts
  // endTree, on an asynchronous ps): a loop that left the group and keeps starting children leaves none behind (one
  // look and SIGKILL missed what it started between the look and the kill)
  test("7: a kill leaves nothing of a loop that left the group and keeps forking", async () => {
    const m = sleeper(6016);
    const ac = new AbortController();
    const p = run(runner, ["bash", "-c", `'${OWN_GROUP}' bash -c 'while :; do ${m} & sleep 0.002; done' & wait`], { signal: ac.signal });
    await poll("the loop forking", () => pidsOf(m).length >= 3, { ms: 5000, every: 10 });
    ac.abort();
    expect(await p).toMatchObject({ code: null, timedOut: false });
    await Bun.sleep(300);
    expect(pidsOf(m).length).toBe(0);
  });
});

describe("the bash tool and !cmd of a server (6)", () => {
  const home = join(tmp, "six-srv", "home");
  let s: Awaited<ReturnType<typeof stubServer>> | undefined;
  afterAll(async () => { await s?.srv.stop().catch(() => {}); });
  test("$$ leads its group (pi-durable spawns the shell detached)", async () => {
    s = await stubServer(home);
    const t = await sh(s.c, s.sid, LEADS_CMD);
    expect([t.status, /^(\d+) \1$/m.test(String(t.output))]).toEqual(["done", true]);
    expect((await s.c.post(`/api/sessions/${s.sid}/shell`, { command: LEADS_CMD })).status).toBe(202);
    const done = await poll("the !cmd", async () => ((await s!.c.get(`/api/sessions/${s!.sid}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), { ms: 15_000 });
    expect(/^(\d+) \1$/m.test(String(done.output))).toBe(true);
  }, 40_000);
});
const LEADS_CMD = 'echo "$(ps -o pgid= -p $$ | tr -d " ") $$"';
