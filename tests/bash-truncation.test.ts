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
// Run:
//   bun test tests/bash-truncation.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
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
      agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, codeMode: "off", spillDir: spill });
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
});

describe("over HTTP: a project's sandbox", () => {
  const home = join(tmp, "home");
  let s: Srv, c: Client, sid = "";
  beforeAll(async () => {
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

  test("a long output and one past the spill thresholds: the window, then the notice; within the limits as it was", async () => {
    expect(await run("seq 1 1000")).toBe(seq(601, 1000) + notice(600, bytes(seq(1, 600))));
    expect(await run("seq 1 3000")).toBe(seq(2601, 3000) + notice(2600, bytes(seq(1, 2600))));
    expect(readdirSync(join(home, "data", "run", "spill"))).toEqual([]);
    expect(await run("seq 1 10")).toBe(seq(1, 10));
  }, 60_000);
});
