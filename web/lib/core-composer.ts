// (Stage 8.9a, D437) web/lib/core.ts's composer helpers: @ mentions, slash commands (COMMANDS), plan, goal and
// schedule, drafts, sent history and long pastes. core.ts holds the lib's window, the export object and the i18n lookup
// (t); each core-*.ts's install puts its names on PiaynLib (web/lib/index.ts, tests only).
import { t } from "./core";
import { STORED_NAME } from "./core-errors";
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


// ---- composer drafts and sent-message history (Stage 2.4e). Storage is passed in (the page gives localStorage) and
// every access is in try/catch: a private window, blocked site data or a full quota only loses the stored copy.
export const DRAFT_MAX = 50000; // characters kept per stored draft (the composer itself keeps all of it in memory)
export const SENT_KEY = "piayn.sent", SENT_MAX = 50, SENT_TEXT_MAX = 4000;
/** The localStorage key of a session's unsent composer text; no session (the new-session composer): "new". */
export function draftKey(sid: any) { return `piayn.draft.${sid ? String(sid) : "new"}`; }
export function readDraft(storage: any, sid: any) {
  try { const v = storage ? storage.getItem(draftKey(sid)) : null; return typeof v === "string" ? v : ""; } catch { return ""; }
}
/** Store (a blank text removes the key; a long one is cut at DRAFT_MAX). false: storage refused it. */
export function writeDraft(storage: any, sid: any, text: any) {
  try {
    if (!storage) return false;
    const v = String(text ?? "");
    if (!v.trim()) storage.removeItem(draftKey(sid)); else storage.setItem(draftKey(sid), v.slice(0, DRAFT_MAX));
    return true;
  } catch { return false; }
}
/**
 * Remove stored drafts (and their pastes, Stage 2.5n, kept uploads, Stage 4.6b, Ask cards' kept answers, Stage 4.9p, lib.d askStoreKey, waiting quotes, Stage 5.0t, lib.d quotesKey, and the Files tile's open folders, Stage 5.0w, piayn.files.open.<id>) of sessions not in `keepIds` (deleted elsewhere: another tab,
 * browser or the CLI, while this page was closed), so piayn.draft.* / piayn.pastes.* / piayn.attached.* keys do not pile up toward the
 * quota. The caller passes complete lists only (neither list at the server's cap). The "new" ones always stay. Returns how many were removed.
 */
export function pruneDrafts(storage: any, keepIds: any) {
  try {
    if (!storage || typeof storage.key !== "function") return 0;
    const ids = [...(keepIds || [])].filter(Boolean);
    const keep = new Set([...ids.map((id) => draftKey(id)), ...ids.map((id) => pastesKey(id)), ...ids.map((id) => attachedKey(id)), ...ids.map((id) => `piayn.ask.${id}`), ...ids.map((id) => `piayn.quotes.${id}`), ...ids.map((id) => `piayn.files.open.${id}`)]);
    keep.add(draftKey(null)); keep.add(pastesKey(null));
    const stale = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === "string" && (k.startsWith("piayn.draft.") || k.startsWith("piayn.pastes.") || k.startsWith("piayn.attached.") || k.startsWith("piayn.ask.") || k.startsWith("piayn.quotes.") || k.startsWith("piayn.files.open.")) && !keep.has(k)) stale.push(k);
    }
    for (const k of stale) storage.removeItem(k);
    return stale.length;
  } catch { return 0; }
}
/** What this browser sent (any session), oldest first: the fallback after the open session's own messages. */
export function readSent(storage: any) {
  try {
    const list = JSON.parse((storage && storage.getItem(SENT_KEY)) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.trim()) : [];
  } catch { return []; }
}
/** Remember a sent text as the newest (an identical one moves up); blank or longer than SENT_TEXT_MAX: not kept. */
export function rememberSent(storage: any, text: any) {
  const v = String(text ?? "");
  if (!v.trim() || v.length > SENT_TEXT_MAX) return;
  const list = readSent(storage).filter((x) => x !== v);
  list.push(v);
  try { storage.setItem(SENT_KEY, JSON.stringify(list.slice(-SENT_MAX))); } catch { /* the ring stays as it was */ }
}
/** ↑'s list, newest first: the session's own messages (oldest first in), then the ring's others; blanks and repeats out. */
export function historyList(sessionTexts: any, sent: any) {
  const out = [], seen = new Set();
  for (const src of [sessionTexts || [], sent || []]) {
    for (let i = src.length - 1; i >= 0; i--) {
      const v = src[i];
      if (typeof v !== "string" || !v.trim() || seen.has(v)) continue;
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}
/**
 * One ↑/↓ press through `list` (newest first; adapted from pi-pocket (MIT) composer.js browseHistory). state: null
 * (not browsing) or { index, draft }. ↑ starts in an empty box or with the caret at 0 (as pi-pocket: in a long line that
 * wraps, ↑ first moves the caret up the visual rows, which a "\n" check cannot see), then goes further back from the
 * first line; ↓ on the last line comes forward and finally back to the draft. Returns
 * { state, text } (put text in the box) or null (the key is the caret's own).
 */
export function browseHistory(state: any, key: any, value: any, caret: any, list: any) {
  const v = String(value ?? ""), at = Math.max(0, Math.min(v.length, caret | 0)), n = (list || []).length;
  if (key === "ArrowUp") {
    if (state ? v.slice(0, at).includes("\n") : v && at > 0) return null;
    const index = state ? state.index + 1 : 0;
    if (index >= n) return null;
    return { state: { index, draft: state ? state.draft : v }, text: list[index] };
  }
  if (key !== "ArrowDown" || !state || v.slice(at).includes("\n")) return null;
  const index = state.index - 1;
  return index < 0 ? { state: null, text: state.draft } : { state: { index, draft: state.draft }, text: list[index] };
}
/**
 * Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): a session's finished uploads, kept with its stored draft so a
 * reload keeps them (piayn.attached.<sid>; a session only: a file needs one). References only, never bytes:
 * [{name, display, size, image}], at most ATTACHED_MAX (the composer's MAX_ATTACH).
 */
export const ATTACHED_MAX = 10;
export function attachedKey(sid: any) { return `piayn.attached.${String(sid)}`; }
/** One kept reference as it may be stored: a stored upload name, a display (200 characters at most; else the name), a size. */
function attachedRef(a: any) {
  if (!a || typeof a !== "object" || typeof a.name !== "string" || !STORED_NAME.test(a.name)) return undefined;
  const display = typeof a.display === "string" && a.display && a.display.length <= 200 ? a.display : a.name;
  const size = Number(a.size);
  return { name: a.name, display, size: Number.isFinite(size) && size >= 0 ? size : 0, image: a.image === true };
}
/** A session's kept references, each checked (attachedRef; a name once); garbage, a missing key or no session: none. */
export function readAttached(storage: any, sid: any) {
  try {
    if (!storage || !sid) return [];
    const v = JSON.parse(storage.getItem(attachedKey(sid)) || "[]");
    const out = [], seen = new Set();
    for (const x of Array.isArray(v) ? v : []) {
      const r = attachedRef(x);
      if (!r || seen.has(r.name)) continue;
      seen.add(r.name);
      out.push(r);
      if (out.length >= ATTACHED_MAX) break;
    }
    return out;
  } catch { return []; }
}
/** Store a session's finished uploads (anything holding name / display / size / image; none removes the key). false: storage refused it. */
export function writeAttached(storage: any, sid: any, list: any) {
  try {
    if (!storage || !sid) return false;
    const refs = [], seen = new Set();
    for (const x of Array.isArray(list) ? list : []) {
      const r = attachedRef(x);
      if (r && !seen.has(r.name) && refs.length < ATTACHED_MAX) { seen.add(r.name); refs.push(r); }
    }
    if (!refs.length) storage.removeItem(attachedKey(sid)); else storage.setItem(attachedKey(sid), JSON.stringify(refs));
    return true;
  } catch { return false; }
}
/**
 * Of a reload's kept references, the ones to put back: not sent or queued already (a message the session's state
 * shows with that file of its own folder: a reload while it was on its way) and still stored on the server
 * (`present`: GET /uploads?names= {files: [{name, size}]}, its size taken).
 */
export function attachedBack(kept: any, items: any, present: any, sid: any) {
  const sent = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || it.type !== "user" || !Array.isArray(it.attachments)) continue;
    for (const a of it.attachments) if (a && typeof a.name === "string" && (a.owner === undefined || String(a.owner) === String(sid))) sent.add(a.name);
  }
  const there = new Map((Array.isArray(present) ? present : []).filter((f) => f && typeof f.name === "string").map((f) => [f.name, f]));
  return (Array.isArray(kept) ? kept : []).filter((a) => a && !sent.has(a.name) && there.has(a.name))
    .map((a) => ({ ...a, size: Number(there.get(a.name).size) >= 0 ? Number(there.get(a.name).size) : a.size }));
}


// ---- long pastes and long messages (Stage 2.5n; adapted from pi-pocket (MIT) composer.js expandPastes and
// transcript.js Collapsible). A paste over PASTE_LINES lines or PASTE_CHARS characters goes into the composer as a
// "[Pasted #n: 300 lines]" token; the text itself is kept per session (memory + piayn.pastes.<sid|new>) and put back
// in the token's place when the message is sent. The token is ASCII English in every UI language, so it still
// matches after a language switch (and a typed "[Pasted #n]" of a known n expands too, as in pi-pocket).
export const PASTE_LINES = 20, PASTE_CHARS = 1000;
const PASTED = /\[Pasted #(\d+)(?::[^\]\n]*)?\]/g;
/** Long enough to go in as a placeholder (a trailing newline is not a line of its own). */
export function isLongPaste(value: any) {
  const v = String(value ?? "");
  return v.length > PASTE_CHARS || v.replace(/\n$/, "").split("\n").length > PASTE_LINES;
}
/** The composer token for paste `n`: its line count, or its length when it is one long line. */
export function pasteLabel(n: any, value: any) {
  const v = String(value ?? ""), lines = v.replace(/\n$/, "").split("\n").length;
  return `[Pasted #${n}: ${lines > 1 ? `${lines} lines` : `${v.length} chars`}]`;
}
/** The next free paste number of a session's pastes ({n: text}). */
export function nextPasteId(pastes: any) {
  return Math.max(0, ...Object.keys(pastes || {}).map(Number).filter((n) => Number.isInteger(n))) + 1;
}
/** The message with each known token replaced by its paste; an unknown number stays as typed. */
export function expandPastes(text: any, pastes: any) {
  const have = pastes || {};
  return String(text ?? "").replace(PASTED, (whole, n) => (Object.hasOwn(have, n) && typeof have[n] === "string" ? have[n] : whole));
}
/** The pastes whose token is still in `text` (a deleted token drops its paste). Same object when nothing went. */
export function keptPastes(pastes: any, text: any) {
  const have = pastes || {}, keys = Object.keys(have);
  if (!keys.length) return have;
  const used = new Set([...String(text ?? "").matchAll(PASTED)].map((m) => m[1]));
  if (keys.every((k) => used.has(k))) return have;
  const out: Record<string, any> = {};
  for (const k of keys) if (used.has(k)) out[k] = have[k];
  return out;
}
/** Some token in `text` stands for a known paste (the composer's hint line). */
export function hasPastes(text: any, pastes: any) {
  const have = pastes || {};
  if (!Object.keys(have).length) return false;
  for (const m of String(text ?? "").matchAll(PASTED)) if (Object.hasOwn(have, m[1])) return true;
  return false;
}
/** The localStorage key of a session's pastes; no session: "new" (as draftKey). */
export function pastesKey(sid: any) { return `piayn.pastes.${sid ? String(sid) : "new"}`; }
export function readPastes(storage: any, sid: any) {
  try {
    const v = JSON.parse((storage && storage.getItem(pastesKey(sid))) || "{}");
    const out: Record<string, any> = {};
    if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, s] of Object.entries(v)) if (/^\d+$/.test(k) && typeof s === "string") out[k] = s;
    return out;
  } catch { return {}; }
}
/** Store a session's pastes (none removes the key). false: storage refused it (the composer still has them in memory). */
export function writePastes(storage: any, sid: any, pastes: any) {
  try {
    if (!storage) return false;
    if (!Object.keys(pastes || {}).length) storage.removeItem(pastesKey(sid)); else storage.setItem(pastesKey(sid), JSON.stringify(pastes));
    return true;
  } catch { return false; }
}
/** A user message this long shows folded, with "Show more" (pi-pocket folds at 600 characters). */
export const FOLD_CHARS = 600, FOLD_LINES = 15;
export function longMessage(text: any) {
  const v = String(text ?? "");
  return v.length > FOLD_CHARS || v.split("\n").length > FOLD_LINES;
}


/**
 * The header's branch pill (Stage 2.5b): the session's git head as the server read it (state.branch, state.detached),
 * else, while the head is not known yet (no state, or one with branchPending: the server's read was still under way),
 * the branch its worktree was made on (`worktree`, its list row or /state). A state without branchPending and without
 * branch means no head (not in git, or a worktree that lost its .git): no pill, not the stale worktree branch. Returns
 * { text, title, detached } or null. A worktree session keeps the worktree wording.
 */
export function branchPill(state: any, worktree: any) {
  const own = worktree && typeof worktree.branch === "string" && worktree.branch ? worktree.branch : "";
  const live = state && typeof state.branch === "string" && state.branch ? state.branch : "";
  const text = state && !state.branchPending ? live : live || own;
  if (!text) return null;
  const detached = !!(live && state.detached);
  const title = detached ? t("worktree.detachedTitle", { sha: text }) : own ? t("worktree.pillTitle", { branch: text }) : t("worktree.branchTitle", { branch: text });
  return { text, title, detached };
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
  Object.assign(api, { DRAFT_MAX, SENT_MAX, SENT_TEXT_MAX, draftKey, readDraft, writeDraft, pruneDrafts, readSent,
    rememberSent, historyList, browseHistory, ATTACHED_MAX, attachedKey, readAttached, writeAttached, attachedBack });
  Object.assign(api, { PASTE_LINES, PASTE_CHARS, isLongPaste, pasteLabel, nextPasteId, expandPastes, keptPastes,
    hasPastes, pastesKey, readPastes, writePastes, FOLD_CHARS, FOLD_LINES, longMessage });
  Object.assign(api, { branchPill });
}
