// The Priority view of the session list (Stage 4.1e, D193; adapted from pi-pocket (MIT) 0.27.0 web/sessions.js Priority
// mode, e45df854 / 931d6c89 / 3602a3a2): each session in the group of what it asks of the person. public/app.d/
// priority.js draws it.
//   needs    Needs you: an Ask card waits (first), the last run failed, a subagent failed, (Stage 5.0j, D265) it or its
//            subagents made no progress for a while (the stall watch: row.stalled, a team member's own row; row.stalledAgents)
//   ready    Ready to read: a run ended since this browser last looked (rowStatus "unread")
//   working  Working: busy (or waiting for a provider's limit), or (Stage 4.3b, D204; after pi-pocket (MIT) 71416647)
//            waiting for its linked sessions (subagents, team members) that work, at any depth (row.linkedBusy)
//   quiet    Quiet: the rest
import type { LibRoot } from "./core";
import { fmtClock, rowStatus } from "./core-sessions";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const tr = (key: any, params: any) => (I18N() ? I18N().t(key, params) : key);
export const PRIORITY_GROUPS = ["needs", "ready", "working", "quiet"];
/** A row's group (rowStatus for the seen marks). */
export function priorityGroup(row: any, seen: any, since: any, marked: any) {
  if (!row) return "quiet";
  if (row.asking || typeof row.failed === "string" || (Array.isArray(row.failedAgents) && row.failedAgents.length) || priorityStalled(row)) return "needs";
  const st = rowStatus(row, seen, since, marked);
  return st === "unread" ? "ready" : st === "busy" || st === "limited" || row.linkedBusy ? "working" : "quiet";
}
/** (Stage 5.0j) Whether the stall watch calls a row's session, or one of its subagents, stalled. */
export function priorityStalled(row: any) {
  return !!row && ((typeof row.stalled === "number" && row.stalled > 0) || (Array.isArray(row.stalledAgents) && row.stalledAgents.length > 0));
}
/**
 * (Stage 5.6c, D291) What the stall watch says of a row, in words: one text for the Priority view's line, Running now's
 * "No progress" pill and the subagents board's mark ({stalled} of one subagent): "No progress since 14:05" (its own,
 * row.stalled; the time in the locale's short form, fmtClock) and its subagents that made none (row.stalledAgents),
 * " · " between; "" when neither.
 */
export function priorityStalledText(row: any) {
  if (!row) return "";
  const own = typeof row.stalled === "number" && row.stalled > 0 ? tr("priority.stalled", { time: fmtClock(row.stalled) }) : "";
  const kids = Array.isArray(row.stalledAgents) && row.stalledAgents.length ? tr("priority.stalledAgents", { names: row.stalledAgents.join(", "), count: row.stalledAgents.length }) : "";
  return [own, kids].filter(Boolean).join(" · ");
}
/** Why a row needs the person, for its order and its line: ask, failed, agents, stalled (else ""). */
export function priorityNeed(row: any) {
  if (!row) return "";
  if (row.asking) return "ask";
  if (typeof row.failed === "string") return "failed";
  if (Array.isArray(row.failedAgents) && row.failedAgents.length) return "agents";
  return priorityStalled(row) ? "stalled" : "";
}
const NEED_RANK = { ask: 0, failed: 1, agents: 2, stalled: 3, "": 4 };
/**
 * The rows in their groups, in order: [{group, rows}] for every group with rows. `hold` ({id: group}): a row kept in
 * the group it had (the open session: reading it does not move it out under the person's finger), unless it now needs
 * the person. Needs you: Ask cards first, then failed runs, then failed subagents, each newest first; Ready to read by
 * when the run ended; the others by their last change. Each session once. `marked`: the rows marked unread by hand
 * (Stage 4.1f, a Set of ids): Ready to read too.
 */
export function priorityGroups(rows: any, seen: any, since: any, hold: any, marked: any) {
  const by: Record<string, any> = { needs: [], ready: [], working: [], quiet: [] }, seenIds = new Set();
  for (const r of rows || []) {
    if (!r || !r.id || seenIds.has(r.id)) continue;
    seenIds.add(r.id);
    let g = priorityGroup(r, seen, since, marked);
    const kept = hold && hold[r.id];
    if (g !== "needs" && kept && PRIORITY_GROUPS.includes(kept) && kept !== "needs") g = kept;
    by[g].push(r);
  }
  by.needs.sort((a: any, b: any) => NEED_RANK[priorityNeed(a)] - NEED_RANK[priorityNeed(b)] || (b.updatedAt || 0) - (a.updatedAt || 0));
  by.ready.sort((a: any, b: any) => (b.endedAt || 0) - (a.endedAt || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
  by.working.sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0));
  by.quiet.sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return PRIORITY_GROUPS.filter((g) => by[g].length).map((group) => ({ group, rows: by[group] }));
}
/** How many sessions need the person (the view tab's count). */
export function priorityCount(rows: any, seen: any, since: any, marked: any) {
  const ids = new Set();
  for (const r of rows || []) if (r && r.id && priorityGroup(r, seen, since, marked) === "needs") ids.add(r.id);
  return ids.size;
}

/**
 * (Stage 11.3d, D570) A team member's state in the board's words (web/features/running .sb-mark): "failed" (its run or
 * its subagents failed), "working" (at work, waiting for a provider's limit, or its linked sessions at work), "done".
 */
export function memberState(row: any, seen: any, since: any, marked: any) {
  const need = priorityNeed(row);
  if (need === "failed" || need === "agents") return "failed";
  const st = rowStatus(row, seen, since, marked);
  return st === "busy" || st === "limited" || (row && row.linkedBusy) ? "working" : "done";
}
/**
 * (Stage 11.3d, D570) A lead's members at a glance, for its row when they are not listed: how many failed, work, are
 * done (memberState), whether one has an answer not read yet, and what the lead's second line says of them: [why,
 * names] of the members that failed, else stalled, else wait for a provider's limit (null: none).
 */
export function teamSummary(rows: any, seen: any, since: any, marked: any) {
  const out = { failed: 0, working: 0, done: 0, unread: false, need: null as null | [string, string[]] };
  const failed: string[] = [], stalled: string[] = [], limited: string[] = [];
  for (const m of Array.isArray(rows) ? rows : []) {
    if (!m) continue;
    const k = memberState(m, seen, since, marked) as "failed" | "working" | "done";
    out[k]++;
    const name = String((m.link && m.link.name) || m.title || m.id);
    const st = rowStatus(m, seen, since, marked);
    if (st === "unread") out.unread = true;
    if (k === "failed") failed.push(name);
    else if (priorityStalled(m)) stalled.push(name);
    else if (st === "limited") limited.push(name);
  }
  out.need = failed.length ? ["failed", failed] : stalled.length ? ["stalled", stalled] : limited.length ? ["limited", limited] : null;
  return out;
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { PRIORITY_GROUPS, priorityGroup, priorityNeed, priorityStalled, priorityStalledText, priorityGroups, priorityCount, memberState, teamSummary });
}
