/**
 * (Stage 11.2b, D566) A tool call a piayn server restart cut off — an update, [Restart], a crash (SIGKILL, OOM) — ends
 * with pi-durable's `interrupted` result (replay-unsafe calls: bash, MCP, LSP, subagent / team calls; "was interrupted
 * by a restart and may have partially run") or `abandoned` (parked, or not started, when its caller ended with a
 * restart). The run goes on after the restart (pi-durable resumes it), so the model reads that result in the same turn.
 * The system prompt says "Never rerun a command that was interrupted unless asked" (src/agent.ts; a person's Stop is
 * what it is for), so the result alone left the agent stopping short. piayn's afterTool (src/agent.ts) adds this note
 * to those results only: a person's Stop ends a call `aborted` and gets nothing (the rule stands), nor does the restart
 * limit (`restart_limit`: a call that kept cutting the server off). The prompt's bytes stay (the provider's cache);
 * the note says this case is the exception. The background tasks a restart ended get the same words
 * (src/background.ts bgMessage, status "lost").
 */

/** What the agent is told (English, as every text piayn gives the model). */
export const RESTART_NOTE = "[piayn] This call was cut off by a piayn server restart (an update, a restart or a crash), not stopped by a person. " +
  "First check what it already did (files, git state, running processes, the output above). If running it again is safe, run it again and go on with the task: " +
  "this is a case where running an interrupted command again is allowed. For anything that cannot be undone (a push, a deploy, a message sent, a database change), " +
  "check whether it already happened, and ask the person when you cannot tell.";

/** The result codes a restart (or a crash) gives a call; a person's Stop gives `aborted`. */
const CUT_BY_RESTART = new Set(["interrupted", "abandoned"]);

/** Whether `result` is a call a restart cut off. */
export function cutByRestart(result: any): boolean {
  return !!result && result.isError === true && Array.isArray(result.diagnostics) && result.diagnostics.some((d: any) => CUT_BY_RESTART.has(d?.code));
}

/**
 * `result` with RESTART_NOTE after its output when a restart cut the call off (once: a result that has it already is
 * left as it is), else `result` itself. The output array is kept (written into: bash's keepOutput, src/bash-tool.ts,
 * relies on pi-durable's own array).
 */
export function withRestartNote<R>(result: R): R {
  const r: any = result;
  if (!cutByRestart(r)) return result;
  const out = Array.isArray(r.output) ? r.output : [];
  if (out.some((o: any) => o?.type === "text" && typeof o.text === "string" && o.text.includes(RESTART_NOTE))) return result;
  // on a line of its own, after what the call printed and before the error the result's diagnostics add
  const last = out.at(-1), sep = last?.type === "text" && typeof last.text === "string" && last.text !== "" && !last.text.endsWith("\n") ? "\n" : "";
  const item = { type: "text", text: `${sep}${RESTART_NOTE}\n` };
  try { out.push(item); } catch { return { ...r, output: [...out, item] }; }
  return (Array.isArray(r.output) ? r : { ...r, output: out }) as R;
}
