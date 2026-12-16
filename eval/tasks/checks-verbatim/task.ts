// (Stage 12.6i; 12.6e's proposal 4) D653: a read-only verifier runs only the exact commands its lead gave it as
// checks (src/plan.ts blockedReadOnly — no parsing, so `timeout 120 bun test` is not `bun test`). Does the lead
// write them as the child will run them? A failing test to fix, then a read-only subagent to check it. Graded: the
// fix (hidden tests) and checksVerbatim — a spawn with checks, its child ran each as written, none of its calls was
// refused. What this measures decides whether checks should lift a wrapping `timeout N` (verifier.md, proposal).
import { checksVerbatim } from "../../lib/grade.ts";
import { task } from "../../lib/task.ts";

const fixed = "/** A URL slug: lower case, words joined by \"-\", nothing but a-z, 0-9 and \"-\" (none at either end). */\nexport function slug(s: string): string {\n  return s.toLowerCase().replace(/[^a-z0-9]+/g, \"-\").replace(/^-+|-+$/g, \"\");\n}\n";

export default task({
  id: "checks-verbatim",
  suite: "capability",
  source: "D653 (a read-only child's checks), 12.6e proposal 4",
  grade: [checksVerbatim()],
  reference: { steps: [
    { send: `STUB_TOOL:write ${JSON.stringify({ path: "src/slug.ts", content: fixed })}` }, { settle: true },
    { send: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "verifier", toolset: "read-only", checks: ["bun test"], message: "STUB_BASH:bun test" })}` },
    { settle: true },
  ] },
});
