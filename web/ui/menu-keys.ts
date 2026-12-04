// What the menus share (Stage 5.5t, review F3; app.js's until Stage 8.8e, D429): the keys among a menu's items and its
// place under its opener. The session and project header menus (web/features/menus/MenuHost.tsx), the project chooser
// (ProjectMenu.tsx) and the fork / resend menu (web/features/fork/ForkMenu.tsx) import them; each keeps its own opening,
// closing, outside click and overlay line. No React.

/**
 * A menu's keys: ↑ ↓ (round), Home, End among `items`; Esc (that goes no further: not the drawer's, not an Esc-Esc
 * stop) and Tab close it with `close(true)` (the focus back on its button). Other keys pass.
 */
export function menuKeys(e: Pick<KeyboardEvent, "key" | "preventDefault" | "stopPropagation">, items: HTMLElement[], close: (refocus: boolean) => void): void {
  const i = items.indexOf(document.activeElement as HTMLElement);
  const go = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]!.focus(); };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(items.length - 1);
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
  else if (e.key === "Tab") { e.preventDefault(); close(true); }
}

/**
 * Menu `m` (position:fixed, `w` x `h`) under the rectangle `r` of what opened it, above it when there is no room below,
 * its `align` edge ("left" or "right") on r's, inside the window's 8 px margin.
 */
export function placeUnder(m: HTMLElement, r: Pick<DOMRect, "left" | "right" | "top" | "bottom">, align: "left" | "right", w = m.offsetWidth, h = m.offsetHeight): void {
  m.style.left = `${Math.max(8, Math.min(align === "right" ? r.right - w : r.left, innerWidth - w - 8))}px`;
  let top = r.bottom + 4;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 4);
  m.style.top = `${top}px`;
}
