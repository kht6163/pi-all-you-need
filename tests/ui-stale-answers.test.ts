// Stage 4.8g (D243): a GET answer the server made before an SSE event, taken after it, no longer takes back what the
// event said (the class of D237 / D240, past the active session list). Each case runs the page code itself (the
// functions as served, app.js with its fragments) on stand-ins and forces the order: the GET's answer is held, the event
// is delivered, then the answer is let go — the old code shows the answer's older word every time:
// - a project's own list (ensureProjectList): the `sessions` event's busy / limited, and the `title` / `tags` events;
// - the active list (refreshSessions): the `title` / `tags` events (its `sessions` events: D240, tests/unit-sessions);
// - the Running now board: the ask an event set while a request was on its way stays (else the next one came 5-15 s later);
// - the subagents board: the same (it asked again by an accident of its timer before; now on purpose);
// - background counts (GET /api/background): the `background` events heard meanwhile, and answers in the order asked;
// - PiP's GET /api/pip: React since Stage 8.3a (tests/web-pip.test.tsx).
// (SSH's and MCP's GET with the same-revision events heard meanwhile: tests/ui-ssh.test.ts, tests/ui-mcp.test.ts.)
// Run: bun test tests/ui-stale-answers.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, loadLib } from "./helpers/source.ts";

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

// (the boards, Running now and the subagents board: React since Stage 8.4b, tests/web-running.test.tsx "an event while a request is on its way")

// (background counts: React since Stage 8.2l, tests/web-background.test.tsx "the counts")
// (PiP's GET /api/pip: React since Stage 8.3a, tests/web-pip.test.tsx)
