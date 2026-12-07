// (Stage 10.5t, security review SR5 F1, F2, S5) What a reaper may take for ours.
//  F1: a pidfile whose leader is gone names its group only while a member is known to be ours — in its .seen with the
//      exact start, carrying our marker, or started within the pidfile's window; a pidfile written before this boot names
//      nothing. Before, any group whose id was the gone leader's PID was ended: a stale pidfile (a server and its lifeline
//      killed together, a reboot) ended someone else's orphaned group that got the same id (SR5's R1, reproduced here
//      with a real group).
//  F2: the 60 s prune judges the pidfiles listed before its table was asked for; one written since waits (SR5's R2: a
//      command started while ps ran was taken for gone and its pidfile dropped).
//  S5: the remote helper's copyInto skips `.git` and `.piayn` by the host's path key (macOS, Windows: `.GIT/config`).
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProcTable, TreeOs } from "../src/platform/proc.ts";
import { reapAll, SEEN } from "../src/reap.ts";
import { pruneDeadAsync } from "../src/reap-async.ts";
import { POSIX } from "../src/ssh/confine.ts";
import { createRemoteFs } from "../src/ssh/remote-fs.ts";
import { tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

const tmp = tmpHome("piayn-reap-identity-");
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** ps' lstart (C locale, UTC) of a date. */
const lstart = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, "0"); return `${WD[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${d.getUTCFullYear()}`; };
const T0 = Date.UTC(2026, 11, 7, 8, 0, 0);
function pidfile(dir: string, pid: number, ms: number, name = String(pid), text = `${pid}\n`): string {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, name);
  writeFileSync(f, text);
  utimesSync(f, ms / 1000, ms / 1000);
  return f;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = (ok: () => boolean, ms: number, what: string) => poll(what, () => ok() || undefined, { ms });

describe("F1: a gone leader's group", () => {
  test("R1: a pidfile written a day ago does not end the orphaned group that now has its id (a real group)", async () => {
    const root = join(tmp, "r1"), out = join(tmp, "r1-sleep");
    mkdirSync(root, { recursive: true });
    // someone else's daemon shape: a session leader that leaves a child in its group and ends (spawned detached: setsid)
    const lead = Bun.spawn(["/bin/bash", "-c", `/bin/sleep 301 > /dev/null 2>&1 & echo $! > ${out}; exit 0`], { detached: true, stdout: "ignore", stderr: "ignore" } as any);
    await lead.exited;
    const g = lead.pid, child = Number(readFileSync(out, "utf8"));
    try {
      expect(alive(child)).toBe(true);
      const day = Date.now() - 86_400_000;
      pidfile(root, g, day, `mcp-${g}`, `${g} ${g} ${Math.floor(day / 1000)}\n`);
      const r = reapAll(root);
      expect([r.killed.includes(child), r.pruned, r.kept]).toEqual([false, 1, undefined]);
      await Bun.sleep(100);
      expect(alive(child)).toBe(true);
      expect(existsSync(join(root, `mcp-${g}`))).toBe(false);
    } finally { try { process.kill(child, "SIGKILL"); } catch {} }
    await until(() => !alive(child), 3000, "the test's sleep");
  });

  // this process 900 (group 900), init started at T0; a gone leader 500 whose group has 501 and 502, both started a
  // minute after its pidfile (not within its window)
  const base = (): ProcTable => new Map([
    [1, { ppid: 0, pgid: 1, uid: 1000, start: lstart(T0 - 86_400_000) }],
    [900, { ppid: 1, pgid: 900, uid: 1000, start: lstart(T0 - 50_000) }],
    [501, { ppid: 1, pgid: 500, uid: 1000, start: lstart(T0 + 60_000) }],
    [502, { ppid: 501, pgid: 500, uid: 1000, start: lstart(T0 + 70_000) }],
  ]);
  function reap(name: string, o: { table?: ProcTable; seen?: string; marked?: number[]; at?: number } = {}) {
    const dir = join(tmp, name, "host", "p1");
    const f = pidfile(dir, 500, o.at ?? T0);
    if (o.seen) writeFileSync(`${f}${SEEN}`, o.seen);
    const sent: string[] = [];
    const table = o.table ?? base();
    const tree: TreeOs = { table: () => table, marked: () => o.marked ?? [] };
    const r = reapAll(join(tmp, name), { tree, self: 900, signal: (pid, sig) => { if (sig === "SIGKILL") sent.push(String(pid)); }, ...(o.marked ? { nonces: ["c".repeat(32)] } : {}) });
    return { killed: sent.sort(), pruned: r.pruned, left: existsSync(f) };
  }

  test("nothing tells the group is ours: nothing is signalled, the pidfile goes", () => {
    expect(reap("none")).toEqual({ killed: [], pruned: 1, left: false });
  });
  test("a member in the .seen with its exact start: the whole group ends (502 was never seen)", () => {
    expect(reap("seen", { seen: `501\t${lstart(T0 + 60_000)}\n` })).toEqual({ killed: ["-500", "501", "502"], pruned: 1, left: false });
    // the same PID with another start is not ours: 501 is not ended by the memory, nor the group by it
    expect(reap("seen-other", { seen: `501\t${lstart(T0 + 59_000)}\n` })).toEqual({ killed: [], pruned: 1, left: false });
  });
  test("a member carrying our marker: the whole group ends", () => {
    expect(reap("marked", { marked: [502] })).toEqual({ killed: ["-500", "501", "502"], pruned: 1, left: false });
  });
  test("a member started within the pidfile's window (a command's `sleep &` whose shell ended at once): the group ends", () => {
    const table = base();
    table.set(503, { ppid: 1, pgid: 500, uid: 1000, start: lstart(T0 + 2000) });
    expect(reap("fresh", { table })).toEqual({ killed: ["-500", "501", "502", "503"], pruned: 1, left: false });
  });
  test("a pidfile written before this boot names nothing: not its PID's process, not its memory", () => {
    const table = base();
    table.set(1, { ppid: 0, pgid: 1, uid: 1000, start: lstart(T0) }); // booted at T0, the pidfile an hour before
    table.set(400, { ppid: 1, pgid: 400, uid: 1000, start: lstart(T0 - 3_600_000) }); // (a stepped clock: within its window)
    const dir = join(tmp, "boot", "host", "p1");
    const f = pidfile(dir, 400, T0 - 3_600_000);
    writeFileSync(`${f}${SEEN}`, `501\t${lstart(T0 + 60_000)}\n`);
    const sent: string[] = [];
    const r = reapAll(join(tmp, "boot"), { tree: { table: () => table, marked: () => [] }, self: 900, signal: (pid, sig) => { if (sig !== "SIGCONT") sent.push(`${pid} ${sig}`); } });
    expect([sent, r.pruned, existsSync(f), existsSync(`${f}${SEEN}`)]).toEqual([[], 1, false, false]);
  });
});

describe("F2: the prune's list comes before its table", () => {
  test("a pidfile written while ps ran stays (and one whose mtime is after the ask); a gone one goes", async () => {
    const root = join(tmp, "f2"), dir = join(root, "host", "p1");
    const gone = pidfile(dir, 4242, Date.now() - 10_000);
    const later = pidfile(dir, 4244, Date.now() + 30_000); // listed, but written (again) after the table was asked for
    let during = "";
    const table = [`    1     0     1     0 ${lstart(Date.now() - 86_400_000)}`, `  900     1   900  1000 ${lstart(Date.now() - 50_000)}`].join("\n");
    const r = await pruneDeadAsync(root, {
      runAsync: async () => {
        during = pidfile(dir, 4243, Date.now()); // a command started meanwhile: not in the table
        return { status: 0, stdout: `${table}\n` };
      },
    });
    expect([existsSync(gone), existsSync(during), existsSync(later), r.pruned]).toEqual([false, true, true, 1]);
  });
});

describe("S5: the remote helper's copyInto by the host's path key", () => {
  test("a macOS host: `.GIT/config` and `.Piayn/x` are not copied, the rest is", async () => {
    const from = join(tmp, "s5-from"), into = join(tmp, "s5-into");
    for (const d of [join(from, ".GIT"), join(from, ".Piayn"), join(from, "sub", ".Git"), into]) mkdirSync(d, { recursive: true });
    for (const f of [".GIT/config", ".Piayn/x", "sub/.Git/HEAD", "ok.txt"]) writeFileSync(join(from, f), "x\n");
    const fs = createRemoteFs(tmp, POSIX, undefined, "darwin");
    const r: any = await fs.call("copyInto", [{ from, into, files: [".GIT/config", ".Piayn/x", "sub/.Git/HEAD", "ok.txt"] }], undefined);
    expect([r.ok, r.value?.copied.map((c: any) => c.path)]).toEqual([true, ["ok.txt"]]);
    expect([".GIT", ".Piayn", "sub"].map((d) => existsSync(join(into, d)))).toEqual([false, false, false]);
  });
});
