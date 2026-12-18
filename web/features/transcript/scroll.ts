// Following the log's end (Stage 8.6d; was app.js's stick, syncJump, logEnd, landLog, Jump to latest): auto-scroll only
// while the reader is at the bottom [session.stick]; scrolling up stops it, scrolling back down resumes it. While it is
// off, a "Jump to latest" button over the composer scrolls back to the end (and turns it on again).
//   (Stage 5.7p, D303; review R8 P6) The end moves after the state's scroll when an item's height comes later: an item
// off screen is laid out with an estimate until it is drawn (content-visibility, web/styles/shell.css), an image or a diagram grows
// when it loads. While the log follows, a change of #col's or #hist's size puts it at its end again; not within 500 ms
// of a press in the log with the log where it was pressed (a card opened at the end stays where it was opened; the next
// state follows, as before).
//   (Stage 12.4y, D642) Only a press holds it: a pointer or a touch down in the log or a key in it (a card opens by a
// click, Enter or Space), and only while the log is where the press found it. Before, any hand (a wheel, a touch's
// move, a key, the scrollbar) held it for 500 ms, so a scroll to the end then the last item growing (an answer
// streaming, a tool card) left the log off its end, following with Jump to latest hidden, until another change came
// (817 px, 12.4u). A wheel holds nothing; a press then a scroll (a finger's swipe, the scrollbar's thumb) has moved the
// log, which is no card opened. When a press holds and the log is off its end, Jump to latest shows (`behind`: the
// log follows still — the next state takes it to the end — but nothing else may come); at its end again it hides.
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
//   (Stage 12.4f) A landing is the reader's until its scroll rests: a smooth one (Find's match far up, reduced motion
// off) starts frames later, and the log's first scroll events still found it at its end (all items drawn for the landing
// grow the log and the browser moves it with them) — that "at its end, no hand for 500 ms" cleared the landing's hand, so
// the next frame's scroll was taken for no one's and put the log back at its end (Find left the log at its end; CI's
// macos-b at load 46: the wheel before Find more than 500 ms back). Within 80 px of the end it also still counted as
// following, so a size change (#col's, #dock's) put it at the end too. Now a landing on a place stops following at once,
// no scroll of ours to the end runs while it moves, and where it rests (LAND_REST frames with the log in the same place)
// says whether the log follows. Jump to latest's lands at the end and follows at once, as before.
//   (Stage 12.8c, D661) A reader's scroll up off the end stops following at once, however small; only the end (gap < 1)
// starts it again. Before, a reader's scroll set it to atBottom's 80 px: a finger's weak drag up from the end (30-70 px,
// Samsung Internet on a phone) still followed, so the next state (followEnd) or growth (#col's, #hist's) put the log back
// at its end under the finger (the log shook and did not go up; a strong drag passed 80 px in one event and stopped it).
// Not by the log's place alone: up and off the end is the reader's (scroll anchoring that moves the log up keeps the
// end's gap, the layout's clamp keeps it at the end); a reader's scroll down short of the end leaves it as it was.
// Scrolls that are not a reader's still go by atBottom, as before.
import { stores } from "../../core/store.ts";
import { atBottom } from "../../lib/core-sessions.ts";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const S = () => stores().session.getState();
const setStick = (on: boolean) => { if (S().stick !== on) stores().session.setState({ stick: on }); };

/**
 * When a person last touched the log (pointer, wheel, touch, key); the e2e reads and sets it (__piayn.logTouchedAt;
 * setting it sets `handAt` too: a person's last hand or key, as of then; and, Stage 12.4y, a press at the log's place now).
 */
let touchedAt = -Infinity, handAt = -Infinity;
/**
 * (Stage 12.4y) The last press in the log (pointer or touch down, a key in it) and the log's place then; `behind`: a
 * press held the log off its end while following (Jump to latest shows).
 */
let pressAt = -Infinity, pressTop = 0, behind = false;
const press = (): void => { pressAt = performance.now(); pressTop = $("log")?.scrollTop ?? 0; };
/** A press within 500 ms with the log where it was pressed (a card opened there stays). */
const held = (log: HTMLElement): boolean => performance.now() - pressAt < 500 && Math.abs(log.scrollTop - pressTop) < 1;
/** (Stage 12.4f) The landing whose scroll still moves (its landSeq; 0: none), and the frames that say it rests. */
let landing = 0;
export const LAND_REST = 10;
export const logTouched = { get: (): number => touchedAt, set: (v: number): void => { touchedAt = v; handAt = v; pressAt = v; pressTop = $("log")?.scrollTop ?? 0; } };

/**
 * The Jump to latest button shows while the log does not follow (or a press holds it off its end, Stage 12.4y), in the
 * chat view of an open session.
 */
export function syncJump(): void {
  const show = (!S().stick || behind) && document.documentElement.dataset.view === "chat" && !!S().sid;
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
const settled = (): void => { if (!landing && performance.now() - Math.max(touchedAt, handAt) >= 500) handed = false; };
/** (Stage 12.8c) The log's place at its last scroll event or our last scroll to its end (a scroll up is from there). */
let lastTop = 0;

/**
 * The log to its end (every scroll of ours to it: the state's, a later growth's, the frame's room, a cached paint); not
 * while a landing moves it (Stage 12.4f: its rest decides).
 */
export function logToEnd(log: HTMLElement | null = $("log")): void {
  if (!log || landing) return;
  log.scrollTop = log.scrollHeight;
  lastTop = log.scrollTop;
  if (S().stick) settled();
  if (behind) { behind = false; syncJump(); }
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
/** (Stage 12.4f) The landing `seq` at rest (the log in the same place LAND_REST frames): following if it is at the end. */
function landed(log: HTMLElement, seq: number): void {
  let last = log.scrollTop, still = 0;
  const look = () => {
    if (landing !== seq) return;
    const top = log.scrollTop;
    still = top === last ? still + 1 : 0;
    last = top;
    if (still < LAND_REST) { requestAnimationFrame(look); return; }
    landing = 0;
    setStick(atBottom(log.scrollHeight, log.scrollTop, log.clientHeight));
    if (S().stick) logToEnd(log);
    syncJump();
  };
  requestAnimationFrame(look);
}

/**
 * (Stage 5.7p, D303) A scroll that lands on a place in the log (Jump to latest, Find's match, the context panel's jump):
 * every item is drawn for it (#log.log-drawn: none skipped, web/styles/shell.css), so the place and the end are the real ones, not
 * estimates of items never drawn; two frames later items off screen may be skipped again, with the sizes they were drawn
 * at (contain-intrinsic-size: auto), so the place stays. `scroll(log)` scrolls. (Stage 12.4f) It stops following until
 * it rests (landed); `end`: Jump to latest's, following at once (its scroll away from the end is a reader's, as before).
 */
export function landLog(scroll: (log: HTMLElement) => void, end = false): void {
  const log = $("log"), seq = ++landSeq;
  handed = true; // (its scroll is the reader's)
  behind = false;
  landing = end ? 0 : seq; // (Jump to latest's: to the end, where any scroll of ours to it may take it)
  setStick(end);
  syncJump();
  log.classList.add("log-drawn");
  try { scroll(log); }
  finally {
    lastTop = log.scrollTop; // (Stage 12.8c: a landing's place is the next scroll's start; a smooth one's events move it)
    requestAnimationFrame(() => requestAnimationFrame(() => { if (seq === landSeq) log.classList.remove("log-drawn"); }));
    if (!end) landed(log, seq);
  }
}

/** The log's listeners, its end's watch and the Jump to latest button (once, at load). */
export function installScroll(): void {
  const log = $("log");
  if (!log) return;
  lastTop = log.scrollTop;
  log.addEventListener("scroll", () => {
    const gap = log.scrollHeight - log.scrollTop - log.clientHeight, up = log.scrollTop < lastTop;
    lastTop = log.scrollTop;
    // (Stage 12.4f) a landing's scroll: where it rests decides
    if (landing) { syncJump(); return; }
    // (Stage 12.3v) following, no reader's hand since it was at its end: not the reader's scroll — at its end again
    if (S().stick && !handed) { if (gap >= 1) logToEnd(log); }
    // (Stage 12.8c, D661) the reader's: up off the end stops following at once, at the end starts it, else as it was
    else if (handed) { if (gap < 1) setStick(true); else if (up) setStick(false); }
    else setStick(atBottom(log.scrollHeight, log.scrollTop, log.clientHeight));
    if (S().stick && gap < 1) settled();
    if (gap < 1) behind = false;
    syncJump();
  }, { passive: true });
  for (const ev of ["pointerdown", "wheel", "touchstart", "touchmove", "keydown"]) log.addEventListener(ev, hand, { passive: true });
  for (const ev of ["pointerdown", "touchstart"]) log.addEventListener(ev, () => { down = true; press(); }, { passive: true });
  log.addEventListener("keydown", press, { passive: true });
  log.addEventListener("pointermove", (e) => { if (e.buttons) hand(); }, { passive: true });
  for (const ev of ["pointerup", "pointercancel", "touchend", "touchcancel"]) addEventListener(ev, () => { if (down) { down = false; handAt = performance.now(); } }, { passive: true, capture: true });
  // (a key scrolls the log with the focus outside it, after a click in it: the next scroll is the reader's; typing in a
  // box scrolls no log)
  document.addEventListener("keydown", (e) => { if (!(e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) key(); }, { passive: true, capture: true });
  const end = new ResizeObserver(() => {
    // (while a scroll lands every item is drawn: the sizes change for it, and the landing places the log, landLog)
    if (!S().stick || landing || log.classList.contains("log-drawn")) return;
    const off = log.scrollHeight - log.scrollTop - log.clientHeight > 0.5;
    // (Stage 12.4y) a press holds it where it was pressed: Jump to latest shows while it is off its end
    if (held(log)) { if (off !== behind) { behind = off; syncJump(); } return; }
    if (off) logToEnd(log); else settled();
  });
  for (const id of ["col", "hist"]) { const n = $(id); if (n) end.observe(n); }
  // (Stage 12.4f) another session opened: a landing in the last one's log does not decide this one's following
  stores().session.subscribe((s, p) => { if (s.sid !== p.sid) { landing = 0; behind = false; } });
  const jump = $("jump-latest");
  if (jump) jump.onclick = () => {
    landLog((l) => l.scrollTo({ top: l.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), true);
    // (Stage 11.2f) a desktop: ready to type in; a phone or a touch screen only scrolls (focusing the box would bring
    // its keyboard up over the log, as app.ts's `desktop`)
    if (!matchMedia("(max-width: 899px)").matches && !matchMedia("(pointer: coarse)").matches) $("text")?.focus({ preventScroll: true });
  };
}
