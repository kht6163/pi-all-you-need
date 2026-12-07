// The platform layer's process facts (Stage 10.5a, D510; plan A §1.3): src/platform/proc.ts over POSIX ps, Linux and
// macOS alike — the ps table and lstart (C locale, UTC), who a pidfile names (its mtime's window), the marker sweep,
// groups by signal 0, the fail-safe when ps cannot be used, and the small callers that read /proc before (LSP memory,
// the service's parent check, the supervisor's start-up environment). Fixtures tests/fixtures/ps/linux-*.txt are this
// computer's ps output for processes started under `env -i` (no other environment in them). Run:
//   bun test tests/platform-proc.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostOs, psBin } from "../src/platform/index.ts";
import {
  argsOf, groupAlive, groupHasMembers, hostTree, parentPid, parseLstart, pidfileProc, psProblem, psTable, psWarning,
  readPidfile, reapKeptLine, rssTreeKb, samePidfile, startupEnvNames, sweepMarked, type OsRun,
} from "../src/platform/proc.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

const FIX = join(import.meta.dir, "fixtures", "ps");
const fixture = (name: string) => readFileSync(join(FIX, name), "utf8");
const UID = process.getuid!();
const NONCE = "0123456789abcdef0123456789abcdef";
/** The fixture's lines with their uid column (1000 when captured) made this process' own. */
const marked = () => fixture("linux-marked.txt").replace(/^(\s*\d+\s+)1000 /gm, `$1${UID} `);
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
    expect(psWarning("no ps in /bin or /usr/bin")).toContain("(install procps)");
    // a tree over no table looks at nothing: endTree's looked is false, so a reaper keeps its pidfile
    expect(sweepMarked(NONCE, { ps: null, signal: () => { throw new Error("no signal without a table"); } })).toEqual({ killed: 0, looked: false });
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

  test("sweepMarked: what carries the marker and what is below it is stopped, then killed while still itself", () => {
    const table = fixture("linux-table.txt").replace(/^(\s*\d+\s+\d+\s+\d+\s+)1000 /gm, `$1${UID} `);
    const f = fakePs((args) => ok(args.includes("e") ? marked() : table));
    const sent: string[] = [];
    const r = sweepMarked(NONCE, { ...f.o, os: "linux", self: 99_999_999, signal: (pid, sig) => { sent.push(`${sig} ${pid}`); } });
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
      const r = sweepMarked(nonce, { os: hostOs() });
      expect(r.looked).toBe(true);
      await poll("the group gone", () => !groupAlive(p.pid));
      expect(groupHasMembers(p.pid)).toBe(false);
    } finally { try { process.kill(-p.pid, "SIGKILL"); } catch {} }
  });
});

test("the layer and its small callers read no /proc; the layer bundles with Node built-ins and the SSH helper's tree only", () => {
  // a path that starts with /proc in a string (comments may name it)
  const readsProc = /["'`]\/proc\b/;
  for (const f of ["src/platform/index.ts", "src/platform/proc.ts", "src/supervise.ts", "src/lsp/manager.ts"]) expect(`${f}: ${readsProc.test(readFileSync(join(ROOT, f), "utf8"))}`).toBe(`${f}: false`);
  expect(readFileSync(join(ROOT, "src/service.ts"), "utf8")).not.toContain("`/proc/${pid}");
  for (const f of ["src/platform/index.ts", "src/platform/proc.ts"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    const from = [...src.matchAll(/^import[^;]*? from "([^"]+)";/gm)].map((m) => m[1]!);
    expect(from.filter((s) => !s.startsWith("node:") && !["./index.ts", "../ssh/remote-tree.ts", "../ssh/remote-os.ts"].includes(s))).toEqual([]);
    expect(src).not.toMatch(/\bBun\./);
  }
});
