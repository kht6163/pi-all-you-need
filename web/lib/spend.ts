// Spend (Stage 3.4h; the ledger 3.4g src/spend.ts, the prices 3.4f src/prices.ts; docs/spend.md): the Settings > Spend
// tab, the "/spend" command's entry, and the pure helpers web/features/spend renders with. Tokens are
// the measure; a dollar figure is an estimate at list prices ("≈$"), shown only where the cost is known, and "—" where
// the model's price is unknown. Costs come from the server as integer micro-dollars. Stage 3.4i: token limits (a session's,
// today's): "/spend <tokens>|off" and the helpers the header chip, the dialog and the tab use.
import type { LibRoot } from "./core";
import { spendCount, n0, I18N, spendSessionView, spendView, spendTeams, pctBucket, sessionLinkId, SPEND_RANGES, SPEND_GROUPS, spendLimitView, limitState, parseTokenLimit, SPEND_MAX_LIMIT } from "./spend-first";
export { spendCount, spendSessionView, spendView, spendTeams, pctBucket, SPEND_RANGES, SPEND_GROUPS, spendLimitView, limitState, parseTokenLimit, SPEND_MAX_LIMIT };
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const has = (key: any) => !!(I18N() && I18N().has(key));
/** The price list's failures the server names (src/prices.ts): each has its text `spend.priceErr.<code>`. */
const PRICE_ERRORS = ["redirect", "http_error", "too_large", "timeout", "unreachable", "bad_json", "bad_shape", "bad_url"];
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
/** What a raise suggests: half again of what was the limit (or of the use past it), rounded up to two digits. */
export function raiseLimit(limit: any, used: any) {
  const base = Math.max(n0(limit), n0(used));
  if (!base) return 0;
  const want = base * 1.5, step = Math.pow(10, Math.max(0, Math.floor(Math.log10(want)) - 1));
  return Math.min(SPEND_MAX_LIMIT, Math.ceil(want / step) * step);
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { SPEND_MAX_LIMIT, parseTokenLimit, limitState, raiseLimit, spendLimitView });
  Object.assign(api, { SPEND_RANGES, SPEND_GROUPS, spendCount, fmtEst, fmtBilled, allBilled, spendCost, pctBucket, spendRowLabel, spendView, spendTeams, spendSessionView, priceStatusView, priceErrorText, priceList, priceSourceText });
}
