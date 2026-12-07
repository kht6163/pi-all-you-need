// 20 (stage-2-3.md §7, §2.1-1): which programs' environments ps shows. A command (the bash tool) starts /bin/sleep,
// /bin/bash, this bun, node and python3 (when there) in the background; for each, whether `ps -E` (macOS) / `ps e`
// (Linux) shows the word PIAYN_RUN= — yes/no only, never a value (the command marker the lifeline and the next start
// sweep by: macOS hides a hardened or notarized program's environment). A "no" is a finding, not a failure; the step
// fails only when nothing started. With --fixture (MAC_SMOKE_FIXTURE=1) the run's processes' ps lines
// (`LC_ALL=C TZ=UTC0 ps -A -o pid=,ppid=,pgid=,uid=,lstart=`) go to logs/ps-fixture-<os>.txt (tests/fixtures/ps/).
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUN, DARWIN, LOGS, TAG, W, lifelinePid, markers, must, newSession, project, serve, toolOut, tools, until, type Proc, type Step } from "./_lib.ts";

/** Whether ps shows `PIAYN_RUN=` in process `pid`'s environment (the word only; the output is never kept). */
function shows(pid: number): boolean {
  const argv = DARWIN ? ["-E", "-ww", "-p", String(pid), "-o", "command="] : ["-ww", "e", "-p", String(pid), "-o", "args="];
  const r = spawnSync("ps", argv, { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: 10_000 });
  return /(^|\s)PIAYN_RUN=/.test(r.stdout ?? "");
}

export default {
  n: 20, name: "env-visible", limitMs: 90_000,
  async run() {
    const s = await serve();
    const sid = (await newSession(await project())).id;
    const idle = (n: number) => { const f = join(W, `idle-${n}-${TAG}.js`); writeFileSync(f, "setTimeout(() => {}, 600000);\n"); return f; };
    const py = DARWIN && existsSync("/opt/homebrew/bin/python3") ? "/opt/homebrew/bin/python3" : "python3";
    const cmd = [
      `/bin/sleep 6015.${TAG} >/dev/null 2>&1 &`,
      `/bin/bash -c 'sleep 6016.${TAG}; true' >/dev/null 2>&1 &`,
      `'${BUN}' '${idle(6017)}' >/dev/null 2>&1 &`,
      `if command -v node >/dev/null 2>&1; then node '${idle(6018)}' >/dev/null 2>&1 & fi`,
      `if command -v ${py} >/dev/null 2>&1; then ${py} -c 'import time; time.sleep(600)' 6019.${TAG} >/dev/null 2>&1 & fi`,
      "echo env-markers-started",
    ].join("\n");
    const [b] = await tools(sid, `STUB_BASH:${cmd}`);
    must(toolOut(b).includes("env-markers-started"), `the command: ${toolOut(b).slice(0, 200)}`);
    const kinds: [string, RegExp][] = [
      ["/bin/sleep", new RegExp(`^/bin/sleep 6015\\.${TAG}`)],
      ["/bin/bash", new RegExp(`^/bin/bash -c sleep 6016\\.${TAG}`)],
      ["bun", new RegExp(`idle-6017-${TAG}\\.js`)],
      ["node", new RegExp(`^\\S*node\\S* \\S*idle-6018-${TAG}\\.js`)],
      ["python3", new RegExp(`python3?\\S* -c .*6019\\.${TAG}`)],
    ];
    const found = await until("the background programs", () => { const m = markers(); return m.filter((p) => kinds[0]![1].test(p.args)).length && m.some((p) => kinds[2]![1].test(p.args)) ? m : undefined; }, 10_000, 100);
    const all: Proc[] = [...found];
    const row = kinds.map(([name, re]) => {
      const p = all.find((x) => re.test(x.args));
      return `${name} ${p ? (shows(p.pid) ? "yes" : "no") : "(not here)"}`;
    });
    if (process.env.MAC_SMOKE_FIXTURE === "1") {
      const pids = new Set([s.pid, lifelinePid(), ...all.map((p) => p.pid)].filter((p) => p > 0).map(String));
      const r = spawnSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC0" }, timeout: 10_000 });
      const lines = String(r.stdout ?? "").split("\n").filter((l) => pids.has(l.trim().split(/\s+/)[0] ?? ""));
      writeFileSync(join(LOGS, `ps-fixture-${process.platform}.txt`), `${lines.join("\n")}\n`);
      row.push(`fixture ${lines.length} line(s)`);
    }
    return row.join(", ");
  },
} satisfies Step;
