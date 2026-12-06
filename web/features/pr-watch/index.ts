// PR watch (Stage 3.3j, 3.4k; adapted from pi-pocket (MIT) web/ composer.js WatchBar, commands.js /watch; React since
// Stage 8.3g): a session watches pull requests of its own repository on GitHub (src/pr-watch.ts; the server looks at
// each with the host's read-only gh and tells the agent about failed checks, conflicts and review comments while it is
// idle). Registers the header pill (its own <button id="prw-chip"> right before #sched-chip), the dialog (#prw-dialog,
// its inside a lazy chunk) with its layer's occasions, /watch, the launcher (66), the state's watches (state 196) and
// sessionOpen 196 / sessionClose 166 (the incoming sheet imports openPrWatch). A watch's
// message to the agent is a transcript card (item "pr-event": app.d/pr-event.js, vanilla with the transcript).
// (Stage 8.9h, D438) The pill and the sheet are parts of the app's one root (topbar.beforeSched at 10, layers).
import { chunk } from "../../core/chunk.ts";
import { overlay } from "../../core/layers.ts";
import { hostPart, part } from "../../core/places.tsx";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { PrwSheet } from "./PrwSheet.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { closePrWatch, cur, openPrWatch, prwIsSub, resetPrWatch, syncPrWatch } from "./store.ts";

part("layers", PrwSheet, { order: 100 });
/** The pill, right before #sched-chip (first of the pills there). (Stage 9.9a, D464) Hidden in the top bar — the overview's
 *  PR watch row says it — so its code is a lazy chunk. */
const PrwChip = lazyPart(() => import("./PrwChip.tsx").then((m) => m.PrwChip));
hostPart("topbar.beforeSched", { tag: "button", id: "prw-chip", className: "pill prw-chip", type: "button", hidden: true, "aria-haspopup": "dialog" }, PrwChip, { order: 10, props: (el) => ({ el: el as HTMLButtonElement }) });

if (page.has("on")) {
  onState(196, syncPrWatch);
  onOpen(196, resetPrWatch);
  onClose(166, resetPrWatch);
  // (Stage 5.6l, D295) not in the session ⋯ menu: its "Incoming automation…" sheet has the button
  entry("launcher", 66, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => { if (cur() && !prwIsSub()) L.act(t("prw.menu"), "git-pull-request", () => openPrWatch(), { keywords: "github pull request pr watch ci review" }); });
  overlay("pr-watch", () => closePrWatch(), { login: 66, hashchange: 26, "open:overlay": 16, "open:menu": 16, "open:launcher": 36, "open:settings": 46, settings: 36 });
  page.command("watch", (arg, sid) => chunk(import("./actions.ts")).then((m) => m.watchCommand(arg, sid)));
}
