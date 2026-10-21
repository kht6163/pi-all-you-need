"use strict";
// ---- PR watch (Stage 3.3j; adapted from pi-pocket (MIT) web/ composer.js WatchBar, commands.js /watch) -------------
// A session watches one pull request of its own repository on GitHub (src/pr-watch.ts): the server looks at it with the
// host's read-only gh and tells the agent about failed checks, conflicts and review comments while it is idle. Here:
// the header's #prw-chip (built after #sched-chip) shows the open session's watch (the state's `prWatch`: watching, or
// how it ended, until dismissed) and opens the dialog; the dialog starts a watch (a number, an address, or empty: the
// branch's PR), says how it goes (status, checks, messages sent, notes) and stops or dismisses it (Stop asks first);
// "/watch [pr | stop]", the session menu and the launcher open or do the same. A watch's message to the agent is a
// folded card (item "pr-event"); its start and end are notes (note.prw_*). The dialog is an overlay (Esc, Back, the
// backdrop and Close close it; modal: #app inert). The switch is "pr-watch" in Settings > Extensions (off: the dialog
// says so, with a button there). The pull-request icon is added to the page's sprite here.
const { prWatchView, prWatchStatusKey, prWatchChecksKey, prWatchArg, prWatchUrl } = window.PiaynLib;
let prwWatch = null; // the open session's watch (prWatchView of the state)
let prwDlg = null; // { opener, sid, loading, failed, enabled, refused, maxSent, busy, msg, asking } while the dialog shows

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
  const w = current ? prwWatch : null, b = prwChipNode();
  b.hidden = !w;
  if (!w) return;
  const txt = t("prw.chip", { number: w.number });
  if (b.lastChild.textContent !== txt) b.lastChild.textContent = txt;
  b.dataset.status = w.status;
  b.dataset.checks = w.checks || "unknown";
  b.title = t("prw.chipTitle", { number: w.number, status: t(prWatchStatusKey(w.status)), checks: t(prWatchChecksKey(w.checks)) });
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
    if (e.key === "Enter" && e.target && e.target.id === "prw-pr") { e.preventDefault(); void prwDo("start"); return; }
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
function prwButton(act, key, cls) {
  const b = el("button", `btn ${cls}`, t(key));
  b.type = "button";
  b.dataset.prwAct = act;
  b.disabled = !!(prwDlg && prwDlg.busy);
  b.onclick = () => { void prwDo(act); };
  return b;
}
function prwFact(cls, text, data) {
  const li = el("li", `prw-fact ${cls}`, text);
  for (const [k, v] of Object.entries(data || {})) li.dataset[k] = v;
  return li;
}
function renderPrWatch() {
  if (!prwDlg) return;
  const body = $("prw-body"), d = prwDlg, w = d.sid === current ? prwWatch : null;
  const had = !!document.activeElement && body.contains(document.activeElement);
  const keep = had ? (document.activeElement.dataset.prwAct || document.activeElement.id) : "";
  const typed = $("prw-pr") ? $("prw-pr").value : "";
  const kids = [];
  if (w) {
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
    kids.push(head);
    if (w.title) kids.push(el("p", "prw-pr-title", w.title));
    const facts = el("ul", "prw-facts");
    facts.append(prwFact("prw-status", t(prWatchStatusKey(w.status)), { status: w.status }));
    if (w.status === "watching") facts.append(prwFact("prw-checks", t(prWatchChecksKey(w.checks)), { checks: w.checks || "unknown" }));
    facts.append(prwFact("prw-sent", t("prw.sent", { sent: w.sent, max: w.max })));
    if (w.branch) facts.append(prwFact("prw-branch", t("prw.branch", { branch: w.branch })));
    if (w.by === "agent") facts.append(prwFact("prw-by", t("prw.byAgent")));
    if (w.unchecked) facts.append(prwFact("prw-unchecked", t("prw.unchecked")));
    if (w.ignored) facts.append(prwFact("prw-ignored", t("prw.ignored", { count: w.ignored })));
    if (w.note) facts.append(prwFact("prw-note", t("prw.note", { note: w.note })));
    kids.push(facts);
    const row = el("div", "prw-actions");
    // Stop asks first, in the dialog itself (a confirmation over it would close it: open:overlay)
    if (w.status === "watching" && d.asking) {
      const q = el("p", "prw-ask", t("prw.stopTitle", { number: w.number }));
      q.id = "prw-ask";
      kids.push(q, el("p", "field-hint", t("prw.stopBody")));
      row.append(prwButton("keep", "prw.cancel", "btn-outline"), prwButton("stop-yes", "prw.stop", "sp-danger"));
    } else row.append(w.status === "watching" ? prwButton("stop", "prw.stop", "sp-danger") : prwButton("dismiss", "prw.dismiss", "btn-outline"));
    kids.push(row);
  } else if (d.loading) kids.push(el("p", "field-hint", t("prw.loading")));
  else if (d.failed) kids.push(el("p", "field-hint", t("prw.loadFailed")));
  else if (d.refused) kids.push(el("p", "prw-off", requestErrorText(d.refused, "")));
  else if (!d.enabled) {
    kids.push(el("p", "prw-off", t("prw.off")));
    const row = el("div", "prw-actions");
    row.append(prwButton("extensions", "prw.openExtensions", "btn-outline"));
    kids.push(row);
  } else {
    kids.push(el("p", "field-hint prw-lede", t("prw.lede", { max: d.maxSent })));
    const lab = el("label", "field-label", t("prw.prLabel"));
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
    row.append(prwButton("start", "prw.start", "btn-primary"));
    kids.push(lab, input, row);
  }
  body.replaceChildren(...kids);
  const m = $("prw-msg");
  m.hidden = !d.msg;
  m.textContent = d.msg ? d.msg.fn() : "";
  m.className = `pv-meta prw-msg ${d.msg ? d.msg.kind || "" : ""}`.trim();
  // the focus stays on what had it (rebuilt), else the first thing to use
  const again = keep && (body.querySelector(`[data-prw-act="${CSS.escape(keep)}"]`) || (keep === "prw-pr" ? $("prw-pr") : null));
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
    d.refused = r.prWatchRefused === "prw_subagent" ? "prw_subagent" : "";
    if (d.sid === current) prwWatch = prWatchView(r);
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
  prwDlg = { opener: a && a !== document.body ? a : null, sid: current, loading: true, failed: false, enabled: true, refused: "", maxSent: 10, busy: false, msg: null, asking: false };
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

/** Start (`pr`: "" for the branch's PR), stop or dismiss session `sid`'s watch; the answer's watch is taken at once. */
async function prwRequest(sid, method, body) {
  const r = await api(prwPath(sid), { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (sid === current) { prwWatch = prWatchView(r); prwSyncChip(); }
  return r;
}
async function prwDo(act) {
  const d = prwDlg;
  if (!d || d.busy) return;
  if (act === "extensions") { closePrWatch(false); openSettings("extensions"); return; }
  if (act === "stop" || act === "keep") {
    d.asking = act === "stop";
    d.msg = null;
    renderPrWatch();
    const b = $("prw-body").querySelector(`[data-prw-act="${act === "stop" ? "keep" : "stop"}"]`);
    if (b) b.focus();
    return;
  }
  d.asking = false;
  d.busy = true;
  d.msg = null;
  renderPrWatch();
  try {
    if (act === "start") {
      const pr = ($("prw-pr") ? $("prw-pr").value : "").trim();
      const r = await prwRequest(d.sid, "POST", pr ? { pr } : {});
      const w = prWatchView(r);
      if (prwDlg === d && w) d.msg = { fn: () => t("prw.started", { number: w.number }) };
    } else {
      const n = prwWatch ? prwWatch.number : 0;
      const r = await prwRequest(d.sid, "DELETE");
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
 * "/watch" (Stage 3.3j): with nothing after it, watch the PR of the folder's branch; "/watch 12", "/watch o/n#12" or
 * "/watch <address>": that PR; "/watch stop": stop (or dismiss an ended one). Nothing to stop: an info notice.
 */
App.command("watch", async (arg, sid) => {
  const a = prWatchArg(arg);
  if (a.usage) return () => t("prw.cmdUsage");
  if (a.stop) {
    const n = prwWatch ? prwWatch.number : 0;
    const r = await prwRequest(sid, "DELETE");
    if (!r.stopped && !n) return () => t("prw.none");
    notice(() => t(r.stopped ? "prw.stopped" : "prw.dismissed", { number: n }), "info");
    return;
  }
  const r = await prwRequest(sid, "POST", a.start ? { pr: a.start } : {});
  const w = prWatchView(r);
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

/** The open session's state: its watch (the pill, the dialog). */
function syncPrWatch(state) {
  const w = current ? prWatchView(state) : null;
  const sig = JSON.stringify(w), changed = sig !== JSON.stringify(prwWatch);
  prwWatch = w;
  prwSyncChip();
  if (changed && prwDlg && prwDlg.sid === current && !prwDlg.busy) renderPrWatch();
}
App.on("state", syncPrWatch, 196);
App.on("sessionOpen", () => { closePrWatch(); prwWatch = null; prwSyncChip(); }, 196);
App.on("sessionClose", () => { closePrWatch(); prwWatch = null; prwSyncChip(); }, 166);
App.on("relocalize", () => { labelPrWatch(); prwSyncChip(); renderPrWatch(); }, 286);
