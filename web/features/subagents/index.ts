// Subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views; React since Stage 8.4c): the parent's view
// of its children and of its team (Agent Teams, Stage 3.3g, D97: a lead's members are linked sessions too). Registered
// here: the chat's items (a spawn's card "subagent" / "team-member", the reports "subagent-report", the parent's message
// in a child "subagent-message": log row views since Stage 8.6l, Cards.tsx), the child's line
// under the header (#sa-parent, after #forked), the area (#lp in #app, #lp-line before #queue-bar, the sheet #lp-sheet),
// the hooks as before (state 189, sessionOpen 189, sessionClose 159, deleteConfirm 22, launcher 69, sessionMenu 69,
// headMenu 19; relocalize 279 gone: useT), the sheet's overlay (orders ending in 9) and what window.__piayn reads.
// Children are not in the session list (the server leaves them out), so the header takes a child's own title (its
// name) from the state. app.d/teams.js draws the team's own parts (message cards, the relay bar).
import { createElement } from "react";
import { hook, mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { pageLib } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { chunk } from "../../core/chunk.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { Line, LpSheet, Panel } from "./LpSheet.tsx";
import { registerTranscriptView } from "../transcript/views.ts";
import {
  hasSubagents, lpRoomy, openSubagents, saChildren, saClear, saFolded, saGroupCards, saIcon, saSheetClose, saSheetOpen, saStore, saSyncArea, saSyncCards,
  saSyncParent, saTeam, saTitleKey, saUnfolded, setSaChildren, syncSubagents,
} from "./store.ts";

const cur = (): string => stores().session.getState().sid || "";
const L = () => pageLib();

// (Stage 8.8g3, D432: lazy parts) the chat's cards and the parent line in their chunk (Cards.tsx), the area's in its
// own (LpSheet.tsx areaChunk); both asked for now, so a state's first cards wait for no request. The cards' groups
// come from the state (store.ts saRunsOf), not from their nodes.
const cards = chunk(import("./Cards.tsx"));
const SaCardRow = lazyPart(() => cards.then((m) => m.SaCardRow));
const SaReportRow = lazyPart(() => cards.then((m) => m.SaReportRow));
const SaMessageRow = lazyPart(() => cards.then((m) => m.SaMessageRow));
const ParentLine = lazyPart(() => cards.then((m) => m.ParentLine));

registerTranscriptView("subagent", SaCardRow);
registerTranscriptView("team-member", SaCardRow);
registerTranscriptView("subagent-report", SaReportRow);
registerTranscriptView("subagent-message", SaMessageRow);
registerIsland("saParent", ParentLine);
registerIsland("saPanel", Panel);
registerIsland("saLine", Line);
sheetIsland("subagents", () => createElement(LpSheet));
// window.__piayn (e2e): the children (a step sets made-up ones), the cards' grouping and drawing, the parent line, the fold
provide("subagents", {
  get children() { return saChildren(); }, set children(v) { setSaChildren(v); },
  openSubagents, saFolded, lpRoomy, saGroupCards, saSyncCards, saSyncParent, saUnfolded,
});

if (page.has("on")) {
  // a child's line under the header, after #forked (a sibling of #col: .forked:not([hidden]) ~ .col)
  const forked = document.getElementById("forked");
  if (forked) {
    const box = document.createElement("div");
    box.className = "col forked sa-parent";
    box.id = "sa-parent";
    box.hidden = true;
    forked.after(box);
    mount(box, "saParent", { host: box });
  }
  // the area: the panel #app's last column, the line above the composer
  const app = document.getElementById("app");
  if (app) {
    const panel = document.createElement("aside");
    panel.className = "lp-panel";
    panel.id = "lp";
    panel.hidden = true;
    app.append(panel);
    mount(panel, "saPanel", { host: panel });
  }
  const bar = document.getElementById("queue-bar");
  if (bar) {
    const line = document.createElement("button");
    line.className = "lp-line";
    line.id = "lp-line";
    line.type = "button";
    line.hidden = true;
    line.setAttribute("aria-haspopup", "dialog");
    line.setAttribute("aria-expanded", "false");
    line.addEventListener("click", () => saSheetOpen());
    bar.before(line);
    mount(line, "saLine", { host: line });
  }
  overlay("subagents", () => saSheetClose(), { login: 59, hashchange: 29, "open:overlay": 19, "open:launcher": 39, "open:settings": 39 });
  matchMedia("(max-width: 899px)").addEventListener("change", (e) => { if (!e.matches) saSheetClose(false); }); // (a phone's sheet only)
  lpRoomy.addEventListener("change", () => { saSyncArea(); saStore.setState((s) => ({ fold: s.fold + 1 })); }); // (folded or not by the width, while this browser chose neither)
  onState(189, syncSubagents);
  onOpen(189, saClear);
  onClose(159, saClear);
  // a delete confirmation (Stage 3.4w, D113): the open session's subagents are deleted with it (from the state, no fetch)
  hook("deleteConfirm", 22, (s: { id: string }, add: (f: () => [string, string]) => void) => {
    const n = s.id === cur() ? L().subagentCounts(saChildren().filter((c) => !saTeam(c))) : null;
    if (n) add(() => ["cf-warn", t("sa.deleteChildren", { count: n.count })]);
  });
  // (the entries name what the list holds: subagents, a team, or both, Stage 3.3g)
  const menuText = () => t(saTitleKey() === "sa.list" ? "sa.menu" : saTitleKey());
  const menuIcon = () => saIcon(saTitleKey() !== "sa.list");
  entry("launcher", 69, (Lr: { act: (label: string, icon: string, run: () => void) => void }) => { if (hasSubagents()) Lr.act(menuText(), menuIcon(), () => openSubagents()); });
  entry("sessionMenu", 69, (menu: { item: (o: object) => void }, s: { id: string }) => menu.item({ act: "subagents", icon: menuIcon(), text: menuText(), hidden: s.id !== cur() || !hasSubagents(), run: () => openSubagents() }));
  entry("headMenu", 19, (menu: { item: (o: object) => void }, p: { id: string }) => menu.item({ act: "subagents", icon: menuIcon(), text: menuText(), hidden: !hasSubagents() || (cur() ? page.currentProjectId() : "") !== p.id, run: () => openSubagents() }));
}
