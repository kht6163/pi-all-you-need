"use strict";
// ---- design mode's canvas (Stage 4.0b, D189; the spec: the Notion design doc of D189 §3–§4, §9): a session's designs
// (HTML designs Pi saves, Archify diagrams; src/features/design.ts, GET /api/sessions/:id/design) beside the chat. From
// 900 px the main column becomes chat | grip | canvas (.main.dsn-open, a CSS grid; the grip's split is a whole percent
// in <main>'s data-dsn-split, one CSS rule per step, kept in this browser: piayn.design.split); below 900 px the canvas
// covers the chat (← and Chat go back, the header's Design pill comes back to it). The canvas's top row: the design
// picker (newest change first), the size seg (phone 390×844, tablet 820×1180, desktop 1280×800, or fit: the board's own
// size), the page's check mark, the scale (a device frame is scaled down to the board's width, a whole percent: the
// frame's data-scale, one CSS rule per step — no inline style under the app's CSP), the board's light / dark ground, and
// Close; the side panel (a bottom sheet under 900 px) shows the design's details. The page is an <iframe> of
// GET …/design/<did>/v/<n>/page with sandbox "allow-scripts" (an Archify diagram: "allow-scripts allow-downloads", its
// own export menu), never allow-same-origin: an opaque origin with no network, the server's CSP has the same sandbox.
// Opened explicitly: the header pill (the switch on and the session has designs), /design-open [name] (a UI command,
// never sent to the model), the session menu's and the launcher's "Open in Design", an Archify card's "Open in Design"
// (toolCard 49) and the file viewer's (hook fileViewer: an HTML preview); the opening function for other features
// (Stage 4.0e's design tool card) is App.design.open(want, sid?). A /design-open or a card's open also marks
// the session for the design tool (POST …/design/open, meta.design). The open state is per session in this tab's
// memory (the design, the version, the size): the canvas closes when another session opens, on login and with Back; the
// pill opens it again where it was. Not a page (the route stays #<id>).
// Registrations (the 4.0a allocation table): state 181, sessionOpen 181, sessionClose 181, sessionForget 61, relocalize
// 281, sessionMenu 81, launcher 81, toolCard 49, deleteConfirm 32, fileViewer 11, SSE extensions 161 / open 171, overlay
// design (login 91); Stage 4.0c submit 61; 4.0d overlay design-compare (login 92). Stage 4.0f's Text mode draws in these
// (the edit bar is part of dsnRender: state 181 and relocalize 281 draw it). Stage 4.2d's System view (React since Stage
// 8.3k: web/features/design-system, through bridgeCall) too: the picker's first row "Design system" (dssOptions;
// DESIGN_SYSTEM_ROW) or /design-open system sets the memory's sys, and dsnRender then mounts its island in the board's
// place (no frame, panel or version row); dsnLoad reads the system too (dssLoad); dsn.system / dsn.sysState are its.
const { DESIGN_SPLIT, checkDesignMessage, designPins, designPinMsg, designTargetLabel, designSendText, designSizeKeys, designSizeChoice, designSplit, designSplitAt, designSplitKey, designFit, designPageUrl, designListUrl, designFind, designNewest, designArchifyName, designTime, designVersionLine, designOptions, designCheck, designOrigin, designTextDiff, designLabelDiff, DESIGN_NAME_RE, DESIGN_SYSTEM_ROW } = window.PiaynLib;
/** Per session: { open, did, n (a version, or null: the newest), want ({design} | {name} to find in the next list) }. */
const dsnMem = new Map();
/** Per session: its state's design {count, rev} (the pill's count, the list read again when rev grows). */
const dsnSeen = new Map();
/** The "design" switch (null: not known yet). */
let dsnOn = null;
let dsnSwitchSeq = 0;
/** The canvas as shown: { sid, list ({designs, comments, on}) | null, error, loading, seq, rev, board {w, h}, frameKey }. */
let dsn = null;
const dsnStore = () => { try { return localStorage; } catch { return null; } };
const dsnRead = (k) => { try { const s = dsnStore(); return s ? s.getItem(k) : null; } catch { return null; } };
const dsnWrite = (k, v) => { try { const s = dsnStore(); if (s) s.setItem(k, v); } catch {} };
let dsnSplitNow = designSplit(dsnRead("piayn.design.split"));
let dsnLight = dsnRead("piayn.design.bg") === "light";
let dsnPanelOff = dsnRead("piayn.design.panel") === "off";
const dsnMemOf = (sid) => { let m = dsnMem.get(sid); if (!m) { m = { open: false, did: null, n: null, want: null, sheet: false, mode: "view", tab: "comments", asked: 0, sys: false }; dsnMem.set(sid, m); } return m; };
/** (Stage 8.3k) The System view's island off the board (its root unmounted before the board is emptied). */
function dsnSysOff(board) {
  const host = board && board.querySelector(":scope > .dss-host");
  if (host && window.PiaynBridge.unmount) window.PiaynBridge.unmount(host);
}
/** The size chosen (kept in this browser, one for under 900 px and one above: piayn.design.size.narrow / .wide). */
const dsnSizeKey = () => `piayn.design.size.${mobile.matches ? "narrow" : "wide"}`;
const dsnSize = () => designSizeChoice(dsnRead(dsnSizeKey()), mobile.matches);
/** The frame's sandbox tokens (src/design/inspector.ts designSandbox: the page's CSP has the same). */
const dsnSandbox = (d) => (d && d.source === "archify" ? "allow-scripts allow-downloads" : "allow-scripts");
function dsnErrorText(err) {
  if (err && err.code === "too_large") return t("design.err.tooLarge");
  return requestErrorText(err && err.code, err && err.message, err && err.params);
}

/** The canvas and its grip (made once, in <main>: the modal dialogs' #app inert covers them). */
function dsnEls() {
  let box = $("design");
  if (box) return box;
  const grip = el("div", "dsn-grip");
  grip.id = "design-grip";
  grip.hidden = true;
  grip.tabIndex = 0;
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-orientation", "vertical");
  grip.setAttribute("aria-valuemin", String(DESIGN_SPLIT.min));
  grip.setAttribute("aria-valuemax", String(DESIGN_SPLIT.max));
  box = el("section", "dsn");
  box.id = "design";
  box.hidden = true;
  box.tabIndex = -1;
  const main = document.querySelector(".main");
  main.append(grip, box);
  grip.addEventListener("pointerdown", dsnGripDown);
  grip.addEventListener("keydown", (e) => {
    const v = designSplitKey(e, dsnSplitNow);
    if (v === null) return;
    e.preventDefault();
    dsnSetSplit(v === "reset" ? DESIGN_SPLIT.def : v, true);
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229 && !e.defaultPrevented && !(e.target.closest && e.target.closest(".smc-listbox"))) { e.preventDefault(); e.stopPropagation(); dsnClose(true); }
  });
  box.addEventListener("click", dsnClick);
  new ResizeObserver(() => dsnFrameSync()).observe(box);
  return box;
}
/** The split (a whole percent): <main>'s data-dsn-split, the grip's value; `save`: kept in this browser. */
function dsnSetSplit(v, save) {
  dsnSplitNow = designSplit(v);
  const main = document.querySelector(".main");
  main.dataset.dsnSplit = String(dsnSplitNow);
  const grip = $("design-grip");
  if (grip) { grip.setAttribute("aria-valuenow", String(dsnSplitNow)); grip.setAttribute("aria-label", t("design.split", { pct: dsnSplitNow })); }
  if (save) dsnWrite("piayn.design.split", String(dsnSplitNow));
}
function dsnGripDown(e) {
  if (e.button !== 0 || mobile.matches) return;
  e.preventDefault();
  const grip = e.currentTarget, main = document.querySelector(".main");
  const id = e.pointerId;
  grip.setPointerCapture(id);
  main.classList.add("dsn-dragging");
  // (Stage 4.9g; after pi-pocket (MIT) 71f52db6, as PiP's drags) the drag also ends when the grip loses the capture (a
  // button let go outside the page or in another window, the system taking the pointer), a move comes with no button
  // held, or the window loses the focus: before, only pointerup / pointercancel ended it, and dsn-dragging (no pointer
  // events on the canvas) stayed, the split following the mouse with no button down. Another pointer is not this drag.
  let done = false;
  const move = (ev) => {
    if (ev.pointerId !== id) return;
    if (ev.buttons === 0) { up(); return; }
    const r = main.getBoundingClientRect();
    dsnSetSplit(designSplitAt(ev.clientX, r.left, r.width), false);
  };
  const end = (ev) => { if (ev.pointerId === id) up(); };
  const up = () => {
    if (done) return;
    done = true;
    grip.removeEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grip.removeEventListener(type, end);
    removeEventListener("blur", up);
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
    main.classList.remove("dsn-dragging");
    dsnSetSplit(dsnSplitNow, true);
  };
  grip.addEventListener("pointermove", move);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grip.addEventListener(type, end);
  addEventListener("blur", up);
}

/**
 * Opens session `sid`'s canvas (also for other features: App.design.open). `want`: {archify: name} (that Archify
 * diagram, imported as a version when new) | {path} (a project's HTML file, copied as a version) | {design: id} |
 * {name} (an HTML design of that name, else an Archify one) | {} (where it was, else the newest), with `version` (a
 * version to show) and `mark` (also mark the session for the design tool: POST …/design/open {design} or {}). archify,
 * path and mark ask the server (POST …/design/open, a write: refused while the switch is off); a failure says why under the
 * composer. Another session than the open one is opened first.
 */
async function openDesign(sid, want) {
  sid = sid ? String(sid) : "";
  if (!sid) return;
  const w = want && typeof want === "object" ? want : {};
  const body = typeof w.archify === "string" ? { archify: w.archify } : typeof w.path === "string" ? { path: w.path } : w.mark && typeof w.design === "string" ? { design: w.design } : w.mark ? {} : null;
  let r = {};
  if (body) {
    try { r = await api(`${designListUrl(sid)}/open`, { method: "POST", body: JSON.stringify(body) }); }
    catch (err) {
      if (loggedOut(err)) return;
      // (only marking while the switch is off: the canvas still shows what was made before, and says the switch is off)
      if (!(err.code === "design_off" && !body.archify && !body.path && !body.design)) { notice(() => t("design.openFailed", { error: dsnErrorText(err) })); return; }
    }
  }
  const m = dsnMemOf(sid);
  m.open = true;
  const v = Number.isInteger(w.version) && w.version > 0 ? w.version : null;
  // (Stage 4.2d) the System view: {system: true}; any design asked for leaves it
  if (w.system === true) m.sys = true;
  else if (r.design || typeof w.design === "string" || typeof w.name === "string") m.sys = false;
  if (r && typeof r.design === "string") { m.did = r.design; m.n = r.added === false && Number.isInteger(r.version) ? r.version : v; m.want = null; }
  else if (typeof w.design === "string" || typeof w.name === "string") { m.want = { design: w.design, name: w.name }; m.n = v; }
  if (sid !== current) { openSession(sid); dsnShow(sid, w.quiet === true); return; }
  dsnShow(sid, w.quiet === true);
}
/**
 * The opening function for other features (Stage 4.0e's design tool card): App.design.open(want, sid?) — `want` as
 * openDesign's ({design, version} for a card), the session the open one unless given; it also marks the session (Q7).
 */
App.design = { open: (want, sid) => openDesign(sid || current, { ...(want && typeof want === "object" ? want : {}), mark: true }) };
/** Shows the canvas of the open session `sid` (its list read again); its layer goes on the back stack. `quiet` (Stage
 * 5.0w: a session's panels put back, app.d/panels.js): no focus and nothing recorded; else a person opened it (pnlNote). */
function dsnShow(sid, quiet) {
  const box = dsnEls();
  const again = dsn && dsn.sid === sid;
  if (dsn && !again) dsnClose(false);
  if (!again) {
    App.closeOverlays("open:overlay");
    dsn = { sid, list: null, error: "", loading: true, seq: 0, cseq: 0, rev: undefined, frameKey: "", comments: null, draft: null, editing: null, port: null, ready: null, navigated: false, quiet: false, quietTimer: 0, edits: new Map(), applying: false };
    // (Stage 8.3k) the folder's design system as the System view read it (web/features/design-system)
    Object.defineProperties(dsn, { system: { get: () => bridgeCall("dssSystem", sid) }, sysState: { get: () => bridgeCall("dssSysState", sid) ?? null } });
    bridgeCall("dssReset", sid);
    box.hidden = false;
    $("design-grip").hidden = false;
    document.querySelector(".main").classList.add("dsn-open");
    dsnSetSplit(dsnSplitNow, false);
    backStack.open("design", () => { pnlNote(sid, "d", 0); dsnClose(false); }); // (Back: a person closed it, Stage 5.0w)
    if (!quiet) pnlNote(sid, "d", dsnMemOf(sid).sys ? "sys" : 1);
  }
  dsnMemOf(sid).open = true;
  dsnSyncPill();
  dsnRender();
  if (!quiet && (mobile.matches || !again)) box.focus({ preventScroll: true });
  dsnLoad();
}
/** Closes the canvas (what it showed stays in the session's memory for the pill). */
function dsnClose(refocus) {
  if (!dsn) return;
  const sid = dsn.sid;
  if (refocus) pnlNote(sid, "d", 0); // (a person closed it: Esc, Close, the pill; Stage 5.0w)
  dsn = null;
  const m = dsnMem.get(sid);
  if (m) m.open = false;
  const box = $("design");
  dsnCompareOff(false);
  dsnPortClose();
  bridgeCall("dssClear");
  dsnSysOff(box.querySelector("#dsn-board"));
  box.hidden = true;
  box.replaceChildren();
  delete box.__sk;
  $("design-grip").hidden = true;
  document.querySelector(".main").classList.remove("dsn-open");
  backStack.close("design");
  dsnSyncPill();
  if (refocus) { const p = $("design-btn"); if (p && !p.hidden && p.getClientRects().length) p.focus({ preventScroll: true }); else text.focus({ preventScroll: true }); }
}
App.overlay("design", { close: () => dsnClose(false), closeOn: { login: 91 } });
/** Reads the session's designs (the newest read wins; one for a closed or another session is dropped). */
async function dsnLoad() {
  if (!dsn) return;
  const sid = dsn.sid, seq = ++dsn.seq;
  bridgeCall("dssLoad", sid); // (Stage 4.2d: the folder's design system, read with the list)
  let r, error = "";
  try { r = await api(designListUrl(sid)); } catch (err) { if (loggedOut(err)) return; error = dsnErrorText(err); }
  if (!dsn || dsn.sid !== sid || dsn.seq !== seq) return;
  dsn.loading = false;
  if (error) dsn.error = error;
  else {
    dsn.list = r;
    dsn.error = "";
    if (typeof r.on === "boolean") dsnTakeSwitch(r.on);
    const m = dsnMemOf(sid);
    if (m.want) { const d = designFind(r.designs, m.want); if (d) { m.did = d.id; m.want = null; } }
  }
  dsnRender();
  if (!error) dsnLoadComments();
}
/** The design shown and its version (undefined while the list has none). */
function dsnCurrent() {
  if (!dsn || !dsn.list) return {};
  const m = dsnMemOf(dsn.sid);
  const d = (m.did && dsn.list.designs.find((x) => x.id === m.did)) || designFind(dsn.list.designs, m.want || {});
  if (!d) return {};
  const v = d.versions.find((x) => x.n === m.n) || d.versions[d.versions.length - 1];
  return { d, v };
}

/** The canvas's parts, made once per show: re-rendering never moves the frame (a moved <iframe> loads again). */
function dsnSkeleton(box) {
  if (box.__sk) return box.__sk;
  const top = el("div", "dsn-top"), tool = el("div", "dsn-tool"), stage = el("div", "dsn-stage"), board = el("div", "dsn-board"), side = el("aside", "dsn-side");
  const off = el("p", "dsn-off-line");
  off.hidden = true;
  board.id = "dsn-board";
  const strip = el("div", "dsn-versions");
  strip.setAttribute("role", "toolbar");
  const edits = el("div", "dsn-edits");
  edits.id = "dsn-edits";
  edits.setAttribute("role", "status");
  edits.hidden = true;
  stage.append(off, board, side);
  box.replaceChildren(top, tool, edits, stage, strip);
  box.__sk = { top, tool, stage, board, side, off, strip, edits };
  return box.__sk;
}
/** Draws the canvas (the frame is kept while its page stays the same). */
function dsnRender() {
  const box = $("design");
  if (!dsn || !box) return;
  const sk = dsnSkeleton(box);
  const m = dsnMemOf(dsn.sid);
  // (Stage 4.2d) the System view in the board's place: no design, frame, panel or version row while it shows (Stage
  // 4.6c: a folder without a system, once read, shows the way to one)
  const sysOn = !!(m.sys && dsn.system !== undefined);
  const { d, v } = sysOn ? {} : dsnCurrent();
  if (d) m.did = d.id;
  box.dataset.sys = sysOn ? "on" : "off";
  box.dataset.bg = dsnLight ? "light" : "dark";
  box.dataset.panel = dsnPanelOff ? "off" : "on";
  box.dataset.sheet = m.sheet ? "open" : "closed";
  // (an open picker survives a redraw — the list, the system or the comments read after it opened: mcp.js's take / keep)
  const picker = mcpListboxTake(sk.tool);
  // (the focus stays on the same control when only the content changes: by its data-act / data-ui-key)
  const a = document.activeElement;
  const keep = a && box.contains(a) && a !== box && !(a.tagName === "TEXTAREA") ? (a.dataset.act ? `[data-act="${CSS.escape(a.dataset.act)}"]${a.dataset.cid ? `[data-cid="${CSS.escape(a.dataset.cid)}"]` : ""}` : a.dataset.uiKey ? `[data-ui-key="${CSS.escape(a.dataset.uiKey)}"]` : "") : "";
  // the phone's top row: back, the title, Chat
  const back = dsnBtn("icon-btn dsn-back", "arrow-left", "", "close", t("design.back"));
  const chat = dsnBtn("pill dsn-chat", "message", t("design.chat"), "close");
  sk.top.replaceChildren(back, el("span", "dsn-top-title", sysOn ? t("design.sys.title") : d ? t("design.titleOf", { name: d.title || d.name }) : t("design.title")), chat);
  // the tool row
  const tool = [];
  const list = dsn.list ? dsn.list.designs : [];
  if (list.length || dsn.system || sysOn) tool.push(mcpSelect({ key: "dsn-pick", label: "", name: t("design.pick"), options: bridgeCall("dssOptions", list, dsn.sid, !!m.sys) || designOptions(list), value: sysOn ? DESIGN_SYSTEM_ROW : d ? d.id : undefined, onPick: (id) => { if (id === DESIGN_SYSTEM_ROW) m.sys = true; else { m.sys = false; m.did = id; m.n = null; m.want = null; } dsn.draft = null; dsnRender(); if (!m.sys) dsnLoadComments(); } }));
  if (!sysOn) {
    const keys = designSizeKeys(mobile.matches);
    tool.push(uiSeg("dsn-size", t("design.size"), keys.map((k) => [k, t(`design.size.${k}`)]), dsnSize(), (k) => { dsnWrite(dsnSizeKey(), k); dsnRender(); }, !d));
    if (!dsnModes(d).includes(m.mode)) dsnSetMode("view", true);
    tool.push(uiSeg("dsn-mode", t("design.mode"), dsnModes(d).map((k) => [k, t(`design.mode.${k}`)]), m.mode, (k) => dsnSetMode(k), !d));
  }
  const chk = v ? designCheck(v) : null;
  if (chk) { const c = el("span", "dsn-chip dsn-check", chk.text); c.dataset.status = chk.status; tool.push(c); }
  tool.push(el("span", "dsn-grow"));
  const scale = el("span", "dsn-chip dsn-scale");
  scale.id = "dsn-scale";
  scale.hidden = true;
  tool.push(scale);
  if (d && d.versions.length > 1) {
    const cmp = dsnBtn(`btn btn-sm ${dsn.compare ? "btn-primary" : "btn-outline"} dsn-cmp-btn`, "", dsn.compare ? t("design.comparing", { a: dsn.compare.a, b: dsn.compare.b }) : t("design.compare"), "compare");
    cmp.setAttribute("aria-pressed", String(!!dsn.compare));
    tool.push(cmp);
  }
  const bg = dsnBtn("icon-btn dsn-bg", dsnLight ? "moon" : "sun", "", "bg", t(dsnLight ? "design.bgDark" : "design.bgLight"));
  const panel = dsnBtn("icon-btn dsn-panel-btn", "panel", "", "panel", t(dsnPanelOff ? "design.panelShow" : "design.panelHide"));
  panel.setAttribute("aria-pressed", String(!dsnPanelOff));
  tool.push(bg, ...(sysOn ? [] : [panel]), dsnBtn("icon-btn dsn-close", "x", "", "close", t("design.close")));
  sk.tool.replaceChildren(...tool);
  mcpListboxKeep(picker, sk.tool);
  // the board: the frame (made again only for another page), or a line
  if (dsn.compare && (!d || !d.versions.some((x) => x.n === dsn.compare.a) || !d.versions.some((x) => x.n === dsn.compare.b))) dsnCompareOff(false);
  if (!sysOn) { bridgeCall("dssClear"); dsnSysOff(sk.board); }
  if (sysOn) {
    dsnPortClose();
    dsn.frameKey = "";
    // (the view's island, kept while it shows: its fields and scroll stay)
    let host = sk.board.querySelector(":scope > .dss-host");
    if (!host) { host = el("div", "dss-host"); sk.board.replaceChildren(host); }
    if (window.PiaynBridge.mount) window.PiaynBridge.mount(host, "designSystem", { sid: dsn.sid, on: dsn.list ? dsn.list.on !== false : dsnOn !== false });
  } else if (d && v && dsn.compare) {
    // two versions side by side (a phone: one over the other, Q8); no bridge in them
    const key = `cmp/${dsn.sid}/${d.id}/${dsn.compare.a}/${dsn.compare.b}`;
    if (dsn.frameKey !== key) {
      dsnPortClose();
      const grid = el("div", "dsn-cmp");
      for (const n of [dsn.compare.a, dsn.compare.b]) {
        const cell = el("div", "dsn-cmp-cell");
        const label = el("div", "dsn-label dsn-cmp-label");
        const frame = el("iframe", "dsn-frame");
        frame.setAttribute("sandbox", dsnSandbox(d));
        frame.setAttribute("referrerpolicy", "no-referrer");
        frame.setAttribute("loading", "lazy");
        frame.src = designPageUrl(dsn.sid, d.id, n);
        frame.title = t("design.frameTitle", { name: d.title || d.name, n });
        cell.dataset.n = String(n);
        cell.append(label, frame);
        grid.append(cell);
      }
      dsn.frameKey = key;
      sk.board.replaceChildren(grid);
    }
  } else if (d && v) {
    const key = `${dsn.sid}/${d.id}/${v.n}`;
    let frame = dsn.frameKey === key ? sk.board.querySelector(":scope > iframe.dsn-frame") : null;
    if (!frame) {
      dsnPortClose();
      frame = el("iframe", "dsn-frame");
      frame.setAttribute("sandbox", dsnSandbox(d));
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("loading", "lazy");
      frame.addEventListener("load", () => dsnFrameLoad(frame));
      frame.src = designPageUrl(dsn.sid, d.id, v.n);
      dsn.frameKey = key;
      dsn.navigated = false;
      dsn.quiet = false;
      dsn.edits = new Map();
      dsn.applying = false;
      const label = el("div", "dsn-label");
      label.id = "dsn-label";
      const note = el("div", "dsn-note");
      note.id = "dsn-note";
      sk.board.replaceChildren(label, note, frame);
    }
    frame.title = t("design.frameTitle", { name: d.title || d.name, n: v.n });
    dsnNote();
  } else {
    dsnPortClose();
    dsn.frameKey = "";
    const msg = el("div", "dsn-empty");
    const on = dsn.list ? dsn.list.on !== false : dsnOn !== false;
    if (dsn.error) msg.append(el("p", "dsn-error", t("design.failed", { error: dsn.error })));
    else if (!dsn.list) msg.append(el("p", "", t("design.loading")));
    else if (!on) msg.append(el("p", "", t("design.offEmpty")), dsnBtn("btn btn-sm btn-outline", "puzzle", t("design.openSwitch"), "switch"));
    else msg.append(el("p", "", t("design.empty")));
    sk.board.replaceChildren(msg);
  }
  sk.off.hidden = !(dsn.list && dsn.list.on === false && d);
  sk.off.textContent = t("design.offLine");
  dsnEditBar(sk.edits, d, v);
  // the panel: Comments / Details (a bottom sheet on a phone)
  sk.side.setAttribute("aria-label", t("design.panel"));
  const handle = dsnBtn("dsn-handle", "", "", "sheet", t(m.sheet ? "design.sheetClose" : "design.sheetOpen"));
  handle.setAttribute("aria-expanded", String(!!m.sheet));
  const tabs = el("div", "dsn-tabs");
  tabs.setAttribute("role", "tablist");
  const rows = d && v ? dsnRows(d, v) : [];
  const openN = rows.filter((r) => r.here && !r.c.resolved).length;
  const tabList = [["comments", `${t("design.tab.comments")}${openN ? ` ${openN}` : ""}`]];
  if (dsn.compare) tabList.unshift(["changes", t("design.tab.changes")]);
  if (mobile.matches && d) tabList.push(["versions", t("design.tab.versions", { count: d.versions.length })]);
  tabList.push(["info", t("design.tab.info")]);
  if (!tabList.some(([k]) => k === m.tab)) m.tab = dsn.compare ? "changes" : "comments";
  for (const [k, label] of tabList) {
    const b = el("button", "dsn-tab", label);
    b.type = "button";
    b.dataset.act = `tab-${k}`;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(m.tab === k));
    tabs.append(b);
  }
  sk.side.replaceChildren(handle, tabs, m.tab === "info" ? dsnInfo(d, v) : m.tab === "changes" ? dsnChanges(d) : m.tab === "versions" ? dsnVersions(d, v, true) : dsnComments(d, v, rows));
  // the version row (from 900 px; the sheet's Versions tab below)
  sk.strip.replaceChildren(...(d && v && !mobile.matches ? [dsnVersions(d, v, false)] : []));
  sk.strip.hidden = !(d && v) || mobile.matches;
  if (keep) { const n = box.querySelector(keep); if (n) n.focus({ preventScroll: true }); }
  dsnFrameSync();
  dsnSyncPins();
}
/** A button of the canvas: its icon, text, data-act and label. */
function dsnBtn(cls, ic, text, act, label) {
  const b = el("button", cls);
  b.type = "button";
  b.dataset.act = act;
  if (ic) b.append(icon(ic));
  if (text) b.append(el("span", "", text));
  if (label) { b.setAttribute("aria-label", label); b.title = label; }
  return b;
}
/** The panel's details of design `d` at version `v`. */
function dsnInfo(d, v) {
  const box = el("div", "dsn-info");
  if (!d || !v) return box;
  const rows = [
    [t("design.info.source"), t(d.source === "archify" ? "design.src.archify" : "design.src.html") + (d.type ? ` · ${d.type}` : "")],
    [t("design.info.name"), d.name],
    [t("design.info.version"), designVersionLine(v, Date.now())],
    [t("design.info.versions"), String(d.versions.length) + (designNewest(d) !== v.n ? ` · ${t("design.info.newest", { n: designNewest(d) })}` : "")],
    [t("design.info.size"), formatBytes(v.size)],
  ];
  if (d.pruned) rows.push([t("design.info.pruned"), String(d.pruned)]);
  if (!dsnModes(d).includes("edit")) rows.push([t("design.info.text"), t("design.info.noEdit")]);
  const c = dsn && dsn.list && dsn.list.comments && dsn.list.comments[d.id];
  if (c && c.total) rows.push([t("design.info.comments"), t("design.info.commentsOf", { open: c.open, total: c.total })]);
  const dl = el("dl", "dsn-dl");
  for (const [k, val] of rows) dl.append(el("dt", "", k), el("dd", "", val));
  box.append(dl);
  return box;
}
/** The frame's size and scale for the board as it is now (attributes and data-scale: no inline style). */
function dsnFrameSync() {
  if (!dsn) return;
  const cells = $("dsn-board") ? $("dsn-board").querySelectorAll(".dsn-cmp-cell") : [];
  if (cells.length) {
    const size = dsnSize();
    for (const cell of cells) {
      const fr = cell.querySelector("iframe.dsn-frame"), lb = cell.querySelector(".dsn-cmp-label");
      const f = designFit(size, { w: cell.clientWidth, h: cell.clientHeight });
      if (fr.getAttribute("width") !== String(f.w)) fr.setAttribute("width", String(f.w));
      if (fr.getAttribute("height") !== String(f.h)) fr.setAttribute("height", String(f.h));
      fr.dataset.scale = String(f.scale);
      lb.textContent = `v${cell.dataset.n} · ${f.w} × ${f.h}${size === "fit" ? "" : ` · ${f.scale}%`}`;
    }
    if ($("dsn-scale")) $("dsn-scale").hidden = true;
    return;
  }
  const board = $("dsn-board"), frame = board && board.querySelector("iframe.dsn-frame");
  const scaleChip = $("dsn-scale"), label = $("dsn-label");
  if (!board || !frame) { if (scaleChip) scaleChip.hidden = true; return; }
  const size = dsnSize();
  const f = designFit(size, { w: board.clientWidth, h: board.clientHeight });
  if (frame.getAttribute("width") !== String(f.w)) frame.setAttribute("width", String(f.w));
  if (frame.getAttribute("height") !== String(f.h)) frame.setAttribute("height", String(f.h));
  frame.dataset.scale = String(f.scale);
  board.dataset.size = size;
  if (scaleChip) { scaleChip.hidden = size === "fit"; scaleChip.textContent = `${f.scale}%`; scaleChip.title = t("design.scale", { pct: f.scale }); }
  if (label) {
    const { v } = dsnCurrent();
    label.textContent = [size === "fit" ? t("design.size.fit") : "", `${f.w} × ${f.h}`, v ? `v${v.n}` : ""].filter(Boolean).join(" · ");
  }
}
function dsnClick(e) {
  const b = e.target.closest && e.target.closest("button[data-act]");
  if (!b || !dsn) return;
  const m = dsnMemOf(dsn.sid);
  const act = b.dataset.act, cid = b.dataset.cid;
  if (act === "close") dsnClose(true);
  else if (act === "bg") { dsnLight = !dsnLight; dsnWrite("piayn.design.bg", dsnLight ? "light" : "dark"); dsnRender(); }
  else if (act === "panel") { dsnPanelOff = !dsnPanelOff; dsnWrite("piayn.design.panel", dsnPanelOff ? "off" : "on"); dsnRender(); }
  else if (act === "sheet") { m.sheet = !m.sheet; dsnRender(); }
  else if (act.startsWith("tab-")) { m.tab = act.slice(4); m.sheet = true; dsnRender(); }
  else if (act === "switch") { dsnClose(false); openExtension("design"); }
  else if (act === "reload") { dsn.frameKey = ""; dsnRender(); }
  else if (act === "pin") dsnPin();
  else if (act === "draft-cancel") { dsn.draft = null; dsnRender(); }
  else if (act === "focus") dsnPortSend({ type: "piayn-design-focus", n: Number(b.dataset.n) });
  else if (act === "resolve" || act === "reopen") dsnPatch(cid, { resolved: act === "resolve" });
  else if (act === "edit") { dsn.editing = cid; dsnRender(); const x = $("dsn-edit-text"); if (x) x.focus(); }
  else if (act === "edit-save") { const x = $("dsn-edit-text"); if (x) dsnPatch(cid, { text: x.value }).then((ok) => { if (ok) { dsn.editing = null; dsnRender(); } }); }
  else if (act === "edit-cancel") { dsn.editing = null; dsnRender(); }
  else if (act === "delete") dsnDelete(cid);
  else if (act === "send") dsnSend();
  else if (act === "ver") { const n = Number(b.dataset.n); if (dsn.compare) { if (n !== dsn.compare.b) dsn.compare = { a: n, b: dsn.compare.b }; } else { const { d } = dsnCurrent(); m.n = d && n === designNewest(d) ? null : n; dsn.draft = null; } dsnRender(); }
  else if (act === "compare") { if (dsn.compare) dsnCompareOff(true); else dsnCompareOn(); }
  else if (act === "restore") dsnRestore(Number(b.dataset.n));
  else if (act === "resolve-sent") dsnResolveSent();
  else if (act === "ask-later") { const { d } = dsnCurrent(); m.asked = d ? designNewest(d) : 0; dsnRender(); }
  else if (act === "txt-apply") dsnApplyEdits();
  else if (act === "txt-discard") dsnDiscardEdits();
}

// ---- the page's bridge (Stage 4.0c; spec §8): on the frame's first load the app makes a MessageChannel and gives the
// page's inspector (src/design/inspector.ts) its port with a hello; it listens to that port only (never to window
// messages), checks every message (lib.d checkDesignMessage) and takes a pick only in comment mode. A second load (the
// page went elsewhere by itself) gets no port: "the page moved — reload". No ready within 1.5 s: the page's own CSP
// kept the inspector from running (picking does not work there).
const DESIGN_MODES = ["view", "comment", "edit"];
/** The modes a design offers: an Archify explainer has no Text mode in phase 1 (Q9: comments only; its Details say so). */
const dsnModes = (d) => (d && d.source === "archify" && d.type === "explainer" ? DESIGN_MODES.filter((k) => k !== "edit") : DESIGN_MODES);
function dsnPortClose() {
  if (!dsn) return;
  clearTimeout(dsn.quietTimer);
  if (dsn.port) { try { dsn.port.close(); } catch {} }
  dsn.port = null;
  dsn.ready = null;
}
function dsnPortSend(m) { if (dsn && dsn.port) { try { dsn.port.postMessage(m); } catch {} } }
function dsnFrameLoad(frame) {
  if (!dsn || frame !== $("dsn-board")?.querySelector(":scope > iframe.dsn-frame")) return;
  if (frame.__loaded) { dsn.navigated = true; dsnPortClose(); dsnNote(); return; }
  frame.__loaded = true;
  dsnPortClose();
  const ch = new MessageChannel();
  dsn.port = ch.port1;
  ch.port1.onmessage = (e) => dsnFromPage(ch.port1, e.data);
  frame.contentWindow.postMessage({ type: "piayn-design-hello", v: 1 }, "*", [ch.port2]);
  dsn.quietTimer = setTimeout(() => { if (dsn && dsn.port === ch.port1 && !dsn.ready) { dsn.quiet = true; dsnNote(); } }, 1500);
}
function dsnFromPage(port, data) {
  if (!dsn || dsn.port !== port) return;
  const msg = checkDesignMessage(data);
  if (!msg) return;
  const m = dsnMemOf(dsn.sid);
  if (msg.type === "piayn-design-ready") {
    dsn.ready = msg.ids;
    dsn.quiet = false;
    dsnNote();
    dsnPortSend({ type: "piayn-design-mode", mode: m.mode });
    dsnRender();
  } else if (msg.type === "piayn-design-picked") {
    if (m.mode !== "comment") return;
    const { d, v } = dsnCurrent();
    if (!d || !v) return;
    dsn.draft = { design: d.id, version: v.n, target: msg.target };
    m.tab = "comments";
    m.sheet = true;
    dsnRender();
    const x = $("dsn-new-text");
    if (x) x.focus({ preventScroll: true });
  } else if (msg.type === "piayn-design-edited") {
    if (m.mode !== "edit" || dsn.applying) return;
    const { d, v } = dsnCurrent();
    if (!d || !v || !dsnModes(d).includes("edit")) return;
    const kind = msg.target.kind;
    if (d.source === "archify" ? kind !== "node" && kind !== "edge" : kind !== "pid") return;
    const key = `${kind}:${msg.target.id}`;
    if (msg.after === msg.before) dsn.edits.delete(key);
    else if (dsn.edits.has(key) || dsn.edits.size < 50) dsn.edits.set(key, { kind, id: msg.target.id, before: msg.before, after: msg.after });
    // (the edits belong to the version they were made on: a newer version from Pi does not swap the page under them)
    if (dsn.edits.size && m.n === null) m.n = v.n;
    dsnRender();
  }
}
function dsnSetMode(k, quiet) {
  if (!dsn || !DESIGN_MODES.includes(k)) return;
  const m = dsnMemOf(dsn.sid);
  m.mode = k;
  if (k !== "comment") dsn.draft = null;
  dsnPortSend({ type: "piayn-design-mode", mode: k });
  if (!quiet) dsnRender();
}

// ---- text edits (Stage 4.0f; spec §3 F7, §10): Text mode makes the page's editable texts editable in place (the
// inspector: an HTML design's data-pid elements holding text only, an Archify diagram's node and edge labels, each
// in a dashed box); each change comes back as an edited message (checked: lib.d checkDesignMessage) and waits in the
// bar over the page, "N edits · Apply · Discard". Apply: POST …/edit {version, edits} — a new version (origin edit;
// an Archify diagram is finalized again without the model, a few seconds; a label that does not pass its gates makes
// no version: the bar says which gate). Discard: the page loaded again as it is. The edits stay on their version (a
// newer one from Pi does not replace the page under them) and go with another design or version.
function dsnEditBar(bar, d, v) {
  const m = dsnMemOf(dsn.sid);
  const n = dsn.edits ? dsn.edits.size : 0;
  const show = !!(d && v && !dsn.compare && (n || m.mode === "edit"));
  bar.hidden = !show;
  if (!show) { bar.replaceChildren(); return; }
  const parts = [];
  if (n) {
    parts.push(el("span", "dsn-edits-n", t("design.edits", { count: n })));
    const apply = dsnBtn("btn btn-sm btn-primary dsn-apply", "check", t(dsn.applying ? (d.source === "archify" ? "design.applyingArchify" : "design.applying") : "design.apply"), "txt-apply");
    const discard = dsnBtn("btn btn-sm btn-outline dsn-discard", "", t("design.discard"), "txt-discard");
    apply.disabled = discard.disabled = !!dsn.applying;
    parts.push(apply, discard);
  } else parts.push(el("span", "dsn-hint", t(d.source === "archify" ? "design.editHintArchify" : "design.editHint")));
  if (v.n !== designNewest(d)) parts.push(el("span", "dsn-hint", t("design.editOlder", { n: v.n, newest: designNewest(d) })));
  bar.replaceChildren(...parts);
}
async function dsnApplyEdits() {
  const { d, v } = dsnCurrent();
  if (!d || !v || !dsn.edits || !dsn.edits.size || dsn.applying) return;
  const sid = dsn.sid, key = dsn.frameKey;
  dsn.applying = true;
  dsnRender();
  let r;
  try { r = await api(`${designListUrl(sid)}/${encodeURIComponent(d.id)}/edit`, { method: "POST", body: JSON.stringify({ version: v.n, edits: [...dsn.edits.values()] }) }); }
  catch (err) {
    if (dsn && dsn.sid === sid && dsn.frameKey === key) { dsn.applying = false; dsnRender(); }
    if (!loggedOut(err)) notice(() => t("design.editFailed", { error: dsnErrorText(err) }));
    return;
  }
  if (!dsn || dsn.sid !== sid) return;
  dsn.applying = false;
  if (dsn.edits) dsn.edits.clear();
  const m = dsnMemOf(sid);
  m.n = null;
  m.did = d.id;
  notice(() => t(r.added === false ? "design.editSame" : "design.editApplied", { v: r.version }), "info");
  await dsnLoad();
}
function dsnDiscardEdits() {
  if (!dsn || !dsn.edits || dsn.applying) return;
  dsn.edits.clear();
  const { d } = dsnCurrent(), m = dsnMemOf(dsn.sid);
  if (d && m.n === designNewest(d)) m.n = null;
  // (the page as it is: loaded again)
  dsn.frameKey = "";
  dsnRender();
}
/** The line over the frame: the page moved by itself, or it keeps the bridge from running. */
function dsnNote() {
  const n = $("dsn-note");
  if (!n || !dsn) return;
  if (dsn.navigated) n.replaceChildren(el("span", "", t("design.navigated")), dsnBtn("link-btn", "", t("design.reload"), "reload"));
  else if (dsn.quiet) n.replaceChildren(el("span", "", t("design.quiet")));
  else n.replaceChildren();
  n.hidden = !n.firstChild;
}
/** The comments of the design shown, as rows (designPins: numbered, `here` on this version). */
function dsnRows(d, v) {
  const list = dsn && dsn.comments && dsn.comments.did === d.id ? dsn.comments.list : [];
  return designPins(list, d.id, v.n, dsn ? dsn.ready : null);
}
function dsnSyncPins() {
  if (!dsn || !dsn.port || !dsn.ready) return;
  const { d, v } = dsnCurrent();
  dsnPortSend(designPinMsg(d && v ? dsnRows(d, v) : []));
}
/** Reads the shown design's comments (the newest read wins). */
async function dsnLoadComments() {
  if (!dsn) return;
  const { d } = dsnCurrent();
  if (!d) return;
  const sid = dsn.sid, seq = ++dsn.cseq;
  let r;
  try { r = await api(`${designListUrl(sid)}/${encodeURIComponent(d.id)}/comments`); } catch { return; }
  if (!dsn || dsn.sid !== sid || dsn.cseq !== seq) return;
  dsn.comments = { did: d.id, list: Array.isArray(r.comments) ? r.comments : [] };
  dsnRender();
}
const dsnCommentUrl = (sid, did, cid) => `${designListUrl(sid)}/${encodeURIComponent(did)}/comments${cid ? `/${encodeURIComponent(cid)}` : ""}`;
function dsnFail(err) {
  if (err && loggedOut(err)) return;
  notice(() => t("design.commentFailed", { error: dsnErrorText(err) }));
}
async function dsnPin() {
  const x = $("dsn-new-text");
  if (!dsn || !dsn.draft || !x) return;
  const text = x.value.trim();
  if (!text) { x.focus(); return; }
  const sid = dsn.sid, dr = dsn.draft;
  try { await api(dsnCommentUrl(sid, dr.design), { method: "POST", body: JSON.stringify({ version: dr.version, target: dr.target, text }) }); }
  catch (err) { dsnFail(err); return; }
  if (!dsn || dsn.sid !== sid) return;
  dsn.draft = null;
  await dsnLoadComments();
}
async function dsnPatch(cid, body) {
  const { d } = dsnCurrent();
  if (!d || !cid) return false;
  try { await api(dsnCommentUrl(dsn.sid, d.id, cid), { method: "PATCH", body: JSON.stringify(body) }); }
  catch (err) { dsnFail(err); return false; }
  await dsnLoadComments();
  return true;
}
async function dsnDelete(cid) {
  const { d } = dsnCurrent();
  if (!d || !cid) return;
  const sid = dsn.sid;
  const yes = await confirmDanger({ title: () => t("design.deleteTitle"), body: () => [["", t("design.deleteBody")]], ok: () => t("design.delete"), cancel: () => t("design.cancel") });
  if (!yes || !dsn || dsn.sid !== sid) return;
  try { await api(dsnCommentUrl(sid, d.id, cid), { method: "DELETE" }); } catch (err) { dsnFail(err); return; }
  await dsnLoadComments();
}
/** The comments sent to Pi and not resolved, after which Pi made a newer version (the panel asks to resolve them). */
function dsnSentBefore(d, rows) {
  const newest = d.versions[d.versions.length - 1];
  return newest ? rows.filter((r) => r.c.sentAt && !r.c.resolved && Number(newest.at) > Number(r.c.sentAt) && newest.origin === "pi") : [];
}
async function dsnResolveSent() {
  const { d, v } = dsnCurrent();
  if (!d || !v) return;
  for (const r of dsnSentBefore(d, dsnRows(d, v))) {
    try { await api(dsnCommentUrl(dsn.sid, d.id, r.c.id), { method: "PATCH", body: JSON.stringify({ resolved: true }) }); } catch (err) { dsnFail(err); break; }
  }
  await dsnLoadComments();
}
/** The Comments tab: the ask after a new version, a new comment's form, the list, Send to Pi. */
function dsnComments(d, v, rows) {
  const box = el("div", "dsn-comments");
  if (!d || !v) return box;
  const m = dsnMemOf(dsn.sid);
  const sent = dsnSentBefore(d, rows);
  if (sent.length && m.asked !== designNewest(d)) {
    const ask = el("div", "dsn-ask");
    ask.setAttribute("role", "status");
    ask.append(el("p", "", t("design.askResolve", { count: sent.length, n: designNewest(d) })), dsnBtn("btn btn-sm btn-primary", "check", t("design.resolveSent"), "resolve-sent"), dsnBtn("btn btn-sm btn-ghost", "", t("design.later"), "ask-later"));
    box.append(ask);
  }
  if (dsn.draft && dsn.draft.design === d.id && dsn.draft.version === v.n) {
    const f = el("div", "cm cm-new");
    f.append(el("div", "cm-h", t("design.newComment", { target: designTargetLabel(dsn.draft.target) })));
    if (dsn.draft.target.text) f.append(el("div", "cm-tgt", `"${dsn.draft.target.text.slice(0, 80)}"`));
    const x = el("textarea", "cm-text");
    x.id = "dsn-new-text";
    x.maxLength = 2000;
    x.rows = 3;
    x.setAttribute("aria-label", t("design.commentLabel"));
    x.placeholder = t("design.commentPlaceholder");
    const row = el("div", "cm-acts");
    row.append(dsnBtn("btn btn-sm btn-primary", "", t("design.pin"), "pin"), dsnBtn("btn btn-sm btn-outline", "", t("design.cancel"), "draft-cancel"));
    f.append(x, row);
    box.append(f);
  } else if (m.mode !== "comment" && !rows.length) box.append(el("p", "dsn-hint", t("design.commentHint")));
  const list = el("div", "cm-list");
  for (const r of rows) {
    const c = r.c, card = el("div", `cm${c.resolved ? " done" : ""}${r.here ? "" : " other"}`);
    const h = el("button", "cm-h");
    h.type = "button";
    h.dataset.act = "focus";
    h.dataset.n = String(r.n);
    h.disabled = !r.here;
    const where = c.version === v.n ? `v${c.version}` : r.here ? t("design.followed", { from: c.version, n: v.n }) : t("design.onlyOn", { n: c.version });
    h.append(el("span", "cm-num", String(r.n)), el("span", "", `${designTime(c.createdAt, Date.now())} · ${where}${c.sentAt ? ` · ${t("design.sent")}` : ""}`));
    card.append(h, el("div", "cm-tgt", designTargetLabel(c.target) + (c.target.text ? ` "${c.target.text.slice(0, 60)}"` : "")));
    if (dsn.editing === c.id) {
      const x = el("textarea", "cm-text");
      x.id = "dsn-edit-text";
      x.maxLength = 2000;
      x.rows = 3;
      x.value = c.text;
      x.setAttribute("aria-label", t("design.commentLabel"));
      const row = el("div", "cm-acts");
      const save = dsnBtn("btn btn-sm btn-primary", "", t("design.save"), "edit-save");
      save.dataset.cid = c.id;
      row.append(save, dsnBtn("btn btn-sm btn-outline", "", t("design.cancel"), "edit-cancel"));
      card.append(x, row);
    } else {
      card.append(el("div", "cm-b", c.text));
      const row = el("div", "cm-acts");
      for (const [act, key] of [[c.resolved ? "reopen" : "resolve", c.resolved ? "design.reopen" : "design.resolve"], ["edit", "design.edit"], ["delete", "design.delete"]]) {
        const b = dsnBtn("link-btn", "", t(key), act);
        b.dataset.cid = c.id;
        row.append(b);
      }
      card.append(row);
    }
    list.append(card);
  }
  box.append(list);
  const open = rows.filter((r) => r.here && !r.c.resolved);
  const foot = el("div", "dsn-foot");
  const send = dsnBtn("btn btn-primary dsn-send", "", t("design.send", { count: open.length }), "send");
  send.disabled = !open.length;
  foot.append(send, el("p", "dsn-hint", t("design.sendHint")));
  box.append(foot);
  return box;
}
/**
 * Send to Pi: the open comments on this version as one text (designSendText) put into the composer after what it holds;
 * the person sends it. When that message is sent (hook submit, 61), the comments get their sent mark. On a phone the
 * chat comes back.
 */
let dsnPending = null;
function dsnSend() {
  const { d, v } = dsnCurrent();
  if (!d || !v || current !== dsn.sid) return;
  const rows = dsnRows(d, v).filter((r) => r.here && !r.c.resolved);
  if (!rows.length) return;
  const body = designSendText(d, v.n, rows);
  const before = text.value;
  text.value = before ? `${before.replace(/\s+$/, "")}\n\n${body}` : body;
  text.dispatchEvent(new Event("input"));
  dsnPending = { sid: dsn.sid, did: d.id, ids: rows.map((r) => r.c.id), body };
  if (mobile.matches) dsnClose(false);
  text.focus({ preventScroll: true });
  text.setSelectionRange(text.value.length, text.value.length);
}
function dsnSubmitted({ value }) {
  const p = dsnPending;
  if (!p || current !== p.sid || typeof value !== "string" || !value.includes(p.body)) return false;
  dsnPending = null;
  Promise.all(p.ids.map((id) => api(dsnCommentUrl(p.sid, p.did, id), { method: "PATCH", body: JSON.stringify({ sent: true }) }).catch(() => {}))).then(() => { if (dsn && dsn.sid === p.sid) dsnLoadComments(); });
  return false;
}
App.on("submit", dsnSubmitted, 61);

// ---- versions, compare, restore (Stage 4.0d; spec §3 F8, §10.3): the version row (a phone: the sheet's Versions tab)
// shows each version (vN, its time, who made it, its check), the one shown pressed; one picked shows that version (an
// older one offers "Restore vN", which makes a new version: POST …/restore — an Archify diagram is finalized again from
// that version's candidate, no model; 409 while the session works). Compare shows two versions side by side (a phone:
// one over the other, Q8), the older picked in the row, and the Changes tab lists what changed: an HTML design's
// data-pid texts (the pages' sources parsed with DOMParser: nothing runs), an Archify diagram's candidate labels
// (lib.d designLabelDiff). Back closes the compare first (overlay design-compare).
function dsnVersions(d, v, vertical) {
  const box = el("div", `dsn-vlist${vertical ? " vertical" : ""}`);
  box.append(el("span", "dsn-vlbl", t("design.versions")));
  if (d.pruned) box.append(el("span", "dsn-vnote", t("design.pruned", { count: d.pruned })));
  const now = Date.now();
  for (const x of d.versions) {
    const b = el("button", "dsn-ver");
    b.type = "button";
    b.dataset.act = "ver";
    b.dataset.n = String(x.n);
    const on = dsn.compare ? x.n === dsn.compare.b : x.n === v.n, cmp = dsn.compare && x.n === dsn.compare.a;
    b.setAttribute("aria-pressed", String(!!on));
    if (cmp) b.classList.add("cmp");
    const chk = designCheck(x);
    b.append(el("b", "", `v${x.n}`), el("small", "", designTime(x.at, now)), el("span", "dsn-vo", [designOrigin(x), chk ? chk.text : ""].filter(Boolean).join(" · ")));
    b.title = designVersionLine(x, now);
    box.append(b);
  }
  box.append(el("span", "dsn-grow"));
  const back = dsn.compare ? dsn.compare.a : v.n !== designNewest(d) ? v.n : 0;
  if (back) {
    const r = dsnBtn("btn btn-sm btn-outline dsn-restore", "rotate-ccw", t("design.restore", { n: back, next: designNewest(d) + 1 }), "restore");
    r.dataset.n = String(back);
    box.append(r);
  }
  return box;
}
function dsnCompareOn() {
  const { d, v } = dsnCurrent();
  if (!d || d.versions.length < 2) return;
  const i = d.versions.findIndex((x) => x.n === v.n);
  const b = v.n, a = i > 0 ? d.versions[i - 1].n : d.versions[1].n;
  dsn.compare = a < b ? { a, b } : { a: b, b: a };
  dsn.diff = null;
  dsnMemOf(dsn.sid).tab = "changes";
  backStack.open("design-compare", () => dsnCompareOff(true));
  dsnRender();
  dsnLoadDiff();
}
function dsnCompareOff(render) {
  if (!dsn || !dsn.compare) return;
  dsn.compare = null;
  dsn.diff = null;
  dsn.frameKey = "";
  backStack.close("design-compare");
  if (render) dsnRender();
}
App.overlay("design-compare", { close: () => dsnCompareOff(true), closeOn: { login: 92 } });
/** The pages' sources of the compared versions and what changed between them. */
async function dsnLoadDiff() {
  if (!dsn || !dsn.compare) return;
  const { d } = dsnCurrent();
  if (!d) return;
  const { a, b } = dsn.compare, sid = dsn.sid, key = `${d.id}/${a}/${b}`;
  dsn.diff = { key, rows: null, error: "" };
  let sa, sb;
  try { [sa, sb] = await Promise.all([a, b].map((n) => api(`${designListUrl(sid)}/${encodeURIComponent(d.id)}/v/${n}/source`))); }
  catch (err) { if (dsn && dsn.diff && dsn.diff.key === key) { dsn.diff.error = dsnErrorText(err); dsnRender(); } return; }
  if (!dsn || !dsn.diff || dsn.diff.key !== key) return;
  let rows;
  if (d.source === "archify") {
    const j = (x) => { try { return x && x.candidate && x.candidate.lang === "json" ? JSON.parse(x.candidate.text) : null; } catch { return null; } };
    rows = designLabelDiff(j(sa), j(sb));
  } else rows = designTextDiff(dsnPidTexts(sa.text), dsnPidTexts(sb.text));
  dsn.diff.rows = rows;
  dsnRender();
}
/** An HTML page's data-pid texts ({id: text}), parsed inertly (DOMParser: no script runs, nothing loads). */
function dsnPidTexts(html) {
  const out = {};
  let doc;
  try { doc = new DOMParser().parseFromString(String(html || ""), "text/html"); } catch { return out; }
  for (const n of doc.querySelectorAll("[data-pid]")) {
    const id = n.getAttribute("data-pid");
    if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(id) || Object.prototype.hasOwnProperty.call(out, id)) continue;
    out[id] = n.textContent.replace(/\s+/g, " ").trim().slice(0, 500);
  }
  return out;
}
function dsnChanges(d) {
  const box = el("div", "dsn-changes");
  if (!d || !dsn.compare) return box;
  box.append(el("p", "dsn-hint", t("design.changesOf", { a: dsn.compare.a, b: dsn.compare.b })));
  const df = dsn.diff;
  if (!df || (!df.rows && !df.error)) { box.append(el("p", "dsn-hint", t("design.loading"))); return box; }
  if (df.error) { box.append(el("p", "dsn-error", t("design.failed", { error: df.error }))); return box; }
  if (!df.rows.length) { box.append(el("p", "dsn-hint", t(d.source === "archify" ? "design.noLabelChange" : "design.noTextChange"))); return box; }
  const list = el("div", "dsn-diffs");
  for (const r of df.rows.slice(0, 200)) {
    const row = el("div", "dsn-diff");
    row.append(el("div", "dsn-dk", r.key));
    if (r.before !== undefined) row.append(el("div", "dsn-del", `- ${r.before}`));
    if (r.after !== undefined) row.append(el("div", "dsn-add", `+ ${r.after}`));
    list.append(row);
  }
  box.append(list);
  return box;
}
async function dsnRestore(n) {
  const { d } = dsnCurrent();
  if (!d || !n) return;
  const sid = dsn.sid;
  dsn.restoring = true;
  let r;
  try { r = await api(`${designListUrl(sid)}/${encodeURIComponent(d.id)}/restore`, { method: "POST", body: JSON.stringify({ version: n }) }); }
  catch (err) { dsn.restoring = false; if (!loggedOut(err)) notice(() => t("design.restoreFailed", { error: dsnErrorText(err) })); return; }
  if (!dsn || dsn.sid !== sid) return;
  dsn.restoring = false;
  dsnCompareOff(false);
  const m = dsnMemOf(sid);
  m.n = null;
  m.did = d.id;
  notice(() => t("design.restored", { n, v: r.version }), "info");
  await dsnLoad();
}

/** The header's Design pill: the switch on and the session has designs (or its canvas shows); a click opens / closes it. */
function dsnPill() {
  let b = $("design-btn");
  if (b) return b;
  b = el("button", "pill dsn-pill");
  b.id = "design-btn";
  b.type = "button";
  b.hidden = true;
  b.append(icon("panel"), el("span", "dsn-pill-text"));
  b.onclick = () => { if (!current) return; if (dsn && dsn.sid === current) dsnClose(true); else openDesign(current, {}); };
  $("sched-chip").before(b); // (docs/coding-rules.md §3: new header pills before #sched-chip)
  return b;
}
function dsnSyncPill() {
  const b = dsnPill();
  const seen = current ? dsnSeen.get(current) : null, count = seen ? seen.count : 0;
  const open = !!(dsn && dsn.sid === current);
  b.hidden = !current || (!open && (dsnOn !== true || !count));
  b.setAttribute("aria-pressed", String(open));
  b.querySelector(".dsn-pill-text").textContent = count ? t("design.pillCount", { count }) : t("design.pill");
  const label = t(open ? "design.pillClose" : "design.pillOpen");
  if (b.title !== label) { b.title = label; b.setAttribute("aria-label", `${b.querySelector(".dsn-pill-text").textContent}: ${label}`); }
}
/** The open session's state: its design {count, rev}; the open canvas reads its list again when rev grew. */
function dsnState(state) {
  if (!current) return;
  const s = state && state.design && typeof state.design === "object" ? { count: Number(state.design.count) || 0, rev: Number(state.design.rev) || 0 } : { count: 0, rev: 0 };
  dsnSeen.set(current, s);
  if (dsn && dsn.sid === current) {
    if (dsn.rev !== undefined && s.rev !== dsn.rev) dsnLoad();
    dsn.rev = s.rev;
  }
  dsnSyncPill();
}
App.on("state", dsnState, 181);
App.on("sessionOpen", (id) => { if (dsn && dsn.sid !== id) dsnClose(false); dsnSyncPill(); }, 181);
App.on("sessionClose", () => { dsnClose(false); dsnSyncPill(); }, 181);
App.on("sessionForget", (id) => { dsnMem.delete(id); dsnSeen.delete(id); bridgeCall("dssForget", id); }, 61);
App.on("relocalize", () => { dsnSyncPill(); if (dsn) dsnRender(); dsnSetSplit(dsnSplitNow, false); }, 281);
// (the narrow / wide switch changes the size seg's choices and where the panel goes)
mobile.addEventListener("change", () => { if (dsn) dsnRender(); });

/** The switch from a list of switches ({extensions: [{id, on}]}: an event's or GET /api/extensions'). */
function dsnTakeSwitch(on) {
  if (typeof on !== "boolean" || on === dsnOn) return;
  dsnOn = on;
  dsnSyncPill();
  if (dsn && dsn.list) { dsn.list.on = on; dsnRender(); }
  // (the Archify cards already drawn: their Open in Design follows the switch)
  for (const d of $("log").querySelectorAll("details.tool")) { const body = d.querySelector(":scope > .tool-body"); if (d.__item && body) dsnArchifyCard(d, d.__item, body); }
}
function dsnSwitchOf(body) {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e) => e && e.id === "design") : null;
  return x && typeof x.on === "boolean" ? x.on : undefined;
}
function onDesignSwitch(ev) {
  const body = extEventBody(ev);
  if (!body) return;
  dsnSwitchSeq++;
  dsnTakeSwitch(dsnSwitchOf(body));
}
App.onSse("extensions", onDesignSwitch, { stream: "both", order: 161 }); // the "design" switch (Stage 4.0b)
/**
 * A stream (re)opened: the switch as it is now, and the open canvas's list (events may have been missed). The GET is the
 * one the other switches and Settings > Extensions share (extSwitches, Stage 5.3k; before, none while that tab showed).
 */
async function onDesignStreamOpen() {
  if (dsn) dsnLoad();
  const seq = ++dsnSwitchSeq;
  let r;
  try { r = await extSwitches(); } catch { return; }
  if (seq === dsnSwitchSeq) dsnTakeSwitch(dsnSwitchOf(r));
}
App.onSse("open", onDesignStreamOpen, { stream: "both", order: 171 }); // (Stage 4.0b)

// ---- the ways in
App.command("design-open", async (arg, sid) => {
  const name = String(arg || "").trim();
  if (name && !DESIGN_NAME_RE.test(name)) return () => t("design.badName");
  // (Stage 4.2d) /design-open system: the System view (a design named "system" stays in the picker)
  await openDesign(sid, name === "system" ? { system: true, mark: true } : name ? { name, mark: true } : { mark: true });
});
App.on("sessionMenu", (menu, s) => menu.item({ act: "design", icon: "panel", label: "design.menuOpen", hidden: dsnOn !== true && !(dsnSeen.get(s.id) || {}).count, run: (s) => openDesign(s.id, { mark: true }) }), 81);
App.on("launcher", (L) => { if (current && (dsnOn === true || (dsnSeen.get(current) || {}).count)) L.act(t("design.menuOpen"), "panel", () => { leaveSettings(); openDesign(current, { mark: true }); }, { keywords: "design canvas html archify" }); }, 81);
App.on("deleteConfirm", (s, add) => { const n = (dsnSeen.get(s.id) || {}).count; if (n) add(() => ["", t("design.deleteNote", { count: n })]); }, 32);
/** An Archify card's "Open in Design" (after its Preview): its diagram as a design of this session. */
function dsnArchifyCard(n, item, body) {
  if (item.name !== "archify" || !item.archify) return;
  const box = body.querySelector(":scope > .arc-call");
  if (!box) return;
  const name = designArchifyName(item.archify.artifact);
  let b = box.querySelector(":scope > .arc-design");
  if (!name || dsnOn !== true) { if (b) b.remove(); return; }
  if (!b) {
    b = el("button", "btn btn-sm btn-outline arc-design");
    b.type = "button";
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openDesign(current, { archify: b.dataset.name }); };
    const pv = box.querySelector(":scope > .arc-preview");
    if (pv) pv.after(b); else box.append(b);
  }
  b.dataset.name = name;
  b.textContent = t("design.openIn");
}
App.on("toolCard", dsnArchifyCard, 49);
/** The file viewer's "Open in Design" (an HTML preview): the file as a design (an Archify diagram of this session: that diagram). */
function dsnViewerBtn(v, head) {
  if (!head) return;
  let b = $("fv-design");
  const show = !!(v && v.preview && bridgeCall("viewerNow") && dsnOn === true);
  if (!b && !show) return;
  if (!b) {
    b = el("button", "btn btn-outline fv-design");
    b.id = "fv-design";
    b.type = "button";
    b.onclick = () => {
      const st = bridgeCall("viewerNow"), view = st && st.view; // (the viewer is React since Stage 8.3d)
      if (!view) return;
      const name = designArchifyName(view.path);
      const want = name && view.path.includes(`/archify/${st.sid}/`) ? { archify: name } : { path: view.path };
      closeFileViewer();
      openDesign(st.sid, want);
    };
    $("fv-copy").before(b);
  }
  b.hidden = !show;
  b.textContent = t("design.openIn");
}
App.on("fileViewer", dsnViewerBtn, 11);
dsnSetSplit(dsnSplitNow, false);
