// "!cmd" from the composer (Stage 3.1c, src/shell.ts + src/features/shell.ts + agent.ts noteShell / the "shell" entry
// view): the command check, the stored output and the agent's message (unit), then over HTTP in a real project's folder:
// output and exit code, the folder it runs in, masking (output, a secret in the command refused, the log), "!" in the
// agent's next request and "!!" not (the stub's STUB_NOTES lists the "[note] " messages it got), the run's byte cap
// (the state clipped, the whole kept output on GET /shell/<entryId>), the timeout, Stop, refusals (bad bodies, the
// agent busy, a command already running, also two at once), Stop by the command's id, messages refused while a command
// runs (the send gate; a scheduled message waits for it, in process), a deleted session's command killed, a worktree
// session's folder, the running state on /state and the SSE stream, and after a restart: the cards still there, in the
// history, the export, find in session and a fork. Run: bun test tests/shell.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gate } from "./helpers/gate.ts";
import * as A from "../src/agent.ts";
import { summarize } from "../src/agent.ts";
import { longestKnownSecret, registerSecret } from "../src/mask.ts";
import { refuse } from "../src/refusal.ts";
import { scheduleRequest } from "../src/schedules.ts";
import { MAX_SHELL_COMMAND, runOutput, SHELL_CONTEXT_CHARS, SHELL_MAX_BYTES, ShellRefused, shellCommand, shellMessage, shellOutput, stripAnsi, tailLines, type ShellData } from "../src/shell.ts";
import { registerShellRoutes } from "../src/features/shell.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { storedMeta } from "./helpers/stored-doc.ts";
import { client, sseState, stateOf, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-shell-");
const SECRET = "shell-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");

describe("src/shell.ts", () => {
  test("shellCommand: trimmed; empty, not a string, NUL, too long, a known secret refused", () => {
    maskingOn();
    expect(shellCommand("  git status \n")).toBe("git status");
    const code = (raw: unknown) => { try { shellCommand(raw); return "ok"; } catch (e) { return e instanceof ShellRefused ? `${e.status} ${e.code}` : String(e); } };
    expect([code(""), code(" \n"), code(5), code(undefined), code("a\0b"), code("x".repeat(MAX_SHELL_COMMAND + 1)), code(`curl -H ${SECRET} x`)])
      .toEqual(["400 bad_shell", "400 bad_shell", "400 bad_shell", "400 bad_shell", "400 bad_shell", "413 text_too_long", "400 shell_secret"]);
    expect(code("x".repeat(MAX_SHELL_COMMAND))).toBe("ok");
  });

  test("shellOutput masks; a kept end starts at its first whole line; tailLines keeps whole lines", () => {
    maskingOn();
    expect(shellOutput(`a ${SECRET} b\n`, false)).toBe("a [REDACTED] b\n");
    // the end run() kept may start inside a secret: that first part line goes
    expect(shellOutput(`${SECRET.slice(9)}\nnext\n`, true)).toBe("next\n");
    // a kept end with no line break: as much as the longest known secret goes, at least the 42 characters a token's end
    // may hold of a base64url run it starts with (Stage 5.9r), not all of it. (Stage 6.6f: the cut's length from
    // longestKnownSecret(), whatever the files before this one in the same bun registered: a plain serial `bun test`
    // runs every file in one process, and the known values never shrink — unit-mask's are longer than 500.)
    const cut = Math.max(longestKnownSecret(), 42);
    expect(longestKnownSecret()).toBeGreaterThanOrEqual(SECRET.length);
    expect(shellOutput("y".repeat(cut + 500), true)).toBe("y".repeat(500));
    expect(shellOutput("short", true)).toBe("");
    expect(tailLines("short", 10)).toEqual({ text: "short", clipped: false });
    expect(tailLines("line one\nline two\nthree", 12)).toEqual({ text: "three", clipped: true });
  });

  // Stage 5.9r (D327; this wave's security review): the kept end's first line went, but a known value may hold line
  // breaks (a PEM in a secret env value): the rest of it showed; and a kept end without one dropped only as many
  // characters as the longest known value has, fewer than a login token's end (42) when the known values are short (this
  // file's are, run alone: 7 of the token's characters showed).
  test("(Stage 5.9r) a kept end's start: past a known value's end holding line breaks; without a line break, a token's end", () => {
    maskingOn();
    const { createHash, randomBytes } = require("node:crypto");
    const M = require("../src/mask.ts");
    let tok = "";
    while (!/^[A-Za-z0-9]/.test(tok) || !/[AEIMQUYcgkosw048]$/.test(tok)) tok = randomBytes(32).toString("base64url");
    M.setTokenHashSource(() => new Uint8Array(createHash("sha256").update(tok).digest()));
    try {
      // its first character cut: no hash finds the rest. (Stage 6.6f: a known value longer than the token's 42 left
      // characters, from a file before this one in a serial run, cuts that much: as many "|" after the token as it is
      // longer, so the text after them is what stays either way.)
      const pad = "|".repeat(Math.max(0, longestKnownSecret() - 42));
      const r = shellOutput(`${tok.slice(1)}${pad}|after the token`, true);
      expect([r, Array.from({ length: 37 }, (_, i) => tok.slice(i + 1, i + 7)).filter((p) => r.includes(p))]).toEqual(["|after the token", []]);
    } finally { M.setTokenHashSource(undefined); }
    const ML = "shell-pem-line-one-5.9r-aaaa\nshell-pem-line-two-5.9r-bbbb\nshell-pem-line-three-5.9r";
    registerSecret(ML, "test");
    expect(shellOutput(`${ML.slice(12)}\nnext\n`, true)).toBe("next\n"); // (before: its second and third lines, then next)
    expect(shellOutput(`${ML.slice(-10)} tail\nnext\n`, true)).toBe("next\n"); // (its end inside the first line: as before)
    expect(shellOutput(`${ML.slice(-28)}\nnext\n`, true)).toBe("next\n"); // (its last line whole: then the line break)
    expect(shellOutput(`\nnext\n`, true)).toBe("next\n");
  });

  // Stage 6.2j (D345): PowerShell on an SSH host keeps stderr apart from stdout; run() keeps each stream's end, so a cut
  // stderr's start was in the middle of the joined text, where shellOutput did not look: a known value's end showed
  test("(Stage 6.2j) runOutput: each cut stream's start is judged (a cut stderr after stdout); one stream as shellOutput", () => {
    maskingOn();
    const pad = (s: string, bytes: number) => `${s}${"e".repeat(Math.max(0, bytes - Buffer.byteLength(s)))}`;
    const stderr = pad(`${SECRET.slice(9)} first line\nerror: the next line\n`, SHELL_MAX_BYTES);
    const r = { stdout: "ok\n", stderr, truncated: true };
    // before: the joined text's start only (stdout's first line went; the value's end in the middle stayed)
    expect(shellOutput(r.stdout + r.stderr, true).includes(SECRET.slice(9))).toBe(true);
    const out = runOutput(r);
    expect([out.includes(SECRET.slice(9)), out.startsWith("ok\nerror: the next line\n")]).toEqual([false, true]);
    // stdout cut too: both starts; one stream (bash: stderr into stdout): shellOutput's own
    const both = runOutput({ stdout: pad(`${SECRET.slice(20)}\nout\n`, SHELL_MAX_BYTES), stderr, truncated: true });
    expect([both.startsWith("out\n"), both.includes(SECRET.slice(20)), both.includes(SECRET.slice(9))]).toEqual([true, false, false]);
    for (const [o, t] of [[`${SECRET.slice(9)}\nnext\n`, true], ["whole\n", false]] as const) expect(runOutput({ stdout: o, stderr: "", truncated: t })).toBe(shellOutput(o, t));
    // nothing cut: stdout then stderr, masked; (review) a value across the junction is masked as the joined call did
    expect(runOutput({ stdout: "a\n", stderr: `b ${SECRET}\n`, truncated: false })).toBe("a\nb [REDACTED]\n");
    expect(runOutput({ stdout: `out ${SECRET.slice(0, 12)}`, stderr: `${SECRET.slice(12)} err\n`, truncated: false })).toBe("out [REDACTED] err\n");
  });

  test("terminal escapes are stripped (colors, titles, links), also one inside a secret before masking", () => {
    maskingOn();
    expect(stripAnsi("\x1b[01;34mdir\x1b[0m a\x1b]0;title\x07b \x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\ c\x1bM.")).toBe("dir ab link c.");
    expect(shellOutput(`\x1b[32mok\x1b[0m ${SECRET.slice(0, 10)}\x1b[1m${SECRET.slice(10)}\n`, false)).toBe("ok [REDACTED]\n");
  });

  test("shellMessage: a [note] with the command and output fenced, how it ended", () => {
    const d: ShellData = { command: "echo ```x", context: true, status: "done", code: 3, ms: 1234, output: "out ``` put\n", at: 1 };
    const m = shellMessage(d);
    expect(m.startsWith("[note] The user ran a shell command in the session's folder")).toBe(true);
    expect(m).toContain("took 1.2 s");
    expect(m).toContain("````sh\necho ```x\n````"); // (a fence one longer than the longest backtick run)
    expect(m).toContain("Exit code 3.");
    expect(m).toContain("Its output (stdout and stderr):\n\n````\nout ``` put\n````");
    expect(shellMessage({ ...d, output: "" })).toContain("It printed nothing.");
    // nothing of a too long output kept: not "printed nothing"
    const lost = shellMessage({ ...d, output: "", truncated: true });
    expect([lost.includes("too long to keep"), lost.includes("printed nothing")]).toEqual([true, false]);
    expect(shellMessage({ ...d, status: "timeout", code: null }, 90_000)).toContain("It did not finish within 90 s and was stopped.");
    expect(shellMessage({ ...d, status: "stopped", code: null })).toContain("The user stopped it before it finished.");
    expect(shellMessage({ ...d, status: "killed", code: null })).toContain("It was killed before it finished");
    const failed = shellMessage({ ...d, status: "failed", code: null, error: "not a folder in the project" });
    expect(failed).toContain("It could not run: not a folder in the project");
    expect(failed).not.toContain("output");
    // the agent gets the end, at most SHELL_CONTEXT_CHARS
    const long = shellMessage({ ...d, output: `${"x".repeat(100)}\n`.repeat(400) });
    expect(long).toContain("The end of its output");
    expect(long.length).toBeLessThan(SHELL_CONTEXT_CHARS + 600);
  });

  test("the entry view: a shell item (masked by summarize); display-only without a model message", () => {
    maskingOn();
    const st = summarize({ entries: [
      { id: 1, kind: "piayn.shell", data: { command: "ls", context: false, status: "done", code: 0, ms: 5, output: `x ${SECRET}`, at: 1_760_000_000_000 } },
      { id: 2, kind: "piayn.shell", data: { command: 7 } },
    ] }, { full: true });
    expect(st.items).toEqual([{ type: "shell", command: "ls", context: false, status: "done", code: 0, ms: 5, output: "x [REDACTED]", entryId: 1, at: 1_760_000_000_000 }]);
  });
});

describe("src/features/shell.ts", () => {
  test("registers the shell verb (stop or an entry id after it) and the hub state field shell at order 64", () => {
    const verbs: any[] = [], states: any[] = [];
    const unused = () => { throw new Error("not called while registering"); };
    registerShellRoutes({ sessionRoute: (v: any, opts: any) => verbs.push([v, opts.sub?.source]), registerState: (k: any, o: any) => states.push([k, o.order, !!o.hub]), json: unused, log: unused, refreshState: unused } as any);
    expect(verbs).toEqual([["shell", "^(?:stop|\\d{1,15})$"]]);
    expect(states).toEqual([["shell", 64, true]]);
  });
});

describe("the send gate (agent.ts registerSendGate) with a scheduled message", () => {
  test("sendMessage refuses while a gate holds (SendRefused); sessionOccupied counts it, sessionWorking not; a scheduled message waits for it, then goes out", async () => {
    const dir = join(tmp, "gate");
    mkdirSync(dir, { recursive: true });
    let offset = 0;
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, now: () => Date.now() + offset, scheduleTickMs: 25 });
    agent.harness.resume();
    let release!: () => void;
    const until = new Promise<void>((r) => { release = r; });
    let held = true, conv: any, off = () => {};
    const st = () => summarizedState(conv);
    const scheduled = (x: any) => x.items.filter((i: any) => i.type === "user" && i.scheduled);
    try {
      conv = await A.createSession(agent, dir);
      const cid = String(conv.id);
      off = A.registerSendGate((id) => held && id === cid ? refuse(A.SendRefused, "shell_running", "a command runs", { status: 409, extra: { until } }) : undefined);
      const e: any = await A.sendMessage(conv, "hello", { whenBusy: "steer", choose: agent.chooseNext }).catch((x) => x);
      expect([e instanceof A.SendRefused, e.code, e.status]).toEqual([true, "shell_running", 409]);
      // the folder-busy check (Stage 3.3a) sees the gate's work; the answer-only check does not
      expect([await A.sessionOccupied(conv), await A.sessionWorking(conv)]).toEqual([true, false]);
      await A.addSchedule(agent, conv, scheduleRequest({ when: "in 10m later on", zone: "UTC" }, Date.now()));
      offset = 11 * 60_000;
      await Bun.sleep(300);
      const waiting = await st();
      expect([scheduled(waiting).length, waiting.busy ?? false, (await A.sessionSchedules(agent, conv)).schedules?.length]).toEqual([0, false, 1]);
      held = false;
      release();
      await poll("the scheduled message out", st, { ok: (x: any) => !x.busy && scheduled(x).length === 1 && x.items.some((i: any) => i.type === "assistant") });
      expect(await A.sessionSchedules(agent, conv)).toEqual({});
      expect(await A.sessionOccupied(conv)).toBe(false);
    } finally {
      off();
      await agent.harness.close(A.context).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 30000);
});

describe("!cmd over HTTP (a local project, on this computer)", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  const SERVER_ENV = { PIAYN_STUB_SECRET: SECRET, PIAYN_SHELL_TIMEOUT_MS: "2500" };
  let s: Srv, c: Client, sid = "", pid = "";
  beforeAll(async () => {
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
  }, 40000);
  afterAll(async () => { await s?.stop(); });

  const until = <T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => unknown, ms = 30000) => poll(what, probe, { ok, ms });
  const state = (id = sid) => stateOf(c, id);
  const shells = (st: any) => (st.items ?? []).filter((i: any) => i.type === "shell");
  /** Runs one command and waits for its card (the session's n-th): that card. */
  async function run(command: string, context = true) {
    const before = shells(await state()).length;
    const r = await c.post(`/api/sessions/${sid}/shell`, { command, context });
    expect([r.status, r.j.ok, r.j.run?.context]).toEqual([202, true, context]);
    const st = await until(`the card of ${command}`, state, (st: any) => shells(st).length > before && !st.shell);
    return shells(st).at(-1);
  }

  test("output, exit code, the folder; display-only (!!) and in context (!)", async () => {
    let it = await run("echo out; echo err >&2; pwd; exit 3");
    expect(it).toMatchObject({ type: "shell", command: "echo out; echo err >&2; pwd; exit 3", context: true, status: "done", code: 3, output: `out\nerr\n${P}\n` });
    expect(it.ms).toBeGreaterThanOrEqual(0);
    expect(typeof it.entryId).toBe("number");
    it = await run("true", false);
    expect(it).toMatchObject({ context: false, status: "done", code: 0, output: "" });
    await waitLog(s, `session ${sid} command started (4 characters, not in context)`);
    await waitLog(s, `session ${sid} command exited with code 0`);
  }, 40000);

  test('"!" reaches the agent\'s next request, "!!" does not', async () => {
    await run("echo included-marker");
    await run("echo excluded-marker", false);
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_NOTES" })).status).toBe(202);
    const st = await until("the stub's answer", state, (st: any) => !st.busy && (st.items ?? []).some((i: any) => i.type === "assistant" && i.text.startsWith("notes=")));
    const notes = st.items.filter((i: any) => i.type === "assistant" && i.text.startsWith("notes=")).at(-1).text;
    expect(notes).toContain("included-marker");
    expect(notes).toContain("```sh\necho included-marker\n```");
    expect(notes).not.toContain("excluded-marker");
    // (the earlier "!" commands are there too: exit code 3, the folder)
    expect(notes).toContain("Exit code 3.");
  }, 40000);

  test("masking: the output, the stream state, the log; a secret in the command refused", async () => {
    await maskingOn(s);
    writeFileSync(join(P, "secret.txt"), `token ${SECRET}\n`);
    const it = await run("cat secret.txt");
    expect(it.output).toBe("token [REDACTED]\n");
    const r = await c.post(`/api/sessions/${sid}/shell`, { command: `echo ${SECRET}` });
    expect([r.status, r.j.code]).toEqual([400, "shell_secret"]);
    expect(JSON.stringify(await state())).not.toContain(SECRET);
    expect(s.log()).not.toContain(SECRET);
    expect(s.log()).not.toContain("cat secret.txt"); // the command is never logged
  }, 40000);

  test("bad requests: bodies, a sub path, a method; a missing entry", async () => {
    for (const [body, status, code] of [[{}, 400, "bad_shell"], [{ command: "" }, 400, "bad_shell"], [{ command: 5 }, 400, "bad_shell"], [[], 400, "bad_shell"],
      [{ command: "ls", context: "yes" }, 400, "bad_shell"], [{ command: "x".repeat(MAX_SHELL_COMMAND + 1) }, 413, "text_too_long"]] as const) {
      const r = await c.post(`/api/sessions/${sid}/shell`, body);
      expect([JSON.stringify(body).slice(0, 30), r.status, r.j.code]).toEqual([JSON.stringify(body).slice(0, 30), status, code]);
    }
    expect((await c.get(`/api/sessions/${sid}/shell`)).status).toBe(405);
    expect((await c.get(`/api/sessions/${sid}/shell/999999`)).status).toBe(404);
    expect((await c.post(`/api/sessions/${sid}/shell/12`, { command: "ls" })).status).toBe(405);
    expect((await c.get(`/api/sessions/${sid}/shell/x`)).status).toBe(404);
    // no Origin: refused like every state-changing request
    expect((await c.call(`/api/sessions/${sid}/shell`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command: "ls" }) })).status).toBe(403);
    // Stop with nothing running
    expect((await c.post(`/api/sessions/${sid}/shell/stop`, {})).j).toEqual({ ok: true, stopped: false });
  }, 20000);

  test("the byte cap: the end kept; the state clipped, the whole kept output on GET /shell/<entryId>", async () => {
    await maskingOn(s);
    const it = await run("head -c 200000 /dev/zero | tr '\\0' 'a'; echo; seq 1 3000; echo END");
    expect([it.status, it.code, it.truncated, it.clipped]).toEqual(["done", 0, true, true]);
    expect(it.output.length).toBe(8000);
    expect(it.output.endsWith("2999\n3000\nEND\n")).toBe(true);
    const full = await c.get(`/api/sessions/${sid}/shell/${it.entryId}`);
    expect([full.status, full.j.entryId, full.j.truncated]).toEqual([200, it.entryId, true]);
    expect(full.j.text.length).toBeGreaterThan(8000);
    expect(full.j.text.length).toBeLessThanOrEqual(SHELL_MAX_BYTES);
    expect(full.j.text.startsWith("a")).toBe(false); // (from the first whole line on)
    expect(full.j.text.endsWith("3000\nEND\n")).toBe(true);
  }, 40000);

  test("the timeout kills it; Stop kills it at once; the running state on /state and the stream", async () => {
    let it = await run("sleep 30");
    expect([it.status, it.code]).toEqual(["timeout", null]);
    expect(it.ms).toBeGreaterThanOrEqual(2000);
    expect(it.ms).toBeLessThan(15000);
    // an open stream sees the running command come and go
    const sse = await sseState(s.base, sid), seen = sse.states;
    const before = shells(await state()).length;
    expect((await c.post(`/api/sessions/${sid}/shell`, { command: "touch stop-started; sleep 30" })).status).toBe(202);
    await until("the command to run", () => existsSync(join(P, "stop-started")), Boolean);
    const st = await state();
    expect(st.shell?.running).toMatchObject({ command: "touch stop-started; sleep 30", context: true });
    await until("the stream's running command", () => seen.at(-1)?.shell?.running?.command, Boolean);
    // one at a time
    const again = await c.post(`/api/sessions/${sid}/shell`, { command: "ls" });
    expect([again.status, again.j.code]).toEqual([409, "shell_running"]);
    const t0 = Date.now();
    expect((await c.post(`/api/sessions/${sid}/shell/stop`, {})).j).toEqual({ ok: true, stopped: true });
    const done = await until("the stopped card", state, (st: any) => shells(st).length > before && !st.shell);
    expect(Date.now() - t0).toBeLessThan(3000);
    it = shells(done).at(-1);
    expect([it.status, it.code]).toEqual(["stopped", null]);
    await until("the stream's running command gone", () => seen.at(-1), (v: any) => v && !("shell" in v));
    sse.close();
  }, 60000);

  test("refused while the agent works (session_busy)", async () => {
    // (Stage 7.8c) the agent's bash waits for a gate the test opens, not for 3 s
    const busy = gate(P, "shell-busy");
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: `STUB_BASH:touch busy-started; ${busy.cmd}` })).status).toBe(202);
    await until("the agent's bash to run", () => existsSync(join(P, "busy-started")), Boolean);
    const r = await c.post(`/api/sessions/${sid}/shell`, { command: "ls" });
    busy.open();
    expect([r.status, r.j.code]).toEqual([409, "session_busy"]);
    await until("the session to settle", state, (st: any) => !st.busy);
  }, 40000);

  test("one at a time under concurrency; messages refused while it runs; Stop by the command's id", async () => {
    const before = shells(await state()).length;
    const both = await Promise.all([0, 1].map(() => c.post(`/api/sessions/${sid}/shell`, { command: "touch race-started; sleep 30" })));
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    const ran = both.find((r) => r.status === 202)!, refused = both.find((r) => r.status === 409)!;
    expect(refused.j.code).toBe("shell_running");
    await until("the command to run", () => existsSync(join(P, "race-started")), Boolean);
    expect((await state()).shell?.running?.id).toBe(ran.j.run.id);
    // the agent never starts while it runs (another tab, curl): 409 shell_running, nothing queued
    const m = await c.post(`/api/sessions/${sid}/messages`, { text: "hello while it runs" });
    expect([m.status, m.j.code]).toEqual([409, "shell_running"]);
    // a Stop meant for another (an earlier) command leaves this one running
    expect((await c.post(`/api/sessions/${sid}/shell/stop`, { id: "an-earlier-one" })).j).toEqual({ ok: true, stopped: false });
    expect((await c.post(`/api/sessions/${sid}/shell/stop`, { id: 5 })).status).toBe(400);
    expect((await state()).shell?.running?.id).toBe(ran.j.run.id);
    expect((await c.post(`/api/sessions/${sid}/shell/stop`, { id: ran.j.run.id })).j).toEqual({ ok: true, stopped: true });
    const done = await until("the stopped card", state, (st: any) => shells(st).length > before && !st.shell);
    expect(shells(done).length).toBe(before + 1); // (the refused one never ran)
    expect(shells(done).at(-1).status).toBe("stopped");
    expect(done.items.some((i: any) => i.type === "user" && i.text === "hello while it runs")).toBe(false);
  }, 40000);

  /**
   * Processes whose command line holds `marker` (the project's shell script, bash and the command itself): one ps
   * (Stage 10.6d: Linux and macOS; a zombie, state Z, is not counted). Not this ps itself (its own line names it).
   */
  const procs = (marker: string) => Bun.spawnSync(["ps", "-A", "-ww", "-o", "stat=,args="], { stdout: "pipe", stderr: "ignore" }).stdout.toString().split("\n")
    .map((l) => /^\s*(\S+)\s+(.*)$/.exec(l)).filter((m) => m && !m[1]!.startsWith("Z") && m[2]!.includes(marker)).length;
  test("deleting a session kills its running command before its folder goes", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const marker = `sleep 29.${process.pid % 1000}`;
    expect((await c.post(`/api/sessions/${id}/shell`, { command: marker })).status).toBe(202);
    await until("its process", () => procs(marker), (n) => n > 0);
    const t0 = Date.now();
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    await until("its process gone", () => procs(marker), (n) => n === 0, 3000); // (the delete answers once it has ended)
    expect(Date.now() - t0).toBeLessThan(5000);
    await waitLog(s, `session ${id} command stopped (session deleted)`);
    expect((await c.post(`/api/sessions/${id}/shell/stop`, {})).status).toBe(404);
  }, 40000);

  test.skipIf(!Bun.which("git"))("a session in its own worktree runs commands there", async () => {
    const R = join(tmp, "repo");
    mkdirSync(R, { recursive: true });
    const hostGit = hostGitFor(tmp);
    const git = (...args: string[]) => hostGit(R, args);
    git("init", "-q");
    writeFileSync(join(R, "a.txt"), "one\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const pr = (await c.post("/api/projects", { path: R })).j;
    const w = await c.post("/api/sessions", { projectId: pr.project?.id ?? pr.id, worktree: true });
    expect(w.status).toBe(201);
    const wid = String(w.j.id);
    expect((await c.post(`/api/sessions/${wid}/shell`, { command: "pwd; cat a.txt" })).status).toBe(202);
    const st = await until("the card", () => state(wid), (x: any) => shells(x).length === 1 && !x.shell);
    expect(shells(st)[0]).toMatchObject({ status: "done", code: 0, output: `${join(R, ".piayn", "worktrees", wid)}\none\n` });
    // (Stage 12.9a, D662) a worktree its command makes is recorded on the session's meta (Stage 12.9d: read from the
    // server's database; the fields' rules: tests/unit-worktree-track.test.ts); the session's own (piayn's) is not
    expect((await c.post(`/api/sessions/${wid}/shell`, { command: `git worktree add -q -b feat/sh ${join(tmp, "sh-made")}` })).status).toBe(202);
    await until("its card", () => state(wid), (x: any) => shells(x).length === 2 && !x.shell);
    const made = await poll("its record", () => storedMeta(home, wid)?.madeWorktrees, { ok: (l: any) => l?.length > 0, ms: 10_000 });
    expect(made).toEqual([expect.objectContaining({ path: realpathSync(join(tmp, "sh-made")), branch: "feat/sh", made: "feat/sh", how: "shell" })]);
    expect(made[0].gone).toBeUndefined();
  }, 40000);

  test("(5.0v) a retry with the same requestId runs the command once: while it runs (202 repeat), once it ended (200 repeat); bad ids refused", async () => {
    const cards = async (cmd: string) => shells(await state()).filter((i: any) => i.command === cmd).length;
    const r1 = await c.post(`/api/sessions/${sid}/shell`, { command: "sleep 0.6; echo rid-once", requestId: "rid-5.0v" });
    expect(r1.status).toBe(202);
    const again = await c.post(`/api/sessions/${sid}/shell`, { command: "sleep 0.6; echo rid-once", requestId: "rid-5.0v" });
    expect([again.status, again.j.repeat, again.j.run?.id]).toEqual([202, true, r1.j.run.id]);
    await until("its card", state, (st: any) => !st.shell && shells(st).some((i: any) => i.command === "sleep 0.6; echo rid-once"));
    const late = await c.post(`/api/sessions/${sid}/shell`, { command: "sleep 0.6; echo rid-once", requestId: "rid-5.0v" });
    expect([late.status, late.j]).toEqual([200, { ok: true, repeat: true }]);
    expect(await state().then((st: any) => !!st.shell)).toBe(false);
    expect(await cards("sleep 0.6; echo rid-once")).toBe(1);
    // another id: run again
    expect((await c.post(`/api/sessions/${sid}/shell`, { command: "sleep 0.6; echo rid-once", requestId: "rid-5.0v-2" })).status).toBe(202);
    await until("its second card", state, async (st: any) => !st.shell && shells(st).filter((i: any) => i.command === "sleep 0.6; echo rid-once").length === 2);
    for (const requestId of ["", "x".repeat(101), 5, null, "a\u0000", "a\ud800"]) { // (NUL, a lone surrogate: Stage 9.6b)
      const b = await c.post(`/api/sessions/${sid}/shell`, { command: "true", requestId });
      expect([JSON.stringify(requestId).slice(0, 10), b.status, b.j.code]).toEqual([JSON.stringify(requestId).slice(0, 10), 400, "bad_request_id"]);
    }
  }, 40000);

  test("after a restart: the cards, the history, the export, find in session, a fork", async () => {
    maskingOn();
    await s.stop();
    s = await startServer({ home: maskingOn(home), env: SERVER_ENV });
    c = client(s.base);
    const st = await state();
    const cards = shells(st);
    expect(cards.map((i: any) => i.command).slice(0, 2)).toEqual(["echo out; echo err >&2; pwd; exit 3", "true"]);
    const hist = await c.get(`/api/sessions/${sid}/history`);
    expect(shells(hist.j).length).toBe(cards.length);
    const res = await fetch(`${s.base}/api/sessions/${sid}/export`);
    const md = await res.text();
    expect(res.status).toBe(200);
    expect(md).toContain("**User ran a command** _(the agent sees its output; exit code 3)_");
    expect(md).toContain("**User ran a command** _(not shown to the agent; exit code 0)_");
    expect(md).toContain("```sh\n$ cat secret.txt\n```");
    expect(md).not.toContain(SECRET);
    const found = await c.get(`/api/sessions/${sid}/search?q=excluded-marker`);
    expect(found.j.matches.map((m: any) => m.type)).toEqual(["shell"]);
    // a fork at the STUB_NOTES answer keeps the cards before it
    const answer = st.items.find((i: any) => i.type === "assistant" && i.text.startsWith("notes=") && i.forkable);
    const f = await c.post(`/api/sessions/${sid}/fork`, { entryId: answer.entryId });
    expect(f.status).toBe(201);
    const fst = await state(String(f.j.id));
    expect(shells(fst).map((i: any) => i.command)).toEqual(cards.filter((i: any) => i.entryId < answer.entryId).map((i: any) => i.command));
    expect(shells(fst).length).toBe(4);
    // (Stage 5.0v) the memory is gone, the outcome entry's submission is not: a retry of an ended command runs nothing
    const late = await c.post(`/api/sessions/${sid}/shell`, { command: "sleep 0.6; echo rid-once", requestId: "rid-5.0v" });
    expect([late.status, late.j]).toEqual([200, { ok: true, repeat: true }]);
    expect(shells(await state()).length).toBe(cards.length);
  }, 60000);

  test("a deleted session: 404", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/sessions/${id}/shell`, { command: "true" })).status).toBe(404);
  }, 20000);
});
