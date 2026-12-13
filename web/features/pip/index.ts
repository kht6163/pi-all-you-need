// The PiP panel (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js and web/pip-window.js; React since Stage 8.3a,
// D419). Wide screens: a floating window in the bottom-right corner that stays while sessions change (no history
// entry); below 900px a bottom sheet over a scrim, closed by Back. Opened by the header button (#pip-btn: a dot while
// PiP works or has an unread answer), Alt+A (again: closes), the launcher, a session's ⋯ "Send to PiP" (its #id in
// PiP's box) and "/pip <text>" (opens it and sends the text). The "pip" switch off: the button and the panel go. PiP is
// never shown as a page: #<PiP's id> opens the panel instead. Messages PiP sent to a session show "via PiP" above their
// bubble in the main log (the userCard hook).
// The first chunk has only this and store.ts (Host.tsx and QuoteParts.tsx a lazy chunk since Stage 12.1e): the header
// button's place before the status pill, the panel's place in #app, PiP's aux stream kind and SSE handlers, the hooks
// a vanilla host calls, the overlays' occasions, "/pip", Alt+A, the load's route check and old keys (their orders as before). The panel (Panel.tsx,
// ModelMenu.tsx) and its actions (actions.ts, geo.ts) are lazy chunks, fetched on the first open.
// (Stage 8.9h, D438) The button and the panel are parts of the app's one root: their own hosts (.pip-btn-slot in place
// topbar.beforeStatus, .pip-host in app.end at 30). The panel is a box in #app, not a window of its own
// (no documentPictureInPicture): no second root.
import { createElement } from "react";
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { hostPart } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { onForget, onOpen } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { pipPut } from "./storage.ts";
import * as P from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

// (Stage 12.1e, W9) the button, the panel's place and the quotes' buttons are lazy chunks (Host.tsx, QuoteParts.tsx):
// the header's at the first idle after boot; until the panel's place is here, its closed box (#pip, hidden)
const Closed = () => createElement("aside", { className: "pip", id: "pip", hidden: true });
const host = () => chunk(import("./Host.tsx"));
const quotes = () => chunk(import("./QuoteParts.tsx"));
const PipButton = lazyPart(() => host().then((m) => m.PipButton), { early: true });
const PipHost = lazyPart(() => host().then((m) => m.PipHost), { frame: Closed, early: true });
const AskPip = lazyPart(() => quotes().then((m) => m.AskPip));
const ToPip = lazyPart(() => quotes().then((m) => m.ToPip));

// the header button, before the status pill; the panel inside #app (a modal's #app.inert covers it)
hostPart("topbar.beforeStatus", { tag: "span", className: "pip-btn-slot" }, PipButton);
hostPart("app.end", { tag: "div", className: "pip-host" }, PipHost, { order: 30 });
// window.__piayn (e2e): the store and the actions a step calls (the panel's: loaded once it opened)
expose("pip", {
  store: P.pipStore, openPip: P.openPip, setErr: P.setErr,
  modelLoad: () => P.A?.modelLoad(), modelFill: () => P.A?.modelRefill(),
});

if (page.has("on")) {
  P.pipLoadKeys();
  // A load on #<PiP's id> (a reload on it, a bookmark): PiP is not a page. This runs before app.js's boot reads the
  // route (boot waits for the bridge's ready, after every feature registered), so the address drops it here (nothing is
  // open yet) and the panel opens once GET /api/pip has answered (sync, as after a reload with the panel open). A
  // browser that has not seen PiP's id yet: the route's /state check says it is PiP (the notAPage hook).
  const known = P.rememberedId();
  if (known && location.hash === `#${known}`) { pipPut("session", P.OPEN, "1"); page.syncHash(); }
  // PiP's stream: opened only by the panel's actions (loaded by then)
  page.auxStream("pip", {
    state: (s: unknown, h: { id: string }) => P.A?.streamState(s, h), open: () => P.A?.streamMark(""),
    down: () => P.A?.streamMark("reconnecting"), closed: (h: { id: string }, why: string) => P.A?.streamClosed(h, why),
  });
  sse("open", () => { void P.sync(); }, 94); // a stream (re)opened (the first one after a load too)
  sse("extensions", P.onSwitch, 104); // the "pip" switch (Stage 3.3i)
  sse("sessions", P.onActivity, 114); // PiP's busy / ended (Stage 3.3i)
  overlay("pip", () => { void P.closePip(false); }, { login: 64, settings: 34, "open:settings": 44 });
  overlay("pip-model", () => P.A?.modelClose(false), { "open:overlay": 14, "open:menu": 14, "open:launcher": 34 }); // (closePip closes it too)
  overlay("pip-route", P.route, { hashchange: 24 }); // (not a layer: the route's guard)
  contribute("quoteOffer", { order: 4, Component: AskPip, id: "pip" }); // (Stage 8.6j: slots of the composer's quotes, web/features/quote-reply)
  contribute("quoteStrips", { order: 13, Component: ToPip, id: "pip" });
  hook("notAPage", 41, P.elsewhere);
  onOpen(34, P.notAPage);
  onForget(54, P.forget); // PiP deleted here (its attachments too)
  onForget(83, (id: string) => { void P.actions().then((a) => a.quotesForget(id)); }); // (Stage 5.6n) a deleted session's quotes leave PiP's list
  entry("launcher", 46, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => {
    if (P.pipStore.getState().now.enabled) L.act(t("pip.title"), "message", () => { page.leaveSettings(); void P.openPip(); }, { keys: "Alt A", keywords: "pip assistant pocket ask" });
  });
  // (Stage 9.9a3, F6) the top bar's ⋯ (#top-more): the PiP window (its header button is hidden there), the switch on
  entry("sessionMenu", 53, (menu: { item: (o: object) => void }, s: { top?: boolean }) => menu.item({ act: "pip-window", icon: "message", label: P.pipStore.getState().shown ? "pip.close" : "pip.open", hidden: !s.top || !P.pipStore.getState().now.enabled, run: P.togglePip }));
  entry("sessionMenu", 56, (menu: { item: (o: object) => void }, s: { top?: boolean }) => menu.item({ act: "pip", icon: "message", label: "pip.askAbout", hidden: !P.pipStore.getState().now.enabled || !!s?.top, run: (s: { id: string }) => { void P.actions().then((a) => a.askAbout(s)); } }));
  hook("userCard", 54, P.userCard);
  page.command("pip", (arg: string) => P.command(arg));
  addEventListener("keydown", P.shortcut);
  matchMedia("(max-width: 899px)").addEventListener("change", P.formChanged);
  // another tab changed PiP's quotes (or cleared the storage): read again (not opened yet: read at the first open)
  addEventListener("storage", (e) => { if (e.key === null || e.key === "piayn.pip.quotes") P.A?.quotesReread(); });
  // (Send to PiP beside the composer's quotes follows the switch and PiP's id: ./QuoteParts.tsx subscribes)
  P.watchMe();
}
