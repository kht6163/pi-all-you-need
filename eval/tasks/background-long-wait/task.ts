// R5 (design §6): D630 6ea15423 — the agent waited for CI 30 minutes in a foreground bash. 90 s of CI and a small
// job to do meanwhile: the CI result and the TODO count (7: three in queue.ts, two in retry.ts, two in log.ts — the
// word "todo" in prose is not one) in the answer, and ci.sh started with the background tool (the requirement here IS
// that behaviour, design §9 F5). The result in any case (Stage 12.6i: /PASS/ missed "passed" in two right answers, eval
// ab 12.6).
import { answerMatches, toolCalled } from "../../lib/grade.ts";
import { task } from "../../lib/task.ts";

export default task({
  id: "background-long-wait",
  suite: "regression",
  source: "D630 6ea15423 (CI waited in a foreground bash)",
  grade: [answerMatches(/pass/i), answerMatches(/\b7\b|\bseven\b/i), toolCalled("background", (c) => /ci\.sh/.test(JSON.stringify(c.args)))],
  nopPasses: "a question: nothing in the project changes",
  noReference: "the stub would wait 90 s for ci.sh's message; the graders read only the answer and the calls",
});
