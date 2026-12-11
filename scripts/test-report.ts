// (Stage 11.8u, FX10) What a run of a few test files leaves: `bun run t` (scripts/test-files.ts) and `bun run related
// --run` (scripts/related-tests.ts) once kept their output only on the terminal, and a failure that came now and then was
// lost with it (wave 11.7: three times). Each of their runs now leaves, in REPORTS beside the whole suite's (scripts/
// test-run.ts: last.xml, last-serial.xml, ...), the junit report of each bun test run (<prefix>.xml, <prefix>-serial.xml
// for the --isolate one, <prefix>-e2e.xml for the e2e modules; prefix last-t, last-related) and last-failures.txt: the
// failed files' parts of the run's output (their logs, the failing line, the assertion's diff) and the run's end. Each
// run rewrites them (its own reports removed first; last-failures.txt emptied when it passed) and, when it failed, its
// last line names that file. `bun run related --failed` reads every report there (lastFailed).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cappedCommand, runPlan } from "./capped.ts";

/** Where the junit reports go (inside node_modules: never committed, never under tests/). */
export const REPORTS = join(import.meta.dir, "..", "node_modules", ".cache", "piayn-test");
/** The readable failures of the last `bun run t` / `related --run`, in REPORTS. */
export const FAILURES = "last-failures.txt";
/** How many lines of a run's end last-failures.txt keeps when bun's summary is not found (it ended before its tests). */
const TAIL = 200;
// (under GitHub Actions bun writes a file's header as `::group::tests/x.test.ts:` and ends its part with `::endgroup::`)
const HEADER = /^(?:::group::)?(?:\.\/)?(tests\/\S+\.test\.tsx?):$/, SUMMARY = /^ *\d+ (pass|fail|skip|todo)$|^\d+ tests? failed:$/;
const END = /^::endgroup::$/;

/** The test files the junit reports name as failed (top-level suites: one per file). */
export function failedFiles(...xml: string[]): string[] {
  const out = new Set<string>();
  for (const x of xml) for (const m of x.matchAll(/<testsuite name="(tests\/[^"]+)" file="\1"[^>]*?\bfailures="(\d+)"/g)) if (Number(m[2]) > 0) out.add(m[1]!);
  return [...out].sort();
}

/** The files that failed in the last runs whose reports are in `dir`: the whole suite's, `bun run t`'s, `related --run`'s. */
export function lastFailed(dir = REPORTS): string[] {
  const xml = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^last(-[\w-]+)?\.xml$/.test(f)).sort().map((f) => readFileSync(join(dir, f), "utf8"));
  return failedFiles(...xml);
}

/** A bun test run's report name: <prefix>.xml; -serial for the --isolate run, -e2e for the e2e modules'. */
export const reportName = (prefix: string, argv: string[]) =>
  `${prefix}${argv.includes("--isolate") ? "-serial" : argv.includes("tests/e2e-") ? "-e2e" : ""}.xml`;

/**
 * The parts of a run's output for `files`: from a file's header line (`tests/x.test.ts:`) to the next header, the end of
 * its group (GitHub Actions) or bun's summary (`2 tests failed:`, ` 3 pass`), each under its file's name; then the run's end: from the summary after the last
 * header on (the cap's lines too), or its last TAIL lines without one. Colors removed. (bun --parallel prints a
 * worker's console lines as they come, its results by file: another file's log line may fall in a part.)
 */
export function failureText(out: string, files: string[]): string {
  const lines = out.replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  const parts = new Map<string, string[]>();
  let cur: string[] | null = null, last = 0;
  lines.forEach((l, i) => {
    const h = HEADER.exec(l);
    if (h) { cur = files.includes(h[1]!) ? (parts.get(h[1]!) ?? parts.set(h[1]!, []).get(h[1]!)!) : null; last = i; }
    else if (SUMMARY.test(l) || END.test(l)) cur = null;
    else cur?.push(l);
  });
  const at = lines.findIndex((l, i) => i > last && SUMMARY.test(l));
  const end = (at >= 0 ? lines.slice(at) : lines.slice(-TAIL)).join("\n").trim();
  return [...[...parts].map(([f, ls]) => `==== ${f}\n${ls.join("\n").trim()}`), `==== the run's end\n${end}`].join("\n\n");
}

export type Run = { argv: string[]; env: Record<string, string | undefined> };

/**
 * Runs `bun test` runs (argv after bun) one after another, each capped (scripts/capped.ts) with its output shown and
 * kept, until one fails; leaves the reports (prefix: last-t, last-related) and FAILURES in `dir`. The first failure's
 * exit code, 0 when all passed.
 */
export async function runReported(prefix: string, runs: Run[], cwd?: string, dir = REPORTS, show: (s: string) => void = (s) => process.stderr.write(s)): Promise<number> {
  mkdirSync(dir, { recursive: true });
  const own = new RegExp(`^${prefix}(-[\\w-]+)?\\.xml$`);
  for (const f of readdirSync(dir)) if (own.test(f)) rmSync(join(dir, f), { force: true }); // (never a former run's)
  const failures = join(dir, FAILURES);
  for (const r of runs) {
    const name = reportName(prefix, r.argv);
    // shortcut: a caller's own --reporter / --reporter-outfile goes to bun beside these: the report may then not be kept
    const argv = [...r.argv, "--reporter=junit", `--reporter-outfile=${join(dir, name)}`];
    let out = "";
    const code = await runPlan(cappedCommand([process.execPath, ...argv], r.env), cwd, (s) => { show(s); out += s; });
    if (code === 0) continue;
    const xml = existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
    writeFileSync(failures, `$ bun ${argv.join(" ")}\n(exit ${code}, ${new Date().toISOString()}; cwd ${cwd ?? process.cwd()})\n\n${failureText(out, failedFiles(xml))}\n`);
    show(`\nfailures: ${failures}\n`);
    return code;
  }
  writeFileSync(failures, "");
  return 0;
}
