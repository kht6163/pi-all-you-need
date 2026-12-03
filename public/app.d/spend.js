"use strict";
// ---- Spend (Stage 3.4h; the ledger 3.4g, the prices 3.4f; docs/spend.md) ---------------------------------------------
// Tokens are the measure; dollars are estimates at list prices (models.dev, "≈$", labelled "estimate"), shown only where
// the cost is known ("—": the model's price is unknown). Here:
// - Settings > Spend (#st-spend): React since Stage 8.2h (web/features/spend). This fragment reloads it when the open
//   session's usage grows or the switch changes (bridgeCall("spendTabReload")), lends it the switch (legacy spendOn) and
//   openExtension, and reads its price list (bridgeCall("spendPrices")) for the dialog's model rows.
// - The Usage dialog (#spend-dialog; GET /api/sessions/<id>/spend): one session's lifetime usage, its subagents' folded
//   in, per model, and its subagents. Opened by the session menu's "Usage", the launcher (the open session) and "/spend".
//   It is an overlay (Esc, Back, the backdrop and Close close it; modal: #app inert, so it sits outside #app as
//   pr-watch's dialog does).
// The "spend" switch (Settings > Extensions): off, both say so with a way there; what was counted still shows.
// The open session's new usage (its state's `usage`) loads the tab and the dialog again, at most once a second.
// The gauge icon is added to the page's sprite here.
// Token limits (Stage 3.4i; src/features/spend.ts): the header's #spend-chip (built before #sched-chip) shows the open
// session's limit while one applies (the state's `spend`: its own, the one of the session it works for, or the daily
// one; "1.2M / 2M", amber from 80 %, red when reached; a click opens the dialog). The dialog sets or removes the session's
// limit (Set; Raise, prefilled half again, once reached; No limit), the tab the daily limit and whether cache reads
// count. "/spend 2m" sets the open session's limit, "/spend off" removes it. A field being typed in is never redrawn
// under the cursor (the loads on focus and on new usage wait). Refused sends show the server's code (err.spend_*).
const { spendCount, fmtEst, fmtBilled, allBilled, spendCost, spendRowLabel, spendSessionView, priceSourceText, parseTokenLimit, limitState, raiseLimit, spendLimitView } = window.PiaynLib;
let spendOn = null; // the "spend" switch as last seen (null: not known yet)
// (Stage 8.2h) Settings > Spend (React) reads the switch and sets it from its answers; its off banner opens Extensions
Object.defineProperty(window.PiaynBridge.legacy, "spendOn", { get: () => spendOn, set: (v) => { spendOn = v; }, enumerable: true });
window.PiaynBridge.legacy.openExtension = (id) => openExtension(id);
let spendSig = ""; // the open session's usage, as last seen (syncSpend)
let spendTimer = 0;
let spDlg = null; // { opener, sid, view, loading, failed, seq, draft, busy, msg } while the Usage dialog shows
let spendLimit = null; // the open session's limit as the chip shows it (spendLimitView of its state's `spend`), or null
let spendLimitSig = ""; // the open session's state `spend`, as last seen

// the icon (Lucide's gauge), into the page's sprite once (the tab button in index.html uses it too)
(() => {
  const sprite = document.querySelector("svg.sprite");
  if (!sprite || document.getElementById("i-gauge")) return;
  const NS = "http://www.w3.org/2000/svg";
  const sym = document.createElementNS(NS, "symbol");
  sym.id = "i-gauge";
  sym.setAttribute("viewBox", "0 0 24 24");
  for (const d of ["m12 14 4-4", "M3.34 19a10 10 0 1 1 17.32 0"]) {
    const n = document.createElementNS(NS, "path");
    n.setAttribute("d", d);
    sym.appendChild(n);
  }
  sprite.appendChild(sym);
})();

const fmtTok = (n) => window.PiaynLib.fmtTokens(n);
/** A token count, compact ("1.2M"), with the full number as its tooltip. */
function spendTokNode(cls, n) {
  const s = el("span", cls, fmtTok(n));
  s.title = t("spend.tokensFull", { tokens: spendCount(n) });
  return s;
}
/** The cost of a row or total: "≈$…", "—" (unknown price) or nothing; `tip`: where the price came from. */
function spendCostNode(row, tip) {
  const c = spendCost(row), s = el("span", "ssp-cost", c.text);
  s.dataset.kind = c.kind;
  if (tip) s.title = tip;
  else if (c.kind === "none") s.title = t("spend.priceNone");
  else if (c.kind === "partial") s.title = t("spend.partial", { tokens: fmtTok(row.unpriced) });
  else if (c.kind === "billed") s.title = t("spend.billedHint");
  if (c.partBilled) s.title = `${s.title ? `${s.title}\n` : ""}${t("spend.billedPart", { cost: fmtBilled(row.billedMicro) })}`; // (Stage 4.7m)
  return s;
}
/** The totals block: tokens first (big), the four kinds, then the estimate with its label and what it leaves out. */
function spendTotalsNodes(tot) {
  const big = el("p", "ssp-big");
  big.append(spendTokNode("ssp-big-n", tot.tokens), el("span", "ssp-big-unit", t("spend.tokens")));
  const split = el("p", "ssp-split", t("spend.split", { input: fmtTok(tot.input), output: fmtTok(tot.output), cacheRead: fmtTok(tot.cacheRead), cacheWrite: fmtTok(tot.cacheWrite) }));
  split.title = t("spend.split", { input: spendCount(tot.input), output: spendCount(tot.output), cacheRead: spendCount(tot.cacheRead), cacheWrite: spendCount(tot.cacheWrite) });
  const out = [big, split];
  if (tot.costMicro) {
    // (Stage 4.7m, D225) all of it billed by the provider (OpenRouter's reported cost): "$… billed"; else the estimate,
    // with the part that was billed
    const billed = allBilled(tot) && !tot.unpriced;
    const est = el("p", "ssp-est");
    est.append(el("span", "ssp-est-n", billed ? fmtBilled(tot.costMicro) : fmtEst(tot.costMicro)), el("span", "ssp-tag", t(billed ? "spend.billed" : "spend.estimate")));
    est.title = t(billed ? "spend.billedHint" : "spend.estimateHint");
    out.push(est);
    if (!billed && tot.billedMicro) out.push(el("p", "ssp-unpriced", t("spend.billedPart", { cost: fmtBilled(tot.billedMicro) })));
    if (tot.unpriced) out.push(el("p", "ssp-unpriced", t("spend.unpriced", { tokens: fmtTok(tot.unpriced) })));
  } else if (tot.tokens) out.push(el("p", "ssp-unpriced", t("spend.noEstimate")));
  return out;
}
/** One row: its name (a session: a link to it), marks, tokens, cost, and a bar (its share of the largest row). */
function spendRowNode(row, by) {
  const li = el("li", "ssp-row");
  li.dataset.key = row.key;
  const head = el("div", "ssp-row-head");
  const lab = spendRowLabel(row, by);
  const name = lab.link ? el("a", "ssp-name", lab.label) : el("span", "ssp-name", lab.label);
  if (lab.link) { name.href = `#${lab.link}`; name.dataset.sspKey = `row-${lab.link}`; }
  name.title = by === "model" || !lab.link ? lab.label : t("spend.openSession", { title: lab.label });
  head.append(name);
  for (const m of lab.marks) { const c = el("span", "ssp-mark", t(m)); c.dataset.mark = m.slice(6); head.append(c); }
  if (lab.folded) head.append(el("span", "ssp-mark", t("spend.folded", { count: lab.folded })));
  const prices = bridgeCall("spendPrices"); // (Settings > Spend's price list, React since Stage 8.2h; null before the tab loaded it)
  const tip = by === "model" && !row.other && prices ? priceSourceText(row.key, prices.of, spendCost(row)) : "";
  head.append(spendTokNode("ssp-tok", row.tokens), spendCostNode(row, tip));
  const bar = el("div", "ssp-bar"), fill = el("span", "ssp-fill");
  fill.dataset.pct = String(row.pct || 0);
  bar.append(fill);
  bar.setAttribute("aria-hidden", "true");
  li.append(head, bar);
  return li;
}
/** The off banner with its way to Settings > Extensions (the "spend" card). */
function spendOffNodes(key, act) {
  const p = el("p", "pv-banner ssp-off", t(key));
  const b = el("button", "btn btn-sm btn-outline", t("spend.openExtensions"));
  b.type = "button";
  b.dataset.sspKey = act;
  b.onclick = () => { closeSpendDialog(false); openExtension("spend"); }; // (Stage 3.7w: the card scrolled into view, its switch focused)
  return [p, b];
}

// ---- token limits (Stage 3.4i) ----
/** A limit field (the dialog's or the tab's) has the focus: what loads on focus or on new usage waits. */
const spendEditing = () => { const a = document.activeElement; return !!a && (a.id === "spd-limit" || a.id === "ssp-daily"); };
/** used / limit as a bar (data-pct bucket) and its words, with what a level means (80 %: warn, reached: over). */
function spendLimitNodes(used, limit, key, levelKeys) {
  const level = limitState(used, limit), out = [];
  const bar = el("div", "ssp-bar ssp-lbar"), fill = el("span", "ssp-fill");
  fill.dataset.pct = String(window.PiaynLib.pctBucket(Math.min(used, limit), limit));
  bar.dataset.level = level;
  bar.setAttribute("aria-hidden", "true");
  bar.append(fill);
  const p = el("p", "ssp-lline", t(key, { used: fmtTok(used), limit: fmtTok(limit) }));
  p.title = t(key, { used: spendCount(used), limit: spendCount(limit) });
  p.dataset.level = level;
  out.push(p, bar);
  if (levelKeys && (level === "warn" || level === "over")) { const w = el("p", "ssp-lwarn", t(level === "over" ? "spend.limit.over" : "spend.limit.warn")); w.dataset.level = level; out.push(w); }
  return out;
}
/** A limit field with its label, its draft kept (`draft`), Enter sets it. */
function spendLimitField(id, labelKey, value, onInput, onEnter, disabled) {
  const lab = el("label", "field-label", t(labelKey));
  lab.htmlFor = id;
  const input = el("input", "input ssp-limit-input");
  input.id = id;
  input.type = "text";
  input.inputMode = "text";
  input.maxLength = 24;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = t("spend.limit.placeholder");
  input.value = value;
  input.disabled = !!disabled;
  input.dataset.sspKey = id;
  input.addEventListener("input", () => onInput(input.value));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); onEnter(); } });
  return [lab, input];
}
function spendButton(key, label, cls, run, disabled) {
  const b = el("button", `btn btn-sm ${cls}`, t(label));
  b.type = "button";
  b.dataset.sspKey = key;
  b.disabled = !!disabled;
  b.onclick = run;
  return b;
}

// the header chip: the open session's limit (the fuller one)
function spendChipNode() {
  let b = $("spend-chip");
  if (b) return b;
  b = el("button", "pill spend-chip");
  b.id = "spend-chip";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.append(icon("gauge"), el("span", "spend-chip-text"));
  b.onclick = () => { if (current) openSpendDialog(current); };
  $("sched-chip").before(b); // (docs/coding-rules.md §3: new header pills before #sched-chip)
  return b;
}
function syncSpendChip() {
  const b = spendChipNode(), v = current && spendOn !== false ? spendLimit : null;
  b.hidden = !v;
  if (!v) return;
  const txt = t("spend.chip", { used: fmtTok(v.used), limit: fmtTok(v.limit) });
  if (b.lastChild.textContent !== txt) b.lastChild.textContent = txt;
  b.dataset.level = v.level;
  b.dataset.scope = v.scope;
  const key = v.scope === "daily" ? "spend.chipDaily" : v.of ? "spend.chipParent" : "spend.chipSession";
  b.title = t(key, { used: spendCount(v.used), limit: spendCount(v.limit) }) + (v.level === "over" ? ` ${t("spend.chipOver")}` : "");
  b.setAttribute("aria-label", b.title);
}

// the dialog's limit: the session's own (Set / Raise / No limit), the session it works for, today's
function spendLimitSection(d) {
  const v = d.view, sec = el("section", "spd-limit");
  sec.append(el("h3", "spd-h", t("spend.limit.title")), el("p", "field-hint", t("spend.limit.lede")));
  const own = v.limit, over = !!own && v.limitUsed >= own;
  if (own) sec.append(...spendLimitNodes(v.limitUsed, own, "spend.limit.used", true));
  else sec.append(el("p", "field-hint ssp-lnone", t("spend.limit.none")));
  const ls = v.limits.session;
  if (ls && ls.of && ls.of !== d.sid) {
    // its limit is raised there (this dialog's field sets this session's own): that session's Usage, in place of this one
    sec.append(...spendLimitNodes(ls.used, ls.limit, "spend.limit.parent", false));
    const go = el("div", "ssp-actions spd-lactions");
    go.append(spendButton("dlg-parent", "spend.limit.openParent", "btn-outline", () => { const { opener } = d; openSpendDialog(ls.of); if (spDlg && spDlg !== d) spDlg.opener = opener; }, false));
    sec.append(go);
  }
  if (v.limits.daily) sec.append(...spendLimitNodes(v.limits.daily.used, v.limits.daily.limit, "spend.limit.daily", false));
  const value = d.draft !== null ? d.draft : over ? fmtTok(raiseLimit(own, v.limitUsed)) : "";
  sec.append(...spendLimitField("spd-limit", "spend.limit.field", value, (x) => { d.draft = x; }, () => void setSessionLimit(d, "set"), d.busy));
  const row = el("div", "ssp-actions spd-lactions");
  row.append(spendButton("dlg-set", over ? "spend.limit.raise" : "spend.limit.set", "btn-primary", () => void setSessionLimit(d, "set"), d.busy));
  if (own) row.append(spendButton("dlg-none", "spend.limit.remove", "btn-outline", () => void setSessionLimit(d, "none"), d.busy));
  sec.append(row);
  const m = el("p", `pv-meta spd-lmsg ${d.msg ? d.msg.kind : ""}`.trim(), d.msg ? d.msg.fn() : "");
  m.setAttribute("role", "status");
  m.hidden = !d.msg;
  sec.append(m);
  return sec;
}
/** Set (the field's number) or remove ("none") the dialog's session's limit. */
async function setSessionLimit(d, how) {
  if (d.busy || spDlg !== d) return;
  const typed = $("spd-limit") ? $("spd-limit").value : d.draft || "";
  const n = how === "none" ? null : parseTokenLimit(typed);
  if (how !== "none" && n === null) { d.msg = { fn: () => t("spend.limit.bad"), kind: "error" }; renderSpendDialog(); $("spd-limit")?.focus(); return; }
  d.busy = true;
  d.msg = null;
  renderSpendDialog();
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(d.sid)}/spend`, { method: "POST", body: JSON.stringify({ limit: n }) });
    if (spDlg !== d) return;
    d.view = spendSessionView(r);
    d.draft = null;
    d.msg = { fn: () => (n === null ? t("spend.limit.removed") : t("spend.limit.saved", { limit: n })), kind: "ok" };
  } catch (err) {
    if (spDlg !== d) return;
    if (loggedOut(err)) { d.busy = false; return; }
    d.msg = { fn: errLine(err, "spend.saveFailed"), kind: "error" };
  }
  d.busy = false;
  renderSpendDialog();
  ($("spd-limit") || $("spd-close")).focus();
}


// the Usage dialog
function buildSpendDialog() {
  const { box, back, panel } = sheetFrame({ id: "spend-dialog", box: "spend-dialog", panel: "spd-panel", title: "spd-title", backdrop: "spend-backdrop" });
  const head = el("div", "bp-head spd-head");
  const title = el("h2", "cf-title bp-title");
  title.id = "spd-title";
  title.append(icon("gauge"), el("span", "spd-title-text"));
  const close = el("button", "icon-btn bp-close");
  close.id = "spd-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, close);
  const body = el("div", "spd-body");
  body.id = "spd-body";
  panel.append(head, body);
  document.body.append(box);
  back.onclick = () => closeSpendDialog(true);
  close.onclick = () => closeSpendDialog(true);
  box.addEventListener("keydown", (e) => {
    if (!spDlg || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSpendDialog(true); return; }
    if (e.key === "Tab") trapTab(e, [...panel.querySelectorAll("button:not([disabled]), a[href], summary, input:not([disabled])")]); // the focus stays in the panel
  });
}
buildSpendDialog();
function labelSpendDialog() {
  document.querySelector("#spd-title .spd-title-text").textContent = t("spend.dialogTitle");
  $("spd-close").setAttribute("aria-label", t("spend.close"));
  $("spd-close").title = t("spend.close");
}
labelSpendDialog();
/** The session's name as the list shows it ("#<id>" when it is not listed). */
function spendSessionName(sid) {
  const s = sessionList.find((x) => x.id === sid);
  return s ? sessionTitle(s.title) : `#${sid}`;
}
function renderSpendDialog() {
  const d = spDlg;
  if (!d) return;
  const body = $("spd-body"), v = d.view;
  const keep = keepFocus(body, "sspKey");
  const kids = [el("p", "spd-session", spendSessionName(d.sid))];
  if (!v) kids.push(el("p", "field-hint", t(d.failed ? "spend.loadFailed" : "spend.loading")));
  else {
    if (spendOn === false || !v.enabled) kids.push(...spendOffNodes("spend.offSession", "dlg-ext"));
    kids.push(...spendTotalsNodes({ ...v.totals, tokens: v.used }));
    if (v.own !== v.used) kids.push(el("p", "field-hint", t("spend.ownAndSub", { own: fmtTok(v.own), sub: fmtTok(v.used - v.own) })));
    kids.push(spendLimitSection(d));
    if (v.models.length) {
      kids.push(el("h3", "spd-h", t("spend.by.model")));
      const list = el("ul", "ssp-rows");
      list.append(...v.models.map((r) => spendRowNode(r, "model")));
      kids.push(list);
    } else kids.push(el("p", "field-hint", t("spend.sessionEmpty")));
    if (v.children.length) {
      kids.push(el("h3", "spd-h", t("spend.subagents")));
      const ul = el("ul", "spd-kids");
      for (const c of v.children) {
        const li = el("li", "spd-kid");
        li.append(el("span", "ssp-name", c.name || `#${c.id}`));
        if (c.deleted) { const m = el("span", "ssp-mark", t("spend.deleted")); m.dataset.mark = "deleted"; li.append(m); }
        li.append(spendTokNode("ssp-tok", c.tokens));
        ul.append(li);
      }
      kids.push(ul);
      if (v.more) kids.push(el("p", "field-hint", t("spend.moreChildren", { count: v.more })));
    }
    kids.push(el("p", "field-hint spd-hint", t("spend.lifetime")));
  }
  const row = el("div", "ssp-actions");
  const b = el("button", "btn btn-sm btn-outline", t("spend.openTab"));
  b.type = "button";
  b.dataset.sspKey = "dlg-tab";
  b.onclick = () => { closeSpendDialog(false); openSettings("spend"); };
  row.append(b);
  kids.push(row);
  body.replaceChildren(...kids);
  keep();
}
async function spdLoad() {
  const d = spDlg;
  if (!d) return;
  const seq = ++d.seq;
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(d.sid)}/spend`);
    if (spDlg !== d || seq !== d.seq) return;
    d.view = spendSessionView(r);
    spendOn = d.view.enabled;
    d.failed = false;
  } catch (err) { if (err.message === "unauthorized" || spDlg !== d || seq !== d.seq) return; d.failed = !d.view; }
  d.loading = false;
  if (!spendEditing()) renderSpendDialog(); // (a limit being typed: drawn after it is set)
}
/** Opens the Usage dialog for session `sid` (the focus goes back to where it was opened from on close). */
function openSpendDialog(sid) {
  if (!sid) return;
  if (spDlg) { if (spDlg.sid === sid) return; closeSpendDialog(false); }
  spDlg = { opener: sheetOpener(), sid, view: null, loading: true, failed: false, seq: 0, draft: null, busy: false, msg: null };
  renderSpendDialog();
  sheetShow($("spend-dialog"), "spend", () => closeSpendDialog(true));
  $("spd-close").focus();
  void spdLoad();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeSpendDialog(refocus) {
  if (!spDlg) return;
  const { opener } = spDlg;
  spDlg = null;
  sheetHide($("spend-dialog"), "spend", () => $("spd-body").replaceChildren());
  if (refocus) focusBack(opener);
}
App.overlay("spend", { close: () => closeSpendDialog(false), closeOn: { login: 75, hashchange: 35, "open:overlay": 25, "open:menu": 25, "open:launcher": 45, "open:settings": 55, settings: 45 } });
/**
 * "/spend" (Stage 3.4h): the open session's Usage dialog. Stage 3.4i: "/spend 2m" sets its token limit, "/spend off"
 * removes it (a failed request throws: cmd.failed with the server's reason); anything else says how.
 */
App.command("spend", async (arg, sid) => {
  const a = String(arg || "").trim();
  if (!a) { openSpendDialog(sid); return; }
  const off = /^(off|none)$/i.test(a), n = off ? null : parseTokenLimit(a);
  if (!off && n === null) return () => t("spend.cmdUsage");
  await api(`/api/sessions/${encodeURIComponent(sid)}/spend`, { method: "POST", body: JSON.stringify({ limit: n }) });
  notice(() => (n === null ? t("spend.limit.removed") : t("spend.limit.saved", { limit: n })), "info");
  if (spDlg && spDlg.sid === sid) void spdLoad();
});
App.on("sessionMenu", (menu, s) => menu.item({ act: "spend", icon: "gauge", label: "spend.menu", hidden: spendOn === false, run: (s) => openSpendDialog(s.id) }), 75); // any session's (its lifetime usage)
App.on("launcher", (L) => { if (current && spendOn !== false) L.act(t("spend.launcher"), "gauge", () => { leaveSettings(); openSpendDialog(current); }, { keywords: "spend usage tokens cost price budget" }); }, 75); // (Settings > Spend: the launcher lists every tab itself)

/**
 * The open session's state: when its usage grew (a response, a compaction), the tab (when it shows) and the dialog (when
 * it shows this session) load again, at most once a second. Stage 3.4i adds the limit chip here.
 */
function syncSpend(state) {
  // the limit chip (Stage 3.4i): the state's `spend` while a limit applies; the dialog of this session follows it
  const sp = current && state && state.spend ? state.spend : null;
  const lsig = sp ? `${current}:${JSON.stringify(sp)}` : "";
  if (lsig !== spendLimitSig) {
    const was = spendLimitSig;
    spendLimitSig = lsig;
    spendLimit = spendLimitView(sp);
    syncSpendChip();
    if (was && spDlg && spDlg.sid === current && !spDlg.busy) void spdLoad();
  }
  const u = current && state && state.usage;
  const sig = u ? `${current}:${u.input | 0}:${u.output | 0}:${u.cacheRead | 0}:${u.cacheWrite | 0}` : "";
  const grew = !!sig && !!spendSig && sig !== spendSig && sig.split(":")[0] === spendSig.split(":")[0];
  spendSig = sig;
  if (!grew || spendTimer) return;
  spendTimer = setTimeout(() => {
    spendTimer = 0;
    bridgeCall("spendTabReload", false, true); // (Settings > Spend, React: when it shows, not over a save or a field being typed in)
    if (spDlg && spDlg.sid === current) void spdLoad();
  }, 1000);
}
App.on("state", syncSpend, 195);
/** Another session opens (or the open one closes): its usage and limit are not known until its state comes. */
function spendForget() { spendSig = ""; spendLimitSig = ""; spendLimit = null; syncSpendChip(); }
function spendOpened(id) { spendForget(); if (spDlg && spDlg.sid !== id) closeSpendDialog(false); }
function spendClosed(id) { spendForget(); if (spDlg && spDlg.sid === id) closeSpendDialog(false); }
function spendRelocalized() { labelSpendDialog(); renderSpendDialog(); syncSpendChip(); }
App.on("sessionOpen", spendOpened, 205);
App.on("sessionClose", spendClosed, 165);
App.on("relocalize", spendRelocalized, 285);
/**
 * The "spend" switch from a list of switches ({extensions: [{id, on}]}: the event's or GET /api/extensions'): the menu
 * entry and the launcher follow; the tab and the dialog, when they show, load again (the price list's status follows the
 * switch). Not from the first value known (null): what shows then loaded itself and set it.
 */
function takeSpendSwitch(body) {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e) => e && e.id === "spend") : null;
  if (!x || typeof x.on !== "boolean" || x.on === spendOn) return;
  const was = spendOn;
  spendOn = x.on;
  syncSpendChip();
  if (was === null) return;
  bridgeCall("spendTabReload", true, false); // (Settings > Spend, when it shows)
  if (spDlg) void spdLoad();
}
let spendSwitchSeq = 0; // (an event, a newer GET or the Extensions tab's list leaves out a GET's late answer)
/**
 * The list Settings > Extensions took (its GET or a save's answer, newer by rev: web/features/extensions store.ts take, through extListTaken; Stage 3.5n):
 * the switch follows it, and a GET of this fragment still in flight is left out.
 */
function spendFromExtList(body) {
  spendSwitchSeq++;
  takeSpendSwitch(body);
}
/** The "spend" switch changed anywhere (`event: extensions` {extensions, rev, boot}, Stage 3.2e). */
function onSpendSwitch(ev) {
  const body = extEventBody(ev);
  if (!body) return;
  spendSwitchSeq++;
  takeSpendSwitch(body);
}
App.onSse("extensions", onSpendSwitch, { stream: "both", order: 115 }); // the "spend" switch (Stage 3.4h)
/**
 * A stream opened (the first one after a load too) or reconnected (EventSource's own `open`): the switch is read once
 * (GET /api/extensions), so after a reload, or an `event: extensions` missed while the stream was down, the menu entry and
 * the launcher follow the switch, not the default. A stream opens only once signed in (no 401 here). The GET is the one
 * the other switches and Settings > Extensions share at that moment (extSwitches, Stage 5.3k); that tab also hands its
 * lists here (spendFromExtList, Stage 3.5n).
 */
async function loadSpendSwitch() {
  const seq = ++spendSwitchSeq;
  let r;
  try { r = await extSwitches(); } catch { return; }
  if (seq === spendSwitchSeq) takeSpendSwitch(r);
}
App.onSse("open", loadSpendSwitch, { stream: "both", order: 125 }); // the "spend" switch as it is now (Stage 3.4h)
