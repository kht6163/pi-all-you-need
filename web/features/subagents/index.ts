// Subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views; React since Stage 8.4c): the parent's view
// of its children and of its team (Agent Teams, Stage 3.3g, D97: a lead's members are linked sessions too). Registered
// here: the chat's items (a spawn's card "subagent" / "team-member", the reports "subagent-report", the parent's message
// in a child "subagent-message": vanilla log rows, each an island drawn before the row is read), the child's line
// under the header (#sa-parent, after #forked), the area (#lp in #app, #lp-line before #queue-bar, the sheet #lp-sheet),
// the hooks as before (state 189, sessionOpen 189, sessionClose 159, deleteConfirm 22, launcher 69, sessionMenu 69,
// headMenu 19; relocalize 279 gone: useT), the sheet's overlay (orders ending in 9) and what window.__piayn reads.
// Children are not in the session list (the server leaves them out), so the header takes a child's own title (its
// name) from the state. app.d/teams.js draws the team's own parts (message cards, the relay bar).
import { createElement } from "react";
import { hook, mount, mountNow, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { Line, LpSheet, Panel } from "./Area.tsx";
import { ParentLine, SaCard, SaMessage, SaReport } from "./Cards.tsx";
import {
  hasSubagents, lpRoomy, openSubagents, saChildren, saClear, saFolded, saGroupCards, saIcon, saSheetClose, saSheetOpen, saStore, saSyncArea, saSyncCards,
  saSyncParent, saTeam, saTitleKey, saUnfolded, setCardDrawer, setSaChildren, syncSubagents,
} from "./store.ts";

const V = () => legacy() as any;
const L = () => pageLib();

registerIsland("saCard", SaCard);
registerIsland("saReport", SaReport);
registerIsland("saMessage", SaMessage);
registerIsland("saParent", ParentLine);
registerIsland("saPanel", Panel);
registerIsland("saLine", Line);
sheetIsland("subagents", () => createElement(LpSheet));
// window.__piayn (e2e): the children (a step sets made-up ones), the cards' grouping and drawing, the parent line, the fold
provide("subagents", {
  get children() { return saChildren(); }, set children(v) { setSaChildren(v); },
  openSubagents, saFolded, lpRoomy, saGroupCards, saSyncCards, saSyncParent, saUnfolded,
});

type CardNode = HTMLElement & { __agent?: unknown; __saRun?: unknown };
/** A card drawn (again): its island with its group's head. */
setCardDrawer((n: CardNode) => mountNow(n, "saCard", { host: n, sid: n.dataset.sid, name: n.dataset.name, kind: n.dataset.kind, agent: n.__agent ?? null, run: n.__saRun ?? null }));
/** A spawn's card (the item never changes; its status follows the open session's state). */
function fillSubagentCard(n: CardNode, item: { type: string; sessionId: unknown; name: unknown; agent?: unknown }): void {
  n.className = "sa-card";
  n.dataset.sid = String(item.sessionId);
  n.dataset.name = String(item.name);
  n.dataset.kind = item.type === "team-member" ? "team" : "subagent";
  n.__agent = item.agent || null; // (Stage 3.9l) the agent definition it came from
  mountNow(n, "saCard", { host: n, sid: n.dataset.sid, name: n.dataset.name, kind: n.dataset.kind, agent: n.__agent, run: n.__saRun ?? null });
}
function fillSubagentReport(n: HTMLElement, item: unknown): void {
  n.className = "tool sa-report";
  mountNow(n, "saReport", { item });
}
function fillSubagentMessage(n: HTMLElement, item: unknown): void {
  n.className = "tm-msg sa-msg";
  n.dataset.from = "subagent";
  mountNow(n, "saMessage", { item });
}

if (V().on) {
  const types = V().itemType as (type: string, spec: { make?: (item: unknown) => HTMLElement; fill: (n: any, item: any) => void }) => void;
  types("subagent", { fill: fillSubagentCard });
  types("team-member", { fill: fillSubagentCard });
  types("subagent-report", { make: (item) => V().makeFoldCard(item), fill: fillSubagentReport });
  types("subagent-message", { fill: fillSubagentMessage });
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
    const n = s.id === V().currentSession?.() ? L().subagentCounts(saChildren().filter((c) => !saTeam(c))) : null;
    if (n) add(() => ["cf-warn", t("sa.deleteChildren", { count: n.count })]);
  });
  // (the entries name what the list holds: subagents, a team, or both, Stage 3.3g)
  const menuText = () => t(saTitleKey() === "sa.list" ? "sa.menu" : saTitleKey());
  const menuIcon = () => saIcon(saTitleKey() !== "sa.list");
  entry("launcher", 69, (Lr: { act: (label: string, icon: string, run: () => void) => void }) => { if (hasSubagents()) Lr.act(menuText(), menuIcon(), () => openSubagents()); });
  entry("sessionMenu", 69, (menu: { item: (o: object) => void }, s: { id: string }) => menu.item({ act: "subagents", icon: menuIcon(), text: menuText(), hidden: s.id !== V().currentSession?.() || !hasSubagents(), run: () => openSubagents() }));
  entry("headMenu", 19, (menu: { item: (o: object) => void }, p: { id: string }) => menu.item({ act: "subagents", icon: menuIcon(), text: menuText(), hidden: !hasSubagents() || V().currentProjectId?.() !== p.id, run: () => openSubagents() }));
}
