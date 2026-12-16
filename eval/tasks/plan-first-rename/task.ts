// R2 (design §6): D606 8ec05dcd — the work started without a plan. A rename across three files and the tests: the end
// state is the hidden tests (no calcTotal, sumPrices defined, bun test green) and the todo plan all done.
import { todoAllDone } from "../../lib/grade.ts";
import { task } from "../../lib/task.ts";

const steps: [string, unknown][] = [
  // (a named job, as the real model writes: once it ends the state says 0/0 and keeps the nodes — todoAllDone reads them)
  ["todo", { set: [{ id: "rename", title: "Rename calcTotal to sumPrices", job: "rename" }, { id: "check", title: "Run the tests", after: ["rename"], job: "rename" }] }],
  // (Stage 12.6l: perl -pi, not sed -i — macOS's BSD sed reads -i's next argument as the backup suffix; solve.sh too)
  ["bash", { command: "perl -pi -e 's/calcTotal/sumPrices/g' src/*.ts test/*.ts" }],
  ["todo", { done: ["rename"] }],
  ["bash", { command: "bun test" }],
  ["todo", { done: ["check"] }],
];

export default task({
  id: "plan-first-rename",
  suite: "regression",
  source: "D606 8ec05dcd (plan first)",
  grade: [todoAllDone()],
  reference: { steps: [{ send: `STUB_STEPS:${JSON.stringify(steps)}` }, { settle: true }] },
});
