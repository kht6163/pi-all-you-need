// Scheduled messages (Stage 2.5k; Stage 5.0m, D268; React since Stage 8.2k, D418). Registers: the header chip (island
// in index.html's #sched-chip; a press opens the open session's sheet), the sheet (#sched-sheet, its inside a lazy
// chunk) with its layer's occasions, its ways in (the session ⋯ menu 110, the launcher 113, /schedule), the open
// session's schedules from its state (hook state 150; sessionOpen 190 and sessionClose 150 hide the chip), and what the
// vanilla page calls by name: openSchedules (app.d/incoming.js, window.__piayn), noteServerClock (app.js's lists).
import { createElement } from "react";
import { mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { SchedChip } from "./SchedChip.tsx";
import { SchedSheet } from "./SchedSheet.tsx";
import { closeSchedules, hideChip, noteServerClock, openSchedules, postSchedule, syncSchedules } from "./store.ts";

type Lent = {
  on?: unknown;
  command?: (name: string, run: (arg: unknown, sid: string) => unknown) => void;
  currentSession?: () => string;
  leaveSettings?: () => void;
};
const lent = () => legacy() as Lent;

sheetIsland("schedules", () => createElement(SchedSheet));
registerIsland("schedChip", SchedChip);
provide("openSchedules", openSchedules);
provide("noteServerClock", noteServerClock);
const host = typeof document !== "undefined" ? document.getElementById("sched-chip") : null;
if (host) {
  mount(host, "schedChip", { host });
  host.addEventListener("click", () => { const c = lent().currentSession?.(); if (c) void openSchedules(c); });
}

if (lent().on) {
  onState(150, syncSchedules);
  onOpen(190, hideChip);
  onClose(150, hideChip);
  entry("sessionMenu", 110, (menu: { item: (o: object) => void }) => menu.item({ act: "schedules", icon: "clock", label: "menu.schedules", run: (s: { id: string }) => openSchedules(String(s.id)) }));
  entry("launcher", 113, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => {
    const cur = lent().currentSession?.();
    if (cur) L.act(t("sched.launcher"), "clock", () => { lent().leaveSettings?.(); void openSchedules(cur); }, { keywords: "schedule scheduled messages later repeat pause resume" });
  });
  // /schedule <when> <message>: set one up; /schedule alone opens the session's scheduled messages
  lent().command?.("schedule", async (arg, sid) => {
    if (!String(arg ?? "").trim()) { void openSchedules(String(sid)); return; }
    await postSchedule(String(sid), String(arg));
  });
  overlay("schedules", () => closeSchedules(), { login: 73, hashchange: 33, "open:overlay": 23, "open:launcher": 33, "open:settings": 33, settings: 33 });
}
