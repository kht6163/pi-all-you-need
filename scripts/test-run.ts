// `bun run test` (package.json; Stage 7.8g, D410): the whole suite. First every file but the *.serial.test.ts ones,
// --parallel (PIAYN_TEST_JOBS workers, 8 by default) with tests/timings.json (the slowest files start first; never
// rewritten by a run) and no pinned port (a pinned PIAYN_TEST_PORT, qa.sh's, shared by every worker would turn off the
// port retry and collide); then, when that passed, the *.serial.test.ts files on their own. Both run with TMPDIR a fresh
// folder of the run's (short: the fake ssh's control sockets live below it), which must be empty at the end: a test file
// or a child of it still writing there after its teardown fails the run, which says what is left (this replaced
// tests/ssh-remote-leak.test.ts, which checked it for tests/ssh-remote.test.ts alone; tests/helpers/preload.ts checks
// each file's own folders at its end). Each step leaves a junit report in node_modules/.cache/piayn-test/ (last.xml,
// last-serial.xml): `bun run related --failed` reads the failed files' names there.
// (Stage 8.1b, D414) Before the steps, the web build once (src/web-build.ts webBundle, its compressed forms too) into
// TEST_WEB_CACHE, named to every test server by PIAYN_WEB_CACHE (tests/helpers/server.ts serverEnv): no test server
// builds or compresses the bundle itself.
// (Stage 10.6o) PIAYN_TEST_IGNORE, a glob, leaves those files out of the first step too (CI's macOS job left the browser
// e2e out with it until Stage 10.6u; now nothing sets it there).
// (Stage 10.6u) PIAYN_TEST_E2E_APART=1: the browser e2e files (tests/e2e*.test.ts, E2E_APART) run in a step of their own
// after the others (the same --parallel), so no other file shares the machine with their Chromes and servers (CI's macOS
// job: 3 cores; there a 5 s hook or test of another file ran out while the three Chromes ran, .github/workflows/ci.yml).
// (Stage 10.6aw, D530) For CI's jobs that split the suite (.github/workflows/ci.yml): PIAYN_TEST_SHARD=k/n adds
// --shard=k/n to the parallel step (the one without the browser e2e when they are apart; bun splits the files left after
// --path-ignore-patterns, balanced by --timings), several ("1/3,2/3") one after the other, each its own step and report;
// PIAYN_TEST_SERIAL=0 leaves the serial step out; PIAYN_TEST_PART=e2e runs the browser e2e step alone (no serial),
// PIAYN_TEST_PART=main every step but it (both: the e2e apart, as PIAYN_TEST_E2E_APART=1). The jobs together run each
// file once: the e2e part, the main part's shards 1..n, the serial step in one of them.
// (Stage 10.6bc) For CI too: PIAYN_TEST_TIMINGS=<file> is the parallel steps' --timings instead of tests/timings.json
// (CI's own per system, tests/timings-ci-linux.json and -mac.json: what --shard balances by is the runner's times, not a
// developer's 8 jobs'); PIAYN_TEST_UPDATE_TIMINGS=1 has each parallel step write the times it measured (bun's
// --update-timings; a shard's files only) to <its report>.timings.json beside its report, which scripts/ci-timings.ts
// gathers from a run's artifacts into those files; PIAYN_TEST_KEEP_GOING=1 runs every step even after one failed (a
// flaky shard no longer hides the e2e and serial steps' results) and names the failed ones at the end, the exit code
// the first failure's. Without them a run is as before: the first failed step ends it.
// The bun is the one that runs this script: `bun run` runs it with its own binary (${npm_execpath:-bun}), not the first
// one on PATH.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { webBundle } from "../src/web-build.ts";

const ROOT = join(import.meta.dir, "..");
/** Where the junit reports go (inside node_modules: never committed, never under tests/). */
export const REPORTS = join(ROOT, "node_modules", ".cache", "piayn-test");

/** The web build's cache of the test servers (tests/helpers/server.ts TEST_WEB_CACHE: the same folder). */
export const TEST_WEB_CACHE = join(ROOT, "node_modules", ".cache", "piayn-web");

export type Step = { argv: string[]; env: Record<string, string | undefined> };

/** (Stage 10.6u) The browser e2e files: the glob the first step leaves out with PIAYN_TEST_E2E_APART, and their own step's path filter. */
export const E2E_APART = { glob: "**/e2e*.test.ts", filter: "tests/e2e" } as const;

/** (Stage 10.6aw) The shards PIAYN_TEST_SHARD names, in its order: "k/n", several with commas; [] when unset. A value not k/n (1 <= k <= n) throws. */
export function shardsOf(value: string | undefined): string[] {
  const out = (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const s of out) {
    const m = /^(\d+)\/(\d+)$/.exec(s);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) throw new Error(`PIAYN_TEST_SHARD: "${s}" is not k/n (1 <= k <= n)`);
  }
  return out;
}

/** A run's junit reports (in REPORTS): last.xml, last-e2e.xml, last-serial.xml, a further shard's last-<k>of<n>.xml. */
export const isReport = (name: string) => /^last(-[\w-]+)?\.xml$/.test(name);
/** (Stage 10.6bc) A parallel step's measured times with PIAYN_TEST_UPDATE_TIMINGS=1: its report's name, .timings.json for .xml. */
export const isTimings = (name: string) => /^last(-[\w-]+)?\.timings\.json$/.test(name);
/** The --timings file of the parallel steps: PIAYN_TEST_TIMINGS when set, else tests/timings.json. */
export const timingsOf = (env: Record<string, string | undefined>) => env.PIAYN_TEST_TIMINGS || "tests/timings.json";
/** A step's name in what a run says: its report's (last, last-2of3, last-e2e, last-serial). */
export const stepName = (s: Step) => (s.argv.find((a) => a.startsWith("--reporter-outfile="))?.split("/").pop() ?? "?").replace(/\.xml$/, "");

/**
 * The steps of a run: the bun to run, the caller's environment, the run's TMPDIR and the reports' folder. Two by default
 * (the parallel step, the serial one); the browser e2e in a step of their own after the parallel one with
 * PIAYN_TEST_E2E_APART=1 or PIAYN_TEST_PART; one parallel step per shard with PIAYN_TEST_SHARD (Stage 10.6aw).
 */
export function steps(bun: string, env: Record<string, string | undefined>, tmp: string, reports = REPORTS): Step[] {
  const jobs = env.PIAYN_TEST_JOBS || "8";
  const part = env.PIAYN_TEST_PART || "";
  if (part !== "" && part !== "e2e" && part !== "main") throw new Error(`PIAYN_TEST_PART: "${part}" is not e2e or main`);
  const apart = env.PIAYN_TEST_E2E_APART === "1" || part !== "";
  const own = env.PIAYN_TEST_IGNORE ? [`--path-ignore-patterns=${env.PIAYN_TEST_IGNORE}`] : [];
  const ignore = [...own, ...(apart ? [`--path-ignore-patterns=${E2E_APART.glob}`] : [])];
  const shards = shardsOf(env.PIAYN_TEST_SHARD);
  // (Stage 10.6bc) with PIAYN_TEST_UPDATE_TIMINGS=1 the first --timings is the step's own new file (bun writes the first
  // one; missing, it reads as empty) and the second the times it balances by (bun merges them)
  const timings = (report: string) => env.PIAYN_TEST_UPDATE_TIMINGS === "1"
    ? [`--timings=${join(reports, report.replace(/\.xml$/, ".timings.json"))}`, `--timings=${timingsOf(env)}`, "--update-timings"]
    : [`--timings=${timingsOf(env)}`];
  const par = (more: string[], report: string): Step => ({
    argv: [bun, "test", `--parallel=${jobs}`, ...timings(report), "--path-ignore-patterns=**/*.serial.test.ts", ...more,
      "--reporter=junit", `--reporter-outfile=${join(reports, report)}`],
    env: { PIAYN_WEB_CACHE: TEST_WEB_CACHE, ...env, PIAYN_TEST_PORT: "", TMPDIR: tmp },
  });
  const main = shards.length
    ? shards.map((s, i) => par([...ignore, `--shard=${s}`], i === 0 ? "last.xml" : `last-${s.replace("/", "of")}.xml`))
    : [par(ignore, "last.xml")];
  return [
    ...(part === "e2e" ? [] : main),
    ...(apart && part !== "main" ? [par([...own, E2E_APART.filter], "last-e2e.xml")] : []),
    ...(env.PIAYN_TEST_SERIAL === "0" || part === "e2e" ? [] : [
      { argv: [bun, "test", ".serial.test.ts", "--reporter=junit", `--reporter-outfile=${join(reports, "last-serial.xml")}`], env: { PIAYN_WEB_CACHE: TEST_WEB_CACHE, ...env, TMPDIR: tmp } },
    ]),
  ];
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

/**
 * Runs the steps one after the other in `cwd`: the first failure's exit code (0 when all passed) and the failed steps
 * (stepName, exit). The first failure ends the run unless `keepGoing` (PIAYN_TEST_KEEP_GOING=1, Stage 10.6bc).
 */
export async function runSteps(list: Step[], cwd: string, keepGoing: boolean, started: (c: ReturnType<typeof Bun.spawn>) => void = () => {}, stdio: "inherit" | "ignore" = "inherit"): Promise<{ code: number; failed: string[] }> {
  let code = 0;
  const failed: string[] = [];
  for (const s of list) {
    const child = Bun.spawn(s.argv, { cwd, env: s.env, stdio: ["inherit", stdio, stdio] });
    started(child);
    const c = await child.exited;
    if (c === 0) continue;
    if (code === 0) code = c;
    failed.push(`${stepName(s)} (exit ${c})`);
    if (!keepGoing) break;
  }
  return { code, failed };
}

if (import.meta.main) {
  mkdirSync(REPORTS, { recursive: true });
  for (const f of readdirSync(REPORTS)) if (isReport(f) || isTimings(f)) rmSync(join(REPORTS, f), { force: true }); // (never a former run's)
  if (process.env.PIAYN_TEST_TIMINGS && !existsSync(join(ROOT, process.env.PIAYN_TEST_TIMINGS))) {
    console.error(`PIAYN_TEST_TIMINGS: no file ${process.env.PIAYN_TEST_TIMINGS}`);
    process.exit(2);
  }
  const keepGoing = process.env.PIAYN_TEST_KEEP_GOING === "1";
  const tmp = mkdtempSync("/tmp/p");
  let child: ReturnType<typeof Bun.spawn> | undefined;
  const stop = (sig: NodeJS.Signals) => { child?.kill(sig); rmSync(tmp, { recursive: true, force: true }); process.exit(130); };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  let code = 0;
  try {
    const web = await webBundle({ root: ROOT, cacheRoot: process.env.PIAYN_WEB_CACHE || TEST_WEB_CACHE });
    await web.compressed;
    console.error(`web build: ${web.from}${web.ok ? "" : ` (failed: ${web.error})`}, ${web.ms} ms`);
    const ran = await runSteps(steps(process.execPath, process.env, tmp), ROOT, keepGoing, (c) => { child = c; });
    code = ran.code;
    const failed = ran.failed;
    if (failed.length && keepGoing) console.error(`\nPIAYN_TEST_KEEP_GOING: every step ran; failed: ${failed.join(", ")}`);
    if (code === 0) {
      const left = await leftAtEnd(tmp);
      if (left.length) {
        console.error(`\nThe run's TMPDIR (${tmp}) is not empty at its end: a test or a child of it wrote there after its teardown.\n  ${left.join("\n  ")}`);
        code = 1;
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (existsSync(tmp)) console.error(`(could not remove ${tmp})`);
  process.exit(code);
}
