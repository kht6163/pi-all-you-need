// Plan progress as React (Stage 5.2d, D274; Stage 8.6h: was public/app.d/progress.js; src/progress.ts,
// src/features/progress.ts, web/lib/progress.ts): the head's work chip and its popover (WorkChip.tsx in #goal-chip),
// a list row's "3/7" (sessionRow 32), the progress tool's card line (toolCard 52, a host first in the card's body), the
// open session's own row and the `sessions` event's numbers (store.ts). Registered at progress.js's numbers: state 42,
// SSE sessions 162, sessionRow 32, toolCard 52, overlay "progress" (login 12, the others 22); sessionOpen 42,
// sessionClose 42 and relocalize 42 gone (the chip reads the session store, the texts useT).
import { hook, mountComponentNow, mountNow, overlay, registerIsland, sse } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { onState } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { ProgCall, ProgMark } from "./Parts.tsx";
import { onProgressActivity, progState, progUi } from "./store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

// (Stage 8.8g2, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
const WorkChip = lazyPart(() => import("./WorkChip.tsx").then((m) => m.WorkChip));

registerIsland("progress:chip", WorkChip);
contribute("sessionRow", { order: 32, Component: ProgMark });

/** The progress tool's card: its line first in the body (fillTool rebuilds the body: put back each time). */
function progCallCard(_n: HTMLElement, item: { name?: string; progress?: unknown }, body: HTMLElement): void {
  let host = body.querySelector<HTMLElement>(":scope > .prog-call-host");
  if (item.name !== "progress" || !item.progress) { host?.remove(); return; }
  if (!host) {
    host = document.createElement("div");
    host.className = "prog-call-host";
    body.prepend(host);
  }
  mountComponentNow(host, ProgCall, { item });
}

if (page.has("on")) {
  onState(42, progState);
  sse("sessions", onProgressActivity, 162); // (after the row status's, 10)
  hook("toolCard", 52, progCallCard);
  overlay("progress", () => progUi.setState({ open: false }), { login: 12, hashchange: 22, settings: 22, "open:menu": 22, "open:overlay": 22, "open:launcher": 22, "open:settings": 22 });
  const wrap = document.getElementById("goal-chip");
  if (wrap) mountNow(wrap, "progress:chip", { host: wrap });
}
