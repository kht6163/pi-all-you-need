// Fork and resend (Stage 8.6i; was app.d/fork.js, Stage 2.3e–f, and app.js's sessionForks): #fork-menu
// (./ForkMenu.tsx, an island at the body's end drawing into #app), the fork's lineage line in #forked (./Lineage.tsx),
// the actions (./actions.ts, a lazy chunk). The log is app.js's until 8.6 T1: its click delegation calls forkOpen,
// resendOpen and editResend (bridgeCall). An answer's Fork button: app.js fillAnswer's (vanilla) until the answer is
// React; then the assistant item's "answerActions" place draws ./ForkButton.tsx (contributed here, order 20). The
// overlay "fork-menu" closes right after #session-menu wherever that closes (Stage 3.4a), and at login and hashchange.
import { chunk } from "../../core/chunk.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { contribute } from "../../core/slots.ts";
import { ForkButton } from "./ForkButton.tsx";
import { ForkMenuHost } from "./MenuFrame.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { closeForkMenu, openForkMenu, openResendMenu } from "./menu.ts";
import { page } from "../../core/page-ref.ts";

// (Stage 8.8g, D432: the lineage line is a lazy part; Stage 9.1f, D442: the menu too, its frame #fork-menu in the page at load)
const Lineage = lazyPart(() => import("./Lineage.tsx").then((m) => m.Lineage));
const run = (f: (a: typeof import("./actions.ts")) => unknown) => { void chunk(import("./actions.ts")).then(f); };

fill({
  editResend: (sid: string | null, entryId: unknown, text: string) => run((a) => a.editAndResend(sid, entryId, text)),
  forkClose: (refocus?: boolean) => closeForkMenu(!!refocus),
  forkOpen: (btn: HTMLElement, entryId: unknown) => openForkMenu(btn, entryId),
  resendOpen: (btn: HTMLElement, entryId: unknown, retry?: boolean) => openResendMenu(btn, entryId, !!retry),
});
contribute("answerActions", { order: 20, Component: ForkButton, id: "fork" });

if (page.has("on")) {
  // (Stage 8.9f, D438) the menu's sheet in the layers, the lineage in the frame's #forked
  part("layers", ForkMenuHost, { order: 50, props: () => ({}) }); // (the layers' order: the sheets' old import order, 10 apart)
  part("forked", Lineage);
  overlay("fork-menu", () => closeForkMenu(false), { login: 17, hashchange: 27, settings: 17, "open:menu": 17, "open:overlay": 17, "open:ctx-dialog": 27, "open:launcher": 17, "open:picker": 27, "open:settings": 27 });
}
