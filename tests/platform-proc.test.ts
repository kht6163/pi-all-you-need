// The platform layer's process facts (Stage 10.5a, D510; plan A §1.3): src/platform/proc.ts over POSIX ps, Linux and
// macOS alike — the ps table and lstart (C locale, UTC), who a pidfile names (its mtime's window), the marker sweep,
// groups by signal 0, the fail-safe when ps cannot be used, and the small callers that read /proc before (LSP memory,
// the service's parent check, the supervisor's start-up environment). Fixtures tests/fixtures/ps/linux-*.txt are this
// computer's ps output for processes started under `env -i` (no other environment in them). Run:
//   bun test tests/platform-proc.test.ts
import { randomBytes } from "node:crypto";
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostOs, psBin } from "../src/platform/index.ts";
import {
  argsOf, groupAlive, groupHasMembers, hostTree, parentPid, parseLstart, pidfileProc, psProblem, psTable, psTableAsync,
  psRunAsync, psTableMarked, psWarning, readPidfile, reapKeptLine, rssTreeKb, samePidfile, startupEnvNames, type OsRun,
  type OsRunAsync,
} from "../src/platform/proc.ts";
import { code } from "./helpers/code-ast.ts";
import { callSites, importsOf } from "./helpers/ts-calls.ts";
import { buildLifeline } from "../src/lifeline.ts";
import { reapFiles } from "../src/reap.ts";
import { endTree, parsePsTable, treeOf } from "../src/ssh/remote-tree.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

const FIX = join(import.meta.dir, "fixtures", "ps");
const fixture = (name: string) => readFileSync(join(FIX, name), "utf8");
const UID = process.getuid!();
const NONCE = randomBytes(16).toString("hex");
/** The fixture's lines with their uid column (1000 when captured) made this process' own. */
const marked = () => fixture("linux-marked.txt").replace(/^(\s*\d+\s+)1000 /gm, `$1${UID} `).replaceAll("PIAYN_RUN=0123456789abcdef0123456789abcdef", `PIAYN_RUN=${NONCE}`);
/** A fake ps: answers by the args it gets; records each call. */
function fakePs(answer: (args: string[]) => { status: number | null; stdout: string }) {
  const calls: string[][] = [];
  const run: OsRun = (file, args) => { calls.push([file, ...args]); return answer(args); };
  return { run, calls, o: { run, ps: "/bin/ps" } };
}
const ok = (stdout: string) => ({ status: 0, stdout });
const dir = tmpHome("piayn-platform-proc-");

describe("the ps table and lstart", () => {
  test("parseLstart: C locale, UTC, a padded day; another shape is undefined", () => {
    expect(parseLstart("Mon Dec  7 09:13:43 2026")).toBe(Date.UTC(2026, 11, 7, 9, 13, 43));
    expect(parseLstart(" Sat Sep 26 21:53:48 2026 ")).toBe(Date.UTC(2026, 8, 26, 21, 53, 48));
    expect(parseLstart("Mon Dec 17 00:00:00 2026")).toBe(Date.UTC(2026, 11, 17));
    for (const bad of ["", "2026-12-07T09:13:43Z", "lun déc  7 09:13:43 2026", "Mon Foo  7 09:13:43 2026", "Mon Dec  7 09:13 2026"]) expect(parseLstart(bad)).toBeUndefined();
  });

  test("psTable parses the Linux fixture (pid ppid pgid uid lstart) with the C locale and UTC asked of ps", () => {
    const f = fakePs(() => ok(fixture("linux-table.txt")));
    const r = psTable(f.o);
    expect("table" in r).toBe(true);
    const t = (r as { table: Map<number, any> }).table;
    expect(t.size).toBe(5);
    expect(t.get(2849055)).toEqual({ ppid: 1, pgid: 2849051, uid: 1000, start: "Mon Dec  7 09:13:43 2026" });
    expect(t.get(1)!.start).toBe("Sat Sep 26 21:53:48 2026");
    expect(f.calls).toEqual([["/bin/ps", "-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="]]);
  });

  test("fail safe: no ps, an exit not 0, a ps that did not finish or printed no process — why, never an empty table", () => {
    expect(psTable({ ps: null })).toEqual({ why: "no ps in /bin or /usr/bin" });
    expect(psTable(fakePs(() => ({ status: 1, stdout: "" })).o)).toEqual({ why: "/bin/ps exited 1" });
    expect(psTable(fakePs(() => ({ status: null, stdout: "" })).o)).toEqual({ why: "/bin/ps did not finish" });
    expect(psTable(fakePs(() => ok("ps: lstart: keyword not found\n")).o)).toEqual({ why: "ps printed no process" });
    expect(psTable(fakePs(() => { throw new Error("spawn EACCES"); }).o)).toEqual({ why: "/bin/ps failed: spawn EACCES" });
    expect(psProblem({ ps: null })).toBe("no ps in /bin or /usr/bin");
    expect(psProblem(fakePs(() => ok(fixture("linux-table.txt"))).o)).toBeUndefined();
    expect(reapKeptLine("/bin/ps exited 1", 3)).toBe("reap: ps unusable (/bin/ps exited 1): 3 pidfile(s) kept");
    expect(psWarning("no ps in /bin or /usr/bin", "linux")).toEndWith("at the next start (install procps)");
    expect(psWarning("no ps in /bin or /usr/bin", "darwin")).toEndWith("at the next start (macOS' own /bin/ps is missing)");
    for (const os of ["linux", "darwin"] as const) expect(psWarning("ps printed 1 line(s) it could not read (a partial table)", os)).toEndWith("at the next start");
    // a tree over no table looks at nothing: endTree's looked is false, so a reaper keeps its pidfile
    expect(endTree(hostTree({ ps: null }), { nonce: NONCE, signal: () => { throw new Error("no signal without a table"); } })).toEqual({ killed: 0, looked: false });
  });

  test("psBin: /bin/ps first, then /usr/bin/ps, never PATH; hostOs: linux and darwin only", () => {
    expect(psBin((f) => f === "/usr/bin/ps")).toBe("/usr/bin/ps");
    expect(psBin(() => true)).toBe("/bin/ps");
    expect(psBin(() => false)).toBeUndefined();
    expect([hostOs("linux"), hostOs("darwin"), hostOs("win32"), hostOs("freebsd")]).toEqual(["linux", "darwin", undefined, undefined]);
  });
});

describe("who a pidfile names: the PID and the pidfile's mtime", () => {
  const start = "Mon Dec  7 09:13:43 2026", t = Date.UTC(2026, 11, 7, 9, 13, 43);
  test("samePidfile: lstart within [mtime - 5 s, mtime + 1 s] (whole seconds), else another process", () => {
    expect(samePidfile(start, t + 900)).toBe(true); // started at .0-.9, written ms later: lstart is the second before
    expect(samePidfile(start, t + 5000)).toBe(true);
    expect(samePidfile(start, t - 1000)).toBe(true);
    expect(samePidfile(start, t + 5001)).toBe(false); // the PID's process started over 5 s before the pidfile: not that one
    expect(samePidfile(start, t - 1001)).toBe(false); // started after the pidfile was written: the PID came round again
    expect(samePidfile("garbage", t)).toBe(false);
  });

  test("pidfileProc: same / other / gone over the table; the older 'pid pgid ticks' format reads its PID; no PID: undefined", () => {
    const table = (psTable(fakePs(() => ok(fixture("linux-table.txt"))).o) as { table: Map<number, any> }).table;
    const write = (name: string, text: string, mtimeMs: number) => { const f = join(dir, name); writeFileSync(f, text); utimesSync(f, mtimeMs / 1000, mtimeMs / 1000); return f; };
    const same = write("a", "2849051\n", t + 200);
    expect(readPidfile(same)).toEqual({ pid: 2849051, mtimeMs: t + 200 });
    expect(pidfileProc(same, table)).toEqual({ pid: 2849051, state: "same", row: table.get(2849051) });
    expect(pidfileProc(write("b", "2849053 2849053 123456\n", t + 200), table)?.state).toBe("same");
    expect(pidfileProc(write("c", "2849055", t + 3_600_000), table)).toEqual({ pid: 2849055, state: "other" });
    expect(pidfileProc(write("d", "424242", t), table)).toEqual({ pid: 424242, state: "gone" });
    for (const bad of ["", "x 1 2", "1", "-5", "1.5"]) expect(pidfileProc(write("e", bad, t), table)).toBeUndefined();
    expect(readPidfile(join(dir, "none"))).toBeUndefined();
  });
});

describe("the marker and the tree (src/ssh/remote-tree.ts over ps)", () => {
  test("hostTree.marked: Linux `ps ... e`, macOS `ps -E`; this uid, the mark as a word of its own, never this process", () => {
    const extra = `${process.pid} ${UID} bun x PIAYN_RUN=${NONCE}\n` // this process: never
      + `777 ${UID + 1} sleep 1 PIAYN_RUN=${NONCE}\n` // another account
      + `778 ${UID} sleep 1 XPIAYN_RUN=${NONCE} PIAYN_MCP_RUN=${NONCE}\n` // not the word
      + `779 ${UID} sleep 1 PIAYN_RUN=${NONCE}x\n`;
    const lin = fakePs(() => ok(marked() + extra));
    expect(hostTree({ ...lin.o, os: "linux" }).marked(NONCE).sort()).toEqual([2849051, 2849053, 2849055]);
    expect(lin.calls[0]).toEqual(["/bin/ps", "-A", "-ww", "-o", "pid=,uid=,args=", "e"]);
    const mac = fakePs(() => ok(marked()));
    expect(hostTree({ ...mac.o, os: "darwin" }).marked(NONCE)).toHaveLength(3);
    expect(mac.calls[0]).toEqual(["/bin/ps", "-A", "-E", "-ww", "-o", "pid=,uid=,command="]);
    expect(hostTree({ ...fakePs(() => ok(marked() + extra)).o, mark: "PIAYN_MCP_RUN" }).marked(NONCE)).toEqual([778]);
    expect(hostTree(lin.o).marked("not-a-nonce")).toEqual([]);
  });

  test("endTree over hostTree: what carries the marker and what is below it is stopped, then killed while still itself", () => {
    const table = fixture("linux-table.txt").replace(/^(\s*\d+\s+\d+\s+\d+\s+)1000 /gm, `$1${UID} `);
    const f = fakePs((args) => ok(args.includes("e") ? marked() : table));
    const sent: string[] = [];
    const r = endTree(hostTree({ ...f.o, os: "linux" }), { nonce: NONCE, self: 99_999_999, signal: (pid, sig) => { sent.push(`${sig} ${pid}`); } });
    expect(r).toEqual({ killed: 3, looked: true });
    expect(sent.filter((s) => s.startsWith("SIGSTOP")).sort()).toEqual(["SIGSTOP 2849051", "SIGSTOP 2849053", "SIGSTOP 2849055"]);
    expect(sent.filter((s) => s.startsWith("SIGKILL")).sort()).toEqual(["SIGKILL 2849051", "SIGKILL 2849053", "SIGKILL 2849055"]);
    expect(sent.some((s) => / (1|2)$/.test(s))).toBe(false); // init and kthreadd: never
  });
});

describe("the small callers' facts from ps", () => {
  test("rssTreeKb: the process and everything below it by the parent PID (not an orphan re-parented to init); gone: undefined", () => {
    const f = fakePs(() => ok(fixture("linux-rss.txt")));
    expect(rssTreeKb(2849051, f.o)).toBe(7840 + 7884);
    expect(rssTreeKb(2849055, f.o)).toBe(7788);
    expect(rssTreeKb(424242, f.o)).toBeUndefined();
    expect(f.calls[0]).toEqual(["/bin/ps", "-A", "-o", "pid=,ppid=,rss="]);
    expect(rssTreeKb(1, { ps: null })).toBeUndefined();
  });

  test("parentPid, argsOf, startupEnvNames: one `-p` look each; an environment ps hides (no PATH=) is undefined", () => {
    const f = fakePs((args) => ok(args.includes("ppid=") ? "  4242\n" : args.includes("args=") && !args.includes("e") ? "bun /x/bin/piayn.ts serve\n" : "bun /x/bin/piayn.ts serve PATH=/usr/bin HOME=/h BUN_OPTIONS=--smol\n"));
    expect(parentPid(10, f.o)).toBe(4242);
    expect(argsOf(10, f.o)).toBe("bun /x/bin/piayn.ts serve");
    expect([...startupEnvNames({ ...f.o, os: "linux", pid: 10 })!].sort()).toEqual(["BUN_OPTIONS", "HOME", "PATH"]);
    expect(f.calls.map((c) => c.slice(1).join(" "))).toEqual(["-o ppid= -p 10", "-ww -o args= -p 10", "-ww -o args= e -p 10"]);
    const mac = fakePs(() => ok("bun /x/bin/piayn.ts serve PATH=/usr/bin\n"));
    expect(startupEnvNames({ ...mac.o, os: "darwin", pid: 10 })).toEqual(new Set(["PATH"]));
    expect(mac.calls[0]!.slice(1)).toEqual(["-E", "-ww", "-o", "command=", "-p", "10"]);
    expect(startupEnvNames({ ...fakePs(() => ok("/bin/bash -c x\n")).o, pid: 10 })).toBeUndefined();
    expect([parentPid(10, { ps: null }), argsOf(10, { ps: null }), startupEnvNames({ ps: null })]).toEqual([0, undefined, undefined]);
    expect([parentPid(0), argsOf(-1)]).toEqual([0, undefined]);
  });
});

describe("macOS ps, as the Mac printed it (tests/fixtures/ps/darwin-smoke.txt: the smoke's --fixture, C locale, UTC)", () => {
  // The Mac smoke's own processes (step 20): the server, the lifeline below it, a command's group 40422 whose shell
  // ended (its sleeps re-parented to launchd, 1; 40426 the child of 40424). Lines end in spaces (BSD ps pads lstart).
  const text = () => fixture("darwin-smoke.txt");
  const S = "Mon Dec  7 12:43:45 2026";
  test("parsePsTable and parseLstart read every line; psTable asks macOS ps the same columns", () => {
    const t = parsePsTable(text());
    expect([...t.keys()]).toEqual([40410, 40417, 40423, 40424, 40425, 40426, 40427]);
    expect(t.get(40426)).toEqual({ ppid: 40424, pgid: 40422, uid: 501, start: S });
    expect(t.get(40417)).toEqual({ ppid: 40410, pgid: 40417, uid: 501, start: S });
    expect(parseLstart(t.get(40410)!.start)).toBe(Date.UTC(2026, 11, 7, 12, 43, 45));
    const f = fakePs(() => ok(text()));
    const r = psTable({ ...f.o, os: "darwin" });
    expect("table" in r && r.table.size).toBe(7);
    expect(f.calls).toEqual([["/bin/ps", "-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="]]);
  });
  test("treeOf: a group whose leader is gone (its members re-parented to 1), a root and what is below it", () => {
    const t = parsePsTable(text()), self = 99_999_999;
    expect([...treeOf(t, new Map(), 40422, self).keys()].sort()).toEqual([40423, 40424, 40425, 40426, 40427]);
    expect([...treeOf(t, new Map([[40424, S]]), undefined, self).keys()].sort()).toEqual([40424, 40426]);
    expect([...treeOf(t, new Map([[40410, S]]), undefined, self).keys()].sort()).toEqual([40410, 40417]);
    expect(treeOf(t, new Map([[40410, "Mon Dec  7 12:43:46 2026"]]), undefined, self).size).toBe(0); // another start: not that process
    expect([...treeOf(t, new Map([[40410, S]]), undefined, 40417).keys()]).toEqual([]); // never the caller or its ancestors
  });
});

describe("macOS ps prints uid_t signed (tests/fixtures/ps/darwin-*uid-negative.txt: the Mac's own lines, nobody is -2)", () => {
  // The Mac's launchd, appleeventsd (uid 55), distnoted as nobody (-2) and as uid 242, as its ps printed them: the -2
  // line did not read, so every table was partial and no reap, lifeline or sweep ran on macOS (Stage 10.5d to 10.5x).
  const plain = () => fixture("darwin-uid-negative.txt"), env = () => fixture("darwin-env-uid-negative.txt");
  const D = "Wed Dec  2 23:16:04 2026";
  const mine = (pid: number, rest = "") => `${String(pid).padStart(5)}     1 ${String(pid).padStart(5)} ${String(UID).padStart(5)} Mon Dec  7 12:43:45 2026    ${rest}\n`;
  test("psTable and psTableAsync read the -2 line as a row; psTableMarked too, and finds this uid's marker beside it", async () => {
    for (const out of [plain(), env()]) {
      const r = psTable({ ...fakePs(() => ok(out)).o, os: "darwin" });
      expect("table" in r && [...r.table.keys()]).toEqual([1, 859, 865, 868]);
      expect("table" in r && r.table.get(865)).toEqual({ ppid: 1, pgid: 865, uid: -2, start: D });
      const a = await psTableAsync({ runAsync: async () => ok(out), ps: "/bin/ps" });
      expect("table" in a && a.table.get(865)?.uid).toBe(-2);
    }
    const f = fakePs(() => ok(env() + mine(40423, `/bin/sleep 6011 PIAYN_RUN=${NONCE} PATH=/usr/bin`) + mine(40424, "/bin/sleep 6012")));
    const m = psTableMarked([{ mark: "PIAYN_RUN", nonce: NONCE }], { ...f.o, os: "darwin" });
    expect("table" in m && [m.table.size, m.marked]).toEqual([6, [40423]]);
    expect(f.calls).toEqual([["/bin/ps", "-A", "-E", "-ww", "-o", "pid=,ppid=,pgid=,uid=,lstart=,command="]]);
  });
  test("a line of another account whose lstart does not read is a row (its start as printed: never a pidfile's); one that could be ours is a partial table", () => {
    const odd = plain() + "  870     1   870   205 -\n";
    const r = psTable(fakePs(() => ok(odd)).o);
    expect("table" in r && r.table.get(870)).toEqual({ ppid: 1, pgid: 870, uid: 205, start: "-" });
    expect("table" in r && pidfileProc(join(dir, "none"), r.table)).toBeUndefined();
    for (const bad of [`  870     1   870 ${UID} -\n`, "  870     1   870   205\n", "  870     1   870\n", "  870     1   870   -\n"]) {
      expect(psTable(fakePs(() => ok(plain() + bad)).o)).toEqual({ why: "ps printed 1 line(s) it could not read (a partial table)" });
      expect(psTableMarked([], fakePs(() => ok(env() + bad)).o)).toEqual({ why: "ps printed 1 line(s) it could not read (a partial table)" });
    }
  });
});

describe("inconclusive (PPR §6-2): nothing is killed, the pidfile and its .seen stay", () => {
  // The 60 s prune drops a pidfile once nothing it names is alive; a reap kills what it names. A table that cannot tell
  // (a zombie leader, a fork between two looks, ps cut short) must not read as "gone".
  const S = "Mon Dec  7 12:43:45 2026", T = Date.UTC(2026, 11, 7, 12, 43, 45);
  const row = (pid: number, ppid: number, pgid: number) => `${String(pid).padStart(6)} ${String(ppid).padStart(6)} ${String(pgid).padStart(6)} ${String(UID).padStart(5)} ${S}\n`;
  const base = row(1, 0, 1) + row(40410, 1, 40410); // launchd, the caller
  let n = 0;
  const pidfile = (pid: number, seen?: string) => {
    const d = join(dir, `inc-${++n}`);
    mkdirSync(d);
    const f = join(d, `host-${pid}`);
    writeFileSync(f, `${pid} ${pid}\n`);
    utimesSync(f, (T + 200) / 1000, (T + 200) / 1000);
    if (seen !== undefined) writeFileSync(`${f}.seen`, seen);
    return f;
  };
  const reap = (f: string, tables: string[], onlyDead: boolean) => {
    const sent: string[] = [];
    let i = 0;
    const run: OsRun = () => ok(tables[Math.min(i++, tables.length - 1)]!);
    const r = reapFiles([f], { run, ps: "/bin/ps", os: "linux", caller: 40410, self: 40410, onlyDead, signal: (pid, sig) => { sent.push(`${sig} ${pid}`); } });
    return { r, sent, left: [existsSync(f), existsSync(`${f}.seen`)] };
  };

  // (Stage 10.8h, FX48 H3) a local shell writes its pidfile itself (`printf > file`, src/host-shell.ts): between the open
  // and the write it is empty. Dropped then, with its .seen, nothing named its process any more (a reap or the prune
  // reading it at that moment). Empty and written within PIDFILE_BEFORE_MS: the next look's; empty for longer: dropped
  test("an empty pidfile written just now is the next look's (kept with its .seen, nothing sent); its PID written, that look judges it; empty for longer than 5 s, dropped", () => {
    for (const onlyDead of [true, false]) for (const blank of ["", "\n"]) {
      const d = join(dir, `inc-${++n}`);
      mkdirSync(d);
      const f = join(d, "4500");
      writeFileSync(f, blank);
      writeFileSync(`${f}.seen`, `4501\t${S}\n`);
      const first = reap(f, [base], onlyDead);
      expect([onlyDead, blank, first.r.killed, first.r.pruned, first.sent, first.left]).toEqual([onlyDead, blank, [], 0, [], [true, true]]);
      writeFileSync(f, "4500\n"); // (gone, its group with no member, its .seen's process gone)
      const next = reap(f, [base], onlyDead);
      expect([next.r.pruned, next.sent, next.left]).toEqual([1, [], [false, false]]);
      writeFileSync(f, blank);
      writeFileSync(`${f}.seen`, `4501\t${S}\n`);
      utimesSync(f, (Date.now() - 6000) / 1000, (Date.now() - 6000) / 1000);
      const old = reap(f, [base], onlyDead);
      expect([old.r.pruned, old.sent, old.left]).toEqual([1, [], [false, false]]);
    }
  });

  test("a zombie leader (ps' table has no state: it reads as alive, its group with it): the prune keeps the pidfile and .seen", () => {
    const f = pidfile(500, `501\t${S}\n`);
    const { r, sent, left } = reap(f, [base + row(500, 40410, 500) + row(501, 1, 500)], true);
    expect([r.pruned, r.kept, sent, left]).toEqual([0, undefined, [], [true, true]]);
  });

  test("a fork between two looks (the parent in this table, its child only in the next): kept both times, nothing sent", () => {
    const f = pidfile(600, `601\t${S}\n`); // the leader gone; its .seen names the member that forks
    const first = base + row(601, 1, 600), next = first + row(602, 601, 600);
    for (const t of [first, next]) {
      const { r, sent, left } = reap(f, [t], true);
      expect([r.pruned, sent, left]).toEqual([0, [], [true, true]]);
    }
  });

  test("ps cut short (a line that does not read, or the process that ran it missing): why, not a table — neither the prune nor a reap drops or kills", () => {
    const cut = base + row(700, 1, 700) + " 40999      1    700";
    const noCaller = row(1, 0, 1) + row(700, 1, 700).replace("700", "701"); // (the pidfile's 700 is not in it, nor the caller)
    for (const t of [cut, noCaller]) for (const onlyDead of [true, false]) {
      const f = pidfile(700, `701\t${S}\n`);
      const { r, sent, left } = reap(f, [t], onlyDead);
      expect([r.killed, r.pruned, sent, left]).toEqual([[], 0, [], [true, true]]);
      expect(r.kept).toMatch(/^reap: ps unusable \(ps printed .*partial table.*\): 1 pidfile\(s\) kept$/);
    }
    expect(psTable({ ...fakePs(() => ok(cut)).o })).toEqual({ why: "ps printed 1 line(s) it could not read (a partial table)" });
    expect(psTable({ ...fakePs(() => ok(noCaller)).o, caller: 40410 })).toEqual({ why: "ps printed a partial table (pid 40410, which ran it, is not in it)" });
    expect("table" in psTable({ ...fakePs(() => ok(base)).o, caller: 40410 })).toBe(true);
  });

  test("psTableAsync: the same whole-table check", async () => {
    const runAsync = async () => ok(base + " 7");
    expect(await psTableAsync({ runAsync, ps: "/bin/ps" })).toEqual({ why: "ps printed 1 line(s) it could not read (a partial table)" });
    expect(await psTableAsync({ runAsync: async () => ok(base), ps: "/bin/ps", caller: 3 })).toEqual({ why: "ps printed a partial table (pid 3, which ran it, is not in it)" });
  });
});

describe.skipIf(!psBin())("this computer's ps", () => {
  test("the table holds this process with its parent and group; its lstart parses to a time before now", () => {
    const r = psTable();
    expect("table" in r).toBe(true);
    const row = (r as { table: Map<number, any> }).table.get(process.pid)!;
    expect(row.ppid).toBe(process.ppid);
    expect(row.uid).toBe(UID);
    const t = parseLstart(row.start)!;
    expect(t).toBeLessThanOrEqual(Date.now());
    expect(Date.now() - t).toBeLessThan(24 * 3600_000);
    expect(parentPid(process.pid)).toBe(process.ppid);
    expect(argsOf(process.pid)).toContain("bun");
    expect(rssTreeKb(process.pid)).toBeGreaterThan(1000);
    expect(psProblem()).toBeUndefined();
  });

  test("startupEnvNames: the environment this process started with, not a variable set since", () => {
    process.env.PIAYN_PLATFORM_SET_LATER = "1";
    try {
      const names = startupEnvNames()!;
      expect(names.has("PATH")).toBe(true);
      expect(names.has("PIAYN_PLATFORM_SET_LATER")).toBe(false);
    } finally { delete process.env.PIAYN_PLATFORM_SET_LATER; }
  });

  test("a fresh pidfile names its process; a group is alive while a member is, and has members once its leader is gone", async () => {
    const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const p = Bun.spawn(["/bin/sh", "-c", "sleep 6131 & exec sleep 6132"], { detached: true, env: { PATH: "/usr/bin:/bin", PIAYN_RUN: nonce }, stdio: ["ignore", "ignore", "ignore"] });
    try {
      const file = join(dir, "pidfile");
      writeFileSync(file, `${p.pid}\n`);
      const table = await poll("the group's two processes", () => { const r = psTable(); return "table" in r && [...r.table.values()].filter((x) => x.pgid === p.pid).length === 2 ? r.table : undefined; });
      expect(pidfileProc(file, table)?.state).toBe("same");
      utimesSync(file, Date.now() / 1000 + 3600, Date.now() / 1000 + 3600);
      expect(pidfileProc(file, table)?.state).toBe("other");
      expect(groupAlive(p.pid)).toBe(true);
      expect(groupHasMembers(p.pid)).toBe(true); // the leader and sleep 6131
      process.kill(p.pid, "SIGKILL");
      await p.exited;
      expect(groupHasMembers(p.pid)).toBe(true); // the leader's PID is free: what is left is a member
      // the marker finds the one left (it carries PIAYN_RUN=<nonce>; procps shows this uid's environments)
      const r = endTree(hostTree({ os: hostOs() }), { nonce });
      expect(r.looked).toBe(true);
      await poll("the group gone", () => !groupAlive(p.pid));
      expect(groupHasMembers(p.pid)).toBe(false);
    } finally { try { process.kill(-p.pid, "SIGKILL"); } catch {} }
  });
});

test("the layer imports Node built-ins and the SSH helper's tree only, Bun's API in proc.ts not index.ts (no /proc anywhere: tests/platform-lint.test.ts)", () => {
  for (const f of ["src/platform/index.ts", "src/platform/proc.ts"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    const from = [...src.matchAll(/^import[^;]*? from "([^"]+)";/gm)].map((m) => m[1]!);
    expect(from.filter((s) => !s.startsWith("node:") && !["./index.ts", "../ssh/remote-tree.ts", "../ssh/remote-os.ts"].includes(s))).toEqual([]);
  }
  // (Stage 10.6t, D528) index.ts goes into the SSH helper, which node may run: no Bun there. proc.ts runs in bun only
  // (the server, its lifeline: Bun.build target bun, run by process.execPath) and asks ps without blocking through
  // Bun.spawn — node:child_process' async calls lose their exit under macOS `bun test` (oven-sh/bun#45483).
  expect(code(["src/platform/index.ts"]).names.has("Bun")).toBe(false); // (AST)
  // (Stage 11.7b, D585: its imports and calls as the parser reads them)
  expect(importsOf("src/platform/proc.ts").filter((i) => i.from === "node:child_process").map((i) => i.names)).toEqual([["spawnSync"]]);
  expect(callSites("src/platform/proc.ts").some((c) => c.callee === "Bun.spawn")).toBe(true);
});

test("the SSH helper's bundle (target node) carries the platform index, never proc.ts (whose async ps is Bun.spawn); the lifeline's is target bun", async () => {
  const r = await Bun.build({ entrypoints: [join(ROOT, "src/ssh/remote-main.ts")], target: "node", metafile: true } as Parameters<typeof Bun.build>[0]);
  expect(r.success).toBe(true);
  const ins = Object.keys((r as unknown as { metafile: { inputs: Record<string, unknown> } }).metafile.inputs);
  expect(ins.some((i) => i.endsWith("platform/index.ts"))).toBe(true);
  expect(ins.filter((i) => i.endsWith("platform/proc.ts"))).toEqual([]);
  // the lifeline's own bundle (buildLifeline, at each server start) is target bun: Bun's "// @bun" pragma heads it
  await buildLifeline(join(dir, "lifeline.js"));
  expect(readFileSync(join(dir, "lifeline.js"), "utf8").startsWith("// @bun\n")).toBe(true);
}, 30_000);

describe("psRunAsync (Stage 10.6t, D528): Bun.spawn, the shapes execFile gave", () => {
  const sh = (script: string, o?: Parameters<OsRunAsync>[2]) => psRunAsync("/bin/sh", ["-c", script], o);
  test("exit 0 / not 0: the code and what it printed; a program that is not there, a signal: null", async () => {
    expect(await sh("printf 'a\\nb\\n'")).toEqual({ status: 0, stdout: "a\nb\n" });
    expect(await sh("printf out; exit 3")).toEqual({ status: 3, stdout: "out" });
    expect(await psRunAsync(join(dir, "no-such-ps"), [])).toEqual({ status: null, stdout: "" });
    expect(await sh("printf x; kill -9 $$")).toEqual({ status: null, stdout: "x" });
  });
  test("the output bound (maxBuffer): at it, the output; over it, null and the first maxBuffer bytes, the process killed", async () => {
    expect(await sh("head -c 10 /dev/zero | tr '\\0' x", { maxBuffer: 10 })).toEqual({ status: 0, stdout: "x".repeat(10) });
    expect(await sh("head -c 100 /dev/zero | tr '\\0' x", { maxBuffer: 10 })).toEqual({ status: null, stdout: "x".repeat(10) });
    const t0 = Date.now();
    expect(await sh("printf 0123456789ab; exec sleep 30", { maxBuffer: 10 })).toEqual({ status: null, stdout: "0123456789" });
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  test("the time bound (5000 ms; timeoutMs for a test): null and what it printed so far, the process killed", async () => {
    const t0 = Date.now();
    expect(await sh("printf x; exec sleep 30", { timeoutMs: 300 })).toEqual({ status: null, stdout: "x" });
    expect(Date.now() - t0).toBeLessThan(3000);
  }, 10_000);
  test("ps' own environment (C locale, UTC, PATH /usr/bin:/bin), nothing of this process'", async () => {
    const r = await psRunAsync("/usr/bin/env", []);
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n").filter(Boolean).sort()).toEqual(["LC_ALL=C", "PATH=/usr/bin:/bin", "TZ=UTC0"]);
  });
});
