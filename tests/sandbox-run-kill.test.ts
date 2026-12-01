// run() of src/project-sandbox.ts killed right after spawn (Stage 3.0u): a SIGKILL that reaches bwrap while it is still
// setting up (a few ms after spawn) used to kill only the outer bwrap; the inner one (pid 1 of the new pid namespace,
// --die-with-parent not armed yet) was left with PPID 1 holding the stdout/stderr pipes, so run() never resolved (Stop
// or a server shutdown during a goal check hung) and the sandbox leaked (with net, its fwd.py too). Abort, timeout and
// release() at 0-15 ms after spawn must all resolve promptly and leave no process of the sandbox behind. What the tree
// kill cannot reach (bwrap killed from outside during setup, its child reparented) only the grace ends: a killed run
// stops waiting for the output's end of file RUN_KILL_GRACE_MS after bwrap's exit. Skipped where bwrap cannot run. Run:
//   bun test tests/sandbox-run-kill.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bwrapAvailable } from "../src/sandbox.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { ProjectSandboxes, RUN_KILL_GRACE_MS, run, type RunResult } from "../src/project-sandbox.ts";
import { TAG, tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-runkill-");

/** Processes of this file's sandboxes: TAG in the command line (bwrap's binds, the command) or, for fwd.py (whose
 * command line is fixed), in its mounts (the project folder's path carries TAG). */
function ours(): { pid: number; ppid: number; cmd: string }[] {
  const out: { pid: number; ppid: number; cmd: string }[] = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      const cmd = readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ");
      const mine = cmd.includes(TAG) || (cmd.includes("fwd.py") && readFileSync(`/proc/${name}/mountinfo`, "utf8").includes(TAG));
      if (!mine) continue;
      const st = readFileSync(`/proc/${name}/stat`, "utf8");
      out.push({ pid: Number(name), ppid: Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]), cmd });
    } catch {} // gone meanwhile, or not ours to read
  }
  return out;
}

/** This process's child whose command line has `mark` (run()'s outer bwrap), polled for up to a second; 0 if none. */
async function childWith(mark: string): Promise<number> {
  for (const until = Date.now() + 1000; Date.now() < until; await Bun.sleep(1)) {
    for (const tid of readdirSync(`/proc/${process.pid}/task`)) {
      let kids: string[] = [];
      try { kids = readFileSync(`/proc/${process.pid}/task/${tid}/children`, "utf8").split(" ").filter((c) => /^\d+$/.test(c)); } catch {}
      for (const c of kids) { try { if (readFileSync(`/proc/${c}/cmdline`, "utf8").includes(mark)) return Number(c); } catch {} }
    }
  }
  return 0;
}

/** Resolves with run()'s result, or with "hung" when it has not resolved `ms` after `from()`. */
async function settles(p: Promise<RunResult>, from: () => number | undefined, ms: number): Promise<RunResult | "hung"> {
  let done: RunResult | undefined;
  p.then((r) => { done = r; });
  for (;;) {
    if (done) return done;
    const t = from();
    if (t !== undefined && Date.now() - t > ms) return "hung";
    await Bun.sleep(10);
  }
}

describe.skipIf(!bwrapAvailable())("run() killed while bwrap sets up", async () => {
  const runDir = join(tmp, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  // a real unix socket, so entry.sh starts the forwarder (fwd.py) in net runs
  const sock = join(tmp, "proxy.sock");
  const listener = Bun.listen({ unix: sock, socket: { data() {} } });
  const sbs = new ProjectSandboxes({ runDir, pgids: join(runDir, "pgids"), helperJs, net: "proxy", proxySocket: sock, homesDir: join(tmp, "homes") });
  // a failing run leaves its orphans: never leak them past this file
  afterAll(() => { sbs.stop(); listener.stop(true); for (const o of ours()) try { process.kill(o.pid, "SIGKILL"); } catch {} });
  const P = join(tmp, `proj${TAG}`);
  mkdirSync(P, { recursive: true });
  const sb = sbs.get({ id: "pkillaaaaaa", path: P });
  const cmd = ["sleep", `30.${TAG}`];

  test("abort and timeout at 0-15 ms after spawn resolve promptly and leave no sandbox process (net off and on)", async () => {
    const hung: string[] = [];
    for (const net of [false, true]) {
      for (let round = 0; round < 2; round++) {
        // all 16 at once: the load widens bwrap's setup window, like the parallel suite did
        await Promise.all(Array.from({ length: 16 }, async (_, d) => {
          const ac = new AbortController();
          let at: number | undefined;
          const p = run(sb, cmd, { signal: ac.signal, net });
          setTimeout(() => { at = Date.now(); ac.abort(); }, d);
          const r = await settles(p, () => at, 5000);
          if (r === "hung") hung.push(`abort net=${net} ${d} ms`);
          else expect(r).toMatchObject({ code: null, timedOut: false });
        }));
        const t0 = Date.now();
        await Promise.all(Array.from({ length: 16 }, async (_, d) => {
          const r = await settles(run(sb, cmd, { timeoutMs: d, net }), () => t0 + d, 5000);
          if (r === "hung") hung.push(`timeout net=${net} ${d} ms`);
          else expect(r).toMatchObject({ code: null, timedOut: true });
        }));
      }
    }
    expect(hung).toEqual([]);
    expect(sb.running.size).toBe(0);
    // nothing of these sandboxes is left: no orphaned (PPID 1) inner bwrap, no fwd.py, no sleep
    let left = ours();
    for (const until = Date.now() + 3000; left.length && Date.now() < until; left = ours()) await Bun.sleep(20);
    expect(left).toEqual([]);
  }, 90000);

  test("release() at 0-15 ms after spawn resolves promptly and leaves no sandbox process", async () => {
    const hung: string[] = [];
    for (let d = 0; d < 16; d++) {
      const q = { id: `pkillr${String(d).padStart(5, "0")}`, path: P };
      const p = sbs.run(q, cmd, { net: d % 2 === 1 });
      let at: number | undefined;
      setTimeout(() => { at = Date.now(); sbs.release(q.id); }, d);
      const r = await settles(p, () => at, 5000);
      if (r === "hung") hung.push(`release ${d} ms`);
      else expect(r).toMatchObject({ code: null, timedOut: false });
    }
    expect(hung).toEqual([]);
    let left = ours();
    for (const until = Date.now() + 3000; left.length && Date.now() < until; left = ours()) await Bun.sleep(20);
    expect(left).toEqual([]);
  }, 90000);

  test("bwrap killed from outside during setup: the orphan holds the output, the run waits for it until killed, then ends RUN_KILL_GRACE_MS later", async () => {
    // killSandbox() finds nothing to kill here (bwrap is gone, its child reparented): only the grace can end the run
    const bad: string[] = [];
    let graced = 0;
    for (let round = 0; round < 4 && graced === 0; round++) {
      await Promise.all(Array.from({ length: 16 }, async (_, d) => {
        const mark = `${40 + d}.${TAG}`;
        const ac = new AbortController();
        let done: RunResult | undefined;
        const p = run(sb, ["sleep", mark], { signal: ac.signal });
        p.then((r) => { done = r; });
        const outer = await childWith(mark);
        await Bun.sleep(d);
        if (outer) try { process.kill(outer, "SIGKILL"); } catch {}
        // longer than the grace: a run nobody killed waits for its output however long bwrap has been gone
        await Bun.sleep(RUN_KILL_GRACE_MS + 200);
        const orphan = ours().some((o) => o.cmd.includes(mark) && o.ppid !== process.pid);
        if (done) { if (orphan) bad.push(`${d} ms: ended while the orphan holds its output`); return; } // killed before the clone: no orphan, the run ended by itself
        if (!orphan) { bad.push(`${d} ms: pending with no orphan`); ac.abort(); await p; return; }
        const at = Date.now();
        ac.abort();
        const r = await settles(p, () => at, RUN_KILL_GRACE_MS + 3000);
        const took = Date.now() - at;
        if (r === "hung") { bad.push(`${d} ms: hung after abort`); return; }
        expect(r).toMatchObject({ code: null, timedOut: false });
        if (took < RUN_KILL_GRACE_MS - 50) bad.push(`${d} ms: ended ${took} ms after abort, before the grace`);
        graced++;
      }));
    }
    for (const o of ours()) try { process.kill(o.pid, "SIGKILL"); } catch {} // the orphans this test made
    expect(bad).toEqual([]);
    expect(graced).toBeGreaterThan(0);
    expect(sb.running.size).toBe(0);
    let left = ours();
    for (const until = Date.now() + 3000; left.length && Date.now() < until; left = ours()) await Bun.sleep(20);
    expect(left).toEqual([]);
  }, 90000);
});
