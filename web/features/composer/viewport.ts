// The page stays where the app is (Stage 4.8i, D244; was public/app.d/viewport.js until Stage 8.7a): the document never
// scrolls (web/styles/shell.css: html overflow:hidden, the app grid is the viewport, its panes scroll inside it without chaining).
// What can still move it is the browser: iOS Safari scrolls the page to show a focused field above its keyboard (its
// keyboard covers the page instead of resizing it) and sometimes leaves it scrolled after the keyboard closes, the
// app's top bar off the screen and an empty band below the composer. So the page goes back to 0 whenever it moved and
// no keyboard is up: on a scroll while no text field has the focus, when the focus leaves a field, and when the visual
// viewport grows back (the keyboard went down while the field kept the focus: an iPad's hide-keyboard key). While a
// field has the focus a scroll is left alone (iOS's own, to keep the caret in view: the visual viewport may shrink only
// after it), and so is a pinch-zoomed page.

type Win = {
  document: Document; visualViewport: VisualViewport | null; innerHeight: number; scrollX: number; scrollY: number;
  scrollTo(x: number, y: number): void; addEventListener: Window["addEventListener"]; setTimeout: (f: () => void, ms: number) => unknown;
};

/** The focused element takes typing (a phone shows its keyboard for it). */
export function vpTyping(doc: Document): boolean {
  const a = doc.activeElement as HTMLElement | null;
  return !!a && (a.isContentEditable || a.tagName === "TEXTAREA" || a.tagName === "SELECT"
    || (a.tagName === "INPUT" && !/^(button|checkbox|radio|range|color|file|image|reset|submit)$/.test((a as HTMLInputElement).type)));
}

/** A keyboard covers part of the page: a field has the focus and the visual viewport is shorter than the layout one. */
export function vpKeyboardUp(w: Win): boolean {
  const v = w.visualViewport;
  return vpTyping(w.document) && !!v && v.height < w.innerHeight - 40;
}

/** The page back at 0 unless it is zoomed (the person moved it). */
export function vpSettle(w: Win): void {
  const v = w.visualViewport;
  if (v && v.scale > 1.01) return;
  if (w.scrollX || w.scrollY) w.scrollTo(0, 0);
}

/** Installs the three listeners on window `w` (the page's: once, by web/features/composer). */
export function installViewport(w: Win = window as unknown as Win): void {
  w.addEventListener("scroll", () => { if (!vpTyping(w.document)) vpSettle(w); }, { passive: true });
  // (after the focus moved on: a click from one field to another keeps the keyboard)
  w.document.addEventListener("focusout", () => { w.setTimeout(() => { if (!vpTyping(w.document)) vpSettle(w); }, 0); });
  if (w.visualViewport) w.visualViewport.addEventListener("resize", () => { if (!vpKeyboardUp(w)) vpSettle(w); });
}
