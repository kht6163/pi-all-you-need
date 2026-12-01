"use strict";
// ---- Settings > Extensions (Stage 3.1a; pi-pocket's Extensions sheet, src/features/extensions.ts) --------------------
// One card per switch from GET /api/extensions: its title and description (lib.d/extensions.js extensionRows), Off / On
// (a radiogroup, as Settings > Models' session titles), and a line with its default. A choice is saved at once (POST
// /api/extensions; back at the default it follows the default again) and applies from each session's next message. The
// buttons are disabled while a save is in flight; a failed save puts the switch back and says so.
// Live (Stage 3.2e, D91): a change from any tab or device comes as `event: extensions` {extensions, rev, boot} on this
// page's stream and replaces the list (re-rendered when the tab shows), with no request. Every list the server sends
// carries its revision; the newest one seen (extRev, {rev, boot}) stays: a GET or save answer older than an event is left
// out, and a list from a restarted server (another boot) is taken. When a stream (re)opens while the tab shows, the tab
// loads again (an event sent while it was down is not replayed).
// (Stage 5.6k, D294) Switches a feature groups (lib.d registerExtensionGroup: GitHub's pr-watch, push and pr-comment)
// share one card, a block each: its own title, description (warnings and all), Off / On, default line and extCard hook,
// so each stays its own switch; the group's card stands where its first member is in the server's order.
const { extensionRows, extensionChoice, extensionNote, extensionRev, extensionNewer, extensionGroups } = window.PiaynLib;
let extList = null, extBusy = false, extMsg = null, extLoadFailed = false, extSeq = 0, extRev = null, extServer = null;
/** (Stage 3.7r) The card a link asked for (openExtension): scrolled into view and its switch focused at the next render with the list. */
let extWant = null;
/** Settings > Extensions with one switch's card in view and its chosen option focused (e.g. MCP's "turn it on" link). */
function openExtension(id) {
  extWant = id;
  openSettings("extensions"); // (its pane's load renders the list: the card is found then)
}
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
/** Takes a list the server sent (an answer, or an event: `event`) when it is not older than the one shown; whether it did. */
function takeExtensions(body, event) {
  const rev = extensionRev(body);
  if (!extensionNewer(rev, extRev, event)) return false;
  if (rev) extRev = rev;
  extList = extServer = extensionRows(body);
  if (!event && typeof spendFromExtList === "function") spendFromExtList(body); // the "spend" switch (Stage 3.5n; events reach spend.js itself)
  if (!event && typeof pushFromExtList === "function") pushFromExtList(body); // the "push" switch (Stage 3.7w; events reach push.js itself)
  if (!event && typeof tagsFromExtList === "function") tagsFromExtList(body); // the "session-tags" switch (Stage 3.8h; events reach session-tags.js itself)
  return true;
}
function setExtMsg(fn, kind) {
  extMsg = fn ? { fn, kind } : null;
  msgLine($("se-msg"), fn, kind);
}
/**
 * A switch's block: its title, description, Off / On and default line, as a card of its own or (inGroup) one member of a
 * group's card (a labelled group under the card's title; Stage 5.6k). Either way it carries `data-ext` (the focus kept
 * across a render, openExtension's target) and is the card a feature's extCard handler adds its own setting to.
 */
function extSwitchBlock(row, inGroup) {
  const card = inGroup ? el("div", "se-sub") : el("section", "card st-card se-card");
  card.dataset.ext = row.id;
  const h = el(inGroup ? "h4" : "h3", inGroup ? "se-sub-title" : "card-title", row.title);
  h.id = `se-h-${row.id}`;
  if (inGroup) card.setAttribute("role", "group");
  card.setAttribute("aria-labelledby", h.id);
  card.appendChild(h);
  if (row.desc) card.appendChild(el("p", "field-hint", row.desc));
  const seg = el("div", "seg st-seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-labelledby", h.id);
  for (const opt of ["off", "on"]) {
    const b = el("button", "seg-btn");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.extOpt = opt;
    b.appendChild(el("span", "", t(opt === "on" ? "ext.on" : "ext.off")));
    setRadio(b, (opt === "on") === row.on);
    b.disabled = extBusy;
    seg.appendChild(b);
  }
  radioGroup(seg, (b) => saveExtension(row.id, b.dataset.extOpt === "on"));
  card.appendChild(seg);
  card.appendChild(el("p", "field-hint se-note", extensionNote(row)));
  App.emit("extCard", row, card); // a feature's own setting on its card (Stage 3.9v)
  return card;
}
/** A group's card (Stage 5.6k): the group's title and short description, then each member's block in the server's order. */
function extGroupCard(g) {
  const card = el("section", "card st-card se-card se-group");
  card.dataset.extGroup = g.group;
  const h = el("h3", "card-title", t(`ext.group.${g.group}.title`));
  h.id = `se-g-${g.group}`;
  card.setAttribute("aria-labelledby", h.id);
  card.appendChild(h);
  card.appendChild(el("p", "field-hint", t(`ext.group.${g.group}.desc`)));
  for (const row of g.rows) card.appendChild(extSwitchBlock(row, true));
  return card;
}
/** The tab's cards for the rows shown: a card per switch, one per group (lib extensionGroups). */
function extCards(rows) { return extensionGroups(rows).map((g) => (g.group ? extGroupCard(g) : extSwitchBlock(g.row, false))); }
function renderExtensions() {
  const list = $("se-list"), focused = list.contains(document.activeElement) ? document.activeElement.closest("[data-ext]") : null;
  let taken = null;
  if (!extList) {
    list.replaceChildren(el("p", "field-hint", t(extLoadFailed ? "ext.loadFailed" : "ext.loading")));
  } else {
    // (texts again on a language switch: the rows keep the server's values, extensionRows only adds the texts)
    extList = extensionRows({ extensions: extList });
    // (a feature's listbox on its card stays open across the render: app.d/mcp.js, Stage 4.9j)
    taken = mcpListboxTake(list);
    list.replaceChildren(...(extList.length ? extCards(extList) : [el("p", "field-hint", t("ext.none"))]));
  }
  if (focused) list.querySelector(`[data-ext="${CSS.escape(focused.dataset.ext)}"] [aria-checked="true"]`)?.focus();
  mcpListboxKeep(taken, list);
  if (extWant && extList) {
    const card = list.querySelector(`[data-ext="${CSS.escape(extWant)}"]`);
    extWant = null;
    if (card) { card.scrollIntoView({ block: "nearest" }); card.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true }); }
  }
  setExtMsg(extMsg && extMsg.fn, extMsg && extMsg.kind);
}
async function loadExtensions() {
  if (extBusy) return;
  const seq = extSeq;
  try {
    const r = await extSwitches();
    // (a save started meanwhile: its answer is newer than this list)
    if (seq !== extSeq) return;
    extLoadFailed = false;
    // (a fresh list, e.g. changed in another tab: the last save's line may no longer match the switches)
    if (takeExtensions(r, false)) extMsg = null;
  } catch (err) { if (err.message === "unauthorized" || seq !== extSeq) return; extLoadFailed = !extList; }
  renderExtensions();
}
App.settingsPane("extensions", { load: loadExtensions });
async function saveExtension(id, on) {
  const row = extList && extList.find((r) => r.id === id);
  // (no early return when the card already shows `on`: it may be stale, changed from another tab; the POST is idempotent)
  if (extBusy || !row) return;
  extBusy = true;
  extSeq++;
  const refocus = $("se-list").contains(document.activeElement);
  extList = extList.map((r) => (r.id === id ? { ...r, on } : r));
  renderExtensions();
  try {
    const r = await api("/api/extensions", { method: "POST", body: JSON.stringify(extensionChoice(row, on)) });
    // (its title in the language shown when the message is drawn again)
    if (takeExtensions(r, false)) setExtMsg(() => t(on ? "ext.savedOn" : "ext.savedOff", { name: ((extList || []).find((x) => x.id === id) || row).title }), "ok");
    // (an event newer than this answer came meanwhile, a later change from elsewhere: its list stays, no saved line)
    else { extList = extServer; setExtMsg(null); }
  } catch (err) {
    // (the last list the server sent: an event during the save may have changed it)
    extList = extServer;
    if (!loggedOut(err)) setExtMsg(errLine(err, "ext.saveFailed"), "error");
  }
  extBusy = false;
  renderExtensions();
  // (the buttons were disabled meanwhile: the focus goes back to the card's chosen one)
  if (refocus) $("se-list").querySelector(`[data-ext="${CSS.escape(id)}"] [aria-checked="true"]`)?.focus();
}
App.on("relocalize", () => { if (page === "settings" && settingsTab === "extensions") renderExtensions(); }, 185);
/**
 * `event: extensions` {extensions, rev, boot} (Stage 3.2e): the list changed (here or in another tab or device). A newer list
 * replaces the one kept, a GET started before it is left out (extSeq), and the tab re-renders when it shows. No request.
 * A save in flight keeps its disabled buttons; its answer, if older, does not undo this list.
 */
function onExtensionsEvent(ev) {
  const body = extEventBody(ev);
  if (!body) return;
  if (!takeExtensions(body, true)) return; // (nothing new: e.g. this tab's own save, its answer already taken)
  extSeq++;
  extLoadFailed = false;
  extMsg = null; // (the last save's line may no longer match the switches)
  if (page === "settings" && settingsTab === "extensions") renderExtensions();
}
App.onSse("extensions", onExtensionsEvent, { stream: "both", order: 63 }); // a switch changed anywhere (Stage 3.2e)
/**
 * A stream opened or reconnected (EventSource's own `open`; Stage 3.2e): an `event: extensions` sent while it was down
 * (a network drop, a restarting server) is not sent again, so the tab, when it shows, loads the list again. One GET,
 * only then, the one the features' switches share (extSwitches); loadExtensions leaves it to a save in flight.
 */
function onExtensionsStreamOpen() {
  if (page === "settings" && settingsTab === "extensions") loadExtensions();
}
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
