// ---- branch picker (Stage 3.1e; adapted from pi-pocket (MIT) web/sheets/branch.js): the rows of the picker that the
// header's branch pill opens. GET /api/sessions/:id/branches gives {folder, shared?, head?, branches: [{name, current,
// at?, subject?, elsewhere?: {where, sessionId?}, masked?}], more, changed} (src/features/branches.ts); the typed text
// filters them and, when it names no branch, offers a new branch made from HEAD. Stage 3.2c: the "/branch [name]" slash
// command (branchCommandArg) and the current branch's upstream line (branchTrack).
"use strict";
(function (root) {
  const api = root.PiaynLib;
  /** The session's branches URL (GET the list, POST {name, create?} a switch). */
  const branchesUrl = (sid) => `/api/sessions/${encodeURIComponent(sid)}/branches`;
  /** A name typed for a new branch, as git takes one: spaces become dashes (git checks the rest). */
  const asBranchName = (text) => String(text ?? "").trim().replace(/\s+/g, "-");
  /**
   * Why a branch cannot be picked here, as {key, params} for t(), or null: its name was masked (it holds a secret), or
   * another worktree has it checked out (the project root, a session's worktree, another one): git switches to it only
   * there.
   */
  function branchBlock(b) {
    if (!b) return null;
    if (b.masked) return { key: "branch.masked" };
    const e = b.elsewhere;
    if (!e || b.current) return null;
    if (e.where === "root") return { key: "branch.inRoot" };
    if (e.where === "session") return e.sessionId ? { key: "branch.inSession", params: { id: e.sessionId } } : { key: "branch.inSessionAny" };
    return { key: "branch.inOther" };
  }
  /**
   * The picker's rows for a list and a typed query: the branches whose name holds the query (any case), in the list's
   * order (the current one first, then the newest), each {kind: "branch", branch, block}; then, when the query names no
   * branch of the list, {kind: "create", name}. `first` is the first row that can be picked (-1: none).
   */
  function branchRows(list, query) {
    const all = (list && Array.isArray(list.branches)) ? list.branches : [];
    const needle = String(query ?? "").trim().toLowerCase();
    const rows = all.filter((b) => needle === "" || String(b.name).toLowerCase().includes(needle)).map((branch) => ({ kind: "branch", branch, block: branchBlock(branch) }));
    const name = asBranchName(query);
    if (list && name !== "" && !all.some((b) => b.name === name)) rows.push({ kind: "create", name });
    return { rows, first: rows.findIndex((r) => !r.block) };
  }
  /** The next row that can be picked from `i` going `step` (+1 / -1), wrapping; `i` when there is none. */
  function branchStep(rows, i, step) {
    const n = rows.length;
    for (let k = 1; k <= n; k++) { const j = (((i + step * k) % n) + n) % n; if (!rows[j].block) return j; }
    return i;
  }
  /**
   * What "/branch <arg>" asks for (Stage 3.2c; decisions D89): nothing opens the picker ({open: true}); a name switches
   * to that local branch ({name, create: false}); "-c <name>" (or "--create <name>") makes it from HEAD and switches
   * ({name, create: true}), as `git switch -c`: a plain name never makes a branch, so a typo is "no such branch", not a
   * new one. Anything else starting with "-" (an option we do not take, "-c" with no name) is {usage: true}.
   */
  function branchCommandArg(arg) {
    const a = String(arg ?? "").trim();
    if (a === "") return { open: true };
    const c = /^(?:-c|--create)(?:\s+([\s\S]*))?$/.exec(a);
    if (c) { const name = asBranchName(c[1]); return name ? { name, create: true } : { usage: true }; }
    if (a.startsWith("-")) return { usage: true };
    return { name: asBranchName(a), create: false };
  }
  /**
   * The current branch's upstream line for the picker as {key, params} for t(), or null (no upstream: nothing shown).
   * list.upstream {name, ahead, behind} counts from the folder's own refs (as of the last fetch; the server never
   * fetches).
   */
  function branchTrack(list) {
    const u = list && list.upstream;
    if (!u || typeof u.name !== "string" || !Number.isInteger(u.ahead) || !Number.isInteger(u.behind)) return null;
    const params = { upstream: u.name, ahead: u.ahead, behind: u.behind };
    const key = u.ahead && u.behind ? "branch.trackBoth" : u.ahead ? "branch.trackAhead" : u.behind ? "branch.trackBehind" : "branch.trackEven";
    return { key, params };
  }
  api.registerCommand({ name: "branch", args: true, session: true }); // its runner: App.command("branch", …) in app.d/branch.js
  api.registerErrors({
    branch_unavailable: "err.branch_unavailable", bad_branch: "err.bad_branch", no_such_branch: "err.no_such_branch",
    branch_exists: "err.branch_exists", branch_in_use: "err.branch_in_use", uncommitted_changes: "err.uncommitted_changes",
    sessions_busy: "err.sessions_busy",
  });
  Object.assign(api, { branchesUrl, asBranchName, branchBlock, branchRows, branchStep, branchCommandArg, branchTrack });
})(typeof window !== "undefined" ? window : globalThis);
