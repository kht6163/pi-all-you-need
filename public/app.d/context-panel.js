// ---- context panel (Stage 3.9i, D171): a click on the top-bar meter opens what fills the open session's context, instead
// of the compaction dialog: the total against the model's window with the two compaction thresholds, a bar of what each
// kind takes (system prompt, tool definitions, the summary, messages, tool outputs, images; each opens to its parts),
// the biggest tool outputs (a click shows that card in the log, loading earlier history when needed), the session's
// token totals and the actions that were behind the meter and the session menu (compact, new context, instructions).
// GET /api/sessions/:id/context (src/features/context-usage.ts) is read when it opens and again after the context
// changes while it is open (a debounce: never on every state tick). A popover under the top bar; under 900 px (where the
// header wraps) a bottom sheet over a scrim. Non-modal: a click outside, Esc, Back, another overlay or session close it.
// The bars are SVG (width attributes: no style, CSP).
const { ctxView, ctxUsage } = window.PiaynLib;
let cxp = null; // { sid, data, error, loading, seq, open: Set of the opened rows' kinds, ctx: the context it was read at, timer }
let cxpJumpSeq = 0; // the newest jump to a card (an older one still loading history stops)
const CXP_REFRESH_MS = 1200, CXP_JUMP_PAGES = 25;
const SVG_NS = "http://www.w3.org/2000/svg";

function cxpSvg(tag, attrs) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
  return n;
}
/** A bar of `parts` ([{frac, cls}], fractions of the whole) and `marks` ([{at, kind}]) as an SVG of 1000 units. */
function cxpBar(cls, parts, marks) {
  const svg = cxpSvg("svg", { class: cls, viewBox: "0 0 1000 10", preserveAspectRatio: "none", "aria-hidden": "true" });
  let x = 0;
  for (const p of parts) {
    const w = Math.max(0, Math.min(1000 - x, p.frac * 1000));
    if (w <= 0) continue;
    svg.append(cxpSvg("rect", { x: x.toFixed(2), y: 0, width: w.toFixed(2), height: 10, class: p.cls }));
    x += w;
  }
  for (const m of marks || []) svg.append(cxpSvg("rect", { x: (Math.min(1, m.at) * 1000 - 3).toFixed(2), y: 0, width: 6, height: 10, class: `cxp-mark cxp-mark-${m.kind}` }));
  return svg;
}
/** The panel's element (made once, in #app: a modal's inert covers it). */
function cxpEl() {
  let w = $("cxp");
  if (w) return w;
  w = el("div", "cxp-wrap");
  w.id = "cxp";
  w.hidden = true;
  const scrim = el("div", "cxp-scrim");
  scrim.onclick = () => cxpClose(true);
  const box = el("section", "cxp");
  box.id = "cxp-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-labelledby", "cxp-title");
  box.tabIndex = -1;
  w.append(scrim, box);
  $("app").append(w);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); cxpClose(true); }
  });
  box.addEventListener("click", cxpClick);
  return w;
}
/** Opens the panel for session `sid` (a second click on the meter closes it). */
function openCtxPanel(sid) {
  if (!sid) return;
  if (cxp) { const same = cxp.sid === sid; cxpClose(true); if (same) return; }
  App.closeOverlays("open:overlay");
  cxp = { sid, data: null, error: "", loading: true, seq: 0, open: new Set(), ctx: undefined, timer: 0 };
  const w = cxpEl();
  w.hidden = false;
  $("meter").setAttribute("aria-expanded", "true");
  backStack.open("cxp", () => cxpClose(false));
  addEventListener("pointerdown", cxpOutside, true);
  cxpRender();
  $("cxp-box").focus({ preventScroll: true });
  cxpLoad();
}
function cxpClose(refocus) {
  if (!cxp) return;
  clearTimeout(cxp.timer);
  cxp = null;
  $("cxp").hidden = true;
  $("meter").setAttribute("aria-expanded", "false");
  backStack.close("cxp");
  removeEventListener("pointerdown", cxpOutside, true);
  if (refocus && !$("meter").hidden) $("meter").focus({ preventScroll: true });
}
App.overlay("cxp", { close: () => cxpClose(false), closeOn: { login: 81, hashchange: 41, settings: 51, "open:menu": 21, "open:overlay": 41, "open:ctx-dialog": 41, "open:launcher": 41, "open:picker": 41, "open:settings": 61 } });
function cxpOutside(e) {
  const box = $("cxp-box");
  // (the scrim's own click closes it on a phone; on a desktop the scrim is not shown)
  if (box && !box.contains(e.target) && !$("meter").contains(e.target) && !e.target.closest(".cxp-scrim")) cxpClose(false);
}
/** Reads the breakdown (the newest read wins; one for a closed or other session is dropped). */
async function cxpLoad() {
  if (!cxp) return;
  const sid = cxp.sid, seq = ++cxp.seq;
  cxp.loading = true;
  let r, error = "";
  try { r = await api(`/api/sessions/${sid}/context`); } catch (err) { error = requestErrorText(err.code, err.message, err.params); }
  if (!cxp || cxp.sid !== sid || cxp.seq !== seq) return;
  cxp.loading = false;
  if (error) cxp.error = error;
  else { cxp.data = r; cxp.error = ""; cxp.ctx = Number(r && r.context) || 0; }
  cxpRender();
}
/** The open session's state changed: the totals follow at once, the breakdown after the context has settled. */
function cxpState(state) {
  if (!cxp || cxp.sid !== current) return;
  const ctx = Number(state && state.usage && state.usage.context) || 0;
  cxpRenderUsage(state && state.usage);
  if (cxp.ctx === undefined || ctx === cxp.ctx) return;
  clearTimeout(cxp.timer);
  // (while an answer runs the context grows every step: read again once it settles)
  cxp.timer = setTimeout(() => { if (cxp && !(lastState && lastState.busy)) cxpLoad(); }, CXP_REFRESH_MS);
}
App.on("state", cxpState, 191);
App.on("sessionOpen", () => cxpClose(false), 191);
App.on("sessionClose", () => cxpClose(false), 186);
App.on("relocalize", () => { if (cxp) cxpRender(); }, 291);

function cxpRender() {
  const box = $("cxp-box");
  if (!cxp || !box) return;
  const v = cxp.data ? ctxView(cxp.data) : null;
  const head = el("header", "cxp-head");
  const title = el("h2", "cxp-title", t("cxp.title"));
  title.id = "cxp-title";
  const close = el("button", "icon-btn cxp-close");
  close.type = "button";
  close.dataset.act = "close";
  close.setAttribute("aria-label", t("cxp.close"));
  close.title = t("cxp.close");
  close.append(icon("x"));
  head.append(title, el("span", "cxp-model", v ? [v.model, v.windowShort].filter(Boolean).join(" · ") : ""), close);
  const body = el("div", "cxp-body");
  if (!v) delete box.dataset.level;
  if (!v) body.append(el("p", cxp.error ? "cxp-msg cxp-error" : "cxp-msg", cxp.error ? t("cxp.failed", { error: cxp.error }) : t("cxp.loading")));
  else {
    if (v.level) box.dataset.level = v.level; else delete box.dataset.level;
    const top = el("div", "cxp-top");
    const big = el("div", "cxp-big");
    big.append(el("b", "", v.total), el("span", "cxp-of", v.window ? t("cxp.ofWindow", { window: v.window }) : t("cxp.tokens")), el("span", "cxp-pct", v.pctText));
    top.append(big, cxpBar("cxp-bar", v.rows.map((r) => ({ frac: r.frac, cls: `cxp-c-${r.kind}` })), v.marks));
    if (v.marks.length) {
      const lg = el("div", "cxp-legend");
      for (const m of v.marks) { const s = el("span", ""); s.append(el("i", `cxp-lg cxp-lg-${m.kind}`), m.text); lg.append(s); }
      top.append(lg);
    }
    top.append(el("p", "cxp-est", v.estimate));
    body.append(top);
    if (v.warn) { const w = el("div", "cxp-warn"); w.setAttribute("role", "status"); w.append(icon("triangle-alert"), el("span", "", v.warn)); body.append(w); }
    if (v.rows.length) {
      const sec = el("section", "cxp-sec");
      sec.append(el("h3", "", t("cxp.what")));
      const rows = el("div", "cxp-rows");
      for (const r of v.rows) {
        const has = r.sub.length > 0, open = has && cxp.open.has(r.kind);
        // (a kind without parts is a plain line, not a button)
        const b = el(has ? "button" : "div", has ? "cxp-row" : "cxp-row cxp-flat");
        if (has) { b.type = "button"; b.dataset.kind = r.kind; b.setAttribute("aria-expanded", String(open)); }
        const name = el("span", "cxp-name", r.label);
        if (r.note) name.append(el("small", "", r.note));
        b.append(icon("chevron", "cxp-chev"), el("span", `cxp-sw cxp-c-${r.kind}`), name, el("span", "cxp-tok", r.tokens), el("span", "cxp-share", r.share));
        rows.append(b);
        if (open) {
          const sub = el("div", "cxp-sub");
          for (const s of r.sub) { const line = el("div", "cxp-subrow"); line.append(el("span", "cxp-name", s.label), el("span", "cxp-tok", s.tokens)); sub.append(line); }
          rows.append(sub);
        }
      }
      sec.append(rows);
      body.append(sec);
    }
    if (v.largest.length) {
      const sec = el("section", "cxp-sec cxp-largest");
      const h = el("h3", "", t("cxp.largest"));
      h.append(el("small", "", t("cxp.largestHint")));
      sec.append(h);
      const rows = el("div", "cxp-rows");
      for (const x of v.largest) {
        const b = el(x.entryId !== null ? "button" : "div", "cxp-row cxp-item");
        if (x.entryId !== null) { b.type = "button"; b.dataset.eid = String(x.entryId); b.dataset.call = x.callId; }
        const what = x.label ? `${x.name} ${x.label}` : x.name;
        b.title = what;
        b.append(icon(x.name === "bash" ? "terminal" : x.name === "read" || x.name === "write" || x.name === "edit" ? "file" : "wrench"), el("span", "cxp-name", what), cxpBar("cxp-mini", [{ frac: x.frac, cls: "cxp-c-results" }]), el("span", "cxp-tok", x.tokens), icon("arrow-down", "cxp-go"));
        rows.append(b);
      }
      sec.append(rows);
      body.append(sec);
    }
  }
  const usage = el("section", "cxp-sec cxp-usage");
  usage.id = "cxp-usage";
  body.append(usage);
  const foot = el("footer", "cxp-foot");
  const btn = (act, ic, key, cls) => { const b = el("button", `btn btn-sm ${cls}`); b.type = "button"; b.dataset.act = act; b.append(icon(ic), el("span", "", t(key))); return b; };
  foot.append(btn("compact", "shrink", "cxp.compact", "btn-outline"), btn("reset", "rotate-ccw", "cxp.reset", "btn-outline"), el("span", "cxp-grow"), btn("instructions", "pencil", "cxp.instructions", "btn-ghost"));
  // (focus stays where it was when only the content changes: the same control by its data-act / data-kind / data-eid)
  // (and the scroll place: a row opened low in the list stays in view)
  const a = document.activeElement, keep = a && box.contains(a) && a !== box ? (a.dataset.act ? `[data-act="${a.dataset.act}"]` : a.dataset.kind ? `[data-kind="${a.dataset.kind}"]` : a.dataset.call ? `[data-call="${CSS.escape(a.dataset.call)}"]` : "") : "";
  const old = box.querySelector(":scope > .cxp-body"), top = old ? old.scrollTop : 0;
  box.replaceChildren(head, body, foot);
  body.scrollTop = top;
  cxpRenderUsage(lastState && lastState.usage);
  if (keep) { const n = box.querySelector(keep); if (n) n.focus({ preventScroll: true }); }
}
/** The totals section (from the state, so they follow every tick); hidden without any. */
function cxpRenderUsage(u) {
  const sec = $("cxp-usage");
  if (!sec) return;
  const pairs = ctxUsage(u);
  sec.hidden = !pairs.length;
  const sig = JSON.stringify(pairs) + I18N.locale();
  if (sec.__sig === sig) return;
  sec.__sig = sig;
  const grid = el("div", "cxp-grid");
  for (const [k, v] of pairs) { const d = el("div", ""); d.append(el("span", "", k), el("b", "", v)); grid.append(d); }
  sec.replaceChildren(el("h3", "", t("cxp.usage")), grid, el("p", "cxp-hint", t("cxp.costHint")));
}
function cxpClick(e) {
  const b = e.target.closest && e.target.closest("button");
  if (!b || !cxp) return;
  const sid = cxp.sid;
  if (b.dataset.kind) {
    if (cxp.open.has(b.dataset.kind)) cxp.open.delete(b.dataset.kind); else cxp.open.add(b.dataset.kind);
    cxpRender();
    return;
  }
  if (b.dataset.eid) { const eid = Number(b.dataset.eid), call = b.dataset.call; cxpClose(false); cxpJump(sid, eid, call); return; }
  const act = b.dataset.act;
  if (act === "close") cxpClose(true);
  else if (act === "compact") { cxpClose(false); compactDialog(sid); }
  else if (act === "reset") { cxpClose(false); resetDialog(sid); }
  else if (act === "instructions") { cxpClose(false); editInstructions(sid); }
}
$("meter").onclick = () => { if (current) openCtxPanel(current); };

/** The log card of tool call `call` (made by entry `eid`), or undefined while it is not in the log (as findNode). */
function cxpNode(eid, call) {
  for (const g of $("log").querySelectorAll(".tool-group")) if (g.__item && groupHides(g.__item, groupWhole.has(groupChoiceKey(g)), eid)) showGroupWhole(g, false);
  const cands = [...$("log").querySelectorAll(`[data-eid="${eid}"]`)].filter((n) => n.dataset.itype === "tool");
  return cands.find((n) => n.__item && n.__item.id === call) || cands[0];
}
/** Shows a tool output's card: earlier history loaded until it is in the log, its group opened, scrolled to, marked. */
async function cxpJump(sid, eid, call) {
  const seq = ++cxpJumpSeq;
  let node = cxpNode(eid, call);
  for (let k = 0; !node && k < CXP_JUMP_PAGES; k++) {
    const oldest = oldestEntryId([...earlier.items, ...(lastState ? lastState.items : [])]);
    const more = earlier.items.length ? earlier.hasMore : !!(lastState && lastState.earlier);
    if (oldest === undefined || oldest <= eid || !more) break;
    if (earlier.loading) await new Promise((r) => setTimeout(r, 120));
    else await loadEarlier();
    if (current !== sid || seq !== cxpJumpSeq) return; // (another session or a newer jump meanwhile)
    if (!earlier.loading && oldestEntryId([...earlier.items, ...(lastState ? lastState.items : [])]) === oldest) break; // (the load failed)
    node = cxpNode(eid, call);
  }
  if (current !== sid || seq !== cxpJumpSeq) return;
  if (!node) { notice(() => t("cxp.notShown"), "info"); return; }
  for (let p = node.parentElement; p && p !== $("log"); p = p.parentElement) {
    if (p.classList.contains("tool-group") && !p.classList.contains("open")) { groupChoice.set(groupChoiceKey(p), true); showGroup(p, true); }
  }
  if (node.tagName === "DETAILS" && !node.open) { node.open = true; node.dataset.user = "1"; } // (its card opened, as find does)
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  landLog(() => node.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" })); // (on the items' real heights)
  for (const n of $("log").querySelectorAll("[data-cxp-hit]")) delete n.dataset.cxpHit;
  node.dataset.cxpHit = "1";
  setTimeout(() => { delete node.dataset.cxpHit; }, 2400);
  const sm = node.querySelector(":scope > summary");
  (sm || node).focus({ preventScroll: true });
}
