// (Stage 9.8d, D461; design 9.8 §4c, DS2F2 — the user's "only the filled faces fade") A filled face of the content layer
// (a .btn-primary in the log: a card's main button) that slides under the floating top bar or composer fades to
// --glass-under (.under-glass, web/styles/glass.css): the glass's faint text stays readable over it. Text and code pass
// under the glass as they are. One IntersectionObserver: root #log, its margins the floating parts' room (.main's
// --dock-top / --dock, web/core/Shell.tsx useDock, plus a gap), threshold 1 — a face not wholly in the clear room is
// under glass. The room changes (another composer height): a new observer (its rootMargin is fixed). New faces: a
// MutationObserver on the log, looking only at what a change added (12.1g, W7: not the whole log at each streamed
// chunk) and at a button whose class made it a face. Loaded after boot (web/features/glass): until then a face under glass is not faded.
// A find match (::highlight) is no element: not covered (it scrolls into the clear room, the log's scroll-padding).
const FACE = "btn-primary", FACES = `.${FACE}`;
const GAP_TOP = 8, GAP_BOTTOM = 12;

let io: IntersectionObserver | null = null;
let margin = "";
let stop: (() => void) | null = null;

const px = (main: HTMLElement, name: string, fallback: number) => {
  const v = parseFloat(main.style.getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
};

/** The observer's rootMargin for the room now: the top and bottom margins inside #log's box. */
export function underGlassMargin(main: HTMLElement): string {
  const top = Math.round(px(main, "--dock-top", 52) + GAP_TOP), bottom = Math.round(px(main, "--dock", 120) + GAP_BOTTOM);
  return `-${top}px 0px -${bottom}px 0px`;
}

function observeAll(log: HTMLElement): void {
  for (const n of log.querySelectorAll<HTMLElement>(FACES)) io?.observe(n);
}

/** The faces a change of the log brought: in the nodes it added (they and their insides), a button made one by its class. */
function observeNew(records: MutationRecord[]): void {
  if (!io) return;
  for (const r of records) {
    if (r.type === "attributes") {
      const el = r.target as Element, was = (r.oldValue ?? "").split(/\s+/).includes(FACE);
      if (!was && el.isConnected && el.classList.contains(FACE)) io.observe(el);
      continue;
    }
    for (const n of r.addedNodes) {
      if (n.nodeType !== 1 || !n.isConnected) continue; // (added and taken away again in the same batch: not in the log)
      const el = n as Element;
      if (el.classList.contains(FACE)) io.observe(el);
      if (el.firstElementChild) for (const f of el.querySelectorAll(FACES)) io.observe(f);
    }
  }
}

function renew(log: HTMLElement, main: HTMLElement): void {
  const m = underGlassMargin(main);
  if (io && m === margin) return;
  io?.disconnect();
  margin = m;
  io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      // (not wholly in the clear room: under a glass, or scrolled away where the fade is not seen)
      const el = e.target as HTMLElement, under = !e.isIntersecting || e.intersectionRatio < 0.999;
      if (el.classList.contains("under-glass") !== under) el.classList.toggle("under-glass", under);
    }
  }, { root: log, rootMargin: m, threshold: [0, 1] });
  observeAll(log);
}

/** Starts the watch (once; again: nothing). Returns the stop (tests). */
export function watchUnderGlass(): () => void {
  if (stop) return stop;
  const log = document.getElementById("log"), main = document.querySelector<HTMLElement>(".main");
  if (!log || !main || typeof IntersectionObserver !== "function" || typeof MutationObserver !== "function") return () => {};
  renew(log, main);
  const faces = new MutationObserver(observeNew);
  faces.observe(log, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  const room = new MutationObserver(() => renew(log, main));
  room.observe(main, { attributes: true, attributeFilter: ["style"] });
  stop = () => {
    faces.disconnect(); room.disconnect(); io?.disconnect(); io = null; margin = ""; stop = null;
    for (const n of log.querySelectorAll(".under-glass")) n.classList.remove("under-glass");
  };
  return stop;
}
