// (Stage 8.9a, D437) web/lib/core.ts's session list, projects, titles, earlier history and the sidebar's row status.
// core.ts holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts its names on
// PiaynLib (web/lib/index.ts, tests only).
import { t, I18N } from "./core";
import { itemKeys } from "./core-tools";
// ---- session list ----------------------------------------------------------------------------------------------------
/** A session's own title on one line, or "" while it has none (the server's "(untitled)" counts as none). */
export function rawTitle(raw: any) {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim();
  return s === "(untitled)" ? "" : s;
}
/** What the list and the top bar show for a session: its title on one line, or the "new session" text while it has none. */
export function sessionTitle(raw: any) { return rawTitle(raw) || t("session.new"); }
const startOfDay = (d: any) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** Calendar days between ts and now in local time (0 = today, 1 = yesterday; DST-safe via Math.round). */
export function daysAgo(ts: any, now: any) { return Math.round((startOfDay(new Date(now)) - startOfDay(new Date(ts))) / 86400000); }
// Dates and times go through Intl for the active locale (formatters cached by PiaynI18n); for ko the output is the
// pre-i18n one (afternoon clock times, "month day" dates, dotted dates in other years, "N minutes ago").
const fmtDate = (d: any, opts: any) => (I18N() ? I18N().dateTime(d, opts) : d.toISOString());
export const clock = (d: any) => fmtDate(d, { hour: "numeric", minute: "2-digit" });
const relUnit = (n: any, unit: any) => (I18N() ? I18N().relative(-n, unit) : `-${n} ${unit}`);
/**
 * Relative time for the list, in local time: today "just now" / N minutes / N hours ago; yesterday with the clock
 * time; older the date (without the year in this year); no or future-by-more-than-a-minute timestamps fall back sensibly.
 */
export function relTime(ts: any, now = Date.now()) {
  if (!ts) return "";
  const d = new Date(ts), days = daysAgo(ts, now), diff = now - ts;
  if (days <= 0) {
    if (diff < 60000) return t("time.justNow");
    if (diff < 3600000) return relUnit(Math.floor(diff / 60000), "minute");
    return relUnit(Math.floor(diff / 3600000), "hour");
  }
  if (days === 1) return t("time.yesterdayAt", { time: clock(d) });
  if (d.getFullYear() === new Date(now).getFullYear()) return fmtDate(d, { month: "long", day: "numeric" });
  return fmtDate(d, { year: "numeric", month: "numeric", day: "numeric" });
}
/** Full local date and time (the list rows' tooltips). */
export function fullTime(ts: any) { return ts ? fmtDate(new Date(ts), { dateStyle: "medium", timeStyle: "short" }) : ""; }
/** (Stage 5.5x, review F5) A short time of day in the locale's form ("14:32", "2:32 PM"; "stops at …", "next try …"): its timeStyle short, else the UTC clock. */
export function fmtClock(ms: any) {
  const d = new Date(ms);
  try { return I18N() && I18N().dateTime ? I18N().dateTime(d, { timeStyle: "short" }) : d.toISOString().slice(11, 16); } catch { return d.toISOString().slice(11, 16); }
}
/**
 * A transcript message's time (its item's `at`, Stage 2.3c), shown small under the message with fullTime as its
 * tooltip: today the clock time, yesterday "yesterday at" it, then the date and time (with the year when not this
 * year). The today / yesterday forms depend on `now`, so the log re-renders at local midnight (app.js render: the
 * day is part of every item's signature). "" without a time.
 */
export function msgTime(ts: any, now = Date.now()) {
  if (!ts) return "";
  const d = new Date(ts), days = daysAgo(ts, now);
  if (days <= 0) return clock(d);
  if (days === 1) return t("time.yesterdayAt", { time: clock(d) });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return fmtDate(d, { ...(sameYear ? {} : { year: "numeric" }), month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
/** List group heading: today, yesterday, previous 7 days, older. */
export function dayGroup(ts: any, now = Date.now()) {
  const days = ts ? daysAgo(ts, now) : Infinity;
  return t(days <= 0 ? "group.today" : days === 1 ? "group.yesterday" : days < 7 ? "group.week" : "group.older");
}
/**
 * (Stage 3.8h, D151) Words a feature adds to a session for the list's search and the launcher (session tags: its
 * tags): registerSessionWords(fn), fn(session) -> a string (or nothing). sessionWords(session) joins what they give,
 * each after a newline ("" when none); a function that throws adds nothing.
 */
const SESSION_WORDS: any = [];
export const registerSessionWords = (fn: any) => { if (typeof fn === "function") SESSION_WORDS.push(fn); };
export function sessionWords(s: any) {
  let out = "";
  for (const fn of SESSION_WORDS) { try { const w = fn(s); if (typeof w === "string" && w) out += `\n${w}`; } catch {} }
  return out;
}
/**
 * Sessions whose title (plus, with `projectOf`, its project's name and path; and the words features add, sessionWords)
 * contains every whitespace-separated word of the query (case-insensitive); "" keeps all. projectOf(session) returns
 * the session's project row or undefined.
 */
export function filterSessions(sessions: any, query: any, projectOf: any) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return sessions;
  return sessions.filter((s: any) => {
    const p = projectOf ? projectOf(s) : undefined;
    const hay = (sessionTitle(s.title) + (p ? `\n${projectLabel(p)}\n${p.path || ""}\n${p.display || ""}` : "") + sessionWords(s)).toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}


// ---- projects (GET /api/projects rows: {id, name, defaultName, path, display, color, colorAuto, available, reason?,
// lastUsed, createdAt}). There is no default project: every session is created in a project the user added. ---------
/** The server's PROJECT_COLORS (src/projects.ts), in its order; web/styles/tokens.css has a --proj-<name> token for each. */
export const PROJECT_COLORS = ["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"];
/** Last path segment, like node's basename (trailing slashes ignored; "/" gives ""). */
function baseName(p: any) { const s = String(p ?? "").replace(/\/+$/, ""); return s.slice(s.lastIndexOf("/") + 1); }
/**
 * A project's color name: its own (one of PROJECT_COLORS), else the automatic one, which is exactly the server's
 * autoColor: h = h*31 + UTF-16 unit (unsigned 32-bit) over the folder's basename, mod 8.
 */
export function projectColor(project: any) {
  const c = project && project.color;
  if (typeof c === "string" && PROJECT_COLORS.includes(c)) return c;
  const s = baseName(project && project.path);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return PROJECT_COLORS[h % PROJECT_COLORS.length];
}
/** What a project is called: its own name, else the folder name (a stand-in group of no project: project.none). */
export function projectLabel(project: any) {
  if (!project) return "";
  const n = String(project.name ?? "").trim();
  if (n) return n;
  return String(project.defaultName || baseName(project.path) || project.id || t("project.none"));
}
/**
 * Where a project's folder is, as a row shows it (Stage 3.9f): an SSH remote project's (row.host {id, name}, Stage
 * 3.9b3) is "devbox:~/proj" — its host's name before the server's display, never taken for a folder on this machine —
 * else the display ("~/proj") or the path.
 */
export function projectPlace(project: any) {
  if (!project) return "";
  const disp = String(project.display || project.path || "");
  const host = project.host && typeof project.host.name === "string" ? project.host.name : "";
  return !host || disp.startsWith(`${host}:`) ? disp : `${host}:${disp}`;
}
/** The session's project id ("" for a session that belongs to no project). */
export const sessionProject = (s: any) => (s && typeof s.projectId === "string" ? s.projectId : "");
/**
 * The Projects view: one group per project, [{project, sessions, last}], in the order of `projects` (the server's list:
 * the order they were added; Stage 4.7a, D218: a session made, sent to, deleted or archived never moves a project), a
 * group's sessions newest first (by updatedAt). A session whose project is not in the list (removed meanwhile, or a
 * stale list) gets a stand-in group, unavailable, after the listed projects (newest session first).
 */
export function groupByProject(sessions: any, projects: any) {
  const groups = new Map();
  for (const p of Array.isArray(projects) ? projects : []) if (p && p.id) groups.set(p.id, { project: p, sessions: [], last: 0 });
  const listed = groups.size;
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const id = sessionProject(s);
    let g = groups.get(id);
    if (!g) { g = { project: { id, name: "", defaultName: id, path: "", display: "", color: "gray", available: false, reason: "project_removed" }, sessions: [], last: 0 }; groups.set(id, g); }
    g.sessions.push(s);
    g.last = Math.max(g.last, Number(s.updatedAt) || 0);
  }
  for (const g of groups.values()) g.sessions.sort((a: any, b: any) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  const all = [...groups.values()]; // (a Map keeps insertion order: the listed projects, then the stand-ins)
  return [...all.slice(0, listed), ...all.slice(listed).sort((a, b) => b.last - a.last)];
}
/** The active list is capped at 200 rows on the server: a list this long may be missing older sessions. `more`
 * (Stage 5.0b, GET /api/sessions): the server's own word, which wins — its scan cap can stop a list short of 200 rows
 * (many subagent, archived or deleted conversations); without it (an older server) the rows are counted. */
export const SESSION_LIST_MAX = 200;
export const sessionListFull = (list: any, more: any) => (typeof more === "boolean" ? more : Array.isArray(list) && list.length >= SESSION_LIST_MAX);
/**
 * The Projects view's rows: the global list plus every loaded per-project list (?project=<id>, loaded when the global
 * list is full), one row per id, the global list's row winning (it is the fresher one).
 */
export function mergeSessionLists(base: any, extras: any) {
  const byId = new Map();
  for (const s of Array.isArray(base) ? base : []) if (s && s.id && !byId.has(s.id)) byId.set(s.id, s);
  for (const list of Array.isArray(extras) ? extras : []) for (const s of Array.isArray(list) ? list : []) if (s && s.id && !byId.has(s.id)) byId.set(s.id, s);
  return [...byId.values()];
}
/**
 * What an expanded project group with no rows says: "none" (project.noSessions) only when that is known: the global
 * list is not full, or the project's own list has loaded; else "loading", or "failed" when its load failed.
 * entry: { rows: array|null, loading, failed } or undefined (not requested yet).
 */
export function projectEmptyState(full: any, entry: any) {
  if (!full) return "none";
  if (entry && Array.isArray(entry.rows)) return "none";
  if (entry && entry.failed && !entry.loading) return "failed";
  return "loading";
}
/**
 * Where "New session" creates one: the open session's project when it can be used, else the most recently used
 * usable project (its newest session or its lastUsed), else null: no project can take one (none added, or none
 * usable), and the UI asks for a project first.
 */
export function newSessionTarget(currentProjectId: any, projects: any, sessions: any) {
  const list = Array.isArray(projects) ? projects : [];
  const ok = (id: any) => list.some((p) => p.id === id && p.available !== false);
  if (currentProjectId && ok(currentProjectId)) return currentProjectId;
  let best = null, bestAt = -1;
  const seen = new Map();
  for (const s of Array.isArray(sessions) ? sessions : []) { const id = sessionProject(s); seen.set(id, Math.max(seen.get(id) || 0, Number(s.updatedAt) || 0)); }
  for (const p of list) {
    if (p.available === false) continue;
    const at = Math.max(Number(p.lastUsed) || 0, seen.get(p.id) || 0);
    if (at > bestAt) { best = p.id; bestAt = at; }
  }
  return best !== null && ok(best) ? best : null;
}
/**
 * Why no project can take a new session (newSessionTarget gave null): "unreadable" (projects.json cannot be read:
 * adding one fails too), "noneUsable" (projects exist, none available) or "addFirst" (none added yet).
 */
export function projectAskReason(projects: any, unreadable: any) {
  if (unreadable) return "unreadable";
  return Array.isArray(projects) && projects.length ? "noneUsable" : "addFirst";
}
/** Why a project cannot be used, as text ("" when it can). */
export function projectReasonText(project: any) {
  if (!project || project.available !== false) return "";
  const r = typeof project.reason === "string" && /^[a-z_]{1,40}$/.test(project.reason) ? project.reason : "project_missing";
  return I18N() && !I18N().has(`deny.${r}`) ? t("project.missing") : t(`deny.${r}`);
}
/** The sidebar view remembered in localStorage: "recent" or "projects" (Archived is never remembered). */
export const sideViewChoice = (stored: any) => (stored === "projects" ? stored : "recent"); // (Stage 10.0a: a stored "priority", the view gone, is Recent)


/**
 * Whether a session named by the URL #id can be opened. The list only holds the most recent 200 sessions, so an id
 * missing from it is asked about directly (GET /api/sessions/<id>/state): "ok" (200; its state is returned, e.g. for
 * a title), "missing" (404: deleted, another home, typo: the only case in which the #id is dropped),
 * "login" (401: not signed in; the caller shows the login form and keeps the #id), or "error" (anything else, network failure included: keep the id, show an error).
 */
export async function checkSession(id: any, list: any, fetchFn: any) {
  if (list.some((s: any) => s.id === id)) return { status: "ok" };
  let r;
  try { r = await fetchFn(`/api/sessions/${id}/state`); } catch (e: any) { return { status: "error", error: (e && e.message) || "network error" }; }
  if (r.status === 404) return { status: "missing" };
  if (r.status === 401) return { status: "login" };
  if (!r.ok) return { status: "error", error: `HTTP ${r.status}` };
  const state = await r.json().catch(() => null);
  return { status: "ok", state };
}
/**
 * Opening the session a changed #hash names: refresh the list, then check the id. Both steps await the network, and
 * the hash may change again meanwhile (fast back/forward, edited URL): if it no longer names `h` after either step the
 * result is "stale" and the caller does nothing, so an earlier, slower change can never open its session over a
 * later one. Otherwise the check's result: "ok" | "missing" | "login".
 */
export async function resolveHash(h: any, refresh: any, check: any, hashNow: any) {
  await refresh();
  if (hashNow() !== h) return "stale";
  const r = await check(h);
  if (hashNow() !== h) return "stale";
  return r;
}
/** Own title of a session known only from its state (outside the list): its first user message, like the server's; "" if none. */
export function rawTitleFromState(state: any) {
  const first = state && Array.isArray(state.items) ? state.items.find((it: any) => it.type === "user" && !it.queued) : undefined;
  // an attachment-only message: its file names (as the server titles it)
  const s = first ? String(first.text || (Array.isArray(first.attachments) ? first.attachments.map((a: any) => a && a.display).filter(Boolean).join(", ") : "")) : "";
  return rawTitle(s.slice(0, 80));
}

/**
 * The header title of the open session, from whatever is known: its list entry (the server's title), else a title
 * kept for a session outside the lists (a rename, the model's title: Stage 2.5r; or its first message, found when it
 * was opened), else its state (first user message, e.g. right after the first send, before the list is refreshed).
 */
export function headerTitle(entry: any, state: any, extra: any) {
  return (entry && rawTitle(entry.title)) || rawTitle(extra) || rawTitleFromState(state) || t("session.new");
}


// ---- session actions (rename / archive) ---------------------------------------------------------------------------
/** Longest session title, the server's TITLE_MAX (src/agent.ts). */
export const TITLE_MAX = 80;
/**
 * The server's title rule (normalizeTitle in src/agent.ts): whitespace runs become one space, trimmed; "" when nothing
 * is left or it is longer than TITLE_MAX (the server would answer 400, so the UI does not send it). One linear regex.
 */
export function normalizeTitle(raw: any) {
  const t = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  return t.length > TITLE_MAX ? "" : t;
}
/**
 * `event: title` {id, title} (Stage 2.5r: the model wrote a session's title): sets that session's title in the rows of
 * `lists` (the active and the archived list). Whether a row changed (then the list is drawn again).
 */
export function applyTitle(lists: any, ev: any) {
  if (!ev || typeof ev.id !== "string" || typeof ev.title !== "string" || !ev.title) return false;
  let changed = false;
  for (const list of lists || []) for (const r of Array.isArray(list) ? list : []) if (r && r.id === ev.id && r.title !== ev.title) { r.title = ev.title; changed = true; }
  return changed;
}
/** Whether a list entry is an archived session (GET /api/sessions?archived=1 rows carry archived: true). */
export function isArchived(entry: any) { return !!(entry && entry.archived); }


// ---- earlier history (Stage 2.3d; adapted from pi-pocket (MIT) transcript.js History) ---------------------------
// The state holds the newest 400 items of the view, which starts at the last compaction or reset. "Load earlier
// messages" pages through the rest (GET /api/sessions/:id/history?before=<entryId>) into a list of its own above the
// live one.
/** The oldest stored entry the items show (their smallest entryId; live and queued items have none), or undefined. */
export function oldestEntryId(items: any) {
  let min;
  for (const it of items || []) if (!it.queued && typeof it.entryId === "number" && Number.isFinite(it.entryId) && (min === undefined || it.entryId < min)) min = it.entryId;
  return min;
}
/**
 * The loaded earlier items to show above the live ones: without those whose entry the live items already show (after
 * a compaction the view keeps some older entries), keyed "h:<key>" so they never take a live item's node.
 */
export function earlierView(hist: any, live: any) {
  const ids = new Set();
  for (const it of live || []) if (typeof it.entryId === "number") ids.add(it.entryId);
  const items = (hist || []).filter((it: any) => typeof it.entryId !== "number" || !ids.has(it.entryId));
  return { items, keys: itemKeys(items).map((k: any) => `h:${k}`) };
}
/**
 * When the live window moved on (its oldest entry liveMin is newer than `anchor`, the live start the loaded items
 * end at), the items it dropped come back from GET /history?before=<liveMin> (`page`): those of entries from the
 * anchor on are appended. null when the page did not reach back to the anchor (a gap would remain): start over.
 */
export function mergeEarlier(hist: any, anchor: any, liveMin: any, page: any) {
  const got = (page && page.items) || [];
  const reached = !page.hasMore || got.some((it: any) => typeof it.entryId === "number" && it.entryId <= anchor);
  if (!reached) return null;
  return { items: [...hist, ...got.filter((it: any) => typeof it.entryId === "number" && it.entryId >= anchor)], anchor: liveMin };
}
/** Whether the log is scrolled to (near) its end: auto-scroll stays on, the jump-to-latest button hides. */
export const atBottom = (scrollHeight: any, scrollTop: any, clientHeight: any, slack = 80) => scrollHeight - scrollTop - clientHeight < slack;


// ---- Sidebar row status, tab title and favicon (Stage 2.5c; the seen marks are adapted from pi-pocket (MIT) web/seen.js)
// The server's list rows carry busy (while a session works) and endedAt (when its last run ended, the server's clock,
// kept by the running process only); `sessions` SSE events patch them. A session is unread when its run ended after
// this browser last looked at it: piayn.seen.<id> holds the endedAt it saw, piayn.seenSince the server's clock when
// this browser first asked (runs that ended before count as seen). Every mark is a server time, so no clock offset is
// needed. Storage may refuse (private mode, quota): every access is guarded, and without it nothing is ever unread.
const SEEN_PREFIX = "piayn.seen.", SEEN_SINCE = "piayn.seenSince";
/** The seen marks: { id: endedAt }. */
export function readSeen(storage: any) {
  const seen: Record<string, any> = {};
  try {
    if (!storage || typeof storage.key !== "function") return seen;
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      const at = typeof k === "string" && k.startsWith(SEEN_PREFIX) ? Number(storage.getItem(k)) : 0;
      if (at > 0) seen[k.slice(SEEN_PREFIX.length)] = at;
    }
  } catch {}
  return seen;
}
/** Since when runs count (the server's clock): the stored value, else `now` stored as it (once per browser); null when
 * neither is known (storage refused and no `now`): then nothing is unread. */
export function seenSince(storage: any, now: any) {
  try {
    const v = Number(storage && storage.getItem(SEEN_SINCE));
    if (v > 0) return v;
    if (typeof now === "number" && now > 0) { storage.setItem(SEEN_SINCE, String(now)); return now; }
  } catch {}
  return typeof now === "number" && now > 0 ? now : null;
}
/** Mark a session's finished run seen (`at`: its endedAt): kept in `seen` and stored. Only a later mark counts (another
 * tab may have stored one already). Returns whether the mark moved. */
export function markSeen(storage: any, seen: any, id: any, at: any) {
  if (!id || typeof at !== "number" || !(at > 0)) return false;
  let stored = 0;
  try { stored = Number(storage && storage.getItem(SEEN_PREFIX + id)) || 0; } catch {}
  const next = Math.max(stored, at);
  const moved = next > (seen[id] || 0);
  seen[id] = next;
  if (next > stored) { try { storage.setItem(SEEN_PREFIX + id, String(next)); } catch {} }
  return moved;
}
// Marked unread by hand (Stage 4.1f, D194: the session menu's Mark unread): piayn.unread.<id> = "1" in this browser,
// until the session is opened again or marked read. Unread whatever its runs say (a session with no ended run too).
const UNREAD_PREFIX = "piayn.unread.";
/** The sessions marked unread by hand: a Set of ids. */
export function readUnread(storage: any) {
  const out = new Set();
  try {
    if (!storage || typeof storage.key !== "function") return out;
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === "string" && k.startsWith(UNREAD_PREFIX) && k.length > UNREAD_PREFIX.length) out.add(k.slice(UNREAD_PREFIX.length));
    }
  } catch {}
  return out;
}
/** Mark session `id` unread (`on`) or not, in `marked` and stored. Returns whether it changed. */
export function markUnread(storage: any, marked: any, id: any, on: any) {
  if (!id) return false;
  const key = String(id), had = marked.has(key);
  if (on) marked.add(key); else marked.delete(key);
  try { if (on) storage.setItem(UNREAD_PREFIX + key, "1"); else storage.removeItem(UNREAD_PREFIX + key); } catch {}
  return had !== !!on;
}
/** Remove the marks of sessions not in `keepIds` (deleted ones; the unread marks too); returns how many went. */
export function pruneSeen(storage: any, keepIds: any) {
  try {
    if (!storage || typeof storage.key !== "function") return 0;
    const keep = new Set([...(keepIds || [])].filter(Boolean).map(String));
    const stale = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      const p = typeof k !== "string" ? "" : k.startsWith(SEEN_PREFIX) ? SEEN_PREFIX : k.startsWith(UNREAD_PREFIX) ? UNREAD_PREFIX : "";
      if (p && !keep.has(k.slice(p.length))) stale.push(k);
    }
    for (const k of stale) storage.removeItem(k);
    return stale.length;
  } catch { return 0; }
}
/** A row's status: "asking" while its run waits for the person's answer on an Ask card (Stage 4.1d), "busy" while it
 * works ("limited" while its run waits for a provider's limit, Stage 3.9u), "unread" for a run that ended since it was
 * last seen or one marked unread by hand (`marked`, a Set of ids), else "". Seen: this browser's mark or (Stage 10.9j,
 * D546) row.seenAt, the run end another device of the person looked at (src/activity.ts setSeen). */
export function rowStatus(row: any, seen: any, since: any, marked: any) {
  if (!row) return "";
  if (row.asking) return "asking";
  if (row.busy) return row.limited ? "limited" : "busy";
  if (marked && marked.has(String(row.id))) return "unread";
  const at = row.endedAt;
  return since !== null && since !== undefined && typeof at === "number" && at > Math.max(since, (seen && seen[row.id]) || 0, row.seenAt || 0) ? "unread" : "";
}
/** A row's status mark (Stage 4.3b, D204; after pi-pocket (MIT) 71416647): rowStatus, but "linked" over "unread" and
 * "" while its linked sessions (subagents, team members), at any depth, work (row.linkedBusy, src/features/priority.ts):
 * it waits for their reports. The menu's read / unread stays rowStatus's (it is about the session's own answer); the
 * counts (activityCounts) take linkedBusy as working since Stage 4.6e (D216). */
export function rowMark(row: any, seen: any, since: any, marked: any) {
  const st = rowStatus(row, seen, since, marked);
  return (st === "" || st === "unread") && row && row.linkedBusy ? "linked" : st;
}
/**
 * Apply a `sessions` event ({busy: [ids], ended: {id: endedAt}, limited?: [ids], asking?: [ids]}) to list rows (the same session may sit in more than one
 * list): busy set or dropped, endedAt raised. Returns { changed, unknown }: whether a row changed, and the working
 * ids no row holds (a session started elsewhere: the list is fetched again).
 */
export function applyActivity(rows: any, ev: any) {
  const busy = new Set(ev && Array.isArray(ev.busy) ? ev.busy.map(String) : []);
  const ended = (ev && ev.ended && typeof ev.ended === "object") ? ev.ended : {};
  const limited = new Set(ev && Array.isArray(ev.limited) ? ev.limited.map(String) : []); // (Stage 3.9u; absent: none)
  const asking = new Set(ev && Array.isArray(ev.asking) ? ev.asking.map(String) : []); // (Stage 4.1d; absent: none)
  const linked = new Set(ev && Array.isArray(ev.linkedBusy) ? ev.linkedBusy.map(String) : []); // (Stage 4.3b; absent: none)
  // (Stage 4.1e) failed runs {id: why} and failed subagents {id: [names]}: every event names them all (absent: none)
  const failed = ev && ev.failed && typeof ev.failed === "object" ? ev.failed : {};
  const failedAgents = ev && ev.failedAgents && typeof ev.failedAgents === "object" ? ev.failedAgents : {};
  // (Stage 10.0e, D468) when each working session began (every event, all of them) and changed lines {id: [added,
  // removed]} (only the ones that changed)
  const started = ev && ev.started && typeof ev.started === "object" ? ev.started : {};
  const diff = ev && ev.diff && typeof ev.diff === "object" ? ev.diff : {};
  const seenIds = new Set();
  let changed = false;
  // a field set (undefined: dropped) when it changed (Stage 10.0e: one helper for every field)
  const put = (r: any, k: string, v: any) => {
    if (JSON.stringify(v) === JSON.stringify(r[k])) return;
    if (v === undefined) delete r[k]; else r[k] = v;
    changed = true;
  };
  const on = (s: Set<unknown>, id: string) => (s.has(id) || undefined);
  for (const r of rows || []) {
    if (!r || !r.id) continue;
    const id = r.id, d = diff[id], kids = Array.isArray(failedAgents[id]) ? failedAgents[id].filter((n: any) => typeof n === "string") : [];
    seenIds.add(id);
    put(r, "busy", on(busy, id));
    put(r, "startedAt", busy.has(id) && typeof started[id] === "number" ? started[id] : undefined);
    if (Array.isArray(d)) put(r, "diff", d.length === 2 && d.every((x: any) => Number.isSafeInteger(x) && x >= 0) && d[0] + d[1] > 0 ? d : undefined);
    put(r, "limited", on(limited, id));
    put(r, "asking", on(asking, id));
    put(r, "linkedBusy", on(linked, id));
    put(r, "failed", typeof failed[id] === "string" ? failed[id] : undefined);
    put(r, "failedAgents", kids.length ? kids : undefined);
    const at = ended[id], sa = ev?.seen?.[id];
    if (typeof at === "number" && !(r.endedAt >= at)) { r.endedAt = at; changed = true; }
    if (typeof sa === "number" && !(r.seenAt >= sa)) { r.seenAt = sa; changed = true; } // (Stage 10.9j: another device's look, only raised)
  }
  return { changed, unknown: [...busy].filter((id) => !seenIds.has(id)) };
}
/**
 * How many listed sessions work, how many are unread and (Stage 4.1d) how many wait for an answer (each session once in
 * each count). (Stage 4.6e, D216) A session whose linked sessions work (row.linkedBusy) works too, as its row's mark
 * (rowMark "linked") and the Priority view's Working say; an unread answer of it stays unread as well, as the Priority
 * view's Ready to read says: such a session is in both counts (the title's "(N)" and its "●"; the favicon's unread dot
 * wins as before). One that asks is asking only, as its mark and Needs you.
 */
export function activityCounts(rows: any, seen: any, since: any, marked: any) {
  const by = new Map();
  for (const r of rows || []) if (r && r.id && !by.has(r.id)) by.set(r.id, r);
  let working = 0, unread = 0, asking = 0;
  for (const r of by.values()) {
    const s = rowStatus(r, seen, since, marked);
    if (s === "asking") { asking++; continue; }
    if (s === "busy" || s === "limited" || r.linkedBusy) working++;
    if (s === "unread") unread++;
  }
  return { working, unread, asking };
}
/** The tab's title: "? " while Pi waits for an answer (Stage 4.1d), "(N) " for unread sessions, "● " while any works
 * (or, Stage 4.6e, its linked sessions do), then the open session's title (else piayn). */
export function tabTitle(title: any, counts: any) {
  const c = counts || {};
  return `${c.asking > 0 ? "? " : ""}${c.unread > 0 ? `(${c.unread}) ` : ""}${c.working > 0 ? "● " : ""}${title || "piayn"}`;
}
/** The favicon: a dot for an unread answer or a question waiting (before working), another while a session works. */
export function faviconFor(counts: any) {
  const c = counts || {};
  return c.unread > 0 || c.asking > 0 ? "/favicon-unread.svg" : c.working > 0 ? "/favicon-busy.svg" : "/favicon.svg";
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { rawTitle, sessionTitle, relTime, fullTime, fmtClock, msgTime, dayGroup, filterSessions,
    registerSessionWords, sessionWords });
  Object.assign(api, { PROJECT_COLORS, projectColor, projectLabel, projectPlace, sessionProject, groupByProject,
    SESSION_LIST_MAX, sessionListFull, mergeSessionLists, projectEmptyState, newSessionTarget, projectAskReason,
    projectReasonText, sideViewChoice });
  Object.assign(api, { checkSession, resolveHash, rawTitleFromState, headerTitle });
  Object.assign(api, { TITLE_MAX, normalizeTitle, applyTitle, isArchived });
  Object.assign(api, { oldestEntryId, earlierView, mergeEarlier, atBottom });
  Object.assign(api, { readSeen, seenSince, markSeen, readUnread, markUnread, pruneSeen, rowStatus, rowMark,
    applyActivity, activityCounts, tabTitle, faviconFor });
}
