// What a menu does when the page's size changes (Stage 4.8e, D241; Stage 7.1b, D378; app.js's until Stage 8.7i): no
// React, and lib.js carries it (web/core/early.ts) so it is there before any feature asks — the page lends it to
// the React parts as web/core/page-ref.ts onViewportResize / followOpener (a menu's listeners start at its first mount, which may
// come before the bundle's bridge is filled).
/**
 * (Stage 4.8e, D241) `fn` on each window `resize` that changed the window's size. Chrome also fires one with the size as
 * it was: it re-sends a page's sizes late (a document loaded right after device emulation ended got one 0.4-1 s after it
 * loaded, under load), and the menus that close on a resize (their place would be stale) closed under the user's click
 * then (e2e session-tags' row menu: 4.7v's "Edit tags in the menu"). Each listener keeps its own last size.
 * (Stage 7.1b, D378) `keyboard`, when given, runs instead of `fn` when only the height changed on a touch screen: a
 * phone's keyboard going up or down (Android Chrome resizes the page for it, index.html's interactive-widget=
 * resizes-content; iOS Safari does not). A menu takes the focus from the text field when it opens, so the keyboard goes
 * down after it opened: the menu moves to its opener there (followOpener) instead of closing under the person's tap.
 * A rotation changes the width: `fn`, as on a desktop.
 */
export function onViewportResize(fn: () => void, keyboard?: () => void): void {
  let w = innerWidth, h = innerHeight;
  addEventListener("resize", () => {
    if (innerWidth === w && innerHeight === h) return;
    const kb = !!keyboard && innerWidth === w && matchMedia("(pointer: coarse)").matches;
    w = innerWidth; h = innerHeight;
    if (kb) keyboard!(); else fn();
  });
}

/**
 * (Stage 7.1b, D378) A menu next to its opener `btn`, on a touch screen, once the page moved under it without a hand on
 * it (the keyboard went up or down; the list or the log it is in scrolled with that, or by itself): place() puts it next
 * to the opener again, or close() closes it once the opener is out of sight (not drawn, off the screen, or scrolled out
 * of #sessions or #log when it is in one). A hand on the page closes such a menu first (its pointer down outside), so on
 * a touch screen a scroll of the list or the log follows the opener too; with a mouse that scroll closes the menu.
 */
export function followOpener(btn: Element | null | undefined, place: () => void, close: () => void): void {
  if (!btn || !btn.isConnected || !btn.getClientRects().length) { close(); return; }
  const r = btn.getBoundingClientRect(), box = btn.closest("#sessions, #log"), b = box ? box.getBoundingClientRect() : null;
  const top = Math.max(0, b ? b.top : 0), bottom = Math.min(innerHeight, b ? b.bottom : innerHeight);
  if (r.bottom <= top || r.top >= bottom || r.right <= 0 || r.left >= innerWidth) { close(); return; }
  place();
}

