// 10: the server and its lifeline SIGKILLed together: the next start reaps the commands' processes ("startup: reaped").
import { killPids, lifelinePid, markersGone, must, newSession, project, serve, startMarkers, stop, type Step } from "./_lib.ts";

export default {
  n: 10, name: "sigkill-both-reap", limitMs: 120_000,
  async run() {
    const s = await serve();
    const n = await startMarkers((await newSession(await project())).id);
    const ll = lifelinePid();
    await stop(s, "SIGKILL");
    if (ll) killPids([ll]);
    const again = await serve();
    const left = await markersGone(2000);
    const reaped = /reaped \d+/.exec(again.out())?.[0] ?? "(no reaped line)";
    must(/reaped \d+/.test(again.out()), "no reaped line in the start log");
    must(left === 0, `${left} of ${n} marker process(es) left after the restart (${reaped}${ll ? "" : ", no lifeline pid file"})`);
    return `${reaped}${ll ? ` lifeline ${ll}` : " (no lifeline pid file)"}`;
  },
} satisfies Step;
