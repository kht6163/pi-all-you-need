// (Stage 8.9a, D437) web/lib/core.ts's usage meter, model rows and the model picker's helpers, settings routes. core.ts
// holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts its names on
// PiaynLib (web/lib/index.ts, tests only).
import { I18N, t } from "./core";
// ---- usage meter --------------------------------------------------------------------------------------------------
/** Compact token count: 999, 1.2k, 12k, 1.2M. */
export function fmtTokens(n: any) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v < 1000) return String(v);
  if (v < 10000) return `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (v < 999500) return `${Math.round(v / 1000)}k`;
  return `${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
}
/** Cost in dollars: two decimals from a cent, four below ("$1.23", "$0.0042"). */
export function fmtCost(c: any) { const v = Number(c) || 0; return `$${v >= 0.01 ? v.toFixed(2) : v.toFixed(4)}`; }
/** 1234567 -> "1,234,567" (Intl.NumberFormat of the active locale; plain comma grouping without the runtime). */
const group = (n: any) => { const v = Math.round(Number(n) || 0); return I18N() ? I18N().number(v) : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ","); };
/**
 * What the top-bar meter shows for state.usage (usageSummary in src/agent.ts), or null: nothing to show (an older
 * server without usage, or a fresh session). text: token totals (the estimated cost "≈$…" only when > 0); pct: context fullness against
 * the model's window (null when unknown); level: "warn" from the background-compaction threshold, "high" from the
 * blocking one; title: the full numbers for the tooltip.
 */
export function meterView(u: any) {
  if (!u || typeof u !== "object") return null;
  const num = (x: any) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
  const input = num(u.input), output = num(u.output), cacheRead = num(u.cacheRead), cacheWrite = num(u.cacheWrite), cost = num(u.cost);
  const context = num(u.context), win = num(u.contextWindow), compactAt = num(u.compactAt), compactBackgroundAt = num(u.compactBackgroundAt);
  if (input + output + cacheRead + cacheWrite === 0 && !context) return null;
  const money = cost > 0 ? `${u.billed === "all" ? "" : "≈"}${fmtCost(cost)}` : "";
  const text = t("meter.text", { input: fmtTokens(input), output: fmtTokens(output) }) + (cacheRead > 0 ? ` · ${t("meter.cache", { tokens: fmtTokens(cacheRead) })}` : "") + (money && ` · ${money}`);
  const pct = win > 0 ? Math.min(100, Math.round((context * 100) / win)) : null;
  const pctText = pct === 0 && context > 0 ? "<1%" : `${pct}%`;
  const level = compactAt && context >= compactAt ? "high" : compactBackgroundAt && context >= compactBackgroundAt ? "warn" : "";
  // numbers pre-formatted as strings (group): t() would otherwise format them again
  let title = win > 0
    ? t("meter.ctx", { used: group(context), window: group(win), pct: pctText })
    : t("meter.ctxUnknown", { used: group(context) });
  if (compactAt) title += `\n${t("meter.compact", { tokens: group(compactAt) })}`;
  title += `\n${t("meter.detail", { input: group(input), output: group(output), cacheRead: group(cacheRead), cacheWrite: group(cacheWrite) })}`;
  // cache hit rate (Stage 2.5o, tooltip only: D5/D5b): cache reads among all input tokens (pi-ai's input excludes them)
  const prompt = input + cacheRead + cacheWrite;
  if (prompt > 0) {
    const hit = (cacheRead * 100) / prompt, r = Math.round(hit);
    title += `\n${t("meter.cacheHit", { pct: hit > 0 && r === 0 ? "<1%" : hit < 100 && r === 100 ? ">99%" : `${r}%` })}`;
  }
  // an estimate at list prices (Stage 3.4f: models.dev prices, src/prices.ts), and the tokens it leaves out
  // (Stage 4.7m, D225) billed: the provider reported the cost (OpenRouter), "all" of it or a "part"
  if (cost > 0) title += `\n${t(u.billed === "all" ? "meter.billed" : "meter.cost", { cost: fmtCost(cost) })}`;
  if (cost > 0 && u.billed === "part") title += `\n${t("meter.billedPart")}`;
  if (cost > 0 && num(u.unpriced) > 0) title += `\n${t("meter.unpriced", { tokens: group(u.unpriced) })}`;
  // (Stage 10.1c, mock d1 "38% $0.42") the bar's word beside the ring: the cost, else the tokens in one word
  const short = money || t("meter.short", { tokens: fmtTokens(input + output + cacheRead + cacheWrite) });
  return { text, short, pct, pctText, level, title };
}
/** Context window for a tag: 1000000 -> "1M", 1500000 -> "1.5M", 272000 -> "272K"; nothing for 0 / missing. */
export function fmtContext(n: any) {
  const v = Number(n) || 0;
  if (v <= 0) return "";
  if (v >= 1e6) return `${Math.round(v / 1e5) / 10}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}K`;
  return String(v);
}
/** The model's provider marks it for code mode (CLIProxyAPI's tool_mode: code_mode or code_mode_only). */
export const hasCodeTag = (m: any) => !!m && (m.toolMode === "code_mode" || m.toolMode === "code_mode_only");


// ---- providers page (built-in providers, sign-in flows) and the composer's model picker ------------------------------
// Rows come from GET /api/providers, models from GET /api/models (src/registry.ts ProviderDirectory). Every server
// string goes in as text or an attribute value; links only after safeHref.
export const has = (k: any) => !!(I18N() && I18N().has && I18N().has(k));
/** Text for a sign-in / model error code ("err.<code>", params pass through), else the server's message. */
export function errText(code: any, message: any, params?: any) {
  if (typeof code === "string" && /^[a-z_]{1,40}$/.test(code) && has(`err.${code}`)) return t(`err.${code}`, params && typeof params === "object" ? params : {});
  return message ? String(message) : code ? String(code) : t("error.unknown");
}
export const lower = (s: any) => String(s ?? "").toLowerCase();
/** "think.<level>" in the UI language; an unknown level as is. */
/** A thinking level as shown: its id as the provider names it ("low", "xhigh"), in every UI language (Stage 3.6k, D132). */
export function thinkingLabel(level: any) { return String(level ?? ""); }
/** One key per model across providers ("provider/id"; ids may hold "/", provider ids never do). */
export const modelKey = (provider: any, id: any) => `${provider}/${id}`;
/**
 * Groups /api/models rows by provider (by provider name; server order inside a group). `favorites` (modelKey keys,
 * GET /api/models favorites, Stage 2.5s): those models move to a first "Favorites" group ({favorites: true}), in the
 * order the provider groups list them; a model shows once (a radio list cannot hold the same value twice). A key the
 * list does not have is skipped.
 */
export function groupModelRows(models: any, favorites: any) {
  const fav = new Set(Array.isArray(favorites) ? favorites : []);
  const by = new Map();
  for (const m of models || []) {
    if (!by.has(m.provider)) by.set(m.provider, { provider: m.provider, label: m.providerName || m.provider, models: [] });
    by.get(m.provider).models.push(m);
  }
  const groups = [...by.values()].sort((a, b) => (lower(a.label) < lower(b.label) ? -1 : lower(a.label) > lower(b.label) ? 1 : 0));
  if (!fav.size) return groups;
  const starred: any = { provider: "", label: t("model.favorites"), favorites: true, models: [] };
  for (const g of groups) {
    starred.models.push(...g.models.filter((m: any) => fav.has(modelKey(m.provider, m.id))));
    g.models = g.models.filter((m: any) => !fav.has(modelKey(m.provider, m.id)));
  }
  return [...(starred.models.length ? [starred] : []), ...groups.filter((g) => g.models.length)];
}
/**
 * The chip menu's text for one model row: `label` (name, else id), `sub` (the id when it differs) and `star` (the
 * star's {model}). In the Favorites group (`favorites`) no group header names the provider, so `sub` leads with it
 * and the same model starred under two providers stays apart; `star` always names the provider.
 */
export function modelRowText(m: any, favorites: any) {
  const label = m.name || m.id, prov = m.providerName || m.provider;
  const sub = favorites ? `${prov} · ${m.id}` : m.name && m.name !== m.id ? m.id : "";
  return { label, sub, star: `${prov}/${label}` };
}
/**
 * The starred list once a burst of star clicks has all answered (Stage 2.5s): `last` is the server list from the
 * newest successful request (by send order), `done` maps each key saved in the burst to {on, seq} (its newest
 * success). Those saves win over `last`, which the server may have built before an earlier-sent request landed.
 */
export function mergeFavorites(last: any, done: any) {
  const list = (Array.isArray(last) ? last : []).filter((k) => !(done && done.has(k) && !done.get(k).on));
  for (const [k, v] of done || []) if (v.on && !list.includes(k)) list.push(k);
  return list;
}
/** A search word or field with only its letters and digits (Stage 3.8l): "opus 5.5" / "claude-opus-5-5" -> "opus55". */
const compactWord = (s: any) => String(s).replace(/[^\p{L}\p{N}]+/gu, "");
/**
 * Keys (modelKey) of the rows matching every word of the query (provider, provider name, id, name). A word matches
 * as typed, or with the punctuation left out on both sides (Stage 3.8l): "opus 55" and "opus55" find "Claude Opus 5.5"
 * (claude-opus-5-5), "gpt55" finds GPT-5.5. Each field is compacted on its own, so a compacted word never spans two
 * fields ("icclaude" does not match "anthropic" + "claude-..."). Linear.
 */
export function filterModelRows(models: any, query: any) {
  const words = lower(query).split(/\s+/).filter(Boolean).map((w) => [w, compactWord(w)]);
  const keep = new Set<string>();
  for (const m of models || []) {
    const fields = [m.provider, m.providerName || "", m.id, m.name || ""].map(lower);
    const hay = fields.join(" "), tight = fields.map(compactWord).join(" ");
    if (words.every(([w, c]) => hay.includes(w) || (c !== "" && tight.includes(c)))) keep.add(modelKey(m.provider, m.id));
  }
  return keep;
}
/** Short name of a model reference {provider, modelId}: its catalog name when the list has it, else the id. */
export function modelRefLabel(ref: any, models: any) {
  if (!ref || !ref.modelId) return t("model.unset");
  const m = (models || []).find((x: any) => x.provider === ref.provider && x.id === ref.modelId);
  return (m && m.name) || ref.modelId;
}
/**
 * A project's default model (Stage 2.4d) as its sessions that follow the default use it: the stored {provider,
 * modelId, thinkingLevel?}, or null when it has none or the server's registry does not know it (defaultModelState
 * "model_unavailable": those sessions follow the global default, as agent.ts projectRef does).
 */
export function projectModelRef(p: any) {
  const d = p && p.defaultModel;
  return d && typeof d.provider === "string" && typeof d.modelId === "string" && p.defaultModelState !== "model_unavailable" ? d : null;
}
/**
 * What settings > projects and the project menu show for a project's default model: the global default's text when
 * it has none, the model's name, or the name with why it cannot be used now (the send gate's code: errText).
 */
export function projectModelText(p: any, models: any) {
  const d = p && p.defaultModel;
  if (!d || !d.modelId) return t("project.model.global");
  const model = modelRefLabel(d, models), st = p.defaultModelState;
  if (st === "model_unavailable") return t("project.model.unavailable", { model });
  if (st && st !== "ok") return t("project.model.problem", { model, problem: errText(st, st) });
  return model;
}
/** Next / previous index in a list of n with wrap-around (arrow keys); Home / End; -1 for an empty list. */
export function stepIndex(n: any, i: any, key: any) {
  if (!(n > 0)) return -1;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
  if (i < 0) return step < 0 ? n - 1 : 0;
  return (i + step + n) % n;
}
/**
 * Why a message cannot be sent, from the next model's state (/api/me provider.modelState or the session's
 * /model state), the number of configured providers and whether there is a model at all (a default whose provider was
 * logged out is still a model): "" when it can.
 */
export function blockReason(state: any, configured: any, hasModel: any) {
  if (!state || state === "ok") return "";
  if (state === "needs_sign_in") return t("err.needs_sign_in");
  if (state === "model_unavailable") return t("err.model_unavailable");
  if (hasModel) return t("err.provider_unconfigured");
  return Number(configured) > 0 ? t("model.choose") : t("send.blockReason");
}
/**
 * An `event: providers` payload (Stage 2.5l: a provider's needs-sign-in mark came or went, server.ts) as
 * {id, name, needsSignIn, count}, or null when it is not one. The name falls back to the id.
 */
export function signInChange(data: any) {
  let v = data;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  const p = v && typeof v === "object" ? v.provider : null;
  if (!p || typeof p.id !== "string" || !p.id || typeof v.needsSignIn !== "boolean") return null;
  const count = Number(v.count);
  return { id: p.id, name: typeof p.name === "string" && p.name ? p.name : p.id, needsSignIn: v.needsSignIn, count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0 };
}
/**
 * Keeps `marks` (a Map of provider id -> name: the needs-sign-in marks this page has seen) in step with one
 * signInChange() and returns the provider the expired sign-in notice should name next, {id, name}, or null when no
 * mark is left: a new mark names itself; a cleared one hands the notice to the most recent mark still standing.
 */
export function signInNext(marks: any, c: any) {
  if (c.needsSignIn) { marks.delete(c.id); marks.set(c.id, c.name); return { id: c.id, name: c.name }; }
  marks.delete(c.id);
  let last = null;
  for (const [id, name] of marks) last = { id, name };
  return last;
}


// ---- settings view (#settings/<tab>) ---------------------------------------------------------------------------
export const SETTINGS_TABS = ["providers", "models", "projects", "general"];
/**
 * Adds a feature's settings tab (its name is t(`settings.<tab>`)) next to its own code (Stage 3.0e; a section below
 * this one): before "general", always the last. `after` (Stage 3.8k, optional): right after that tab instead, when it
 * is listed (the Subagents & team tab after "models"); never after "general".
 */
export function registerSettingsTab(tab: any, after?: any) {
  if (SETTINGS_TABS.includes(tab)) return;
  const a = after && after !== "general" ? SETTINGS_TABS.indexOf(after) : -1;
  const i = a >= 0 ? a + 1 : SETTINGS_TABS.indexOf("general");
  SETTINGS_TABS.splice(i < 0 ? SETTINGS_TABS.length : i, 0, tab);
}
/**
 * The settings tab a URL hash (without "#") names, or null when it names none: "settings" alone is the first tab,
 * "settings/<tab>" that tab (an unknown one: the first), and the old "provider" page is the providers tab.
 */
export function settingsRoute(h: any) {
  h = String(h ?? "");
  if (h === "provider" || h === "settings") return "providers";
  if (!h.startsWith("settings/")) return null;
  const tab = h.slice(9);
  return SETTINGS_TABS.includes(tab) ? tab : "providers";
}
/** Theme choice: "light" | "dark" | "system" from the stored value (nothing stored, or junk: dark, the default). */
export const themeChoice = (stored: any) => (stored === "light" || stored === "system" ? stored : "dark");
/** Settings > General > Thinking: shown unless "0" is stored (nothing stored, or junk: shown, the default). */
export const thinkingChoice = (stored: any) => stored !== "0";
/**
 * Settings > General > Thinking > Keep activity folded (Stage 3.9z2, D185; pi-pocket 0.26.0 #175): thinking, tool
 * cards and tool groups stay on their one line until opened by hand, also while the agent works. Off unless "1" is
 * stored (this browser: localStorage piayn.foldActivity).
 */
export const foldActivityChoice = (stored: any) => stored === "1";
/** Whether a thinking block shows open: `auto` (thinkingOpen: it streams with nothing after it) unless kept folded. */
export const thinkingShown = (auto: any, fold: any) => !fold && !!auto;


// ---- reading conveniences (Stage 2.2f) ------------------------------------------------------------------------
/**
 * Whether the thinking item at items[i] is shown open: only while it streams and nothing follows it yet (its answer
 * or a tool call has not started). Queued inputs (always last) do not count. Once the answer starts it folds.
 */
export function thinkingOpen(items: any, i: any) {
  const it = items[i];
  if (!it || it.type !== "thinking" || !it.live) return false;
  for (let k = i + 1; k < items.length; k++) if (!items[k].queued) return false;
  return true;
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { fmtTokens, fmtCost, meterView });
  Object.assign(api, { fmtContext, hasCodeTag });
  Object.assign(api, { errText, thinkingLabel, modelKey, groupModelRows, modelRowText, mergeFavorites, filterModelRows,
    modelRefLabel, projectModelRef, projectModelText, stepIndex, blockReason, signInChange, signInNext });
  Object.assign(api, { SETTINGS_TABS, registerSettingsTab, settingsRoute, themeChoice, thinkingChoice,
    foldActivityChoice, thinkingShown });
  Object.assign(api, { thinkingOpen });
}
