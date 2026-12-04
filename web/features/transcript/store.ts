// The log's own store (Stage 8.6d): `rev`, one more on each draw (app.js render: a state taken, or the same state drawn
// again for a language switch or a new day — the rows' signatures carry the locale and the day). What the log shows is
// the session store's (drawn, compacting, liveActive, earlier); this only says "draw now".
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";

export const transcriptStore = createStore<{ rev: number }>(() => ({ rev: 0 }));

/**
 * The log drawn before this returns (the hub's state handlers, find and the e2e read its rows at once): `take` runs (the
 * session store gets the state) and the log draws in one synchronous React render. Not from inside a React render.
 */
export function drawNow<T>(take: () => T): T {
  let out!: T;
  flushSync(() => {
    out = take();
    transcriptStore.setState((s) => ({ rev: s.rev + 1 }));
  });
  return out;
}
