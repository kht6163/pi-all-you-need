// (Stage 8.8w2, D432) What the first screen takes of running.ts (the names the page's eager modules read), apart, so the
// bundle's main chunk does not hold the rest of running.ts (a chunk takes a module whole); running.ts imports these back and
// exports them as before.
import { progressRunning } from "./progress";
import { subagentProgress } from "./subagents";
import { runningWorkflows } from "./workflows-first";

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
export function runningRepeat(e: any) {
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
const workflowsField = (w: any) => { const v = runningWorkflows ? runningWorkflows(w) : []; return v.length ? { workflows: v } : {}; };
/** (Stage 5.2d, D274) a session's plan progress, its checklist (lib.d/progress.js progressRunning), only when it has one. */
const checklistField = (p: any) => { const v = progressRunning(p); return v ? { checklist: v } : {}; };
/** (Stage 5.2c) A row's `agents` ({working, queued, done, failed, stopped} counts) in the groups' order: [{status, count}]. */
function runningAgents(a: any) {
  if (!a || typeof a !== "object") return [];
  return ["working", "queued", "done", "failed", "stopped"].filter((k) => count(a[k]) > 0).map((k) => ({ status: k, count: count(a[k]) }));
}
export function runningView(data: any) {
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
    const progress = s.busy === true && subagentProgress ? subagentProgress(s.progress) : null;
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

// ---- a time zone's wall clock (src/when.ts wallClock / zonedMoment, as the server computes a repeat's next time) ----
const formats = new Map();
/** One Intl.DateTimeFormat per locale and options (making one costs far more than using it). */
export function fmt(locale: any, o: any) {
  const k = `${locale || ""}|${JSON.stringify(o)}`;
  let f = formats.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat(locale || undefined, o);
    if (formats.size > 200) formats.clear();
    formats.set(k, f);
  }
  return f;
}
/** A time zone's short name at a moment ("UTC", "EST", "GMT+1"), "" when it is this browser's own (`here`); the zone itself when Intl has none. */
export function runningZoneName(zone: any, at: any, here: any) {
  if (!zone || zone === here) return "";
  try { return (fmt("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(at)).find((p: any) => p.type === "timeZoneName") || {}).value || zone; }
  catch { return zone; }
}
/** The board kept for the next opening: replaced only by the answer to a newer request (`seq`), never by a late one. */
export function runningTake(memo: any, seq: any, value: any) {
  return !memo || seq > memo.seq ? { seq, value } : memo;
}

/** (Stage 8.8w2) index.ts's install (running.ts's install puts the names on the object). */
export function install(_root: any): void {
}
