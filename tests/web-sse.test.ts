// related: whole-tree web/core/
// Stage 8.5c (D423): the page's SSE hub (web/lib/sse-hub.ts sseHub; typed: web/core/sse.ts), on a fake browser (EventSource, clock, visibility):
// the handlers' table (Stage 3.0r: order, streams, bad registrations, one listener per event on the real source, a
// throwing handler, the table as it was when the stream opened), the open session's stream (the device cache's query
// and take, drawn states, the list's feed closed, an error), the list's feed (open exactly while the app shows and no
// session stream is), a stream gone quiet made again (Stage 6.0f, D331; was app.d/stream-watch.js), the session's
// stream resting while the tab is hidden (Stage 5.7f2, D304; was app.d/stream-park.js), the aux streams (D96: at most
// two, closed for the login form, parked with the page), then app.js's wiring. Browser-less; the browser side:
// tests/e2e.d/{stream-watch,stream-park,aux-streams,device-cache,peek,pip}.ts and tests/e2e.test.ts.
import { describe, expect, test } from "bun:test";
import { sseHub } from "../web/core/sse.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib } from "./helpers/source.ts";
import { callCount, mentions, names, pageFiles } from "./helpers/ast-names.ts";

const lib = loadLib();

type Src = {
  url: string; readyState: number; onmessage: ((ev: any) => void) | null; onerror: (() => unknown) | null; onopen?: (() => void) | null;
  listeners: Map<string, Function[]>; addEventListener(e: string, f: Function): void; removeEventListener(e: string, f: Function): void;
  fire(e: string, data?: string): void; close(): void;
};
const ping = (every: unknown = 1000) => JSON.stringify({ every });

/** A fake page around one hub: sources made, a clock (tick runs due timers in time order), document and app state. */
function page(opts: { resume?: (id: string) => any; probe?: (id: string) => Promise<string> } = {}) {
  const sources: Src[] = [];
  let now = 0, next = 1;
  const timers = new Map<number, { at: number; f: () => void; ms: number }>();
  const p = {
    hidden: false, appHidden: false, current: null as string | null,
    states: [] as unknown[], downs: 0, auth: 0, back: 0, sources,
  };
  const open = (url: string): Src => {
    const s: Src = {
      url, readyState: 0, onmessage: null, onerror: null, listeners: new Map(),
      addEventListener(e, f) { (s.listeners.get(e) ?? s.listeners.set(e, []).get(e)!).push(f); },
      removeEventListener(e, f) { const l = s.listeners.get(e); if (l && l.includes(f)) l.splice(l.indexOf(f), 1); },
      fire(e, data) {
        const ev = { type: e, data, target: s };
        if (e === "message") s.onmessage?.(ev);
        if (e === "open") s.onopen?.();
        for (const f of [...(s.listeners.get(e) ?? [])]) f.call(s, ev);
        if (e === "open") s.readyState = 1;
      },
      close() { s.readyState = 2; },
    };
    sources.push(s);
    return s;
  };
  const later = (f: () => void, ms: number) => { const id = next++; timers.set(id, { at: now + ms, f, ms }); return id; };
  const hub = sseHub({
    open: open as any, now: () => now, later, clear: (id: any) => { timers.delete(id); },
    hidden: () => p.hidden, appHidden: () => p.appHidden, current: () => p.current,
    resume: opts.resume ?? (() => null), state: (s) => { p.states.push(s); }, down: () => { p.downs++; }, authCheck: () => { p.auth++; }, reconnected: () => { p.back++; },
    probe: opts.probe ?? (() => new Promise(() => {})),
  });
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
  const vis = (hidden: boolean) => { p.hidden = hidden; hub.visibility(); };
  /** The page's open (openSession's end): current, then the hub's stream. */
  const openSession = (id: string) => { p.current = id; hub.openSession(id); };
  return { p, hub, tick, vis, openSession, timers, setNow: (ms: number) => { now = ms; } };
}

describe("the handlers' table", () => {
  test("by order, not by registration; equal orders in registration order; default stream both, order 50", () => {
    const { hub } = page();
    const f = (name: string) => Object.assign(() => name, { label: name });
    hub.on("a", f("a30") as any, { stream: "both", order: 30 });
    hub.on("b", f("b10") as any, { order: 10 });
    hub.on("a", f("a50") as any);
    hub.on("c", f("c30-list") as any, { stream: "list", order: 30 });
    hub.on("a", f("a5-session") as any, { stream: "session", order: 5 });
    hub.on("a", f("a30b") as any, { order: 30 });
    const names = (s: string) => hub.handlers(s).map((h: any) => `${h.event}:${h.fn.label}`);
    expect(names("session")).toEqual(["a:a5-session", "b:b10", "a:a30", "a:a30b", "a:a50"]);
    expect(names("list")).toEqual(["b:b10", "a:a30", "c:c30-list", "a:a30b", "a:a50"]);
    expect(hub.handlers("list").map((h: any) => [h.event, h.order])).toEqual([["b", 10], ["a", 30], ["c", 30], ["a", 30], ["a", 50]]);
  });

  test("bad events, handlers, streams and orders throw; nothing is registered by them", () => {
    const { hub } = page();
    const on = hub.on as any;
    expect(() => on("", () => {})).toThrow("non-empty string");
    expect(() => on(undefined, () => {})).toThrow("non-empty string");
    expect(() => on("a", null)).toThrow("sse a: not a function");
    expect(() => on("a", () => {}, { stream: "all" })).toThrow("sse a: unknown stream all");
    expect(() => on("a", () => {}, { order: NaN })).toThrow("sse a: order must be a number");
    expect(() => on("a", () => {}, { order: "1" })).toThrow("sse a: order must be a number");
    expect(() => hub.handlers("both")).toThrow("unknown stream both");
    expect([hub.handlers("session"), hub.handlers("list")]).toEqual([[], []]);
  });

  test("one listener per event on the real source runs its handlers in order, with the event, this the source; one that throws stops no other", async () => {
    const h = page();
    const ran: string[] = [];
    h.hub.on("x", function (this: any, ev: any) { ran.push(`x30:${ev.data}:${this === h.p.sources[0]}`); }, { stream: "session", order: 30 });
    h.hub.on("x", () => { ran.push("x10"); throw new Error("boom"); }, { order: 10 });
    h.hub.on("y", () => { ran.push("y"); }, { order: 20 });
    const same = () => { ran.push("same"); };
    h.hub.on("x", same, { order: 40 });
    h.hub.on("x", same, { order: 41 }); // (the same function twice: once, as addEventListener)
    // (thrown again in a microtask, as a listener's error is reported: caught here)
    const errors: unknown[] = [];
    const qm = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (f: () => void) => { try { f(); } catch (e) { errors.push(e); } };
    try {
      h.openSession("7");
      const s = h.p.sources[0]!;
      expect([...s.listeners.keys()].filter((e) => e !== "ping" && e !== "message")).toEqual(["x", "y"]);
      expect(s.listeners.get("x")!.length).toBe(1);
      s.fire("x", "d");
      expect(ran).toEqual(["x10", "x30:d:true", "same"]);
    } finally { globalThis.queueMicrotask = qm; }
    expect(errors.map((e: any) => e.message)).toEqual(["boom"]);
  });

  test("a stream takes the table as it is when it opens; each stream only its own", () => {
    const h = page();
    h.hub.on("a", () => {}, { stream: "list", order: 1 });
    h.hub.syncList();
    h.hub.on("b", () => {}, { stream: "both", order: 2 });
    h.openSession("7");
    const [list, session] = h.p.sources as [Src, Src];
    expect([...list.listeners.keys()].filter((e) => e !== "ping" && e !== "message")).toEqual(["a"]);
    expect([...session.listeners.keys()].filter((e) => e !== "ping" && e !== "message")).toEqual(["b"]);
  });
});

describe("the open session's stream and the list's feed", () => {
  test("the session's stream: the device cache's query in its URL, each message through take, drawn; the list's feed closed", () => {
    const took: unknown[] = [];
    const h = page({ resume: (id) => (id === "7" ? { query: "have=1.x&delta=1", take: (m: any) => { took.push(m); return m.skip ? null : { drawn: m.n }; } } : null) });
    h.hub.syncList();
    const feed = h.hub.list!;
    expect(feed.url).toBe("/api/sessions/events");
    h.openSession("7");
    const s = h.hub.session!;
    expect([s.url, feed.readyState, h.hub.list]).toEqual(["/api/sessions/7/events?have=1.x&delta=1", 2, null]);
    s.fire("message", JSON.stringify({ n: 1 }));
    s.fire("message", JSON.stringify({ skip: true }));
    expect([took, h.p.states]).toEqual([[{ n: 1 }, { skip: true }], [{ drawn: 1 }]]);
    // none kept (or the pipeline threw): the plain URL, the state as sent
    h.openSession("8");
    expect([h.hub.session!.url, s.readyState]).toEqual(["/api/sessions/8/events", 2]);
    h.hub.session!.fire("message", JSON.stringify({ items: [] }));
    expect(h.p.states.at(-1)).toEqual({ items: [] });
    const t = page({ resume: () => { throw new Error("no"); } });
    t.openSession("9");
    expect(t.hub.session!.url).toBe("/api/sessions/9/events");
  });

  test("an error: the page says reconnecting and asks whether it is signed in (the session's); the feed's only asks; neither closes", () => {
    const h = page();
    h.hub.syncList();
    h.hub.list!.onerror!();
    expect([h.p.downs, h.p.auth, h.hub.list!.readyState]).toEqual([0, 1, 0]);
    h.openSession("7");
    h.hub.session!.onerror!();
    expect([h.p.downs, h.p.auth, h.hub.session!.readyState]).toEqual([1, 2, 0]);
  });

  test("(Stage 11.9i, D593) a page stream open again after an error: the page asks once whether the server's web code changed (env.reconnected); a first open, an aux stream's: not", () => {
    const h = page();
    h.hub.syncList();
    h.hub.list!.fire("open");
    expect(h.p.back).toBe(0);
    h.hub.list!.onerror!();
    h.hub.list!.onerror!(); // (EventSource retries: an error each time)
    expect(h.p.back).toBe(0);
    h.hub.list!.fire("open");
    h.hub.list!.fire("open");
    expect(h.p.back).toBe(1);
    // the session's stream erred, then made again (a watch, a rest): the new source's open counts
    h.openSession("7");
    h.hub.session!.onerror!();
    h.openSession("7");
    h.hub.session!.fire("open");
    expect(h.p.back).toBe(2);
  });

  test("(Stage 13.2g) an answer that is not a stream (a proxy's 502) ends it for the browser: made again after waits that grow; at once when shown or online; never hidden, signed out, or no longer the page's", () => {
    const refuse = (s: Src) => { s.readyState = 2; s.onerror!(); };
    for (const kind of ["session", "list"] as const) {
      const h = page({ resume: () => ({ query: "have=c", take: (m: unknown) => m }) });
      const url = kind === "session" ? "/api/sessions/7/events?have=c" : "/api/sessions/events";
      const begin = () => (kind === "session" ? h.openSession("7") : h.hub.syncList());
      const n = () => h.p.sources.length, last = () => h.p.sources.at(-1)!;
      begin();
      last().onerror!(); // (the browser retries by itself: not ours)
      h.tick(900);
      expect([kind, n()]).toEqual([kind, 1]);
      // the server away a long time: one request a wait, up to 30 s apart
      for (const ms of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
        const before = n();
        refuse(last());
        h.tick(ms - 1);
        expect([kind, ms, n()]).toEqual([kind, ms, before]);
        h.tick(1);
        expect([kind, ms, n(), last().url, h.hub[kind] === (last() as any)]).toEqual([kind, ms, before + 1, url, true]);
      }
      // open again: the waits start over
      last().fire("open");
      expect(h.p.back).toBe(1);
      let before = n();
      refuse(last());
      h.tick(1000);
      expect([kind, n()]).toEqual([kind, before + 1]);
      // hidden: no request however long; shown: at once, once
      before = n();
      refuse(last());
      h.p.hidden = true; // (less than the minute after which the session's stream rests)
      h.tick(50_000);
      expect([kind, "hidden", n()]).toEqual([kind, "hidden", before]);
      h.vis(false);
      expect([kind, "shown", n()]).toEqual([kind, "shown", before + 1]);
      // online again: at once, and its wait asks no second time
      refuse(last());
      h.hub.online();
      h.tick(9000);
      expect([kind, "online", n()]).toEqual([kind, "online", before + 2]);
      // the login form over the app: not
      refuse(last());
      h.p.appHidden = true;
      h.tick(60_000);
      h.vis(false);
      expect([kind, "login", n()]).toEqual([kind, "login", before + 2]);
    }
    // another session opened, or it was closed, before the wait was up: nothing of the old one
    for (const meanwhile of ["open", "close"]) {
      const h = page();
      h.openSession("7");
      refuse(h.p.sources[0]!);
      if (meanwhile === "open") h.openSession("8");
      else { h.p.current = null; h.hub.closeSession(); h.hub.syncList(); }
      h.tick(5000);
      expect([meanwhile, h.p.sources.length]).toEqual([meanwhile, 2]);
    }
  });

  test("(Stage 13.2s) a refused session stream asks whether the session is there: the server's \"missing\" ends it as its gone event does; any other answer, a hidden tab, the login form, another session meanwhile: not", async () => {
    const asked: { id: string; answer: (s: string) => void }[] = [];
    const make = () => {
      asked.length = 0;
      const h = page({ probe: (id) => new Promise((answer) => { asked.push({ id, answer }); }) });
      const gone: unknown[] = [];
      h.hub.on("gone", function (this: any) { gone.push(this.url); h.p.current = null; h.hub.closeSession(); }, { stream: "session" });
      return { h, gone };
    };
    const refuse = (s: Src) => { s.readyState = 2; s.onerror!(); };
    const said = async (status: string) => { asked.at(-1)!.answer(status); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
    // rested while hidden, deleted meanwhile: shown, its stream is refused, the server says so: ended, nothing more asked
    const { h, gone } = make();
    h.openSession("7");
    h.vis(true);
    h.hub.park();
    h.vis(false);
    refuse(h.p.sources.at(-1)!);
    expect(asked.map((a) => a.id)).toEqual(["7"]);
    await said("missing");
    const n = h.p.sources.length;
    h.tick(120_000);
    expect([gone, h.p.sources.length, asked.length]).toEqual([["/api/sessions/7/events"], n, 1]);
    // a proxy's answer or none: open, made again, asked at each failure
    const b = make();
    b.h.openSession("7");
    for (const [i, status] of ["error", "ok", "login"].entries()) {
      refuse(b.h.p.sources.at(-1)!);
      await said(status);
      b.h.tick(4000);
      expect([status, b.gone, asked.length, b.h.p.sources.length]).toEqual([status, [], i + 1, i + 2]);
    }
    // an answer that comes once the stream was made again, or another session opened: dropped
    for (const other of [false, true]) {
      const c = make();
      c.h.openSession("7");
      refuse(c.h.p.sources[0]!);
      if (other) c.h.openSession("8"); else c.h.tick(1000);
      await said("missing");
      expect([other, c.gone]).toEqual([other, []]);
    }
    // the browser's own retry, a hidden tab, the login form: not asked
    for (const why of ["retry", "hidden", "login"]) {
      const d = make();
      d.h.openSession("7");
      if (why === "hidden") d.h.p.hidden = true;
      if (why === "login") d.h.p.appHidden = true;
      if (why === "retry") d.h.p.sources[0]!.onerror!(); else refuse(d.h.p.sources[0]!);
      expect([why, asked.length]).toEqual([why, 0]);
    }
  });

  test("the list's feed: open while the app shows and no session stream is (a closed one still counts); once; again after it closed", () => {
    const h = page();
    h.p.appHidden = true;
    h.hub.syncList();
    expect(h.p.sources.length).toBe(0);
    h.p.appHidden = false;
    h.hub.syncList();
    h.hub.syncList();
    expect(h.p.sources.length).toBe(1);
    h.hub.list!.close(); // (the browser gave up)
    h.hub.syncList();
    expect([h.p.sources.length, h.p.sources[0]!.readyState, h.hub.list === h.p.sources[1]]).toEqual([2, 2, true]);
    h.openSession("7");
    h.hub.session!.close(); // (closed, still the page's: as `events` closed by showLogin before)
    h.hub.syncList();
    expect(h.hub.list).toBeNull();
    h.hub.closeSession();
    expect(h.hub.session).toBeNull();
    h.hub.syncList();
    expect(h.hub.list!.url).toBe("/api/sessions/events");
    h.p.appHidden = true; // (the login form)
    h.hub.syncList();
    expect(h.hub.list).toBeNull();
  });
});

describe("a stream gone quiet is made again (Stage 6.0f)", () => {
  test("the session's stream: closed, the same session's opens again (with its cursor), the next one watched too", () => {
    const h = page({ resume: () => ({ query: "have=c", take: (m: unknown) => m }) });
    h.openSession("7");
    const first = h.hub.session!;
    first.fire("ping", ping(1000));
    h.tick(2000);
    first.fire("message", "{}"); // (a state, heard)
    h.tick(2000);
    expect(h.p.sources.length).toBe(1);
    h.tick(1000);
    expect([h.p.sources.length, first.readyState, h.hub.session === first, h.hub.session!.url]).toEqual([2, 2, false, "/api/sessions/7/events?have=c"]);
    h.tick(3000); // (the new one heard nothing yet, the period 1 s known: quiet again)
    expect(h.p.sources.length).toBe(3);
  });

  test("the list's feed: closed and opened again", () => {
    const h = page();
    h.hub.syncList();
    const feed = h.hub.list!;
    feed.fire("ping", ping(1000));
    h.tick(3000);
    expect([h.p.sources.length, feed.readyState, h.hub.list === h.p.sources[1]]).toEqual([2, 2, true]);
  });

  test("back from the background with 1.5 periods missed, or online again: made again at once", () => {
    const h = page();
    h.openSession("7");
    h.hub.session!.fire("ping", ping(10_000));
    h.setNow(12_000);
    h.vis(true);
    h.vis(false);
    expect(h.p.sources.length).toBe(1);
    h.setNow(16_000);
    h.vis(false);
    expect(h.p.sources.length).toBe(2);
    h.hub.session!.fire("ping", ping(10_000));
    h.setNow(32_000);
    h.hub.online();
    expect(h.p.sources.length).toBe(3);
  });

  test("a stream no longer the page's (another session, the login form, closed by its owner, none open) is left alone", () => {
    for (const meanwhile of ["replaced", "login", "closed", "none"]) {
      const h = page();
      h.openSession("7");
      const s = h.hub.session!;
      s.fire("ping", ping(1000));
      if (meanwhile === "replaced") h.openSession("8");
      if (meanwhile === "login") h.p.appHidden = true;
      if (meanwhile === "closed") s.close();
      if (meanwhile === "none") h.p.current = null;
      const before = h.p.sources.length;
      h.tick(1000); // (the replacing stream may be made again in time: only 7's are counted)
      expect([meanwhile, h.p.sources.slice(before).filter((x) => x.url.startsWith("/api/sessions/7/")).length]).toEqual([meanwhile, 0]);
    }
  });
});

describe("the session's stream rests while the tab is hidden (Stage 5.7f2)", () => {
  const minute = (h: ReturnType<typeof page>) => [...h.timers.values()].filter((t) => t.ms === 60000).length;
  const runMinute = (h: ReturnType<typeof page>) => { for (const [id, t] of [...h.timers]) if (t.ms === 60000) { h.timers.delete(id); t.f(); } };

  test("a minute hidden: the stream closes and the list's feed opens; shown: the same session's stream opens again (its cursor), once", () => {
    const h = page({ resume: () => ({ query: "have=c&delta=2", take: (m: unknown) => m }) });
    h.openSession("7");
    const s = h.hub.session!;
    h.vis(true);
    const once = minute(h);
    h.vis(true); // (a second hidden event: still one minute)
    expect([once > 0, minute(h)]).toEqual([true, once]); // (the aux registry keeps a minute of its own)
    h.hub.park();
    expect([s.readyState, h.hub.session, h.hub.parked, h.hub.list!.url]).toEqual([2, null, "7", "/api/sessions/events"]);
    const feed = h.hub.list!;
    h.vis(false);
    expect([h.hub.session!.url, h.hub.parked, feed.readyState, h.hub.list]).toEqual(["/api/sessions/7/events?have=c&delta=2", null, 2, null]);
    const n = h.p.sources.length;
    h.vis(false); // (shown again: nothing more)
    expect(h.p.sources.length).toBe(n);
  });

  test("shown before the minute: nothing closes, nothing opens; the minute's timer goes", () => {
    const h = page();
    h.openSession("7");
    h.vis(true);
    h.vis(false);
    expect([minute(h), h.hub.session!.readyState, h.p.sources.length]).toEqual([0, 0, 1]);
  });

  test("the minute up while shown, without a session or a stream: nothing", () => {
    for (const setup of ["shown", "none", "nostream"]) {
      const h = page();
      if (setup !== "none") h.openSession("7");
      h.vis(true);
      if (setup === "shown") h.p.hidden = false; // (shown without the event yet)
      if (setup === "nostream") h.hub.closeSession();
      runMinute(h);
      expect([setup, h.hub.parked, h.hub.list]).toEqual([setup, null, null]);
    }
  });

  test("rested, then another session opened, the session closed or the login form over the app: shown, nothing opens", () => {
    for (const meanwhile of ["open", "close", "login"]) {
      const h = page();
      h.openSession("7");
      h.vis(true);
      runMinute(h);
      if (meanwhile === "open") { h.openSession("8"); h.hub.sessionOpened(); }
      if (meanwhile === "close") { h.p.current = null; h.hub.sessionClosed(); }
      if (meanwhile === "login") h.p.appHidden = true;
      const n = h.p.sources.length;
      h.vis(false);
      expect([meanwhile, h.p.sources.slice(n).filter((x) => x.url.startsWith("/api/sessions/7/")).length]).toEqual([meanwhile, 0]);
    }
  });

  test("a session opened while hidden starts its minute", () => {
    const h = page();
    h.p.hidden = true;
    h.openSession("9");
    h.hub.sessionOpened();
    expect(minute(h)).toBe(1);
    runMinute(h);
    expect([h.hub.parked, h.hub.session, !!h.hub.list]).toEqual(["9", null, true]);
  });
});

describe("the aux streams (D96)", () => {
  test("the hub's registry: at most two (aux_full), the login form closes them, parked with the page and reopened", () => {
    const h = page();
    const got: string[] = [];
    h.hub.aux.auxStream("k", { state: () => {}, closed: (_h: any, why: string) => got.push(why) });
    const a = h.hub.aux.openAux("k", "1"), b = h.hub.aux.openAux("k", "2");
    expect(() => h.hub.aux.openAux("k", "3")).toThrow();
    try { h.hub.aux.openAux("k", "3"); } catch (e: any) { expect(e.code).toBe("aux_full"); }
    expect(h.p.sources.map((s) => s.url.split("?")[0])).toEqual(["/api/sessions/1/events", "/api/sessions/2/events"]);
    h.vis(true);
    runAll(h);
    expect([a.status, b.status]).toEqual(["parked", "parked"]);
    h.vis(false);
    expect(h.p.sources.length).toBe(4);
    h.hub.aux.closeAux("login");
    expect([got, h.hub.aux.auxList()]).toEqual([["login", "login"], []]);
    // (no session / list / both handler is attached to an aux stream)
    h.hub.on("sessions", () => {}, { order: 1 });
    h.hub.aux.openAux("k", "5");
    expect(h.p.sources.at(-1)!.listeners.has("sessions")).toBe(false);
  });
});
function runAll(h: ReturnType<typeof page>) { for (const [id, t] of [...h.timers]) if (t.ms === 60000) { h.timers.delete(id); t.f(); } }

describe("app.js: the page's one hub", () => {
  test("made once at the head, after the registries' App; events and listEvents read its streams; App.onSse / auxStream / openAux are one line each", () => {
    // (Stage 8.8e, D429) the page head (web/core/page-head.ts) makes it with App. (Stage 11.7d, D585) Its lines run in
    // tests/web-page-head.test.ts: "the SSE hub: App.onSse fills its table, window.events / listEvents read its streams" and
    // "the hub's wiring: an aux stream opens with the window's EventSource as it is then; … visibilitychange and online
    // reach it"; the hub's resume (the device cache's DC.stream): tests/e2e.d/device-cache.ts.
    // (Stage 8.9c, D439: the page's calls and names, parsed; the page made in order: tests/web-page-app.test.ts runs it)
    expect(callCount(pageFiles(), /(^|\.)sseHub$/)).toBe(1);
    // nothing else makes a stream or assigns the two names
    const page = names(pageFiles());
    expect(page.news.filter((x) => x === "EventSource")).toEqual(["EventSource"]); // (the head's one)
    expect([...page.chains].filter((c) => /(^|\.)(events|listEvents)\.addEventListener$/.test(c) || /^(window\.)?(events|listEvents)$/.test(c))).toEqual([]); // (read through the getters only)
    for (const gone of ["sseRegistry", "attachSse", "streamWatch", "syncListFeed", "openStream", "auxStreamRegistry"]) expect([gone, mentions(pageFiles(), gone)]).toEqual([gone, false]);
    expect(page.strings.has("streamOpen")).toBe(false); // (the old hook's name)
    expect(["stream-watch.js", "stream-park.js"].filter((f) => existsSync(join(ROOT, "public/app.d", f)))).toEqual([]);
  });

  // (Stage 8.9c, D439) The page's registrations as they run, not their lines: one order per stream (with React's):
  // tests/web-registries.test.ts; the page's handlers (sessions 10, providers 20, title 30 on both streams, logout 40 on
  // each, gone 50 the session's = sessionGone) and its opens and closes (sessionOpen 81 after 80, sessionClose 11, the
  // feed last at sessionClose 190): tests/web-page-app.test.ts "the page's SSE handlers …" and "the hub's opens and
  // closes …"; SESSION's env (the stream last, closeStream, forget, goneNotice, syncList): tests/web-session.test.ts;
  // showLogin (the stream, the login occasion, the app hidden, then the feed): tests/web-frame.test.tsx "a right token: …";
  // the aux streams at login 67: tests/web-page-app.test.ts "login closes every aux stream".
  test("the stream's rest after a minute hidden", () => {
    expect(lib.STREAM_PARK_MS).toBe(60000);
  });
});
