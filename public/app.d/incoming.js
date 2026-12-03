"use strict";
// ---- incoming automation (Stage 5.6l, D295; review R7 G7): a session's ⋯ menu (and the launcher) opens one sheet with
// what can send that session a message by itself: its scheduled messages (the next time, how it repeats, paused), its PR
// watches and the webhooks that post to it (lib.d/incoming.js incomingView). Read only: each group's buttons go where it
// is changed — the schedules sheet (a line: its card focused), the PR watch dialog (the open session's, not a
// subagent's), Settings > Webhooks at the hook's card (openWebhook, React's since Stage 8.2d: bridgeCall) or its create form set to this session
// (openWebhookNew), Settings > Extensions at a switch that is off. The open session's sheet follows its state (the
// `state` hook); another session's is what it was when opened (GET /state). The webhooks and the switches are read
// when it opens; until the switches answer, PR watch is neither on nor off (its watches and a loading line: Stage 5.9g,
// D325 - before, it was drawn as on and turned off a moment later). No timer: the header chip keeps the live countdown.
// A modal sheet (#app inert, a back-stack layer: Esc, Back, the backdrop and Close close it); a phone gets it at the
// bottom, full width.
const { incomingView } = window.PiaynLib;
/**
 * The open sheet: {sid, opener, state (null: not known yet), stateErr (its GET's error), hooks (GET /api/webhooks' body;
 * undefined: loading, null: failed), switches (GET /api/extensions' body; undefined: loading, null: failed)} or null.
 */
let inc = null;
function incBuild() {
  const { box, back, panel } = sheetFrame({ id: "inc-sheet", box: "inc-board", panel: "inc-pnl", tag: "section", title: "inc-title", focusable: true });
  const head = el("div", "inc-head");
  const title = el("h2", "cf-title inc-title");
  title.id = "inc-title";
  title.append(icon("log-in"), el("span", "inc-title-text"));
  const close = el("button", "icon-btn inc-close");
  close.id = "inc-close";
  close.type = "button";
  close.append(icon("x"));
  close.onclick = () => closeIncoming(true);
  head.append(title, close);
  const lead = el("p", "inc-lead");
  lead.id = "inc-lead";
  const body = el("div", "inc-body");
  body.id = "inc-body";
  panel.append(head, lead, body);
  document.body.append(box);
  back.onclick = () => closeIncoming(true);
  box.addEventListener("keydown", (e) => {
    if (!inc || e.isComposing) return;
    // the focus stays in the sheet, as in the other sheets
    if (e.key === "Tab") { trapTab(e, [...panel.querySelectorAll("button:not([disabled]), a[href]")].filter((n) => n.getClientRects().length)); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeIncoming(true); }
  });
}
incBuild();
function incLabel() {
  if (!inc) return;
  document.querySelector("#inc-title .inc-title-text").textContent = t("inc.title", { title: sessionName(inc.sid) });
  $("inc-close").setAttribute("aria-label", t("inc.close"));
  $("inc-close").title = t("inc.close");
  $("inc-lead").textContent = t("inc.lead");
}
/** Session `id`'s sheet (the open one's from its state, another's from GET /state); the webhooks and the switches asked now. */
function openIncoming(id) {
  const sid = String(id);
  const fresh = !inc, opener = inc ? inc.opener : sheetOpener();
  inc = { sid, opener, state: sid === current && lastState ? lastState : null, stateErr: null, hooks: undefined, switches: undefined };
  if (fresh) sheetShow($("inc-sheet"), "incoming", () => closeIncoming(true));
  incLabel();
  incRender();
  document.querySelector("#inc-sheet .inc-pnl").focus();
  void incLoad(inc);
}
/** What the sheet `me` asks for (each answer drawn when it comes; a sheet closed or opened again meanwhile takes none). */
async function incLoad(me) {
  const take = (f) => { if (inc === me) { f(); incRender(); } };
  const jobs = [];
  if (!me.state) jobs.push(api(`/api/sessions/${encodeURIComponent(me.sid)}/state`).then((s) => take(() => { me.state = s; }), (err) => { if (!loggedOut(err)) take(() => { me.stateErr = err; }); }));
  jobs.push(api("/api/webhooks").then((r) => take(() => { me.hooks = r; }), (err) => { if (!loggedOut(err)) take(() => { me.hooks = null; }); }));
  jobs.push(extSwitches().then((r) => take(() => { me.switches = r; }), (err) => { if (!loggedOut(err)) take(() => { me.switches = null; }); }));
  await Promise.all(jobs);
}
function closeIncoming(refocus) {
  if (!inc) return;
  const { opener } = inc;
  inc = null;
  sheetHide($("inc-sheet"), "incoming", () => $("inc-body").replaceChildren());
  if (refocus) focusBack(opener);
}
App.overlay("incoming", { close: () => closeIncoming(), closeOn: { login: 63, hashchange: 53, "open:overlay": 53, "open:launcher": 63, "open:settings": 53, settings: 63 } });
/** Leave the sheet for where a thing is changed: `back` gives the focus to the sheet's opener first (the next sheet's own opener then). */
function incGo(back, run) {
  closeIncoming(back);
  run();
}

// ---- the groups
/** A group: its icon and title, labelling it. */
function incGroup(kind, iconName, titleKey) {
  const sec = el("section", "inc-group");
  sec.dataset.inc = kind;
  const h = el("h3", "inc-group-title");
  h.id = `inc-h-${kind}`;
  h.append(icon(iconName), el("span", "", t(titleKey)));
  sec.setAttribute("aria-labelledby", h.id);
  sec.append(h);
  return sec;
}
function incButton(key, text, run, cls = "btn btn-outline btn-sm") {
  const b = el("button", `${cls} inc-act`, text);
  b.type = "button";
  b.dataset.incKey = key;
  b.onclick = run;
  return b;
}
function incActs(...bs) { const row = el("div", "inc-acts"); row.append(...bs); return row; }
function incLine(key, params, cls = "") { return el("p", `inc-note${cls ? ` ${cls}` : ""}`, t(key, params)); }
/** The state is not known yet (or its GET failed): the group says so. */
function incStateLine() {
  const err = inc.stateErr;
  return err ? incLine("inc.stateFailed", { error: requestErrorText(err.code, err.message, err.params) }, "inc-error") : incLine("inc.loading");
}
function incSchedules(v) {
  const sec = incGroup("schedules", "clock", "inc.sched.title"), sid = inc.sid;
  if (!inc.state) { sec.append(incStateLine()); return sec; }
  if (v.items.length) {
    const ul = el("ul", "inc-list");
    for (const s of v.items) {
      const b = el("button", "inc-row inc-sched");
      b.type = "button";
      b.dataset.incKey = `sched:${s.id}`;
      if (s.paused) b.dataset.paused = "";
      const top = el("span", "inc-when-line");
      top.append(el("span", "inc-when", s.when));
      if (s.paused) top.append(el("span", "inc-badge", t("sched.paused")));
      if (s.skipped) top.append(el("span", "inc-badge inc-warn", t("inc.sched.skipped")));
      b.append(top, el("span", "inc-text", s.text));
      b.onclick = () => incGo(true, () => bridgeCall("openSchedules", sid, s.id));
      const li = el("li", "inc-item");
      li.append(b);
      ul.append(li);
    }
    sec.append(ul);
    if (v.more) sec.append(incLine("inc.sched.more", { count: v.more }));
  } else sec.append(incLine("inc.sched.none"));
  sec.append(incActs(incButton("sched-open", t(v.items.length ? "inc.sched.open" : "inc.sched.add"), () => incGo(true, () => bridgeCall("openSchedules", sid)))));
  return sec;
}
function incPrw(v) {
  const sec = incGroup("prw", "git-pull-request", "inc.prw.title"), sid = inc.sid;
  if (!inc.state) { sec.append(incStateLine()); return sec; }
  if (v.mode === "sub") { sec.append(incLine("inc.prw.sub")); return sec; }
  if (v.items.length) {
    const ul = el("ul", "inc-list");
    for (const w of v.items) {
      const li = el("li", "inc-item inc-prw");
      li.dataset.status = w.status;
      li.append(el("span", "inc-name", t("prw.pr", { number: w.number, repo: w.host ? `${w.host}/${w.repo}` : w.repo })));
      const facts = [t(prWatchStatusKey(w.status))];
      if (w.status === "watching") facts.push(t(prWatchChecksKey(w.checks)));
      li.append(el("span", "inc-meta", facts.join(" · ")));
      ul.append(li);
    }
    sec.append(ul);
  }
  // (the switches not answered yet: the place held, neither state's line or button)
  if (v.mode === "wait") { sec.append(incLine("inc.loading")); return sec; }
  if (v.mode === "off") {
    sec.append(incLine("inc.prw.off"), incActs(incButton("prw-ext", t("inc.openExtensions"), () => incGo(false, () => openExtension("pr-watch")))));
    return sec;
  }
  if (!v.items.length) sec.append(incLine("inc.prw.none"));
  // (the dialog is the open session's: another session's watches are changed from it)
  if (sid === current) sec.append(incActs(incButton("prw-open", t(v.items.length ? "inc.prw.manage" : "prw.menu"), () => incGo(true, () => openPrWatch()))));
  else sec.append(incLine("inc.prw.elsewhere"));
  return sec;
}
function incHooks(v) {
  const sec = incGroup("hooks", "link", "inc.hooks.title"), sid = inc.sid;
  if (v.mode === "loading") { sec.append(incLine("inc.loading")); return sec; }
  if (v.mode === "failed") { sec.append(incLine("inc.hooks.failed", undefined, "inc-error")); return sec; }
  if (v.items.length) {
    const ul = el("ul", "inc-list");
    for (const h of v.items) {
      const li = el("li", "inc-item inc-hook");
      li.dataset.hook = h.id;
      const txt = el("span", "inc-hook-text");
      txt.append(el("span", "inc-name", h.name), el("span", "inc-meta", h.meta));
      li.append(txt, incButton(`hook:${h.id}`, t("inc.hooks.show"), () => incGo(false, () => bridgeCall("openWebhook", h.id))));
      ul.append(li);
    }
    sec.append(ul);
  } else sec.append(incLine("inc.hooks.none"));
  const acts = [];
  if (v.mode === "off") { sec.append(incLine("inc.hooks.off")); acts.push(incButton("hooks-ext", t("inc.openExtensions"), () => incGo(false, () => openExtension("webhooks")))); }
  if (!v.items.length) acts.push(incButton("hooks-new", t("inc.hooks.make"), () => incGo(false, () => bridgeCall("openWebhookNew", sid))));
  if (acts.length) sec.append(incActs(...acts));
  return sec;
}
/** The three groups again, from what the sheet has (the focused button kept by its key). */
function incRender() {
  if (!inc) return;
  const body = $("inc-body"), keep = keepFocus(body, "incKey");
  const v = incomingView({ state: inc.state, hooks: inc.hooks, switches: inc.switches, sid: inc.sid, lang: I18N.locale(), when: fullTime });
  body.replaceChildren(incSchedules(v.schedules), incPrw(v.prw), incHooks(v.hooks));
  // (a button that went: the sheet keeps the focus, never the page behind)
  if (keep.key && !keep({ scroll: false })) document.querySelector("#inc-sheet .inc-pnl").focus();
}
/** The open session's sheet follows its state (a schedule sent or paused, a watch that ended). */
function incState(state) { if (inc && inc.sid === current && state) { inc.state = state; incRender(); } }
App.on("state", incState, 203);
App.on("sessionForget", (id) => { if (inc && inc.sid === id) closeIncoming(false); }, 73);
App.on("relocalize", () => { if (inc) { incLabel(); incRender(); } }, 243);
App.on("sessionMenu", (menu) => menu.item({ act: "incoming", icon: "log-in", label: "inc.menu", run: (s) => openIncoming(s.id) }), 113);
App.on("launcher", (L) => { if (current) L.act(t("inc.launcher"), "log-in", () => { leaveSettings(); openIncoming(current); }, { keywords: "incoming automation schedule scheduled webhook hook pr watch github" }); }, 103); // (before 120: the projects stay the launcher's last rows)
