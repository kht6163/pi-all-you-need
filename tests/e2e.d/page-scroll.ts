// Stage 4.8i (D244): on a phone the page itself never scrolls (a user's report: it scrolled down into empty space
// below the app). With a phone emulated (mobile, touch, a phone's user agent) at 390 x 740 and 360 x 640, and with the
// layout cut to what a keyboard leaves (interactive-widget=resizes-content: 260 and 320 px less), the document is never
// taller than the screen and a scroll of it stays at 0: the new-session view (its logo and chips ran past the app at
// 360 x 320), a session with long messages, the composer focused with many lines (a 200 px box, the two-row top bar and
// the composer's rows were taller than the keyboard's screen), the drawer, Settings, the launcher and the model menu;
// the inner panes scroll without chaining. Then app.d/viewport.js: the page moved by the browser (a tall element makes
// it scrollable, as iOS's own scroll to a focused field) goes back to 0 with no field focused, stays while a field has
// the focus and a (stand-in) visual viewport is shorter (iOS's keyboard), and goes back when it grows again or the
// focus leaves. The emulation, the stand-in and the tall element are taken away in any case.
import { expect } from "bun:test";
import { freshSession, submit, type E2EStep } from "../helpers/e2e.ts";
import type { Page } from "../helpers/browser.ts";

const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

async function phone(page: Page, width: number, height: number): Promise<void> {
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  await page.until(`window.innerWidth === ${width} && window.innerHeight === ${height}`, `${width} x ${height}`);
}
async function desktopAgain(page: Page): Promise<void> {
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page.send("Emulation.setUserAgentOverride", { userAgent: "" });
  await page.send("Emulation.clearDeviceMetricsOverride", {});
}

/** The document's height over the screen's, and where a scroll of it to the end lands (after a frame and a task). */
const pageScroll = `(async () => { const s = document.scrollingElement, over = s.scrollHeight - innerHeight;
  scrollTo(0, 10000); s.scrollTop = 10000;
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  const y = scrollY; scrollTo(0, 0); return { over, y }; })()`;

async function flat(page: Page, what: string): Promise<void> {
  expect([what, await page.eval(pageScroll)]).toEqual([what, { over: 0, y: 0 }]);
}

export default [
  {
    name: "page-scroll (Stage 4.8i): on a phone the document is never taller than the screen nor scrolls, keyboard up or not, overlays open or not",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      try {
        await page.send("Emulation.setUserAgentOverride", { userAgent: UA });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        for (const [w, h] of [[390, 740], [360, 640]] as const) {
          await phone(page, w, h);
          await page.eval(`document.getElementById("new").click()`);
          await page.until(`document.documentElement.dataset.view === "empty" && !document.getElementById("text").disabled`, "the new-session view");
          await flat(page, `${w}x${h} new session`);
          await page.eval(`document.getElementById("text").focus()`);
          for (const kb of [260, 320]) { await phone(page, w, h - kb); await flat(page, `${w}x${h - kb} new session, keyboard up`); }
          await phone(page, w, h);
          await page.eval(`document.getElementById("text").blur()`);
          // a session with long messages: its log scrolls, the page does not
          for (let i = 0; i < 3; i++) {
            await submit(page, `long message ${i}\n${"a line of text\n".repeat(30)}`);
            // (Stage 4.9r) taken: the next submit while this one is on its way would not be sent (and would say so)
            await page.until(`!sending && !document.getElementById("text").value`, "sent");
          }
          await page.until(`!busy && (() => { const l = document.getElementById("log"); return l.scrollHeight > 2 * l.clientHeight; })()`, "all answered, a log taller than two screens", 15000);
          await flat(page, `${w}x${h} long session`);
          await page.eval(`(() => { const x = document.getElementById("text"); x.focus(); x.value = ${JSON.stringify("typing\n".repeat(14))}; x.dispatchEvent(new Event("input")); })()`);
          await flat(page, `${w}x${h} long session, many lines typed`);
          for (const kb of [260, 320]) {
            await phone(page, w, h - kb);
            await flat(page, `${w}x${h - kb} long session, many lines typed, keyboard up`);
            // the composer stays whole on the screen, the log keeps some room
            expect([w, h - kb, await page.eval(`(() => { const c = document.querySelector(".composer").getBoundingClientRect(), l = document.getElementById("log").getBoundingClientRect(); return c.bottom <= innerHeight && l.height >= 40; })()`)]).toEqual([w, h - kb, true]);
          }
          await phone(page, w, h);
          await page.eval(`(() => { const x = document.getElementById("text"); x.value = ""; x.dispatchEvent(new Event("input")); x.blur(); })()`);
          // the drawer, the model menu, the launcher, Settings
          await page.eval(`document.getElementById("menu").click()`);
          await page.until(`document.body.classList.contains("drawer-open")`, "the drawer");
          await flat(page, `${w}x${h} drawer`);
          await page.eval(`setDrawer(false)`);
          await page.until(`!document.body.classList.contains("drawer-open")`, "the drawer closed");
          await page.eval(`document.getElementById("model-chip").click()`);
          await page.until(`!document.getElementById("model-menu").hidden`, "the model menu");
          await flat(page, `${w}x${h} model menu`);
          await page.eval(`closeModelMenu(false)`);
          await page.eval(`openLauncher()`);
          await page.until(`!document.getElementById("launcher").hidden`, "the launcher");
          await flat(page, `${w}x${h} launcher`);
          await page.eval(`closeLauncher(false)`);
          const back = await page.eval<string>(`location.hash`);
          await page.eval(`location.hash = "#settings/general"`);
          await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-general").hidden`, "Settings");
          await flat(page, `${w}x${h} settings`);
          await page.eval(`document.getElementById("st-close").click()`);
          await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(back)}`, "Settings closed");
        }
      } finally {
        await desktopAgain(page);
      }
      // the panes that scroll do not chain into the page
      expect(await page.eval(`["#log", "#sessions", ".empty"].map((q) => getComputedStyle(document.querySelector(q)).overscrollBehaviorY)`)).toEqual(["contain", "contain", "contain"]);
      await page.until(`window.innerWidth > 899`, "the desktop size");
      await flat(page, "desktop");
    },
  },
  {
    name: "page-scroll (Stage 4.8i): a page the browser moved goes back to 0 once no keyboard is up (iOS's scroll to a focused field)",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const y = `Math.round(scrollY)`;
      try {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }); // (focus events in a page that is not the focused window)
        await phone(page, 390, 740);
        // a tall element: the page can be scrolled (by the browser, as iOS does to show a field above its keyboard)
        await page.eval(`(() => { const d = document.createElement("div"); d.id = "e2e-tall"; d.style.height = "3000px"; document.body.append(d);
          window.__e2eVv = window.visualViewport; window.__e2eVvH = null;
          Object.defineProperty(window, "visualViewport", { configurable: true, get: () => window.__e2eVvH == null ? window.__e2eVv : { height: window.__e2eVvH, scale: 1 } }); })()`);
        // nothing focused: back to 0
        await page.eval(`document.activeElement && document.activeElement.blur(); scrollTo(0, 300)`);
        await page.until(`${y} === 0`, "back to 0 with no field focused");
        // a field focused and a keyboard up (the visual viewport 300 px shorter): left where the browser put it
        await page.eval(`document.getElementById("text").focus(); window.__e2eVvH = innerHeight - 300; scrollTo(0, 300)`);
        await page.eval(`new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)))`);
        expect(await page.eval(`[${y}, document.activeElement.id]`)).toEqual([300, "text"]);
        // the keyboard goes down, the field keeps the focus: back to 0 at the visual viewport's resize
        await page.eval(`window.__e2eVvH = innerHeight; window.__e2eVv.dispatchEvent(new Event("resize"))`);
        await page.until(`${y} === 0`, "back to 0 when the visual viewport grew back");
        // the keyboard up again, then the focus leaves the field: back to 0
        await page.eval(`window.__e2eVvH = innerHeight - 300; scrollTo(0, 200)`);
        await page.eval(`new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)))`);
        expect(await page.eval(y)).toBe(200);
        await page.eval(`window.__e2eVvH = null; document.getElementById("text").blur()`);
        await page.until(`${y} === 0`, "back to 0 when the focus left the field");
      } finally {
        await page.eval(`(() => { document.getElementById("e2e-tall")?.remove(); if (window.__e2eVv) { delete window.visualViewport; if (window.visualViewport !== window.__e2eVv) Object.defineProperty(window, "visualViewport", { configurable: true, value: window.__e2eVv }); } scrollTo(0, 0); })()`).catch(() => {});
        await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
        await desktopAgain(page);
      }
    },
  },
] satisfies E2EStep[];
