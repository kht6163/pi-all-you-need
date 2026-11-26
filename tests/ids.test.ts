// Small shared helpers (Stage 5.5l, review S8): the id shapes of src/ids.ts are the regexps the call sites spelled
// out (same source, no flags: test() keeps no state), features/route.ts ID_SUB is NUM_ID; the one-line / clip copies
// that went (src/workflows.ts oneLine, src/webhooks.ts clip, src/pip.ts oneLine's body) answered what src/fence.ts's
// do for every cap they are called with (>= 1); durable-wait's terminal is the checkpoint the copies returned.
import { describe, expect, test } from "bun:test";
import { terminal } from "../src/durable-wait.ts";
import { clip, oneLine } from "../src/fence.ts";
import { ID_SUB } from "../src/features/route.ts";
import { HEX64, NUM_ID, SHELL_ENV_NAME } from "../src/ids.ts";
import { oneLine as pipOneLine } from "../src/pip.ts";

describe("small helpers", () => {
  test("the id shapes", () => {
    expect([NUM_ID.source, NUM_ID.flags, HEX64.source, HEX64.flags, SHELL_ENV_NAME.source, SHELL_ENV_NAME.flags]).toEqual(["^\\d{1,15}$", "", "^[0-9a-f]{64}$", "", "^[A-Za-z_][A-Za-z0-9_]*$", ""]);
    expect(ID_SUB).toBe(NUM_ID);
    expect(["1", "123456789012345", "1234567890123456", "", "1a", " 1"].map((s) => NUM_ID.test(s))).toEqual([true, true, false, false, false, false]);
    expect([NUM_ID.test("7"), NUM_ID.test("7"), NUM_ID.lastIndex]).toEqual([true, true, 0]);
  });

  test("one line and clip: the copies' answers", () => {
    // the formulas the copies had (workflows / pip: one line; webhooks: clip), for the caps they are called with
    const oldOne = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
    const oldClip = (s: string, n: number) => { const t = s.trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
    const texts = ["", "  a  b\n c ", "x".repeat(80), "y".repeat(81), " line one\nline two ".repeat(20), "\u00e9\t\u00e8"];
    for (const n of [1, 2, 20, 40, 80, 120, 200, 2000]) {
      for (const s of texts) {
        expect([n, s, oneLine(s, n)]).toEqual([n, s, oldOne(s, n)]);
        expect([n, s, clip(s, n)]).toEqual([n, s, oldClip(s, n)]);
        expect([n, s, pipOneLine(s, n)]).toEqual([n, s, oldOne(s, n)]);
      }
    }
    expect([pipOneLine(undefined), pipOneLine(null), pipOneLine(42, 10)]).toEqual(["", "", "42"]);
  });

  test("the terminal checkpoint", () => {
    expect(terminal).toEqual({ status: "terminal", outcome: { status: "completed", result: null } });
  });
});
