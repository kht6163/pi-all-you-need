"use strict";
// ---- the design canvas's System view (Stage 4.2d, D201; after pi-pocket (MIT) 0.27.0's System view, a smaller one): the
// project's design system (src/design/system.ts; GET /api/sessions/<id>/design/system, read with the design list: dssLoad
// from design.js's dsnLoad) in the board's place, chosen from the design picker's first row "Design system" (shown when
// the session's folder has one) or with /design-open system; the session's canvas memory keeps it (dsnMem's sys,
// sysMode). Sections with their counts: Colors (a swatch, the variable, the value in the chosen mode — its alias, "same
// as default" — and the contrast badge), Type (a sample line in the family / weight), Spacing & sizes (a bar for px /
// rem), Shadows (a card with the shadow), Motion (the value), Problems and Guidelines (guidelines.md as plain text). A
// mode seg when there is more than one mode.
// Edit mode (Stage 4.5d, D211; after pi-pocket (MIT) 0.28.0-beta.3's System view editing, a smaller part): with the
// design switch on, Edit puts a field under each token for its value in the chosen mode (a color: its text and the
// native color input; a font weight: a list; the rest: text, shadows and cubic-beziers as CSS-like text); the view
// shows each change at once (lib.d designEditPreview: the samples, aliases, "same as default", contrast measured again;
// every value checked again before it is painted), Undo takes back the last change, a changed row's ↺ its own, Discard
// all every one, Save writes them (PUT …/design/system {base, edits}: the files' sha256 as read; src/design/system-edit.ts).
// The edit lives in the session's canvas memory (m.sysEdit; lib.d's state), so closing the canvas keeps it. Tokens are
// not added, removed or renamed here, nor modes or the guidelines (the hint says so: the files, or Pi).
// The samples under the app's CSP (style-src 'self': no style attribute, no inline style element): one constructable stylesheet,
// adopted once and written only by dssPaint with lib.d designSystemSheet's text — each rule's selector from an integer
// (data-dss-i), its one property fixed by the sample's kind, its value a token's value resolved and checked again
// (designCssValueOk). Every token's text reaches the DOM as textContent (el(), uiSeg, uiInput, mcpSelect), never as markup.
// No registrations of its own: design.js's (state 181, relocalize 281, …) redraw the canvas, and dsnRender calls dssView.
const { DESIGN_SYSTEM_ROW, designSystemGroups, designSystemModes, designSystemMode, designTokenValue, designSystemSheet, designContrastBadge, designIssueText, designSystemOption } = window.PiaynLib;
const { DESIGN_EDIT_WEIGHTS, designEditKey, designEditText, designEditValue, designEditValueOf, designEditPut, designEditUndo, designEditRevert, designEditList, designEditPreview, designEditRebase, designColorHex, designResolve } = window.PiaynLib;
const dssWrite = dssSheet();
let dssLast = "";
/** The view's constructable stylesheet, adopted once (appended: another adopted sheet stays); an old browser without
    one gets a writer that does nothing (the values as text only). No other place in this file adopts or writes one. */
function dssSheet() {
  try {
    const sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return (text) => sheet.replaceSync(text);
  } catch {
    return () => {};
  }
}
/** Writes the view's sheet from checked rows only (designSystemSheet); "" empties it. */
function dssPaint(rows) {
  const text = designSystemSheet(rows);
  if (text === dssLast) return;
  dssLast = text;
  try { dssWrite(text); } catch {}
}
/** GET's answer as the view keeps it: {system, base, raw} (base and raw: what a save starts from), or null. */
const dssStateOf = (r) => (r && r.system && typeof r.system === "object" && Array.isArray(r.system.tokens) ? { system: r.system, base: r.base && typeof r.base === "object" ? r.base : null, raw: r.raw && typeof r.raw === "object" ? r.raw : {} } : null);
/** Reads the session's design system with its design list (the newest read wins); a gone system leaves the view. */
async function dssLoad() {
  if (!dsn) return;
  const sid = dsn.sid, seq = dsn.sseq = (dsn.sseq || 0) + 1;
  let r;
  try { r = await api(`${designListUrl(sid)}/system`); } catch (err) { if (err.message === "unauthorized" && !err.code) return; r = null; }
  if (!dsn || dsn.sid !== sid || dsn.sseq !== seq) return;
  if (r === null && dsn.system !== undefined) return; // (a failed read keeps what was shown)
  dsn.sysState = dssStateOf(r);
  dsn.system = dsn.sysState ? dsn.sysState.system : null;
  const m = dsnMemOf(sid);
  if (m.sys && !dsn.system) { m.sys = false; m.sysEdit = null; notice(() => t("design.sys.none"), "info"); }
  // (an edit with no change yet follows the files; one with changes keeps what it started from: Save checks it)
  if (m.sysEdit && !m.sysEdit.changes.length && !m.sysEdit.saving && dsn.sysState && dsn.sysState.base) m.sysEdit.state = dsn.sysState;
  dsnRender();
}
/** The picker's rows: "Design system" first when the folder has one, then the designs. */
function dssOptions(list) {
  const rows = designOptions(list);
  return dsn && dsn.system ? [designSystemOption(dsn.system), ...(rows.length ? [{ sep: true }] : []), ...rows] : rows;
}
const dssModeName = (mode) => (mode === "default" ? t("design.sys.modeDefault") : mode);
/** Whether the view may edit: the design switch on and a read that gave its base. */
const dssCanEdit = () => !!(dsn && dsn.sysState && dsn.sysState.base && (dsn.list ? dsn.list.on !== false : dsnOn !== false));
/**
 * The System view of `sys` in the mode the session's memory `m` chose (its sheet written for that mode); while `m`'s
 * edit is on, of the system it started from with its changes (designEditPreview), a field under each token.
 */
function dssView(sys, m) {
  const ed = m.sysEdit && m.sysEdit.state && m.sysEdit.state.system ? m.sysEdit : null;
  if (!ed) m.sysEdit = null;
  const from = ed ? ed.state.system : sys, shown = ed ? designEditPreview(from, ed) : sys;
  const mode = designSystemMode(from, m.sysMode);
  m.sysMode = mode;
  const modes = designSystemModes(from);
  // (a field that had the focus keeps its caret when the view is drawn again: dsnRender gives the focus back)
  const a = document.activeElement;
  const caret = ed && a && a.dataset && typeof a.dataset.uiKey === "string" && a.dataset.uiKey.startsWith("dse:") && typeof a.selectionStart === "number" ? { key: a.dataset.uiKey, s: a.selectionStart, e: a.selectionEnd } : null;
  if (caret) queueMicrotask(() => { const n = document.activeElement; if (n && n.dataset && n.dataset.uiKey === caret.key) try { n.setSelectionRange(caret.s, caret.e); } catch {} });
  const box = el("div", "dss");
  box.id = "dss";
  box.dataset.mode = mode;
  box.dataset.edit = ed ? "on" : "off";
  const head = el("div", "dss-head");
  const title = el("div", "dss-title");
  title.append(el("h2", "", t("design.sys.title")), el("span", "dss-sub", t("design.sys.sub", { count: from.tokens.length, modes: modes.length })));
  head.append(title);
  if (modes.length > 1) head.append(uiSeg("dss-mode", t("design.sys.mode"), modes.map((k) => [k, dssModeName(k)]), mode, (k) => { m.sysMode = k; if (m.sysEdit) m.sysEdit.open = null; dsnRender(); }));
  if (!ed && dssCanEdit()) head.append(dsnBtn("btn btn-sm btn-outline dse-start", "pencil", t("design.sys.edit.start"), "dse-edit"));
  box.append(head);
  const live = { mode, rows: [], toks: [], bar: null };
  if (ed) { live.bar = dssBar(ed, mode); box.append(live.bar, el("p", "dsn-hint dse-help", t("design.sys.edit.help", { mode: dssModeName(mode) }))); }
  else box.append(el("p", "dsn-hint dss-ro", t(dssCanEdit() ? "design.sys.editHint" : "design.sys.readOnly")));
  const rows = live.rows;
  const paint = (node, kind, css, name) => { node.classList.add("dss-p"); node.dataset.dssI = String(rows.length); rows.push({ i: rows.length, kind, css, name }); };
  const dirty = ed ? new Set(designEditList(ed).map((x) => designEditKey(x.mode, x.path))) : new Set();
  for (const g of designSystemGroups(shown)) {
    if (!g.tokens.length) continue;
    const list = el("div", `dss-list dss-${g.key}`);
    for (const tok of g.tokens) list.append(dssToken(shown, tok, mode, g.key, paint, ed && { ed, live, dirty }));
    box.append(dssSection(g.key, g.tokens.length, list));
  }
  // Problems: the errors and warnings, as text (while editing: of the files the edit started from)
  const errs = Array.isArray(from.errors) ? from.errors : [], warns = Array.isArray(from.warnings) ? from.warnings : [];
  const probs = el("ul", "dss-problems");
  for (const [kind, list] of [["error", errs], ["warning", warns]]) for (const x of list) {
    const li = el("li", `dss-issue ${kind}`);
    li.append(el("b", "", t(`design.sys.${kind}`)), el("span", "", designIssueText(x)));
    probs.append(li);
  }
  if (!errs.length && !warns.length) probs.append(el("li", "dss-issue none", t("design.sys.noProblems")));
  if (from.skipped) probs.append(el("li", "dss-issue none", t("design.sys.skipped", { count: from.skipped })));
  box.append(dssSection("problems", errs.length + warns.length, probs));
  // Guidelines: guidelines.md as plain text (never markup)
  if (typeof from.guidelines === "string" && from.guidelines.trim()) box.append(dssSection("guidelines", null, el("pre", "dss-guide", from.guidelines)));
  dssPaint(rows);
  box.__dse = live;
  box.addEventListener("click", dssClick);
  return box;
}
/** A section: its heading with the count, then its body. */
function dssSection(key, count, body) {
  const s = el("section", "dss-sec");
  s.dataset.sec = key;
  const h = el("h3", "dss-h", t(`design.sys.${key}`));
  if (count !== null) h.append(el("span", "dss-n", String(count)));
  s.append(h, body);
  return s;
}
/** A token's value in `mode` and what goes with it (an alias, "same as default", the contrast badge), into `vals`. */
function dssValues(vals, sys, tok, mode, sec) {
  const v = designTokenValue(sys, tok, mode);
  const val = el("div", "dss-val");
  val.append(el("span", "dss-v", v.alias ? t("design.sys.alias", { name: v.alias }) : v.css));
  if (v.alias && v.resolved) val.append(el("span", "dss-res", v.resolved));
  if (v.same) val.append(el("span", "dss-same", t("design.sys.same")));
  vals.replaceChildren(val);
  if (sec === "colors") {
    const badge = designContrastBadge(tok, mode);
    if (badge) {
      const b = el("span", "dss-badge", badge.text);
      b.dataset.status = badge.status;
      b.title = t("design.sys.on", { name: tok.contrast.on });
      vals.append(b);
    }
  }
  return v;
}
/** One token's row: its sample (painted), its variable, its value in `mode` and what goes with it; editing: its field. */
function dssToken(sys, tok, mode, sec, paint, edit) {
  const row = el("div", `dss-tok dss-t-${sec}`);
  row.dataset.token = tok.name;
  const info = el("div", "dss-info"), vals = el("div", "dss-vals");
  info.append(el("code", "dss-var", tok.cssVar), vals);
  const v = dssValues(vals, sys, tok, mode, sec);
  if (tok.description) info.append(el("div", "dss-desc", tok.description));
  if (sec === "colors") {
    const sw = el("div", "dss-sw"), color = el("div", "dss-swc");
    sw.append(color);
    paint(color, "swatch", v.resolved, tok.name);
    row.append(sw, info);
  } else if (sec === "type") {
    const sample = el("div", "dss-sample", t("design.sys.sample"));
    paint(sample, tok.type === "fontWeight" ? "weight" : "family", v.resolved, tok.name);
    row.append(sample, info);
  } else if (sec === "space") {
    row.append(info);
    if (tok.type === "dimension") {
      const track = el("div", "dss-track"), bar = el("div", "dss-bar");
      paint(bar, "bar", v.resolved, tok.name);
      track.append(bar);
      row.append(track);
    }
  } else if (sec === "shadows") {
    const card = el("div", "dss-shadow");
    paint(card, "shadow", v.resolved, tok.name);
    row.append(card, info);
  } else row.append(info);
  if (edit) {
    const key = designEditKey(mode, tok.name);
    const f = dssField(edit.ed, tok, mode, sys);
    row.append(f.box);
    row.classList.toggle("dse-changed", edit.dirty.has(key));
    row.classList.toggle("dse-bad", edit.ed.bad.has(key));
    edit.live.toks.push({ row, name: tok.name, sec, vals, input: f.input, pick: f.pick });
  }
  return row;
}

// ---- Edit mode (Stage 4.5d)
/** The edit bar: how many changes, Undo, Discard all, Save, Done; a refused save's problems. Kept up by dssBarSync. */
function dssBar(ed, mode) {
  const bar = el("div", "dse-bar");
  bar.id = "dse-bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", t("design.sys.edit.bar"));
  const status = el("span", "dse-status");
  status.setAttribute("role", "status");
  const acts = el("div", "dse-acts");
  acts.append(
    dsnBtn("btn btn-sm btn-ghost dse-undo", "rotate-ccw", t("design.sys.edit.undo"), "dse-undo"),
    dsnBtn("btn btn-sm btn-ghost dse-discard", "x", t("design.sys.edit.discard"), "dse-discard"),
    dsnBtn("btn btn-sm btn-primary dse-save", "check", t(ed.saving ? "design.sys.edit.saving" : "design.sys.edit.save"), "dse-save"),
    dsnBtn("btn btn-sm btn-outline dse-done", "", t("design.sys.edit.done"), "dse-done"),
  );
  bar.append(status, acts);
  if (ed.problems.length) {
    const p = el("div", "dse-problems");
    p.setAttribute("role", "alert");
    const ul = el("ul");
    for (const x of ed.problems.slice(0, 20)) ul.append(el("li", "", designIssueText(x)));
    p.append(el("p", "", t("design.sys.edit.problems")), ul);
    bar.append(p);
  }
  bar.__mode = mode;
  dssBarSync(bar, ed);
  return bar;
}
/** The bar's count and buttons for the edit as it is now (texts written only when they change: a live region). */
function dssBarSync(bar, ed) {
  const n = designEditList(ed).length;
  const status = bar.querySelector(".dse-status");
  const text = n ? t("design.sys.edit.count", { count: n }) : t("design.sys.edit.none", { mode: dssModeName(bar.__mode) });
  if (status.textContent !== text) status.textContent = text;
  const set = (act, off, title) => { const b = bar.querySelector(`[data-act="${act}"]`); b.disabled = off; if (title) { b.title = title; } else b.removeAttribute("title"); };
  set("dse-undo", !ed.changes.length || ed.saving);
  set("dse-discard", !ed.changes.length || ed.saving);
  set("dse-save", !n || ed.bad.size > 0 || ed.saving, ed.bad.size ? t("design.sys.edit.fix") : "");
  set("dse-done", n > 0 || ed.saving, n ? t("design.sys.edit.doneHint") : "");
}
/** A token's field for its value in `mode`: {box, input?, pick?} (a color: the text and the native color input). */
function dssField(ed, tok, mode, sys) {
  const key = designEditKey(mode, tok.name);
  const now = designEditValueOf(ed, key);
  const shown = (tok.modes[mode] || tok.modes.default || {}).css || "";
  const text = ed.text.has(key) ? ed.text.get(key) : designEditText(tok.type, now.value, shown);
  const label = t("design.sys.edit.value", { name: tok.name, mode: dssModeName(mode) });
  const box = el("div", "dse-field");
  let input = null, pick = null;
  // (a weight from the list; a reference stays text: {font.weight.bold})
  const ref = typeof now.value === "string" && /^\{.*\}$/.test(now.value);
  const weight = tok.type === "fontWeight" && !ref && !ed.text.has(key) && /^\d+$/.test(designResolve(sys, tok, mode));
  if (weight) {
    // a weight from the list (the value it has first when it is none of them)
    const cur = Number(designResolve(sys, tok, mode));
    const opts = [...new Set([...(DESIGN_EDIT_WEIGHTS.includes(cur) ? [] : [cur]), ...DESIGN_EDIT_WEIGHTS])].filter(Number.isFinite).map((w) => ({ value: w, label: String(w) }));
    box.append(mcpSelect({ key: `dse:${key}`, label: "", name: t("design.sys.edit.weight", { name: tok.name }), options: opts, value: cur, disabled: ed.saving, onPick: (w) => { const n = Number(w); if (!Number.isInteger(n)) return; designEditPut(ed, key, tok.type, n); ed.open = null; ed.text.delete(key); ed.bad.delete(key); dsnRender(); } }));
  } else {
    const field = uiInput({ key: `dse:${key}`, value: text, oninput: (s) => dssInput(key, tok.type, s), mono: true, label, invalid: ed.bad.has(key), disabled: ed.saving });
    input = field.querySelector("input");
    input.addEventListener("change", () => { if (ed.open === key) ed.open = null; });
    if (tok.type === "color") {
      pick = el("input", "dse-color");
      pick.type = "color";
      pick.value = designColorHex(designResolve(sys, tok, mode)) || "#000000";
      pick.dataset.uiKey = `dsec:${key}`;
      pick.setAttribute("aria-label", t("design.sys.edit.pick", { name: tok.name }));
      pick.disabled = !!ed.saving;
      pick.addEventListener("input", () => { input.value = pick.value; dssInput(key, tok.type, pick.value); });
      pick.addEventListener("change", () => { if (ed.open === key) ed.open = null; });
      box.append(pick);
    }
    box.append(field);
  }
  const revert = dsnBtn("icon-btn dse-revert", "rotate-ccw", "", "dse-revert", t("design.sys.edit.revert"));
  revert.dataset.key = key;
  box.append(revert, el("span", "dse-err", t("design.sys.edit.invalid", { type: tok.type })));
  return { box, input, pick };
}
/** A field's text: kept, parsed as the token's type (its file's form), a change when it is one; the view follows. */
function dssInput(key, type, s) {
  const ed = dsn && dsnMemOf(dsn.sid).sysEdit;
  if (!ed || ed.saving) return;
  ed.text.set(key, s);
  const v = designEditValue(type, s, designEditValueOf({ state: ed.state, changes: [] }, key).value);
  if (v) { ed.bad.delete(key); designEditPut(ed, key, type, v.value); } else ed.bad.add(key);
  dssLive();
}
/** The view as the edit makes it, in place (no redraw: the field being typed in stays): the samples, the values, the bar. */
function dssLive() {
  const box = $("dss"), live = box && box.__dse;
  const ed = dsn && dsnMemOf(dsn.sid).sysEdit;
  if (!live || !ed) return;
  const sys = designEditPreview(ed.state.system, ed);
  const byName = new Map(sys.tokens.map((x) => [x.name, x]));
  dssPaint(live.rows.map((r) => ({ i: r.i, kind: r.kind, css: byName.has(r.name) ? designResolve(sys, byName.get(r.name), live.mode) : "", name: r.name })));
  const dirty = new Set(designEditList(ed).map((x) => designEditKey(x.mode, x.path)));
  for (const r of live.toks) {
    const tok = byName.get(r.name), key = designEditKey(live.mode, r.name);
    if (!tok) continue;
    dssValues(r.vals, sys, tok, live.mode, r.sec);
    r.row.classList.toggle("dse-changed", dirty.has(key));
    r.row.classList.toggle("dse-bad", ed.bad.has(key));
    if (r.input) { if (ed.bad.has(key)) r.input.setAttribute("aria-invalid", "true"); else r.input.removeAttribute("aria-invalid"); }
    if (r.pick && document.activeElement !== r.pick) { const hex = designColorHex(designResolve(sys, tok, live.mode)); if (hex && r.pick.value !== hex) r.pick.value = hex; }
  }
  if (live.bar) dssBarSync(live.bar, ed);
}
/** The view's buttons (Edit, Undo, Discard all, Save, Done, a row's revert). */
function dssClick(e) {
  const b = e.target.closest && e.target.closest("button[data-act^='dse-']");
  if (!b || b.disabled || !dsn) return;
  const m = dsnMemOf(dsn.sid), ed = m.sysEdit, act = b.dataset.act;
  if (act === "dse-edit") {
    if (!dssCanEdit()) return;
    m.sysEdit = { state: dsn.sysState, changes: [], open: null, text: new Map(), bad: new Set(), problems: [], saving: false };
    dsnRender();
    const f = document.querySelector("#dss .dse-field input, #dss .dse-field .smc-select");
    if (f) f.focus({ preventScroll: true });
    return;
  }
  if (!ed || ed.saving) return;
  if (act === "dse-undo") { const k = designEditUndo(ed); if (k) ed.bad.delete(k); dsnRender(); }
  else if (act === "dse-discard") { ed.changes = []; ed.text.clear(); ed.bad.clear(); ed.open = null; ed.problems = []; dsnRender(); }
  else if (act === "dse-revert") { designEditRevert(ed, b.dataset.key); ed.bad.delete(b.dataset.key); dsnRender(); }
  else if (act === "dse-done") { if (!designEditList(ed).length) { m.sysEdit = null; dsnRender(); const s = document.querySelector('#dss [data-act="dse-edit"]'); if (s) s.focus({ preventScroll: true }); } }
  else if (act === "dse-save") dssSave();
}
/**
 * Saves the edit (PUT …/design/system {base, edits}). Saved: the view shows the new state (the edit goes on from it);
 * 409 system_changed: the edit moves onto the files as they are now (its changes that still fit) and says so; 422
 * system_invalid: the problems in the bar; anything else under the composer.
 */
async function dssSave() {
  const m = dsn && dsnMemOf(dsn.sid), ed = m && m.sysEdit;
  if (!ed || ed.saving || ed.bad.size) return;
  const edits = designEditList(ed);
  if (!edits.length) return;
  const sid = dsn.sid;
  ed.saving = true;
  ed.problems = [];
  ed.open = null;
  dsnRender();
  let r = null;
  try { r = await api(`${designListUrl(sid)}/system`, { method: "PUT", body: JSON.stringify({ base: ed.state.base, edits }) }); }
  catch (err) {
    ed.saving = false;
    if (err.message === "unauthorized" && !err.code) { dsnRender(); return; }
    const now = err.code === "system_changed" && err.params ? dssStateOf(err.params) : undefined;
    if (err.code === "system_changed" && err.params && !now) {
      // (the system is gone from the folder)
      m.sysEdit = null;
      if (dsn && dsn.sid === sid) { dsn.system = null; dsn.sysState = null; m.sys = false; }
      notice(() => t("design.sys.none"), "info");
    } else if (now) {
      const dropped = designEditRebase(ed, now);
      ed.bad.clear();
      if (dsn && dsn.sid === sid) { dsn.sysState = now; dsn.system = now.system; }
      notice(() => t("design.sys.edit.rebased") + (dropped ? ` ${t("design.sys.edit.dropped", { count: dropped })}` : ""), "info");
    } else if (err.code === "system_invalid" && err.params && Array.isArray(err.params.problems)) ed.problems = err.params.problems.filter((x) => x && typeof x === "object");
    else notice(() => t("design.sys.edit.saveFailed", { error: dsnErrorText(err) }));
    if (dsn && dsn.sid === sid) dsnRender();
    return;
  }
  const now = dssStateOf(r);
  ed.saving = false;
  if (now) {
    m.sysEdit = { state: now, changes: [], open: null, text: new Map(), bad: new Set(), problems: [], saving: false };
    if (dsn && dsn.sid === sid) { dsn.sysState = now; dsn.system = now.system; }
  }
  notice(() => t("design.sys.edit.saved", { count: edits.length }), "info");
  if (dsn && dsn.sid === sid) dsnRender();
}
/** Leaves the System view: its sheet emptied. */
function dssClear() { dssPaint([]); }
