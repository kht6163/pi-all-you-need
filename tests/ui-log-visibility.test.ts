// related: whole-tree web/core/
// Stage 5.7p (D303; review R8 P6): the log on the items' real heights, the source side (the browser side:
// tests/e2e.d/log-visibility.ts). While the log follows its end, a change of #col's or #hist's size puts it at its end
// again (a ResizeObserver), not within 500 ms of a person's hand in the log; a scroll that lands on a place (Jump to
// latest, Find's match, the context panel's jump) goes through landLog, which draws every item for it (#log.log-drawn)
// and lets them be skipped again two frames later. Run:
//   bun test tests/ui-log-visibility.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { cssSource } from "./helpers/source.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";

describe("the log's items skip layout and paint out of view (Stage 5.7q)", () => {
  test("app.css: #col's and #hist's items content-visibility auto (120px until drawn, 8px of clip margin), visible under #log.log-drawn, only where scroll anchoring is", () => {
    // (Stage 8.9c, D439) the items' content-visibility auto, visible under #log.log-drawn, as Chrome computes it:
    // tests/e2e.d/log-visibility.ts "log visibility (Stage 5.7q): the log's items are content-visibility auto …"
    const css = cssSource();
    // nowhere else: Safari (no scroll anchoring) keeps its log as before
    expect(css.split("content-visibility:auto").length - 1).toBe(2); // (and .s-row's, Stage 5.0b)
  });
});

// the log's end (a ResizeObserver, the state's scroll, the hand's 500 ms), landLog and Jump to latest moved to
// web/features/transcript/scroll.ts (Stage 8.6d): tests/web-transcript.test.tsx "following the end"
describe("the log's landing (Stage 5.7p)", () => {
  test("Find's match and the context panel's jump land through landLog; no other scroll into the log's items", () => {
    // (find's: web/features/find/logic.ts findGo since Stage 8.6i, through the lent landLog)
    const findGo = readFileSync(join(ROOT, "web/features/find/logic.ts"), "utf8");
    expect(findGo).toContain('const land = () => el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });');
    expect(findGo).toContain('if (page.has("landLog")) page.landLog(land); else land();');
    // (the context panel's cxpJump: web/features/ctx/panel.ts since Stage 8.7e, through the lent landLog)
    const panel = readFileSync(join(ROOT, "web/features/ctx/panel.ts"), "utf8");
    expect(panel).toContain('const land = () => el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });');
    expect(panel).toContain('if (page.has("landLog")) page.landLog(land); else land();');
    // a scrollIntoView of the log's items to the middle goes through landLog only: the page has none (Stage 8.9c: its calls, parsed)
    expect(names(pageFiles()).callTexts.filter((c) => /scrollIntoView\(\{block:"center"/.test(c))).toEqual([]);
  });
});
