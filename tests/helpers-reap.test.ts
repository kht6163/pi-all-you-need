// (Stage 10.8b) The test helper's reap after a test server's exit (tests/helpers/server.ts reapAfterExit): when ps could
// not be used it said nothing and kept the pidfiles; now it says why in one line on stderr, reads again (REAP_AGAIN_MS)
// and says how that ended. Its first read is still at once (before a later await of `exited` goes on), stop() waits for
// the again-reads, and a reap that could read ps says nothing.
// Run: bun test tests/helpers-reap.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reapHostSessions, type Reaped } from "../src/reap.ts";
import { tmpHome } from "./helpers/env.ts";
import { REAP_AGAIN_MS, reapAfterExit } from "./helpers/server.ts";

const tmp = tmpHome("piayn-helpers-reap-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const exitedNow = () => ({ exited: Promise.resolve(0) });

describe("(Stage 10.8b) the helper's reap when ps cannot be used", () => {
  test("a real reap whose ps does not finish: the line says the home and why, two more reads, then still kept", async () => {
    const home = join(tmp, "a");
    const dir = join(home, "data", "run", "pgids", "host", "p1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "424242"), "424242\n");
    const lines: string[] = [];
    let reads = 0;
    const reap = (root: string) => { reads++; return reapHostSessions(root, { run: () => ({ status: null, stdout: "" }) as any }); };
    await reapAfterExit(exitedNow(), home, { reap, waits: [0, 0], write: (l) => lines.push(l) });
    expect(reads).toBe(3);
    expect(lines).toEqual([
      expect.stringMatching(new RegExp(`^piayn-test reap after a test server's exit \\(home ${home}\\): reap: ps unusable \\(\\S+ did not finish\\): 1 pidfile\\(s\\) kept — .*reading again 2 time\\(s\\)$`)),
      expect.stringMatching(/: still reap: ps unusable \(\S+ did not finish\): 1 pidfile\(s\) kept after 2 more read\(s\) — /),
    ]);
  });

  test("a partial table, then one that reads: the second line says the try and what it did; REAP_AGAIN_MS is 1 s, 1 s", async () => {
    const seq: Reaped[] = [
      { killed: [], pruned: 0, kept: "reap: ps unusable (ps printed 2 line(s) it could not read (a partial table)): 3 pidfile(s) kept" },
      { killed: [7, 8], pruned: 3 },
    ];
    const lines: string[] = [];
    let reads = 0;
    await reapAfterExit(exitedNow(), join(tmp, "b"), { reap: () => seq[reads++]!, waits: [0, 0], write: (l) => lines.push(l) });
    expect([reads, lines.length]).toEqual([2, 2]);
    expect(lines[0]).toContain("(a partial table)): 3 pidfile(s) kept");
    expect(lines[1]).toMatch(/: read on try 2 — killed 2, pruned 3$/);
    expect(REAP_AGAIN_MS).toEqual([1000, 1000]);
  });

  test("a reap that reads ps says nothing and reads once; its read is done before a later await of exited goes on; the promise waits for the again-reads", async () => {
    const lines: string[] = [];
    let reads = 0;
    const p = exitedNow();
    const done = reapAfterExit(p, join(tmp, "c"), { reap: () => { reads++; return { killed: [], pruned: 0 }; }, write: (l) => lines.push(l) });
    await p.exited;
    expect(reads).toBe(1);
    await done;
    expect([reads, lines]).toEqual([1, []]);
    // kept: the returned promise ends only after the waits
    let ended = false, k = 0;
    const slow = reapAfterExit(exitedNow(), join(tmp, "d"), { reap: () => ({ killed: [], pruned: 0, ...(k++ < 2 ? { kept: "x" } : {}) }), waits: [50, 50], write: () => {} });
    void slow.then(() => { ended = true; });
    await Bun.sleep(10);
    expect([ended, k]).toEqual([false, 1]);
    await slow;
    expect([ended, k]).toEqual([true, 3]);
  });
});
