// Only what is new for a tab that kept the session (Stage 4.5c, D210; src/state-cursor.ts): the cursor every SSE state
// names, parseHave's bounds, what a cursor covers (settledCount), stateDelta's checks over agent.ts summarize (the same
// items, the window moved on, a changed or newly masked item, another session, build, owner or head marker), and over
// HTTP: a reopen with a kept state's cursor gets fewer bytes and ends, merged by lib deviceCacheMerge, with exactly the
// full state; a fork's, an odd, or a pre-compaction cursor gets the full state; a restart with the same code keeps the
// cursor good; after a git branch switch the reopen's merged state is the full state (the new branch, its note). The
// browser side: tests/ui-device-cache.test.ts, tests/e2e.d/device-cache.ts.
// Run: bun test tests/state-cursor.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { cursorBind, cursorState, HAVE_COUNT_MAX, HAVE_MAX, parseHave, settledCount, stateCursor, stateDelta } from "../src/state-cursor.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { loadLib } from "./helpers/source.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const UI = loadLib();
const tmp = tmpHome("piayn-cursor-");
const HEX = "0123456789abcdef0123456789abcdef";

const user = (id: number, text: string) => ({ id, kind: "pi.user", model: [{ role: "user", content: text, timestamp: 1_760_000_000_000 + id }] });
const call = (id: number, cid: string, cmd: string) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "toolUse", content: [{ type: "text", text: `running ${cmd}` }, { type: "toolCall", id: cid, name: "bash", arguments: { command: cmd } }] }] });
const result = (id: number, cid: string, out: string) => ({ id, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: cid, content: [{ type: "text", text: out }], isError: false }] });
const answer = (id: number, text: string) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text }] }] });
/** A transcript of `turns` turns from entry id `from` on: a question, a call, its result (`out` characters), an answer. */
function turns(from: number, n: number, out = 200): any[] {
  const e: any[] = [];
  for (let t = 0; t < n; t++) {
    const id = from + t * 4;
    e.push(user(id, `question ${id}`), call(id + 1, `c${id}`, `job ${id}`), result(id + 2, `c${id}`, `${"output line ".repeat(Math.ceil(out / 12)).slice(0, out)} ${id}`), answer(id + 3, `answer ${id}`));
  }
  return e;
}
/** summarize as the hub calls it, with every item before the window. */
function sum(value: any): { s: any; all: any[] } {
  let all: any[] = [];
  const s: any = A.summarize(value, { unwindowed: (items) => { all = items; } });
  return { s, all };
}
const BIND = cursorBind("7", "b".repeat(16), "o".repeat(32), { entries: [] });
const merged = (base: any[], d: { from: number; to: number; rest: number }, shown: any[]) => [...base.slice(d.from, d.to), ...shown.slice(d.rest)];

describe("the cursor (src/state-cursor.ts)", () => {
  test("parseHave: 1.<entry id>.<count>.<32 hex>, at most HAVE_MAX characters and HAVE_COUNT_MAX items; nothing else", () => {
    expect(HAVE_COUNT_MAX).toBe(A.MAX_ITEMS);
    expect(parseHave(`1.12.40.${HEX}`)).toEqual({ first: 12, count: 40, key: HEX });
    expect(parseHave(`1.999999999999999.400.${HEX}`)).toEqual({ first: 999999999999999, count: 400, key: HEX });
    const bad = [null, undefined, "", "1", `2.12.40.${HEX}`, `1.0.40.${HEX}`, `1.012.40.${HEX}`, `1.12.0.${HEX}`, `1.12.401.${HEX}`, `1.12.40.${HEX.toUpperCase()}`,
      `1.12.40.${HEX}0`, `1.12.40.${HEX.slice(1)}`, ` 1.12.40.${HEX}`, `1.12.40.${HEX}\n`, `1.1234567890123456.40.${HEX}`, `1.-1.40.${HEX}`, `1.12.40.${HEX}.x`, "x".repeat(HAVE_MAX + 1)];
    for (const b of bad) expect([b, parseHave(b)]).toEqual([b, undefined]);
  });

  test("settledCount: stored entries' items up to the first live, queued, unstamped or in-flight one, whole entries only", () => {
    const it = (entryId: number | undefined, extra: object = {}) => ({ type: "x", ...(entryId === undefined ? {} : { entryId }), ...extra });
    expect(settledCount([it(1), it(2), it(2, { type: "tool", status: "done" })])).toBe(3);
    expect(settledCount([it(1), it(2), it(2, { type: "tool", status: "pending" })])).toBe(1); // (entry 2 goes whole)
    expect(settledCount([it(1), it(2), it(3, { status: "running" })])).toBe(2);
    expect(settledCount([it(1), it(undefined, { live: true }), it(2)])).toBe(1);
    expect(settledCount([it(1), it(2, { live: true })])).toBe(1);
    expect(settledCount([it(1), it(undefined, { queued: true })])).toBe(1);
    expect(settledCount([it(undefined), it(1)])).toBe(0);
    expect(settledCount([])).toBe(0);
    expect(settledCount(Array.from({ length: 500 }, (_, i) => it(i + 1)))).toBe(HAVE_COUNT_MAX);
    // through summarize: a call without its result keeps its answer's text out too
    const { s } = sum({ entries: [user(1, "q"), call(2, "c2", "ls")], docs: {} });
    expect(s.items.map((i: any) => [i.entryId, i.type])).toEqual([[1, "user"], [2, "assistant"], [2, "tool"]]);
    expect(settledCount(s.items)).toBe(1);
  });

  test("stateCursor: the same for the same items and bind; another session, build, owner or head marker is another", () => {
    const { s } = sum({ entries: turns(1, 3), docs: {} });
    const c = stateCursor(s.items, BIND)!;
    expect(c).toMatch(/^1\.1\.12\.[0-9a-f]{32}$/); // (3 turns: 4 items each; the results have none of their own)
    expect(parseHave(c)).toEqual({ first: 1, count: 12, key: c.slice(-32) });
    expect(stateCursor(JSON.parse(JSON.stringify(s.items)), BIND)).toBe(c); // (the JSON a tab keeps: the same bytes)
    const binds = [cursorBind("8", "b".repeat(16), "o".repeat(32), {}), cursorBind("7", "c".repeat(16), "o".repeat(32), {}), cursorBind("7", "b".repeat(16), "p".repeat(32), {}),
      cursorBind("7", "b".repeat(16), "o".repeat(32), { entries: [{ id: 30, head: 9 }] })];
    expect(new Set([c, ...binds.map((b) => stateCursor(s.items, b))]).size).toBe(5);
    expect(cursorBind("7", "b", "o", { entries: [{ id: 30, head: 9 }, { id: 9 }] })).toBe("7\0b\0o\x0030");
    expect(cursorBind("7", "b", "o", { entries: [{ id: 3 }] })).toBe("7\0b\0o\0-");
    expect(stateCursor([{ type: "user", live: true }], BIND)).toBeUndefined();
  });

  test("stateDelta: the kept items unchanged -> only the new ones; the window moved on -> the kept ones from there", () => {
    const v1 = { entries: turns(1, 10), docs: {} };
    const one = sum(v1);
    const have = parseHave(stateCursor(one.s.items, BIND))!;
    // nothing new: every kept item stays, nothing goes
    expect(stateDelta(have, one.all, one.s.items, BIND)).toEqual({ from: 0, to: 40, rest: 40 });
    // two more turns
    const two = sum({ entries: [...v1.entries, ...turns(41, 2)], docs: {} });
    const d = stateDelta(have, two.all, two.s.items, BIND)!;
    expect(d).toEqual({ from: 0, to: 40, rest: 40 });
    expect(merged(one.s.items, d, two.s.items)).toEqual(two.s.items);
    // a long session: the 400-item window moves on by the new turns; the kept items from where it starts now
    const long = { entries: turns(1, 140), docs: {} }; // (560 items: the window holds the newest 400)
    const l1 = sum(long);
    expect([l1.all.length, l1.s.items.length, l1.s.earlier]).toEqual([560, 400, true]);
    const lh = parseHave(stateCursor(l1.s.items, BIND))!;
    const l2 = sum({ entries: [...long.entries, ...turns(561, 3)], docs: {} });
    const ld = stateDelta(lh, l2.all, l2.s.items, BIND)!;
    expect(ld).toEqual({ from: 12, to: 400, rest: 388 }); // (the window starts 12 items later: the 3 turns' items)
    expect(merged(l1.s.items, ld, l2.s.items)).toEqual(l2.s.items);
  });

  test("stateDelta: the full state for a changed or newly masked item, another bind, a missing first item, a window moved back", () => {
    const entries = [user(1, "the deploy key is cursor-test-secret-7f3a9c2e51d08b46 for now"), ...turns(2, 6)];
    const one = sum({ entries, docs: {} });
    const have = parseHave(stateCursor(one.s.items, BIND))!;
    expect(stateDelta(have, one.all, one.s.items, BIND)).toBeDefined();
    // an answer's text changed (another entry view, a resumed / stopped note: anything the state shows differently)
    const changed = sum({ entries: entries.map((e) => (e.id === 5 ? answer(5, "answer 5, but other") : e)), docs: {} });
    expect(stateDelta(have, changed.all, changed.s.items, BIND)).toBeUndefined();
    // a secret the server learned since: the kept item showed it, the state now masks it (the same masking as always)
    registerSecret("cursor-test-secret-7f3a9c2e51d08b46", "state-cursor test");
    const masked = sum({ entries, docs: {} });
    expect(JSON.stringify(masked.s.items)).not.toContain("cursor-test-secret-7f3a9c2e51d08b46");
    expect(stateDelta(have, masked.all, masked.s.items, BIND)).toBeUndefined();
    const fresh = parseHave(stateCursor(masked.s.items, BIND))!;
    expect(stateDelta(fresh, masked.all, masked.s.items, BIND)).toBeDefined();
    // another session's / build's / owner's bind, a head marker (compaction, reset) since
    for (const b of [cursorBind("8", "b".repeat(16), "o".repeat(32), {}), cursorBind("7", "b".repeat(16), "o".repeat(32), { entries: [{ id: 99, head: 2 }] })]) {
      expect(stateDelta(fresh, masked.all, masked.s.items, b)).toBeUndefined();
    }
    // the first kept item is gone, more items than there are, a window that starts before the kept items
    expect(stateDelta({ ...fresh, first: 999 }, masked.all, masked.s.items, BIND)).toBeUndefined();
    expect(stateDelta({ ...fresh, count: masked.all.length + 1 }, masked.all, masked.s.items, BIND)).toBeUndefined();
    const before = [{ type: "note", entryId: 0.5 }, ...masked.all];
    expect(stateDelta(fresh, before, before, BIND)).toBeUndefined();
    // `shown` must be the end of `all` (summarize's window)
    expect(stateDelta(fresh, masked.all, JSON.parse(JSON.stringify(masked.s.items)), BIND)).toBeUndefined();
  });

  test("cursorState: the cursor last; with a kept cursor only the new items and delta; size of a long session's first state", () => {
    const long = turns(1, 140, 9000); // (tool outputs over the 8000-character card cut)
    const l1 = sum({ entries: long, docs: {} });
    const full1 = cursorState({ ...l1.s, branch: "main" }, BIND);
    expect(Object.keys(full1).slice(-2)).toEqual(["branch", "cursor"]);
    const json1 = JSON.stringify(full1);
    const l2 = sum({ entries: [...long, ...turns(561, 1, 9000)], docs: {} });
    const full2 = JSON.stringify(cursorState({ ...l2.s, branch: "main" }, BIND));
    const delta2 = cursorState({ ...l2.s, branch: "main" }, BIND, parseHave(full1.cursor), l2.all);
    expect(delta2.delta).toEqual({ from: 4, to: 400 });
    expect(delta2.items.length).toBe(4);
    expect(JSON.stringify(UI.deviceCacheMerge(JSON.parse(json1), JSON.parse(JSON.stringify(delta2))))).toBe(full2);
    // nothing new (a reopen of an idle session)
    const same = JSON.stringify(cursorState({ ...l1.s, branch: "main" }, BIND, parseHave(full1.cursor), l1.all));
    expect(JSON.parse(same).items).toEqual([]);
    console.log(`state cursor (summarize, 140 turns, 400 items): full ${json1.length} B; idle reopen ${same.length} B; one turn later: full ${full2.length} B, delta ${JSON.stringify(delta2).length} B`);
    expect(same.length * 50).toBeLessThan(json1.length);
  });
});

// ---- over HTTP (a stub server on a random port, temp home) ----
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SERVER_ENV = { HOME: testHome };
const hasGit = !!Bun.which("git");
const hostGit = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};

/** The raw `data:` of the first state on `id`'s stream (named events skipped), opened with `query`; then closed. */
async function firstState(s: Srv, id: string, query = ""): Promise<string> {
  const ac = new AbortController();
  const r = await fetch(`${s.base}/api/sessions/${id}/events${query}`, { signal: ac.signal });
  expect(r.status).toBe(200);
  const reader = (r.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (const until = Date.now() + 15_000; Date.now() < until;) {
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
const have = (raw: string) => `?have=${encodeURIComponent(JSON.parse(raw).cursor)}`;

describe("GET /api/sessions/<id>/events?have=", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, c: Client, a = "", pid = "";
  /** Until the session is idle with nothing queued (20 ms steps, 20 s cap). */
  const idle = async (id: string) => {
    for (const end = Date.now() + 20_000; Date.now() < end; await Bun.sleep(20)) {
      const st = (await c.get(`/api/sessions/${id}/state`)).j;
      if (!st.busy && !(st.items ?? []).some((x: any) => x.queued) && (st.items ?? []).length) return st;
    }
    throw new Error(`session ${id} did not settle`);
  };
  const send = async (id: string, text: string) => { expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202); return idle(id); };
  /** The first state with the full state's head (a busy helper pool can answer the branch late: branchPending). */
  const settled = async (id: string, query = "") => {
    for (const end = Date.now() + 10_000; ; await Bun.sleep(20)) {
      const raw = await firstState(s, id, query);
      if (!("branchPending" in JSON.parse(raw)) || Date.now() > end) return raw;
    }
  };
  beforeAll(async () => {
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    pid = (await c.post("/api/projects", { path: P })).j.id;
    a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    // a longer session: messages of some size (STUB_BIG: a short answer, at once), tool runs with an output over the
    // card's cut
    for (let i = 0; i < 24; i++) await send(a, `STUB_BIG:message ${i}: ${"some words of a longer message to make the session long. ".repeat(30)}`);
    for (let i = 0; i < 2; i++) await send(a, `STUB_BASH:seq -w 1 400 | sed "s/^/a line of output number ${i} /"`);
  }, 120_000);
  afterAll(async () => { await s?.stop(); });

  test("a reopen with the last state's cursor: fewer bytes, nothing kept again, merged it is the full state; after more turns only those", async () => {
    const full = await settled(a);
    const st = JSON.parse(full);
    expect(st.cursor).toMatch(/^1\.\d+\.\d+\.[0-9a-f]{32}$/);
    expect(st.delta).toBeUndefined();
    const back = await settled(a, have(full));
    const d = JSON.parse(back);
    expect(d.delta).toEqual({ from: 0, to: st.items.length });
    expect(d.items).toEqual([]);
    expect(d.cursor).toBe(st.cursor);
    expect(JSON.stringify(UI.deviceCacheMerge(st, d))).toBe(full);
    // two more turns: only their items come, and the merge is the full state of now
    await send(a, "one more");
    await send(a, "and another");
    const full2 = await settled(a);
    const d2 = JSON.parse(await settled(a, have(full)));
    expect(d2.delta).toEqual({ from: 0, to: st.items.length });
    expect(d2.items.map((i: any) => i.type)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(JSON.stringify(UI.deviceCacheMerge(st, d2))).toBe(full2);
    console.log(`state cursor (HTTP, ${st.items.length} items): first state ${full.length} B, with the cursor ${back.length} B; two turns later ${full2.length} B, with the old cursor ${JSON.stringify(d2).length} B`);
    expect(back.length * 20).toBeLessThan(full.length);
  }, 60_000);

  test("the full state for another session's cursor (a fork's items start the same), an odd one, one from before a compaction", async () => {
    const full = await settled(a);
    const st = JSON.parse(full);
    // a fork at an answer: its first items are the same as this session's, but the cursor is this session's
    const at = st.items.find((i: any) => i.forkable).entryId;
    const f = await c.post(`/api/sessions/${a}/fork`, { entryId: at });
    expect(f.status).toBe(201);
    const fid = String(f.j.id);
    const forkFull = JSON.parse(await settled(fid));
    expect(JSON.stringify(forkFull.items.slice(0, 2))).toBe(JSON.stringify(st.items.slice(0, 2)));
    const forkHave = JSON.parse(await settled(fid, have(full)));
    expect(forkHave.delta).toBeUndefined();
    expect(forkHave.items).toEqual(forkFull.items);
    // odd cursors: no delta, the same state as without one
    const cur = st.cursor as string;
    for (const q of ["?have=", "?have=x", `?have=${cur.replace(/^1/, "2")}`, `?have=${cur}0`, `?have=${cur.slice(0, -1)}g`, `?have=${"9".repeat(65)}`, `?have=${encodeURIComponent(cur + " ")}`]) {
      const o = JSON.parse(await settled(a, q));
      expect([q, o.delta, o.items.length]).toEqual([q, undefined, st.items.length]);
    }
    // a restart with the same code: the kept cursor still matches
    await s.stop();
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    const after = JSON.parse(await settled(a, have(full)));
    expect(after.delta).toEqual({ from: 0, to: st.items.length });
    // a compaction: a head marker first, the kept items are no longer the start of the view
    const k = await c.post(`/api/sessions/${a}/compact`, {});
    expect(["done", "started"]).toContain(k.j.outcome);
    let now: any = await idle(a);
    for (let i = 0; i < 200 && (now.compacting || !now.items.some((x: any) => x.code === "compaction")); i++) { await Bun.sleep(25); now = await idle(a); }
    const compacted = JSON.parse(await settled(a, have(full)));
    expect(compacted.delta).toBeUndefined();
    expect(compacted.items.some((x: any) => x.code === "compaction")).toBe(true);
    expect(compacted.earlier).toBe(true);
  }, 90_000);

  test.skipIf(!hasGit)("a git branch switch: only what is new (its note), and the merged state is the full state with the new branch", async () => {
    const G = join(tmp, "repo");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "one\n");
    hostGit(G, "init", "-q");
    hostGit(G, "add", "-A");
    hostGit(G, "commit", "-qm", "init");
    hostGit(G, "branch", "dev");
    const gp = (await c.post("/api/projects", { path: G })).j;
    const g = String((await c.post("/api/sessions", { projectId: gp.project?.id ?? gp.id })).j.id);
    for (const t of ["first", "second"]) await send(g, t);
    let full = await settled(g);
    for (let i = 0; i < 100 && JSON.parse(full).branch !== "main"; i++) { await Bun.sleep(20); full = await settled(g); }
    expect(JSON.parse(full).branch).toBe("main");
    const r = await c.post(`/api/sessions/${g}/branches`, { name: "dev" });
    expect(r.status).toBe(200);
    let now = await settled(g);
    for (let i = 0; i < 100 && JSON.parse(now).branch !== "dev"; i++) { await Bun.sleep(20); now = await settled(g); }
    const d = JSON.parse(await settled(g, have(full)));
    expect(d.delta).toEqual({ from: 0, to: JSON.parse(full).items.length });
    expect(d.branch).toBe("dev");
    expect(d.items.map((i: any) => i.code)).toEqual(["branch_switched"]);
    expect(JSON.stringify(UI.deviceCacheMerge(JSON.parse(full), d))).toBe(now);
  }, 60_000);
});
