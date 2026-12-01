// Every bwrap the server starts dies with the server from the start (Stage 5.8g, D314): setpriv --pdeathsig KILL in
// front of it (src/host-shell.ts pdeathPrefix) for run(), spawnLong(), the file helper and the bash tool's shell script.
// bwrap's own --die-with-parent arms the signal only after its clone(): a server killed in the first millisecond or
// two (longer under load) left the whole sandbox, its command too, running with PPID 1. The proof without that race: a
// fake bwrap (PIAYN_BWRAP) that never arms anything, started by a stand-in server (tests/fixtures/sandbox-stand-in.ts)
// the way the server starts each kind; once the fake has been exec'd (whatever was in front of it has run), the
// stand-in is SIGKILLed and the fake must go too. With the code before (no setpriv) it lives on (PPID 1). What setpriv
// cannot cover (the sandbox's pid 1 while bwrap sets up) is the next start's (tests/sandbox-orphans.test.ts). Run:
//   bun test tests/sandbox-pdeath.test.ts
import { afterAll, describe, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = tmpHome("piayn-pdeath-");

/** The live process whose argv[0] is `name` (a fake bwrap after its exec), or undefined. */
function named(name: string): { pid: number; ppid: number } | undefined {
  for (const n of readdirSync("/proc")) {
    if (!/^\d+$/.test(n)) continue;
    try {
      if (readFileSync(`/proc/${n}/cmdline`, "utf8").split("\0")[0] !== name) continue;
      const st = readFileSync(`/proc/${n}/stat`, "utf8");
      return { pid: Number(n), ppid: Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]) };
    } catch {} // gone meanwhile
  }
  return undefined;
}

const fakes: string[] = [];
// a failing test's survivor (by its name now: the pid of one that went may be another process's by then)
afterAll(() => { for (const name of fakes) { const f = named(name); if (f) try { process.kill(f.pid, "SIGKILL"); } catch {} } });

describe.skipIf(!existsSync("/usr/bin/setpriv"))("the server killed right after it starts a sandbox", () => {
  for (const kind of ["run", "long", "helper", "shell"]) test(`${kind}: the program started in bwrap's place dies with it`, async () => {
    const name = `fakebwrap.${TAG}.${kind}`;
    const fake = join(tmp, `bwrap-${kind}`);
    // a bwrap that only waits, its argv[0] saying which one; it never arms a parent-death signal of its own
    writeFileSync(fake, `#!/bin/bash\nexec -a ${name} /usr/bin/sleep 600\n`, { mode: 0o700 });
    const runDir = join(tmp, kind, "run"), folder = join(tmp, kind, "proj");
    mkdirSync(runDir, { recursive: true });
    mkdirSync(folder, { recursive: true });
    const server = Bun.spawn([process.execPath, join(ROOT, "tests/fixtures/sandbox-stand-in.ts"), kind, runDir, folder, TAG],
      { env: { ...process.env, PIAYN_BWRAP: fake }, stdout: "ignore", stderr: "ignore" });
    // exec'd: whatever arms the signal in front of it has run
    fakes.push(name);
    try { await poll(`${kind}: the fake bwrap`, () => named(name)); } finally { server.kill("SIGKILL"); }
    await server.exited;
    await poll(`${kind}: the fake bwrap gone with its server`, () => !named(name), { ms: 5000, last: () => named(name) });
  }, 20_000);
});
