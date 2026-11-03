"use strict";
// ---- Spend (Stage 3.4h; the ledger 3.4g, the prices 3.4f; docs/spend.md) ---------------------------------------------
// Tokens are the measure; dollars are estimates at list prices (models.dev, "≈$", labelled "estimate"), shown only where
// the cost is known ("—": the model's price is unknown). Here:
// - Settings > Spend (#st-spend; GET /api/spend, GET /api/prices): the range (Today / 7 days / 30 days / All), the totals
//   (tokens first, then the estimate and the tokens it leaves out), a column per day (7 and 30 days), the rows by Model /
//   Session / Project (a session row links to the session), and the price list: its switch (POST /api/prices), its age or
//   last failure, Refresh (POST /api/prices/refresh; only while it can fetch) and the models without a price (folded).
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
const { SPEND_RANGES, SPEND_GROUPS, spendCount, fmtEst, fmtBilled, allBilled, spendCost, spendRowLabel, spendView, spendSessionView, priceStatusView, priceErrorText, priceList, priceSourceText, parseTokenLimit, limitState, raiseLimit, spendLimitView } = window.PiaynLib;
let spendOn = null; // the "spend" switch as last seen (null: not known yet)
let spendSig = ""; // the open session's usage, as last seen (syncSpend)
let spendTimer = 0;
const ssp = { days: 1, by: "model", view: null, prices: null, status: null, loading: false, failed: false, seq: 0, pseq: 0, busy: false, msg: null, unmatched: false };
let spDlg = null; // { opener, sid, view, loading, failed, seq, draft, busy, msg } while the Usage dialog shows
let spendLimit = null; // the open session's limit as the chip shows it (spendLimitView of its state's `spend`), or null
let spendLimitSig = ""; // the open session's state `spend`, as last seen
let sspDailyDraft = null; // the daily limit as typed and not set yet (kept when the tab is drawn again)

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

const spendTabShown = () => page === "settings" && settingsTab === "spend";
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
  const tip = by === "model" && !row.other && ssp.prices ? priceSourceText(row.key, ssp.prices.of, spendCost(row)) : "";
  head.append(spendTokNode("ssp-tok", row.tokens), spendCostNode(row, tip));
  const bar = el("div", "ssp-bar"), fill = el("span", "ssp-fill");
  fill.dataset.pct = String(row.pct || 0);
  bar.append(fill);
  bar.setAttribute("aria-hidden", "true");
  li.append(head, bar);
  return li;
}
/** A row of role="radio" buttons (`opts`: [value, i18n key]); pick(value) on a choice. */
function spendSeg(label, opts, chosen, key, pick) {
  const seg = el("div", "seg st-seg ssp-seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", t(label));
  for (const [v, k] of opts) {
    const b = el("button", "seg-btn");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.sspKey = `${key}-${v}`;
    b.dataset.v = String(v);
    b.append(el("span", "", t(k)));
    setRadio(b, v === chosen);
    b.disabled = ssp.busy && (key === "price" || key === "cache");
    seg.append(b);
  }
  radioGroup(seg, (b) => pick(b.dataset.v));
  return seg;
}
const RANGE_KEYS = { 1: "spend.range.today", 7: "spend.range.week", 30: "spend.range.month", 0: "spend.range.all" };
const GROUP_KEYS = { model: "spend.by.model", session: "spend.by.session", project: "spend.by.project" };
/** A local date "YYYY-MM-DD" as the language writes it (short). */
function spendDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
  if (!m) return ymd || "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return window.PiaynI18n ? window.PiaynI18n.dateTime(d, { month: "short", day: "numeric" }) : ymd;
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
function setSpendMsg(fn, kind) {
  ssp.msg = fn ? { fn, kind } : null;
  const m = $("ssp-msg");
  m.hidden = !fn;
  m.textContent = fn ? fn() : "";
  m.className = `pv-meta ${kind || ""}`.trim();
}
function renderSpendTab() {
  const body = $("ssp-body"), v = ssp.view;
  const had = body.contains(document.activeElement) ? document.activeElement.dataset.sspKey || "" : "";
  const kids = [];
  if (!v) kids.push(el("p", "field-hint", t(ssp.failed ? "spend.loadFailed" : "spend.loading")));
  else {
    if (spendOn === false || !v.enabled) kids.push(...spendOffNodes("spend.off", "ext"));
    kids.push(spendSeg("spend.range", SPEND_RANGES.map((d) => [String(d), RANGE_KEYS[d]]), String(ssp.days), "days", (d) => pickSpend({ days: Number(d) })));
    // the totals
    const card = el("section", "card st-card ssp-totals");
    const range = v.days === 1 ? t("spend.today", { date: spendDate(v.to) }) : v.days ? t("spend.dates", { from: spendDate(v.from), to: spendDate(v.to) }) : t("spend.allSince", { date: spendDate(v.from) });
    card.append(el("h3", "card-title", range), ...spendTotalsNodes(v.totals));
    if (v.before) card.append(el("p", "field-hint ssp-before", t("spend.before", { date: v.before.since ? fullTime(v.before.since) : "", tokens: fmtTok(v.before.tokens) })));
    if (!v.loaded) card.append(el("p", "field-hint", t("spend.counting")));
    // a column per day (7 and 30 days): its tokens and estimate on hover and to screen readers
    if ((v.days === 7 || v.days === 30) && v.series.length > 1) {
      const days = el("ol", "ssp-days");
      days.setAttribute("aria-label", t("spend.perDay"));
      for (const d of v.series) {
        const li = el("li", "ssp-day"), col = el("span", "ssp-col");
        col.dataset.pct = String(d.pct || 0);
        const est = allBilled(d) ? fmtBilled(d.costMicro) : fmtEst(d.costMicro);
        li.title = t(est ? "spend.dayCost" : "spend.day", { date: spendDate(d.date), tokens: fmtTok(d.tokens), cost: est });
        li.setAttribute("aria-label", li.title);
        li.append(col);
        days.append(li);
      }
      card.append(days);
    }
    kids.push(card, spendLimitsCard(v));
    // the rows
    kids.push(spendSeg("spend.by", SPEND_GROUPS.map((g) => [g, GROUP_KEYS[g]]), ssp.by, "by", (g) => pickSpend({ by: g })));
    const list = el("ul", "ssp-rows");
    list.setAttribute("aria-label", t(GROUP_KEYS[v.by]));
    if (v.rows.length) list.append(...v.rows.map((r) => spendRowNode(r, v.by)));
    else list.append(el("li", "field-hint ssp-empty", t("spend.empty")));
    kids.push(list);
    kids.push(spendPricesCard());
  }
  body.replaceChildren(...kids);
  setSpendMsg(ssp.msg && ssp.msg.fn, ssp.msg && ssp.msg.kind);
  if (had) { const n = body.querySelector(`[data-ssp-key="${CSS.escape(had)}"]`); if (n) n.focus(); }
}
/** The price list: its switch, its age or last failure, Refresh, how many models it priced, the ones without a price. */
function spendPricesCard() {
  const card = el("section", "card st-card ssp-prices");
  const h = el("h3", "card-title", t("spend.prices.title"));
  h.id = "ssp-prices-h";
  card.setAttribute("aria-labelledby", h.id);
  card.append(h, el("p", "field-hint", t("spend.prices.lede")));
  const st = ssp.status || (ssp.prices && ssp.prices.status) || (ssp.view && ssp.view.prices);
  const sv = priceStatusView(st, (ms) => relTime(ms));
  if (st) card.append(spendSeg("spend.prices.title", [["off", "spend.prices.switchOff"], ["on", "spend.prices.switchOn"]], sv.on ? "on" : "off", "price", (x) => setPricesOn(x === "on")));
  for (const l of sv.lines) card.append(el("p", "field-hint ssp-pline", t(l.key, l.params)));
  const row = el("div", "ssp-actions");
  const b = el("button", "btn btn-sm btn-outline", t("spend.prices.refresh"));
  b.type = "button";
  b.dataset.sspKey = "refresh";
  b.disabled = ssp.busy || !sv.canRefresh;
  b.onclick = () => { void refreshPrices(); };
  row.append(b);
  card.append(row);
  const pl = ssp.prices;
  if (pl && pl.counts.cliproxy) card.append(el("p", "field-hint ssp-matched", t("spend.prices.matched", { priced: pl.counts.cliproxyPriced, total: pl.counts.cliproxy })));
  if (pl && pl.unmatched.length) {
    const det = el("details", "ssp-unmatched");
    det.open = ssp.unmatched;
    det.addEventListener("toggle", () => { ssp.unmatched = det.open; });
    const sum = el("summary", "", t("spend.prices.unmatched", { count: pl.unmatched.length }));
    sum.dataset.sspKey = "unmatched";
    const ul = el("ul", "ssp-ids");
    for (const id of pl.unmatched.slice(0, 300)) ul.append(el("li", "", id));
    det.append(sum, ul);
    card.append(det);
  }
  return card;
}
/** Another range or grouping: shown chosen at once, its numbers when they come. */
function pickSpend(change) {
  if (change.days !== undefined && SPEND_RANGES.includes(change.days)) ssp.days = change.days;
  if (change.by !== undefined && SPEND_GROUPS.includes(change.by)) ssp.by = change.by;
  if (ssp.view) ssp.view = { ...ssp.view, days: ssp.days, by: ssp.by };
  renderSpendTab();
  void loadSpend();
}
/** The tab's numbers (and the price list, `prices`: on the tab's first load and after a refresh). */
async function loadSpend(prices = true) {
  const seq = ++ssp.seq;
  ssp.loading = true;
  if (!ssp.view) renderSpendTab();
  const pseq = prices ? ++ssp.pseq : 0;
  try {
    const [s, p] = await Promise.all([
      api(`/api/spend?days=${ssp.days}&by=${encodeURIComponent(ssp.by)}`),
      prices ? api("/api/prices").catch((e) => { if (e.message === "unauthorized") throw e; return null; }) : null,
    ]);
    if (p && pseq === ssp.pseq) { ssp.prices = priceList(p); ssp.status = ssp.prices.status; }
    if (seq !== ssp.seq) return;
    ssp.view = spendView(s);
    // (the answer's own view: a later pick shows its choice until its answer comes)
    ssp.days = ssp.view.days;
    ssp.by = ssp.view.by;
    spendOn = ssp.view.enabled;
    if (!p && ssp.view.prices) ssp.status = ssp.view.prices;
    ssp.failed = false;
  } catch (err) { if (err.message === "unauthorized" || seq !== ssp.seq) return; ssp.failed = !ssp.view; }
  ssp.loading = false;
  if (spendTabShown()) renderSpendTab();
}
App.settingsPane("spend", { load: () => { if (!spendEditing()) return loadSpend(true); } }); // (focus too: not while a limit is typed)
async function setPricesOn(on) {
  if (ssp.busy) return;
  ssp.busy = true;
  setSpendMsg(null);
  renderSpendTab();
  try {
    const r = await api("/api/prices", { method: "POST", body: JSON.stringify({ on }) });
    if (r && r.status) ssp.status = r.status;
    setSpendMsg(() => t(on ? "spend.prices.savedOn" : "spend.prices.savedOff"), "ok");
  } catch (err) {
    if (err.message === "unauthorized" && !err.code) return void (ssp.busy = false);
    setSpendMsg(() => (err.code ? requestErrorText(err.code, err.message, err.params) : t("spend.saveFailed")), "error");
  }
  ssp.busy = false;
  if (spendTabShown()) renderSpendTab();
  const b = $("ssp-body").querySelector('[data-ssp-key^="price-"][aria-checked="true"]');
  if (b && spendTabShown()) b.focus();
}
async function refreshPrices() {
  if (ssp.busy) return;
  ssp.busy = true;
  ssp.status = { ...(ssp.status || {}), refreshing: true };
  setSpendMsg(null);
  renderSpendTab();
  let ok = false;
  try {
    const r = await api("/api/prices/refresh", { method: "POST" });
    if (r && r.status) ssp.status = r.status;
    ok = true;
    setSpendMsg(() => t("spend.prices.refreshed", { count: (ssp.status && ssp.status.count) || 0 }), "ok");
  } catch (err) {
    if (err.message === "unauthorized" && !err.code) return void (ssp.busy = false);
    const code = err.code;
    setSpendMsg(() => (code && code.startsWith("prices_") ? requestErrorText(code, err.message, err.params) : t("spend.prices.refreshFailed", { reason: priceErrorText(code || "unreachable") })), "error");
  }
  ssp.busy = false;
  if (ssp.status) ssp.status = { ...ssp.status, refreshing: false };
  // the new list (its matches) and the status as the server has it now
  if (spendTabShown()) { renderSpendTab(); $("ssp-body").querySelector('[data-ssp-key="refresh"]')?.focus(); }
  void loadSpend(true);
  return ok;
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
    if (err.message === "unauthorized" && !err.code) { d.busy = false; return; }
    d.msg = { fn: () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("spend.saveFailed")), kind: "error" };
  }
  d.busy = false;
  renderSpendDialog();
  ($("spd-limit") || $("spd-close")).focus();
}

// the tab's limits card: the daily limit and whether cache reads count
function spendLimitsCard(v) {
  const card = el("section", "card st-card ssp-limits");
  const h = el("h3", "card-title", t("spend.daily.title"));
  h.id = "ssp-limits-h";
  card.setAttribute("aria-labelledby", h.id);
  card.append(h, el("p", "field-hint", t("spend.daily.lede")));
  const daily = v.limits.daily;
  if (daily) card.append(...spendLimitNodes(v.limits.todayUsed, daily, "spend.daily.used", true));
  else card.append(el("p", "field-hint ssp-lnone", t("spend.daily.none")));
  const over = !!daily && v.limits.todayUsed >= daily;
  const value = sspDailyDraft !== null ? sspDailyDraft : over ? fmtTok(raiseLimit(daily, v.limits.todayUsed)) : "";
  card.append(...spendLimitField("ssp-daily", "spend.daily.field", value, (x) => { sspDailyDraft = x; }, () => void setDailyLimit("set"), ssp.busy));
  const row = el("div", "ssp-actions");
  row.append(spendButton("daily-set", over ? "spend.limit.raise" : "spend.limit.set", "btn-primary", () => void setDailyLimit("set"), ssp.busy));
  if (daily) row.append(spendButton("daily-none", "spend.limit.remove", "btn-outline", () => void setDailyLimit("none"), ssp.busy));
  card.append(row);
  card.append(el("p", "field-label ssp-cache-label", t("spend.cacheReads")));
  card.append(spendSeg("spend.cacheReads", [["count", "spend.cacheReads.count"], ["exclude", "spend.cacheReads.exclude"]], v.settings.cacheReads, "cache", (x) => void postSpendSettings({ cacheReads: x }, () => t("spend.cacheReads.saved"), "cache-" + x)));
  card.append(el("p", "field-hint", t("spend.cacheReads.hint")));
  return card;
}
function setDailyLimit(how) {
  const typed = $("ssp-daily") ? $("ssp-daily").value : sspDailyDraft || "";
  const n = how === "none" ? null : parseTokenLimit(typed);
  if (how !== "none" && n === null) { setSpendMsg(() => t("spend.limit.bad"), "error"); $("ssp-daily")?.focus(); return; }
  return postSpendSettings({ daily: n }, () => (n === null ? t("spend.daily.removed") : t("spend.daily.saved", { limit: n })), "ssp-daily", true);
}
/** POST /api/spend/settings: the answer is the tab's numbers (the chosen range and grouping); `focus`: what has it after. */
async function postSpendSettings(body, okText, focus, clearDraft) {
  if (ssp.busy) return;
  ssp.busy = true;
  setSpendMsg(null);
  renderSpendTab();
  try {
    const r = await api(`/api/spend/settings?days=${ssp.days}&by=${encodeURIComponent(ssp.by)}`, { method: "POST", body: JSON.stringify(body) });
    ssp.seq++; // (a load running meanwhile is older than this answer)
    ssp.view = spendView(r);
    spendOn = ssp.view.enabled;
    if (clearDraft) sspDailyDraft = null;
    setSpendMsg(okText, "ok");
  } catch (err) {
    if (err.message === "unauthorized" && !err.code) return void (ssp.busy = false);
    setSpendMsg(() => (err.code ? requestErrorText(err.code, err.message, err.params) : t("spend.saveFailed")), "error");
  }
  ssp.busy = false;
  if (spendTabShown()) { renderSpendTab(); $("ssp-body").querySelector(`[data-ssp-key="${CSS.escape(focus)}"]`)?.focus(); }
}

// the Usage dialog
function buildSpendDialog() {
  const box = el("div", "confirm spend-dialog");
  box.id = "spend-dialog";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  back.id = "spend-backdrop";
  const panel = el("div", "cf-panel spd-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "spd-title");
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
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closeSpendDialog(true);
  close.onclick = () => closeSpendDialog(true);
  box.addEventListener("keydown", (e) => {
    if (!spDlg || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSpendDialog(true); return; }
    if (e.key === "Tab") { // the focus stays in the panel
      const stops = [...panel.querySelectorAll("button:not([disabled]), a[href], summary, input:not([disabled])")];
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
    }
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
  const had = body.contains(document.activeElement) ? document.activeElement.dataset.sspKey || "" : "";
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
  if (had) body.querySelector(`[data-ssp-key="${CSS.escape(had)}"]`)?.focus();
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
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  spDlg = { opener: a && a !== document.body ? a : null, sid, view: null, loading: true, failed: false, seq: 0, draft: null, busy: false, msg: null };
  renderSpendDialog();
  $("spend-dialog").hidden = false;
  backStack.open("spend", () => closeSpendDialog(true));
  $("app").inert = true;
  $("spd-close").focus();
  void spdLoad();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeSpendDialog(refocus) {
  if (!spDlg) return;
  const { opener } = spDlg;
  spDlg = null;
  backStack.close("spend");
  $("spend-dialog").hidden = true;
  $("spd-body").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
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
    if (spendTabShown() && !ssp.busy && !spendEditing()) void loadSpend(false);
    if (spDlg && spDlg.sid === current) void spdLoad();
  }, 1000);
}
App.on("state", syncSpend, 195);
/** Another session opens (or the open one closes): its usage and limit are not known until its state comes. */
function spendForget() { spendSig = ""; spendLimitSig = ""; spendLimit = null; syncSpendChip(); }
function spendOpened(id) { spendForget(); if (spDlg && spDlg.sid !== id) closeSpendDialog(false); }
function spendClosed(id) { spendForget(); if (spDlg && spDlg.sid === id) closeSpendDialog(false); }
function spendRelocalized() { labelSpendDialog(); renderSpendDialog(); if (spendTabShown()) renderSpendTab(); syncSpendChip(); }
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
  if (spendTabShown()) void loadSpend(true);
  if (spDlg) void spdLoad();
}
let spendSwitchSeq = 0; // (an event, a newer GET or the Extensions tab's list leaves out a GET's late answer)
/**
 * The list Settings > Extensions took (its GET or a save's answer, newer by rev: extensions.js takeExtensions; Stage 3.5n):
 * the switch follows it, and a GET of this fragment still in flight is left out.
 */
function spendFromExtList(body) {
  spendSwitchSeq++;
  takeSpendSwitch(body);
}
/** The "spend" switch changed anywhere (`event: extensions` {extensions, rev, boot}, Stage 3.2e). */
function onSpendSwitch(ev) {
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  spendSwitchSeq++;
  takeSpendSwitch(body);
}
App.onSse("extensions", onSpendSwitch, { stream: "both", order: 115 }); // the "spend" switch (Stage 3.4h)
/**
 * A stream opened (the first one after a load too) or reconnected (EventSource's own `open`): the switch is read once
 * (GET /api/extensions), so after a reload, or an `event: extensions` missed while the stream was down, the menu entry and
 * the launcher follow the switch, not the default. A stream opens only once signed in (no 401 here). Not while Settings >
 * Extensions shows: that tab loads the list itself at this moment (one GET, tests/e2e.test.ts) and hands it here
 * (spendFromExtList, Stage 3.5n).
 */
async function loadSpendSwitch() {
  if (page === "settings" && settingsTab === "extensions") return;
  const seq = ++spendSwitchSeq;
  let r;
  try { r = await api("/api/extensions"); } catch { return; }
  if (seq === spendSwitchSeq) takeSpendSwitch(r);
}
App.onSse("open", loadSpendSwitch, { stream: "both", order: 125 }); // the "spend" switch as it is now (Stage 3.4h)
