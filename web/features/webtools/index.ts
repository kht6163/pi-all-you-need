// The web tools (Stage 12.4g, D637; design .wt/notes/12.4/design-web-tools.md §1.3): the registrations only.
// toolCard 55: a web tool call's line first in its card's body (fillTool rebuilds the body: put back each time), by
// the call's name — web_fetch here (./FetchCard.tsx); web_search's branch joins this one handler (B).
import { hook } from "../../core/hub.ts";
import { domRoot } from "../../core/dom-root.ts";
import { page } from "../../core/page-ref.ts";
import { FetchCall, type WebFetchItem } from "./FetchCard.tsx";

function webToolCard(_n: HTMLElement, item: WebFetchItem, body: HTMLElement): void {
  let host = body.querySelector<HTMLElement>(":scope > .wt-call-host");
  if (item.name !== "web_fetch" || !item.webtools) { host?.remove(); return; }
  if (!host) {
    host = document.createElement("div");
    host.className = "wt-call-host";
    body.prepend(host);
  }
  domRoot(host, FetchCall, { item });
}

if (page.has("on")) hook("toolCard", 55, webToolCard);
