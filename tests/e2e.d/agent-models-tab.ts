// Stage 3.8k (D153): Settings > Subagents & team (web/features/subagent-models) in Chrome, and the Models tab's link to it.
// At 390 px: the badge is a dot on the icon tab, nothing overflows sideways, and with touch emulated the x is 44 x 44; at
// 760 px every tab name is whole (the bar scrolls). The server's list is empty again at the end (later modules see none).
// (Stage 11.7x) The tab's order, the add/remove/gone-chip flow, the badge and the Models tab's fold are the component
// tests' (web-subagent-models, web-models-tab, web-settings: the same inputs and results; a gone chip's line-through and
// the link at the column's end are asserted there from the stylesheet and the pane).
import { expect } from "bun:test";
import { freshSession, postFromPage, setValue, viewport, type E2EStep } from "../helpers/e2e.ts";

const STUB = "piayn-stub/stub";
const ROW = `document.querySelector('#sml-list input[name="sml-model"][value="${STUB}"]')`;
const listed = `fetch("/api/settings/subagent-models").then((r) => r.json()).then((j) => JSON.stringify(j.subagentModels))`;
const chips = `[...document.querySelectorAll("#sml-chips .sml-chip")].map((c) => c.querySelector(".sml-x").dataset.key + (c.classList.contains("gone") ? ":gone" : ""))`;
/** Every node of `sel` inside its own box and not scrolling sideways; the page not wider than the window. */
const fits = (sel: string) => `(() => { const c = document.querySelector(${JSON.stringify(sel)}), r = c.getBoundingClientRect();
  const inside = [...c.querySelectorAll("*")].filter((n) => n.getClientRects().length).every((n) => { const b = n.getBoundingClientRect(); return b.width === 0 || (b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && (n.clientWidth === 0 || n.scrollWidth <= n.clientWidth + 1)); });
  return [document.documentElement.scrollWidth <= innerWidth, r.width > 0, r.left >= 0, r.right <= innerWidth + 0.5, inside]; })()`;

export default [
  {
    name: "agent models tab (Stage 3.8k): 390 px: the badge a dot on the icon tab, no sideways overflow, the x 44 px with touch",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(`location.hash = "#settings/models"`);
      await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-models").hidden`, "Settings > Models");
      expect(await postFromPage(page, "/api/settings/subagent-models", { model: STUB, on: true })).toBe(200);
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && matchMedia("(max-width: 599px)").matches`, "390 px");
        // the Models tab chosen: the Subagents & team tab is an icon with a dot (its number visually hidden)
        await page.eval(`document.getElementById("st-tab-models").click()`);
        await page.until(`!document.getElementById("st-models").hidden && !document.getElementById("sml-badge").hidden`, "the Models tab, the badge loaded");
        expect(await page.eval(`(() => { const b = document.getElementById("sml-badge"), s = getComputedStyle(b), r = b.getBoundingClientRect(), t = document.getElementById("st-tab-agent-models").getBoundingClientRect(); return [b.textContent, Math.round(r.width), Math.round(r.height), s.fontSize, r.left >= t.left && r.right <= t.right + 0.5]; })()`))
          .toEqual(["1", 8, 8, "0px", true]);
        expect(await page.eval(fits("#st-models .pv-col"))).toEqual([true, true, true, true, true]);
        // [Change] under the current default (a column), the link fits
        expect(await page.eval(`(() => { const c = document.querySelector("#st-models .pv-current").getBoundingClientRect(), b = document.getElementById("sm-change").getBoundingClientRect(); return b.top >= c.bottom - 0.5; })()`)).toBe(true);
        // the tab itself: a long gone key (page-only) wraps inside its chip
        // (the tab's own load (smlLoad) puts a new smlState from the server: waited for, else it can land after the
        // page-only key below and take it away again — under load it did)
        await page.eval(`window.__e2eSml = __piayn.smlState; document.getElementById("st-tab-agent-models").click()`);
        await page.until(`__piayn.smlState !== window.__e2eSml && !document.getElementById("st-agent-models").hidden && document.querySelectorAll("#sml-chips .sml-chip").length === 1`, "the tab at 390 px with its chip, loaded");
        await page.eval(`delete window.__e2eSml`);
        expect(await page.eval(`(() => { const b = document.getElementById("sml-badge"); return [getComputedStyle(b).fontSize, b.getBoundingClientRect().width > 8]; })()`)).toEqual(["12px", true]); // (the chosen tab shows its name and the number: the .cnt part, Stage 9.8e)
        await page.eval(`__piayn.smlState = { ...__piayn.smlState, list: [...__piayn.smlState.list, "piayn-stub/" + "x".repeat(200)] }; __piayn.smlRender()`);
        await page.until(`document.querySelectorAll("#sml-chips .sml-chip.gone").length === 1`, "the long gone chip drawn");
        await page.eval(setValue("#sml-q", "stub"));
        await page.until(`!document.getElementById("sml-list").hidden && !!${ROW}`, "the rows");
        expect(await page.eval(fits("#st-agent-models .pv-col"))).toEqual([true, true, true, true, true]);
        // touch: the x 44 x 44
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`matchMedia("(pointer: coarse)").matches`, "touch");
        expect(await page.eval(`[...document.querySelectorAll("#sml-chips .sml-x")].map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })`)).toEqual([[44, 44], [44, 44]]);
        // 760 px (a row of named tabs): every name whole (the bar scrolls instead), the badge a pill, no sideways page
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, { width: 760, height: 844, deviceScaleFactor: 1, mobile: false });
        await page.until(`innerWidth === 760 && !matchMedia("(max-width: 599px)").matches`, "760 px");
        await page.eval(`document.getElementById("st-tab-models").click()`);
        await page.until(`!document.getElementById("st-models").hidden`, "the Models tab at 760 px");
        expect(await page.eval(`[[...document.querySelectorAll("#st-tabs [role=tab] span")].filter((s) => s.scrollWidth > s.clientWidth + 1).length, getComputedStyle(document.getElementById("sml-badge")).fontSize, document.documentElement.scrollWidth <= innerWidth]`)).toEqual([0, "11px", true]);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
        await page.eval(`(() => { ${setValue("#sml-q", "")}; __piayn.smlState = { ...__piayn.smlState, list: __piayn.smlState.list.filter((k) => !k.includes("xxxx")) }; __piayn.smlRender(); })()`);
        expect(await postFromPage(page, "/api/settings/subagent-models", { model: STUB, on: false })).toBe(200); // (none allowed again)
      }
      await page.until(`innerWidth > 899`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
    },
  },
] satisfies E2EStep[];
