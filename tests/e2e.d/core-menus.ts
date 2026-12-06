// Stage 3.5g: the app's own menus in the overlay registry's "login" and "open:overlay" occasions. A sign-in form shown
// (showLogin: an SSE logout, a 401) closes the model menu, a row's session menu and the project header menu at once,
// and the app shown again (showApp: a login submit) keeps them closed before /api/sessions answers, with no layer
// left. A keyboard opener that runs App.closeOverlays("open:overlay") (here "?", the shortcuts list) closes the model
// menu while the focus is outside it (a click on its title leaves the focus on <body>): only the dialog's layer stays.
// The sidebar is back on the Recent view at the end.
// Stage 3.5h: a destructive confirmation opened from a row's ⋯ (Delete) or a project header's ⋯ (Delete project) gives
// the focus back to that ⋯ after Esc although the list was drawn again while it was open (renderSessions, a locale
// switch): the new button of the same row / header. Every case only cancels; nothing is deleted. The locale is back.
// Stage 4.8e (D241): a window resize that leaves its size as it was (Chrome sends one late after a load that followed
// device emulation) closes neither a row's session menu nor the project header menu; a real size change closes them.
import { expect } from "bun:test";
import { freshSession, headMenu, layers, shown, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

/** A real click (CDP mouse pressed + released) at the centre of the first element `sel` matches. */
async function clickAt(ctx: E2ECtx, sel: string): Promise<void> {
  const [x, y] = await ctx.page.eval<number[]>(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await ctx.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
}
/** The model menu open from its chip, then its title clicked: the menu stays open, the focus on <body>. */
async function modelMenuUnfocused(ctx: E2ECtx): Promise<void> {
  const { page } = ctx;
  await page.eval(`document.getElementById("model-chip").click()`);
  // the models loaded (openModelMenu's loadModels(true).then focuses the menu again when the focus is outside it)
  await page.until(`!document.getElementById("model-menu").hidden && ${layers(1)} && __piayn.modelsLoading === null`, "the model menu open, its models loaded");
  await clickAt(ctx, "#model-menu .mm-title");
  await page.until(`document.activeElement === document.body`, "the focus on <body> after a click on the menu's title");
  expect(await page.eval<boolean>(`!document.getElementById("model-menu").hidden`)).toBe(true);
}
const allHidden = ["model-menu:true", "session-menu:true", "project-head-menu:true"];
/**
 * `open` opens the menu `id`, then one eval: the menu still open, showLogin() then showApp() (as a logout and a login
 * submit call them) and each menu's hidden right after, synchronously (before /api/sessions answers). A list re-render
 * (renderSessions closes the session menu: the streams reconnecting after an earlier showApp) may close it before the
 * eval: then it opens again (at most 3 times). Waits for showApp to finish and the app back with no layer.
 */
async function loginAgain(ctx: E2ECtx, id: string, open: () => Promise<void>): Promise<void> {
  const { page } = ctx;
  let got: string[] | null = null;
  for (let i = 0; i < 3 && !got; i++) {
    await open();
    got = await page.eval<string[] | null>(`(() => {
      if (document.getElementById(${JSON.stringify(id)}).hidden) return null;
      window.__cmShown = false; __piayn.showLogin(); __piayn.showApp().then(() => { window.__cmShown = true; });
      return ["model-menu", "session-menu", "project-head-menu"].map((id) => id + ":" + document.getElementById(id).hidden);
    })()`);
  }
  if (!got) throw new Error(`${id}: closed by a re-render 3 times before the login`);
  expect([id, got]).toEqual([id, allHidden]);
  await page.until(`window.__cmShown && !document.getElementById("app").hidden && document.getElementById("login").hidden && ${layers(0)}`, `${id}: the app back, no layer`);
}
/**
 * `menu` ("session-menu" / "project-head-menu") opened from the ⋯ `btn` (a selector inside #sessions), its "delete"
 * entry clicked (the menu gives the focus back to the ⋯), the confirmation open over it; then `redraw` (a page
 * expression) draws the list again while it is open, and Esc: the focus is on the ⋯ of the same row / header (its node
 * kept since Stage 8.5d: the list is React, keyed by session / project).
 */
async function cancelAfterRedraw(ctx: E2ECtx, menu: string, btn: string, redraw: string): Promise<void> {
  const { page } = ctx;
  const b = `document.querySelector(${JSON.stringify(`#sessions ${btn}`)})`;
  await page.until(b, `${btn} in the list`);
  await page.eval(`(() => { window.__cfOld = ${b}; window.__cfOld.focus(); window.__cfOld.click(); })()`);
  await page.until(`!document.getElementById(${JSON.stringify(menu)}).hidden && ${layers(1)}`, `${menu} open`);
  await page.eval(`document.querySelector(${JSON.stringify(`#${menu} [data-act="delete"]`)}).click()`);
  await page.until(`!document.getElementById("confirm").hidden && document.activeElement === document.getElementById("cf-cancel") && ${layers(1)}`, `${btn}: the confirmation open`);
  await page.eval(`(${redraw})`);
  await page.until(`${b} && !document.getElementById("confirm").hidden`, `${btn}: the list drawn again under the confirmation`);
  await page.key("Escape", "Escape", 27);
  await page.until(`document.getElementById("confirm").hidden && ${layers(0)}`, `${btn}: the confirmation cancelled`);
  expect([btn, await page.eval<boolean>(`document.activeElement === ${b}`)]).toEqual([btn, true]);
}

export default [
  {
    name: "core-menus (Stage 3.5g): the sign-in form closes the model menu, a row's session menu and the project header menu, none back with the app",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      // the model menu, the focus outside it (its focusout would close it otherwise: the login form takes the focus)
      await loginAgain(ctx, "model-menu", () => modelMenuUnfocused(ctx));
      expect(await page.eval<string>(`document.getElementById("model-chip").getAttribute("aria-expanded")`)).toBe("false");
      // a row's ⋯ (the session menu)
      await loginAgain(ctx, "session-menu", async () => {
        await page.until(`document.querySelector("#sessions .s-row.active .s-more")`, "the open session's row");
        await page.eval(`document.getElementById("session-menu").hidden && document.querySelector("#sessions .s-row.active .s-more").click()`);
        await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the session menu open", 3000).catch(() => {});
      });
      // the project header's ⋯ (the head menu, closed with the session menu)
      await loginAgain(ctx, "project-head-menu", async () => {
        await page.eval(`document.querySelector('#side-view [data-side="projects"]').click()`);
        await page.until(`document.querySelector("#sessions .proj-more")`, "the Projects view");
        await page.eval(`document.getElementById("project-head-menu").hidden && document.querySelector("#sessions .proj-more").click()`);
        await page.until(`!document.getElementById("project-head-menu").hidden && ${layers(1)}`, "the project header menu", 3000).catch(() => {});
      });
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true" && document.querySelector("#sessions .s-row.active")`, "the Recent view again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "core-menus (Stage 3.5g): \"?\" (open:overlay) closes the model menu while the focus is outside it; Esc then leaves no layer",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx); // (on its own: the step before leaves the page after a login)
      await modelMenuUnfocused(ctx);
      await page.key("?", "Slash", 191); // the shortcuts list (lib.js SHORTCUTS "?": shortcutAction "help" -> openKeys)
      await page.until(`!document.getElementById("keys").hidden && document.getElementById("model-menu").hidden && ${layers(1)}`, "the shortcuts list over a closed model menu, its layer only");
      expect(await page.eval<string>(`document.getElementById("model-chip").getAttribute("aria-expanded")`)).toBe("false");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("keys").hidden && document.getElementById("model-menu").hidden && ${layers(0)}`, "the list closed, no layer");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "core-menus (Stage 3.5h): Esc on a row's Delete confirmation gives the focus to the row's new ⋯ after a re-render and after a locale switch",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await page.eval<string>(shown);
      expect(typeof sid).toBe("string");
      const btn = `.s-row[data-id="${sid}"] .s-more`;
      await cancelAfterRedraw(ctx, "session-menu", btn, "__piayn.renderSessions()");
      const was = await page.eval<string>(`PiaynI18n.locale()`);
      const to = was === "en" ? "ko" : "en";
      try {
        await cancelAfterRedraw(ctx, "session-menu", btn, `PiaynI18n.setLocale(${JSON.stringify(to)}, { persist: false })`);
      } finally {
        await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)}, { persist: false })`);
      }
      expect(await page.eval<string>(`PiaynI18n.locale()`)).toBe(was);
      expect(await page.eval<string>(`(${shown})`)).toBe(sid); // nothing deleted
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "core-menus (Stage 3.5h): Esc on the Delete project confirmation gives the focus to the header's new ⋯ after a re-render",
    async run(ctx) {
      const { page } = ctx;
      await page.eval(`document.querySelector('#side-view [data-side="projects"]').click()`);
      await page.until(`document.querySelector("#sessions .proj-head .proj-more")`, "the Projects view");
      const pid = await page.eval<string>(`document.querySelector("#sessions .proj-head .proj-more").closest(".proj-head").dataset.project`);
      await cancelAfterRedraw(ctx, "project-head-menu", `.proj-head[data-project="${pid}"] .proj-more`, "__piayn.renderSessions()");
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true" && document.querySelector("#sessions .s-row.active")`, "the Recent view again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "core-menus (Stage 4.8e): a resize that leaves the window's size as it was closes neither the row's session menu nor the project header menu; one that changes it closes them",
    async run(ctx) {
      // (D241) Chrome fires such a resize when it sends a page's sizes again late: a document loaded right after a
      // module's phone emulation ended (activity-fold, then session-tags' load) got one 0.4-1 s after it loaded under
      // load, and the row menu open by then closed (4.7v's "Edit tags in the menu": each of the 23 such failures in
      // 4.8e's traced runs). Here the same event (the window's size unchanged) comes while each menu is open.
      const { page } = ctx;
      await freshSession(ctx);
      const sameSize = `(dispatchEvent(new Event("resize")), [innerWidth, innerHeight].join("x"))`;
      const menus: [string, () => Promise<void>][] = [
        ["session-menu", async () => {
          await page.eval(`document.querySelector("#sessions .s-row.active .s-more").click()`);
          await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the row's session menu");
        }],
        ["project-head-menu", () => headMenu(page)],
      ];
      try {
        for (const [id, open] of menus) {
          await open();
          expect(await page.eval<string>(sameSize)).toBe(await page.eval<string>(`[innerWidth, innerHeight].join("x")`));
          await Bun.sleep(100); // (a close would have been at once: the listener runs inside dispatchEvent)
          expect([id, await page.eval<boolean>(`!document.getElementById("${id}").hidden`)]).toEqual([id, true]);
          // the window's size changed: it closes (its place would be stale; viewport() waits for that resize event);
          // then the window's own size again
          await viewport(page, { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false }, { until: `document.getElementById("${id}").hidden && ${layers(0)}`, what: `${id} closed by a real resize` });
          await viewport(page, null);
        }
      } finally {
        await viewport(page, null);
      }
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true" && document.querySelector("#sessions .s-row.active")`, "the Recent view again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "core-menus (Stage 10.1b, D473): the session menu and the command palette are glass — four at most with the frame's three, no backdrop root, the palette over no scrim; the head menu (in the sidebar's glass) is opaque",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`innerWidth >= 900`, "the desktop size");
      // the glass in view (a computed backdrop-filter), the backdrop roots among their ancestors (tests/e2e.d/glass.ts's CHECKS)
      const glass = `(() => { const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
        const g = [...document.querySelectorAll("body *")].filter((e) => { const s = getComputedStyle(e); return s.backdropFilter && s.backdropFilter !== "none" && vis(e); });
        const roots = g.flatMap((x) => { const out = []; for (let e = x.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.opacity !== "1" || s.filter !== "none" || s.maskImage !== "none" || s.clipPath !== "none" || s.mixBlendMode !== "normal" || s.backdropFilter !== "none") out.push(e.id || String(e.className)); } return out; });
        return [g.map((e) => e.id ? "#" + e.id : String(e.className).split(" ")[0]).sort(), roots]; })()`;
      await page.eval(`document.querySelector("#sessions .s-row.active .s-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the row's session menu");
      expect(await page.eval(glass)).toEqual([["#form", "#session-menu", "#sidebar", "topbar"], []]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the session menu closed");
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && document.activeElement === document.getElementById("ln-q")`, "the launcher");
      expect(await page.eval(glass)).toEqual([["#form", "#sidebar", "cf-panel", "topbar"], []]);
      expect(await page.eval(`getComputedStyle(document.getElementById("ln-backdrop")).backgroundColor`)).toBe("rgba(0, 0, 0, 0)");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, "the launcher closed");
      await headMenu(page);
      expect(await page.eval(`[getComputedStyle(document.getElementById("project-head-menu")).backdropFilter, document.querySelector("#project-head-menu > :last-child").classList.contains("danger"), document.querySelector("#project-head-menu > :last-child").previousElementSibling.classList.contains("menu-sep")]`)).toEqual(["none", true, true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("project-head-menu").hidden && ${layers(0)}`, "the head menu closed");
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true" && document.querySelector("#sessions .s-row.active")`, "the Recent view again");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
