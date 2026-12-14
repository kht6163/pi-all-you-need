// Stage 9.8d (D459–D461; the design system's glass, level 3): in a session at the default desktop size the glass is the
// sidebar, the top bar's pill and the composer only (at most four with a menu), no ancestor of a glass is a backdrop
// root, at most one enabled button is filled (--primary), headless Chrome draws no refraction, and the log runs under
// the floating parts (its padding their room). Settings > General's Transparency "Reduce" and Contrast "More" make the
// glass opaque (html data-*, a computed backdrop-filter none, kept in localStorage) and "Auto" gives it back; the OS's
// reduced transparency, more contrast and forced colors do too. A filled face of the log under the composer fades
// (.under-glass, web/core/under-glass.ts) and comes back once wholly in the clear room. Old code: no glass at all.
// (Stage 10.2a, D482) A modal's window is glass too: Settings, a sheet, the confirmation — the frame's three and the
// modal on top (a modal under another one is the backdrop's: not counted), its scrim lighter than --scrim; reduced
// transparency makes it opaque with the full scrim. Old code: the modals opaque.
import { expect } from "bun:test";
import { freshSession, laterSession, osMedia, type E2EStep } from "../helpers/e2e.ts";

/**
 * The mockup's checks (scripts/ui-shots.ts CHECKS): the glass in view, their backdrop-root ancestors, the filled buttons.
 * (Stage 10.2a) With modals open, a glass inside one under the top one (#settings, a .confirm; the top: the highest
 * z-index, the later one on a tie) is not counted: the top's backdrop parts them.
 */
const CHECKS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(e).visibility !== "hidden"; };
  const open = [...document.querySelectorAll("#settings, #picker, .confirm")].filter((e) => !e.hidden && vis(e));
  const top = open.reduce((a, e) => (!a || (+getComputedStyle(e).zIndex || 0) >= (+getComputedStyle(a).zIndex || 0) ? e : a), null);
  const under = open.filter((e) => e !== top);
  const glass = [...document.querySelectorAll("body *")].filter((e) => { const s = getComputedStyle(e); return s.backdropFilter && s.backdropFilter !== "none" && vis(e) && !under.some((u) => u.contains(e)); });
  const roots = glass.flatMap((g) => { const out = []; for (let e = g.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.opacity !== "1" || s.filter !== "none" || s.maskImage !== "none" || s.clipPath !== "none" || s.mixBlendMode !== "normal" || s.backdropFilter !== "none" || /opacity|filter/.test(s.willChange)) out.push(e.id ? "#" + e.id : String(e.className)); } return out; });
  const probe = document.createElement("i"); probe.style.background = "var(--primary)"; document.body.append(probe); const pc = getComputedStyle(probe).backgroundColor; probe.remove();
  const filled = [...document.querySelectorAll("button:not([disabled])")].filter((b) => vis(b) && getComputedStyle(b).backgroundColor === pc).map((b) => b.getAttribute("aria-label") || b.id);
  return { glass: glass.map((g) => g.id ? "#" + g.id : String(g.className).split(" ")[0]).sort(), roots, filled };
})()`;
/** A made-up log of 30 items drawn in the page (render(), the app's own; the session's own late states dropped: log-visibility's way). */
const SHOW = `(() => { const real = __piayn.render; window.__e2eGLReal = window.__e2eGLReal || real; __piayn.render = function (state, cached) { if (state && state.e2eGL) return real(state, cached); };
  real({ ...__piayn.lastState, items: Array.from({ length: 30 }, (_, i) => ({ type: i % 2 ? "assistant" : "user", text: "glass " + i + " " + "word ".repeat(60), entryId: 7000 + i })), busy: false, live: null, earlier: false, e2eGL: true }); })()`;
/**
 * (Stage 11.7n) The app's own render back: the next step's new session in the same document (laterSession) draws its
 * state. (A step that failed leaves it changed: the next one's laterSession loads the page afresh then.)
 */
const UNSHOW = `(() => { if (window.__e2eGLReal) { __piayn.render = window.__e2eGLReal; delete window.__e2eGLReal; } })()`;
const FORM_BF = `getComputedStyle(document.getElementById("form")).backdropFilter`;
/** (Stage 10.2a) A selector's computed backdrop-filter; a backdrop's alpha (its colour's last number). */
const BF = (sel: string) => `getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backdropFilter`;
const ALPHA = (sel: string) => `+getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor.match(/([\\d.]+)\\)$/)[1]`;
/** --scrim's alpha (a probe in the page). */
const SCRIM = `(() => { const i = document.createElement("i"); i.style.background = "var(--scrim)"; document.body.append(i); const a = +getComputedStyle(i).backgroundColor.match(/([\\d.]+)\\)$/)[1]; i.remove(); return a; })()`;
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
      await page.eval(UNSHOW);
    },
  },
  {
    name: "glass (D460): Settings > General's Transparency and Contrast make it opaque and back; the OS's reduced transparency, more contrast and forced colors too",
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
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
          await osMedia(page, [{ name, value }]);
          await page.until(`matchMedia("(${name}: ${value})").matches && ${FORM_BF} === "none"`, `${name}: ${value}: opaque`);
          await osMedia(page);
          await page.until(`${FORM_BF} !== "none"`, `${name} gone: glass again`);
        }
      } finally {
        await osMedia(page);
      }
    },
  },
  {
    name: "glass (D482): a modal's window is glass — Settings, a sheet over Settings (the top one counted), the confirmation; a lighter scrim; reduced transparency makes it opaque",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current && innerWidth >= 900`, "a session at the desktop size");
      type C = { glass: string[]; roots: string[]; filled: string[] };
      const scrim = await page.eval<number>(SCRIM);
      // Settings: the frame's three and its window
      await page.eval(`location.hash = "#settings/general"`);
      await page.until(`!document.getElementById("settings").hidden && ${BF("#settings .st-panel")} !== "none"`, "Settings, its window glass");
      let c = await page.eval<C>(CHECKS);
      expect([c.glass, c.roots, c.filled.length <= 1]).toEqual([["#form", "#sidebar", "st-panel", "topbar"], [], true]);
      expect(await page.eval<number>(ALPHA("#st-backdrop"))).toBeLessThan(scrim);
      // a sheet over Settings: the top layer's glass counted, Settings' under its backdrop not
      await page.eval(`__piayn.openSchedules(${JSON.stringify(sid)})`);
      await page.until(`!document.getElementById("sched-sheet").hidden && !document.getElementById("settings").hidden && ${BF("#sched-sheet .cf-panel")} !== "none"`, "the schedules sheet over Settings, glass");
      c = await page.eval<C>(CHECKS);
      expect([c.glass, c.roots]).toEqual([["#form", "#sidebar", "cf-panel", "topbar"], []]);
      expect(c.glass.length).toBeLessThanOrEqual(4);
      await page.eval(`document.querySelector("#sched-sheet .cf-backdrop").click()`);
      await page.until(`document.getElementById("sched-sheet").hidden`, "the sheet closed");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "settings closed");
      // the confirmation (the session's Delete): glass, then opaque with the full scrim while transparency is reduced
      const more = `document.querySelector('#sessions .s-row[data-id="${sid}"] .s-more')`;
      await page.until(more, "the row's ⋯");
      await page.eval(`${more}.click()`);
      await page.until(`!document.getElementById("session-menu").hidden`, "the session menu");
      await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
      await page.until(`!document.getElementById("confirm").hidden && ${BF("#confirm .cf-panel")} !== "none"`, "the confirmation, glass");
      c = await page.eval<C>(CHECKS);
      expect([c.glass, c.roots, c.filled.length]).toEqual([["#form", "#sidebar", "cf-panel", "topbar"], [], 0]);
      expect(await page.eval<number>(ALPHA("#confirm .cf-backdrop"))).toBeLessThan(scrim);
      try {
        await osMedia(page, [{ name: "prefers-reduced-transparency", value: "reduce" }]);
        await page.until(`${BF("#confirm .cf-panel")} === "none" && ${ALPHA("#confirm .cf-backdrop")} === ${scrim}`, "reduced: the confirmation opaque, the full scrim");
      } finally {
        await osMedia(page);
      }
      await page.until(`${BF("#confirm .cf-panel")} !== "none"`, "glass again");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("confirm").hidden`, "the confirmation cancelled");
    },
  },
  {
    name: "glass (D461): a filled face of the log under the composer fades (.under-glass); wholly in the clear room, it does not",
    async run(ctx) {
      const { page } = ctx;
      await laterSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session");
      await page.eval(SHOW);
      await page.until(`document.documentElement.dataset.view === "chat" && document.querySelectorAll("#col > [data-key]").length >= 30`, "its log");
      // a tall page with one filled button in its middle (made in the page for this step, removed after it)
      await page.eval(`(() => { const d = document.createElement("div"); d.id = "e2e-glass"; d.style.setProperty("padding", "900px 0");
        const b = document.createElement("button"); b.className = "btn btn-primary"; b.id = "e2e-glass-face"; b.textContent = "face"; d.append(b); document.getElementById("col").append(d); })()`);
      const place = (at: string) => `(() => { const l = document.getElementById("log"), b = document.getElementById("e2e-glass-face").getBoundingClientRect(), lr = l.getBoundingClientRect();
        l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop += b.top - (${at}); l.dispatchEvent(new Event("scroll")); })()`; // (a reader's scroll: a wheel first, Stage 12.1u)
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
    },
  },
] satisfies E2EStep[];
