// The session's context over HTTP (Stage 2.2d): POST /api/sessions/:id/compact {instructions?}, POST
// /api/sessions/:id/reset {handoff?}, GET / POST /api/sessions/:id/instructions {text}: input checks and caps, masking,
// the model gate on compact, the state fields (compacting, instructions, the reset note's handoff), 404 after delete.
// Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/server-context.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-sc-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "ctx-http-stub-secret-0123456789abcdef";

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string, env: Record<string, string> = {}): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: SECRET, ...env })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}
const J = { "content-type": "application/json" };
function client(base: string) {
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  return {
    get: (path: string) => call(path),
    post: (path: string, body: unknown, headers: Record<string, string> = { origin: base, ...J }) => call(path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }),
  };
}
async function idleState(c: ReturnType<typeof client>, id: string): Promise<any> {
  let st: any = {};
  for (let i = 0; i < 200; i++) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    if (!st.busy && !st.compacting && !(st.items ?? []).some((x: any) => x.queued)) return st;
    await Bun.sleep(50);
  }
  throw new Error(`session did not settle: ${JSON.stringify(st).slice(-500)}`);
}
async function say(c: ReturnType<typeof client>, id: string, text: string) {
  expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202);
  return idleState(c, id);
}
const lastText = (s: any) => [...s.items].reverse().find((i: any) => i.type === "assistant")?.text;

describe("compact / reset / instructions over HTTP", () => {
  const home = join(tmp, "home1");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, c: ReturnType<typeof client>, sid = "";

  test("start, a project and a session", async () => {
    s = await startServer(home);
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    const r = await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("transcript items (Stage 2.3c): the stored message and answer carry their entry id and time in /state", async () => {
    const t0 = Date.now();
    const st = await say(c, sid, "stamped hello");
    const t1 = Date.now();
    const u = st.items.find((i: any) => i.type === "user" && i.text === "stamped hello");
    const a = [...st.items].reverse().find((i: any) => i.type === "assistant");
    expect([typeof u?.entryId, typeof a?.entryId]).toEqual(["number", "number"]);
    expect(a.entryId).toBeGreaterThan(u.entryId);
    for (const x of [u.at, a.at]) { expect(x).toBeGreaterThanOrEqual(t0 - 1000); expect(x).toBeLessThanOrEqual(t1 + 1000); }
    expect(a.at).toBeGreaterThanOrEqual(u.at);
  }, 40000);

  test("instructions: GET empty; POST sets (masked, trimmed), reaches the prompt; caps and shape; \"\" clears", async () => {
    expect((await c.get(`/api/sessions/${sid}/instructions`)).j).toEqual({ text: "", masked: false });
    let r = await c.post(`/api/sessions/${sid}/instructions`, { text: `  Be brief. ${SECRET}  ` });
    expect([r.status, r.j]).toEqual([200, { ok: true, text: "Be brief. [REDACTED]" }]);
    expect((await c.get(`/api/sessions/${sid}/instructions`)).j).toEqual({ text: "Be brief. [REDACTED]", masked: false });
    const st = await say(c, sid, "STUB_INSTRUCTIONS");
    expect(lastText(st)).toBe("instructions=Be brief. [REDACTED]");
    expect(st.instructions).toBe(true);
    expect(s.log()).not.toContain(SECRET);
    // refusals: nothing changes
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: "x".repeat(8001) });
    expect([r.status, r.j.code, r.j.params]).toEqual([413, "text_too_long", { max: 8000 }]);
    for (const body of [{}, { text: 5 }, [], "null"]) {
      r = await c.post(`/api/sessions/${sid}/instructions`, body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), 400, "bad_text"]);
    }
    r = await c.post(`/api/sessions/${sid}/instructions`, "{bad");
    expect([r.status, r.j.code]).toEqual([400, "bad_json_body"]);
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: "가".repeat(30000) });
    expect([r.status, r.j.code]).toEqual([413, "too_large"]);
    // 8000 Hangul characters (24 KB) fit the byte cap and the character cap
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: "가".repeat(8000) });
    expect(r.status).toBe(200);
    // the Origin check applies (state-changing POST)
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: "x" }, J);
    expect(r.status).toBe(403);
    // a URL password the display mask hides: GET -> POST unchanged keeps the real value (the model still gets it);
    // an edit that keeps the hidden part -> 400 instructions_masked
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: "Clone https://u:secretpass@host.example/r" });
    expect([r.status, r.j.text]).toEqual([200, "Clone https://u:[REDACTED]@host.example/r"]);
    const g = (await c.get(`/api/sessions/${sid}/instructions`)).j;
    expect(g).toEqual({ text: "Clone https://u:[REDACTED]@host.example/r", masked: true });
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: g.text });
    expect([r.status, r.j.text]).toEqual([200, g.text]);
    // (still masked: the stored text keeps the real password; a literal [REDACTED] would read back unmasked)
    expect((await c.get(`/api/sessions/${sid}/instructions`)).j).toEqual(g);
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: `${g.text} now` });
    expect([r.status, r.j.code]).toEqual([400, "instructions_masked"]);
    expect((await c.get(`/api/sessions/${sid}/instructions`)).j).toEqual(g);
    r = await c.post(`/api/sessions/${sid}/instructions`, { text: "" });
    expect([r.status, r.j.text]).toEqual([200, ""]);
    expect((await idleState(c, sid)).instructions).toBe(false);
  }, 60000);

  test("compact: nothing on a short session (200), a real one with a focus (the summary note), caps", async () => {
    let r = await c.post(`/api/sessions/${sid}/compact`, {});
    expect([r.status, r.j]).toEqual([200, { ok: true, outcome: "nothing" }]);
    await say(c, sid, `STUB_BIG:${"lorem ipsum ".repeat(8000)}`);
    await say(c, sid, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`);
    await say(c, sid, "short one");
    r = await c.post(`/api/sessions/${sid}/compact`, { instructions: "the parser" });
    expect([200, 202]).toContain(r.status);
    expect(["done", "started"]).toContain(r.j.outcome);
    if (r.j.outcome === "started") expect(typeof r.j.task).toBe("number"); // compactionFailure.taskId when it fails
    const st = await idleState(c, sid);
    // the note carries the summary (Stage 2.2e): what the stub summarizer wrote, without pi-durable's wrapping
    const note = st.items.find((i: any) => i.type === "note" && i.code === "compaction");
    expect(note.summary).toContain("stub summary: focus=the parser");
    expect(note.summary).not.toContain("<summary>");
    expect(st.compacting).toBe(false);
    expect(st.live).toBeUndefined(); // idle: no live block
    r = await c.post(`/api/sessions/${sid}/compact`, { instructions: "f".repeat(8001) });
    expect([r.status, r.j.code]).toEqual([413, "text_too_long"]);
    r = await c.post(`/api/sessions/${sid}/compact`, { instructions: 3 });
    expect([r.status, r.j.code]).toEqual([400, "bad_text"]);
    expect((await c.get(`/api/sessions/${sid}/compact`)).status).toBe(405);
  }, 90000);

  test("reset: the handoff shows under the note (masked); the model sees only it; caps", async () => {
    await say(c, sid, "remember walrus");
    let r = await c.post(`/api/sessions/${sid}/reset`, { handoff: `go on; ${SECRET}` });
    expect([r.status, r.j]).toEqual([200, { ok: true }]);
    const st = await idleState(c, sid);
    expect(st.items[0]).toMatchObject({ type: "note", code: "reset", handoff: "go on; [REDACTED]" });
    expect(JSON.stringify(st)).not.toContain("walrus");
    r = await c.post(`/api/sessions/${sid}/reset`, { handoff: "h".repeat(20001) });
    expect([r.status, r.j.code, r.j.params]).toEqual([413, "text_too_long", { max: 20000 }]);
    r = await c.post(`/api/sessions/${sid}/reset`, {});
    expect(r.status).toBe(200);
    expect((await idleState(c, sid)).items.filter((i: any) => i.code === "reset").map((i: any) => i.handoff ?? null)).toEqual([null]);
    expect(s.log()).not.toContain(SECRET);
  }, 60000);

  test("live line (Stage 2.2e): /state and the event stream carry the server clock and the run's start while it works", async () => {
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_LONG:1500" })).status).toBe(202);
    let st: any = {};
    for (let i = 0; i < 100 && !st.live?.startedAt; i++) { st = (await c.get(`/api/sessions/${sid}/state`)).j; if (!st.live?.startedAt) await Bun.sleep(20); }
    expect(st.busy).toBe(true);
    expect(typeof st.live.now).toBe("number");
    expect(st.live.startedAt).toBeLessThanOrEqual(st.live.now);
    expect(st.live.now - st.live.startedAt).toBeLessThan(30000);
    // the event stream's states: the same start (the hub looks it up when the run appears)
    const ac = new AbortController();
    const r = await fetch(`${s.base}/api/sessions/${sid}/events`, { signal: ac.signal });
    const reader = (r.body as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let buf = "", seen: any;
    const until = Date.now() + 10000;
    while (!seen && Date.now() < until) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      for (const m of buf.matchAll(/^data: (.*)$/gm)) { const x = JSON.parse(m[1]); if (x.live?.startedAt) seen = x; }
    }
    ac.abort();
    expect(seen?.live.startedAt).toBe(st.live.startedAt);
    expect((await idleState(c, sid)).live).toBeUndefined();
  }, 60000);

  test("live line: a client attaching to a running hub gets the server clock of now, not of the last view change", async () => {
    // a first client keeps the hub (it reads on, so the stream stays attached); a tool that sleeps leaves the view
    // unchanged for seconds
    const states = (signal: AbortSignal, each: (x: any) => void) => (async () => {
      const r = await fetch(`${s.base}/api/sessions/${sid}/events`, { signal });
      const reader = (r.body as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const p of parts) { if (/^event: /m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) each(JSON.parse(m[1])); } // (named events: not states)
        }
      } catch {}
    })();
    const a1 = new AbortController(), a2 = new AbortController();
    try {
      let first: any;
      void states(a1.signal, (x) => { first = x; });
      for (let i = 0; i < 100 && !first; i++) await Bun.sleep(20);
      expect((await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_BASH:sleep 3" })).status).toBe(202);
      for (let i = 0; i < 200 && !(first?.busy && first.items.at(-1)?.type === "tool"); i++) await Bun.sleep(20);
      expect(first.items.at(-1)).toMatchObject({ type: "tool", status: "running" });
      await Bun.sleep(1200);
      const t0 = Date.now();
      let second: any;
      void states(a2.signal, (x) => { second ??= x; });
      for (let i = 0; i < 100 && !second; i++) await Bun.sleep(20);
      expect(second.busy).toBe(true);
      expect(second.live.now).toBeGreaterThanOrEqual(t0);
    } finally { a1.abort(); a2.abort(); }
    await idleState(c, sid);
  }, 60000);

  test("a deleted session: 404 on all three", async () => {
    expect((await c.post(`/api/sessions/${sid}/delete`, {})).status).toBe(200);
    for (const [path, body] of [["compact", {}], ["reset", {}], ["instructions", { text: "x" }]] as const) expect((await c.post(`/api/sessions/${sid}/${path}`, body)).status).toBe(404);
    expect((await c.get(`/api/sessions/${sid}/instructions`)).status).toBe(404);
    await s.stop();
  }, 30000);
});

describe("compact needs a usable model, like a send", () => {
  test("no provider configured: 409 provider_unconfigured, nothing started", async () => {
    const home = join(tmp, "home2");
    const P2 = join(tmp, "proj2");
    mkdirSync(P2, { recursive: true });
    const s2 = await startServer(home, { PIAYN_STUB: "0" });
    try {
      const c2 = client(s2.base);
      const p = await c2.post("/api/projects", { path: P2 });
      const r0 = await c2.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id });
      const id = String(r0.j.id);
      const r = await c2.post(`/api/sessions/${id}/compact`, {});
      expect([r.status, r.j.code]).toEqual([409, "provider_unconfigured"]);
      expect((await c2.get(`/api/sessions/${id}/state`)).j.compacting).toBe(false);
      // reset and instructions need no model
      expect((await c2.post(`/api/sessions/${id}/instructions`, { text: "x" })).status).toBe(200);
      expect((await c2.post(`/api/sessions/${id}/reset`, {})).status).toBe(200);
    } finally { await s2.stop(); }
  }, 60000);
});
