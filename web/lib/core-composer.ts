// (Stage 8.9a, D437) web/lib/core.ts's @ mentions, slash commands (COMMANDS), plan, goal and schedule helpers. core.ts
// holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts its names on
// PiaynLib (web/lib/index.ts, tests only).
import { t } from "./core";
import { lower, filterModelRows, modelKey, thinkingLabel } from "./core-models";
// ---- @ file mentions (Stage 2.4c; adapted from pi-pocket (MIT) web/files.js) ------------------------------------
// The session folder's file list comes once from GET /api/sessions/:id/files; matching happens here as people type, so
// suggestions never wait on the network. The agent gets the text as written (@src/app.ts) and reads what it names.
/** How many suggestions show. */
export const MENTION_SHOWN = 50;
/**
 * A list made ready for matching: `paths` has the folders first (ending in "/"; every folder that holds a file is
 * one), then the files; `lower` the same in lower case; `bases` where each name starts; `dirs` how many folders.
 * `last` (the previous query's matches, so each letter typed narrows them) and `memo` are kept on it by suggestFiles.
 */
export function prepareFiles(files: any) {
  // a path with a quote or a line break cannot be written as an @mention (mentionAt reads @"a"b as @"a"): left out
  files = files.filter((f: any) => !/["\n\r]/.test(f));
  const dirs = new Set();
  for (const file of files) for (let at = file.indexOf("/"); at !== -1; at = file.indexOf("/", at + 1)) dirs.add(file.slice(0, at + 1));
  const paths = [...dirs, ...files];
  const lower = paths.map((p) => p.toLowerCase());
  const bases = new Uint32Array(paths.length);
  for (let i = 0; i < paths.length; i++) bases[i] = lower[i].lastIndexOf("/", lower[i].length - 2) + 1;
  return { paths, lower, bases, dirs: dirs.size, last: null, memo: null };
}
/**
 * The `@path` being typed at the caret: { start, end, query } (start at the "@", end past the caret to the end of the
 * word or the closing quote), or null. An @ counts at the start or after a space or an opening bracket (not in
 * a@b.c); `@"my dir/fi` is a quoted one.
 */
export function mentionAt(text: any, caret: any) {
  // only the caret's line: a mention never spans a line break (a long text costs no more per keystroke)
  const m = /(?:^|[\s([{])@(?:"([^"\n]*)|([^\s"]*))$/.exec(text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret));
  if (!m) return null;
  const quoted = m[1] !== undefined, query = quoted ? m[1] : m[2];
  const rest = (quoted ? /^[^"\n]*"?/ : /^\S*/).exec(text.slice(caret))![0];
  return { start: caret - query.length - (quoted ? 2 : 1), end: caret + rest.length, query };
}
/** How a path goes into a message: quoted when it has a space (prepareFiles leaves out paths with a quote). */
export const mentionText = (path: any) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);
/**
 * The text after picking `item` ({path, dir}) for the mention `m` of `text`: { text, caret }. A file goes in with a
 * space after it (none when one follows already: the caret goes past it); a folder goes in with its "/" and the caret stays inside it (before
 * the closing quote of a quoted one), so its own files show next.
 */
export function insertMention(text: any, m: any, item: any) {
  const written = mentionText(item.path), rest = text.slice(m.end);
  const space = item.dir || /^\s/.test(rest) ? "" : " ";
  const caret = m.start + written.length + (item.dir ? (written.endsWith('"') ? -1 : 0) : 1);
  return { text: `${text.slice(0, m.start)}${written}${space}${rest}`, caret };
}
const isBreak = (c: any) => c === 47 || c === 95 || c === 45 || c === 46 || c === 32; // / _ - . space
/**
 * How well a lower-case path (whose name starts at `base`) matches the lower-case query: -1 for no match, else higher
 * is better. The name before the folders, whole words before parts, and a substring before scattered letters. Every
 * match is also a match of each shorter query, which lets typing narrow the last matches instead of the whole list.
 */
export function mentionScore(lower: any, base: any, query: any) {
  const end = lower.charCodeAt(lower.length - 1) === 47 ? lower.length - 1 : lower.length;
  let at = lower.indexOf(query, base);
  if (at !== -1 && at < end) {
    if (at === base) return end - base === query.length ? 1000 : 900;
    return isBreak(lower.charCodeAt(at - 1)) ? 800 : 700;
  }
  at = lower.indexOf(query);
  if (at !== -1) return at === 0 || lower.charCodeAt(at - 1) === 47 ? 600 : isBreak(lower.charCodeAt(at - 1)) ? 550 : 500;
  // scattered letters: forward to the earliest end, then back to the tightest start (fzf's first algorithm)
  let next = 0, stop = 0;
  for (; stop < lower.length && next < query.length; stop++) if (lower.charCodeAt(stop) === query.charCodeAt(next)) next++;
  if (next < query.length) return -1;
  let bonus = 0, start = stop - 1;
  for (next = query.length - 1; start >= 0; start--) {
    if (lower.charCodeAt(start) !== query.charCodeAt(next)) continue;
    if (start === 0 || isBreak(lower.charCodeAt(start - 1))) bonus += 12;
    if (--next < 0) break;
  }
  return Math.max(1, Math.min(399, 250 + bonus + (start >= base ? 100 : 0) - (stop - start - query.length) * 3));
}
/** Where the query shows in a path, for marking: the same places mentionScore found. */
function mentionHits(lower: any, base: any, query: any) {
  const end = lower.charCodeAt(lower.length - 1) === 47 ? lower.length - 1 : lower.length;
  let at = lower.indexOf(query, base);
  if (at === -1 || at >= end) at = lower.indexOf(query);
  if (at !== -1) return Array.from({ length: query.length }, (_, i) => at + i);
  const hits = [];
  let next = 0, stop = 0;
  for (; stop < lower.length && next < query.length; stop++) if (lower.charCodeAt(stop) === query.charCodeAt(next)) next++;
  for (let i = stop - 1, want = query.length - 1; i >= 0 && want >= 0; i--) if (lower.charCodeAt(i) === query.charCodeAt(want)) { hits.unshift(i); want--; }
  return hits;
}
/** Better first: score, then shorter names (app.ts before app.test.ts), then shorter paths, then by path. */
function mentionBetter(list: any, a: any, as: any, b: any, bs: any) {
  if (as !== bs) return as > bs;
  const pa = list.paths[a], pb = list.paths[b];
  const names = pa.length - list.bases[a] - (pb.length - list.bases[b]);
  if (names !== 0) return names < 0;
  return pa.length !== pb.length ? pa.length < pb.length : pa < pb;
}
/**
 * Suggestions for an @ query from a prepareFiles list: [{ path, dir, name, parent, nameHits, parentHits }] (hits:
 * offsets into name / parent to mark). An empty query, or one ending in "/", lists that folder's own entries (folders
 * first, then by name); any other matches the whole list, best first. At most `max`.
 */
export function suggestFiles(list: any, query: any, max = MENTION_SHOWN) {
  if (!list) return [];
  const needle = String(query || "").toLowerCase();
  if (list.memo && list.memo.needle === needle && list.memo.max === max) return list.memo.items;
  let picked;
  const folder = needle === "" || needle.endsWith("/");
  if (folder) {
    picked = [];
    for (let i = 0; i < list.paths.length; i++) {
      const l = list.lower[i];
      if (l.length > needle.length && l.startsWith(needle) && list.bases[i] === needle.length) picked.push(i);
    }
    picked.sort((a, b) => {
      const ad = a < list.dirs, bd = b < list.dirs;
      return ad !== bd ? (ad ? -1 : 1) : list.lower[a] < list.lower[b] ? -1 : list.lower[a] > list.lower[b] ? 1 : 0;
    });
    picked.splice(max);
  } else {
    // each letter typed narrows the last matches
    const from = list.last && needle.startsWith(list.last.needle) ? list.last.matches : null;
    const matches = [], top: any = [], scores: any = [];
    const count = from ? from.length : list.paths.length;
    for (let k = 0; k < count; k++) {
      const i = from ? from[k] : k;
      const v = mentionScore(list.lower[i], list.bases[i], needle);
      if (v < 0) continue;
      matches.push(i);
      if (top.length === max && !mentionBetter(list, i, v, top[max - 1], scores[max - 1])) continue;
      let place = Math.min(top.length, max - 1);
      while (place > 0 && mentionBetter(list, i, v, top[place - 1], scores[place - 1])) place--;
      top.splice(place, 0, i);
      scores.splice(place, 0, v);
      if (top.length > max) { top.pop(); scores.pop(); }
    }
    list.last = { needle, matches };
    picked = top;
  }
  const items = picked.map((i: any) => {
    const path = list.paths[i], dir = i < list.dirs, base = list.bases[i];
    const hits = folder ? [] : mentionHits(list.lower[i], base, needle);
    return { path, dir, name: path.slice(base, dir ? -1 : undefined), parent: path.slice(0, base),
      nameHits: hits.filter((h) => h >= base).map((h) => h - base), parentHits: hits.filter((h) => h < base) };
  });
  list.memo = { needle, max, items };
  return items;
}


// ---- slash commands (Stage 2.5d): "/name [text]" typed into the composer runs a command of the app instead of
// going to the model (adapted from pi-pocket (MIT) web/commands.js COMMANDS / parseCommand / suggestCommands). Only
// these names are taken, so "/usr/bin/foo is broken" or "/etc is odd" is still a message; a command without `args`
// is taken only when nothing follows its name ("/stop the server first" is a message too; /instructions takes none
// either: it opens the editor, so "/instructions are unclear" is a message, not a silent overwrite). Every entry's
// description is t(`cmd.<name>`), the argument hint of one with `args` t(`cmd.<name>.args`). session: it needs an
// open session (the popup leaves it out without one). What each one does is its App.command runner (app.js or an
// app.d fragment; commandRegistry, Stage 3.2b).
export const COMMANDS = [
  { name: "compact", args: true, session: true },
  { name: "reset", args: true, session: true },
  { name: "instructions", session: true },
  { name: "model", args: true, session: true },
  { name: "thinking", args: true, session: true },
  { name: "stop", session: true },
  { name: "changes", session: true },
  { name: "export", session: true },
  { name: "help" },
];
/** Adds a feature's commands next to its own code (Stage 3.0e): in call order, before "help" (always the last one). */
export function registerCommand(...cmds: any[]) {
  const i = COMMANDS.findIndex((c) => c.name === "help");
  COMMANDS.splice(i < 0 ? COMMANDS.length : i, 0, ...cmds);
}
/** The command a composer text runs, { name, arg, command }, or null for a message to the model. */
export function parseCommand(text: any, list = COMMANDS) {
  const m = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const command = list.find((c) => c.name === m[1].toLowerCase());
  const arg = (m[2] || "").trim();
  return command && (command.args || !arg) ? { name: command.name, arg, command } : null;
}
/** What the popup filters by: the name typed after a leading "/" while the whole text is just that, else null. */
export function commandQuery(text: any) {
  const m = /^\/([\w:.-]*)$/.exec(String(text ?? ""));
  return m ? m[1].toLowerCase() : null;
}
/**
 * The commands of `list` matching a commandQuery, best first: [{ ...command, hits }] (hits: offsets into the name to
 * mark). Names that start with the query, then (two letters or more) names that hold it, then names with its letters
 * in order ("/cmp" finds /compact); the registry's order inside each. "" lists them all.
 */
export function suggestCommands(query: any, list = COMMANDS) {
  const q = String(query ?? "").toLowerCase(), found = [];
  for (const c of list) {
    const name = lower(c.name); // (a template's name may have capitals)
    let rank = -1, hits = [];
    if (name.startsWith(q)) { rank = 0; hits = Array.from({ length: q.length }, (_, i) => i); }
    else if (q.length >= 2 && name.includes(q)) { const at = name.indexOf(q); rank = 1; hits = Array.from({ length: q.length }, (_, i) => at + i); }
    else if (q.length >= 2) {
      let at = 0;
      for (let i = 0; i < name.length && at < q.length; i++) if (name[i] === q[at]) { hits.push(i); at++; }
      if (at === q.length) rank = 2;
    }
    if (rank >= 0) found.push({ rank, c: { ...c, hits } });
  }
  return found.sort((a, b) => a.rank - b.rank).map((x) => x.c);
}
/** The text a picked command puts into the composer: "/name", with a space after it when it takes an argument. */
export const commandText = (command: any) => `/${command.name}${command.args ? " " : ""}`;
/**
 * The session's (or, before one exists, the project's) prompt templates and skills (GET /api/sessions/:id/commands,
 * /api/projects/:id/commands rows, Stage 2.5e) as popup entries after the built-in ones: { name ("review",
 * "skill:fix"), kind, description, argumentHint, server: true, args: true, session: false (a first message may be
 * one: sending it creates the session) }. A row with a built-in's name is left out (the built-in runs); so are malformed rows. They are not
 * parseCommand's: their text is sent, and the server expands it.
 */
export function serverCommands(rows: any, builtins = COMMANDS) {
  const taken = new Set(builtins.map((c) => c.name));
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.name !== "string" || !/^(?:skill:)?[\w.-]+$/.test(r.name) || taken.has(r.name) || taken.has(lower(r.name))) continue;
    if (r.kind !== "template" && r.kind !== "skill") continue;
    taken.add(r.name);
    out.push({ name: r.name, kind: r.kind, description: String(r.description ?? ""), argumentHint: typeof r.argumentHint === "string" ? r.argumentHint : "", source: r.source === "global" ? "global" : "project", server: true, args: true, session: false });
  }
  return out;
}

// ---- plan mode (Stage 2.5f): the state's plan {on, at} (absent: off; POST /api/sessions/:id/plan) ---------------------
/** What "/plan <arg>" asks for: "" toggles `on`, on / off (any case) set it; null for anything else. */
export function planToggle(arg: any, on: any) {
  const a = lower(String(arg ?? "").trim());
  return a === "" ? !on : a === "on" ? true : a === "off" ? false : null;
}
registerCommand({ name: "plan", args: true, session: true });

// ---- "done when" goals (Stage 2.5j): the state's goal {command, tries, max, at, checking?} (absent: none) ------------
/**
 * What the goal chip says: {key, params} of its text (goal.chipChecking while a check runs in a working session,
 * goal.chipTries once a check failed, else goal.chip), or null without a goal.
 */
export function goalChip(state: any) {
  const g = state && state.goal;
  if (!g || typeof g.command !== "string" || !g.command) return null;
  const params = { command: g.command, tries: Number(g.tries) || 0, max: Number(g.max) || 5 };
  if (state.busy && typeof g.checking === "number") return { key: "goal.chipChecking", params };
  return { key: params.tries > 0 ? "goal.chipTries" : "goal.chip", params };
}
registerCommand({ name: "until", args: true, session: true });

// ---- scheduled messages (Stage 2.5k): the state's schedules [{id, text, next, every?, zone, createdAt, runs}] ---------
/** The day names of `lang` (0 Sunday … 6 Saturday), short. */
export function dayNames(lang: any) {
  // 2026-10-04 was a Sunday
  try { const f = new Intl.DateTimeFormat(lang, { weekday: "short", timeZone: "UTC" }); return [0, 1, 2, 3, 4, 5, 6].map((d) => f.format(new Date(Date.UTC(2026, 9, 4 + d)))); }
  catch { return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]; }
}
/**
 * How a schedule reads in the list: `next` (when it goes out next, in its time zone and `lang`: weekday, date, time)
 * and, for a repeat, `repeat` {key, params} (sched.every* / sched.daily / sched.weekdays / sched.weekends / sched.days;
 * one with a time window, Stage 4.9n: sched.windowed {repeat, window});
 * once a repeat skipped turns (Stage 4.9m, D257: its last message still waited), `skipped` {count, at} (at: the last
 * skip, formatted as `next`).
 */
export function scheduleWhen(s: any, lang: any): { next: string; repeat?: { key: string; params: Record<string, unknown> }; skipped?: { count: number; at: string } } {
  const o: any = { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const when = (at: any) => {
    try { return new Intl.DateTimeFormat(lang, { ...o, timeZone: s.zone || undefined }).format(new Date(at)); }
    catch { try { return new Intl.DateTimeFormat(lang, o).format(new Date(at)); } catch { const d = new Date(at); return Number.isFinite(d.getTime()) ? d.toISOString() : String(at); } }
  };
  const next = when(s.next);
  const e = s && s.every;
  if (!e || typeof e !== "object") return { next };
  const n = s.skipped;
  if (Number.isSafeInteger(n) && n > 0) return { ...scheduleRepeat(e, lang, next), skipped: { count: n, at: typeof s.skippedAt === "number" && s.skippedAt > 0 ? when(s.skippedAt) : "" } };
  return scheduleRepeat(e, lang, next);
}
/** scheduleWhen's {next, repeat} of a repeat `e`. */
function scheduleRepeat(e: any, lang: any, next: any) {
  if (typeof e.minutes === "number") {
    const m = e.minutes;
    const repeat = m % 1440 === 0 ? { key: "sched.everyDays", params: { count: m / 1440 } } : m % 60 === 0 ? { key: "sched.everyHours", params: { count: m / 60 } } : { key: "sched.everyMinutes", params: { count: m } };
    // (Stage 4.9n, D258) only inside a time window: sched.windowed {repeat, window} (both worded in the UI language now)
    const w = e.window;
    if (!w || typeof w !== "object" || typeof w.from !== "string" || typeof w.to !== "string") return { next, repeat };
    const p = { from: w.from, to: w.to }, wd = Array.isArray(w.days) ? w.days : undefined;
    const win = !wd ? t("sched.window", p) : wd.join() === "1,2,3,4,5" ? t("sched.windowWeekdays", p) : wd.join() === "0,6" ? t("sched.windowWeekends", p)
      : t("sched.windowDays", { ...p, days: wd.map((d: any) => dayNames(lang)[d] || String(d)).join(", ") });
    return { next, repeat: { key: "sched.windowed", params: { repeat: t(repeat.key, repeat.params), window: win } } };
  }
  const at = String(e.at || "");
  const days = Array.isArray(e.days) ? e.days : undefined;
  if (!days) return { next, repeat: { key: "sched.daily", params: { at } } };
  if (days.join() === "1,2,3,4,5") return { next, repeat: { key: "sched.weekdays", params: { at } } };
  if (days.join() === "0,6") return { next, repeat: { key: "sched.weekends", params: { at } } };
  const names = dayNames(lang);
  return { next, repeat: { key: "sched.days", params: { days: days.map((d: any) => names[d] || String(d)).join(", "), at } } };
}
/** How many scheduled messages the state has (the header chip: hidden at 0). */
export function scheduleCount(state: any) {
  return state && Array.isArray(state.schedules) ? state.schedules.length : 0;
}
registerCommand({ name: "schedule", args: true, session: true });

/**
 * Settings > General > Restart server (Stage 2.5g): whether an /api/me answer comes from a new server process (its
 * boot id differs from the one before the restart; the old process may still answer for a moment).
 */
export function restartedServer(beforeBoot: any, me: any) {
  return !!me && me.ok === true && typeof me.boot === "string" && me.boot !== "" && me.boot !== beforeBoot;
}

/** Whether the composer's text is the picked command's name typed out ("/name"): a built-in's in any case, a template's exactly. */
export const commandTyped = (text: any, c: any) => { const v = String(text ?? "").trim(); return c.server ? v === `/${c.name}` : lower(v) === `/${c.name}`; };
/**
 * A message that is a typed template or skill command (the user item's `command`, Stage 2.5e): {label, typed}:
 * label "/name" or "skill:name", typed what was typed (the bubble shows it, the expanded text folded below). null else.
 */
export function commandOfItem(item: any) {
  const c = item && item.command;
  if (!c || typeof c.typed !== "string" || (c.kind !== "template" && c.kind !== "skill")) return null;
  return { kind: c.kind, name: String(c.name || ""), typed: c.typed };
}
/**
 * Models (GET /api/models rows) a "/model <query>" means: the ones whose "provider/id", id or name is the query (any
 * case), else those with every word of it in provider, id or name. The same id from several providers: `provider`'s.
 */
export function matchModels(rows: any, query: any, provider: any) {
  const q = lower(query).trim();
  if (!q) return [];
  const list = rows || [];
  let found = list.filter((m: any) => [`${m.provider}/${m.id}`, m.id, m.name || ""].some((s) => lower(s) === q));
  if (!found.length) { const keep = filterModelRows(list, q); found = list.filter((m: any) => keep.has(modelKey(m.provider, m.id))); }
  if (found.length > 1 && found.every((m: any) => m.id === found[0].id)) {
    const mine = found.find((m: any) => m.provider === provider);
    if (mine) found = [mine];
  }
  return found;
}
/** The thinking level of `levels` a "/thinking <arg>" names: its id or its label in the UI language (any case), else null. */
export function thinkingFor(levels: any, arg: any) {
  const a = lower(arg).trim();
  return (levels || []).find((lv: any) => lower(lv) === a || lower(thinkingLabel(lv)) === a) ?? null;
}
/**
 * The level being typed after "/thinking " (Stage 3.6h): the word so far ("" right after the space), lowercased, or
 * null when the text is anything else (another command, a second word, text after it).
 */
export function thinkingArgQuery(text: any) {
  const m = /^\/thinking[ \t]+(\S*)$/i.exec(String(text ?? ""));
  return m ? m[1].toLowerCase() : null;
}
/** The levels of `levels` that start with `partial` (by id or by the label in the UI language); all of them for "" or no match. */
export function thinkingOptions(levels: any, partial: any) {
  const list = Array.isArray(levels) ? levels.filter((lv) => typeof lv === "string" && lv) : [];
  const q = lower(partial).trim();
  if (!q) return list;
  const hit = list.filter((lv) => lower(lv).startsWith(q) || lower(thinkingLabel(lv)).startsWith(q));
  return hit.length ? hit : list;
}
/**
 * Models whose thinking level can be chosen (reasoning and two levels or more), for "/thinking" on a model without
 * them: the starred ones first (favorites: "provider/id" keys), then the rest in the list's order, at most `limit`.
 */
export function reasoningModels(rows: any, favorites: any, limit = 4) {
  const ok = (Array.isArray(rows) ? rows : []).filter((m) => m && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.length > 1);
  const fav = new Set(Array.isArray(favorites) ? favorites : []);
  const starred = ok.filter((m) => fav.has(`${m.provider}/${m.id}`));
  return [...starred, ...ok.filter((m) => !fav.has(`${m.provider}/${m.id}`))].slice(0, Math.max(0, limit));
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { MENTION_SHOWN, prepareFiles, mentionAt, mentionText, insertMention, mentionScore, suggestFiles });
  Object.assign(api, { COMMANDS, registerCommand, parseCommand, commandQuery, suggestCommands, commandText,
    serverCommands });
  Object.assign(api, { planToggle });
  Object.assign(api, { goalChip });
  Object.assign(api, { scheduleWhen, scheduleCount, dayNames });
  Object.assign(api, { restartedServer });
  Object.assign(api, { commandTyped, commandOfItem, matchModels, thinkingFor, thinkingArgQuery, thinkingOptions,
    reasoningModels });
}
