// ---- context panel (Stage 3.9i, D171): what the top-bar meter's detail panel shows (web/features/ctx, Stage 8.7e draws it).
// ctxView turns GET /api/sessions/:id/context (src/context-usage.ts ContextBreakdown) and the state's usage into rows of
// texts and numbers; ctxUsage the session's totals (the meter's tooltip numbers). Pure: no DOM.
import type { LibRoot } from "./core";
import { fmtCost, fmtTokens } from "./core-models";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
const num = (x: any) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
const group = (n: any) => { const v = Math.round(Number(n) || 0); return root.PiaynI18n && root.PiaynI18n.number ? root.PiaynI18n.number(v) : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ","); };
/** The system prompt's sections with a name of their own (src/features/sections.ts keys, pi-durable's instructions). */
const CTX_SECTIONS = ["preamble", "project_context", "plan_mode", "read_only", "goal", "schedules", "memory", "subagents", "team", "linked_models", "pip_relay", "mcp", "ssh_host", "skills", "cwd", "codemode", "instructions"];
/** A section key's name: its dictionary text, the key itself for one without, "other" for the base prompt (""). */
export function ctxSectionLabel(key: any) {
  if (!key) return t("cxp.sec.other");
  return CTX_SECTIONS.includes(key) ? t(`cxp.sec.${key}`) : String(key);
}
/** A share of the whole: "<1%" for a sliver, else rounded. */
const share = (part: any, whole: any) => {
  if (!(whole > 0) || !(part > 0)) return "0%";
  const p = (part * 100) / whole;
  return p < 1 ? "<1%" : `${Math.round(p)}%`;
};
/**
 * The panel's model of breakdown `b` (null: nothing to show). total / window / pct / level as the meter (the warn and
 * high levels from the two compaction thresholds); marks: those thresholds as fractions of the window; rows: one per
 * kind with tokens (kind: its colour class; label, note, tokens and share as text; sub: its parts, biggest first);
 * largest: the biggest tool outputs (frac: of the biggest one); estimate: the line under the bar.
 */
export function ctxView(b: any) {
  if (!b || typeof b !== "object") return null;
  const total = num(b.context), win = num(b.contextWindow), at = num(b.compactAt), bg = num(b.compactBackgroundAt);
  const pct = win > 0 ? Math.min(100, (total * 100) / win) : null;
  const level = at && total >= at ? "high" : bg && total >= bg ? "warn" : "";
  const marks = win > 0 ? [bg && { kind: "bg", at: bg / win, text: t("cxp.markBg", { tokens: fmtTokens(bg) }) }, at && { kind: "at", at: at / win, text: t("cxp.markAt", { tokens: fmtTokens(at) }) }].filter(Boolean) as { kind: string; at: number; text: string }[] : [];
  const sub = (list: any) => list.filter((x: any) => num(x.tokens) > 0).sort((x: any, y: any) => y.tokens - x.tokens).map((x: any) => ({ label: x.label, tokens: fmtTokens(x.tokens) }));
  const s = b.system || {}, tl = b.tools || {}, m = b.messages || {}, r = b.toolResults || {}, sm = b.summary || {}, im = b.images || {};
  const kinds = [
    { kind: "system", label: t("cxp.system"), tokens: num(s.tokens), sub: sub((s.sections || []).map((x: any) => ({ label: ctxSectionLabel(x.key), tokens: x.tokens }))) },
    { kind: "tools", label: t("cxp.tools"), note: num(tl.count) ? t("cxp.toolsNote", { count: tl.count }) : "", tokens: num(tl.tokens), sub: sub((tl.groups || []).map((g: any) => ({
      label: g.kind === "builtin" ? t("cxp.tools.builtin", { count: g.count }) : g.kind === "mcp" ? t("cxp.tools.mcp", { server: String(g.server || ""), count: g.count }) : t("cxp.tools.piayn", { count: g.count }),
      tokens: g.tokens,
    }))) },
    { kind: "summary", label: t("cxp.summary"), note: num(sm.count) > 1 ? t("cxp.summaryNote", { count: sm.count }) : "", tokens: num(sm.tokens), sub: [] },
    { kind: "messages", label: t("cxp.messages"), note: num(m.count) ? t("cxp.messagesNote", { count: m.count }) : "", tokens: num(m.tokens), sub: sub([
      { label: t("cxp.msg.user", { count: num((m.user || {}).count) }), tokens: (m.user || {}).tokens },
      { label: t("cxp.msg.assistant", { count: num((m.assistant || {}).count) }), tokens: (m.assistant || {}).tokens },
      { label: t("cxp.msg.thinking"), tokens: (m.thinking || {}).tokens },
    ]) },
    { kind: "results", label: t("cxp.results"), note: num(r.count) ? t("cxp.resultsNote", { count: r.count }) : "", tokens: num(r.tokens), sub: sub((r.tools || []).map((x: any) => ({
      label: x.name ? t("cxp.result.tool", { name: String(x.name), count: x.count }) : t("cxp.result.other", { count: x.count }), tokens: x.tokens,
    }))) },
    { kind: "images", label: t("cxp.images"), note: num(im.count) ? t("cxp.imagesNote", { count: im.count }) : "", tokens: num(im.tokens), sub: [] },
  ].filter((k) => k.tokens > 0);
  const sum = kinds.reduce((a, k) => a + k.tokens, 0);
  const rows = kinds.map((k) => ({ ...k, frac: win > 0 ? k.tokens / win : sum > 0 ? k.tokens / sum : 0, share: share(k.tokens, sum), tokens: fmtTokens(k.tokens) }));
  const big = (Array.isArray(b.largest) ? b.largest : []).filter((x: any) => x && num(x.tokens) > 0);
  const top = big.length ? num(big[0].tokens) : 0;
  const largest = big.map((x: any) => ({
    name: String(x.name || ""), label: String(x.label || ""), tokens: fmtTokens(x.tokens), frac: top ? num(x.tokens) / top : 0,
    entryId: Number.isInteger(x.entryId) && x.entryId >= 0 ? x.entryId : null, callId: String(x.callId || ""),
  }));
  const estimate = !total ? t("cxp.empty") : b.measured ? (num(b.after) ? t("cxp.estAfter", { count: b.after }) : t("cxp.estMeasured")) : t("cxp.estAll");
  return {
    total: group(total), window: win ? group(win) : "", pct, pctText: pct === null ? "" : pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`,
    level, marks, rows, largest, estimate, model: String(b.model || ""), windowShort: win ? fmtTokens(win) : "",
    warn: level === "high" ? t("cxp.warnHigh", { tokens: fmtTokens(at) }) : "",
  };
}
/** The session's totals from state.usage (agent.ts usageSummary), as label / value pairs; [] without any. */
export function ctxUsage(u: any) {
  if (!u || typeof u !== "object") return [];
  const input = num(u.input), output = num(u.output), cr = num(u.cacheRead), cw = num(u.cacheWrite), cost = num(u.cost);
  if (input + output + cr + cw === 0) return [];
  const out = [[t("cxp.u.input"), group(input)], [t("cxp.u.output"), group(output)], [t("cxp.u.cacheRead"), group(cr)], [t("cxp.u.cacheWrite"), group(cw)]];
  const prompt = input + cr + cw;
  if (prompt > 0) { const hit = (cr * 100) / prompt, r = Math.round(hit); out.push([t("cxp.u.cacheHit"), hit > 0 && r === 0 ? "<1%" : hit < 100 && r === 100 ? ">99%" : `${r}%`]); }
  // (Stage 4.7m) the provider billed all of it: "Billed cost", no "≈"
  if (cost > 0) out.push(u.billed === "all" ? [t("cxp.u.billed"), fmtCost(cost)] : [t("cxp.u.cost"), `≈${fmtCost(cost)}`]);
  return out;
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { ctxSectionLabel, ctxView, ctxUsage });
}
