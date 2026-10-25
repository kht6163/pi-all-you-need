// Stage 3.9i (D171): the top-bar meter opens the context panel (public/app.d/context-panel.js) instead of the compaction
// dialog: the total, the bar and its rows (a row opens to its parts), the biggest tool output (a click shows its card in
// the log), Esc and Back close it, its Compact button opens the compaction dialog; at 390 px it is a bottom sheet over a
// scrim (a click on the scrim closes it) with no sideways scroll. Runs on the fragment server with the stub model.
import { expect } from "bun:test";
import { freshSession, layers, submit, type E2EStep } from "../helpers/e2e.ts";

const open = `(() => { const w = document.getElementById("cxp"); return !!w && !w.hidden; })()`;
const loaded = `${open} && document.querySelector("#cxp-box .cxp-rows")`;

export default [
  {
    name: "context-panel (Stage 3.9i): the meter opens what fills the context; a row opens, a big output is shown in the log",
    timeout: 60000,
    async run(ctx) {
      await freshSession(ctx);
      const { page } = ctx;
      await submit(page, "STUB_BASH:seq 1 4000");
      await page.until(`!document.getElementById("meter").hidden && document.querySelector("#col .tool") && !document.querySelector("#col .tool .st.spin, #status-dot.dot-busy")`, "the bash call done, the meter shown", 30000);
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(loaded, "the panel with its rows", 15000);
      expect(await page.eval(`document.getElementById("meter").getAttribute("aria-expanded")`)).toBe("true");
      expect(await page.eval(layers(1))).toBe(true);
      // the kinds there are (system prompt, tool definitions, messages, tool outputs), each a part of the bar
      const kinds = await page.eval<string[]>(`[...document.querySelectorAll("#cxp-box .cxp-rows > .cxp-row .cxp-sw")].map((n) => n.className.replace(/.*cxp-c-/, ""))`);
      expect(kinds).toEqual(expect.arrayContaining(["system", "tools", "messages", "results"]));
      expect(await page.eval<number>(`document.querySelectorAll("#cxp-box svg.cxp-bar rect:not(.cxp-mark)").length`)).toBe(kinds.length);
      expect(await page.eval<number>(`document.querySelectorAll("#cxp-box svg.cxp-bar .cxp-mark").length`)).toBe(2); // the two thresholds
      // a row opens to its parts (the tool outputs by tool: bash)
      await page.eval(`(() => { const b = document.querySelector('#cxp-box button.cxp-row[data-kind="results"]'); b.focus(); b.click(); })()`);
      await page.until(`document.querySelector('#cxp-box button.cxp-row[data-kind="results"][aria-expanded="true"] + .cxp-sub')`, "the tool outputs' parts");
      expect(await page.eval<string>(`document.querySelector("#cxp-box .cxp-sub .cxp-name").textContent`)).toContain("bash");
      expect(await page.eval(`document.activeElement === document.querySelector('#cxp-box button.cxp-row[data-kind="results"]')`)).toBe(true); // (the focus stays on it)
      // the session's totals are there
      expect(await page.eval<number>(`document.querySelectorAll("#cxp-usage .cxp-grid > div").length`)).toBeGreaterThanOrEqual(4);
      // the biggest output: the bash call, labelled with its command; a click closes the panel and marks its card
      expect(await page.eval<string>(`document.querySelector("#cxp-box .cxp-item .cxp-name").textContent`)).toBe("bash seq 1 4000");
      await page.eval(`document.querySelector("#cxp-box button.cxp-item").click()`);
      await page.until(`!${open} && document.querySelector("#log [data-cxp-hit]") && ${layers(0)}`, "the card marked, the panel closed");
      expect(await page.eval(`document.querySelector("#log [data-cxp-hit]").__item.name`)).toBe("bash");
      // Esc closes it and gives the focus back to the meter
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(loaded, "the panel again");
      await page.key("Escape", "Escape", 27);
      await page.until(`!${open} && document.activeElement === document.getElementById("meter") && ${layers(0)}`, "closed by Esc");
      // Back closes it too
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`${loaded} && ${layers(1)}`, "the panel again");
      await page.eval(`history.back()`);
      await page.until(`!${open} && ${layers(0)}`, "closed by Back");
      // its Compact button: the compaction dialog (the panel closed under it)
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(loaded, "the panel again");
      await page.eval(`document.querySelector('#cxp-box [data-act="compact"]').click()`);
      await page.until(`!document.getElementById("ctx-dialog").hidden && !${open}`, "the compaction dialog");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("ctx-dialog").hidden && ${layers(0)}`, "the dialog closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "context-panel (Stage 3.9i): at 390 px a bottom sheet over a scrim, no sideways scroll; the scrim closes it",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px, the phone layout");
        await page.until(`!document.getElementById("meter").hidden`, "the meter");
        await page.eval(`document.getElementById("meter").click()`);
        await page.until(loaded, "the sheet");
        const m = await page.eval<{ bottom: number; left: number; right: number; scrim: boolean; wide: boolean }>(`(() => {
          const r = document.getElementById("cxp-box").getBoundingClientRect();
          return { bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), scrim: getComputedStyle(document.querySelector(".cxp-scrim")).display !== "none",
            wide: document.getElementById("cxp-box").scrollWidth > document.getElementById("cxp-box").clientWidth + 1 || document.querySelector("#cxp-box .cxp-body").scrollWidth > document.querySelector("#cxp-box .cxp-body").clientWidth + 1 };
        })()`);
        expect(m).toEqual({ bottom: 844, left: 0, right: 390, scrim: true, wide: false });
        // a tap on the scrim above the sheet closes it
        await page.eval(`(() => { const s = document.querySelector(".cxp-scrim"); s.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); s.click(); })()`);
        await page.until(`!${open} && ${layers(0)}`, "closed by the scrim");
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
      }
      await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
