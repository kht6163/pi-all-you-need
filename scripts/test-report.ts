// (Stage 11.8u, FX10) What a run of a few test files leaves: `bun run t` (scripts/test-files.ts) and `bun run related
// --run` (scripts/related-tests.ts) once kept their output only on the terminal, and a failure that came now and then was
// lost with it (wave 11.7: three times). Each of their runs now leaves, in REPORTS beside the whole suite's (scripts/
// test-run.ts: last.xml, last-serial.xml, ...), the junit report of each bun test run (<prefix>.xml, <prefix>-serial.xml
// for the --isolate one, <prefix>-e2e.xml for the e2e modules; prefix last-t, last-related) and last-failures.txt: the
// failed files' parts of the run's output (their logs, the failing line, the assertion's diff) and the run's end. Each
// run rewrites them (its own reports removed first; last-failures.txt emptied when it passed) and, when it failed, its
// last line names that file. `bun run related --failed` reads every report there (lastFailed).
// (Stage 12.4c, D634) Each run has TMPDIR a fresh folder under /tmp (tmpfs on Linux here), as `bun run test`'s steps
// (scripts/test-run.ts), which must be empty at its end: before, these runs took the caller's TMPDIR — an agent's
// <project>/.piayn/tmp/<session>, on the disk (one tests/supervise.test.ts run wrote 3.7 MB of test homes there). And
// bun's runtime transpiler cache goes to /tmp too (ramCacheEnv): the whole suite rewrote about 2,000 of its entries
// (78 MB, 89% of what a run wrote to the disk) in ~/.bun/install/cache/@t@ each time.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs";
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
const END = /^::endgroup::$/, RESULT = /^\((pass|skip|todo)\) /;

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
 * its group (GitHub Actions) or bun's summary (`2 tests failed:`, ` 3 pass`), each under its file's name; then the lines
 * printed after the first of those parts ended that are in no such part (other files' logs, lines after a group), but
 * bun's result lines; then the run's end: from the summary after the last header on (the cap's lines too), or its last
 * TAIL lines without one. Colors removed. (bun --parallel: a worker's console output comes on its own pipe, its results
 * on another; the coordinator prints the output it has with the worker's next result, under that result's file. Read
 * after a file's end, the file's last lines go with the worker's next file or, at its exit, after every part (under no
 * header, or the last one printed): no line says whose it is, but a file's lines are never printed before its part ends.)
 */
export function failureText(out: string, files: string[]): string {
  const lines = out.replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  const parts = new Map<string, string[]>(), ends = new Map<string, number>(), other: [number, string][] = [];
  let cur: string | null = null, last = 0;
  lines.forEach((l, i) => {
    const h = HEADER.exec(l);
    if (h) { cur = files.includes(h[1]!) ? h[1]! : null; last = i; if (cur) { parts.has(cur) || parts.set(cur, []); ends.set(cur, i); } }
    else if (SUMMARY.test(l) || END.test(l)) cur = null;
    else if (cur) { parts.get(cur)!.push(l); ends.set(cur, i); }
    else if (l.trim() && !RESULT.test(l)) other.push([i, l]);
  });
  const at = lines.findIndex((l, i) => i > last && SUMMARY.test(l));
  const end = (at >= 0 ? lines.slice(at) : lines.slice(-TAIL)).join("\n").trim();
  const after = Math.min(...ends.values()), late = other.filter(([i]) => i > after && (at < 0 || i < at)).map(([, l]) => l);
  return [...[...parts].map(([f, ls]) => `==== ${f}\n${ls.join("\n").trim()}`),
    ...late.length ? [`==== printed after the failed files' parts (bun --parallel may print a file's last console lines with the worker's next file or after every part)\n${late.join("\n")}`] : [],
    `==== the run's end\n${end}`].join("\n\n");
}

/** What is in `dir`, three levels down at most, `max` paths at most (relative to it). */
export function listing(dir: string, max = 20): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string, depth: number) => {
    let names: string[];
    try { names = readdirSync(d).sort(); } catch { return; }
    for (const n of names) {
      if (out.length >= max) return;
      out.push(rel + n);
      if (depth < 3) walk(join(d, n), `${rel}${n}/`, depth + 1);
    }
  };
  walk(dir, "", 1);
  return out;
}

/**
 * What is left in `dir` at the end of a run: [] when it is empty, and still empty `againMs` later (a writer that comes
 * late). A folder that is not yet empty gets `waitMs` (a child still removing its own files).
 */
export async function leftAtEnd(dir: string, waitMs = 5000, againMs = 1000): Promise<string[]> {
  const until = Date.now() + waitMs;
  while (listing(dir, 1).length && Date.now() < until) await Bun.sleep(100);
  if (!listing(dir, 1).length) await Bun.sleep(againMs);
  return listing(dir);
}

/** The line a run fails with when its TMPDIR is not empty at its end. */
export const leftText = (tmp: string, left: string[]) =>
  `\nThe run's TMPDIR (${tmp}) is not empty at its end: a test or a child of it wrote there after its teardown.\n  ${left.join("\n  ")}`;

const TMPFS_MAGIC = 0x01021994;

/**
 * (Stage 12.4c, D634) The test runs' bun runtime transpiler cache: /tmp/piayn-bun-transpiler-<uid> when /tmp is a tmpfs
 * (in memory: gone at a reboot, the next run fills it again — measured: a cold full run no slower, 181 s against 186
 * warm; 54 MB of memory) and the folder is this
 * user's own (made 700; a folder someone else made there is not used). Unchanged when the caller set
 * BUN_RUNTIME_TRANSPILER_CACHE_PATH (the test servers' own, tests/helpers/server.ts TEST_TRANSPILER_CACHE) or /tmp is
 * on a disk (a Mac, CI): bun's default then, ~/.bun/install/cache/@t@.
 */
export function ramCacheEnv(env: Record<string, string | undefined>, tmp = "/tmp"): Record<string, string | undefined> {
  if (env.BUN_RUNTIME_TRANSPILER_CACHE_PATH !== undefined) return env;
  const dir = join(tmp, `piayn-bun-transpiler-${process.getuid?.() ?? "u"}`);
  try {
    if (statfsSync(tmp).type !== TMPFS_MAGIC) return env;
    try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    const s = lstatSync(dir);
    if (!s.isDirectory() || s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0) return env;
  } catch {
    return env;
  }
  return { ...env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: dir };
}

/**
 * Removes the cache's entries not read for `days` (atime: tmpfs keeps relatime, so a read moves it at least daily):
 * in memory, the entries of sources that changed since would otherwise stay until a reboot (the disk's @t@ had 1.7 GB
 * of them after four months). Called by the whole suite's run once.
 */
export function pruneCache(dir: string | undefined, days = 3, now = Date.now()): number {
  if (!dir) return 0;
  let gone = 0;
  let names: string[];
  try { names = readdirSync(dir); } catch { return 0; }
  for (const n of names) {
    try {
      const s = lstatSync(join(dir, n));
      if (s.isFile() && now - s.atimeMs > days * 86_400_000) { rmSync(join(dir, n), { force: true }); gone++; }
    } catch { /* (gone meanwhile) */ }
  }
  return gone;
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
    const tmp = mkdtempSync("/tmp/p");
    let code: number;
    try {
      code = await runPlan(cappedCommand([process.execPath, ...argv], { ...ramCacheEnv(r.env), TMPDIR: tmp }), cwd, (s) => { show(s); out += s; });
      if (code === 0) {
        const left = await leftAtEnd(tmp);
        if (left.length) { show(`${leftText(tmp, left)}\n`); out += leftText(tmp, left); code = 1; }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    if (code === 0) continue;
    const xml = existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
    writeFileSync(failures, `$ bun ${argv.join(" ")}\n(exit ${code}, ${new Date().toISOString()}; cwd ${cwd ?? process.cwd()})\n\n${failureText(out, failedFiles(xml))}\n`);
    show(`\nfailures: ${failures}\n`);
    return code;
  }
  writeFileSync(failures, "");
  return 0;
}
