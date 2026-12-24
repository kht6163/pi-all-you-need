// The log as React (Stage 8.6d; design 8.5 §4.3 T1, §6 "stick" and "performance"): web/features/transcript — keyed rows
// (rows.tsx: only a row whose signature changed is drawn again; each row is a React view whose root is the node, a direct
// child of the container with data-key — Stage 8.8a: no DOM islands of vanilla item types; a type nobody registered is a
// note line), the
// live and earlier rows (Transcript.tsx), one log per open session (key), the end it follows and the landing scroll
// (scroll.ts), the earlier pages (earlier.ts). Replaces app.js's render reconcile, syncEarlier, logEnd, landLog and Jump to
// latest source checks (tests/ui-log-visibility.test.ts, history.test.ts, hooks.test.ts). Chrome: tests/e2e.d/
// log-visibility.ts, page-scroll.ts, group-fold.ts, activity-fold.ts, render.ts, device-cache.ts.
// Run: bun test tests/web-transcript.test.tsx
import { describe, expect, setSystemTime, test } from "bun:test";
import { createElement } from "react";
import { webEnv } from "./helpers/web.ts";
import { cssSelectors, cssValues } from "./helpers/css-rules.ts";
import { htmlSource } from "./helpers/source.ts";

const W = await webEnv();
const { act, render, waitFor } = W;
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const T = await import("../web/features/transcript/Transcript.tsx");
const { drawNow, transcriptStore } = await import("../web/features/transcript/store.ts");
const scroll = await import("../web/features/transcript/scroll.ts");
const E = await import("../web/features/transcript/earlier.ts");
const { setPage } = await import("../web/core/page-ref.ts");
const { stores, earlierInitial } = await import("../web/core/store.ts");
const { registerTranscriptView } = await import("../web/features/transcript/views.ts");

/** A row view that counts its draws per key (rendered: its key, each time it draws). */
function probe() {
  const drawn: string[] = [];
  function V({ item, rowKey, rowRef }: { item: any; rowKey: string; rowRef: (n: HTMLElement | null) => void }) {
    drawn.push(rowKey);
    return <p ref={rowRef} data-key={rowKey} className={`it-${item.type}`}>{item.text ?? ""}</p>;
  }
  return { drawn, V };
}
// (the log's own registry: two probe types, as a feature registers its view)
const TX = probe();
registerTranscriptView("tx-probe", TX.V);
registerTranscriptView("ty-probe", TX.V);
const rowsOf = (list: [string, any][]) => list.map(([key, item]) => ({ key, item, sig: JSON.stringify(item) }));
const keysIn = (c: Element) => [...c.children].map((n) => (n as HTMLElement).dataset.key);

describe("keyed rows (rows.tsx)", () => {
  test("a row is drawn once, again only when its signature changed; order with moves; a row that went is removed; the same nodes kept", () => {
    const col = document.createElement("div");
    document.body.append(col);
    const P = probe();
    const draw = (list: [string, any][]) => createElement(KeyedRows, { container: col, rows: rowsOf(list), views: () => P.V });
    const r = render(draw([["a", { type: "x", text: "A" }], ["b", { type: "x", text: "B" }]]), { container: document.createElement("div") });
    expect([keysIn(col), P.drawn]).toEqual([["a", "b"], ["a", "b"]]);
    const a = col.children[0], b = col.children[1];
    // a streaming tick: only b changed
    r.rerender(draw([["a", { type: "x", text: "A" }], ["b", { type: "x", text: "B2" }]]));
    expect([P.drawn, col.children[0] === a, col.children[1] === b, b.textContent]).toEqual([["a", "b", "b"], true, true, "B2"]);
    // a new one in the middle, the order changed, one gone
    r.rerender(draw([["c", { type: "x", text: "C" }], ["b", { type: "x", text: "B2" }]]));
    expect([keysIn(col), P.drawn, col.children[1] === b, a.isConnected]).toEqual([["c", "b"], ["a", "b", "b", "c"], true, false]);
    r.rerender(draw([["b", { type: "x", text: "B2" }], ["d", { type: "x", text: "D" }], ["c", { type: "x", text: "C" }]]));
    expect([keysIn(col), P.drawn, col.children[0] === b]).toEqual([["b", "d", "c"], ["a", "b", "b", "c", "d"], true]);
    // gone (another session): its nodes go
    r.unmount();
    expect(col.children.length).toBe(0);
    col.remove();
  });

  test("a row with no view draws nothing; the others keep the rows' order", () => {
    const col = document.createElement("div");
    document.body.append(col);
    const P = probe();
    const draw = (list: [string, any][]) => createElement(KeyedRows, { container: col, rows: rowsOf(list), views: (it: any) => (it?.type === "v" ? P.V : undefined) });
    const r = render(draw([["a", { type: "x" }], ["b", { type: "v", text: "B" }], ["c", { type: "v", text: "C" }]]), { container: document.createElement("div") });
    expect([keysIn(col), P.drawn]).toEqual([["b", "c"], ["b", "c"]]);
    r.rerender(draw([["c", { type: "v", text: "C" }], ["a", { type: "x" }], ["b", { type: "v", text: "B" }]]));
    expect([keysIn(col), P.drawn]).toEqual([["c", "b"], ["b", "c"]]);
    r.unmount();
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
      { type: "user", text: "a summary", queued: true, id: "w1", mode: "write" },
    ];
    const rows = T.liveRows({ items, busy: true, live: { startedAt: 5 } }, { compacting: false, liveActive: true, loc });
    expect(rows.map((r) => r.key)).toEqual(["s/0:user", "g:t:a", "working", "q:w1"]);
    expect(rows[2]!.item).toEqual({ type: "working", compacting: false, active: true, retry: null, startedAt: 5 });
    expect(rows[1]!.item.members[0]).toMatchObject({ type: "thinking", open: false });
    expect(rows.every((r) => r.sig.startsWith(loc))).toBe(true);
    // (RV6 #1) the next state with the same item objects: each item's JSON is not made again (only the new working
    // row's), and every row signs the same; a member that changed changes its group's signature only
    const real = JSON.stringify;
    let made = 0;
    JSON.stringify = ((...a: Parameters<typeof real>) => { made++; return real(...a); }) as typeof real;
    let again: typeof rows;
    try { again = T.liveRows({ items: [...items], busy: true, live: { startedAt: 5 } }, { compacting: false, liveActive: true, loc }); } finally { JSON.stringify = real; }
    expect([made, again.map((r) => r.sig)]).toEqual([1, rows.map((r) => r.sig)]);
    const moved = T.liveRows({ items: items.map((it) => (it.id === "b" ? { ...it, status: "done" } : it)), busy: true, live: { startedAt: 5 } }, { compacting: false, liveActive: true, loc });
    expect(moved.map((r, i) => r.sig === rows[i]!.sig)).toEqual([true, false, true, true]);
    // a thinking item's open copy is the same object while it shows open; folded when the answer starts, a new signature
    const live = { type: "thinking", text: "hm", live: true };
    const think = (more: any[]) => T.liveRows({ items: [items[0], live, ...more], busy: true }, { compacting: false, liveActive: true, loc })[1]!;
    const a = think([]), b = think([]), c = think([{ type: "assistant", text: "so" }]);
    expect([a.item.open, a.item === b.item, c.item.open, a.sig === c.sig]).toEqual([true, true, false, false]);
    // idle: no working row
    expect(T.liveRows({ items: items.slice(0, 1) }, { compacting: false, liveActive: false, loc }).map((r) => r.key)).toEqual(["s/0:user"]);
    expect(T.liveRows(null, { compacting: false, liveActive: false, loc })).toEqual([]);
  });

  test("(Stage 9.9q) a queued item is not drawn in the log: its chip in the composer is the one place it shows; a queued write (no chip) stays, after the working row", () => {
    const items = [
      { type: "user", text: "hi", entryId: 1 },
      { type: "assistant", text: "a", entryId: 2 },
      { type: "user", text: "later", queued: true, id: "q1", mode: "followUp" },
      { type: "user", text: "now", queued: true, id: "q2", mode: "steer" },
      { type: "user", text: "a summary", queued: true, id: "w1", mode: "write" },
    ];
    expect(T.liveRows({ items, busy: true }, { compacting: false, liveActive: true, loc }).map((r) => r.key)).toEqual(["s/0:user", "s/1:assistant", "working", "q:w1"]);
    expect(T.liveRows({ items: items.slice(0, 4) }, { compacting: false, liveActive: false, loc }).map((r) => r.key)).toEqual(["s/0:user", "s/1:assistant"]);
  });

  test("earlier rows: the live entries left out, folded thinking, keyed h:", () => {
    const earlier = [{ type: "user", text: "old", entryId: 1 }, { type: "thinking", text: "x", entryId: 2 }, { type: "assistant", text: "a", entryId: 3 }];
    const h = T.histRows(earlier, [{ type: "assistant", text: "a", entryId: 3 }], loc);
    expect([h.count, h.rows.map((r) => r.key), h.rows[1]!.item.open]).toEqual([2, ["h:s/0:user", "h:s/1:thinking"], false]);
    expect(T.histRows([], [], loc)).toEqual({ rows: [], count: 0 });
    // (Stage 13.2h) items between them and the live ones are missing: a line at their end, not counted
    const gap = T.histRows(earlier, [], loc, true);
    expect([gap.count, gap.rows.at(-1)!.key, gap.rows.at(-1)!.item]).toEqual([3, "h:gap", { type: "note", text: "Some messages here could not be shown yet." }]);
  });

  test("one log per open session: the rows drawn before drawNow returns; another session starts empty; the same state drawn again refills nothing", () => {
    W.stores();
    const col = document.createElement("div"), hist = document.createElement("div"), log = document.createElement("section");
    col.id = "col"; hist.id = "hist"; log.id = "log";
    log.append(hist, col);
    document.body.append(log);
    TX.drawn.length = 0;
    const S = stores().session;
    render(createElement(T.TranscriptHost, { col }), { container: document.createElement("div") });
    const state = { items: [{ type: "tx-probe", text: "a" }, { type: "ty-probe", text: "b" }, { type: "mystery", text: "plain" }] }; // (the last: nobody's type)
    act(() => { S.setState({ sid: "1" }); });
    let seen: (string | undefined)[] = [];
    act(() => { drawNow(() => S.setState({ drawn: state })); seen = keysIn(col); });
    expect(seen).toEqual(["s/0:tx-probe", "s/1:ty-probe", "s/2:mystery"]);
    // a type nobody registered: one quiet line with its text, as a note
    const odd = col.children[2] as HTMLElement;
    expect([odd.className, odd.textContent, TX.drawn]).toEqual(["note", "plain", ["s/0:tx-probe", "s/1:ty-probe"]]);
    const first = col.firstElementChild;
    act(() => { drawNow(() => {}); });
    expect([TX.drawn.length, col.firstElementChild === first, transcriptStore.getState().rev > 0]).toEqual([2, true, true]);
    act(() => { drawNow(() => S.setState({ drawn: { items: [state.items[0], { type: "ty-probe", text: "b2" }, state.items[2]] } })); });
    expect([TX.drawn, col.children[1]!.textContent, col.firstElementChild === first]).toEqual([["s/0:tx-probe", "s/1:ty-probe", "s/1:ty-probe"], "b2", true]);
    // another session: the old nodes go, the new one draws its own
    act(() => { S.setState({ sid: "2", drawn: null }); });
    expect(col.children.length).toBe(0);
    act(() => { drawNow(() => S.setState({ drawn: state })); });
    expect([keysIn(col), col.firstElementChild === first]).toEqual([["s/0:tx-probe", "s/1:ty-probe", "s/2:mystery"], false]);
    act(() => { S.setState({ sid: null, drawn: null }); });
    log.remove();
  });

  test("(Stage 13.2s) a gap in the earlier messages: no line while it is asked for, one once that failed; asked again by itself, one timer, gone with the session", async () => {
    W.stores();
    const col = document.createElement("div"), hist = document.createElement("div"), log = document.createElement("section");
    col.id = "col"; hist.id = "hist"; log.id = "log";
    log.append(hist, col);
    document.body.append(log);
    const S = stores().session, realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout, realNow = Date.now;
    const held = new Map<number, [() => void, number]>(), answers: ((v: unknown) => void)[] = [];
    let id = 2e6, now = realNow();
    const GAP = "h:gap", settle = (v: unknown) => act(async () => { answers.shift()!(v); for (let i = 0; i < 5; i++) await Promise.resolve(); });
    (globalThis as any).setTimeout = (f: () => void, ms: number, ...a: unknown[]) => (ms > 4000 && ms < 11_000 ? (held.set(++id, [f, ms]), id) : realSet(f, ms, ...a));
    (globalThis as any).clearTimeout = (t: number) => (held.delete(t) ? undefined : realClear(t));
    Date.now = () => now;
    const fail = Promise.reject(new Error("HTTP 502"));
    fail.catch(() => {});
    try {
      W.fakeApi({ "/api/sessions/1/history?before=31&limit=60": () => new Promise((r) => { answers.push(r); }) });
      const v = render(createElement(T.TranscriptHost, { col }), { container: document.createElement("div") });
      act(() => { S.setState({ sid: "1" }); });
      const old = { ...earlierInitial("1"), items: [{ type: "user", text: "old", entryId: 12 }], anchor: 30, hasMore: false };
      act(() => { S.setState({ drawn: { items: [{ type: "user", text: "live", entryId: 31 }] }, earlier: old }); });
      expect([answers.length, keysIn(hist).includes(GAP), held.size]).toEqual([1, false, 0]);
      await settle(fail);
      expect([answers.length, keysIn(hist).at(-1), held.size]).toEqual([0, GAP, 1]);
      const [[k, [f, ms]]] = [...held] as [[number, [() => void, number]]];
      held.delete(k); now += ms;
      act(() => { f(); });
      expect([answers.length, keysIn(hist).at(-1)]).toEqual([1, GAP]);
      await settle({ items: [{ type: "user", text: "thirty", entryId: 30 }], hasMore: true });
      expect([keysIn(hist).length, keysIn(hist).includes(GAP), held.size]).toEqual([2, false, 0]);
      // failed, then another session: its timer goes
      act(() => { S.setState({ earlier: { ...old } }); });
      await settle(fail);
      expect(held.size).toBe(1);
      act(() => { S.setState({ sid: "2", drawn: null, earlier: earlierInitial("2") }); });
      expect([held.size, answers.length]).toEqual([0, 0]);
      v.unmount();
    } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; Date.now = realNow; log.remove(); act(() => { S.setState({ sid: null, drawn: null }); }); }
  });

  // (Stage 9.1d) at a set clock, not the wall's: it took the timers over 60 s for the day's, and one run at 23:59:57 (the
  // test's local time) had the day's timer at 4 s and failed; now the timer is told apart by its time, at noon and then
  // 3 s before midnight
  test("(Stage 8.6k, was app.js syncDayTimer) just after the next local midnight the log draws again while it shows a state; none without one", () => {
    const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
    const day = new Map<number, [() => void, number]>();
    let id = 1e6, want = 0;
    (globalThis as any).setTimeout = (f: () => void, ms: number, ...a: unknown[]) => (Math.abs(ms - want) < 1_500 ? (day.set(++id, [f, ms]), id) : realSet(f, ms, ...a));
    (globalThis as any).clearTimeout = (t: number) => (day.delete(t) ? undefined : realClear(t));
    try {
      for (const [h, m, s] of [[12, 0, 0], [23, 59, 57]] as const) {
        W.stores();
        const now = new Date(2026, 0, 15, h, m, s);
        setSystemTime(now);
        want = new Date(2026, 0, 16, 0, 0, 1).getTime() - now.getTime(); // (12 h and 1 s; 4 s)
        const S = stores().session;
        const v = render(createElement(T.TranscriptHost, { col: document.createElement("div") }), { container: document.createElement("div") });
        act(() => { S.setState({ sid: "1" }); });
        expect(day.size).toBe(0); // (no state shown yet)
        act(() => { drawNow(() => S.setState({ drawn: { items: [{ type: "tx-probe" }] } })); });
        const [[f, ms]] = [...day.values()] as [[() => void, number]];
        expect([h, day.size, Math.abs(ms - want) < 100]).toEqual([h, 1, true]);
        const rev = transcriptStore.getState().rev;
        act(() => { f(); });
        expect(transcriptStore.getState().rev).toBe(rev + 1);
        act(() => { S.setState({ sid: null, drawn: null }); });
        expect(day.size).toBe(0);
        v.unmount();
      }
    } finally {
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
      setSystemTime();
    }
  });
});

// (Stage 11.7g, D585) was tests/transcript-stamps.test.ts's source pins of Transcript.tsx (the day and the locale in the
// rows' signatures): a stored message's time says "yesterday" once the day turned, and takes the new language
describe("a row's signature: the locale and the day (Transcript.tsx)", () => {
  test("a message's time is drawn again after midnight (the same state) and on a language switch", async () => {
    try {
      W.stores();
      setSystemTime(new Date(2026, 0, 15, 12, 0, 0));
      const at = new Date(2026, 0, 15, 8, 5).getTime();
      const S = stores().session, col = document.createElement("div");
      const v = render(createElement(T.TranscriptHost, { col }), { container: document.createElement("div") });
      act(() => { S.setState({ sid: "1" }); });
      act(() => { drawNow(() => S.setState({ drawn: { items: [{ type: "user", text: "hi", entryId: 1, at }] } })); });
      const time = () => col.querySelector("time.msg-time")!.textContent;
      const today = time();
      expect(today).toBe(W.lib.msgTime(at));
      setSystemTime(new Date(2026, 0, 16, 0, 0, 2));
      act(() => { transcriptStore.setState((s) => ({ rev: s.rev + 1 })); }); // (what the midnight timer does)
      const yesterday = time();
      expect([yesterday, yesterday !== today]).toEqual([W.lib.msgTime(at), true]);
      await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
      expect([time(), time() !== yesterday]).toEqual([W.lib.msgTime(at), true]);
      await act(async () => { W.I18N.setLocale("en", { persist: false }); });
      act(() => { S.setState({ sid: null, drawn: null }); });
      v.unmount();
    } finally { setSystemTime(); }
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
    scroll.logTouched.set(-Infinity);
    const b = logBox(1000);
    const stickJump = () => [stores().session.getState().stick, b.jump.hidden, b.log.scrollTop];
    const RO = (globalThis as any).ResizeObserver;
    let watch: (() => void) | null = null;
    (globalThis as any).ResizeObserver = class { constructor(f: () => void) { watch = f; } observe() {} disconnect() {} };
    try { scroll.installScroll(); } finally { (globalThis as any).ResizeObserver = RO; }
    document.documentElement.dataset.view = "chat";
    act(() => { stores().session.setState({ sid: "1", stick: true }); });
    // (RV6 #4) the state's scroll comes at the next frame, once however many states came before it
    const raf = globalThis.requestAnimationFrame, frames: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
    const frame = () => { for (const f of frames.splice(0)) f(0); };
    try {
      scroll.followEnd();
      expect([b.log.scrollTop, frames.length]).toEqual([0, 1]);
      frame();
      expect(b.log.scrollTop).toBe(900);
      // streaming: 50 grows, each with the state's scroll
      const queued = frames.length; // (Stage 12.1u: and the frames that end the mark of our scroll)
      for (let i = 0; i < 50; i++) { b.grow(20); scroll.followEnd(); }
      expect(frames.length - queued).toBe(1);
      frame();
      expect(b.log.scrollTop).toBe(1900);
      // (Stage 12.1u) that scroll's event comes after more states grew the log (many tool calls at once): it is ours, not
      // a reader's — still following, no Jump to latest, the log at its end again
      b.grow(300);
      b.log.dispatchEvent(new Event("scroll"));
      expect([stores().session.getState().stick, b.jump.hidden, b.log.scrollTop]).toEqual([true, true, 2200]);
      // (Stage 12.3f) that one's event at the very end: no scroll of ours to come; frames later the next state's scroll
      // finds the log at its end (nothing moves). A state drawn shorter lowers the end, the layout
      // moves the log up with it (the ResizeObserver sees it after that layout), more states grow the log before that
      // scroll's event: ours too, still following, at the end again
      b.log.dispatchEvent(new Event("scroll"));
      for (let i = 0; i < 3; i++) frame();
      scroll.followEnd(); frame();
      b.grow(-17); b.log.scrollTop = b.log.scrollTop; watch!();
      b.grow(300); b.log.dispatchEvent(new Event("scroll"));
      expect([stores().session.getState().stick, b.jump.hidden, b.log.scrollTop]).toEqual([true, true, 2483]);
      // (Stage 12.3v) its event at the very end. The layout's scroll that nothing of ours saw: a state drawn shorter, read
      // first by the frame's scroll to the end (the log already where the layout moved it: nothing moves, and the
      // ResizeObserver finds it where that read left it), more calls before that scroll's event; then the frame's own
      // scroll at the end (#dock's room grew: web/core/Shell.tsx), more calls before its event: not the reader's either
      b.log.dispatchEvent(new Event("scroll"));
      b.grow(-17); b.log.scrollTop = b.log.scrollTop; scroll.followEnd(); frame(); watch!();
      b.grow(300); b.log.dispatchEvent(new Event("scroll"));
      expect(stickJump()).toEqual([true, true, 2766]);
      b.log.dispatchEvent(new Event("scroll"));
      b.grow(80); b.log.scrollTop = b.log.scrollHeight;
      b.grow(300); b.log.dispatchEvent(new Event("scroll"));
      expect(stickJump()).toEqual([true, true, 3146]);
      // a scroll of no hand away from the end (a browser's, another view's) while following: not the reader's, at the end
      // again; a landing (the work map's "View in conversation", Find, the context panel) is: it stops following
      b.log.dispatchEvent(new Event("scroll"));
      b.log.scrollTop = 1000; b.log.dispatchEvent(new Event("scroll"));
      expect(stickJump()).toEqual([true, true, 3146]);
      scroll.landLog((l) => { l.scrollTop = 1000; }); b.log.dispatchEvent(new Event("scroll"));
      expect([stores().session.getState().stick, b.jump.hidden]).toEqual([false, false]);
      b.log.classList.remove("log-drawn");
      // (Stage 12.4f) where a landing rests says whether the log follows: far from the end, not
      for (let i = 0; i <= scroll.LAND_REST; i++) frame();
      expect(stickJump()).toEqual([false, false, 1000]);
      // a smooth landing (Find's match far up) from the end, no hand for 500 ms: its scroll starts frames later, and first
      // the log, every item drawn for it, grows under it at its end (the browser keeps it there); then no scroll of ours to
      // the end (a growth's, the state's, the frame's room) takes it back while it moves: it rests where it landed
      b.jump.click(); b.log.classList.remove("log-drawn"); scroll.logTouched.set(-Infinity);
      b.log.dispatchEvent(new Event("scroll"));
      const end = b.log.scrollTop;
      scroll.landLog(() => {});
      const landed = stickJump();
      b.grow(300); b.log.scrollTop = b.log.scrollHeight; b.log.dispatchEvent(new Event("scroll"));
      b.log.classList.remove("log-drawn"); b.grow(10); watch!(); scroll.followEnd(); frame(); scroll.logToEnd(b.log);
      b.log.scrollTop -= 30; b.log.dispatchEvent(new Event("scroll")); frame();
      b.log.scrollTop = 1000; b.log.dispatchEvent(new Event("scroll"));
      for (let i = 0; i <= scroll.LAND_REST; i++) frame();
      expect([landed, stickJump()]).toEqual([[false, false, end], [false, false, 1000]]);
      // a landing that rests near the end follows again, at the end
      scroll.landLog((l) => { l.scrollTop = l.scrollHeight - l.clientHeight - 40; }); b.log.dispatchEvent(new Event("scroll"));
      b.log.classList.remove("log-drawn");
      for (let i = 0; i <= scroll.LAND_REST; i++) frame();
      expect(stickJump()).toEqual([true, true, b.log.scrollHeight - 100]);
      act(() => { stores().session.setState({ stick: true }); });
      b.grow(2000 - b.log.scrollHeight); b.log.scrollTop = 1900;
      // a reader's scroll up before the frame: it does not follow
      b.log.scrollTop = 1500; scroll.followEnd();
      act(() => { stores().session.setState({ stick: false }); });
      frame();
      expect(b.log.scrollTop).toBe(1500);
      b.log.scrollTop = 1900;
      act(() => { stores().session.setState({ stick: true }); });
    } finally { globalThis.requestAnimationFrame = raf; }
    // the reader scrolls up (a wheel: whatever scroll of ours is still to come, this one is the reader's)
    b.log.dispatchEvent(new Event("wheel"));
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
    // (Stage 12.4y, D642) a reader's wheel to the end, then the last item grows at once (an answer streaming): followed,
    // at the end (before, any hand held it for 500 ms: off its end, following, no Jump to latest)
    b.log.dispatchEvent(new Event("wheel")); b.log.scrollTop = 1500; b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()).toEqual([false, false, 1500]);
    b.log.dispatchEvent(new Event("wheel")); b.log.scrollTop = 2050; b.log.dispatchEvent(new Event("scroll"));
    b.grow(70); watch!();
    expect(stickJump()).toEqual([true, true, 2120]);
    // (Stage 12.8c, D661) a finger's weak drag up from the end (30 px, within atBottom's 80): not following at once, Jump
    // to latest shown, a growth's watch leaves it there (before, it put the log back at its end); at the end it follows
    b.log.dispatchEvent(new Event("touchstart")); b.log.dispatchEvent(new Event("touchmove"));
    b.log.scrollTop = 2090; b.log.dispatchEvent(new Event("scroll")); dispatchEvent(new Event("touchend"));
    watch!();
    expect(stickJump()).toEqual([false, false, 2090]);
    b.log.dispatchEvent(new Event("touchmove")); b.log.scrollTop = 2120; b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()).toEqual([true, true, 2120]);
    // a press then a scroll (the scrollbar's thumb dragged to the end, a finger's swipe): the log moved, no card opened
    b.log.dispatchEvent(new Event("wheel")); b.log.scrollTop = 1700; b.log.dispatchEvent(new Event("scroll"));
    b.log.dispatchEvent(new Event("pointerdown")); b.log.scrollTop = 2120; b.log.dispatchEvent(new Event("scroll")); dispatchEvent(new Event("pointerup"));
    b.grow(30); watch!();
    expect(stickJump()).toEqual([true, true, 2150]);
    // a click at the end (a card opened): it stays where it was opened, Jump to latest shown while the log is off its
    // end; later (no press within 500 ms) a growth takes it to the end, Jump to latest hidden
    b.log.dispatchEvent(new Event("pointerdown")); dispatchEvent(new Event("pointerup"));
    b.grow(40); watch!();
    expect(stickJump()).toEqual([true, false, 2150]);
    scroll.logTouched.set(-Infinity);
    watch!();
    expect(stickJump()).toEqual([true, true, 2190]);
    b.grow(-140); b.log.scrollTop = 2050;
    // (Stage 12.1u) a key typed in a box scrolls no log: the scroll event of ours stays ours; a key elsewhere (the log
    // scrolled by keys) and a landing (Find, the context panel) make the next scroll the reader's
    document.getElementById("text")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    b.grow(300); b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()).toEqual([true, true, 2350]);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    b.log.scrollTop = 1000; b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()).toEqual([false, false, 1000]);
    b.jump.click(); b.log.classList.remove("log-drawn");
    b.grow(50); watch!();
    expect(stickJump()).toEqual([true, true, 2400]);
    scroll.landLog((l) => { l.scrollTop = 100; }); b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()).toEqual([false, false, 100]);
    // (Stage 12.3v) a pointer down in the log (the scrollbar's thumb) and lifted: within 500 ms of its lift the log's
    // scroll is the reader's; 500 ms on, at the end again, a scroll of no hand is not
    b.jump.click(); b.log.classList.remove("log-drawn");
    b.log.dispatchEvent(new Event("pointerdown"));
    expect(performance.now() - scroll.logTouched.get()).toBeLessThan(1000);
    scroll.logTouched.set(-Infinity);
    dispatchEvent(new Event("pointerup"));
    b.log.scrollTop = 1000; b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()).toEqual([false, false, 1000]);
    b.jump.click(); b.log.classList.remove("log-drawn");
    scroll.logTouched.set(-Infinity);
    b.grow(50); watch!();
    b.log.scrollTop = 1000; b.log.dispatchEvent(new Event("scroll"));
    expect(stickJump()[0]).toBe(true);
    act(() => { stores().session.setState({ sid: null }); });
    b.log.remove(); b.jump.remove();
  });

  test("(Stage 11.2f) Jump to latest: the composer's box focused on a desktop, not on a phone or a touch screen (its keyboard would come up)", () => {
    W.stores();
    const mm = globalThis.matchMedia;
    const RO = (globalThis as any).ResizeObserver;
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
    try {
      for (const [media, focused] of [["", true], ["(max-width: 899px)", false], ["(pointer: coarse)", false]] as const) {
        globalThis.matchMedia = ((q: string) => ({ matches: q === media, media: q, addEventListener() {}, removeEventListener() {} })) as any;
        const b = logBox(1000);
        scroll.installScroll();
        (document.activeElement as HTMLElement | null)?.blur?.();
        b.jump.click();
        expect([media, b.log.scrollTop, document.activeElement === document.getElementById("text")]).toEqual([media, 900, focused]);
        b.log.remove(); b.jump.remove();
      }
    } finally { globalThis.matchMedia = mm; (globalThis as any).ResizeObserver = RO; }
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
    // (Stage 13.2h) the live window moved on while the first page was on its way: the loaded items end where it was asked,
    // so what the window dropped is a gap (filled next), not taken for shown
    S.setState({ earlier: earlierInitial("1") });
    W.fakeApi({ "/api/sessions/1/history?before=40": () => { S.setState({ state: { items: [{ type: "user", entryId: 45 }] } }); return { items: [{ type: "user", entryId: 20 }], hasMore: true }; } });
    await E.loadEarlier();
    expect([S.getState().earlier.anchor, E.earlierNext(null, S.getState().state.items, S.getState().earlier).gap]).toEqual([40, 45]);
    S.setState({ state: { items: [{ type: "user", entryId: 40 }] } });
    // (Stage 13.0i) the masking switch changed (event: masking): what was loaded goes, the list is asked for again, and
    // a page on its way (as it was masked before) is dropped
    let lists = 0;
    setPage({ refreshSessions: async () => { lists++; } });
    E.maskingChanged();
    expect([S.getState().earlier, lists]).toEqual([earlierInitial("1"), 1]);
    W.fakeApi({ "/api/sessions/1/history?before=40": () => { E.maskingChanged(); return { items: [{ type: "user", entryId: 20 }], hasMore: true }; } });
    await E.loadEarlier();
    expect([S.getState().earlier.items, S.getState().earlier.loading]).toEqual([[], false]);
    // (Stage 13.0k) pressed again before that page is here: it is not taken for the new one
    const waits: ((v: unknown) => void)[] = [];
    W.fakeApi({ "/api/sessions/1/history?before=40": () => new Promise((r) => { waits.push(r); }) });
    const old = E.loadEarlier();
    E.maskingChanged();
    const now = E.loadEarlier();
    await waitFor(() => expect(waits.length).toBe(2));
    waits[0]!({ items: [{ type: "user", entryId: 20, text: "before the switch" }], hasMore: true });
    await old;
    waits[1]!({ items: [{ type: "user", entryId: 20, text: "now" }], hasMore: true });
    await now;
    expect(S.getState().earlier.items.map((x: any) => x.text)).toEqual(["now"]);
    grow();
    S.setState({ sid: null, earlier: earlierInitial(null) });
    log.remove();
  });
});

// (Stage 11.7g, D585) was tests/history.test.ts's and export.test.ts's source pins (index.html / the frame's markup,
// earlier.ts's fillGapIn, the stylesheet)
describe("the earlier part's frame, the gap refill and their CSS", () => {
  test("#log: #forked, then #earlier (its button, then #hist), then #col; Jump to latest in the composer's area", () => {
    const doc = new DOMParser().parseFromString(htmlSource(), "text/html");
    const log = doc.querySelector("section#log")!;
    expect([...log.children].map((c) => [c.id, c.className, (c as HTMLElement).hasAttribute("hidden")])).toEqual([["forked", "col forked", true], ["earlier", "col earlier", true], ["col", "col", false]]);
    const earlier = doc.getElementById("earlier")!;
    expect([earlier.firstElementChild!.id, earlier.lastElementChild!.id, earlier.lastElementChild!.className, earlier.lastElementChild!.children.length, doc.getElementById("col")!.children.length]).toEqual(["earlier-btn", "hist", "hist", 0, 0]);
    const jump = doc.querySelector(".composer-wrap #jump-latest")!;
    expect([jump.tagName, jump.className, jump.getAttribute("type")]).toEqual(["BUTTON", "jump-latest", "button"]);
  });

  test("fillGapIn: the items between fetched back (limit 60, then 400); the end kept when following, else the reading place; Jump to latest after; another anchor meanwhile: nothing", async () => {
    const log = document.createElement("section");
    document.body.append(log);
    let h = 1000, top = 200;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => h });
    Object.defineProperty(log, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = v; } });
    const box = (stick: boolean, st: any) => {
      const seen: string[] = [];
      const b: any = {
        sid: "1", fresh: () => true, get: () => st, set: (p: any) => { st = p ? { ...st, ...p } : { ...st, items: [], anchor: undefined, loading: false }; if (p?.items) h = 1500; },
        live: () => [], log: () => log, rows: () => [], stick: () => stick, land: (f: (l: HTMLElement) => void) => { seen.push("land"); f(log); }, after: () => seen.push("after"),
      };
      return { b, seen, st: () => st };
    };
    const asked: string[] = [];
    W.fakeApi({ "/api/sessions/1/history?before=50&limit=60": () => { asked.push("50"); return { items: [{ type: "user", entryId: 30 }, { type: "user", entryId: 40 }], hasMore: false }; } });
    const a = box(true, { sid: "1", items: [{ entryId: 10 }, { entryId: 20 }], anchor: 20, hasMore: false, loading: false });
    await E.fillGapIn(a.b, 50);
    expect([asked, a.st().items.map((i: any) => i.entryId), a.st().loading, top, a.seen]).toEqual([["50"], [10, 20, 30, 40], false, 1500, ["after"]]);
    // not following: the reading place (from the bottom here: no row) kept through land
    h = 1000; top = 200;
    const b = box(false, { sid: "1", items: [{ entryId: 10 }, { entryId: 20 }], anchor: 20, hasMore: false, loading: false });
    await E.fillGapIn(b.b, 50);
    expect([top, b.seen]).toEqual([700, ["land", "after"]]);
    // the anchor moved while the page was on its way: dropped
    let st: any = { sid: "1", items: [{ entryId: 10 }], anchor: 10, hasMore: false, loading: false };
    const c = box(false, st);
    W.fakeApi({ "/api/sessions/1/history?before=50&limit=60": () => { c.b.get = () => ({ ...st, anchor: 11 }); return { items: [], hasMore: false }; } });
    await E.fillGapIn(c.b, 50);
    expect(c.seen).toEqual([]);
    // (Stage 13.2h) the short page does not reach the loaded items: the longest asked once; that one neither: they go
    const page60 = { items: [{ type: "user", entryId: 45 }], hasMore: true };
    for (const [far, left] of [[{ items: [{ type: "user", entryId: 20 }, { type: "user", entryId: 30 }, { type: "user", entryId: 45 }], hasMore: true }, [10, 20, 30, 45]], [page60, []]] as const) {
      const d = box(true, { sid: "1", items: [{ entryId: 10 }], anchor: 20, hasMore: false, loading: false });
      const n = W.calls.length;
      W.fakeApi({ "/api/sessions/1/history?before=50&limit=60": page60, "/api/sessions/1/history?before=50&limit=400": far });
      await E.fillGapIn(d.b, 50);
      expect([W.calls.slice(n).map((p) => p.split("&")[1]), d.st().items.map((i: any) => i.entryId)]).toEqual([["limit=60", "limit=400"], [...left]]);
    }
    log.remove();
  });

  test("the CSS: the earlier part and its button hide by [hidden], as Jump to latest does; #hist", () => {
    const sel = cssSelectors();
    for (const s of [".earlier[hidden]", ".earlier-btn[hidden]", ".jump-latest[hidden]", ".hist"]) expect([s, sel.includes(s)]).toEqual([s, true]);
    expect([cssValues(null, ".earlier[hidden], .earlier-btn[hidden]", "display"), cssValues(null, ".jump-latest[hidden]", "display")]).toEqual([["none"], ["none"]]);
  });
});

describe("a tool-call group as a Trace (Stage 9.9d, D467)", () => {
  test("a group: one guide line, n steps folded", async () => {
    // (design 9.8 F17, sheet s4 TraceGroup) folded: the chevron, its sentence and its step count; open: the steps as
    // Trace rows indented under one 1px guide line (an inset shadow, not a side band)
    const { itemView } = await import("../web/features/transcript/items.tsx");
    const { cssValues } = await import("./helpers/css-rules.ts");
    const col = document.createElement("div");
    document.body.append(col);
    const member = (i: number) => ({ type: "tool", id: `m${i}`, name: i ? "bash" : "read", args: i ? { command: `c${i}` } : { path: "a.ts" }, status: "done" });
    const group = { type: "group", members: [0, 1, 2].map(member), memberKeys: ["t:m0", "t:m1", "t:m2"], live: false, recent: false };
    const r = render(createElement(KeyedRows, { container: col, rows: rowsOf([["g:t:m0", group]]), views: itemView }), { container: document.createElement("div") });
    const g = col.firstElementChild as HTMLElement;
    const head = g.querySelector(".tool-group-head") as HTMLButtonElement;
    // (Stage 12.9m, D665) no step count at the end: the line says it
    expect([g.className, [...head.children].map((c) => [...c.classList].join(".")), head.textContent, head.title, (g.querySelector(".tool-group-body") as HTMLElement).hidden])
      .toEqual(["tool-group", ["i.chev", "tool-group-text"], "Read 1 · Command 2", "Read 1 · Command 2", true]);
    act(() => { head.click(); });
    expect([g.className, [...g.querySelectorAll(".tool-group-body > details.tool.tr")].length, g.querySelector(".tool-group-body .verb")!.textContent]).toEqual(["tool-group open", 3, "read"]);
    // Korean: the open line follows the language (D665 words), each step still its tool's name (D620)
    await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    expect([g.querySelector(".tool-group-text")!.textContent, head.title, [...g.querySelectorAll(".tool-group-body .verb")].map((v) => v.textContent)]).toEqual(["읽기 1 · 명령 2", "읽기 1 · 명령 2", ["read", "bash", "bash"]]);
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    // one guide line: 1px inset, no border on the body
    expect([cssValues(null, ".tool-group-body", "box-shadow"), cssValues(null, ".tool-group-body", "border-left"), cssValues(null, ".tool-group-body", "border-left-width")]).toEqual([["inset 1px 0 0 var(--border)"], [], []]);
    r.unmount();
    col.remove();
  });
});
