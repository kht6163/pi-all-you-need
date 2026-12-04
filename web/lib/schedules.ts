// Scheduled messages' sheet and card editor (Stage 5.0m, D268; after pi-pocket (MIT) 297bfa2a web/sheets/schedules.js,
// 2cca5517, d92fc3da): the browser-side helpers of public/app.d/schedules.js. The list's words (scheduleWhen,
// scheduleCount, /schedule, the refusal codes) stay in lib.js's "scheduled messages" section (Stage 2.5k).
// - schedDraft(item, now): an editor's draft from a schedule (or a new one): {text, kind "once" | "days" | "every",
//   date "YYYY-MM-DD", time "HH:MM" (this browser's clock), days [0..6] (on days), amount + unit (every), win (only
//   between), from, to, wdays, compact (Stage 6.0p, D335: a repeat compacts before each sending)}. A repeat at a clock
//   time shows its own zone's clock.
// - schedDraftTime(d, now): the time it says, as PUT / POST take it as data ({next} | {every[, next]}), or {error: key}.
// - schedTimeKey(d): what of the draft is its time (an edit sends the time, and this browser's zone, only when it changed).
// - schedPreview(time, now, zone, n): the next n times the draft goes out (src/when.ts's rules: lib.d/running.js).
// - schedQuick(which, now): a quick chip's moment (in 30m, in 2h, tomorrow 9:00).
import type { LibRoot } from "./core";
import { runningNext, runningTimes } from "./running";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The units an "every" draft counts in (minutes each). */
export const SCHED_UNITS: Record<string, any> = { minutes: 1, hours: 60, days: 1440 };
/** Longest text (src/schedules.ts MAX_SCHEDULE_TEXT) and the editor's rows. */
export const SCHED_TEXT_MAX = 4000;
const pad = (n: any) => String(n).padStart(2, "0");
const t = (key: any, params: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
/** A moment as this browser's date and time ("YYYY-MM-DD", "HH:MM"). */
function localParts(at: any) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return { date: "", time: "" };
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
/** The draft of a new schedule: once, at the next whole hour. */
function freshDraft(now: any) {
  const at = Math.ceil((now + MINUTE) / HOUR) * HOUR;
  return { text: "", kind: "once", ...localParts(at), days: [1, 2, 3, 4, 5], amount: 1, unit: "hours", win: false, from: "09:00", to: "17:00", wdays: [1, 2, 3, 4, 5], compact: false };
}
/** An editor's draft from schedule `s` (as /state gives it), or a new one's when `s` is absent. */
export function schedDraft(s: any, now: any) {
  const d = freshDraft(now);
  if (!s || typeof s !== "object") return d;
  d.text = typeof s.text === "string" ? s.text : "";
  d.compact = s.compactBefore === true;
  const next = Number(s.next);
  if (Number.isFinite(next) && next > 0) Object.assign(d, localParts(next));
  const e = s.every;
  if (e && typeof e === "object" && typeof e.minutes === "number" && e.minutes > 0) {
    d.kind = "every";
    const m = e.minutes;
    if (m % 1440 === 0) { d.amount = m / 1440; d.unit = "days"; } else if (m % 60 === 0) { d.amount = m / 60; d.unit = "hours"; } else { d.amount = m; d.unit = "minutes"; }
    if (e.window && typeof e.window === "object" && typeof e.window.from === "string" && typeof e.window.to === "string") {
      d.win = true; d.from = e.window.from; d.to = e.window.to;
      d.wdays = Array.isArray(e.window.days) && e.window.days.length ? [...e.window.days] : [...ALL_DAYS];
    }
  } else if (e && typeof e === "object" && typeof e.at === "string") {
    d.kind = "days";
    d.time = e.at;
    d.days = Array.isArray(e.days) && e.days.length ? [...e.days] : [...ALL_DAYS];
  }
  return d;
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A day list as the server keeps it: sorted, once each; undefined for all seven. */
const daysOf = (days: any) => { const l = [...new Set((days || []).filter((x: any) => Number.isInteger(x) && x >= 0 && x <= 6))].sort((a: any, b: any) => a - b); return l.length === 7 ? undefined : l; };
/**
 * The time draft `d` says, as the routes take it as data: once {next} (its date and time on this browser's clock), on
 * days {every: {at, days?}}, every {every: {minutes, window?}}. {error: <i18n key>} when it does not read:
 * sched.ed.badTime, sched.ed.noDays, sched.ed.badAmount, sched.ed.badWindow.
 */
export function schedDraftTime(d: any) {
  if (!d) return { error: "sched.ed.badTime" };
  if (d.kind === "once") {
    const m = DATE.exec(String(d.date || ""));
    if (!m || !HHMM.test(String(d.time || ""))) return { error: "sched.ed.badTime" };
    const [h, mi] = d.time.split(":").map(Number);
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi);
    // a day the calendar does not have (2026-02-30, month 13) does not roll over into another
    if (!Number.isFinite(dt.getTime()) || dt.getMonth() !== Number(m[2]) - 1 || dt.getDate() !== Number(m[3])) return { error: "sched.ed.badTime" };
    return { next: dt.getTime() };
  }
  if (d.kind === "days") {
    if (!HHMM.test(String(d.time || ""))) return { error: "sched.ed.badTime" };
    if (!Array.isArray(d.days) || !d.days.length) return { error: "sched.ed.noDays" };
    const days = daysOf(d.days);
    return { every: days ? { at: d.time, days } : { at: d.time } };
  }
  const amount = Number(d.amount), unit = SCHED_UNITS[d.unit];
  if (!unit || !Number.isSafeInteger(amount) || amount < 1) return { error: "sched.ed.badAmount" };
  const minutes = amount * unit;
  if (!d.win) return { every: { minutes } };
  if (!HHMM.test(String(d.from || "")) || !HHMM.test(String(d.to || "")) || d.from === d.to) return { error: "sched.ed.badWindow" };
  if (!Array.isArray(d.wdays) || !d.wdays.length) return { error: "sched.ed.noDays" };
  const wdays = daysOf(d.wdays);
  return { every: { minutes, window: wdays ? { from: d.from, to: d.to, days: wdays } : { from: d.from, to: d.to } } };
}
/** What of draft `d` is its time (compared with the draft the editor opened with: the time is sent only when it changed). */
export function schedTimeKey(d: any) {
  if (!d) return "";
  if (d.kind === "once") return JSON.stringify(["once", d.date, d.time]);
  if (d.kind === "days") return JSON.stringify(["days", d.time, daysOf(d.days) || ALL_DAYS]);
  return JSON.stringify(["every", Number(d.amount), d.unit, !!d.win, ...(d.win ? [d.from, d.to, daysOf(d.wdays) || ALL_DAYS] : [])]);
}
/** The next `n` times (3 by default) a time (schedDraftTime's) goes out after `now` in `zone`; [] when it never does. */
export function schedPreview(time: any, now: any, zone: any, n: any) {
  const max = Number.isSafeInteger(n) && n > 0 ? n : 3;
  if (!time || time.error) return [];
  if (!time.every) return Number(time.next) > now ? [Number(time.next)] : [];
  const first = typeof runningNext === "function" ? runningNext(time.every, now, zone) : null;
  if (first === null || !Number.isFinite(first)) return [];
  return runningTimes({ next: first, every: time.every, zone }, now, now + 400 * DAY, max).times;
}
/** A quick chip's moment from `now`: "in30m", "in2h", "tomorrow9" (9:00 tomorrow on this browser's clock). */
export function schedQuick(which: any, now: any) {
  if (which === "in30m") return Math.ceil((now + 30 * MINUTE) / MINUTE) * MINUTE;
  if (which === "in2h") return Math.ceil((now + 2 * HOUR) / MINUTE) * MINUTE;
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0).getTime();
}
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
/** A quick chip's moment as a draft's date and time. */
export const schedQuickParts = (which: any, now: any) => localParts(schedQuick(which, now));

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { SCHED_UNITS, SCHED_TEXT_MAX, schedDraft, schedDraftTime, schedTimeKey, schedPreview, schedQuick, schedQuickParts, schedCountdown, schedSoonest });
}
