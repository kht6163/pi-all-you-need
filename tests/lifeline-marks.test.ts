// The second stage's floor (Stage 10.5e, D515; the wave 10.5 design stage-2-3.md §1): the server's own host launches
// (push, agy's lookups, Archify's finalize; MCP and SSH next) run without setpriv's parent-death signal — a pidfile
// written at the spawn (src/reap.ts trackPid) and the lifeline end them, and the MCP servers' marker
// (PIAYN_MCP_RUN=<run nonce>) is swept by the lifeline too, from ps (Linux `e`, macOS `-E`), not /proc.
//  1. a hostRun whose shell left a setsid child: the stand-in server SIGKILLed, within 1 s neither is left (the old
//     setpriv killed the shell at once: its setsid child was then in no group and below nothing);
//  2. a process carrying PIAYN_MCP_RUN=<nonce> of a run record, under no pidfile: gone within 1 s (the old lifeline swept
//     PIAYN_RUN only: it was left to the next boot); the record stays (the next boot's docker reap reads it); with
//     PIAYN_LIFELINE_NO_MARKS=1 (macOS' hidden environments) it is not found;
//  3. sweepByNonce reads ps (a darwin -E table given): the marked pid is signalled;
//  4. hostArgv has no setpriv; 5. trackPid's release leaves a pidfile written again; 6. no setpriv nor /proc in this
//     floor's files (Stage 11.7q: tests/platform-lint.test.ts's, over all of src/); 7. the antigravity switch runs on macOS.
// Run:
//   bun test tests/lifeline-marks.test.ts
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { hostArgv } from "../src/host-launch.ts";
import { killGroup, sweepByNonce } from "../src/mcp/procs.ts";
import * as platformProc from "../src/platform/proc.ts";
import { SEEN, trackPid } from "../src/reap.ts";
import { reapAllAsync } from "../src/reap-async.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE_C = randomBytes(16).toString("hex");

cleanEnv();
const tmp = tmpHome("piayn-lifeline-marks-");

/** The live processes whose command line is exactly `want` (ps). */
function pidsOf(want: string): number[] {
  const r = spawnSync("/bin/ps", ["-A", "-ww", "-o", "pid=,args="], { encoding: "utf8" });
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s(.*)$/.exec(l)).filter((m) => m && m[2] === want).map((m) => Number(m![1]));
}
const wanted: string[] = [];
const procs: number[] = [];
afterAll(() => {
  for (const m of wanted) for (const pid of pidsOf(m)) try { process.kill(pid, "SIGKILL"); } catch {}
  for (const pid of procs) try { process.kill(pid, "SIGKILL"); } catch {}
});

/** Starts the stand-in (`kind`, its own run folder) and waits until its launch runs (`names` all there). */
async function standIn(kind: string, names: string[], env: Record<string, string> = {}) {
  const run = join(tmp, `${kind}-${Object.keys(env).length}`, "run");
  wanted.push(...names);
  const p = Bun.spawn([process.execPath, join(ROOT, "tests", "fixtures", "lifeline-stand-in.ts"), kind, run, TAG], {
    env: { PATH: "/usr/bin:/bin", HOME: tmp, PIAYN_STUB: "1", ...env }, stdout: "pipe", stderr: "pipe", // (the switch is read with PIAYN_STUB=1 only)
  });
  procs.push(p.pid);
  const reader = p.stdout.getReader();
  const first = await Promise.race([reader.read(), Bun.sleep(30_000).then(() => undefined)]);
  const line = first && !first.done ? new TextDecoder().decode(first.value) : "";
  if (!line.includes("started")) throw new Error(`the stand-in did not start: ${line} ${await new Response(p.stderr).text()}`);
  const lifeline = JSON.parse(line.trim().split("\n")[0]!).lifeline as number;
  procs.push(lifeline);
  await poll(`${kind}: running`, () => names.every((n) => pidsOf(n).length === 1), { ms: 10_000 });
  // (the lifeline's first look comes 200 ms after its start: the reap below must not lean on it — kill at once)
  return { p, run, lifeline };
}
const gone = (names: string[]) => poll("nothing left", () => names.every((n) => pidsOf(n).length === 0), { ms: 1000, every: 20, last: () => names.filter((n) => pidsOf(n).length) });

describe("the lifeline ends the second stage's launches (1, 2)", () => {
  test("1: a hostRun's shell and the setsid child it left: the server SIGKILLed, within 1 s neither is left", async () => {
    const names = [`sleep 6021.${TAG}`, `sleep 6022.${TAG}`];
    const s = await standIn("hostrun", names);
    process.kill(s.p.pid, "SIGKILL");
    await gone(names);
  });
  test("2: a process carrying an MCP run's marker, in no pidfile: gone within 1 s; the run record stays", async () => {
    const names = [`sleep 6023.${TAG}`];
    const s = await standIn("mcp", names);
    process.kill(s.p.pid, "SIGKILL");
    await gone(names);
    expect(readdirSync(join(s.run, "mcp", "runs")).filter((n) => n.endsWith(".json")).length).toBe(1);
  });
  test("2: PIAYN_LIFELINE_NO_MARKS=1 (macOS hides such environments): the marked process is not found; a hostRun's still is", async () => {
    const names = [`sleep 6021.${TAG}`, `sleep 6022.${TAG}`];
    const h = await standIn("hostrun", names, { PIAYN_LIFELINE_NO_MARKS: "1" });
    process.kill(h.p.pid, "SIGKILL");
    await gone(names);
    // (the mcp kind's sleep has the same command line: one at a time)
    const m = await standIn("mcp", [`sleep 6023.${TAG}`], { PIAYN_LIFELINE_NO_MARKS: "1" });
    process.kill(m.p.pid, "SIGKILL");
    await poll("the lifeline ended", () => { try { process.kill(m.lifeline, 0); return false; } catch { return true; } }, { ms: 5000 });
    expect(pidsOf(`sleep 6023.${TAG}`).length).toBe(1);
    for (const pid of pidsOf(`sleep 6023.${TAG}`)) process.kill(pid, "SIGKILL");
  });
});

describe("the floor's parts (3-7)", () => {
  test("3: sweepByNonce reads ps' environment output (darwin -E given), asynchronously: the marked process and nothing else is signalled", async () => {
    const n = "a".repeat(32), other = "b".repeat(32);
    const uid = process.getuid!();
    const start = "Mon Dec  7 08:33:33 2026";
    const table = [`4242 1 4242 ${uid} ${start}`, `4243 1 4243 ${uid} ${start}`, `4244 1 4244 ${uid + 1} ${start}`, `${process.pid} 1 ${process.pid} ${uid} ${start}`].join("\n");
    const marked = [
      ` 4242 ${uid} /usr/bin/python3 server.py PIAYN_MCP_RUN=${n} PATH=/usr/bin`,
      ` 4243 ${uid} /usr/bin/python3 server.py PIAYN_MCP_RUN=${other}`,
      ` 4244 ${uid + 1} /usr/bin/python3 server.py PIAYN_MCP_RUN=${n}`,
    ].join("\n");
    const calls: string[][] = [];
    const run = async (_f: string, args: string[]) => { calls.push([...args]); return { status: 0, stdout: args.includes("-E") ? marked : table }; };
    const sent: [number, string][] = [];
    const swept = sweepByNonce([n, "not-a-nonce"], { runAsync: run, ps: "/bin/ps", os: "darwin", signal: (pid, sig) => { sent.push([pid, sig]); } });
    expect(sent).toEqual([]); // (nothing before ps answered: no synchronous look)
    expect(await swept).toEqual([4242]);
    expect(sent).toEqual([[4242, "SIGSTOP"], [4242, "SIGKILL"]]);
    expect(calls.some((a) => a.includes("-E"))).toBe(true);
    expect(await sweepByNonce(["not-a-nonce"], { runAsync: run, ps: "/bin/ps" })).toEqual([]);
  });
  test("4: hostArgv is the prefix and the program (no setpriv)", () => {
    expect(hostArgv({ argv: ["/bin/true"] })).toEqual(["/bin/true"]);
    expect(hostArgv({ argv: ["/bin/true"], prefix: ["/bin/sh", "-c", "exec \"$@\"", "x"] })).toEqual(["/bin/sh", "-c", "exec \"$@\"", "x", "/bin/true"]);
  });
  test("5: trackPid writes \"<pid> <pid>\" once; its release removes the file and its .seen only while it is the one written", async () => {
    const pgids = join(tmp, "track");
    const release = trackPid(pgids, "mcp", 4242);
    const f = join(pgids, "mcp-4242");
    expect(readFileSync(f, "utf8")).toBe("4242 4242\n");
    writeFileSync(`${f}${SEEN}`, "4243\tMon Dec  7 08:33:33 2026\n");
    release();
    expect([existsSync(f), existsSync(`${f}${SEEN}`)]).toEqual([false, false]);
    release(); // again: nothing
    // written again (another launch took the PID, or the file was replaced): kept
    const r2 = trackPid(pgids, "mcp", 4244);
    const f2 = join(pgids, "mcp-4244");
    utimesSync(f2, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    r2();
    expect(existsSync(f2)).toBe(true);
    const r3 = trackPid(pgids, "ssh", 4245);
    writeFileSync(join(pgids, "ssh-4245"), "4245 4245 x\n");
    r3();
    expect(existsSync(join(pgids, "ssh-4245"))).toBe(true);
    expect(() => trackPid(pgids, "Bad/tag", 1)).toThrow();
    // marks are plain data: src/reap-async.ts's worker gets them (structured clone) and sweeps them
    expect(await reapAllAsync(join(tmp, "no-pgids"), { marks: [{ mark: "PIAYN_MCP_RUN", nonce: NONCE_C }] })).toEqual({ killed: [], pruned: 0 });
    expect(() => trackPid(pgids, "mcp", 0)).toThrow();
  });
  // (Stage 11.7q) 6, no setpriv, /proc or a parent-death signal in the floor's code: tests/platform-lint.test.ts's FORBIDDEN
  // over all of src/ and bin/ (its comments no longer counted)
  test("6 (FX5): killGroup with the spawned handle asks no ps: live, the group; reaped, its members while the leader's PID is free; then nothing", async () => {
    const spy = spyOn(platformProc, "psRun");
    try {
      const live = Bun.spawn(["/bin/sleep", `6031.${TAG}`], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
      procs.push(live.pid);
      expect(killGroup(live.pid, "SIGKILL", live)).toBe(true);
      await live.exited;
      wanted.push(`sleep 6032.${TAG}`);
      const left = Bun.spawn(["/bin/sh", "-c", `sleep 6032.${TAG} > /dev/null 2>&1 & exit 0`], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
      await left.exited;
      expect(pidsOf(`sleep 6032.${TAG}`).length).toBe(1);
      expect(killGroup(left.pid, "SIGKILL", left)).toBe(true); // (the member it left in its group)
      await poll("the member gone", () => pidsOf(`sleep 6032.${TAG}`).length === 0, { ms: 5000 });
      await poll("the group empty", () => !killGroup(left.pid, "SIGCONT", left), { ms: 5000 });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally { spy.mockRestore(); }
  });
  test("6 (FX5): no synchronous ps on the request paths of these files — a launch's kill, MCP's killGroup and sweep", () => {
    const src = (f: string) => readFileSync(join(ROOT, f), "utf8");
    const hl = src("src/host-launch.ts"), procs = src("src/mcp/procs.ts");
    for (const [f, t] of [["src/host-launch.ts", hl], ["src/mcp/procs.ts", procs]] as const) {
      expect([f, /\b(psRun|spawnSync|execFileSync|psTable|groupHasMembers|hostTree)\b/.exec(t)?.[0]]).toEqual([f, undefined]);
    }
    expect(/\bprocStat\(/.test(hl)).toBe(false);
    // procs.ts: no procStat at all (Stage 10.5d c2: leaderIs, killGroup's no-handle path, is gone)
    expect(/\bprocStat\b|\bleaderIs\b/.test(procs)).toBe(false);
    // every killGroup of MCP's processes gives its handle (no ps): three arguments
    for (const f of ["src/mcp/stdio.ts", "src/mcp/install.ts"]) {
      const calls = [...src(f).matchAll(/\bkillGroup\(([^()]*)\)/g)].map((m) => m[1]!.split(",").length);
      expect([f, calls.length > 0, calls.every((n) => n === 3)]).toEqual([f, true, true]);
    }
  });
  test("7: the antigravity switch runs on macOS (no platforms)", async () => {
    await import("../src/agy-tool.ts");
    const ext = await import("../src/features/extensions.ts");
    expect(ext.extensions.get("antigravity")).toEqual({ id: "antigravity", order: 54, default: false });
    const mac = ext.extensionSettings({ file: join(tmp, "ext-mac.json"), os: "darwin" } as any);
    expect(mac.set("antigravity", true).on).toBe(true);
    expect(mac.list().find((v) => v.id === "antigravity")).toEqual({ id: "antigravity", on: true, default: false, set: true });
  });
});

describe("(SR5 O8) the tests' switch in the server's own environment", () => {
  test("PIAYN_LIFELINE_NO_MARKS=1 is said at the lifeline's start (never silent); unset, nothing is said", async () => {
    const { startLifeline } = await import("../src/lifeline.ts");
    const js = join(tmp, "o8-life.js");
    writeFileSync(js, "await Bun.stdin.text();\n");
    const said = (on: boolean, stub = "1") => {
      const lines: string[] = [];
      const was = process.env.PIAYN_LIFELINE_NO_MARKS, wasStub = process.env.PIAYN_STUB;
      if (on) process.env.PIAYN_LIFELINE_NO_MARKS = "1"; else delete process.env.PIAYN_LIFELINE_NO_MARKS;
      if (stub) process.env.PIAYN_STUB = stub; else delete process.env.PIAYN_STUB;
      try {
        const dir = join(tmp, `o8-${on}`);
        const l = startLifeline({ js, dir, pgids: join(dir, "pgids"), log: (x) => lines.push(x) });
        if (l.pid) procs.push(l.pid);
        l.stop();
      } finally {
        if (was === undefined) delete process.env.PIAYN_LIFELINE_NO_MARKS; else process.env.PIAYN_LIFELINE_NO_MARKS = was;
        if (wasStub === undefined) delete process.env.PIAYN_STUB; else process.env.PIAYN_STUB = wasStub;
      }
      return lines.filter((x) => x.includes("PIAYN_LIFELINE_NO_MARKS"));
    };
    expect(said(true)).toEqual([expect.stringContaining("PIAYN_LIFELINE_NO_MARKS=1 (a tests' switch) is set: the marker sweep is off")]);
    expect(said(false)).toEqual([]);
    // (Stage 11.8m, FX7) a tests' switch: without PIAYN_STUB=1 (a real server) it is not read — nothing said, the sweep stays on
    expect([said(true, ""), said(true, "true")]).toEqual([[], []]);
  });
});
