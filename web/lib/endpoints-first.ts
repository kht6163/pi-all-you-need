// (Stage 8.8w2, D432) What the first screen takes of endpoints.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of endpoints.ts (a chunk takes a module whole); endpoints.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerErrors } from "./core-errors";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

// ---- a model's meta (Stage 5.0f; the server's rules: src/endpoints.ts modelsOf, Stage 5.0e, D264) ----
/** Pi's thinking levels in order; turning thinking on picks these, each sending its own name (off: nothing). */
export const ENDPOINT_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
/** "Key saved · 3 models · on this machine": an endpoint's status line (never a key, only whether one is saved). */
export function endpointStatus(ep: any) {
  if (!ep || typeof ep !== "object") return "";
  const parts = [t(`ep.key.${ep.key === "set" || ep.key === "none" ? ep.key : "missing"}`), t("ep.modelsN", { count: Array.isArray(ep.models) ? ep.models.length : 0 })];
  if (ep.net && ep.net !== "public") parts.push(t(`ep.net.${ep.net}`));
  return parts.join(" · ");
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

/** (Stage 8.8w2) index.ts's install: the registrations (endpoints.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
