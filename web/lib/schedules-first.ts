// (Stage 8.8w2, D432) What the first screen takes of schedules.ts (the names the page's eager modules read), apart, so the
// bundle's main chunk does not hold the rest of schedules.ts (a chunk takes a module whole); schedules.ts imports these back and
// exports them as before.
import type { LibRoot } from "./core";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const pad = (n: any) => String(n).padStart(2, "0");
const t = (key: any, params: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
/**
 * (Stage 5.0n; after pi-pocket (MIT) d92fc3da) How long until a moment, for the header chip and the cards: under an hour
 * "12:04" (minutes:seconds), under a day sched.cd.hours {h, m} ("2h 15m"), else sched.cd.days {d, h}; "0:00" when due.
 */
export function schedCountdown(ms: any) {
  const s = Math.max(0, Math.ceil(Number(ms) / 1000) || 0);
  if (s < 3600) return `${Math.floor(s / 60)}:${pad(s % 60)}`;
  const m = Math.floor(s / 60);
  if (m < 1440) return t("sched.cd.hours", { h: Math.floor(m / 60), m: m % 60 });
  return t("sched.cd.days", { d: Math.floor(m / 1440), h: Math.floor((m % 1440) / 60) });
}
/** The soonest time of the schedules that are not paused (the chip counts down to it); null when all are paused (or none). */
export function schedSoonest(list: any) {
  let best = null;
  for (const s of Array.isArray(list) ? list : []) {
    const n = Number(s && s.next);
    if (!s || Number(s.paused) > 0 || !Number.isFinite(n)) continue;
    if (best === null || n < best) best = n;
  }
  return best;
}

/** (Stage 8.8w2) index.ts's install (schedules.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
}
