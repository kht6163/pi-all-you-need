/**
 * Session state contributors (Stage 3.0w). GET /api/sessions/<id>/state is summarize's result followed by the fields
 * of every registered contributor, in order; the SSE state of an open session (src/server.ts hub) is summarize's result,
 * the hub's branch, then the `hub` contributors in order. A feature registers its key next to its own code
 * (src/features/<x>.ts register function, or a line beside its helper in src/server.ts) instead of editing the two
 * assembly points; after it changes what its load returns it calls src/server.ts refreshState(id, key), which loads it
 * again for the session's open hubs and pushes them. Nothing here imports src/server.ts.
 *
 * Orders (the keys' old place in /state; a new key takes a free number between them):
 *   projectId 10, worktree 20, branch 30 (src/server.ts), plan 40 (src/features/plan.ts), goal 50 (goals.ts),
 *   schedules 60 (schedules.ts), shell 64 (Stage 3.1c, shell.ts), forkedFrom 70 (src/server.ts), memory 80 (Stage 3.1b,
 *   memory.ts), team 82 (Stage 3.3g, teams.ts), prWatch 86 (Stage 3.3j, pr-watch.ts), subagents 89 (Stage 3.2h,
 *   subagents.ts). Hub contributors: plan, goal, schedules, shell, memory, team, prWatch, subagents
 *   (`grep -rn "registerState(\|sessionState.register(" src` lists them).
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
