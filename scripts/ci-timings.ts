// scripts/ci-timings.ts (Stage 10.6bc): CI's own --timings files, tests/timings-ci-linux.json and tests/timings-ci-mac.json
// (what scripts/test-run.ts's PIAYN_TEST_TIMINGS names in .github/workflows/ci.yml: --shard balances a job's files by
// them, and --parallel starts the slowest first), from one CI run. Each job of that run uploads the artifact
// timings-<job id>: every parallel step's measured times (<report>.timings.json, PIAYN_TEST_UPDATE_TIMINGS=1) beside its
// junit report (<report>.xml). A step's times are taken for the files its report names (a shard's file has its own
// files only; a step without --shard also repeats the times it read). The jobs of one system run each file once
// (tests/related-tests.test.ts), so a system's steps together are all of its files.
//   bun scripts/ci-timings.ts <run id>...       gh run download (read-only) into temporary folders, then write both
//   bun scripts/ci-timings.ts --dir <folder>    a folder of those artifacts already downloaded (timings-<id>/...)
// Use green runs of main (a failed step's times are not a file's usual time; a cancelled job has none: a run counts for
// a system only when every job of that system has its artifact). With several runs each file's time is its mean. The integrator refreshes them once a wave, as
// tests/timings.json (docs/testing-ops.md §1); a run's VM can be 3x slower than another's on macOS.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
export const REPO = "kht6163/pi-all-you-need";
export type Os = "linux" | "mac";
export type Part = { job: string; timings: { files?: Record<string, number> }; report: string };

/** The system of a job's id (the matrix's id: linux-..., macos-...). */
export const osOfJob = (job: string): Os | undefined => (job.startsWith("linux-") ? "linux" : job.startsWith("macos-") ? "mac" : undefined);

/** The test files a junit report names (its suites' file attributes, ./ dropped). */
export const reportFiles = (xml: string) => [...new Set([...xml.matchAll(/<testsuite name="[^"]*" file="([^"]+)"/g)].map((m) => m[1]!.replace(/^\.\//, "")))];

/** One system's --timings file from its steps: each file's time from the step whose report names it, slowest first. */
export function merge(parts: Part[]): { version: 1; files: Record<string, number> } {
  const files: Record<string, number> = {};
  for (const p of parts) {
    for (const f of reportFiles(p.report)) {
      const ms = p.timings.files?.[f];
      if (typeof ms === "number" && ms >= 0) files[f] = Math.round(ms);
    }
  }
  return { version: 1, files: Object.fromEntries(Object.entries(files).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))) };
}

/** The parts in a folder of downloaded artifacts (timings-<job id>/<report>.timings.json and <report>.xml). */
export function partsIn(dir: string): Record<Os, { jobs: string[]; parts: Part[] }> {
  const out: Record<Os, { jobs: string[]; parts: Part[] }> = { linux: { jobs: [], parts: [] }, mac: { jobs: [], parts: [] } };
  for (const a of readdirSync(dir).sort()) {
    const job = /^timings-(.+)$/.exec(a)?.[1];
    const os = job && osOfJob(job);
    if (!job || !os) continue;
    out[os].jobs.push(job);
    for (const f of readdirSync(join(dir, a)).sort()) {
      const base = /^(last(?:-[\w-]+)?)\.timings\.json$/.exec(f)?.[1];
      if (!base || !existsSync(join(dir, a, `${base}.xml`))) continue;
      out[os].parts.push({ job, timings: JSON.parse(readFileSync(join(dir, a, f), "utf8")), report: readFileSync(join(dir, a, `${base}.xml`), "utf8") });
    }
  }
  return out;
}

/** The jobs of each system in .github/workflows/ci.yml's matrix. */
export function matrixJobs(): Record<Os, string[]> {
  const ci = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")) as any;
  const out: Record<Os, string[]> = { linux: [], mac: [] };
  for (const m of ci.jobs.suite.strategy.matrix.include) out[osOfJob(m.id)!].push(m.id);
  return out;
}

/** Several runs' files of one system: each file's mean over the runs that have it, slowest first. */
export function mean(runs: { files: Record<string, number> }[]): { version: 1; files: Record<string, number> } {
  const sum: Record<string, [number, number]> = {};
  for (const r of runs) for (const [f, ms] of Object.entries(r.files)) { const s = (sum[f] ??= [0, 0]); s[0] += ms; s[1]++; }
  const files = Object.entries(sum).map(([f, [t, n]]) => [f, Math.round(t / n)] as const);
  return { version: 1, files: Object.fromEntries(files.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))) };
}

if (import.meta.main) {
  // each argument a run id (downloaded) or --dir <folder>; a system's file is the mean of the runs with all its jobs
  const args = process.argv.slice(2), dirs: string[] = [], own: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dir" && args[i + 1]) { dirs.push(args[++i]!); continue; }
    if (!/^\d+$/.test(args[i]!)) { console.error("usage: bun scripts/ci-timings.ts <run id | --dir <downloaded artifacts>>..."); process.exit(2); }
    const d = mkdtempSync(join(tmpdir(), "ci-timings-"));
    own.push(d);
    dirs.push(d);
    const p = Bun.spawnSync(["gh", "run", "download", args[i]!, "-R", REPO, "-p", "timings-*", "-D", d], { stdout: "inherit", stderr: "inherit", timeout: 300_000 });
    if (p.exitCode !== 0) console.error(`gh run download ${args[i]}: exit ${p.exitCode}`);
  }
  if (!dirs.length) { console.error("usage: bun scripts/ci-timings.ts <run id | --dir <downloaded artifacts>>..."); process.exit(2); }
  let code = 0;
  try {
    const want = matrixJobs();
    const found = dirs.map((d) => ({ d, parts: existsSync(d) ? partsIn(d) : undefined }));
    for (const os of ["linux", "mac"] as const) {
      const runs: { files: Record<string, number> }[] = [];
      for (const { d, parts } of found) {
        const missing = want[os].filter((j) => !parts?.[os].jobs.includes(j));
        if (missing.length) { console.error(`${os}: ${d} has no artifact of ${missing.join(", ")}: left out`); continue; }
        runs.push(merge(parts![os].parts));
      }
      if (!runs.length) { console.error(`${os}: no run with all its jobs: tests/timings-ci-${os}.json not written`); code = 1; continue; }
      const t = mean(runs);
      writeFileSync(join(ROOT, "tests", `timings-ci-${os}.json`), `${JSON.stringify(t, null, 2)}\n`);
      const sum = Object.values(t.files).reduce((a, b) => a + b, 0);
      console.log(`tests/timings-ci-${os}.json: ${Object.keys(t.files).length} files, the mean of ${runs.length} runs, ${Math.round(sum / 1000)} s summed`);
    }
  } finally {
    for (const d of own) rmSync(d, { recursive: true, force: true });
  }
  process.exit(code);
}
