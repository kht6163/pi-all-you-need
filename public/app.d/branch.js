// ---- branch picker (Stage 3.1e; adapted from pi-pocket (MIT) web/sheets/branch.js): the header's branch pill (and
// the session menu, the project header menu, the launcher) opens a modal with the session folder's local branches
// (GET /api/sessions/:id/branches): a filter, the current branch first, branches checked out in another worktree shown
// but not pickable (with where), and a row that makes a new branch from HEAD when the typed name is none. Picking one
// POSTs the switch; the server writes the transcript note (the model sees it) and every open stream brings the new
// branch to the pill. A session without a worktree switches the project folder: the picker says how many other sessions
// work there; a worktree shared with subagents, how many share it (Stage 3.2i). Esc, Back, the backdrop and Close close it (an overlay: App.overlay); rows: lib.d/branch.js branchRows.
// Stage 3.2c: the current branch's row shows its upstream and ahead / behind (GET's upstream, local refs only), and the
// "/branch [name | -c name]" slash command opens it or switches without it (App.command below).
let bp = null; // { sid, opener, list, error, rows, i, seq, working, busy, branch } while the picker shows

/** The picker's DOM, built once at load (no HTML parsing): a modal like the launcher's, outside #app (made inert). */
function buildBranchPicker() {
  const box = el("div", "confirm launcher branch-picker");
  box.id = "branch-picker";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  back.id = "bp-backdrop";
  const panel = el("div", "cf-panel ln-panel bp-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "bp-title");
  const head = el("div", "bp-head");
  const title = el("h2", "cf-title bp-title");
  title.id = "bp-title";
  title.append(icon("git-branch"), el("span", "bp-title-text"));
  const close = el("button", "icon-btn bp-close");
  close.id = "bp-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, close);
  const search = el("div", "ln-search");
  const q = el("input", "ln-q");
  q.id = "bp-q";
  q.type = "search";
  q.autocomplete = "off";
  q.spellcheck = false;
  q.maxLength = 200;
  q.setAttribute("enterkeyhint", "go");
  q.setAttribute("role", "combobox");
  q.setAttribute("aria-expanded", "true");
  q.setAttribute("aria-controls", "bp-list");
  q.setAttribute("aria-autocomplete", "list");
  search.append(icon("search"), q);
  const warn = el("div", "bp-warn");
  warn.id = "bp-warn";
  warn.setAttribute("role", "status");
  const list = el("ul", "ln-list bp-list");
  list.id = "bp-list";
  list.setAttribute("role", "listbox");
  const msg = el("p", "bp-msg");
  msg.id = "bp-msg";
  msg.setAttribute("role", "alert");
  msg.hidden = true;
  panel.append(head, search, warn, list, msg);
  box.append(back, panel);
  document.body.append(box);
  // the pill becomes a button for the picker (its text and title stay syncWorktreePill's)
  const pill = $("wt-pill");
  pill.classList.add("bp-pill");
  pill.setAttribute("role", "button");
  pill.setAttribute("aria-haspopup", "dialog");
  pill.tabIndex = 0;
  const hint = el("span", "bp-hint");
  hint.id = "bp-hint";
  hint.hidden = true;
  pill.append(hint);
  pill.setAttribute("aria-describedby", "bp-hint");
}
buildBranchPicker();

/** The static texts (the title, the field, Close, the pill's hint), again on a language switch. */
function labelBranchPicker() {
  document.querySelector("#bp-title .bp-title-text").textContent = t("branch.title");
  $("bp-q").placeholder = t("branch.placeholder");
  $("bp-q").setAttribute("aria-label", t("branch.placeholder"));
  $("bp-list").setAttribute("aria-label", t("branch.list"));
  $("bp-close").setAttribute("aria-label", t("branch.close"));
  $("bp-close").title = t("branch.close");
  $("bp-hint").textContent = t("branch.menu");
}
labelBranchPicker();

/** Can the open session's branch be switched from here? (it shows a branch: its folder is in git) */
const branchPickable = () => !!current && !$("wt-pill").hidden;
/** Does the open session work in its own worktree? (its list row, else what its creation or /state said, as the pill) */
function openInWorktree() { const e = current ? knownSessions().find((s) => s.id === current) : undefined; return !!(e ? e.worktree : current && sessionWorktrees[current]); }

/** The warning lines: whose folder switches, uncommitted changes, a working session; then the list. */
function renderBranchPicker() {
  if (!bp) return;
  const L = bp.list, lines = [];
  if (L && L.folder === "root") lines.push(["bp-shared", L.shared ? t("branch.shared", { count: L.shared }) : t("branch.sharedNone")]);
  if (L && L.folder === "worktree") lines.push(L.shared ? ["bp-shared", t("branch.sharedWorktree", { count: L.shared })] : ["bp-own", t("branch.ownWorktree")]); // (shared: its owner and subagents, Stage 3.2i)
  if (L && L.changed > 0) lines.push(["bp-dirty", t("branch.dirty", { count: L.changed })]);
  if (busy) lines.push(["bp-busy", t("branch.busy")]);
  $("bp-warn").replaceChildren(...lines.map(([cls, text]) => el("p", cls, text)));
  $("bp-warn").hidden = !lines.length;
  const { rows, first } = window.PiaynLib.branchRows(L, $("bp-q").value);
  bp.rows = rows;
  if (!(bp.i >= 0 && bp.i < rows.length && !rows[bp.i].block)) bp.i = first;
  const out = [];
  rows.forEach((r, i) => {
    const li = el("li", "ln-opt bp-opt");
    li.id = `bp-opt-${i}`;
    li.dataset.i = String(i);
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === bp.i));
    const body = el("span", "ln-text");
    if (r.kind === "create") {
      const from = L && L.head ? (L.head.branch || L.head.detached || "") : "";
      li.classList.add("bp-create");
      li.append(icon("plus"));
      body.append(el("span", "ln-label", t("branch.create", { name: r.name, from })));
    } else {
      const b = r.branch;
      li.append(icon(b.current ? "check" : "git-branch"));
      const name = el("span", "ln-label bp-name", b.name);
      name.title = b.name; // (a long name wraps on a phone; the whole name on hover too)
      body.append(name);
      const detail = r.block ? t(r.block.key, r.block.params) : [b.subject || "", b.at ? window.PiaynLib.relTime(b.at) : ""].filter(Boolean).join(" · ");
      if (detail) body.append(el("span", "ln-detail", detail));
      const track = b.current ? window.PiaynLib.branchTrack(L) : null; // its upstream, as of the last fetch (Stage 3.2c)
      if (track) { const line = el("span", "ln-detail bp-track", t(track.key, track.params)); line.title = t("branch.trackHint"); body.append(line); }
      if (b.current) li.classList.add("bp-current");
      if (r.block) { li.classList.add("bp-blocked"); li.setAttribute("aria-disabled", "true"); }
    }
    li.append(body);
    if (r.kind === "branch" && r.branch.current) li.append(el("span", "ln-kind", t("branch.current")));
    out.push(li);
  });
  if (!L) out.push(el("li", "ln-empty", bp.error ? "" : t("branch.loading")));
  else if (!rows.length) out.push(el("li", "ln-empty", t("branch.empty")));
  if (L && L.more > 0) out.push(el("li", "ln-empty bp-more", t("branch.more", { count: L.more })));
  for (const li of out) if (!li.getAttribute("role")) li.setAttribute("role", "presentation");
  $("bp-list").replaceChildren(...out);
  $("bp-list").setAttribute("aria-busy", String(!!bp.working));
  const m = bp.error || "";
  $("bp-msg").textContent = m;
  $("bp-msg").hidden = !m;
  syncBranchActive();
}
function syncBranchActive() {
  if (!bp) return;
  for (const li of $("bp-list").querySelectorAll(".bp-opt")) li.setAttribute("aria-selected", String(Number(li.dataset.i) === bp.i));
  const on = bp.i >= 0 ? $(`bp-opt-${bp.i}`) : null;
  if (on) { $("bp-q").setAttribute("aria-activedescendant", on.id); on.scrollIntoView({ block: "nearest" }); }
  else $("bp-q").removeAttribute("aria-activedescendant");
}
/** (Re)reads the list; only the newest read for the same session lands. keepError: a refusal shown stays (a pick's). */
async function loadBranches({ keepError = false } = {}) {
  if (!bp) return;
  const seq = ++bp.seq, sid = bp.sid;
  try {
    const list = await api(window.PiaynLib.branchesUrl(sid));
    if (!bp || bp.seq !== seq || bp.sid !== sid) return;
    bp.list = list;
    if (!keepError) bp.error = null;
  } catch (err) {
    if (!bp || bp.seq !== seq || bp.sid !== sid) return;
    bp.error = t("branch.loadFailed", { error: requestErrorText(err.code, err.message, err.params) });
  }
  renderBranchPicker();
}
function openBranchPicker() {
  if (bp || !branchPickable()) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  bp = { sid: current, opener: a && a !== document.body ? a : null, list: null, error: null, rows: [], i: -1, seq: 0, working: false, busy: !!busy, branch: lastState ? lastState.branch : undefined };
  $("bp-q").value = "";
  renderBranchPicker();
  $("branch-picker").hidden = false;
  backStack.open("branch", () => closeBranchPicker(true));
  $("app").inert = true;
  $("bp-q").focus();
  void loadBranches();
}
App.on("launcher", (L) => { if (branchPickable()) L.act(t("branch.menu"), "git-branch", () => openBranchPicker()); }, 65);
App.on("sessionMenu", (menu, s) => menu.item({ act: "branch", icon: "git-branch", label: "branch.menu", hidden: s.id !== current || !branchPickable(), run: () => openBranchPicker() }), 65); // the open session's, while it shows a branch
App.on("headMenu", (menu, p) => menu.item({ act: "branch", icon: "git-branch", label: "branch.menu", hidden: !branchPickable() || currentProjectId() !== p.id || openInWorktree(), run: () => openBranchPicker() }), 15); // the project folder's: the open session works in it (no worktree)
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeBranchPicker(refocus) {
  if (!bp) return;
  const { opener } = bp;
  bp = null;
  backStack.close("branch");
  $("branch-picker").hidden = true;
  $("bp-list").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("branch-picker", { close: () => closeBranchPicker(), closeOn: { login: 55, hashchange: 25, "open:overlay": 15, "open:launcher": 35, "open:settings": 35 } });
/** POSTs a switch of session sid's folder: body {name, create?} (src/features/branches.ts); throws a refusal. */
const postBranch = (sid, body) => api(window.PiaynLib.branchesUrl(sid), { method: "POST", body: JSON.stringify(body) });
/**
 * A switch answered: a worktree session's row names the branch its worktree is on now, and so does its owner's for a
 * subagent's switch (Stage 3.2i: res.owner, the worktree they share), and the cached worktree of every other session
 * working there that this tab knows (Stage 3.3e: res.sharers; one it does not know stays unknown); the notice says
 * what happened.
 */
function branchSwitched(sid, res) {
  if (res.session) {
    sessionWorktrees[sid] = res.session.worktree;
    for (const list of [sessionList, archivedList]) { const i = list.findIndex((x) => x.id === sid); if (i >= 0) list[i] = res.session; }
    patchProjLists(sid, res.session);
    const o = res.owner;
    if (o && o.id !== sid) {
      sessionWorktrees[o.id] = o.worktree;
      for (const list of [sessionList, archivedList]) { const i = list.findIndex((x) => x.id === o.id); if (i >= 0) list[i] = o; }
      patchProjLists(o.id, o);
    }
    for (const x of Array.isArray(res.sharers) ? res.sharers : []) if (x && x.worktree && sessionWorktrees[x.id]) sessionWorktrees[x.id] = x.worktree;
    renderSessions();
  }
  notice(() => t(res.created ? "branch.created" : "branch.switched", { branch: res.branch }), "info");
}
/** Picks row i: the current branch closes it, a blocked one says why, another one or a new name switches. */
async function pickBranch(i) {
  const r = bp && bp.rows[i];
  if (!r || bp.working) return;
  if (r.block) { bp.error = t(r.block.key, r.block.params); renderBranchPicker(); return; }
  if (r.kind === "branch" && r.branch.current) { closeBranchPicker(true); return; }
  const sid = bp.sid, body = r.kind === "create" ? { name: r.name, create: true } : { name: r.branch.name };
  bp.working = true;
  bp.error = null;
  renderBranchPicker();
  try {
    let res;
    // a branch past the list's first ones (more) shows as a new name: it exists, so it is switched to
    try { res = await postBranch(sid, body); } catch (err) { if (body.create && err.code === "branch_exists" && bp && bp.list && bp.list.more > 0) res = await postBranch(sid, { name: body.name }); else throw err; }
    if (bp && bp.sid === sid) closeBranchPicker(true);
    branchSwitched(sid, res);
  } catch (err) {
    if (!bp || bp.sid !== sid) return;
    bp.working = false;
    bp.error = t("branch.failed", { error: requestErrorText(err.code, err.message, err.params) });
    renderBranchPicker();
    void loadBranches({ keepError: true }); // (what refused it may have changed: uncommitted files, another worktree; the refusal stays)
  }
}
/**
 * "/branch" (Stage 3.2c; decisions D89): with nothing after it, the picker (as the pill); "/branch <name>" switches the
 * folder to that local branch and "/branch -c <name>" makes it from HEAD and switches (lib.d branchCommandArg), through
 * the picker's route and rules (the folder: its worktree or the project root; busy, uncommitted changes, in use: 409).
 * Already on it, or no branch here: an info notice, the text stays.
 */
App.command("branch", async (arg, sid) => {
  const c = window.PiaynLib.branchCommandArg(arg);
  if (c.usage) return () => t("branch.cmdUsage");
  if (c.open) { if (!branchPickable()) return () => t("branch.cmdUnavailable"); openBranchPicker(); return; }
  let res;
  try { res = await postBranch(sid, c.create ? { name: c.name, create: true } : { name: c.name }); }
  catch (err) { if (err.code === "no_such_branch") err.why = () => t("branch.cmdNoSuch", { name: c.name }); throw err; }
  if (!res.changed) return () => t("branch.cmdSame", { branch: res.branch });
  branchSwitched(sid, res);
});
/**
 * The open session's state: its cached worktree follows the branch it is on (Stage 3.3e: a switch from another tab, or
 * by another session sharing the worktree); the picker's busy line, and its list again when the branch changed.
 */
function syncBranchPicker(state) {
  const wt = current && sessionWorktrees[current];
  if (wt && state && !state.branchPending && !state.detached && typeof state.branch === "string" && state.branch && wt.branch !== state.branch) sessionWorktrees[current] = { ...wt, branch: state.branch };
  if (!bp || bp.sid !== current) return;
  const branch = state ? state.branch : undefined;
  if (branch !== bp.branch) { bp.branch = branch; if (!bp.working) void loadBranches(); }
  if (!bp.working && !!busy !== bp.busy) { bp.busy = !!busy; renderBranchPicker(); } // (not on every streamed state)
}
App.on("state", syncBranchPicker, 185);
App.on("sessionOpen", () => closeBranchPicker(), 45);
App.on("sessionClose", () => closeBranchPicker(), 65);
App.on("relocalize", () => { labelBranchPicker(); renderBranchPicker(); }, 275);

$("wt-pill").addEventListener("click", () => openBranchPicker());
$("wt-pill").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && !e.isComposing) { e.preventDefault(); openBranchPicker(); }
});
$("bp-backdrop").onclick = () => closeBranchPicker(true);
$("bp-close").onclick = () => closeBranchPicker(true);
$("bp-q").addEventListener("input", () => { if (bp) { bp.i = -1; bp.error = null; renderBranchPicker(); $("bp-list").scrollTop = 0; } });
$("branch-picker").addEventListener("keydown", (e) => {
  if (!bp || e.isComposing || e.keyCode === 229) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeBranchPicker(true); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (bp.rows.length) { bp.i = window.PiaynLib.branchStep(bp.rows, bp.i < 0 ? (e.key === "ArrowDown" ? -1 : 0) : bp.i, e.key === "ArrowDown" ? 1 : -1); syncBranchActive(); }
  }
  else if (e.key === "Enter" && e.target === $("bp-q")) { e.preventDefault(); if (bp.i >= 0) void pickBranch(bp.i); }
  else if (e.key === "Tab") { e.preventDefault(); (document.activeElement === $("bp-q") ? $("bp-close") : $("bp-q")).focus(); } // the field and Close
});
// the pointer picks a row as it moves over it; a click picks it (the focus stays in the field)
$("bp-list").addEventListener("mousemove", (e) => {
  const li = e.target.closest(".bp-opt");
  if (bp && li && Number(li.dataset.i) !== bp.i && !li.classList.contains("bp-blocked")) { bp.i = Number(li.dataset.i); syncBranchActive(); }
});
$("bp-list").addEventListener("mousedown", (e) => e.preventDefault());
$("bp-list").addEventListener("click", (e) => { const li = e.target.closest(".bp-opt"); if (li) void pickBranch(Number(li.dataset.i)); });
