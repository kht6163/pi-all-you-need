// What the server starts for a project dies with the server (Stage 6.4a, D351; Stage 5.8g's sandbox-pdeath.test.ts for
// the bwrap sandboxes before): every command goes through the project's shell script, and a server killed outright
// (SIGKILL: no stop() runs) takes the command with it — run(), spawnLong() and the bash tool's shell, through the
// server's lifeline since Stage 10.5b (D512: src/lifeline.ts; a parent-death signal before, Linux only); and (Stage 6.4b)
// a file helper of the one pool (src/fs-pool.ts hostHelper) — since Stage 10.5b c2 one stuck so that it does not end
// by itself (the stand-in's: deaf to the end of its input) through the lifeline's marker sweep. A stand-in server
// (tests/fixtures/host-stand-in.ts) starts each kind the way the server does; once the command runs (whatever armed
// the signal has run), the stand-in is SIGKILLed and the command must go too. What leaves the leader (a background
// child, a setsid daemon) is the reapers' (src/reap.ts) and, in the service, its cgroup's (D350). Run:
//   bun test tests/host-pdeath.test.ts
import { afterAll, describe, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = tmpHome("piayn-pdeath-");

/** The live process whose command line is `sleep <arg>`, or (`helper`) bun's with `arg` as its third word (after --no-env-file, Stage 7.3f), or undefined. */
function sleeping(arg: string, helper = false): number | undefined {
  for (const n of readdirSync("/proc")) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const cmd = readFileSync(`/proc/${n}/cmdline`, "utf8");
      if (helper ? cmd.split("\0")[2] !== arg : cmd !== `sleep\0${arg}\0`) continue;
      if (/^\S+ \(.*\) Z/.test(readFileSync(`/proc/${n}/stat`, "utf8"))) continue;
      return Number(n);
    } catch {} // gone meanwhile
  }
  return undefined;
}

const marks: [string, boolean][] = [];
// a failing test's survivor (by its argument now: the pid of one that went may be another process's by then)
afterAll(() => { for (const [m, helper] of marks) { const pid = sleeping(m, helper); if (pid) try { process.kill(pid, "SIGKILL"); } catch {} } });

describe("the server killed right after it starts a command", () => {
  for (const kind of ["run", "long", "shell", "helper"]) test(`${kind}: the command dies with it`, async () => {
    const runDir = join(tmp, kind, "run"), folder = join(tmp, kind, "proj");
    mkdirSync(runDir, { recursive: true });
    mkdirSync(folder, { recursive: true });
    const tag = `${TAG}${["run", "long", "shell", "helper"].indexOf(kind)}`;
    const helper = kind === "helper", mark = helper ? join(runDir, "fs-helper.js") : `600.${tag}`;
    marks.push([mark, helper]);
    const server = Bun.spawn([process.execPath, join(ROOT, "tests/fixtures/host-stand-in.ts"), kind, runDir, folder, tag], { env: { ...process.env }, stdout: "ignore", stderr: "ignore" });
    // running (the helper: bun on its bundle): whatever arms the signal in front of it has run
    try { await poll(`${kind}: the command`, () => sleeping(mark, helper), { ms: 15_000 }); } finally { server.kill("SIGKILL"); }
    await server.exited;
    await poll(`${kind}: the command gone with its server`, () => !sleeping(mark, helper), { ms: 5000, last: () => sleeping(mark, helper) });
  }, 20_000);
});
