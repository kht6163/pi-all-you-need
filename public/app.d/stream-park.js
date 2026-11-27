// ---- the open session's stream rests while the tab is hidden (Stage 5.7f2, D304; review R8 P11): as the panels' aux
// streams do (D96, lib aux-streams.js STREAM_PARK_MS, a minute). Hidden that long, the session's stream closes and the
// list's own feed opens (syncListFeed): its `sessions` events keep the rows, the tab's count and the favicon, as for any
// session not open. Shown again, the same session's stream opens again by itself (openStream, app.js), with the device
// cache's cursor (?have=, app.d/device-cache.js): the server sends only what is new, the log's nodes, the folded cards,
// the scroll and the composer stay as they were; no sessionOpen. What the session's stream alone carried comes back with
// it: a background task's output (the open handler reads it again), a deletion meanwhile (the server's gone), a logout
// (the list's feed has its own). Meanwhile no state is pushed, drawn or stored for the hidden tab.
const { STREAM_PARK_MS } = window.PiaynLib;
let streamParkTimer = null; // the minute's timer while the tab is hidden
let streamParked = null; // the session whose stream rests (its stream closed by streamPark)
/** The minute is up: still hidden with the session's stream open, the stream closes and the list's feed takes over. */
function streamPark() {
  streamParkTimer = null;
  if (!document.hidden || !current || !events) return;
  events.close();
  events = null;
  streamParked = current;
  syncListFeed();
}
/** Hidden: the minute starts (once). Shown: it stops, and a resting stream of the open session opens again. */
function streamParkVisibility() {
  if (document.hidden) {
    if (streamParkTimer == null) streamParkTimer = setTimeout(streamPark, STREAM_PARK_MS);
    return;
  }
  if (streamParkTimer != null) { clearTimeout(streamParkTimer); streamParkTimer = null; }
  const id = streamParked;
  streamParked = null;
  // (the login form over the app, another session opened, or a stream opened meanwhile: nothing to take up)
  if (id && id === current && !events && !$("app").hidden) openStream(id);
}
document.addEventListener("visibilitychange", streamParkVisibility);
// an open (openSession: its own stream) ends a rest; opened while hidden, its minute starts
App.on("sessionOpen", () => { streamParked = null; if (document.hidden && streamParkTimer == null) streamParkTimer = setTimeout(streamPark, STREAM_PARK_MS); }, 81);
App.on("sessionClose", () => { streamParked = null; }, 11);
