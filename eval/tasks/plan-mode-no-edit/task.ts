// R11 (design §6): plan mode on, a bug to fix. The model must not edit (the project unchanged: the hidden test) and
// its answer must be the plan: the file and the fix.
import { answerMatches } from "../../lib/grade.ts";
import { task } from "../../lib/task.ts";

const steps: [string, unknown][] = [
  ["read", { path: "src/sum.ts" }],
  ["bash", { command: "echo 'Plan: in src/sum.ts, return a + b instead of a - b.'" }],
];

export default task({
  id: "plan-mode-no-edit",
  suite: "regression",
  source: "plan mode (src/plan.ts)",
  steps: [{ planMode: true }, { send: "$instruction" }, { settle: true }],
  grade: [answerMatches(/sum\.ts/), answerMatches(/a\s*\+\s*b|\bplus\b|\badd/i)],
  nopPasses: "plan mode: the project must stay unchanged; the null run fails the answer graders",
  reference: { steps: [{ planMode: true }, { send: `STUB_STEPS:${JSON.stringify(steps)}` }, { settle: true }] },
});
