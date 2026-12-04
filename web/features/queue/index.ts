// The queue as React (Stage 8.6g; design 8.5 §4.3 T2): the queue bar above the composer (QueueBar.tsx in #queue-bar:
// the held group, was public/app.d/held.js, and the send mode's row, was index.html's markup and app.js syncComposer's
// lines) and a queued message's own part in its bubble (Queued.tsx, was app.js's queue block: withdraw, queuedActions,
// toggleQueued, moveQueued, takeQueued, queuedAct and #log's Esc and click handlers for them). The log's user row draws
// that part itself (web/features/transcript items.tsx, Stage 8.6l). The held group's hooks (state 161, sessionOpen 141,
// sessionClose 171, relocalize 301) are gone: it reads the session store.
import { mountNow, registerIsland } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { QueueBar } from "./QueueBar.tsx";

registerIsland("queue:bar", QueueBar);

if (page.has("on")) {
  const bar = document.getElementById("queue-bar");
  if (bar) mountNow(bar, "queue:bar");
}
