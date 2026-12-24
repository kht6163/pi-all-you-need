// Background tasks (Stage 3.9v, D180; src/background.ts + src/features/background.ts + agent.ts's entry view): the
// command check, durations, the texts, the text pipe (escapes, CR, masking, a secret split across chunks), BgOutput
// with a driven clock (3.9z3, D187: every write shows at once) and the log on disk (segments, the cap, reads from an offset, reopened) as units; then over HTTP in a real project's folder through
// the stub model's tool calls: start / output / list / stop, the agent's "[background]" message and its card when a task
// exits, the session's limit (the setting), plan mode's block, masking (output, tool reads, the message, the stream, the
// log), the log's cap and a runaway task stopped, a person's stop, live output on the session's stream, the running
// list and counts, a deleted session's task killed, and a restart marking a running task lost.
// Run: bun test tests/background.test.ts
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { summarize } from "../src/agent.ts";
import { BG_PUSH_MS, BG_QUIET_MS, BgOutput, BgRefused, BgTextPipe, bgCommand, bgDuration, bgMessage, bgOutcome, bgTail, MAX_BG_COMMAND, OutputLog, QuietWatch, type BgRecord, type BgTimers } from "../src/background.ts";
import { maskAll, registerSecret } from "../src/mask.ts";
import * as BGS from "../src/background.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, sseEvents, stateOf, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { storedMeta } from "./helpers/stored-doc.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
/** Code mode off: the stub model calls the tool directly (with code mode on, the default, too since Stage 12.3q, D630; for scripts only from Stage 4.1j, D198). */
const CODE_OFF = ["--code-mode", "off"];
const tmp = tmpHome("piayn-bg-");
const SECRET = "bg-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");

describe("src/background.ts", () => {
  test("bgCommand: trimmed; empty, NUL, too long, a known secret refused", () => {
    maskingOn();
    expect(bgCommand("  npm run dev \n")).toBe("npm run dev");
    const code = (raw: unknown) => { try { bgCommand(raw); return "ok"; } catch (e) { return e instanceof BgRefused ? `${e.status} ${e.code}` : String(e); } };
    expect([code(""), code(5), code("a\0b"), code("x".repeat(MAX_BG_COMMAND + 1)), code(`echo ${SECRET}`)]).toEqual(["400 bad_background", "400 bad_background", "400 bad_background", "413 text_too_long", "400 bad_background"]);
  });

  test("bgDuration as pi-pocket 0.26 shows it; outcomes; the tail from a line", () => {
    expect([bgDuration(7_400), bgDuration(125_000), bgDuration(600_000), bgDuration(3_723_000), bgDuration(-5)]).toEqual(["7s", "2m 05s", "10m 00s", "1h 02m 03s", "0s"]);
    expect(bgOutcome({ status: "exited", code: 2 })).toBe("exited with code 2");
    expect(bgOutcome({ status: "lost", code: null })).toContain("restarted");
    expect(bgTail("a\nbb\nccc\n\n", 100)).toEqual({ text: "a\nbb\nccc", clipped: false });
    expect(bgTail("line one\nline two\nthree", 12)).toEqual({ text: "three", clipped: true });
  });

  test("bgMessage: the head line, the command, the end of the output fenced", () => {
    const r: BgRecord = { id: "bgx1", sid: "1", command: "npm\n run dev", cwd: "/p", startedAt: 0, endedAt: 600_000, status: "exited", code: 1, notify: true, readAt: 0 };
    const m = bgMessage(r, "ready ``` x\nerror: port in use\n");
    expect(m.startsWith("[background] Task bgx1 exited with code 1 after 10m 00s.\nCommand: npm run dev\nIts output:\n\n````\nready ``` x\nerror: port in use\n````")).toBe(true);
    expect(bgMessage(r, "")).toContain("It printed nothing.");
    expect(bgMessage(r, `${"x".repeat(50)}\n`.repeat(200))).toContain("The end of its output");
  });

  test("(6.0r, D338) bgSupervision: the running ones a line each; in detail the newest kept ones with the end of their output, fenced; at most five", () => {
    maskingOn();
    const rec = (id: string, at: number, o: Partial<BgRecord> = {}): BgRecord => ({ id, sid: "9", command: "npm\n run dev", cwd: "/p", startedAt: at, status: "running", code: null, notify: true, readAt: 0, ...o });
    const list = [rec("bga1", 1000), rec("bgb1", 2000, { status: "exited", code: 1, endedAt: 62_000, command: `echo ${SECRET}` }), ...[3, 4, 5, 6, 7].map((n) => rec(`bgo${n}`, n * 1000, { status: "stopped", endedAt: n * 1000 + 1 }))];
    const tail = (r: BgRecord) => (r.id === "bgb1" ? "one\ntwo\nthree ``` x\nfour\n\n" : r.id === "bga1" ? "" : "done");
    expect(BGS.bgSupervision(list, tail, 122_000, false)).toEqual(["  background bga1: running, for 2m 01s · npm run dev"]);
    const d = BGS.bgSupervision(list, tail, 122_000, true);
    expect(d.filter((l) => l.startsWith("  background bg")).map((l) => /background (bg\w+):/.exec(l)![1])).toEqual(["bgo7", "bgo6", "bgo5", "bgo4", "bgo3"]);
    expect(d.at(-1)).toBe("  background: 2 more older ones not shown");
    const b = BGS.bgSupervision([list[0]!, list[1]!], tail, 122_000, true);
    expect(b).toEqual([
      "  background bgb1: exited with code 1, after 1m 00s, ended 1m 00s ago · echo [REDACTED]",
      "  its last output:\n````\ntwo\nthree ``` x\nfour\n````",
      "  background bga1: running, for 2m 01s · npm run dev",
      "  it printed nothing",
    ]);
    expect(JSON.stringify(b)).not.toContain(SECRET);
  });

  test("(4.9k) the quiet limit: QuietWatch on a monotonic clock; the quiet outcome and its message", async () => {
    let t = 0;
    const calls: number[] = [];
    const w = new QuietWatch(1000, () => calls.push(t), { mono: () => t, timer: false });
    t = 999; w.check();
    expect(calls).toEqual([]); // (one short of its limit)
    w.grew(); t = 1998; w.check();
    expect(calls).toEqual([]); // (output came: it counts again)
    t = 1999; w.check(); t = 9000; w.check();
    expect(calls).toEqual([1999]); // (once)
    const stopped = new QuietWatch(1000, () => calls.push(-1), { mono: () => t, timer: false });
    stopped.stop(); t += 5000; stopped.check();
    expect(calls).toEqual([1999]);
    // the wall clock an hour on: not quiet (performance.now)
    const real = Date.now;
    let fired = 0;
    const wall = new QuietWatch(60_000, () => fired++, { timer: false });
    Date.now = () => real() + 3_600_000;
    try { wall.check(); } finally { Date.now = real; }
    expect(fired).toBe(0);
    // its own timer looks (unref'd)
    const timed = new QuietWatch(60, () => fired++);
    for (const end = real() + 5000; !fired && real() < end; ) await Bun.sleep(20);
    timed.stop();
    expect(fired).toBe(1);
    const r: BgRecord = { id: "bgq1", sid: "1", command: "npm test", cwd: "/p", startedAt: 0, endedAt: 3_600_000, status: "quiet", code: null, notify: true, readAt: 0, quietMs: 3_600_000, quietMinutes: 60 };
    expect(bgOutcome(r)).toBe("was stopped: it printed nothing for 1h 00m 00s, its quiet limit");
    expect([bgOutcome({ status: "stopped", code: null }), bgOutcome({ status: "stopped", code: null, by: "person" })]).toEqual(["was stopped", "was stopped by a person"]); // (4.9l)
    expect(bgMessage(r, "hi\n")).toStartWith("[background] Task bgq1 was stopped: it printed nothing for 1h 00m 00s, its quiet limit after 1h 00m 00s.");
    expect(bgMessage(r, "hi\n")).toEndWith("If it is a server or watcher that can be quiet, start it again with quietMinutes 0.");
  });

  test("the text pipe: escapes (also one cut between chunks), CR, control characters, secrets (also split across chunks)", () => {
    maskingOn();
    const out: string[] = [];
    const p = new BgTextPipe((t) => out.push(t));
    const enc = (s: string) => new TextEncoder().encode(s);
    p.push(enc("\x1b[32mgreen\x1b"));
    p.push(enc("[0m line\r\nprogress 1\rprogress 2\r"));
    p.push(enc(`\nkey ${SECRET.slice(0, 12)}`));
    p.push(enc(`${SECRET.slice(12)} end\x07\n`));
    // a multi-byte character cut between two chunks
    const e = enc("é\n");
    p.push(e.subarray(0, 1));
    p.push(e.subarray(1));
    p.flush();
    expect(out.join("")).toBe("green line\nprogress 1\nprogress 2\nkey [REDACTED] end\né\n");
  });

  test("a task's output (BgOutput, a driven clock; Stage 3.9z3, D187): every write shows at once in the log, the live stream and a read, a word without a line end too; a secret inside one write is masked; a held escape goes out once quiet", () => {
    maskingOn();
    let now = 0, seq = 0;
    const due = new Map<number, { at: number; fn: () => void }>();
    const timers: BgTimers = { set: (fn, ms) => { due.set(++seq, { at: now + ms, fn }); return seq; }, clear: (h) => { due.delete(h as number); } };
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const next = [...due].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) { now = end; return; }
        due.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
    };
    const enc = (s: string) => new TextEncoder().encode(s);
    const dir = join(tmp, "now-1"), log = new OutputLog(dir, "bgn1", 1 << 20), pushes: string[] = [];
    const out = new BgOutput(log, { push: (_f, _t, text) => pushes.push(maskAll(text)), fail: (e) => { throw e; } }, timers);
    const disk = () => readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join("");
    // no line end, no quiet time: in the log and a read at once; on the stream after its batch (BG_PUSH_MS)
    out.write(enc("Done"));
    expect([disk(), log.read(0, 1 << 20).text, out.held]).toEqual(["Done", "Done", 0]);
    advance(BG_PUSH_MS);
    expect(pushes.join("")).toBe("Done");
    // a known secret inside one write is masked
    out.write(enc(` key ${SECRET} ok`));
    expect([disk().includes(SECRET), disk().endsWith("key [REDACTED] ok")]).toEqual([false, true]);
    // an escape cut at the end waits for its next bytes, and goes out (as text) once quiet
    out.write(enc(" \x1b["));
    expect(out.held).toBeGreaterThan(0);
    advance(BG_QUIET_MS);
    expect(out.held).toBe(0);
    out.end();
    expect(pushes.join("")).toBe(disk());
  });

  test("the log: segments, the cap (the oldest go whole, two stay), reads from an offset and the end, reopened", () => {
    const dir = join(tmp, "log1");
    const log = new OutputLog(dir, "bgt1", 4096);
    expect(log.seg).toBe(1024);
    let all = "";
    for (let i = 0; i < 1000; i++) { const l = `line ${i}\n`; all += l; log.append(l); }
    expect(log.end).toBe(Buffer.byteLength(all));
    const files = readdirSync(dir);
    const size = files.reduce((n, f) => n + statSync(join(dir, f)).size, 0);
    expect(size).toBeLessThanOrEqual(4096 + 1024);
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(log.start).toBeGreaterThan(0);
    // from 0: what was dropped is skipped; the text starts at a whole line and ends at the end
    const r = log.read(0, 1_000_000);
    expect(r.skipped).toBeGreaterThan(0);
    expect(r.text.endsWith("line 999\n")).toBe(true);
    expect(/^line \d+\n/.test(r.text)).toBe(true);
    // from the end: nothing; the last bytes only (max)
    expect(log.read(log.end, 100).text).toBe("");
    const tail = log.read(log.start, 15);
    expect(tail.text).toBe("line 999\n");
    log.close();
    const again = new OutputLog(dir, "bgt1", 4096);
    expect([again.start, again.end]).toEqual([log.start, log.end]);
    again.append("more\n");
    expect(again.read(log.end, 100).text).toBe("more\n");
    again.remove();
    expect(readdirSync(dir)).toEqual([]);
  });

  test("the entry view: a background card (masked by summarize)", () => {
    maskingOn();
    const st = summarize({ entries: [{ id: 3, kind: "piayn.background", data: { task: "bga1", command: `echo x`, status: "runaway", code: null, ms: 1200, output: `token ${SECRET}` }, model: [{ role: "user", content: "[background] Task bga1", timestamp: 5 }] }] }, { full: true });
    expect(st.items).toEqual([{ type: "background", task: "bga1", command: "echo x", status: "runaway", code: null, ms: 1200, output: "token [REDACTED]", text: "[background] Task bga1", entryId: 3, at: 5 }]);
  });
  test("the entry view: tasks that ended together (one message, Stage 4.3a) are a card each in one group, each with its part of the text", () => {
    maskingOn();
    const a = { task: "bga1", command: "echo a", status: "exited", code: 0, ms: 10, output: "a" }, b = { task: "bgb2", command: "echo b", status: "exited", code: 2, ms: 20, output: `b ${SECRET}` };
    const text = "[background] Task bga1 exited with code 0 after 0s.\nCommand: echo a\n\n[background] Task bgb2 exited with code 2 after 0s.\nCommand: echo b";
    const st = summarize({ entries: [{ id: 4, kind: "piayn.background", data: { tasks: [a, b, { task: 1 }] }, model: [{ role: "user", content: text, timestamp: 6 }] }] }, { full: true });
    expect(st.items).toEqual([
      { type: "background", ...a, text: "[background] Task bga1 exited with code 0 after 0s.\nCommand: echo a", group: 2, gi: 0, groupFailed: 1, entryId: 4, at: 6 },
      { type: "background", ...b, output: "b [REDACTED]", text: "[background] Task bgb2 exited with code 2 after 0s.\nCommand: echo b", group: 2, gi: 1, groupFailed: 1, entryId: 4, at: 6 },
    ]);
    // (Stage 4.6f, D217) groupFailed: the group's tasks that did not exit with code 0 (a runaway one too)
    const run = { task: "bgc3", command: "yes", status: "runaway", code: null, ms: 5, output: "y" };
    const three = summarize({ entries: [{ id: 5, kind: "piayn.background", data: { tasks: [a, b, run] }, model: [{ role: "user", content: "x", timestamp: 7 }] }] }, { full: true });
    expect(three.items.map((i: any) => [i.group, i.gi, i.groupFailed])).toEqual([[3, 0, 2], [3, 1, 2], [3, 2, 2]]);
    const ok = summarize({ entries: [{ id: 6, kind: "piayn.background", data: { tasks: [a, { ...a, task: "bgd4" }] }, model: [{ role: "user", content: "x", timestamp: 8 }] }] }, { full: true });
    expect(ok.items.map((i: any) => i.groupFailed)).toEqual([0, 0]);
  });
});

// (Stage 11.6a, RV2 #5) in-process with the real harness: a session whose queue stays full (a person away from an Ask
// card) gets a task's end message once a place is free, however long that takes (before: after 60 looks, ten minutes,
// the task was marked told and nothing went). The ten seconds between looks are 1 ms here (Bun.sleep, this test only).
describe("the end message to a session whose queue stays full", () => {
  test("waits until a place is free, then goes once", async () => {
    const { openAgent, createSession, sendMessage, withdrawQueued, context } = await import("../src/agent.ts");
    const { BackgroundTasks } = await import("../src/features/background.ts");
    const { LiveDoc } = await import("@earendil-works/pi-durable");
    const { gate } = await import("./helpers/gate.ts");
    const dir = join(tmp, "inproc-full"), data = join(dir, "data");
    mkdirSync(join(data, "background"), { recursive: true });
    const agent: any = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const h = agent.harness;
    h.resume();
    const sleep = Bun.sleep;
    let looks = 0, bg: any;
    try {
      const conv: any = await createSession(agent, dir);
      await sendMessage(conv, gate(dir, "full-long").hold, { requestId: "f-0" });
      await poll("the run", () => h.snapshot(LiveDoc, conv.id, context), { ok: (l: any) => !!l?.run });
      const fills = [];
      for (let i = 1; i <= 10; i++) fills.push(await sendMessage(conv, `fill ${i}`, { requestId: `f-${i}`, whenBusy: "followUp" }));
      writeFileSync(join(data, "background", "tasks.json"), JSON.stringify([{ id: "bgfull1", sid: String(conv.id), command: "echo x", cwd: dir, startedAt: 1, endedAt: 2, status: "exited", code: 0, notify: true, readAt: 0, bytes: 0, told: false }]));
      Bun.sleep = ((ms: any) => (ms === 10_000 ? (looks++, sleep(1)) : sleep(ms))) as any;
      bg = new BackgroundTasks({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true } as any, log: () => {}, dataDir: data, agent: () => agent });
      bg.resume();
      await poll("as many looks as the old bound (60)", () => looks, { ok: (n) => n >= 60 });
      expect(await withdrawQueued(conv, Number(fills[0]!.id))).toBe(1);
      const sub = await poll("the message", () => conv.commit((tx: any) => tx.submissionByRequest(conv.id, "background:bgfull1"), context), { ok: (s: any) => s !== undefined });
      const stored = () => JSON.parse(readFileSync(join(data, "background", "tasks.json"), "utf8"))[0];
      await poll("told", () => stored().told, { ok: (t) => t === true });
      // (Stage 13.3m) the storage closes at the next one's send and no session can be read any more: neither is a session
      // gone. The message waits (one log line, not one a look) and goes after the restart (before: marked told, never sent)
      await bg.close();
      const other: any = await createSession(agent, dir);
      writeFileSync(join(data, "background", "tasks.json"), JSON.stringify([{ ...stored(), id: "bgshut1", sid: String(other.id), told: false }]));
      const db = new Database(join(dir, "q.sqlite")), logs: string[] = [];
      const again = () => new BackgroundTasks({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true } as any, log: (l: string) => { logs.push(l); }, dataDir: data, agent: () => open });
      let open = agent;
      try {
        db.run("CREATE TRIGGER closed BEFORE INSERT ON submissions BEGIN SELECT RAISE(ABORT, 'no'); END");
        looks = 0;
        bg = again();
        bg.resume();
        await poll("looks after it, or told", () => looks >= 20 || stored().told);
        expect([stored().told, logs]).toEqual([false, [expect.stringContaining("bgshut1: their message was not sent")]]);
        await bg.close();
        await h.close(context).catch(() => {});
      } finally { db.run("DROP TRIGGER closed"); db.close(); }
      open = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
      try {
        bg = again();
        bg.resume();
        await poll("told after the restart", () => stored().told, { ok: (t) => t === true });
        expect(await open.harness.commit((tx: any) => tx.submissionByRequest(other.id, "background:bgshut1"), context)).toBeDefined();
      } finally { await bg.close(); await open.harness.close(context).catch(() => {}); }
    } finally {
      Bun.sleep = sleep;
      await bg?.close();
      await h.close(context).catch(() => {});
    }
  }, 30_000);
});

// (Stage 13.1p) in-process: a child's task ended and a send gate holds its message as its parent stops it (D540)
describe("an agent's stop while a send gate holds a task's end message", () => {
  test("a subagent's stop, a workflow's cancel (a restart after it): the message never goes, its reporter ends; a person's Stop leaves it; a message and a task after the stop go", async () => {
    const A = await import("../src/agent.ts");
    const { BackgroundTasks } = await import("../src/features/background.ts");
    const { SubagentsDoc } = await import("../src/subagents.ts");
    const { WorkflowDoc } = await import("../src/workflows.ts");
    const { taskGraphOnce } = await import("../src/durable-views.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { refuse } = await import("../src/refusal.ts");
    const { gate } = await import("./helpers/gate.ts");
    const dir = join(tmp, "inproc-stop");
    mkdirSync(dir, { recursive: true });
    let agent: any;
    const make = (): any => { const t: any = new BackgroundTasks({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true } as any, log: () => {}, dataDir: join(dir, "data"), agent: () => agent }); t.gatherMs = 0; return t; };
    let bg = make();
    const work = gate(dir, "stop-work"), offs: (() => void)[] = [];
    try {
      agent = await A.openAgent({ stub: true, dbPath: join(dir, "s.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true, background: { ...bg.toolDeps(), stopSession: (id: string) => bg.stopSession(id) } });
      const h = agent.harness;
      h.resume();
      const parent: any = await A.createSession(agent, { id: "p1", path: dir });
      const conv = (id: unknown) => h.conversation(Number(id), A.context);
      const st = async (id: unknown) => summarizedState(await conv(id));
      const idle = (id: unknown) => poll(`session ${id} idle`, () => st(id), { ok: (s: any) => !s.busy });
      const call = async (args: unknown) => { const { id } = await A.sendMessage(parent, `STUB_TOOL:subagent ${JSON.stringify(args)}`) as any; await (await h.submission(Number(id), A.context)).wait(A.context); };
      const went = (id: string, task: string) => (async () => (await (await conv(id)).commit((tx: any) => tx.submissionByRequest(Number(id), `background:${task}`), A.context)) !== undefined)();
      const reporters = async () => Object.values((await taskGraphOnce(h, A.context))?.tasks ?? {}).filter((t: any) => t?.kind === "piayn.subagent-reporter").length;
      const couriers = () => poll("the courier done", () => bg.couriers.size, { ok: (n: number) => n === 0 });
      /** Task `task` of session `sid` ended, its message at a send gate; answers what opens the gate. */
      const held = async (sid: string, task: string, relay?: string) => {
        const asked = Promise.withResolvers<void>(), until = Promise.withResolvers<void>();
        const off = A.registerSendGate((cid: string) => { if (cid !== sid) return undefined; asked.resolve(); return refuse(A.SendRefused, "shell_running", "a command runs", { status: 409, extra: { until: until.promise } }); });
        const open = () => { off(); until.resolve(); };
        offs.push(open);
        bg.recs.push({ id: task, sid, command: "echo x", cwd: dir, startedAt: 1, endedAt: 2, status: "exited", code: 0, notify: true, readAt: 0, bytes: 0, told: false, ...(relay ? { relay: { kind: "subagent", to: String(parent.id), name: relay, at: 1 } } : {}) });
        bg.tellSoon(sid);
        await asked.promise;
        return open;
      };

      await call({ action: "spawn", name: "kid", message: "hi" });
      const kid: string = ((await h.snapshot(SubagentsDoc, parent.id, A.context)) as any).agents.kid.sessionId;
      await poll("its report", async () => (await st(parent.id)).items.some((x: any) => x.type === "subagent-report"));
      await idle(parent.id);
      let open = await held(kid, "bgheld1", "kid");
      expect(await reporters()).toBe(1);
      await call({ action: "stop", name: "kid" });
      open();
      await couriers();
      expect([await went(kid, "bgheld1"), bg.find(kid, "bgheld1").told]).toEqual([false, true]);
      await poll("its reporter ended", reporters, { ok: (n) => n === 0 });
      // a message after the stop, and a task that ends after it: they go, a person's Stop while the gate holds it too
      await idle(parent.id);
      await call({ action: "message", name: "kid", message: "more" });
      await poll("the new message", async () => (await st(kid)).items.some((x: any) => x.type === "subagent-message" && x.text === "more"));
      await idle(kid);
      open = await held(kid, "bgheld2");
      await A.stopSession(await conv(kid));
      open();
      await couriers();
      expect(await went(kid, "bgheld2")).toBe(true);
      expect((await idle(kid)).items.filter((x: any) => x.type === "background").map((x: any) => x.task)).toEqual(["bgheld2"]);

      // a node at work, cancelled; the server starts again before the gate opens
      await idle(parent.id);
      await call({ action: "workflow", workflow: { op: "guide" } });
      await call({ action: "workflow", workflow: { op: "start", nodes: [{ id: "a", brief: work.hold, toolset: "read-only" }] } });
      const node = await poll("the node", async () => ((await h.snapshot(WorkflowDoc, parent.id, A.context)) as any).runs.wf1.nodes.a, { ok: (n: any) => n.state === "running" });
      await poll("its answer on", async () => (await st(node.sessionId)).busy);
      open = await held(node.sessionId, "bgheld3");
      expect((await agent.workflows.cancel(parent, "wf1", undefined)).ok).toBe(true);
      await bg.close();
      bg = make();
      bg.resume();
      open();
      await couriers();
      expect(await went(node.sessionId, "bgheld3")).toBe(false);
    } finally {
      work.open();
      for (const off of offs) off();
      await bg.close();
      await agent?.harness.close(A.context).catch(() => {});
      await agent?.codemode.close().catch(() => {});
    }
  }, 60_000);
});

describe("background tasks over HTTP (a local project, on this computer)", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  writeFileSync(join(P, "secret.txt"), `token ${SECRET}\n`);
  // (Stage 4.9k: a quiet-limit "minute" is 50 ms here (Stage 7.8c: was 100); the setting is 0 (none) but in the quiet test)
  const ENV = { PIAYN_STUB_SECRET: SECRET, PIAYN_BG_LOG_BYTES: "16384", PIAYN_BG_RUNAWAY_BYTES: "400000", PIAYN_BG_GATHER_MS: "500", PIAYN_BG_QUIET_UNIT_MS: "50" };
  let s: Srv, c: Client, sid = "", pid = "";
  beforeAll(async () => {
    s = await startServer({ home, env: ENV, args: CODE_OFF });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = await newSession(c, { projectId: pid });
    expect((await c.get("/api/background")).j.quietMinutes).toBe(60); // (the default)
    expect((await c.post("/api/background", { quietMinutes: 0 })).j).toEqual({ ok: true, limit: 10, quietMinutes: 0, heavy: 1 });
  }, 40000);
  afterAll(async () => { await s?.stop(); });

  const until = <T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => unknown, ms = 20000) => poll(what, probe, { ok, ms });
  const state = (id = sid) => stateOf(c, id);
  const idle = (id = sid) => until("the session idle", () => state(id), (st: any) => !st.busy);
  /** One background tool call through the stub model: the tool's result text. */
  async function call(args: Record<string, unknown>, id = sid): Promise<string> {
    await idle(id);
    const before = ((await state(id)).items ?? []).filter((x: any) => x.type === "tool").length;
    expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_TOOL:background ${JSON.stringify(args)}` })).status).toBe(202);
    const st = await until("the call's result", () => state(id), (st: any) => { const t = (st.items ?? []).filter((x: any) => x.type === "tool"); return t.length > before && t.at(-1).status !== "pending" && t.at(-1).status !== "running"; });
    return String(st.items.filter((x: any) => x.type === "tool").at(-1).output ?? "");
  }
  const idOf = (text: string) => /\b(bg[a-z0-9]+)\b/.exec(text)?.[1] ?? "";
  const tasks = async (id = sid) => (await c.get(`/api/sessions/${id}/background`)).j.tasks as any[];
  const task = async (tid: string, id = sid) => (await tasks(id)).find((t: any) => t.id === tid);

  test("start; it ends by itself: the agent's [background] message and its card; output and list", async () => {
    const started = await call({ action: "start", command: "echo first; pwd; sleep 0.3; echo last; exit 3" });
    expect(started).toContain(`in ${P}`);
    const tid = idOf(started);
    expect(tid).not.toBe("");
    const st = await until("the card", state, (st: any) => (st.items ?? []).some((i: any) => i.type === "background" && i.task === tid) && !st.busy);
    const card = st.items.find((i: any) => i.type === "background");
    expect(card).toMatchObject({ task: tid, status: "exited", code: 3, output: `first\n${P}\nlast` });
    expect(card.text.startsWith(`[background] Task ${tid} exited with code 3 after `)).toBe(true);
    // the stub answered the message (a turn of its own)
    expect(st.items.some((i: any) => i.type === "assistant" && String(i.text).startsWith(`stub reply: [background] Task ${tid}`))).toBe(true);
    // (Stage 12.4a, D631) the list's row: its output's last two lines
    expect(await task(tid)).toMatchObject({ status: "exited", code: 3, notify: true, tail: [P, "last"] });
    expect(await call({ action: "output", id: tid })).toBe(`${tid}: exited with code 3, after ${/after (\S+(?: \S+)?)\./.exec(card.text)![1]}.\nfirst\n${P}\nlast\n`);
    expect(await call({ action: "output", id: tid })).toContain("Nothing new since the last read.");
    expect(await call({ action: "list" })).toContain(`${tid}: exited with code 3, after`);
    expect(await call({ action: "output", id: "bgnope" })).toContain("There is no background task bgnope");
    await waitLog(s, `background task ${tid} exited with code 3`);
  }, 40000);

  test("a running task: live output on the session's stream, read while it prints, the counts, stop (no message)", async () => {
    await maskingOn(s);
    const id = await newSession(c, { projectId: pid });
    const events: { ev: string; data: any }[] = [];
    const ac = new AbortController();
    await sseEvents(`${s.base}/api/sessions/${id}/events`, { signal: ac.signal, each: (e) => { if (e.event && e.data) events.push({ ev: e.event, data: JSON.parse(e.data) }); } });
    try {
      const started = await call({ action: "start", command: "for i in 1 2 3 4 5 6; do echo tick$i; sleep 0.1; done; cat secret.txt; sleep 30" }, id);
      const tid = idOf(started);
      // the stream carries the output while it prints (display-masked), in order, from byte 0 on
      const live = await until("live output", () => events.filter((e) => e.ev === "bg-output" && e.data.task === tid), (l) => l.map((e) => e.data.text).join("").includes("[REDACTED]"));
      const text = live.map((e) => e.data.text).join("");
      expect(text.startsWith("tick1\ntick2\n")).toBe(true);
      expect(text).not.toContain(SECRET);
      expect(live[0].data.from).toBe(0);
      for (let i = 1; i < live.length; i++) expect(live[i].data.from).toBe(live[i - 1].data.to);
      expect(events.some((e) => e.ev === "background" && e.data.id === id && e.data.running === 1)).toBe(true);
      // the running list, the state's count, the output for people (the end, masked)
      const all = (await c.get("/api/background")).j;
      expect(all.running.some((t: any) => t.id === tid && t.sessionId === id && t.status === "running")).toBe(true);
      // (Stage 12.4a, D631) each list's row: the output's last two lines, display-masked; the state's: none (no log read)
      expect([all.running.find((t: any) => t.id === tid).tail, (await task(tid, id)).tail]).toEqual([["tick6", "token [REDACTED]"], ["tick6", "token [REDACTED]"]]);
      expect((await state(id)).background).toMatchObject({ running: 1 });
      expect((await state(id)).background.tasks.find((t: any) => t.id === tid).tail).toBeUndefined();
      const out = (await c.get(`/api/sessions/${id}/background/${tid}`)).j;
      expect(out.text).toContain("tick6\ntoken [REDACTED]\n");
      expect(out.from).toBe(0);
      const from = (await c.get(`/api/sessions/${id}/background/${tid}?from=6`)).j;
      expect(from.text.startsWith("tick2\n")).toBe(true);
      // the agent's read: masked; then stop
      const read = await call({ action: "output", id: tid }, id);
      expect(read).toContain(`${tid}: running, for `);
      expect(read).toContain("token [REDACTED]");
      expect(read).not.toContain(SECRET);
      expect(await call({ action: "stop", id: tid }, id)).toBe(`Stopped ${tid}.`);
      expect(await task(tid, id)).toMatchObject({ status: "stopped", code: null });
      await until("running 0", () => events.some((e) => e.ev === "background" && e.data.id === id && e.data.running === 0), Boolean);
      expect((await c.get("/api/background")).j.running.some((t: any) => t.id === tid)).toBe(false);
      // a stop sends no message to the agent
      await Bun.sleep(300);
      expect(((await state(id)).items ?? []).some((i: any) => i.type === "background")).toBe(false);
      expect(JSON.stringify(await state(id))).not.toContain(SECRET);
      expect(s.log()).not.toContain(SECRET);
    } finally { ac.abort(); }
  }, 40000);

  test("tasks that end together: one message, a card each in one group, one turn (an idle session waits for the second); a stopped one is not told", async () => {
    const id = await newSession(c, { projectId: pid });
    const wait = (f: string) => `until [ -e ${f} ]; do sleep 0.05; done`;
    const a = idOf(await call({ action: "start", command: `${wait("go-batch")}; echo one` }, id));
    const b = idOf(await call({ action: "start", command: `${wait("go-batch")}; sleep 0.1; echo two; exit 2` }, id));
    const stopped = idOf(await call({ action: "start", command: "sleep 30" }, id));
    await call({ action: "stop", id: stopped }, id);
    await idle(id);
    writeFileSync(join(P, "go-batch"), "");
    try {
      const st = await until("the cards", () => state(id), (st: any) => (st.items ?? []).filter((i: any) => i.type === "background").length >= 2 && !st.busy);
      const cards = st.items.filter((i: any) => i.type === "background");
      expect(cards.map((i: any) => [i.task, i.status, i.code, i.group, i.gi, i.groupFailed])).toEqual([[a, "exited", 0, 2, 0, 1], [b, "exited", 2, 2, 1, 1]]);
      expect(cards[0].entryId).toBe(cards[1].entryId);
      expect(cards[0].text.startsWith(`[background] Task ${a} exited with code 0 after `)).toBe(true);
      expect(cards[1].text.startsWith(`[background] Task ${b} exited with code 2 after `)).toBe(true);
      // one turn for both, and nothing about the stopped task
      expect(st.items.filter((i: any) => i.type === "assistant" && String(i.text).startsWith("stub reply: [background]")).length).toBe(1);
      await Bun.sleep(300);
      expect(JSON.stringify((await state(id)).items)).not.toContain(`Task ${stopped}`);
      expect((await task(a, id)).status).toBe("exited");
    } finally { rmSync(join(P, "go-batch"), { force: true }); }
  }, 40000);

  test("a busy session takes the message as a steer: inside the running answer, right after its tool call", async () => {
    const id = await newSession(c, { projectId: pid });
    const tid = idOf(await call({ action: "start", command: `until [ -e go-steer ]; do sleep 0.05; done; echo steered` }, id));
    await idle(id);
    try {
      // the bash call ends the task, then runs on: the message waits for the call's end, not for the answer's
      // (Stage 7.9e: the call runs on until the message waits in the run's queue, a flag the test makes; not for 2 s)
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_BASH:touch go-steer; until [ -e go-slept ]; do sleep 0.05; done; echo slept" })).status).toBe(202);
      await until("the message queued", () => state(id), (st: any) => (st.items ?? []).some((i: any) => i.queued && String(i.text ?? "").includes(tid)));
      writeFileSync(join(P, "go-slept"), "");
      const st = await until("the card", () => state(id), (st: any) => (st.items ?? []).some((i: any) => i.type === "background" && i.task === tid) && !st.busy);
      const items = st.items.filter((i: any) => !i.queued), at = items.findIndex((i: any) => i.type === "background");
      const bash = items.findLastIndex((i: any, n: number) => n < at && i.type === "tool" && i.name === "bash");
      expect(bash).toBeGreaterThan(-1);
      expect(String(items[bash].output)).toContain("slept");
      // no answer between the call and the message: it was placed at the call's boundary
      expect(items.slice(bash + 1, at).filter((i: any) => i.type === "assistant")).toEqual([]);
    } finally { rmSync(join(P, "go-steer"), { force: true }); rmSync(join(P, "go-slept"), { force: true }); }
  }, 40000);

  test("the session's limit (the setting); a person's stop; bad requests", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post("/api/background", { limit: 0 })).j.code).toBe("bad_background_limit");
    expect((await c.post("/api/background", { limit: 51 })).status).toBe(400);
    expect((await c.post("/api/background", { limit: 1 })).j).toEqual({ ok: true, limit: 1, quietMinutes: 0, heavy: 1 });
    // (Stage 10.9g, D542) heavy tasks at once: 1..16, alone or with the others; GET says it
    expect([(await c.post("/api/background", { heavy: 0 })).j.code, (await c.post("/api/background", { heavy: 17 })).status, (await c.post("/api/background", { heavy: 1.5 })).j.code]).toEqual(["bad_background_heavy", 400, "bad_background_heavy"]);
    expect((await c.post("/api/background", { heavy: 2 })).j).toEqual({ ok: true, limit: 1, quietMinutes: 0, heavy: 2 });
    expect((await c.get("/api/background")).j.heavy).toBe(2);
    expect((await c.post("/api/background", { heavy: 1 })).j.heavy).toBe(1);
    try {
      const tid = idOf(await call({ action: "start", command: "sleep 30" }, id));
      expect(await call({ action: "start", command: "sleep 30" }, id)).toContain("A session can run 1 background tasks at once. Stop one first.");
      expect((await c.post(`/api/sessions/${id}/background/stop`, { id: "x" })).status).toBe(400);
      expect((await c.post(`/api/sessions/${id}/background/stop`, { id: "bgnope" })).status).toBe(404);
      expect((await c.get(`/api/sessions/${id}/background/${tid}?from=x`)).status).toBe(400);
      const r = await c.post(`/api/sessions/${id}/background/stop`, { id: tid });
      expect([r.status, r.j.task.status]).toEqual([200, "stopped"]);
      await waitLog(s, `background task ${tid}: a person's stop`);
    } finally { await c.post("/api/background", { limit: 10 }); }
    expect((await c.get("/api/background")).j.limit).toBe(10);
  }, 40000);

  test("(10.9g, D542) heavy: true through the tool: the second waits (Queued, the panel's view says waiting) and starts when the first is stopped", async () => {
    const a = await newSession(c, { projectId: pid }), b = await newSession(c, { projectId: pid });
    const first = idOf(await call({ action: "start", command: "sleep 30", heavy: true, notify: false }, a));
    const queued = await call({ action: "start", command: "echo heavy-two", heavy: true, notify: false }, b);
    expect(queued).toStartWith("Queued bg");
    const second = idOf(queued);
    expect(await task(second, b)).toMatchObject({ status: "starting", heavy: true, waiting: true });
    expect((await c.get("/api/background")).j.running.find((t: any) => t.id === second)).toMatchObject({ sessionId: b, waiting: true });
    await c.post(`/api/sessions/${a}/background/stop`, { id: first });
    expect((await until("the second ran", () => task(second, b), (t: any) => t?.status === "exited")).waiting).toBeUndefined();
  }, 40000);

  test("(4.9k) a task that prints nothing for its quiet limit is stopped and told (one turn); output keeps it; 0 never; no quietMinutes: the setting's", async () => {
    const id = await newSession(c, { projectId: pid });
    const started = await call({ action: "start", command: "echo hi; sleep 30", quietMinutes: 3 }, id);
    expect(started).toContain("It is stopped if it prints nothing for 3 minutes (quietMinutes 0: never).");
    const q = idOf(started);
    const st = await until("the quiet card", () => state(id), (st: any) => (st.items ?? []).some((i: any) => i.type === "background" && i.task === q) && !st.busy);
    const card = st.items.find((i: any) => i.type === "background" && i.task === q);
    expect([card.status, card.output]).toEqual(["quiet", "hi"]);
    expect(card.text).toContain(`[background] Task ${q} was stopped: it printed nothing for `);
    expect(card.text).toContain("start it again with quietMinutes 0.");
    expect(st.items.filter((i: any) => i.type === "assistant" && String(i.text).startsWith(`stub reply: [background] Task ${q}`)).length).toBe(1);
    expect(await task(q, id)).toMatchObject({ status: "quiet", code: null });
    await waitLog(s, `background task ${q} stopped: no output for 3 min, its quiet limit`);
    // printing every 50 ms keeps it (a 0.5 s limit, printing for 1 s), 0 is never, and a start without one gets the setting of the moment
    const ticks = idOf(await call({ action: "start", command: "for i in $(seq 1 20); do echo t$i; sleep 0.05; done", quietMinutes: 10, notify: false }, id));
    const never = idOf(await call({ action: "start", command: "sleep 0.8; echo woke", quietMinutes: 0, notify: false }, id));
    expect((await c.post("/api/background", { quietMinutes: 3 })).j).toEqual({ ok: true, limit: 10, quietMinutes: 3, heavy: 1 });
    let set = "";
    try {
      set = await call({ action: "start", command: "sleep 30", notify: false }, id);
      expect(set).toContain("It is stopped if it prints nothing for 3 minutes");
    } finally { await c.post("/api/background", { quietMinutes: 0 }); }
    expect(JSON.parse(readFileSync(join(home, "data", "background.json"), "utf8"))).toEqual({ limit: 10, quietMinutes: 0, heavy: 1 });
    await until("the setting's limit", () => task(idOf(set), id), (t: any) => t?.status === "quiet");
    expect([(await until("ticks", () => task(ticks, id), (t: any) => !["running", "starting"].includes(t?.status))).status, (await until("never", () => task(never, id), (t: any) => !["running", "starting"].includes(t?.status))).status]).toEqual(["exited", "exited"]);
    // refusals
    expect(await call({ action: "start", command: "true", quietMinutes: -1 }, id)).toContain("quietMinutes: expected >= 0"); // (the schema's)
    const bad = await c.post("/api/background", { quietMinutes: 1.5 });
    expect([bad.status, bad.j.code]).toEqual([400, "bad_background_quiet"]);
  }, 40000);

  test("(4.9l) a person's stop of a notify task tells the agent (one turn, the card says so); of a notify: false one, nothing; the tool's stop, nothing", async () => {
    const id = await newSession(c, { projectId: pid });
    const told = idOf(await call({ action: "start", command: "echo before; sleep 30" }, id));
    const quietOne = idOf(await call({ action: "start", command: "sleep 30", notify: false }, id));
    const own = idOf(await call({ action: "start", command: "sleep 30" }, id));
    await until("all three running", () => tasks(id), (l: any[]) => l.filter((t) => t.status === "running").length === 3);
    for (const t of [told, quietOne]) expect((await c.post(`/api/sessions/${id}/background/stop`, { id: t })).j.task).toMatchObject({ status: "stopped", by: "person" });
    expect(await call({ action: "stop", id: own }, id)).toBe(`Stopped ${own}.`);
    const st = await until("the person's stop told", () => state(id), (st: any) => (st.items ?? []).some((i: any) => i.type === "background" && i.task === told) && !st.busy);
    const card = st.items.find((i: any) => i.type === "background" && i.task === told);
    expect([card.status, card.by, card.output]).toEqual(["stopped", "person", "before"]);
    expect(card.text).toStartWith(`[background] Task ${told} was stopped by a person after `);
    expect(st.items.filter((i: any) => i.type === "assistant" && String(i.text).startsWith("stub reply: [background]")).length).toBe(1);
    await Bun.sleep(300);
    const after = JSON.stringify((await state(id)).items);
    expect([after.includes(`Task ${quietOne}`), after.includes(`Task ${own}`)]).toEqual([false, false]);
    expect([(await task(own, id)).by, (await task(own, id)).status]).toEqual([undefined, "stopped"]);
  }, 40000);

  test("plan mode blocks the tool", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    expect(await call({ action: "start", command: "sleep 30" }, id)).toContain("Plan mode is on");
    expect(await tasks(id)).toEqual([]);
  }, 40000);

  test("the log's cap and a runaway task (stopped, the agent told)", async () => {
    const id = await newSession(c, { projectId: pid });
    const tid = idOf(await call({ action: "start", command: "seq 1 6000", notify: false }, id));
    const t = await until("the end", () => task(tid, id), (t: any) => t?.status === "exited");
    expect(t.bytes).toBeGreaterThan(16384);
    const files = readdirSync(join(home, "data", "background", "logs", tid));
    expect(files.reduce((n, f) => n + statSync(join(home, "data", "background", "logs", tid, f)).size, 0)).toBeLessThanOrEqual(16384 + 4096);
    const read = await call({ action: "output", id: tid }, id);
    expect(read).toContain("bytes before this not shown");
    expect(read.startsWith(`${tid}: exited with code 0, after `)).toBe(true);
    expect(read.trimEnd().endsWith("\n6000")).toBe(true);
    expect(read).not.toContain("<harness>");
    expect(read.split("\n").length).toBeLessThanOrEqual(1003);
    // notify false: no message
    expect(((await state(id)).items ?? []).some((i: any) => i.type === "background")).toBe(false);
    const run = idOf(await call({ action: "start", command: "yes runaway-line" }, id));
    const st = await until("the runaway card", () => state(id), (st: any) => (st.items ?? []).some((i: any) => i.type === "background" && i.task === run));
    expect(st.items.find((i: any) => i.type === "background" && i.task === run).status).toBe("runaway");
    expect(await task(run, id)).toMatchObject({ status: "runaway" });
  }, 40000);

  // (Stage 6.0r, D338; after pi-pocket (MIT) #407 6ca070cd's read-only lead supervision) a lead's subagent and team
  // lists show its linked sessions' background tasks: the running ones a line each, a name in detail with the end of
  // what it printed (masked, fenced); another lead sees none of them, a member none of its peers'
  test("a lead reads its subagent's and its team member's background tasks with list; another lead and a member do not", async () => {
    await maskingOn(s);
    /** A tool call through the stub model in session `id`: its result text. */
    const tool = async (id: string, name: string, args: Record<string, unknown>) => {
      await idle(id);
      const before = ((await state(id)).items ?? []).filter((x: any) => x.type === "tool").length;
      expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_TOOL:${name} ${JSON.stringify(args)}` })).status).toBe(202);
      const st = await until(`the ${name} call`, () => state(id), (st: any) => { const t = (st.items ?? []).filter((x: any) => x.type === "tool"); return t.length > before && t.at(-1).status !== "pending" && t.at(-1).status !== "running"; });
      return String(st.items.filter((x: any) => x.type === "tool").at(-1).output ?? "");
    };
    expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
    try {
      const lead = await newSession(c, { projectId: pid }), other = await newSession(c, { projectId: pid });
      // its subagent starts a task that prints (a secret too) and keeps running
      const brief = `STUB_TOOL:background ${JSON.stringify({ action: "start", command: `echo kid-out-0; echo kid-out-1; echo kid ${SECRET}; echo kid-out-3; sleep 30` })}`;
      const spawned = await tool(lead, "subagent", { action: "spawn", name: "bg-kid", message: brief });
      const kid = /session (\d+)/.exec(spawned)![1];
      const kt = (await until("the kid's task running", () => tasks(kid), (l: any[]) => l.length === 1 && l[0].status === "running"))[0];
      await until("its output", async () => (await c.get(`/api/sessions/${kid}/background/${kt.id}`)).j.text, (t: string) => t.includes("kid-out-3"));
      await idle(kid); // (its turn ends after the task started: on this computer the task can print before that)
      // (Stage 12.5d, D645) idle with its own notify task running: its parent's state says the task will wake it
      expect((await state(lead)).subagents.find((x: any) => x.name === "bg-kid")).toMatchObject({ status: "idle", waking: true });
      const all = await tool(lead, "subagent", { action: "list" });
      expect(all).toMatch(new RegExp(`^bg-kid \\(session ${kid}\\): idle\\n  background ${kt.id}: running, for \\S+ · echo kid-out-0; echo kid-out-1; echo kid \\[REDACTED\\]; echo kid-out-3; sleep 30$`, "m"));
      expect(all).not.toContain("kid-out-3\n"); // (no output without a name)
      const one = await tool(lead, "subagent", { action: "list", name: "bg-kid" });
      expect(one).toContain(`  background ${kt.id}: running, for `);
      expect(one).toContain("its last output:\n```\nkid-out-1\nkid [REDACTED]\nkid-out-3\n```"); // (its last 3 lines)
      expect(one).not.toContain(SECRET);
      // another lead: none of it
      expect(await tool(other, "subagent", { action: "list" })).toBe("No subagents.");
      expect(await tool(other, "subagent", { action: "list", name: "bg-kid" })).toBe("No subagent named bg-kid.");
      // a team member's task: its lead's list shows it; the member's own list (and another lead's) does not
      const started = await tool(lead, "team", { action: "start", name: "mate", message: "hello" });
      const mate = /session (\d+)/.exec(started)![1];
      const mt = /\b(bg[a-z0-9]+)\b/.exec(await tool(mate, "background", { action: "start", command: "echo mate-out; sleep 30" }))![1];
      await until("the member's output", async () => (await c.get(`/api/sessions/${mate}/background/${mt}`)).j.text, (t: string) => t.includes("mate-out"));
      const team = await tool(lead, "team", { action: "list" });
      expect(team).toMatch(new RegExp(`^mate \\(session ${mate}\\): \\w+\\n  background ${mt}: running, for \\S+ · echo mate-out; sleep 30$`, "m"));
      expect(await tool(lead, "team", { action: "list", name: "mate" })).toContain("its last output:\n```\nmate-out\n```");
      expect(await tool(mate, "team", { action: "list" })).not.toContain("background");
      expect(await tool(other, "team", { action: "list" })).not.toContain(mt);
      await idle(mate);
      expect((await state(lead)).team.members.find((x: any) => x.name === "mate")).toMatchObject({ status: "idle", waking: true });
      for (const [id, t] of [[kid, kt.id], [mate, mt]]) await c.post(`/api/sessions/${id}/background/stop`, { id: t });
      // a person's stop is told (a turn of their own), then nothing wakes them: the marks go
      await until("the marks gone", () => state(lead), (st: any) => !st.subagents.find((x: any) => x.name === "bg-kid").waking && !st.team.members.find((x: any) => x.name === "mate").waking);
    } finally { expect((await c.post("/api/extensions", { id: "teams", on: null })).status).toBe(200); }
  }, 60000);

  // (Stage 12.9a, D662) a task is a window of the worktree tracking: what it made is recorded on its session (the log
  // line comes after the meta's commit; its fields: tests/unit-worktree-track.test.ts, tests/bash-tool.test.ts)
  test.skipIf(!Bun.which("git"))("a worktree a task makes is recorded on its session", async () => {
    const { hostGitFor } = await import("./helpers/git.ts");
    const R = join(tmp, "bg-repo");
    mkdirSync(R, { recursive: true });
    const git = hostGitFor(tmp);
    git(R, ["init", "-q"]);
    git(R, ["commit", "-q", "--allow-empty", "-m", "init"]);
    const pr = (await c.post("/api/projects", { path: R })).j;
    const id = await newSession(c, { projectId: pr.project?.id ?? pr.id });
    const tid = idOf(await call({ action: "start", command: `git worktree add -q -b feat/bg ${join(tmp, "bg-made")}` }, id));
    await waitLog(s, `background task ${tid} exited with code 0`);
    // (Stage 12.9d) its record on the session's meta, read from the server's database
    const made = await poll("its record", () => storedMeta(home, id)?.madeWorktrees, { ok: (l: any) => l?.length > 0, ms: 10_000 });
    expect(made).toEqual([expect.objectContaining({ path: realpathSync(join(tmp, "bg-made")), branch: "feat/bg", made: "feat/bg", how: "background" })]);
  }, 40000);

  test("a deleted session's task is killed", async () => {
    const gone = await newSession(c, { projectId: pid });
    const g = await task(idOf(await call({ action: "start", command: "sleep 60" }, gone)), gone);
    expect(g.pid).toBeGreaterThan(0);
    expect((await c.post(`/api/sessions/${gone}/delete`, {})).status).toBe(200);
    await until("its process gone", () => { try { process.kill(g.pid, 0); return false; } catch { return true; } }, Boolean, 10000);
    expect((await c.get("/api/background")).j.running.some((t: any) => t.sessionId === gone)).toBe(false);
    expect(readdirSync(join(home, "data", "background", "logs"))).not.toContain(g.id);
  }, 60000);

  test("(4.6f, D217) a restart between a message's send and its mark: the same batch under its stored id again, placed once; a batch never sent goes once; a stored id its tasks do not make is dropped; the restart marks a running task lost", async () => {
    // (Stage 11.7s: one restart for both) a running task in another session, lost across it
    const lostIn = await newSession(c, { projectId: pid });
    const lostId = idOf(await call({ action: "start", command: "sleep 60" }, lostIn));
    const lostPid = (await task(lostId, lostIn)).pid;
    const id = await newSession(c, { projectId: pid });
    const cardsOf = (st: any, task: string) => (st.items ?? []).filter((i: any) => i.type === "background" && i.task === task);
    const tid = idOf(await call({ action: "start", command: "echo told-once" }, id));
    await until("its card", () => state(id), (st: any) => cardsOf(st, tid).length === 1 && !st.busy);
    const file = join(home, "data", "background", "tasks.json");
    const stored = () => JSON.parse(readFileSync(file, "utf8")) as any[];
    // told: the id it went under is not kept
    expect(stored().find((x) => x.id === tid)).toMatchObject({ told: true });
    expect("tellId" in stored().find((x) => x.id === tid)).toBe(false);
    await s.stop();
    // as a crash right after that send leaves it: not marked told, its batch's id stored (src/features/background.ts
    // tell stores it before the send); three more ended untold: one whose batch was stored but never sent, one with an
    // id its tasks do not make, one after them
    const recs = stored(), r = recs.find((x) => x.id === tid);
    Object.assign(r, { told: false, tellId: `background:${tid}` });
    const rec = (task: string, dt: number, tellId?: string) => ({ id: task, sid: id, command: `echo ${task}`, cwd: r.cwd, startedAt: r.endedAt + dt - 10, endedAt: r.endedAt + dt, status: "exited", code: 0, notify: true, readAt: 0, bytes: 0, told: false, ...(tellId ? { tellId } : {}) });
    recs.push(rec("bgunsent1", 1, "background:bgunsent1"), rec("bgodd1", 2, "background:bgodd1+bgnone1"), rec("bglater1", 3));
    writeFileSync(file, JSON.stringify(recs));
    s = await startServer({ home, env: ENV, args: CODE_OFF });
    c = client(s.base);
    const st = await until("the others told", () => state(id), (st: any) => ["bgunsent1", "bgodd1", "bglater1"].every((t) => cardsOf(st, t).length) && !st.busy);
    // the sent batch again: placed once (no second card, no second turn about it); the unsent one alone under its id;
    // the odd id dropped: that task went afresh with the later one, one message of two
    expect([tid, "bgunsent1", "bgodd1", "bglater1"].map((t) => cardsOf(st, t).length)).toEqual([1, 1, 1, 1]);
    expect(st.items.filter((i: any) => i.type === "assistant" && String(i.text).includes(`Task ${tid} `)).length).toBe(1);
    expect([cardsOf(st, "bgunsent1")[0].group, cardsOf(st, "bgodd1")[0].group, cardsOf(st, "bglater1")[0].group]).toEqual([undefined, 2, 2]);
    expect(stored().filter((x) => x.sid === id).map((x) => [x.id, x.told, "tellId" in x])).toEqual([[tid, true, false], ["bgunsent1", true, false], ["bgodd1", true, false], ["bglater1", true, false]]);
    // the task that ran across the restart
    expect(await task(lostId, lostIn)).toMatchObject({ status: "lost", code: null });
    expect(() => process.kill(lostPid, 0)).toThrow();
    expect((await c.get("/api/background")).j.running).toEqual([]);
    expect(await call({ action: "list" }, lostIn)).toContain(`${lostId}: ended when the piayn server stopped or restarted`);
  }, 60000);
});
