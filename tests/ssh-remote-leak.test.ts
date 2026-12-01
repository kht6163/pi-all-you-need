// (Stage 6.5n, D354) tests/ssh-remote.test.ts leaves nothing in the temp folder: the whole file (its first test alone
// does not leave the folder: what its teardown runs then never reaches the fake ssh) in a bun of its own with TMPDIR a
// folder of this test's, which must be empty once that run has ended and a while after. Before the fix its server's teardown
// ran the fake ssh (a bun script) after tmpHome had removed the folder, and bun's transpiler cache recreated
// <tmp>/piayn-ssh-remote-*/home/test-host-home/.bun/install/cache/@t@ (one such folder left per run since Stage 6.3a).
// Run: bun test tests/ssh-remote-leak.test.ts
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";

describe("tests/ssh-remote.test.ts in a temp folder of its own", () => {
  test("its run leaves nothing there (the server stops before the folder goes)", async () => {
    // a short folder (the fake ssh's control sockets live below it), removed here whatever happens
    const tmp = mkdtempSync("/tmp/pq-");
    // (its servers die with it: tests/helpers/server.ts starts each under setpriv --pdeathsig; killed after 100 s, before
    // this test's own limit, so the folder is still removed below)
    const p = Bun.spawn([process.execPath, "test", "tests/ssh-remote.test.ts"], {
      cwd: ROOT, env: { ...process.env, TMPDIR: tmp, PIAYN_TEST_PORT: "" }, stdout: "pipe", stderr: "pipe",
    });
    const limit = setTimeout(() => p.kill("SIGKILL"), 100_000);
    try {
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      const said = `${out}\n${err}`;
      expect([code, /\b0 fail\b/.test(said), /\b[1-9]\d* pass\b/.test(said)]).toEqual([0, true, true]);
      // (a writer that comes late: the folder stays empty for a while after the run)
      await Bun.sleep(1500);
      expect(readdirSync(tmp)).toEqual([]);
    } finally {
      clearTimeout(limit);
      p.kill("SIGKILL");
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 120_000);
});
