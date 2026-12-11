// `bun run t <files> [-t <name>] [bun test options]` (Stage 11.6q, D580; D569 in part reversed): the run of a few test
// files while working (AGENTS 1b). The files run --parallel (PIAYN_TEST_JOBS, 8): each file in a fresh global and
// module registry as --isolate gives (bun 1.4.3: --parallel implies --isolate), but several at once — 87 web-* files
// 61 s --isolate, 9 s --parallel (wave 11.6, RV5 Should #1). The *.serial.test.ts files named (they time themselves)
// run after them, one after another with --isolate, as scripts/related-tests.ts testRuns does. Each run in its own
// memory-capped scope (scripts/capped.ts). (Stage 11.8u, FX10) Each leaves its junit report and, when it fails,
// last-failures.txt in node_modules/.cache/piayn-test/ (scripts/test-report.ts: last-t.xml, last-t-serial.xml).
// shortcut: a path filter that is not a .serial.test.ts file (`tests/`, `timing`) runs the serial files it reaches
// --parallel beside the others; name them to run them alone. With both runs each has --pass-with-no-tests (a -t that
// matches in one only); a -t that matches in neither then passes too, saying "matched 0 tests" twice.
import { runReported } from "./test-report.ts";

/** bun test's options whose value may be the next argument (`-t name`, `--timeout 9000`). */
const VALUED = new Set(["-t", "--test-name-pattern", "--timeout", "--rerun-each", "--retry", "--seed", "--reporter", "--reporter-outfile",
  "--coverage-reporter", "--coverage-dir", "--max-concurrency", "--path-ignore-patterns", "--preload", "--timings", "--shard"]);

/** The `bun test` argvs (after bun) for `bun run t`'s arguments: the options go to each run, the paths to theirs. */
export function tRuns(args: string[], jobs = "8"): string[][] {
  const opts: string[] = [], paths: string[] = [], serial: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("-")) { opts.push(a); if (VALUED.has(a) && i + 1 < args.length) opts.push(args[++i]!); }
    else (a.endsWith(".serial.test.ts") ? serial : paths).push(a);
  }
  if (!serial.length) return [["test", `--parallel=${jobs}`, ...opts, ...paths]];
  if (!paths.length) return [["test", "--isolate", ...opts, ...serial]];
  return [["test", `--parallel=${jobs}`, "--pass-with-no-tests", ...opts, ...paths], ["test", "--isolate", "--pass-with-no-tests", ...opts, ...serial]];
}

if (import.meta.main) {
  // (the --parallel run: no pinned port, as scripts/test-run.ts's parallel step)
  const runs = tRuns(process.argv.slice(2), process.env.PIAYN_TEST_JOBS || "8")
    .map((argv) => ({ argv, env: argv[1]!.startsWith("--parallel") ? { ...process.env, PIAYN_TEST_PORT: "" } : process.env }));
  process.exit(await runReported("last-t", runs));
}
