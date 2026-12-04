// The Changes view (Stage 2.5a; React since Stage 8.3e): the modal in index.html's #changes (its inside a lazy chunk)
// and the header button #changes-btn with its badge. Registers on the vanilla hub at app.js's orders: state 100 (the
// badge counted again after a run), sessionOpen 40, sessionClose 160, sessionForget 41, the session ⋯ menu 50, the
// launcher 40, the overlay "changes" (login 70, hashchange 30). What the vanilla page calls through bridgeCall:
// changesOpen (the /changes command, the Files tile's deleted count) and, for window.__piayn, changeLooks and
// refreshChangeCount.
import { mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { ChangesButton, ChangesHost } from "./ChangesHost.tsx";
import { changeLooks, changes, changesSessionClose, changesSessionForget, changesSessionOpen, closeChanges, openChanges, refreshChangeCount, syncChangesAfter } from "./store.ts";

registerIsland("changes", ChangesHost);
registerIsland("changesButton", ChangesButton);
provide("changesOpen", openChanges);
provide("changeLooks", changeLooks);
provide("refreshChangeCount", refreshChangeCount);
provide("changes", changes);

if (typeof document !== "undefined") {
  const host = document.getElementById("changes");
  if (host) mount(host, "changes", { host });
  const btn = document.getElementById("changes-btn");
  if (btn) mount(btn, "changesButton", { host: btn });
}

type Menu = { item: (o: Record<string, unknown>) => void };
type Launcher = { act: (label: string, icon: string, run: () => void, more: object) => void };
type Lent = { on?: unknown; currentSession?: () => string; leaveSettings?: () => void };
const lent = () => legacy() as Lent;
if (lent().on) {
  onState(100, syncChangesAfter);
  onOpen(40, changesSessionOpen);
  onClose(160, changesSessionClose);
  onForget(41, changesSessionForget);
  entry("sessionMenu", 50, (menu: Menu) => menu.item({ act: "changes", icon: "file-diff", label: "changes.open", run: (s: { id: string }) => openChanges(s.id) }));
  entry("launcher", 40, (L: Launcher) => { if (lent().currentSession?.()) L.act(t("changes.open"), "file-diff", () => { lent().leaveSettings?.(); openChanges(); }, { keywords: "diff git" }); });
  overlay("changes", () => closeChanges(), { login: 70, hashchange: 30 });
}
