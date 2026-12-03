// Stage 6.0f (D331; after pi-pocket (MIT) 0.30.0 fdd0bd2a / a305b52e / 0860fde3 / 686bcef5): a stream that goes quiet
// is made again. The server pings each event stream with a named event the page sees (`event: ping`, {"every": ms}),
// at once as it opens and every period after (before: a ": ping" comment every 15 s, which the page never saw), and
// lib.d/stream-watch.js streamWatcher watches each stream the page opens: nothing at all within 10 s, nothing for 2.5
// periods, or back from the background with 1.5 periods missed: its owner makes it again (the open session's with its
// ?have= cursor, app.d/stream-watch.js; the list's feed; the aux streams, lib.d/aux-streams.js: tests/ui-aux-streams.test.ts).
// Here: the server's pings, the watcher on a fake clock and source, and app.d/stream-watch.js on stand-ins (its own code
// as served). The browser side (a server stopped with SIGSTOP): tests/e2e.d/stream-watch.ts. Run:
//   bun test tests/stream-watch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, sseEvents } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { appSource, fnBody, hookFns, loadLib, publicSource } from "./helpers/source.ts";

cleanEnv();
const lib = loadLib();
const tmp = tmpHome("piayn-stream-watch-");

type Src = { readyState: number; listeners: Map<string, Set<Function>>; addEventListener(e: string, f: Function): void; removeEventListener(e: string, f: Function): void; fire(e: string, data?: string): void; close(): void };
const source = (): Src => {
  const s: Src = {
    readyState: 0, listeners: new Map(),
    addEventListener(e, f) { (s.listeners.get(e) ?? s.listeners.set(e, new Set()).get(e)!).add(f); },
    removeEventListener(e, f) { s.listeners.get(e)?.delete(f); },
    fire(e, data) { for (const f of s.listeners.get(e) ?? []) f({ type: e, data }); },
    close() { s.readyState = 2; },
  };
  return s;
};
/** A watcher on a fake clock: tick(ms) runs the timers that come due, in time order. */
function clock() {
  let now = 0, next = 1;
  const timers = new Map<number, { at: number; f: () => void }>();
  const env = { now: () => now, later: (f: () => void, ms: number) => { const id = next++; timers.set(id, { at: now + ms, f }); return id; }, clear: (id: number) => { timers.delete(id); } };
  const tick = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].f();
    }
    now = end;
  };
  return { env, tick, timers, w: lib.streamWatcher(env) };
}
const ping = (every: unknown = 1000) => JSON.stringify({ every });

describe("the server pings every stream with a named event, at once (Stage 6.0f)", () => {
  let s: Srv;
  beforeAll(async () => { s = await startServer({ home: join(tmp, "home"), seedProject: true }); }, 30_000);
  afterAll(async () => { await s?.stop(); });

  // (Stage 7.9i) and `retry: 1000` before that first ping: the browser's EventSource makes a dropped stream again after
  // its own reconnection time, 3 s in Chrome, when the server names none — after a server restart (down 0.3 s) the open
  // tab said "reconnecting" for about 3 s; with 1000 its next try comes at most 1 s after the server is back
  test("a session's stream and the list's feed: `retry: 1000`, then `event: ping` {every: 15000} as they open, no `: ping` comment", async () => {
    const c = client(s.base);
    const id = await newSession(c);
    for (const url of [`${s.base}/api/sessions/${id}/events`, `${s.base}/api/sessions/events`]) {
      const sse = await sseEvents(url);
      try {
        const got = await sse.until(`the first ping on ${url}`, (ev) => ev.find((e) => e.event === "ping"), 3000);
        expect([url, JSON.parse(got.data)]).toEqual([url, { every: 15000 }]);
        expect([url, sse.text.startsWith("retry: 1000\nevent: ping\n"), /^: ping$/m.test(sse.text)]).toEqual([url, true, false]); // (first, before any state)
        expect([url, sse.text.split("retry:").length]).toEqual([url, 2]); // (once: the later pings name none)
      } finally { sse.close(); }
    }
  });
});

describe("lib.d/stream-watch.js streamWatcher", () => {
  test("nothing at all within 10 s: stale \"first\"; anything heard before (a ping) keeps it", () => {
    const c = clock();
    const why: string[] = [];
    const a = source();
    c.w.watch(a, (w: string) => why.push(w));
    c.tick(9999);
    expect(why).toEqual([]);
    c.tick(1);
    expect(why).toEqual(["first"]);
    const b = source();
    c.w.watch(b, (w: string) => why.push(`b:${w}`));
    b.fire("ping", ping(15000)); // (a stall before: the next one waits 20 s; heard, it is reset)
    c.tick(30_000); // (under 2.5 periods of 15 s)
    expect(why).toEqual(["first"]);
  });

  test("a ping sets the period; silent 2.5 periods: stale \"quiet\" once; pings and heard() keep it", () => {
    const c = clock();
    const why: string[] = [];
    const s = source();
    const h = c.w.watch(s, (w: string) => why.push(w));
    s.fire("ping", ping(1000));
    for (let i = 0; i < 10; i++) { c.tick(1000); s.fire("ping", ping(1000)); }
    c.tick(2000);
    h.heard(); // (a state: the owner's)
    c.tick(2000);
    expect(why).toEqual([]);
    c.tick(1000); // 3 s since the last: past 2.5 periods, seen at the next tick of the period
    expect(why).toEqual(["quiet"]);
    c.tick(10_000);
    expect([why, c.timers.size, s.listeners.get("ping")?.size]).toEqual([["quiet"], 0, 0]); // once, nothing left behind
  });

  test("the period carries to the next stream (watched from its start); a ping without one is heard but sets none; a new period re-arms", () => {
    const c = clock();
    const why: string[] = [];
    const a = source();
    c.w.watch(a, () => {});
    a.fire("ping", ping(1000));
    const b = source();
    c.w.watch(b, (w: string) => why.push(w));
    b.fire("message"); // (not a listened event: only ping, and what the owner says)
    b.fire("ping", ping("x"));
    b.fire("ping", JSON.stringify({}));
    b.fire("ping", "not json");
    c.tick(2500);
    expect(why).toEqual([]);
    c.tick(500);
    expect(why).toEqual(["quiet"]); // the 1 s period from a, not 15 s
    const d = source();
    c.w.watch(d, (w: string) => why.push(`d:${w}`));
    d.fire("ping", ping(4000));
    c.tick(9000);
    expect(why).toEqual(["quiet"]);
    c.tick(4000); // (its tick every 4 s: at 12 s silent, quiet)
    expect(why).toEqual(["quiet", "d:quiet"]);
  });

  test("shown(): 1.5 periods missed: stale \"back\" at once; fewer: nothing", () => {
    const c = clock();
    const why: string[] = [];
    const s = source();
    const h = c.w.watch(s, (w: string) => why.push(w));
    s.fire("ping", ping(10_000));
    const t = c.timers.size;
    c.env.now = ((n) => () => n)(14_000); // (a frozen page: its timers did not run, the clock went on)
    h.shown();
    expect([why, c.timers.size]).toEqual([[], t]);
    c.env.now = () => 16_000;
    h.shown();
    expect([why, c.timers.size]).toEqual([["back"], 0]);
    h.shown();
    expect(why).toEqual(["back"]);
  });

  test("a stream closed by the browser or its owner is not the watch's: it stops quietly; stop() too", () => {
    const c = clock();
    const why: string[] = [];
    const s = source();
    c.w.watch(s, (w: string) => why.push(w));
    s.fire("ping", ping(1000));
    s.close();
    c.tick(60_000);
    expect([why, c.timers.size]).toEqual([[], 0]);
    const t = source();
    const h = c.w.watch(t, (w: string) => why.push(w));
    h.stop();
    c.tick(60_000);
    expect([why, c.timers.size, t.listeners.get("ping")?.size]).toEqual([[], 0, 0]);
  });

  test("stalls: one closed by its owner does not count (nor end as stale); one that heard nothing and went quiet does; one that hears resets", () => {
    const c = clock();
    const ends: string[] = [];
    const timed = (name: string) => { const s = source(), at = c.env.now(); c.w.watch(s, (w: string) => ends.push(`${name}:${w}@${c.env.now() - at}`)); return s; };
    timed("a");
    c.tick(10_000); // a stall: the next waits 20 s
    const b = timed("b");
    c.tick(5000);
    b.close(); // (its owner's: no stale, no stall)
    c.tick(30_000);
    timed("c");
    c.tick(20_000);
    expect(ends).toEqual(["a:first@10000", "c:first@20000"]);
    // the period known (1 s): a new one that hears nothing ends quiet at 2.5 periods and counts (the next waits 40 s)
    const p = source();
    c.w.watch(p, () => {});
    p.fire("ping", ping(1000)); // (heard: the count back to 0, then the next ones)
    timed("d");
    c.tick(3000);
    timed("e");
    c.tick(3000);
    expect(ends.slice(2)).toEqual(["d:quiet@3000", "e:quiet@3000"]);
  });

  test("streams that hear nothing in a row wait longer for their first word (10 s times the tries, at most 6)", () => {
    const c = clock();
    const at: number[] = [];
    let n = 0;
    const next = () => c.w.watch(source(), () => { at.push(c.env.now()); if (++n < 8) next(); });
    next();
    c.tick(400_000);
    expect(at.map((x, i) => x - (at[i - 1] ?? 0))).toEqual([10_000, 20_000, 30_000, 40_000, 50_000, 60_000, 60_000, 60_000]);
  });
});

describe("app.d/stream-watch.js: the open session's stream and the list's feed", () => {
  /** The fragment on stand-ins: its own code as served; openStream and syncListFeed record and make a source. */
  function harness() {
    const c = clock();
    const listeners: [string, () => void][] = [];
    const hooks: Record<string, ((...a: any[]) => void)[]> = {};
    const env: any = {
      document: { hidden: false, addEventListener: (type: string, f: () => void) => listeners.push([type, f]) },
      addEventListener: (type: string, f: () => void) => listeners.push([`window:${type}`, f]),
      App: { on: (name: string, fn: (...a: unknown[]) => void) => { (hooks[name] ??= []).push(fn); }, streamWatch: c.w.watch },
      $: (id: string) => (id === "app" ? { hidden: env.appHidden } : null), appHidden: false,
      opened: [] as string[], feeds: 0,
    };
    const make = new Function("env", `"use strict";
      let current = null, events = null, listEvents = null;
      const { document, App, $, addEventListener } = env;
      const mk = (what) => { const s = env.source(); s.what = what; return s; };
      const openStream = (id) => { env.opened.push(id); events = mk("session:" + id); for (const f of env.hooks.streamOpen ?? []) f(events, "session"); };
      const syncListFeed = () => { env.feeds++; if (events) return; listEvents = mk("list"); for (const f of env.hooks.streamOpen ?? []) f(listEvents, "list"); };
      ${publicSource("app.d/stream-watch.js")}
      return { open(id) { current = id; openStream(id); }, feed() { syncListFeed(); }, set(c, e, l) { current = c; events = e; listEvents = l; }, get: () => ({ current, events, listEvents }) };`);
    env.source = source;
    env.hooks = hooks;
    const app = make(env);
    const vis = (hidden: boolean) => { env.document.hidden = hidden; for (const [t, f] of listeners) if (t === "visibilitychange") f(); };
    const online = () => { for (const [t, f] of listeners) if (t === "window:online") f(); };
    return { c, env, app, vis, online };
  }

  test("the session's stream gone quiet: closed, and the same session's stream opens again; the next one is watched too", () => {
    const h = harness();
    h.app.open("7");
    const first = h.app.get().events;
    first.fire("ping", ping(1000));
    h.c.tick(2000);
    first.fire("message"); // (a state, heard)
    h.c.tick(2000);
    expect(h.env.opened).toEqual(["7"]);
    h.c.tick(1000);
    expect([h.env.opened, first.readyState, h.app.get().events === first]).toEqual([["7", "7"], 2, false]);
    h.c.tick(3000); // (the new one heard nothing yet, the period 1 s known: quiet again)
    expect(h.env.opened).toEqual(["7", "7", "7"]);
  });

  test("the list's feed gone quiet: closed and opened again (syncListFeed)", () => {
    const h = harness();
    h.app.feed();
    const feed = h.app.get().listEvents;
    feed.fire("ping", ping(1000));
    h.c.tick(3000);
    expect([h.env.feeds, feed.readyState, h.app.get().listEvents === feed]).toEqual([2, 2, false]);
  });

  test("back from the background with 1.5 periods missed: made again at once", () => {
    const h = harness();
    h.app.open("7");
    h.app.get().events.fire("ping", ping(10_000));
    h.c.env.now = () => 12_000;
    h.vis(true);
    h.vis(false);
    expect(h.env.opened).toEqual(["7"]);
    h.c.env.now = () => 16_000;
    h.vis(false);
    expect(h.env.opened).toEqual(["7", "7"]);
    // back online (the network came back): the same look
    h.app.get().events.fire("ping", ping(10_000));
    h.c.env.now = () => 32_000;
    h.online();
    expect(h.env.opened).toEqual(["7", "7", "7"]);
  });

  test("a stream no longer the page's (another session, logged out, closed by its owner) is left alone", () => {
    for (const meanwhile of ["replaced", "login", "closed", "none"]) {
      const h = harness();
      h.app.open("7");
      const s = h.app.get().events;
      s.fire("ping", ping(1000));
      if (meanwhile === "replaced") h.app.set("8", source(), null);
      if (meanwhile === "login") h.env.appHidden = true;
      if (meanwhile === "closed") s.close();
      if (meanwhile === "none") h.app.set(null, s, null);
      h.c.tick(5000);
      expect([meanwhile, h.env.opened]).toEqual([meanwhile, ["7"]]);
    }
  });

  test("registrations: the new hook streamOpen (openStream and syncListFeed emit it with their source), 14; the page's one watcher, shared with the aux streams", () => {
    const app = appSource();
    expect(hookFns(app, "streamOpen")).toEqual(["streamWatchOpen"]);
    expect(app).toContain('App.on("streamOpen", streamWatchOpen, 14);');
    // last, the stream's own handlers set (a throwing handler leaves none of them out)
    expect(fnBody(app, "openStream").trimEnd()).toMatch(/\n {2}App\.emit\("streamOpen", events, "session"\);[^\n]*$/);
    expect(fnBody(app, "syncListFeed").trimEnd()).toMatch(/\n {2}App\.emit\("streamOpen", listEvents, "list"\);[^\n]*$/);
    expect(app).toContain("App.streamWatch = window.PiaynLib.streamWatcher(");
    expect(app).toMatch(/auxStreamRegistry\(\{[\s\S]{0,400}watch: App\.streamWatch,/);
    expect(publicSource("app.d/stream-watch.js")).not.toContain("openSession(");
  });
});
