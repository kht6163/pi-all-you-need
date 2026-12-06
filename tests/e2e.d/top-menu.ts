// Stage 9.9a3 (D464; design 9.8 F6, mock d1): the top bar's right end has the open session's ⋯ (#top-more), a 28 px
// icon button. It opens the session menu (#session-menu, the same entries as a sidebar row's ⋯) with the bar's own:
// Overview first — the way into the overview while the ring is hidden (a new session has no usage yet) — and the PiP
// window (the switch on; its header button is hidden in the bar now, as the design pill). The arrow keys move in it,
// Esc closes it with the focus back on ⋯. Old code: no ⋯, no way into the overview without the ring.
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

const MENU = `document.getElementById("session-menu")`;
const MORE = `document.getElementById("top-more")`;
const item = (act: string) => `${MENU}.querySelector('[data-act="${act}"]')`;

export default [
  {
    name: "top-menu (D464, F6): the bar's ⋯ opens the session menu — Overview with the ring hidden, the PiP window; keys, Esc back on ⋯",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.until(`!!${MORE} && !${MORE}.hidden && innerWidth >= 900`, "the ⋯");
      // a new session: no ring; the design pill and PiP's button are not in the bar; ⋯ is its last part, 28 px
      expect(await page.eval(`(() => { const b = ${MORE}.getBoundingClientRect(), bar = document.querySelector(".topbar").getBoundingClientRect(),
        last = [...document.querySelectorAll(".topbar *")].filter((n) => n.getClientRects().length && !n.closest("#top-more")).every((n) => n.getBoundingClientRect().right <= b.left + 1);
        return [document.getElementById("meter").hidden, document.getElementById("design-btn").getClientRects().length, (document.getElementById("pip-btn")?.getClientRects().length ?? 0), Math.round(b.width), Math.round(b.height), last, b.right <= bar.right]; })()`))
        .toEqual([true, 0, 0, 28, 28, true, true]);
      await page.eval(`(() => { ${MORE}.focus(); ${MORE}.click(); })()`);
      await page.until(`!${MENU}.hidden && document.activeElement === ${item("overview")}`, "the menu, Overview first and focused");
      expect(await page.eval(`[__piayn.menu.arg.id, __piayn.menu.button === ${MORE}, ${MORE}.getAttribute("aria-expanded"), !${item("pip-window")}.hidden, !${item("rename")}.hidden, !!${item("delete")}, ${item("unread")} ? ${item("unread")}.hidden : true]`))
        .toEqual([sid, true, "true", true, true, true, true]);
      // (Stage 10.1c, review R100 small 5) shorter: what the overview (Usage, Instructions) and the bar (Changes) have
      // are not here, one PiP entry; a line after Overview; at 1280 x 800 it ends above a session's composer (692: no
      // glass on glass — it was 22 entries, 48 to 780)
      expect(await page.eval(`(() => {
        const shown = [...${MENU}.children].filter((n) => !n.hidden), m = ${MENU}.getBoundingClientRect();
        const acts = shown.filter((n) => n.dataset.act).map((n) => n.dataset.act);
        return [["spend", "instructions", "changes", "pip"].filter((a) => acts.includes(a)), shown[1] && shown[1].classList.contains("menu-sep"), acts.length <= 17, m.height <= 600];
      })()`)).toEqual([[], true, true, true]);
      // the arrow keys move among the shown entries; Esc closes it, the focus back on ⋯
      await page.key("ArrowDown", "ArrowDown", 40);
      await page.until(`document.activeElement !== ${item("overview")} && ${MENU}.contains(document.activeElement)`, "ArrowDown to the next entry");
      await page.key("Escape", "Escape", 27);
      await page.until(`${MENU}.hidden && document.activeElement === ${MORE} && ${MORE}.getAttribute("aria-expanded") === "false"`, "Esc: closed, the focus on ⋯");
      // Overview: the right panel opens on its tab, the ring still hidden
      await page.eval(`${MORE}.click()`);
      await page.until(`!${MENU}.hidden`, "the menu again");
      await page.eval(`${item("overview")}.click()`);
      await page.until(`!!document.getElementById("ov") && !document.getElementById("aside").hidden && document.getElementById("meter").hidden`, "the overview with the ring hidden", 15000);
      expect(await page.eval(`document.getElementById("aside-tab-overview").getAttribute("aria-selected")`)).toBe("true");
      await page.eval(`document.getElementById("aside-tab-overview").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`!document.getElementById("ov") && document.getElementById("aside").hidden`, "the overview closed");
      // the PiP window from ⋯; Esc in it gives the focus back to ⋯
      await page.eval(`${MORE}.click()`);
      await page.until(`!${MENU}.hidden && !${item("pip-window")}.hidden`, "the menu with the PiP window");
      await page.eval(`${item("pip-window")}.click()`);
      await page.until(`!document.getElementById("pip").hidden && document.activeElement === document.getElementById("pip-text")`, "the PiP window", 15000);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("pip").hidden && document.activeElement === ${MORE}`, "PiP closed by Esc, the focus on ⋯");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
