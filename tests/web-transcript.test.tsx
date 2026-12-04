// The log as React (Stage 8.6d; design 8.5 §4.3 T1, §6 "stick" and "performance"): web/features/transcript — keyed rows
// (rows.tsx: only a row whose signature changed is drawn again; a vanilla item type is a DOM island, made once and filled
// on a change, its node a direct child of the container with data-key; a tool group may take a node into its body), the
// live and earlier rows (Transcript.tsx), one log per open session (key), the end it follows and the landing scroll
// (scroll.ts), the earlier pages (earlier.ts). Replaces app.js's render reconcile, syncEarlier, logEnd, landLog and Jump to
// latest source checks (tests/ui-log-visibility.test.ts, history.test.ts, hooks.test.ts). Chrome: tests/e2e.d/
// log-visibility.ts, page-scroll.ts, group-fold.ts, activity-fold.ts, render.ts, device-cache.ts.
// Run: bun test tests/web-transcript.test.tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const T = await import("../web/features/transcript/Transcript.tsx");
const { drawNow, transcriptStore } = await import("../web/features/transcript/store.ts");
const scroll = await import("../web/features/transcript/scroll.ts");
const E = await import("../web/features/transcript/earlier.ts");
const { stores, earlierInitial } = await import("../web/core/store.ts");

type N = HTMLElement & { __sig?: string };
/** A vanilla island: make / fill counted per key; a "grp" item takes the nodes keyed in item.take into its body. */
function islands() {
  const made: string[] = [], filled: string[] = [];
  return {
    made, filled,
    make(item: any, key: string, parent: Element) {
      made.push(key);
      const n = document.createElement(item.type === "grp" ? "div" : "details");
      n.className = item.type;
      n.textContent = item.text ?? "";
      if (item.type === "grp") for (const c of [...parent.children]) if ((item.take ?? []).includes((c as HTMLElement).dataset.key)) n.append(c);
      return n;
    },
    fill(n: HTMLElement, item: any) { filled.push(n.dataset.key!); n.textContent = item.text ?? ""; },
  };
}
const rowsOf = (list: [string, any][]) => list.map(([key, item]) => ({ key, item, sig: JSON.stringify(item) }));
const keysIn = (c: Element) => [...c.children].map((n) => (n as HTMLElement).dataset.key);

describe("keyed rows (rows.tsx)", () => {
  test("an island is made once, filled only when its signature changed; order with moves; a row that went is removed; the same nodes kept", () => {
    const col = document.createElement("div");
    document.body.append(col);
    const I = islands();
    const draw = (list: [string, any][]) => createElement(KeyedRows, { container: col, rows: rowsOf(list), island: I, views: () => undefined });
    const r = render(draw([["a", { type: "x", text: "A" }], ["b", { type: "x", text: "B" }]]), { container: document.createElement("div") });
    expect([keysIn(col), I.made, I.filled]).toEqual([["a", "b"], ["a", "b"], []]);
    const a = col.children[0], b = col.children[1];
    // a streaming tick: only b changed
    r.rerender(draw([["a", { type: "x", text: "A" }], ["b", { type: "x", text: "B2" }]]));
    expect([I.made, I.filled, col.children[0] === a, col.children[1] === b, b.textContent]).toEqual([["a", "b"], ["b"], true, true, "B2"]);
    // a new one in the middle, the order changed, one gone
    r.rerender(draw([["b", { type: "x", text: "B2" }], ["c", { type: "x", text: "C" }]]));
    expect([keysIn(col), I.made, I.filled, col.children[0] === b, a.isConnected]).toEqual([["b", "c"], ["a", "b", "c"], ["b"], true, false]);
    // gone (another session): its nodes go
    r.unmount();
    expect(col.children.length).toBe(0);
    col.remove();
  });

  test("a group made in the same draw takes a card already shown into its body: the same node (opened by hand stays), not removed", () => {
    const col = document.createElement("div");
    document.body.append(col);
    const I = islands();
    const draw = (list: [string, any][]) => createElement(KeyedRows, { container: col, rows: rowsOf(list), island: I, views: () => undefined });
    const r = render(draw([["u", { type: "x", text: "U" }], ["t1", { type: "x", text: "T1" }]]), { container: document.createElement("div") });
    const card = col.children[1] as HTMLDetailsElement;
    card.open = true;
    r.rerender(draw([["u", { type: "x", text: "U" }], ["g:t1", { type: "grp", take: ["t1"] }]]));
    const g = col.children[1] as HTMLElement;
    expect([keysIn(col), g.firstElementChild === card, card.open, card.isConnected]).toEqual([["u", "g:t1"], true, true, true]);
    r.unmount();
    col.remove();
  });

  test("a React row view and islands in one container, in the rows' order; the view drawn again only when its signature changed", () => {
    const col = document.createElement("div");
    document.body.append(col);
    const I = islands();
    let views = 0;
    function V({ item, rowKey, rowRef }: { item: any; rowKey: string; rowRef: (n: HTMLElement | null) => void }) {
      views++;
      return <p ref={rowRef} data-key={rowKey} className="v">{item.text}</p>;
    }
    const draw = (list: [string, any][]) => createElement(KeyedRows, { container: col, rows: rowsOf(list), island: I, views: (it: any) => (it?.type === "v" ? V : undefined) });
    const r = render(draw([["a", { type: "x" }], ["b", { type: "v", text: "B" }], ["c", { type: "x" }]]), { container: document.createElement("div") });
    expect([keysIn(col), views]).toEqual([["a", "b", "c"], 1]);
    r.rerender(draw([["c", { type: "x" }], ["a", { type: "x" }], ["b", { type: "v", text: "B" }], ["d", { type: "v", text: "D" }]]));
    expect([keysIn(col), views, col.querySelector("p.v")!.textContent]).toEqual([["c", "a", "b", "d"], 2, "B"]);
    r.unmount();
    expect(col.children.length).toBe(0);
    col.remove();
  });
});

describe("the log's rows (Transcript.tsx)", () => {
  const loc = "en";
  test("live rows: thinking says whether it shows open, the working row before the queued ones, tool calls in a row grouped", () => {
    const items = [
      { type: "user", text: "hi", entryId: 1 },
      { type: "thinking", text: "hm" },
      { type: "tool", id: "a", status: "done" },
      { type: "tool", id: "b", status: "running" },
      { type: "user", text: "later", queued: true, id: "q1" },
    ];
    const rows = T.liveRows({ items, busy: true, live: { startedAt: 5 } }, { compacting: false, liveActive: true, loc });
    expect(rows.map((r) => r.key)).toEqual(["s/0:user", "g:t:a", "working", "q:q1"]);
    expect(rows[2]!.item).toEqual({ type: "working", compacting: false, active: true, retry: null, startedAt: 5 });
    expect(rows[1]!.item.members[0]).toMatchObject({ type: "thinking", open: false });
    expect(rows.every((r) => r.sig.startsWith(loc) && r.sig.endsWith(JSON.stringify(r.item)))).toBe(true);
    // idle: no working row
    expect(T.liveRows({ items: items.slice(0, 1) }, { compacting: false, liveActive: false, loc }).map((r) => r.key)).toEqual(["s/0:user"]);
    expect(T.liveRows(null, { compacting: false, liveActive: false, loc })).toEqual([]);
  });

  test("earlier rows: the live entries left out, folded thinking, keyed h:", () => {
    const earlier = [{ type: "user", text: "old", entryId: 1 }, { type: "thinking", text: "x", entryId: 2 }, { type: "assistant", text: "a", entryId: 3 }];
    const h = T.histRows(earlier, [{ type: "assistant", text: "a", entryId: 3 }], loc);
    expect([h.count, h.rows.map((r) => r.key), h.rows[1]!.item.open]).toEqual([2, ["h:s/0:user", "h:s/1:thinking"], false]);
    expect(T.histRows([], [], loc)).toEqual({ rows: [], count: 0 });
  });

  test("one log per open session: the rows drawn before drawNow returns; another session starts empty; the same state drawn again refills nothing", () => {
    W.stores();
    const col = document.createElement("div"), hist = document.createElement("div"), log = document.createElement("section");
    col.id = "col"; hist.id = "hist"; log.id = "log";
    log.append(hist, col);
    document.body.append(log);
    const made: string[] = [], filled: string[] = [];
    (globalThis as any).PiaynBridge = { legacy: {
      makeItem: (item: any, key: string) => { made.push(key); const n = document.createElement("div"); n.className = `it-${item.type}`; return n; },
      fillItem: (n: HTMLElement) => { filled.push(n.dataset.key!); },
      itemTypeKnown: () => true,
    } };
    const S = stores().session;
    render(createElement(T.TranscriptHost, { col }), { container: document.createElement("div") });
    const state = { items: [{ type: "x", text: "a" }, { type: "y", text: "b" }] }; // (vanilla types: islands)
    act(() => { S.setState({ sid: "1" }); });
    let seen: (string | undefined)[] = [];
    act(() => { drawNow(() => S.setState({ drawn: state })); seen = keysIn(col); });
    expect(seen).toEqual(["s/0:x", "s/1:y"]);
    const first = col.firstElementChild;
    act(() => { drawNow(() => {}); });
    expect([made, filled, col.firstElementChild === first, transcriptStore.getState().rev > 0]).toEqual([["s/0:x", "s/1:y"], [], true, true]);
    act(() => { drawNow(() => S.setState({ drawn: { items: [state.items[0], { type: "y", text: "b2" }] } })); });
    expect(filled).toEqual(["s/1:y"]);
    // another session: the old nodes go, the new one draws its own
    act(() => { S.setState({ sid: "2", drawn: null }); });
    expect(col.children.length).toBe(0);
    act(() => { drawNow(() => S.setState({ drawn: state })); });
    expect([keysIn(col), col.firstElementChild === first]).toEqual([["s/0:x", "s/1:y"], false]);
    act(() => { S.setState({ sid: null, drawn: null }); });
    log.remove();
  });

  test("(Stage 8.6k, was app.js syncDayTimer) just after the next local midnight the log draws again while it shows a state; none without one", () => {
    W.stores();
    const col = document.createElement("div");
    (globalThis as any).PiaynBridge = { legacy: { makeItem: () => document.createElement("div"), fillItem: () => {}, itemTypeKnown: () => true } };
    const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
    const long = new Map<number, [() => void, number]>();
    let id = 1e6;
    (globalThis as any).setTimeout = (f: () => void, ms: number, ...a: unknown[]) => (ms > 60_000 ? (long.set(++id, [f, ms]), id) : realSet(f, ms, ...a));
    (globalThis as any).clearTimeout = (t: number) => (long.delete(t) ? undefined : realClear(t));
    try {
      const S = stores().session;
      const v = render(createElement(T.TranscriptHost, { col }), { container: document.createElement("div") });
      act(() => { S.setState({ sid: "1" }); });
      expect(long.size).toBe(0); // (no state shown yet)
      act(() => { drawNow(() => S.setState({ drawn: { items: [{ type: "x" }] } })); });
      const next = new Date();
      next.setHours(24, 0, 1, 0);
      const [[f, ms]] = [...long.values()] as [[() => void, number]];
      expect([long.size, Math.abs(ms - (next.getTime() - Date.now())) < 5_000]).toEqual([1, true]);
      const rev = transcriptStore.getState().rev;
      act(() => { f(); });
      expect(transcriptStore.getState().rev).toBe(rev + 1);
      act(() => { S.setState({ sid: null, drawn: null }); });
      expect(long.size).toBe(0);
      v.unmount();
    } finally {
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
    }
  });
});

describe("following the end (scroll.ts)", () => {
  /** #log with scroll sizes (happy-dom lays out nothing). */
  function logBox(height: number, client = 100) {
    for (const id of ["log", "col", "hist", "jump-latest", "text"]) document.getElementById(id)?.remove();
    const log = document.createElement("section"), col = document.createElement("div"), hist = document.createElement("div"), jump = document.createElement("button"), text = document.createElement("textarea");
    log.id = "log"; col.id = "col"; hist.id = "hist"; jump.id = "jump-latest"; text.id = "text";
    jump.hidden = true;
    log.append(hist, col);
    document.body.append(log, jump, text);
    let h = height, top = 0;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => h });
    Object.defineProperty(log, "clientHeight", { configurable: true, get: () => client });
    Object.defineProperty(log, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = Math.max(0, Math.min(v, h - client)); } });
    (log as any).scrollTo = (o: { top: number }) => { log.scrollTop = o.top; };
    return { log, grow: (by: number) => { h += by; }, jump };
  }

  test("a state follows the end while stick; a reader's scroll up stops it and shows Jump to latest; Jump to latest lands at the end and follows again", () => {
    W.stores();
    const b = logBox(1000);
    const RO = (globalThis as any).ResizeObserver;
    let watch: (() => void) | null = null;
    (globalThis as any).ResizeObserver = class { constructor(f: () => void) { watch = f; } observe() {} disconnect() {} };
    try { scroll.installScroll(); } finally { (globalThis as any).ResizeObserver = RO; }
    document.documentElement.dataset.view = "chat";
    act(() => { stores().session.setState({ sid: "1", stick: true }); });
    scroll.followEnd();
    expect(b.log.scrollTop).toBe(900);
    // streaming: 50 grows, each with the state's scroll
    for (let i = 0; i < 50; i++) { b.grow(20); scroll.followEnd(); }
    expect(b.log.scrollTop).toBe(1900);
    // the reader scrolls up
    b.log.scrollTop = 500;
    b.log.dispatchEvent(new Event("scroll"));
    expect([stores().session.getState().stick, b.jump.hidden]).toEqual([false, false]);
    b.grow(100); scroll.followEnd();
    expect(b.log.scrollTop).toBe(500); // stays
    // an item grows later (an image): followed only while stick, never within 500 ms of a hand
    watch!();
    expect(b.log.scrollTop).toBe(500);
    b.jump.click();
    expect([stores().session.getState().stick, b.jump.hidden, b.log.scrollTop, b.log.classList.contains("log-drawn")]).toEqual([true, true, 2000, true]);
    b.log.classList.remove("log-drawn");
    b.grow(50);
    scroll.logTouched.set(performance.now());
    watch!();
    expect(b.log.scrollTop).toBe(2000); // a hand just now: not moved
    scroll.logTouched.set(-Infinity);
    watch!();
    expect(b.log.scrollTop).toBe(2050);
    b.log.dispatchEvent(new Event("pointerdown"));
    expect(performance.now() - scroll.logTouched.get()).toBeLessThan(1000);
    act(() => { stores().session.setState({ sid: null }); });
    b.log.remove(); b.jump.remove();
  });

  test("landLog: #log.log-drawn while the scroll lands, off two frames later (the newest landing's)", async () => {
    const b = logBox(500);
    let at = -1;
    scroll.landLog((l) => { at = l.classList.contains("log-drawn") ? 1 : 0; });
    scroll.landLog(() => {});
    expect([at, b.log.classList.contains("log-drawn")]).toEqual([1, true]);
    await new Promise((r) => setTimeout(r, 120));
    expect(b.log.classList.contains("log-drawn")).toBe(false);
    b.log.remove();
  });
});

describe("the earlier pages (earlier.ts)", () => {
  test("Load earlier: the page before the oldest item shown, the reading position from the bottom kept; an answer for an older open is dropped", async () => {
    W.stores();
    const log = document.createElement("section");
    log.id = "log";
    document.getElementById("log")?.remove();
    document.body.append(log);
    let h = 1000, top = 300;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => h });
    Object.defineProperty(log, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = v; } });
    const S = stores().session;
    S.setState({ sid: "1", gen: 3, state: { items: [{ type: "user", entryId: 40 }] }, earlier: earlierInitial("1") });
    const grow = S.subscribe((s) => { if (s.earlier.items.length) h = 1600; }); // (the page drawn above: taller)
    W.fakeApi({ "/api/sessions/1/history?before=40": { items: [{ type: "user", entryId: 20 }], hasMore: true } });
    await E.loadEarlier();
    expect([S.getState().earlier.items.length, S.getState().earlier.anchor, S.getState().earlier.hasMore, S.getState().earlier.loading, top]).toEqual([1, 40, true, false, 900]);
    // another open (gen) while the page was on its way: dropped
    W.fakeApi({ "/api/sessions/1/history?before=20": () => { S.setState({ gen: 4 }); return { items: [{ type: "user", entryId: 5 }], hasMore: false }; } });
    await E.loadEarlier();
    expect([S.getState().earlier.items.length, S.getState().earlier.loading]).toEqual([1, false]);
    grow();
    S.setState({ sid: null, earlier: earlierInitial(null) });
    log.remove();
  });
});
