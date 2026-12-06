// Running now and the subagents board (Stage 4.5a, D208; Stage 3.8i, D152; after pi-pocket (MIT) web/running-board.js
// and web/subagents-board.js; one modal with two tabs since Stage 5.6b, D291; React since Stage 8.4b): every session at
// work and every scheduled message ("Sessions"), every subagent of every session ("Subagents") on one page over the app
// (a modal, #rn-board: #app inert, one back-stack layer whichever tab shows — Esc, Back, the backdrop and Close close
// it; no route of its own). Opened from the sidebar's button beside its close (its count: the listed sessions at work),
// the launcher (Running now 72, the subagents board 85), the open session's menu (85, while it has subagents or is one),
// Alt+B (closed: the subagents tab; on the sessions tab: that tab; on it: closes) and the subagents area's link.
// The first chunk has this, store.ts and Host.tsx (the sidebar's button, the sheet's frame); the screens (Body.tsx) are
// a lazy chunk. Registered as before: the overlay's occasions, SSE sessions 132 / 135 and open 142 / 145, the list
// store (the count; sessionRow 22 until Stage 8.5d); relocalize 292 / 295 gone (useT). openBoard exposed (window.__piayn).
// (Stage 8.9h, D438) The button (its .rn-btn-slot in place side.beforeClose) and the sheet (layers) are parts of the one root.
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { hostPart, part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { BoardSlot, BoardToggle, RnButton, RunningSheet } from "./Host.tsx";
import { closeRunning, onBoardActivity, onRunningActivity, openBoard, openRunning, runningTab, showBoardView, showTab, syncCount } from "./store.ts";
import { isTyping } from "../../lib/core-ui.ts";
import { subagentList, subagentParent } from "../../lib/subagents.ts";
import { boardShortcut } from "../../lib/subagents-board-first.ts";


part("layers", RunningSheet, { order: 120 });
// the sidebar's way in: beside its close button
hostPart("side.beforeClose", { tag: "span", className: "rn-btn-slot" }, RnButton);
expose("openBoard", openBoard);
// (Stage 10.0c, D470) the board view: the sidebar's "List | Board" and the board in the main place; a session opened
// (its sid changed) goes back to the list
part("side.toggle", BoardToggle);
part("main.board", BoardSlot);
expose("showBoardView", showBoardView);

if (page.has("on")) {
  overlay("running-now", () => closeRunning(), { login: 82, hashchange: 42, "open:overlay": 42, "open:launcher": 52, "open:settings": 62, settings: 52 });
  sse("sessions", onRunningActivity, 132); // (Stage 4.5a) after onActivity (10) patched the rows
  sse("open", onRunningActivity, 142); // (Stage 4.5a: events may have been missed)
  sse("sessions", onBoardActivity, 135); // (Stage 3.8i)
  sse("open", onBoardActivity, 145);
  stores().session.subscribe((s, was) => { if (s.sid !== was.sid) showBoardView(false); });
  stores().list.subscribe(() => syncCount()); // (the rows it counts changed; was hook sessionRow 22 until Stage 8.5d)
  entry("launcher", 72, (Lr: { act: (label: string, icon: string, run: () => void, more: object) => void }) => Lr.act(t("rn.menu"), "activity", () => { page.leaveSettings(); openRunning(); }, { keywords: "running now at work busy stop scheduled schedules timeline" }));
  entry("launcher", 85, (Lr: { act: (label: string, icon: string, run: () => void, more: object) => void }) => Lr.act(t("sb.menu"), "sparkle", () => { page.leaveSettings(); openBoard(); }, { keys: "Alt B", keywords: "subagents board all sessions" }));
  // the open session's menu, while it has subagents or is one
  entry("sessionMenu", 85, (menu: { item: (o: object) => void }, s: { id: string }) => {
    const st = stores().session.getState().state;
    menu.item({ act: "subagents-board", icon: "sparkle", label: "sb.menu", hidden: s.id !== (stores().session.getState().sid || "") || !(subagentList(st).length || subagentParent(st)), run: () => openBoard() });
  });
  // Alt+B: opens the board on the subagents tab; on the sessions tab, that tab; on it, closes it; nothing behind another
  // modal or the picker
  addEventListener("keydown", (e) => {
    const app = document.getElementById("app");
    if (!app || app.hidden || !!stores().ui.getState().picker || e.defaultPrevented) return;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    if (!boardShortcut(e, { mac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
    const tab = runningTab();
    if (tab === "subagents") { e.preventDefault(); closeRunning(true); return; }
    if (tab) { e.preventDefault(); showTab("subagents"); (document.getElementById("rn-tab-subagents") as HTMLElement | null)?.focus(); return; }
    if (app.inert) return;
    e.preventDefault();
    page.leaveSettings();
    openBoard();
  });
  // a hidden browser tab asked nothing: shown again, the tab shown asks soon
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { onRunningActivity(); onBoardActivity(); } });
  syncCount();
}
