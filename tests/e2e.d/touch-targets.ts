// Stage 3.7w (user decision 2026-10-23): app-wide 44 px touch targets in Settings on touch screens only, (pointer:
// coarse) (headless Chrome matches (hover: none) even with no touch). With touch emulated at 390 px, Settings' close
// button is 44 x 44 and every segment of the General and Extensions tabs (.st-seg .seg-btn: the tabs' own, MCP's .ui-seg
// among them) is at least 44 px high; with no touch at the default size the close button stays 36 x 36 and the segments
// under 40 px. The step puts the emulation back (touch off, the size cleared) in any case, and closes Settings.
import { expect } from "bun:test";
import { freshSession, viewport, type E2EStep } from "../helpers/e2e.ts";

/** #st-close's size and the visible tab's segment heights. */
const sizes = `(() => { const c = document.getElementById("st-close").getBoundingClientRect();
  const segs = [...document.querySelectorAll(".st-pane:not([hidden]) .st-seg .seg-btn")].filter((b) => b.getClientRects().length > 0).map((b) => Math.round(b.getBoundingClientRect().height));
  return { close: [Math.round(c.width), Math.round(c.height)], segs }; })()`;
const coarse = `matchMedia("(pointer: coarse)").matches`;

export default [
  {
    name: "touch targets (Stage 3.7w): Settings' close button and the tabs' segments 44 px on a touch screen, unchanged without touch",
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const openTab = async (tab: string) => {
        await page.eval(`location.hash = "#settings/${tab}"`);
        await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-${tab}").hidden && document.querySelectorAll("#st-${tab} .st-seg .seg-btn").length > 0`, `Settings > ${tab} with its segments`);
      };
      const close = async () => {
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "settings closed");
      };
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && ${coarse}`, "390 px with touch");
        for (const tab of ["general", "extensions"]) {
          await openTab(tab);
          const s = await page.eval<{ close: number[]; segs: number[] }>(sizes);
          expect([tab, s.close, s.segs.length > 0, s.segs.filter((h) => h < 44)]).toEqual([tab, [44, 44], true, []]);
        }
        await close();
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      // no touch at the desktop's size: as before
      await page.until(`window.innerWidth > 899 && !${coarse}`, "the desktop size with no touch");
      await openTab("general");
      const d = await page.eval<{ close: number[]; segs: number[] }>(sizes);
      // (Stage 9.8c, D458: an icon button is --control-h, 28 at the desktop's size)
    expect([d.close, d.segs.length > 0, d.segs.filter((h) => h >= 40)]).toEqual([[28, 28], true, []]);
      await close();
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
