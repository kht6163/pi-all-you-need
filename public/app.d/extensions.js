"use strict";
// ---- Settings > Extensions (Stage 3.1a; pi-pocket's Extensions sheet, src/features/extensions.ts) --------------------
// One card per switch from GET /api/extensions: its title and description (lib.d/extensions.js extensionRows), Off / On
// (a radiogroup, as Settings > Models' session titles), and a line with its default. A choice is saved at once (POST
// /api/extensions; back at the default it follows the default again) and applies from each session's next message. The
// buttons are disabled while a save is in flight; a failed save puts the switch back and says so.
const { extensionRows, extensionChoice, extensionNote } = window.PiaynLib;
let extList = null, extBusy = false, extMsg = null, extLoadFailed = false, extSeq = 0;
function setExtMsg(fn, kind) {
  extMsg = fn ? { fn, kind } : null;
  const m = $("se-msg");
  m.hidden = !fn;
  m.textContent = fn ? fn() : "";
  m.className = `pv-meta ${kind || ""}`.trim();
}
function extCard(row) {
  const card = el("section", "card st-card se-card");
  card.dataset.ext = row.id;
  const h = el("h3", "card-title", row.title);
  h.id = `se-h-${row.id}`;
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
  return card;
}
function renderExtensions() {
  const list = $("se-list"), focused = list.contains(document.activeElement) ? document.activeElement.closest("[data-ext]") : null;
  if (!extList) {
    list.replaceChildren(el("p", "field-hint", t(extLoadFailed ? "ext.loadFailed" : "ext.loading")));
  } else {
    // (texts again on a language switch: the rows keep the server's values, extensionRows only adds the texts)
    extList = extensionRows({ extensions: extList });
    list.replaceChildren(...(extList.length ? extList.map(extCard) : [el("p", "field-hint", t("ext.none"))]));
  }
  if (focused) list.querySelector(`[data-ext="${CSS.escape(focused.dataset.ext)}"] [aria-checked="true"]`)?.focus();
  setExtMsg(extMsg && extMsg.fn, extMsg && extMsg.kind);
}
async function loadExtensions() {
  if (extBusy) return;
  const seq = extSeq;
  try {
    const r = await api("/api/extensions");
    // (a save started meanwhile: its answer is newer than this list)
    if (seq !== extSeq) return;
    extList = extensionRows(r);
    extLoadFailed = false;
    // (a fresh list, e.g. changed in another tab: the last save's line may no longer match the switches)
    extMsg = null;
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
  const prev = extList, refocus = $("se-list").contains(document.activeElement);
  extList = extList.map((r) => (r.id === id ? { ...r, on } : r));
  renderExtensions();
  try {
    const r = await api("/api/extensions", { method: "POST", body: JSON.stringify(extensionChoice(row, on)) });
    extList = extensionRows(r);
    // (its title in the language shown when the message is drawn again)
    setExtMsg(() => t(on ? "ext.savedOn" : "ext.savedOff", { name: ((extList || []).find((x) => x.id === id) || row).title }), "ok");
  } catch (err) {
    extList = prev;
    if (!(err.message === "unauthorized" && !err.code)) setExtMsg(() => (err.code ? requestErrorText(err.code, err.message, err.params) : t("ext.saveFailed")), "error");
  }
  extBusy = false;
  renderExtensions();
  // (the buttons were disabled meanwhile: the focus goes back to the card's chosen one)
  if (refocus) $("se-list").querySelector(`[data-ext="${CSS.escape(id)}"] [aria-checked="true"]`)?.focus();
}
App.on("relocalize", () => { if (page === "settings" && settingsTab === "extensions") renderExtensions(); }, 185);
