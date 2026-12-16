// Stage 12.6a (D649): the agent behaviour eval — tasks taken from real failures (eval/tasks/<id>/), run with the real
// model on a fresh piayn server per trial, graded on the end state, base and candidate compared. Not part of the
// merge lane or CI (a real model costs and is not deterministic); `eval check` is (tests/eval-harness.test.ts).
//
//   bun run eval [--suite regression|capability|all] [--task <id>[,<id>…]] [--k 3] [--jobs 2] [--model <provider/id>]
//                [--thinking <level>] [--code-mode off|on|only] [--checkout <path>] [--budget-tokens 40000000]
//                [--keep failed|all|none] [--out <dir>]
//   bun run eval check [--task …]     no model: oracle (solution/solve.sh) passes and doing nothing fails the end-state
//                                     graders; on the stub server the reference passes and a null run fails
//   bun run eval ab --base <checkout> --cand <checkout> [--k 3] [--expect "<what, how much>"] [same options]
//                                     base and candidate trials alternate in one run; the paired difference per task
//   bun run eval report <run dir>     report.md again from the trials' result.json
//
// Defaults: the operator's model and thinking (~/.piayn/data/provider.json defaultModel), k 3, jobs 2, results in
// <main checkout>/.wt/eval/<YYYYMMDD-HHMM>-<suite>-<sha>/ (outside git). Each trial: a home of its own (models.json,
// provider.json, prices.json copied; data/provider-key a link to the operator's — the key is never read here), the
// project a new git repository of the task's environment, the trial's token cap the server's daily limit. Trials
// with a model write result.json, transcript.md and (failed ones, --keep) the whole trial home under the run folder:
// `piayn serve --home <run>/<trial>/trial/home` shows its transcript.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cleanEnv } from "../tests/helpers/env.ts";
import { runTrial, type TrialOptions, type TrialResult } from "./lib/drive.ts";
import { makeProject, runScript } from "./lib/fixture.ts";
import { hiddenTests, passed, runGraders } from "./lib/grade.ts";
import { reportMd, type RunHead } from "./lib/report.ts";
import { operatorModel } from "./lib/server.ts";
import { loadTasks, TASKS_DIR, type LoadedTask, type Step } from "./lib/task.ts";

export const ROOT = resolve(import.meta.dir, "..");

export type EvalArgs = {
  cmd: "run" | "check" | "ab" | "report";
  suite: "regression" | "capability" | "all";
  tasks?: string[];
  k: number; jobs: number;
  model?: string; thinking?: string; codeMode?: string;
  checkout: string; base?: string; cand?: string;
  budgetTokens: number; keep: "failed" | "all" | "none"; out?: string; expect?: string; dir?: string;
};

export const USAGE = `usage: bun run eval [run|check|ab|report <dir>] [--suite regression|capability|all] [--task a,b] [--k 1-20] [--jobs 1-8]
  [--model provider/id] [--thinking level] [--code-mode off|on|only] [--checkout path] [--base path --cand path]
  [--budget-tokens n] [--keep failed|all|none] [--out dir] [--expect text]`;

export function parseArgs(argv: string[]): EvalArgs {
  const a: EvalArgs = { cmd: "run", suite: "all", k: 3, jobs: 2, checkout: ROOT, budgetTokens: 40_000_000, keep: "failed" };
  let i = 0;
  if (argv[0] && !argv[0].startsWith("--")) {
    const c = argv[0];
    if (c !== "run" && c !== "check" && c !== "ab" && c !== "report") throw new Error(`unknown command ${c}\n${USAGE}`);
    a.cmd = c; i = 1;
    if (c === "report") { a.dir = argv[1]; if (!a.dir) throw new Error(`report wants a run folder\n${USAGE}`); i = 2; }
  }
  const val = (k: string) => { const v = argv[++i]; if (v === undefined || v.startsWith("--")) throw new Error(`${k} wants a value\n${USAGE}`); return v; };
  const int = (k: string, lo: number, hi: number) => { const v = val(k), n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${k} wants a whole number ${lo}-${hi}, got ${v}\n${USAGE}`); return n; };
  for (; i < argv.length; i++) {
    const k = argv[i]!;
    if (k === "--suite") { const v = val(k); if (v !== "regression" && v !== "capability" && v !== "all") throw new Error(`--suite: ${v}\n${USAGE}`); a.suite = v; }
    else if (k === "--task") a.tasks = val(k).split(",").filter(Boolean);
    else if (k === "--k") a.k = int(k, 1, 20);
    else if (k === "--jobs") a.jobs = int(k, 1, 8);
    else if (k === "--model") a.model = val(k);
    else if (k === "--thinking") a.thinking = val(k);
    else if (k === "--code-mode") { const v = val(k); if (!["off", "on", "only"].includes(v)) throw new Error(`--code-mode: ${v}\n${USAGE}`); a.codeMode = v; }
    else if (k === "--checkout") a.checkout = resolve(val(k));
    else if (k === "--base") a.base = resolve(val(k));
    else if (k === "--cand") a.cand = resolve(val(k));
    else if (k === "--budget-tokens") a.budgetTokens = int(k, 1, 1e12);
    else if (k === "--keep") { const v = val(k); if (v !== "failed" && v !== "all" && v !== "none") throw new Error(`--keep: ${v}\n${USAGE}`); a.keep = v; }
    else if (k === "--out") a.out = resolve(val(k));
    else if (k === "--expect") a.expect = val(k);
    else throw new Error(`unknown argument ${k}\n${USAGE}`);
  }
  if (a.cmd === "ab" && (!a.base || !a.cand)) throw new Error(`ab wants --base and --cand\n${USAGE}`);
  return a;
}

const git = (dir: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: dir }).stdout.toString().trim();
const insideGit = (dir: string) => Bun.spawnSync(["git", "rev-parse", "--is-inside-work-tree"], { cwd: dir, stderr: "ignore" }).stdout.toString().trim() === "true";

/**
 * Where trial homes are made: the system's temporary folder unless it lies in a git checkout (an agent session's TMPDIR
 * under the project): piayn reads the project context files of a project's parent folders, and a trial must not see
 * the checkout's AGENTS.md — then /tmp.
 */
export function trialBase(name: string): string {
  const t = tmpdir();
  const parent = existsSync(t) && !insideGit(t) ? t : "/tmp";
  return mkdtempSync(join(parent, `${name}-`));
}

/** The default run folder: <main checkout>/.wt/eval/<YYYYMMDD-HHMM>-<suite>-<sha>. */
function defaultOut(a: EvalArgs): string {
  const common = resolve(a.checkout, git(a.checkout, "rev-parse", "--git-common-dir"));
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  return join(resolve(common, ".."), ".wt", "eval", `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-${a.cmd === "ab" ? "ab" : a.suite}-${git(a.cand ?? a.checkout, "rev-parse", "--short", "HEAD")}`);
}

/** Runs `fns` with at most `jobs` at once, in order of start. */
async function pool<T>(jobs: number, fns: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = new Array(fns.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, fns.length) }, async () => { while (next < fns.length) { const i = next++; out[i] = await fns[i]!(); } }));
  return out;
}

// ---- eval check ----------------------------------------------------------------------------------------------------

export type CheckLine = { task: string; check: "oracle" | "nop" | "reference" | "null"; ok: boolean; detail: string };

/** The null run: every send replaced by a short greeting (the stub answers "stub reply: …", does nothing). */
export const nullSteps = (steps: Step[]): Step[] => steps.map((s) => ("send" in s ? { send: "hello" } : s)).filter((s) => !("when" in s) && !("answerAsk" in s));

export async function runCheck(tasks: LoadedTask[], o: { checkout?: string; tmpBase?: string; jobs?: number } = {}): Promise<CheckLine[]> {
  const base = o.tmpBase ?? trialBase("piayn-check");
  mkdirSync(base, { recursive: true });
  const per: CheckLine[][] = [];
  try {
    await pool(o.jobs ?? 2, tasks.map((t, ti) => async () => {
      const lines: CheckLine[] = per[ti] = [];
      const repoGraders = [...t.grade, ...(t.test ? [hiddenTests(t.test)] : [])];
      const fail = (rs: Awaited<ReturnType<typeof runGraders>>) => rs.filter((r) => r.must && r.pass !== true).map((r) => `${r.name}: ${r.detail}`).join("; ");
      // oracle
      const op = mkdtempSync(join(base, `${t.id}-oracle-`));
      const { dir: oracle } = makeProject(t.env, op);
      let solved = "";
      if (t.solve) { const r = await runScript(t.solve, oracle); if (r.code !== 0) solved = `solve.sh exit ${r.code}: ${r.out.slice(-300)}`; }
      else if (!t.nopPasses) solved = "no solution/solve.sh";
      const or = await runGraders(repoGraders, { project: oracle }, "repo");
      lines.push({ task: t.id, check: "oracle", ok: !solved && passed(or), detail: solved || fail(or) || `${or.length} end-state grader(s) pass` });
      // nop
      const np = mkdtempSync(join(base, `${t.id}-nop-`));
      const { dir: nop } = makeProject(t.env, np);
      const nr = await runGraders(repoGraders, { project: nop }, "repo");
      lines.push(t.nopPasses
        ? { task: t.id, check: "nop", ok: passed(nr), detail: `doing nothing passes the end state (${t.nopPasses})${passed(nr) ? "" : `, but: ${fail(nr)}`}` }
        : { task: t.id, check: "nop", ok: !passed(nr), detail: passed(nr) ? "doing nothing passes every end-state grader" : `fails: ${fail(nr).slice(0, 300)}` });
      rmSync(op, { recursive: true, force: true }); rmSync(np, { recursive: true, force: true });
      // reference and null on the stub server
      const so: TrialOptions = { real: false, checkout: o.checkout ?? ROOT, i: 0, tmpBase: base, forbidden: [] };
      if (t.reference) {
        const r = await runTrial(t, { ...so, steps: t.reference.steps });
        lines.push({ task: t.id, check: "reference", ok: r.pass, detail: r.pass ? `end ${r.end}` : `end ${r.end} ${r.error ?? ""} ${r.graders.filter((g) => g.must && g.pass !== true).map((g) => `${g.name}: ${g.detail}`).join("; ")}`.slice(0, 600) });
      } else lines.push({ task: t.id, check: "reference", ok: true, detail: `no reference: ${t.noReference}` });
      const n = await runTrial(t, { ...so, i: 1, steps: nullSteps(t.steps ?? [{ send: "$instruction" }, { settle: true }]) });
      lines.push({ task: t.id, check: "null", ok: !n.pass && n.end !== "error", detail: n.end === "error" ? `error: ${n.error}` : n.pass ? "a null run passes every grader" : `fails: ${n.graders.filter((g) => g.must && g.pass !== true).map((g) => g.name).join(", ")}` });
    }));
  } finally {
    if (!o.tmpBase) rmSync(base, { recursive: true, force: true });
  }
  return per.flat();
}

// ---- runs ----------------------------------------------------------------------------------------------------------

const DIFFERENCES = [
  "cache keeper off (no warming between turns)",
  "a new session in a small project with no AGENTS.md",
  "web, MCP, gh, ssh, push and updates off (test pins)",
];

async function runEval(a: EvalArgs): Promise<string> {
  const all = await loadTasks(a.tasks);
  const tasks = a.tasks ? all : all.filter((t) => a.suite === "all" || t.suite === a.suite);
  if (!tasks.length) throw new Error("no tasks");
  const op = operatorModel();
  const model = a.model ?? op.model, thinking = a.thinking ?? op.thinking;
  const out = a.out ?? defaultOut(a);
  mkdirSync(out, { recursive: true });
  const arms: [string, string][] = a.cmd === "ab" ? [["base", a.base!], ["cand", a.cand!]] : [["", a.checkout]];
  const tmpBase = trialBase("piayn-run");
  const forbidden = [...new Set([realpathSync(ROOT), ...arms.map(([, c]) => realpathSync(c)), realpathSync(TASKS_DIR), "/eval/tasks/"])];
  const head: RunHead = { run: out.split("/").pop()!, mode: a.cmd === "ab" ? "ab" : "run", when: new Date().toISOString(), k: a.k, jobs: a.jobs, model, thinking, codeMode: a.codeMode,
    checkouts: Object.fromEntries(arms.map(([arm, c]) => [arm || "checkout", git(c, "rev-parse", "HEAD")])), expect: a.expect, differences: DIFFERENCES };
  let used = 0;
  const results: TrialResult[] = [];
  const fns: (() => Promise<TrialResult | undefined>)[] = [];
  // ABAB: each task's trials alternate between the arms (time of day, API latency and load fall on both)
  for (const t of tasks) for (let i = 0; i < a.k; i++) for (const [arm, checkout] of arms) fns.push(async () => {
    if (used >= a.budgetTokens) { process.stderr.write(`skip ${t.id}#${i}${arm ? ` ${arm}` : ""}: token budget ${a.budgetTokens} used\n`); return undefined; }
    const dir = join(out, `${t.id}-${i}${arm ? `-${arm}` : ""}`);
    const r = await runTrial(t, { real: true, checkout, i, arm: arm || undefined, model, thinking, codeMode: a.codeMode, tmpBase, outDir: dir, keep: a.keep, forbidden });
    used += r.metrics?.tokens.total ?? 0;
    results.push(r);
    process.stderr.write(`${r.pass ? "pass" : "FAIL"} ${t.id}#${i}${arm ? ` ${arm}` : ""} end ${r.end} tokens ${r.metrics?.tokens.total ?? 0} ${(r.wallMs / 1000).toFixed(0)} s${r.error ? ` ${r.error.slice(0, 200)}` : ""}\n`);
    return r;
  });
  try { await pool(a.jobs, fns); } finally { rmSync(tmpBase, { recursive: true, force: true }); }
  const { md, json } = reportMd(head, results);
  writeFileSync(join(out, "report.md"), md);
  writeFileSync(join(out, "report.json"), JSON.stringify(json, null, 2));
  return out;
}

/** report.md again from a run folder's result.json files. */
function reReport(dir: string): void {
  const old = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  const results = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "result.json")))
    .map((d) => JSON.parse(readFileSync(join(dir, d.name, "result.json"), "utf8")) as TrialResult);
  const { md, json } = reportMd(old.head, results);
  writeFileSync(join(dir, "report.md"), md);
  writeFileSync(join(dir, "report.json"), JSON.stringify(json, null, 2));
}

if (import.meta.main) {
  let a: EvalArgs;
  try { a = parseArgs(process.argv.slice(2)); } catch (e) { console.error(String((e as Error).message)); process.exit(2); }
  const userPath = process.env.PATH;
  cleanEnv(); // no PIAYN_* of the caller's shell, no ambient provider keys, no login session variables
  process.env.PATH = userPath;
  if (a.cmd === "report") { reReport(resolve(a.dir!)); console.log(join(resolve(a.dir!), "report.md")); process.exit(0); }
  if (a.cmd === "check") {
    const lines = await runCheck(await loadTasks(a.tasks), { checkout: a.checkout });
    for (const l of lines) console.log(`${l.ok ? "ok  " : "FAIL"} ${l.task} ${l.check}: ${l.detail}`);
    const bad = lines.filter((l) => !l.ok).length;
    console.log(bad ? `${bad} check(s) failed` : `all ${lines.length} checks pass`);
    process.exit(bad ? 1 : 0);
  }
  const out = await runEval(a);
  console.log(readFileSync(join(out, "report.md"), "utf8"));
  console.log(`results: ${out}`);
  process.exit(0);
}
