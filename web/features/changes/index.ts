// The Changes view (Stage 2.5a; React since Stage 8.3e): the modal in index.html's #changes (its inside a lazy chunk)
// and the header button #changes-btn with its badge. Registers on the vanilla hub at app.js's orders: state 100 (the
// badge counted again after a run), sessionOpen 40, sessionClose 160, sessionForget 41, the session ⋯ menu 50, the
// launcher 40, the overlay "changes" (login 70, hashchange 30). What the vanilla page calls through bridgeCall:
// changesOpen (the /changes command, the Files tile's deleted count) and, for window.__piayn, changeLooks and
// refreshChangeCount.
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { ChangesButton, ChangesHost } from "./ChangesHost.tsx";
import { changeLooks, changes, changesSessionClose, changesSessionForget, changesSessionOpen, closeChanges, openChanges, refreshChangeCount, syncChangesAfter } from "./store.ts";
import { page } from "../../core/page-ref.ts";

// (Stage 8.9f, D438) the frame's #changes and #changes-btn; the page's calls are ports, window.__piayn's names exposed
part("changes", ChangesHost);
part("changes-btn", ChangesButton, { props: (host) => ({ host: host as HTMLButtonElement }) });
fill({ changes, changesOpen: openChanges });
expose("changeLooks", changeLooks);
expose("refreshChangeCount", refreshChangeCount);

type Menu = { item: (o: Record<string, unknown>) => void };
type Launcher = { act: (label: string, icon: string, run: () => void, more: object) => void };
if (page.has("on")) {
  onState(100, syncChangesAfter);
  onOpen(40, changesSessionOpen);
  onClose(160, changesSessionClose);
  onForget(41, changesSessionForget);
  entry("sessionMenu", 50, (menu: Menu) => menu.item({ act: "changes", icon: "file-diff", label: "changes.open", run: (s: { id: string }) => openChanges(s.id) }));
  entry("launcher", 40, (L: Launcher) => { if (page.currentSession()) L.act(t("changes.open"), "file-diff", () => { page.leaveSettings(); openChanges(); }, { keywords: "diff git" }); });
  overlay("changes", () => closeChanges(), { login: 70, hashchange: 30 });
}
