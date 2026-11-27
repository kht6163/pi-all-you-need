// Stage 3.0r: the server-sent events' handlers. lib.js sseRegistry runs (order, streams, bad registrations, attach); the
// two places a stream opens (openSession: the session stream, syncListFeed: the list's own feed) only attach the
// registry (App.attachSse), and every handler is a one-line top-level App.onSse(...) next to its feature. Each stream
// still listens to the events it listened to before the registry, with the same handlers, attached in the same order:
// checked as ordered subsequences, so a feature that registers a handler (at a free order) does not touch this file.
// Browser-less; tests/e2e.test.ts registers handlers from a fragment and sees them run on both streams.
import { describe, expect, test } from "bun:test";
import { SSE_LINE, appSource, between, fnBody, loadLib, missingFrom, sseAttached, sseFns, sseRegs } from "./helpers/source.ts";

const lib = loadLib();
const app = appSource();

/** A stand-in EventSource: what was added, in order. */
const source = () => {
  const added: [string, Function][] = [];
  return { added, addEventListener: (event: string, fn: Function) => added.push([event, fn]) };
};

describe("sseRegistry", () => {
  test("attaches by order, not by registration; equal orders in registration order; default stream both, order 50", () => {
    const r = lib.sseRegistry();
    const f = (name: string) => Object.assign(() => name, { label: name });
    r.onSse("a", f("a30"), { stream: "both", order: 30 });
    r.onSse("b", f("b10"), { order: 10 });
    r.onSse("a", f("a50"));
    r.onSse("c", f("c30-list"), { stream: "list", order: 30 });
    r.onSse("a", f("a5-session"), { stream: "session", order: 5 });
    r.onSse("a", f("a30b"), { order: 30 });
    const s = source(), l = source();
    r.attachSse(s, "session");
    r.attachSse(l, "list");
    const names = (x: ReturnType<typeof source>) => x.added.map(([e, fn]) => `${e}:${(fn as any).label}`);
    expect(names(s)).toEqual(["a:a5-session", "b:b10", "a:a30", "a:a30b", "a:a50"]);
    expect(names(l)).toEqual(["b:b10", "a:a30", "c:c30-list", "a:a30b", "a:a50"]);
    expect(r.sseHandlers("list").map((h: any) => [h.event, h.order])).toEqual([["b", 10], ["a", 30], ["c", 30], ["a", 30], ["a", 50]]);
    // the very function is added (a handler gets the event itself)
    expect(s.added[0]![1]).toBe(r.sseHandlers("session")[0].fn);
  });

  test("an event may have many handlers; a stream attaches what was registered when it opens", () => {
    const r = lib.sseRegistry();
    r.onSse("x", () => 1, { order: 1 });
    r.onSse("x", () => 2, { order: 1 });
    const early = source();
    r.attachSse(early, "session");
    r.onSse("y", () => 3, { stream: "session", order: 0 });
    const late = source();
    r.attachSse(late, "session");
    expect([early.added.map((a) => a[0]), late.added.map((a) => a[0])]).toEqual([["x", "x"], ["y", "x", "x"]]);
  });

  test("bad events, handlers, streams and orders throw; nothing is registered by them", () => {
    const r = lib.sseRegistry();
    expect(() => r.onSse("", () => {})).toThrow("non-empty string");
    expect(() => r.onSse(undefined, () => {})).toThrow("non-empty string");
    expect(() => r.onSse("a", null)).toThrow("sse a: not a function");
    expect(() => r.onSse("a", () => {}, { stream: "all" })).toThrow("sse a: unknown stream all");
    expect(() => r.onSse("a", () => {}, { order: NaN })).toThrow("sse a: order must be a number");
    expect(() => r.onSse("a", () => {}, { order: "1" })).toThrow("sse a: order must be a number");
    expect(() => r.attachSse(source(), "both")).toThrow("unknown stream both");
    expect(() => r.sseHandlers("nope")).toThrow("unknown stream nope");
    expect([r.sseHandlers("session"), r.sseHandlers("list")]).toEqual([[], []]);
  });
});

describe("app.js registrations", () => {
  test("every App.onSse( is a one-line top-level registration, after App gets the registry; one order per stream", () => {
    const all = app.split("\n").filter((l) => l.includes("App.onSse(") && !/^\s*(\/\/|\/\*|\*)/.test(l)); // (comments left out)
    expect(sseRegs(app).length).toBe(all.length); // none the parser would miss (indented, split over lines, ...)
    const made = app.indexOf("\nObject.assign(App, window.PiaynLib.sseRegistry());\n");
    expect(made).toBeGreaterThan(app.indexOf("const App = window.PiaynLib.hookRegistry("));
    expect(app.search(SSE_LINE)).toBeGreaterThan(made);
    expect(app.split("sseRegistry(").length).toBe(2);
    for (const stream of ["session", "list"]) {
      const orders = sseRegs(app).filter((r) => r.stream === stream || r.stream === "both").map((r) => r.order);
      expect([stream, new Set(orders).size]).toEqual([stream, orders.length]); // the order never depends on where a line sits
    }
  });

  test("the streams only attach the registry: no addEventListener on them, their own message / error handlers stay", () => {
    // (Stage 5.7r: openSession's stream is openStream, which it calls last)
    const o = fnBody(app, "openStream"), l = fnBody(app, "syncListFeed");
    expect(fnBody(app, "openSession").trimEnd().endsWith("\n  openStream(id);")).toBe(true);
    expect(app).not.toMatch(/\b(events|listEvents)\.addEventListener\(/);
    // session stream: the state messages first, then the registry, then the list's feed closes (this stream carries it)
    // (Stage 4.5c: what the tab kept goes in the URL, and "sessionStream"'s take sees each state first)
    expect(o).toContain("events = new EventSource(`/api/sessions/${id}/events${have}`);\n  events.onmessage = (ev) => { const s = via ? via.take(JSON.parse(ev.data)) : JSON.parse(ev.data); if (s) render(s); };\n  App.attachSse(events, \"session\");");
    expect(o.indexOf('App.attachSse(events, "session");')).toBeLessThan(o.indexOf("  syncListFeed(); // (closes the list's own feed"));
    expect(o.indexOf("  syncListFeed(); // (closes the list's own feed")).toBeLessThan(o.indexOf("events.onerror = async () => {"));
    expect(o).toContain('setStatus("status.reconnecting", false);');
    expect(l).toContain('listEvents = new EventSource("/api/sessions/events");\n  App.attachSse(listEvents, "list");\n  listEvents.onerror = async () => {');
    // (Stage 6.0f) each emits "streamOpen" last, its handlers set: the stream watched (app.d/stream-watch.js)
    expect(o.trimEnd().endsWith('\n  App.emit("streamOpen", events, "session"); // (Stage 6.0f: watched, app.d/stream-watch.js)')).toBe(true);
    expect(l.trimEnd().endsWith('\n  App.emit("streamOpen", listEvents, "list"); // (Stage 6.0f: watched, app.d/stream-watch.js)')).toBe(true);
  });

  test("each stream listens to the events it did before the registry, with the same handlers, in the same order", () => {
    // the session stream: sessions, (the list's feed closed,) providers, title, logout, gone; the list's feed: the same
    // four but its own logout, and no gone (it is no session's)
    const want = {
      session: [
        ["sessions", "(ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} }"],
        ["providers", "(ev) => onSignInChange(ev.data)"],
        ["title", "(ev) => onTitleEvent(ev.data)"],
        ["logout", "() => { events.close(); showLogin(); }"],
        ["gone", "sessionGone"],
      ],
      list: [
        ["sessions", "(ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} }"],
        ["providers", "(ev) => onSignInChange(ev.data)"],
        ["title", "(ev) => onTitleEvent(ev.data)"],
        ["logout", "() => { if (listEvents) listEvents.close(); listEvents = null; showLogin(); }"],
      ],
    } as const;
    for (const stream of ["session", "list"] as const) {
      const got = sseAttached(app, stream).map((h) => [h.event, h.fn]);
      expect([stream, missingFrom(got, want[stream] as unknown as string[][], (a, b) => a[0] === b[0] && a[1] === b[1])]).toEqual([stream, []]);
    }
    // one logout per stream (each closes its own stream), gone only on the session's
    for (const ev of ["logout", "gone"]) expect([ev, sseFns(app, "list", ev).length, sseFns(app, "session", ev).length]).toEqual([ev, ev === "logout" ? 1 : 0, 1]);
  });

  test("each registration sits next to its feature's code", () => {
    const next = (fn: string, line: string) => expect(app.slice(app.indexOf(`function ${fn}(`)).startsWith(fnBody(app, fn) + "\n}\n" + line)).toBe(true);
    const line = (event: string, stream: string) => sseRegs(app).find((r) => r.event === event && r.stream === stream)!.line;
    next("onActivity", line("sessions", "both"));
    next("onTitleEvent", line("title", "both"));
    next("onSignInChange", line("providers", "both"));
    next("syncListFeed", line("logout", "list"));
    next("openStream", line("logout", "session")); // (openSession's stream, Stage 5.7r)
    next("sessionGone", line("gone", "session"));
    // the deleted session's handler: forgets it (no login form), or brings the list's feed back with none open
    const gone = fnBody(app, "sessionGone");
    expect(gone).toContain('if (id) { forgetSession(id); if (id !== deleting) notice(() => t("session.deleted")); }');
    expect(gone).toContain("else syncListFeed();");
    expect(between(app, "function sessionGone() {")).not.toContain("showLogin");
  });
});
