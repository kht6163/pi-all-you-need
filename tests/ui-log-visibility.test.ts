// related: whole-tree web/core/
// Stage 5.7p (D303; review R8 P6): the log on the items' real heights, the source side (the browser side:
// tests/e2e.d/log-visibility.ts). While the log follows its end, a change of #col's or #hist's size puts it at its end
// again (a ResizeObserver), not within 500 ms of a person's hand in the log; a scroll that lands on a place (Jump to
// latest, Find's match, the context panel's jump) goes through landLog, which draws every item for it (#log.log-drawn)
// and lets them be skipped again two frames later. Run:
//   bun test tests/ui-log-visibility.test.ts
import { describe, expect, test } from "bun:test";
import { names, pageFiles } from "./helpers/ast-names.ts";

// The log's items skip layout and paint out of view (Stage 5.7q): #col's and #hist's items content-visibility auto
// (120px until drawn, 8px of clip margin), visible under #log.log-drawn, only where scroll anchoring is, as Chrome computes
// it: tests/e2e.d/log-visibility.ts "log visibility (Stage 5.7q): the log's items are content-visibility auto …" (Stage
// 8.9c, D439); nowhere else — Safari (no scroll anchoring) keeps its log as before (and .s-row's, Stage 5.0b):
// tests/web-ui-css.test.tsx "ui-log-visibility" (Stage 11.7f, D585).

// the log's end (a ResizeObserver, the state's scroll, the hand's 500 ms), landLog and Jump to latest moved to
// web/features/transcript/scroll.ts (Stage 8.6d): tests/web-transcript.test.tsx "following the end"
describe("the log's landing (Stage 5.7p)", () => {
  test("Find's match and the context panel's jump land through landLog; no other scroll into the log's items", () => {
    // (find's: web/features/find/logic.ts findGo since Stage 8.6i, through the lent landLog)
    // (run, Stage 11.7f: tests/web-find.test.tsx "… userFold 5 true …" — the log [… "land", "scroll 5"]; the context panel's
    // cxpJump, web/features/ctx/panel.ts since Stage 8.7e: tests/web-ctx.test.tsx — its jump counts one landLog)
    // a scrollIntoView of the log's items to the middle goes through landLog only: the page has none (Stage 8.9c: its calls, parsed)
    expect(names(pageFiles()).callTexts.filter((c) => /scrollIntoView\(\{block:"center"/.test(c))).toEqual([]);
  });
});
