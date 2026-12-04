// The queue as React (Stage 8.6g; design 8.5 §4.3 T2): the queue bar above the composer (QueueBar.tsx in #queue-bar:
// the held group, was public/app.d/held.js, and the send mode's row, was index.html's markup and app.js syncComposer's
// lines) and a queued message's own part in its bubble (Queued.tsx, was app.js's queue block: withdraw, queuedActions,
// toggleQueued, moveQueued, takeQueued, queuedAct and #log's Esc and click handlers for them). fillUser asks for the
// part with bridgeCall("queuedPart", n, item) and puts it where its queued block was (no hook: the host drew it). The
// held group's hooks (state 161, sessionOpen 141, sessionClose 171, relocalize 301) are gone: it reads the session store.
import { mountComponentNow, mountNow, provide, registerIsland } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { QueueBar } from "./QueueBar.tsx";
import { QueuedPart, type QueuedItem } from "./Queued.tsx";

registerIsland("queue:bar", QueueBar);

/** A queued message's part for fillUser (drawn now: fillUser puts it in and keeps a focused control by its data-qkey). */
function queuedPart(n: HTMLElement, item: QueuedItem): HTMLElement {
  const host = document.createElement("div");
  host.className = "q-host";
  mountComponentNow(host, QueuedPart, { n, item });
  return host;
}
provide("queuedPart", queuedPart);

if (legacy().on) {
  const bar = document.getElementById("queue-bar");
  if (bar) mountNow(bar, "queue:bar");
}
