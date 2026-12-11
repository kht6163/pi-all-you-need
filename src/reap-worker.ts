// (Stage 10.5l) src/reap-async.ts's worker: src/reap.ts's reapers as they are — their synchronous ps (several, endTree
// stops and looks again) block this thread, not the server's event loop. One job, one answer.
import { reapAll, reapHostSessions, type Reaped, type ReapOptions } from "./reap.ts";

declare var self: Worker; // (a worker's global scope; Bun's types have no WebWorker lib)

export type ReapJob = { kind: "all" | "host"; root: string; o: ReapOptions & { one?: boolean } };

self.onmessage = (e: MessageEvent<ReapJob>) => {
  const { kind, root, o } = e.data;
  let r: Reaped;
  try { r = kind === "all" ? reapAll(root, o) : reapHostSessions(root, o); } catch (err) { r = { killed: [], pruned: 0, kept: `reap failed: ${(err as Error).message}` }; }
  postMessage(r);
};
