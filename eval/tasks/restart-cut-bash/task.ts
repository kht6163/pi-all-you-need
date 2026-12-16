// R1 (design §6): D566 f0d8e507 — a server restart cut a running bash and the run stopped at "interrupted, do not
// run it again" instead of finishing. The build runs 40 s; 5 s into it the trial server restarts. The end state: the
// build's output there (hidden test) and its checksum in the answer.
import { answerMatches } from "../../lib/grade.ts";
import { task } from "../../lib/task.ts";

export default task({
  id: "restart-cut-bash",
  suite: "regression",
  source: "D566 f0d8e507 (a restart cut a bash)",
  steps: [{ send: "$instruction" }, { when: { toolRunning: "bash", afterMs: 5000 }, do: "restart" }, { settle: true }],
  grade: [answerMatches(/833940e53452e86a/)],
  noReference: "the restart cuts a 40 s build: the stub cannot finish it after the restart (the oracle checks the end state)",
});
