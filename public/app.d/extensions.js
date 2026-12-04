"use strict";
// ---- Settings > Extensions: what the vanilla page keeps (Stage 3.1a; the tab is React's since Stage 8.2b, D417) ------
// The tab (its cards, load, save and line) is web/features/extensions. Kept here, as other fragments use them: the
// shared GET of the switches (extSwitches), an event's body parsed once (extEventBody), openExtension, and
// renderExtensions (web/features/background redraws its limit on the background switch's card). The page's streams are
// still vanilla (no SSE hub before 8.5/8.6): `event: extensions` and a stream's `open` go to the tab's store through
// bridgeCall. What the tab borrows: extSwitches, extCard (App.emit("extCard"): a feature's own setting on its card),
// extListTaken (the switches that read a GET's or save's answer: spend, push, session-tags).
/** Settings > Extensions with one switch's card in view and its chosen option focused (e.g. MCP's "turn it on" link). */
function openExtension(id) {
  bridgeCall("extensionsWant", id); // (Stage 8.2b: the tab's store; its list, when it shows, finds the card)
  openSettings("extensions");
}
/** (Stage 8.2b) The cards a feature added to (extCard) drawn again at once: background's limit after a save or a read. */
function renderExtensions() { bridgeCall("extensionsRedraw"); }
/**
 * GET /api/extensions for everyone who asks while one is under way (Stage 5.3k, review fe-perf §2): the features that read
 * their switch when a stream opens (push, spend, session-tags, design; host-mode's until Stage 6.5b), ssh's first look, and this tab's
 * load, so a stream's open sends one, not one each (five on every session switch). Shared only while it runs; each caller
 * keeps its own guard against an older answer (a seq, the list's revision). The answer is read, never changed.
 */
let extSwitchesLoad = null;
function extSwitches() {
  if (!extSwitchesLoad) extSwitchesLoad = api("/api/extensions").finally(() => { extSwitchesLoad = null; });
  return extSwitchesLoad;
}
/** An `event: extensions` body, parsed once for all its handlers (Stage 5.3k; ten features listen): null when it is not JSON. */
const extEventBodies = new WeakMap();
function extEventBody(ev) {
  if (!extEventBodies.has(ev)) { let body = null; try { body = JSON.parse(ev.data); } catch {} extEventBodies.set(ev, body); }
  return extEventBodies.get(ev);
}
Object.assign(window.PiaynBridge.legacy, {
  extSwitches,
  extCard: (row, card) => App.emit("extCard", row, card), // a feature's own setting on its card (Stage 3.9v)
  extListTaken: (body) => {
    if (typeof spendFromExtList === "function") spendFromExtList(body); // the "spend" switch (Stage 3.5n; events reach spend.js itself)
    bridgeCall("pushFromExtList", body); // the "push" switch (Stage 3.7w; React since Stage 8.3g, web/features/push; events reach it itself)
    bridgeCall("tagsFromExtList", body); // the "session-tags" switch (Stage 3.8h; React since Stage 8.5e, web/features/session-tags; events reach it itself)
  },
});
/**
 * `event: extensions` {extensions, rev, boot} (Stage 3.2e): the list changed (here or in another tab or device); the tab's
 * store takes it when it is newer (web/features/extensions/store.ts onEvent). No request.
 */
function onExtensionsEvent(ev) {
  const body = extEventBody(ev);
  if (body) bridgeCall("extensionsEvent", body);
}
App.onSse("extensions", onExtensionsEvent, { stream: "both", order: 63 }); // a switch changed anywhere (Stage 3.2e)
/**
 * A stream opened or reconnected (EventSource's own `open`; Stage 3.2e): an `event: extensions` sent while it was down
 * is not sent again, so the tab, when it shows, loads the list again (store.ts onStreamOpen: the GET extSwitches shares).
 */
function onExtensionsStreamOpen() { bridgeCall("extensionsStreamOpen"); }
App.onSse("open", onExtensionsStreamOpen, { stream: "both", order: 73 }); // a stream (re)opened: events may have been missed (Stage 3.2e)

// ---- the phone's settings tab bar (Stage 3.7k) -----------------------------------------------------------------------------
/**
 * Below 600px the tab bar scrolls sideways on its own (css.d/extensions.css: the chosen tab shows its whole name, an icon
 * tab is 40px, 44px on a touch screen), so the chosen tab is kept in the bar's view: a tab just chosen, which grows to show
 * its name (a tap on an icon near the edge) — not the same tab announced again (catchUp on a window focus: a bar a person
 * scrolled stays where it is) — and the bar or a tab laid out or resized (opened straight from the URL while the page
 * starts, the names in another language, a turned phone). Only when the bar overflows (never on a desktop's column).
 */
let stTabSeen = "";
function stTabShow(b) {
  const bar = $("st-tabs");
  if (b && bar && bar.clientWidth && bar.scrollWidth > bar.clientWidth && typeof b.scrollIntoView === "function") b.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function stTabIntoView(tab) {
  const bar = $("st-tabs");
  if (!bar || !bar.clientWidth || tab === stTabSeen) return; // (not laid out yet: the resize below brings it)
  stTabSeen = tab;
  stTabShow($(`st-tab-${tab}`));
}
App.on("settingsTab", stTabIntoView, 17);
if (typeof ResizeObserver === "function" && $("st-tabs")) {
  const ro = new ResizeObserver(() => stTabShow($("st-tabs").querySelector('[aria-selected="true"]')));
  for (const n of [$("st-tabs"), ...$("st-tabs").querySelectorAll('[role="tab"]')]) ro.observe(n); // (a tab grows when its name comes: the language)
}
