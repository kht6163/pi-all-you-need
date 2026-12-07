// (Stage 10.5l) src/reap.ts's reapers off the server's event loop. A synchronous ps stops it 20-50 ms, and a reap
// takes several (endTree stops what it found and looks again until nothing new turns up): a project's release (a
// request), the runners' stop and the 60 s prune ran them on the loop.
// - release / stop: the same reapHostSessions / reapAll in a worker (src/reap-worker.ts) — nothing of them is copied, a
//   change there holds here; a worker that cannot start: on the loop (a reap is not skipped).
// - the prune (onlyDead): kills nothing and reads the table once — read without blocking (src/platform/proc.ts
//   psTableAsync) and given to reapAll as its tree; no pidfile: no ps at all (as before). (Stage 10.5t, SR5 F2) The
//   pidfiles judged are the ones listed BEFORE the table was asked for, and one written since (a PID's name taken again)
//   waits for the next prune: a list read after the table took a command started meanwhile for gone and dropped its
//   pidfile (the synchronous prune listed first, then read the table).
import { psTableAsync, type ProcTable, type PsAsyncOpts } from "./platform/proc.ts";
import { pidfiles, reapAll, reapHostSessions, type Reaped, type ReapOptions } from "./reap.ts";
import type { ReapJob } from "./reap-worker.ts";

const WORKER = new URL("./reap-worker.ts", import.meta.url).href;

function offLoop(job: ReapJob): Promise<Reaped> {
  return new Promise<Reaped>((resolve) => {
    const onLoop = () => (job.kind === "all" ? reapAll(job.root, job.o) : reapHostSessions(job.root, job.o));
    let w: Worker;
    try { w = new Worker(WORKER, { smol: true } as any); } catch { resolve(onLoop()); return; }
    let done = false;
    const finish = (r: () => Reaped) => {
      if (done) return;
      done = true;
      w.terminate();
      let v: Reaped;
      try { v = r(); } catch (e) { v = { killed: [], pruned: 0, kept: `reap failed: ${(e as Error).message}` }; }
      resolve(v);
    };
    w.onmessage = (e: MessageEvent<Reaped>) => finish(() => e.data);
    w.onerror = (e: ErrorEvent) => { e.preventDefault?.(); finish(onLoop); };
    w.addEventListener("close", () => finish(onLoop));
    w.postMessage(job);
  });
}
/** reapAll (src/reap.ts) off the event loop. */
export const reapAllAsync = (root: string, o: ReapOptions = {}): Promise<Reaped> => offLoop({ kind: "all", root, o });
/** reapHostSessions (src/reap.ts) off the event loop. */
export const reapHostSessionsAsync = (root: string, o: ReapOptions & { one?: boolean } = {}): Promise<Reaped> => offLoop({ kind: "host", root, o });
/** The 60 s prune (reapProcessGroups with onlyDead) on a table read without blocking. `o`: tests (a fake ps). */
export async function pruneDeadAsync(pgidDir: string, o?: PsAsyncOpts): Promise<Reaped> {
  const files = pidfiles(pgidDir);
  if (!files.length) return { killed: [], pruned: 0 };
  const asked = Date.now();
  const r = await psTableAsync(o);
  const table: ProcTable | undefined = "table" in r ? r.table : undefined;
  return reapAll(pgidDir, { onlyDead: true, writtenBefore: asked, tree: { table: () => table, marked: () => [] } }, files);
}
