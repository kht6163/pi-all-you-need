// Server calls from the React parts (Stage 8.1d, D415). The page's api() is used (one place handles a 401 by showing
// the login and throws Error("unauthorized"); web/core/page-ref.ts, a test's stand-in page first); a component test sets its
// own with setApi. (Stage 8.8p) Without a page, a component test never reaches the network: tests/helpers/web.ts sets
// setApiBase to a fake that throws (design 8.8 §4 "test stand-in seam").
import { page } from "./page-ref.ts";

export type Api = (path: string, init?: RequestInit) => Promise<unknown>;

let own: Api | null = null;

/** A test's fake (null: back to the page's). */
export function setApi(f: Api | null): void { own = f; }

/**
 * (Stage 8.8s, D434) A successful answer's body: its JSON; null for an empty 204 / 205 (no route gives one to api()
 * today: src/features/files.ts's 204s are read with fetch). A 2xx whose body is not JSON (or is cut while it is read: a
 * page reload, a proxy) throws Error + code "bad_json" (err.bad_json) instead of standing in a {}: a caller met it as an
 * empty answer (Stage 8.6c's design list) or broke on it (Changes' c.piOnly.length).
 */
export async function okBody(res: Response): Promise<unknown> {
  let text: string;
  try { text = await res.text(); } catch { throw badJson(res.status); }
  if ((res.status === 204 || res.status === 205) && !text) return null;
  try { return JSON.parse(text); } catch { throw badJson(res.status); }
}
function badJson(status: number): Error {
  return Object.assign(new Error(`the server's answer (${status}) was not JSON`), { code: "bad_json" });
}

async function plain(path: string, init?: RequestInit): Promise<unknown> {
  const r = await fetch(path, { credentials: "same-origin", ...init });
  if (r.status === 401) throw new Error("unauthorized");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return okBody(r);
}

let base: Api = plain;
/** Test only: what answers when neither a fake nor the page's api is there (null: fetch). */
export function setApiBase(f: Api | null): void { base = f ?? plain; }

/**
 * (Stage 11.6c, RV2) The newest answer only, for a state that two GETs (or a GET and a write) can set: `const fresh =
 * l.ask()` when a GET starts; its answer is taken while fresh() - no GET asked later, no bump() (a write's answer taken:
 * the GETs asked before it read the old state) since.
 */
export function latest(): { ask(): () => boolean; bump(): void } {
  let n = 0;
  return { ask() { const my = ++n; return () => my === n; }, bump() { n++; } };
}

/** GET (or init's method) path: the parsed JSON (null: an empty 204); throws on a failure ("unauthorized" on 401, code "bad_json" for a 2xx that is not JSON). */
export function api(path: string, init?: RequestInit): Promise<unknown> {
  // (Stage 11.7v) not to the session this tab deletes (but its delete): a state or event heard before its `gone` (the
  // changes count, a panel's reload) would land after the delete, a 404 - the code says so without asking
  const del = page.deletingNow();
  if (del && path.startsWith(`/api/sessions/${del}/`) && path !== `/api/sessions/${del}/delete`) return Promise.reject(Object.assign(new Error("the session is being deleted"), { code: "session_deleting" }));
  const f = own ?? (page.has("api") ? page.api : undefined) ?? base;
  return f(path, init);
}
