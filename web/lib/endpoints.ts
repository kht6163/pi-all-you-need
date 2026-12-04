// OpenAI-compatible endpoints (Stage 4.7q, D229; src/endpoints.ts, public/app.d/endpoints.js): the error codes of
// /api/endpoints, the typed model ids, the body a save sends and an endpoint's one-line status.
import type { LibRoot } from "./core";
import { registerErrors } from "./core";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

/** Most model ids one endpoint takes (the server's ENDPOINT_LIMITS.models). */
export const ENDPOINT_MAX_MODELS = 500;
/** Model ids typed by hand: split at commas, spaces and new lines, each once, in order. */
export function endpointTypedIds(text: any) {
  const out: any = [];
  for (const s of String(text == null ? "" : text).split(/[\s,]+/)) if (s && !out.includes(s)) out.push(s);
  return out;
}
/**
 * The models a save sends: the picked ones of the list (with their context window), then the typed ones not in it.
 * `found`: [{id, contextWindow?}], `picked`: a Set of ids. `metas` (Stage 5.0e/5.0f): a Map of id -> the form's meta
 * draft (endpointMetaDraft): such a model goes with every field, a cleared one as null (the server keeps what a model
 * leaves out, null takes it away).
 */
export function endpointModels(found: any, picked: any, typed: any, metas: any) {
  const list = (Array.isArray(found) ? found : []).filter((m) => m && picked && picked.has(m.id)).map((m) => {
    const d = metas && metas.get ? metas.get(m.id) : undefined;
    if (d) return { id: m.id, ...endpointMetaOf(d) };
    return m.contextWindow ? { id: m.id, contextWindow: m.contextWindow } : { id: m.id };
  });
  for (const id of endpointTypedIds(typed)) if (!list.some((m) => m.id === id)) list.push({ id });
  return list;
}

// ---- a model's meta (Stage 5.0f; the server's rules: src/endpoints.ts modelsOf, Stage 5.0e, D264) ----
/** Pi's thinking levels in order; turning thinking on picks these, each sending its own name (off: nothing). */
export const ENDPOINT_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const ENDPOINT_DEFAULT_LEVELS = ["off", "minimal", "low", "medium", "high"];
const numText = (n: any) => (typeof n === "number" && Number.isFinite(n) ? String(n) : "");
/** The form's draft of a model's meta (strings for the boxes) from what the server keeps of it. */
export function endpointMetaDraft(m: any) {
  const tiers: Record<string, any> = {};
  const given = Array.isArray(m && m.thinking) ? m.thinking : [];
  for (const l of ENDPOINT_LEVELS) { const g = given.find((x: any) => x && x.level === l); tiers[l] = { on: !!g, value: g ? String(g.value) : l === "off" ? "" : l }; }
  const p = m && m.price && typeof m.price === "object" ? m.price : {};
  return {
    images: !!(m && m.images), thinking: given.length > 0, tiers,
    window: numText(m && m.contextWindow), maxTokens: numText(m && m.maxTokens),
    free: !!(m && m.price === "free"),
    price: { input: numText(p.input), output: numText(p.output), cacheRead: numText(p.cacheRead), cacheWrite: numText(p.cacheWrite) },
  };
}
/** Thinking turned on: the default levels (pi-pocket (MIT) cda8d3f5), each sending its name, off sending nothing. */
export function endpointThinkingOn(d: any) {
  for (const l of ENDPOINT_LEVELS) d.tiers[l] = { on: ENDPOINT_DEFAULT_LEVELS.includes(l), value: l === "off" ? "" : l };
  d.thinking = true;
  return d;
}
/** A box's number: its digits as a number, "" as null; anything else as it is (the server says what is wrong). */
const numOf = (s: any) => { const t = String(s == null ? "" : s).trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : t; };
/** What a save sends of a model's meta draft: every field, a cleared one null. */
export function endpointMetaOf(d: any) {
  const tiers = d.thinking ? ENDPOINT_LEVELS.filter((l) => d.tiers[l] && d.tiers[l].on).map((level) => ({ level, value: String(d.tiers[level].value || "").trim() })) : [];
  const p = d.price || {};
  const anyPrice = ["input", "output", "cacheRead", "cacheWrite"].some((k) => String(p[k] || "").trim());
  const price = d.free ? "free" : anyPrice ? Object.fromEntries(["input", "output", "cacheRead", "cacheWrite"].filter((k) => k === "input" || k === "output" || String(p[k] || "").trim()).map((k) => [k, numOf(p[k])])) : null;
  return { contextWindow: numOf(d.window), maxTokens: numOf(d.maxTokens), images: !!d.images, thinking: tiers.length ? tiers : null, price };
}
/** "images · thinking 5 · 32K / 8K · $0.5/$1.5" (or "free"): a model's meta in a line; "" when it has none. */
export function endpointMetaSummary(d: any) {
  const parts = [];
  if (d.images) parts.push(t("ep.meta.sumImages"));
  const levels = d.thinking ? ENDPOINT_LEVELS.filter((l) => d.tiers[l] && d.tiers[l].on).length : 0;
  if (levels) parts.push(t("ep.meta.sumThinking", { count: levels }));
  const k = (s: any) => { const n = Number(String(s || "").trim()); return String(s || "").trim() && Number.isFinite(n) ? (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n)) : ""; };
  const w = k(d.window), o = k(d.maxTokens);
  if (w || o) parts.push(`${w || "—"} / ${o || "—"}`);
  if (d.free) parts.push(t("ep.meta.sumFree"));
  else if (String(d.price.input || "").trim() || String(d.price.output || "").trim()) parts.push(`$${String(d.price.input || "0").trim()}/$${String(d.price.output || "0").trim()}`);
  return parts.join(" · ");
}
/**
 * The body of a save (POST /api/endpoints or /api/endpoints/<id>) from the form's draft: the key only when one was
 * typed, noKey when chosen, allowLocal once the owner confirmed a local address.
 */
export function endpointBody(d: any) {
  const body: any = { name: String(d.name || "").trim(), baseUrl: String(d.baseUrl || "").trim(), models: endpointModels(d.found, d.picked, d.typed, d.metas) };
  if (d.noKey) body.noKey = true;
  else if (String(d.apiKey || "").trim()) body.apiKey = String(d.apiKey).trim();
  if (d.allowLocal) body.allowLocal = true;
  return body;
}
/** The body of Find models: the address, the key typed (or none), the saved endpoint whose key may be used. */
export function endpointDiscoverBody(d: any) {
  const body: any = { baseUrl: String(d.baseUrl || "").trim() };
  if (d.noKey) body.noKey = true;
  else if (String(d.apiKey || "").trim()) body.apiKey = String(d.apiKey).trim();
  else if (d.id) body.id = d.id;
  if (d.allowLocal) body.allowLocal = true;
  return body;
}
/** "Key saved · 3 models · on this machine": an endpoint's status line (never a key, only whether one is saved). */
export function endpointStatus(ep: any) {
  if (!ep || typeof ep !== "object") return "";
  const parts = [t(`ep.key.${ep.key === "set" || ep.key === "none" ? ep.key : "missing"}`), t("ep.modelsN", { count: Array.isArray(ep.models) ? ep.models.length : 0 })];
  if (ep.net && ep.net !== "public") parts.push(t(`ep.net.${ep.net}`));
  return parts.join(" · ");
}
/** A context window as "32K" (thousands) for a model row's hint; "" without one. */
export function endpointWindow(n: any) {
  return Number.isFinite(n) && n > 0 ? t("ep.ctx", { k: n >= 1000 ? `${Math.round(n / 1000)}K` : String(n) }) : "";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerErrors({
    ep_bad_url: "ep.err.ep_bad_url", ep_url_scheme: "ep.err.ep_url_scheme", ep_url_userinfo: "ep.err.ep_url_userinfo", ep_bad_name: "ep.err.ep_bad_name",
    ep_bad_models: "ep.err.ep_bad_models", ep_no_models: "ep.err.ep_no_models", ep_bad_key: "ep.err.ep_bad_key", ep_key_required: "ep.err.ep_key_required",
    ep_too_many: "ep.err.ep_too_many", ep_not_found: "ep.err.ep_not_found", ep_address_denied: "ep.err.ep_address_denied", ep_address_mixed: "ep.err.ep_address_mixed",
    ep_address_changed: "ep.err.ep_address_changed", ep_dns_failed: "ep.err.ep_dns_failed", ep_self_target: "ep.err.ep_self_target", ep_cross_origin: "ep.err.ep_cross_origin",
    ep_redirect: "ep.err.ep_redirect", ep_unreachable: "ep.err.ep_unreachable", ep_timeout: "ep.err.ep_timeout", ep_unauthorized: "ep.err.ep_unauthorized",
    ep_http_error: "ep.err.ep_http_error", ep_too_large: "ep.err.ep_too_large", ep_bad_json: "ep.err.ep_bad_json", ep_bad_shape: "ep.err.ep_bad_shape",
    ep_invalid: "ep.err.ep_invalid", ep_confirm_local: "ep.err.ep_confirm_local", ep_protocol: "ep.err.ep_protocol",
    ep_bad_model_meta: "ep.err.ep_bad_model_meta", // (Stage 5.0e: a model's window, output, thinking or price)
  });
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, { ENDPOINT_MAX_MODELS, endpointTypedIds, endpointModels, endpointBody, endpointDiscoverBody, endpointStatus, endpointWindow });
  Object.assign(api, { ENDPOINT_LEVELS, endpointMetaDraft, endpointThinkingOn, endpointMetaOf, endpointMetaSummary });
}
