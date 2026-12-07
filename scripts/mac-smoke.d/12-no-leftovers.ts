// 12: after steps 1-11 (each server ended by the runner): no process names the work folder or carries a marker.
import { W, MARK, ancestors, killPids, note, must, procs, sleep, type Step } from "./_lib.ts";

export default {
  n: 12, name: "no-leftovers", limitMs: 60_000,
  async run() {
    await sleep(2000);
    const mine = ancestors();
    const left = procs().filter((p) => !mine.has(p.pid) && (p.args.includes(W) || MARK.test(p.args)));
    note("left", left);
    killPids(left.map((p) => p.pid));
    must(left.length === 0, `${left.length} process(es) left: ${left.map((p) => `${p.pid} ${p.args.slice(0, 80)}`).join(" | ")}`);
  },
} satisfies Step;
