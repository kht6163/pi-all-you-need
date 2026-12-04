// PR watch (Stage 3.3j, 3.4k; adapted from pi-pocket (MIT) web/ composer.js WatchBar, commands.js /watch; React since
// Stage 8.3g): a session watches pull requests of its own repository on GitHub (src/pr-watch.ts; the server looks at
// each with the host's read-only gh and tells the agent about failed checks, conflicts and review comments while it is
// idle). Registers the header pill (its own <button id="prw-chip"> right before #sched-chip), the dialog (#prw-dialog,
// its inside a lazy chunk) with its layer's occasions, /watch, the launcher (66), the state's watches (state 196) and
// sessionOpen 196 / sessionClose 166, and openPrWatch for the incoming sheet (app.d/pr-event.js's shim). A watch's
// message to the agent is a transcript card (item "pr-event": app.d/pr-event.js, vanilla with the transcript).
import { createElement } from "react";
import { mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { PrwChip, PrwSheet } from "./PrwSheet.tsx";
import { closePrWatch, cur, openPrWatch, prwIsSub, resetPrWatch, syncPrWatch } from "./store.ts";

sheetIsland("pr-watch", () => createElement(PrwSheet));
registerIsland("pr-watch:chip", PrwChip);
provide("openPrWatch", openPrWatch);

/** The pill, made once right before #sched-chip (the pills made after the schedules one keep their places). */
const sched = typeof document !== "undefined" ? document.getElementById("sched-chip") : null;
if (sched && !document.getElementById("prw-chip")) {
  const b = document.createElement("button");
  b.id = "prw-chip";
  b.className = "pill prw-chip";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  sched.before(b);
  mount(b, "pr-watch:chip", { el: b });
}

const lent = () => legacy() as { command?: (name: string, run: (arg: unknown, sid: string) => unknown) => void };
if (legacy().on) {
  onState(196, syncPrWatch);
  onOpen(196, resetPrWatch);
  onClose(166, resetPrWatch);
  // (Stage 5.6l, D295) not in the session ⋯ menu: its "Incoming automation…" sheet has the button
  entry("launcher", 66, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => { if (cur() && !prwIsSub()) L.act(t("prw.menu"), "git-pull-request", () => openPrWatch(), { keywords: "github pull request pr watch ci review" }); });
  overlay("pr-watch", () => closePrWatch(), { login: 66, hashchange: 26, "open:overlay": 16, "open:menu": 16, "open:launcher": 36, "open:settings": 46, settings: 36 });
  lent().command?.("watch", (arg, sid) => import("./actions.ts").then((m) => m.watchCommand(arg, sid)));
}
