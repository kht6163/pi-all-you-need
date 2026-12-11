/**
 * When a scheduled message goes out (Stage 2.5k, schedules.ts), in the words people type: `in 30m`, `7:00`,
 * `tomorrow 9am`, `fri 17:30`, `every 2h`, `every day 8:00`, `every weekday 8:00`, `every mon,thu 9:00`. Clock times
 * are wall-clock times in a time zone (the browser's), so `every day 8:00` stays at 8:00 across daylight saving changes.
 * (Stage 4.9n, D258) A repeat every so many minutes may run only inside a time window:
 * `every 30m between 9:00 and 17:00 on weekdays`.
 *
 * Adapted from pi-pocket (MIT) src/server/when.ts, nearly as it is: piayn adds a code to each refusal (WhenError) so the
 * web UI can say it in its own language (lib.js REQUEST_ERRORS). The window: after pi-pocket (MIT) 0.29.0 #324
 * 64b30ca8, 5b1478d1; piayn refuses one on a repeat of a day or more (when_window_long: it would mean a clock time).
 */
import { Refusal, refuse } from "./refusal.ts";

/** How often a schedule may repeat, at most: a runaway loop of model calls costs money. */
export const MIN_INTERVAL_MINUTES = 10;
/** How far ahead a one-time message may go. */
export const MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;

/**
 * The hours a repeat every so many minutes runs in (Stage 4.9n): from `from` (`HH:MM`, included) to `to` (not
 * included), on the days a window opens (0 Sunday … 6 Saturday; all when absent). A `to` before `from` ends on the next
 * day (`22:00` to `02:00`: a night that opens on its first day). Both are wall-clock times in the schedule's zone.
 */
export type RepeatWindow = { from: string; to: string; days?: number[] };
/**
 * A repeat: every so many minutes (maybe only inside a window), or at a clock time on some days of the week (0 Sunday
 * … 6 Saturday; all when absent).
 */
export type Repeat = { minutes: number; window?: RepeatWindow } | { at: string; days?: number[] };

export type When = { next: number; every?: Repeat };

/**
 * A time this does not understand, or one it refuses: bad_when (not a time; WHEN_HELP), when_too_often (a repeat under
 * MIN_INTERVAL_MINUTES, params.min), when_too_far (over a year ahead), when_passed (`today 7:00` after 7:00, params.at),
 * when_ambiguous (`every 2 days 8:00`). A window (Stage 4.9n): when_window_bad (not `between 9:00 and 17:00 [on days]`),
 * when_window_same (it ends when it starts), when_window_days (`on` without days), when_window_clock (a window on a
 * repeat at a clock time), when_window_long (on a repeat of a day or more).
 */
export class WhenError extends Refusal {
  static override status = 400;
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAYS = [1, 2, 3, 4, 5];
const UNITS: Record<string, number> = {
  m: 1, min: 1, mins: 1, minute: 1, minutes: 1,
  h: 60, hr: 60, hrs: 60, hour: 60, hours: 60,
  d: 1440, day: 1440, days: 1440,
};

/** Whether a time zone name is one this system knows. */
export function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The wall clock in `zone` at a moment: its date, time, and day of the week. */
function wallClock(at: number, zone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short",
  }).formatToParts(new Date(at));
  const part = (type: string) => parts.find((each) => each.type === type)?.value ?? "";
  return {
    year: Number(part("year")), month: Number(part("month")), day: Number(part("day")),
    hour: Number(part("hour")), minute: Number(part("minute")), second: Number(part("second")),
    weekday: DAY_NAMES.indexOf(part("weekday").toLowerCase().slice(0, 3)),
  };
}

/** The zone's offset from UTC at a moment: its wall clock minus UTC. */
function offsetAt(moment: number, zone: string): number {
  const clock = wallClock(moment, zone);
  return Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute, clock.second) - Math.floor(moment / 1000) * 1000;
}

const HALF_DAY_MS = 12 * 60 * 60_000;

/**
 * The moment the wall clock in `zone` shows a date and time (days past the month's end roll over). A time that
 * happens twice, when clocks go back, is the first one; a time skipped when clocks go forward is the moment after
 * the gap, so 2:30 on that night is 3:30.
 */
export function zonedMoment(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  // The zone's offsets half a day before and after: the same, unless a daylight saving change is near.
  const candidates = [wanted - offsetAt(wanted - HALF_DAY_MS, zone), wanted - offsetAt(wanted + HALF_DAY_MS, zone)].sort((a, b) => a - b);
  const shows = (moment: number) => {
    const clock = wallClock(moment, zone);
    return Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute) === wanted;
  };
  return candidates.find(shows) ?? candidates[1]!;
}

/** The first moment after `after` when the wall clock in `zone` shows `at` (HH:MM) on one of `days`. */
export function nextClockTime(after: number, at: string, days: readonly number[] | undefined, zone: string): number {
  const [hour = 0, minute = 0] = at.split(":").map(Number);
  const today = wallClock(after, zone);
  // Eight days ahead always reaches the next matching weekday, even when today's time has passed.
  for (let ahead = 0; ahead <= 8; ahead++) {
    const moment = zonedMoment(today.year, today.month, today.day + ahead, hour, minute, zone);
    if (moment > after && (days === undefined || days.includes(wallClock(moment, zone).weekday))) return moment;
  }
  throw new Error(`No time matches ${at}`);
}

/**
 * When a window that opens on a wall-clock day (days past the month's end roll over) opens and closes; undefined on a
 * day it stays shut.
 */
function windowOn(window: RepeatWindow, year: number, month: number, day: number, zone: string): { start: number; end: number } | undefined {
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (window.days !== undefined && !window.days.includes(weekday)) return undefined;
  const [fromHour = 0, fromMinute = 0] = window.from.split(":").map(Number);
  const [toHour = 0, toMinute = 0] = window.to.split(":").map(Number);
  const overnight = window.to <= window.from;
  return { start: zonedMoment(year, month, day, fromHour, fromMinute, zone), end: zonedMoment(year, month, day + (overnight ? 1 : 0), toHour, toMinute, zone) };
}

/**
 * The first run of a windowed repeat after `after`: at the window's start, then every `minutes` while before its end.
 * The start and the end are wall-clock times; the runs between are `minutes` of real time apart, so a window that holds
 * a daylight saving change is an hour shorter or longer and has a run less or more.
 */
function nextInWindow(minutes: number, window: RepeatWindow, after: number, zone: string): number {
  const today = wallClock(after, zone);
  const step = minutes * 60_000;
  let best: number | undefined;
  // From yesterday, whose window may run into today, to eight days ahead, which always reaches an open day.
  for (let ahead = -1; ahead <= 8; ahead++) {
    const open = windowOn(window, today.year, today.month, today.day + ahead, zone);
    if (open === undefined) continue;
    if (best !== undefined && open.start >= best) break;
    const run = open.start > after ? open.start : open.start + (Math.floor((after - open.start) / step) + 1) * step;
    if (run < open.end && (best === undefined || run < best)) best = run;
  }
  if (best === undefined) throw new Error(`No time matches ${window.from} to ${window.to}`);
  return best;
}

/** Whether a repeat has a window that is shut at `at` (Stage 4.9n): a run due earlier and late past its end then waits for its next run. */
export function outsideWindow(repeat: Repeat, at: number, zone: string): boolean {
  if (!("minutes" in repeat) || repeat.window === undefined) return false;
  const window = repeat.window, today = wallClock(at, zone);
  return ![-1, 0].some((ahead) => {
    const open = windowOn(window, today.year, today.month, today.day + ahead, zone);
    return open !== undefined && at >= open.start && at < open.end;
  });
}

/** The next time a repeat goes out after `after`. */
export function nextRepeat(repeat: Repeat, after: number, zone: string): number {
  if ("minutes" in repeat) return repeat.window === undefined ? after + repeat.minutes * 60_000 : nextInWindow(repeat.minutes, repeat.window, after, zone);
  return nextClockTime(after, repeat.at, repeat.days, zone);
}

/** `7`, `7:30`, `19:05`, `7pm`, `7:30am` as `HH:MM`; undefined for anything else. */
function clockTime(word: string): string | undefined {
  const match = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(word);
  if (match === null || (match[2] === undefined && match[3] === undefined)) return undefined;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (match[3] !== undefined) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (match[3] === "pm" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

const FULL_DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** `mon`, `tues`, `friday`: a day of the week (0 Sunday … 6 Saturday) from its first three letters on; -1 otherwise. */
function dayOfWeek(name: string): number {
  return name.length < 3 ? -1 : FULL_DAY_NAMES.findIndex((day) => day.startsWith(name));
}

/** `mon`, `mon,wed,fri`, `weekday(s)`, `weekend(s)` as days of the week, `day` or `daily` as every day; else undefined. */
function dayList(word: string): number[] | "every" | undefined {
  if (word === "day" || word === "daily") return "every";
  if (word === "weekday" || word === "weekdays") return WEEKDAYS;
  if (word === "weekend" || word === "weekends") return [0, 6];
  const days = word.split(",").map(dayOfWeek);
  return days.every((day) => day !== -1) ? [...new Set(days)].sort((a, b) => a - b) : undefined;
}

/** `30m`, `1.5h`, `2 hours`, … as whole minutes (one at least), taking one or two words; undefined for anything else. */
function duration(words: readonly string[]): { minutes: number; used: number } | undefined {
  const joined = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(words[0] ?? "");
  const [amount, unit, used] = joined !== null ? [joined[1], joined[2], 1] : [words[0], words[1], 2];
  const minutes = Math.round(Number(amount) * (UNITS[unit ?? ""] ?? Number.NaN));
  return Number.isFinite(minutes) && minutes >= 1 ? { minutes, used } : undefined;
}

export const WHEN_HELP = "Say when: in 30m, 7:00, 7pm, tomorrow 9:00, fri 17:30, or every 2h, every day 8:00, every weekday 8:00, every mon,thu 9:00, every 30m between 9:00 and 17:00 on weekdays.";
const help = () => refuse(WhenError, "bad_when", WHEN_HELP);

/** `between 9:00 and 17:00`, maybe `on weekdays`, at the start of `words`: the window, and how many words it took. */
function windowOf(words: readonly string[]): { window: RepeatWindow; used: number } {
  const from = clockTime(words[1] ?? "");
  const to = clockTime(words[3] ?? "");
  if (from === undefined || words[2] !== "and" || to === undefined) throw refuse(WhenError, "when_window_bad", "Say a window as: every 30m between 9:00 and 17:00, and maybe on weekdays.");
  if (from === to) throw refuse(WhenError, "when_window_same", "A window must end at another time than it starts.");
  if (words[4] !== "on") return { window: { from, to }, used: 4 };
  const days = dayList(words[5] ?? "");
  if (days === undefined) throw refuse(WhenError, "when_window_days", "Say the window's days as weekdays, weekends, mon,wed, or day.");
  return { window: days === "every" ? { from, to } : { from, to, days }, used: 6 };
}
/** Whether `words` go on with a window: `between` and a time (`every 30m between us` stays the message). */
const windowNext = (words: readonly string[], at: number) => words[at] === "between" && /^\d/.test(words[at + 1] ?? "");

/**
 * Read when a message goes out from the start of `text`, and what the rest says. Throws a WhenError with a short
 * explanation when the start is not a time this understands.
 */
export function parseWhen(text: string, now: number, zone: string): When & { rest: string } {
  const words = text.trim().split(/\s+/);
  const lower = words.map((word) => word.toLowerCase());
  const rest = (used: number) => words.slice(used).join(" ");

  if (lower[0] === "every") {
    const interval = duration(lower.slice(1));
    if (interval !== undefined) {
      if (interval.minutes < MIN_INTERVAL_MINUTES) throw refuse(WhenError, "when_too_often", `A schedule can repeat at most every ${MIN_INTERVAL_MINUTES} minutes.`, { params: { min: MIN_INTERVAL_MINUTES } });
      if (interval.minutes * 60_000 > MAX_AHEAD_MS) throw refuse(WhenError, "when_too_far", "A message can be scheduled up to a year ahead.");
      // "every 2 days 8:00" would repeat every two days from now, with "8:00" in the message.
      const next = lower[1 + interval.used] ?? "";
      if (next === "at" || clockTime(next) !== undefined) throw refuse(WhenError, "when_ambiguous", "Repeat after a time (every 2 days) or at a clock time (every day 8:00), not both.");
      const window = windowNext(lower, 1 + interval.used) ? windowOf(lower.slice(1 + interval.used)) : undefined;
      // a window on a repeat of a day or more would run once a day at its start: that is a clock time (every day 9:00)
      if (window !== undefined && interval.minutes >= 1440) throw refuse(WhenError, "when_window_long", "A window is for repeats under a day; say a clock time instead: every day 9:00.");
      const every: Repeat = window === undefined ? { minutes: interval.minutes } : { minutes: interval.minutes, window: window.window };
      return { next: nextRepeat(every, now, zone), every, rest: rest(1 + interval.used + (window?.used ?? 0)) };
    }
    const days = dayList(lower[1] ?? "");
    const at = clockTime(lower[days === undefined ? 1 : 2] ?? "");
    if (at === undefined) throw help();
    if (windowNext(lower, days === undefined ? 2 : 3)) throw refuse(WhenError, "when_window_clock", "Only a repeat every so many minutes has a window: every 30m between 9:00 and 17:00.");
    const every: Repeat = days === undefined || days === "every" ? { at } : { at, days };
    return { next: nextRepeat(every, now, zone), every, rest: rest(days === undefined ? 2 : 3) };
  }

  if (lower[0] === "in") {
    const delay = duration(lower.slice(1));
    if (delay === undefined) throw help();
    const next = now + delay.minutes * 60_000;
    if (next - now > MAX_AHEAD_MS) throw refuse(WhenError, "when_too_far", "A message can be scheduled up to a year ahead.");
    return { next, rest: rest(1 + delay.used) };
  }

  if (lower[0] === "today" || lower[0] === "tomorrow") {
    const at = clockTime(lower[1] ?? "");
    if (at === undefined) throw help();
    const clock = wallClock(now, zone);
    const [hour = 0, minute = 0] = at.split(":").map(Number);
    const next = zonedMoment(clock.year, clock.month, clock.day + (lower[0] === "tomorrow" ? 1 : 0), hour, minute, zone);
    if (next <= now) throw refuse(WhenError, "when_passed", `${at} today has passed.`, { params: { at } });
    return { next, rest: rest(2) };
  }

  const day = dayList(lower[0] ?? "");
  if (Array.isArray(day) && day.length === 1) {
    const at = clockTime(lower[1] ?? "");
    if (at === undefined) throw help();
    return { next: nextClockTime(now, at, day, zone), rest: rest(2) };
  }

  const at = clockTime(lower[0] ?? "");
  if (at === undefined) throw help();
  return { next: nextClockTime(now, at, undefined, zone), rest: rest(1) };
}

/**
 * (Stage 5.0l, D268; after pi-pocket (MIT) 297bfa2a checkMoment) A one-time moment given as data (the Schedules sheet's
 * editor), checked: a number, in the future (when_passed {at: its HH:MM in `zone`}), at most MAX_AHEAD_MS ahead
 * (when_too_far). Returns it rounded to a whole millisecond.
 */
export function checkMoment(given: unknown, now: number, zone: string): number {
  if (typeof given !== "number" || !Number.isFinite(given)) throw refuse(WhenError, "bad_when", "Say when it goes out.");
  if (given <= now) {
    const c = wallClock(given, zone);
    throw refuse(WhenError, "when_passed", "That time has passed.", { params: { at: `${String(c.hour).padStart(2, "0")}:${String(c.minute).padStart(2, "0")}` } });
  }
  if (given - now > MAX_AHEAD_MS) throw refuse(WhenError, "when_too_far", "A message can be scheduled up to a year ahead.");
  return Math.round(given);
}

/** `HH:MM` given as data (`9:05` too), as clockTime writes it; undefined for anything else. */
const givenTime = (given: unknown): string | undefined => typeof given === "string" && /^\d{1,2}:\d{2}$/.test(given) ? clockTime(given) : undefined;
/** Days of the week given as data: a non-empty list of 0..6, sorted, once each; undefined for all seven; null for anything else (the caller refuses it). */
function givenDays(days: unknown): number[] | undefined | null {
  if (!Array.isArray(days) || !days.length || days.length > 7 || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null;
  const sorted = [...new Set(days as number[])].sort((a, b) => a - b);
  return sorted.length === 7 ? undefined : sorted;
}

/**
 * (Stage 5.0l, D268; after pi-pocket (MIT) 297bfa2a, 64b30ca8 checkRepeat) A repeat given as data, checked by the rules
 * the words have (parseWhen): whole minutes no shorter than MIN_INTERVAL_MINUTES (when_too_often {min}) and at most a
 * year (when_too_far), maybe with a window (when_window_bad / _same / _days, when_window_long on a day or more), or a
 * clock time `HH:MM` on some days (a window there: when_window_clock). Anything else: bad_when. Returns it as when.ts
 * writes it (no other keys).
 */
export function checkRepeat(given: unknown): Repeat {
  const value = (typeof given === "object" && given !== null && !Array.isArray(given) ? given : {}) as Record<string, unknown>;
  if ("minutes" in value) {
    const minutes = value.minutes;
    if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 1) throw refuse(WhenError, "bad_when", "A repeat needs a whole number of minutes.");
    if (minutes < MIN_INTERVAL_MINUTES) throw refuse(WhenError, "when_too_often", `A schedule can repeat at most every ${MIN_INTERVAL_MINUTES} minutes.`, { params: { min: MIN_INTERVAL_MINUTES } });
    if (minutes * 60_000 > MAX_AHEAD_MS) throw refuse(WhenError, "when_too_far", "A message can be scheduled up to a year ahead.");
    if (value.window === undefined || value.window === null) return { minutes };
    const w = (typeof value.window === "object" && !Array.isArray(value.window) ? value.window : {}) as Record<string, unknown>;
    const from = givenTime(w.from), to = givenTime(w.to);
    if (from === undefined || to === undefined) throw refuse(WhenError, "when_window_bad", "A window needs a start and an end time, such as 09:00 and 17:00.");
    if (from === to) throw refuse(WhenError, "when_window_same", "A window must end at another time than it starts.");
    if (minutes >= 1440) throw refuse(WhenError, "when_window_long", "A window is for repeats under a day; say a clock time instead: every day 9:00.");
    const days = w.days === undefined ? undefined : givenDays(w.days);
    if (days === null) throw refuse(WhenError, "when_window_days", "Pick at least one day for the window.");
    return { minutes, window: days === undefined ? { from, to } : { from, to, days } };
  }
  if (value.window !== undefined && value.window !== null) throw refuse(WhenError, "when_window_clock", "Only a repeat every so many minutes has a window: every 30m between 9:00 and 17:00.");
  const at = givenTime(value.at);
  if (at === undefined) throw refuse(WhenError, "bad_when", "A repeat needs a time of day, such as 08:00.");
  const days = value.days === undefined ? undefined : givenDays(value.days);
  if (days === null) throw refuse(WhenError, "bad_when", "Pick at least one day for the repeat.");
  return days === undefined ? { at } : { at, days };
}

/** Some days of the week in words: "weekdays", "weekends", "mon, thu". */
function daysText(days: readonly number[]): string {
  if (days.join() === WEEKDAYS.join()) return "weekdays";
  if (days.join() === "0,6") return "weekends";
  return days.map((day) => DAY_NAMES[day]).join(", ");
}

/**
 * A repeat in words, as the server's log, PiP and the tests say it: "every 2 hours", "every 30 minutes, 09:00 to 17:00
 * on weekdays", "weekdays at 08:00" (the web UI words its own).
 */
export function describeRepeat(repeat: Repeat): string {
  if ("minutes" in repeat) {
    const { minutes, window } = repeat;
    const each = minutes % 1440 === 0 ? (minutes === 1440 ? "every day" : `every ${minutes / 1440} days`)
      : minutes % 60 === 0 ? (minutes === 60 ? "every hour" : `every ${minutes / 60} hours`) : `every ${minutes} minutes`;
    return window === undefined ? each : `${each}, ${window.from} to ${window.to}${window.days === undefined ? "" : ` on ${daysText(window.days)}`}`;
  }
  const days = repeat.days;
  if (days === undefined) return `every day at ${repeat.at}`;
  return `${daysText(days)} at ${repeat.at}`;
}
