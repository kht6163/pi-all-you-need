"use strict";
// ---- Settings > Extensions > No progress (Stage 5.6d, D255 and D265 supplement; review R7 G5) ----------------------------
// One card at the top of the extensions tab with the two times after which something counts as making no progress:
// subagents and team members, after which the stall watch tells the agent that started one once (its lead for a team
// member; nothing is stopped: src/stall.ts, data/stall.json, GET/POST /api/subagents/settings {stalledMinutes}, 1..10080),
// and background tasks, stopped once they printed nothing that long (data/background.json quietMinutes, GET/POST
// /api/background, src/features/background.ts; 0: never). Their files, routes and error codes stay as they were: only
// the screen is one card (they were the subagents' and the background switch's cards' own settings), and both rows show
// whatever their switches say (each time is kept apart from its switch). The card stands before #se-list: since Stage
// 8.2b the tab (React, web/features/extensions) draws it as an empty <section id="np-card"> this fragment fills once
// (hook settingsTab, and when the pane is first drawn: PiaynBridge.legacy.extensionsDrawn), both times read again each
// time the tab shows (answers taken in the order asked: an older read never undoes a save); a language switch writes it again.
const { stallChoices } = window.PiaynLib;
// { stall, quiet: the times in minutes (null: not read yet), busy: a save under way, msg: the card's line {fn, kind} or null, seq: the newest request }
const np = { stall: null, quiet: null, busy: false, msg: null, seq: 0 };
/** A time's name: never (0), whole hours, else minutes. */
function npSpan(m) { return m === 0 ? t("np.never") : m % 60 === 0 ? t("np.hours", { count: m / 60 }) : t("np.minutes", { count: m }); }
/** The card before the extensions list (the tab's empty #np-card, filled once); null before the tab's pane is drawn. */
function npCard() {
  const card = $("np-card");
  if (!card || card.firstChild) return card;
  const h = el("h3", "card-title");
  h.id = "np-title";
  const rows = el("div", "np-rows");
  rows.id = "np-rows";
  const msg = el("p", "pv-meta np-msg");
  msg.id = "np-msg";
  msg.setAttribute("role", "status");
  msg.hidden = true;
  card.append(h, el("p", "field-hint np-lede"), rows, msg);
  return card;
}
/** One row: its name, its listbox of times (the saved one among them; "…" until read), what it does. */
function npRow(key, label, hint, value, minutes, save) {
  const row = el("div", "np-row");
  row.dataset.np = key;
  const options = value === null ? [{ value: "", label: "…", icon: "clock" }] : minutes.map((m) => ({ value: String(m), label: npSpan(m), icon: "clock" }));
  row.append(el("span", "np-label", label), mcpSelect({ key, label: "", name: label, options, value: value === null ? "" : String(value), onPick: (v) => save(Number(v)), disabled: value === null }), el("p", "field-hint np-hint", hint));
  return row;
}
/** Draws the card's texts and rows again (the focus and an open listbox kept). */
function npRender() {
  const card = npCard();
  if (!card) return;
  card.querySelector("#np-title").textContent = t("np.title");
  card.querySelector(".np-lede").textContent = t("np.lede");
  const keep = keepFocus(card, "uiKey");
  const taken = mcpListboxTake(card);
  $("np-rows").replaceChildren(
    npRow("sb-stall", t("np.agents"), t("np.agentsHint"), np.stall, np.stall === null ? [] : stallChoices(np.stall), npSaveStall),
    npRow("bg-quiet", t("np.bg"), t("np.bgHint"), np.quiet, np.quiet === null ? [] : window.PiaynLib.bgQuietChoices(np.quiet), npSaveQuiet),
  );
  mcpListboxKeep(taken, card);
  keep({ scroll: false });
  msgLine($("np-msg"), np.msg && np.msg.fn, np.msg && np.msg.kind, "pv-meta np-msg", true);
}
/** Both times, read at once; an answer a later request (a read or a save) passed is left out. */
async function npLoad() {
  const seq = ++np.seq;
  const [stall, bg] = await Promise.allSettled([api("/api/subagents/settings"), api("/api/background")]);
  if (seq !== np.seq) return;
  if (stall.status === "fulfilled" && Number.isSafeInteger(stall.value.stalledMinutes)) np.stall = stall.value.stalledMinutes;
  if (bg.status === "fulfilled" && Number.isSafeInteger(bg.value.quietMinutes)) np.quiet = bg.value.quietMinutes;
  const bad = [stall, bg].find((r) => r.status === "rejected");
  if (bad && loggedOut(bad.reason)) return;
  const err = bad && bad.reason;
  np.msg = err ? { fn: () => t("np.loadFailed", { error: requestErrorText(err.code || "", err.message, err.params) }), kind: "error" } : null;
  npRender();
}
/** A time picked: saved at once (one at a time); a failure says so on the card and the row keeps the saved one. */
async function npSave(path, body, take) {
  if (np.busy) return;
  np.busy = true;
  const seq = ++np.seq;
  try {
    take(await api(path, { method: "POST", body: JSON.stringify(body) }));
    np.msg = null;
  } catch (err) {
    if (!loggedOut(err)) np.msg = { fn: () => t("np.failed", { error: requestErrorText(err.code || "", err.message, err.params) }), kind: "error" };
  }
  np.busy = false;
  if (seq === np.seq) npRender();
}
function npSaveStall(n) {
  if (!Number.isSafeInteger(n) || n === np.stall) return;
  return npSave("/api/subagents/settings", { stalledMinutes: n }, (r) => { if (Number.isSafeInteger(r.stalledMinutes)) np.stall = r.stalledMinutes; });
}
function npSaveQuiet(n) {
  if (!Number.isSafeInteger(n) || n === np.quiet) return;
  return npSave("/api/background", { quietMinutes: n }, (r) => { if (Number.isSafeInteger(r.quietMinutes)) np.quiet = r.quietMinutes; });
}
App.on("settingsTab", (tab) => { if (tab === "extensions") { npCard(); npRender(); void npLoad(); } }, 11); // (Stage 5.6d) the card, its times read again
window.PiaynBridge.legacy.extensionsDrawn = npRender; // (Stage 8.2b) the tab's pane first drawn (its chunk came after the hook): the card filled
App.on("relocalize", () => { if ($("np-card")) npRender(); }, 181);
