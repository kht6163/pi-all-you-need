// Incoming automation (Stage 5.6l, D295; review R7 G7; React since Stage 8.5i, was app.d/incoming.js): a session's ⋯ menu
// (113) and the launcher (103, the open session's) open one sheet with what can send that session a message by itself:
// its scheduled messages, its PR watches and the webhooks that post to it (lib incomingView). The open session's sheet
// follows its state (hook state 203); a forgotten session's closes (sessionForget 73); the overlay's occasions as before.
import { createElement } from "react";
import { hook, overlay, provide } from "../../core/bridge.ts";
import { entry, type LaunchBuilder, type MenuBuilder } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { IncomingSheet, preloadBody } from "./IncomingSheet.tsx";
import { closeIncoming, inc, incState, openIncoming } from "./store.ts";

type Lent = { currentSession?: () => string; leaveSettings?: () => void };
const L = () => legacy() as Lent;

sheetIsland("incoming", () => createElement(IncomingSheet));
if (typeof window !== "undefined") addEventListener("load", () => { void preloadBody(); }, { once: true }); // (its chunk after the page: see IncomingSheet)
provide("openIncoming", openIncoming);

if (legacy().on) {
  entry("sessionMenu", 113, (menu: MenuBuilder) => menu.item({ act: "incoming", icon: "log-in", label: "inc.menu", run: (s: { id: string }) => openIncoming(s.id) }));
  // (before 120: the projects stay the launcher's last rows)
  entry("launcher", 103, (b: LaunchBuilder) => { const cur = L().currentSession?.(); if (cur) b.act(t("inc.launcher"), "log-in", () => { L().leaveSettings?.(); openIncoming(cur); }, { keywords: "incoming automation schedule scheduled webhook hook pr watch github" }); });
  hook("state", 203, incState);
  hook("sessionForget", 73, (id: string) => { if (inc.getState().open && inc.getState().sid === id) closeIncoming(false); });
  overlay("incoming", () => closeIncoming(false), { login: 63, hashchange: 53, "open:overlay": 53, "open:launcher": 63, "open:settings": 53, settings: 63 });
}
