// A person's retry or cancel of a workflow run (Stage 5.2k, D276; out of WorkflowCard.tsx since Stage 11.9y so the agent
// map's Retry, web/features/agent-graph, asks the same way): the POST, the run's buttons waiting meanwhile (wf.asking),
// a failure's notice while that session is still open. Lazy chunks import it (never the first screen's).
import { api } from "../../core/api.ts";
import { t as tNow } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { wfAskOff, wfAskOn } from "./store.ts";

const cur = (): string => stores().session.getState().sid || "";

/** A person's retry (some nodes, or every failed one) or cancel (the whole run) of run `run` (its id) of the open session. */
export async function wfAsk(run: { id: string }, verb: "retry" | "cancel", nodes?: string[]): Promise<void> {
  const key = nodes && nodes.length === 1 ? `${run.id}/${nodes[0]}` : run.id;
  const sid = cur();
  wfAskOn(key);
  try { await api(`/api/sessions/${sid}/workflows/${run.id}/${verb}`, { method: "POST", body: JSON.stringify(nodes ? { nodes } : {}) }); }
  catch (err) {
    const e = err as Error & { code?: string; params?: Record<string, unknown> };
    if (cur() === sid) page.notice(() => tNow(verb === "retry" ? "wf.retryFailedMsg" : "wf.cancelFailedMsg", { error: requestErrorText(e.code || "", e.message, e.params) }));
  } finally { wfAskOff(key); }
}
