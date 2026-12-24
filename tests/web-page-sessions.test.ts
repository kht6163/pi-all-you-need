// The page's session lists and open-session flow (Stage 8.8j, D429; web/core/page/sessions.ts, was app.js's): run in
// happy-dom on the page's real stores and list (web/core/stores.ts, list.ts) with a fake api, the page head's hub and
// what app.js gives (env) as stand-ins, and the session / top bar / composer actions as recorders. The lists' own order
// rules: tests/web-list.test.ts; opening's order (park, sid, emit, stream): tests/web-session.test.ts; the browser flows:
// tests/e2e.d/new-busy.ts, device-cache.ts, header.ts.
// Run: bun test tests/web-page-sessions.test.ts
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const g = globalThis as any;
const L = W.lib;
const did: unknown[][] = [];
const rec = (name: string) => (...a: unknown[]) => { did.push([name, ...a]); };
const App = L.hookRegistry(["state", "sessionOpen", "sessionClose", "sessionForget", "sessionCreated", "notAPage"]);
for (const h of ["state", "sessionForget", "sessionClose", "sessionCreated"]) App.on(h, (...a: unknown[]) => did.push([`emit:${h}`, ...a]), 50);
App.closeOverlays = rec("closeOverlays");
let answers: Record<string, unknown> = {};
const api = async (path: string, init?: RequestInit) => {
  did.push(["api", path, init?.method ?? "GET"]);
  if (path in answers) return answers[path];
  throw new Error(`no answer for ${path}`);
};
g.__piaynPageHead = { App, api, t: (k: string, p?: Record<string, unknown>) => (p ? `${k} ${JSON.stringify(p)}` : k), icon: (n: string) => Object.assign(document.createElement("i"), { className: n }), hub: { closeSession: rec("hub.closeSession"), syncList: rec("hub.syncList") } };
const { pageStores } = await import("../web/core/stores.ts");
const S = pageStores();
const { pageList } = await import("../web/core/list.ts");
const LIST = pageList({ api: (p: string) => api(p), storage: () => null, onProjects: () => {} } as any);
g.__piaynPageSession = { open: (id: string, title: string) => { did.push(["open", id, title]); S.session.setState({ sid: id }); }, take: rec("take"), gone: rec("gone"), closed: rec("closed"), resetEarlier: rec("resetEarlier") };
g.__piaynPageTopbar = { sync: rec("topbar.sync"), none: rec("topbar.none"), opening: rec("topbar.opening"), status: rec("topbar.status"), title: () => "Old", editing: rec("topbar.editing") };
const pruned: string[][] = [];
g.__piaynPageComposer = { notice: (m: () => string) => did.push(["notice", typeof m === "function" ? m() : m]), missing: rec("composer.missing"), showNewDraft: rec("composer.showNewDraft"), home: rec("composer.home"), pruneDrafts: (ids: string[]) => { pruned.push(ids); } };
const provided: Record<string, (...a: any[]) => any> = {}; // (the features' ports: tests/helpers/ports.ts, Stage 8.9i)
for (const n of ["seeOpen", "menuCloseRow", "drawList", "menuKeepRow", "syncHash", "showSettings", "hideSettings", "noteServerClock", "syncRowStates", "findClose", "syncJump", "transcriptDraw", "branchState", "editResend", "resendOpen", "forkOpen"]) provided[n] = rec(n);
let creating: Promise<string> | null = null, targetWait: Promise<unknown> | null = null, target: string | null = "p1";
// (web/features/new-session's, through the ports: the target, its wait, the picker's ask, one at a time, the POST)
Object.assign(provided, {
  newTarget: () => target, targetReady: () => targetWait, askForProject: rec("askForProject"), showLogin: rec("showLogin"),
  newOnce: async (_pid: string, make: () => Promise<string>) => make(), postSession: async (pid: string) => { did.push(["post", pid]); return { id: 42 }; }, tookSession: () => true,
});
const { standInPorts, resetPorts } = await import("./helpers/ports.ts");
standInPorts(provided);
const env = {
  copyText: (s: string) => (P as any).clipboardCopy(s),
  creating: () => creating, setCreating: (p: Promise<string> | null) => { creating = p; },
  providerReady: () => true, anyConfigured: () => true, blockText: () => "blocked", chipRef: () => ({ ref: { provider: "a", modelId: "m" } }), lastModel: () => "x/y",
};
const { pageSessions, prunedNot, pruneStaleDrafts } = await import("../web/core/page/sessions.ts");
const P = pageSessions(env);
afterAll(() => { resetPorts(); for (const k of ["__piaynPageHead", "__piaynPageSession", "__piaynPageTopbar", "__piaynPageComposer"]) delete g[k]; });
for (const id of ["app", "empty-sub", "log", "sessions"]) { const n = document.createElement("div"); n.id = id; document.body.append(n); }
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
beforeEach(() => { did.length = 0; answers = {}; S.session.setState({ sid: null }); location.hash = ""; });

describe("web/core/page/sessions.ts (was app.js, Stage 8.8j)", () => {
  test("one per page; the names app.js takes", () => {
    const { pageSessions } = require("../web/core/page/sessions.ts");
    expect(pageSessions({} as any).sessionProjects).toBe(P.sessionProjects);
    for (const n of ["refreshSessions", "openSession", "renderSessions", "drawState", "onHashChange", "ensureSession", "forgetSession", "sessionGone", "setView"]) expect([n, typeof (P as any)[n]]).toEqual([n, "function"]);
  });

  test("drawState (render's body): the log through transcriptDraw, then the state hook; a cached state stops after the log", () => {
    P.drawState({ items: [] }, true); // (the log did not draw it: its data taken here; a cached one emits nothing)
    expect(did.map((d) => d[0])).toEqual(["transcriptDraw", "take"]);
    did.length = 0;
    provided.transcriptDraw = (take: () => void) => { did.push(["transcriptDraw"]); take(); return true; };
    P.drawState({ items: [1] });
    expect(did.map((d) => d[0])).toEqual(["transcriptDraw", "take", "emit:state"]);
    delete provided.transcriptDraw; did.length = 0;
    P.drawState({ items: [2] }); // (no React log: the data still taken)
    expect(did.map((d) => d[0])).toEqual(["take", "emit:state"]);
    provided.transcriptDraw = rec("transcriptDraw");
  });

  test("syncBusy and setView: busy in the session store, the status word; the empty view's line", () => {
    P.syncBusy({ busy: true });
    expect([S.session.getState().busy, did.at(-1)]).toEqual([true, ["topbar.status", "status.working", true]]);
    P.syncBusy({ compacting: true });
    expect([S.session.getState().busy, did.at(-1)]).toEqual([false, ["topbar.status", "status.compacting", true]]);
    P.setView(true);
    expect([document.documentElement.dataset.view, document.getElementById("empty-sub")!.textContent]).toEqual(["empty", "a/m"]);
    P.setView(false);
    expect(document.documentElement.dataset.view).toBe("chat");
    expect([P.working({ busy: 1 }), P.working({ compacting: 1 }), P.working({})]).toEqual([true, true, false]);
    // (Stage 11.7g, D585; was tests/branch.test.ts) syncHeader hands the state on to the top bar (its pill: tests/web-topbar.test.tsx)
    did.length = 0;
    (P as any).syncHeader({ items: [], branch: "main" });
    expect(did).toEqual([["topbar.sync", { items: [], branch: "main" }]]);
  });

  test("forgetSession: sessionForget for any; sessionClose only for the open one; render false draws nothing", () => {
    S.session.setState({ sid: "1" });
    P.forgetSession("2");
    expect(did.map((d) => d[0])).toEqual(["emit:sessionForget", "seeOpen", "menuCloseRow", "drawList", "topbar.sync"]);
    did.length = 0;
    P.forgetSession("3", false);
    expect(did.map((d) => d[0])).toEqual(["emit:sessionForget"]);
    did.length = 0;
    P.forgetSession("1");
    expect(did.map((d) => d[0])).toEqual(["emit:sessionForget", "emit:sessionClose"]);
    P.setDeleting("9");
    expect(P.deletingNow()).toBe("9");
    P.setDeleting(null);
  });

  test("the #hash route: settings, Back from settings, an open session's own id, a new id through resolveHash", async () => {
    location.hash = "#settings/general";
    P.onHashChange();
    expect(did).toEqual([["closeOverlays", "hashchange"], ["showSettings", "general"]]);
    did.length = 0;
    S.ui.setState({ page: "settings" });
    S.session.setState({ sid: "5" });
    location.hash = "#5";
    P.onHashChange();
    expect(did).toEqual([["closeOverlays", "hashchange"], ["hideSettings"]]); // (the open one: nothing more)
    S.ui.setState({ page: "chat" });
    did.length = 0;
    // a known session: opened (the lists asked again first)
    answers["/api/sessions"] = { sessions: [{ id: "5", title: "five" }, { id: "6", title: "six" }] };
    answers["/api/projects"] = { projects: [] };
    location.hash = "#6";
    P.onHashChange();
    await flush();
    expect(did.filter((d) => d[0] === "open")).toEqual([["open", "6", ""]]);
  });

  test("refreshSessions: a #id that is gone (404) is dropped, the composer's text is the no-session one, the first listed opens", async () => {
    answers["/api/sessions"] = { sessions: [{ id: "7", title: "seven" }] };
    answers["/api/projects"] = { projects: [] };
    answers["/api/sessions?archived=1"] = { sessions: [] }; // (the open one in neither list: the archived list is looked in first)
    S.session.setState({ sid: "99" });
    const fetchBefore = g.fetch;
    g.fetch = async () => new Response("", { status: 404 });
    try { await P.refreshSessions(); } finally { g.fetch = fetchBefore; }
    const names = did.map((d) => d[0]);
    expect(names.indexOf("hub.closeSession")).toBeGreaterThan(-1);
    expect(did.find((d) => d[0] === "composer.missing")).toEqual(["composer.missing", "99"]);
    expect(names.indexOf("syncHash")).toBeGreaterThan(names.indexOf("composer.missing"));
    expect(names.indexOf("drawList")).toBeGreaterThan(names.indexOf("syncHash"));
    expect(did.filter((d) => d[0] === "open")).toEqual([["open", "7", "seven"]]);
    expect(S.session.getState().sid).toBe("7");
    expect(names.includes("hub.syncList")).toBe(false); // (Stage 11.7g, D585: one opened, its stream carries the events: not the list's own feed)
  });

  test("refreshSessions with none to open: the new-session view, the list's own feed", async () => {
    answers["/api/sessions"] = { sessions: [] };
    answers["/api/projects"] = { projects: [] };
    await P.refreshSessions();
    const names = did.map((d) => d[0]);
    for (const n of ["composer.showNewDraft", "topbar.none", "closed", "resetEarlier", "hub.syncList"]) expect([n, names.includes(n)]).toEqual([n, true]);
    expect(document.documentElement.dataset.view).toBe("empty");
  });

  test("ensureSession: the open one, else one shared promise that makes a session in the target project and opens it", async () => {
    S.session.setState({ sid: "3" });
    expect(await P.ensureSession()).toBe("3");
    S.session.setState({ sid: null });
    answers["/api/sessions"] = { sessions: [] };
    answers["/api/projects"] = { projects: [] };
    const a = P.ensureSession("T"), b = P.ensureSession();
    expect(a).toBe(b);
    expect(await a).toBe("42");
    expect(did.filter((d) => ["post", "emit:sessionCreated", "open"].includes(d[0] as string))).toEqual([["post", "p1"], ["emit:sessionCreated", "42"], ["open", 42, "T"]]);
    await flush();
    expect(creating).toBeNull();
    // no project: the picker asks, the caller is told (askedForProject)
    S.session.setState({ sid: null }); target = null;
    const err = await P.ensureSession(undefined, { x: 1 }).catch((e: any) => e);
    expect([err.askedForProject, did.at(-1)]).toEqual([true, ["askForProject", { x: 1 }]]);
    target = "p1";
  });

  test("pruneStaleDrafts prunes only when neither list says `more`, whatever their length (Stage 5.0b; was a ui-projects source run)", async () => {
    const rows = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: String(from + i) }));
    // (once per load: each case on a fresh state)
    const attempt = async (more: boolean, archived: { sessions: any[]; more?: boolean }) => {
      prunedNot();
      S.list.setState({ sessions: rows(166), more, archived: [], archivedMore: undefined, view: "recent" } as any);
      answers["/api/sessions?archived=1"] = archived;
      pruned.length = 0;
      await pruneStaleDrafts();
      return pruned.length;
    };
    // 166 rows the server's scan cap stopped at (300 sessions with five subagents each): nothing pruned
    expect(await attempt(true, { sessions: [], more: false })).toBe(0);
    expect(await attempt(false, { sessions: rows(3, 500), more: true })).toBe(0);
    expect(await attempt(false, { sessions: rows(3, 500), more: false })).toBe(1);
    expect(pruned[0]!.length).toBe(169);
    S.list.setState({ sessions: [], more: undefined } as any);
    void LIST;
  });

  test("a `title` event: the open session outside every list keeps it as its own title", () => {
    S.session.setState({ sid: "77" });
    P.onTitleEvent(JSON.stringify({ id: "77", title: "Named" }));
    expect([S.list.getState().titles["77"], did.at(-1)![0]]).toEqual(["Named", "topbar.sync"]);
    P.onTitleEvent("not json");
    // (Stage 11.7g, D585; was tests/titles.test.ts) a listed session's: its row's title, the list drawn again, not kept apart
    S.list.setState({ sessions: [{ id: "5", title: "old" }] } as any);
    did.length = 0;
    P.onTitleEvent(JSON.stringify({ id: "5", title: "Fresh" }));
    expect([S.list.getState().sessions[0]!.title, S.list.getState().titles["5"], did.map((d) => d[0])]).toEqual(["Fresh", undefined, ["seeOpen", "menuCloseRow", "drawList", "topbar.sync"]]);
    S.list.setState({ sessions: [] } as any);
  });

  test("#log's copy button: the code's text, then Copied and back", async () => {
    const log = document.getElementById("log")!;
    log.innerHTML = '<div class="codeblock"><pre><code>abc</code></pre><button class="cb-copy"><span>Copy</span></button></div>';
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => { copied = s; } }, configurable: true });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    const b = log.querySelector(".cb-copy") as HTMLElement;
    await P.onLogClick({ target: b } as any);
    expect([copied, b.querySelector("span")!.textContent, b.firstElementChild!.className]).toEqual(["abc", "code.copied", "check"]);
    clearTimeout((b as any).__t);
    // (Stage 11.7f, was ui-diff's source check) a diff fence's block copies its source (__code), not the drawn lines
    log.innerHTML = '<div class="codeblock"><pre><code>drawn</code></pre><button class="cb-copy"><span>Copy</span></button></div>';
    (log.firstElementChild as any).__code = "-a\n+b";
    const d = log.querySelector(".cb-copy") as HTMLElement;
    await P.onLogClick({ target: d } as any);
    expect(copied).toBe("-a\n+b");
    clearTimeout((d as any).__t);
  });

  test("(was app.d/branch.js) a switch's answer and the open session's state: the cached worktrees follow (3.2i, 3.3e); the lists, the notice; openInWorktree", () => {
    const cache = P.sessionWorktrees as Record<string, any>;
    for (const k of Object.keys(cache)) delete cache[k];
    Object.assign(cache, { 5: { branch: "old" }, 7: { branch: "old" } });
    S.list.setState({ sessions: [{ id: "9" }, { id: "1" }, { id: "s2", worktree: { branch: "x" } }] } as any);
    // the answer: its row, its owner's (a subagent's switch in the owner's worktree), a known sharer's cached worktree
    // replaced; an unknown one is not made up; one without a worktree is skipped
    P.branchSwitched("9", { session: { id: "9", worktree: { branch: "new" } }, owner: { id: "1", worktree: { branch: "new" } }, sharers: [{ id: "5", worktree: { branch: "new" } }, { id: "6", worktree: { branch: "new" } }, { id: "7" }], branch: "new" });
    expect(cache).toEqual({ 9: { branch: "new" }, 1: { branch: "new" }, 5: { branch: "new" }, 7: { branch: "old" } });
    expect(S.list.getState().sessions.slice(0, 2).map((r: any) => r.worktree)).toEqual([{ branch: "new" }, { branch: "new" }]);
    expect([did.filter((d) => d[0] === "drawList").length, did.at(-1)]).toEqual([1, ["notice", 'branch.switched {"branch":"new"}']]);
    // another tab: the open session's state names the branch its (shared) worktree is on now; not while the head is
    // pending or detached; a session with no cached worktree gets none; the picker is told each time
    S.session.setState({ sid: "5" }); cache[5] = { branch: "old", shared: true }; did.length = 0;
    P.syncBranchPicker({ branch: "x", branchPending: true });
    P.syncBranchPicker({ branch: "abc1234", detached: true });
    expect(cache[5]).toEqual({ branch: "old", shared: true });
    P.syncBranchPicker({ branch: "topic" });
    expect(cache[5]).toEqual({ branch: "topic", shared: true });
    S.session.setState({ sid: "8" }); P.syncBranchPicker({ branch: "main" });
    expect([cache[8], did.length, did.at(-1)]).toEqual([undefined, 4, ["branchState", { branch: "main" }, false]]);
    // its own worktree: its list row, else what its creation or /state said (as the pill)
    S.session.setState({ sid: "s2" }); expect(P.openInWorktree()).toBe(true);
    S.session.setState({ sid: "7" }); expect(P.openInWorktree()).toBe(true);
    S.session.setState({ sid: "8" }); expect(P.openInWorktree()).toBe(false);
    S.list.setState({ sessions: [] } as any);
  });

  // (Stage 8.9d, D439: these were source-text checks of tests/ui-projects, ui-schedules and ui-viewer)
  test("the server's clock from the lists and from an activity event (web/features/schedules' noteServerClock)", async () => {
    answers["/api/sessions"] = { sessions: [], now: 1234 };
    answers["/api/projects"] = { projects: [] };
    S.list.setState({ loaded: false } as any);
    const r = P.refreshSessions();
    expect(P.loadingSessions()).not.toBeNull(); // (lent as sessionsLoading: the new-session target waits for it)
    await r;
    P.onActivity({ now: 5678 });
    expect(did.filter((d) => d[0] === "noteServerClock")).toEqual([["noteServerClock", 1234], ["noteServerClock", 5678]]);
  });

  test("ensureSession: the lists still loading are waited for first; a 401 meanwhile (the app hidden) stops it, no picker; the POST is the bridge's only", async () => {
    S.session.setState({ sid: null });
    let go = () => {};
    targetWait = new Promise<void>((r) => { go = r; });
    const app = document.getElementById("app")!;
    const made = P.ensureSession();
    await flush();
    expect(did.filter((d) => ["post", "askForProject"].includes(d[0] as string))).toEqual([]); // (nothing before the wait)
    app.hidden = true;
    go();
    expect(await made.catch((e: Error) => e.message)).toBe("unauthorized");
    expect(did.filter((d) => ["post", "askForProject"].includes(d[0] as string))).toEqual([]);
    app.hidden = false;
    // a session opened meanwhile is the one
    targetWait = new Promise<void>((r) => { go = r; });
    const again = P.ensureSession();
    await flush();
    S.session.setState({ sid: "77" });
    go();
    expect(await again).toBe("77");
    S.session.setState({ sid: null }); targetWait = null;
    await flush();
    // no session made through the page's api: every POST of a new one is web/features/new-session's postSession
    answers["/api/sessions"] = { sessions: [] }; answers["/api/projects"] = { projects: [] };
    expect(await P.ensureSession()).toBe("42");
    expect(did.filter((d) => d[0] === "api" && d[2] === "POST")).toEqual([]);
    S.session.setState({ sid: null });
    await flush();
  });

  test("renameSession: every list that holds the row takes the server's answer", async () => {
    S.list.setState({ sessions: [{ id: "3", title: "old" }], archived: [] } as any);
    answers["/api/sessions/3/rename"] = { session: { id: "3", title: "new" } };
    await P.renameSession("3", "new");
    expect(S.list.getState().sessions).toEqual([{ id: "3", title: "new" }]);
    S.list.setState({ sessions: [] } as any);
  });

  test("editTitle: Enter saves a changed title; an emptied field saves \"\" only with allowEmpty (a project's name); Esc saves nothing", async () => {
    const { editTitle } = await import("../web/core/page/sessions.ts");
    const run = async (value: string, key: string, opts?: { allowEmpty?: boolean }) => {
      const input = document.createElement("input"), saved: string[] = [];
      document.body.append(input);
      editTitle(input, "old", (t) => { saved.push(t); }, () => {}, opts);
      input.value = value;
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await flush();
      input.remove();
      return saved;
    };
    expect(await run("new", "Enter")).toEqual(["new"]);
    expect(await run("", "Enter")).toEqual([]);
    expect(await run("", "Enter", { allowEmpty: true })).toEqual([""]);
    expect(await run("new", "Escape")).toEqual([]);
  });

  test("#log's click leaves a path ([data-path]) to web/features/rich: nothing of its own", async () => {
    const log = document.getElementById("log")!;
    log.innerHTML = '<div class="codeblock"><pre><code>abc</code></pre><button class="cb-copy" data-path="a.ts"><span>Copy</span></button></div>';
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => { copied = s; } }, configurable: true });
    await P.onLogClick({ target: log.querySelector(".cb-copy") } as any);
    expect([copied, log.querySelector(".cb-copy span")!.textContent]).toEqual(["", "Copy"]);
  });

  test("#log's click: a message's Edit and Resend, a note's Retry, an answer's Fork go to the fork feature's ports with the row's entry (was resend's parsed check, Stage 11.7u)", async () => {
    const log = document.getElementById("log")!;
    log.innerHTML = '<div class="msg-user"><button class="msg-edit"><i></i></button><button class="msg-resend"><i></i></button></div>'
      + '<div class="note"><span>fail</span><button class="note-retry"><span>Retry</span></button></div><div class="msg-assistant"><button class="ans-fork"><i></i></button></div>';
    const [u, n, a] = [...log.children] as any[];
    Object.assign(u, { __entryId: 3, __text: "hello" });
    n.__entryId = 9;
    a.__entryId = 4;
    S.session.setState({ sid: "7" });
    did.length = 0;
    const click = (sel: string) => P.onLogClick({ target: log.querySelector(sel) } as any); // (the icon or span inside: closest())
    await click(".msg-edit i");
    await click(".msg-resend i");
    await click(".note-retry span");
    await click(".ans-fork i");
    expect(did).toEqual([["editResend", "7", 3, "hello"], ["resendOpen", log.querySelector(".msg-resend"), 3, false], ["resendOpen", log.querySelector(".note-retry"), 9, true], ["forkOpen", log.querySelector(".ans-fork"), 4]]);
    log.innerHTML = "";
  });
});

// (Stage 8.9b, D439) what tests/{hooks,unit-sessions,unit-ui-lib,worktrees}.test.ts read from this module's source text
// (a function body, the text between two marks), run instead
describe("web/core/page/sessions.ts at run time (was source checks, Stage 8.9b)", () => {
  const { sessionUsable } = require("../web/core/page/sessions.ts");
  const stateFetch = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const withFetch = async <T>(f: typeof fetch, run: () => Promise<T>): Promise<T> => { const was = g.fetch; g.fetch = f; try { return await run(); } finally { g.fetch = was; } };

  test("renderSessions: a row menu taken off its row before the list draws goes to its new row after; then the header", () => {
    const close = provided.menuCloseRow;
    provided.menuCloseRow = (...a: unknown[]) => { did.push(["menuCloseRow", ...a]); return "7"; };
    try { P.renderSessions(); } finally { provided.menuCloseRow = close!; }
    expect(did.map((d) => d[0])).toEqual(["seeOpen", "menuCloseRow", "drawList", "menuKeepRow", "topbar.sync"]);
    expect(did.find((d) => d[0] === "menuKeepRow")).toEqual(["menuKeepRow", "7"]);
    did.length = 0;
    P.renderSessions(); // (no menu open: none moved)
    expect(did.map((d) => d[0])).toEqual(["seeOpen", "menuCloseRow", "drawList", "topbar.sync"]);
  });

  test("refreshSessions: only an active session opens by itself (an archived one never)", async () => {
    answers["/api/sessions"] = { sessions: [] };
    answers["/api/sessions?archived=1"] = { sessions: [{ id: "9", title: "old", archived: true }] };
    answers["/api/projects"] = { projects: [] };
    S.list.setState({ view: "archived" } as any); // (the archived list shown: loaded by the refresh)
    try { await P.refreshSessions(); } finally { S.list.setState({ view: "recent", archived: [] } as any); }
    expect([did.some((d) => d[0] === "api" && d[1] === "/api/sessions?archived=1"), did.some((d) => d[0] === "open"), S.session.getState().sid]).toEqual([true, false, null]);
  });

  test("ensureSession: a refused answer (tookSession false: a worktree that could not be made) opens nothing and throws", async () => {
    S.session.setState({ sid: null });
    answers["/api/sessions"] = { sessions: [] };
    answers["/api/projects"] = { projects: [] };
    const took = provided.tookSession;
    provided.tookSession = () => false;
    try {
      const err = await P.ensureSession().catch((e: unknown) => e);
      expect([err instanceof Error, did.some((d) => d[0] === "open"), S.session.getState().sid]).toEqual([true, false, null]);
    } finally { provided.tookSession = took!; await flush(); }
  });

  test("sessionGone: the session part forgets the open one; no login form", () => {
    P.sessionGone();
    expect(did).toEqual([["gone"]]);
  });

  test("onActivity: the server's clock, the rows' busy marks through the list, then the rows' states", () => {
    S.list.setState({ sessions: [{ id: "1" }, { id: "2" }] } as any);
    P.onActivity({ busy: ["2"], ended: {}, now: 123 });
    expect(did.map((d) => d[0])).toEqual(["noteServerClock", "syncRowStates"]);
    expect(did[0]).toEqual(["noteServerClock", 123]);
    expect(S.list.getState().sessions.map((r: any) => !!r.busy)).toEqual([false, true]);
    S.list.setState({ sessions: [] } as any);
  });

  test("sessionUsable: a 401 shows the login form; a state names its title (a kept one wins), project, worktree and a worktree being made", async () => {
    S.list.setState({ sessions: [], archived: [], titles: {} } as any);
    expect(await withFetch(stateFetch(401) as any, () => sessionUsable("31"))).toBe("login");
    expect(did.at(-1)).toEqual(["showLogin"]);
    const st = { items: [{ type: "user", text: "first ask" }], projectId: "pX", worktree: { branch: "b" }, worktreePending: true };
    expect(await withFetch(stateFetch(200, st) as any, () => sessionUsable("31"))).toBe("ok");
    expect([S.list.getState().titles["31"], P.sessionProjects["31"], P.sessionWorktrees["31"], P.sessionPrepares.has("31")]).toEqual(["first ask", "pX", { branch: "b" }, true]);
    S.list.setState({ titles: { 31: "Kept" } } as any);
    expect(await withFetch(stateFetch(200, { items: [{ type: "user", text: "other" }] }) as any, () => sessionUsable("31"))).toBe("ok");
    expect([S.list.getState().titles["31"], "31" in P.sessionWorktrees, P.sessionPrepares.has("31")]).toEqual(["Kept", false, false]);
    S.list.setState({ titles: {} } as any);
  });

  test("the #hash route: signed out keeps the #id as the open one (opened after the login); a gone one goes back to the open session's; neither opens", async () => {
    answers["/api/sessions"] = { sessions: [] };
    answers["/api/sessions?archived=1"] = { sessions: [] };
    answers["/api/projects"] = { projects: [] };
    location.hash = "#41";
    await withFetch(stateFetch(401) as any, async () => { P.onHashChange(); await flush(); });
    expect([S.session.getState().sid, did.some((d) => d[0] === "open"), did.some((d) => d[0] === "showLogin")]).toEqual(["41", false, true]);
    // a list refresh while signed out leaves the #id and the open one alone and stops there (showApp refreshes again)
    did.length = 0;
    await withFetch(stateFetch(401) as any, () => P.refreshSessions());
    expect([S.session.getState().sid, did.filter((d) => ["syncHash", "open", "drawList"].includes(d[0] as string))]).toEqual(["41", []]);
    S.session.setState({ sid: "40" }); did.length = 0;
    location.hash = "#42";
    const only42 = async (p: string) => (String(p).includes("/42/") ? stateFetch(404)() : stateFetch(200, { items: [] })());
    await withFetch(only42 as any, async () => { P.onHashChange(); await flush(); });
    expect([S.session.getState().sid, did.some((d) => d[0] === "open"), did.at(-1)]).toEqual(["40", false, ["syncHash"]]);
  });

  // (Stage 9.1a, D441) boot: the lists drawn, GET /api/projects on its way; the person edits the #id meanwhile. The
  // hashchange's resolution waits for its own lists; boot's open (showApp's, whose syncHash writes #<it>) comes first.
  // keepAsked (showApp's, after its open) puts the person's address back, so the resolution reads it as its own (before:
  // "stale", nothing; the move lost). (Stage 9.2a) Run through the real showApp (web/features/frame/login.ts) on this
  // page's names, with a session part that writes the address as the page's does (sessionOpen's syncHash; nothing for
  // the one open with its stream) and a syncHash that writes it.
  const { showApp } = require("../web/features/frame/login.ts");
  const { setPage } = require("../web/core/page-ref.ts");
  const { setStores } = require("../web/core/store.ts");
  const held = () => { let go!: (v: unknown) => void; const p = new Promise((r) => { go = r; }); return { p, go }; };
  /**
   * boot on #5 (showApp, the projects held) with the person's `meanwhile` while it waits: "hash" an edited address #`to`
   * (its hashchange; its own list held until boot is done), "click" session 7's row (web/features/sidebar: page.openSession)
   */
  async function bootWith(meanwhile: ("hash" | "click")[], fetchFor: typeof fetch, to = "6"): Promise<void> {
    const rows = { sessions: [{ id: "5", title: "five" }, { id: "6", title: "six" }, { id: "7", title: "seven" }] };
    answers["/api/sessions?archived=1"] = { sessions: [] };
    answers["/api/sessions"] = rows;
    const proj = held(), list2 = held();
    answers["/api/projects"] = proj.p;
    S.session.setState({ sid: "5" }); // (boot: P.current = the #id the page loaded on)
    history.replaceState(null, "", "#5");
    const real = g.__piaynPageSession, sync = provided.syncHash!;
    let streaming: string | null = null;
    const write = () => { const sid = S.session.getState().sid; history.replaceState(null, "", sid ? `#${sid}` : location.pathname); };
    g.__piaynPageSession = { ...real, open: (id: string, title: string) => {
      if (S.session.getState().sid === id && streaming === id) return false; // (already open with its stream: nothing)
      did.push(["open", id, title]); S.session.setState({ sid: id }); streaming = id; write(); return true;
    } };
    provided.syncHash = () => { did.push(["syncHash"]); write(); };
    setPage({ refreshSessions: P.refreshSessions, openSession: P.openSession, keepAsked: (P as any).keepAsked });
    setStores(S); // (showApp reads the page's stores: tests/helpers/web.ts gives each test fresh ones)
    try {
      await withFetch(fetchFor, async () => {
        const booted = showApp();
        await flush();
        answers["/api/sessions"] = list2.p; // (the resolution's own list: on its way while boot opens)
        for (const m of meanwhile) {
          if (m === "hash") { location.hash = `#${to}`; P.onHashChange(); }
          else P.openSession("7", "seven");
        }
        proj.go({ projects: [] });
        await booted;
        list2.go(rows);
        await flush();
      });
    } finally { g.__piaynPageSession = real; provided.syncHash = sync; setPage(null); }
  }
  const opens = () => did.filter((d) => d[0] === "open");
  test("boot (D441): an #id the person went to while boot's lists loaded is opened, its address kept (not undone by boot's open)", async () => {
    await bootWith(["hash"], stateFetch(200, { items: [] }) as any);
    expect([S.session.getState().sid, location.hash, opens()]).toEqual(["6", "#6", [["open", "5", ""], ["open", "6", ""]]]);
  });
  test("boot (D441): one that does not exist (404) leaves boot's session open, the address back to it (syncHash)", async () => {
    await bootWith(["hash"], stateFetch(404) as any, "77");
    expect([S.session.getState().sid, location.hash, opens(), did.at(-1)]).toEqual(["5", "#5", [["open", "5", ""]], ["syncHash"]]);
  });
  // (Stage 9.2a) the person's last move wins: a row clicked after the edited address (the click writes #7 with no
  // hashchange) is newer than that address's resolution, which boot's keepAsked then leaves; boot's own open is no move
  test("boot (9.2a): an edited #id, then a row's click while boot waits: the clicked session stays, its address too; the edited one never opens", async () => {
    await bootWith(["hash", "click"], stateFetch(200, { items: [] }) as any);
    expect([S.session.getState().sid, location.hash, opens()]).toEqual(["7", "#7", [["open", "7", "seven"]]]);
  });
  test("boot (9.2a): a row's click, then an edited #id while boot waits: the edited one opens (the address was last)", async () => {
    await bootWith(["click", "hash"], stateFetch(200, { items: [] }) as any);
    expect([S.session.getState().sid, location.hash, opens()]).toEqual(["6", "#6", [["open", "7", "seven"], ["open", "6", ""]]]);
  });
  test("boot (9.2a): only a row's click while boot waits: the clicked session stays (boot's open of the #id it loaded on does not undo it)", async () => {
    await bootWith(["click"], stateFetch(200, { items: [] }) as any);
    expect([S.session.getState().sid, location.hash, opens()]).toEqual(["7", "#7", [["open", "7", "seven"]]]);
  });
  test("boot (D441): only the newest address — one back to the open #id (or settings) meanwhile leaves boot's open and its address", async () => {
    answers["/api/sessions"] = { sessions: [{ id: "5", title: "five" }, { id: "6", title: "six" }] };
    answers["/api/projects"] = { projects: [] };
    S.session.setState({ sid: "5" });
    location.hash = "#6";
    P.onHashChange(); // (its resolution on its way)
    location.hash = "#5";
    P.onHashChange(); // the newer one: the open #id, nothing to resolve
    (P as any).keepAsked();
    expect(location.hash).toBe("#5");
    await flush();
    expect([S.session.getState().sid, location.hash, did.filter((d) => d[0] === "open")]).toEqual(["5", "#5", []]);
    (P as any).keepAsked(); // (none on its way: nothing)
    expect(location.hash).toBe("#5");
  });
  test("keepAsked (D441): its address write waits for the back stack (whenIdle), as syncHash's does", async () => {
    answers["/api/sessions"] = { sessions: [{ id: "5", title: "five" }, { id: "6", title: "six" }] };
    answers["/api/projects"] = { projects: [] };
    S.session.setState({ sid: "5" });
    location.hash = "#6";
    P.onHashChange(); // (its resolution on its way)
    history.replaceState(null, "", "#5"); // (our go(-n) under way)
    const waiting: (() => void)[] = [];
    g.__piaynPageHead.backStack = { whenIdle: (f: () => void) => waiting.push(f) };
    try {
      (P as any).keepAsked();
      expect([location.hash, waiting.length]).toEqual(["#5", 1]);
      waiting[0]!();
      expect(location.hash).toBe("#6");
    } finally { delete g.__piaynPageHead.backStack; }
    location.hash = "#5";
    P.onHashChange(); // (the open one again: the resolution of #6 left)
    await flush();
  });
});

// (Stage 10.6at) The person's home is kept: refreshSessions opens the most recent session by itself only on the page's
// own ways to no session (the first load, a deleted one, a #id that is gone), not once the person left the open one for
// the home (a sessionClose not through forgetSession: PiP took it, the e2e's close), whether the refresh started before
// that close (a question's send, landing late: FX34's macOS failure) or after it (an unknown busy session's, a step's).
describe("Stage 10.6at: a refresh does not take the person's home", () => {
  const rows = { sessions: [{ id: "5", title: "five" }, { id: "6", title: "six" }] };
  const held = () => { let go!: (v: unknown) => void; const p = new Promise((r) => { go = r; }); return { p, go }; };
  const opens = () => did.filter((d) => d[0] === "open");
  let wired = false;
  /** the page's own sessionClose 10 (web/core/page/app.ts): no session open, the sessions part told */
  const wire = () => {
    if (wired) return;
    wired = true;
    App.on("sessionClose", () => { S.session.setState({ sid: null }); (P as any).sessionClosed?.(); }, 10);
  };

  test("a refresh on its way when the person goes home lands: the home stays; a refresh after it too", async () => {
    wire();
    answers["/api/projects"] = { projects: [] };
    S.session.setState({ sid: "5" });
    const list = held();
    answers["/api/sessions"] = list.p;
    const r = P.refreshSessions(); // (a question's send started it)
    await flush();
    App.emit("sessionClose", "5"); // the person goes home
    list.go(rows);
    await r;
    expect([S.session.getState().sid, opens(), document.documentElement.dataset.view]).toEqual([null, [], "empty"]);
    answers["/api/sessions"] = rows;
    await P.refreshSessions(); // (one started at the home)
    expect([S.session.getState().sid, opens(), (P as any).homeKept()]).toEqual([null, [], true]);
  });

  test("the open session deleted (forgetSession, then the lists): the next one opens, as before — also one opened from the home, and with a refresh on its way", async () => {
    wire();
    answers["/api/projects"] = { projects: [] };
    P.openSession("6", "six"); // (from the home)
    did.length = 0;
    answers["/api/sessions"] = { sessions: [{ id: "5", title: "five" }] };
    P.forgetSession("6");
    await P.refreshSessions();
    expect([S.session.getState().sid, opens(), (P as any).homeKept()]).toEqual(["5", [["open", "5", "five"]], false]);
    did.length = 0;
    const list = held();
    answers["/api/sessions"] = list.p;
    const r = P.refreshSessions();
    await flush();
    P.forgetSession("5");
    list.go({ sessions: [{ id: "6", title: "six" }] });
    await r;
    expect([S.session.getState().sid, opens()]).toEqual(["6", [["open", "6", "six"]]]);
  });

  test("after the home, a #id that is gone (404, kept through a login): dropped by the refresh itself, the first listed opens", async () => {
    wire();
    answers["/api/projects"] = { projects: [] };
    App.emit("sessionClose", S.session.getState().sid); // the person goes home
    expect((P as any).homeKept()).toBe(true);
    S.session.setState({ sid: "99" }); // (signed out on #99: kept as the open one)
    did.length = 0;
    answers["/api/sessions"] = rows;
    answers["/api/sessions?archived=1"] = { sessions: [] };
    const was = g.fetch;
    g.fetch = async () => new Response("", { status: 404 });
    try { await P.refreshSessions(); } finally { g.fetch = was; }
    expect([S.session.getState().sid, opens(), (P as any).homeKept()]).toEqual(["5", [["open", "5", "five"]], false]);
    S.session.setState({ sid: null });
  });
});

describe("Stage 8.9c (was ui-find's source check of resetEarlier)", () => {
  test("resetEarlier: another session (or none) closes find, its matches not this one's; the same one keeps it", () => {
    const before = S.session.getState().earlier;
    S.session.setState({ earlier: { ...before, sid: "5" } } as any);
    try {
      (P as any).resetEarlier("5");
      expect(did.filter((d) => d[0] === "findClose")).toEqual([]);
      (P as any).resetEarlier("6");
      (P as any).resetEarlier(null);
      expect(did.filter((d) => d[0] === "findClose")).toEqual([["findClose", false], ["findClose", false]]);
      expect(did.filter((d) => d[0] === "resetEarlier").map((d) => d[1])).toEqual(["5", "6", null]);
    } finally { S.session.setState({ earlier: before } as any); }
  });
});
