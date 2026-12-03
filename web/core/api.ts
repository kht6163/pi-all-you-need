// Server calls from the React parts (Stage 8.1d, D415). While app.js lives, its api() is used (one place handles a
// 401 by showing the login and throws Error("unauthorized")); a component test sets its own with setApi.
import { legacy } from "./globals.ts";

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

/** GET (or init's method) path: the parsed JSON; throws on a failure ("unauthorized" on 401). */
export function api(path: string, init?: RequestInit): Promise<unknown> {
  const f = own ?? legacy().api ?? plain;
  return f(path, init);
}
