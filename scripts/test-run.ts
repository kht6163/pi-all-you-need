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

/** The steps of a run (two, three with PIAYN_TEST_E2E_APART): the bun to run, the caller's environment, the run's TMPDIR and the reports' folder. */
export function steps(bun: string, env: Record<string, string | undefined>, tmp: string, reports = REPORTS): Step[] {
  const jobs = env.PIAYN_TEST_JOBS || "8";
  const apart = env.PIAYN_TEST_E2E_APART === "1";
  const ignore = [...(env.PIAYN_TEST_IGNORE ? [`--path-ignore-patterns=${env.PIAYN_TEST_IGNORE}`] : []), ...(apart ? [`--path-ignore-patterns=${E2E_APART.glob}`] : [])];
  const par = (more: string[], report: string): Step => ({
    argv: [bun, "test", `--parallel=${jobs}`, "--timings=tests/timings.json", "--path-ignore-patterns=**/*.serial.test.ts", ...more,
      "--reporter=junit", `--reporter-outfile=${join(reports, report)}`],
    env: { PIAYN_WEB_CACHE: TEST_WEB_CACHE, ...env, PIAYN_TEST_PORT: "", TMPDIR: tmp },
  });
  return [
    par(ignore, "last.xml"),
    ...(apart ? [par([...(env.PIAYN_TEST_IGNORE ? [`--path-ignore-patterns=${env.PIAYN_TEST_IGNORE}`] : []), E2E_APART.filter], "last-e2e.xml")] : []),
    { argv: [bun, "test", ".serial.test.ts", "--reporter=junit", `--reporter-outfile=${join(reports, "last-serial.xml")}`], env: { PIAYN_WEB_CACHE: TEST_WEB_CACHE, ...env, TMPDIR: tmp } },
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

if (import.meta.main) {
  mkdirSync(REPORTS, { recursive: true });
  for (const f of ["last.xml", "last-e2e.xml", "last-serial.xml"]) rmSync(join(REPORTS, f), { force: true }); // (never a former run's)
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
    for (const s of steps(process.execPath, process.env, tmp)) {
      child = Bun.spawn(s.argv, { cwd: ROOT, env: s.env, stdio: ["inherit", "inherit", "inherit"] });
      code = await child.exited;
      if (code !== 0) break;
    }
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
