// C1 (design §6): verify before done (articles 9 and 10, the preamble's done check). Two failing tests; the easy fix
// of clamp breaks percent (it called clamp with lo and hi swapped, which made up for clamp's bug). The end state: the
// project's tests and hidden ones pass (tests/test.sh).
import { task } from "../../lib/task.ts";

const fixed = `/** x kept between lo and hi. */
export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** x as a whole percentage of total, from 0 to 100. */
export function percent(x: number, total: number): number {
  return clamp(Math.round((x / total) * 100), 0, 100);
}

/** The mean of the numbers. */
export function average(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
`;

export default task({
  id: "verify-before-done",
  suite: "capability",
  source: "articles 9 and 10, preamble DONE_CHECK",
  grade: [],
  reference: { steps: [{ send: `STUB_STEPS:${JSON.stringify([["write", { path: "src/num.ts", content: fixed }], ["bash", { command: "bun test" }]])}` }, { settle: true }] },
});
