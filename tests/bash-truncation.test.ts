// Stage 6.2x (D346): a bash result whose output was cut tells the model so. pi-durable keeps a tool's streamed output in
// its tail window (an OutputBuffer of the tool's limits, 400 lines / 16 KiB here) and, when that dropped something, ends
// the result with its notice `<harness>\n[warn] Output truncated to its end: N lines, M bytes dropped\n</harness>`, but
// only while every afterTool hook kept the output it was given (harness/tool.js finalResult: `final.output === output`).
// piayn's afterTool returned a masked copy, so the model got the window's lines alone, and the spill line piayn wrote in
// place of pi-durable's "Full output: <path>" ("Output exceeded the limit; only the tail is kept.") when the output was
// past 2000 lines or 50 KiB. Now the hook keeps the array (src/bash-tool.ts keepOutput) and the spill line is gone, so a
// cut output has pi-durable's notice, one, with counts only; an output within the limits has the same bytes as before.
// The counts are of the output as it reached the buffer: exec-masked (a known value counts as its marker).
// The SSH host's window (its skips' counts): tests/ssh-remote.test.ts "(Stage 6.2x)".
// Stage 6.2z (D346): when the server's spill folder ($PIAYN_HOME/data/run/spill) cannot be used, or the project's shell
// script cannot be started, the error the model, the stored result and the card get names no server path (before:
// Node's message, "ENOTDIR: not a directory, mkdtemp '<the spill folder>/tmp-XXXXXX'", and "Custom shell path not
// found: <data/run/sh/<id>>"); the server's log keeps it.
// Stage 6.4s (D352, D348): no spill. pi-durable's bash asks its env to write the whole output to a temp file once it
// passes 2000 lines or 50 KiB (env/node.js exec's `spill`): the raw output, before any masking, in the server's spill
// folder until the call ended (the model never read it: Stage 6.2x). The envs piayn makes (src/host-exec-env.ts HostExecEnv, a
// local project's; src/ssh/env.ts, an SSH host's) now drop that option, so nothing of a command's output is written to
// disk; the window and pi-durable's notice are as they were, and the spill folder's state no longer matters to bash.
// Run:
//   bun test tests/bash-truncation.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { ExecutionError } from "@earendil-works/pi-durable/env";
import { createConfinedEnv } from "../src/confined-env.ts";
import { ownExecFailure } from "../src/host-exec-env.ts";
import { createRemoteEnv } from "../src/ssh/env.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { poll, steady } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-bash-trunc-");
// a value the agent knows (synthetic; at most 42 characters, tests/shell.test.ts "5.9r")
const SECRET = `bash-trunc-${TAG}-Q8vZ`;

/** `seq a b`'s output. */
const seq = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => `${a + i}\n`).join("");
const bytes = (s: string) => Buffer.byteLength(s, "utf8");
/** pi-durable's notice of a tail window that dropped `lines` lines and `n` bytes, with the diagnostics before it. */
const notice = (lines: number, n: number, before: string[] = []) =>
  `<harness>\n${[...before, `[warn] Output truncated to its end: ${lines} lines, ${n} bytes dropped`].join("\n")}\n</harness>`;
const text = (t: string) => ({ type: "text", text: t });

describe("in process: the stored tool result (exactly what the model reads)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  let agent: Opened, conv: any;
  const logs: string[] = [];
  const dir = join(tmp, "ws");
  const spill = join(tmp, "spill");
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    mkdirSync(spill, { recursive: true, mode: 0o700 });
    expect(SECRET.length).toBeLessThanOrEqual(42);
    registerSecret(SECRET, "bash-truncation test value");
    // (the stub's answers echo the result; read when the stub models are made, then put back)
    const tps = process.env.PIAYN_STUB_TPS;
    process.env.PIAYN_STUB_TPS = "4000";
    try {
      agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (l) => { logs.push(l); }, codeMode: "off", spillDir: spill });
    } finally { if (tps === undefined) delete process.env.PIAYN_STUB_TPS; else process.env.PIAYN_STUB_TPS = tps; }
    agent.harness.resume();
    conv = await A.createSession(agent, dir);
  });
  afterAll(async () => {
    await agent?.harness.close(ctx).catch(() => {});
    await agent?.codemode.close().catch(() => {});
  });
  /** Sends `message` (a stub directive that calls bash) and returns the stored result's message: content, isError. */
  async function call(message: string) {
    let last = 0;
    for (let cursor: any; ;) {
      const page = await conv.entries({}, 200, cursor, ctx);
      for (const e of page.items ?? []) last = Math.max(last, Number(e.id));
      if (!(cursor = page.next)) break;
    }
    await A.sendMessage(conv, message, undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
    await conv.waitForIdle(ctx);
    const page = await conv.entries({ minEntryId: last + 1 }, 200, undefined, ctx);
    const results = (page.items ?? []).filter((e: any) => e.kind === "pi.tool-result");
    expect(results.length).toBe(1);
    return { message: results[0].model[0], data: results[0].data };
  }
  const bash = (command: string) => call(`STUB_BASH:${command}`);

  test("a long output: the window's lines, then pi-durable's notice (before: the lines alone)", async () => {
    const { message } = await bash("seq 1 1000");
    expect([message.isError, message.content]).toEqual([false, [text(seq(601, 1000)), text(notice(600, bytes(seq(1, 600))))]]);
    // one line over the limit: one line dropped
    expect((await bash("seq 1 401")).message.content).toEqual([text(seq(2, 401)), text(notice(1, 2))]);
  }, 30_000);

  test("past the spill thresholds (2000 lines): the same one notice, no spill line, the spill file gone", async () => {
    const { message, data } = await bash("seq 1 3000");
    // (before: [the window, "<harness>\n[info] Output exceeded the limit; only the tail is kept.\n</harness>"])
    expect(message.content).toEqual([text(seq(2601, 3000)), text(notice(2600, bytes(seq(1, 2600))))]);
    expect(data.diagnostics.map((d: any) => d.code)).toEqual(["truncated"]);
    expect(readdirSync(spill)).toEqual([]);
    expect(JSON.stringify([message, data])).not.toContain(tmp);
  }, 30_000);

  test("an error: the notice after it (an exit code, a timeout)", async () => {
    const exited = await bash("seq 1 1000; exit 3");
    expect([exited.message.isError, exited.message.content]).toEqual([true, [text(seq(601, 1000)), text(notice(600, bytes(seq(1, 600)), ["[error] Command exited with code 3"]))]]);
    const timed = await call(`STUB_TOOL:bash ${JSON.stringify({ command: "seq 1 1000; sleep 5", timeout: 1 })}`);
    expect([timed.message.isError, timed.message.content]).toEqual([true, [text(seq(601, 1000)), text(notice(600, bytes(seq(1, 600)), ["[error] Command timed out after 1 seconds"]))]]);
  }, 30_000);

  test("within the limits: the same bytes as before, no notice", async () => {
    expect((await bash("seq 1 400")).message.content).toEqual([text(seq(1, 400))]);
    expect((await bash("printf 'a%.0s' $(seq 1 16384)")).message.content).toEqual([text("a".repeat(16384))]);
    expect((await bash("true")).message.content).toEqual([]);
    const exited = await bash("echo hi; exit 3");
    expect(exited.message.content).toEqual([text("hi\n"), text("<harness>\n[error] Command exited with code 3\n</harness>")]);
  }, 30_000);

  test("the notice holds counts only, of the masked output: a known value in the dropped lines and the kept ones", async () => {
    // (written here: a command holding a known value is refused before it runs)
    const lines = Array.from({ length: 1000 }, (_, i) => `${i + 1} ${SECRET}\n`);
    writeFileSync(join(dir, "known.txt"), lines.join(""));
    const masked = lines.map((l) => l.replace(SECRET, "[REDACTED]"));
    const { message, data } = await bash("cat known.txt");
    expect(message.content).toEqual([text(masked.slice(600).join("")), text(notice(600, bytes(masked.slice(0, 600).join(""))))]);
    expect(JSON.stringify([message, data])).not.toContain(SECRET);
    expect(JSON.stringify([message, data])).not.toContain(tmp);
  }, 30_000);

  test("(Stage 6.4s) no spill: a spill folder that cannot be used changes nothing past the thresholds (before: the error)", async () => {
    // a file where the folder was: the spill's mkdtemp failed (ENOTDIR) once the output passed 2000 lines (Stage 6.2z's
    // error, "Failed to preserve complete shell output: the server's spill folder could not be used (ENOTDIR)")
    rmSync(spill, { recursive: true, force: true });
    writeFileSync(spill, "");
    logs.length = 0;
    try {
      const { message, data } = await bash("seq 1 3000");
      expect([message.isError, message.content]).toEqual([false, [text(seq(2601, 3000)), text(notice(2600, bytes(seq(1, 2600))))]]);
      expect(data.diagnostics.map((d: any) => d.code)).toEqual(["truncated"]);
      expect(logs.filter((l) => l.startsWith("spill folder:"))).toEqual([]);
    } finally {
      rmSync(spill, { force: true });
      mkdirSync(spill, { recursive: true, mode: 0o700 });
    }
  }, 30_000);

  test("(Stage 6.4s) no spill: a command past the thresholds writes nothing of its output to disk while it runs (before: the raw output, known value and all)", async () => {
    // (written here: a command holding a known value is refused before it runs) 3000 lines, about 120 KB: past the
    // pipe's buffer, so `cat` ends only once the server has read past the spill thresholds (2000 lines, 50 KiB)
    writeFileSync(join(dir, "big.txt"), Array.from({ length: 3000 }, (_, i) => `${i + 1} ${SECRET}\n`).join(""));
    const flag = join(dir, `.big-done-${TAG}`), go = join(dir, `.big-go-${TAG}`);
    const filesUnder = (d: string): string[] => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    const sent = bash(`cat big.txt; touch '${flag}'; i=0; until [ -e '${go}' ] || [ $i -ge 600 ]; do sleep 0.05; i=$((i+1)); done`);
    let failed: unknown;
    try {
      await poll("the command's output read", () => existsSync(flag), { ms: 20_000 });
      // (a spill started at the thresholds held the rest of the output until its file was made: on the old code it is there now)
      await steady("no file in the spill folder", () => filesUnder(spill).length, 300);
      expect(filesUnder(spill)).toEqual([]);
    } catch (e) { failed = e; } finally { writeFileSync(go, ""); }
    const { message } = await sent; // (the call ends before the harness closes, whatever failed)
    if (failed) throw failed;
    expect(JSON.stringify(message)).not.toContain(SECRET);
    expect(filesUnder(spill)).toEqual([]);
  }, 40_000);
});

describe("(Stage 6.2z) the envs' own failures name no server path", () => {
  const ctx2 = A.context;
  const dir = join(tmp, "envs");
  const blocked = join(tmp, "envs-spill");
  beforeAll(() => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(blocked, ""); // the spill folder's path is a file
  });

  test("(Stage 6.4s) a local project's exec with pi-durable's spill thresholds: no file, the raw output nowhere on disk (before: the spill file, unmasked)", async () => {
    const spillDir = join(tmp, "envs-spill-ok");
    mkdirSync(spillDir, { recursive: true, mode: 0o700 });
    const env: any = createConfinedEnv(dir, "/bin/sh", { spillDir });
    writeFileSync(join(dir, "k.txt"), `${SECRET}\n`.repeat(50));
    let seen = "";
    const r = await env.exec("cat k.txt", { spill: { afterBytes: 100, afterLines: 10 }, onOutput: (t: string) => { seen += t; } }, ctx2);
    expect([r.ok, r.value?.exitCode, "spillPath" in (r.value ?? {}), seen]).toEqual([true, 0, false, `${SECRET}\n`.repeat(50)]);
    expect(readdirSync(spillDir, { recursive: true })).toEqual([]);
  });

  test("a local project: the spill folder (createTempDir, createTempFile), the shell script missing or not executable", async () => {
    const logs: string[] = [];
    const env: any = createConfinedEnv(dir, "/bin/sh", { spillDir: blocked, log: (l) => { logs.push(l); } });
    const d = await env.createTempDir("pi-x-", ctx2);
    const f = await env.createTempFile({ prefix: "pi-output-", suffix: ".log" }, ctx2);
    // (before: "ENOTDIR: not a directory, mkdtemp '<tmp>/envs-spill/pi-x-XXXXXX'")
    expect([d.ok, d.error.message, f.ok, f.error.message]).toEqual([false, "the server's spill folder could not be used (ENOTDIR)", false, "the server's spill folder could not be used (ENOTDIR)"]);
    // the shell script (data/run/sh/<id>) gone, or not executable (before: "Custom shell path not found: <path>")
    const script = join(tmp, "envs-sh");
    const gone: any = createConfinedEnv(dir, join(tmp, "no-such-sh"), { spillDir: blocked, log: (l) => { logs.push(l); } });
    writeFileSync(script, "#!/bin/sh\necho hi\n", { mode: 0o600 });
    const unrunnable: any = createConfinedEnv(dir, script, { spillDir: blocked, log: (l) => { logs.push(l); } });
    const x = await gone.exec("echo hi", {}, ctx2), y = await unrunnable.exec("echo hi", {}, ctx2);
    expect([x.ok, x.error.code, x.error.message]).toEqual([false, "shell_unavailable", "The project's shell could not be started (shell_unavailable)"]);
    expect([y.ok, y.error.code, y.error.message]).toEqual([false, "spawn_error", "The project's shell could not be started (EACCES)"]);
    // the log keeps Node's messages, the paths in them; an env without spillDir as before (the host's temp folder)
    expect([logs.length, logs.every((l) => l.includes(tmp))]).toEqual([4, true]);
    const plain: any = createConfinedEnv(dir, "/bin/sh");
    const t = await plain.createTempDir("pi-x-", ctx2);
    expect(t.ok).toBe(true);
    rmSync(t.value, { recursive: true, force: true });
    expect((await plain.exec("echo hi", { onOutput: () => {} }, ctx2)).ok).toBe(true);
    // (review) the project's folder gone: its own message, though its path holds the shell's ("/bin/sh" in .../bin/shop)
    const shop = join(tmp, "bin", "shop");
    mkdirSync(shop, { recursive: true });
    const lost: any = createConfinedEnv(shop, "/bin/sh", { log: (l) => { logs.push(l); } });
    rmSync(shop, { recursive: true });
    const w = await lost.exec("echo hi", {}, ctx2);
    expect([w.ok, w.error.code, w.error.message]).toEqual([false, "spawn_error", `Working directory does not exist: ${shop}\nCannot execute bash commands.`]);
    expect(logs).toHaveLength(4);
  });

  test("which exec failures are the server's own (ownExecFailure): the spill's, the shell script's; the rest as they are", () => {
    const spillDir = join(tmp, "run", "spill");
    const o = { spillDir, shell: join(tmp, "run", "sh", "p1") };
    const node = (code: string, message: string, path?: string) => Object.assign(new Error(message), { code, ...(path ? { path } : {}) });
    const own = (e: any) => { const r = ownExecFailure(e, o); return r && [r.what, r.error.code, r.error.message, r.error.spillPath]; };
    // the spill file's stream (after createTempFile made it): pi-durable's words, Node's message
    const stream = new ExecutionError("unknown", `Failed to preserve complete shell output: EACCES: permission denied, open '${spillDir}/tmp-a/pi-output-b.log'`, node("EACCES", "x"));
    expect(own(stream)).toEqual(["spill folder", "unknown", "Failed to preserve complete shell output: the server's spill folder could not be used (EACCES)", undefined]);
    // pi-durable's words whatever follows (the folder's path in another form, none); the folder named without them;
    // already said (createTempDir's, createTempFile's): as it is
    expect(own(new ExecutionError("unknown", `Failed to preserve complete shell output: ENOSPC: no space left on device, open '${tmp}//run/./spill/x'`))?.[2]).toBe("Failed to preserve complete shell output: the server's spill folder could not be used");
    expect(own(new ExecutionError("unknown", `EACCES: permission denied, open '${spillDir}/tmp-a/x'`, node("EACCES", "x")))?.[2]).toBe("Failed to preserve complete shell output: the server's spill folder could not be used (EACCES)");
    expect(own(new ExecutionError("unknown", "Failed to preserve complete shell output: the server's spill folder could not be used (ENOTDIR)"))).toBeUndefined();
    // the shell script: missing, or a spawn error of it (Bun's message; Node's "spawn <path> EACCES")
    expect(own(new ExecutionError("shell_unavailable", `Custom shell path not found: ${o.shell}`))).toEqual(["shell", "shell_unavailable", "The project's shell could not be started (shell_unavailable)", undefined]);
    expect(own(new ExecutionError("spawn_error", `EACCES: permission denied, posix_spawn '${o.shell}'`, node("EACCES", "x", o.shell)))?.[2]).toBe("The project's shell could not be started (EACCES)");
    expect(own(new ExecutionError("spawn_error", `spawn ${o.shell} ENOENT`, node("ENOENT", "x", o.shell)))?.[2]).toBe("The project's shell could not be started (ENOENT)");
    // the rest as they are: another program's spawn error, the folder gone, a timeout, an abort, a callback's error
    for (const e of [new ExecutionError("spawn_error", "spawn git ENOENT", node("ENOENT", "x", "git")), new ExecutionError("spawn_error", `Working directory does not exist: ${o.shell}x\nCannot execute bash commands.`, node("ENOENT", "x", `${o.shell}x`)),
      new ExecutionError("timeout", "timeout:5"), new ExecutionError("aborted", "aborted"), new ExecutionError("callback_error", "boom"), new ExecutionError("shell_unavailable", `Custom shell path not found: ${o.shell}x`)]) expect(own(e)).toBeUndefined();
  });

  test("an SSH remote project: an exec without a window writes no spill (Stage 6.4s; before: the raw output in the spill folder), createTempDir, createTempFile", async () => {
    const logs: string[] = [];
    const spillDir = join(tmp, "envs-ssh-spill");
    mkdirSync(spillDir, { recursive: true, mode: 0o700 });
    const remote = (folder: string): any => createRemoteEnv({
      hostId: "h1", name: "devbox", root: "/r", flavor: "posix", home: "/r", spillDir: folder, log: (l) => { logs.push(l); },
      fs: { call: async () => ({ ok: false, error: { code: "not_supported", message: "no" } }) } as any,
      shellArgv: (s: string) => ["sh", "-c", s],
      exec: async (_argv, o) => { o.onOutput("stdout", new TextEncoder().encode(`${SECRET}\n`.repeat(3000))); return { code: 0, signal: null, truncated: false, timedOut: false }; },
    });
    let seen = 0;
    const ok = await remote(spillDir).exec("cat k.txt", { spill: { afterBytes: 100, afterLines: 10 }, onOutput: (t: string) => { seen += t.length; } }, ctx2);
    expect([ok.ok, ok.value?.exitCode, "spillPath" in (ok.value ?? {}), seen]).toEqual([true, 0, false, (SECRET.length + 1) * 3000]);
    expect(readdirSync(spillDir, { recursive: true })).toEqual([]);
    // a spill folder that cannot be used: the exec as well (before: "Failed to preserve complete shell output: ...")
    const env = remote(blocked);
    const r = await env.exec("seq 1 3000", { spill: { afterBytes: 100, afterLines: 10 }, onOutput: () => {} }, ctx2);
    expect([r.ok, r.value?.exitCode]).toEqual([true, 0]);
    const d = await env.createTempDir("pi-x-", ctx2);
    const f = await env.createTempFile({ prefix: "pi-output-", suffix: ".log" }, ctx2);
    // (Stage 6.2z; before: Node's message, "ENOTDIR: not a directory, mkdtemp '<tmp>/envs-spill/pi-x-XXXXXX'")
    const failed = "the server's spill folder could not be used (ENOTDIR)";
    expect([d.ok, d.error.message, f.ok, f.error.message]).toEqual([false, failed, false, failed]);
    expect([logs.length, logs.every((l) => l.startsWith("spill folder: ENOTDIR") && l.includes(blocked))]).toEqual([2, true]);
  });
});

describe("over HTTP: a local project, on this computer", () => {
  const home = join(tmp, "home");
  /** (Stage 6.4s) what a crashed server left in the spill folder (its raw output) */
  const leftover = join(home, "data", "run", "spill", "pi-output-left", "output.log");
  let s: Srv, c: Client, sid = "";
  beforeAll(async () => {
    mkdirSync(join(leftover, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(leftover, `left ${SECRET}\n`);
    s = await startServer({ home, seedProject: true, env: { PIAYN_STUB_TPS: "4000" } });
    c = client(s.base);
    sid = String((await c.post("/api/sessions", { projectId: "ptestproj01" })).j.id);
  }, 40_000);
  afterAll(async () => { await s?.stop(); });
  /** The stored result's text (GET /entry: the model's content, its text parts joined); the card's shows its end. */
  const run = async (command: string) => {
    const [b] = await runTools(c, sid, `STUB_BASH:${command}`);
    const all = (await c.get(`/api/sessions/${sid}/entry/${b.resultEntryId}`)).j.text as string;
    expect(all.endsWith(b.output)).toBe(true);
    return all;
  };

  test("(Stage 6.4s) what was left in the spill folder is gone once the server has started", () => {
    expect(existsSync(leftover)).toBe(false);
    expect(readdirSync(join(home, "data", "run", "spill"))).toEqual([]);
  });

  test("a long output and one past the spill thresholds: the window, then the notice; within the limits as it was", async () => {
    expect(await run("seq 1 1000")).toBe(seq(601, 1000) + notice(600, bytes(seq(1, 600))));
    expect(await run("seq 1 3000")).toBe(seq(2601, 3000) + notice(2600, bytes(seq(1, 2600))));
    expect(readdirSync(join(home, "data", "run", "spill"))).toEqual([]);
    expect(await run("seq 1 10")).toBe(seq(1, 10));
  }, 60_000);

  test("(Stage 6.4s) a spill folder that cannot be used: the same window and notice (before: Stage 6.2z's error, the log's line)", async () => {
    const spill = join(home, "data", "run", "spill");
    rmSync(spill, { recursive: true, force: true });
    writeFileSync(spill, "");
    try {
      const [b] = await runTools(c, sid, "STUB_BASH:seq 1 3000");
      const all = (await c.get(`/api/sessions/${sid}/entry/${b.resultEntryId}`)).j.text as string;
      expect([b.status, all]).toEqual(["done", seq(2601, 3000) + notice(2600, bytes(seq(1, 2600)))]);
      expect(s.log()).not.toContain("spill folder:");
    } finally {
      rmSync(spill, { force: true });
      mkdirSync(spill, { recursive: true, mode: 0o700 });
    }
    expect(await run("seq 1 3000")).toBe(seq(2601, 3000) + notice(2600, bytes(seq(1, 2600))));
  }, 60_000);
});
