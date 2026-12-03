// The Running now board's pure parts (Stage 4.5a, D208; after pi-pocket (MIT) 0.28.0-beta.2–3 web/running-board.js,
// 0ad80528 and its follow-ups): GET /api/running read safely (runningView), the rows (runningRows: the sessions at work
// first, a run of their own before only linked sessions at work, then the idle ones with schedules by the soonest),
// the header's counts (runningCounts: at work = rows that run something, not those with only a schedule), a
// schedule's times on the timeline (runningTimes: a repeat expanded RUNNING_TIMES times at most within the window, a
// clock repeat on the wall clock of its own time zone, as src/when.ts sends it), the timeline (runningTimeline: one lane
// per row with schedules, its pins at whole percents of the window, the 3-hour ticks, what goes out next), a snippet
// (runningSnippet), a folder's end (runningFolder), a zone's short name (runningZoneName), a time on its own clock (runningClock), how far ahead
// (runningIn), and the board kept for the next opening (runningTake: only the answer to a newer request replaces it).
// public/app.d/running.js draws it.
export function install(root: any): void {
  const api = root.PiaynLib;
  const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
  /** The timeline's window: from now, this far ahead. */
  const RUNNING_SPAN_MS = DAY;
  /** A repeat's times on the timeline, at most (an every-10-minutes repeat has 144 in a day). */
  const RUNNING_TIMES = 24;
  /** The step between the timeline's ticks. */
  const RUNNING_TICK_MS = 3 * HOUR;
  const ID = /^\d{1,15}$/;
  const str = (v: any) => (typeof v === "string" ? v : "");
  const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const count = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);

  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const dayList = (d: any) => (Array.isArray(d) ? [...new Set(d.filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort() : []);
  /**
   * A schedule's repeat as src/when.ts writes it: {minutes, window?: {from, to, days?}} (Stage 4.9n: a window of two
   * different HH:MM times; one that does not read so is left out) or {at: "HH:MM", days?}; else null (it goes out once).
   */
  function runningRepeat(e: any) {
    if (!e || typeof e !== "object") return null;
    if (Number.isSafeInteger(e.minutes) && e.minutes > 0) {
      const w = e.window;
      if (!w || typeof w !== "object" || !HHMM.test(String(w.from)) || !HHMM.test(String(w.to)) || w.from === w.to) return { minutes: e.minutes };
      const days = dayList(w.days);
      return { minutes: e.minutes, window: days.length ? { from: w.from, to: w.to, days } : { from: w.from, to: w.to } };
    }
    if (typeof e.at === "string" && HHMM.test(e.at)) {
      const days = dayList(e.days);
      return days.length ? { at: e.at, days } : { at: e.at };
    }
    return null;
  }
  /**
   * The server's answer, read safely: {sessions: [{id, title, folder, archived, busy, linked, limited, asking, prompt
   * ({text, at} | null)}], schedules: [{sid, id, text, next, every (runningRepeat), zone, runs, skipped (Stage 4.9m: turns a repeat skipped, 0: none)}] (only of a listed
   * session), now, more: {sessions, schedules}}. Each session once.
   */
  /** (Stage 5.2l, D276) a session's workflows under way (lib.d/workflows.js runningWorkflows), only when it has some. */
  const workflowsField = (w: any) => { const v = api.runningWorkflows ? api.runningWorkflows(w) : []; return v.length ? { workflows: v } : {}; };
  /** (Stage 5.2d, D274) a session's plan progress, its checklist (lib.d/progress.js progressRunning), only when it has one. */
  const checklistField = (p: any) => { const v = api.progressRunning(p); return v ? { checklist: v } : {}; };
  /** (Stage 5.2c) A row's `agents` ({working, queued, done, failed, stopped} counts) in the groups' order: [{status, count}]. */
  function runningAgents(a: any) {
    if (!a || typeof a !== "object") return [];
    return ["working", "queued", "done", "failed", "stopped"].filter((k) => count(a[k]) > 0).map((k) => ({ status: k, count: count(a[k]) }));
  }
  function runningView(data: any) {
    const sessions = [], ids = new Set();
    for (const s of Array.isArray(data && data.sessions) ? data.sessions : []) {
      const id = s && String(s.id);
      if (!s || !ID.test(id) || ids.has(id)) continue;
      ids.add(id);
      const p = s.prompt && typeof s.prompt.text === "string" ? { text: s.prompt.text, at: num(s.prompt.at) } : null;
      // (Stage 5.0j) stalled: since when it made no progress (0: not); stalledAgents: its stalled subagents' names
      const stalledAgents = Array.isArray(s.stalledAgents) ? s.stalledAgents.filter((n: any) => typeof n === "string" && n).slice(0, 5) : [];
      // (Stage 5.2c, D273) its subagents and members by state ([{status, count}]), a busy one's run so far: only when sent
      const agents = runningAgents(s.agents);
      const progress = s.busy === true && api.subagentProgress ? api.subagentProgress(s.progress) : null;
      sessions.push({ id, title: str(s.title), folder: str(s.folder), archived: s.archived === true, busy: s.busy === true, linked: s.linked === true && s.busy !== true, limited: s.limited === true, asking: s.asking === true, stalled: s.busy === true ? num(s.stalled) : 0, stalledAgents, prompt: p, ...(agents.length ? { agents } : {}), ...(progress ? { progress } : {}), ...checklistField(s.checklist), ...workflowsField(s.workflows) });
    }
    const schedules = [];
    for (const x of Array.isArray(data && data.schedules) ? data.schedules : []) {
      if (!x || !ids.has(String(x.sid)) || !ID.test(String(x.id)) || !num(x.next)) continue;
      schedules.push({ sid: String(x.sid), id: String(x.id), text: str(x.text), next: x.next, every: runningRepeat(x.every), zone: str(x.zone), runs: count(x.runs), skipped: count(x.skipped), paused: count(x.paused) });
    }
    const more = (data && data.more) || {};
    return { sessions, schedules, now: num(data && data.now), more: { sessions: count(more.sessions), schedules: count(more.schedules) } };
  }
  /**
   * The board's rows: each session with its schedules (soonest first) and `work` (busy, or its linked sessions work).
   * At work first (a run of its own before only linked ones; the server's order, the most recently changed first),
   * then the idle ones with schedules, the soonest first. An idle session with none is left out.
   */
  function runningRows(view: any) {
    const rows = ((view && view.sessions) || []).map((s: any) => ({ ...s, work: s.busy || s.linked, schedules: [] }));
    const by = new Map(rows.map((r: any) => [r.id, r]));
    for (const x of [...((view && view.schedules) || [])].sort((a, b) => a.next - b.next)) { const r: any = by.get(x.sid); if (r) r.schedules.push(x); }
    const soonest = (r: any) => (r.schedules.length ? r.schedules[0].next : Infinity);
    return rows.filter((r: any) => r.work || r.schedules.length)
      .sort((a: any, b: any) => Number(b.work) - Number(a.work) || Number(b.busy) - Number(a.busy) || (a.work ? 0 : soonest(a) - soonest(b)));
  }
  /** The header's counts: sessions at work (rows that run something), with a run of their own, and scheduled messages. */
  function runningCounts(rows: any, view: any) {
    const list = rows || [];
    const scheduled = view ? view.schedules.length + view.more.schedules : list.reduce((n: any, r: any) => n + r.schedules.length, 0);
    return { work: list.filter((r: any) => r.work).length, busy: list.filter((r: any) => r.busy).length, scheduled };
  }

  // ---- a time zone's wall clock (src/when.ts wallClock / zonedMoment, as the server computes a repeat's next time) ----
  const formats = new Map();
  /** One Intl.DateTimeFormat per locale and options (making one costs far more than using it). */
  function fmt(locale: any, o: any) {
    const k = `${locale || ""}|${JSON.stringify(o)}`;
    let f = formats.get(k);
    if (!f) {
      f = new Intl.DateTimeFormat(locale || undefined, o);
      if (formats.size > 200) formats.clear();
      formats.set(k, f);
    }
    return f;
  }
  const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  function wall(at: any, zone: any) {
    const parts = fmt("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short" }).formatToParts(new Date(at));
    const part = (type: any) => (parts.find((p: any) => p.type === type) || {}).value || "";
    return { year: Number(part("year")), month: Number(part("month")), day: Number(part("day")), hour: Number(part("hour")) % 24, minute: Number(part("minute")), second: Number(part("second")), weekday: DAY_NAMES.indexOf(part("weekday").toLowerCase().slice(0, 3)) };
  }
  const offsetAt = (m: any, zone: any) => { const c = wall(m, zone); return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second) - Math.floor(m / 1000) * 1000; };
  function zonedMoment(year: any, month: any, day: any, hour: any, minute: any, zone: any) {
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    const cands = [wanted - offsetAt(wanted - DAY / 2, zone), wanted - offsetAt(wanted + DAY / 2, zone)].sort((a, b) => a - b);
    const shows = (m: any) => { const c = wall(m, zone); return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute) === wanted; };
    return cands.find(shows) ?? cands[1];
  }
  /** The first moment after `after` when the wall clock in `zone` shows `at` on one of `days` (all when absent). */
  function nextClock(after: any, at: any, days: any, zone: any) {
    const [hour, minute] = at.split(":").map(Number);
    const today = wall(after, zone);
    for (let ahead = 0; ahead <= 8; ahead++) {
      const m = zonedMoment(today.year, today.month, today.day + ahead, hour, minute, zone);
      if (m > after && (!days || days.includes(wall(m, zone).weekday))) return m;
    }
    return null;
  }

  /** When a window that opens on a wall-clock day opens and closes (src/when.ts windowOn); null on a day it stays shut. */
  function windowOn(w: any, year: any, month: any, day: any, zone: any) {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (w.days && !w.days.includes(weekday)) return null;
    const [fh, fm] = w.from.split(":").map(Number), [th, tm] = w.to.split(":").map(Number);
    return { start: zonedMoment(year, month, day, fh, fm, zone), end: zonedMoment(year, month, day + (w.to <= w.from ? 1 : 0), th, tm, zone) };
  }
  /** A windowed repeat's first run after `after` (src/when.ts nextInWindow): its window's start, then every `minutes` before its end. */
  function nextInWindow(minutes: any, w: any, after: any, zone: any) {
    const today = wall(after, zone), step = minutes * MINUTE;
    let best = null;
    for (let ahead = -1; ahead <= 8; ahead++) {
      const open = windowOn(w, today.year, today.month, today.day + ahead, zone);
      if (!open) continue;
      if (best !== null && open.start >= best) break;
      const run = open.start > after ? open.start : open.start + (Math.floor((after - open.start) / step) + 1) * step;
      if (run < open.end && (best === null || run < best)) best = run;
    }
    return best;
  }

  /**
   * A schedule's times within [from, to]: {times, more}. Once: its next time. Every N minutes: next, next + N, …; at a
   * clock time: next, then that time on its next days in its own zone (a daylight saving change keeps the clock time).
   * A repeat with a time window (Stage 4.9n): only its runs inside it (src/when.ts nextInWindow).
   * At most `max` (RUNNING_TIMES); more: the repeat goes on past the last one listed inside the window.
   */
  function runningTimes(s: any, from: any, to: any, max: any) {
    const cap = Number.isSafeInteger(max) && max > 0 ? max : RUNNING_TIMES;
    const times: any = [];
    // (Stage 5.0l, D268) a paused one sends nothing: no times
    if (s && Number(s.paused) > 0) return { times, more: false };
    const next = Number(s && s.next);
    if (!Number.isFinite(next) || next > to) return { times, more: false };
    const e = runningRepeat(s.every);
    if (!e) { if (next >= from) times.push(next); return { times, more: false }; }
    if (e.minutes && e.window) {
      // (Stage 4.9n) only inside its window, as the server sends it
      let t: any = next;
      try {
        for (let guard = 0; t !== null && t <= to && guard < 400; guard++) {
          if (t >= from) { if (times.length >= cap) return { times, more: true }; times.push(t); }
          t = nextInWindow(e.minutes, e.window, t, s.zone || undefined);
        }
      } catch { /* an unknown zone: the times found so far */ }
      return { times, more: false };
    }
    if (e.minutes) {
      const step = e.minutes * MINUTE;
      for (let t = next < from ? next + Math.ceil((from - next) / step) * step : next; t <= to; t += step) {
        if (times.length >= cap) return { times, more: true };
        times.push(t);
      }
      return { times, more: false };
    }
    let t: any = next;
    try {
      for (let guard = 0; t !== null && t <= to && guard < 400; guard++) {
        if (t >= from) { if (times.length >= cap) return { times, more: true }; times.push(t); }
        t = nextClock(t, e.at, e.days, s.zone || undefined);
      }
    } catch { /* an unknown zone: the times found so far */ }
    return { times, more: false };
  }
  /**
   * (Stage 5.0m) A repeat's first run after `after` in `zone`, as the server computes it (src/when.ts nextRepeat): every N
   * minutes: after + N (inside its window when it has one), a clock time: its next day; null when none is found.
   */
  function runningNext(every: any, after: any, zone: any) {
    const e = runningRepeat(every);
    if (!e) return null;
    try {
      if (e.minutes && e.window) return nextInWindow(e.minutes, e.window, after, zone || undefined);
      if (e.minutes) return after + e.minutes * MINUTE;
      return nextClock(after, e.at, e.days, zone || undefined);
    } catch { return null; }
  }
  /** Where a moment is on the window: a whole percent, 0–100 (data-x; one CSS rule per step). */
  const xOf = (t: any, from: any, span: any) => Math.max(0, Math.min(100, Math.round(((t - from) / span) * 100)));
  /**
   * The timeline from `now` over `span` (RUNNING_SPAN_MS): {from, to, lanes, ticks, next}. A lane per row with a time in
   * the window: {id, title, pins, more}; a pin per percent ({x, at, key "<sid>:<id>", sid, id, text, zone, repeat,
   * count: the times at that percent}), the first time there wins its percent; more: a repeat goes on past its last
   * pin. ticks: every RUNNING_TICK_MS on this browser's clock ({at, x, day: a midnight}), none at now's place or the end.
   * next: the soonest time of all ({at, sid, id, text, zone}) or null.
   */
  function runningTimeline(rows: any, now: any, o: any) {
    const span = (o && o.span) || RUNNING_SPAN_MS, from = now, to = now + span, max = (o && o.max) || RUNNING_TIMES;
    const lanes = [];
    let next = null;
    for (const r of rows || []) {
      const pins = new Map();
      let more = false;
      for (const s of r.schedules || []) {
        const got = runningTimes(s, from, to, max);
        more = more || got.more;
        for (const at of got.times) {
          if (!next || at < next.at) next = { at, sid: r.id, id: s.id, text: s.text, zone: s.zone };
          const x = xOf(at, from, span), p = pins.get(x);
          if (p && p.at <= at) { p.count++; continue; }
          pins.set(x, { x, at, key: `${r.id}:${s.id}`, sid: r.id, id: s.id, text: s.text, zone: s.zone, repeat: !!s.every, count: (p ? p.count : 0) + 1 });
        }
      }
      if (pins.size) lanes.push({ id: r.id, title: r.title, pins: [...pins.values()].sort((a, b) => a.x - b.x), more });
    }
    const ticks = [];
    const d = new Date(from);
    d.setMinutes(0, 0, 0);
    const step = Math.round(RUNNING_TICK_MS / HOUR);
    for (let guard = 0; guard < 48; guard++) {
      d.setHours(d.getHours() + 1);
      if (d.getHours() % step !== 0) continue;
      const at = d.getTime();
      if (at > to) break;
      const x = xOf(at, from, span);
      if (x > 3 && x < 97) ticks.push({ at, x, day: d.getHours() === 0 });
    }
    return { from, to, lanes, ticks, next };
  }
  /** One line of `text`, at most `max` characters (… at the cut; never half a character). */
  function runningSnippet(text: any, max: any) {
    const one = String(text || "").replace(/\s+/g, " ").trim(), n = Number.isSafeInteger(max) && max > 1 ? max : 80;
    if (one.length <= n) return one;
    const cut = one.slice(0, n - 1);
    return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
  }
  /** A folder in at most `max` characters: its end, from a "/" ("…/project/app"), the whole path being the tooltip. */
  function runningFolder(path: any, max: any) {
    const p = String(path || ""), n = Number.isSafeInteger(max) && max > 8 ? max : 48;
    if (p.length <= n) return p;
    const tail = p.slice(p.length - (n - 1));
    const cut = tail.indexOf("/");
    return `…${cut > 0 && cut < tail.length - 1 ? tail.slice(cut) : tail}`;
  }
  /** A time zone's short name at a moment ("UTC", "EST", "GMT+1"), "" when it is this browser's own (`here`); the zone itself when Intl has none. */
  function runningZoneName(zone: any, at: any, here: any) {
    if (!zone || zone === here) return "";
    try { return (fmt("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(at)).find((p: any) => p.type === "timeZoneName") || {}).value || zone; }
    catch { return zone; }
  }
  /** A moment on its own zone's clock in `lang`: "14:50", with the weekday ("Mon 08:00") when it is not `now`'s day there. */
  function runningClock(at: any, zone: any, lang: any, now: any) {
    const o = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    try {
      const z = zone ? { timeZone: zone } : {};
      const day = (m: any) => fmt("en-CA", { ...z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(m));
      return fmt(lang, { ...o, ...z, ...(day(at) === day(now) ? {} : { weekday: "short" }) }).format(new Date(at));
    } catch { try { return fmt(lang, o).format(new Date(at)); } catch { return new Date(at).toISOString().slice(11, 16); } }
  }
  /** How far ahead `ms` is, for Intl.RelativeTimeFormat: [n, "minute" | "hour" | "day"] (at least one minute). */
  function runningIn(ms: any) {
    const m = Math.max(1, Math.round(Number(ms) / MINUTE) || 0);
    if (m < 60) return [m, "minute"];
    const h = Math.round(m / 60);
    return h < 48 ? [h, "hour"] : [Math.round(h / 24), "day"];
  }
  /** The board kept for the next opening: replaced only by the answer to a newer request (`seq`), never by a late one. */
  function runningTake(memo: any, seq: any, value: any) {
    return !memo || seq > memo.seq ? { seq, value } : memo;
  }
  Object.assign(api, { RUNNING_SPAN_MS, RUNNING_TIMES, RUNNING_TICK_MS, runningNext, runningRepeat, runningView, runningRows, runningCounts, runningTimes, runningTimeline, runningSnippet, runningFolder, runningZoneName, runningClock, runningIn, runningTake });
}
