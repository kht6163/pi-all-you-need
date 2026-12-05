// PR comment (Stage 3.5b, D115; React since Stage 8.3g; src/pr-comment.ts, src/features/pr-comment.ts): the part of a
// pr_comment card under the call. The toolCard hook (58) puts <div class="prc-call"> at the top of the card's body
// (fillTool rebuilds the body: again each time) and mounts the part there (its drawing a lazy chunk, ./CallPart.tsx);
// the proposals' cache is ./calls.ts (state 198: another change loads them again; sessionOpen 198: another session).
// (Stage 8.9h, D438) The part is a small root of its own in the card (web/core/dom-root.ts: the lib DOM rebuilds the body).
import { createElement, lazy, Suspense } from "react";
import { hook } from "../../core/hub.ts";
import { domRender, domUnmount } from "../../core/dom-root.ts";
import { page } from "../../core/page-ref.ts";
import { onOpen, onState } from "../../core/lifecycle.ts";
import { cur, prcCalls, resetPrc, syncPrcState } from "./calls.ts";
import type { PrcItem } from "./CallPart.tsx";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { expose } from "../../core/test-window.ts";

const Part = lazy(() => chunk(withCss("pr-comment", import("./CallPart.tsx"))));
type Props = { n: HTMLElement; item: PrcItem; host: HTMLElement; nonce: number };
const CallPart = (p: Props) => createElement(Suspense, { fallback: null }, createElement(Part, p));

// (Stage 9.3m) the cards' cache for window.__piayn.prcBusy: while a decision is under way no card takes a click
// (CallPart's prcAct), and its card's outcome can come through the state's rev before the request's answer
expose("prComment", prcCalls);

let nonce = 0;
type CardEl = HTMLElement & { __prcHost?: HTMLElement };
if (page.has("on")) {
  hook("toolCard", 58, (n: CardEl, item: PrcItem, body: HTMLElement) => {
    if (item.name !== "pr_comment" || !item.prComment || !cur()) return;
    n.dataset.prcCall = String(item.prComment.id);
    let host = body.querySelector<HTMLElement>(":scope > .prc-call");
    if (!host) {
      if (n.__prcHost) domUnmount(n.__prcHost); // (the body was rebuilt: its old box is gone)
      host = document.createElement("div");
      host.className = "prc-call";
      host.hidden = true; // (until the part says what it shows)
      body.prepend(host);
      n.__prcHost = host;
    }
    domRender(host, CallPart, { n, item, host, nonce: ++nonce });
  });
  onState(198, syncPrcState);
  onOpen(198, resetPrc);
}
