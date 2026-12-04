// Spend (Stage 3.4h; the ledger 3.4g src/spend.ts, the prices 3.4f src/prices.ts; docs/spend.md): the Settings > Spend
// tab, the "/spend" command's entry, and the pure helpers web/features/spend renders with. Tokens are
// the measure; a dollar figure is an estimate at list prices ("≈$"), shown only where the cost is known, and "—" where
// the model's price is unknown. Costs come from the server as integer micro-dollars. Stage 3.4i: token limits (a session's,
// today's): "/spend <tokens>|off" and the helpers the header chip, the dialog and the tab use.
import type { LibRoot } from "./core";
import { registerCommand, registerSettingsTab } from "./core";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const has = (key: any) => !!(I18N() && I18N().has(key));

/** The ranges (days: 1 today, 7, 30, 0 everything kept) and groupings GET /api/spend takes, in the tab's order. */
export const SPEND_RANGES = [1, 7, 30, 0];
export const SPEND_GROUPS = ["model", "session", "project"];
/** The price list's failures the server names (src/prices.ts): each has its text `spend.priceErr.<code>`. */
const PRICE_ERRORS = ["redirect", "http_error", "too_large", "timeout", "unreachable", "bad_json", "bad_shape", "bad_url"];
const n0 = (x: any) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);
const s0 = (x: any, max: any) => (typeof x === "string" ? x.slice(0, max) : "");
/** A full count in the active locale ("1,234,567"). */
export const spendCount = (n: any) => (I18N() ? I18N().number(n0(n)) : String(n0(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
/**
 * An estimated cost from micro-dollars: "≈$0.42", "≈$1,234", "<$0.01" below a cent; "" for none (0: nothing priced —
 * never "$0", which would read as free).
 */
export function fmtEst(micro: any, billed?: any) {
  const m = n0(micro), at = billed ? "$" : "≈$";
  if (!m) return "";
  const d = m / 1e6;
  if (d < 0.01) return "<$0.01";
  if (d >= 1000) return `${at}${spendCount(Math.round(d))}`;
  return `${at}${d.toFixed(2)}`;
}
/** (Stage 4.7m, D225) A cost the provider billed, from micro-dollars: as fmtEst without "≈" ("$0.42"). */
export const fmtBilled = (micro: any) => fmtEst(micro, true);
/** (Stage 4.7m) Whether the provider billed all of a row's cost (`billedMicro`, src/spend.ts ViewRow). */
export const allBilled = (row: any) => { const m = n0(row && row.costMicro); return !!m && n0(row && row.billedMicro) >= m; };
/**
 * What the cost column of a row (or a total) shows: {text, kind}. "billed" (Stage 4.7m): the provider billed all of it
 * ("$…"); "est": the estimate; "partial": an estimate that leaves tokens at an unknown price out (`unpriced` > 0);
 * "none": tokens but no known price ("—"); "zero": no tokens. `partBilled`: an estimate some of which was billed.
 */
export function spendCost(row: any) {
  const micro = n0(row && row.costMicro), tokens = n0(row && row.tokens), unpriced = n0(row && row.unpriced);
  if (micro && allBilled(row) && !unpriced) return { text: fmtBilled(micro), kind: "billed" };
  if (micro) return { text: fmtEst(micro), kind: unpriced ? "partial" : "est", ...(n0(row.billedMicro) ? { partBilled: true } : {}) };
  if (tokens) return { text: "—", kind: "none" };
  return { text: "", kind: "zero" };
}
/** The share of `n` in `max` as a bar bucket of 5 (0..100; at least 5 when n > 0), for `data-pct` (CSP: no inline style). */
export function pctBucket(n: any, max: any) {
  const v = n0(n), m = n0(max);
  if (!v || !m) return 0;
  return Math.min(100, Math.max(5, Math.round((v / m) * 20) * 5));
}
const nums = (r: any) => ({ input: n0(r && r.input), output: n0(r && r.output), cacheRead: n0(r && r.cacheRead), cacheWrite: n0(r && r.cacheWrite), tokens: n0(r && r.tokens), costMicro: n0(r && r.costMicro), unpriced: n0(r && r.unpriced), ...(n0(r && r.billedMicro) ? { billedMicro: n0(r.billedMicro) } : {}) });
/** A session id that may become a link (`#<id>`): the app's ids are digits. */
const sessionLinkId = (id: any) => (typeof id === "string" && /^\d{1,20}$/.test(id) ? id : "");
/**
 * A row's label and marks for the grouping `by`: {label, link (a session id to open, or ""), marks: [i18n keys]}.
 * Session rows: the title (else "Untitled"); deleted, PiP, team member, subagents folded in; a conversation that is no
 * piayn session ("Other conversation"). Project rows: the name, "No project", or a removed one. "other": the rest.
 */
export function spendRowLabel(row: any, by: any) {
  if (row.other) return { label: t("spend.otherRows", { count: row.other }), link: "", marks: [] };
  if (by === "model") return { label: row.key || t("spend.unknownModel"), link: "", marks: [] };
  if (by === "project") {
    if (!row.key) return { label: t("spend.noProject"), link: "", marks: [] };
    return { label: row.title || row.key, link: "", marks: row.removed ? ["spend.removed"] : [] };
  }
  const marks = [];
  if (row.deleted) marks.push("spend.deleted");
  if (row.pip) marks.push("spend.pip");
  if (row.team && row.role !== "member") marks.push("spend.team");
  if (row.role === "lead") marks.push("spend.lead"); // (Stage 6.0q: in a team's rows)
  if (row.session === false) return { label: t("spend.notSession"), link: "", marks };
  return { label: row.title || row.name || t("spend.untitled"), link: row.deleted ? "" : sessionLinkId(row.key), marks, folded: n0(row.folded) };
}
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
/**
 * The price list's status lines (GET /api/spend's or /api/prices' `status`), as [{key, params}], and whether Refresh
 * may be pressed (on, Spend on, this server fetches, none running). `ago(ms)`: the relative time (lib's relTime).
 */
export function priceStatusView(st: any, ago: any) {
  if (!st || typeof st !== "object") return { lines: [], canRefresh: false, on: false };
  const on = st.on === true, active = st.active !== false, fetchable = st.fetchable === true;
  const lines = [];
  const fetchedAt = n0(st.fetchedAt), count = n0(st.count);
  if (fetchedAt) lines.push({ key: "spend.prices.updated", params: { when: ago(fetchedAt), count } });
  else lines.push({ key: "spend.prices.never", params: {} });
  const err = st.lastError && typeof st.lastError === "object" && typeof st.lastError.code === "string" ? st.lastError : null;
  if (err && (!fetchedAt || n0(err.at) >= fetchedAt)) lines.push({ key: "spend.prices.failed", params: { reason: priceErrorText(err.code), when: ago(n0(err.at)) } });
  if (!active) lines.push({ key: "spend.prices.inactive", params: {} });
  else if (!on) lines.push({ key: "spend.prices.off", params: {} });
  else if (!fetchable) lines.push({ key: "spend.prices.noFetch", params: {} });
  if (st.refreshing === true) lines.push({ key: "spend.prices.refreshing", params: {} });
  return { lines, canRefresh: on && active && fetchable && st.refreshing !== true, on };
}
/** A price-list failure's text (a code from src/prices.ts; another one: as given). */
export const priceErrorText = (code: any) => (PRICE_ERRORS.includes(code) && has(`spend.priceErr.${code}`) ? t(`spend.priceErr.${code}`) : String(code || "").slice(0, 40));
/**
 * GET /api/prices' answer: {counts, of: Map "<provider>/<model>" -> {src, key?, how?}, unmatched: ["<provider>/<model>"]}
 * (the available models without a price: no catalog price and none found on models.dev).
 */
export function priceList(body: any) {
  const b = body && typeof body === "object" ? body : {};
  const c = b.counts && typeof b.counts === "object" ? b.counts : {};
  const of = new Map(), unmatched = [];
  for (const m of Array.isArray(b.models) ? b.models : []) {
    if (!m || typeof m.provider !== "string" || typeof m.modelId !== "string" || !["catalog", "models.dev", "none"].includes(m.src)) continue;
    const id = `${m.provider}/${m.modelId}`.slice(0, 300);
    of.set(id, { src: m.src, ...(typeof m.key === "string" ? { key: m.key.slice(0, 300) } : {}), ...(typeof m.how === "string" ? { how: m.how.slice(0, 80) } : {}) });
    if (m.src === "none") unmatched.push(id);
  }
  return { counts: { models: n0(c.models), cliproxy: n0(c.cliproxy), cliproxyPriced: n0(c.cliproxyPriced), none: n0(c.none) }, of, unmatched, status: b.status && typeof b.status === "object" ? b.status : null };
}
/** The tooltip of a model row's cost: where its price came from (`of`: priceList's map; absent: the model is not listed now). */
export function priceSourceText(key: any, of: any, cost: any) {
  if (cost && cost.kind === "billed") return t("spend.billedHint"); // (Stage 4.7m: the provider's own figure, no list price)
  const p = of && of.get(key);
  if (p && p.src === "models.dev") return t("spend.priceFrom", { key: p.key || key, how: p.how || "exact" });
  if (p && p.src === "catalog") return t("spend.priceCatalog");
  if (p && p.src === "none") return t("spend.priceNone");
  return cost && cost.kind === "none" ? t("spend.priceNone") : t("spend.priceUnlisted");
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
/** What a raise suggests: half again of what was the limit (or of the use past it), rounded up to two digits. */
export function raiseLimit(limit: any, used: any) {
  const base = Math.max(n0(limit), n0(used));
  if (!base) return 0;
  const want = base * 1.5, step = Math.pow(10, Math.max(0, Math.floor(Math.log10(want)) - 1));
  return Math.min(SPEND_MAX_LIMIT, Math.ceil(want / step) * step);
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

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, { SPEND_MAX_LIMIT, parseTokenLimit, limitState, raiseLimit, spendLimitView });
  Object.assign(api, { SPEND_RANGES, SPEND_GROUPS, spendCount, fmtEst, fmtBilled, allBilled, spendCost, pctBucket, spendRowLabel, spendView, spendTeams, spendSessionView, priceStatusView, priceErrorText, priceList, priceSourceText });
}
