// Stage 4.8g (D243): a GET answer the server made before an SSE event, taken after it, no longer takes back what the
// event said (the class of D237 / D240, past the active session list). Each case runs the page code itself (the
// functions as served, app.js with its fragments) on stand-ins and forces the order: the GET's answer is held, the event
// is delivered, then the answer is let go — the old code shows the answer's older word every time:
// - a project's own list (ensureProjectList): the `sessions` event's busy / limited, and the `title` / `tags` events;
// - the active list (refreshSessions): the `title` / `tags` events (its `sessions` events: D240, tests/unit-sessions);
// - the Running now board: the ask an event set while a request was on its way stays (else the next one came 5-15 s later);
// - the subagents board: the same (it asked again by an accident of its timer before; now on purpose);
// - background counts (GET /api/background): the `background` events heard meanwhile, and answers in the order asked;
// - PiP's GET /api/pip: the `sessions` event's busy for PiP and the switch's `extensions` event, answers in order.
// (SSH's and MCP's GET with the same-revision events heard meanwhile: tests/ui-ssh.test.ts, tests/ui-mcp.test.ts.)
// Run: bun test tests/ui-stale-answers.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, extSwitchSource, fnBody, loadLib } from "./helpers/source.ts";

const UI = loadLib();
const app = appSource();
/** The served functions `names`, whole. */
const fns = (...names: string[]) => names.map((n) => `${fnBody(app, n)}\n}\n`).join("");
/**
 * Runs `code` with `env`'s names as its globals (a `with` scope, so the page code's assignments to them land in env) and
 * returns what `ret` evaluates to. Names neither declared in `code` nor in env fall through to the real globals.
 */
function run(code: string, env: Record<string, any>, ret: string): any {
  return new Function("env", `with (env) { return (() => {\n${code}\nreturn ${ret};\n})(); }`)(env);
}
/** A request held until let go: api() answers it when go(answer) is called. */
function holder() {
  const held: { path: string; go: (v: any) => void; fail: (e: any) => void }[] = [];
  const api = (path: string) => new Promise((go, fail) => held.push({ path, go, fail }));
  return { held, api };
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
/** Fake timers: setTimeout records {f, ms}; fire(ms) runs the pending ones of that delay. */
function timers() {
  let n = 0;
  const pending = new Map<number, { f: () => void; ms: number }>();
  return {
    pending,
    setTimeout: (f: () => void, ms: number) => { pending.set(++n, { f, ms }); return n; },
    clearTimeout: (id: number) => { pending.delete(id); },
    delays: () => [...pending.values()].map((p) => p.ms).sort((a, b) => a - b),
    fire(ms: number) { for (const [id, p] of [...pending]) if (p.ms === ms) { pending.delete(id); p.f(); } },
  };
}

/** onTitleEvent's line that keeps the event's patch for the lists on their way (heardRows), as served (ev: the event). */
function titleKeep() {
  const line = fnBody(app, "onTitleEvent").split("\n").find((l) => l.includes("heardRows("));
  if (!line) throw new Error("onTitleEvent keeps no patch for the lists on their way (heardRows)");
  return line;
}

describe("the session lists (app.js)", () => {
  /** ensureProjectList with what it needs; the list's events as onActivity / onTitleEvent / onTagsEvent keep them. */
  function projHarness() {
    const h = holder();
    const env: Record<string, any> = {
      projLists: {}, projListGen: 0, lastActivity: null, listOrder: { asked: 0, taken: 0, archivedAsked: 0, archivedTaken: 0, events: 0 },
      rowHeardN: 0, api: h.api, sideView: "projects", renderSessions: () => { env.drawn++; }, drawn: 0,
      requestErrorText: UI.requestErrorText, applyActivity: UI.applyActivity, window: { PiaynLib: UI },
      tagsOn: true, takeTags: () => {}, forgotten: [], unforgotten: (rows: any[]) => rows,
    };
    const code = `const ROW_HEARD_MAX = 100, rowHeard = [];\n${fns("heardRows", "replayRows", "ensureProjectList", "onTagsEvent")}
      function sessionsEvent(ev) { lastActivity = ev; listOrder.events++; applyActivity(Object.values(projLists).flatMap((e) => e.rows || []), ev); }
      function titleEvent(ev) {\n${titleKeep()}\n}`;
    return Object.assign(run(code, env, "{ ensureProjectList, sessionsEvent, titleEvent, onTagsEvent }"), { env, held: h.held });
  }

  test("a project's list answered after a `sessions`, `title` and `tags` event keeps what they said", async () => {
    const h = projHarness();
    h.ensureProjectList("p1");
    expect(h.held.map((x) => x.path)).toEqual(["/api/sessions?project=p1"]);
    // while it is on its way: #3 starts working and is limited, #3 gets its title and #4 its tags
    h.sessionsEvent({ busy: ["3"], limited: ["3"], ended: {} });
    h.titleEvent({ id: "3", title: "The model's title" });
    h.onTagsEvent({ data: JSON.stringify({ id: "4", tags: ["red"] }) });
    // the answer the server made before them
    h.held[0].go({ sessions: [{ id: "3", title: "", updatedAt: 1 }, { id: "4", title: "four", updatedAt: 1 }] });
    await flush();
    const rows = h.env.projLists.p1.rows;
    expect(rows.map((r: any) => [r.id, !!r.busy, !!r.limited, r.title, r.tags ?? null])).toEqual([["3", true, true, "The model's title", null], ["4", false, false, "four", ["red"]]]);
    expect(h.env.projLists.p1.loading).toBe(false);
  });

  test("events before the ask are not applied again; an answer whose slot a refresh took is left out", async () => {
    const h = projHarness();
    h.sessionsEvent({ busy: ["3"], ended: {} }); // (before the ask: the answer is newer)
    h.titleEvent({ id: "3", title: "old title" });
    h.ensureProjectList("p1");
    h.held[0].go({ sessions: [{ id: "3", title: "newer title", updatedAt: 2 }] });
    await flush();
    expect(h.env.projLists.p1.rows.map((r: any) => [r.id, !!r.busy, r.title])).toEqual([["3", false, "newer title"]]);
    // a refresh dropped the lists while one was on its way (the active list no longer full), then asks again
    h.env.projListGen++;
    h.ensureProjectList("p1");
    h.env.projLists = {};
    h.ensureProjectList("p1");
    h.held[2].go({ sessions: [{ id: "5", title: "now", updatedAt: 3 }] });
    await flush();
    h.held[1].go({ sessions: [{ id: "3", title: "before", updatedAt: 2 }] });
    await flush();
    expect(h.env.projLists.p1.rows.map((r: any) => r.id)).toEqual(["5"]);
  });

  test("the active list (refreshSessions) answered after a `title` and a `tags` event keeps them", async () => {
    const h = holder();
    const env: Record<string, any> = {
      lastActivity: null, listOrder: { asked: 0, taken: 0, archivedAsked: 0, archivedTaken: 0, events: 0 }, rowHeardN: 0,
      api: h.api, loadProjects: async () => {}, sessionsLoaded: true, sessionsLoading: null, sessionList: [], archivedList: [], sessionMore: undefined, archivedMore: undefined, projLists: {}, projListGen: 0,
      since: 0, seenSince: () => 0, store: () => null, sessionListFull: () => false, current: "9", archivedLookup: "9", sideView: "recent",
      sessionUsable: async () => "ok", applyActivity: UI.applyActivity, renderSessions: () => {}, syncForked: () => {}, pruneStaleDrafts: async () => {},
      openSession: () => {}, window: { PiaynLib: UI }, tagsOn: true, takeTags: () => {}, forgotten: [], unforgotten: (rows: any[]) => rows,
      bridgeCall: () => {}, // (Stage 5.0n: noteServerClock, web/features/schedules since Stage 8.2k)
    };
    const code = `const ROW_HEARD_MAX = 100, rowHeard = [];
      const knownSessions = () => [...sessionList, ...archivedList];
      ${fns("heardRows", "replayRows", "refreshSessions", "onTagsEvent")}
      function titleEvent(ev) {\n${titleKeep()}\n}`;
    const p = run(code, env, "{ refreshSessions, titleEvent, onTagsEvent }");
    const r = p.refreshSessions();
    await flush();
    p.titleEvent({ id: "3", title: "Written by the model" });
    p.onTagsEvent({ data: JSON.stringify({ id: "3", tags: ["blue"] }) });
    h.held[0].go({ sessions: [{ id: "3", title: "", updatedAt: 1 }] });
    await r;
    expect(env.sessionList.map((s: any) => [s.id, s.title, s.tags])).toEqual([["3", "Written by the model", ["blue"]]]);
  });
});

describe("the boards (app.d/running.js, app.d/subagents-board.js)", () => {
  test("Running now: an event while its request is on its way still asks again soon (not the 5-15 s timer)", async () => {
    const h = holder(), tm = timers();
    const env: Record<string, any> = {
      rn: null, rnSeq: 0, rnKept: null, api: h.api, runningView: UI.runningView, runningTake: UI.runningTake, renderRunning: () => {},
      requestErrorText: UI.requestErrorText, document: { hidden: false }, setTimeout: tm.setTimeout, clearTimeout: tm.clearTimeout,
      RN_EVERY_MS: 5000, RN_IDLE_MS: 15000, RN_STALE_MS: 15000,
    };
    const p = run(fns("pollLater", "pollSoon", "loadRunning", "rnLater", "runningSoon"), env, "{ loadRunning, runningSoon }");
    env.rn = { view: null, offset: 0, fresh: false, error: "", timer: 0, due: 0, asked: 0, inflight: 0, again: false, stopping: new Set() };
    p.loadRunning();
    p.runningSoon(); // the `sessions` event: #1 stopped working
    expect(tm.delays()).toEqual([400]);
    h.held[0].go({ sessions: [{ id: "1", busy: true }], schedules: [], now: 1 }); // made before it stopped
    await flush();
    expect(tm.delays()).toEqual([400]); // (the old code: [5000], the board said "at work" for 5 s more)
    tm.fire(400);
    expect(h.held.length).toBe(2);
    h.held[1].go({ sessions: [{ id: "1" }], schedules: [], now: 2 });
    await flush();
    expect([env.rn.view.sessions[0].busy, tm.delays()]).toEqual([false, [15000]]);
  });

  test("the subagents board: the same (one waiting ask, no stray timer)", async () => {
    const h = holder(), tm = timers();
    const env: Record<string, any> = {
      sb: null, api: h.api, boardView: UI.boardView, renderBoard: () => {}, requestErrorText: UI.requestErrorText, document: { hidden: false },
      setTimeout: tm.setTimeout, clearTimeout: tm.clearTimeout,
    };
    const p = run(fns("pollLater", "pollSoon", "loadBoard", "boardSoon"), env, "{ loadBoard, boardSoon }");
    env.sb = { view: null, offset: 0, error: "", timer: 0, due: 0, loading: false, again: false, dismissing: null };
    p.loadBoard();
    p.boardSoon();
    h.held[0].go({ sessions: [], now: 1 });
    await flush();
    expect(tm.delays()).toEqual([400]);
    tm.fire(400);
    expect(h.held.length).toBe(2);
  });
});

describe("background counts (app.d/background.js)", () => {
  function bgHarness() {
    const h = holder();
    const env: Record<string, any> = {
      bgCounts: {}, bgInfo: {}, bgp: null, bgSession: null, current: null, api: h.api, bgCountsApply: UI.bgCountsApply, bgCountsOf: UI.bgCountsOf,
      syncBgPill: () => {}, renderSessions: () => {}, renderBg: () => {}, bgLoadAll: () => {}, bgAsked: 0, bgTaken: 0, bgHeardN: 0,
    };
    const code = `const bgHeard = new Map();\n${fns("bgCountsTaken", "bgCountsChanged", "onBgEvent", "bgLoadCounts")}`;
    return Object.assign(run(code, env, "{ onBgEvent, bgLoadCounts }"), { env, held: h.held });
  }
  const ev = (id: string, running: number) => ({ data: JSON.stringify({ id, running }) });

  test("GET /api/background answered after a `background` event keeps the event's count", async () => {
    const h = bgHarness();
    const r = h.bgLoadCounts(); // a stream (re)opened
    h.onBgEvent(ev("7", 2)); // a second task started in #7
    h.onBgEvent(ev("8", 0)); // #8's task ended
    h.held[0].go({ enabled: true, running: [{ sessionId: "7" }, { sessionId: "8" }] }); // made before both
    await r;
    expect(h.env.bgCounts).toEqual({ "7": 2 });
  });

  test("answers in the order asked: an older one landing last is left out; the open session's own state wins", async () => {
    const h = bgHarness();
    const a = h.bgLoadCounts(), b = h.bgLoadCounts();
    h.held[1].go({ enabled: true, running: [{ sessionId: "1" }] });
    await b;
    h.held[0].go({ enabled: true, running: [{ sessionId: "1" }, { sessionId: "1" }, { sessionId: "2" }] });
    await a;
    expect(h.env.bgCounts).toEqual({ "1": 1 });
    h.env.current = "2";
    h.env.bgSession = { running: 3, tasks: [] };
    const c = h.bgLoadCounts();
    h.held[2].go({ enabled: true, running: [{ sessionId: "1" }] });
    await c;
    expect(h.env.bgCounts).toEqual({ "1": 1, "2": 3 });
  });
});

describe("PiP's GET /api/pip (app.d/pip.js)", () => {
  function pipHarness() {
    const h = holder();
    const env: Record<string, any> = {
      pipNow: { enabled: true, id: "17", busy: false }, pipInfo: UI.pipInfo, pipSwitch: UI.pipSwitch, api: h.api, lastActivity: null,
      listOrder: { events: 0 }, pipSyncSeq: 0, pipSwitchN: 0, pipRemember: () => {}, unknownBusy: new Set(), pipLast: null, closePip: () => { env.closed++; }, closed: 0,
      pipPut: () => {}, pipGet: () => null, pipShown: null, openPip: () => {}, pipRender: () => {}, pipConnect: () => {}, pipSyncButton: () => {},
      pipNotAPage: () => {}, pipSeeNow: () => {}, current: null,
    };
    const p = run(`${extSwitchSource(app)}${fns("pipActivity", "pipSync", "onPipActivity", "onPipSwitch")}`, env, "{ pipSync, onPipActivity, onPipSwitch }");
    return Object.assign(p, { env, held: h.held, sessions(a: any) { env.lastActivity = a; env.listOrder.events++; p.onPipActivity({ data: JSON.stringify(a) }); } });
  }

  test("an answer made before a `sessions` event keeps PiP's busy as the event said", async () => {
    const h = pipHarness();
    const r = h.pipSync();
    h.sessions({ busy: ["17"], ended: {} });
    h.held[0].go({ enabled: true, id: "17", busy: false });
    await r;
    expect(h.env.pipNow).toMatchObject({ id: "17", busy: true });
  });

  test("an answer made before the switch went off keeps it off; answers in the order asked", async () => {
    const h = pipHarness();
    const r = h.pipSync();
    h.onPipSwitch({ data: JSON.stringify({ extensions: [{ id: "pip", on: false }] }) });
    h.held[0].go({ enabled: true, id: "17", busy: false });
    await r;
    expect(h.env.pipNow.enabled).toBe(false);
    const a = h.pipSync(), b = h.pipSync();
    h.held[2].go({ enabled: false });
    await b;
    h.held[1].go({ enabled: true, id: "18" });
    await a;
    expect([h.env.pipNow.enabled, h.env.pipNow.id]).toEqual([false, null]);
  });
});
