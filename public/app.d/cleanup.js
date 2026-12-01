"use strict";
// ---- cleanup (Stage 6.0k, D333; after pi-pocket (MIT) 0.30.0 6e1ba440 · a602728b): what a delete loses with a worktree.
// A session in its own git worktree loses the folder when it is deleted (src/worktrees.ts removeWorktree, forced): its
// uncommitted changes and the files git ignores, env files among them, go with it. The delete confirmation says so
// before Delete (hook deleteConfirm 6: GET /api/sessions/:id/worktree, looked at in the project's sandbox or on its SSH
// host), and a project delete's says it for all its sessions (settings-projects.js deleteProject: GET
// /api/cleanup/worktrees?project=). Delete still deletes (the user's decision): the lines warn, they do not refuse. A
// confirmation waits CLEANUP_WAIT_MS for the answer, then opens with a "checking" line that the answer redraws
// (renderConfirm); a look that failed or a part that could not be checked says so (never "nothing").
// Stage 6.0l (D334; after pi-pocket (MIT) 0.30.0 #367 8b5f6197 · 87252bef): the archived sessions' cleanup, a modal
// sheet (Settings > Projects' card, hook settingsTab 26; the launcher, 86): the archived sessions not used for 7, 30 or
// 90 days or any (GET /api/cleanup?days=: the oldest first, at most 500, each worktree's look and size, measured in the
// project's sandbox), their worktrees only or the sessions too (POST /api/cleanup {ids, mode}, CLEANUP_BATCH at a
// time: the progress between them). The question is asked in the sheet (confirmDanger would close it): how many, how
// many worktrees and their size, and what goes with them (the delete's lines, D333); the plan is asked again after.
const { cleanupSessionLines, cleanupTotalLines, CLEANUP_AGES, CLEANUP_AGE_FIRST, cleanupPlanView, cleanupRowMarks, cleanupBatches } = window.PiaynLib;
/** How long a confirmation waits for the worktree's answer before it opens (deleteConfirm's own limit is 1.5 s). */
const CLEANUP_WAIT_MS = 1200;
/**
 * A look for a confirmation: GET `path`; me.r is undefined until it answers, then its body (false: the error `absent`
 * — the session has no worktree after all; null: another failure), and the open confirmation is drawn again.
 */
function cleanupAsk(path, absent) {
  const me = { r: undefined };
  me.done = api(path).then((r) => { me.r = r; }, (err) => { me.r = absent && err && err.code === absent ? false : null; }).then(() => { renderConfirm(); });
  return me;
}
/** The look's answer, or CLEANUP_WAIT_MS, whichever comes first. */
const cleanupSoon = (me) => Promise.race([me.done, new Promise((r) => setTimeout(r, CLEANUP_WAIT_MS))]);
const cleanupLine = ([cls, key, params]) => [cls, t(key, params)];
/** A session in its own worktree: three line slots (what goes with the folder), each a line or none, as the look says. */
function cleanupDeleteLines(s, add) {
  if (!(s && s.worktree && s.worktree.branch)) return;
  const me = cleanupAsk(`/api/sessions/${encodeURIComponent(s.id)}/worktree`, "no_worktree"), soon = cleanupSoon(me);
  for (let i = 0; i < 3; i++) add(soon.then(() => () => { const l = cleanupSessionLines(me.r)[i]; return l ? cleanupLine(l) : null; }));
}
App.on("deleteConfirm", cleanupDeleteLines, 6);
/** A project delete's look (deleteProject): every session's worktree, added up. */
function cleanupProjectAsk(pid) { return cleanupAsk(`/api/cleanup/worktrees?project=${encodeURIComponent(pid)}`); }
/** Its lines, drawn again when the answer comes. */
function cleanupProjectLines(me) { return cleanupTotalLines(me.r).map(cleanupLine); }

// ---- the archived sessions' cleanup sheet (Stage 6.0l, D334)
/**
 * The open sheet: {opener, days, plan (undefined: asking, null: failed), err, step ("list" | "ask" | "run"), mode
 * ("worktrees" | "sessions": what the question is about), progress {done, total}, result {mode, done, stayed, err?}}
 * or null.
 */
let cu = null;
function cuBuild() {
  const { box, back, panel } = sheetFrame({ id: "cu-sheet", box: "cu-board", panel: "cu-pnl", tag: "section", title: "cu-title", focusable: true });
  const head = el("div", "cu-head");
  const title = el("h2", "cf-title cu-title");
  title.id = "cu-title";
  title.append(icon("archive"), el("span", "cu-title-text"));
  const close = el("button", "icon-btn cu-close");
  close.id = "cu-close";
  close.type = "button";
  close.append(icon("x"));
  close.onclick = () => closeCleanup(true);
  head.append(title, close);
  const lead = el("p", "cu-lead");
  lead.id = "cu-lead";
  const body = el("div", "cu-body");
  body.id = "cu-body";
  panel.append(head, lead, body);
  document.body.append(box);
  back.onclick = () => { if (!cu || cu.step !== "run") closeCleanup(true); };
  box.addEventListener("keydown", (e) => {
    if (!cu || e.isComposing) return;
    if (e.key === "Tab") { trapTab(e, [...panel.querySelectorAll("button:not([disabled])")].filter((n) => n.getClientRects().length)); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (cu.step === "ask") cuStep("list"); else if (cu.step !== "run") closeCleanup(true); }
  });
}
cuBuild();
function cuLabel() {
  if (!cu) return;
  document.querySelector("#cu-title .cu-title-text").textContent = t("cleanup.title");
  $("cu-close").setAttribute("aria-label", t("cleanup.close"));
  $("cu-close").title = t("cleanup.close");
  $("cu-lead").textContent = t("cleanup.lead");
}
/** The sheet opens on CLEANUP_AGE_FIRST days and asks for its plan. */
function openCleanup() {
  if (cu) return;
  cu = { opener: sheetOpener(), days: CLEANUP_AGE_FIRST, plan: undefined, err: null, step: "list", mode: null, progress: null, result: null };
  sheetShow($("cu-sheet"), "cleanup", () => closeCleanup(true));
  cuLabel();
  cuRender();
  document.querySelector("#cu-sheet .cu-pnl").focus();
  void cuLoad(cu);
}
function closeCleanup(refocus) {
  if (!cu) return;
  const { opener } = cu;
  cu = null;
  sheetHide($("cu-sheet"), "cleanup", () => $("cu-body").replaceChildren());
  if (refocus) focusBack(opener);
}
App.overlay("cleanup", { close: () => closeCleanup(), closeOn: { login: 86, hashchange: 46, "open:overlay": 46, "open:launcher": 56, "open:settings": 56, settings: 66 } });
/** The plan for the sheet `me`'s age (an answer for another age, or a closed sheet's, is dropped). */
async function cuLoad(me) {
  const days = me.days;
  me.plan = undefined;
  me.err = null;
  cuRender();
  try {
    const r = await api(`/api/cleanup?days=${days}`);
    if (cu !== me || me.days !== days) return;
    me.plan = r;
  } catch (err) {
    if (cu !== me || me.days !== days || loggedOut(err)) return;
    me.plan = null;
    me.err = err;
  }
  cuRender();
}
function cuStep(step, mode) {
  if (!cu) return;
  cu.step = step;
  if (mode) cu.mode = mode;
  cuRender();
  const f = step === "ask" ? $("cu-no") : document.querySelector(`#cu-body [data-cu="${cu.mode || ""}"]`);
  if (f) f.focus(); else document.querySelector("#cu-sheet .cu-pnl").focus();
}
const cuP = (cls, text) => el("p", `cu-note${cls ? ` ${cls}` : ""}`, text);
function cuButton(text, cls, run, key) {
  const b = el("button", cls, text);
  b.type = "button";
  if (key) b.dataset.cu = key;
  b.onclick = run;
  return b;
}
/** One session's row: its title, project and last use, its worktree's branch and size and what it holds. */
function cuRow(s) {
  const li = el("li", "cu-row");
  li.dataset.id = s.id;
  const p = projectById(s.projectId);
  li.append(el("span", "cu-name", sessionTitle(s.title)), el("span", "cu-meta", [p ? projectLabel(p) : "", relTime(s.updatedAt)].filter(Boolean).join(" · ")));
  if (s.worktree) {
    const w = el("span", "cu-wt");
    w.append(icon("git-branch"), el("span", "cu-branch", s.worktree.branch), el("span", "cu-size", s.worktree.bytes === null || s.worktree.bytes === undefined ? t("cleanup.sizeNA") : formatBytes(s.worktree.bytes)));
    for (const [cls, key, params] of cleanupRowMarks(s)) w.append(el("span", `cu-badge ${cls}`, t(key, params)));
    li.append(w);
  }
  return li;
}
function cuRender() {
  if (!cu) return;
  const box = $("cu-body"), own = keepFocus(box, "cu"), seg = keepFocus(box, "uiKey"), out = [];
  const busy = cu.step === "run";
  const age = el("div", "cu-age");
  age.append(el("span", "cu-age-label", t("cleanup.age")), uiSeg("cu-days", t("cleanup.age"), CLEANUP_AGES.map((d) => [d, d ? t("cleanup.days", { count: d }) : t("cleanup.any")]), cu.days, (d) => { cu.days = d; cu.step = "list"; cu.result = null; void cuLoad(cu); }, busy || cu.step === "ask"));
  out.push(age);
  if (cu.result) {
    const r = cu.result;
    out.push(cuP("cu-done", t(r.mode === "worktrees" ? "cleanup.doneWorktrees" : "cleanup.doneSessions", { count: r.done.length })));
    if (r.stayed.length) out.push(cuP("cf-warn", t("cleanup.stayed", { count: r.stayed.length })));
    if (r.err) out.push(cuP("cu-error", t("cleanup.runFailed", { error: requestErrorText(r.err.code, r.err.message, r.err.params) })));
  }
  if (cu.plan === undefined && !busy) out.push(cuP("", t("cleanup.loading")));
  else if (cu.plan === null) out.push(cuP("cu-error", t("cleanup.loadFailed", { error: requestErrorText(cu.err && cu.err.code, cu.err && cu.err.message, cu.err && cu.err.params) })));
  else if (cu.plan) {
    const v = cleanupPlanView(cu.plan);
    if (!v.sessions.length) out.push(cuP("", t("cleanup.none")));
    else {
      out.push(cuP("cu-sum", t("cleanup.summary", { count: v.sessions.length })));
      if (v.worktreeIds.length) out.push(cuP("", t("cleanup.worktrees", { count: v.worktreeIds.length, size: formatBytes(v.bytes) })));
      for (const [cls, text] of cleanupTotalLines(v.totals).filter((l) => l[0] === "cf-warn").map(cleanupLine)) out.push(cuP(cls, text));
      if (v.bytesUnknown) out.push(cuP("", t("cleanup.sizeUnknown", { count: v.bytesUnknown })));
      if (v.more) out.push(cuP("", t("cleanup.more", { count: v.sessions.length })));
      const ul = el("ul", "cu-list");
      ul.setAttribute("aria-label", t("cleanup.title"));
      ul.append(...v.sessions.map(cuRow));
      out.push(ul);
      out.push(cuActs(v));
    }
  }
  if (busy && cu.progress) out.push(cuP("cu-progress", t("cleanup.running", { done: cu.progress.done, total: cu.progress.total })));
  box.replaceChildren(...out);
  if (!own({ scroll: false })) seg({ scroll: false });
}
/** The two ways, or the question about one (asked here: confirmDanger would close the sheet), or nothing while one runs. */
function cuActs(v) {
  const acts = el("div", "cu-acts");
  if (cu.step === "run") return acts;
  if (cu.step === "ask") {
    const wts = cu.mode === "worktrees", ask = el("div", "cu-ask");
    ask.setAttribute("role", "group");
    ask.setAttribute("aria-label", t("cleanup.title"));
    ask.append(cuP("cf-warn", wts ? t("cleanup.askWorktrees", { count: v.worktreeIds.length, size: formatBytes(v.bytes) }) : t("cleanup.askSessions", { count: v.ids.length })));
    for (const [cls, text] of cleanupTotalLines(v.totals).map(cleanupLine)) ask.append(cuP(cls, text));
    const row = el("div", "cu-ask-acts"), no = cuButton(t("cleanup.cancel"), "btn btn-outline", () => cuStep("list"));
    no.id = "cu-no";
    row.append(no, cuButton(t(wts ? "cleanup.yesWorktrees" : "cleanup.yesSessions"), "btn sp-danger", () => void cuRun(cu.mode), "yes"));
    ask.append(row);
    acts.append(ask);
    return acts;
  }
  const rm = cuButton(t("cleanup.removeWorktrees", { count: v.worktreeIds.length }), "btn btn-outline", () => cuStep("ask", "worktrees"), "worktrees");
  rm.disabled = !v.worktreeIds.length;
  acts.append(rm, cuButton(t("cleanup.deleteSessions", { count: v.ids.length }), "btn sp-danger", () => cuStep("ask", "sessions"), "sessions"));
  return acts;
}
/** The run: the plan's sessions (Remove worktrees: those with one), CLEANUP_BATCH a request; then the lists and the plan again. */
async function cuRun(mode) {
  const me = cu;
  if (!me || !me.plan || me.step === "run") return;
  const v = cleanupPlanView(me.plan), ids = mode === "worktrees" ? v.worktreeIds : v.ids;
  const result = { mode, done: [], stayed: [], err: null };
  me.step = "run";
  me.result = null;
  me.progress = { done: 0, total: ids.length };
  cuRender();
  for (const batch of cleanupBatches(ids)) {
    // (the open session among them: its own `gone` shows no notice, as a delete from its menu)
    const open = mode === "sessions" && current && batch.includes(String(current)) ? current : null;
    if (open) deleting = open;
    try {
      const r = await api("/api/cleanup", { method: "POST", body: JSON.stringify({ ids: batch, mode }) });
      result.done.push(...(Array.isArray(r.done) ? r.done.map(String) : []));
      result.stayed.push(...(Array.isArray(r.stayed) ? r.stayed : []));
    } catch (err) {
      if (loggedOut(err)) return;
      result.err = err;
      break;
    } finally { if (open && deleting === open) deleting = null; }
    me.progress = { done: me.progress.done + batch.length, total: ids.length };
    if (cu === me) cuRender();
  }
  if (mode === "sessions") { for (const id of result.done) forgetSession(id, false); renderSessions(); }
  refreshSessions().catch(() => {});
  if (cu !== me) return;
  me.step = "list";
  me.progress = null;
  me.result = result;
  await cuLoad(me);
  const f = document.querySelector("#cu-body .cu-acts button:not([disabled])");
  if (cu === me) (f || document.querySelector("#cu-sheet .cu-pnl")).focus();
}
App.on("relocalize", () => { cuLabel(); cuRender(); cuCardText(); }, 306);

// ---- its ways in: Settings > Projects' card (under the projects), the launcher
function cuCardText() {
  const card = $("cu-card");
  if (!card) return;
  card.querySelector(".card-title").textContent = t("cleanup.cardTitle");
  card.querySelector(".cu-card-hint").textContent = t("cleanup.cardHint");
  card.querySelector(".cu-open span").textContent = t("cleanup.open");
  cuHomesRender();
}

// ---- (Stage 6.5o, D354) the old per-project HOME folders ($PIAYN_HOME/homes/<project id>, from before 6.4): a line and
// a button on the same card while there are any (GET /api/cleanup/homes), deleted after a confirmation (POST)
let cuHomes = null; // {folders, bytes (null: not known)}, or null (not asked yet, or the ask failed)
async function cuHomesLoad() {
  try { cuHomes = await api("/api/cleanup/homes"); } catch (err) { if (loggedOut(err)) return; cuHomes = null; }
  cuHomesRender();
}
const cuHomesSize = (h) => (h && typeof h.bytes === "number" ? formatBytes(h.bytes) : t("cleanup.sizeNA"));
function cuHomesRender() {
  const box = $("cu-homes");
  if (!box) return;
  const n = cuHomes && Number.isInteger(cuHomes.folders) ? cuHomes.folders : 0;
  box.hidden = !n;
  if (!n) return;
  box.querySelector(".cu-homes-line").textContent = t("cleanup.homesLine", { count: n, size: cuHomesSize(cuHomes) });
  box.querySelector(".cu-homes-del span").textContent = t("cleanup.homesDelete");
}
async function cuHomesDelete() {
  const h = cuHomes;
  if (!h || !h.folders) return;
  const ok = await confirmDanger({
    title: () => t("cleanup.homesAskTitle"),
    body: () => [["cf-warn", t("cleanup.homesAskBody", { count: h.folders, size: cuHomesSize(h) })]],
    ok: () => t("cleanup.homesYes"),
    cancel: () => t("cleanup.cancel"),
  });
  if (!ok) return;
  try {
    const r = await api("/api/cleanup/homes", { method: "POST", body: "{}" });
    const removed = Number(r && r.removed) || 0, failed = Number(r && r.failed) || 0;
    if (failed) setSpMsg(() => t("cleanup.homesPartly", { count: removed, failed }), "error");
    else setSpMsg(() => t("cleanup.homesDone", { count: removed }), "ok");
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => t("cleanup.homesFailed", { error: requestErrorText(err.code, err.message, err.params) }), "error");
  }
  await cuHomesLoad();
}
function cuCard(tab) {
  if (tab !== "projects" || $("cu-card")) return;
  const list = $("sp-list");
  if (!list || !list.parentNode) return;
  const card = el("section", "card st-card cu-card");
  card.id = "cu-card";
  card.setAttribute("aria-labelledby", "cu-card-title");
  const h = el("h3", "card-title");
  h.id = "cu-card-title";
  const b = el("button", "btn btn-outline cu-open");
  b.id = "cu-open";
  b.type = "button";
  b.append(icon("archive"), el("span"));
  b.onclick = () => openCleanup();
  const homes = el("div", "cu-homes");
  homes.id = "cu-homes";
  homes.hidden = true;
  const hb = el("button", "btn btn-outline cu-homes-del");
  hb.id = "cu-homes-del";
  hb.type = "button";
  hb.append(icon("folder"), el("span"));
  hb.onclick = () => void cuHomesDelete();
  homes.append(el("p", "field-hint cu-homes-line"), hb);
  card.append(h, el("p", "field-hint cu-card-hint"), b, homes);
  list.after(card);
  cuCardText();
  void cuHomesLoad();
}
App.on("settingsTab", cuCard, 26);
App.on("launcher", (L) => L.act(t("cleanup.title"), "archive", () => { leaveSettings(); openCleanup(); }, { keywords: "clean up cleanup archived sessions worktrees delete disk space" }), 86);
