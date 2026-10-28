// Background tasks (Stage 3.9v, D180; src/background.ts + src/features/background.ts + agent.ts's entry view): the
// command check, durations, the texts, the text pipe (escapes, CR, masking, a secret split across chunks), the quiet
// hold (3.9z, D184: quietCut; BgOutput with a driven clock: a secret in pieces with long gaps never shown) and the log
// on disk (segments, the cap, reads from an offset, reopened) as units; then over HTTP in a real project sandbox through
// the stub model's tool calls: start / output / list / stop, the agent's "[background]" message and its card when a task
// exits, the session's limit (the setting), plan mode's block, masking (output, tool reads, the message, the stream, the
// log), the log's cap and a runaway task stopped, a person's stop, live output on the session's stream, the running
// list and counts, a deleted session's task killed, and a restart marking a running task lost.
// Run: bun test tests/background.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { summarize } from "../src/agent.ts";
import { BG_QUIET_MS, BgOutput, BgRefused, BgTextPipe, bgCommand, bgDuration, bgMessage, bgOutcome, bgTail, MAX_BG_COMMAND, OutputLog, type BgRecord, type BgTimers } from "../src/background.ts";
import { maskAll, quietCut, registerSecret, setTokenHashSource } from "../src/mask.ts";
import { bwrapAvailable } from "../src/sandbox.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-bg-");
const SECRET = "bg-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");

describe("src/background.ts", () => {
  test("bgCommand: trimmed; empty, NUL, too long, a known secret refused", () => {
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

  test("the text pipe: escapes (also one cut between chunks), CR, control characters, secrets (also split across chunks)", () => {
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

  // Stage 3.9z (D184): a quiet stream lets out only what cannot be a secret's start
  test("quietCut: plain words, prompts and finished lines go; a word that may go on as a key, a URL's secret, Bearer, a known secret's start stay", () => {
    const held = (t: string) => t.slice(quietCut(t));
    expect([held("ready on port 3000\n"), held("Password: "), held("Continue? [y/N]"), held("50% done..."), held("완료"), held("")]).toEqual(["", "", "", "", "", ""]);
    expect([held("listening\nkey sk-ant-api03-abc"), held("see https://bob:"), held("GET /x?token="), held("Authorization: Bearer "), held("Authorization: Bearer abc"), held("jwt eyJhbGc.")])
      .toEqual(["sk-ant-api03-abc", "https://bob:", "/x?token=", "Bearer ", "Bearer abc", "eyJhbGc."]);
    // a known secret's start, also one that does not end in a token character or crosses a space
    registerSecret("pass phrase: 0123456789", "test");
    expect([held(`x ${SECRET.slice(0, 3)}`), held("say pass phrase:"), held("say pass ")]).toEqual([SECRET.slice(0, 3), "pass phrase:", "pass "]);
  });

  test("a task's output (BgOutput, a driven clock): a secret printed in pieces with long gaps never shows in the log, the live stream, a read or the message; plain output shows once quiet", () => {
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
    const TOKEN = "tOkEn0123456789abcdefghijklmnopqrstuvwxyzAE"; // (43 base64url characters, ends in a token's last one)
    setTokenHashSource(() => Bun.SHA256.hash(TOKEN) as Uint8Array);
    try {
      const run = (name: string, pieces: string[], tail: string) => {
        const dir = join(tmp, `quiet-${name}`), log = new OutputLog(dir, "bgq1", 1 << 20), pushes: string[] = [];
        // the session's live stream gets what the route sends: the pushed text display-masked
        const out = new BgOutput(log, { push: (_f, _t, text) => pushes.push(maskAll(text)), fail: (e) => { throw e; } }, timers);
        const disk = () => readdirSync(dir).sort((a, b) => Number(a.split(".")[1]) - Number(b.split(".")[1])).map((f) => readFileSync(join(dir, f), "utf8")).join("");
        const shown = () => [disk(), pushes.join(""), log.read(0, 1 << 20).text];
        out.write(enc("server ready\nkey "));
        for (const p of pieces) {
          out.write(enc(p));
          advance(BG_QUIET_MS * 20); // a long quiet gap: the pipe settles, the batch goes to the stream
          for (const s of shown()) for (const q of pieces) expect([name, s.includes(q)]).toEqual([name, false]);
          // what came before the secret is shown while it waits
          expect(shown().map((s) => s.startsWith("server ready\nkey "))).toEqual([true, true, true]);
        }
        out.write(enc(tail));
        advance(BG_QUIET_MS * 20);
        out.end();
        const r: BgRecord = { id: "bgq1", sid: "1", command: "x", cwd: "/p", startedAt: 0, endedAt: 1000, status: "exited", code: 0, notify: true, readAt: 0 };
        const all = [...shown(), bgMessage(r, log.read(0, 1 << 20).text)];
        for (const s of all) {
          expect([name, s.includes("[REDACTED]")]).toEqual([name, true]);
          for (const q of pieces) expect([name, s.includes(q)]).toEqual([name, false]);
        }
        return all;
      };
      // a registered secret in three pieces, the line ending after it
      const a = run("known", [SECRET.slice(0, 9), SECRET.slice(9, 20), SECRET.slice(20)], " ok\nnext line\n");
      expect(a[0]).toBe("server ready\nkey [REDACTED] ok\nnext line\n");
      // the login token in two pieces, the task ending right after it (no line end)
      const b = run("token", [TOKEN.slice(0, 20), TOKEN.slice(20)], "");
      expect(b[0]).toBe("server ready\nkey [REDACTED]");
    } finally { setTokenHashSource(undefined); }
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
    const st = summarize({ entries: [{ id: 3, kind: "piayn.background", data: { task: "bga1", command: `echo x`, status: "runaway", code: null, ms: 1200, output: `token ${SECRET}` }, model: [{ role: "user", content: "[background] Task bga1", timestamp: 5 }] }] }, { full: true });
    expect(st.items).toEqual([{ type: "background", task: "bga1", command: "echo x", status: "runaway", code: null, ms: 1200, output: "token [REDACTED]", text: "[background] Task bga1", entryId: 3, at: 5 }]);
  });
});

describe.skipIf(!bwrapAvailable())("background tasks over HTTP (the project's sandbox)", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  writeFileSync(join(P, "secret.txt"), `token ${SECRET}\n`);
  const ENV = { PIAYN_STUB_SECRET: SECRET, PIAYN_BG_LOG_BYTES: "16384", PIAYN_BG_RUNAWAY_BYTES: "400000" };
  let s: Srv, c: Client, sid = "", pid = "";
  beforeAll(async () => {
    s = await startServer({ home, env: ENV });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = await newSession();
  }, 40000);
  afterAll(async () => { await s?.stop(); });
  const newSession = async () => String((await c.post("/api/sessions", { projectId: pid })).j.id);

  async function until<T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => unknown, ms = 20000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const v = await probe();
      if (ok(v)) return v;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v).slice(-600)}`);
      await Bun.sleep(20);
    }
  }
  const state = async (id = sid) => (await c.get(`/api/sessions/${id}/state`)).j;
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

  test("start; it ends by itself: the agent's [background] message (a follow-up) and its card; output and list", async () => {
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
    expect(await task(tid)).toMatchObject({ status: "exited", code: 3, notify: true });
    expect(await call({ action: "output", id: tid })).toBe(`${tid}: exited with code 3, after ${/after (\S+(?: \S+)?)\./.exec(card.text)![1]}.\nfirst\n${P}\nlast\n`);
    expect(await call({ action: "output", id: tid })).toContain("Nothing new since the last read.");
    expect(await call({ action: "list" })).toContain(`${tid}: exited with code 3, after`);
    expect(await call({ action: "output", id: "bgnope" })).toContain("There is no background task bgnope");
    expect(s.log()).toContain(`background task ${tid} exited with code 3`);
  }, 40000);

  test("a running task: live output on the session's stream, read while it prints, the counts, stop (no message)", async () => {
    const id = await newSession();
    const events: { ev: string; data: any }[] = [];
    const ac = new AbortController();
    void (async () => {
      try {
        const r = await fetch(`${s.base}/api/sessions/${id}/events`, { signal: ac.signal });
        const reader = (r.body as ReadableStream<Uint8Array>).getReader(), dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const p of parts) { const ev = /^event: (.*)$/m.exec(p)?.[1], d = /^data: (.*)$/m.exec(p)?.[1]; if (ev && d) events.push({ ev, data: JSON.parse(d) }); }
        }
      } catch {}
    })();
    try {
      const started = await call({ action: "start", command: "for i in 1 2 3 4 5 6; do echo tick$i; sleep 0.25; done; cat secret.txt; sleep 30" }, id);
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
      expect((await state(id)).background).toMatchObject({ running: 1 });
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

  test("the session's limit (the setting); a person's stop; bad requests", async () => {
    const id = await newSession();
    expect((await c.post("/api/background", { limit: 0 })).j.code).toBe("bad_background_limit");
    expect((await c.post("/api/background", { limit: 51 })).status).toBe(400);
    expect((await c.post("/api/background", { limit: 1 })).j).toEqual({ ok: true, limit: 1 });
    try {
      const tid = idOf(await call({ action: "start", command: "sleep 30" }, id));
      expect(await call({ action: "start", command: "sleep 30" }, id)).toContain("A session can run 1 background tasks at once. Stop one first.");
      expect((await c.post(`/api/sessions/${id}/background/stop`, { id: "x" })).status).toBe(400);
      expect((await c.post(`/api/sessions/${id}/background/stop`, { id: "bgnope" })).status).toBe(404);
      expect((await c.get(`/api/sessions/${id}/background/${tid}?from=x`)).status).toBe(400);
      const r = await c.post(`/api/sessions/${id}/background/stop`, { id: tid });
      expect([r.status, r.j.task.status]).toEqual([200, "stopped"]);
      expect(s.log()).toContain(`background task ${tid}: a person's stop`);
    } finally { await c.post("/api/background", { limit: 10 }); }
    expect((await c.get("/api/background")).j.limit).toBe(10);
  }, 40000);

  test("plan mode blocks the tool", async () => {
    const id = await newSession();
    expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    expect(await call({ action: "start", command: "sleep 30" }, id)).toContain("Plan mode is on");
    expect(await tasks(id)).toEqual([]);
  }, 40000);

  test("the log's cap and a runaway task (stopped, the agent told)", async () => {
    const id = await newSession();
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

  test("a deleted session's task is killed; a restart marks a running task lost", async () => {
    const gone = await newSession();
    const g = await task(idOf(await call({ action: "start", command: "sleep 60" }, gone)), gone);
    expect(g.pid).toBeGreaterThan(0);
    expect((await c.post(`/api/sessions/${gone}/delete`, {})).status).toBe(200);
    await until("its process gone", () => { try { process.kill(g.pid, 0); return false; } catch { return true; } }, Boolean, 10000);
    expect((await c.get("/api/background")).j.running.some((t: any) => t.sessionId === gone)).toBe(false);
    expect(readdirSync(join(home, "data", "background", "logs"))).not.toContain(g.id);

    const id = await newSession();
    const tid = idOf(await call({ action: "start", command: "sleep 60" }, id));
    const pidOf = (await task(tid, id)).pid;
    await s.stop();
    s = await startServer({ home, env: ENV });
    c = client(s.base);
    expect(await task(tid, id)).toMatchObject({ status: "lost", code: null });
    expect(() => process.kill(pidOf, 0)).toThrow();
    expect((await c.get("/api/background")).j.running).toEqual([]);
    expect(await call({ action: "list" }, id)).toContain(`${tid}: ended when the piayn server stopped or restarted`);
  }, 60000);
});
