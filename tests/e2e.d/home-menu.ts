// Stage 4.7s (D231): the home menu (app.d/home-menu.js). With a session open the top bar's ⋯ is not shown; with none
// open it is, at the bar's right end; pressed it opens the launcher, Esc closes it and gives the focus back. At 390 px
// with touch it sits on the first row with ☰ inside the screen and its touch area is at least 44 px. The shared server
// always has sessions (the app opens the newest), so the step closes the open one as a deleted one is closed
// (sessionClose: its stream ends, current null; the hash and the header follow) and opens it again at the end; the
// emulation is put back in any case.
import { expect } from "bun:test";
import { freshSession, layers, MAC, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const BTN = `document.getElementById("home-menu")`;
const shownNow = `(${BTN}.getClientRects().length > 0)`;

export default [
  {
    name: "home-menu (Stage 4.7s): hidden with a session open; with none it opens the launcher, Esc gives the focus back; first row on a phone",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      expect(await page.eval<boolean>(shownNow)).toBe(false);
      try {
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(shownNow, "shown with no session");
        const label = await tr(page, "home.menu", { keys: MAC ? "⌘K" : "Ctrl K" }); // (Stage 10.6n: the platform's chord)
        expect(await page.eval<string[]>(`[${BTN}.getAttribute("aria-label"), ${BTN}.title, ${BTN}.getAttribute("aria-controls")]`)).toEqual([label, label, "launcher"]);
        // the bar's right end on a desktop (#new-top is phone-only)
        const ends = await page.eval<number[]>(`(() => { const b = ${BTN}.getBoundingClientRect(), bar = document.querySelector(".topbar").getBoundingClientRect(); return [bar.right - b.right, b.width]; })()`);
        expect(ends[0]!).toBeLessThan(40);
        expect(ends[1]!).toBe(28); // (Stage 9.8c, D458: an icon button is --control-h)
        await page.eval(`${BTN}.focus(); ${BTN}.click()`);
        await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("launcher").hidden && ${layers(0)} && document.activeElement === ${BTN}`, "closed, the focus back on the button");
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && matchMedia("(pointer: coarse)").matches`, "390 px with touch");
        const r = await page.eval<number[]>(`(() => { const b = ${BTN}.getBoundingClientRect(), m = document.getElementById("menu").getBoundingClientRect(), hit = getComputedStyle(${BTN}, "::before");
          return [b.left, b.right, Math.abs((b.top + b.bottom) / 2 - (m.top + m.bottom) / 2), b.width + 2 * -parseFloat(hit.left), hit.content === "none" ? 0 : 1]; })()`);
        expect(r[0]!).toBeGreaterThanOrEqual(0);
        expect(r[1]!).toBeLessThanOrEqual(390);
        expect(r[2]!).toBeLessThan(4); // the first row, with ☰
        expect(r[3]!).toBeGreaterThanOrEqual(44);
        expect(r[4]).toBe(1);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      await page.eval(`__piayn.openSession(${JSON.stringify(sid)})`);
      await page.until(`!${shownNow}`, "hidden again with the session open");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
