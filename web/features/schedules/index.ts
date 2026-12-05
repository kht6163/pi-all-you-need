// Scheduled messages (Stage 2.5k; Stage 5.0m, D268; React since Stage 8.2k, D418). Registers: the header chip (island
// in index.html's #sched-chip; a press opens the open session's sheet), the sheet (#sched-sheet, its inside a lazy
// chunk) with its layer's occasions, its ways in (the session ⋯ menu 110, the launcher 113, /schedule), the open
// session's schedules from its state (hook state 150; sessionOpen 190 and sessionClose 150 hide the chip), and what the
// vanilla page calls by name: openSchedules (app.d/incoming.js, window.__piayn), noteServerClock (app.js's lists).
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { command } from "../../core/commands.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { SchedChip } from "./SchedChip.tsx";
import { SchedSheet } from "./SchedSheet.tsx";
import { closeSchedules, hideChip, noteServerClock, openSchedules, postSchedule, syncSchedules } from "./store.ts";

const cur = (): string => stores().session.getState().sid || "";

// (Stage 8.9f, D438) the sheet in the layers, the chip in the frame's #sched-chip; openSchedules exposed (window.__piayn,
// web/features/incoming), noteServerClock the page's port
part("layers", SchedSheet, { order: 130 }); // (the layers' order: the sheets' old import order, 10 apart)
part("sched-chip", SchedChip);
expose("openSchedules", openSchedules);
fill({ noteServerClock });
const host = typeof document !== "undefined" ? document.getElementById("sched-chip") : null;
host?.addEventListener("click", () => { const c = cur(); if (c) void openSchedules(c); });

if (page.has("on")) {
  onState(150, syncSchedules);
  onOpen(190, hideChip);
  onClose(150, hideChip);
  entry("sessionMenu", 110, (menu: { item: (o: object) => void }) => menu.item({ act: "schedules", icon: "clock", label: "menu.schedules", run: (s: { id: string }) => openSchedules(String(s.id)) }));
  entry("launcher", 113, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => {
    const c = cur();
    if (c) L.act(t("sched.launcher"), "clock", () => { page.leaveSettings(); void openSchedules(c); }, { keywords: "schedule scheduled messages later repeat pause resume" });
  });
  // /schedule <when> <message>: set one up; /schedule alone opens the session's scheduled messages
  command("schedule", async (arg, sid) => {
    if (!String(arg ?? "").trim()) { void openSchedules(String(sid)); return; }
    await postSchedule(String(sid), String(arg));
  });
  overlay("schedules", () => closeSchedules(), { login: 73, hashchange: 33, "open:overlay": 23, "open:launcher": 33, "open:settings": 33, settings: 33 });
}
