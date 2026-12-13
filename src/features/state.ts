/**
 * Session state contributors (Stage 3.0w). GET /api/sessions/<id>/state is summarize's result followed by the fields
 * of every registered contributor, in order; the SSE state of an open session (src/server.ts hub) is summarize's result,
 * the hub's branch, then the `hub` contributors in order. A feature registers its key next to its own code
 * (src/features/<x>.ts register function, or a line beside its helper in src/server.ts) instead of editing the two
 * assembly points; after it changes what its load returns it calls src/server.ts refreshState(id, key), which loads it
 * again for the session's open hubs and pushes them. Nothing here imports src/server.ts.
 *
 * Orders (the keys' old place in /state; a new key takes a free number between them). One entry per line (Stage 3.4c):
 * a feature adds or edits its own line only, so two features never edit the same one; "hub" marks a hub contributor
 * (`grep -rn "registerState(\|sessionState.register(" src` lists them all):
 *   projectId 10 (src/server.ts).
 *   worktree 20 (src/server.ts).
 *   branch 30 (src/server.ts).
 *   worktreeGone 35 (Stage 11.9w, D605, src/server.ts; hub; only while the session's own worktree folder is gone).
 *   plan 40 (src/features/plan.ts; hub).
 *   progress 42 (Stage 5.2d, src/features/progress.ts; hub; only while the session has a list).
 *   goal 50 (src/features/goals.ts; hub).
 *   schedules 60 (src/features/schedules.ts; hub).
 *   design 61 (Stage 4.0a, src/features/design.ts; hub; only once the session has had a design).
 *   background 63 (Stage 3.9v, src/features/background.ts; hub; only while the session has background tasks).
 *   shell 64 (Stage 3.1c, src/features/shell.ts; hub).
 *   asks 67 (Stage 4.1d, src/features/ask.ts; hub; only while an Ask card waits).
 *   forkedFrom 70 (src/server.ts).
 *   held 71 (Stage 5.0d, src/features/held.ts; hub; only while a Stop holds some).
 *   limit 72 (Stage 3.9u, src/features/limits.ts; hub; only while the session's run waits for a provider's limit).
 *   changeComments 76 (Stage 9.9g, src/features/change-comments.ts; hub; only while the session has line comments).
 *   prComments 78 (Stage 3.5b, src/features/pr-comment.ts; hub; only while the session has proposals).
 *   memory 80 (Stage 3.1b, src/features/memory.ts; hub).
 *   linkedProgress 81 (Stage 5.2b, src/features/subagents.ts; hub; only while a subagent or team member works).
 *   team 82 (Stage 3.3g, src/features/teams.ts; hub).
 *   workflows 83 (Stage 5.2h, src/features/workflows.ts; hub; only once the session started one).
 *   pipCompact 84 (Stage 3.4m, src/features/pip.ts; hub; PiP's session only, while its newest own summary failed).
 *   spend 85 (Stage 3.4i, src/features/spend.ts; hub; only while a token limit applies).
 *   prWatches 86 (Stage 3.3j, src/features/pr-watch.ts; hub; Stage 3.4k: was prWatch).
 *   subagents 89 (Stage 3.2h, src/features/subagents.ts; hub).
 * The hub places its own branch (head tracking, src/branch.ts) right after the summary, so a `hub` contributor's order
 * must be above branch's (30) for the SSE state's keys to stay in /state's order.
 */

/** A contributor's fields for a session: an object spread into the state (empty: the key is absent). */
export type StateLoad = (conv: any) => Promise<Record<string, unknown>>;
export type StateContributorOpts = {
  /** Its place among the contributors (ascending; two contributors never share one). */
  order: number;
  load: StateLoad;
  /** Also in the SSE state: loaded when a session's hub opens, kept there, reloaded by refreshState(id, key). */
  hub?: boolean;
};
export type StateContributor = { key: string } & StateContributorOpts;
/** Registers a contributor (throws on a key or an order taken twice). */
export type RegisterStateFn = (key: string, opts: StateContributorOpts) => void;
/** src/server.ts refreshState: loads `key` again for the session's open hubs (by its numeric id) and pushes them. */
export type RefreshStateFn = (id: string | number, key: string) => Promise<void>;

/** The contributor table (src/server.ts makes one): register, the contributors in order, and /state's fields of a session. */
export function stateTable(): { register: RegisterStateFn; list: () => readonly StateContributor[]; load: (conv: any) => Promise<Record<string, unknown>> } {
  const all: StateContributor[] = [];
  const register: RegisterStateFn = (key, opts) => {
    if (all.some((c) => c.key === key || c.order === opts.order)) throw new Error(`state ${key}: key or order ${opts.order} registered twice`);
    all.push({ key, ...opts });
    all.sort((x, y) => x.order - y.order);
  };
  /** Every contributor's fields, loaded one after another in order (as the old inline awaits), merged in that order. */
  const load = async (conv: any) => {
    const out: Record<string, unknown> = {};
    for (const c of all) Object.assign(out, await c.load(conv));
    return out;
  };
  return { register, list: () => all, load };
}
