// Stage 9.8d (D459–D461; the design system's glass, level 3): in a session at the default desktop size the glass is the
// sidebar, the top bar's pill and the composer only (at most four with a menu), no ancestor of a glass is a backdrop
// root, at most one enabled button is filled (--primary), headless Chrome draws no refraction, and the log runs under
// the floating parts (its padding their room). Settings > General's Transparency "Reduce" and Contrast "More" make the
// glass opaque (html data-*, a computed backdrop-filter none, kept in localStorage) and "Auto" gives it back; the OS's
// reduced transparency, more contrast and forced colors do too. A filled face of the log under the composer fades
// (.under-glass, web/core/under-glass.ts) and comes back once wholly in the clear room. Old code: no glass at all.
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

/** The mockup's checks (scripts/ui-shots.ts CHECKS): the glass in view, their backdrop-root ancestors, the filled buttons. */
const CHECKS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(e).visibility !== "hidden"; };
  const glass = [...document.querySelectorAll("body *")].filter((e) => { const s = getComputedStyle(e); return s.backdropFilter && s.backdropFilter !== "none" && vis(e); });
  const roots = glass.flatMap((g) => { const out = []; for (let e = g.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.opacity !== "1" || s.filter !== "none" || s.maskImage !== "none" || s.clipPath !== "none" || s.mixBlendMode !== "normal" || s.backdropFilter !== "none" || /opacity|filter/.test(s.willChange)) out.push(e.id ? "#" + e.id : String(e.className)); } return out; });
  const probe = document.createElement("i"); probe.style.background = "var(--primary)"; document.body.append(probe); const pc = getComputedStyle(probe).backgroundColor; probe.remove();
  const filled = [...document.querySelectorAll("button:not([disabled])")].filter((b) => vis(b) && getComputedStyle(b).backgroundColor === pc).map((b) => b.getAttribute("aria-label") || b.id);
  return { glass: glass.map((g) => g.id ? "#" + g.id : String(g.className).split(" ")[0]).sort(), roots, filled };
})()`;
/** A made-up log of 30 items drawn in the page (render(), the app's own; the session's own late states dropped: log-visibility's way). */
const SHOW = `(() => { const real = __piayn.render; __piayn.render = function (state, cached) { if (state && state.e2eGL) return real(state, cached); };
  real({ ...__piayn.lastState, items: Array.from({ length: 30 }, (_, i) => ({ type: i % 2 ? "assistant" : "user", text: "glass " + i + " " + "word ".repeat(60), entryId: 7000 + i })), busy: false, live: null, earlier: false, e2eGL: true }); })()`;
const FORM_BF = `getComputedStyle(document.getElementById("form")).backdropFilter`;
/** The composer wrap's room (.main's bottom less the wrap's top) and the log's bottom padding, px. */
const ROOM = `[Math.round(document.querySelector(".main").getBoundingClientRect().bottom - document.querySelector(".composer-wrap").getBoundingClientRect().top), parseFloat(getComputedStyle(document.getElementById("log")).paddingBottom)]`;
/**
 * (Stage 9.9y) Two animation frames: the rendering step after a change has run. useDock (web/core/Shell.tsx) sets
 * --dock in a ResizeObserver, which runs in the rendering step after layout (before paint) — never in the task that
 * changed the wrap. The second frame's callback runs after the first frame's observers.
 */
const FRAMES = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;

export default [
  {
    name: "glass (D459): the sidebar, the top bar and the composer; no backdrop root; one filled button at most; no refraction headless; the log under the floating parts",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current && innerWidth >= 900`, "a session at the desktop size");
      // (Stage 9.9y) the flake's window, made every time: a rendering step in the empty view first (a loaded run gets
      // one there by chance — headless Chrome's first frame after a load can take a second) sets --dock to the empty
      // view's room (its wrap is taller: the padding under the composer); the log drawn and read in one task (no frame
      // between the evals, as under load): the chat, the glass and a --dock — all the old wait asked for — while the
      // padding is still the empty view's
      await page.eval(FRAMES);
      const [view, dockSet, room, pad] = await page.eval<[string, boolean, number, number]>(`(() => { ${SHOW};
        return [document.documentElement.dataset.view, ${FORM_BF} !== "none" && document.querySelector(".main").style.getPropertyValue("--dock") !== "", ...${ROOM}]; })()`);
      expect([view, dockSet, room !== pad]).toEqual(["chat", true, true]);
      await page.until(`document.documentElement.dataset.view === "chat" && document.querySelectorAll("#col > [data-key]").length >= 30`, "its log");
      const c = await page.eval<{ glass: string[]; roots: string[]; filled: string[] }>(CHECKS);
      expect([c.glass, c.roots, c.filled.length <= 1]).toEqual([["#form", "#sidebar", "topbar"], [], true]);
      expect(c.glass.length).toBeLessThanOrEqual(4);
      expect(await page.eval(`[document.documentElement.hasAttribute("data-refract"), !!document.querySelector("svg.lg-defs")]`)).toEqual([false, false]);
      // the log fills .main; its padding is the top bar's bottom and the composer's wrap — read after a rendering step
      // (the room is measured there), not as soon as some --dock is set
      expect(await page.eval(`${FRAMES}.then(() => { const m = document.querySelector(".main").getBoundingClientRect(), l = document.getElementById("log"), s = getComputedStyle(l), lr = l.getBoundingClientRect();
        const top = document.querySelector(".topbar").getBoundingClientRect(), wrap = document.querySelector(".composer-wrap").getBoundingClientRect();
        return [Math.round(lr.top - m.top), Math.round(m.bottom - lr.bottom), Math.abs(parseFloat(s.paddingTop) - (top.bottom - m.top)) < 1.5, Math.abs(parseFloat(s.paddingBottom) - (m.bottom - wrap.top)) < 1.5]; })`))
        .toEqual([0, 0, true, true]);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "glass (D460): Settings > General's Transparency and Contrast make it opaque and back; the OS's reduced transparency, more contrast and forced colors too",
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(`location.hash = "#settings/general"`);
      await page.until(`!document.getElementById("settings").hidden && !!document.querySelector('[data-transparency-opt="reduce"]') && !!document.querySelector('[data-contrast-opt="more"]')`, "Settings > General with the two rows");
      try {
        for (const [kind, v] of [["transparency", "reduce"], ["contrast", "more"]] as const) {
          await page.eval(`document.querySelector('[data-${kind}-opt="${v}"]').click()`);
          await page.until(`document.documentElement.dataset.${kind} === "${v}" && ${FORM_BF} === "none"`, `${kind} ${v}: opaque`);
          expect([kind, await page.eval(`[localStorage.getItem("piayn.${kind}"), document.querySelector('[data-${kind}-opt="${v}"]').getAttribute("aria-checked")]`)]).toEqual([kind, [v, "true"]]);
          await page.eval(`document.querySelector('[data-${kind}-opt="auto"]').click()`);
          await page.until(`!document.documentElement.hasAttribute("data-${kind}") && ${FORM_BF} !== "none"`, `${kind} auto: glass again`);
        }
      } finally {
        await page.eval(`(() => { for (const k of ["transparency", "contrast"]) { localStorage.removeItem("piayn." + k); delete document.documentElement.dataset[k]; } })()`);
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "settings closed");
      }
      try {
        for (const [name, value] of [["prefers-reduced-transparency", "reduce"], ["prefers-contrast", "more"], ["forced-colors", "active"]]) {
          await page.send("Emulation.setEmulatedMedia", { features: [{ name, value }] });
          await page.until(`matchMedia("(${name}: ${value})").matches && ${FORM_BF} === "none"`, `${name}: ${value}: opaque`);
          await page.send("Emulation.setEmulatedMedia", { features: [] });
          await page.until(`${FORM_BF} !== "none"`, `${name} gone: glass again`);
        }
      } finally {
        await page.send("Emulation.setEmulatedMedia", { features: [] });
      }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "glass (D461): a filled face of the log under the composer fades (.under-glass); wholly in the clear room, it does not",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session");
      await page.eval(SHOW);
      await page.until(`document.documentElement.dataset.view === "chat" && document.querySelectorAll("#col > [data-key]").length >= 30`, "its log");
      // a tall page with one filled button in its middle (made in the page for this step, removed after it)
      await page.eval(`(() => { const d = document.createElement("div"); d.id = "e2e-glass"; d.style.setProperty("padding", "900px 0");
        const b = document.createElement("button"); b.className = "btn btn-primary"; b.id = "e2e-glass-face"; b.textContent = "face"; d.append(b); document.getElementById("col").append(d); })()`);
      const place = (at: string) => `(() => { const l = document.getElementById("log"), b = document.getElementById("e2e-glass-face").getBoundingClientRect(), lr = l.getBoundingClientRect();
        l.scrollTop += b.top - (${at}); l.dispatchEvent(new Event("scroll")); })()`;
      const under = `document.getElementById("e2e-glass-face").classList.contains("under-glass")`;
      try {
        // half under the composer's glass
        await page.eval(place(`document.querySelector(".composer-wrap").getBoundingClientRect().top + 30 - b.height / 2`));
        await page.until(under, "the face under the composer faded", 8000);
        expect(await page.eval(`getComputedStyle(document.getElementById("e2e-glass-face")).opacity`)).toBe("0.36");
        // in the middle of the clear room
        await page.eval(place(`(lr.top + lr.bottom) / 2`));
        await page.until(`!${under}`, "the face in the clear room, not faded");
      } finally {
        await page.eval(`document.getElementById("e2e-glass")?.remove()`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
