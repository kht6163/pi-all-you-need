// The web tools (Stage 12.4g, D637; design .wt/notes/12.4/design-web-tools.md §1.3): the registrations only.
// toolCard 55: a web tool call's line first in its card's body (fillTool rebuilds the body: put back each time), by
// the call's name — web_fetch (./FetchCard.tsx) and (Stage 12.4h) web_search (./SearchCard.tsx: the results).
// (Stage 12.4h) extCard 15: SearXNG under the web-search switch of Settings > Extensions (./SearxngCard.tsx). All
// three are one lazy chunk (./lazy.ts), fetched the first time a web tool's card or SearXNG's card is drawn (12.4h: the
// first JS was at its budget, tests/web-build.test.ts WEB_FIRST_KB). (Stage 12.4l) extCard 16: the renderer under the
// web-fetch switch (./RendererCard.tsx), in the same chunk.
import { hook } from "../../core/hub.ts";
import { chunk } from "../../core/chunk.ts";
import { domRoot } from "../../core/dom-root.ts";
import { page } from "../../core/page-ref.ts";
import type { WebFetchItem } from "./FetchCard.tsx";
import type { WebSearchItem } from "./SearchCard.tsx";

let got: Promise<typeof import("./lazy.ts")> | null = null;
const load = () => (got ??= chunk(import("./lazy.ts")));

function webToolCard(_n: HTMLElement, item: WebFetchItem & WebSearchItem, body: HTMLElement): void {
  let host = body.querySelector<HTMLElement>(":scope > .wt-call-host");
  const search = item.name === "web_search";
  if ((item.name !== "web_fetch" && !search) || !item.webtools) { host?.remove(); return; }
  if (!host) {
    host = document.createElement("div");
    host.className = "wt-call-host";
    body.prepend(host);
  }
  const h = host;
  void load().then((m) => { if (h.isConnected) domRoot(h, search ? m.SearchCall : m.FetchCall, { item }); });
}

function searxngExtCard(row: { id: string }, card: HTMLElement): void {
  if (row.id !== "web-search") return;
  const host = document.createElement("div");
  host.className = "wt-sx-host";
  card.append(host);
  void load().then((m) => m.searxngCard(host));
}

function rendererExtCard(row: { id: string }, card: HTMLElement): void {
  if (row.id !== "web-fetch") return;
  const host = document.createElement("div");
  host.className = "wt-rd-host";
  card.append(host);
  void load().then((m) => m.rendererCard(host));
}

if (page.has("on")) {
  hook("toolCard", 55, webToolCard);
  hook("extCard", 15, searxngExtCard);
  hook("extCard", 16, rendererExtCard);
}
