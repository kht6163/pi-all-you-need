// The route (Stage 8.1d, D415; design 8.0 §3.6): the hash as today (#<session id>, #settings/<tab>), read by
// components with useHash. app.js still writes it (syncHash, openSettings); this only reads.
import { useSyncExternalStore } from "react";

export type Route = { kind: "session"; id: string } | { kind: "settings"; tab: string } | { kind: "home" };

/**
 * The route a hash names: "#12" a session, "#settings/<tab>" settings (the tab as written; lib settingsRoute maps an
 * unknown one to providers), "#settings" and the old "#provider" settings > providers, anything else home.
 */
export function parseHash(hash: string): Route {
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  if (/^\d+$/.test(h)) return { kind: "session", id: h };
  if (h === "provider" || h === "settings") return { kind: "settings", tab: "providers" };
  if (h.startsWith("settings/")) return { kind: "settings", tab: h.slice(9) };
  return { kind: "home" };
}

function subscribe(f: () => void): () => void {
  addEventListener("hashchange", f);
  addEventListener("popstate", f); // replaceState/pushState send no hashchange; app.js's history moves do send popstate
  return () => { removeEventListener("hashchange", f); removeEventListener("popstate", f); };
}
const hash = () => location.hash;

/** location.hash, re-rendering when it changes. */
export function useHash(): string {
  return useSyncExternalStore(subscribe, hash, () => "");
}
