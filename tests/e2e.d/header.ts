// Stage 3.6e: the phone header keeps the session title readable (one row squeezed the title to ~1 px at 390 px). Stage
// 10.1a (D472, F28; mock p1): below 900 px it is one row, a pill no taller than 56 px: the menu, the title, the state and
// ⋯; the project chip, the pills, the meter, Changes and + are not shown there (the overview, ⋯ and the drawer have them). The header's optional parts are shown here as a session with all of them would show them
// (hidden flags off, sample text), then put back; the width is back to the desktop at the end.
import { expect } from "bun:test";
import { freshSession, viewport, type E2EStep } from "../helpers/e2e.ts";

const PARTS = ["proj-chip", "archived-pill", "wt-pill", "instr-chip", "goal-chip", "sched-chip", "mem-chip", "meter", "changes-btn"];
/** (Stage 9.9a, D464, F4; mock d1) shown or not, these pills stay out of the bar: the overview says them */
const GONE = ["instr-chip", "goal-chip", "sched-chip"];
/** What the header shows at the current width: the title's width, the first row's members, and every shown control hit
    at its centre (not covered, inside the screen), no horizontal overflow. */
const MEASURE = `(() => {
  const bar = document.querySelector(".topbar"), t = document.getElementById("title-btn").getBoundingClientRect();
  const row = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return Math.round(r.top + r.height / 2); }; // a row by its middle
  // (Stage 8.7j: the top bar's own parts are drawn in display-contents hosts, span.host-part: their children are the bar's items)
  const shown = [...bar.children].flatMap((e) => e.classList.contains("host-part") ? [...e.children] : [e]).filter((e) => !e.hidden && e.getClientRects().length && getComputedStyle(e).display !== "none");
  const bad = shown.filter((e) => { const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.width < 1 || r.left < 0 || r.right > innerWidth + 0.5 || !hit || !(e === hit || e.contains(hit)); }).map((e) => e.id || e.className);
  return { gone: ${JSON.stringify(GONE)}.filter((id) => getComputedStyle(document.getElementById(id)).display !== "none"), title: Math.round(t.width), firstRow: [row("menu"), row("title-btn"), row("top-more")], height: Math.round(bar.getBoundingClientRect().height),
    phoneHidden: ${JSON.stringify([...PARTS, "new-top"])}.filter((id) => getComputedStyle(document.getElementById(id)).display !== "none" && document.getElementById(id).getClientRects().length > 0),
    overflow: bar.scrollWidth > bar.clientWidth + 1, bad };
})()`;

/** Shows every optional part with sample text, as a session with all of them would (each part's own hidden flag kept
    once, for the finally). */
const SHOW = `(() => {
  document.getElementById("title").textContent = "A long session title that keeps going past the edge of a phone";
  for (const id of ${JSON.stringify(PARTS)}) { const e = document.getElementById(id); if (e.dataset.e2eHidden === undefined) e.dataset.e2eHidden = e.hidden ? "1" : ""; e.hidden = false; }
  document.getElementById("wt-branch").textContent = "feature/header";
  // (Stage 5.6i) the work chip as a session with a list and a goal shows it (its parts' hidden flags kept as PARTS' are)
  for (const id of ["progress-chip-prog", "progress-chip-goal"]) { const e = document.getElementById(id); if (e.dataset.e2eHidden === undefined) e.dataset.e2eHidden = e.hidden ? "1" : ""; e.hidden = false; }
  document.getElementById("progress-chip-count").textContent = "3/7";
  document.getElementById("progress-chip-now").textContent = "Now: write the tests";
  document.getElementById("goal-chip-text").textContent = "2/5";
  document.getElementById("sched-chip-text").textContent = "2";
  document.getElementById("meter-pct").textContent = "12%";
})()`;

export default [
  {
    name: "phone header: the title keeps its room at 390 and 320 px, every control reachable (Stage 3.6e)",
    run: async (ctx) => {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`document.getElementById("progress-chip-prog") && document.getElementById("goal-chip-text")`, "the work chip drawn (a lazy part, Stage 8.8g2)");
      try {
        for (const [width, min] of [[390, 120], [320, 72]] as const) {
          await viewport(page, { width, height: 844, deviceScaleFactor: 1, mobile: true });
          await page.until(`innerWidth === ${width} && document.getElementById("sidebar").inert`, `${width} px, the phone layout`);
          // (Stage 3.8l: the parts are shown and measured in one evaluation: the new session's first state can land after
          // freshSession and draw its own title ("New session", ~46 px) and hidden flags over parts shown earlier)
          const m = await page.eval<{ gone: string[]; title: number; firstRow: number[]; height: number; phoneHidden: string[]; overflow: boolean; bad: string[] }>(`(() => { ${SHOW}; return ${MEASURE}; })()`);
          expect(m.title).toBeGreaterThanOrEqual(min);
          expect(Math.max(...m.firstRow) - Math.min(...m.firstRow)).toBeLessThanOrEqual(2); // menu, title and ⋯ on one row
          expect([m.height <= 56, m.phoneHidden]).toEqual([true, []]); // (Stage 10.1a) one row: no second row
          expect(m.overflow).toBe(false);
          expect(m.bad).toEqual([]);
          expect(m.gone).toEqual([]);
        }
      } finally {
        await viewport(page, null);
        await page.eval(`(() => { for (const id of ${JSON.stringify([...PARTS, "progress-chip-prog", "progress-chip-goal"])}) { const e = document.getElementById(id); e.hidden = e.dataset.e2eHidden === "1"; delete e.dataset.e2eHidden; } })()`);
      }
      await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
      // the desktop header is one row again
      expect(await page.eval<number>(`Math.round(document.querySelector(".topbar").getBoundingClientRect().height)`)).toBeLessThanOrEqual(64);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
