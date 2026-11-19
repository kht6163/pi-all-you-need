"use strict";
// OpenAI-compatible endpoints (Stage 4.7q, D229; src/endpoints.ts, public/app.d/endpoints.js): the error codes of
// /api/endpoints, the typed model ids, the body a save sends and an endpoint's one-line status.
(function (root) {
  const api = root.PiaynLib;
  const t = (key, params) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
  api.registerErrors({
    ep_bad_url: "ep.err.ep_bad_url", ep_url_scheme: "ep.err.ep_url_scheme", ep_url_userinfo: "ep.err.ep_url_userinfo", ep_bad_name: "ep.err.ep_bad_name",
    ep_bad_models: "ep.err.ep_bad_models", ep_no_models: "ep.err.ep_no_models", ep_bad_key: "ep.err.ep_bad_key", ep_key_required: "ep.err.ep_key_required",
    ep_too_many: "ep.err.ep_too_many", ep_not_found: "ep.err.ep_not_found", ep_address_denied: "ep.err.ep_address_denied", ep_address_mixed: "ep.err.ep_address_mixed",
    ep_address_changed: "ep.err.ep_address_changed", ep_dns_failed: "ep.err.ep_dns_failed", ep_self_target: "ep.err.ep_self_target", ep_cross_origin: "ep.err.ep_cross_origin",
    ep_redirect: "ep.err.ep_redirect", ep_unreachable: "ep.err.ep_unreachable", ep_timeout: "ep.err.ep_timeout", ep_unauthorized: "ep.err.ep_unauthorized",
    ep_http_error: "ep.err.ep_http_error", ep_too_large: "ep.err.ep_too_large", ep_bad_json: "ep.err.ep_bad_json", ep_bad_shape: "ep.err.ep_bad_shape",
    ep_invalid: "ep.err.ep_invalid", ep_confirm_local: "ep.err.ep_confirm_local", ep_protocol: "ep.err.ep_protocol",
    ep_bad_model_meta: "ep.err.ep_bad_model_meta", // (Stage 5.0e: a model's window, output, thinking or price)
  });

  /** Most model ids one endpoint takes (the server's ENDPOINT_LIMITS.models). */
  const ENDPOINT_MAX_MODELS = 500;
  /** Model ids typed by hand: split at commas, spaces and new lines, each once, in order. */
  function endpointTypedIds(text) {
    const out = [];
    for (const s of String(text == null ? "" : text).split(/[\s,]+/)) if (s && !out.includes(s)) out.push(s);
    return out;
  }
  /**
   * The models a save sends: the picked ones of the list (with their context window), then the typed ones not in it.
   * `found`: [{id, contextWindow?}], `picked`: a Set of ids.
   */
  function endpointModels(found, picked, typed) {
    const list = (Array.isArray(found) ? found : []).filter((m) => m && picked && picked.has(m.id)).map((m) => (m.contextWindow ? { id: m.id, contextWindow: m.contextWindow } : { id: m.id }));
    for (const id of endpointTypedIds(typed)) if (!list.some((m) => m.id === id)) list.push({ id });
    return list;
  }
  /**
   * The body of a save (POST /api/endpoints or /api/endpoints/<id>) from the form's draft: the key only when one was
   * typed, noKey when chosen, allowLocal once the owner confirmed a local address.
   */
  function endpointBody(d) {
    const body = { name: String(d.name || "").trim(), baseUrl: String(d.baseUrl || "").trim(), models: endpointModels(d.found, d.picked, d.typed) };
    if (d.noKey) body.noKey = true;
    else if (String(d.apiKey || "").trim()) body.apiKey = String(d.apiKey).trim();
    if (d.allowLocal) body.allowLocal = true;
    return body;
  }
  /** The body of Find models: the address, the key typed (or none), the saved endpoint whose key may be used. */
  function endpointDiscoverBody(d) {
    const body = { baseUrl: String(d.baseUrl || "").trim() };
    if (d.noKey) body.noKey = true;
    else if (String(d.apiKey || "").trim()) body.apiKey = String(d.apiKey).trim();
    else if (d.id) body.id = d.id;
    if (d.allowLocal) body.allowLocal = true;
    return body;
  }
  /** "Key saved · 3 models · on this machine": an endpoint's status line (never a key, only whether one is saved). */
  function endpointStatus(ep) {
    if (!ep || typeof ep !== "object") return "";
    const parts = [t(`ep.key.${ep.key === "set" || ep.key === "none" ? ep.key : "missing"}`), t("ep.modelsN", { count: Array.isArray(ep.models) ? ep.models.length : 0 })];
    if (ep.net && ep.net !== "public") parts.push(t(`ep.net.${ep.net}`));
    return parts.join(" · ");
  }
  /** A context window as "32K" (thousands) for a model row's hint; "" without one. */
  function endpointWindow(n) {
    return Number.isFinite(n) && n > 0 ? t("ep.ctx", { k: n >= 1000 ? `${Math.round(n / 1000)}K` : String(n) }) : "";
  }
  Object.assign(api, { ENDPOINT_MAX_MODELS, endpointTypedIds, endpointModels, endpointBody, endpointDiscoverBody, endpointStatus, endpointWindow });
})(typeof window !== "undefined" ? window : globalThis);
