// Stage 4.1f (D194): a session row's right-click / long-press menu (app.d/session-ctx.js). Desktop: a right-click on a
// row opens the session menu at the pointer (its ⋯'s entries: Copy link, Copy folder path, Mark unread), Copy link puts
// the session's #id address on the clipboard, Mark unread leaves the row's unread dot (Mark read takes it away), Esc
// gives the focus to the row's ⋯; Shift+F10 on the focused row opens it under the row. 390 px with touch: a finger held
// on another session's row opens the same menu there, inside the screen, and the press does not open that session.
// The step puts the emulation back (touch off, the size cleared) in any case.
// Stage 10.6ar: a right-click goes where the row is then, and again until the menu that opened is that row's (its ⋯
// expanded): Recent's state zones move a row whenever another session's state changes (an earlier module's run ending
// late: macOS CI, run 48052943193 — the second right-click, sent where the row had been, opened another row's menu,
// and Mark unread went to that session). The step moves the row itself between the two (another session marked unread).
import { expect } from "bun:test";
import type { Page } from "../helpers/browser.ts";
import { freshSession, laterSession, menuActs, postFromPage, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const ROW = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
const MENU = `document.getElementById("session-menu")`;
const box = (expr: string) => `(() => { const r = ${expr}.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; })()`;
type Box = { x: number; y: number; w: number; h: number; right: number; bottom: number };
/**
 * (Stage 10.6ar) A right-click on session `id`'s row link where it is now (40 px in, its middle), again until the menu
 * that opened is that row's (its ⋯ expanded; another row's menu is closed first); the point it went to.
 */
async function rightClickRow(page: Page, id: string): Promise<{ x: number; y: number }> {
  for (let i = 0; ; i++) {
    const r = await page.eval<Box>(box(`${ROW(id)}.querySelector("a.session")`));
    const x = Math.round(r.x + 40), y = Math.round(r.y + r.h / 2);
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "right", buttons: type === "mousePressed" ? 2 : 0, clickCount: 1 });
    const mine = `!${MENU}.hidden && ${ROW(id)}.querySelector(".s-more").getAttribute("aria-expanded") === "true"`;
    if (await page.until(`!${MENU}.hidden`, "a menu opened", 2000).then(() => page.until(mine, "the row's own menu", 300)).then(() => true, () => false)) return { x, y };
    const had = await page.eval<string>(`JSON.stringify({ open: !${MENU}.hidden, expanded: [...document.querySelectorAll('#sessions .s-row .s-more[aria-expanded="true"]')].map((b) => b.closest(".s-row").dataset.id), at: (document.elementFromPoint(${x}, ${y}) || {}).className || null })`);
    if (i >= 4) throw new Error(`a right-click on row ${id} opened its own menu in none of ${i + 1} tries; last: ${had}`);
    if (await page.eval<boolean>(`!${MENU}.hidden`)) { await page.key("Escape", "Escape", 27); await page.until(`${MENU}.hidden`, "another row's menu closed"); }
  }
}

export default [
  {
    name: "session-ctx (Stage 4.1f): a right-click on a row opens its menu at the pointer: Copy link, Mark unread / read, Esc, Shift+F10",
    async run(ctx) {
      const { page } = ctx;
      const other = await freshSession(ctx), sid = await freshSession(ctx);
      await page.until(`${ROW(sid)}`, "the new session's row");
      const { x, y } = await rightClickRow(page, sid);
      const m = await page.eval<Box>(box(MENU));
      // at the pointer: right of it (room there), below it, else above it, kept inside the window
      const win = await page.eval<{ w: number; h: number }>(`({ w: innerWidth, h: innerHeight })`);
      const top = Math.max(8, Math.min(y + m.h + 8 > win.h ? y - m.h : y, win.h - m.h - 8));
      expect([Math.round(m.x), Math.round(m.y)]).toEqual([x, Math.round(top)]);
      const acts = await page.eval<string[]>(menuActs("session-menu"));
      for (const a of ["unread", "copy-link", "copy-path", "rename", "delete"]) expect(acts).toContain(a);
      expect(await page.eval<boolean>(`location.hash === ${JSON.stringify(`#${sid}`)}`)).toBe(true);
      // Copy link: the clipboard holds the session's address
      const origin = await page.eval<string>(`location.origin`);
      await page.send("Browser.grantPermissions", { origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
      await page.eval(`${MENU}.querySelector('[data-act="copy-link"]').click()`);
      const copied = await tr(page, "sessions.linkCopied");
      await page.until(`document.getElementById("notice").textContent === ${JSON.stringify(copied)}`, "Copied the link");
      expect(await page.eval<string>(`navigator.clipboard.readText()`)).toBe(`${origin}/#${sid}`);
      expect(await page.eval<boolean>(`${MENU}.hidden`)).toBe(true);
      // Mark unread (the open session too): its row's dot, the tab title counts it; Mark read takes it away
      // (Stage 10.6ar) the row moves first: another session marked unread goes up into Recent's Ready-to-read zone (as an
      // earlier module's run that ends now does); its mark goes again once the menu is open
      await page.eval(`__piayn.markUnread(null, null, ${JSON.stringify(other)}, true)`);
      await page.until(`Math.round(${ROW(sid)}.querySelector("a.session").getBoundingClientRect().top + ${ROW(sid)}.querySelector("a.session").getBoundingClientRect().height / 2) !== ${y}`, "the row moved");
      await rightClickRow(page, sid);
      await page.eval(`__piayn.markUnread(null, null, ${JSON.stringify(other)}, false)`);
      expect(await page.eval<string>(`${MENU}.querySelector('[data-act="unread"]').textContent`)).toBe(await tr(page, "menu.markUnread"));
      await page.eval(`${MENU}.querySelector('[data-act="unread"]').click()`);
      await page.until(`${ROW(sid)}.dataset.state === "unread" && localStorage.getItem("piayn.unread.${sid}") === "1" && document.title.startsWith("(")`, "marked unread");
      // Shift+F10 on the focused row: under the row; Esc gives the focus to its ⋯
      await page.eval(`${ROW(sid)}.querySelector("a.session").focus()`);
      for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "F10", code: "F10", windowsVirtualKeyCode: 121, nativeVirtualKeyCode: 121, modifiers: 8 });
      await page.until(`!${MENU}.hidden && document.activeElement && document.activeElement.closest("#session-menu")`, "Shift+F10 opened it, the focus in it");
      const k = await page.eval<Box>(box(MENU)), link = await page.eval<Box>(box(`${ROW(sid)}.querySelector("a.session")`));
      const ky = Math.round(link.bottom), kTop = Math.max(8, Math.min(ky + k.h + 8 > win.h ? ky - k.h : ky, win.h - k.h - 8));
      expect([Math.round(k.x), Math.round(k.y)]).toEqual([Math.round(link.x + 24), Math.round(kTop)]); // under the row (or above it)
      expect(await page.eval<string>(`${MENU}.querySelector('[data-act="unread"]').textContent`)).toBe(await tr(page, "menu.markRead"));
      await page.key("Escape", "Escape", 27);
      await page.until(`${MENU}.hidden && document.activeElement === ${ROW(sid)}.querySelector(".s-more")`, "Esc: closed, focus on the row's ⋯");
      // Mark read (Stage 10.0a: marked unread, the row went up into Recent's Ready-to-read zone — at its place now)
      await rightClickRow(page, sid);
      await page.eval(`${MENU}.querySelector('[data-act="unread"]').click()`);
      await page.until(`!${ROW(sid)}.dataset.state && localStorage.getItem("piayn.unread.${sid}") === null`, "read again");
      // the ⋯ still toggles its own menu (no point)
      await page.eval(`${ROW(sid)}.querySelector(".s-more").click()`);
      await page.until(`!${MENU}.hidden`, "the ⋯ menu");
      const b = await page.eval<Box>(box(`${ROW(sid)}.querySelector(".s-more")`)), mm = await page.eval<Box>(box(MENU));
      expect(Math.abs(mm.right - b.right)).toBeLessThan(2); // (by its ⋯, as before: right edges aligned)
      // (Stage 4.1k) a list refresh landing now draws the rows again: the menu stays open on the row's ⋯ (the same node
      // since Stage 8.5d: the rows are keyed), the focus in it
      await page.eval(`(window.__e2eDone = false, __piayn.refreshSessions().then(() => { window.__e2eDone = true; }), true)`);
      await page.until(`window.__e2eDone`, "the rows drawn again");
      expect(await page.eval(`[${MENU}.hidden, ${MENU}.contains(document.activeElement), ${ROW(sid)}.querySelector(".s-more").getAttribute("aria-expanded"), (delete window.__e2eDone)]`)).toEqual([false, true, "true", true]);
      await page.eval(`${ROW(sid)}.querySelector(".s-more").click()`);
      await page.until(`${MENU}.hidden`, "the ⋯ again closes it");
    },
  },
  {
    name: "session-ctx (Stage 4.1f): 390 px with touch: a finger held on another session's row opens its menu inside the screen, the session stays",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const other = await laterSession(ctx);
      const sid = await laterSession(ctx);
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && matchMedia("(pointer: coarse)").matches`, "390 px with touch");
        await page.eval(`__piayn.refreshSessions().then(() => true)`); // (as in the step above)
        // the drawer open and its slide-in over: the row stays put (Stage 5.9a: the phone width's resize and media query
        // change have come in viewport(); a 400 ms sleep here did not cover a tab's first phone emulation, 1.3-1.6 s)
        const at = `(document.body.classList.contains("drawer-open") || (__piayn.setDrawer(true), false)) && ${ROW(other)} && JSON.stringify(${box(`${ROW(other)}.querySelector("a.session")`)})`;
        let r: Box | null = null;
        for (let i = 0, last = ""; i < 100; i++) {
          const now = await page.eval<string | false>(at);
          if (now && now === last && JSON.parse(now).x >= 0) { r = JSON.parse(now); break; }
          last = now || "";
          await new Promise((ok) => setTimeout(ok, 50));
        }
        if (!r) throw new Error("the drawer did not settle with the other row");
        const x = Math.round(r.x + 60), y = Math.round(r.y + r.h / 2); // (on the title: the row's ⋯ is its own button)
        expect(await page.eval<boolean>(`!!document.elementFromPoint(${x}, ${y}).closest('.s-row[data-id="${other}"] a.session')`)).toBe(true);
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await page.until(`!${MENU}.hidden`, "the long press opened the menu", 3000);
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        const m = await page.eval<Box>(box(MENU));
        expect(m.x).toBeGreaterThanOrEqual(8);
        expect(m.right).toBeLessThanOrEqual(390 - 8 + 0.5);
        expect(m.bottom).toBeLessThanOrEqual(844 - 8 + 0.5);
        await new Promise((ok) => setTimeout(ok, 200)); // (a click from the press would have opened the session by now)
        expect(await page.eval<string>(`location.hash`)).toBe(`#${sid}`);
        // its items are the other session's: Mark unread marks that one
        await page.eval(`${MENU}.querySelector('[data-act="unread"]').click()`);
        await page.until(`${ROW(other)}.dataset.state === "unread"`, "the other row marked unread");
        // (Stage 10.0c) marked unread, its row may move (Recent's state zones, Stage 10.0a: an unread one is Done's, at the
        // top): the tap goes where the row is once it stays put (with more sessions listed, as in the full run, it moved and
        // the tap at its old place opened another row)
        let t: Box | null = null;
        for (let i = 0, last = ""; i < 100; i++) {
          const now = await page.eval<string | false>(`${ROW(other)} && JSON.stringify(${box(`${ROW(other)}.querySelector("a.session")`)})`);
          if (now && now === last) { t = JSON.parse(now); break; }
          last = now || "";
          await new Promise((ok) => setTimeout(ok, 50));
        }
        if (!t) throw new Error("the marked row did not stay put");
        const tx = Math.round(t.x + 60), ty = Math.round(t.y + t.h / 2);
        expect(await page.eval<boolean>(`!!document.elementFromPoint(${tx}, ${ty}).closest('.s-row[data-id="${other}"] a.session')`)).toBe(true);
        // a short tap still opens the session (and opening it reads it)
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: tx, y: ty }] });
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.until(`location.hash === ${JSON.stringify(`#${other}`)} && !${ROW(other)}.dataset.state && localStorage.getItem("piayn.unread.${other}") === null`, "a tap opens it, unread no more");
        // (Stage 12.5g) in a short window the menu's entries scroll inside it; the glass with the rim (.rim::before, an
        // absolute inset:0 box) does not scroll — a scrolling .rim carried its rim up with the entries, the last ones
        // (Delete) below it (the user's phone)
        await viewport(page, { width: 390, height: 360, deviceScaleFactor: 1, mobile: true });
        await page.eval(`document.getElementById("top-more").click()`);
        await page.until(`!${MENU}.hidden && ${MENU}.contains(document.activeElement)`, "the top bar's session menu in a short window");
        const end = await page.eval<{ over: boolean; last: string }>(`(() => { const all = [${MENU}, ...${MENU}.querySelectorAll("*")]; const over = all.some((e) => e.scrollHeight > e.clientHeight + 1); for (const e of all) e.scrollTop = e.scrollHeight; return { over, last: [...${MENU}.querySelectorAll("button")].filter((b) => !b.hidden).pop().dataset.act }; })()`);
        expect(end).toEqual({ over: true, last: "delete" });
        await page.eval(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))`);
        const rim = await page.eval<{ n: number; top: number; still: boolean }>(`(() => { const r = [${MENU}, ...${MENU}.querySelectorAll(".rim")].filter((e) => e.classList.contains("rim")); return { n: r.length, top: r[0] ? r[0].scrollTop : -1, still: !!r[0] && r[0].scrollHeight <= r[0].clientHeight }; })()`);
        expect(rim).toEqual({ n: 1, top: 0, still: true });
        const del = await page.eval<Box>(box(`${MENU}.querySelector('[data-act="delete"]')`)), frame = await page.eval<Box>(box(`[${MENU}, ...${MENU}.querySelectorAll(".rim")].find((e) => e.classList.contains("rim"))`));
        expect([del.y >= frame.y - 0.5, del.bottom <= frame.bottom + 0.5, frame.bottom <= 360 - 8 + 0.5]).toEqual([true, true, true]);
        await page.key("Escape", "Escape", 27);
        await page.until(`${MENU}.hidden`, "Esc closed it");
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
    },
  },
  {
    // (Stage 10.9j, D546) the other device is the test process: it read the run (POST /seen); the server's `sessions`
    // event takes the row's unread mark away here, without this browser's own stored mark
    name: "session-ctx (Stage 10.9j, D546): a run read on another device is read here too once the server's sessions event lands; this browser's stored marks stay",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      try {
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(`document.documentElement.dataset.view === "empty"`, "no session open");
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "read elsewhere" })).toBe(202);
        await page.until(`${ROW(sid)} && ${ROW(sid)}.dataset.state === "unread"`, "its run ended unseen: unread", 20_000);
        const ended = await page.eval<number>(`__piayn.knownSessions().find((r) => r.id === ${JSON.stringify(sid)}).endedAt`);
        const r = await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/seen`, { method: "POST", headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }, body: JSON.stringify({ at: ended }) });
        expect([r.status, await r.json()]).toEqual([200, { ok: true, seenAt: ended }]);
        await page.until(`${ROW(sid)} && !${ROW(sid)}.dataset.state && __piayn.knownSessions().find((r) => r.id === ${JSON.stringify(sid)}).seenAt === ${ended}`, "read here too", 15_000);
        expect(await page.eval<string | null>(`localStorage.getItem("piayn.seen.${sid}")`)).toBe(null);
      } finally {
        if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(sid)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(sid)})`);
      }
    },
  },
] satisfies E2EStep[];
