// Sidebar row status, tab title and favicon (Stage 2.5c): src/activity.ts (busyConversations over a task graph,
// SessionActivity's busy set / endedAt / coalesced pushes), the lib.js helpers (seen marks with a Map-backed and a
// throwing Storage, rowStatus, applyActivity, activityCounts, tabTitle, faviconFor), the texts in every language, source
// checks of app.js / index.html / app.css, and over HTTP: GET /api/sessions rows carry busy while a session works and
// endedAt after, with the server's `now`; an open session stream gets `event: sessions` for another session's start and
// end, and so does the list's own feed (GET /api/sessions/events, no session open); the favicon variants are served. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp
// PIAYN_HOME and HOME. Run:
//   bun test tests/activity.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { busyConversations, ENDED_FIRST, ENDED_KEEP, PUSH_DELAY_MS, SessionActivity } from "../src/activity.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const LOCALES = (globalThis as any).PiaynLocales;

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-activity-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}
const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("blocked"); }, get length() { throw new Error("blocked"); }, key() { throw new Error("blocked"); } };

const node = (conversationId: number, o: Record<string, unknown> = {}) => ({ id: "x", kind: "generation", conversationId, background: false, abortRequested: false, state: { status: "running", phase: "" }, conversations: [], ...o });
const graph = (...nodes: any[]) => ({ tasks: Object.fromEntries(nodes.map((n, i) => [String(i + 1), n])) });

describe("activity.ts", () => {
  test("busyConversations: non-background tasks' conversations, without the ones a task owns (subagents)", () => {
    expect([...busyConversations(undefined)]).toEqual([]);
    expect([...busyConversations({ tasks: {} })]).toEqual([]);
    const g = graph(node(5), node(5, { kind: "tool" }), node(7, { background: true }), node(9, { conversations: [11] }), node(11));
    expect([...busyConversations(g)].sort()).toEqual(["5", "9"]);
  });
  test("SessionActivity: busy while a task lives, endedAt when it left, coalesced pushes, snapshot and cap", async () => {
    let clock = 1000;
    const a = new SessionActivity(() => clock);
    let listener: (() => void) | undefined, disposed = false;
    const st: any = { value: graph(node(3)), subscribe: (fn: () => void) => { listener = fn; return () => { listener = undefined; }; }, dispose: () => { disposed = true; } };
    a.follow(st); // a run resumed at start counts at once
    expect(a.field("3")).toEqual({ busy: true });
    const events: any[] = [];
    a.onChange((e) => events.push(e));
    st.value = graph(node(3), node(3, { kind: "tool" }));
    listener!(); // same set: nothing to push
    clock = 2000;
    st.value = graph(node(4));
    listener!();
    st.value = graph(node(4), node(6));
    listener!();
    expect(a.field("3")).toEqual({ endedAt: 2000 });
    expect(a.field("4")).toEqual({ busy: true });
    expect(a.field("8")).toEqual({});
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events).toEqual([{ busy: ["4", "6"], ended: { "3": 2000 }, now: 2000 }]); // two changes, one push
    clock = 3000;
    st.value = graph();
    listener!();
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events[1]).toEqual({ busy: [], ended: { "4": 3000, "6": 3000 }, now: 3000 }); // only what ended since
    expect(a.snapshot()).toEqual({ busy: [], ended: { "3": 2000, "4": 3000, "6": 3000 }, now: 3000 });
    // the cap: the oldest endedAt goes first; a stream's first event carries the most recent ENDED_FIRST
    for (let i = 0; i < ENDED_KEEP + 5; i++) { st.value = graph(node(100 + i)); listener!(); }
    st.value = graph(); listener!();
    expect(a.field("3")).toEqual({});
    expect(Object.keys(a.snapshot().ended).length).toBe(ENDED_FIRST);
    expect(a.snapshot().ended[String(100 + ENDED_KEEP + 4)]).toBe(3000);
    a.close();
    expect([listener, disposed]).toEqual([undefined, true]);
  });
});

describe("row status helpers (lib.js)", () => {
  test("seen marks: read, since (stored once), markSeen only moves forward, prune; a refusing Storage never throws", () => {
    const s = new MemStorage();
    expect(UI.seenSince(s)).toBe(null);
    expect(UI.seenSince(s, 500)).toBe(500);
    expect(UI.seenSince(s, 900)).toBe(500); // the first one stays
    const seen = UI.readSeen(s);
    expect(seen).toEqual({});
    expect(UI.markSeen(s, seen, "7", 1200)).toBe(true);
    expect(UI.markSeen(s, seen, "7", 1100)).toBe(false); // an older end does not move it back
    s.setItem("piayn.seen.7", "1500"); // another tab looked later
    expect(UI.markSeen(s, seen, "7", 1300)).toBe(true);
    expect(seen["7"]).toBe(1500);
    expect(UI.markSeen(s, seen, "", 1)).toBe(false);
    expect(UI.markSeen(s, seen, "8", undefined)).toBe(false);
    UI.markSeen(s, seen, "9", 10);
    s.setItem("piayn.seen.bad", "x");
    expect(UI.readSeen(s)).toEqual({ "7": 1500, "9": 10 });
    expect(UI.pruneSeen(s, ["7", null])).toBe(2);
    expect([...s.m.keys()].sort()).toEqual(["piayn.seen.7", "piayn.seenSince"]);
    expect(UI.readSeen(throwing)).toEqual({});
    expect(UI.seenSince(throwing)).toBe(null);
    expect(UI.seenSince(throwing, 42)).toBe(42); // known for this page, not stored
    const mem: any = {};
    expect(UI.markSeen(throwing, mem, "1", 5)).toBe(true);
    expect(mem).toEqual({ "1": 5 });
    expect(UI.pruneSeen(throwing, [])).toBe(0);
    expect(UI.readSeen(null)).toEqual({});
  });
  test("rowStatus: busy first; unread when the run ended after both since and the seen mark", () => {
    expect(UI.rowStatus({ id: "1", busy: true, endedAt: 50 }, {}, 0)).toBe("busy");
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, {}, 10)).toBe("unread");
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, { "1": 50 }, 10)).toBe("");
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, {}, 60)).toBe(""); // ended before this browser first asked
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, {}, null)).toBe(""); // since unknown: nothing unread
    expect(UI.rowStatus({ id: "1" }, {}, 0)).toBe("");
    expect(UI.rowStatus(undefined, {}, 0)).toBe("");
  });
  test("applyActivity: patches every list's row, reports ids no row holds", () => {
    const a = { id: "1" }, a2 = { id: "1" }, b: any = { id: "2", busy: true }, c: any = { id: "3", endedAt: 90 };
    const r = UI.applyActivity([a, a2, b, c], { busy: ["1", "5"], ended: { "2": 100, "3": 80 } });
    expect(r).toEqual({ changed: true, unknown: ["5"] });
    expect([a, a2, b, c]).toEqual([{ id: "1", busy: true }, { id: "1", busy: true }, { id: "2", endedAt: 100 }, { id: "3", endedAt: 90 }]);
    expect(UI.applyActivity([a], { busy: ["1"], ended: {} })).toEqual({ changed: false, unknown: [] });
    expect(UI.applyActivity([a], null)).toEqual({ changed: true, unknown: [] });
    expect(a).toEqual({ id: "1" });
  });
  test("activityCounts, tabTitle, faviconFor", () => {
    const rows = [{ id: "1", busy: true }, { id: "1", busy: true }, { id: "2", endedAt: 50 }, { id: "3", endedAt: 50 }, { id: "4" }];
    const c = UI.activityCounts(rows, { "3": 50 }, 0);
    expect(c).toEqual({ working: 1, unread: 1 });
    expect(UI.tabTitle("Fix the build", c)).toBe("(1) ● Fix the build");
    expect(UI.tabTitle("", { working: 2, unread: 0 })).toBe("● piayn");
    expect(UI.tabTitle("", { working: 0, unread: 3 })).toBe("(3) piayn");
    expect(UI.tabTitle("x", undefined)).toBe("x");
    expect(UI.faviconFor(c)).toBe("/favicon-unread.svg");
    expect(UI.faviconFor({ working: 1, unread: 0 })).toBe("/favicon-busy.svg");
    expect(UI.faviconFor({ working: 0, unread: 0 })).toBe("/favicon.svg");
  });
  test("every language has the row status texts", () => {
    for (const l of I18N_LOCALES) for (const k of ["sessions.working", "sessions.unread"]) expect([l, k, typeof LOCALES[l][k] === "string" && LOCALES[l][k].length > 0]).toEqual([l, k, true]);
  });
  test("source checks: the stream's sessions event, the row mark, the favicon link, the CSS", () => {
    const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
    const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
    const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
    expect(app).toContain('events.addEventListener("sessions", (ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} });');
    expect(app).toContain('const st = rowStatus(s, seen, since), mark = el("span", "s-state");');
    expect(app).toContain("syncOwnRow(state);");
    expect(app).toContain('document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRowStates(); });');
    expect(app).toMatch(/if \(!current \|\| document\.hidden \|\| page === "settings"\) return false;/); // a hidden tab (or settings over the session) never marks seen
    // leaving settings takes the mark the covered session missed
    expect(/function hideSettings\(\) \{[\s\S]*?syncRowStates\(\);[\s\S]*?\n\}/.test(app)).toBe(true);
    // no session open: the list's own feed carries the events; it closes when a session stream opens or the app hides
    expect(app).toContain('listEvents = new EventSource("/api/sessions/events");');
    expect(app).toContain('if (events || $("app").hidden) { if (listEvents) { listEvents.close(); listEvents = null; } return; }');
    expect(app).toContain("if (!current) syncListFeed();");
    expect(app).toMatch(/events = new EventSource\(`\/api\/sessions\/\$\{id\}\/events`\);[\s\S]{0,300}syncListFeed\(\);/);
    expect(app).toMatch(/\$\("app"\)\.hidden = true; syncListFeed\(\);/); // (after hiding: else it would reopen)
    expect(html).toContain('<link rel="icon" id="favicon" href="/favicon.svg" type="image/svg+xml">');
    expect(css).toContain(".s-state.busy{");
    expect(css).toContain(".s-state.unread{");
  });
});

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1" })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

describe("busy / endedAt over HTTP and the sessions event", () => {
  const home = join(tmp, "home1");
  let s: Srv;
  const J = () => ({ "content-type": "application/json", origin: s.base });
  const list = async () => (await (await fetch(`${s.base}/api/sessions`)).json()) as any;
  let pid = "";
  const session = async () => {
    if (!pid) {
      const P = join(tmp, "proj");
      mkdirSync(P, { recursive: true });
      const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J(), body: JSON.stringify({ path: P }) })).json() as any;
      pid = p.project?.id ?? p.id;
    }
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J(), body: JSON.stringify({ projectId: pid }) })).json() as any;
    return String(r.id);
  };
  /** The `sessions` events of a session's stream (or, id null, the list's own feed), each passed to `each`, until the signal aborts. */
  const sessionEvents = (id: string | null, signal: AbortSignal, each: (x: any) => void) => (async () => {
    const r = await fetch(id === null ? `${s.base}/api/sessions/events` : `${s.base}/api/sessions/${id}/events`, { signal });
    const reader = (r.body as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) { if (!/^event: sessions$/m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) each(JSON.parse(m[1])); }
      }
    } catch {}
  })();
  const until = async (ok: () => boolean | Promise<boolean>, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await ok()) return true; return false; };

  test("start", async () => { s = await startServer(home); }, 40000);

  test("a run elsewhere: busy in the list and an event on the open stream; endedAt after", async () => {
    const a = await session(), b = await session();
    const l0 = await list();
    expect(typeof l0.now).toBe("number");
    expect(Math.abs(l0.now - Date.now())).toBeLessThan(5000);
    expect(l0.sessions.find((x: any) => x.id === b)).not.toHaveProperty("busy");
    expect(l0.sessions.find((x: any) => x.id === b)).not.toHaveProperty("endedAt");
    const ac = new AbortController(), got: any[] = [];
    const reading = sessionEvents(a, ac.signal, (x) => got.push(x));
    expect(await until(() => got.length > 0)).toBe(true); // the stream's first event: the current activity
    expect(got[0]).toMatchObject({ busy: [] });
    const t0 = Date.now();
    const r = await fetch(`${s.base}/api/sessions/${b}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:sleep 2" }) });
    expect(r.status).toBeLessThan(300);
    expect(await until(() => got.some((x) => x.busy.includes(b)))).toBe(true);
    expect((await list()).sessions.find((x: any) => x.id === b)).toMatchObject({ busy: true });
    expect(await until(() => got.some((x) => typeof x.ended[b] === "number"))).toBe(true);
    const ev = got.find((x) => typeof x.ended[b] === "number");
    expect(ev.busy).not.toContain(b);
    expect(ev.ended[b]).toBeGreaterThanOrEqual(t0);
    const row = (await list()).sessions.find((x: any) => x.id === b);
    expect(row).not.toHaveProperty("busy");
    expect(row.endedAt).toBe(ev.ended[b]);
    expect((await list()).sessions.find((x: any) => x.id === a)).not.toHaveProperty("endedAt"); // the idle one never ran
    // a stream opened afterwards starts with the recent endedAt
    const ac2 = new AbortController(), got2: any[] = [];
    const reading2 = sessionEvents(a, ac2.signal, (x) => got2.push(x));
    expect(await until(() => got2.length > 0)).toBe(true);
    expect(got2[0].ended[b]).toBe(ev.ended[b]);
    // a rename answers the row with its status
    const rn = await (await fetch(`${s.base}/api/sessions/${b}/rename`, { method: "POST", headers: J(), body: JSON.stringify({ title: "renamed" }) })).json() as any;
    expect(rn.session.endedAt).toBe(ev.ended[b]);
    ac.abort(); ac2.abort();
    await reading; await reading2;
  }, 40000);

  test("no session open: GET /api/sessions/events sends the snapshot, then a run's start and end", async () => {
    const b = await session();
    const head = await fetch(`${s.base}/api/sessions/events`);
    expect([head.status, head.headers.get("content-type")]).toEqual([200, "text/event-stream; charset=utf-8"]);
    await head.body?.cancel();
    const ac = new AbortController(), got: any[] = [];
    const reading = sessionEvents(null, ac.signal, (x) => got.push(x));
    expect(await until(() => got.length > 0)).toBe(true);
    expect(got[0]).toMatchObject({ busy: [] });
    expect(typeof got[0].now).toBe("number");
    const r = await fetch(`${s.base}/api/sessions/${b}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:sleep 1" }) });
    expect(r.status).toBeLessThan(300);
    expect(await until(() => got.some((x) => x.busy.includes(b)))).toBe(true);
    expect(await until(() => got.some((x) => typeof x.ended[b] === "number"))).toBe(true);
    ac.abort();
    await reading;
    expect((await fetch(`${s.base}/api/sessions/events`, { method: "POST", headers: J() })).status).not.toBe(200);
  }, 40000);

  test("the favicon variants are served", async () => {
    for (const n of ["favicon.svg", "favicon-busy.svg", "favicon-unread.svg"]) {
      const r = await fetch(`${s.base}/${n}`);
      expect([n, r.status, r.headers.get("content-type")]).toEqual([n, 200, "image/svg+xml"]);
      expect(await r.text()).toContain("<svg");
    }
  });

  test("stop", async () => { await s.stop(); });
});
