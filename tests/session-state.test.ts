// The session state (Stage 3.0w, src/features/state.ts): GET /api/sessions/<id>/state and the SSE state are assembled
// from state contributors (summarize first, then each registered key in its order). Pins the exact key order and the
// contributors' values for representative sessions: a plain root session in a git project, and a worktree fork with
// plan mode on, a goal and a scheduled message (every contributor present). The JSON was captured from the code before
// the refactor; times and the project id are normalized. Also the registry itself (orders, duplicates, hub keys).
// Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/session-state.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bwrapAvailable } from "../src/sandbox.ts";
import { stateTable } from "../src/features/state.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();

const tmp = tmpHome("piayn-state-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const hostGit = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};

/** Polls /state (20 ms steps, 15 s cap) until the session is idle with nothing queued and `ok` holds. */
async function idle(c: Client, id: string, ok: (st: any) => boolean = () => true): Promise<any> {
  let st: any = {};
  for (const until = Date.now() + 15_000; Date.now() < until; await Bun.sleep(20)) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    if (!st.busy && !(st.items ?? []).some((x: any) => x.queued) && ok(st)) return st;
  }
  throw new Error(`session ${id} did not settle: ${JSON.stringify(st).slice(-500)}`);
}

// A busy helper pool can answer the head after HEAD_WAIT_MS: the state then says branchPending instead of branch. Both
// readers below try again (20 ms steps, 10 s cap) until the head is in (a read warms the server's HeadCache).
/** The raw body of GET /state, once the head is known. */
async function rawState(s: Srv, id: string): Promise<string> {
  let t = "";
  for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(20)) {
    t = await (await fetch(`${s.base}/api/sessions/${id}/state`)).text();
    if (!("branchPending" in JSON.parse(t))) return t;
  }
  throw new Error(`head still pending: ${t.slice(-300)}`);
}

/** The raw first SSE state of a session, once the head is known (a new stream each try). */
async function firstSse(s: Srv, id: string): Promise<string> {
  let t = "";
  for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(20)) {
    t = await firstSseOnce(s, id);
    if (!("branchPending" in JSON.parse(t))) return t;
  }
  throw new Error(`head still pending: ${t.slice(-300)}`);
}

/** The raw `data:` of the first SSE state of a session (named events skipped), then the stream is closed. */
async function firstSseOnce(s: Srv, id: string): Promise<string> {
  const ac = new AbortController();
  const r = await fetch(`${s.base}/api/sessions/${id}/events`, { signal: ac.signal });
  const reader = (r.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (const until = Date.now() + 10_000; Date.now() < until;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const p of parts) { if (/^event: /m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) return m[1]!; }
    }
  } finally { ac.abort(); }
  throw new Error("no SSE state");
}

const TIMES = new Set(["at", "now", "createdAt", "next", "startedAt", "endedAt"]);
/** The JSON with times as "<t>" and the project id as "<pid>" (key order kept); an SSE state's cursor (Stage 4.5c) as "<c>". */
const normal = (raw: string, pid: string) => JSON.parse(raw.split(pid).join("<pid>"), (k, v) => (TIMES.has(k) && typeof v === "number" ? "<t>" : k === "cursor" && typeof v === "string" ? "<c>" : v));
/** The contributor part of a state: everything after the summary's keys. */
const SUMMARY_KEYS = ["busy", "model", "thinking", "items", "usage", "compacting", "instructions"];
const tail = (st: any) => Object.fromEntries(Object.entries(st).filter(([k]) => !SUMMARY_KEYS.includes(k)));

describe("the state registry (unit)", () => {
  test("contributors come out in their order, whatever the registration order; a key or an order twice throws", async () => {
    const t = stateTable();
    t.register("c", { order: 30, load: async (c: any) => ({ c: c.id }) });
    t.register("a", { order: 10, load: async () => ({ a: 1 }), hub: true });
    t.register("b", { order: 20, load: async () => ({}) });
    expect(t.list().map((x) => [x.key, x.order, !!x.hub])).toEqual([["a", 10, true], ["b", 20, false], ["c", 30, false]]);
    expect(JSON.stringify(await t.load({ id: 7 }))).toBe('{"a":1,"c":7}');
    expect(() => t.register("a", { order: 40, load: async () => ({}) })).toThrow();
    expect(() => t.register("d", { order: 20, load: async () => ({}) })).toThrow();
    expect(t.list().length).toBe(3);
  });
});

describe.skipIf(!bwrapAvailable() || !hasGit)("GET /state and the SSE state: key order and values", () => {
  const home = join(tmp, "home");
  const R = join(tmp, "repo");
  let s: Srv, c: Client, pid = "", a = "", fa = "", entryId = 0;
  beforeAll(async () => {
    mkdirSync(R, { recursive: true });
    hostGit(R, "init", "-q");
    writeFileSync(join(R, "a.txt"), "one\n");
    hostGit(R, "add", "-A");
    hostGit(R, "commit", "-q", "-m", "init");
    s = await startServer({ home, env: { HOME: testHome } });
    c = client(s.base);
    const pr = (await c.post("/api/projects", { path: R })).j;
    pid = pr.project?.id ?? pr.id;
    a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${a}/messages`, { text: "hello" })).status).toBe(202);
    const st = await idle(c, a, (x) => x.items?.some((i: any) => i.type === "assistant"));
    entryId = st.items.find((i: any) => i.type === "assistant").entryId;
    const r = await c.post(`/api/sessions/${a}/fork`, { entryId, worktree: true });
    expect(r.status).toBe(201);
    fa = String(r.j.id);
    await idle(c, fa, (x) => x.branch === `piayn/${fa}`);
    expect((await c.post(`/api/sessions/${fa}/plan`, { on: true })).status).toBe(200);
    expect((await c.post(`/api/sessions/${fa}/goal`, { command: "exit 0" })).status).toBe(200);
    expect((await c.post(`/api/sessions/${fa}/schedules`, { when: "in 30m check in", zone: "Asia/Seoul" })).status).toBe(201);
  }, 60_000);
  afterAll(async () => { await s?.stop(); });

  test("a root session: the summary, projectId, branch; the SSE state: the summary and branch", async () => {
    const st = normal(await rawState(s, a), pid);
    expect(Object.keys(st)).toEqual([...SUMMARY_KEYS, "projectId", "branch"]);
    expect(JSON.stringify(tail(st))).toBe('{"projectId":"<pid>","branch":"main"}');
    const ev = normal(await firstSse(s, a), pid);
    expect(Object.keys(ev)).toEqual([...SUMMARY_KEYS, "branch", "cursor"]); // (the hub's cursor last, Stage 4.5c)
    expect(JSON.stringify(tail(ev))).toBe('{"branch":"main","cursor":"<c>"}');
  }, 30_000);

  test("a worktree fork with plan mode, a goal and a schedule: every contributor, in the old order", async () => {
    const raw = await rawState(s, fa);
    const st = normal(raw, pid);
    expect(Object.keys(st)).toEqual([...SUMMARY_KEYS, "projectId", "worktree", "branch", "plan", "goal", "schedules", "forkedFrom"]);
    expect(JSON.stringify(tail(st))).toBe(JSON.stringify({
      projectId: "<pid>", worktree: { branch: `piayn/${fa}` }, branch: `piayn/${fa}`,
      plan: { on: true, at: "<t>" },
      goal: { command: "exit 0", tries: 0, max: 5, at: "<t>" },
      schedules: [{ id: "1", text: "check in", next: "<t>", zone: "Asia/Seoul", createdAt: "<t>", runs: 0 }],
      forkedFrom: { sessionId: a, entryId, title: "hello", gone: false },
    }));
    const ev = normal(await firstSse(s, fa), pid);
    expect(Object.keys(ev)).toEqual([...SUMMARY_KEYS, "branch", "plan", "goal", "schedules", "cursor"]);
    // the SSE state's contributor values are /state's, byte for byte (times included: the same stored values)
    const rawSt = JSON.parse(raw), rawEv = JSON.parse(await firstSse(s, fa));
    for (const k of ["branch", "plan", "goal", "schedules"]) expect([k, JSON.stringify(rawEv[k])]).toEqual([k, JSON.stringify(rawSt[k])]);
  }, 30_000);

  test("refreshState: an open stream follows each hub contributor's change (plan, goal, schedules) and keeps the order", async () => {
    const seen: any[] = [];
    const ac = new AbortController();
    void (async () => {
      try {
        const r = await fetch(`${s.base}/api/sessions/${fa}/events`, { signal: ac.signal });
        const reader = (r.body as ReadableStream<Uint8Array>).getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const p of parts) { if (/^event: /m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) seen.push(JSON.parse(m[1]!)); }
        }
      } catch {}
    })();
    const until = async (what: string, ok: (st: any) => boolean) => {
      for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(20)) if (seen.length && ok(seen[seen.length - 1])) return seen[seen.length - 1];
      throw new Error(`stream: ${what}: ${JSON.stringify(seen[seen.length - 1] ?? {}).slice(-300)}`);
    };
    try {
      await until("the first state", (x) => !!x.plan && !!x.goal && !!x.schedules && "branch" in x);
      expect((await c.post(`/api/sessions/${fa}/plan`, { on: false })).status).toBe(200);
      expect(Object.keys(await until("plan off", (x) => !("plan" in x)))).toEqual([...SUMMARY_KEYS, "branch", "goal", "schedules", "cursor"]);
      expect((await c.post(`/api/sessions/${fa}/goal`, { clear: true })).status).toBe(200);
      expect(Object.keys(await until("goal cleared", (x) => !("goal" in x)))).toEqual([...SUMMARY_KEYS, "branch", "schedules", "cursor"]);
      expect((await c.call(`/api/sessions/${fa}/schedules/1`, { method: "DELETE", headers: { origin: s.base, "content-type": "application/json" } })).status).toBe(200);
      expect(Object.keys(await until("schedule cancelled", (x) => !("schedules" in x)))).toEqual([...SUMMARY_KEYS, "branch", "cursor"]);
      expect((await c.post(`/api/sessions/${fa}/plan`, { on: true })).status).toBe(200);
      expect((await c.post(`/api/sessions/${fa}/goal`, { command: "exit 0" })).status).toBe(200);
      const back = await until("plan and goal back", (x) => !!x.plan && !!x.goal);
      expect(Object.keys(back)).toEqual([...SUMMARY_KEYS, "branch", "plan", "goal", "cursor"]);
      const st = (await c.get(`/api/sessions/${fa}/state`)).j;
      expect([JSON.stringify(back.plan), JSON.stringify(back.goal)]).toEqual([JSON.stringify(st.plan), JSON.stringify(st.goal)]);
    } finally { ac.abort(); }
  }, 30_000);
});
