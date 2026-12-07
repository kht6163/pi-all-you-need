/**
 * Messages a reporter follows, left queued in a session gone idle (Stage 6.1m, D343; src/durable-wait.ts
 * withdrawStranded). pi-durable keeps the queue behind a failed run (afterFailedRun "keep"), and a message sent to a
 * session idle with such a queue queues behind it, so it would wait for a run nobody starts. A reporter that waits by
 * notify (no invocation, no watch) no longer sees that happen, as the waits before it did (gone, Stage 10.4f):
 * here each session that stops working (agent.activity's ended sessions) is looked at once, and at start-up every
 * session with such a message queued (Harness.inspect's queued submissions that carry a notify: a stop between a run's
 * end and its look). What is taken back settles IDLE_SETTLEMENT, so the reporter tells its parent the session went idle
 * without taking it, as before. A person's own queued messages (nobody follows them) stay, as pi-durable keeps them.
 * The reporter itself looks once right after its send (a message that queued behind such a queue).
 * (Stage 10.4f, D494) logOldPhases: at the start, before the harness resumes (src/server.ts), how many reporters made
 * before 6.1m–6.1q are still in a phase that waited (src/durable-wait.ts oldPhases; each now reads its message once):
 * the line to see in an upgraded home's log.
 */
import { context, type Agent } from "../agent.ts";
import { oldPhases, oldPhasesLine, withdrawStranded } from "../durable-wait.ts";
import { errLine } from "../mask.ts";
import type { Log } from "./route.ts";

export type StrandedDeps = { agent: Agent; log: Log };

/** Starts the looks; `look` (tests): one session's, the number taken back. */
export function registerStranded({ agent, log }: StrandedDeps): { look: (id: string | number) => Promise<number> } {
  let failures = 0;
  const look = async (id: string | number): Promise<number> => {
    try {
      const n = await withdrawStranded(agent.harness, Number(id), context);
      if (n) log(`session ${id}: ${n} followed message(s) left queued while it is idle taken back`);
      return n;
    } catch (e) {
      if (failures++ < 5) log(`session ${id}: queued messages not looked at (${errLine(e)})`);
      return 0;
    }
  };
  agent.activity.onChange((e) => { for (const id of Object.keys(e.ended ?? {})) void look(id); });
  void (async () => {
    const seen = (await agent.harness.inspect(context)).submissions.filter((s: any) => s.status === "queued" && s.notify).map((s: any) => Number(s.conversationId));
    for (const id of new Set(seen)) await look(id);
  })().catch((e) => log(`queued messages not looked at after the start (${errLine(e)})`));
  return { look };
}
/** (Stage 10.4f, D494) Logs the live tasks still in an old reporter phase (none: no line); before the harness resumes. */
export async function logOldPhases(agent: Agent, log: Log): Promise<void> {
  try {
    const line = oldPhasesLine(oldPhases((await agent.harness.inspect(context)).tasks));
    if (line) log(line);
  } catch (e) { log(`old reporter phases not counted (${errLine(e)})`); }
}
