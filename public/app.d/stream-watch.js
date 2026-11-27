// ---- the page's own streams gone quiet are made again (Stage 6.0f, D331; after pi-pocket (MIT) 0.30.0 fdd0bd2a /
// a305b52e / 0860fde3 / 686bcef5): a half-open stream (a network change, a short sleep) never errs, so the open session
// and the list kept an old state until a reload. Each stream the page opens (hook "streamOpen": openStream's, the open
// session's; syncListFeed's, the list's own feed) is watched by the page's one watcher (App.streamWatch, lib.d/
// stream-watch.js; the aux streams have theirs in their registry): its pings and its states are heard; nothing for 2.5
// ping periods (or nothing at all in its first 10 s), or back from the background with 1.5 periods missed, and it is
// closed and the same stream opens again: the open session's by openStream (with the device cache's ?have= cursor, as
// after a hidden tab's rest, app.d/stream-park.js: only what is new comes; no sessionOpen), the list's by syncListFeed.
// Only while it is still the page's: not once another session's stream replaced it, the page shows the login form, no
// session is open, or its owner closed it (logout, gone, a rest).
const streamWatches = {}; // stream ("session" | "list") -> { source, w }: the newest of each
/** A new stream of the page: watched (the one it replaced no longer). */
function streamWatchOpen(source, stream) {
  if (streamWatches[stream]) streamWatches[stream].w.stop();
  const w = App.streamWatch(source, () => streamWatchStale(stream, source));
  source.addEventListener("message", () => w.heard()); // (a state: the session's stream's)
  streamWatches[stream] = { source, w };
}
/** A watched stream went quiet: still the page's, it closes and the same stream opens again. */
function streamWatchStale(stream, source) {
  if (streamWatches[stream] && streamWatches[stream].source === source) delete streamWatches[stream];
  if (stream === "session") {
    if (source !== events || !current || $("app").hidden) return;
    source.close();
    events = null;
    openStream(current);
  } else {
    if (source !== listEvents) return;
    source.close();
    listEvents = null;
    syncListFeed();
  }
}
/** Shown again or back online: a stream that missed 1.5 ping periods meanwhile (a frozen page's timers did not run) is made again at once. */
function streamWatchBack() {
  if (document.hidden) return;
  for (const k of ["session", "list"]) if (streamWatches[k]) streamWatches[k].w.shown();
}
App.on("streamOpen", streamWatchOpen, 14);
document.addEventListener("visibilitychange", streamWatchBack);
addEventListener("online", streamWatchBack);
