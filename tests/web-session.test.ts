// The open session's actions (Stage 8.6a, D424; web/core/session.ts) over a fresh `session` store with a recording
// page (no DOM). Moved here with app.js's openSession / render / sessionGone (tests/hooks.test.ts, tests/web-sse.test.ts
// and tests/ui-context.test.ts pinned their source lines):
// - open: a session another view shows stays out (notAPage); the title; the open one with its stream does nothing; else
//   the composer moves, then the id and a new generation, the parts (sessionOpen), the focus, the stream — in that order;
// - take: the queued count (no writes), compacting, the working row's clock (once per state; its start kept while it
//   shows), what the log shows and whether it is the device's copy; a live state is the open session's last state;
// - gone: the stream closed, the open one forgotten with its notice, or (none open) the list's feed; the lists again;
// - fresh: an answer asked before another open (the same session again too) is not the open one's;
// - the store-backed names' fields: a store listener hears each change (earlier: a new object).
// Run: bun test tests/web-session.test.ts
import { describe, expect, test } from "bun:test";
import { createSession, progressShown, type SessionEnv } from "../web/core/session.ts";
import { createStores, sessionInitial } from "../web/core/stores.ts";

/** A page that records what the session asks of it. */
function page(over: Partial<SessionEnv> = {}) {
  const calls: string[] = [];
  const st = createStores();
  let streamOpen = false, notAPage = "", t = 1000;
  const env: SessionEnv = {
    notAPage: (id) => { calls.push(`notAPage ${id}`); return id === notAPage; },
    title: (id, title) => calls.push(`title ${id} ${title ?? "-"}`),
    streamOpen: () => streamOpen,
    park: (id) => { calls.push(`park ${id} sid=${st.session.getState().sid}`); return true; },
    opened: (id) => calls.push(`opened ${id} sid=${st.session.getState().sid} gen=${st.session.getState().gen}`),
    focus: (opened) => calls.push(`focus ${opened}`),
    stream: (id) => { calls.push(`stream ${id}`); streamOpen = true; },
    closeStream: () => { calls.push("closeStream"); streamOpen = false; },
    forget: (id) => calls.push(`forget ${id}`),
    goneNotice: (id) => calls.push(`notice ${id}`),
    syncList: () => calls.push("syncList"),
    refresh: () => calls.push("refresh"),
    lib: () => ({ liveClock: (live: unknown, now: number, seen: number | undefined) => ({ live, now, seen }) }),
    now: () => t,
    ...over,
  };
  const s = createSession(st.session, env);
  return { s, st, calls, env, setNotAPage: (id: string) => { notAPage = id; }, tick: (ms: number) => { t += ms; }, closeStream: () => { streamOpen = false; } };
}

describe("open (app.js openSession)", () => {
  test("the order: notAPage, the title, the composer, then the id and a new generation, the parts, the focus, the stream", () => {
    const p = page();
    expect(p.s.open("7", "Seven")).toBe(true);
    expect(p.calls).toEqual(["notAPage 7", "title 7 Seven", "park 7 sid=null", "opened 7 sid=7 gen=1", "focus true", "stream 7"]);
    expect(p.st.session.getState()).toMatchObject({ sid: "7", gen: 1 });
  });

  test("the open one with its stream: only the title again; its stream closed: opened again (a new generation)", () => {
    const p = page();
    p.s.open("7");
    p.calls.length = 0;
    expect(p.s.open("7")).toBe(false);
    expect(p.calls).toEqual(["notAPage 7", "title 7 -"]);
    p.closeStream();
    p.calls.length = 0;
    expect(p.s.open(7 as unknown as string)).toBe(true); // (an id as a number: a string)
    expect(p.calls.at(-1)).toBe("stream 7");
    expect(p.st.session.getState().gen).toBe(2);
  });

  test("a session another view shows (notAPage): nothing else, what is open stays", () => {
    const p = page();
    p.s.open("7");
    p.setNotAPage("9");
    p.calls.length = 0;
    expect(p.s.open("9")).toBe(false);
    expect(p.calls).toEqual(["notAPage 9"]);
    expect(p.st.session.getState()).toMatchObject({ sid: "7", gen: 1 });
  });

  test("fresh: an answer asked before another open is not the open one's, the same session opened again included", () => {
    const p = page();
    p.s.open("7");
    const n = p.s.ask();
    expect(p.s.fresh(n)).toBe(true);
    p.closeStream();
    p.s.open("7");
    expect(p.s.fresh(n)).toBe(false);
  });
});

describe("take (app.js render's data part)", () => {
  const user = (more: object = {}) => ({ type: "user", ...more });

  test("the queued count leaves writes out; done ends before the first queued item; a live state is the last state", () => {
    const p = page();
    p.s.open("7");
    const state = { items: [user(), { type: "assistant", live: true }, user({ queued: true, mode: "steer" }), user({ queued: true, mode: "write" }), user({ queued: true, mode: "followUp" })], busy: true };
    const r = p.s.take(state);
    expect([r.done.length, r.working]).toEqual([2, true]);
    expect(p.st.session.getState()).toMatchObject({ queuedCount: 2, compacting: false, liveActive: true, state, drawn: state, cached: false });
  });

  test("the device's copy is drawn but is not the last state; no session open: not one either", () => {
    const p = page();
    p.s.open("7");
    const live = { items: [user()] }, kept = { items: [user(), user()] };
    p.s.take(live);
    p.s.take(kept, true);
    expect(p.st.session.getState()).toMatchObject({ state: live, drawn: kept, cached: true });
    const q = page();
    q.s.take(live);
    expect(q.st.session.getState()).toMatchObject({ state: null, drawn: live });
  });

  test("the working row's clock: taken once per state (a redraw of the same state keeps it), its start kept while it shows", () => {
    const p = page();
    p.s.open("7");
    const a = { items: [user()], busy: true, live: { now: 1 } };
    p.s.take(a);
    const first = p.st.session.getState();
    expect([first.liveSeen, first.liveFor, first.liveNow]).toEqual([1000, a, { live: a.live, now: 1000, seen: 1000 }]);
    p.tick(500);
    p.s.take(a); // (a locale switch: the same state again)
    expect(p.st.session.getState().liveNow).toBe(first.liveNow);
    const b = { items: [user()], compacting: true };
    p.s.take(b);
    expect(p.st.session.getState()).toMatchObject({ liveSeen: 1000, liveFor: b, compacting: true, liveActive: false });
    p.s.take({ items: [user()] });
    expect(p.st.session.getState().liveSeen).toBeUndefined();
  });

  test("progressShown: a streaming answer or a running tool last", () => {
    expect([progressShown([]), progressShown([{ type: "assistant", live: true }]), progressShown([{ type: "tool", status: "running" }]), progressShown([{ type: "tool", status: "done" }]), progressShown([{ type: "assistant" }])]).toEqual([false, true, true, false, false]);
    // (Stage 13.0e) of a round's calls one runs, the others wait below it: still a running tool; none running yet, or the
    // running one before another answer: not
    const tool = (status: string) => ({ type: "tool", status });
    expect([[tool("running"), tool("pending")], [tool("done"), tool("running"), tool("pending"), tool("pending")], [tool("done"), tool("pending")], [tool("running"), { type: "assistant" }, tool("pending")]].map(progressShown)).toEqual([true, true, false, false]);
  });
});

describe("gone, the open and close resets, stick, earlier", () => {
  test("gone with a session open: the stream closed, it forgotten with its notice, the lists again; none open: the feed", () => {
    const p = page();
    p.s.open("7");
    p.calls.length = 0;
    p.s.gone();
    expect(p.calls).toEqual(["closeStream", "forget 7", "notice 7", "refresh"]);
    const q = page();
    q.s.gone();
    expect(q.calls).toEqual(["closeStream", "syncList", "refresh"]);
  });

  test("opening, closed, idle: the fields they reset (each one write)", () => {
    const p = page();
    p.s.open("7");
    p.s.take({ items: [{ type: "user", queued: true, mode: "steer" }], busy: true });
    p.st.session.setState({ busy: true });
    const heard: unknown[] = [];
    p.st.session.subscribe((x) => heard.push(x));
    p.s.opening();
    expect(p.st.session.getState()).toMatchObject({ sid: "7", state: null, drawn: null, queuedCount: 0, busy: true });
    p.s.idle();
    expect(p.st.session.getState()).toMatchObject({ busy: false, compacting: false });
    p.s.closed();
    expect(p.st.session.getState()).toMatchObject({ sid: null, state: null });
    expect(heard.length).toBe(3);
  });

  test("setStick writes only a change; earlier is a new object on each change, reset per session", () => {
    const p = page();
    const heard: unknown[] = [];
    p.st.session.subscribe((x) => heard.push(x.stick));
    p.s.setStick(true);
    p.s.setStick(false);
    p.s.setStick(false);
    expect(heard).toEqual([false]);
    const e0 = p.st.session.getState().earlier;
    expect(e0).toEqual(sessionInitial().earlier);
    p.s.resetEarlier("7");
    const e1 = p.st.session.getState().earlier;
    p.s.patchEarlier({ loading: true });
    const e2 = p.st.session.getState().earlier;
    expect([e1 !== e0, e2 !== e1, e1.loading, e2.loading, e2.sid, e2.hasMore]).toEqual([true, true, false, true, "7", true]);
  });
});
