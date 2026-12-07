// The macOS server smoke's runner (Stage 10.5d, D517; plan .wt/notes/10.5/design/plan-A.md §5.1, stage-2-3.md §7): a
// black-box run of `bin/piayn.ts serve` over HTTP only, the same on macOS (the-mac, over ssh by the integrator) and
// Linux (so it does not rot). Run by scripts/mac-smoke.sh, which sets the environment (the test servers' NO_* values,
// PIAYN_STUB=1, a HOME, TMPDIR and caches under the work folder) and tars the logs; not on its own:
//   bash scripts/mac-smoke.sh [--work <folder>] [--keep] [--fixture] [--only 13,16]
// The steps are scripts/mac-smoke.d/NN-<name>.ts (each a default export {n, name, limitMs, skip?, run}; shared code in
// _lib.ts), run in their number's order. Every step starts the servers it needs, and the runner ends every server and
// marker before and after each step: a failed step never leaves the next one a server that holds the home (the Mac run
// of 6233cd99: step 9 refused by step 8's server). Each has its own time limit (macOS has no `timeout` command) and
// prints "ok|FAIL|skip <n>-<name> <ms> [why]"; the table comes at the end, the exit code is the number of FAIL steps.
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Fail, LOGS, MARK, Skip, W, ancestors, endMarkers, killPids, live, note, procs, sleep, stopAll, type Step } from "./mac-smoke.d/_lib.ts";

const DIR = join(import.meta.dir, "mac-smoke.d");
const ONLY = new Set((process.env.MAC_SMOKE_ONLY ?? "").split(",").map((s) => Number(s.trim())).filter((n) => n > 0));

type Row = { n: number; name: string; result: "ok" | "FAIL" | "skip"; ms: number; why: string };
const rows: Row[] = [];

async function loadSteps(): Promise<Step[]> {
  const files = readdirSync(DIR).filter((f) => /^\d\d-[a-z0-9-]+\.ts$/.test(f)).sort();
  const steps: Step[] = [];
  for (const f of files) {
    const s = (await import(join(DIR, f))).default as Step;
    if (!s || s.n !== Number(f.slice(0, 2)) || `${f.slice(0, 2)}-${s.name}.ts` !== f) throw new Error(`mac-smoke: ${f} does not export its own step (n ${s?.n}, name ${s?.name})`);
    steps.push(s);
  }
  return steps;
}

async function step(s: Step) {
  const t0 = Date.now();
  let row: Row;
  const skip = s.skip?.();
  if (skip) row = { n: s.n, name: s.name, result: "skip", ms: 0, why: skip };
  else {
    await stopAll();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const why = await Promise.race([s.run(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Fail(`step time limit ${s.limitMs} ms`)), s.limitMs); })]);
      row = { n: s.n, name: s.name, result: "ok", ms: Date.now() - t0, why: why ?? "" };
    } catch (e: any) {
      if (e instanceof Skip) row = { n: s.n, name: s.name, result: "skip", ms: Date.now() - t0, why: e.message };
      else row = { n: s.n, name: s.name, result: "FAIL", ms: Date.now() - t0, why: e instanceof Fail ? e.message : `${e?.name ?? "error"}: ${e?.message ?? e}` };
    } finally {
      clearTimeout(timer);
      await stopAll().catch((e) => note("stopAll", String(e)));
    }
  }
  rows.push(row);
  note(`step ${s.n}`, row);
  console.log(`${row.result} ${s.n}-${s.name} ${row.ms}${row.why ? ` ${row.why.replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
}

let finished = false;
async function finish() {
  if (finished) return;
  finished = true;
  for (const s of live) try { s.p.kill("SIGKILL"); } catch {}
  endMarkers();
  // the last look: nothing this run started is left (a step's late body, a lifeline): ended by pid, a FAIL row
  await sleep(500);
  const mine = ancestors();
  const left = procs().filter((p) => !mine.has(p.pid) && (p.args.includes(W) || MARK.test(p.args)));
  if (left.length) {
    killPids(left.map((p) => p.pid));
    note("left at the end", left);
    rows.push({ n: 99, name: "final-sweep", result: "FAIL", ms: 0, why: `${left.length} process(es) left: ${left.map((p) => `${p.pid} ${p.args.slice(0, 80)}`).join(" | ")}` });
  }
  const fails = rows.filter((r) => r.result === "FAIL").length;
  const lines = ["", `mac-smoke ${process.platform} ${process.arch} bun ${Bun.version}`, "| # | step | result | ms | note |", "|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.n} | ${r.name} | ${r.result} | ${r.ms} | ${r.why.replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 200)} |`),
    `steps ${rows.length}: ok ${rows.filter((r) => r.result === "ok").length}, FAIL ${fails}, skip ${rows.filter((r) => r.result === "skip").length}`];
  console.log(lines.join("\n"));
  writeFileSync(join(LOGS, "table.md"), `${lines.join("\n")}\n`);
  process.exit(Math.min(fails, 100));
}

async function main() {
  const steps = await loadSteps();
  for (const s of steps) if (!ONLY.size || ONLY.has(s.n)) await step(s);
  await finish();
}

const onSignal = () => { console.error("mac-smoke.ts: interrupted"); void finish(); };
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
// a step's timer (the race above) leaves its body running: an unhandled rejection of a later await is that body's
process.on("unhandledRejection", (e: any) => note("late rejection", String(e?.message ?? e)));
main().catch((e) => { console.error(`mac-smoke.ts: ${e?.stack ?? e}`); void finish(); });
