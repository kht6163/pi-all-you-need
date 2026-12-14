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
//   (Stage 12.1u) Only a scroll that is not the log's own stops it: the scroll this file makes to the end has its scroll
// event a frame later, and states drawn in between (many tool calls at once) grow the log under it, so that event found
// the log off its end and stopped following with no one scrolling (Jump to latest showed until a group folded and the
// log was at its end again). The event of our scroll (no hand in the log or key since, none within
// 500 ms before) keeps following and puts the log at its end again; any other scroll away from the end stops it, as
// before: a reader's (wheel, touch and its momentum, keys, the scrollbar: each starts with a hand or a key) and a
// landing (landLog: Find, the context panel). Not the log's place against where we put it: scroll anchoring moves the
// log up when a group drops its oldest drawn step above (Stage 3.8d) in the same frames.
//   (Stage 12.3f) The layout's own scroll of the log is ours too: a state drawn shorter lowers the log's end and the
// browser moves the log up with it; that scroll's event came after the next states grew the log, with no mark of ours.
//   (Stage 12.3v) No mark at all: while it follows, a scroll is the reader's only if a hand, a key or a landing came
// since the log was last put at its end with none for 500 ms (`handed`). Marking our scrolls missed the browser's own
// (scroll anchoring moved the log 513 px with nothing of ours scrolling, CI's desktop burst): a frame's scroll events
// come before its ResizeObserver, so that scroll's event, read after the next call grew the log (85 px off its end),
// had no mark and stopped following with no one scrolling; #dock's scroll at the end (web/core/Shell.tsx) was unmarked
// too. Every scroll of ours to the end is logToEnd. A reader's scroll starts with a hand or a key (wheel, touch and its
// momentum after the lift, keys, the scrollbar's pointer: within 500 ms) or a landing (Find, the context panel, the
// work map's "View in conversation"), so it still stops following at once.
import { stores } from "../../core/store.ts";
import { atBottom } from "../../lib/core-sessions.ts";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const S = () => stores().session.getState();
const setStick = (on: boolean) => { if (S().stick !== on) stores().session.setState({ stick: on }); };

/**
 * When a person last touched the log (pointer, wheel, touch, key); the e2e reads and sets it (__piayn.logTouchedAt;
 * setting it sets `handAt` too: a person's last hand or key, as of then).
 */
let touchedAt = -Infinity, handAt = -Infinity;
export const logTouched = { get: (): number => touchedAt, set: (v: number): void => { touchedAt = v; handAt = v; } };

/** The Jump to latest button shows while the log does not follow, in the chat view of an open session. */
export function syncJump(): void {
  const show = !S().stick && document.documentElement.dataset.view === "chat" && !!S().sid;
  const b = $("jump-latest");
  if (b && b.hidden === show) b.hidden = !show;
}

/**
 * (Stage 12.3v) A hand, a key or a landing came since the log was last at its end while following; `down`: a pointer or
 * a touch went down in the log (its lift, wherever, counts as a hand too: a finger's momentum scrolls after it).
 */
let handed = false, down = false;
const key = (): void => { handAt = performance.now(); handed = true; };
const hand = (): void => { touchedAt = performance.now(); key(); };
/** The log at its end while following, no hand or key for 500 ms: its next scroll is not a reader's. */
const settled = (): void => { if (performance.now() - Math.max(touchedAt, handAt) >= 500) handed = false; };
/** The log to its end (every scroll of ours to it: the state's, a later growth's, the frame's room, a cached paint). */
export function logToEnd(log: HTMLElement | null = $("log")): void {
  if (!log) return;
  log.scrollTop = log.scrollHeight;
  if (S().stick) settled();
}

let endFrame = 0;
/** The state's scroll (the hub's state 70): to the end at the next frame while the log follows (then too). */
export function followEnd(): void {
  if (endFrame || !S().stick) return;
  endFrame = requestAnimationFrame(() => {
    endFrame = 0;
    const log = $("log");
    if (log && S().stick) logToEnd(log);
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
  handed = true; // (its scroll is the reader's: away from the end, it stops following)
  log.classList.add("log-drawn");
  try { scroll(log); }
  finally { requestAnimationFrame(() => requestAnimationFrame(() => { if (seq === landSeq) log.classList.remove("log-drawn"); })); }
}

/** The log's listeners, its end's watch and the Jump to latest button (once, at load). */
export function installScroll(): void {
  const log = $("log");
  if (!log) return;
  log.addEventListener("scroll", () => {
    const gap = log.scrollHeight - log.scrollTop - log.clientHeight;
    // (Stage 12.3v) following, no reader's hand since it was at its end: not the reader's scroll — at its end again
    if (S().stick && !handed) { if (gap >= 1) logToEnd(log); }
    else setStick(atBottom(log.scrollHeight, log.scrollTop, log.clientHeight));
    if (S().stick && gap < 1) settled();
    syncJump();
  }, { passive: true });
  for (const ev of ["pointerdown", "wheel", "touchstart", "touchmove", "keydown"]) log.addEventListener(ev, hand, { passive: true });
  for (const ev of ["pointerdown", "touchstart"]) log.addEventListener(ev, () => { down = true; }, { passive: true });
  log.addEventListener("pointermove", (e) => { if (e.buttons) hand(); }, { passive: true });
  for (const ev of ["pointerup", "pointercancel", "touchend", "touchcancel"]) addEventListener(ev, () => { if (down) { down = false; handAt = performance.now(); } }, { passive: true, capture: true });
  // (a key scrolls the log with the focus outside it, after a click in it: the next scroll is the reader's; typing in a
  // box scrolls no log)
  document.addEventListener("keydown", (e) => { if (!(e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) key(); }, { passive: true, capture: true });
  const end = new ResizeObserver(() => {
    // (while a scroll lands every item is drawn: the sizes change for it, and the landing places the log, landLog)
    if (!S().stick || log.classList.contains("log-drawn") || performance.now() - touchedAt < 500) return;
    if (log.scrollHeight - log.scrollTop - log.clientHeight > 0.5) logToEnd(log); else settled();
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
