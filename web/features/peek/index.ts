// The preview of a linked session (Stage 5.8s, D320; user's decision 2026-11-27: "Open" changed the whole screen;
// React since Stage 8.4a): a subagent's, a team member's, a workflow node's or a board row's Open shows that session in a
// modal over the page instead of opening it — its conversation as the main log draws it (Stage 11.3j, D574: the
// transcript's rows and row views; before it PiP's short rows), its context use in its head, live while it works (its own aux stream), a box that messages it as its own composer does, and Go
// to session. A link opens it with data-peek="<id>" (data-peek-name, data-peek-kind): its plain click only; Ctrl/⌘/Shift/
// Alt/middle clicks and "open in a new tab" keep the link's href. Esc, Back, the backdrop and Close close it, the focus
// back to the link. Over another sheet (a board) it is one layer more (store.ts).
// The first chunk has this, store.ts and Host.tsx (the sheet's frame, always in the page: #peek hidden); what it shows
// (Body.tsx) is a lazy chunk. Registered: the overlay's occasions (orders ending in 9, as before), the aux kind "peek",
// sessionForget 79 (Stage 13.1q), the page's click delegate; window.__piayn.peekOpen (exposed). The sheet is a part of place "layers" (Stage 8.9h, D438).
import { overlay } from "../../core/layers.ts";
import { onForget } from "../../core/lifecycle.ts";
import { part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { page } from "../../core/page-ref.ts";
import { PeekSheet } from "./Host.tsx";
import { forgetDrafts, linkClick, onClosed, onConn, onState, peekClose, peekOpen, peekStore } from "./store.ts";

part("layers", PeekSheet, { order: 90 }); // (the layers' order: the sheets' old import order, 10 apart)
expose("peek", { store: peekStore, open: peekOpen });

if (page.has("on")) {
  overlay("peek", () => peekClose(false), { login: 49, hashchange: 49, "open:overlay": 49, "open:launcher": 49, "open:settings": 49, settings: 59 });
  page.auxStream("peek", { state: onState, open: () => onConn(""), down: () => onConn("reconnecting"), closed: onClosed });
  document.addEventListener("click", linkClick);
  onForget(79, forgetDrafts);
}
