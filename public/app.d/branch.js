// ---- the branch pill and the session lists after a switch (Stage 3.1e, 3.2c, 3.2i, 3.3e; the picker itself is React
// since Stage 8.3g: web/features/branch). The header's branch pill (index.html's #wt-pill, its text syncWorktreePill's)
// becomes a button that opens the picker (Enter or Space too); what the picker needs of the page's session lists stays
// here and is lent to it (app.d/bridge.js's legacy: this fragment runs before bridge.js): whether the open session's branch can be switched from here, whether it works
// in its own worktree, and the lists following a switch's answer. The open session's state keeps its cached worktree on
// the branch it is on and goes on to the picker (bridgeCall "branchState").

/** The pill becomes a button for the picker; its hint (the menu's words) is described by it. */
(() => {
  const pill = $("wt-pill");
  pill.classList.add("bp-pill");
  pill.setAttribute("role", "button");
  pill.setAttribute("aria-haspopup", "dialog");
  pill.tabIndex = 0;
  const hint = el("span", "bp-hint");
  hint.id = "bp-hint";
  hint.hidden = true;
  hint.textContent = t("branch.menu");
  pill.append(hint);
  pill.setAttribute("aria-describedby", "bp-hint");
})();
/** The branch picker for the open session (web/features/branch). */
function openBranchPicker() { bridgeCall("openBranchPicker"); }

/** Can the open session's branch be switched from here? (it shows a branch: its folder is in git; not while its worktree is made, Stage 6.8k) */
const branchPickable = () => !!current && !$("wt-pill").hidden && !$("wt-pill").classList.contains("preparing");
/** Does the open session work in its own worktree? (its list row, else what its creation or /state said, as the pill) */
function openInWorktree() { const e = current ? knownSessions().find((s) => s.id === current) : undefined; return !!(e ? e.worktree : current && sessionWorktrees[current]); }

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
/**
 * The open session's state: its cached worktree follows the branch it is on (Stage 3.3e: a switch from another tab, or
 * by another session sharing the worktree); then the picker (its busy line, and its list again when the branch changed).
 */
function syncBranchPicker(state) {
  const wt = current && sessionWorktrees[current];
  if (wt && state && !state.branchPending && !state.detached && typeof state.branch === "string" && state.branch && wt.branch !== state.branch) sessionWorktrees[current] = { ...wt, branch: state.branch };
  bridgeCall("branchState", state, !!busy);
}
App.on("state", syncBranchPicker, 185);
App.on("relocalize", () => { $("bp-hint").textContent = t("branch.menu"); }, 275);

$("wt-pill").addEventListener("click", () => openBranchPicker());
$("wt-pill").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && !e.isComposing) { e.preventDefault(); openBranchPicker(); }
});
