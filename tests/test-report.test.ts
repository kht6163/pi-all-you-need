// Stage 11.8u (FX10): scripts/test-report.ts — what `bun run t` and `bun run related --run` leave of a run (junit reports
// and last-failures.txt in node_modules/.cache/piayn-test/), and `related --failed` reading them. The real check runs bun
// test on a failing file it writes in its own folder (a tests/ of its own: the reports name files as bun does there).
// Run: bun run t tests/test-report.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statfsSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { failureText, FAILURES, lastFailed, pruneCache, ramCacheEnv, reportName, runReported } from "../scripts/test-report.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-test-report-");

describe("scripts/test-report.ts", () => {
  test("reportName: the run's own, -serial for --isolate, -e2e for the e2e modules", () => {
    expect([reportName("last-t", ["test", "--parallel=8", "tests/a.test.ts"]), reportName("last-t", ["test", "--isolate", "x.serial.test.ts"]),
      reportName("last-related", ["test", "--parallel=3", "tests/e2e-", "-t", "x"])]).toEqual(["last-t.xml", "last-t-serial.xml", "last-related-e2e.xml"]);
  });

  test("failureText: the failed files' parts (header to the next header or the summary), colors removed, then the run's end", () => {
    const out = ["bun test v1", "", "tests/a.test.ts:", "log of a", "(pass) a", "", "./tests/b.test.ts:", "\x1b[31mlog before\x1b[0m", "error: boom", "(fail) b",
      "", "tests/a.test.ts:", "more of a", "", " 1 pass", " 1 fail", "Ran 2 tests across 2 files."].join("\n");
    const t = failureText(out, ["tests/b.test.ts"]);
    expect(t).toStartWith("==== tests/b.test.ts\nlog before\nerror: boom\n(fail) b\n\n==== printed after the failed files' parts");
    expect(t).not.toContain("log of a"); // (before b's part ended: a's)
    expect(t).toContain("every part)\nmore of a\n\n==== the run's end\n"); // (after it: may be b's last lines)
    expect(t).toEndWith("Ran 2 tests across 2 files.");
    // (under GitHub Actions — GITHUB_ACTIONS set, also for the bun this file starts: a file's part is a ::group::)
    const ci = ["bun test v1", "", "::group::tests/a.test.ts:", "log of a", "(pass) a", "", "::endgroup::", "", "::group::tests/b.test.ts:",
      "log before", "::error file=tests/b.test.ts,line=3::boom", "(fail) b", "", "::endgroup::", "", " 1 pass", " 1 fail"].join("\n");
    expect(failureText(ci, ["tests/b.test.ts"])).toBe("==== tests/b.test.ts\nlog before\n::error file=tests/b.test.ts,line=3::boom\n(fail) b\n\n==== the run's end\n1 pass\n 1 fail");
    // (bun --parallel prints a worker's output with its next result; read after the file's end, a file's last lines go with the
    // worker's next file or, at its exit, after every part — kept apart, never in another file's part, never lost)
    const late = ["bun test v1", "", "::group::tests/a.test.ts:", "log of a", "(pass) a", "", "::endgroup::", "", "::group::tests/b.test.ts:", "(fail) b",
      "", "::endgroup::", "", "::group::tests/c.test.ts:", "late of b", "(pass) c", "", "::endgroup::", "after b failed", "", " 1 pass", " 1 fail"].join("\n");
    expect(failureText(late, ["tests/b.test.ts"])).toBe("==== tests/b.test.ts\n(fail) b\n\n==== printed after the failed files' parts (bun --parallel may print a file's last"
      + " console lines with the worker's next file or after every part)\nlate of b\nafter b failed\n\n==== the run's end\n1 pass\n 1 fail");
    // (no file found: the end alone)
    expect(failureText("crashed\n", [])).toBe("==== the run's end\ncrashed");
  });

  test("a failing run leaves its report and the failed file's output; related --failed reads it; a passing run empties the failures", async () => {
    const cwd = join(tmp, "p"), dir = join(tmp, "reports");
    mkdirSync(join(cwd, "tests"), { recursive: true });
    writeFileSync(join(cwd, "tests", "a.test.ts"), `import { expect, test } from "bun:test";\ntest("a", () => { console.log("the log of a"); expect(1).toBe(1); });\n`);
    writeFileSync(join(cwd, "tests", "b.test.ts"), `import { expect, test } from "bun:test";\ntest("b ok", () => { console.log("before b fails"); });\n`
      + `test("b fails", () => { expect({ n: 1 }).toEqual({ n: 2 }); });\ntest("b after", () => { console.log("after b failed"); });\n`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "last-t-serial.xml"), "a former run's"); // (removed: not this run's)
    writeFileSync(join(dir, "last.xml"), `<testsuite name="tests/c.test.ts" file="tests/c.test.ts" tests="1" failures="1">`); // (the whole suite's: kept)
    const env = { ...process.env, PIAYN_TEST_CAPPED: "1" }; // (already in this run's cap)
    let shown = "";
    const code = await runReported("last-t", [{ argv: ["test", "--parallel=2", "tests/a.test.ts", "tests/b.test.ts"], env }], cwd, dir, (s) => { shown += s; });
    expect(code).toBe(1);
    expect(readdirSync(dir).sort()).toEqual(["last-failures.txt", "last-t.xml", "last.xml"]);
    expect(lastFailed(dir)).toEqual(["tests/b.test.ts", "tests/c.test.ts"]);
    const f = readFileSync(join(dir, FAILURES), "utf8");
    for (const s of ["==== tests/b.test.ts", "before b fails", "(fail) b fails", "- Expected", "after b failed", "--reporter=junit"]) expect([s, f.includes(s)]).toEqual([s, true]);
    // (b's last console line may come after b's part — after its ::endgroup:: under GitHub Actions: kept all the same;
    // a's console line may fall in b's part: bun --parallel prints them as they come; bun's result lines of a are never kept)
    expect(f).not.toContain("(pass) a [");
    expect(shown).toContain("the log of a"); // (the run's whole output was shown as it came)
    expect(shown.trim().split("\n").at(-1)).toBe(`failures: ${join(dir, FAILURES)}`);

    const ok = await runReported("last-t", [{ argv: ["test", "--parallel=2", "tests/a.test.ts"], env }], cwd, dir, () => {});
    expect([ok, readFileSync(join(dir, FAILURES), "utf8"), existsSync(join(dir, "last-t.xml")), lastFailed(dir)]).toEqual([0, "", true, ["tests/c.test.ts"]]);

    // (Stage 12.4c, D634) each run in a fresh TMPDIR under /tmp (not the caller's), removed after it; one left not empty fails the run
    writeFileSync(join(cwd, "tests", "d.test.ts"), `import { test } from "bun:test";\nimport { writeFileSync } from "node:fs";\n`
      + `test("d", () => { console.log("TMPDIR=" + process.env.TMPDIR); writeFileSync(process.env.TMPDIR + "/left-by-d", ""); });\n`);
    shown = "";
    const left = await runReported("last-t", [{ argv: ["test", "--parallel=2", "tests/d.test.ts"], env: { ...env, TMPDIR: tmp } }], cwd, dir, (s) => { shown += s; });
    const used = /TMPDIR=(\S+)/.exec(shown)?.[1] ?? "";
    expect([left, used.startsWith("/tmp/p"), existsSync(used)]).toEqual([1, true, false]);
    expect(shown).toContain(`The run's TMPDIR (${used}) is not empty at its end`);
    expect(readFileSync(join(dir, FAILURES), "utf8")).toContain("left-by-d");
  }, 30_000);

  test("ramCacheEnv: bun's transpiler cache in a 700 folder of this user's on a tmpfs; the caller's own kept; none on a disk or in a folder open to others; pruneCache removes entries not read for days", () => {
    const tmpfs = (d: string) => statfsSync(d).type === 0x01021994;
    const own = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/x" };
    expect(ramCacheEnv(own, tmp)).toBe(own);
    if (!tmpfs(import.meta.dir)) expect(ramCacheEnv({ A: "1" }, import.meta.dir)).toEqual({ A: "1" }); // (the checkout: a disk)
    if (tmpfs(tmp)) { // (this run's TMPDIR: /tmp, a tmpfs on Linux here; not on a Mac)
      const ok = join(tmp, "ok"), open = join(tmp, "open"), name = `piayn-bun-transpiler-${process.getuid!()}`;
      mkdirSync(ok); mkdirSync(join(open, name), { recursive: true, mode: 0o755 });
      const e = ramCacheEnv({ A: "1" }, ok);
      expect([e, statSync(join(ok, name)).mode & 0o777]).toEqual([{ A: "1", BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(ok, name) }, 0o700]);
      expect(ramCacheEnv({ A: "1" }, open)).toEqual({ A: "1" });
    }
    const c = join(tmp, "cache");
    mkdirSync(c);
    writeFileSync(join(c, "old.pile"), ""); writeFileSync(join(c, "new.pile"), "");
    const day = 86_400_000, now = Date.now();
    utimesSync(join(c, "old.pile"), (now - 4 * day) / 1000, now / 1000);
    expect([pruneCache(c, 3, now), readdirSync(c), pruneCache(undefined), pruneCache(join(tmp, "none"))]).toEqual([1, ["new.pile"], 0, 0]);
  });
});
