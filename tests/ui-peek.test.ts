// The preview of a linked session (Stage 5.8s, D320): lib.d/peek.js (plainClick; its peekRows went in Stage 11.3j), the links that open it (the
// card's Open, the boards', a workflow node's carry data-peek) and its texts and CSS. The preview itself is React since
// Stage 8.4a (web/features/peek): tests/web-peek.test.tsx. In Chrome: tests/e2e.d/peek.ts. Run: bun test tests/ui-peek.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { cssSource, loadLib, missingKeys, publicSource } from "./helpers/source.ts";

const UI = loadLib();

describe("lib.d/peek.js", () => {
  test("plainClick: the left button with no modifier only (any other click keeps the link's href: a new tab or window)", () => {
    const c = (o: Record<string, unknown> = {}) => UI.plainClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
    expect([c(), c({ ctrlKey: true }), c({ metaKey: true }), c({ shiftKey: true }), c({ altKey: true }), c({ button: 1 }), c({ button: 2 }), UI.plainClick(null)]).toEqual([true, false, false, false, false, false, false, false]);
  });
  // (Stage 11.3j, D574) peekRows went: the preview draws the main log's rows (tests/web-peek.test.tsx "the preview's log")
});

describe("the preview's links", () => {
  // (the card's Open carries the preview: React since Stage 8.4c, tests/web-subagents.test.tsx)

  // (Stage 5.8u) a workflow node's open: the same preview (the boards' opens, React since Stage 8.4b: tests/web-running.test.tsx)
  test("(5.8u) a workflow node's open carries the preview", () => {
    const wf = readFileSync(join(ROOT, "web/features/workflows/WorkflowCard.tsx"), "utf8"); // (React since Stage 8.2j)
    for (const s of ["data-peek={node.sessionId}", 'data-peek-kind="workflow"']) expect([s, wf.includes(s)]).toEqual([s, true]);
  });

  test("its texts in the dictionaries; CSS, no inline style (web/features/peek, React since Stage 8.4a)", () => {
    const code = ["index.ts", "store.ts", "Host.tsx", "Body.tsx"].map((f) => readFileSync(join(ROOT, "web/features/peek", f), "utf8")).join("\n") + readFileSync(join(ROOT, "web/ui/pip-rows.tsx"), "utf8");
    const keys = [...code.matchAll(/t\("((?:peek|sa|team|pip|status|queue|send|sched)\.[\w.]+)"/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(10);
    expect(missingKeys(keys)).toEqual([]);
    expect(code).not.toMatch(/style=|setProperty|innerHTML/);
    const css = cssSource();
    for (const sel of [".peek-panel{", ".peek-log{", ".peek-form{", ".peek-text{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });
});
