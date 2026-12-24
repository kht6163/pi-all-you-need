// The page's SSE hub (Stage 8.5c, D423): the one owner of the page's EventSources: the open session's stream, the
// list's own feed and the aux streams (D96: PiP, peek), with what used to sit around them in app.js and two fragments:
// the handlers' table (Stage 3.0r, App.onSse), a stream gone quiet made again (Stage 6.0f, D331, app.d/stream-watch.js)
// and the session's stream resting while the tab is hidden (Stage 5.7f2, D304, app.d/stream-park.js). Transport only:
// what a state draws, what an event does and the device cache's cursor (?have=, web/core/device-cache.ts stream since Stage 8.6b) stay
// with the page, which gives them in `env`. A lib module so the vanilla page has it before itself (PiaynLib.sseHub:
// app.js's head makes the page's one hub; app.js's App.onSse / auxStream / openAux call it, one line each); the React
// side's typed face is web/core/sse.ts.
//
// Pure: `env` injects the browser.
//   env = { open(url) -> EventSource (made when a stream opens: a page that replaced window.EventSource gets its own),
//           now() -> ms, later(fn, ms) -> timer, clear(timer), hidden() -> document.hidden,
//           appHidden() -> the app is not shown (the login form), current() -> the open session's id or null,
//           resume(id) -> { query?, take(msg) -> state | null } | null (the device cache: the stream's ?query and what
//             turns each message into the state to draw),
//           state(s) (a state of the session's stream: the page draws it), down() (the session's stream erred: the
//           page says it is reconnecting), authCheck() (a stream erred: the page asks /api/me, a 401 shows the login),
//           probe(id) -> Promise<"ok"|"missing"|"login"|"error"> (a session's stream refused: "missing"
//             ends it as its `gone` event does, by the server's own word only),
//           report?(what, err) (an aux callback threw), parkMs? (60 s), watch? (a streamWatcher's watch; default lib's),
//           reconnected?() (Stage 11.9i, D593: a page stream opened after one erred — the server may have restarted) }
// The streams (EventSource reconnects by itself: the server's `retry: 1000`, Stage 7.9i; an error only says so):
//   session: openSession(id) closes the one before, opens /api/sessions/<id>/events with resume(id)'s query, gives its
//            messages to resume's take (or parses them) and draws the result, attaches the "session" handlers, closes
//            the list's feed, is watched. closeSession() closes it (session: null).
//   list:    syncList() opens the list's own feed (/api/sessions/events, the "list" handlers) exactly while the app shows
//            and no session stream is there (any, even a closed one: as before), else closes it.
//   watch:   each of the two is watched (lib streamWatcher: 2.5 ping periods quiet, or nothing in its first 10 s): still
//            the page's, it is closed and made again (the session's with its cursor, no sessionOpen; the list's by
//            syncList). Shown again or back online, one that missed 1.5 periods is made again at once.
//   park:    hidden parkMs with the session's stream open, it closes (`parked`: that session) and the list's feed opens;
//            shown again, the same session's stream opens again (with its cursor: only what is new; no sessionOpen).
//            sessionOpened() (a page's open) ends a rest and, hidden, starts the minute; sessionClosed() ends a rest.
//   aux:     lib auxStreamRegistry (at most 2 per tab, "aux_full"), parked and woken with the page.
// Handlers: on(event, fn, { stream: "session" | "list" | "both", order }) (App.onSse; React's bridge sse()). A stream
// takes the handlers of its kind registered when it opens, in ascending order (equal ones in registration order), and
// adds one listener per event name to the real EventSource (a test that dispatches an event on it runs them): each
// handler gets the event (this: the source); one that throws stops no other (thrown again in a microtask, as a
// listener's error is); the same function twice for one event runs once (as addEventListener).

import { STREAM_BACKOFF, STREAM_PARK_MS, auxStreamRegistry } from "./aux-streams";
import { streamWatcher } from "./stream-watch";
const STREAMS = ["session", "list"];
const CLOSED = 2; // EventSource.CLOSED

/** The page's hub (app.js's head makes the one; web/core/sse.ts types it). */
export function sseHub(env: any) {
  const parkMs = env.parkMs ?? STREAM_PARK_MS;
  const watchOf = env.watch ?? streamWatcher({ now: env.now, later: env.later, clear: env.clear }).watch;

  // ---- the handlers' table
  const regs: any[] = []; // sorted by order
  const handlers = (stream: string): any[] => {
    if (!STREAMS.includes(stream)) throw new TypeError(`sse: unknown stream ${stream}`);
    return regs.filter((r) => r.streams.includes(stream));
  };
  function on(event: string, fn: any, { stream = "both", order = 50 }: any = {}): void {
    if (typeof event !== "string" || !event) throw new TypeError("sse: the event must be a non-empty string");
    if (typeof fn !== "function") throw new TypeError(`sse ${event}: not a function`);
    if (stream !== "both" && !STREAMS.includes(stream)) throw new TypeError(`sse ${event}: unknown stream ${stream}`);
    if (!Number.isFinite(order)) throw new TypeError(`sse ${event}: order must be a number`);
    let i = regs.length;
    while (i > 0 && regs[i - 1]!.order > order) i--;
    regs.splice(i, 0, { event, fn, streams: stream === "both" ? STREAMS : [stream], order });
  }
  /** `stream`'s handlers now, in one listener per event name on `source`. */
  function attach(source: any, stream: string): void {
    const by = new Map<string, any[]>();
    for (const r of handlers(stream)) {
      const list = by.get(r.event) ?? [];
      if (!list.includes(r.fn)) list.push(r.fn);
      by.set(r.event, list);
    }
    for (const [event, list] of by) {
      source.addEventListener(event, function (this: any, ev: any) {
        for (const fn of list) {
          try { fn.call(this, ev); } catch (e) { queueMicrotask(() => { throw e; }); }
        }
      });
    }
  }

  // ---- the two page streams and their watches
  let session: any = null, list: any = null;
  let erred = false; // (any page stream's, so a stream made again after it still counts)
  const opened = () => { step = 0; if (erred) { erred = false; env.reconnected?.(); } };
  // (Stage 13.2g) An answer that is not a stream (a proxy's 502 while the server restarts) ends an EventSource for good:
  // no retry by the browser. The page's stream is then made again after the next wait (STREAM_BACKOFF), or at once when
  // the tab shows or is online again; never while the tab is hidden or the login form shows. A 404 too: some proxies
  // answer so while the server is away. (Stage 13.2s) Whether the session was deleted meanwhile (its `gone` came while
  // the stream rested) is asked of the server (probe): only its own word ends the session here, as that event does.
  let dead: any = null; // the page's stream the browser gave up on
  let step = 0, againTimer: any = null;
  function failed(source: any): void {
    erred = true;
    if (source.readyState !== CLOSED || (source !== session && source !== list)) return;
    dead = source;
    if (againTimer != null) env.clear(againTimer);
    againTimer = env.later(again, STREAM_BACKOFF[Math.min(step++, STREAM_BACKOFF.length - 1)]);
    const id = env.current();
    if (source !== session || !id || env.hidden() || env.appHidden()) return;
    Promise.resolve(env.probe(id)).then((status: string) => {
      if (status !== "missing" || source !== session || id !== env.current()) return; // (made again meanwhile: its own failure asks)
      for (const h of handlers("session")) if (h.event === "gone") h.fn.call(source, { type: "gone" });
    }, () => {});
  }
  function again(): void {
    if (!dead || env.hidden() || env.appHidden()) return; // (kept: the tab's show asks again)
    if (againTimer != null) env.clear(againTimer);
    againTimer = null;
    const source = dead, id = env.current();
    dead = null;
    if (source === session) { if (id) openSession(id); }
    else if (source === list) syncList();
  }
  const watches: any = {};
  function watch(source: any, stream: string): void {
    watches[stream]?.w.stop();
    const w = watchOf(source, () => stale(stream, source));
    source.addEventListener("message", () => w.heard()); // (a state: the session's stream's)
    watches[stream] = { source, w };
  }
  function stale(stream: string, source: any): void {
    if (watches[stream]?.source === source) delete watches[stream];
    if (stream === "session") {
      const id = env.current();
      if (source !== session || !id || env.appHidden()) return;
      source.close();
      session = null;
      openSession(id);
    } else {
      if (source !== list) return;
      source.close();
      list = null;
      syncList();
    }
  }
  function back(): void {
    if (env.hidden()) return;
    for (const k of STREAMS) watches[k]?.w.shown();
  }

  function openSession(id: string): void {
    if (session) session.close();
    let via: any = null;
    try { via = env.resume(id) || null; } catch {}
    const have = via && via.query ? `?${via.query}` : "";
    const s = env.open(`/api/sessions/${id}/events${have}`);
    session = s;
    s.onmessage = (ev: any) => { const st = via ? via.take(JSON.parse(ev.data)) : JSON.parse(ev.data); if (st) env.state(st); };
    attach(s, "session");
    syncList(); // (closes the list's own feed: this stream carries its events)
    s.onerror = () => { failed(s); env.down(); return env.authCheck(); };
    s.onopen = opened;
    watch(s, "session");
  }
  function closeSession(): void {
    if (session) session.close();
    session = null;
  }
  function syncList(): void {
    if (session || env.appHidden()) { closeList(); return; }
    if (list && list.readyState !== CLOSED) return;
    if (list) list.close();
    const l = env.open("/api/sessions/events");
    list = l;
    attach(l, "list");
    l.onerror = () => { failed(l); return env.authCheck(); };
    l.onopen = opened;
    watch(l, "list");
  }
  function closeList(): void {
    if (list) list.close();
    list = null;
  }

  // ---- the session's stream rests while the tab is hidden
  let parkTimer: any = null, parked: any = null;
  function park(): void {
    parkTimer = null;
    const id = env.current();
    if (!env.hidden() || !id || !session) return;
    session.close();
    session = null;
    parked = id;
    syncList();
  }
  const startPark = () => { if (parkTimer == null) parkTimer = env.later(park, parkMs); };
  function parkVisibility(): void {
    if (env.hidden()) { startPark(); return; }
    if (parkTimer != null) { env.clear(parkTimer); parkTimer = null; }
    const id = parked;
    parked = null;
    // (the login form over the app, another session opened, or a stream opened meanwhile: nothing to take up)
    if (id && id === env.current() && !session && !env.appHidden()) openSession(id);
  }

  // ---- the aux streams
  const aux = auxStreamRegistry({
    open: env.open, probe: env.probe, later: env.later, clear: env.clear, hidden: env.hidden, report: env.report,
    watch: watchOf, parkMs,
  });

  return {
    on,
    /** The handlers `stream` attaches, as { event, fn, order }, in their order (tests). */
    handlers: (stream: string) => handlers(stream).map(({ event, fn, order }: any) => ({ event, fn, order })),
    openSession, closeSession, syncList, closeList,
    get session() { return session; },
    get list() { return list; },
    park,
    get parked() { return parked; },
    /** A page's open (sessionOpen): a rest ends; hidden, the minute starts. */
    sessionOpened(): void { parked = null; if (env.hidden()) startPark(); },
    /** A page's close (sessionClose): a rest ends. */
    sessionClosed(): void { parked = null; },
    /** document's visibilitychange: the rest, the watches, a stream the browser gave up on, the aux streams. */
    visibility(): void { parkVisibility(); back(); again(); aux.auxVisibility(); },
    /** window's online. */
    online(): void { back(); again(); aux.auxWake(); },
    aux,
  };
}
