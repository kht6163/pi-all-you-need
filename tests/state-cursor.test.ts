// Only what is new for a tab that kept the session (Stage 4.5c, D210; src/state-cursor.ts): the cursor every SSE state
// names, parseHave's bounds, what a cursor covers (settledCount), stateDelta's checks over agent.ts summarize (the same
// items, the window moved on, a changed or newly masked item, another session, build, owner or head marker), and over
// HTTP: a reopen with a kept state's cursor gets fewer bytes and ends, merged by lib deviceCacheMerge, with exactly the
// full state; a fork's, an odd, or a pre-compaction cursor gets the full state; a restart with the same code keeps the
// cursor good; after a git branch switch the reopen's merged state is the full state (the new branch, its note). The
// browser side: tests/ui-device-cache.test.ts, tests/e2e.d/device-cache.ts.
// Stage 4.6a (D212), every push (`?delta=1`): streamDeltas, withRev / revState, sameJson (never true for another JSON:
// a table and a seeded fuzz), itemsDelta, and pushMessage as the hub pushes it, merged as a tab merges it (lib
// deviceCachePush) into exactly the state with its rev, over sequences: a streaming answer, a tool call then its result,
// a queued message, an interrupted call, a newly masked item, a git branch switch, a compaction, a reset, the window
// moving on, a base of its own per stream; the sizes and costs of a 400-item session's pushes. Over HTTP: a plain
// stream gets what it got before (no rev, no delta), a ?delta=1 stream's every push merged is the plain stream's state
// with its rev (a streaming answer, a tool run, a queued message, a compaction; one more stream attached during the
// answer), and a git branch switch.
// Stage 5.7t5 (D311), a growing item (`?delta=2`): streamGrows, itemGrowth's table, GROW_KEYS = lib's list, pushes as
// growths merged byte for byte (a streaming answer, thinking, a running call's output; masking that changes what was
// sent, a 1 MiB cut, an output past its card's cut: the item whole), a seeded fuzz with secret-like pieces; over HTTP
// plain, ?delta=1 and ?delta=2 streams side by side (a long answer, STUB_SECRET): merged the same states, no growth for
// delta=1, the secret never sent.
// Run: bun test tests/state-cursor.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { cursorBind, cursorMemo, cursorState, GROW_KEYS, HAVE_COUNT_MAX, HAVE_MAX, itemGrowth, itemsDelta, parseHave, pushMessage, revState, revToken, sameJson, settledCount, stateCursor, stateDelta, streamDeltas, streamGrows, streamWindow, withRev, type PushBase } from "../src/state-cursor.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, sseEvents, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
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

  // (Stage 5.3g) the hub's memo: each push made the state's cursor by hashing its whole settled start again
  test("stateCursor with a memo: the same settled items as JSON get their key back unhashed; a change, another bind, more items hash again", () => {
    const v = { entries: turns(1, 3), docs: {} };
    const s1 = sum(v).s, s2 = sum(v).s; // (another summarize: new objects, the same JSON)
    expect(s2.items[0]).not.toBe(s1.items[0]);
    const memo = cursorMemo();
    const c = stateCursor(s1.items, BIND)!;
    expect([stateCursor(s1.items, BIND, memo), memo.made]).toEqual([c, 1]);
    expect([stateCursor(s2.items, BIND, memo), memo.made]).toEqual([c, 1]);
    const other = cursorBind("8", "b".repeat(16), "o".repeat(32), {});
    expect([stateCursor(s2.items, other, memo), memo.made]).toEqual([stateCursor(s2.items, other), 2]);
    const changed = JSON.parse(JSON.stringify(s2.items));
    changed[0].text += " again";
    expect([stateCursor(changed, other, memo), memo.made]).toEqual([stateCursor(changed, other), 3]);
    const s3 = sum({ entries: turns(1, 4), docs: {} }).s;
    expect([stateCursor(s3.items, other, memo), memo.made]).toEqual([stateCursor(s3.items, other), 4]);
    const out: any = { ...s3 };
    cursorState(out, other, undefined, undefined, memo);
    expect([out.cursor, memo.made]).toEqual([stateCursor(s3.items, other), 4]);
    expect(stateCursor([{ type: "user", live: true }], BIND, memo)).toBeUndefined();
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
    maskingOn();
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

// ---- every push (Stage 4.6a) ----
const B16 = "b".repeat(16), O32 = "o".repeat(32), T0 = 1_760_000_100_000;
/** A streaming answer of `n` words, `tools` running, `queued` waiting (pi.live, pi.inbox), as the view's docs hold them. */
const docs = (o: { words?: number; text?: string; thinking?: string; tools?: any[]; queued?: string[] } = {}) => ({
  ...(o.words !== undefined || o.text !== undefined || o.tools ? { "pi.live": { run: { taskId: 9 }, ...(o.words !== undefined || o.text !== undefined ? { generation: { message: { role: "assistant", content: [...(o.thinking !== undefined ? [{ type: "thinking", thinking: o.thinking }] : []), { type: "text", text: o.text ?? Array.from({ length: o.words! }, (_, i) => `w${i}`).join(" ") }], timestamp: T0 } } } : {}), ...(o.tools ? { tools: o.tools } : {}) } } : {}),
  ...(o.queued ? { "pi.inbox": { items: o.queued.map((content, i) => ({ id: 70 + i, mode: "followUp", content })) } } : {}),
});
/**
 * The hub's pushes to one ?delta=1 stream (src/server.ts push: the state made as always, sent only when it changed, cut
 * against the stream's base) and the tab's merges (lib deviceCachePush, from the stream's first state on): every merged
 * state must be the state with its rev, byte for byte. step: the push's `delta` (undefined: the whole state went).
 * `grow` (Stage 5.7t5): a ?delta=2 stream's (a growing item as what it grew by).
 */
function pushes(grow = false) {
  let latest = "", n = 0, base: PushBase | undefined, tab: any = null;
  const log: { delta?: any; items: number; bytes: number; full: number }[] = [];
  const step = (value: any, extra: object = {}, now = T0) => {
    const out: any = { ...A.summarize(value, { now: () => now }), ...extra };
    cursorState(out, cursorBind("7", B16, O32, value));
    const json = JSON.stringify(out);
    if (json === latest) return "same";
    latest = json;
    const rev = `t.${++n}`;
    const msg = pushMessage(out, json, rev, base, grow);
    base = { rev, items: out.items };
    const got = JSON.parse(msg);
    if (!grow) expect(got.delta?.grow).toBeUndefined(); // (a delta=1 stream never gets one)
    tab = UI.deviceCachePush(tab, got);
    expect(JSON.stringify(tab)).toBe(withRev(json, rev));
    log.push({ delta: got.delta, items: got.items.length, bytes: msg.length, full: json.length });
    return got.delta;
  };
  return { step, log, state: () => tab };
}
const interrupted = (id: number, cid: string) => ({ id, kind: "pi.tool-result", data: { diagnostics: [{ code: "interrupted" }] }, model: [{ role: "toolResult", toolCallId: cid, content: [{ type: "text", text: "Tool execution was interrupted" }], isError: true }] });

describe("every push (src/state-cursor.ts, Stage 4.6a)", () => {
  test("streamDeltas: only delta=1 (or 2: below); withRev / revState: the state's JSON with rev last (before a have delta's delta); revToken", () => {
    expect([null, undefined, "", "0", "true", "1 ", "01", "yes"].map(streamDeltas)).toEqual(Array(8).fill(false));
    expect(streamDeltas("1")).toBe(true);
    for (const st of [{}, { a: 1 }, { items: [{ x: "}" }], cursor: "c" }]) expect(withRev(JSON.stringify(st), "ab.3")).toBe(JSON.stringify({ ...st, rev: "ab.3" }));
    expect(Object.keys(revState({ items: [], cursor: "c" }, "r"))).toEqual(["items", "cursor", "rev"]);
    expect(Object.keys(revState({ items: [], cursor: "c", delta: { from: 0, to: 1 } }, "r"))).toEqual(["items", "cursor", "rev", "delta"]);
    expect(revToken()).toMatch(/^[0-9a-f]{8}$/);
    expect(revToken()).not.toBe(revToken());
  });

  test("sameJson: true only when JSON.stringify gives the same text (key order counts); a seeded fuzz", () => {
    const yes: [any, any][] = [[{ a: 1, b: [1, "x", null, true, { c: [] }] }, { a: 1, b: [1, "x", null, true, { c: [] }] }], [0, -0], ["", ""], [[], []], [new Uint8Array([1, 2]), new Uint8Array([1, 2])]];
    const no: [any, any][] = [[{ a: 1, b: 2 }, { b: 2, a: 1 }], [[1, 2], [1, 2, 3]], [[1], { 0: 1 }], ["1", 1], [null, {}], [{ a: { b: "x" } }, { a: { b: "y" } }], [true, 1],
      [new Uint8Array([1]), new Uint8Array([2])], [new Date(1), new Date(2)], [new Date(1), {}], [{ a: 1 }, { a: 1, b: 2 }]];
    for (const [a, b] of yes) expect([a, b, sameJson(a, b)]).toEqual([a, b, true]);
    for (const [a, b] of no) expect([a, b, sameJson(a, b)]).toEqual([a, b, false]);
    // false where the text is the same is allowed (a bigger message), never true where it differs
    expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameJson(NaN, NaN)).toBe(false);
    let seed = 7; // (mulberry32)
    const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n; };
    const gen = (d: number): any => {
      const k = rnd(d > 2 ? 4 : 7);
      if (k === 0) return rnd(3) - 1;
      if (k === 1) return ["a", "b", "", "}"][rnd(4)];
      if (k === 2) return [true, false, null][rnd(3)];
      if (k === 3) return rnd(5) * 0.5;
      if (k === 4) return Array.from({ length: rnd(4) }, () => gen(d + 1));
      return Object.fromEntries(Array.from({ length: rnd(4) }, () => [["x", "y", "z", "__proto__"][rnd(4)], gen(d + 1)]));
    };
    const mutate = (v: any): any => {
      if (Array.isArray(v) && v.length && rnd(2)) { const c = [...v]; const i = rnd(c.length); c[i] = mutate(c[i]); return c; }
      if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length && rnd(2)) {
        const ks = Object.keys(v), k = ks[rnd(ks.length)]!;
        return rnd(3) ? Object.fromEntries(Object.entries(v).map(([x, y]) => [x, x === k ? mutate(y) : y])) : Object.fromEntries(Object.entries(v).reverse());
      }
      return gen(1);
    };
    let same = 0, diff = 0;
    for (let i = 0; i < 3000; i++) {
      const a = gen(0), b = rnd(2) ? mutate(a) : JSON.parse(JSON.stringify(a));
      const want = JSON.stringify(a) === JSON.stringify(b);
      expect([JSON.stringify(a), JSON.stringify(b), sameJson(a, b)]).toEqual([JSON.stringify(a), JSON.stringify(b), want]);
      if (want) same++; else diff++;
    }
    expect(Math.min(same, diff)).toBeGreaterThan(300);
    // a session's items: each the same as its own copy (a tab's), none as another
    const { s } = sum({ entries: turns(1, 10), docs: {} });
    const copy = JSON.parse(JSON.stringify(s.items));
    s.items.forEach((it: any, i: number) => expect([i, sameJson(it, copy[i]), sameJson(it, copy[(i + 1) % copy.length])]).toEqual([i, true, false]));
  });

  test("itemsDelta: where the new items continue the old ones (the window moved on: from), else nothing", () => {
    const it = (n: number) => ({ type: "x", n });
    expect(itemsDelta([it(1), it(2), it(3)], [it(1), it(2), it(3), it(4)])).toEqual({ from: 0, to: 3 });
    expect(itemsDelta([it(1), it(2), it(3)], [it(1), it(2), it(3)])).toEqual({ from: 0, to: 3 });
    expect(itemsDelta([it(1), it(2), it(3)], [it(3), it(4)])).toEqual({ from: 2, to: 3 });
    expect(itemsDelta([it(1), it(2), it(3)], [it(1), it(9), it(3)])).toEqual({ from: 0, to: 1 }); // (a changed item ends the run)
    expect(itemsDelta([it(1), it(2), it(3)], [it(2)])).toEqual({ from: 1, to: 2 });
    for (const [p, n] of [[[it(1), it(2)], [it(7)]], [[it(1)], []], [[], [it(1)]]] as any[][][]) expect(itemsDelta(p, n)).toBeUndefined();
  });

  test("pushMessage: the whole state with rev without a base or anything in common, else what changed with delta {base, from, to}", () => {
    const out: any = { busy: true, items: [{ type: "user", text: "a", entryId: 1 }, { type: "assistant", text: "b", live: true }], cursor: "c" };
    const json = JSON.stringify(out);
    expect(pushMessage(out, json, "r.2")).toBe(withRev(json, "r.2"));
    expect(pushMessage(out, json, "r.2", { rev: "r.1", items: [{ type: "note" }] })).toBe(withRev(json, "r.2"));
    const m = pushMessage(out, json, "r.2", { rev: "r.1", items: [{ type: "user", text: "a", entryId: 1 }, { type: "assistant", text: "", live: true }] });
    expect(JSON.parse(m)).toEqual({ busy: true, items: [out.items[1]], cursor: "c", rev: "r.2", delta: { base: "r.1", from: 0, to: 1 } });
    expect(Object.keys(JSON.parse(m))).toEqual(["busy", "items", "cursor", "rev", "delta"]);
    // (Stage 12.1c) the whole state's JSON given lazily: made only when the whole state goes
    let made = 0;
    const lazy = () => { made++; return json; };
    expect(pushMessage(out, lazy, "r.2", { rev: "r.1", items: [out.items[0]] })).toBe(m);
    expect(made).toBe(0);
    expect(pushMessage(out, lazy, "r.2", { rev: "r.1", items: [{ type: "note" }] })).toBe(withRev(json, "r.2"));
    expect(made).toBe(1);
  });

  test("a sequence: a streaming answer, a tool call then its result, a queued message, an interrupted call, a newly masked item, a git branch switch, a compaction, a reset", () => {
    maskingOn();
    const { step, log, state } = pushes();
    const secret = "push-test-secret-41c9e07d2b6fa853";
    let entries: any[] = [...turns(1, 3), user(13, `the token is ${secret}`), ...turns(14, 2)];
    const branch = (b: string) => ({ branch: b });
    expect(step({ entries, docs: {} }, branch("main"))).toBeUndefined(); // (the first: whole)
    const n0 = log[0]!.items;
    // a streaming answer: each tick only the answer (and the clock)
    entries = [...entries, user(22, "stream an answer")];
    for (let k = 1; k <= 6; k++) expect(step({ entries, docs: docs({ words: k * 40 }) }, branch("main"), T0 + k * 80)).toMatchObject({ from: 0, to: k === 1 ? n0 : n0 + 1 });
    expect(step({ entries, docs: docs({ words: 240 }) }, branch("main"), T0 + 6 * 80)).toBe("same"); // (nothing changed: no push)
    entries = [...entries, answer(23, "the answer")];
    expect(step({ entries, docs: {} }, branch("main"))).toMatchObject({ from: 0, to: n0 + 1 });
    // a tool call, its output while it runs, its result
    entries = [...entries, user(24, "run it"), call(25, "c25", "make")];
    expect(step({ entries, docs: docs({ tools: [{ callId: "c25", status: "running", output: "building" }] }) }, branch("main"))).toMatchObject({ from: 0, to: n0 + 2 });
    expect(step({ entries, docs: docs({ tools: [{ callId: "c25", status: "running", output: "building\nlinking" }] }) }, branch("main"))).toMatchObject({ from: 0, to: n0 + 4 });
    entries = [...entries, result(26, "c25", "built")];
    expect(step({ entries, docs: docs({ words: 0 }) }, branch("main"))).toMatchObject({ from: 0, to: n0 + 4 });
    // a message queued while it works, then taken in
    expect(step({ entries, docs: docs({ words: 0, queued: ["and then this"] }) }, branch("main"))).toMatchObject({ from: 0, to: n0 + 5 });
    entries = [...entries, user(27, "and then this"), answer(28, "done")];
    expect(step({ entries, docs: {} }, branch("main"))).toMatchObject({ from: 0, to: n0 + 5 });
    // an old call interrupted (a restart): its card changes in place, what follows it comes again
    entries = [...entries, call(29, "c29", "sleep 100"), user(30, "still there?"), answer(31, "yes")];
    expect(step({ entries, docs: {} }, branch("main"))).toMatchObject({ from: 0, to: n0 + 7 });
    entries = [...entries, interrupted(32, "c29")];
    expect(step({ entries, docs: {} }, branch("main"))).toMatchObject({ from: 0, to: n0 + 8 });
    expect(log.at(-1)!.items).toBe(3); // (the call's card, the message and the answer after it)
    // a secret the server learned since: the item showing it is masked now, it and what follows come again
    expect(JSON.stringify(state())).toContain(secret);
    registerSecret(secret, "state-cursor push test");
    expect(step({ entries, docs: {} }, branch("main"))).toMatchObject({ from: 0, to: 12 });
    expect(JSON.stringify(state())).not.toContain(secret);
    // a git branch switch: its note and the new branch
    entries = [...entries, { id: 33, kind: "piayn.branch", data: { from: "main", to: "dev" } }];
    expect(step({ entries, docs: {} }, branch("dev"))).toMatchObject({ from: 0 });
    expect(log.at(-1)!.items).toBe(1);
    // a compaction: a head marker first, nothing in common with what the tab has (the whole state), then deltas again
    entries = [{ id: 40, kind: "pi.compaction", head: 27, model: [{ role: "user", content: [{ type: "text", text: "the summary" }] }] }, ...entries.filter((e) => e.id >= 27)];
    expect(step({ entries, docs: {} }, branch("dev"))).toBeUndefined();
    entries = [...entries, user(41, "after")];
    expect(step({ entries, docs: docs({ words: 3 }) }, branch("dev"))).toMatchObject({ from: 0 });
    // a reset: a fresh context (the whole state), then deltas again
    entries = [{ id: 50, kind: "pi.reset", head: 41, model: [{ role: "user", content: [{ type: "text", text: "carry on with the build" }] }] }];
    expect(step({ entries, docs: {} }, branch("dev"))).toBeUndefined();
    entries = [...entries, user(51, "go")];
    expect(step({ entries, docs: {} }, branch("dev"))).toMatchObject({ from: 0, to: 1 });
    expect(log.filter((l) => !l.delta).length).toBe(3);
  });

  test("the window moving on: past 400 items every new entry moves its start, the delta drops those items first (from)", () => {
    const { step, log } = pushes();
    let entries = turns(1, 110); // (440 items: the window holds the newest 400)
    step({ entries, docs: {} });
    expect([log[0]!.items, log[0]!.delta]).toEqual([400, undefined]);
    for (let t = 0; t < 3; t++) {
      // a question and the live answer in: the window drops the oldest turn's question, and its call's text and card
      // (one entry: whole), the kept items run to the end of the tab's
      entries = [...entries, user(441 + t * 4, `turn ${t}`)];
      expect(step({ entries, docs: docs({ words: 20 }) }, {}, T0 + t)).toMatchObject({ from: 3, to: 400 });
      // the call, its result and the stored answer in: that turn's answer out; the kept items up to the live answer
      entries = [...entries, call(442 + t * 4, `k${t}`, "ls"), result(443 + t * 4, `k${t}`, "a b"), answer(444 + t * 4, "ok")];
      expect(step({ entries, docs: {} }, {}, T0 + t)).toMatchObject({ from: 1, to: 398 });
    }
    expect(log.slice(1).every((l) => l.delta && l.delta.from > 0 && l.items < 6)).toBe(true);
    expect(Math.max(...log.slice(1).map((l) => l.bytes)) * 40).toBeLessThan(log[0]!.full);
  });

  test("a base per stream: a tab that just attached (its own first state) and one that has the last push get their own cuts of one state", () => {
    const v1 = { entries: [...turns(1, 4), user(17, "q")], docs: docs({ words: 10 }) };
    const v2 = { entries: v1.entries, docs: docs({ words: 30 }) }, v3 = { entries: v1.entries, docs: docs({ words: 50 }) };
    const state = (v: any, now: number) => { const out: any = { ...A.summarize(v, { now: () => now }) }; cursorState(out, BIND); return out; };
    const [s1, s2, s3] = [state(v1, 1), state(v2, 2), state(v3, 3)];
    const old = { rev: "x.1", items: s1.items }, fresh = { rev: "x.2", items: s2.items };
    const j3 = JSON.stringify(s3);
    for (const [b, kept] of [[old, s1], [fresh, s2]] as const) {
      const msg = JSON.parse(pushMessage(s3, j3, "x.3", b));
      expect(msg.delta).toEqual({ base: b.rev, from: 0, to: 17 });
      expect(JSON.stringify(UI.deviceCachePush({ ...kept, rev: b.rev }, msg))).toBe(withRev(j3, "x.3"));
      expect(UI.deviceCachePush({ ...kept, rev: b === old ? "x.2" : "x.1" }, msg)).toBe(null); // (not its base)
    }
  });

  test("sizes and costs: a streaming answer in a 400-item session (140 turns, 9000-character outputs)", () => {
    const entries = [...turns(1, 140, 9000), user(561, "a last question")];
    const bind = cursorBind("7", B16, O32, { entries });
    let base: PushBase | undefined, latest = "";
    const full: number[] = [], delta: number[] = [], made: number[] = [], cut: number[] = [];
    for (let k = 1; k <= 40; k++) {
      const t0 = performance.now();
      const out: any = { ...A.summarize({ entries, docs: docs({ words: k * 8 }) }, { now: () => T0 + k * 80 }), branch: "main" };
      cursorState(out, bind);
      const json = JSON.stringify(out);
      const t1 = performance.now();
      expect(json).not.toBe(latest);
      latest = json;
      const msg = pushMessage(out, json, `r.${k}`, base);
      const t2 = performance.now();
      base = { rev: `r.${k}`, items: out.items };
      if (k > 1) { full.push(json.length); delta.push(msg.length); made.push(t1 - t0); cut.push(t2 - t1); }
    }
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;
    console.log(`every push (summarize, ${JSON.parse(latest).items.length} items, a streaming answer): whole state ${med(full)} B per push, as a delta ${med(delta)} B (max ${Math.max(...delta)}); making the state ${med(made).toFixed(2)} ms, the cut ${med(cut).toFixed(3)} ms per push`);
    expect(Math.max(...delta) * 100).toBeLessThan(med(full));
  });
});

// ---- a growing item (Stage 5.7t5, D311): `?delta=2` ----
describe("a growing item (src/state-cursor.ts, Stage 5.7t5, D311)", () => {
  test("streamGrows: only delta=2 (which streamDeltas takes too); GROW_KEYS is lib's list", () => {
    expect([null, undefined, "", "1", "02", "2 ", "true", "22"].map(streamGrows)).toEqual(Array(8).fill(false));
    expect([streamGrows("2"), streamDeltas("2"), streamDeltas("1")]).toEqual([true, true, true]);
    expect([...GROW_KEYS]).toEqual(["text", "output"]);
    expect(UI.DEVICE_CACHE_GROW_KEYS).toEqual([...GROW_KEYS]);
  });

  test("itemGrowth: one text or output longer at its end, every other field the same JSON in the same key order; else none", () => {
    const a = { type: "assistant", text: "ab", live: true, at: 1 };
    expect(itemGrowth(a, { ...a, text: "abcd" })).toEqual({ key: "text", at: 2, text: "cd" });
    const t = { type: "tool", id: "c", status: "running", output: "x", entryId: 2 };
    expect(itemGrowth(t, { ...t, output: "x\ny" })).toEqual({ key: "output", at: 1, text: "\ny" });
    expect(itemGrowth({ type: "thinking", text: "\ud83d", live: true }, { type: "thinking", text: "\ud83d\ude00", live: true })).toEqual({ key: "text", at: 1, text: "\ude00" }); // (a pair across two pushes)
    const none: [string, any, any][] = [
      ["nothing grew", a, { ...a }], ["another field too", a, { ...a, text: "abcd", at: 2 }], ["shorter", a, { ...a, text: "a" }],
      ["its start changed (masking)", a, { ...a, text: "xbcd" }], ["key order", a, { text: "abcd", type: "assistant", live: true, at: 1 }],
      ["not a growing field", { ...a, name: "n" }, { ...a, name: "nn" }], ["a key more", a, { ...a, text: "abcd", extra: 1 }], ["a key less", a, { type: "assistant", text: "abcd", live: true }],
      ["output and status", t, { ...t, output: "x\ny", status: "done" }], ["not strings", { type: "x", text: 1 }, { type: "x", text: 12 }],
      ["two fields", { text: "a", output: "b" }, { text: "ab", output: "bc" }], ["arrays", ["a"], ["ab"]], ["no prev", null, a], ["no next", a, null],
    ];
    for (const [why, p, n] of none) expect([why, itemGrowth(p, n)]).toEqual([why, undefined]);
  });

  test("delta=2 pushes: a streaming answer, thinking and a running call's output go as their growth; masking that changes what was sent (Bearer then its token, a key, a newly known secret), a cut at 1 MiB, an output past its card's cut: the item whole; merged byte for byte", () => {
    maskingOn();
    const { step, log } = pushes(true);
    const entries = [...turns(1, 3), user(13, "stream an answer"), call(14, "c14", "make")];
    const v = (o: Parameters<typeof docs>[0]) => ({ entries, docs: docs(o) });
    const grew = () => log.at(-1)!.delta?.grow;
    const run = (output: string) => [{ callId: "c14", status: "running", output }];
    expect(step(v({ text: "Hello", tools: run("building") }))).toBeUndefined(); // (the first: whole)
    const n0 = log[0]!.items;
    step(v({ text: "Hello wor", tools: run("building") }));
    expect([grew(), log.at(-1)!.delta.to, log.at(-1)!.items]).toEqual([{ key: "text", at: 5, text: " wor" }, n0 - 1, 0]);
    step(v({ text: "Hello world.", tools: run("building\nlinking") }), {}, T0 + 1); // (two items grew: the first goes as its growth)
    expect(grew()).toEqual({ key: "output", at: 8, text: "\nlinking" });
    expect(log.at(-1)!.items).toBe(1);
    step(v({ text: "Hello world.", tools: run("building\nlinking\ndone") }), {}, T0 + 2);
    expect(grew()).toEqual({ key: "output", at: 16, text: "\ndone" });
    // thinking: a new item (the item delta), then its growth, then the answer's after it
    step(v({ thinking: "Let", text: "Hello world.", tools: run("building\nlinking\ndone") }), {}, T0 + 3);
    expect(grew()).toBeUndefined();
    step(v({ thinking: "Let me see", text: "Hello world.", tools: run("building\nlinking\ndone") }), {}, T0 + 4);
    expect(grew()).toEqual({ key: "text", at: 3, text: " me see" });
    const t = (text: string, now: number) => step(v({ thinking: "Let me see", text, tools: run("building\nlinking\ndone") }), {}, now);
    // "Bearer" at the end of a line, then its credential: masking makes the sent "\n" a space: the item goes whole
    t("Hello world. Authorization: Bearer\n", T0 + 5);
    expect(grew()).toEqual({ key: "text", at: 12, text: " Authorization: Bearer\n" });
    t("Hello world. Authorization: Bearer\nabcdefabcdefabcdef0123456789", T0 + 6);
    expect([grew(), log.at(-1)!.items]).toEqual([undefined, 1]);
    expect(JSON.stringify(log)).not.toContain("abcdefabcdef");
    // a key growing into its pattern: what was sent of it becomes [REDACTED]
    const head = "Hello world. Authorization: Bearer\nabcdefabcdefabcdef0123456789 and sk-";
    t(head, T0 + 7);
    const keyed = `${head}proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z`;
    t(keyed, T0 + 8);
    expect(grew()).toBeUndefined();
    // a secret the server learned since (registered meanwhile): the item goes whole, masked
    const known = "grow-test-secret-90c2e7a1b4f6d835";
    t(`${keyed}. And ${known}`, T0 + 9);
    expect(grew()).toEqual({ key: "text", at: expect.any(Number), text: `. And ${known}` });
    registerSecret(known, "state-cursor grow test");
    t(`${keyed}. And ${known} more`, T0 + 10);
    expect(grew()).toBeUndefined();
    expect(JSON.stringify(log.at(-1))).not.toContain(known);
    // past DISPLAY_MAX_CHARS (1 MiB): the cut's note counts what is left out, so the sent text changes; the item whole
    const big = "word ".repeat(210_000);
    t(big, T0 + 11);
    t(`${big}more words`, T0 + 12);
    expect(grew()).toBeUndefined();
    // a running call's output past its card's cut (its end kept): the item whole
    const longOut = "output line\n".repeat(700);
    step(v({ thinking: "Let me see", text: "ok", tools: run(longOut) }), {}, T0 + 13);
    step(v({ thinking: "Let me see", text: "ok", tools: run(`${longOut}one more line\n`) }), {}, T0 + 14);
    expect(grew()).toBeUndefined();
    expect(log.filter((l) => l.delta?.grow).length).toBeGreaterThanOrEqual(6);
  });

  test("a seeded fuzz: texts growing by random pieces (secret-like ones among them), merged byte for byte at every push; delta=1 never gets a growth", () => {
    let seed = 11; // (mulberry32)
    const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n; };
    const PIECES = ["word ", "\n", "Bearer", " ", "Authorization: ", "sk-", "ghp_", "AKIA", "abcdefABCDEF0123456789", "token=", "?key=", "😀", "\ud83d", "\ude00", "[REDACTED]", "x".repeat(40), "="];
    let grows = 0, wholes = 0;
    for (let run = 0; run < 40; run++) {
      for (const grow of [true, false]) {
        seed = 1000 + run; // (both streams see the same states)
        const { step, log } = pushes(grow);
        const entries = [...turns(1, 2), user(9, `run ${run}`), call(10, "c10", "job")];
        let text = "", thinking = "", output = "";
        for (let k = 0; k < 30; k++) {
          const which = rnd(3), piece = Array.from({ length: 1 + rnd(3) }, () => PIECES[rnd(PIECES.length)]).join("");
          if (which === 0) text += piece; else if (which === 1) thinking += piece; else output += piece;
          step({ entries, docs: docs({ text, ...(thinking ? { thinking } : {}), tools: [{ callId: "c10", status: "running", output }] }) }, {}, T0 + k);
        }
        if (grow) { grows += log.filter((l) => l.delta?.grow).length; wholes += log.filter((l) => l.delta && !l.delta.grow).length; }
      }
    }
    expect(grows).toBeGreaterThan(200);
    expect(wholes).toBeGreaterThan(20); // (masking changed what was sent: the item delta)
  });
});

// ---- over HTTP (a stub server on a random port, temp home) ----
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
/** (Stage 5.7t5) STUB_SECRET streams this in pieces: masked whole once it is all there */
const SECRET = "grow-http-secret-5d1c7e9a3b28f604";
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET };
const hasGit = !!Bun.which("git");
const hostGit = hostGitFor(testHome);

/** The raw `data:` of the first state on `id`'s stream (named events skipped), opened with `query`; then closed. */
async function firstState(s: Srv, id: string, query = ""): Promise<string> {
  const sse = await sseEvents(`${s.base}/api/sessions/${id}/events${query}`);
  expect(sse.status).toBe(200);
  try { return await sse.until("the first state", (e) => e.find((x) => x.event === undefined)?.data, 15_000); } finally { sse.close(); }
}
const have = (raw: string) => `?have=${encodeURIComponent(JSON.parse(raw).cursor)}`;
/** `id`'s stream opened with `query`: the raw `data:` of its states as they come (named events skipped); close() ends it. */
async function openStream(s: Srv, id: string, query = "") {
  const msgs: string[] = [];
  const sse = await sseEvents(`${s.base}/api/sessions/${id}/events${query}`, { each: (e) => { if (e.event === undefined) msgs.push(e.data); } });
  return { msgs, close: async () => sse.close() };
}
/** Until `ok()` (20 ms steps, 20 s cap). */
const until = (what: string, ok: () => unknown) => poll(what, ok, { ms: 20_000 });
/**
 * A ?delta=1 stream's states merged one after another as a tab merges them (lib deviceCachePush), each without its rev
 * (the last key): what a plain stream got of the same pushes.
 */
function mergedAll(msgs: string[]): string[] {
  let last: any = null;
  return msgs.map((m) => {
    last = UI.deviceCachePush(last, JSON.parse(m));
    expect(last).not.toBeNull();
    expect(Object.keys(last).at(-1)).toBe("rev");
    const { rev, ...rest } = last;
    expect(typeof rev).toBe("string");
    return JSON.stringify(rest);
  });
}

describe("GET /api/sessions/<id>/events?have=", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, c: Client, a = "", pid = "";
  /** Until the session is idle with nothing queued (20 ms steps, 20 s cap). */
  const idle = (id: string) => pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && (st.items ?? []).length && st, { ms: 20_000, what: `session ${id} settled` });
  const send = async (id: string, text: string) => { expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202); return idle(id); };
  /** The first state with the full state's head (a busy helper pool can answer the branch late: branchPending). */
  const settled = async (id: string, query = "") => {
    let raw = "";
    return poll("the head", async () => !("branchPending" in JSON.parse(raw = await firstState(s, id, query))) && raw, { ms: 10_000 });
  };
  beforeAll(async () => {
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    pid = (await c.post("/api/projects", { path: P })).j.id;
    a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    // a longer session: messages of some size (STUB_BIG: a short answer, at once), tool runs with an output over the
    // card's cut (11.4b: 12 messages twice as long, the same bytes, in half the turns)
    for (let i = 0; i < 12; i++) await send(a, `STUB_BIG:message ${i}: ${"some words of a longer message to make the session long. ".repeat(60)}`);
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

  test("(Stage 8.6b, D425) ?win=N: the newest N items (an entry boundary), earlier, their own cursor; a reopen with it only what is new; a push is that window's; GET /history has the rest", async () => {
    expect([streamWindow("60"), streamWindow("400"), streamWindow("401"), streamWindow("0"), streamWindow("06"), streamWindow("x"), streamWindow(null)]).toEqual([60, 400, undefined, undefined, undefined, undefined, undefined]);
    const full = JSON.parse(await settled(a));
    const raw = await settled(a, "?win=10");
    const w = JSON.parse(raw);
    expect(full.items.length).toBeGreaterThan(20);
    expect(w.items.length).toBeLessThanOrEqual(10);
    expect(w.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(w.items)).toBe(JSON.stringify(full.items.slice(-w.items.length)));
    const first = w.items[0].entryId;
    expect(full.items[full.items.length - w.items.length - 1].entryId).not.toBe(first); // (whole entries only)
    expect(w.earlier).toBe(true);
    expect(w.cursor).toMatch(new RegExp(`^1\\.${first}\\.`));
    console.log(`first window (HTTP, ${full.items.length} items): the whole state ${JSON.stringify(full).length} B, ?win=10 ${raw.length} B`);
    // a reopen with the window's cursor: only what is new, merged it is the window's state
    const back = JSON.parse(await settled(a, `${have(raw)}&win=10`));
    expect(back.delta).toEqual({ from: 0, to: w.items.length });
    expect(JSON.stringify(UI.deviceCacheMerge(w, back))).toBe(raw);
    // the rest: GET /history before the window's first entry ends where the window starts
    const h = (await c.get(`/api/sessions/${a}/history?before=${first}`)).j;
    expect(h.items.at(-1).entryId).toBe(full.items[full.items.length - w.items.length - 1].entryId);
    // a push to a ?win=10&delta=2 stream next to a plain one: merged, the window of the plain one's state
    const plain = await openStream(s, a), win = await openStream(s, a, "?win=10&delta=2");
    await until("the first states", () => plain.msgs.length && win.msgs.length);
    await send(a, "a turn with a window open");
    await until("the turn's states", () => plain.msgs.some((m) => m.includes("a turn with a window open") && !JSON.parse(m).busy) && mergedAll(win.msgs).some((m) => m.includes("a turn with a window open") && !JSON.parse(m).busy));
    const lastPlain = JSON.parse(plain.msgs.at(-1)!), lastWin = JSON.parse(mergedAll(win.msgs).at(-1)!);
    await plain.close(); await win.close();
    expect(lastWin.items.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(lastWin.items)).toBe(JSON.stringify(lastPlain.items.slice(-lastWin.items.length)));
    expect(lastWin.earlier).toBe(true);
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
    hostGit(G, ["init", "-q"]);
    hostGit(G, ["add", "-A"]);
    hostGit(G, ["commit", "-qm", "init"]);
    hostGit(G, ["branch", "dev"]);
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
    // (Stage 4.6a) a ?delta=1 stream open during a switch back: its note and the branch only, merged the plain stream's state
    const [plain, deltas] = await Promise.all([openStream(s, g), openStream(s, g, "?delta=1")]);
    await until("both first states", () => plain.msgs.length && deltas.msgs.length);
    expect((await c.post(`/api/sessions/${g}/branches`, { name: "main" })).status).toBe(200);
    await until("the switch back", () => {
      const o = JSON.parse(plain.msgs.at(-1)!), n = o.items.at(-1);
      return o.branch === "main" && n?.code === "branch_switched" && n.params?.to === "main" && deltas.msgs.length === plain.msgs.length;
    });
    await Promise.all([plain.close(), deltas.close()]);
    expect(mergedAll(deltas.msgs).slice(1)).toEqual(plain.msgs.slice(1));
    const pushed = deltas.msgs.slice(1).map((m) => JSON.parse(m));
    expect(pushed.map((o) => o.delta?.from)).toEqual(pushed.map(() => 0));
    expect(pushed.flatMap((o) => o.items.map((i: any) => i.code))).toEqual(["branch_switched"]);
  }, 60_000);

  test("?delta=1: every push merged is the plain stream's state with its rev (a streaming answer, a queued message, a tool run, a compaction; one more stream attached during the answer); a plain stream as before", async () => {
    const b = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    for (let i = 0; i < 10; i++) await send(b, `STUB_BIG:message ${i}: ${"words of a message long enough for a compaction to summarize. ".repeat(150)}`);
    await send(b, "STUB_BASH:seq 1 30");
    // only exactly "1" asks for it
    for (const q of ["?delta=true", "?delta=0", "?delta=11", "?delta"]) expect([q, "rev" in JSON.parse(await firstState(s, b, q))]).toEqual([q, false]);
    expect("rev" in JSON.parse(await firstState(s, b, "?delta=1"))).toBe(true);
    const [plain, deltas] = await Promise.all([openStream(s, b), openStream(s, b, "?delta=1")]);
    await until("both first states", () => plain.msgs.length && deltas.msgs.length);
    await Bun.sleep(150);
    expect([plain.msgs.length, deltas.msgs.length]).toEqual([1, 1]);
    // a streaming answer (one more stream opens during it), a message queued meanwhile and its tool run (Stage 9.3e: that
    // answer is held by a gate until both are done — a paced one could end first and the message would not queue —
    // then a paced answer of its own for the pushes of its growth)
    const held = gate(tmp, "delta1-answer");
    expect((await c.post(`/api/sessions/${b}/messages`, { text: held.hold })).status).toBe(202);
    await until("the answer streaming", () => plain.msgs.length >= 2 && JSON.parse(plain.msgs.at(-1)!).items.some((i: any) => i.type === "assistant" && i.live));
    const late = await openStream(s, b, "?delta=1");
    await until("the late stream's first state", () => late.msgs.length);
    expect((await c.post(`/api/sessions/${b}/messages`, { text: "STUB_BASH:seq 1 40", whenBusy: "followUp" })).status).toBe(202);
    const queuedIn = (a: string[]) => a.some((m) => JSON.parse(m).items.some((i: any) => i.queued));
    await until("the queued message pushed", () => queuedIn(plain.msgs) && queuedIn(deltas.msgs));
    held.open();
    await idle(b);
    await send(b, "STUB_LONG:400@400");
    // a compaction (nothing in common: the whole state), then deltas again
    const k = await c.post(`/api/sessions/${b}/compact`, {});
    expect(["done", "started"]).toContain(k.j.outcome);
    let now: any = await idle(b);
    for (let i = 0; i < 200 && (now.compacting || !now.items.some((x: any) => x.code === "compaction")); i++) { await Bun.sleep(25); now = await idle(b); }
    await send(b, "after the compaction");
    await until("the last push everywhere", () => deltas.msgs.length === plain.msgs.length && JSON.parse(plain.msgs.at(-1)!).items.some((i: any) => i.text === "stub reply: after the compaction"));
    await Bun.sleep(200);
    await Promise.all([plain.close(), deltas.close(), late.close()]);
    // the plain stream: as before 4.6a
    for (const m of plain.msgs) expect(Object.keys(JSON.parse(m)).filter((x) => x === "rev" || x === "delta")).toEqual([]);
    // the ?delta=1 stream: the same states, byte for byte; deltas but for the compaction
    expect(mergedAll(deltas.msgs)).toEqual(plain.msgs);
    const kinds = deltas.msgs.map((m) => { const o = JSON.parse(m); return o.delta ? "delta" : o.items.some((i: any) => i.code === "compaction") ? "compaction" : "whole"; });
    expect(kinds[0]).toBe("whole");
    expect(kinds.slice(1).filter((x) => x === "whole")).toEqual([]);
    expect(kinds).toContain("compaction");
    expect(deltas.msgs.some((m) => JSON.parse(m).items.some((i: any) => i.queued))).toBe(true);
    expect(deltas.msgs.some((m) => JSON.parse(m).items.some((i: any) => i.type === "tool" && i.status === "done" && i.output.includes("40")))).toBe(true);
    // the late stream: its first push cut against its own first state, then the same pushes as the others
    expect(JSON.parse(late.msgs[1]!).delta.base).toBe(JSON.parse(late.msgs[0]!).rev);
    expect(mergedAll(late.msgs).slice(1)).toEqual(plain.msgs.slice(plain.msgs.length - (late.msgs.length - 1)));
    const bytes = (a: string[]) => a.slice(1).reduce((n, m) => n + m.length, 0);
    console.log(`every push (HTTP, ${JSON.parse(plain.msgs.at(-1)!).items.length} items): ${plain.msgs.length - 1} pushes, plain ${bytes(plain.msgs)} B, ?delta=1 ${bytes(deltas.msgs)} B`);
    expect(bytes(deltas.msgs) * 5).toBeLessThan(bytes(plain.msgs));
  }, 90_000);

  test("?delta=2 (Stage 5.7t5, D311): a streaming answer goes as its growth; merged, every push is the plain stream's state; a ?delta=1 stream beside it never gets a growth; a secret streamed in is masked whole", async () => {
    await maskingOn(s);
    const g = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    for (let i = 0; i < 6; i++) await send(g, `STUB_BIG:message ${i}: ${"some words of a message in a session with some length. ".repeat(40)}`);
    const [plain, d1, d2] = await Promise.all([openStream(s, g), openStream(s, g, "?delta=1"), openStream(s, g, "?delta=2")]);
    await until("three first states", () => plain.msgs.length && d1.msgs.length && d2.msgs.length);
    expect("rev" in JSON.parse(d2.msgs[0]!)).toBe(true);
    // (Stage 10.7d) a long answer streamed fast: the pushes come at the hub's pace (about 80 ms), so how many there are
    // follows the time the answer takes and the bytes per push its length — 4000 words in about 1.8 s give some 25
    // growths and delta=1 about 5 times delta=2's bytes (1500 words over 3.75 s gave about 50 and 5 times)
    expect((await c.post(`/api/sessions/${g}/messages`, { text: "STUB_LONG:4000@2500" })).status).toBe(202);
    await idle(g);
    expect((await c.post(`/api/sessions/${g}/messages`, { text: "STUB_SECRET" })).status).toBe(202);
    await idle(g);
    await until("the last push everywhere", () => d1.msgs.length === plain.msgs.length && d2.msgs.length === plain.msgs.length && JSON.parse(plain.msgs.at(-1)!).items.some((i: any) => typeof i.text === "string" && i.text.includes("end pad") && !i.live));
    await Bun.sleep(200);
    await Promise.all([plain.close(), d1.close(), d2.close()]);
    expect(mergedAll(d2.msgs)).toEqual(plain.msgs);
    expect(mergedAll(d1.msgs)).toEqual(plain.msgs);
    const grown = (a: string[]) => a.filter((m) => JSON.parse(m).delta?.grow).length;
    expect(grown(d1.msgs)).toBe(0);
    expect(grown(d2.msgs)).toBeGreaterThan(10);
    expect(plain.msgs.join("")).not.toContain(SECRET);
    expect(d2.msgs.join("")).not.toContain(SECRET);
    const bytes = (a: string[]) => a.slice(1).reduce((n, m) => n + m.length, 0);
    console.log(`a growing item (HTTP, a 4000-word answer and STUB_SECRET, ${plain.msgs.length - 1} pushes, ${grown(d2.msgs)} growths): plain ${bytes(plain.msgs)} B, ?delta=1 ${bytes(d1.msgs)} B, ?delta=2 ${bytes(d2.msgs)} B`);
    // (a 4000-word answer: delta=1 sends it whole at every push, about 5.4 times delta=2's bytes here, which are mostly
    // the state's other fields; the gap grows with the answer's length and the pushes: a 38 KB one about 24 times)
    expect(bytes(d2.msgs) * 4).toBeLessThan(bytes(d1.msgs));
  }, 90_000);
});
