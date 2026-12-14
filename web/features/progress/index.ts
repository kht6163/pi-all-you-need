// Plan progress as React (Stage 5.2d, D274; Stage 8.6h: was public/app.d/progress.js; src/progress.ts,
// src/features/progress.ts, web/lib/progress.ts): the head's work chip and its popover (WorkChip.tsx in #goal-chip),
// a list row's "3/7" (sessionRow 32), the progress tool's card line (toolCard 52, a host first in the card's body), the
// open session's own row and the `sessions` event's numbers (store.ts). Registered at progress.js's numbers: state 42,
// SSE sessions 162, sessionRow 32, toolCard 52, overlay "progress" (login 12, the others 22); sessionOpen 42,
// sessionClose 42 and relocalize 42 gone (the chip reads the session store, the texts useT).
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { domRoot } from "../../core/dom-root.ts";
import { page } from "../../core/page-ref.ts";
import { onState } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { ProgCall, ProgMark } from "./Parts.tsx";
import { JobLine } from "./JobChips.tsx";
import { onProgressActivity, progState, progUi } from "./store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

// (Stage 8.8g2, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
// (Stage 9.9a, D464) with its stylesheet: the chip, its popover and the bar are drawn by that chunk only (the chip is
// hidden in the top bar, the popover shows in the overview), so their rules wait for it too (web/core/css.ts)
const WorkChip = lazyPart(() => withCss("progress", import("./WorkChip.tsx")).then((m) => m.WorkChip));

part("goal-chip", WorkChip);
// (Stage 12.3c, D625) the to-do line above the composer with two jobs or more; (Stage 12.4a, D631) the first cell of the
// line #run-line (order 10: before the background tasks' 20 and the agents' 30, web/features/subagents)
part("composer.runLine", JobLine, { order: 10, id: "job-line" });
contribute("sessionRow", { order: 32, Component: ProgMark });

/** The progress tool's card (Stage 11.9r: and the todo tool's): its line first in the body (fillTool rebuilds the body: put back each time). */
function progCallCard(_n: HTMLElement, item: { name?: string; progress?: unknown }, body: HTMLElement): void {
  let host = body.querySelector<HTMLElement>(":scope > .prog-call-host");
  if ((item.name !== "progress" && item.name !== "todo") || !item.progress) { host?.remove(); return; }
  if (!host) {
    host = document.createElement("div");
    host.className = "prog-call-host";
    body.prepend(host);
  }
  domRoot(host, ProgCall, { item });
}

if (page.has("on")) {
  onState(42, progState);
  sse("sessions", onProgressActivity, 162); // (after the row status's, 10)
  hook("toolCard", 52, progCallCard);
  overlay("progress", () => progUi.setState({ open: false }), { login: 12, hashchange: 22, settings: 22, "open:menu": 22, "open:overlay": 22, "open:launcher": 22, "open:settings": 22 });
}
