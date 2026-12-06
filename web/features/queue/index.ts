// The queue as React (Stage 8.6g; design 8.5 §4.3 T2): the queue bar above the composer (QueueBar.tsx in #queue-bar:
// the held group, was public/app.d/held.js, and the send mode's row, was index.html's markup and app.js syncComposer's
// lines) and a queued message's own part in its bubble (Queued.tsx, was app.js's queue block: withdraw, queuedActions,
// toggleQueued, moveQueued, takeQueued, queuedAct and #log's Esc and click handlers for them). The log's user row draws
// that part itself (web/features/transcript items.tsx, Stage 8.6l). The held group's hooks (state 161, sessionOpen 141,
// sessionClose 171, relocalize 301) are gone: it reads the session store.
// (Stage 9.9c, D466) the queued messages are chips in the composer too (./Chips.tsx, #queue-chips in form.beforeAtts);
// the bar keeps what a Stop held and the count with Cancel all (its mode buttons went: Settings > General's row).
// (Stage 9.9q) and only chips: the log draws no bubble for a queued message (./in-chips.ts); its row's actions are the
// chip's menu, Queued.tsx is a queued write's "Waiting" only.
import { hostPart, part } from "../../core/places.tsx";
import { QueueBar, QueueChipsPart } from "./QueueBar.tsx";

part("queue-bar", QueueBar); // (Stage 8.9e, D438: the frame's #queue-bar)
hostPart("form.beforeAtts", { tag: "div", id: "queue-chips", className: "q-chips" }, QueueChipsPart, { order: 6, props: () => ({}) }); // (after quote-reply's strip, 0)
