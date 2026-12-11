// Following the log's end (Stage 8.6d; was app.js's stick, syncJump, logEnd, landLog, Jump to latest): auto-scroll only
// while the reader is at the bottom [session.stick]; scrolling up stops it, scrolling back down resumes it. While it is
// off, a "Jump to latest" button over the composer scrolls back to the end (and turns it on again).
//   (Stage 5.7p, D303; review R8 P6) The end moves after the state's scroll when an item's height comes later: an item
// off screen is laid out with an estimate until it is drawn (content-visibility, web/styles/shell.css), an image or a diagram grows
// when it loads. While the log follows, a change of #col's or #hist's size puts it at its end again; not within 500 ms
// of a person's hand in the log (a card opened at the end stays where it was opened; the next state follows, as before).
// Every scroll here runs in a layout-safe place: at the frame after a state's synchronous draw (the hub's state handler
// 70; RV6 #4: one layout a frame, not one a state, and none before the later handlers' changes) or in a ResizeObserver
// callback.
import { stores } from "../../core/store.ts";
import { atBottom } from "../../lib/core-sessions.ts";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const S = () => stores().session.getState();
const setStick = (on: boolean) => { if (S().stick !== on) stores().session.setState({ stick: on }); };

/** When a person last touched the log (pointer, wheel, touch, key); the e2e reads and sets it (__piayn.logTouchedAt). */
let touchedAt = -Infinity;
export const logTouched = { get: (): number => touchedAt, set: (v: number): void => { touchedAt = v; } };

/** The Jump to latest button shows while the log does not follow, in the chat view of an open session. */
export function syncJump(): void {
  const show = !S().stick && document.documentElement.dataset.view === "chat" && !!S().sid;
  const b = $("jump-latest");
  if (b && b.hidden === show) b.hidden = !show;
}

let endFrame = 0;
/** The state's scroll (the hub's state 70): to the end at the next frame while the log follows (then too). */
export function followEnd(): void {
  if (endFrame || !S().stick) return;
  endFrame = requestAnimationFrame(() => {
    endFrame = 0;
    const log = $("log");
    if (log && S().stick) log.scrollTop = log.scrollHeight;
  });
}

let landSeq = 0;
/**
 * (Stage 5.7p, D303) A scroll that lands on a place in the log (Jump to latest, Find's match, the context panel's jump):
 * every item is drawn for it (#log.log-drawn: none skipped, web/styles/shell.css), so the place and the end are the real ones, not
 * estimates of items never drawn; two frames later items off screen may be skipped again, with the sizes they were drawn
 * at (contain-intrinsic-size: auto), so the place stays. `scroll(log)` scrolls.
 */
export function landLog(scroll: (log: HTMLElement) => void): void {
  const log = $("log"), seq = ++landSeq;
  log.classList.add("log-drawn");
  try { scroll(log); }
  finally { requestAnimationFrame(() => requestAnimationFrame(() => { if (seq === landSeq) log.classList.remove("log-drawn"); })); }
}

/** The log's listeners, its end's watch and the Jump to latest button (once, at load). */
export function installScroll(): void {
  const log = $("log");
  if (!log) return;
  log.addEventListener("scroll", () => {
    setStick(atBottom(log.scrollHeight, log.scrollTop, log.clientHeight));
    syncJump();
  }, { passive: true });
  for (const ev of ["pointerdown", "wheel", "touchstart", "keydown"]) log.addEventListener(ev, () => { touchedAt = performance.now(); }, { passive: true });
  const end = new ResizeObserver(() => {
    // (while a scroll lands every item is drawn: the sizes change for it, and the landing places the log, landLog)
    if (!S().stick || log.classList.contains("log-drawn") || performance.now() - touchedAt < 500) return;
    if (log.scrollHeight - log.scrollTop - log.clientHeight > 0.5) log.scrollTop = log.scrollHeight;
  });
  for (const id of ["col", "hist"]) { const n = $(id); if (n) end.observe(n); }
  const jump = $("jump-latest");
  if (jump) jump.onclick = () => {
    setStick(true);
    syncJump();
    landLog((l) => l.scrollTo({ top: l.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
    // (Stage 11.2f) a desktop: ready to type in; a phone or a touch screen only scrolls (focusing the box would bring
    // its keyboard up over the log, as app.ts's `desktop`)
    if (!matchMedia("(max-width: 899px)").matches && !matchMedia("(pointer: coarse)").matches) $("text")?.focus({ preventScroll: true });
  };
}
