// What the server starts for a project dies with the server (Stage 6.4a, D351; Stage 5.8g's sandbox-pdeath.test.ts for
// the bwrap sandboxes before): every command goes through the project's shell script, which execs the command under
// setpriv --pdeathsig KILL (src/host-shell.ts hostShellScript), so a server killed outright (SIGKILL: no stop() runs)
// takes the command with it — run(), spawnLong() and the bash tool's shell. A stand-in server
// (tests/fixtures/host-stand-in.ts) starts each kind the way the server does; once the command runs (whatever armed
// the signal has run), the stand-in is SIGKILLed and the command must go too. What leaves the leader (a background
// child, a setsid daemon) is the reapers' (src/reap.ts) and, in the service, its cgroup's (D350). Run:
//   bun test tests/host-pdeath.test.ts
import { afterAll, describe, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = tmpHome("piayn-pdeath-");

/** The live `sleep <arg>` process, or undefined. */
function sleeping(arg: string): number | undefined {
  for (const n of readdirSync("/proc")) {
    if (!/^\d+$/.test(n)) continue;
    try {
      if (readFileSync(`/proc/${n}/cmdline`, "utf8") !== `sleep\0${arg}\0`) continue;
      if (/^\S+ \(.*\) Z/.test(readFileSync(`/proc/${n}/stat`, "utf8"))) continue;
      return Number(n);
    } catch {} // gone meanwhile
  }
  return undefined;
}

const marks: string[] = [];
// a failing test's survivor (by its argument now: the pid of one that went may be another process's by then)
afterAll(() => { for (const m of marks) { const pid = sleeping(m); if (pid) try { process.kill(pid, "SIGKILL"); } catch {} } });

describe.skipIf(!existsSync("/usr/bin/setpriv"))("the server killed right after it starts a command", () => {
  for (const kind of ["run", "long", "shell"]) test(`${kind}: the command dies with it`, async () => {
    const runDir = join(tmp, kind, "run"), folder = join(tmp, kind, "proj");
    mkdirSync(runDir, { recursive: true });
    mkdirSync(folder, { recursive: true });
    const tag = `${TAG}${["run", "long", "shell"].indexOf(kind)}`;
    marks.push(`600.${tag}`);
    const server = Bun.spawn([process.execPath, join(ROOT, "tests/fixtures/host-stand-in.ts"), kind, runDir, folder, tag], { env: { ...process.env }, stdout: "ignore", stderr: "ignore" });
    // running: whatever arms the signal in front of it has run
    try { await poll(`${kind}: the command`, () => sleeping(`600.${tag}`)); } finally { server.kill("SIGKILL"); }
    await server.exited;
    await poll(`${kind}: the command gone with its server`, () => !sleeping(`600.${tag}`), { ms: 5000, last: () => sleeping(`600.${tag}`) });
  }, 20_000);
});
