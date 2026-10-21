// Stage 3.5g: the app's own menus in the overlay registry's "login" and "open:overlay" occasions. A sign-in form shown
// (showLogin: an SSE logout, a 401) closes the model menu, a row's session menu and the project header menu at once,
// and the app shown again (showApp: a login submit) keeps them closed before /api/sessions answers, with no layer
// left. A keyboard opener that runs App.closeOverlays("open:overlay") (here "?", the shortcuts list) closes the model
// menu while the focus is outside it (a click on its title leaves the focus on <body>): only the dialog's layer stays.
// The sidebar is back on the Recent view at the end.
import { expect } from "bun:test";
import { freshSession, layers, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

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
  await page.until(`!document.getElementById("model-menu").hidden && ${layers(1)} && modelsLoading === null`, "the model menu open, its models loaded");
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
      window.__cmShown = false; showLogin(); showApp().then(() => { window.__cmShown = true; });
      return ["model-menu", "session-menu", "project-head-menu"].map((id) => id + ":" + document.getElementById(id).hidden);
    })()`);
  }
  if (!got) throw new Error(`${id}: closed by a re-render 3 times before the login`);
  expect([id, got]).toEqual([id, allHidden]);
  await page.until(`window.__cmShown && !document.getElementById("app").hidden && document.getElementById("login").hidden && ${layers(0)}`, `${id}: the app back, no layer`);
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
] satisfies E2EStep[];
