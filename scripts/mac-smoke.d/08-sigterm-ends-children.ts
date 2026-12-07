// 8: SIGTERM to the server ends its commands' processes (bash's, timeout's, the background tool's) within 2 s.
import { markersGone, must, newSession, project, serve, startMarkers, stop, type Step } from "./_lib.ts";

export default {
  n: 8, name: "sigterm-ends-children", limitMs: 90_000,
  async run() {
    const s = await serve();
    const n = await startMarkers((await newSession(await project())).id);
    await stop(s, "SIGTERM");
    const left = await markersGone(2000);
    must(left === 0, `${left} of ${n} marker process(es) left 2 s after SIGTERM`);
  },
} satisfies Step;
