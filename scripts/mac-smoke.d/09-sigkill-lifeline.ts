// 9: SIGKILL to the server: the lifeline ends its commands' processes within 2 s.
import { markersGone, must, newSession, project, serve, startMarkers, stop, type Step } from "./_lib.ts";

export default {
  n: 9, name: "sigkill-lifeline", limitMs: 90_000,
  async run() {
    const s = await serve();
    const n = await startMarkers((await newSession(await project())).id);
    await stop(s, "SIGKILL");
    const left = await markersGone(2000);
    must(left === 0, `${left} of ${n} marker process(es) left 2 s after the server's SIGKILL`);
  },
} satisfies Step;
