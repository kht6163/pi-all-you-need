// (Stage 8.8w2, D432) What the first screen takes of spend.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of spend.ts (a chunk takes a module whole); spend.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerCommand } from "./core-composer";
import { registerSettingsTab } from "./core-models";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const I18N = () => root.PiaynI18n;

/** The ranges (days: 1 today, 7, 30, 0 everything kept) and groupings GET /api/spend takes, in the tab's order. */
export const SPEND_RANGES = [1, 7, 30, 0];
export const SPEND_GROUPS = ["model", "session", "project"];
export const n0 = (x: any) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);
const s0 = (x: any, max: any) => (typeof x === "string" ? x.slice(0, max) : "");
/** A full count in the active locale ("1,234,567"). */
export const spendCount = (n: any) => (I18N() ? I18N().number(n0(n)) : String(n0(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
/** The share of `n` in `max` as a bar bucket of 5 (0..100; at least 5 when n > 0), for `data-pct` (CSP: no inline style). */
export function pctBucket(n: any, max: any) {
  const v = n0(n), m = n0(max);
  if (!v || !m) return 0;
  return Math.min(100, Math.max(5, Math.round((v / m) * 20) * 5));
}
const nums = (r: any) => ({ input: n0(r && r.input), output: n0(r && r.output), cacheRead: n0(r && r.cacheRead), cacheWrite: n0(r && r.cacheWrite), tokens: n0(r && r.tokens), costMicro: n0(r && r.costMicro), unpriced: n0(r && r.unpriced), ...(n0(r && r.billedMicro) ? { billedMicro: n0(r.billedMicro) } : {}) });
/** A session id that may become a link (`#<id>`): the app's ids are digits. */
export const sessionLinkId = (id: any) => (typeof id === "string" && /^\d{1,20}$/.test(id) ? id : "");
/** One row of GET /api/spend (malformed: null): its key, numbers, title and marks (no `pct` yet). */
const spendRow = (r: any) => (r && typeof r === "object" && typeof r.key === "string" ? {
  key: s0(r.key, 300), ...nums(r), title: s0(r.title, 300),
  ...(r.deleted === true ? { deleted: true } : {}), ...(r.pip === true ? { pip: true } : {}), ...(r.team === true ? { team: true } : {}),
  ...(r.session === false ? { session: false } : {}), ...(r.removed === true ? { removed: true } : {}),
  ...(n0(r.folded) ? { folded: n0(r.folded) } : {}), ...(n0(r.other) ? { other: n0(r.other) } : {}),
  // (Stage 6.0q) a team member's lead (its id); in a team's rows, the lead's own row and a member's name
  ...(sessionLinkId(r.lead) ? { lead: sessionLinkId(r.lead) } : {}), ...(r.role === "lead" || r.role === "member" ? { role: r.role } : {}),
  ...(typeof r.name === "string" && r.name ? { name: s0(r.name, 60) } : {}),
} : null);
/**
 * (Stage 6.0q, D336; after pi-pocket (MIT) 73fb61d2) GET /api/spend's `teams` by session (malformed dropped): [{lead,
 * title, deleted?, …numbers, members: [rows, the lead's first, each with `pct` of the team's tokens], more}], the
 * largest first as the server sent them.
 */
export function spendTeams(list: any) {
  return (Array.isArray(list) ? list : []).filter((x) => x && typeof x === "object" && sessionLinkId(x.lead) && Array.isArray(x.members)).slice(0, 50).map((x) => {
    const total = nums(x);
    const members = x.members.map(spendRow).filter(Boolean).slice(0, 50);
    for (const r of members) r.pct = pctBucket(r.tokens, total.tokens);
    return { lead: sessionLinkId(x.lead), title: s0(x.title, 300), ...(x.deleted === true ? { deleted: true } : {}), ...total, members, more: n0(x.more) };
  });
}
/**
 * GET /api/spend's answer as the tab shows it (malformed parts dropped): {enabled, loaded, days, by, from, to, since,
 * totals, rows: [{key, …numbers, title, …marks, pct}], series: [{date, tokens, costMicro, pct}], before?, prices?,
 * teams (by session, Stage 6.0q: spendTeams)}. `pct`: the share of the largest row (day), bucketed (pctBucket).
 */
export function spendView(body: any) {
  const b = body && typeof body === "object" ? body : {};
  const by = SPEND_GROUPS.includes(b.by) ? b.by : "model";
  const range = b.range && typeof b.range === "object" ? b.range : {};
  const days = SPEND_RANGES.includes(range.days) ? range.days : 1;
  const rows = (Array.isArray(b.rows) ? b.rows : []).map(spendRow).filter(Boolean).slice(0, 200);
  const top = rows.reduce((m: any, r: any) => Math.max(m, r.tokens), 0);
  for (const r of rows) r.pct = pctBucket(r.tokens, top);
  const series = (Array.isArray(b.series) ? b.series : []).filter((d: any) => d && typeof d.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date)).slice(-400)
    .map((d: any) => ({ date: d.date, tokens: n0(d.tokens), costMicro: n0(d.costMicro), ...(n0(d.billedMicro) ? { billedMicro: n0(d.billedMicro) } : {}) }));
  const peak = series.reduce((m: any, d: any) => Math.max(m, d.tokens), 0);
  for (const d of series) d.pct = pctBucket(d.tokens, peak);
  const before = b.before && typeof b.before === "object" && n0(b.before.tokens) ? { ...nums(b.before), since: n0(b.before.since) } : null;
  return {
    enabled: b.enabled !== false, loaded: b.loaded !== false, days, by, from: s0(range.from, 10), to: s0(range.to, 10), since: n0(b.since),
    totals: nums(b.totals), rows, series, before, prices: b.prices && typeof b.prices === "object" ? b.prices : null, teams: by === "session" ? spendTeams(b.teams) : [],
    // Stage 3.4i: the daily limit (0: none) and today's tokens toward it; whether cache reads count
    limits: { daily: n0(b.limits && b.limits.daily), todayUsed: n0(b.limits && b.limits.todayUsed) },
    settings: { cacheReads: b.settings && b.settings.cacheReads === "exclude" ? "exclude" : "count" },
  };
}
/** GET /api/sessions/<id>/spend as the Usage dialog shows it: {enabled, used, own, totals (by model, summed), models, children, more}. */
export function spendSessionView(body: any) {
  const b = body && typeof body === "object" ? body : {};
  const models = spendView({ rows: b.models, by: "model" }).rows;
  const totals: any = nums({});
  for (const r of models) for (const k of Object.keys(totals)) totals[k] += r[k];
  const children = (Array.isArray(b.children) ? b.children : []).filter((c: any) => c && typeof c.id === "string").slice(0, 50)
    .map((c: any) => ({ id: s0(c.id, 40), name: s0(c.name, 200), tokens: n0(c.tokens), ...(c.deleted === true ? { deleted: true } : {}) }));
  // Stage 3.4i: its own limit (0: none) and its tokens toward it; the limits that apply to it ({session?: {of, used,
  // limit}, daily?: {used, limit}})
  const L = b.limits && typeof b.limits === "object" ? b.limits : {};
  const ul = (x: any) => (x && typeof x === "object" && n0(x.limit) ? { used: n0(x.used), limit: n0(x.limit) } : null);
  const ls = ul(L.session), ld = ul(L.daily);
  const limits = { ...(ls ? { session: { ...ls, ...(typeof L.session.of === "string" ? { of: s0(L.session.of, 40) } : {}) } } : {}), ...(ld ? { daily: ld } : {}) };
  return { enabled: b.enabled !== false, used: n0(b.used), own: n0(b.own), totals, models, children, more: n0(b.moreChildren), limit: n0(b.limit), limitUsed: n0(b.limitUsed), limits };
}

// ---- token limits (Stage 3.4i) ----
/** The largest limit the server takes (src/spend.ts MAX_LIMIT). */
export const SPEND_MAX_LIMIT = 1e12;
const MULT: Record<string, any> = { "": 1, k: 1e3, m: 1e6, b: 1e9 };
/**
 * A typed token limit: "2m", "1.5M", "500k", "1,500,000", "2 000 000" -> a whole number of tokens 1..1e12, else null
 * (also for "0", "-5", "2x", "1e9").
 */
export function parseTokenLimit(text: any) {
  const s = String(text ?? "").trim().toLowerCase().replace(/[\s,_']/g, "");
  const m = /^(\d+(?:\.\d+)?)([kmb]?)$/.exec(s);
  if (!m || s.length > 20) return null;
  const n = Math.round(Number(m[1]) * MULT[m[2]]);
  return Number.isSafeInteger(n) && n >= 1 && n <= SPEND_MAX_LIMIT ? n : null;
}
/** "ok" below 80 %, "warn" from 80 %, "over" at the limit; "none" without a limit. */
export function limitState(used: any, limit: any) {
  const u = n0(used), l = n0(limit);
  if (!l) return "none";
  if (u >= l) return "over";
  return u >= 0.8 * l ? "warn" : "ok";
}
/**
 * The session state's `spend` ({used?, limit?, of?, daily?: {used, limit}}, src/features/spend.ts) as the header chip
 * shows it: the fuller of the two limits {scope: "session" | "daily", used, limit, of?, level (limitState), pct}, or null.
 */
export function spendLimitView(sp: any) {
  if (!sp || typeof sp !== "object") return null;
  const all = [];
  if (n0(sp.limit)) all.push({ scope: "session", used: n0(sp.used), limit: n0(sp.limit), ...(typeof sp.of === "string" && /^\d{1,20}$/.test(sp.of) ? { of: sp.of } : {}) });
  if (sp.daily && typeof sp.daily === "object" && n0(sp.daily.limit)) all.push({ scope: "daily", used: n0(sp.daily.used), limit: n0(sp.daily.limit) });
  if (!all.length) return null;
  const v = all.reduce((a, b) => (b.used / b.limit > a.used / a.limit ? b : a));
  return { ...v, level: limitState(v.used, v.limit), pct: pctBucket(Math.min(v.used, v.limit), v.limit) };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("spend");
  registerCommand({ name: "spend", args: true, session: true }); // its runner: command("spend", …) in web/features/spend/index.ts (the Usage dialog; "<tokens>" / "off": the session's limit, Stage 3.4i)
}

/** (Stage 8.8w2) index.ts's install: the registrations (spend.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
