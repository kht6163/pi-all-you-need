// Quote reply (Stage 8.6j; was app.d/quote-reply.js, Stage 4.1h, D196; 5.0t, D270; 5.0u; 5.6n, D296; after pi-pocket
// (MIT) 0.27.0 #204): text selected inside ONE answer offers Reply in a pill over the composer; Reply puts the passage
// in a strip above the box (per session, kept in localStorage piayn.quotes.<id>); the next message goes out with them
// first as quote blocks (lib withQuotes, hook composeText 19, phase "send"), and they leave once the server took it; a
// queued message taken back gives them back (phase "put"). With a quote waiting a command is not sent (hook submit 49,
// before the shell's 60). The transcript shows a message that starts with quote lines as quote blocks (hook userCard
// 19, text only). The composer is app.js's until 8.7 C1: its hooks stay vanilla hub hooks, the box's focus is #text's.
// (Stage 8.9h, D438) The strip is a part of the app's one root: its own <div class="qr-box"> in place form.beforeAtts.
import { hook } from "../../core/hub.ts";
import { hostPart } from "../../core/places.tsx";
import { page } from "../../core/page-ref.ts";
import { onForget, onOpen } from "../../core/lifecycle.ts";
import { QuoteBox } from "./QuoteBox.tsx";
import { qr, qrCompose, qrForget, qrLook, qrStorage, qrSubmit, qrUserCard } from "./store.ts";

hostPart("form.beforeAtts", { tag: "div", className: "qr-box" }, QuoteBox, { props: () => ({}) });

if (page.has("on")) {
  document.addEventListener("selectionchange", qrLook);
  addEventListener("storage", qrStorage);
  onOpen(209, () => { if (qr.getState().sel) qr.setState({ sel: "" }); }); // (another session: no offer)
  onForget(69, qrForget);
  hook("composeText", 19, qrCompose);
  hook("submit", 49, qrSubmit);
  hook("userCard", 19, qrUserCard);
}
