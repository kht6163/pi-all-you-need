"use strict";
// ---- Push (Stage 3.5e, D116; src/push.ts, src/features/push.ts) ----------------------------------------------------
// The owner pushes the open session's branch to GitHub with the server's signed-in gh (never the agent: it has no push
// tool). The session menu's "Push to GitHub…", the launcher and "/push [origin|upstream]" open a modal dialog (an
// overlay: Esc, Back, the backdrop and Close close it; #app inert) that previews at once: "Checking…" (its Cancel aborts
// the request: the server kills its host git and jail), then, for a target this project never pushed to or a changed
// one, the target check (the repository typed again: no host git ran yet), then the preview (the target and its
// visibility, the remote when both origin and upstream are on github.com, the branch, the changes, the commits, the
// warnings with one acknowledgement per kind, the branch name typed for a deployment-like branch, two fixed lines),
// then "Pushing…" and the result with the compare page's link, or a refusal's text (registerErrors push_*; up to date,
// behind and no commits in a neutral tone). The confirmation is the dialog's own second step (confirmDanger would close
// it: open:overlay). Push is a click or that button's own keys: no Enter anywhere in the dialog pushes, nothing is
// focused by itself but the dialog's Close (the ready preview opens at its top: the target first). Every server string
// goes in as text (textContent), bidi-isolated by CSS; colours by data-* (CSP). A shown preview the dialog lets go of
// (closed, another remote, Check again, the switch turned off) is cancelled on the server (the mirror's refs go); a push
// refused after the dialog closed is said in the notice line. The switch is "push" (Settings > Extensions, off by
// default): the menu entry and the launcher follow it (SSE `extensions`, and a GET when a stream opens). The upload icon
// is in index.html's sprite.
const { pushPreview, pushResult, pushWarningGroups, pushRetypeOk, pushArg, pushErrorText } = window.PiaynLib;
let pushOn = null; // the "push" switch as last seen (null: not known yet)
let pushSwitchSeq = 0; // (an event or a newer GET leaves out a GET's late answer)
let pushSwitchLoading = 0; // the seq of the GET under way (0: none), so askPushSwitch joins it instead of sending another
/**
 * The dialog while it shows: { opener, sid, remote, phase: loading | off | refused | checking | target | ready | pushing
 * | done | error, preview, typed, acks (kinds checked), ctl (the request's AbortController), err {code, message, params},
 * done (pushResult), refused (a code) }.
 */
let pshDlg = null;

/** Whether the open session works for another one (a subagent, a team member: as PR watch tells, the server refuses: push_subagent). */
const pushIsSub = () => !!(lastState && (lastState.prWatchRefused || lastState.subagentOf));
const pshPath = (sid) => `/api/sessions/${encodeURIComponent(sid)}/push`;
const pshBusy = (d) => !!d && (d.phase === "checking" || d.phase === "pushing");

// the dialog (built once; its body is drawn by renderPush)
function buildPush() {
  const box = el("div", "confirm psh-dialog");
  box.id = "psh-dialog";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  back.id = "psh-backdrop";
  const panel = el("div", "cf-panel psh-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "psh-title");
  const head = el("div", "bp-head psh-head");
  const title = el("h2", "cf-title bp-title");
  title.id = "psh-title";
  title.append(icon("upload"), el("span", "psh-title-text"));
  const close = el("button", "icon-btn bp-close");
  close.id = "psh-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, close);
  const body = el("div", "psh-body");
  body.id = "psh-body";
  panel.append(head, body);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closePush(true);
  close.onclick = () => closePush(true);
  box.addEventListener("keydown", (e) => {
    if (!pshDlg || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePush(true); return; }
    if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") { e.preventDefault(); return; } // (no Enter pushes or goes on)
    if (e.key === "Tab") { // the focus stays in the panel
      const stops = [...panel.querySelectorAll("button:not([disabled]), a[href], input:not([disabled])")];
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
    }
  });
}
buildPush();
function labelPush() {
  document.querySelector("#psh-title .psh-title-text").textContent = t("push.title");
  $("psh-close").setAttribute("aria-label", t("push.close"));
  $("psh-close").title = t("push.close");
}
labelPush();

/** A button of the dialog: `act` (pshDo), its text `key` (params), class `cls`. */
function pshButton(act, key, cls, params) {
  const b = el("button", `btn ${cls}`, t(key, params));
  b.type = "button";
  b.dataset.pshAct = act;
  b.onclick = () => { void pshDo(act); };
  return b;
}
/** A name and its value (the preview's rows). */
function pshRow(name, ...value) {
  const row = el("div", "psh-row");
  row.append(el("div", "psh-k", t(name)));
  const v = el("div", "psh-v");
  v.append(...value);
  row.append(v);
  return row;
}
/** The target: owner/name on its own (large, isolated) and its visibility. */
function pshRepo(p) {
  const box = el("div", "psh-repo");
  box.append(el("span", "psh-repo-name", p.repo));
  const b = el("span", "badge psh-vis", t(p.private ? "push.private" : "push.public"));
  b.dataset.vis = p.private ? "private" : "public";
  box.append(b);
  return box;
}
function pshWait(key) {
  const w = el("p", "psh-wait");
  w.setAttribute("role", "status");
  w.append(icon("loader", "spin"), el("span", "", t(key)));
  return w;
}
/** Whether the preview can be pushed now: every warning kind acknowledged, the branch typed when it must be. */
function pshReadyOk(d) {
  const p = d && d.preview;
  if (!p || p.stage !== "ready") return false;
  return p.needs.acks.every((k) => d.acks.has(k)) && (p.needs.retype !== "branch" || pushRetypeOk(p, d.typed));
}
/** The primary button follows the typing and the checks without a redraw (the field keeps its focus). */
function pshSyncPrimary() {
  const d = pshDlg;
  if (!d) return;
  const b = $("psh-body").querySelector('[data-psh-act="push"], [data-psh-act="continue"]');
  if (!b) return;
  b.disabled = pshBusy(d) || (d.phase === "target" ? !pushRetypeOk(d.preview, d.typed) : !pshReadyOk(d));
}
function pshTargetNodes(d) {
  const p = d.preview, kids = [];
  kids.push(el("h3", "psh-step", t("push.targetTitle")), pshRepo(p));
  const warn = el("p", "psh-target-warn");
  warn.append(icon("triangle-alert"), el("span", "", p.target === "changed" && p.previousRepo ? t("push.targetChanged", { previous: p.previousRepo }) : t("push.targetFirst")));
  kids.push(warn, el("p", "field-hint", t("push.targetHint")));
  const lab = el("p", "field-label psh-type-label", t("push.typeRepo", { repo: p.repo }));
  lab.id = "psh-type-label";
  const input = uiInput({ key: "psh-retype", value: d.typed, mono: true, label: t("push.typeRepo", { repo: p.repo }), disabled: pshBusy(d), oninput: (v) => { d.typed = v; pshSyncPrimary(); } });
  kids.push(lab, input);
  const row = el("div", "psh-actions");
  row.append(pshButton("cancel", "push.cancel", "btn-outline"), pshButton("continue", "push.continue", "btn-primary"));
  kids.push(row);
  return kids;
}
function pshReadyNodes(d) {
  const p = d.preview, kids = [], busy = pshBusy(d);
  kids.push(pshRow("push.target", pshRepo(p)));
  if (p.remotes.length > 1) kids.push(pshRow("push.remote", uiSeg("psh-remote", t("push.remote"), p.remotes.map((r) => [r, r]), p.remote, (v) => { void pshPreviewAgain(v); }, busy)));
  const br = el("div", "psh-branch");
  br.append(el("span", "psh-mono", p.branch), el("span", "psh-arrow", "→"), el("span", "psh-mono", `${p.repo}:${p.branch}`));
  const kind = el("span", "badge psh-kind", p.newBranch ? t("push.newBranch") : t("push.fastForward", { count: p.ahead }));
  kind.dataset.kind = p.newBranch ? "new" : "ff";
  br.append(kind);
  kids.push(pshRow("push.branch", br));
  kids.push(pshRow("push.changes", el("span", "", t("push.diffstat", p.diffstat))));
  const list = el("ul", "psh-commits");
  for (const c of p.commits) {
    const li = el("li", "psh-commit");
    li.append(el("code", "psh-sha", c.sha7), el("span", "psh-subject", c.subject));
    const who = c.committer && (c.committer !== c.author || c.committerEmail !== c.authorEmail) ? `${c.author} <${c.authorEmail}> / ${c.committer} <${c.committerEmail}>` : `${c.author} <${c.authorEmail}>`;
    li.append(el("span", "psh-who", who));
    list.append(li);
  }
  const cs = [list];
  if (p.more) cs.push(el("p", "field-hint psh-more", t("push.moreCommits", { count: p.more })));
  kids.push(pshRow("push.commits", ...cs));
  const groups = pushWarningGroups(p);
  if (groups.length) {
    const w = el("div", "psh-warnings");
    for (const g of groups) {
      const box = el("div", "psh-warn");
      box.dataset.kind = g.kind;
      const line = el("p", "psh-warn-line");
      line.append(icon("triangle-alert"), el("span", "", t(`push.warnLine.${g.kind}`, { count: g.places.length + g.more })));
      box.append(line);
      if (g.places.length) {
        const ul = el("ul", "psh-places");
        for (const x of g.places) ul.append(el("li", "psh-mono", x));
        if (g.more) ul.append(el("li", "field-hint", t("push.morePlaces", { count: g.more })));
        box.append(ul);
      }
      box.append(uiCheck(`psh-ack:${g.kind}`, t(`push.ack.${g.kind}`), "", d.acks.has(g.kind), (on) => { if (on) d.acks.add(g.kind); else d.acks.delete(g.kind); pshSyncPrimary(); }, busy));
      w.append(box);
    }
    kids.push(pshRow("push.warnings", w));
  }
  if (p.needs.retype === "branch") {
    const lab = el("p", "field-label psh-type-label", t("push.typeBranch", { branch: p.branch }));
    kids.push(lab, uiInput({ key: "psh-retype", value: d.typed, mono: true, label: t("push.typeBranch", { branch: p.branch }), disabled: busy, oninput: (v) => { d.typed = v; pshSyncPrimary(); } }));
  }
  const info = el("ul", "psh-info");
  info.append(el("li", "", t("push.infoLater")), el("li", "", t("push.infoActions", { repo: p.repo })));
  kids.push(info);
  const row = el("div", "psh-actions");
  row.append(pshButton("cancel", "push.cancel", "btn-outline"), pshButton("push", "push.pushN", "btn-primary", { count: p.ahead }));
  kids.push(row);
  return kids;
}
function renderPush() {
  const d = pshDlg;
  if (!d) return;
  const body = $("psh-body");
  const had = !!document.activeElement && body.contains(document.activeElement);
  const ae = had ? document.activeElement : null;
  const keep = ae ? (ae.dataset.pshAct ? `[data-psh-act="${CSS.escape(ae.dataset.pshAct)}"]` : ae.dataset.uiKey ? `[data-ui-key="${CSS.escape(ae.dataset.uiKey)}"]` : "") : "";
  const kids = [];
  const actions = (...bs) => { const row = el("div", "psh-actions"); row.append(...bs); return row; };
  body.dataset.phase = d.phase;
  if (d.phase === "loading") kids.push(el("p", "field-hint", t("push.loading")));
  else if (d.phase === "off") kids.push(el("p", "psh-off", t("push.off")), actions(pshButton("extensions", "push.openExtensions", "btn-outline"), pshButton("close", "push.close", "btn-outline")));
  else if (d.phase === "refused") kids.push(el("p", "psh-off", pushErrorText(d.refused, "")), actions(pshButton("close", "push.close", "btn-outline")));
  else if (d.phase === "checking") kids.push(pshWait("push.checking"), el("p", "field-hint", t("push.checkingHint")), actions(pshButton("cancel", "push.cancel", "btn-outline")));
  else if (d.phase === "target") kids.push(...pshTargetNodes(d));
  else if (d.phase === "ready") kids.push(...pshReadyNodes(d));
  else if (d.phase === "pushing") kids.push(pshWait("push.pushing"), el("p", "field-hint", t("push.pushingHint")));
  else if (d.phase === "done") {
    const r = d.done;
    const done = el("p", "psh-done");
    done.setAttribute("role", "status");
    done.append(icon("check"), el("span", "", t(r.newBranch ? "push.doneNew" : "push.doneFf", { sha7: r.sha7, repo: r.repo, branch: r.branch })));
    kids.push(done);
    if (r.compareUrl) {
      const a = el("a", "psh-compare", t("push.compare"));
      a.href = r.compareUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.append(icon("external"));
      kids.push(a);
    }
    kids.push(actions(pshButton("close", "push.close", "btn-outline")));
  } else if (d.phase === "error") {
    const e = d.err || {};
    const p = el("p", "psh-error", pushErrorText(e.code, e.message, e.params));
    const info = e.code === "push_up_to_date" || e.code === "push_behind" || e.code === "push_no_commits"; // (not a mistake: a neutral line)
    p.setAttribute("role", info ? "status" : "alert");
    if (info) p.dataset.tone = "info";
    kids.push(p);
    if (e.code === "push_ci_files" && e.params?.stale !== 1) kids.push(el("p", "field-hint", t("push.terminalHintCi"))); // (a stale branch: rebase, not a terminal push of the old workflows)
    else if (e.code === "push_lfs") kids.push(el("p", "field-hint", t("push.terminalHintLfs")));
    kids.push(actions(...(e.code === "push_off" ? [pshButton("extensions", "push.openExtensions", "btn-outline")] : [pshButton("again", "push.again", "btn-outline")]), pshButton("close", "push.close", "btn-outline")));
  }
  body.replaceChildren(...kids);
  pshSyncPrimary();
  // the focus stays on what had it (rebuilt: the same act or field), else the first thing to use; never the page behind
  const again = keep ? body.querySelector(keep) : null;
  if (again && !again.disabled) again.focus();
  else if (had) pshFocus();
}
/**
 * The first thing to use in the dialog: the field, else the first enabled button that is not Push, else Close. A ready
 * preview: Close without scrolling, the panel at its top (the target, its visibility and the branch first; review fix).
 */
function pshFocus() {
  const b = $("psh-body");
  if (pshDlg && pshDlg.phase === "ready") { $("psh-close").focus({ preventScroll: true }); b.closest(".psh-panel").scrollTop = 0; return; }
  (b.querySelector("input:not([disabled])") || b.querySelector('button:not([disabled]):not([data-psh-act="push"])') || $("psh-close")).focus();
}

/**
 * A POST of the dialog's session: the answer, or the refusal kept in the dialog (d.err; phase "error" while it shows: a
 * closed dialog's push says it in the notice line, pshPush); aborted: nothing.
 */
async function pshPost(d, body, ctl) {
  try {
    return await api(pshPath(d.sid), { method: "POST", body: JSON.stringify(body), ...(ctl ? { signal: ctl.signal } : {}) });
  } catch (err) {
    if (err.message === "unauthorized" || (ctl && ctl.signal.aborted)) return null;
    d.err = { code: err.code, message: err.message, params: err.params };
    if (pshDlg === d) d.phase = "error";
    return null;
  }
}
/** A preview the dialog lets go of, cancelled on the server (its mirror refs go; no answer needed). */
function pshCancel(sid, token) {
  return api(pshPath(sid), { method: "POST", body: JSON.stringify({ action: "cancel", token }) }).catch(() => {});
}
/** Previews (again): from the start (`remote`: the one picked), or the target typed (`retype`, the stage-"target" token). */
async function pshPreview(extra) {
  const d = pshDlg;
  if (!d) return;
  if (d.ctl) d.ctl.abort();
  const ctl = new AbortController();
  const old = !extra.token && d.preview ? d.preview.token : "";
  Object.assign(d, { ctl, phase: "checking", err: null, acks: new Set() });
  if (!extra.token) d.preview = null;
  renderPush();
  // the preview let go of is cancelled first (a new one that fails early would leave it pushable on the server; awaited:
  // its refs go under the project's lock before the new preview takes it)
  if (old) { await pshCancel(d.sid, old); if (pshDlg !== d || d.ctl !== ctl) return; }
  const r = await pshPost(d, { action: "preview", ...extra }, ctl);
  if (pshDlg !== d || d.ctl !== ctl) return;
  d.ctl = null;
  if (r) {
    const p = pushPreview(r);
    if (!p) {
      const tok = r.preview && typeof r.preview.token === "string" && r.preview.token.length <= 64 ? r.preview.token : ""; // (an answer not read: its preview goes too)
      if (tok) void pshCancel(d.sid, tok);
      d.err = { code: "push_failed", message: "" };
      d.phase = "error";
    }
    else { d.preview = p; d.phase = p.stage; d.typed = ""; if (p.stage === "ready") d.remote = p.remote; }
  }
  renderPush();
  pshFocus();
}
/** Another remote picked: the old preview goes (the server replaces it), a new one starts. */
async function pshPreviewAgain(remote) {
  const d = pshDlg;
  if (!d || pshBusy(d)) return;
  d.remote = remote;
  await pshPreview({ remote });
}
/** The ready preview pushed: exactly its commit, with the acknowledged kinds and the typed branch. */
async function pshPush() {
  const d = pshDlg;
  if (!d || pshBusy(d) || !pshReadyOk(d)) return;
  const p = d.preview;
  d.phase = "pushing";
  renderPush();
  const r = await pshPost(d, { action: "push", token: p.token, sha: p.sha, acks: p.needs.acks, ...(p.needs.retype === "branch" ? { retype: d.typed.trim() } : {}) });
  if (pshDlg !== d) { // closed while pushing: a refusal goes to the notice line (a push that landed: the conversation's note)
    const e = d.err;
    if (!r && e) notice(() => t("push.closedFailed", { repo: p.repo, error: pushErrorText(e.code, e.message, e.params) }));
    return;
  }
  if (r) {
    const done = pushResult(r);
    if (done) { d.done = done; d.phase = "done"; d.preview = null; }
    else { d.err = { code: "push_failed", message: "" }; d.phase = "error"; }
  }
  renderPush();
  pshFocus();
}
/** What the dialog's button `act` does. */
async function pshDo(act) {
  const d = pshDlg;
  if (!d) return;
  if (act === "close") { closePush(true); return; }
  if (act === "cancel") { closePush(true); return; }
  if (act === "extensions") { closePush(false); openExtension("push"); return; }
  if (pshBusy(d)) return;
  if (act === "continue" && d.preview && d.phase === "target" && pushRetypeOk(d.preview, d.typed)) { await pshPreview({ token: d.preview.token, retype: d.typed.trim() }); return; }
  if (act === "push") { await pshPush(); return; }
  if (act === "again") await pshPreview(d.remote ? { remote: d.remote } : {});
}
/** The dialog's first look (GET: the switch, a subagent's session), then the preview. */
async function pshStart() {
  const d = pshDlg;
  if (!d) return;
  let r;
  try { r = await api(pshPath(d.sid)); } catch (err) {
    if (err.message === "unauthorized" || pshDlg !== d) return;
    d.err = { code: err.code, message: err.message, params: err.params };
    d.phase = "error";
    renderPush();
    return;
  }
  if (pshDlg !== d) return;
  if (typeof r.enabled === "boolean") takePushOn(r.enabled);
  if (r.refused === "push_subagent") { d.phase = "refused"; d.refused = "push_subagent"; }
  else if (r.enabled !== true) d.phase = "off";
  else { await pshPreview(d.remote ? { remote: d.remote } : {}); return; }
  renderPush();
  pshFocus();
}
/** Opens the dialog for the open session (`remote`: "/push upstream"'s). */
function openPush(remote) {
  if (pshDlg || !current) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  pshDlg = { opener: a && a !== document.body ? a : null, sid: current, remote: remote || "", phase: "loading", preview: null, typed: "", acks: new Set(), ctl: null, err: null, done: null, refused: "" };
  renderPush();
  $("psh-dialog").hidden = false;
  backStack.open("push", () => closePush(true));
  $("app").inert = true;
  $("psh-close").focus();
  void pshStart();
}
/**
 * Closes it; refocus: the focus goes back to where it was opened from. A request still checking is aborted (the server
 * stops its git); a preview shown is cancelled on the server (its mirror refs go). A push under way is left to finish
 * (the transcript's note tells how it went).
 */
function closePush(refocus) {
  const d = pshDlg;
  if (!d) return;
  pshDlg = null;
  if (d.phase === "checking" && d.ctl) d.ctl.abort();
  if (d.preview && d.phase !== "pushing" && d.phase !== "done") void pshCancel(d.sid, d.preview.token);
  backStack.close("push");
  $("psh-dialog").hidden = true;
  $("psh-body").replaceChildren();
  $("app").inert = false;
  syncInert();
  // (an opener redrawn meanwhile, the session row's ⋯ after the push note: the open session's ⋯, else the composer)
  const o = refocus && d.opener ? (d.opener.isConnected ? d.opener : document.querySelector("#sessions .s-row.active .s-more") || $("text")) : null;
  if (o && !o.closest("[inert]") && o.getClientRects().length) o.focus();
}
App.overlay("push", { close: () => closePush(false), closeOn: { login: 68, hashchange: 28, "open:overlay": 18, "open:menu": 18, "open:launcher": 38, "open:settings": 48, settings: 38 } });

/** "/push" (the folder's origin, else upstream), "/push origin", "/push upstream": the dialog. */
App.command("push", async (arg) => {
  const a = pushArg(arg);
  if (a.usage) return () => t("push.cmdUsage");
  openPush(a.remote);
});
App.on("sessionMenu", (menu, s) => { askPushSwitch(); menu.item({ act: "push", icon: "upload", label: "push.menu", hidden: !pushMenuShown(s), run: () => openPush() }); }, 68); // the open session's (not a subagent's), while the switch is on; not known yet: asked now, the entry follows (pushMenuFollow)
App.on("launcher", (L) => { if (current && pushOn === true && !pushIsSub()) L.act(t("push.menu"), "upload", () => openPush(), { keywords: "git push github upload branch" }); }, 68);

/** Whether the session menu of `s` has Push: the open session's, not a subagent's, while the switch is on. */
function pushMenuShown(s) { return !!s && s.id === current && pushOn === true && !pushIsSub(); }
/**
 * (Stage 3.7w) The switch became known or changed while the session menu shows: its Push entry (built hidden when the
 * menu opened, e.g. right after a page load, before GET /api/extensions answered) shows or hides at once, the menu
 * placed again; a focused entry that hides hands the focus to the first one.
 */
function pushMenuFollow() {
  const m = $("session-menu"), b = m.hidden || !m.__s ? null : m.querySelector('button[data-act="push"]');
  if (!b) return;
  const hide = !pushMenuShown(m.__s);
  if (b.hidden === hide) return;
  const had = document.activeElement === b;
  b.hidden = hide;
  if (m.__btn && m.__btn.isConnected) placeMenu(m, m.__btn);
  if (had) { const first = menuItems()[0]; if (first) first.focus(); }
}
/** Another session opened, or this one closed: the dialog goes (its preview cancelled); the switch read when not known yet. */
function pushOpened() { closePush(false); askPushSwitch(); }
function pushClosed() { closePush(false); }
function pushRelocalized() { labelPush(); renderPush(); }
App.on("sessionOpen", pushOpened, 178);
App.on("sessionClose", pushClosed, 168);
App.on("relocalize", pushRelocalized, 278);
/** The switch as now known: the menu entry and the launcher follow; an open dialog that said "off" previews now (and the other way). */
function takePushOn(on) {
  if (typeof on !== "boolean" || on === pushOn) return;
  pushOn = on;
  pushMenuFollow();
  const d = pshDlg;
  if (!d || pshBusy(d)) return;
  if (on && d.phase === "off") void pshPreview(d.remote ? { remote: d.remote } : {});
  else if (!on && (d.phase === "target" || d.phase === "ready")) { if (d.preview) void pshCancel(d.sid, d.preview.token); d.phase = "off"; d.preview = null; renderPush(); }
}
/** The "push" switch from a list of switches ({extensions: [{id, on}]}: the event's or GET /api/extensions'). */
function takePushSwitch(body) {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e) => e && e.id === "push") : null;
  if (x) takePushOn(x.on);
}
/** (Stage 3.7w) Settings > Extensions' own list (a GET or a save's answer, takeExtensions; events come to onPushSwitch): the switch from it, so a load skipped while that tab showed (loadPushSwitch) is not needed. */
function pushFromExtList(body) {
  pushSwitchSeq++;
  takePushSwitch(body);
}
/** The "push" switch changed anywhere (`event: extensions` {extensions, rev, boot}, Stage 3.2e). */
function onPushSwitch(ev) {
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  pushSwitchSeq++;
  takePushSwitch(body);
}
App.onSse("extensions", onPushSwitch, { stream: "both", order: 108 }); // the "push" switch (Stage 3.5e)
/**
 * A stream opened (the first one after a load too) or reconnected: the switch is read once (GET /api/extensions), so the
 * menu entry follows the switch after a reload or a missed event. Not while Settings > Extensions shows (that tab loads
 * the list itself at this moment, one GET: tests/e2e.test.ts): then at the next session opened (pushOpened).
 */
async function loadPushSwitch() {
  if (page === "settings" && settingsTab === "extensions") return;
  const seq = ++pushSwitchSeq;
  pushSwitchLoading = seq;
  let r;
  try { r = await api("/api/extensions"); } catch { return; } finally { if (pushSwitchLoading === seq) pushSwitchLoading = 0; }
  if (seq === pushSwitchSeq) takePushSwitch(r);
}
/**
 * (Stage 3.7w review) The switch not known yet (the first GET failed, or still runs right after a load): read it, joining
 * the GET under way (one more would only throw that one's answer away), for the session menu and a session opened.
 */
function askPushSwitch() { if (pushOn === null && !pushSwitchLoading) void loadPushSwitch(); }
App.onSse("open", loadPushSwitch, { stream: "both", order: 118 }); // the "push" switch as it is now (Stage 3.5e)
