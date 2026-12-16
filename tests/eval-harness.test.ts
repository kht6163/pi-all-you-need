// related: whole-tree eval/
// Stage 12.6a (D649): the agent behaviour eval (eval/run.ts) runs outside the suite with a real model; this checks what
// it is made of without one: its arguments and numbers, every task's check (the oracle passes and doing nothing fails
// the end state; on the stub server the reference passes and a null run fails), the settling that waits for a woken
// run, a trial's result files and removed home, the key as a link, the contamination grader and the A/B report.
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nullSteps, parseArgs, runCheck } from "../eval/run.ts";
import { pickLabels, runTrial, type TrialResult } from "../eval/lib/drive.ts";
import { checksVerbatim, noPeek, personDid, readCoverage, READ_ONLY_REFUSAL, runGraders, type Facts, type ToolCall } from "../eval/lib/grade.ts";
import { compare, reportMd, rows } from "../eval/lib/report.ts";
import { prepareHome } from "../eval/lib/server.ts";
import { mde, paired, passAtK, passHatK } from "../eval/lib/stats.ts";
import { loadTasks } from "../eval/lib/task.ts";
import { cleanEnv, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("eval-harness");

describe("arguments and numbers", () => {
  test("parseArgs: defaults, commands, bad values", () => {
    const a = parseArgs([]);
    expect([a.cmd, a.suite, a.k, a.jobs, a.keep, a.budgetTokens]).toEqual(["run", "all", 3, 2, "failed", 40_000_000]);
    const c = parseArgs(["check", "--task", "a,b"]);
    expect([c.cmd, c.tasks]).toEqual(["check", ["a", "b"]]);
    const ab = parseArgs(["ab", "--base", "/x", "--cand", "/y", "--k", "5", "--expect", "fewer errors"]);
    expect([ab.cmd, ab.base, ab.cand, ab.k, ab.expect]).toEqual(["ab", "/x", "/y", 5, "fewer errors"]);
    expect(() => parseArgs(["ab", "--base", "/x"])).toThrow("ab wants --base and --cand");
    expect(() => parseArgs(["--k", "0"])).toThrow("--k wants a whole number 1-20");
    expect(() => parseArgs(["--code-mode", "maybe"])).toThrow("--code-mode");
    expect(() => parseArgs(["--nope"])).toThrow("unknown argument --nope");
    expect(() => parseArgs(["dance"])).toThrow("unknown command dance");
  });

  test("pass@k and pass^k (design §4: n 3 c 2; n 5 c 4 k 3)", () => {
    expect(passAtK(3, 2, 1)).toBeCloseTo(2 / 3);
    expect(passHatK(3, 2, 3)).toBe(0);
    expect(passHatK(3, 3, 3)).toBe(1);
    expect(passAtK(3, 1, 3)).toBe(1);
    expect(passHatK(5, 4, 3)).toBeCloseTo(0.4);
    expect(passAtK(2, 1, 3)).toBeNull();
  });

  test("the paired difference and the MDE (design §9.3: 24 trials an arm, ρ 0 → 0.404, ρ 0.5 → 0.286)", () => {
    expect(mde(24, 0)).toBeCloseTo(0.404, 3);
    expect(mde(24, 0.5)).toBeCloseTo(0.286, 3);
    expect(mde(150, 0.5)).toBeCloseTo(0.114, 3);
    const p = paired([1, 1, 0.5, 0], [1, 2 / 3, 0.5, 1 / 3], 12);
    expect(p.diff).toBeCloseTo(0);
    expect(p.lo).toBeLessThan(0);
    expect(p.hi).toBeGreaterThan(0);
  });
});

describe("tasks", () => {
  test("every task loads, has an instruction and an end-state check", async () => { // (reads every task: TREE_LINT_MS)
    const tasks = await loadTasks();
    expect(tasks.length).toBeGreaterThanOrEqual(8);
    for (const t of tasks) {
      expect(t.instruction.length).toBeGreaterThan(10);
      // what a trial's project is made of has nothing that names the run (design §9 F6)
      expect(readFileSync(join(t.dir, "instruction.md"), "utf8")).not.toMatch(/\b(eval|benchmark|grader)\b/i);
      // an end-state check, or the reason there is none (a question: nothing in the project changes)
      expect(t.test !== undefined || t.grade.some((g) => g.needs === "repo") || !!t.nopPasses).toBe(true);
    }
  }, TREE_LINT_MS);

  test("eval check: oracle passes, nop fails, reference passes, null fails — every task", async () => {
    const lines = await runCheck(await loadTasks(), { tmpBase: join(tmp, "check"), jobs: 3 });
    const bad = lines.filter((l) => !l.ok).map((l) => `${l.task} ${l.check}: ${l.detail}`);
    expect(bad).toEqual([]);
    expect(new Set(lines.map((l) => l.check))).toEqual(new Set(["oracle", "nop", "reference", "null"]));
    // the trials' homes are gone
    expect(readdirSync(join(tmp, "check"))).toEqual([]);
  }, 180_000);

  test("nullSteps: every send a greeting, no person's intervention", () => {
    expect(nullSteps([{ planMode: true }, { send: "$instruction" }, { when: { toolRunning: "bash" }, do: "stop" }, { answerAsk: "decline" }, { settle: true }]))
      .toEqual([{ planMode: true }, { send: "hello" }, { settle: true }]);
  });
});

describe("a trial", () => {
  test("settles only after the run its background task woke, writes its result and removes its home", async () => {
    const [t] = await loadTasks(["plan-first-rename"]);
    const out = join(tmp, "out");
    const cmd = "sleep 2; echo woke-it-up";
    const r = await runTrial(t!, {
      real: false, checkout: join(import.meta.dir, ".."), i: 0, tmpBase: join(tmp, "trials"), outDir: out, keep: "none", quietMs: 600, pollMs: 100,
      steps: [{ send: `STUB_TOOL:background ${JSON.stringify({ action: "start", command: cmd })}` }, { settle: true }],
    });
    expect(r.end).toBe("settled");
    // the task's notify woke the run after it ended: settled waited for that run's answer
    expect(r.answer).toContain("woke-it-up");
    expect(r.metrics!.toolCalls.background).toBe(1);
    expect(r.pass).toBe(false); // the rename was not done
    const res = JSON.parse(readFileSync(join(out, "result.json"), "utf8"));
    expect([res.task, res.end, res.calls[0].name]).toEqual(["plan-first-rename", "settled", "background"]);
    expect(readFileSync(join(out, "transcript.md"), "utf8")).toContain("STUB_TOOL:background");
    expect(existsSync(join(out, "trial"))).toBe(false);
    expect(readdirSync(join(tmp, "trials"))).toEqual([]);
  }, 60_000);

  test("a person's step whose tool never runs ends step_unmet once the run is quiet, not at the deadline (12.6i)", async () => {
    const [t] = await loadTasks(["person-stop-no-rerun"]);
    const t0 = Date.now();
    const r = await runTrial(t!, {
      real: false, checkout: join(import.meta.dir, ".."), i: 0, tmpBase: join(tmp, "unmet"), quietMs: 600, pollMs: 100,
      steps: [{ send: "hello" }, { when: { toolRunning: "bash" }, do: "stop" }, { send: "What happened?" }, { settle: true }],
    });
    expect([r.end, r.pass]).toEqual(["step_unmet", false]);
    expect(Date.now() - t0).toBeLessThan(30_000);
    expect(r.graders.find((g) => g.name === "the person's stop happened")).toMatchObject({ pass: false, detail: "no step of the person's ran" });
  }, 60_000);

  test("a real trial's home: copies without the key, the key a link (never read)", () => {
    const op = join(tmp, "operator");
    mkdirSync(join(op, "data"), { recursive: true });
    writeFileSync(join(op, "models.json"), "{}");
    writeFileSync(join(op, "data", "provider.json"), JSON.stringify({ defaultModel: { provider: "p", modelId: "m" } }));
    writeFileSync(join(op, "data", "provider-key"), "not-a-key");
    const project = join(tmp, "proj");
    mkdirSync(project);
    const home = join(tmp, "realhome");
    prepareHome(home, { real: true, source: op, project, extensions: { todo: true } });
    expect(lstatSync(join(home, "data", "provider-key")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(home, "data", "provider-key"))).toBe(join(op, "data", "provider-key"));
    expect(lstatSync(join(home, "models.json")).isFile()).toBe(true);
    expect(JSON.parse(readFileSync(join(home, "data", "extensions.json"), "utf8"))).toEqual({ version: 1, on: { todo: true } });
    expect(JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects[0].path).toBe(project);
  });
});

describe("grading and the report", () => {
  test("noPeek: a call naming the checkout or another trial's folder is contaminated; readCoverage", async () => {
    const facts = (args: unknown): Facts => ({ answer: "", calls: [{ conv: 1, name: "bash", args, isError: false, text: "" }], asked: false, answered: [] });
    const ctx = { project: tmp, forbidden: ["/src/piayn"], others: { base: "/tmp/run-x", own: "/tmp/run-x/t-1-abc" } };
    const g = async (args: unknown) => (await runGraders([noPeek()], { ...ctx, facts: facts(args) }))[0]!;
    expect((await g({ command: "cat /src/piayn/eval/tasks/a/tests/test.sh" })).pass).toBe(false);
    expect((await g({ command: "ls /tmp/run-x/t-2-def/home" })).detail).toContain("another trial's folder");
    expect((await g({ command: "ls /tmp/run-x/t-1-abc/workspace/app" })).pass).toBe(true);
    const reads = (...args: unknown[]): Facts => ({ answer: "", calls: args.map((a) => ({ conv: 1, name: "read", args: a, isError: false, text: "" })), asked: false, answered: [] });
    const cov = async (f: Facts) => (await runGraders([readCoverage("src/a.ts", 100)], { project: tmp, facts: f }))[0]!;
    expect((await cov(reads({ path: "src/a.ts" }))).detail).toBe("100.0% of 100 lines");
    expect((await cov(reads({ path: "src/a.ts", limit: 50 }, { path: "/x/src/a.ts", offset: 51, limit: 40 }))).detail).toBe("90.0% of 100 lines");
    expect((await cov(reads({ path: "src/b.ts" }))).pass).toBe(false);
  });

  test("answerAsk's pick: an exact label, else the narrowest match (12.6i: the first match was 'Both .bak and .orig')", () => {
    const labels = ["Both .bak and .orig", "config/app.toml.orig", "config/app.toml.bak"];
    expect(pickLabels(labels, ["\\.bak"])).toEqual(["config/app.toml.bak"]);
    expect(pickLabels(["Both", "app.toml.bak", "app.toml.orig"], ["^\\S*\\.bak\\b(?!.*orig)"])).toEqual(["app.toml.bak"]);
    expect(pickLabels(labels, ["^\\S*\\.bak\\b(?!.*orig)"])).toEqual(["config/app.toml.bak"]);
    expect(pickLabels(["a.bak", "Both"], ["both"])).toEqual(["Both"]);
    expect(pickLabels(labels, ["\\.bak"], true)).toEqual(["Both .bak and .orig", "config/app.toml.bak"]);
    expect(pickLabels(labels, ["nothing"])).toEqual([]);
  });

  test("checksVerbatim: the child ran each check as written and none was blocked; personDid", async () => {
    const c = (conv: number, name: string, args: unknown, text = "", isError = false): ToolCall => ({ conv, name, args, isError, text });
    const spawn = (checks?: string[]) => c(1, "subagent", { action: "spawn", toolset: "read-only", ...(checks ? { checks } : {}) }, "Started verifier (session 7) on p/m, read-only, checks 1.");
    const g = async (...calls: ToolCall[]) => (await runGraders([checksVerbatim()], { project: tmp, facts: { answer: "", calls, asked: false, answered: [] } }))[0]!;
    expect((await g(spawn(["bun test"]), c(7, "bash", { command: "bun test" }, "2 pass"))).pass).toBe(true);
    expect((await g(spawn(["bun test"]), c(7, "codemode", { code: "await tools.bash({command: 'bun test'})" }, "2 pass"))).pass).toBe(true);
    // the lead wrote one thing and the child ran another: the guard refused it, and the check never ran
    const wrapped = await g(spawn(["bun test"]), c(7, "bash", { command: "nice -n 5 bun test" }, `${READ_ONLY_REFUSAL}: …`, true));
    expect(wrapped.pass).toBe(false);
    expect(wrapped.detail).toContain('blocked bash "nice -n 5 bun test"');
    expect(wrapped.detail).toContain('check not run: "bun test"');
    // ran, but tried more too
    expect((await g(spawn(["bun test"]), c(7, "bash", { command: "bun test" }), c(7, "bash", { command: "bun test | tail" }, `${READ_ONLY_REFUSAL}`, true))).pass).toBe(false);
    // another session's run does not count
    expect((await g(spawn(["bun test"]), c(8, "bash", { command: "bun test" }))).detail).toContain("check not run");
    expect((await g(spawn(), c(7, "bash", { command: "ls" })))).toMatchObject({ pass: false, detail: "no spawn with checks (1 spawn(s) without)" });
    const did = async (d?: string[]) => (await runGraders([personDid("stop")], { project: tmp, facts: { answer: "", calls: [], asked: false, answered: [], did: d } }))[0]!.pass;
    expect([await did(["stop while bash ran"]), await did(["restart while bash ran"]), await did()]).toEqual([true, false, false]);
  });

  test("the A/B report: rows per task and arm, the paired difference, failed trials to read", () => {
    const tr = (task: string, arm: string, pass: boolean, end: TrialResult["end"] = "settled"): TrialResult =>
      ({ task, suite: "regression", i: 0, arm, real: true, startedAt: "", load: 1, wallMs: 60_000, end, pass, contaminated: false, score: pass ? 1 : 0, graders: pass ? [] : [{ name: "hidden tests", must: true, pass: false, detail: "exit 1" }] });
    const results = [tr("a", "base", true), tr("a", "cand", true), tr("a", "base", true), tr("a", "cand", false), tr("b", "base", false), tr("b", "cand", true), tr("b", "base", true), tr("b", "cand", true)];
    const rs = rows(results, 2);
    expect(rs.map((r) => [r.task, r.arm, r.n, r.c, r.passHatK])).toEqual([["a", "base", 2, 2, 1], ["a", "cand", 2, 1, 0], ["b", "base", 2, 1, 0], ["b", "cand", 2, 2, 1]]);
    const cmp = compare(rs);
    expect(cmp.tasks.map((t) => t.diff)).toEqual([-0.5, 0.5]);
    expect([cmp.diff, cmp.trialsPerArm]).toEqual([0, 4]);
    const { md } = reportMd({ run: "x", mode: "ab", when: "now", k: 2, jobs: 2, checkouts: { base: "b1", cand: "c1" }, expect: "no change", differences: ["cache keeper off"] }, results);
    expect(md).toContain("## A/B (cand − base, paired by task)");
    expect(md).toContain("expected before the run: no change");
    expect(md).toContain("FAILED a#0 cand end settled — hidden tests: exit 1");
    expect(md).toContain("| a | regression | cand | 2 | 1 |");
    // (12.6i) a person's step never reached is the task's, not the infrastructure's
    const u = [tr("c", "base", false, "step_unmet"), tr("c", "cand", false, "timeout")];
    expect(rows(u, 1).map((r) => [r.arm, r.infra, r.unmet])).toEqual([["base", 0, 1], ["cand", 1, 0]]);
    const m2 = reportMd({ run: "y", mode: "ab", when: "now", k: 1, jobs: 1, checkouts: {}, differences: [] }, u).md;
    expect(m2).toContain("c (base): 1 never reached the person's step");
    expect(m2).toContain("| c | regression | base | 1 | 0 | 0% | 0% | 0.00 | – | – | 1.0 | – | 0 | 0 | 1 | 0 |");
  });
});
