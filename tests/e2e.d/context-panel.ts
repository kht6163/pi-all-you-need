// Stage 3.9i (D171): what fills the context; since Stage 10.4k (D501) drawn in the session overview under its context
// row from the start (was a panel the overview's "Details" opened — shown, it took a grid row of .app and covered the
// overview): the total, the bar and its rows (a row opens to its parts), the biggest tool output (a click shows its card
// in the log; on a phone the overview closes first), the session's totals under the usage row, the row's Summarize opens
// the compaction dialog; the conversation column keeps its height; at 390 px no sideways scroll. Runs on the fragment
// server with the stub model.
import { expect } from "bun:test";
import { freshSession, layers, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

const CX = `document.getElementById("ov-cx")`;
const loaded = `!!document.querySelector("#ov-cx .cxp-rows")`;
/** The conversation column fills the window's height (no extra grid row) and the composer sits at its foot. */
const fullHeight = `(() => { const m = document.querySelector(".main").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect();
  return Math.abs(m.height - innerHeight) <= 24 && f.bottom > innerHeight - 80; })()`;

export default [
  {
    name: "context-panel (D501): the overview draws what fills the context; a row opens, a big output is shown in the log",
    timeout: 60000,
    async run(ctx) {
      await freshSession(ctx);
      const { page } = ctx;
      await submit(page, "STUB_BASH:seq 1 4000");
      await page.until(`!document.getElementById("meter").hidden && document.querySelector("#col .tool") && !document.querySelector("#col .tool .st.spin, #status-dot.dot-busy")`, "the bash call done, the meter shown", 30000);
      expect(await page.eval(fullHeight)).toBe(true);
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`${loaded} && document.getElementById("meter").getAttribute("aria-expanded") === "true"`, "the overview with the context's rows", 15000);
      // in the overview, right under the context row; no Details, no layer of its own; the column's height kept
      expect(await page.eval(`[!!document.querySelector("#ov-context + #ov-cx"), !document.getElementById("ov-context-more"), !document.getElementById("cxp"), ${fullHeight}]`)).toEqual([true, true, true, true]);
      expect(await page.eval(layers(0))).toBe(true);
      // (Stage 10.6l) the context row inside the panel: its buttons never past it; its value and the total one line each
      expect(await page.eval(`(() => { const a = document.getElementById("aside").getBoundingClientRect(), v = document.querySelector("#ov-context .ov-v"), b = document.querySelector("#ov-cx .cxp-total"); const lh = (n) => parseFloat(getComputedStyle(n).lineHeight) || 20; return [[...document.querySelectorAll("#ov-context .ov-a")].every((n) => n.getBoundingClientRect().right <= a.right + 0.5), v.getBoundingClientRect().height < 1.8 * lh(v), b.getBoundingClientRect().height < 1.8 * lh(b)]; })()`)).toEqual([true, true, true]);
      // the kinds there are (system prompt, tool definitions, messages, tool outputs), each a part of the bar
      const kinds = await page.eval<string[]>(`[...document.querySelectorAll("#ov-cx .cxp-rows > .cxp-row .cxp-sw")].map((n) => n.className.replace(/.*cxp-c-/, ""))`);
      expect(kinds).toEqual(expect.arrayContaining(["system", "tools", "messages", "results"]));
      expect(await page.eval<number>(`document.querySelectorAll("#ov-cx svg.cxp-bar rect:not(.cxp-mark)").length`)).toBe(kinds.length);
      expect(await page.eval<number>(`document.querySelectorAll("#ov-cx svg.cxp-bar .cxp-mark").length`)).toBe(2); // the two thresholds
      // a row opens to its parts (the tool outputs by tool: bash)
      await page.eval(`(() => { const b = document.querySelector('#ov-cx button.cxp-row[data-kind="results"]'); b.focus(); b.click(); })()`);
      await page.until(`document.querySelector('#ov-cx button.cxp-row[data-kind="results"][aria-expanded="true"] + .cxp-sub')`, "the tool outputs' parts");
      expect(await page.eval<string>(`document.querySelector("#ov-cx .cxp-sub .cxp-name").textContent`)).toContain("bash");
      expect(await page.eval(`document.activeElement === document.querySelector('#ov-cx button.cxp-row[data-kind="results"]')`)).toBe(true); // (the focus stays on it)
      // the session's totals: under the usage row
      expect(await page.eval<number>(`document.querySelectorAll("#ov-cost + #cxp-usage .cxp-grid > div").length`)).toBeGreaterThanOrEqual(4);
      // the overview has no sideways scroll
      expect(await page.eval(`(() => { const a = document.querySelector("#aside .aside-body") || document.getElementById("aside"); return a.scrollWidth <= a.clientWidth + 1; })()`)).toBe(true);
      // the biggest output: the bash call, labelled with its command; a click marks its card (the overview stays beside)
      expect(await page.eval<string>(`document.querySelector("#ov-cx .cxp-item .cxp-name").textContent`)).toBe("bash seq 1 4000");
      await page.eval(`document.querySelector("#ov-cx button.cxp-item").click()`);
      await page.until(`!!${CX} && document.querySelector("#log [data-cxp-hit]")`, "the card marked, the overview still open");
      expect(await page.eval(`document.querySelector("#log [data-cxp-hit]").__item.name`)).toBe("bash");
      // the row's Summarize: the compaction dialog
      await page.eval(`document.getElementById("ov-context-compact").click()`);
      await page.until(`!document.getElementById("ctx-dialog").hidden`, "the compaction dialog");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("ctx-dialog").hidden`, "the dialog closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "context-panel (D501): at 390 px the overview holds it with no sideways scroll; a big output closes the overview and shows its card",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px, the phone layout");
        await page.until(`!document.getElementById("meter").hidden`, "the meter");
        await page.eval(`(() => { if (!document.getElementById("ov")) document.getElementById("meter").click(); })()`); // (open since the step before)
        await page.until(loaded, "the overview with the context's rows");
        const m = await page.eval<{ left: number; right: number; wide: boolean }>(`(() => {
          const r = document.getElementById("ov-cx").getBoundingClientRect(), a = document.querySelector("#aside .aside-body") || document.getElementById("aside");
          return { left: Number(r.left >= 0), right: Number(r.right <= 390), wide: a.scrollWidth > a.clientWidth + 1 || document.documentElement.scrollWidth > 390 };
        })()`);
        expect(m).toEqual({ left: 1, right: 1, wide: false });
        await page.eval(`(() => { for (const n of document.querySelectorAll("#log [data-cxp-hit]")) delete n.dataset.cxpHit; document.querySelector("#ov-cx button.cxp-item").click(); })()`);
        await page.until(`!document.getElementById("ov") && document.getElementById("aside").hidden && document.querySelector("#log [data-cxp-hit]")`, "the overview closed, the card marked");
      } finally {
        await viewport(page, null);
      }
      await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
