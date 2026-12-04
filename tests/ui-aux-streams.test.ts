// Stage 3.3d (D96): auxiliary session streams. lib.d/aux-streams.js auxStreamRegistry runs against a fake browser
// (EventSource, timers, visibility, the GET /state probe): declaring kinds, opening (idempotent, the cap), routing (a
// stream's states only to its kind's `state`; the main streams' broadcasts not listened to), the lifecycle (gone,
// logout, a retrying error, a hard failure probed and backed off, parked while hidden, woken), closing; then app.js's
// lines to the SSE hub's registry (Stage 8.5c, web/core/sse.ts; they touch nothing of the main view). Browser-less; tests/e2e.d/aux-streams.ts
// streams a second session in Chrome.
import { describe, expect, spyOn, test } from "bun:test";
import { appSource, headSource, loadLib, overlayNames, overlayRegs } from "./helpers/source.ts";

const lib = loadLib();
const app = appSource();

type Src = {
  url: string; readyState: number; closed: boolean; listeners: Map<string, Function[]>;
  onmessage: ((ev: { data: string }) => void) | null; onerror: (() => void) | null;
  addEventListener(event: string, fn: Function): void; close(): void;
  fire(event: string, data?: string): void; fail(readyState: number): void;
};

/**
 * A fake browser for one registry: sources made, a timer queue run by tick(ms), a settable probe answer and visibility.
 * `watch` (Stage 6.0f): the page's stream watcher (lib.d/stream-watch.js) on the same clock.
 */
function fakeEnv(opts: { max?: number; parkMs?: number; watch?: boolean } = {}) {
  const sources: Src[] = [];
  let now = 0, nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const probes: { id: string; resolve: (s: string) => void }[] = [];
  const reported: unknown[][] = [];
  const env = {
    hiddenNow: false,
    open(url: string): Src {
      const s: Src = {
        url, readyState: 0, closed: false, listeners: new Map(), onmessage: null, onerror: null,
        addEventListener(event, fn) { (s.listeners.get(event) ?? s.listeners.set(event, []).get(event)!).push(fn); },
        close() { s.closed = true; s.readyState = 2; },
        fire(event, data) {
          if (event === "message") s.onmessage?.({ data: data ?? "" });
          else for (const fn of s.listeners.get(event) ?? []) fn({ type: event, data });
          if (event === "open") s.readyState = 1;
        },
        fail(readyState) { s.readyState = readyState; s.onerror?.(); },
      };
      sources.push(s);
      return s;
    },
    probe: (id: string) => new Promise<string>((resolve) => probes.push({ id, resolve })),
    later(fn: () => void, ms: number) { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
    clear(id: number) { timers.delete(id); },
    hidden: () => env.hiddenNow,
    report: (...a: unknown[]) => { reported.push(a); },
    now: () => now,
    ...opts,
    watch: undefined as unknown,
  };
  if (opts.watch) env.watch = lib.streamWatcher(env).watch;
  /** Moves the clock by `ms`, running the timers that come due, in time order. */
  const tick = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  /** Delays of the pending timers, from now. */
  const pending = () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { env, sources, tick, pending, probes, reported, settle, last: () => sources[sources.length - 1]! };
}

/** A registry with kind `k` declared; `seen` gets every callback as text. */
function withKind(opts: { max?: number; parkMs?: number; watch?: boolean } = {}, extra: Record<string, unknown> = {}) {
  const f = fakeEnv(opts);
  const reg = lib.auxStreamRegistry(f.env);
  const seen: string[] = [];
  reg.auxStream("k", {
    state: (s: any, h: any) => seen.push(`state:${h.id}:${JSON.stringify(s)}`),
    open: (h: any) => seen.push(`open:${h.id}`),
    down: (h: any) => seen.push(`down:${h.id}:${h.status}`),
    closed: (h: any, why: string) => seen.push(`closed:${h.id}:${why}`),
    ...extra,
  });
  return { ...f, reg, seen };
}

describe("auxStreamRegistry: declaring a kind", () => {
  test("bad kinds, specs, callbacks and on-events throw and register nothing; a kind twice throws", () => {
    const { reg } = withKind();
    const state = () => {};
    for (const kind of ["", "Pip", "a b", "1x", "x".repeat(33), undefined]) expect(() => reg.auxStream(kind, { state })).toThrow("the kind must be");
    expect(() => reg.auxStream("k", { state })).toThrow("aux stream k: registered twice");
    expect(() => reg.auxStream("s1", {})).toThrow("aux stream s1: state must be a function");
    expect(() => reg.auxStream("s1", undefined)).toThrow("state must be a function");
    for (const c of ["open", "down", "closed"]) expect(() => reg.auxStream("s1", { state, [c]: 1 })).toThrow(`aux stream s1: ${c} must be a function`);
    // ("ping": the layer's since Stage 6.0f, the server's ping the stream watch hears)
    for (const ev of ["message", "open", "error", "gone", "logout", "ping", ""]) expect(() => reg.auxStream("s1", { state, on: { [ev]: () => {} } })).toThrow("is not allowed");
    expect(() => reg.auxStream("s1", { state, on: { note: 1 } })).toThrow("on.note must be a function");
    expect(() => reg.auxStream("s1", { state, on: [] })).toThrow("on must be an object");
    // none of the refused ones was registered: the name is still free, and opening it before throws
    expect(() => reg.openAux("s1", 1)).toThrow("aux stream s1: not registered");
    reg.auxStream("s1", { state, on: { note: () => {} } });
    expect(() => reg.openAux("s1", 1)).not.toThrow();
  });
});

describe("auxStreamRegistry: opening and routing", () => {
  test("unknown kind and bad ids open nothing; a stream listens to its lifecycle events only (not the main streams' broadcasts)", () => {
    const { reg, sources, pending } = withKind({}, { on: { note: () => {} } });
    expect(() => reg.openAux("nope", 7)).toThrow("aux stream nope: not registered");
    for (const id of ["7a", "", "1".repeat(16), null, undefined, "-1"]) expect(() => reg.openAux("k", id)).toThrow("bad session id");
    expect(sources.length).toBe(0);
    const h = reg.openAux("k", 7);
    expect([sources.length, sources[0]!.url, h.kind, h.id, h.status]).toEqual([1, "/api/sessions/7/events?delta=2", "k", "7", "connecting"]);
    const s = sources[0]!;
    expect([typeof s.onmessage, typeof s.onerror]).toEqual(["function", "function"]);
    expect([...s.listeners.keys()]).toEqual(["open", "gone", "logout", "note"]);
    for (const ev of ["sessions", "providers", "title", "extensions", "message", "error"]) expect([ev, s.listeners.has(ev)]).toEqual([ev, false]); // the isolation pin
    expect(pending()).toEqual([]); // a visible tab arms no park timer
  });

  test("states go to the kind's state with the handle; bad JSON is dropped; open once; a named event to its on handler", () => {
    const pings: string[] = [];
    const { reg, last, seen } = withKind({}, { on: { note: (ev: any, h: any) => pings.push(`${h.id}:${ev.data}`) } });
    const h = reg.openAux("k", "12");
    const s = last();
    s.fire("open");
    expect(h.status).toBe("open");
    s.fire("message", '{"items":[1]}');
    s.fire("message", "{not json");
    s.fire("note", "p");
    expect(seen).toEqual(["open:12", 'state:12:{"items":[1]}']);
    expect(pings).toEqual(["12:p"]);
  });

  test("(Stage 5.7t8, D311) deltas: each later state merged into the connection's last (a push, a growth), so state gets every full state; one that does not fit reconnects at once without deltas, the next connection asks again", async () => {
    const { reg, sources, last, seen, probes, settle, tick } = withKind();
    const h = reg.openAux("k", 4);
    const s = last();
    s.fire("open");
    const first = { busy: true, items: [{ type: "user", text: "q", entryId: 3 }, { type: "assistant", text: "a", live: true }], rev: "x.1" };
    s.fire("message", JSON.stringify(first));
    s.fire("message", JSON.stringify({ busy: true, items: [], rev: "x.2", delta: { base: "x.1", from: 0, to: 1, grow: { key: "text", at: 1, text: "bc" } } }));
    s.fire("message", JSON.stringify({ busy: false, items: [{ type: "assistant", text: "abc", entryId: 4 }], rev: "x.3", delta: { base: "x.2", from: 0, to: 1 } }));
    expect(seen.slice(1)).toEqual([
      `state:4:${JSON.stringify(first)}`,
      `state:4:${JSON.stringify({ busy: true, items: [first.items[0], { type: "assistant", text: "abc", live: true }], rev: "x.2" })}`,
      `state:4:${JSON.stringify({ busy: false, items: [first.items[0], { type: "assistant", text: "abc", entryId: 4 }], rev: "x.3" })}`,
    ]);
    // another base: nothing to state, the stream again at once without deltas (its first message is the whole state)
    s.fire("message", JSON.stringify({ busy: false, items: [], rev: "x.5", delta: { base: "x.4", from: 0, to: 1 } }));
    expect([seen.length, sources.length, s.closed, last().url, h.status]).toEqual([4, 2, true, "/api/sessions/4/events", "connecting"]);
    last().fire("open");
    last().fire("message", JSON.stringify({ busy: false, items: [{ n: 1 }] }));
    expect(seen.at(-1)).toBe('state:4:{"busy":false,"items":[{"n":1}]}');
    // its next connection (a reconnect after a hard failure) asks for deltas again
    last().fail(2);
    probes[0]!.resolve("ok");
    await settle();
    tick(1000);
    expect([sources.length, last().url]).toEqual([3, "/api/sessions/4/events?delta=2"]);
    h.close();
  });

  test("the same kind and id give the same handle (one source); at most max open: aux_full, nothing opened; a close frees a place", () => {
    const { reg, sources } = withKind();
    reg.auxStream("j", { state: () => {} });
    const a = reg.openAux("k", 1);
    expect(reg.openAux("k", "1")).toBe(a);
    const b = reg.openAux("j", 1); // another kind on the same session is another stream
    expect(sources.length).toBe(2);
    let err: any;
    try { reg.openAux("k", 3); } catch (e) { err = e; }
    expect([err?.code, err?.message, sources.length]).toEqual(["aux_full", "aux streams: at most 2 open", 2]);
    b.close();
    expect(reg.openAux("k", 3).id).toBe("3");
    expect(reg.auxList().map((h: any) => `${h.kind}:${h.id}`)).toEqual(["k:1", "k:3"]);
    // a source that cannot be made: the open throws, no place is taken
    const broken = withKind();
    const open = broken.env.open;
    broken.env.open = () => { throw new Error("no EventSource"); };
    expect(() => broken.reg.openAux("k", 1)).toThrow("no EventSource");
    broken.env.open = open;
    expect(broken.reg.auxList()).toEqual([]);
    // a max of 1
    const one = withKind({ max: 1 });
    one.reg.openAux("k", 1);
    expect(() => one.reg.openAux("k", 2)).toThrow("at most 1 open");
  });
});

describe("auxStreamRegistry: lifecycle", () => {
  test("gone and logout close the source at once, report closed once, free the handle; later events and close() do nothing", () => {
    for (const why of ["gone", "logout"]) {
      const { reg, last, seen } = withKind();
      const h = reg.openAux("k", 5);
      const s = last();
      s.fire("open");
      s.fire(why);
      expect([s.closed, h.status, reg.auxList().length]).toEqual([true, "closed", 0]);
      s.fire("message", "{}");
      s.fire(why);
      h.close();
      expect(seen).toEqual(["open:5", `closed:5:${why}`]);
      // the same session again: a new handle and source
      expect(reg.openAux("k", 5)).not.toBe(h);
    }
  });

  test("an error while the browser retries (CONNECTING): down once per outage, no probe; open resets", () => {
    const { reg, last, seen, probes, sources } = withKind();
    const h = reg.openAux("k", 5);
    const s = last();
    s.fire("open");
    s.fail(0);
    s.fail(0);
    expect([h.status, probes.length, sources.length, s.closed]).toEqual(["down", 0, 1, false]);
    s.fire("open");
    s.fail(0);
    expect(seen).toEqual(["open:5", "down:5:down", "open:5", "down:5:down"]);
  });

  test("a hard failure (CLOSED) asks the probe: login and missing end the stream", async () => {
    for (const [answer, why] of [["login", "login"], ["missing", "gone"]]) {
      const { reg, last, seen, probes, settle, sources } = withKind();
      const h = reg.openAux("k", 9);
      last().fail(2);
      expect([h.status, probes.map((p) => p.id), last().closed]).toEqual(["down", ["9"], true]);
      probes[0]!.resolve(answer);
      await settle();
      expect([h.status, sources.length, seen]).toEqual(["closed", 1, ["down:9:down", `closed:9:${why}`]]);
    }
  });

  test("a hard failure otherwise reopens after 1 s, 2 s, 4 s ... capped at 30 s; open resets the step; a rejected probe counts as error", async () => {
    const { reg, last, seen, probes, settle, sources, tick, pending } = withKind();
    reg.openAux("k", 4);
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      last().fail(2);
      if (i === 3) probes[i]!.resolve("ok"); else if (i === 5) (probes[i] as any).resolve(Promise.reject(new Error("net"))); else probes[i]!.resolve("error");
      await settle();
      waits.push(pending()[0]!);
      tick(waits[i]!);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    expect(sources.length).toBe(9);
    expect(seen.filter((x) => x.startsWith("down")).length).toBe(1); // one outage
    last().fire("open");
    last().fail(2);
    probes[8]!.resolve("ok");
    await settle();
    expect(pending()).toEqual([1000]);
  });

  test("close() while a backoff waits clears it; a probe answering after the close (or a reopen) is ignored", async () => {
    const a = withKind();
    const h = a.reg.openAux("k", 4);
    a.last().fail(2);
    a.probes[0]!.resolve("ok");
    await a.settle();
    expect(a.pending()).toEqual([1000]);
    h.close();
    a.tick(60000);
    expect([a.sources.length, a.pending(), a.seen]).toEqual([1, [], ["down:4:down", "closed:4:owner"]]);

    const b = withKind();
    const g = b.reg.openAux("k", 4);
    b.last().fail(2);
    g.close("mine");
    b.probes[0]!.resolve("missing"); // late: the handle is already closed
    await b.settle();
    expect(b.seen).toEqual(["down:4:down", "closed:4:mine"]);

    // a reopen meanwhile (parked while the probe waits, shown again): the handle is live, only its seq tells the
    // answer is stale — "missing" must not end the fresh stream, "ok" must not start a backoff that tears it down
    for (const answer of ["missing", "ok"]) {
      const c = withKind({ parkMs: 60000 });
      const k = c.reg.openAux("k", 4);
      c.last().fail(2); // probe pending
      c.env.hiddenNow = true;
      c.reg.auxVisibility();
      c.tick(60000); // parked
      c.env.hiddenNow = false;
      c.reg.auxVisibility(); // reconnected
      expect([k.status, c.sources.length]).toEqual(["connecting", 2]);
      c.probes[0]!.resolve(answer);
      await c.settle();
      expect([k.status, c.sources[1]!.closed, c.pending(), c.seen]).toEqual(["connecting", false, [], ["down:4:down"]]);
    }
  });

  test("hidden for parkMs: every source closes (parked, down once, no closed); shown again: reopened; shown before: nothing", () => {
    const { reg, sources, seen, tick, env } = withKind({ parkMs: 60000 });
    reg.auxStream("j", { state: () => {} });
    const a = reg.openAux("k", 1), b = reg.openAux("j", 2);
    sources[0]!.fire("open");
    sources[1]!.fire("open");
    env.hiddenNow = true;
    reg.auxVisibility();
    tick(59000);
    env.hiddenNow = false;
    reg.auxVisibility(); // a quick tab switch: nothing parked
    tick(60000);
    expect([sources.length, a.status, b.status]).toEqual([2, "open", "open"]);
    env.hiddenNow = true;
    reg.auxVisibility();
    reg.auxVisibility(); // (armed once)
    tick(60000);
    expect([sources[0]!.closed, sources[1]!.closed, a.status, b.status]).toEqual([true, true, "parked", "parked"]);
    expect(seen).toEqual(["open:1", "down:1:parked"]);
    reg.auxWake(); // back online while still hidden: stays parked
    expect(sources.length).toBe(2);
    env.hiddenNow = false;
    reg.auxVisibility();
    expect([sources.length, sources[2]!.url, sources[3]!.url, a.status, b.status]).toEqual([4, "/api/sessions/1/events?delta=2", "/api/sessions/2/events?delta=2", "connecting", "connecting"]);
    sources[2]!.fire("open");
    expect(seen).toEqual(["open:1", "down:1:parked", "open:1"]);
  });

  test("opening in a hidden tab arms the park timer; auxWake during a backoff reopens at once, the step kept", async () => {
    const h1 = withKind({ parkMs: 60000 });
    h1.env.hiddenNow = true;
    const p = h1.reg.openAux("k", 1);
    expect(h1.pending()).toEqual([60000]);
    h1.tick(60000);
    expect([p.status, h1.sources[0]!.closed]).toEqual(["parked", true]);

    const w = withKind();
    w.reg.openAux("k", 1);
    w.last().fail(2);
    w.probes[0]!.resolve("error");
    await w.settle();
    expect(w.pending()).toEqual([1000]);
    w.reg.auxWake();
    expect([w.sources.length, w.pending()]).toEqual([2, []]);
    w.last().fail(2);
    w.probes[1]!.resolve("error");
    await w.settle();
    expect(w.pending()).toEqual([2000]); // the step went on (no open in between)
  });

  test("closeAux closes all (or one kind / id) in opening order with its why; a throwing callback is reported, the rest still close", () => {
    const { reg, sources, seen, reported } = withKind();
    reg.auxStream("j", { state: () => {}, closed: () => { throw new Error("boom"); } });
    reg.openAux("j", 1);
    reg.openAux("k", 2);
    reg.closeAux("owner", { kind: "nope" });
    reg.closeAux("owner", { id: 3 });
    expect(reg.auxList().length).toBe(2);
    reg.closeAux("login");
    expect([reg.auxList(), sources.map((s) => s.closed), seen]).toEqual([[], [true, true], ["closed:2:login"]]);
    expect(reported.length).toBe(1);
    expect(String(reported[0]![0])).toBe("aux stream j 1: closed failed");
    expect((reported[0]![1] as Error).message).toBe("boom");
    // by kind
    reg.openAux("j", 1);
    reg.openAux("k", 2);
    reg.closeAux("owner", { kind: "k" });
    expect(reg.auxList().map((h: any) => h.kind)).toEqual(["j"]);
  });

  test("without env.report a throwing state callback goes to console.error; the stream stays open", () => {
    const f = fakeEnv();
    const { report: _, ...env } = f.env;
    const reg = lib.auxStreamRegistry(env);
    reg.auxStream("k", { state: () => { throw new Error("draw failed"); } });
    const h = reg.openAux("k", 1);
    const spy = spyOn(console, "error").mockImplementation(() => {});
    try {
      f.last().fire("open");
      f.last().fire("message", "{}");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0]![0])).toBe("aux stream k 1: state failed");
    } finally { spy.mockRestore(); }
    expect(h.status).toBe("open");
  });
});

// Stage 6.0f (D331): each aux stream is watched as the main ones (lib.d/stream-watch.js, env.watch): quiet 2.5 ping
// periods or nothing in its first 10 s, it is made again (down once, open again); back from the background with 1.5
// periods missed, at once; parked or closed, its watch ends. Without env.watch nothing is watched (as before).
describe("auxStreamRegistry: a stream gone quiet (Stage 6.0f)", () => {
  const ping = (every = 1000) => JSON.stringify({ every });
  test("quiet 2.5 periods: closed and made again (down once, then open); its states heard keep it; nothing at all in 10 s too", () => {
    const { reg, sources, last, seen, tick } = withKind({ watch: true });
    const h = reg.openAux("k", 5);
    const s = last();
    s.fire("open");
    s.fire("ping", ping());
    tick(2000);
    s.fire("message", '{"n":1}'); // (a state: heard)
    tick(2000);
    expect(sources.length).toBe(1);
    tick(1000);
    expect([sources.length, s.closed, h.status, last().url]).toEqual([2, true, "connecting", "/api/sessions/5/events?delta=2"]);
    expect(seen).toEqual(["open:5", 'state:5:{"n":1}', "down:5:down"]);
    last().fire("open");
    expect([h.status, seen.at(-1)]).toEqual(["open", "open:5"]);
    // a new one that hears nothing: quiet again at 2.5 periods (the period known), not only at 10 s
    tick(3000);
    expect(sources.length).toBe(3);
    // with no period known yet (a new registry): only the first-word watch, at 10 s
    const b = withKind({ watch: true });
    b.reg.openAux("k", 6);
    b.tick(9999);
    expect(b.sources.length).toBe(1);
    b.tick(1);
    expect([b.sources.length, b.sources[0]!.closed]).toEqual([2, true]);
  });

  test("shown with 1.5 periods missed: made again at once; parked or closed: its watch ends (no timer left)", () => {
    const { reg, sources, last, tick, env, pending } = withKind({ watch: true, parkMs: 60000 });
    const h = reg.openAux("k", 5);
    last().fire("open");
    last().fire("ping", ping(10_000));
    env.hiddenNow = true;
    reg.auxVisibility();
    // (a frozen page: no timer ran) the clock past 1.5 periods, under the park's minute
    const at = env.now();
    env.now = () => at + 16_000;
    env.hiddenNow = false;
    reg.auxVisibility();
    expect([sources.length, sources[0]!.closed, h.status]).toEqual([2, true, "connecting"]);
    env.now = () => at;
    h.close();
    expect(pending()).toEqual([]);
    const g = reg.openAux("k", 6);
    g.close();
    tick(100_000);
    expect(sources.length).toBe(3);
  });
});

describe("app.js: the hub's aux streams (Stage 8.5c: web/core/sse.ts makes the registry)", () => {
  const code = (s: string) => s.split("\n").filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).map((l) => l.replace(/ \/\/ .*$/, "")).join("\n");
  // (Stage 8.8e, D429) the page head (web/core/page-head.ts) wires them; app.js keeps the login form's overlay line
  const head = headSource(), hs = head.indexOf("\n  App.auxStream = (kind: string, spec: unknown) => hub.aux.auxStream(kind, spec);\n"), he = head.indexOf("\n  const api = pageApi(");
  const start = app.indexOf("window.PiaynLib.pageHead({");
  const end = app.indexOf("\n// Store-backed globals (Stage 8.5a"); // (the main view's variables follow: STORE_VARS, then `let busy = false, ...`)

  test("one line each to the hub's registry, after the hub and before the main view's variables; the browser wired in", () => {
    expect(hs).toBeGreaterThan(head.indexOf("\n  const hub = L.sseHub({\n"));
    expect(he).toBeGreaterThan(hs);
    expect(end).toBeGreaterThan(start);
    expect(app).toContain('probe: (id) => checkSession(id, [], fetchState).then((r) => r.status, () => "error"),');
    const block = code(head.slice(hs, he));
    expect(block).toContain("App.openAux = (kind: string, id: string) => hub.aux.openAux(kind, id);");
    expect(block).toContain("App.closeAux = (why: string, which?: unknown) => hub.aux.closeAux(why, which);");
    expect(block).toContain('document.addEventListener("visibilitychange", () => hub.visibility());');
    expect(block).toContain('addEventListener("online", () => hub.online());');
    // it never touches the main view: no drawing, no hooks, no main stream or list feed
    for (const no of ["render(", "App.emit(", "events", "listEvents", "current", "lastState"]) expect([no, block.includes(no)]).toEqual([no, false]);
  });

  test("the login form closes every aux stream (overlay aux-streams, login 67), there; none opens there", () => {
    const reg = overlayRegs(app).find((r) => r.name === "aux-streams");
    expect(reg && [reg.close, reg.closeOn]).toEqual(['() => App.closeAux("login")', { login: 67 }]);
    expect(app.indexOf(reg!.line)).toBeGreaterThan(start);
    expect(app.indexOf(reg!.line)).toBeLessThan(end);
    expect(overlayNames(app, "login")).toContain("aux-streams");
    expect(code(app.slice(start, end))).not.toContain("App.openAux("); // features open their own streams
  });
});
