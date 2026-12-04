// Find in session (Stage 8.6i; was app.d/find.js, Stage 2.5i, and app.js's `let find`): the bar drawn into #find
// (./FindBar.tsx), the search and the way to a match (./logic.ts), Ctrl+F / ⌘F, the session menu's Find (30: the open
// session's log only) and the launcher's (30). app.js's resetEarlier closes it for another session (bridgeCall
// "findClose"); window.__piayn's find, openFind, closeFind, findGo, findNode read `provided.find`.
import { mountComponentNow, provide } from "../../core/bridge.ts";
import { entry, type LaunchBuilder, type MenuBuilder } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { pageStores } from "../../core/stores.ts";
import { FindBar } from "./FindBar.tsx";
import { closeFind, findGo, findNode, findShows, onFindKey, openFind } from "./logic.ts";
import { find } from "./store.ts";

provide("findClose", (refocus?: boolean) => closeFind(!!refocus));
provide("find", { get state() { return find; }, open: openFind, close: (refocus?: boolean) => closeFind(!!refocus), go: findGo, node: findNode });

if (legacy().on) {
  const host = typeof document !== "undefined" ? document.getElementById("find") : null;
  if (host) mountComponentNow(host, FindBar, { host });
  addEventListener("keydown", onFindKey);
  entry("sessionMenu", 30, (menu: MenuBuilder, s: { id: string }) => menu.item({ act: "find", icon: "search", label: "find.open", hidden: s.id !== pageStores().session.getState().sid || !findShows(), run: () => openFind() })); // (finds in the open session's log)
  // (opened over settings: the session shows first; openFind does nothing under settings)
  entry("launcher", 30, (b: LaunchBuilder) => { if (findShows()) b.act(t("find.open"), "search", () => { (legacy().leaveSettings as (() => void) | undefined)?.(); openFind(); }, { keys: "Mod F" }); });
}
