// Stage 5.7f2 (D304; review R8 P11): the open session's stream rests while the tab is hidden (public/app.d/stream-park.js).
// The fragment runs on a stand-in document, timers and app (its own code as served; openStream and syncListFeed are
// stand-ins that record): a minute hidden closes the stream and opens the list's feed, shown again the same session's
// stream opens by itself; shown before the minute nothing happens; another open, a close or the login form meanwhile
// leave it alone. The browser side: tests/e2e.d/stream-park.ts. Run:
//   bun test tests/ui-stream-park.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, hookFns, libSource, loadLib, publicSource } from "./helpers/source.ts";

function harness() {
  const timers = new Map<number, { f: () => void; ms: number }>();
  let next = 1;
  const listeners: [string, () => void][] = [];
  const hooks: Record<string, ((...a: unknown[]) => void)[]> = {};
  const env: any = {
    document: { hidden: false, addEventListener: (type: string, f: () => void) => listeners.push([type, f]) },
    window: { PiaynLib: { STREAM_PARK_MS: loadLib().STREAM_PARK_MS } },
    App: { on: (name: string, fn: (...a: unknown[]) => void) => { (hooks[name] ??= []).push(fn); } },
    $: (id: string) => (id === "app" ? { hidden: env.appHidden } : null), appHidden: false,
    syncListFeed: () => { env.feeds++; }, feeds: 0, opened: [] as string[], closed: 0,
    setTimeout: (f: () => void, ms: number) => { const id = next++; timers.set(id, { f, ms }); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
  };
  const make = new Function("env", `"use strict";
    let current = null, events = null;
    const { document, window, App, $, syncListFeed, setTimeout, clearTimeout } = env;
    const openStream = (id) => { env.opened.push(id); events = { close() { env.closed++; } }; };
    ${publicSource("app.d/stream-park.js")}
    return { open(id) { current = id; events = { close() { env.closed++; } }; }, set(c, e) { current = c; events = e; }, get: () => ({ current, events }) };`);
  const app = make(env);
  const vis = (hidden: boolean) => { env.document.hidden = hidden; for (const [t, f] of listeners) if (t === "visibilitychange") f(); };
  const run = () => { const all = [...timers.entries()]; timers.clear(); for (const [, t] of all) t.f(); };
  const emit = (name: string, ...a: unknown[]) => { for (const f of hooks[name] ?? []) f(...a); };
  return { env, app, vis, run, emit, timers };
}

describe("the open session's stream rests while the tab is hidden (Stage 5.7f2)", () => {
  test("a minute hidden: the stream closes and the list's feed opens; shown: the same session's stream opens again, once", () => {
    const h = harness();
    h.app.open("7");
    h.vis(true);
    h.vis(true); // (a second hidden event: still one minute)
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([60000]);
    h.run();
    expect([h.env.closed, h.env.feeds, h.app.get().events]).toEqual([1, 1, null]);
    h.vis(false);
    expect(h.env.opened).toEqual(["7"]);
    expect(h.app.get().events).not.toBeNull();
    h.vis(false); // (shown again: nothing more)
    expect(h.env.opened).toEqual(["7"]);
  });

  test("shown before the minute: nothing closes, nothing opens; the minute's timer goes", () => {
    const h = harness();
    h.app.open("7");
    h.vis(true);
    h.vis(false);
    expect([h.timers.size, h.env.closed, h.env.feeds, h.env.opened]).toEqual([0, 0, 0, []]);
  });

  test("the minute up while shown, without a session or a stream: nothing", () => {
    for (const setup of ["shown", "none", "nostream"]) {
      const h = harness();
      if (setup !== "none") h.app.open("7");
      h.vis(true);
      if (setup === "shown") h.env.document.hidden = false; // (shown without the event yet)
      if (setup === "nostream") h.app.set("7", null);
      h.run();
      expect([setup, h.env.closed, h.env.feeds]).toEqual([setup, 0, 0]);
    }
  });

  test("rested, then another session opened, the session closed or the login form over the app: shown, nothing opens", () => {
    for (const meanwhile of ["open", "close", "login"]) {
      const h = harness();
      h.app.open("7");
      h.vis(true);
      h.run();
      if (meanwhile === "open") { h.app.open("8"); h.emit("sessionOpen", "8"); }
      if (meanwhile === "close") { h.app.set(null, null); h.emit("sessionClose", "7"); }
      if (meanwhile === "login") h.env.appHidden = true;
      h.vis(false);
      expect([meanwhile, h.env.opened]).toEqual([meanwhile, []]);
    }
  });

  test("a session opened while hidden starts its minute", () => {
    const h = harness();
    h.env.document.hidden = true;
    h.app.open("9");
    h.emit("sessionOpen", "9");
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([60000]);
    h.run();
    expect([h.env.closed, h.env.feeds]).toEqual([1, 1]);
  });

  test("registrations: sessionOpen 81 (after 80 closes the old stream), sessionClose 11; the aux streams' minute, shared", () => {
    const app = appSource();
    expect(app).toContain('App.on("sessionOpen", () => { streamParked = null; if (document.hidden && streamParkTimer == null) streamParkTimer = setTimeout(streamPark, STREAM_PARK_MS); }, 81);');
    expect(app).toContain('App.on("sessionClose", () => { streamParked = null; }, 11);');
    const open = hookFns(app, "sessionOpen");
    expect(open.findIndex((f) => f.startsWith("() => { if (events) events.close();"))).toBeLessThan(open.findIndex((f) => f.startsWith("() => { streamParked = null;")));
    expect(app).toContain('document.addEventListener("visibilitychange", streamParkVisibility);');
    expect(loadLib().STREAM_PARK_MS).toBe(60000);
    expect(libSource()).toContain("parkMs = env.parkMs ?? STREAM_PARK_MS;");
    // it opens the stream with openStream only (not openSession: no sessionOpen, the page as it is)
    expect(publicSource("app.d/stream-park.js")).not.toContain("openSession(");
  });
});
