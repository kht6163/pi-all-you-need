// The open session's actions (Stage 8.6a, D424; design 8.5 §2.3): opening one, taking its states, its end, over the
// `session` store, with no DOM. app.js keeps what they do to the page (the header title, the composer's texts until
// 8.7 C1, the log's drawing until 8.6 T1, the stream) and hands it in as `env`; it reads and writes the data through its
// store-backed globals (STORE_VARS: current, lastState, busy, stick, earlier, ...) and these actions. The React parts
// read the same store (useStore(stores().session, ...)) and hear the open, the state and the close in the hub's one
// ordered list (web/core/lifecycle.ts).
// One instance per page (pageSession, shared by lib.js and the module bundle); a test makes its own with createSession.
import type { StoreApi } from "zustand/vanilla";
import { earlierInitial, pageStores, type SessionState } from "./stores";
import { liveClock } from "../lib/core-tools.ts";
/** (Stage 8.8v) The web/lib names this part reads (env.lib, a test's, stands in for it). */
const LIB: Record<string, any> = { liveClock };

export type SessionEnv = {
  /** (Stage 4.7z, D236) A session another view shows is never a page: true when it took the id (app.js: notAPage). */
  notAPage: (id: string) => boolean;
  /** The header's title for the opening session (`title` given, else the lists' or its own). */
  title: (id: string, title?: string) => void;
  /** Whether the open session's stream is open (not closed): opening it again does nothing. */
  streamOpen: () => boolean;
  /** The composer moves to session `id` (its old text parked): whether it held another session's (8.7 C1's). */
  park: (id: string) => boolean;
  /** The page's parts reset for the session opened (the hub's "sessionOpen" hook, in order). */
  opened: (id: string) => void;
  /** After the parts: the composer's focus (opened: it held another's), the session's stream. */
  focus: (opened: boolean) => void;
  stream: (id: string) => void;
  /** The session's end (gone): the stream closed, the session forgotten everywhere, the notice, the lists again. */
  closeStream?: () => void;
  forget?: (id: string) => void;
  goneNotice?: (id: string) => void;
  syncList?: () => void;
  refresh?: () => void;
  /** web/lib (liveClock); default its named imports, LIB (Stage 8.8v). */
  lib?: () => Record<string, any>;
  now?: () => number;
};

type Item = { type?: string; queued?: boolean; mode?: string; live?: boolean; status?: string };

/** Whether the log already shows progress (a streaming answer, a running tool): the working row then says "Working…".
 * (Stage 13.0e) A round's calls run one at a time, the others pending below the running one: those are looked past. */
export function progressShown(items: readonly Item[]): boolean {
  let i = items.length - 1;
  while (i >= 0 && items[i]!.type === "tool" && items[i]!.status === "pending") i--;
  const last = items[i];
  return !!last && ((last.type === "assistant" && !!last.live && i === items.length - 1) || (last.type === "tool" && last.status === "running"));
}

export function createSession(store: StoreApi<SessionState>, env: SessionEnv) {
  const L = () => (env.lib ? env.lib() : LIB) as Record<string, any>;
  const now = () => (env.now ? env.now() : Date.now());
  const get = () => store.getState();
  const set = (p: Partial<SessionState>) => store.setState(p);
  const s = {
    /**
     * Opens session `id` (app.js openSession): a session another view shows stays out; the title; the open one with its
     * stream stays as it is; else the composer moves, the id and a new generation, the parts reset (sessionOpen), the
     * focus, the stream. Whether it opened.
     */
    open(id: string, title?: string): boolean {
      id = String(id);
      if (env.notAPage(id)) return false;
      env.title(id, title);
      if (get().sid === id && env.streamOpen()) return false; // already open: no second stream
      const opened = env.park(id);
      set({ sid: id, gen: get().gen + 1 });
      env.opened(id);
      env.focus(opened);
      env.stream(id);
      return true;
    },
    /** The open generation now: an answer asked under it is the open session's while fresh(n). */
    ask: (): number => get().gen,
    fresh: (n: number): boolean => get().gen === n,
    /**
     * A state to draw (app.js render's data part; cached: the device's copy, drawn before the stream answered, which
     * nothing else follows): the queued count, the compaction, the working row's clock, what the log shows. A live one
     * is the open session's last state [lastState]. Returns the items done (before the queued ones) and whether the
     * working row shows.
     */
    take(state: { items: Item[]; busy?: boolean; compacting?: boolean; live?: unknown }, cached = false): { done: Item[]; working: boolean } {
      const items = state.items;
      const qi = items.findIndex((i) => i.queued);
      const done = qi < 0 ? items : items.slice(0, qi);
      const compacting = !!state.compacting;
      const working = !!state.busy || compacting;
      const cur = get();
      // the row's start: the server's (the run task's start), else when this tab first saw the row
      const liveSeen = !working ? undefined : cur.liveSeen ?? now();
      // the clock once per arriving state: a re-render of the same state (a locale switch) keeps it, since its live.now is
      // only the server's time when the state arrived
      let { liveNow, liveFor } = cur;
      if (state !== liveFor) { liveFor = state; liveNow = L().liveClock(state.live, now(), liveSeen); }
      const p: Partial<SessionState> = {
        queuedCount: items.filter((i) => i.queued && i.mode !== "write").length,
        compacting, liveActive: progressShown(done), liveSeen, liveNow, liveFor, drawn: state, cached,
      };
      if (!cached && cur.sid) p.state = state;
      set(p);
      return { done, working };
    },
    /** The open session's stream said it is gone (deleted here or in another tab): as a 404, never the login form. */
    gone(): void {
      const id = get().sid;
      env.closeStream?.();
      if (id) { env.forget?.(id); env.goneNotice?.(id); }
      else env.syncList?.();
      env.refresh?.();
    },
    /** Opening another: the old one's state and queue go (the new one's state brings its own). */
    opening(): void { set({ state: null, drawn: null, cached: false, queuedCount: 0 }); },
    /** The open one closed: no session. */
    closed(): void { set({ sid: null, state: null, drawn: null, cached: false }); },
    /** Nothing works any more (closed). */
    idle(): void { set({ busy: false, compacting: false, queuedCount: 0 }); },
    /** The log follows new output, or stops (the reader scrolled up). */
    setStick(on: boolean): void { if (get().stick !== on) set({ stick: on }); },
    /** The loaded earlier history, emptied for session `sid` (or none). */
    resetEarlier(sid: string | null): void { set({ earlier: earlierInitial(sid) }); },
    /** The earlier history changed: a new object with `patch` (never changed in place). */
    patchEarlier(patch: Partial<SessionState["earlier"]>): void { set({ earlier: { ...get().earlier, ...patch } }); },
  };
  return s;
}

export type Session = ReturnType<typeof createSession>;

const KEY = "__piaynPageSession";
/**
 * The page's one session (lib.js makes it for app.js, with app.js's page effects; the module bundle gets the same
 * object). `env` is taken by the first call only.
 */
export function pageSession(env?: SessionEnv): Session {
  const g = globalThis as unknown as Record<string, Session | undefined>;
  const had = g[KEY];
  if (had) return had;
  if (!env) throw new Error("pageSession: the page's session is not made yet");
  return (g[KEY] = createSession(pageStores().session, env));
}
