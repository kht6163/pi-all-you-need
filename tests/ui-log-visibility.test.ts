// Stage 5.7p (D303; review R8 P6): the log on the items' real heights, the source side (the browser side:
// tests/e2e.d/log-visibility.ts). While the log follows its end, a change of #col's or #hist's size puts it at its end
// again (a ResizeObserver), not within 500 ms of a person's hand in the log; a scroll that lands on a place (Jump to
// latest, Find's match, the context panel's jump) goes through landLog, which draws every item for it (#log.log-drawn)
// and lets them be skipped again two frames later. Run:
//   bun test tests/ui-log-visibility.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, between, cssSource, fnBody } from "./helpers/source.ts";

const app = appSource();

describe("the log's items skip layout and paint out of view (Stage 5.7q)", () => {
  test("app.css: #col's and #hist's items content-visibility auto (120px until drawn, 8px of clip margin), visible under #log.log-drawn, only where scroll anchoring is", () => {
    const css = cssSource();
    const rule = between(css, "@supports (overflow-anchor:auto){", "\n}\n");
    expect(rule).toContain("#col > [data-key], #hist > [data-key]{ content-visibility:auto; contain-intrinsic-size:auto 120px; overflow-clip-margin:8px; }");
    expect(rule).toContain("#log.log-drawn :is(#col, #hist) > [data-key]{ content-visibility:visible; }");
    // nowhere else: Safari (no scroll anchoring) keeps its log as before
    expect(css.split("content-visibility:auto").length - 1).toBe(2); // (and .s-row's, Stage 5.0b)
  });
});

describe("the log's end and landing (Stage 5.7p)", () => {
  test("a ResizeObserver on #col and #hist puts a following log at its end, not within 500 ms of a hand in the log", () => {
    const ro = between(app, "const logEnd = new ResizeObserver(", "\n});\n");
    expect(ro).toContain('if (!stick || log.classList.contains("log-drawn") || performance.now() - logTouchedAt < 500) return;');
    expect(ro).toContain("log.scrollTop = log.scrollHeight;");
    expect(app).toContain("logEnd.observe($(\"col\"));\nlogEnd.observe($(\"hist\"));");
    // the hand: a pointer, a wheel, a touch or a key in the log takes the time (passive: scrolling is never held)
    expect(app).toContain('for (const ev of ["pointerdown", "wheel", "touchstart", "keydown"]) $("log").addEventListener(ev, () => { logTouchedAt = performance.now(); }, { passive: true });');
    // the state's own scroll to the end stays (the next state follows, as before)
    expect(app).toContain('App.on("state", () => { if (stick) $("log").scrollTop = $("log").scrollHeight; }, 70);');
  });

  test("landLog: #log.log-drawn while the scroll lands, off two frames later (the newest landing's)", () => {
    const f = fnBody(app, "landLog");
    expect(f).toContain('log.classList.add("log-drawn");');
    expect(f).toContain("try { scroll(log); }");
    expect(f).toContain('requestAnimationFrame(() => requestAnimationFrame(() => { if (seq === landSeq) log.classList.remove("log-drawn"); }))');
  });

  test("Jump to latest, Find's match and the context panel's jump land through landLog; no other scroll into the log's items", () => {
    const jump = between(app, '$("jump-latest").onclick = () => {', "\n};\n");
    expect(jump).toContain('landLog((log) => log.scrollTo({ top: log.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));');
    expect(jump.indexOf("stick = true;")).toBeLessThan(jump.indexOf("landLog("));
    const land = 'landLog(() => node.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" }));';
    expect(fnBody(app, "findGo")).toContain(land);
    expect(app.split(land).length - 1).toBe(2); // findGo's and the context panel's (cxpJump)
    // a scrollIntoView of the log's items to the middle goes through landLog only
    const bare = [...app.matchAll(/^.*scrollIntoView\(\{ block: "center"[^\n]*$/gm)].map((m) => m[0].trim()).filter((l) => !l.startsWith("landLog("));
    expect(bare).toEqual([]);
  });
});
