"use strict";
// A stream gone quiet is made again (Stage 6.0f, D331; after pi-pocket (MIT) 0.30.0 fdd0bd2a / a305b52e / 0860fde3 /
// 686bcef5, web/store.js streamEvents). An event stream can go half-open (a network change, a short sleep of a laptop
// or a phone, a proxy that dropped it) without the browser's EventSource ever saying so: no error, no more events, and
// the tab showed an old state until a reload. The server pings each stream with a named event the page sees (`event:
// ping`, data {"every": <ms>}) as it opens and every period after (src/server.ts SSE_PING). A watch, made for each new
// stream by its owner (the open session's and the list's: app.d/stream-watch.js; an aux stream's: lib.d/aux-streams.js),
// calls its `stale(why)` once:
//   "first": nothing at all came within STREAM_FIRST_MS of the watch (10 s, times the streams in a row that heard
//            nothing, at most STREAM_FIRST_TRIES): stuck before it began;
//   "quiet": nothing came for STREAM_QUIET (2.5) ping periods (looked at every period; with the period known from an
//            earlier stream, a new one that hears nothing ends so too, and counts as one that heard nothing);
//   "back":  shown() (the tab shows again) finds nothing came for STREAM_BACK (1.5) periods.
// The owner closes it and opens the same stream again (the session's with its ?have= cursor: only what is new comes).
// A watch hears the stream's pings itself and whatever its owner tells it (heard(): a state); the period is the
// server's (the last ping's `every`), kept by the watcher for the next stream, so one that dies before its first ping
// is watched too; a ping without a period is heard and leaves it. A stream the browser or its owner closed (readyState
// CLOSED) is not the watch's: it ends quietly (its owner's own handlers decide). Pure: `env` injects the clock.
(function (root) {
  const api = root.PiaynLib;
  /** A new stream that hears nothing at all this long (times the tries) is made again. */
  const STREAM_FIRST_MS = 10000;
  const STREAM_FIRST_TRIES = 6;
  /** Ping periods of silence after which a stream is made again: watched, and when the tab shows again. */
  const STREAM_QUIET = 2.5, STREAM_BACK = 1.5;
  const CLOSED = 2; // EventSource.CLOSED
  /**
   * streamWatcher(env): env = { now() -> ms, later(fn, ms) -> timer, clear(timer) }. One for the page (its period is
   * the server's, its count of streams in a row that heard nothing is the page's: any stream that hears resets it).
   * Returns { watch(source, stale) -> { heard(), shown(), stop() }, period() -> ms (0: none heard yet) }.
   */
  function streamWatcher(env) {
    let period = 0; // the server's ping period (ms), from the last ping that named one
    let stalls = 0; // streams in a row that heard nothing at all
    function watch(source, stale) {
      let heardAt = env.now(), any = false, done = false, quietT = null, firstT = null;
      const silent = (n) => period > 0 && env.now() - heardAt > period * n;
      const stop = () => {
        if (done) return;
        done = true;
        if (quietT != null) env.clear(quietT);
        if (firstT != null) env.clear(firstT);
        quietT = firstT = null;
        try { source.removeEventListener("ping", onPing); } catch {}
      };
      const closed = () => source.readyState === CLOSED;
      const end = (why) => {
        if (done) return;
        const mine = !closed();
        stop();
        if (!mine) return; // (closed by the browser or its owner: theirs; it does not count as a stall either)
        if (!any) stalls++;
        stale(why);
      };
      const arm = () => {
        if (quietT != null) env.clear(quietT);
        quietT = period > 0 ? env.later(look, period) : null;
      };
      function look() {
        quietT = null;
        if (done) return;
        if (closed()) stop();
        else if (silent(STREAM_QUIET)) end("quiet");
        else arm();
      }
      const heard = () => {
        if (done) return;
        heardAt = env.now();
        if (any) return;
        any = true;
        stalls = 0;
        if (firstT != null) env.clear(firstT);
        firstT = null;
      };
      function onPing(ev) {
        heard();
        let every = 0;
        try { every = Number(JSON.parse(ev.data).every); } catch {}
        if (!done && Number.isFinite(every) && every > 0 && every !== period) { period = every; arm(); }
      }
      source.addEventListener("ping", onPing);
      firstT = env.later(() => { firstT = null; if (!any) end("first"); }, STREAM_FIRST_MS * Math.min(stalls + 1, STREAM_FIRST_TRIES));
      arm();
      return { heard, shown: () => { if (!done && silent(STREAM_BACK)) end("back"); }, stop };
    }
    return { watch, period: () => period };
  }
  Object.assign(api, { streamWatcher, STREAM_FIRST_MS, STREAM_QUIET, STREAM_BACK });
})(typeof window !== "undefined" ? window : globalThis);
