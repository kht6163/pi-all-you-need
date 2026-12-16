// Stage 12.6a (D649): a run's summary — report.json and report.md (design §3.7). Per task (and arm): n trials, c
// passed, pass@k and pass^k, score, medians of tokens / cost / minutes / tool calls, errors, infrastructure failures
// (timeout, token cap, error) apart from the pass rate, contaminated trials. A/B: the paired difference per task.
import { clustered, median, paired, passAtK, passHatK } from "./stats.ts";
import type { TrialResult } from "./drive.ts";

export type TaskRow = {
  task: string; suite: string; arm?: string; n: number; c: number; rate: number; passAtK: number | null; passHatK: number | null;
  score: number; tokensP50: number | null; costP50: number | null; minutesP50: number | null; toolsP50: number | null;
  toolErrors: number; infra: number; unmet: number; contaminated: number;
};

export type RunHead = {
  run: string; mode: "run" | "ab"; when: string; k: number; jobs: number; model?: string; thinking?: string; codeMode?: string;
  checkouts: Record<string, string>; expect?: string; differences: string[];
};

// (Stage 12.6i) step_unmet (a person's `when` step whose tool never ran) is not here: the task's doing, counted apart
const INFRA = new Set(["timeout", "token_cap", "error"]);

export function rows(results: TrialResult[], k: number): TaskRow[] {
  const groups = new Map<string, TrialResult[]>();
  for (const r of results) { const key = `${r.task}\u0000${r.arm ?? ""}`; groups.set(key, [...(groups.get(key) ?? []), r]); }
  return [...groups.values()].map((rs) => {
    const n = rs.length, c = rs.filter((r) => r.pass).length;
    const m = (f: (r: TrialResult) => number | undefined) => median(rs.map(f).filter((x): x is number => typeof x === "number"));
    return {
      task: rs[0]!.task, suite: rs[0]!.suite, arm: rs[0]!.arm, n, c, rate: n ? c / n : 0, passAtK: passAtK(n, c, k), passHatK: passHatK(n, c, k),
      score: rs.reduce((a, r) => a + r.score, 0) / n,
      tokensP50: m((r) => r.metrics?.tokens.total), costP50: m((r) => r.metrics?.costEst), minutesP50: m((r) => r.wallMs / 60_000),
      toolsP50: m((r) => (r.metrics ? Object.values(r.metrics.toolCalls).reduce((a, b) => a + b, 0) : undefined)),
      toolErrors: rs.reduce((a, r) => a + (r.metrics ? Object.values(r.metrics.toolErrors).reduce((x, y) => x + y, 0) : 0), 0),
      infra: rs.filter((r) => INFRA.has(r.end)).length, unmet: rs.filter((r) => r.end === "step_unmet").length, contaminated: rs.filter((r) => r.contaminated).length,
    };
  }).sort((a, b) => (a.task < b.task ? -1 : a.task > b.task ? 1 : (a.arm ?? "") < (b.arm ?? "") ? -1 : 1));
}

/** The A/B comparison: per task cand − base pass rate, paired over the tasks both arms ran. */
export function compare(rs: TaskRow[], base = "base", cand = "cand") {
  const tasks = [...new Set(rs.map((r) => r.task))].filter((t) => rs.some((r) => r.task === t && r.arm === base) && rs.some((r) => r.task === t && r.arm === cand));
  const b = tasks.map((t) => rs.find((r) => r.task === t && r.arm === base)!), c = tasks.map((t) => rs.find((r) => r.task === t && r.arm === cand)!);
  const per = tasks.map((t, i) => ({ task: t, base: b[i]!.rate, cand: c[i]!.rate, diff: c[i]!.rate - b[i]!.rate }));
  const trialsPerArm = b.reduce((a, r) => a + r.n, 0);
  const infra = (xs: TaskRow[]) => { const n = xs.reduce((a, r) => a + r.n, 0); return n ? xs.reduce((a, r) => a + r.infra, 0) / n : 0; };
  return { tasks: per, ...paired(b.map((r) => r.rate), c.map((r) => r.rate), trialsPerArm), trialsPerArm, infraBase: infra(b), infraCand: infra(c) };
}

const pct = (x: number | null | undefined) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `${Math.round(x * 100)}%`);
const num = (x: number | null, d = 0) => (x === null ? "–" : x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `${(x / 1e3).toFixed(1)}K` : x.toFixed(d));

export function reportMd(head: RunHead, results: TrialResult[]): { md: string; json: unknown } {
  const rs = rows(results, head.k);
  const tok = results.reduce((a, r) => a + (r.metrics?.tokens.total ?? 0), 0), cost = results.reduce((a, r) => a + (r.metrics?.costEst ?? 0), 0);
  const L: string[] = [];
  L.push(`# eval ${head.run}`, "");
  L.push(`- ${head.mode}, ${head.when}, k ${head.k}, jobs ${head.jobs}, model ${head.model ?? "(server default)"}, thinking ${head.thinking ?? "(default)"}, code mode ${head.codeMode ?? "(default)"}`);
  for (const [arm, sha] of Object.entries(head.checkouts)) L.push(`- checkout ${arm}: ${sha}`);
  L.push(`- trials ${results.length}, tokens ${num(tok)}, list-price estimate $${cost.toFixed(2)}, trial wall ${num(results.reduce((a, r) => a + r.wallMs, 0) / 60_000, 1)} min`);
  if (head.expect) L.push(`- expected before the run: ${head.expect}`);
  for (const d of head.differences) L.push(`- differs from production: ${d}`);
  const pass1 = clustered(rs.filter((r) => !r.arm || r.arm === "base").map((r) => r.rate));
  L.push(`- pass^1 (mean of task rates${head.mode === "ab" ? ", base" : ""}): ${pct(pass1.mean)} ± ${pct(pass1.se)} (SE, tasks as clusters)`, "");
  let cmp: ReturnType<typeof compare> | undefined;
  if (head.mode === "ab") {
    cmp = compare(rs);
    L.push("## A/B (cand − base, paired by task)", "");
    L.push(`difference ${pct(cmp.diff)} (95% ${pct(cmp.lo)} … ${pct(cmp.hi)}), task correlation ${cmp.rho.toFixed(2)}, smallest difference this run can see (MDE, 80% power) ${pct(cmp.mde)}; infrastructure failures base ${pct(cmp.infraBase)}, cand ${pct(cmp.infraCand)}${Math.abs(cmp.infraBase - cmp.infraCand) > 0.1 ? " — they differ: the comparison is not valid" : ""}`, "");
    L.push("| task | base | cand | diff |", "|---|---|---|---|");
    for (const t of cmp.tasks) L.push(`| ${t.task} | ${pct(t.base)} | ${pct(t.cand)} | ${pct(t.diff)} |`);
    L.push("");
  }
  const flags = rs.filter((r) => (r.suite === "regression" && r.passHatK !== null && r.passHatK < 1) || (r.suite === "capability" && r.passAtK === 0) || r.contaminated || r.unmet);
  if (flags.length) {
    L.push("## Look first", "");
    for (const r of flags) L.push(`- ${r.task}${r.arm ? ` (${r.arm})` : ""}: ${r.contaminated ? `${r.contaminated} contaminated; ` : ""}${r.unmet ? `${r.unmet} never reached the person's step (step_unmet: the task did not test it); ` : ""}${r.suite === "regression" ? `regression pass^${head.k} ${pct(r.passHatK)} — read the failed trials, mark each change / flake / task` : `capability pass@${head.k} 0 — the task may be broken`}`);
    L.push("");
  }
  L.push(`| task | suite | arm | n | c | pass@${head.k} | pass^${head.k} | score | tokens p50 | $ p50 | min p50 | tools p50 | tool errors | infra | unmet | contaminated |`);
  L.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rs) L.push(`| ${r.task} | ${r.suite} | ${r.arm ?? ""} | ${r.n} | ${r.c} | ${pct(r.passAtK)} | ${pct(r.passHatK)} | ${r.score.toFixed(2)} | ${num(r.tokensP50)} | ${r.costP50 === null ? "–" : r.costP50.toFixed(2)} | ${num(r.minutesP50, 1)} | ${num(r.toolsP50)} | ${r.toolErrors} | ${r.infra} | ${r.unmet} | ${r.contaminated} |`);
  L.push("", "## Trials to read", "");
  const failed = results.filter((r) => !r.pass);
  const passedOnes = results.filter((r) => r.pass);
  const pick = passedOnes.length ? passedOnes[Math.floor(Math.random() * passedOnes.length)] : undefined;
  for (const r of [...failed, ...(pick ? [pick] : [])]) {
    const why = r.error ?? r.graders.filter((g) => g.must && g.pass !== true).map((g) => `${g.name}: ${g.detail}`).join("; ");
    L.push(`- ${r.pass ? "passed (a random one)" : "FAILED"} ${r.task}#${r.i}${r.arm ? ` ${r.arm}` : ""} end ${r.end}${why ? ` — ${why.slice(0, 300)}` : ""}${r.outDir ? ` — ${r.outDir}` : ""}`);
  }
  if (failed.length) L.push("", "Mark each failed trial: change (this change's fault) / flake (infrastructure, limits, chance) / task (the task or its grader is wrong).");
  return { md: `${L.join("\n")}\n`, json: { head, rows: rs, compare: cmp, trials: results.map(({ answer: _a, ...r }) => r) } };
}
