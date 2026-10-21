// Stage 3.3o: #fork-menu (an answer's Fork, a message's Resend) opens on screen on a phone (390 px, the drawer closed:
// off-screen and inert) and with a collapsed sidebar on a desktop (display:none). Before 3.3o it lived in the sidebar
// and opened inside the closed drawer, out of sight (as #session-menu did before 3.3e). Each time: the menu shows inside
// the viewport, is not inert, is the element at its own centre, takes the focus; Esc closes it (the focus back on its
// button, no layer left). The viewport override is cleared and the sidebar shown again before the step ends.
// Stage 3.4a: the menu is in the overlay registry: another opener (find, the launcher) and a route change close it.
import { expect } from "bun:test";
import { freshSession, layers, submit, type E2EStep } from "../helpers/e2e.ts";

/** The fork menu shows on screen: not hidden, not inert, inside the viewport, and the topmost element at its centre. */
const onScreen = `(() => {
  const m = document.getElementById("fork-menu"), r = m.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 16));
  return !m.hidden && !m.closest("[inert]") && r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && !!hit && m.contains(hit);
})()`;
const rect = `(() => { const r = document.getElementById("fork-menu").getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), innerWidth, innerHeight]; })()`;

export default [
  {
    name: "fork-menu (Stage 3.3o): an answer's Fork and a message's Resend open the menu on screen at 390 px and with a collapsed sidebar; Esc closes it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, "hello fork menu");
      await page.until(`document.querySelector("#col .msg-assistant .ans-fork") && document.querySelector("#col .msg-user .msg-resend") && document.getElementById("stop").hidden`, "a forkable answer, a message's Resend");
      /** Opens the menu with `btn` (a selector), checks it is on screen and focused, closes it with Esc. */
      const openAndEsc = async (btn: string, first: string, what: string) => {
        await page.eval(`document.querySelector(${JSON.stringify(btn)}).click()`);
        await page.until(`!document.getElementById("fork-menu").hidden && ${layers(1)} && document.querySelector(${JSON.stringify(btn)}).getAttribute("aria-expanded") === "true"`, `${what}: the menu open`);
        const at = await page.eval<number[]>(rect);
        expect([what, at, await page.eval<boolean>(onScreen)]).toEqual([what, at, true]);
        expect(await page.eval<boolean>(`document.activeElement === document.querySelector('#fork-menu [data-act="${first}"]')`)).toBe(true);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("fork-menu").hidden && ${layers(0)} && document.activeElement === document.querySelector(${JSON.stringify(btn)})`, `${what}: closed, the focus back on its button`);
      };
      try {
        // a phone: the drawer is closed (off-screen, inert); the menu opens over the transcript anyway
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert && !document.body.classList.contains("drawer-open")`, "390 px, the drawer closed");
        await openAndEsc("#col .msg-assistant .ans-fork", "fork", "390 px Fork");
        await openAndEsc("#col .msg-user .msg-resend", "same", "390 px Resend");
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      // a desktop with the sidebar collapsed (display:none)
      await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
      await page.eval(`document.getElementById("side-close").click()`);
      await page.until(`document.getElementById("app").classList.contains("side-collapsed") && document.getElementById("sidebar").getClientRects().length === 0`, "the sidebar collapsed");
      try {
        await openAndEsc("#col .msg-assistant .ans-fork", "fork", "collapsed Fork");
      } finally { await page.eval(`document.getElementById("menu").click()`); }
      await page.until(`!document.getElementById("app").classList.contains("side-collapsed")`, "the sidebar back");
      // and with the sidebar shown, as before
      await openAndEsc("#col .msg-assistant .ans-fork", "fork", "desktop Fork");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "fork-menu (Stage 3.4a): find, the launcher and a route change close the open menu (at 390 px and on a desktop)",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, "hello fork overlay");
      await page.until(`document.querySelector("#col .msg-assistant .ans-fork") && document.querySelector("#col .msg-user .msg-resend") && document.getElementById("stop").hidden`, "a forkable answer, a message's Resend");
      const open = async (btn: string, what: string) => {
        await page.eval(`document.querySelector(${JSON.stringify(btn)}).click()`);
        await page.until(`!document.getElementById("fork-menu").hidden && ${layers(1)}`, `${what}: the menu open`);
      };
      const shut = `document.getElementById("fork-menu").hidden && document.querySelector("#col .msg-assistant .ans-fork").getAttribute("aria-expanded") !== "true" && document.querySelector("#col .msg-user .msg-resend").getAttribute("aria-expanded") !== "true"`;
      /** Each opener with each width: the menu closes, only the opener's layer stays; Esc then leaves no layer. */
      const run = async (w: string) => {
        // Ctrl/Cmd+F (open:menu): the find bar replaces the menu
        await open("#col .msg-assistant .ans-fork", `${w} Fork`);
        await page.eval("openFind()");
        await page.until(`${shut} && !document.getElementById("find").hidden && ${layers(1)}`, `${w}: find closed the menu`);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("find").hidden && ${layers(0)}`, `${w}: find closed`);
        // Ctrl/Cmd+K (open:launcher): the launcher replaces it
        await open("#col .msg-user .msg-resend", `${w} Resend`);
        await page.eval("openLauncher()");
        await page.until(`${shut} && !document.getElementById("launcher").hidden && ${layers(1)}`, `${w}: the launcher closed the menu`);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, `${w}: the launcher closed`);
        // a route change (hashchange: another session; the handler's own call, without a second session)
        await open("#col .msg-assistant .ans-fork", `${w} Fork`);
        await page.eval(`App.closeOverlays("hashchange")`);
        await page.until(`${shut} && ${layers(0)}`, `${w}: a route change closed the menu`);
      };
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        // the sidebar's inert comes from the `mobile` media-query listener, which runs after the resize event in the same
        // rendering update: waiting for it (not only innerWidth) keeps that resize (which closes the menu) out of the step
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert && !document.body.classList.contains("drawer-open")`, "390 px, the drawer closed");
        await run("390 px");
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
      await run("desktop");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
