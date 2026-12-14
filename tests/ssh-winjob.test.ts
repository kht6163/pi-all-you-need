// The job object of a Windows SSH host's MCP server (Stage 7.6h, D401; src/ssh/remote-winjob.ts): the helper's keeper,
// a Windows PowerShell that compiles a few kernel32 calls, then makes a job with KILL_ON_JOB_CLOSE and puts the helper
// in it before the server is spawned (so the server and everything below it are born in it), answers a process's
// start time, and ends every process of the job but the helper (no new one may start then); the job's processes end
// with the keeper. This machine has no Windows: the keeper's line protocol is driven by fake keepers (bun scripts),
// the script's fixed bytes are checked as they are sent (-EncodedCommand, UTF-16LE base64; no value of a run in them —
// the helper's PID comes on stdin). (Measured once by hand, Stage 7.6h: PowerShell 7.4.6 on Linux parses the script,
// compiles its C# as C# 5, answers `compiled`, `ready nojob join` — no kernel32 — `start <pid> -`, `end -1`, and exits
// 2 at a bad first line; the structs' sizes 64 and 144 as Windows' x64.)
// Run: bun test tests/ssh-winjob.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keeperCommand, openWinJob, WIN_KEEPER_SCRIPT } from "../src/ssh/remote-winjob.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-ssh-winjob-");
const BUN = "/usr/local/bin/bun";
const kids: ChildProcess[] = [];
afterAll(() => { for (const k of kids) try { k.kill("SIGKILL"); } catch {} });
/** (Stage 10.6f: by ps, Linux and macOS) running, not a zombie */
const alive = (pid: number | undefined) => {
  if (!pid) return false;
  const st = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]).stdout.toString().trim();
  return st !== "" && !st.startsWith("Z");
};

/**
 * A fake keeper: a bun script that says `compiled` (or what o.compiled gives; null: nothing) when it starts, writes what
 * it was told to its log and answers each line by `answers` (the first line by `ready`; null: no answer). It exits at
 * its stdin's end (writing "eof").
 */
function fake(name: string, o: { compiled?: string | null; ready?: string | null; answers?: Record<string, string | null>; exitAtOnce?: boolean }) {
  const log = join(tmp, `${name}.log`);
  const compiled = o.compiled === undefined ? "compiled" : o.compiled;
  const script = `
    const fs = require("node:fs");
    const log = (s) => fs.appendFileSync(${JSON.stringify(log)}, s + "\\n");
    ${o.exitAtOnce ? "process.exit(3);" : ""}
    ${compiled === null ? "" : `process.stdout.write(${JSON.stringify(compiled)} + "\\r\\n");`}
    const answers = ${JSON.stringify(o.answers ?? {})};
    let first = true, buf = "";
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        log(line);
        if (first) { first = false; ${o.ready === null || o.ready === undefined ? "" : `process.stdout.write(${JSON.stringify(o.ready)} + "\\r\\n");`} continue; }
        const key = Object.keys(answers).find((k) => line === k);
        if (key !== undefined && answers[key] !== null) process.stdout.write(answers[key] + "\\r\\n");
      }
    });
    process.stdin.on("end", () => { log("eof"); process.exit(0); });
  `;
  let child: ChildProcess | undefined;
  const open = () => { child = spawn(BUN, ["-e", script], { stdio: ["pipe", "pipe", "ignore"] }); kids.push(child); return child; };
  return { log: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []), open, child: () => child };
}
const T = "2026-12-03T10:00:00.1234567+09:00";

describe("the keeper's protocol (fake keepers)", () => {
  test("a job: `compiled`, then `join <helper pid>`; the start time of a process (its PID in the answer); the end of every process but the helper (a count); close: its stdin ends; drop: killed", async () => {
    const k = fake("job", { ready: "ready job", answers: { "start 4242": `start 4242 ${T}`, "start 77": "start 77 -", end: "end 3" } });
    const j = await openWinJob({ helperPid: 1234, spawn: k.open });
    expect([j.job, j.why]).toEqual([true, undefined]);
    expect([await j.start(4242), await j.start(77), await j.end()]).toEqual([T, undefined, 3]);
    j.close();
    await poll("the keeper's end", () => k.log().includes("eof") && !alive(k.child()?.pid), { ms: 5000 });
    expect(k.log()).toEqual(["join 1234", "start 4242", "start 77", "end", "eof"]);
    // drop: the keeper killed whatever it does (the helper's exit: its job handle closes at once)
    const d = fake("drop", { ready: "ready job" });
    const dj = await openWinJob({ helperPid: 1, spawn: d.open });
    dj.drop();
    await poll("the keeper killed", () => !alive(d.child()?.pid), { ms: 5000 });
    expect([d.log().includes("eof"), await dj.start(1)]).toEqual([false, undefined]);
  });

  test("no job before `join` (it could not compile: a Constrained Language Mode; it said nothing in time; it exited; it could not start; an odd line): the keeper killed, never told the PID", async () => {
    const cases: [string, Parameters<typeof fake>[1], string][] = [
      ["clm", { compiled: "nojob compile" }, "compile"], ["silent", { compiled: null }, "timeout"], ["gone", { exitAtOnce: true }, "exited"], ["odd", { compiled: "what" }, "protocol"],
      ["long", { compiled: `nojob ${"x".repeat(100)}` }, "protocol"],
    ];
    for (const [name, o, why] of cases) {
      const k = fake(name, o);
      const j = await openWinJob({ helperPid: 1, spawn: k.open, readyMs: 300 });
      expect([name, j.job, j.why]).toEqual([name, false, why]);
      await poll(`${name}: the keeper killed`, () => !alive(k.child()?.pid), { ms: 5000 });
      expect([name, k.log().filter((l) => l.startsWith("join"))]).toEqual([name, []]);
    }
    expect(await openWinJob({ helperPid: 1, spawn: () => spawn(join(tmp, "no-such-powershell.exe"), [], { stdio: ["pipe", "pipe", "ignore"] }) })).toMatchObject({ job: false, why: "exited" });
    expect(await openWinJob({ helperPid: 1, spawn: () => { throw new Error("EACCES"); } })).toMatchObject({ job: false, why: "spawn" });
  });

  test("after `join`: its own refusal kills it; no answer or an odd one leaves it running (it may hold the helper in its job) until drop", async () => {
    const refused = fake("refused", { ready: "ready nojob assign-5" });
    expect(await openWinJob({ helperPid: 1, spawn: refused.open })).toMatchObject({ job: false, why: "assign-5" });
    await poll("the refusing keeper killed", () => !alive(refused.child()?.pid), { ms: 5000 });
    for (const [name, ready, why] of [["mute", null, "timeout"], ["odd-ready", "ready maybe", "protocol"]] as const) {
      const k = fake(name, { ready });
      const j = await openWinJob({ helperPid: 1, spawn: k.open, callMs: 300 });
      expect([name, j.job, j.why]).toEqual([name, false, why]);
      await Bun.sleep(50); // ("it stays": a fixed wait, coding rules §1)
      expect([name, alive(k.child()?.pid)]).toEqual([name, true]);
      j.drop();
      await poll(`${name}: dropped`, () => !alive(k.child()?.pid), { ms: 5000 });
    }
  });

  test("answers: a line that answers no question (a late one, a warning) passed over; one out of shape or late is none, and the next question is asked all the same; after close, none", async () => {
    const k = fake("shapes", { ready: "ready job", answers: { "start 1": `WARNING: something\r\nstart 9 ${T}\r\nstart 1 ${T}`, "start 2": "start 2 ../x", end: null, "start 3": `start 3 ${T}` } });
    const j = await openWinJob({ helperPid: 9, spawn: k.open, callMs: 300, endMs: 300 });
    expect([await j.start(1), await j.start(2), await j.end(), await j.start(3)]).toEqual([T, undefined, undefined, T]);
    j.close();
    expect([await j.end(), await j.start(4)]).toEqual([undefined, undefined]);
  });
});

describe("the keeper's script and command", () => {
  test("Windows PowerShell from SystemRoot, no profile, its folder System32, its own modules only; the script sent whole as -EncodedCommand (UTF-16LE base64)", () => {
    const c = keeperCommand("D:\\Win", { Path: "D:\\Win\\system32", psmodulepath: "C:\\Users\\u\\Documents\\WindowsPowerShell\\Modules", TEMP: "C:\\t" });
    expect([c.file, c.args.slice(0, -1), c.cwd]).toEqual(["D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand"], "D:\\Win\\System32"]);
    expect(c.env).toEqual({ Path: "D:\\Win\\system32", TEMP: "C:\\t", PSModulePath: "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\Modules" });
    expect(Buffer.from(c.args.at(-1)!, "base64").toString("utf16le")).toBe(WIN_KEEPER_SCRIPT);
    // (the Windows command line's 32767 characters, with room)
    expect(c.args.at(-1)!.length).toBeLessThan(24_000);
  });

  test("the script: fixed (the helper's PID read from its stdin, digits only, after it compiled), the job's limits, the end that spares the helper and stops new processes first", () => {
    const s = WIN_KEEPER_SCRIPT;
    for (const part of ["'^join ([0-9]{1,10})$'", "KILL_ON_JOB_CLOSE", "ACTIVE_PROCESS", "IsProcessInJob", "TerminateProcess", "AssignProcessToJobObject", "Say 'compiled'", "Say 'nojob compile'", "ready job", "ready nojob", "Win32_Process", "-OperationTimeoutSec 5", "ToString('o')"]) {
      expect([part, s.includes(part)]).toEqual([part, true]);
    }
    expect(s.indexOf("Say 'compiled'")).toBeLessThan(s.indexOf("$i.ReadLine()"));
    // nothing of the environment or of a run is read into it: no $env:, no argument
    expect([/\$env:/i.test(s), /\$args/i.test(s), /Invoke-Expression|iex /i.test(s)]).toEqual([false, false, false]);
  });
});
