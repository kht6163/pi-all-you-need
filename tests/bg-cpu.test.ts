// (Stage 10.9g, D541; after pi-pocket (MIT) 0.33 #493 / #507) A background task whose processes use CPU is not quiet
// (src/bg-cpu.ts, src/background.ts QuietWatch's busy, src/platform/proc.ts psCpuAsync):
// - ps' CPU table: Linux procps bsdtime with S, macOS -S with time (fixtures), its times read; a time that does not read
//   is none.
// - The looks: one table for every task followed, however many (a fake look); no timer and no look without a task; the
//   period follows the shortest limit; a task's group, what is below it (another group too) and what its pidfile's
//   .seen names count, nothing else; the first look is the baseline; at work = 2 s at least and a fifteenth of a core
//   over the window; a look that fails, or a time that did not read, finds nothing at work (said once).
// - QuietWatch with busy: asked once the limit passed; at work counts again, not at work or an error stops it.
// - Over HTTP (a quiet "minute" of 50 ms, limits of 8 s): a CPU loop that prints nothing runs to its end; one that left
//   the task's group and its parent (the lifeline's .seen finds it) keeps its task too; `sleep` is stopped for quiet. A
//   round where a loop that was stopped for quiet got less than 2 s of CPU (the runner starved it) runs again.
// Run: bun run t tests/bg-cpu.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { QuietWatch } from "../src/background.ts";
import { BG_CPU_FRESH_MS, BG_CPU_LOOK_MS, BG_CPU_MIN_LOOK_MS, BG_CPU_MIN_S, BgCpu } from "../src/bg-cpu.ts";
import { parseCpuTime, psCpuAsync, type CpuTable, type ProcTable } from "../src/platform/proc.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-bg-cpu-");
const FIX = join(import.meta.dir, "fixtures", "ps");
/** coreutils `timeout`'s shape on Linux and macOS (macOS has no timeout command). */
const OWN_GROUP = join(import.meta.dir, "fixtures", "own-group");

describe("ps' CPU table", () => {
  test("times as ps prints them: Linux bsdtime, macOS time; another shape is none", () => {
    expect(["0:02", " 34970:17", "0:01.25", "1:02:03.45", "2-03:04:05", "12:30"].map(parseCpuTime)).toEqual([2, 34970 * 60 + 17, 1.25, 3723.45, 2 * 86400 + 3 * 3600 + 4 * 60 + 5, 750]);
    expect(["", "x", "1:2:3:4", "-1:00"].map(parseCpuTime)).toEqual([undefined, undefined, undefined, undefined]);
  });

  test("Linux: bsdtime with the BSD option S (procps' time ignores S); macOS: -S with time; the rows and their times", async () => {
    const seen: string[][] = [];
    const fake = (file: string) => async (_bin: string, args: string[]) => { seen.push(args); return { status: 0, stdout: readFileSync(join(FIX, file), "utf8") }; };
    const lin = await psCpuAsync({ os: "linux", ps: "/bin/ps", runAsync: fake("linux-cpu.txt") });
    const mac = await psCpuAsync({ os: "darwin", ps: "/bin/ps", runAsync: fake("darwin-cpu.txt") });
    expect(seen).toEqual([["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart=,bsdtime=", "S"], ["-A", "-S", "-o", "pid=,ppid=,pgid=,uid=,lstart=,time="]]);
    if (!("cpu" in lin) || !("cpu" in mac)) throw new Error("no table");
    expect([...lin.cpu]).toEqual([[1, 34970 * 60 + 17], [4100, 3], [4101, 750], [4102, 60], [4300, 0]]); // (4103's time did not read)
    expect(lin.table.get(4102)).toMatchObject({ ppid: 4101, pgid: 4150, uid: 1000 });
    expect(lin.table.has(4103)).toBe(true);
    // (the Mac's shape, seen on macOS 27.2.1 arm64 2026-12-09: M:SS.ss, minutes past 59 with no hours, `-S` taken with -A)
    expect([...mac.cpu]).toEqual([[1, 754.56], [865, 0.03], [40410, 1.25], [40417, 79 * 60 + 35.08], [40423, 3]]);
    expect(mac.table.get(865)).toMatchObject({ uid: -2 });
    // a ps that failed, did not finish or printed a cut table: why, never a table
    expect(await psCpuAsync({ ps: "/bin/ps", runAsync: async () => ({ status: null, stdout: "" }) })).toEqual({ why: "/bin/ps did not finish" });
    expect(await psCpuAsync({ ps: null })).toEqual({ why: "no ps in /bin or /usr/bin" });
    expect("why" in await psCpuAsync({ ps: "/bin/ps", caller: 999_999, runAsync: fake("linux-cpu.txt") })).toBe(true);
  });

  test("the real ps of this computer: this process is in it, with a time", async () => {
    const r = await psCpuAsync();
    if (!("cpu" in r)) throw new Error(r.why);
    expect(r.cpu.get(process.pid)).toBeGreaterThanOrEqual(0);
  });
});

/** A table: pid -> [ppid, pgid, start, cpu s]. */
function table(rows: Record<number, [number, number, string, number | undefined]>): CpuTable {
  const t: ProcTable = new Map(), cpu = new Map<number, number>();
  for (const [pid, [ppid, pgid, start, s]] of Object.entries(rows)) {
    t.set(Number(pid), { ppid, pgid, uid: 1000, start });
    if (s !== undefined) cpu.set(Number(pid), s);
  }
  return { table: t, cpu };
}
const S = "Wed Dec  9 08:00:01 2026", S2 = "Wed Dec  9 08:00:05 2026";

describe("the looks (BgCpu)", () => {
  test("one table for every task: its group, what is below it, what its .seen names; nothing else; the first look the baseline", async () => {
    const dir = join(tmp, "pids");
    mkdirSync(dir, { recursive: true });
    // task B's shell saw 300 below it (that left the group and whose parent ended), and 301 whose start is another now
    writeFileSync(join(dir, "200.seen"), `300\t${S}\n301\t${S}\n`);
    let now = 0, calls = 0, cpu = 0;
    const rows = () => table({
      100: [1, 100, S, 0], 101: [100, 100, S, cpu], 102: [101, 150, S, cpu], // A: its group, and below it in a group of its own
      200: [1, 200, S, 0], 300: [1, 250, S, cpu], 301: [1, 251, S2, 1000], // B: its leader idle, its escapee 300; 301 another process now
      400: [1, 400, S, 0], 500: [1, 500, S, 1000 + cpu], // C: idle; 500 is no task's
    });
    const busy: string[] = [];
    const w = new BgCpu({ timer: false, now: () => now, look: async () => { calls++; return rows(); } });
    w.add("A", { pid: 100, quietMs: 60_000 }, () => busy.push("A"));
    w.add("B", { pid: 200, quietMs: 60_000, pidfile: join(dir, "200") }, () => busy.push("B"));
    w.add("C", { pid: 400, quietMs: 60_000 }, () => busy.push("C"));
    await w.look(); // (the baseline)
    expect([calls, w.looks, busy]).toEqual([1, 1, []]);
    // 15 s: 0.9 s each of A's two and B's one; below the 2 s least growth
    now = 15_000; cpu = 0.9;
    await w.look();
    expect([calls, busy]).toEqual([2, []]);
    // 30 s: 3 s each: A 6 s, B 3 s (2 s and a fifteenth of 30 s): at work; C (idle) and 500 (no task's) not
    now = 30_000; cpu = 3;
    await Promise.all([w.look(), w.look()]); // (two calls at once: one table)
    expect([calls, busy]).toEqual([3, ["A", "B"]]);
    // a look this recent serves the check before a stop: no table
    expect(await Promise.all(["A", "B", "C", "D"].map((id) => w.busyNow(id)))).toEqual([true, true, false, false]);
    expect(calls).toBe(3);
    // idle since: at work while the window (30 s) holds the work, then not
    busy.length = 0;
    for (const t of [45_000, 60_000, 75_000]) { now = t; await w.look(); }
    expect(busy).toEqual(["A", "B"]); // (the look at 45 s)
    expect(await w.busyNow("A")).toBe(false);
    // an old look: busyNow looks again
    now = 90_000; cpu = 6;
    expect(await w.busyNow("A")).toBe(true);
    expect(calls).toBe(7);
  });

  test("a trickle (a second a minute) is not at work; ps' whole seconds alone never make it", async () => {
    let now = 0, cpu = 0;
    const busy: number[] = [];
    const w = new BgCpu({ timer: false, now: () => now, look: async () => table({ 100: [1, 100, S, cpu] }) });
    w.add("A", { pid: 100, quietMs: 60 * 60_000 }, () => busy.push(now));
    for (let i = 0; i <= 40; i++) { now = i * 15_000; cpu = Math.floor(i / 4); await w.look(); } // (one more second each minute)
    expect(busy).toEqual([]);
  });

  test("a look that fails, or a time that did not read, finds nothing at work (said once); then it works again", async () => {
    let now = 0, fail = true, cpu = 0, unread = false;
    const lines: string[] = [], busy: number[] = [];
    const w = new BgCpu({ timer: false, now: () => now, log: (l) => lines.push(l), look: async () => (fail ? { why: "/bin/ps did not finish" } : table({ 100: [1, 100, S, unread ? undefined : cpu], 101: [100, 100, S, cpu] })) });
    w.add("A", { pid: 100, quietMs: 60_000 }, () => busy.push(now));
    for (const t of [0, 15_000, 30_000]) { now = t; cpu += 15; await w.look(); }
    expect([busy, await w.busyNow("A"), lines]).toEqual([[], false, ["background: the CPU look failed (/bin/ps did not finish): quiet limits go by output alone until one works"]]);
    fail = false;
    for (const t of [45_000, 60_000]) { now = t; cpu += 15; await w.look(); }
    expect(busy).toEqual([60_000]);
    unread = true;
    now = 75_000; cpu += 15;
    await w.look();
    expect([busy, lines.length]).toEqual([[60_000], 1]);
  });

  test("the timer: none without a task; one look a period for any number of tasks; the period follows the shortest limit", async () => {
    let calls = 0;
    const w = new BgCpu({ look: async () => { calls++; return { why: "fake" }; } });
    expect(w.period()).toBe(BG_CPU_LOOK_MS);
    const off = w.add("A", { pid: 1, quietMs: 800 }, () => {});
    expect(w.period()).toBe(BG_CPU_MIN_LOOK_MS); // (800 / 4)
    off();
    await Bun.sleep(BG_CPU_MIN_LOOK_MS * 3);
    expect(calls).toBe(0);
    const offs = ["A", "B", "C", "D", "E"].map((id) => w.add(id, { pid: 1, quietMs: 1200 }, () => {}));
    expect(w.period()).toBe(300);
    await poll("three looks", () => calls, { ok: (n) => n >= 3, ms: 5000 });
    expect(w.looks).toBe(calls);
    for (const o of offs) o();
    const at = calls;
    await Bun.sleep(700);
    expect(calls - at).toBeLessThanOrEqual(1); // (one already on its way at most)
  });
});

describe("QuietWatch with busy (Stage 10.9g)", () => {
  test("asked once the limit passed: at work counts again; not at work, or an error, stops it; output meanwhile keeps it", async () => {
    let now = 0, answer: boolean | Error = true, asked = 0, fired = 0;
    let release: () => void = () => {};
    const w = new QuietWatch(1000, () => fired++, { timer: false, mono: () => now, busy: () => { asked++; return new Promise((r, j) => { release = () => (answer instanceof Error ? j(answer) : r(answer)); }); } });
    now = 999; w.check();
    expect(asked).toBe(0);
    now = 1000; w.check(); w.check(); // (one question at a time)
    expect(asked).toBe(1);
    release(); await Bun.sleep(0);
    expect(fired).toBe(0);
    now = 1999; w.check();
    expect(asked).toBe(1); // (it counts again from 1000)
    now = 2000; w.check(); answer = false;
    now = 2500; w.grew(); // (output while it asked)
    release(); await Bun.sleep(0);
    expect(fired).toBe(0);
    now = 3500; w.check(); answer = new Error("ps");
    release(); await Bun.sleep(0);
    expect([asked, fired]).toEqual([3, 1]);
    now = 9000; w.check();
    expect([asked, fired]).toEqual([3, 1]);
  });
});

describe("over HTTP: a task at work by CPU is not quiet (8 s limits)", () => {
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, c: Client, sid = "";
  beforeAll(async () => {
    s = await startServer({ home: join(tmp, "home"), env: { PIAYN_BG_QUIET_UNIT_MS: "50" }, args: ["--code-mode", "off"] });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    sid = await newSession(c, { projectId: p.j.project?.id ?? p.j.id });
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  const start = async (command: string) => {
    const [t] = await runTools(c, sid, `STUB_TOOL:background ${JSON.stringify({ action: "start", command, quietMinutes: 160, notify: false })}`);
    return /\b(bg[a-z0-9]+)\b/.exec(String(t.output))?.[1] ?? "";
  };
  const task = async (id: string) => ((await c.get(`/api/sessions/${sid}/background`)).j.tasks as any[]).find((t) => t.id === id);
  const ended = (id: string) => poll(`${id} ended`, () => task(id), { ok: (t: any) => t && !["running", "starting"].includes(t.status), ms: 40_000 });
  // The loop idles its first 3 s (the first look, the baseline, comes 2 s after the start: what the loop used before it
  // is not counted), then spins, writing its own CPU (s) to `file` every 250 ms — a file, not output.
  const loop = (s: number, file: string) =>
    `${process.execPath} -e "Bun.sleepSync(3000); const fs = require('fs'), e = Date.now() + ${(s - 3) * 1000}; for (let n = 0; Date.now() < e;) if (Date.now() >= n) { const u = process.cpuUsage(); fs.appendFileSync('${file}', Date.now() + ' ' + (u.user + u.system) / 1e6 + '\\n'); n = Date.now() + 250; }"`;
  /** What the loop that wrote `file` used from its spin's start to BG_CPU_FRESH_MS before its last line (the stop's look can be that old; s). */
  const spent = (file: string) => {
    const rows = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split(" ").map(Number)) : [];
    const to = rows.findLast(([t]) => t! <= rows.at(-1)![0]! - BG_CPU_FRESH_MS);
    return to ? to[1]! - rows[0]![1]! : 0;
  };

  // (8 s limits, 2 s between looks: a loop on a loaded machine gets a share of a core, and 2 s of it must show by the stop.
  // CI's macOS runner at load 55 on 3 cores gave the loop less (2026-12-11, run 48728272645), as did one Linux core shared
  // with four other loops: "quiet" is then the policy (D541), not a fault, and that round tells nothing.)
  test("a CPU loop that prints nothing runs to its end (14 s); one that left the group and its parent keeps its task; sleep is quiet at 8 s", async () => {
    /** One round; false: a loop stopped for quiet had less than BG_CPU_MIN_S of CPU to show (it was starved). */
    const round = async (k: number) => {
      const file = (n: string) => join(tmp, `${n}-${k}.cpu`);
      const starved = (n: string, status: string) => status === "quiet" && spent(file(n)) < BG_CPU_MIN_S && (console.log(`bg-cpu: round ${k}: the ${n} loop got ${spent(file(n)).toFixed(2)} s of CPU before its stop: again`), true);
      const t0 = Date.now();
      const busy = await start(`${loop(14, file("busy"))}; echo done`);
      // own-group (`timeout`'s shape: a group of its own, the loop its child); its subshell ends after 3 s (the lifeline
      // has looked by then): only the .seen names it
      const away = await start(`(${OWN_GROUP} ${loop(14, file("away"))} & sleep 3); sleep 60`);
      const idle = await start("sleep 60");
      const stopAway = async () => (await c.post(`/api/sessions/${sid}/background/stop`, { id: away })).j.task?.status;
      expect((await ended(idle)).status).toBe("quiet");
      expect(Date.now() - t0).toBeGreaterThanOrEqual(7500);
      let a = (await task(away)).status;
      const b = (await ended(busy)).status;
      if (starved("away", a) || starved("busy", b)) { await stopAway(); return false; }
      expect([a, b]).toEqual(["running", "exited"]);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(13_500);
      a = (await task(away)).status; // (its loop runs until ~14.5 s: quiet 8 s after it at the soonest)
      if (starved("away", a)) return false;
      expect(a).toBe("running");
      // (its quiet stop would come up to a window, 30 s, after the loop: at work while the window holds the work)
      expect(await stopAway()).toBe("stopped");
      return true;
    };
    for (let k = 1; !(await round(k)); k++) if (k === 5) throw new Error("the runner starved the loops 5 rounds in a row: nothing told");
  }, 150_000);
});
