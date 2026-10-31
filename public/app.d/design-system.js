"use strict";
// ---- the design canvas's System view (Stage 4.2d, D201; after pi-pocket (MIT) 0.27.0's System view, a smaller read-only
// one: no editing, no Save / Undo — the person changes the files, or asks Pi): the project's design system
// (src/design/system.ts; GET /api/sessions/<id>/design/system, read with the design list: dssLoad from design.js's
// dsnLoad) in the board's place, chosen from the design picker's first row "Design system" (shown when the session's
// folder has one) or with /design-open system; the session's canvas memory keeps it (dsnMem's sys, sysMode). Sections
// with their counts: Colors (a swatch, the variable, the value in the chosen mode — its alias, "same as default" — and
// the contrast badge), Type (a sample line in the family / weight), Spacing & sizes (a bar for px / rem), Shadows (a card
// with the shadow), Motion (the value), Problems and Guidelines (guidelines.md as plain text). A mode seg when there is
// more than one mode.
// The samples under the app's CSP (style-src 'self': no style attribute, no inline style element): one constructable stylesheet,
// adopted once and written only by dssPaint with lib.d designSystemSheet's text — each rule's selector from an integer
// (data-dss-i), its one property fixed by the sample's kind, its value a token's value resolved and checked again
// (designCssValueOk). Every token's text reaches the DOM as textContent (el(), uiSeg), never as markup.
// No registrations of its own: design.js's (state 181, relocalize 281, …) redraw the canvas, and dsnRender calls dssView.
const { DESIGN_SYSTEM_ROW, designSystemGroups, designSystemModes, designSystemMode, designTokenValue, designSystemSheet, designContrastBadge, designIssueText, designSystemOption } = window.PiaynLib;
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
/** Reads the session's design system with its design list (the newest read wins); a gone system leaves the view. */
async function dssLoad() {
  if (!dsn) return;
  const sid = dsn.sid, seq = dsn.sseq = (dsn.sseq || 0) + 1;
  let r;
  try { r = await api(`${designListUrl(sid)}/system`); } catch (err) { if (err.message === "unauthorized" && !err.code) return; r = null; }
  if (!dsn || dsn.sid !== sid || dsn.sseq !== seq) return;
  if (r === null && dsn.system !== undefined) return; // (a failed read keeps what was shown)
  dsn.system = r && r.system && typeof r.system === "object" && Array.isArray(r.system.tokens) ? r.system : null;
  const m = dsnMemOf(sid);
  if (m.sys && !dsn.system) { m.sys = false; notice(() => t("design.sys.none"), "info"); }
  dsnRender();
}
/** The picker's rows: "Design system" first when the folder has one, then the designs. */
function dssOptions(list) {
  const rows = designOptions(list);
  return dsn && dsn.system ? [designSystemOption(dsn.system), ...(rows.length ? [{ sep: true }] : []), ...rows] : rows;
}
/** The System view of `sys` in the mode the session's memory `m` chose (its sheet written for that mode). */
function dssView(sys, m) {
  const mode = designSystemMode(sys, m.sysMode);
  m.sysMode = mode;
  const modes = designSystemModes(sys);
  const box = el("div", "dss");
  box.id = "dss";
  box.dataset.mode = mode;
  const head = el("div", "dss-head");
  const title = el("div", "dss-title");
  title.append(el("h2", "", t("design.sys.title")), el("span", "dss-sub", t("design.sys.sub", { count: sys.tokens.length, modes: modes.length })));
  head.append(title);
  if (modes.length > 1) head.append(uiSeg("dss-mode", t("design.sys.mode"), modes.map((k) => [k, k === "default" ? t("design.sys.modeDefault") : k]), mode, (k) => { m.sysMode = k; dsnRender(); }));
  box.append(head, el("p", "dsn-hint dss-ro", t("design.sys.readOnly")));
  const rows = [];
  const paint = (node, kind, css) => { node.classList.add("dss-p"); node.dataset.dssI = String(rows.length); rows.push({ i: rows.length, kind, css }); };
  for (const g of designSystemGroups(sys)) {
    if (!g.tokens.length) continue;
    const list = el("div", `dss-list dss-${g.key}`);
    for (const tok of g.tokens) list.append(dssToken(sys, tok, mode, g.key, paint));
    box.append(dssSection(g.key, g.tokens.length, list));
  }
  // Problems: the errors and warnings, as text
  const errs = Array.isArray(sys.errors) ? sys.errors : [], warns = Array.isArray(sys.warnings) ? sys.warnings : [];
  const probs = el("ul", "dss-problems");
  for (const [kind, list] of [["error", errs], ["warning", warns]]) for (const x of list) {
    const li = el("li", `dss-issue ${kind}`);
    li.append(el("b", "", t(`design.sys.${kind}`)), el("span", "", designIssueText(x)));
    probs.append(li);
  }
  if (!errs.length && !warns.length) probs.append(el("li", "dss-issue none", t("design.sys.noProblems")));
  if (sys.skipped) probs.append(el("li", "dss-issue none", t("design.sys.skipped", { count: sys.skipped })));
  box.append(dssSection("problems", errs.length + warns.length, probs));
  // Guidelines: guidelines.md as plain text (never markup)
  if (typeof sys.guidelines === "string" && sys.guidelines.trim()) box.append(dssSection("guidelines", null, el("pre", "dss-guide", sys.guidelines)));
  dssPaint(rows);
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
/** One token's row: its sample (painted), its variable, its value in `mode` and what goes with it. */
function dssToken(sys, tok, mode, sec, paint) {
  const v = designTokenValue(sys, tok, mode);
  const row = el("div", `dss-tok dss-t-${sec}`);
  row.dataset.token = tok.name;
  const info = el("div", "dss-info");
  info.append(el("code", "dss-var", tok.cssVar));
  const val = el("div", "dss-val");
  val.append(el("span", "dss-v", v.alias ? t("design.sys.alias", { name: v.alias }) : v.css));
  if (v.alias && v.resolved) val.append(el("span", "dss-res", v.resolved));
  if (v.same) val.append(el("span", "dss-same", t("design.sys.same")));
  info.append(val);
  if (tok.description) info.append(el("div", "dss-desc", tok.description));
  if (sec === "colors") {
    const sw = el("div", "dss-sw"), color = el("div", "dss-swc");
    sw.append(color);
    paint(color, "swatch", v.resolved);
    row.append(sw, info);
    const badge = designContrastBadge(tok, mode);
    if (badge) {
      const b = el("span", "dss-badge", badge.text);
      b.dataset.status = badge.status;
      b.title = t("design.sys.on", { name: tok.contrast.on });
      info.append(b);
    }
  } else if (sec === "type") {
    const sample = el("div", "dss-sample", t("design.sys.sample"));
    paint(sample, tok.type === "fontWeight" ? "weight" : "family", v.resolved);
    row.append(sample, info);
  } else if (sec === "space") {
    row.append(info);
    if (tok.type === "dimension") {
      const track = el("div", "dss-track"), bar = el("div", "dss-bar");
      paint(bar, "bar", v.resolved);
      track.append(bar);
      row.append(track);
    }
  } else if (sec === "shadows") {
    const card = el("div", "dss-shadow");
    paint(card, "shadow", v.resolved);
    row.append(card, info);
  } else row.append(info);
  return row;
}
/** Leaves the System view: its sheet emptied. */
function dssClear() { dssPaint([]); }
