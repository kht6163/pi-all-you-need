// The web tools' refusal codes (Stage 12.4h, D637; design .wt/notes/12.4/design-web-tools.md §2.1, §6.2): what the
// settings routes (src/features/webtools.ts) answer, each with its status, and what web_search turns into a sentence
// for the model (src/webtools/search-tool.ts). The page says each as err.<code> (public/i18n). A leaf: no import but
// src/refusal.ts, so ./searxng.ts and the routes both use it.
import { Refusal, refuse } from "../refusal.ts";

export const WEBTOOLS_ERRORS = {
  /** SearXNG's URL: not http(s), user info, too long, a query or fragment. */
  web_bad_url: { status: 400 },
  /** A public SearXNG over http (D637 Q8: https only). */
  web_public_http: { status: 400 },
  /** Not public: the owner confirms (allowLocal) first. */
  web_confirm_local: { status: 409 },
  web_address_denied: { status: 400 },
  web_address_mixed: { status: 400 },
  /** The name no longer resolves to the saved class (save again). */
  web_address_changed: { status: 409 },
  web_self_target: { status: 400 },
  web_dns_failed: { status: 502 },
  /** Web requests are off on this server (PIAYN_WEB_NET). */
  web_net_off: { status: 409 },
  web_searxng_none: { status: 409 },
  web_searxng_failed: { status: 502 },
  web_searxng_json_off: { status: 502 },
  web_searxng_bad_answer: { status: 502 },
  web_searxng_redirect: { status: 502 },
  web_save_failed: { status: 500 },
  // (Stage 12.4l) the renderer (src/webtools/install.ts, src/features/webtools.ts)
  /** No pinned build for this OS and CPU (or no download on this server). */
  web_renderer_no_asset: { status: 409 },
  /** An install's end (GET's renderer.why): the download failed, or its sha256 is not the pinned one. */
  web_renderer_download_failed: { status: 502 },
  web_renderer_hash_mismatch: { status: 502 },
  web_renderer_busy: { status: 409 },
  /** The owner's path: not absolute, or not a runnable file. */
  web_renderer_bad_path: { status: 400 },
  /** Its --version does not start with "obscura ". */
  web_renderer_not_obscura: { status: 400 },
  /** Remove: piayn has not installed it. */
  web_renderer_none: { status: 409 },
} as const;
export type WebtoolsErrorCode = keyof typeof WEBTOOLS_ERRORS;

/** A web tools refusal (English message for logs and curl; the page reads the code). */
export class WebtoolsRefused extends Refusal {
  static override statuses = WEBTOOLS_ERRORS;
  static override mask = "message" as const;
}

/** A refusal of `code` with its table status. */
export const webRefuse = (code: WebtoolsErrorCode, message: string, params?: Record<string, unknown>): WebtoolsRefused => refuse(WebtoolsRefused, code, message, params ? { params } : {});
