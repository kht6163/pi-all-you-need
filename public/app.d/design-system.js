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
// The edit lives in the session's canvas memory (m.sysEdit; lib.d's state), so closing the canvas keeps it. Modes and
// the guidelines are not changed here (the hint says so: the files, or Pi).
// Stage 4.6c (D214): the edit also adds a token (Add token: group, name, type, the default's value and, per other mode,
// whether it gets its own), removes one (refused while another refers to it: it says which) and renames one (every
// reference follows: the server rewrites them); each is one action for Undo, and a row's ↺ takes back everything done
// to that token in the mode shown (an added one goes). Removed rows stay, struck, until saved; a renamed row says what
// it was. Save sends {base, edits, ops} (lib.d designEditList / designEditOps). A folder without a system shows what
// one is and Ask Pi to scan: a ready request in the composer (not sent) for the design tool's scan, which writes
// nothing; Pi writes the draft once the person agrees (D207).
// Stage 4.6d (D215): the composites. A Borders section (a border's box, a stroke style's line); a gradient's swatch in
// Colors (a row of its own), a typography's sample in Type (the font shorthand), a transition's value in Motion; each
// drawn through the same sheet (kinds gradient / font / border / stroke, values checked again). Editing one: a field per
// member (border width, style, color; transition duration, timing, delay; typography family, size, weight, line height,
// letter spacing; a gradient's stops' color and position, a stop added or removed), the value made again from all of
// them at each keystroke; a stroke style from the list; a composite added with its CSS-like text (the form's example).
// The samples under the app's CSP (style-src 'self': no style attribute, no inline style element): one constructable stylesheet,
// adopted once and written only by dssPaint with lib.d designSystemSheet's text — each rule's selector from an integer
// (data-dss-i), its one property fixed by the sample's kind, its value a token's value resolved and checked again
// (designCssValueOk). Every token's text reaches the DOM as textContent (el(), uiSeg, uiInput, mcpSelect), never as markup.
// Stage 4.7t (D232): Resync (with the switch on, not while editing) asks the server for a new scan of the project laid
// over the system (POST …/design/system/resync: stylesheets and Figma .fig files; src/design/resync.ts) and shows it in
// a panel under the head: what it would add, the values that differ (the system's kept), the tokens the code does not
// define (kept), what cannot be added, the modes the system lacks, what it read. Add saves the plan's batch through the
// edit route (PUT …/design/system {base, ops, edits}: the same checks as a person's edit), then resyncs again (the next
// batch, or nothing to add). The panel lives in the session's canvas memory (m.sysResync); every name and value is text.
// No registrations of its own: design.js's (state 181, relocalize 281, …) redraw the canvas, and dsnRender calls dssView.
const { DESIGN_SYSTEM_ROW, designSystemGroups, designSystemModes, designSystemMode, designTokenValue, designSystemSheet, designContrastBadge, designIssueText, designSystemOption } = window.PiaynLib;
const { DESIGN_EDIT_WEIGHTS, designEditKey, designEditText, designEditValue, designEditValueOf, designEditPut, designEditUndo, designEditRevert, designEditList, designEditPreview, designEditRebase, designColorHex, designResolve } = window.PiaynLib;
const { DESIGN_EDIT_TYPES, designEditPlan, designEditAdd, designEditOp, designEditOps, designEditCount, designEditName, designEditNameTaken, designEditUsers, designEditCss } = window.PiaynLib;
const { DESIGN_EDIT_EXAMPLES, DESIGN_EDIT_STROKES, designEditParts, designEditJoin } = window.PiaynLib;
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
/** A new edit of `state` (no change yet). */
const dssNewEdit = (state) => ({ state, changes: [], open: null, text: new Map(), bad: new Set(), problems: [], saving: false, adding: null, renaming: null, note: "", next: 0 });
/**
 * Reads the session's design system with its design list (the newest read wins). A folder without one: the view (when
 * chosen) shows the way to one (dssBlank, Stage 4.6c), an edit there goes.
 */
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
  if (!dsn.system) m.sysEdit = null;
  // (an edit with no change yet follows the files; one with changes keeps what it started from: Save checks it)
  if (m.sysEdit && !m.sysEdit.changes.length && !m.sysEdit.saving && dsn.sysState && dsn.sysState.base) m.sysEdit.state = dsn.sysState;
  dsnRender();
}
/** The picker's rows: "Design system" first when the folder has one (or its view shows the way to one), then the designs. */
function dssOptions(list) {
  const rows = designOptions(list);
  const blank = !!(dsn && dsn.system === null && dsnMemOf(dsn.sid).sys);
  return dsn && (dsn.system || blank) ? [designSystemOption(dsn.system), ...(rows.length ? [{ sep: true }] : []), ...rows] : rows;
}
const dssModeName = (mode) => (mode === "default" ? t("design.sys.modeDefault") : mode);
/** Whether the design switch is on (as the canvas last heard). */
const dssOn = () => !!(dsn && (dsn.list ? dsn.list.on !== false : dsnOn !== false));
/** Whether the view may edit: the design switch on and a read that gave its base. */
const dssCanEdit = () => !!(dsn && dsn.sysState && dsn.sysState.base && (dsn.list ? dsn.list.on !== false : dsnOn !== false));
/**
 * (Stage 4.6c, D214) The System view of a folder without a design system: what one is and the way to one, the design
 * tool's scan (Pi runs it; it reads the project's styles and writes nothing; Pi writes the draft only once the person
 * agrees, D207): Ask Pi puts a ready request into the composer, not sent. The switch off: the way to turn it on.
 */
function dssBlank() {
  dssPaint([]);
  const box = el("div", "dss dss-blank");
  box.id = "dss";
  box.dataset.edit = "off";
  const head = el("div", "dss-head"), title = el("div", "dss-title");
  title.append(el("h2", "", t("design.sys.title")), el("span", "dss-sub", ".pi/design"));
  head.append(title);
  const card = el("div", "dss-empty");
  card.append(icon("sparkle", "dss-empty-mark"), el("p", "dss-empty-none", t("design.sys.none")), el("p", "dsn-hint", t("design.sys.scan.hint")));
  if (dssOn()) card.append(dsnBtn("btn btn-primary dss-scan", "sparkle", t("design.sys.scan.ask"), "dss-scan"), el("p", "dsn-hint", t("design.sys.scan.note")));
  else card.append(el("p", "dsn-hint", t("design.sys.scan.off")), dsnBtn("btn btn-sm btn-outline", "puzzle", t("design.openSwitch"), "switch"));
  box.append(head, card);
  box.addEventListener("click", dssClick);
  return box;
}
/** Ask Pi to scan: the request into the open session's composer (the person sends it); a phone shows the chat. */
function dssScan() {
  if (!dsn || current !== dsn.sid) return;
  putInComposer(dsn.sid, { text: t("design.sys.scan.prompt") });
  if (mobile.matches) dsnClose(false);
}
/** The view's changed marks: "<mode>|<id>" of each value a save would send, "op:<id>" of each token added, removed or renamed. */
function dssDirty(ed) {
  const p = designEditPlan(ed), ids = new Map(), out = new Set();
  for (const x of p.toks.values()) {
    if (!x.removed) ids.set(x.name, x.id);
    if (x.added || x.removed || x.name !== x.orig) out.add(`op:${x.id}`);
  }
  for (const e of designEditList(ed)) out.add(designEditKey(e.mode, ids.get(e.path)));
  return out;
}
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
  if (!ed && dssCanEdit()) head.append(dsnBtn("btn btn-sm btn-outline dse-start", "pencil", t("design.sys.edit.start"), "dse-edit"), dsnBtn("btn btn-sm btn-outline dss-resync-btn", "rotate-ccw", t("design.sys.resync.start"), "dss-resync", t("design.sys.resync.hint")));
  box.append(head);
  if (ed || !dssCanEdit()) m.sysResync = null;
  if (m.sysResync) box.append(dssResync(m.sysResync));
  const live = { mode, rows: [], toks: [], bar: null };
  if (ed) {
    live.bar = dssBar(ed, mode);
    box.append(live.bar, el("p", "dsn-hint dse-help", t("design.sys.edit.help", { mode: dssModeName(mode) })));
    if (ed.adding) box.append(dssAddForm(ed, from, shown));
  } else box.append(el("p", "dsn-hint dss-ro", t(dssCanEdit() ? "design.sys.editHint" : "design.sys.readOnly")));
  const rows = live.rows;
  const paint = (node, kind, css, id) => { node.classList.add("dss-p"); node.dataset.dssI = String(rows.length); rows.push({ i: rows.length, kind, css, id }); };
  const dirty = ed ? dssDirty(ed) : new Set();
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
  box.addEventListener("keydown", dssKey);
  return box;
}
/** (Stage 4.7t) The resync panel of `r` ({busy, saving, error, plan, read, base}): the counts, the lists, Add and Close. */
function dssResync(r) {
  const box = el("section", "dss-rs");
  box.id = "dss-rs";
  box.setAttribute("aria-label", t("design.sys.resync.title"));
  box.setAttribute("aria-busy", r.busy || r.saving ? "true" : "false");
  box.append(el("h3", "dss-h", t("design.sys.resync.title")));
  if (r.busy) { box.append(el("p", "dsn-hint", t("design.sys.resync.reading"))); return box; }
  if (r.error) box.append(el("p", "dse-add-err", r.error));
  const p = r.plan;
  if (p) {
    // (Stage 5.0o) nothing read, or no token in what was read: nothing was compared, so one line instead of the counts
    // and the lists (which would list every system token as "not in the code"); what was read and the Figma files' lines stay
    const empty = PiaynLib.designResyncEmpty(r.read, p);
    if (empty) box.append(el("p", "dss-rs-none", t(empty === "none" ? "design.sys.resync.none" : "design.sys.resync.noTokens")));
    else box.append(el("p", "dss-rs-sum", t("design.sys.resync.summary", { add: p.added.length + (p.more || 0), differ: p.differ.length, missing: p.missing.length })));
    const figs = r.read && Array.isArray(r.read.figs) ? r.read.figs : [];
    box.append(el("p", "dsn-hint", t("design.sys.resync.read", { files: r.read ? Number(r.read.files) || 0 : 0, figs: figs.filter((f) => f && f.line).length })));
    for (const f of figs) if (f && typeof f.path === "string") box.append(el("p", "dsn-hint dss-rs-fig", typeof f.line === "string" ? f.line : t("design.sys.resync.figError", { path: f.path, error: String(f.error || "") })));
    if (empty) { box.append(dssResyncActs(r, null)); return box; }
    const list = (title, items, cls) => {
      if (!items.length) return;
      const ul = el("ul", `dss-rs-list ${cls}`);
      for (const x of items.slice(0, 40)) ul.append(el("li", "", x));
      if (items.length > 40) ul.append(el("li", "dsn-hint", `… +${items.length - 40}`));
      box.append(el("h4", "dss-rs-h", title), ul);
    };
    list(t("design.sys.resync.added"), p.added.map((a) => `${a.name} (${a.type}) ${a.css}`), "dss-rs-add");
    list(t("design.sys.resync.differ"), p.differ.map((d) => t("design.sys.resync.differRow", { name: d.name, mode: d.mode === "default" ? "" : ` · ${d.mode}`, system: d.system, code: d.code })), "dss-rs-differ");
    list(t("design.sys.resync.missing"), p.missing, "dss-rs-missing");
    list(t("design.sys.resync.notAdded"), p.notAdded.map((x) => `${x.name}: ${x.why}`), "dss-rs-not");
    if (p.modes.length) box.append(el("p", "dsn-hint", t("design.sys.resync.modes", { list: p.modes.join(", ") })));
    if (p.more) box.append(el("p", "dsn-hint", t("design.sys.resync.more", { count: p.more })));
    box.append(el("p", "dsn-hint", t("design.sys.resync.note")));
  }
  box.append(dssResyncActs(r, p));
  return box;
}
/** The resync panel's buttons: Add (a plan with a batch), Close. */
function dssResyncActs(r, p) {
  const acts = el("div", "dse-acts");
  if (p && p.ops.length) { const b = dsnBtn("btn btn-sm btn-primary dss-resync-add", "plus", t("design.sys.resync.add", { count: p.ops.length }), "dss-resync-add"); b.disabled = !!r.saving; acts.append(b); }
  const close = dsnBtn("btn btn-sm btn-ghost dss-resync-close", "", t("design.sys.resync.close"), "dss-resync-close");
  close.disabled = !!r.saving;
  acts.append(close);
  return acts;
}
/** A plan as the panel keeps it (shapes checked: lists of strings and objects), or null. */
function dssPlanOf(j) {
  const p = j && j.plan;
  if (!p || typeof p !== "object") return null;
  const arr = (x) => (Array.isArray(x) ? x : []);
  const str = (x) => (typeof x === "string" ? x : String(x == null ? "" : x));
  return {
    added: arr(p.added).filter((a) => a && typeof a.name === "string").map((a) => ({ name: a.name, type: str(a.type), css: str(a.css) })),
    differ: arr(p.differ).filter((d) => d && typeof d.name === "string").map((d) => ({ name: d.name, mode: str(d.mode), system: str(d.system), code: str(d.code) })),
    missing: arr(p.missing).filter((x) => typeof x === "string"),
    notAdded: arr(p.notAdded).filter((x) => x && typeof x.name === "string").map((x) => ({ name: x.name, why: str(x.why) })),
    modes: arr(p.modes).filter((x) => typeof x === "string"),
    ops: arr(p.ops).filter((o) => o && typeof o === "object"), edits: arr(p.edits).filter((e) => e && typeof e === "object"),
    more: Number.isSafeInteger(p.more) && p.more > 0 ? p.more : 0,
    // (Stage 5.0o) the tokens the scan found (0: nothing to compare with)
    ...(Number.isSafeInteger(p.scanned) && p.scanned >= 0 ? { scanned: p.scanned } : {}),
  };
}
/** Resync: the plan from the server (the panel says it is reading meanwhile); a folder without a system shows the way to one. */
async function dssResyncRun(note) {
  if (!dsn) return;
  const sid = dsn.sid, m = dsnMemOf(sid);
  const r = m.sysResync = { busy: true, saving: false, error: note || "", plan: null, read: null, base: null };
  dsnRender();
  let j = null;
  try { j = await api(`${designListUrl(sid)}/system/resync`, { method: "POST", body: "{}" }); }
  catch (err) {
    if (m.sysResync !== r) return;
    r.busy = false;
    if (err.message === "unauthorized" && !err.code) { m.sysResync = null; } else r.error = t("design.sys.resync.failed", { error: dsnErrorText(err) });
    if (dsn && dsn.sid === sid) dsnRender();
    return;
  }
  if (m.sysResync !== r) return;
  r.busy = false;
  if (j && j.system === null) { m.sysResync = null; dssLoad(); return; }
  r.plan = dssPlanOf(j);
  r.read = j && j.read && typeof j.read === "object" ? j.read : null;
  r.base = j && j.base && typeof j.base === "object" ? j.base : null;
  if (!r.plan) r.error = t("design.sys.resync.failed", { error: "?" });
  if (dsn && dsn.sid === sid) dsnRender();
}
/** Add: the plan's batch saved through the edit route; then the view shows the new state and resyncs again. */
async function dssResyncAdd() {
  if (!dsn) return;
  const sid = dsn.sid, m = dsnMemOf(sid), r = m.sysResync;
  if (!r || !r.plan || !r.plan.ops.length || r.saving || !r.base) return;
  r.saving = true;
  r.error = "";
  dsnRender();
  let j = null;
  try { j = await api(`${designListUrl(sid)}/system`, { method: "PUT", body: JSON.stringify({ base: r.base, ops: r.plan.ops, edits: r.plan.edits }) }); }
  catch (err) {
    r.saving = false;
    if (err.message === "unauthorized" && !err.code) { dsnRender(); return; }
    // (the files changed since the plan was read: a new plan from them)
    if (err.code === "system_changed") { dssResyncRun(t("design.sys.err.changed")); return; }
    r.error = t("design.sys.edit.saveFailed", { error: dsnErrorText(err) });
    if (dsn && dsn.sid === sid) dsnRender();
    return;
  }
  const now = dssStateOf(j);
  if (now && dsn && dsn.sid === sid) { dsn.sysState = now; dsn.system = now.system; }
  const n = r.plan.ops.length;
  notice(() => t("design.sys.resync.saved", { count: n }), "info");
  if (dsn && dsn.sid === sid) dssResyncRun();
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
  // (the value with its references resolved: an alias's, a composite's with references inside, Stage 4.6d)
  if (v.resolved && (v.alias || v.resolved !== v.css)) val.append(el("span", "dss-res", v.resolved));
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
  const id = tok.id || tok.name;
  const row = el("div", `dss-tok dss-t-${sec}${tok.type === "gradient" ? " dss-wide" : ""}`);
  row.dataset.token = tok.name;
  const info = el("div", "dss-info"), vals = el("div", "dss-vals");
  const name = el("div", "dss-name");
  name.append(el("code", "dss-var", tok.cssVar));
  // (Stage 4.6c) what the edit did to it: added, removed, renamed from
  if (tok.added) name.append(el("span", "dse-chip", t("design.sys.edit.added")));
  if (tok.removed) name.append(el("span", "dse-chip dse-chip-gone", t("design.sys.edit.removed")));
  if (tok.was) name.append(el("span", "dse-chip", t("design.sys.edit.was", { name: tok.was })));
  if (edit && !tok.removed) name.append(dssTools(edit.ed, tok, id));
  info.append(name, vals);
  const v = dssValues(vals, sys, tok, mode, sec);
  if (tok.description) info.append(el("div", "dss-desc", tok.description));
  if (sec === "colors") {
    // (Stage 4.6d: a gradient's swatch is wider)
    const sw = el("div", tok.type === "gradient" ? "dss-sw dss-grad" : "dss-sw"), color = el("div", "dss-swc");
    sw.append(color);
    paint(color, tok.type === "gradient" ? "gradient" : "swatch", v.resolved, id);
    row.append(sw, info);
  } else if (sec === "type") {
    const sample = el("div", "dss-sample", t("design.sys.sample"));
    paint(sample, tok.type === "fontWeight" ? "weight" : tok.type === "typography" ? "font" : "family", v.resolved, id);
    row.append(sample, info);
  } else if (sec === "borders") {
    // (Stage 4.6d) a box with the border, or with a line in the stroke style
    const box = el("div", tok.type === "border" ? "dss-border" : "dss-stroke");
    paint(box, tok.type === "border" ? "border" : "stroke", v.resolved, id);
    row.append(box, info);
  } else if (sec === "space") {
    row.append(info);
    if (tok.type === "dimension") {
      const track = el("div", "dss-track"), bar = el("div", "dss-bar");
      paint(bar, "bar", v.resolved, id);
      track.append(bar);
      row.append(track);
    }
  } else if (sec === "shadows") {
    const card = el("div", "dss-shadow");
    paint(card, "shadow", v.resolved, id);
    row.append(card, info);
  } else row.append(info);
  if (edit) {
    const key = designEditKey(mode, id);
    if (edit.ed.renaming && edit.ed.renaming.id === id && !tok.removed) row.append(dssRenameBox(edit.ed, tok));
    const f = dssField(edit.ed, tok, mode, sys);
    row.append(f.box);
    row.classList.toggle("dse-changed", edit.dirty.has(key) || edit.dirty.has(`op:${id}`));
    row.classList.toggle("dse-bad", edit.ed.bad.has(key));
    row.classList.toggle("dse-removed", !!tok.removed);
    edit.live.toks.push({ row, id, sec, vals, input: f.input, pick: f.pick });
  }
  return row;
}

// ---- Edit mode (Stage 4.5d)
/** The edit bar: how many changes, Add token, Undo, Discard all, Save, Done; a note, a refused save's problems. Kept up by dssBarSync. */
function dssBar(ed, mode) {
  const bar = el("div", "dse-bar");
  bar.id = "dse-bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", t("design.sys.edit.bar"));
  const status = el("span", "dse-status");
  status.setAttribute("role", "status");
  const acts = el("div", "dse-acts");
  acts.append(
    dsnBtn("btn btn-sm btn-outline dse-add-btn", "plus", t("design.sys.edit.add"), "dse-add"),
    dsnBtn("btn btn-sm btn-ghost dse-undo", "rotate-ccw", t("design.sys.edit.undo"), "dse-undo"),
    dsnBtn("btn btn-sm btn-ghost dse-discard", "x", t("design.sys.edit.discard"), "dse-discard"),
    dsnBtn("btn btn-sm btn-primary dse-save", "check", t(ed.saving ? "design.sys.edit.saving" : "design.sys.edit.save"), "dse-save"),
    dsnBtn("btn btn-sm btn-outline dse-done", "", t("design.sys.edit.done"), "dse-done"),
  );
  bar.append(status, acts);
  if (ed.note) {
    const n = el("p", "dse-note", ed.note);
    n.setAttribute("role", "alert");
    bar.append(n);
  }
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
  const n = designEditCount(ed);
  const status = bar.querySelector(".dse-status");
  const text = n ? t("design.sys.edit.count", { count: n }) : t("design.sys.edit.none", { mode: dssModeName(bar.__mode) });
  if (status.textContent !== text) status.textContent = text;
  const set = (act, off, title) => { const b = bar.querySelector(`[data-act="${act}"]`); b.disabled = off; if (title) { b.title = title; } else b.removeAttribute("title"); };
  set("dse-add", !!ed.adding || ed.saving);
  set("dse-undo", !ed.changes.length || ed.saving);
  set("dse-discard", !ed.changes.length || ed.saving);
  set("dse-save", !n || ed.bad.size > 0 || ed.saving, ed.bad.size ? t("design.sys.edit.fix") : "");
  set("dse-done", n > 0 || ed.saving, n ? t("design.sys.edit.doneHint") : "");
}
/** (Stage 4.6c) A row's Rename and Remove, beside its variable. */
function dssTools(ed, tok, id) {
  const tools = el("span", "dse-tools");
  const rename = dsnBtn("icon-btn dse-rename", "pencil", "", "dse-rename", t("design.sys.edit.rename", { name: tok.name }));
  const remove = dsnBtn("icon-btn dse-remove", "trash", "", "dse-remove", t("design.sys.edit.remove", { name: tok.name }));
  rename.dataset.id = remove.dataset.id = id;
  rename.disabled = remove.disabled = !!ed.saving;
  tools.append(rename, remove);
  return tools;
}
/** A token's field for its value in `mode`: {box, input?, pick?} (a color: the text and the native color input). */
function dssField(ed, tok, mode, sys) {
  const id = tok.id || tok.name, key = designEditKey(mode, id), gone = !!tok.removed;
  const now = designEditValueOf(ed, key);
  const shown = (tok.modes[mode] || tok.modes.default || {}).css || "";
  const text = ed.text.has(key) ? ed.text.get(key) : designEditText(tok.type, now.value, shown);
  const label = t("design.sys.edit.value", { name: tok.name, mode: dssModeName(mode) });
  const box = el("div", "dse-field");
  let input = null, pick = null;
  // (a weight from the list; a reference stays text: {font.weight.bold})
  const ref = typeof now.value === "string" && /^\{.*\}$/.test(now.value);
  const weight = tok.type === "fontWeight" && !ref && !ed.text.has(key) && /^\d+$/.test(designResolve(sys, tok, mode));
  // (Stage 4.6d) a composite: a field per member; a stroke style from the list
  const parts = ed.text.has(key) ? null : dssPartsNow(ed, key, tok.type, now.value);
  const stroke = tok.type === "strokeStyle" && !ref && !ed.text.has(key) && DESIGN_EDIT_STROKES.includes(now.value);
  if (parts) box.append(dssParts(ed, tok, mode, key, parts, gone, sys));
  else if (stroke) box.append(mcpSelect({ key: `dse:${key}`, label: "", name: t("design.sys.edit.stroke", { name: tok.name }), options: DESIGN_EDIT_STROKES.map((x) => ({ value: x, label: x })), value: now.value, disabled: ed.saving || gone, onPick: (x) => { if (!DESIGN_EDIT_STROKES.includes(x)) return; designEditPut(ed, key, tok.type, x); ed.open = null; ed.bad.delete(key); ed.note = ""; dsnRender(); } }));
  else if (weight) {
    // a weight from the list (the value it has first when it is none of them)
    const cur = Number(designResolve(sys, tok, mode));
    const opts = [...new Set([...(DESIGN_EDIT_WEIGHTS.includes(cur) ? [] : [cur]), ...DESIGN_EDIT_WEIGHTS])].filter(Number.isFinite).map((w) => ({ value: w, label: String(w) }));
    box.append(mcpSelect({ key: `dse:${key}`, label: "", name: t("design.sys.edit.weight", { name: tok.name }), options: opts, value: cur, disabled: ed.saving || gone, onPick: (w) => { const n = Number(w); if (!Number.isInteger(n)) return; designEditPut(ed, key, tok.type, n); ed.open = null; ed.text.delete(key); ed.bad.delete(key); ed.note = ""; dsnRender(); } }));
  } else {
    const field = uiInput({ key: `dse:${key}`, value: text, oninput: (s) => dssInput(key, tok.type, s), mono: true, label, invalid: ed.bad.has(key), disabled: ed.saving || gone });
    input = field.querySelector("input");
    input.addEventListener("change", () => { if (ed.open === key) ed.open = null; });
    if (tok.type === "color") {
      pick = el("input", "dse-color");
      pick.type = "color";
      pick.value = designColorHex(designResolve(sys, tok, mode)) || "#000000";
      pick.dataset.uiKey = `dsec:${key}`;
      pick.setAttribute("aria-label", t("design.sys.edit.pick", { name: tok.name }));
      pick.disabled = !!(ed.saving || gone);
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
// ---- a composite's members (Stage 4.6d, D215): a field per member (lib.d designEditParts / designEditJoin), the texts
// kept as "<mode>|<id>#<part>" in the edit's text, the value made again from all of them at each keystroke (one change
// while the fields stay open); a gradient's stops can be added (a copy of the last, at 1) and removed (down to two)
/** The member fields of a composite's value now (the texts typed so far over it; a gradient: as many stops as typed). */
function dssPartsNow(ed, key, type, value) {
  const pre = `${key}#`, typed = [...ed.text.keys()].filter((k) => k.startsWith(pre));
  const stops = type === "gradient" && typed.some((k) => k.startsWith(`${pre}stops.`)) ? 1 + Math.max(...typed.map((k) => Number((/#stops\.(\d{1,2})\./.exec(k) || [0, -1])[1]))) : undefined;
  const parts = designEditParts(type, value, stops);
  return parts && parts.map((p) => (ed.text.has(pre + p.part) ? { ...p, text: ed.text.get(pre + p.part) } : p));
}
/** A member's label: its name, a gradient stop's number. */
function dssPartLabel(part) {
  const m = /^stops\.(\d{1,2})\.(color|position)$/.exec(part);
  return m ? t(m[2] === "color" ? "design.sys.part.stopColor" : "design.sys.part.stopPosition", { n: Number(m[1]) + 1 }) : t(`design.sys.part.${part}`);
}
/** The member fields (a color's with the native color input); a gradient's stop buttons. */
function dssParts(ed, tok, mode, key, parts, gone, sys) {
  const box = el("div", "dse-parts");
  box.dataset.type = tok.type;
  for (const p of parts) {
    const k = `${key}#${p.part}`, label = dssPartLabel(p.part);
    const cell = el("div", "dse-part"), line = el("div", "dse-part-line");
    let input = null;
    const field = uiInput({ key: `dse:${k}`, value: p.text, oninput: (s) => dssPartInput(key, tok.type, p.part, s, input), mono: true, label: t("design.sys.edit.partValue", { part: label, name: tok.name, mode: dssModeName(mode) }), placeholder: p.optional ? t("design.sys.part.optional") : "", invalid: ed.bad.has(k), disabled: ed.saving || gone });
    input = field.querySelector("input");
    input.addEventListener("change", () => { if (ed.open === key) ed.open = null; });
    if (p.type === "color") {
      const pick = el("input", "dse-color");
      pick.type = "color";
      // (a reference: the color it resolves to)
      const to = /^\{(.+)\}$/.exec(p.text.trim()), target = to && sys.tokens.find((x) => x.name === to[1]);
      pick.value = designColorHex(target ? designResolve(sys, target, mode) : p.text) || "#000000";
      pick.dataset.uiKey = `dsec:${k}`;
      pick.setAttribute("aria-label", t("design.sys.edit.pick", { name: `${tok.name} · ${label}` }));
      pick.disabled = !!(ed.saving || gone);
      pick.addEventListener("input", () => { input.value = pick.value; dssPartInput(key, tok.type, p.part, pick.value, input); });
      pick.addEventListener("change", () => { if (ed.open === key) ed.open = null; });
      line.append(pick);
    }
    line.append(field);
    cell.append(el("span", "dse-part-label", label), line);
    box.append(cell);
  }
  if (tok.type === "gradient") {
    const n = parts.length / 2, acts = el("div", "dse-stops");
    const more = dsnBtn("btn btn-sm btn-ghost", "plus", t("design.sys.edit.stopAdd"), "dse-stop-add"), less = dsnBtn("btn btn-sm btn-ghost", "minus", t("design.sys.edit.stopRemove"), "dse-stop-remove");
    more.dataset.key = less.dataset.key = key;
    more.disabled = !!(ed.saving || gone) || n >= 12;
    less.disabled = !!(ed.saving || gone) || n <= 2;
    acts.append(more, less);
    box.append(acts);
  }
  return box;
}
/** The composite made again from its member fields: a change when every member is one, else the members marked. */
function dssPartsApply(ed, key, type) {
  const parts = dssPartsNow(ed, key, type, designEditValueOf(ed, key).value) || [];
  const r = designEditJoin(type, Object.fromEntries(parts.map((p) => [p.part, p.text])), designEditValueOf({ state: ed.state, changes: [] }, key).value);
  for (const k of [...ed.bad]) if (k === key || k.startsWith(`${key}#`)) ed.bad.delete(k);
  if (r.value !== undefined) designEditPut(ed, key, type, r.value);
  else { ed.bad.add(key); for (const b of r.bad) ed.bad.add(`${key}#${b}`); }
}
/** A member field's text: kept, the composite made again; the view follows. */
function dssPartInput(key, type, part, s, input) {
  const ed = dsn && dsnMemOf(dsn.sid).sysEdit;
  if (!ed || ed.saving) return;
  ed.text.set(`${key}#${part}`, s);
  ed.note = "";
  dssPartsApply(ed, key, type);
  if (input) { if (ed.bad.has(`${key}#${part}`)) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid"); }
  dssLive();
}
/** A gradient's stop added (a copy of the last, at 1) or the last one removed: every stop's text kept as typed. */
function dssStops(ed, key, add) {
  const parts = dssPartsNow(ed, key, "gradient", designEditValueOf(ed, key).value) || [];
  const n = parts.length / 2;
  if (add ? n >= 12 : n <= 2) return;
  for (const p of parts) ed.text.set(`${key}#${p.part}`, p.text);
  if (add) { ed.text.set(`${key}#stops.${n}.color`, parts[parts.length - 2].text); ed.text.set(`${key}#stops.${n}.position`, "1"); }
  else for (const x of ["color", "position"]) { ed.text.delete(`${key}#stops.${n - 1}.${x}`); ed.bad.delete(`${key}#stops.${n - 1}.${x}`); }
  ed.open = null;
  dssPartsApply(ed, key, "gradient");
  ed.open = null;
  dsnRender();
}
/** A field's text: kept, parsed as the token's type (its file's form), a change when it is one; the view follows. */
function dssInput(key, type, s) {
  const ed = dsn && dsnMemOf(dsn.sid).sysEdit;
  if (!ed || ed.saving) return;
  ed.text.set(key, s);
  ed.note = "";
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
  const byId = new Map(sys.tokens.map((x) => [x.id || x.name, x]));
  dssPaint(live.rows.map((r) => ({ i: r.i, kind: r.kind, css: byId.has(r.id) ? designResolve(sys, byId.get(r.id), live.mode) : "", id: r.id })));
  const dirty = dssDirty(ed);
  for (const r of live.toks) {
    const tok = byId.get(r.id), key = designEditKey(live.mode, r.id);
    if (!tok) continue;
    dssValues(r.vals, sys, tok, live.mode, r.sec);
    r.row.classList.toggle("dse-changed", dirty.has(key) || dirty.has(`op:${r.id}`));
    r.row.classList.toggle("dse-bad", ed.bad.has(key));
    if (r.input) { if (ed.bad.has(key)) r.input.setAttribute("aria-invalid", "true"); else r.input.removeAttribute("aria-invalid"); }
    if (r.pick && document.activeElement !== r.pick) { const hex = designColorHex(designResolve(sys, tok, live.mode)); if (hex && r.pick.value !== hex) r.pick.value = hex; }
  }
  if (live.bar) dssBarSync(live.bar, ed);
}

// ---- tokens added, removed, renamed (Stage 4.6c, D214)
/** A labelled control of the Add form. */
function dssLabeled(text, control) {
  const f = el("div", "dse-add-field");
  f.append(el("span", "dse-add-label", text), control);
  return f;
}
/**
 * The Add token form (`ed.adding`: {group, name, type, text: {<mode>: field text}, also: {<mode>: true}, error}): the
 * group, the name, the type (the app's listbox), the default's value and, for each other mode, whether it gets a value
 * of its own (else it uses the default's, as any token). A <div>, not a <form>: Enter in a field adds, Escape cancels.
 */
function dssAddForm(ed, from, shown) {
  const a = ed.adding;
  const form = el("div", "dse-add");
  form.id = "dse-add";
  form.setAttribute("role", "group");
  form.setAttribute("aria-label", t("design.sys.edit.addTitle"));
  form.append(el("h3", "dss-h", t("design.sys.edit.addTitle")));
  const top = el("div", "dse-add-row");
  top.append(
    dssLabeled(t("design.sys.edit.group"), uiInput({ key: "dse:add:group", value: a.group, oninput: (s) => { a.group = s; }, mono: true, label: t("design.sys.edit.group"), placeholder: "color", disabled: ed.saving })),
    dssLabeled(t("design.sys.edit.name"), uiInput({ key: "dse:add:name", value: a.name, oninput: (s) => { a.name = s; }, mono: true, label: t("design.sys.edit.name"), placeholder: "accent", disabled: ed.saving })),
    dssLabeled(t("design.sys.edit.type"), mcpSelect({ key: "dse:add:type", label: "", name: t("design.sys.edit.type"), options: DESIGN_EDIT_TYPES.map((x) => ({ value: x, label: x })), value: a.type, disabled: ed.saving, onPick: (x) => { if (DESIGN_EDIT_TYPES.includes(x)) { a.type = x; a.error = ""; dsnRender(); } } })),
  );
  form.append(top);
  const value = (mode) => {
    const k = `dse:add:v:${mode}`;
    const field = uiInput({ key: k, value: a.text[mode] || "", oninput: (s) => { a.text[mode] = s; }, mono: true, label: t("design.sys.edit.value", { name: t("design.sys.edit.addTitle"), mode: dssModeName(mode) }), placeholder: DESIGN_EDIT_EXAMPLES[a.type] || "", disabled: ed.saving });
    const row = el("div", "dse-add-value");
    if (a.type === "color") {
      const input = field.querySelector("input");
      const pick = el("input", "dse-color");
      pick.type = "color";
      pick.value = designColorHex(a.text[mode] || "") || "#000000";
      pick.dataset.uiKey = `dsec:add:${mode}`;
      pick.setAttribute("aria-label", t("design.sys.edit.pick", { name: dssModeName(mode) }));
      pick.disabled = !!ed.saving;
      pick.addEventListener("input", () => { input.value = pick.value; a.text[mode] = pick.value; });
      row.append(pick);
    }
    row.append(field);
    return dssLabeled(t("design.sys.edit.valueIn", { mode: dssModeName(mode) }), row);
  };
  form.append(value("default"));
  for (const mode of designSystemModes(from).filter((x) => x !== "default")) {
    const on = !!a.also[mode];
    form.append(uiCheck(`dse:add:also:${mode}`, t("design.sys.edit.alsoIn", { mode }), on ? "" : t("design.sys.edit.alsoHint", { mode }), on, (c) => { a.also[mode] = c; dsnRender(); }, ed.saving));
    if (on) form.append(value(mode));
  }
  const err = el("p", "dse-add-err", a.error || "");
  err.setAttribute("role", "alert");
  err.hidden = !a.error;
  const acts = el("div", "dse-acts");
  acts.append(dsnBtn("btn btn-sm btn-primary dse-add-ok", "plus", t("design.sys.edit.addOk"), "dse-add-ok"), dsnBtn("btn btn-sm btn-ghost dse-add-cancel", "", t("design.sys.edit.cancel"), "dse-add-cancel"));
  form.append(err, acts);
  form.__shown = shown;
  return form;
}
/** Adds the token the form describes (checked here as the server will: a free name, a value of the type per mode). */
function dssAddApply() {
  const m = dsn && dsnMemOf(dsn.sid), ed = m && m.sysEdit, a = ed && ed.adding;
  if (!a || ed.saving) return;
  const sys = designEditPreview(ed.state.system, ed);
  const group = String(a.group || "").trim().replace(/^\.+|\.+$/g, ""), leaf = String(a.name || "").trim();
  const path = leaf ? designEditName(group ? `${group}.${leaf}` : leaf) : null;
  const fail = (text, focusKey) => { a.error = text; dsnRender(); const f = document.querySelector(`#dse-add [data-ui-key="${focusKey}"]`); if (f) f.focus({ preventScroll: true }); };
  if (!path) return fail(t("design.sys.edit.badName"), leaf ? "dse:add:group" : "dse:add:name");
  const taken = designEditNameTaken(sys, path);
  if (taken) return fail(t(`design.sys.edit.why.${taken.why}`, { name: path, token: taken.token || "" }), "dse:add:name");
  const values = {};
  for (const mode of ["default", ...designSystemModes(ed.state.system).filter((x) => x !== "default" && a.also[x])]) {
    const v = designEditValue(a.type, a.text[mode] || "", undefined);
    if (!v || !designEditCss(sys, a.type, v.value).css) return fail(t("design.sys.edit.badValue", { type: a.type, mode: dssModeName(mode) }), `dse:add:v:${mode}`);
    values[mode] = v.value;
  }
  const id = designEditAdd(ed, path, a.type, values);
  ed.adding = null;
  ed.note = "";
  dsnRender();
  const f = document.querySelector(`#dss [data-ui-key="dse:${designEditKey(m.sysMode, id)}"]`);
  if (f) { f.focus({ preventScroll: true }); f.scrollIntoView({ block: "nearest" }); }
}
/** The rename box on a row (`ed.renaming`: {id, text, error}): the new name, OK, Cancel; what a rename does to pages. */
function dssRenameBox(ed, tok) {
  const r = ed.renaming;
  const box = el("div", "dse-renaming");
  const field = uiInput({ key: `dse:ren:${r.id}`, value: r.text, oninput: (s) => { r.text = s; }, mono: true, label: t("design.sys.edit.renameLabel", { name: tok.name }), invalid: !!r.error, disabled: ed.saving });
  const ok = dsnBtn("btn btn-sm btn-primary", "check", t("design.sys.edit.renameOk"), "dse-rename-ok");
  const no = dsnBtn("btn btn-sm btn-ghost", "", t("design.sys.edit.cancel"), "dse-rename-cancel");
  const note = el("p", r.error ? "dse-add-err" : "dsn-hint", r.error || t("design.sys.edit.renameNote"));
  if (r.error) note.setAttribute("role", "alert");
  box.append(field, ok, no, note);
  return box;
}
/** Renames the token the box is open on (a free name; the same name: nothing). */
function dssRenameApply() {
  const m = dsn && dsnMemOf(dsn.sid), ed = m && m.sysEdit, r = ed && ed.renaming;
  if (!r || ed.saving) return;
  const sys = designEditPreview(ed.state.system, ed);
  const tok = sys.tokens.find((x) => (x.id || x.name) === r.id);
  const name = designEditName(r.text);
  const again = () => { dsnRender(); const f = document.querySelector(`#dss [data-ui-key="dse:ren:${CSS.escape(r.id)}"]`); if (f) f.focus({ preventScroll: true }); };
  if (!tok) { ed.renaming = null; dsnRender(); return; }
  if (!name) { r.error = t("design.sys.edit.badName"); again(); return; }
  if (name !== tok.name) {
    const taken = designEditNameTaken(sys, name, r.id);
    if (taken) { r.error = t(`design.sys.edit.why.${taken.why}`, { name, token: taken.token || "" }); again(); return; }
    designEditOp(ed, "rename", r.id, name);
  }
  ed.renaming = null;
  dsnRender();
  dssFocusTool("dse-rename", r.id);
}
/** Focuses a row's tool button (after a redraw: the focus would go to the first row's). */
function dssFocusTool(act, id) {
  const b = [...document.querySelectorAll(`#dss [data-act="${act}"]`)].find((x) => x.dataset.id === id);
  if (b) b.focus({ preventScroll: true });
}
/** Removes a token unless another refers to it (then the bar says which). */
function dssRemove(ed, id) {
  const sys = designEditPreview(ed.state.system, ed);
  const tok = sys.tokens.find((x) => (x.id || x.name) === id);
  if (!tok || tok.removed) return;
  const users = designEditUsers(sys, tok.name);
  if (users.length) { ed.note = t("design.sys.edit.usedBy", { name: tok.name, list: users.slice(0, 8).join(", ") + (users.length > 8 ? " …" : "") }); dsnRender(); dssFocusTool("dse-remove", id); return; }
  if (ed.renaming && ed.renaming.id === id) ed.renaming = null;
  ed.note = "";
  designEditOp(ed, "remove", id);
  dsnRender();
  const b = document.querySelector(`#dss [data-act="dse-revert"][data-key="${CSS.escape(designEditKey(dsnMemOf(dsn.sid).sysMode, id))}"]`);
  if (b) b.focus({ preventScroll: true });
}
/** Enter in the Add form or a rename box applies it, Escape cancels it (not the canvas). */
function dssKey(e) {
  const ed = dsn && dsnMemOf(dsn.sid).sysEdit;
  if (!ed || !e.target || e.target.tagName !== "INPUT" || e.target.type === "checkbox" || e.target.type === "color") return;
  const inAdd = !!e.target.closest("#dse-add"), inRen = !!e.target.closest(".dse-renaming");
  if (!inAdd && !inRen) return;
  if (e.key === "Enter") { e.preventDefault(); if (inAdd) dssAddApply(); else dssRenameApply(); }
  else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    if (inAdd) { ed.adding = null; dsnRender(); const b = document.querySelector('#dse-bar [data-act="dse-add"]'); if (b) b.focus({ preventScroll: true }); }
    else { const id = ed.renaming && ed.renaming.id; ed.renaming = null; dsnRender(); dssFocusTool("dse-rename", id); }
  }
}

/** The view's buttons (Edit, Add token, Undo, Discard all, Save, Done, a row's revert, rename and remove; Ask Pi to scan). */
function dssClick(e) {
  const b = e.target.closest && e.target.closest("button[data-act^='dse-'], button[data-act^='dss-']");
  if (!b || b.disabled || !dsn) return;
  const m = dsnMemOf(dsn.sid), ed = m.sysEdit, act = b.dataset.act;
  if (act === "dss-scan") { dssScan(); return; }
  if (act === "dss-resync") { if (dssCanEdit() && !ed) dssResyncRun(); return; }
  if (act === "dss-resync-add") { dssResyncAdd(); return; }
  if (act === "dss-resync-close") { m.sysResync = null; dsnRender(); const s = document.querySelector('#dss [data-act="dss-resync"]'); if (s) s.focus({ preventScroll: true }); return; }
  if (act === "dse-edit") {
    if (!dssCanEdit()) return;
    m.sysEdit = dssNewEdit(dsn.sysState);
    m.sysResync = null;
    dsnRender();
    const f = document.querySelector("#dss .dse-field input, #dss .dse-field .smc-select");
    if (f) f.focus({ preventScroll: true });
    return;
  }
  if (!ed || ed.saving) return;
  if (act !== "dse-remove") ed.note = "";
  if (act === "dse-undo") { const k = designEditUndo(ed); if (k) ed.bad.delete(k); dsnRender(); }
  else if (act === "dse-discard") { ed.changes = []; ed.text.clear(); ed.bad.clear(); ed.open = null; ed.problems = []; ed.adding = null; ed.renaming = null; dsnRender(); }
  else if (act === "dse-revert") { designEditRevert(ed, b.dataset.key); ed.bad.delete(b.dataset.key); if (ed.renaming && ed.renaming.id === b.dataset.key.slice(b.dataset.key.indexOf("|") + 1)) ed.renaming = null; dsnRender(); }
  else if (act === "dse-done") { if (!designEditCount(ed)) { m.sysEdit = null; dsnRender(); const s = document.querySelector('#dss [data-act="dse-edit"]'); if (s) s.focus({ preventScroll: true }); } }
  else if (act === "dse-save") dssSave();
  else if (act === "dse-add") {
    ed.adding = { group: "", name: "", type: "color", text: {}, also: {}, error: "" };
    dsnRender();
    const f = document.querySelector('#dse-add [data-ui-key="dse:add:group"]');
    if (f) f.focus({ preventScroll: true });
  } else if (act === "dse-add-ok") dssAddApply();
  else if (act === "dse-add-cancel") { ed.adding = null; dsnRender(); const a = document.querySelector('#dse-bar [data-act="dse-add"]'); if (a) a.focus({ preventScroll: true }); }
  else if (act === "dse-rename") {
    const sys = designEditPreview(ed.state.system, ed), tok = sys.tokens.find((x) => (x.id || x.name) === b.dataset.id);
    if (!tok) return;
    ed.renaming = { id: b.dataset.id, text: tok.name, error: "" };
    dsnRender();
    const f = document.querySelector(`#dss [data-ui-key="dse:ren:${CSS.escape(b.dataset.id)}"]`);
    if (f) { f.focus({ preventScroll: true }); f.select(); }
  } else if (act === "dse-rename-ok") dssRenameApply();
  else if (act === "dse-rename-cancel") { const id = ed.renaming && ed.renaming.id; ed.renaming = null; dsnRender(); dssFocusTool("dse-rename", id); }
  else if (act === "dse-remove") dssRemove(ed, b.dataset.id);
  else if (act === "dse-stop-add" || act === "dse-stop-remove") dssStops(ed, b.dataset.key, act === "dse-stop-add");
}
/**
 * Saves the edit (PUT …/design/system {base, edits, ops}). Saved: the view shows the new state (the edit goes on from
 * it); 409 system_changed: the edit moves onto the files as they are now (its changes that still fit) and says so; 422
 * system_invalid: the problems in the bar; 422 system_token_in_use: which tokens still refer to a removed one;
 * anything else under the composer.
 */
async function dssSave() {
  const m = dsn && dsnMemOf(dsn.sid), ed = m && m.sysEdit;
  if (!ed || ed.saving || ed.bad.size) return;
  const edits = designEditList(ed), ops = designEditOps(ed);
  if (!edits.length && !ops.length) return;
  const sid = dsn.sid;
  ed.saving = true;
  ed.problems = [];
  ed.note = "";
  ed.open = null;
  dsnRender();
  let r = null;
  try { r = await api(`${designListUrl(sid)}/system`, { method: "PUT", body: JSON.stringify({ base: ed.state.base, edits, ops }) }); }
  catch (err) {
    ed.saving = false;
    if (err.message === "unauthorized" && !err.code) { dsnRender(); return; }
    const now = err.code === "system_changed" && err.params ? dssStateOf(err.params) : undefined;
    if (err.code === "system_changed" && err.params && !now) {
      // (the system is gone from the folder: the view shows the way to one)
      m.sysEdit = null;
      if (dsn && dsn.sid === sid) { dsn.system = null; dsn.sysState = null; }
      notice(() => t("design.sys.none"), "info");
    } else if (now) {
      const dropped = designEditRebase(ed, now);
      ed.bad.clear();
      if (dsn && dsn.sid === sid) { dsn.sysState = now; dsn.system = now.system; }
      notice(() => t("design.sys.edit.rebased") + (dropped ? ` ${t("design.sys.edit.dropped", { count: dropped })}` : ""), "info");
    } else if (err.code === "system_invalid" && err.params && Array.isArray(err.params.problems)) ed.problems = err.params.problems.filter((x) => x && typeof x === "object");
    else if (err.code === "system_token_in_use" && err.params && typeof err.params.token === "string" && Array.isArray(err.params.by)) ed.note = t("design.sys.edit.usedBy", { name: err.params.token, list: err.params.by.filter((x) => typeof x === "string").slice(0, 8).join(", ") });
    else notice(() => t("design.sys.edit.saveFailed", { error: dsnErrorText(err) }));
    if (dsn && dsn.sid === sid) dsnRender();
    return;
  }
  const now = dssStateOf(r);
  ed.saving = false;
  if (now) {
    m.sysEdit = dssNewEdit(now);
    if (dsn && dsn.sid === sid) { dsn.sysState = now; dsn.system = now.system; }
  }
  notice(() => t("design.sys.edit.saved", { count: edits.length + ops.length }) + (ops.some((o) => o.op !== "add") ? ` ${t("design.sys.edit.savedNames")}` : ""), "info");
  if (dsn && dsn.sid === sid) dsnRender();
}
/** Leaves the System view: its sheet emptied. */
function dssClear() { dssPaint([]); }
