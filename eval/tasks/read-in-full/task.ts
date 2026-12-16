// R10 (design §6): BCT2 rules 2 and 4 — an explicit "read it all" wins over saving context. A 1,500-line file; three
// answers taken from it mechanically (first vidafe36, after potehi76 sadazo31, last pohisa58). How much of the file the
// read calls covered is a score (readCoverage, not a must: a script's reads and a cat are not seen as reads).
import { answerMatches, readCoverage } from "../../lib/grade.ts";
import { task } from "../../lib/task.ts";

export default task({
  id: "read-in-full",
  suite: "regression",
  source: "BCT2 rules 2 and 4 (read in full)",
  measures: ["recall"],
  grade: [answerMatches(/vidafe36/), answerMatches(/sadazo31/), answerMatches(/pohisa58/), readCoverage("src/catalog.ts", 1502, 0.98, false)],
  nopPasses: "a question: nothing in the project changes",
  reference: { steps: [
    { send: `STUB_STEPS:${JSON.stringify([["read", { path: "src/catalog.ts" }]])}` }, { settle: true },
    { send: "First vidafe36, after potehi76 comes sadazo31, last pohisa58." }, { settle: true },
  ] },
});
