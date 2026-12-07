// The fork menu's state and the forks' lineage (Stage 8.6i; was app.d/fork.js, Stage 2.3e–f, and app.js's
// sessionForks). React-free: ./ForkMenu.tsx and ./Lineage.tsx draw from these stores.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { pageStores } from "../../core/stores.ts";

/** The open menu: an answer's Fork ("fork") or a message's Resend / a note's Retry ("resend"). */
export type ForkMenuState = {
  kind: "fork" | "resend";
  /** A note's Retry (its own labels). */
  retry: boolean;
  /** The button that opened it (focus back there; aria-expanded while open). */
  btn: HTMLElement;
  /** The session and the entry it was opened at. */
  sid: string;
  entryId: number;
  /** "Own git worktree" for this fork only (starts on when the session's project gives its new sessions a worktree, Stage 10.3d). */
  worktree: boolean;
  /** "Another model…" expanded in place (the list shows once the models are in). */
  models: boolean;
  /** One more per opening and per expanding (the host focuses the first item once each). */
  n: number;
};
export const forkMenu = createStore<{ menu: ForkMenuState | null }>(() => ({ menu: null }));
let opened = 0;
export const nextN = () => ++opened;

/** session id -> the session it was forked from (POST /fork, /resend, /state), for a fork whose row is not known. */
export type ForkOf = { sessionId: string; entryId?: number; title?: string; gone?: boolean; asked?: boolean };
export const forks = createStore<{ of: Record<string, ForkOf> }>(() => ({ of: {} }));
export function setFork(id: string, f: ForkOf): void {
  forks.setState((s) => ({ of: { ...s.of, [id]: f } }));
}

/** A store write drawn before it returns (the page reads the menu right after), unless called while React renders. */
export function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}
export const current = (): string | null => pageStores().session.getState().sid;
