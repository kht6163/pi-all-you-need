// (Stage 11.4g) A session's state as the server summarizes it, for the tests that open the agent in-process (the files'
// own `state` copies: viewState + summarize + dispose). Over HTTP: tests/helpers/http.ts stateOf.
import { context, summarize } from "../../src/agent.ts";
import { viewState } from "../../src/durable-views.ts";

/** The summary (src/transcript.ts summarize, with `o`) of session `conv`'s durable view, the view let go after. */
export async function summarizedState(conv: any, o?: Parameters<typeof summarize>[1]): Promise<any> {
  const v = await viewState(conv, context);
  try { return summarize(v.value, o); } finally { v.dispose?.(); }
}
