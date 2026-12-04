// Push (Stage 3.5e, D116; React since Stage 8.3g; src/push.ts, src/features/push.ts): the owner pushes the open
// session's branch to GitHub with the server's signed-in gh (never the agent: it has no push tool). The session menu's
// "Push to GitHub…", the launcher and "/push [origin|upstream]" open the dialog (./PushSheet.tsx; its steps a lazy
// chunk, ./dialog.ts). The switch is "push" (Settings > Extensions, off by default): the menu entry and the launcher
// follow it (SSE `extensions` 108, a GET when a stream opens 118, Settings > Extensions' own list through
// bridgeCall("pushFromExtList")). Hooks at push.js's orders: sessionMenu 68, launcher 68, sessionOpen 178,
// sessionClose 168, the overlay's occasions. The upload icon is in index.html's sprite.
import { createElement } from "react";
import { overlay, provide, sse } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { PushSheet } from "./PushSheet.tsx";
import { closePush, dlgLink, push, sw } from "./store.ts";

type Lent = {
  currentSession?: () => string;
  lastState?: () => { prWatchRefused?: unknown; subagentOf?: unknown } | null;
  command?: (name: string, run: (arg: unknown, sid: string) => unknown) => void;
  placeMenu?: (m: Element, btn: Element) => void;
  menuItems?: () => HTMLElement[];
  extSwitches?: () => Promise<unknown>;
  extEventBody?: (ev: unknown) => any;
};
const L = () => legacy() as Lent;
const cur = () => L().currentSession?.() || "";

/** Whether the open session works for another one (a subagent, a team member: the server refuses: push_subagent). */
const pushIsSub = (): boolean => { const s = L().lastState?.(); return !!(s && (s.prWatchRefused || s.subagentOf)); };
/** Whether the session menu of `s` has Push: the open session's, not a subagent's, while the switch is on. */
export const pushMenuShown = (s: { id?: string } | null | undefined): boolean => !!s && s.id === cur() && sw.on === true && !pushIsSub();

/** Opens the dialog for the open session (`remote`: "/push upstream"'s); its steps load with it the first time. */
export function openPush(remote = ""): void {
  const sid = cur();
  if (!sid || push.getState().open) return;
  void import("./dialog.ts").then((m) => m.openPush(sid, remote, takePushOn));
}

type MenuEl = HTMLElement & { __s?: { id?: string } | null; __btn?: HTMLElement | null };
/**
 * (Stage 3.7w) The switch became known or changed while the session menu shows: its Push entry (built hidden when the
 * menu opened, before GET /api/extensions answered) shows or hides at once, the menu placed again; a focused entry that
 * hides hands the focus to the first one.
 */
export function pushMenuFollow(): void {
  const m = document.getElementById("session-menu") as MenuEl | null;
  const b = !m || m.hidden || !m.__s ? null : m.querySelector<HTMLButtonElement>('button[data-act="push"]');
  if (!m || !b) return;
  const hide = !pushMenuShown(m.__s);
  if (b.hidden === hide) return;
  const had = document.activeElement === b;
  b.hidden = hide;
  if (m.__btn && m.__btn.isConnected) L().placeMenu?.(m, m.__btn);
  if (had) L().menuItems?.()[0]?.focus();
}
/** The switch as now known: the menu entry and the launcher follow; an open dialog that said "off" previews now (and the other way). */
export function takePushOn(on: unknown): void {
  if (typeof on !== "boolean" || on === sw.on) return;
  sw.on = on;
  pushMenuFollow();
  dlgLink.switched?.(on);
}
/** The "push" switch from a list of switches ({extensions: [{id, on}]}: the event's or GET /api/extensions'). */
function takePushSwitch(body: any): void {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e: any) => e && e.id === "push") : null;
  if (x) takePushOn(x.on);
}
/** (Stage 3.7w) Settings > Extensions' own list (a GET or a save's answer): the switch from it; a GET of ours in flight is left out. */
export function pushFromExtList(body: unknown): void {
  sw.seq++;
  takePushSwitch(body);
}
/** The "push" switch changed anywhere (`event: extensions` {extensions, rev, boot}, Stage 3.2e). */
export function onPushSwitch(ev: unknown): void {
  const body = L().extEventBody?.(ev);
  if (!body) return;
  sw.seq++;
  takePushSwitch(body);
}
/**
 * A stream opened (the first one after a load too) or reconnected: the switch is read once, with the GET the other
 * switches and Settings > Extensions share at that moment (extSwitches, Stage 5.3k).
 */
export async function loadPushSwitch(): Promise<void> {
  const seq = ++sw.seq;
  sw.loading = seq;
  let r: unknown;
  try { r = await L().extSwitches?.(); } catch { return; } finally { if (sw.loading === seq) sw.loading = 0; }
  if (seq === sw.seq) takePushSwitch(r);
}
/** (Stage 3.7w review) The switch not known yet: read it, joining the GET under way (one more would only throw that one's answer away). */
export function askPushSwitch(): void { if (sw.on === null && !sw.loading) void loadPushSwitch(); }

sheetIsland("push", () => createElement(PushSheet));
provide("pushFromExtList", pushFromExtList);
// window.__piayn.pushOn (app.d/x-piayn-window.js; the e2e forgets it to see it read again)
provide("push", { get on() { return sw.on; }, set on(v: boolean | null) { sw.on = v; } });

if (legacy().on) {
  entry("sessionMenu", 68, (menu: { item: (o: object) => void }, s: { id?: string }) => { askPushSwitch(); menu.item({ act: "push", icon: "upload", label: "push.menu", hidden: !pushMenuShown(s), run: () => openPush() }); }); // the open session's (not a subagent's), while the switch is on; not known yet: asked now, the entry follows (pushMenuFollow)
  entry("launcher", 68, (l: { act: (label: string, icon: string, run: () => void, more: object) => void }) => { if (cur() && sw.on === true && !pushIsSub()) l.act(t("push.menu"), "upload", () => openPush(), { keywords: "git push github upload branch" }); });
  // another session opened, or this one closed: the dialog goes (its preview cancelled); the switch read when not known yet
  onOpen(178, () => { closePush(false); askPushSwitch(); });
  onClose(168, () => closePush(false));
  overlay("push", () => closePush(false), { login: 68, hashchange: 28, "open:overlay": 18, "open:menu": 18, "open:launcher": 38, "open:settings": 48, settings: 38 });
  sse("extensions", onPushSwitch as (ev: { data: unknown }) => unknown, 108); // the "push" switch (Stage 3.5e)
  sse("open", () => loadPushSwitch(), 118); // the "push" switch as it is now
  // "/push" (the folder's origin, else upstream), "/push origin", "/push upstream": the dialog
  L().command?.("push", async (arg) => {
    const a = pageLib().pushArg(arg);
    if (a.usage) return () => t("push.cmdUsage");
    openPush(a.remote);
  });
}
