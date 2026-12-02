// ---- fork from an answer (Stage 2.3e; adapted from pi-pocket (MIT)). An answer's Fork button opens #fork-menu: "Fork
// from here" and the "Own git worktree" option (starts as the new-session option, ownWorktree; a click toggles it for
// this fork only). POST /api/sessions/:id/fork makes a new session of the same project with this one's history through
// that answer; it opens at once. Keys and closing rules as the session menu (Esc is consumed: no Esc-Esc stop).
let forkWorktree = false;
const forkMenuItems = () => [...$("fork-menu").querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')];
function closeForkMenu(refocus) {
  const m = $("fork-menu");
  if (m.hidden) return;
  m.hidden = true;
  backStack.close("fork-menu");
  const btn = m.__btn;
  m.__btn = null;
  removeEventListener("pointerdown", forkMenuOutside, true);
  if (btn) { btn.setAttribute("aria-expanded", "false"); if (refocus && btn.isConnected) btn.focus(); }
}
function forkMenuOutside(e) { const m = $("fork-menu"); if (!m.contains(e.target) && !(m.__btn && m.__btn.contains(e.target))) closeForkMenu(false); }
App.overlay("fork-menu", { close: () => closeForkMenu(false), closeOn: { login: 17, hashchange: 27, settings: 17, "open:menu": 17, "open:overlay": 17, "open:ctx-dialog": 27, "open:launcher": 17, "open:picker": 27, "open:settings": 27 } }); // (Stage 3.4a: right after #session-menu wherever it closes; plus login and hashchange: it sits on the transcript and holds its session)
function openForkMenu(btn, entryId) {
  const m = $("fork-menu");
  if (!m.hidden && m.__btn === btn) { closeForkMenu(true); return; } // the same button again: toggle
  closeForkMenu(false); App.closeOverlays("open:overlay");
  if (!current || typeof entryId !== "number") return;
  forkWorktree = ownWorktree;
  const go = el("button");
  go.type = "button";
  go.setAttribute("role", "menuitem");
  go.dataset.act = "fork";
  go.append(icon("git-fork"), el("span", "", t("fork.here")));
  const wt = worktreeItem(forkWorktree, "fork.worktree", "fork.worktreeHint");
  m.replaceChildren(go, el("div", "menu-sep"), wt);
  m.setAttribute("aria-label", t("fork.menu"));
  m.__btn = btn; m.__sid = current; m.__entry = entryId;
  m.hidden = false;
  backStack.open("fork-menu", () => closeForkMenu(false));
  placeForkMenu(m, btn); // position:fixed under the button, kept inside the viewport
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", forkMenuOutside, true);
  go.focus();
}
$("fork-menu").addEventListener("keydown", (e) => menuKeys(e, forkMenuItems(), closeForkMenu));
$("fork-menu").addEventListener("click", (e) => {
  const b = e.target.closest('[role="menuitem"], [role="menuitemcheckbox"]'), m = $("fork-menu");
  if (!b) return;
  if (b.dataset.act === "worktree") { forkWorktree = !forkWorktree; b.setAttribute("aria-checked", String(forkWorktree)); return; }
  if (b.dataset.act === "models") { showResendModels(b); return; }
  const sid = m.__sid, entryId = m.__entry;
  closeForkMenu(false);
  if (!sid) return;
  if (b.dataset.act === "fork") { forkFrom(sid, entryId, forkWorktree); return; }
  // resend (Stage 2.3f): this session's model (same) or the one picked from the list (model)
  const pick = b.dataset.act === "model" ? (modelRows || []).find((x) => modelKey(x.provider, x.id) === b.dataset.key) : undefined;
  if (b.dataset.act === "same" || pick) {
    resendFrom(sid, { entryId, ...(pick ? { model: { provider: pick.provider, modelId: pick.id } } : {}) }, forkWorktree)
      .catch((err) => { if (!loggedOut(err)) notice(() => t("resend.failed", { error: requestErrorText(err.code, err.message, err.params) })); });
  }
});
/** (Stage 7.1b, D378) On a touch screen, after the keyboard moved or the log scrolled: next to its button again (app.js followOpener). */
function followForkMenu() {
  const m = $("fork-menu");
  if (!m.hidden) followOpener(m.__btn, () => placeForkMenu(m, m.__btn), () => closeForkMenu(false));
}
$("log").addEventListener("scroll", () => { if (coarse.matches) followForkMenu(); else closeForkMenu(false); }, { passive: true });
onViewportResize(() => closeForkMenu(false), followForkMenu);
/**
 * Fork session `sid` at its answer `entryId` and open the fork. With the worktree option, a project that cannot have a
 * worktree (400 worktree_unavailable) gets a fork without one instead, and an info notice says why (as postSession).
 */
async function forkFrom(sid, entryId, worktree) {
  const body = (wt) => JSON.stringify(wt ? { entryId, worktree: true } : { entryId });
  let r;
  try {
    try { r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(worktree) }); } catch (err) {
      if (!worktree || err.code !== "worktree_unavailable") throw err;
      notice(() => t("fork.fallback", { error: requestErrorText(err.code, err.message, err.params) }), "info");
      r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(false) });
    }
  } catch (err) {
    if (loggedOut(err)) return;
    notice(() => t("fork.failed", { error: requestErrorText(err.code, err.message, err.params) }));
    return;
  }
  const id = String(r.id), src = knownSessions().find((x) => x.id === sid);
  if (r.projectId) sessionProjects[id] = r.projectId;
  if (r.worktree) sessionWorktrees[id] = r.worktree;
  // no title here: while the source is listed its row names it; once it is not, /state says (title, or gone)
  if (r.forkedFrom) sessionForks[id] = { ...r.forkedFrom };
  setDrawer(false); leaveSettings();
  openSession(r.id, src ? `${sessionTitle(src.title)} (fork)` : undefined);
  if (Array.isArray(r.skipped) && r.skipped.length) notice(() => t("worktree.skipped", { count: r.skipped.length }), "info");
  refreshSessions().catch(() => {});
  return id;
}

// ---- send a message again in a new session (Stage 2.3f; adapted from pi-pocket (MIT) sheets/message.js). A user
// message's Resend button, and Retry on an answer's error / cut-off note (the server resends the message before that
// answer), open #fork-menu with: this model, "Another model…" (expands the model list in place; not while the model is
// pinned), and the "Own git worktree" option. The Edit button opens #ctx-dialog with the text and the same option
// (starting as the new-session one, ownWorktree). POST /api/sessions/:id/resend makes the new session, which opens at once.
function openResendMenu(btn, entryId, retry) {
  const m = $("fork-menu");
  if (!m.hidden && m.__btn === btn) { closeForkMenu(true); return; } // the same button again: toggle
  closeForkMenu(false); App.closeOverlays("open:overlay");
  if (!current || typeof entryId !== "number") return;
  forkWorktree = ownWorktree;
  const c = chipRef();
  const item = (act, ic, label) => {
    const b = el("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.dataset.act = act;
    b.append(icon(ic), el("span", "", label));
    return b;
  };
  const same = item("same", "rotate-ccw", t(retry ? "resend.sameRetry" : "resend.same", { model: c.ref ? modelRefLabel(c.ref, modelRows) : t("model.unset") }));
  const kids = [same];
  if (!chipRef().pinned) kids.push(item("models", "sparkle", t("resend.other"))); // data-act="models"
  const wt = worktreeItem(forkWorktree, "fork.worktree", "fork.worktreeHint");
  m.replaceChildren(...kids, el("div", "menu-sep"), wt);
  m.setAttribute("aria-label", t(retry ? "resend.retryMenu" : "resend.menu"));
  m.__btn = btn; m.__sid = current; m.__entry = entryId;
  m.hidden = false;
  backStack.open("fork-menu", () => closeForkMenu(false));
  placeForkMenu(m, btn);
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", forkMenuOutside, true);
  same.focus();
  loadModels().catch(() => {}); // the list "Another model…" shows (cached 30 s)
}
/** "Another model…": the configured models other than this session's, as menu items in its place (the menu scrolls). */
function showResendModels(b) {
  const m = $("fork-menu"), c = chipRef();
  const fill = () => {
    if (!b.isConnected) return;
    const others = (modelRows || []).filter((x) => !(c.ref && x.provider === c.ref.provider && x.id === c.ref.modelId));
    // favorites (Stage 2.5s) first, server order otherwise
    const fav = new Set(favoritesState), starred = (x) => fav.has(modelKey(x.provider, x.id));
    const rows = [...others.filter(starred), ...others.filter((x) => !starred(x))];
    const items = rows.map((x) => {
      const o = el("button", "rs-model");
      o.type = "button";
      o.setAttribute("role", "menuitem");
      o.dataset.act = "model";
      o.dataset.key = modelKey(x.provider, x.id);
      o.append(el("span", "rs-name", x.name || x.id), el("span", "rs-prov", x.provider));
      return o;
    });
    if (!items.length) { const p = el("p", "rs-empty", t("model.empty")); b.replaceWith(p); return; }
    b.replaceWith(...items);
    items[0].focus();
    placeForkMenu(m, m.__btn);
  };
  if (modelRows) fill(); else loadModels().then(fill, () => {});
}
/** #fork-menu under its button (position:fixed), kept inside the viewport; upwards when there is no room below. */
function placeForkMenu(m, btn) {
  if (btn) placeUnder(m, btn.getBoundingClientRect(), "left");
}
/**
 * POST /resend for session `sid` (body: entryId, text?, model?) and open the new session; one requestId per action (a
 * repeated request finds its fork). With the worktree option, a project that cannot have a worktree (400
 * worktree_unavailable) gets a session without one, and an info notice says why (as forkFrom). Errors are thrown.
 */
async function resendFrom(sid, body, worktree) {
  const requestId = `resend:${uuid()}`;
  const post = (wt) => api(`/api/sessions/${sid}/resend`, { method: "POST", body: JSON.stringify({ ...body, requestId, ...(wt ? { worktree: true } : {}) }) });
  let r;
  try { r = await post(worktree); } catch (err) {
    if (!worktree || err.code !== "worktree_unavailable") throw err;
    notice(() => t("resend.fallback", { error: requestErrorText(err.code, err.message, err.params) }), "info");
    r = await post(false);
  }
  const id = String(r.id);
  if (r.projectId) sessionProjects[id] = r.projectId;
  if (r.worktree) sessionWorktrees[id] = r.worktree;
  if (r.forkedFrom) sessionForks[id] = { ...r.forkedFrom };
  setDrawer(false); leaveSettings();
  openSession(id);
  if (Array.isArray(r.skipped) && r.skipped.length) notice(() => t("worktree.skipped", { count: r.skipped.length }), "info");
  else notice(() => t("resend.opened"), "info");
  refreshSessions().catch(() => {});
  return id;
}
/**
 * Edit: the message's text in #ctx-dialog; its send makes the new session with the edited text (resendFrom). The
 * dialog's option is "Own git worktree" for this edit (starts as the new-session option, ownWorktree, as the menus).
 */
function editAndResend(sid, entryId, text) {
  if (!sid || typeof entryId !== "number") return;
  openCtxDialog({
    title: () => t("resend.editTitle"),
    lead: () => [["", t("resend.editLead")]],
    label: () => t("resend.edit"),
    ok: () => t("resend.editSend"),
    max: 200000, text: text || "",
    option: { label: () => t("fork.worktree"), hint: () => t("fork.worktreeHint"), checked: ownWorktree },
    submit: async (value, worktree) => {
      try { await resendFrom(sid, { entryId, text: value }, worktree); } catch (err) { return cxFailed(err); }
    },
  });
}
/**
 * The lineage of a fork whose source is in no list (deleted since, or older than the lists): /state says. One request
 * at a time per fork; a failed one is asked again on the next sync. Its answer is `asked`: final for an unlisted source.
 */
const lineageAsked = new Set();
function lookupLineage(id) {
  if (lineageAsked.has(id)) return;
  lineageAsked.add(id);
  api(`/api/sessions/${id}/state`).then((r) => {
    lineageAsked.delete(id);
    if (r && r.forkedFrom) sessionForks[id] = { ...r.forkedFrom, asked: true };
    if (current === id) syncForked();
  }, () => { lineageAsked.delete(id); });
}
/**
 * The line above the transcript of a fork: "Forked from “<title>”", a link to the source (#<id>), or "Forked from a
 * deleted session". From the row (or sessionForks: the fork's POST answer, /state); the title from the source's row.
 */
function syncForked(state) {
  const box = $("forked"), id = current;
  // a /state answer given while the source was listed says nothing of a later delete (the source leaving the lists)
  if (id && state && state.forkedFrom) sessionForks[id] = { ...state.forkedFrom, asked: !knownSessions().some((x) => x.id === state.forkedFrom.sessionId) };
  const row = id ? knownSessions().find((x) => x.id === id) : undefined;
  const f = id ? (row && row.forkedFrom) || sessionForks[id] : null;
  if (!f || !f.sessionId) { if (!box.hidden) { box.hidden = true; box.replaceChildren(); box.__sig = ""; } return; }
  const cached = sessionForks[id] && sessionForks[id].sessionId === f.sessionId ? sessionForks[id] : null;
  const src = knownSessions().find((x) => x.id === f.sessionId);
  if (!src && !(cached && (cached.asked || cached.gone))) lookupLineage(id);
  const gone = !src && !!(cached && cached.gone);
  const title = src ? sessionTitle(src.title) : cached && typeof cached.title === "string" ? sessionTitle(cached.title) : `#${f.sessionId}`;
  const sig = I18N.locale() + JSON.stringify([id, f.sessionId, title, gone]);
  if (box.__sig === sig && !box.hidden) return;
  box.__sig = sig;
  const line = el("div", "forked-line");
  line.append(icon("git-fork"));
  if (gone) line.append(el("span", "", t("fork.fromGone")));
  else {
    const a = el("a", "forked-link", t("fork.from", { title }));
    a.href = `#${f.sessionId}`;
    line.append(a);
  }
  box.replaceChildren(line);
  box.hidden = false;
}
App.on("state", syncForked, 20);
App.on("sessionOpen", () => syncForked(), 130); // (the new session's line, or none, until its state arrives)
App.on("sessionClose", () => syncForked(), 100);
