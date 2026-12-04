// (Stage 8.9a, D437) web/lib/core.ts's provider pages' helpers (base URLs, provider errors, sign-in flows, model
// lists): none of it is on the first screen (a pane's or a lazy chunk's; the bundle keeps a module whole in one chunk,
// so the first screen's helpers are in other core-*.ts modules). core.ts holds the lib's window, the export object and
// the i18n lookup (t); each core-*.ts's install puts its names on PiaynLib (web/lib/index.ts, tests only).
import { t } from "./core";
import { fmtContext, hasCodeTag, lower, has } from "./core-models";
import { relTime, daysAgo, clock } from "./core-sessions";
// ---- provider page ---------------------------------------------------------------------------------------------------
/**
 * The CLIProxyAPI base address as the server stores it (src/provider.ts normalizeBaseUrl, same rule): http(s) only,
 * no user:pass@, query or fragment; trailing "/" and "/v1" dropped. -> {ok:true, url} | {ok:false, code:"invalid_url"}.
 */
export function normalizeBaseUrl(raw: any) {
  const bad = { ok: false, code: "invalid_url" };
  const t = String(raw ?? "").trim();
  if (!t || t.length > 2048 || /\s/.test(t) || t.includes("?") || t.includes("#")) return bad;
  let u;
  try { u = new URL(t); } catch { return bad; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname || u.username || u.password || u.search || u.hash) return bad;
  let path = u.pathname.replace(/\/+$/, "");
  if (path.endsWith("/v1")) path = path.slice(0, -3).replace(/\/+$/, "");
  return { ok: true, url: `${u.origin}${path}` };
}
// Provider error codes with a text of their own ("pv.err.<code>"). The server sends a stable code (plus params where
// the text needs them) and an English message; the code's localized text wins, the message is only for unknown codes.
const PROVIDER_ERRORS = new Set(["invalid_url", "key_required", "bad_key", "unreachable", "timeout", "unauthorized", "redirect", "http_error", "too_large", "bad_json", "bad_shape", "empty", "busy", "unconfigured", "managed_externally", "model_pinned", "unknown_model", "fs", "network"]);
/**
 * Text for a provider error: the code's localized text (params: {status} for http_error, {seconds} for timeout,
 * {baseChanged} for key_required, {model} for model_pinned), else the server's message, else a generic line naming the code.
 */
export function providerErrorText(code: any, message?: any, params?: any) {
  const p = params && typeof params === "object" ? params : {};
  if (typeof code === "string" && PROVIDER_ERRORS.has(code)) {
    if (code === "http_error" && p.status) return t("pv.err.http_error_status", { status: String(p.status) });
    if (code === "key_required" && p.baseChanged) return t("pv.err.key_required_base");
    if (code === "model_pinned" && p.model) return t("pv.err.model_pinned_to", { model: String(p.model) });
    if (code === "timeout") return t("pv.err.timeout", { seconds: Number(p.seconds) > 0 ? Number(p.seconds) : 15 });
    return t(`pv.err.${code}`);
  }
  if (message) return String(message);
  return t("pv.err.generic", { code: code || t("error.unknown") });
}
/** Localized text of a success warning ({warningCode, warningParams} from the server), else its English warning. */
export function providerWarningText(res: any) {
  if (!res) return "";
  const code = res.warningCode, p = res.warningParams || {};
  if (code === "short_key") return t("pv.warn.short_key", { min: Number(p.min) || 0 });
  if (code === "thinking_unused") return t("pv.warn.thinking_unused", { level: String(p.level || "") });
  return res.warning ? String(res.warning) : "";
}
/**
 * What a list fetch changed (POST /api/provider[/refresh] added / removed, Stage 2.5v): "2 added, 1 removed", "no
 * changes", or "" when the response has no counts (a first save, an older server).
 */
export function listChangesText(res: any) {
  const n = (v: any) => (Number.isInteger(v) && v >= 0 ? v : undefined);
  const added = n(res && res.added), removed = n(res && res.removed);
  if (added === undefined || removed === undefined) return "";
  return added || removed ? t("pv.changes", { added, removed }) : t("pv.noChanges");
}
export function modelTags(m: any) {
  return [fmtContext(m.contextWindow), m.vision ? t("pv.tag.vision") : "", m.reasoning ? t("pv.tag.reasoning") : "", hasCodeTag(m) ? t("model.tag.codeMode") : "", m.hidden ? t("pv.tag.hidden") : ""].filter(Boolean);
}
/** Settings > Models' code mode values (src/codemode.ts CODE_MODES). */
export const CODE_MODES = ["off", "on", "only", "auto"];
/**
 * Groups by owner (alphabetical; "other" for none, last), server order inside each; models marked hidden (image / voice /
 * video, not for chat) go into one last group, omitted when empty.
 */
export function groupModels(models: any) {
  const by = new Map(), hidden = [];
  for (const m of models || []) {
    if (m.hidden) { hidden.push(m); continue; }
    const o = m.ownedBy && m.ownedBy !== "unknown" ? m.ownedBy : "";
    if (!by.has(o)) by.set(o, []);
    by.get(o).push(m);
  }
  const owners = [...by.keys()].filter((o) => o).sort();
  if (by.has("")) owners.push("");
  const out = owners.map((o) => ({ owner: o, label: o || t("pv.group.other"), models: by.get(o), hidden: false }));
  if (hidden.length) out.push({ owner: "", label: t("pv.group.hidden"), models: hidden, hidden: true });
  return out;
}
/** Ids of the models matching every word of the query (id, name, owner; case-insensitive); "" keeps all. Linear. */
export function filterModels(models: any, query: any) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const keep = new Set<string>();
  for (const m of models || []) {
    const hay = `${m.id} ${m.name || ""} ${m.ownedBy || ""}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) keep.add(m.id);
  }
  return keep;
}
export function modelLabel(id: any, models: any) {
  if (!id) return t("model.unset");
  const m = (models || []).find((x: any) => x.id === id);
  return (m && m.name) || id;
}
/** Changes only when the list itself changes (then the rows are rebuilt; otherwise only filtered / re-marked). */
export function modelsSig(models: any) {
  return `${(models || []).length}:${(models || []).map((m: any) => `${m.id}\u0000${m.name}\u0000${m.ownedBy}\u0000${m.hidden ? 1 : 0}`).join("\u0001")}`;
}
/** Status lines of the page from GET /api/provider (which never holds the key, only whether one is stored). */
export function providerStatus(p: any, now = Date.now()) {
  p = p || {};
  const count = Number(p.modelCount) || 0;
  let meta, level = "ok";
  if (!count) { meta = t("pv.notFetched"); level = p.status === "error" ? "error" : "warn"; }
  else {
    const when = p.fetchedAt ? relTime(p.fetchedAt, now) : "";
    // yesterday has its own wording ("loaded yesterday at 11:20 PM", not "loaded Yesterday 11:20 PM")
    const fetched = !when ? "" : when === t("time.justNow") ? t("pv.fetchedJustNow")
      : daysAgo(p.fetchedAt, now) === 1 ? t("pv.fetchedYesterday", { time: clock(new Date(p.fetchedAt)) })
      : t("pv.fetchedAgo", { time: when });
    meta = t("pv.count", { count }) + (fetched ? ` · ${fetched}` : "");
    if (p.lastError) { meta += ` · ${t("pv.usingLastGood")}`; level = "warn"; }
    if (p.status === "error") level = "error";
  }
  const keyHint = p.source === "env" ? t("pv.keyHintEnv", { name: p.envVar || "" }) : p.keyStored ? t("pv.keyHintStored") : t("pv.keyHintNew");
  return { level, meta, keyHint, keyPlaceholder: p.keyStored ? t("pv.keyPlaceholderStored") : t("pv.keyPlaceholder") };
}
export function lockText(source: any, model: any) {
  if (source === "flag") return t("pv.lockFlag", { model: String(model) });
  if (source === "env") return t("pv.lockEnv", { model: String(model) });
  return "";
}
export function sendBlockReason(ready: any) { return ready ? "" : t("send.blockReason"); }
/** CLIProxyAPI (kind custom) first, then needs sign-in, then configured, then by name. A sorted copy. */
export function sortProviders(rows: any) {
  const rank = (r: any) => (r.kind === "custom" ? 0 : r.needsSignIn ? 1 : r.configured ? 2 : 3);
  return [...(rows || [])].sort((a, b) => rank(a) - rank(b) || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
}
/** Rows matching every word of the query (id, name, sign-in label; case-insensitive); "" keeps all. Linear. */
export function filterProviders(rows: any, query: any) {
  const words = lower(query).split(/\s+/).filter(Boolean);
  return (rows || []).filter((r: any) => {
    const hay = lower(`${r.id} ${r.name} ${r.oauth ? r.oauth.label : ""} ${r.kind === "custom" ? "custom proxy" : ""}`);
    return words.every((w) => hay.includes(w));
  });
}
/** Where a configured provider's credential comes from, as shown text (a variable NAME at most, never a value). */
export function providerSourceText(row: any) {
  if (!row) return "";
  if (row.source === "stored") return t(row.authType === "oauth" ? "prov.source_oauth" : "prov.source_stored");
  if (row.source === "env") return t("prov.source_env", { name: String(row.sourceLabel || "") });
  if (row.source === "ambient") return t("prov.source_ambient");
  return "";
}
/** Status of a row: tone ok | warn | none, its text, and whether this page can log it out (stored here only). */
export function providerRowStatus(row: any) {
  row = row || {};
  const stored = row.source === "stored";
  const envManaged = !!row.configured && (row.source === "env" || row.source === "ambient");
  if (row.needsSignIn) return { tone: "warn", text: t("prov.needs_sign_in"), canLogout: stored, envManaged };
  if (row.configured) {
    const src = providerSourceText(row);
    return { tone: "ok", text: src ? t("prov.signed_in", { source: src }) : t("prov.configured"), canLogout: stored, envManaged };
  }
  return { tone: "none", text: t("prov.not_configured"), canLogout: false, envManaged: false };
}
/**
 * The subscription's own name for the sign-in button: pi-ai labels are "Sign in with ChatGPT", "Anthropic (Claude
 * Pro/Max)" or plain names; the button text supplies "Sign in with" in the UI language.
 */
export function oauthLabel(row: any) {
  let l = String((row && row.oauth && row.oauth.label) || (row && row.name) || "").trim();
  l = l.replace(/^sign in with\s+/i, "");
  const name = String((row && row.name) || "");
  if (name && l.startsWith(`${name} (`) && l.endsWith(")")) l = l.slice(name.length + 2, -1);
  return l || name;
}
export const signInText = (row: any) => t("prov.sign_in", { label: oauthLabel(row) });
/** How long typed letters keep adding to a type-ahead jump (ms; pi-pocket (MIT) web/sheets/folder.js uses 800). */
export const TYPE_AHEAD_MS = 800;
/**
 * Type-ahead in a list (the folder picker): `key` added to the text typed within TYPE_AHEAD_MS (prev: the last
 * result, or null), case-insensitive; index is the first name starting with the text, -1 for none.
 * Returns { text, at, index } (keep it as the next prev).
 */
export function typeAhead(prev: any, key: any, now: any, names: any) {
  const text = (prev && now - prev.at >= 0 && now - prev.at < TYPE_AHEAD_MS ? prev.text : "") + String(key).toLowerCase();
  const index = (names || []).findIndex((n: any) => String(n).toLowerCase().startsWith(text));
  return { text, at: now, index };
}
/** The flow card's text for a finished-with-error sign-in: the code's text, else the generic failure. */
export function flowErrorText(code: any) { return typeof code === "string" && has(`err.${code}`) ? t(`err.${code}`) : t("err.login_failed"); }

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { normalizeBaseUrl, providerErrorText, providerWarningText, listChangesText, modelTags, CODE_MODES,
    groupModels, filterModels, modelLabel, modelsSig, providerStatus, lockText, sendBlockReason });
  Object.assign(api, { sortProviders, filterProviders, providerSourceText, providerRowStatus, oauthLabel, signInText,
    TYPE_AHEAD_MS, typeAhead, flowErrorText });
}
