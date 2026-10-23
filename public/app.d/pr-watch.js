"use strict";
// ---- PR watch (Stage 3.3j; adapted from pi-pocket (MIT) web/ composer.js WatchBar, commands.js /watch) -------------
// A session watches pull requests of its own repository on GitHub (src/pr-watch.ts; several since Stage 3.4k, D108): the
// server looks at each with the host's read-only gh and tells the agent about failed checks, conflicts and review
// comments while it is idle. Here: the header's #prw-chip (built after #sched-chip) shows the open session's watches
// (the state's `prWatches`: watching, or how they ended, until dismissed; "PR #7 +1" for several) and opens the dialog;
// the dialog lists them, one row each (status, checks, messages sent, notes; Stop asks first in its row, Dismiss), and
// starts another (a number, an address, or empty: the branch's PR) while the session has room;
// "/watch [pr | stop [pr] | list]", the session menu and the launcher open or do the same. A watch's message to the agent is a
// folded card (item "pr-event"); its start and end are notes (note.prw_*). The dialog is an overlay (Esc, Back, the
// backdrop and Close close it; modal: #app inert). The switch is "pr-watch" in Settings > Extensions (off: the dialog
// says so, with a button there). The pull-request icon is added to the page's sprite here.
const { prWatchViews, prWatchSummary, prWatchStatusKey, prWatchChecksKey, prWatchArg, prWatchUrl } = window.PiaynLib;
let prwWatches = []; // the open session's watches (prWatchViews of the state), oldest first
let prwDlg = null; // { opener, sid, loading, failed, enabled, refused, maxSent, maxPerSession, busy, msg, asking (a watch id) } while the dialog shows

// the icon (Lucide's git-pull-request), into the page's sprite once
(() => {
  const sprite = document.querySelector("svg.sprite");
  if (!sprite || document.getElementById("i-git-pull-request")) return;
  const NS = "http://www.w3.org/2000/svg";
  const sym = document.createElementNS(NS, "symbol");
  sym.id = "i-git-pull-request";
  sym.setAttribute("viewBox", "0 0 24 24");
  for (const [tag, attrs] of [["circle", { cx: "18", cy: "18", r: "3" }], ["circle", { cx: "6", cy: "6", r: "3" }], ["path", { d: "M13 6h3a2 2 0 0 1 2 2v7" }], ["path", { d: "M6 9v12" }]]) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    sym.appendChild(n);
  }
  sprite.appendChild(sym);
})();

/**
 * Whether the open session works for another one (a subagent, a team member: the server says so in the state's
 * prWatchRefused, and refuses it: prw_subagent). Its parent watches.
 */
const prwIsSub = () => !!(lastState && (lastState.prWatchRefused || lastState.subagentOf));
const prwPath = (sid) => `/api/sessions/${encodeURIComponent(sid)}/watch`;

// the header pill: the open session's watch
function prwChipNode() {
  let b = $("prw-chip");
  if (b) return b;
  b = el("button", "pill prw-chip");
  b.id = "prw-chip";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.append(icon("git-pull-request"), el("span", "prw-chip-text"));
  b.onclick = () => openPrWatch();
  $("sched-chip").before(b); // (before: the pills built after the schedules one keep their places)
  return b;
}
function prwSyncChip() {
  const ws = current ? prwWatches : [], b = prwChipNode(), sum = prWatchSummary(ws);
  b.hidden = !sum;
  if (!sum) return;
  // one: "PR #7"; several (Stage 3.4k): the first watching one and how many more, the worst checks among the watching
  const checks = sum.more ? sum.checks : ws[0].checks;
  const txt = sum.more ? t("prw.chipMore", { number: sum.number, more: sum.more }) : t("prw.chip", { number: sum.number });
  if (b.lastChild.textContent !== txt) b.lastChild.textContent = txt;
  b.dataset.status = sum.status;
  b.dataset.checks = checks || "unknown";
  b.title = sum.more ? t("prw.chipTitleMany", { count: ws.length }) : t("prw.chipTitle", { number: sum.number, status: t(prWatchStatusKey(sum.status)), checks: t(prWatchChecksKey(checks)) });
  b.setAttribute("aria-label", b.title);
}

// the dialog
function buildPrWatch() {
  const box = el("div", "confirm prw-dialog");
  box.id = "prw-dialog";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  back.id = "prw-backdrop";
  const panel = el("div", "cf-panel prw-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "prw-title");
  const head = el("div", "bp-head prw-head");
  const title = el("h2", "cf-title bp-title");
  title.id = "prw-title";
  title.append(icon("git-pull-request"), el("span", "prw-title-text"));
  const close = el("button", "icon-btn bp-close");
  close.id = "prw-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, close);
  const body = el("div", "prw-body");
  body.id = "prw-body";
  const msg = el("p", "pv-meta prw-msg");
  msg.id = "prw-msg";
  msg.hidden = true;
  msg.setAttribute("role", "status");
  panel.append(head, body, msg);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closePrWatch(true);
  close.onclick = () => closePrWatch(true);
  box.addEventListener("keydown", (e) => {
    if (!prwDlg || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePrWatch(true); return; }
    if (e.key === "Enter" && e.target && e.target.id === "prw-pr") { e.preventDefault(); void prwDo("start", 0); return; }
    if (e.key === "Tab") { // the focus stays in the panel
      const stops = [...panel.querySelectorAll("button:not([disabled]), a[href], input:not([disabled])")];
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
    }
  });
}
buildPrWatch();
function labelPrWatch() {
  document.querySelector("#prw-title .prw-title-text").textContent = t("prw.title");
  $("prw-close").setAttribute("aria-label", t("prw.close"));
  $("prw-close").title = t("prw.close");
}
labelPrWatch();
/** A button of the dialog: `act` on watch `id` (0: none, e.g. Watch). */
function prwButton(act, key, cls, id) {
  const b = el("button", `btn ${cls}`, t(key));
  b.type = "button";
  b.dataset.prwAct = act;
  if (id) b.dataset.prwId = String(id);
  b.disabled = !!(prwDlg && prwDlg.busy);
  b.onclick = () => { void prwDo(act, id || 0); };
  return b;
}
function prwFact(cls, text, data) {
  const li = el("li", `prw-fact ${cls}`, text);
  for (const [k, v] of Object.entries(data || {})) li.dataset[k] = v;
  return li;
}
/** One watch's row: its PR (a link), title, facts, and its own actions (Stop asks first, in the row). */
function prwRow(w, d) {
  const li = el("li", "prw-row");
  li.dataset.prwId = String(w.id);
  li.dataset.status = w.status;
  const head = el("div", "prw-pr-head");
  const label = t("prw.pr", { number: w.number, repo: w.host ? `${w.host}/${w.repo}` : w.repo }); // (Stage 3.4j: an Enterprise host before o/n)
  if (w.url) {
    const a = el("a", "prw-link", label);
    a.href = w.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = t("prw.openPr");
    head.append(a);
  } else head.append(el("span", "prw-link", label));
  li.append(head);
  if (w.title) li.append(el("p", "prw-pr-title", w.title));
  const facts = el("ul", "prw-facts");
  facts.append(prwFact("prw-status", t(prWatchStatusKey(w.status)), { status: w.status }));
  if (w.status === "watching") facts.append(prwFact("prw-checks", t(prWatchChecksKey(w.checks)), { checks: w.checks || "unknown" }));
  facts.append(prwFact("prw-sent", t("prw.sent", { sent: w.sent, max: w.max })));
  if (w.branch) facts.append(prwFact("prw-branch", t("prw.branch", { branch: w.branch })));
  if (w.by === "agent") facts.append(prwFact("prw-by", t("prw.byAgent")));
  if (w.unchecked) facts.append(prwFact("prw-unchecked", t("prw.unchecked")));
  if (w.ignored) facts.append(prwFact("prw-ignored", t("prw.ignored", { count: w.ignored })));
  if (w.note) facts.append(prwFact("prw-note", t("prw.note", { note: w.note })));
  li.append(facts);
  const row = el("div", "prw-actions");
  // Stop asks first, in the row itself (a confirmation over the dialog would close it: open:overlay)
  if (w.status === "watching" && d.asking === w.id) {
    const q = el("p", "prw-ask", t("prw.stopTitle", { number: w.number }));
    q.id = "prw-ask";
    li.append(q, el("p", "field-hint", t("prw.stopBody")));
    row.append(prwButton("keep", "prw.cancel", "btn-outline", w.id), prwButton("stop-yes", "prw.stop", "sp-danger", w.id));
  } else row.append(w.status === "watching" ? prwButton("stop", "prw.stop", "sp-danger", w.id) : prwButton("dismiss", "prw.dismiss", "btn-outline", w.id));
  li.append(row);
  return li;
}
function renderPrWatch() {
  if (!prwDlg) return;
  const body = $("prw-body"), d = prwDlg, ws = d.sid === current ? prwWatches : [];
  const had = !!document.activeElement && body.contains(document.activeElement);
  const ae = had ? document.activeElement : null;
  const keep = ae ? { act: ae.dataset.prwAct || "", id: ae.dataset.prwId || "", el: ae.id } : null;
  const typed = $("prw-pr") ? $("prw-pr").value : "";
  const kids = [];
  if (ws.length) {
    const list = el("ul", "prw-list");
    for (const w of ws) list.append(prwRow(w, d));
    kids.push(list);
  }
  // below the list: starting another (or why not)
  if (d.loading) { if (!ws.length) kids.push(el("p", "field-hint", t("prw.loading"))); }
  else if (d.failed) { if (!ws.length) kids.push(el("p", "field-hint", t("prw.loadFailed"))); }
  else if (d.refused) kids.push(el("p", "prw-off", requestErrorText(d.refused, "")));
  else if (!d.enabled) {
    kids.push(el("p", "prw-off", t("prw.off")));
    const row = el("div", "prw-actions");
    row.append(prwButton("extensions", "prw.openExtensions", "btn-outline", 0));
    kids.push(row);
  } else if (ws.filter((w) => w.status === "watching").length >= d.maxPerSession) kids.push(el("p", "field-hint prw-full", t("prw.sessionFull", { max: d.maxPerSession })));
  else {
    if (!ws.length) kids.push(el("p", "field-hint prw-lede", t("prw.lede", { max: d.maxSent, per: d.maxPerSession })));
    const lab = el("label", "field-label", t(ws.length ? "prw.another" : "prw.prLabel"));
    lab.htmlFor = "prw-pr";
    const input = el("input", "input prw-input");
    input.id = "prw-pr";
    input.type = "text";
    input.maxLength = 300;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = t("prw.prPlaceholder");
    input.value = typed;
    input.disabled = d.busy;
    const row = el("div", "prw-actions");
    row.append(prwButton("start", "prw.start", "btn-primary", 0));
    kids.push(lab, input, row);
  }
  body.replaceChildren(...kids);
  const m = $("prw-msg");
  m.hidden = !d.msg;
  m.textContent = d.msg ? d.msg.fn() : "";
  m.className = `pv-meta prw-msg ${d.msg ? d.msg.kind || "" : ""}`.trim();
  // the focus stays on what had it (rebuilt: the same act on the same watch), else the first thing to use
  const again = keep && (keep.act ? body.querySelector(`[data-prw-act="${CSS.escape(keep.act)}"]${keep.id ? `[data-prw-id="${CSS.escape(keep.id)}"]` : ":not([data-prw-id])"}`) : keep.el === "prw-pr" ? $("prw-pr") : null);
  if (again) again.focus();
  else if (had) prwFocus(); // (what had it is gone: the first thing to use, never the page behind)
}
/** The first thing to use in the dialog (the field, the action, else Close). */
function prwFocus() { ($("prw-pr") || $("prw-body").querySelector("button:not([disabled]), a[href]") || $("prw-close")).focus(); }
async function prwLoad() {
  const d = prwDlg;
  if (!d) return;
  try {
    const r = await api(prwPath(d.sid));
    if (prwDlg !== d) return;
    d.enabled = r.enabled === true;
    if (Number.isSafeInteger(r.maxSent) && r.maxSent > 0) d.maxSent = r.maxSent;
    if (Number.isSafeInteger(r.maxPerSession) && r.maxPerSession > 0) d.maxPerSession = r.maxPerSession;
    d.refused = r.prWatchRefused === "prw_subagent" ? "prw_subagent" : "";
    if (d.sid === current) prwWatches = prWatchViews(r);
    d.failed = false;
  } catch (err) { if (err.message === "unauthorized" || prwDlg !== d) return; d.failed = true; }
  d.loading = false;
  prwSyncChip();
  renderPrWatch();
  if (document.activeElement === $("prw-close") || !$("prw-dialog").contains(document.activeElement)) prwFocus();
}
function openPrWatch() {
  if (prwDlg || !current) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  prwDlg = { opener: a && a !== document.body ? a : null, sid: current, loading: true, failed: false, enabled: true, refused: "", maxSent: 10, maxPerSession: 5, busy: false, msg: null, asking: 0 };
  renderPrWatch();
  $("prw-dialog").hidden = false;
  backStack.open("pr-watch", () => closePrWatch(true));
  $("app").inert = true;
  $("prw-close").focus();
  void prwLoad();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closePrWatch(refocus) {
  if (!prwDlg) return;
  const { opener } = prwDlg;
  prwDlg = null;
  backStack.close("pr-watch");
  $("prw-dialog").hidden = true;
  $("prw-body").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("pr-watch", { close: () => closePrWatch(), closeOn: { login: 66, hashchange: 26, "open:overlay": 16, "open:menu": 16, "open:launcher": 36, "open:settings": 46, settings: 36 } });

/**
 * Start (`pr`: "" for the branch's PR), stop or dismiss (`id`: that watch, Stage 3.4k) one of session `sid`'s watches;
 * the answer's watches are taken at once.
 */
async function prwRequest(sid, method, body, id) {
  const r = await api(`${prwPath(sid)}${id ? `/${encodeURIComponent(String(id))}` : ""}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (sid === current) { prwWatches = prWatchViews(r); prwSyncChip(); }
  return r;
}
/** What the dialog's button `act` does, on watch `id` (stop / keep / stop-yes / dismiss) or none (start, extensions). */
async function prwDo(act, id) {
  const d = prwDlg;
  if (!d || d.busy) return;
  if (act === "extensions") { closePrWatch(false); openExtension("pr-watch"); return; } // (Stage 3.7w: its card in view)
  if (act === "stop" || act === "keep") {
    d.asking = act === "stop" ? id : 0;
    d.msg = null;
    renderPrWatch();
    const b = $("prw-body").querySelector(`[data-prw-act="${act === "stop" ? "keep" : "stop"}"][data-prw-id="${CSS.escape(String(id))}"]`);
    if (b) b.focus();
    return;
  }
  d.asking = 0;
  d.busy = true;
  d.msg = null;
  renderPrWatch();
  try {
    if (act === "start") {
      const pr = ($("prw-pr") ? $("prw-pr").value : "").trim();
      const r = await prwRequest(d.sid, "POST", pr ? { pr } : {});
      const w = prWatchViews(r).find((v) => v.id === r.id);
      if (prwDlg === d && w) {
        d.msg = { fn: () => t("prw.started", { number: w.number }) };
        if ($("prw-pr")) $("prw-pr").value = ""; // (ready for another)
      }
    } else {
      const was = prwWatches.find((v) => v.id === id), n = was ? was.number : 0;
      const r = await prwRequest(d.sid, "DELETE", null, id);
      if (prwDlg === d) d.msg = { fn: () => t(r.stopped ? "prw.stopped" : "prw.dismissed", { number: n }) };
    }
  } catch (err) {
    if (err.message === "unauthorized") return;
    if (prwDlg === d) d.msg = { fn: () => requestErrorText(err.code, err.message, err.params), kind: "error" };
  } finally {
    if (prwDlg === d) { d.busy = false; renderPrWatch(); if (!$("prw-dialog").contains(document.activeElement) || document.activeElement === document.body) prwFocus(); }
  }
}
/**
 * Which of the open session's watches `/watch stop [pr]` names (Stage 3.4k; `a`: prWatchArg's answer): {w} (that one,
 * or null: none), or {which: "#7, #8"} (several: say which). /watch stop with a number nothing matches while others
 * are watched says prw.notWatched (review: prw.none would claim no PR is watched at all).
 */
function prwFind(a) {
  const same = (x, y) => String(x).toLowerCase() === String(y).toLowerCase();
  const hits = a.number ? prwWatches.filter((w) => w.number === a.number && (!a.repo || same(w.repo, a.repo)) && (!a.host || same(w.host || "github.com", a.host))) : prwWatches;
  if (hits.length > 1) return { which: hits.map((w) => `#${w.number}`).join(", ") };
  return { w: hits[0] || null };
}
/**
 * "/watch" (Stage 3.3j): with nothing after it, watch the PR of the folder's branch; "/watch 12", "/watch o/n#12" or
 * "/watch <address>": that PR (another one beside those watched, Stage 3.4k); "/watch stop": stop (or dismiss an ended
 * one) the only watch; "/watch stop 12": that one; "/watch list": the dialog. Nothing to stop: an info notice.
 */
App.command("watch", async (arg, sid) => {
  const a = prWatchArg(arg);
  if (a.usage) return () => t("prw.cmdUsage");
  if (a.list) { openPrWatch(); return; }
  if (a.stop !== undefined) {
    const f = prwFind(a);
    if (f.which) return () => t("err.prw_which", { numbers: f.which });
    if (!f.w) return a.number && prwWatches.length ? () => t("prw.notWatched", { number: a.number }) : () => t("prw.none");
    const n = f.w.number;
    const r = await prwRequest(sid, "DELETE", null, f.w.id);
    notice(() => t(r.stopped ? "prw.stopped" : "prw.dismissed", { number: n }), "info");
    return;
  }
  const r = await prwRequest(sid, "POST", a.start ? { pr: a.start } : {});
  const w = prWatchViews(r).find((v) => v.id === r.id);
  if (w) notice(() => t("prw.started", { number: w.number }), "info");
});
App.on("sessionMenu", (menu, s) => menu.item({ act: "pr-watch", icon: "git-pull-request", label: "prw.menu", hidden: s.id !== current || prwIsSub(), run: () => openPrWatch() }), 66); // the open session's (not a subagent's)
App.on("launcher", (L) => { if (current && !prwIsSub()) L.act(t("prw.menu"), "git-pull-request", () => openPrWatch(), { keywords: "github pull request pr watch ci review" }); }, 66);

/** A watch's message to the agent: the PR, what was found (chips), the text it got folded under it, a link to the PR. */
function fillPrEvent(n, item) {
  n.className = "tool prw-card";
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const parts = [icon("git-pull-request", "ti"), el("span", "prw-card-title", t("prw.card", { number: item.number }))];
  const failed = Array.isArray(item.failed) ? item.failed.length : 0;
  const chip = (kind, text) => { const c = el("span", "chip prw-card-chip", text); c.dataset.kind = kind; return c; };
  if (failed) parts.push(chip("failed", t("prw.cardFailed", { count: failed })));
  if (item.conflict) parts.push(chip("conflict", t("prw.cardConflict")));
  if (item.remarks) parts.push(chip("remarks", t("prw.cardRemarks", { count: item.remarks })));
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const kids = [];
  const head = el("div", "prw-card-head");
  const when = timeNode(item.at);
  if (when) head.append(when);
  const url = prWatchUrl(item.url);
  if (url) {
    const a = el("a", "prw-card-link", t("prw.openPr"));
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    head.append(a);
  }
  if (head.childNodes.length) kids.push(head);
  if (failed) kids.push(el("p", "prw-card-failed", item.failed.join(", ")));
  if (item.more) kids.push(el("p", "prw-card-more", t("prw.cardMore", { count: item.more })));
  kids.push(el("pre", "term prw-card-text", item.text || ""));
  if (item.clipped) kids.push(el("p", "prw-cut", t("prw.cardCut")));
  body.replaceChildren(...kids);
}
App.itemType("pr-event", { make: makeFoldCard, fill: fillPrEvent });

/** The open session's state: its watches (the pill, the dialog). */
function syncPrWatch(state) {
  const ws = current ? prWatchViews(state) : [];
  const sig = JSON.stringify(ws), changed = sig !== JSON.stringify(prwWatches);
  prwWatches = ws;
  prwSyncChip();
  if (changed && prwDlg && prwDlg.sid === current && !prwDlg.busy) renderPrWatch();
}
App.on("state", syncPrWatch, 196);
App.on("sessionOpen", () => { closePrWatch(); prwWatches = []; prwSyncChip(); }, 196);
App.on("sessionClose", () => { closePrWatch(); prwWatches = []; prwSyncChip(); }, 166);
App.on("relocalize", () => { labelPrWatch(); prwSyncChip(); renderPrWatch(); }, 286);
