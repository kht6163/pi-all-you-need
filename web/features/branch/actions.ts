// The branch picker's requests and steps (Stage 3.1e, 3.2c, 3.2i; React since Stage 8.3g; a lazy chunk): GET
// /api/sessions/:id/branches (the folder's local branches; only the newest read for the same session lands), POST
// {name, create?} (src/features/branches.ts: the server writes the transcript note; every open stream brings the new
// branch to the pill), the filter and the active row, and /branch. What the page's session lists need after a switch is
// app.d/branch.js's branchSwitched (lent).
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { bp, closeBranchPicker, openBranchPicker, pickable, type Bp, type Row } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { branchCommandArg, branchesUrl, branchRows, branchStep } from "../../lib/branch.ts";
import { registerErrors, requestErrorText } from "../../lib/core-errors.ts";

// (Stage 11.7y) a switch or a list that failed (git's refusal, or the folder changed meanwhile: src/branches.ts)
registerErrors({ switch_failed: "branch.err.switchFailed" });

/** The rows for the list and query now, and the active row kept when it is still pickable (else the first). */
export function rowsFor(s: Bp): { rows: Row[]; i: number } {
  const { rows, first } = branchRows(s.list, s.q) as { rows: Row[]; first: number };
  const i = s.i >= 0 && s.i < rows.length && !rows[s.i]!.block ? s.i : first;
  return { rows, i };
}
const set = (patch: Partial<Bp>): void => {
  const s = { ...bp.getState(), ...patch };
  bp.setState({ ...patch, ...rowsFor(s) });
};

/** (Re)reads the list; only the newest read for the same session lands. keepError: a refusal shown stays (a pick's). */
export async function loadBranches(keepError = false): Promise<void> {
  const s0 = bp.getState();
  if (!s0.open) return;
  const seq = s0.seq + 1, sid = s0.sid;
  bp.setState({ seq });
  try {
    const list = await api(branchesUrl(sid));
    const s = bp.getState();
    if (!s.open || s.seq !== seq || s.sid !== sid) return;
    set({ list, ...(keepError ? {} : { error: null }) });
  } catch (err) {
    const s = bp.getState();
    if (!s.open || s.seq !== seq || s.sid !== sid) return;
    const e = err as ApiError;
    set({ error: t("branch.loadFailed", { error: requestErrorText(e.code, e.message, e.params) }) });
  }
}
/** The typed filter: the list again from its top. */
export function typed(q: string): void { set({ q, i: -1, error: null }); }
export function setActive(i: number): void { bp.setState({ i }); }
/** Arrow down / up: the next pickable row either way. */
export function step(dir: 1 | -1): void {
  const s = bp.getState();
  if (!s.rows.length) return;
  bp.setState({ i: branchStep(s.rows, s.i < 0 ? (dir === 1 ? -1 : 0) : s.i, dir) });
}

/**
 * (Stage 11.1n, D572) Fetch: POST …/branches/fetch (the server's git fetch of the folder's remotes), then the list again
 * (new remote branches, the upstream's counts); a refusal in words (no remote, auth, timeout, one running already).
 */
export async function fetchBranches(): Promise<void> {
  const s = bp.getState();
  if (!s.open || s.fetching) return;
  const sid = s.sid;
  bp.setState({ fetching: true, error: null });
  let error: string | null = null;
  try { await api(`${branchesUrl(sid)}/fetch`, { method: "POST", body: "{}" }); } catch (err) {
    const e = err as ApiError;
    error = t("branch.fetchFailed", { error: requestErrorText(e.code, e.message, e.params) });
  }
  const now = bp.getState();
  if (!now.open || now.sid !== sid) return;
  bp.setState({ fetching: false, error });
  await loadBranches(!!error);
}

/** POSTs a switch of session sid's folder: body {name, create?} or {track}; throws a refusal. */
export const postBranch = (sid: string, body: object): Promise<any> => api(branchesUrl(sid), { method: "POST", body: JSON.stringify(body) });
/** Picks row i: the current branch closes it, a blocked one says why, another one or a new name switches. */
export async function pickBranch(i: number): Promise<void> {
  const s = bp.getState();
  const r = s.open ? s.rows[i] : undefined;
  if (!r || s.working) return;
  if (r.block) { bp.setState({ error: t(r.block.key, r.block.params) }); return; }
  if (r.kind === "branch" && r.branch.current) { closeBranchPicker(true); return; }
  const sid = s.sid, body: { name?: string; create?: boolean; track?: string } = r.kind === "create" ? { name: r.name, create: true } : r.kind === "remote" ? { track: r.branch.name } : { name: r.branch.name };
  bp.setState({ working: true, error: null });
  try {
    let res;
    // a branch past the list's first ones (more) shows as a new name: it exists, so it is switched to
    try { res = await postBranch(sid, body); } catch (err) {
      const now = bp.getState();
      if (body.create && (err as ApiError).code === "branch_exists" && now.open && now.list && now.list.more > 0) res = await postBranch(sid, { name: body.name! }); else throw err;
    }
    const now = bp.getState();
    if (now.open && now.sid === sid) closeBranchPicker(true);
    page.branchSwitched(sid, res);
  } catch (err) {
    const now = bp.getState();
    if (!now.open || now.sid !== sid) return;
    const e = err as ApiError;
    bp.setState({ working: false, error: t("branch.failed", { error: requestErrorText(e.code, e.message, e.params) }) });
    void loadBranches(true); // (what refused it may have changed: uncommitted files, another worktree; the refusal stays)
  }
}
/**
 * "/branch" (Stage 3.2c; D89): with nothing after it, the picker (as the pill); "/branch <name>" switches the folder to
 * that local branch and "/branch -c <name>" makes it from HEAD and switches, through the picker's route and rules.
 * Already on it, or no branch here: an info notice, the text stays.
 */
export async function branchCommand(arg: unknown, sid: string): Promise<unknown> {
  const c = branchCommandArg(arg);
  if (c.usage) return () => t("branch.cmdUsage");
  if (c.open) { if (!pickable()) return () => t("branch.cmdUnavailable"); openBranchPicker(); return; }
  let res;
  try { res = await postBranch(sid, c.create ? { name: c.name, create: true } : { name: c.name }); }
  catch (err) { if ((err as ApiError).code === "no_such_branch") (err as { why?: () => string }).why = () => t("branch.cmdNoSuch", { name: c.name }); throw err; }
  if (!res.changed) return () => t("branch.cmdSame", { branch: res.branch });
  page.branchSwitched(sid, res);
}
