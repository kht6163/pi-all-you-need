// Stage 6.0f (D331; after pi-pocket (MIT) 0.30.0 fdd0bd2a / a305b52e / 0860fde3 / 686bcef5): a stream that goes quiet
// is made again. The server pings each event stream with a named event the page sees (`event: ping`, {"every": ms}),
// at once as it opens and every period after (before: a ": ping" comment every 15 s, which the page never saw), and
// lib.d/stream-watch.js streamWatcher watches each stream the page opens: nothing at all within 10 s, nothing for 2.5
// periods, or back from the background with 1.5 periods missed: its owner makes it again (the open session's with its
// ?have= cursor and the list's feed: the SSE hub, web/core/sse.ts since Stage 8.5c, tests/web-sse.test.ts; the aux
// streams, lib.d/aux-streams.js: tests/ui-aux-streams.test.ts). Here: the server's pings and the watcher on a fake clock
// and source. The browser side (a server stopped with SIGSTOP): tests/e2e.d/stream-watch.ts. Run:
//   bun test tests/stream-watch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { constants as zc, createGunzip } from "node:zlib";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, sseEvents } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { loadLib } from "./helpers/source.ts";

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

  // (Stage 11.9k, D594; src/api-gzip.ts) both streams gzipped for the page's own request, each event flushed as it goes:
  // the first ping and the first state unzip while the stream stays open; another site's request gets it as it is
  test("gzip: the page's streams come gzipped, each event readable at once; another site's stream is not", async () => {
    const c = client(s.base);
    const id = await newSession(c);
    for (const url of [`${s.base}/api/sessions/${id}/events?delta=2`, `${s.base}/api/sessions/events`]) {
      const ac = new AbortController();
      try {
        const r = await fetch(url, { signal: ac.signal, decompress: false, headers: { "accept-encoding": "gzip", "sec-fetch-site": "same-origin" } } as RequestInit);
        expect([url, r.headers.get("content-encoding"), r.headers.get("vary"), r.headers.get("cache-control")]).toEqual([url, "gzip", "Accept-Encoding", "private, no-store, no-transform"]);
        const reader = r.body!.getReader();
        const un = createGunzip();
        let text = "";
        un.on("data", (b: Buffer) => { text += b.toString("utf8"); });
        const want = url.includes("?") ? /\ndata: \{/ : /event: sessions\n/; // a state, or the list's activity
        for (const until = Date.now() + 5000; !want.test(text) && Date.now() < until;) {
          const got = await reader.read();
          expect(got.done).toBe(false);
          await new Promise<void>((done) => un.write(got.value!, () => un.flush(zc.Z_SYNC_FLUSH, () => done())));
        }
        expect([url, text.startsWith("retry: 1000\nevent: ping\n"), want.test(text)]).toEqual([url, true, true]);
      } finally { ac.abort(); }
      const other = await fetch(url, { signal: ac.signal.aborted ? undefined : ac.signal, decompress: false, headers: { "accept-encoding": "gzip", "sec-fetch-site": "cross-site" } } as RequestInit);
      expect([url, other.headers.get("content-encoding")]).toEqual([url, null]);
      await other.body!.cancel();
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
