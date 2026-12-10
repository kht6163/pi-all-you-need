// ---- branch picker (Stage 3.1e; adapted from pi-pocket (MIT) web/sheets/branch.js): the rows of the picker that the
// header's branch pill opens. GET /api/sessions/:id/branches gives {folder, shared?, head?, branches: [{name, current,
// at?, subject?, elsewhere?: {where, sessionId?}, masked?}], more, changed} (src/features/branches.ts); the typed text
// filters them and, when it names no branch, offers a new branch made from HEAD. Stage 3.2c: the "/branch [name]" slash
// command (branchCommandArg) and the current branch's upstream line (branchTrack).
import { registerCommand } from "./core-composer";
/** The session's branches URL (GET the list, POST {name, create?} a switch). */
export const branchesUrl = (sid: any) => `/api/sessions/${encodeURIComponent(sid)}/branches`;
/** A name typed for a new branch, as git takes one: spaces become dashes (git checks the rest). */
export const asBranchName = (text: any) => String(text ?? "").trim().replace(/\s+/g, "-");
/**
 * Why a branch cannot be picked here, as {key, params} for t(), or null: its name was masked (it holds a secret), or
 * another worktree has it checked out (the project root, a session's worktree, another one): git switches to it only
 * there.
 */
export function branchBlock(b: any) {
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
 * order (the current one first, then the newest), each {kind: "branch", branch, block}; then (Stage 11.1n) the remote
 * group's ({kind: "remote", branch: {name "<remote>/<branch>", …}, block}); then, when the query names no
 * branch of the list, {kind: "create", name}. `first` is the first row that can be picked (-1: none).
 */
export function branchRows(list: any, query: any) {
  const all = (list && Array.isArray(list.branches)) ? list.branches : [];
  const needle = String(query ?? "").trim().toLowerCase();
  const rows: any[] = all.filter((b: any) => needle === "" || String(b.name).toLowerCase().includes(needle)).map((branch: any) => ({ kind: "branch", branch, block: branchBlock(branch) }));
  // (Stage 11.1n, D565) the remote-tracking branches with no local one of their name: picking one makes it, tracking
  const remote = (list && Array.isArray(list.remote)) ? list.remote : [];
  for (const branch of remote) if (needle === "" || String(branch.name).toLowerCase().includes(needle)) rows.push({ kind: "remote", branch, block: branch.masked ? { key: "branch.masked" } : null });
  const name = asBranchName(query);
  if (list && name !== "" && !all.some((b: any) => b.name === name)) rows.push({ kind: "create", name });
  return { rows, first: rows.findIndex((r: any) => !r.block) };
}
/** The next row that can be picked from `i` going `step` (+1 / -1), wrapping; `i` when there is none. */
export function branchStep(rows: any, i: any, step: any) {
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
export function branchCommandArg(arg: any) {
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
export function branchTrack(list: any) {
  const u = list && list.upstream;
  if (!u || typeof u.name !== "string" || !Number.isInteger(u.ahead) || !Number.isInteger(u.behind)) return null;
  const params = { upstream: u.name, ahead: u.ahead, behind: u.behind };
  const key = u.ahead && u.behind ? "branch.trackBoth" : u.ahead ? "branch.trackAhead" : u.behind ? "branch.trackBehind" : "branch.trackEven";
  return { key, params };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerCommand({ name: "branch", args: true, session: true }); // its runner: App.command("branch", …) in app.d/branch.js
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { branchesUrl, asBranchName, branchBlock, branchRows, branchStep, branchCommandArg, branchTrack });
}
