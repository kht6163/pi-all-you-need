// "Done when" goals (Stage 2.5j; POST /api/sessions/:id/goal {command} | {clear}, src/goals.ts; React side since Stage
// 8.6h: was public/app.d/plan.js). The state's goal {command, tries, max, at, checking?} (absent: none) comes with
// /state and the SSE state; the list row has goal: true. After each of the agent's answers the server runs the command;
// the transcript's goal notes say how it went. The header's work chip shows it (web/features/progress) and its popover
// opens the editor (#ctx-dialog: empty drops it), as do the session ⋯ menu (100) and /until [command]. Stop drops it.
import { api } from "../../core/api.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";

const L = () => pageLib() as Record<string, any>;
const V = () => legacy() as Record<string, any>;
const errText = (e: ApiError): string => L().requestErrorText(e.code, e.message, e.params);
export const GOAL_MAX = 2000; // goals.ts MAX_GOAL_COMMAND

/** Where the last goal a person set in project `pid` is kept (the plan bar offers it): localStorage. */
export const goalLastKey = (pid: string): string => `piayn.goalLast.${pid}`;
/** Keep `command` (the server's display-masked one) as project `pid`'s last goal; not one with [REDACTED] parts. */
export function rememberGoal(pid: string | undefined, command: unknown): void {
  if (!pid || typeof command !== "string" || !command || command.includes("[REDACTED]")) return;
  try { localStorage.setItem(goalLastKey(pid), command); } catch {}
}

/** The open session's state with `patch` (a field undefined: gone), written as the store-backed lastState (a new object). */
export function patchState(sid: string, drop: string[], add: Record<string, unknown>): void {
  const s = stores().session.getState();
  if (s.sid !== sid || !s.state) return;
  const rest: Record<string, unknown> = { ...s.state };
  for (const k of drop) delete rest[k];
  stores().session.setState({ state: { ...rest, ...add } });
}

/** Set (`{command}`) or drop (`{clear: true}`) session `sid`'s goal; a notice says so. Throws the request's error. */
export async function postGoal(sid: string, body: { command?: string; clear?: boolean }): Promise<any> {
  const r = (await api(`/api/sessions/${sid}/goal`, { method: "POST", body: JSON.stringify(body) })) as any;
  if (r.goal) rememberGoal(r.session && r.session.projectId, r.goal.command);
  // the answer's goal until the stream's state brings it (a clear drops how the last one ended too)
  patchState(sid, ["goal", "goalEnd"], r.goal ? { goal: r.goal } : {});
  if (body.clear) { if (r.changed) V().notice?.(() => t("goal.dropped"), "info"); }
  else V().notice?.(() => t("goal.set", { command: r.goal ? r.goal.command : "" }), "info");
  V().refreshSessions?.().catch?.(() => {});
  return r;
}

/**
 * The goal editor: the session's command (the open one's from its state, another's fetched first: GET /state), empty
 * drops it. The command comes display-masked: sent back unchanged it is not posted (the server would keep the stored
 * one anyway; an edit that keeps [REDACTED] parts is refused, goal_masked).
 */
export async function editGoal(id: string): Promise<void> {
  let g: any = null;
  const s = stores().session.getState();
  if (id === s.sid && s.state) g = s.state.goal || null;
  else {
    try { g = ((await api(`/api/sessions/${id}/state`)) as any).goal || null; }
    catch (err) { const e = err as ApiError; if (!loggedOut(e)) V().notice?.(() => t("ctx.loadFailed", { error: errText(e) })); return; }
  }
  const name = V().sessionName?.(id) ?? "";
  V().openCtxDialog?.({
    title: () => t("goal.title", { title: name }),
    lead: () => [["", t("goal.lead")], ["cf-note", t(g ? "goal.leadDrop" : "goal.leadStop")]],
    label: () => t("goal.label"),
    placeholder: () => t("goal.placeholder"),
    ok: () => t("goal.save"),
    max: GOAL_MAX, text: g ? g.command : "",
    submit: async (text: string) => {
      if (!text.trim() && !g) return () => t("err.bad_goal");
      if (g && text.trim() === g.command) return; // unchanged
      try { await postGoal(id, text.trim() ? { command: text } : { clear: true }); } catch (err) { return V().cxFailed?.(err); }
    },
  });
}
