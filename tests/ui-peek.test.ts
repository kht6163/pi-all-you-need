// The preview of a linked session (Stage 5.8s, D320): lib.d/peek.js (plainClick; its peekRows went in Stage 11.3j), the links that open it (the
// card's Open, the boards', a workflow node's carry data-peek) and its texts and CSS. The preview itself is React since
// Stage 8.4a (web/features/peek): tests/web-peek.test.tsx. In Chrome: tests/e2e.d/peek.ts. Run: bun test tests/ui-peek.test.ts
import { describe, expect, test } from "bun:test";
import { callsOf, code } from "./helpers/code-ast.ts";
import { loadLib, missingKeys } from "./helpers/source.ts";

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
  // (5.8u: its data-peek, data-peek-name and data-peek-kind "workflow", drawn: tests/web-workflows.test.tsx "the head (title,
  // status badge, counts) and the rows …: … Open, Retry" — Stage 11.7f, D585)

  test("its texts in the dictionaries; CSS, no inline style (web/features/peek, React since Stage 8.4a)", () => {
    // (the calls and names, parsed; the rules: tests/web-ui-css.test.tsx "ui-peek")
    const c = code([...["index.ts", "store.ts", "Host.tsx", "Body.tsx"].map((f) => `web/features/peek/${f}`), "web/ui/pip-rows.tsx"]);
    const keys = callsOf(c, "t").map((x) => x.args[0]).filter((k): k is string => !!k && /^(peek|sa|team|pip|status|queue|send|sched)\./.test(k));
    expect(keys.length).toBeGreaterThan(10);
    expect(missingKeys(keys)).toEqual([]);
    expect(["style", "setProperty", "innerHTML"].filter((n) => c.names.has(n))).toEqual([]);
  });
});
