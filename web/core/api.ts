// Server calls from the React parts (Stage 8.1d, D415). The page's api() is used (one place handles a 401 by showing
// the login and throws Error("unauthorized"); web/core/page-ref.ts, a test's stand-in page first); a component test sets its
// own with setApi. (Stage 8.8p) Without a page, a component test never reaches the network: tests/helpers/web.ts sets
// setApiBase to a fake that throws (design 8.8 §4 "test stand-in seam").
import { page } from "./page-ref.ts";

export type Api = (path: string, init?: RequestInit) => Promise<unknown>;

let own: Api | null = null;

/** A test's fake (null: back to the page's). */
export function setApi(f: Api | null): void { own = f; }

async function plain(path: string, init?: RequestInit): Promise<unknown> {
  const r = await fetch(path, { credentials: "same-origin", ...init });
  if (r.status === 401) throw new Error("unauthorized");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

let base: Api = plain;
/** Test only: what answers when neither a fake nor the page's api is there (null: fetch). */
export function setApiBase(f: Api | null): void { base = f ?? plain; }

/** GET (or init's method) path: the parsed JSON; throws on a failure ("unauthorized" on 401). */
export function api(path: string, init?: RequestInit): Promise<unknown> {
  const f = own ?? (page.has("api") ? page.api : undefined) ?? base;
  return f(path, init);
}
