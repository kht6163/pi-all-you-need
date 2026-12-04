// Stage 8.5c (D423): the page's SSE hub (web/lib/sse-hub.ts, PiaynLib.sseHub; typed: web/core/sse.ts), on a fake browser (EventSource, clock, visibility):
// the handlers' table (Stage 3.0r: order, streams, bad registrations, one listener per event on the real source, a
// throwing handler, the table as it was when the stream opened), the open session's stream (the device cache's query
// and take, drawn states, the list's feed closed, an error), the list's feed (open exactly while the app shows and no
// session stream is), a stream gone quiet made again (Stage 6.0f, D331; was app.d/stream-watch.js), the session's
// stream resting while the tab is hidden (Stage 5.7f2, D304; was app.d/stream-park.js), the aux streams (D96: at most
// two, closed for the login form, parked with the page), then app.js's wiring. Browser-less; the browser side:
// tests/e2e.d/{stream-watch,stream-park,aux-streams,device-cache,session-gone,peek,pip}.ts and tests/e2e.test.ts.
import { describe, expect, test } from "bun:test";
import { sseHub } from "../web/core/sse.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, between, fnBody, headSource, hookFns, loadLib, overlayRegs, publicSource, sseRegs, sessionsSource } from "./helpers/source.ts";

const lib = loadLib();
const app = appSource();

type Src = {
  url: string; readyState: number; onmessage: ((ev: any) => void) | null; onerror: (() => unknown) | null;
  listeners: Map<string, Function[]>; addEventListener(e: string, f: Function): void; removeEventListener(e: string, f: Function): void;
  fire(e: string, data?: string): void; close(): void;
};
const ping = (every: unknown = 1000) => JSON.stringify({ every });

/** A fake page around one hub: sources made, a clock (tick runs due timers in time order), document and app state. */
function page(opts: { resume?: (id: string) => any } = {}) {
  const sources: Src[] = [];
  let now = 0, next = 1;
  const timers = new Map<number, { at: number; f: () => void; ms: number }>();
  const p = {
    hidden: false, appHidden: false, current: null as string | null,
    states: [] as unknown[], downs: 0, auth: 0, sources,
  };
  const open = (url: string): Src => {
    const s: Src = {
      url, readyState: 0, onmessage: null, onerror: null, listeners: new Map(),
      addEventListener(e, f) { (s.listeners.get(e) ?? s.listeners.set(e, []).get(e)!).push(f); },
      removeEventListener(e, f) { const l = s.listeners.get(e); if (l && l.includes(f)) l.splice(l.indexOf(f), 1); },
      fire(e, data) {
        const ev = { type: e, data, target: s };
        if (e === "message") s.onmessage?.(ev);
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
    resume: opts.resume ?? (() => null), state: (s) => { p.states.push(s); }, down: () => { p.downs++; }, authCheck: () => { p.auth++; },
    probe: () => new Promise(() => {}),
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
    // (Stage 8.8e, D429) the page head (web/core/page-head.ts) makes it, with App, before app.js's first line; behaviour:
    // tests/web-page-head.test.ts
    const head = headSource(), made = head.indexOf("\n  const hub = L.sseHub({\n");
    expect(made).toBeGreaterThan(head.indexOf("\n  const App: any = L.hookRegistry(["));
    expect(head.split("sseHub(").length).toBe(2);
    expect(app.split("sseHub(").length).toBe(2); // (appSource holds the head since Stage 8.8m)
    expect(app.indexOf("} = pageHead({")).toBeLessThan(app.indexOf("const S = pageSessions({")); // (web/core/page/app.ts: the head first)
    expect(head).toContain("    open: (url: string) => new EventSource(url),\n"); // (a page that replaced window.EventSource gets its own)
    expect(app).toContain("resume: (id) => DC.stream(id),"); // (Stage 8.6b: the device cache, web/core/device-cache.ts)
    expect(head).toContain('Object.defineProperty(window, "events", { get: () => hub.session, configurable: true });');
    expect(head).toContain('Object.defineProperty(window, "listEvents", { get: () => hub.list, configurable: true });');
    expect(head).toContain("App.onSse = (event: string, fn: Function, opts: unknown) => hub.on(event, fn, opts);");
    expect(head).toContain("App.auxStream = (kind: string, spec: unknown) => hub.aux.auxStream(kind, spec);");
    expect(head).toContain("App.openAux = (kind: string, id: string) => hub.aux.openAux(kind, id);");
    expect(head).toContain('document.addEventListener("visibilitychange", () => hub.visibility());');
    expect(head).toContain('addEventListener("online", () => hub.online());');
    // nothing else makes a stream or assigns the two names
    expect(app.split("new EventSource(").length).toBe(2); // (the head's one: appSource holds it since Stage 8.8m)
    expect(app).not.toMatch(/\b(events|listEvents) = /);
    expect(app).not.toMatch(/\b(events|listEvents)\.addEventListener\(/);
    for (const gone of ["sseRegistry(", "attachSse", "streamWatch", "syncListFeed", "openStream", '"streamOpen"', "auxStreamRegistry("]) expect([gone, app.includes(gone)]).toEqual([gone, false]);
    expect(() => publicSource("app.d/stream-watch.js")).toThrow();
    expect(() => publicSource("app.d/stream-park.js")).toThrow();
  });

  test("every App.onSse( is a one-line top-level registration after the hub; one order per stream", () => {
    const all = app.split("\n").filter((l) => l.includes("App.onSse(") && !/^\s*(\/\/|\/\*|\*)/.test(l));
    expect(sseRegs(app).length).toBe(all.length);
    for (const stream of ["session", "list"]) {
      const orders = sseRegs(app).filter((r) => r.stream === stream || r.stream === "both").map((r) => r.order);
      expect([stream, new Set(orders).size]).toEqual([stream, orders.length]);
    }
  });

  test("the page's handlers: sessions, providers, title (both), logout per stream (each closes its own), gone (the session's)", () => {
    const line = (event: string, stream: string) => sseRegs(app).filter((r) => r.event === event && r.stream === stream).map((r) => [r.fn, r.order]);
    expect(line("sessions", "both")[0]).toEqual(["(ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} }", 10]);
    expect(line("providers", "both")).toEqual([["(ev) => onSignInChange(ev.data)", 20]]);
    expect(line("title", "both")).toEqual([["(ev) => onTitleEvent(ev.data)", 30]]);
    expect(line("logout", "session")).toEqual([["() => { hub.session?.close(); showLogin(); }", 40]]);
    expect(line("logout", "list")).toEqual([["() => { hub.closeList(); showLogin(); }", 40]]);
    expect(line("gone", "session")).toEqual([["sessionGone", 50]]);
    expect(line("gone", "list")).toEqual([]);
    // (Stage 8.6a, D424: web/core/session.ts gone — the stream closed, forgotten or the feed, the lists: tests/web-session.test.ts)
    expect(fnBody(sessionsSource(), "sessionGone")).toContain("SESSION().gone();"); // (Stage 8.8j: web/core/page/sessions.ts)
    const env = between(app, "const SESSION: any = pageSession({", "\n  } as any);\n");
    for (const w of ["closeStream: () => hub.closeSession(),", "forget: (id: string) => forgetSession(id),", 'goneNotice: (id: string) => { if (id !== deletingNow()) notice(() => I18N.t("session.deleted")); }', "syncList: () => hub.syncList(),"]) expect(env).toContain(w);
  });

  test("the page's opens and closes: openSession ends with the hub's stream; the rest at sessionOpen 81 (after 80 closes the old one), sessionClose 11; the feed at sessionClose 190, last", () => {
    expect(between(app, "const SESSION: any = pageSession({", "\n  } as any);\n")).toContain("stream: (id: string) => hub.openSession(id),"); // (session.ts open: the stream last, tests/web-session.test.ts)
    const open = hookFns(app, "sessionOpen");
    expect(open.indexOf("() => hub.sessionOpened()")).toBeGreaterThan(open.findIndex((f) => f.startsWith("() => { hub.session?.close();")));
    expect(app).toContain('  App.on("sessionOpen", () => hub.sessionOpened(), 81);');
    expect(app).toContain('App.on("sessionClose", () => hub.sessionClosed(), 11);');
    expect(hookFns(app, "sessionClose").at(-1)).toBe("() => hub.syncList()");
    // (showLogin: web/features/frame/login.ts since Stage 8.7i — the stream, the login occasion, the app hidden, then the feed)
    expect(fnBody(readFileSync(join(ROOT, "web", "features", "frame", "login.ts"), "utf8"), "showLogin")).toMatch(/L\(\)\.closeStream\?\.\(\);\n  L\(\)\.closeOverlays\?\.\("login"\);\n  const app = \$\("app"\);\n  if \(app\) app\.hidden = true;\n  L\(\)\.syncList\?\.\(\);/);
    expect(readFileSync(join(ROOT, "web", "core", "page", "lent.ts"), "utf8")).toContain("closeStream: () => { hub.session?.close(); }, syncList: () => hub.syncList(),");
    const reg = overlayRegs(app).find((r) => r.name === "aux-streams");
    expect(reg && [reg.close, reg.closeOn]).toEqual(['() => App.closeAux("login")', { login: 67 }]);
    expect(lib.STREAM_PARK_MS).toBe(60000);
  });
});
