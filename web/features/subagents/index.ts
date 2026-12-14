// Subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views; React since Stage 8.4c): the parent's view
// of its children and of its team (Agent Teams, Stage 3.3g, D97: a lead's members are linked sessions too). Registered
// here: the chat's items (a spawn's card "subagent" / "team-member", the reports "subagent-report", the parent's message
// in a child "subagent-message": log row views since Stage 8.6l, Cards.tsx), the child's line
// under the header (#sa-parent, after #forked), the area (Stage 10.0d, D471: the overview's Agents group — slot
// "overview" — and a phone's sheet #lp-sheet; Stage 10.4m, D502: again the third column #lp in #app, with the
// running commands too; Stage 12.4a, D631: the cells #bg-line / #agents-line of the line #run-line, was #lp-line),
// the hooks as before (state 189, sessionOpen 189, sessionClose 159, deleteConfirm 22, launcher 69, sessionMenu 69,
// headMenu 19; relocalize 279 gone: useT), the sheet's overlay (orders ending in 9) and what window.__piayn reads.
// Children are not in the session list (the server leaves them out), so the header takes a child's own title (its
// name) from the state. app.d/teams.js draws the team's own parts (message cards, the relay bar).
// (Stage 8.9h, D438) The parent line (place log.afterForked) and the sheet (layers) are parts of the app's one root.
import { hook } from "../../core/hub.ts";
import { overlay } from "../../core/layers.ts";
import { hostPart, part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { contribute } from "../../core/slots.ts";
import { AgentsCell, agentsTabChunk, BgCell, LpSheet, OvAgents, Panel } from "./LpSheet.tsx";
import { asideTab } from "../aside/aside.ts";
import { bg } from "../background/store.ts";
import { registerTranscriptView } from "../transcript/views.ts";
import {
  hasSubagents, lpRoomy, openSubagents, saChildren, saClear, saIcon, saSheetClose, saStore, saSyncArea, saSyncCards,
  saSyncParent, saTeam, saTitleKey, setSaChildren, syncSubagents,
} from "./store.ts";
import { subagentCounts } from "../../lib/subagents.ts";

const cur = (): string => stores().session.getState().sid || "";

// (Stage 8.8g3, D432: lazy parts) the chat's cards and the parent line in their chunk (Cards.tsx), the area's in its
// own (LpSheet.tsx areaChunk); both asked for now, so a state's first cards wait for no request. The cards' groups
// come from the state (store.ts saRunsOf), not from their nodes.
const cards = chunk(withCss("subagents", import("./Cards.tsx"))); // (Stage 10.0d: its rows' rules a lazy file)
const SaCardRow = lazyPart(() => cards.then((m) => m.SaCardRow));
const SaReportRow = lazyPart(() => cards.then((m) => m.SaReportRow));
const SaMessageRow = lazyPart(() => cards.then((m) => m.SaMessageRow));
const ParentLine = lazyPart(() => cards.then((m) => m.ParentLine));

registerTranscriptView("subagent", SaCardRow);
registerTranscriptView("team-member", SaCardRow);
registerTranscriptView("subagent-report", SaReportRow);
registerTranscriptView("subagent-message", SaMessageRow);
// a child's line under the header, after #forked (a sibling of #col: .forked:not([hidden]) ~ .col)
hostPart("log.afterForked", { tag: "div", id: "sa-parent", className: "col forked sa-parent", hidden: true }, ParentLine);
// (Stage 10.0d, F26) the overview's Agents group (web/features/overview Body's slot), after its "now" group; (Stage 12.3d,
// D626) one row now — the rows are the right panel's Agents tab (order 30: after the overview's 10 and Changes' 20, so
// those keep their places while it comes and goes; in the row only while the session has a live linked session)
contribute("overview", { order: 10, id: "agents", Component: OvAgents });
asideTab("agents", () => t("sa.ovGroup"), agentsTabChunk, 30, hasSubagents);
// (Stage 10.4m, D502) the area again: the panel #app's last column (its class name .lp-pn comes with the area's chunk, so
// its rules load with it). (Stage 12.4a, D631; D502 in part undone) no phone's line #lp-line: the line above the composer
// #run-line (web/core/Shell.tsx) has a cell for the background tasks (order 20) and one for the agents (30), after the
// jobs' (web/features/progress, 10) — on a phone too; on a wide screen each is left out while #lp lists it (Area.tsx)
hostPart("app.end", { tag: "aside", id: "lp", hidden: true }, Panel, { order: 40 });
part("composer.runLine", BgCell, { order: 20, id: "bg-line" });
part("composer.runLine", AgentsCell, { order: 30, id: "agents-line" });
part("layers", LpSheet, { order: 150 });
// window.__piayn (e2e): the children (a step sets made-up ones), the cards' drawing, the parent line
expose("subagents", {
  get children() { return saChildren(); }, set children(v) { setSaChildren(v); },
  openSubagents, saSyncCards, saSyncParent,
});

if (page.has("on")) {
  overlay("subagents", () => saSheetClose(), { login: 59, hashchange: 29, "open:overlay": 19, "open:launcher": 39, "open:settings": 39 });
  matchMedia("(max-width: 899px)").addEventListener("change", (e) => { if (!e.matches) saSheetClose(false); }); // (a phone's sheet only)
  lpRoomy.addEventListener("change", () => { saSyncArea(); saStore.setState((s) => ({ fold: s.fold + 1 })); }); // (folded or not by the width, while this browser chose neither)
  bg.subscribe((d, was) => { if (d.session !== was.session) saSyncArea(); }); // (its running tasks: after this state's hook, background's is 193)
  onState(189, syncSubagents);
  onOpen(189, saClear);
  onClose(159, saClear);
  // a delete confirmation (Stage 3.4w, D113): the open session's subagents are deleted with it (from the state, no fetch)
  hook("deleteConfirm", 22, (s: { id: string }, add: (f: () => [string, string]) => void) => {
    const n = s.id === cur() ? subagentCounts(saChildren().filter((c) => !saTeam(c))) : null;
    if (n) add(() => ["cf-warn", t("sa.deleteChildren", { count: n.count })]);
  });
  // (the entries name what the list holds: subagents, a team, or both, Stage 3.3g)
  const menuText = () => t(saTitleKey() === "sa.list" ? "sa.menu" : saTitleKey());
  const menuIcon = () => saIcon(saTitleKey() !== "sa.list");
  entry("launcher", 69, (Lr: { act: (label: string, icon: string, run: () => void) => void }) => { if (hasSubagents()) Lr.act(menuText(), menuIcon(), () => openSubagents()); });
  entry("sessionMenu", 69, (menu: { item: (o: object) => void }, s: { id: string }) => menu.item({ act: "subagents", icon: menuIcon(), text: menuText(), hidden: s.id !== cur() || !hasSubagents(), run: () => openSubagents() }));
  entry("headMenu", 19, (menu: { item: (o: object) => void }, p: { id: string }) => menu.item({ act: "subagents", icon: menuIcon(), text: menuText(), hidden: !hasSubagents() || (cur() ? page.currentProjectId() : "") !== p.id, run: () => openSubagents() }));
}
