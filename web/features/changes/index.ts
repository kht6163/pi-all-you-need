// The Changes view (Stage 2.5a; React since Stage 8.3e): #aside's tab "changes" (Stage 9.9b, D465; its body a lazy chunk;
// index.html's #changes its open mark) and the header button #changes-btn with its badge. Its places for the later
// features: ./slots.ts (D481). Registers on the vanilla hub at app.js's orders: state 100 (the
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
import { changeLooks, changes, changesSessionClose, changesSessionForget, changesSessionOpen, closeChanges, openChanges, refreshChangeCount, syncChangesAfter, syncChangesAside } from "./store.ts";
import { asideTab, subscribeAside } from "../aside/aside.ts";
import { withHighlight } from "../../core/highlight.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";

// (Stage 8.9f, D438) the frame's #changes and #changes-btn; the page's calls are ports, window.__piayn's names exposed
part("changes", ChangesHost);
// (Stage 9.9b, D465) the tab in #aside; the view follows #aside (another tab, closed, this tab picked)
// (its chunk once the grammars are here, Stage 9.1h: a diff is drawn highlighted)
asideTab("changes", () => t("changes.tab"), () => chunk(withCss("changes", import("./ChangesPanel.tsx"))).then(withHighlight), 20); // (order 20: after the overview's 10, mockup d4)
subscribeAside(syncChangesAside);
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
  entry("sessionMenu", 50, (menu: Menu, s: { top?: boolean }) => menu.item({ act: "changes", icon: "file-diff", label: "changes.open", hidden: !!s?.top, run: (s: { id: string }) => openChanges(s.id) }));
  entry("launcher", 40, (L: Launcher) => { if (page.currentSession()) L.act(t("changes.open"), "file-diff", () => { page.leaveSettings(); openChanges(); }, { keywords: "diff git" }); });
  overlay("changes", () => closeChanges(), { login: 70, hashchange: 30 });
}
