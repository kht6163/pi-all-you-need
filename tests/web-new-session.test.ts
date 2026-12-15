// A new session and its worktree's preparation (Stage 2.2b, 2.3b, 3.0l, 6.8g, 6.8h, 6.8k D365; React-side since Stage
// 8.5l): web/features/new-session/model.ts in happy-dom with a fake api and a fake vanilla page (notice, the drawer,
// openSession, the per-session objects, the lists' requests). Replaces tests/ui-projects.test.ts's newSession /
// askForProject / targetReady / newOnce source checks, tests/worktrees.test.ts's newSessionBody / postSession /
// tookSession / wtPrepEvent / wtPrepSend ones and tests/ui-back.test.ts's newSession drawer order.
// Chrome: tests/e2e.d/new-busy.ts, tests/e2e.d/worktree-later.ts, tests/e2e.test.ts (New session before the lists).
// Run: bun test tests/web-new-session.test.ts
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = {
  log: [] as unknown[][], current: "", pid: "", noticeMsg: "" as any, sending: false, sendHold: null as null | { sid: string },
  sessionsLoading: null as Promise<unknown> | null, loadProjects: null as null | (() => Promise<void>),
  sessionProjects: {} as Record<string, string>, sessionWorktrees: {} as Record<string, { branch: string }>, sessionPrepares: new Set<string>(), wtHeard: new Map<string, any>(),
};
const app = document.createElement("main");
app.id = "app";
for (const id of ["new", "new-top", "text", "wt-pill"]) { const b = document.createElement(id === "text" ? "textarea" : "button"); b.id = id; app.append(b); }
document.body.append(app);
const regs: string[] = [];
const fns: Record<string, (...a: any[]) => any> = {};
setPage({
  on: (h: string, fn: any, o: number) => { regs.push(`on ${h} ${o}`); fns[h] = fn; },
  onSse: (e: string, fn: any, o: { stream: string; order: number }) => { regs.push(`sse ${e} ${o.order} ${o.stream}`); fns[`sse ${e}`] = fn; },
  notice: (m: any, kind?: string) => { page.noticeMsg = m; page.log.push(["notice", typeof m === "function" ? m() : m, kind ?? "error"]); },
  get noticeMsg() { return page.noticeMsg; },
  leaveSettings: () => page.log.push(["leaveSettings"]), closeProjectMenu: (r: boolean) => page.log.push(["closeProjectMenu", r]),
  setDrawer: (open: boolean) => page.log.push(["drawer", open]), openSessionAs: (id: string, title: string) => { page.current = id; page.log.push(["open", id, title]); },
  emit: (name: string, ...a: unknown[]) => page.log.push(["emit", name, ...a]),
  refreshSessions: async () => { page.log.push(["refreshSessions"]); }, reloadProjects: () => page.log.push(["reloadProjects"]),
  loadProjects: () => page.loadProjects!(), get sessionsLoading() { return page.sessionsLoading; },
  currentSession: () => page.current, currentProjectId: () => page.pid,
  closeOverlays: () => {}, // (the picker's opening: web/features/picker/store.ts)
  sessionGone: () => page.log.push(["gone"]), syncHeader: () => page.log.push(["syncHeader"]),
  get sessionProjects() { return page.sessionProjects; }, get sessionWorktrees() { return page.sessionWorktrees; }, get sessionPrepares() { return page.sessionPrepares; }, get wtHeard() { return page.wtHeard; },
  get sending() { return page.sending; }, get sendHold() { return page.sendHold; },
});
afterAll(() => { setPage(null); });

let answers: ((body: any) => unknown)[] = [];
let posts: any[] = [];
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
const { pageStores } = await import("../web/core/stores.ts");
const { setStores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
await import("../web/features/new-session/index.ts");
const M = await import("../web/features/new-session/model.ts");
const Late = await import("../web/features/new-session/late.ts"); // (Stage 12.4m: the env menu, the old option's drop)
const { port } = await import("../web/core/ports.ts");
const P = new Proxy({}, { get: (_t, n: string) => port(n) }) as Record<string, unknown>; // (Stage 8.9g: the page's ports)
const picker: unknown[][] = [];
// (Stage 8.9g) web/features/picker imported (was PiaynBridge.provided.openPicker): its openings, as asked
const { pk } = await import("../web/features/picker/store.ts");
pk.subscribe((s, was) => { if (s.gen !== was.gen) picker.push([s.mode, { first: s.first, files: s.pending?.files, pasted: !!s.pending?.pasted }]); });
const L = () => pageStores().list;
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  setStores(pageStores());
  setApi(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    posts.push([path, body]);
    const a = answers.shift()?.(body);
    if (a instanceof Error) throw a;
    return a;
  });
  answers = []; posts = []; picker.length = 0;
  Object.assign(page, { log: [], current: "", pid: "", noticeMsg: "", sending: false, sendHold: null, sessionsLoading: null, loadProjects: async () => {}, sessionProjects: {}, sessionWorktrees: {}, sessionPrepares: new Set(), wtHeard: new Map() });
  L().setState({ projects: [{ id: "pA", path: "/a", name: "Alpha" }, { id: "pB", path: "/b", name: "Beta" }] as never, projectsLoaded: true, loaded: true, sessions: [], projectsUnreadable: false });
  pageStores().ui.setState({ homeEnv: null } as never);
});

describe("Stage 8.5l: a new session (web/features/new-session)", () => {
  test("the hub and what it lends: event worktree on both streams at 183, composeText 13; the page's names; no remembered option", () => {
    expect(regs.sort()).toEqual(["on composeText 13", "sse worktree 183 both"]);
    for (const n of ["newSession", "postSession", "newOnce", "tookSession", "targetReady", "newTarget", "askForProject", "syncNewTarget", "newBusy"]) expect([n, typeof P[n]]).toEqual([n, "function"]);
    expect(["ownWorktree" in pageStores().ui.getState(), "loadOwnWorktree" in M]).toEqual([false, false]);
  });

  test("(Stage 10.3d, D484, the owner's answer 4) the old browser-wide option is dropped (at the first idle after boot since Stage 12.4m): its key goes; where it was on, one line once the projects are known says where the choice is now", () => {
    L().setState({ projectsLoaded: false });
    localStorage.setItem("piayn.ownWorktree", "1");
    Late.dropOldOption();
    expect([localStorage.getItem("piayn.ownWorktree"), page.log]).toEqual([null, []]);
    L().setState({ projectsLoaded: true });
    L().setState({ rev: 1 });
    expect(page.log).toEqual([["notice", tt("worktree.moved"), "info"]]);
    page.log = [];
    localStorage.setItem("piayn.ownWorktree", "0");
    Late.dropOldOption();
    Late.dropOldOption();
    expect([localStorage.getItem("piayn.ownWorktree"), page.log]).toEqual([null, []]);
  });

  test("newSession: POST with the project (a project whose new sessions get a worktree asks for one in the background), the drawer closed in the task that opens it, its id; sessionCreated; skipped files said", async () => {
    answers = [() => ({ id: 7, projectId: "pA" })];
    expect(await M.newSession("pA")).toBe("7");
    expect(posts).toEqual([["/api/sessions", { projectId: "pA" }]]);
    expect(page.log.filter((x) => x[0] !== "notice")).toEqual([["leaveSettings"], ["closeProjectMenu", false], ["emit", "sessionCreated", "7"], ["drawer", false], ["open", "7", tt("session.new")], ["refreshSessions"]]);
    expect([page.sessionProjects["7"], document.activeElement?.id]).toEqual(["pA", "text"]);
    // (Stage 10.3d, D484) the project's env: worktree + background; a project that cannot have one: a normal session, and why
    L().setState({ projects: [{ id: "pA", path: "/a", name: "Alpha", worktree: { env: "ask", set: true } }, { id: "pB", path: "/b", name: "Beta", worktree: { env: "worktree", set: true } }] as never });
    posts = []; page.log = [];
    answers = [() => coded("worktree_unavailable", { reason: "not_git" }), () => ({ id: 8, skipped: ["big.bin"] })];
    expect(await M.newSession("pB")).toBe("8");
    expect(posts).toEqual([["/api/sessions", { projectId: "pB", worktree: true, background: true }], ["/api/sessions", { projectId: "pB", worktree: false }]]);
    expect(page.log.filter((x) => x[0] === "notice")).toEqual([
      ["notice", tt("worktree.fallback", { error: W.lib.requestErrorText("worktree_unavailable", "x", { reason: "not_git" }) }), "info"],
      ["notice", tt("worktree.skipped", { count: 1 }), "info"],
    ]);
    // the tooltip names the target (no worktree word: the browser-wide option went)
    page.current = "8"; page.pid = "pB";
    M.syncNewTarget();
    expect(document.getElementById("new-top")!.getAttribute("aria-label")).toBe(tt("project.newSessionIn", { name: "Beta" }));
    // "ask" (Stage 12.4m, D638; the sheet at once until then, 10.3e): a small menu under the button that asked — This
    // folder / New worktree / Worktree settings… (the home chip's words) — nothing sent until one is picked
    posts = [];
    const { wtSheet, closeWorktreeSheet } = await import("../web/features/worktree-setup/store.ts");
    const { openMenu, close } = await import("../web/core/menus.ts");
    const btn = document.body.appendChild(document.createElement("button"));
    const menu = () => { const m = openMenu(); return m && [m.kind, m.arg, m.button === btn, m.entries.map((e: any) => (e.sep ? "-" : `${e.act} ${e.icon} ${e.label}`))]; };
    const pick = async (act: string) => { const m = openMenu()!, e = m.entries.find((x: any) => x.act === act) as any; close(false); await e.run(m.arg); };
    expect(await M.newSession("pA", btn)).toBe(undefined);
    expect([posts, wtSheet.getState().open, menu(), btn.getAttribute("aria-expanded")])
      .toEqual([[], false, ["env", "pA", true, ["here folder home.envHere", "worktree git-branch home.envWorktree", "-", "settings settings home.envSettings"]], "true"]);
    // the same button again closes it
    await M.newSession("pA", btn);
    expect([openMenu(), btn.getAttribute("aria-expanded")]).toEqual([null, "false"]);
    // This folder: the project folder; New worktree: a worktree by the project's settings (in the background)
    answers = [() => ({ id: 11 }), () => ({ id: 12, worktreePending: true })];
    page.log = [];
    await M.newSession("pA", btn);
    await pick("here");
    await M.newSession("pA", btn);
    await pick("worktree");
    expect(posts).toEqual([["/api/sessions", { projectId: "pA" }], ["/api/sessions", { projectId: "pA", worktree: true, background: true }]]);
    expect(page.log.filter((x) => x[0] === "open").map((x) => x[1])).toEqual(["11", "12"]);
    // Worktree settings…: the "New worktree session" sheet, as before
    posts = [];
    await M.newSession("pA", btn);
    await pick("settings");
    expect([posts, wtSheet.getState().open, wtSheet.getState().pid]).toEqual([[], true, "pA"]);
    closeWorktreeSheet(false);
    // no button (Alt N, the launcher): under New session where it shows, else at a point; never without a place
    await M.newSession("pA");
    expect([openMenu()?.kind, !!(openMenu()?.button || openMenu()?.at)]).toEqual(["env", true]);
    close(false);
    btn.remove();
    // the home's chip: this tab's next session in that project only; another project's keeps its own
    pageStores().ui.setState({ homeEnv: { pid: "pB", env: "here" } } as never);
    expect([M.envFor("pA"), M.envFor("pB")]).toEqual(["ask", "here"]);
    posts = [];
    answers = [() => ({ id: 10 })];
    expect(await M.newSession("pB")).toBe("10");
    expect([posts, (pageStores().ui.getState() as any).homeEnv, M.envFor("pB")]).toEqual([[["/api/sessions", { projectId: "pB", worktree: false }]], null, "worktree"]);
  });

  test("no project named: the target after the lists (targetReady waits for both requests, a repeated call meanwhile dropped); none usable: the picker asks; unreadable: a notice only", async () => {
    let lists!: () => void;
    page.sessionsLoading = new Promise<void>((r) => { lists = r; });
    L().setState({ loaded: false });
    answers = [() => ({ id: 9 })];
    const a = M.newSession(), b = M.newSession();
    await wait();
    expect(posts).toEqual([]);
    L().setState({ loaded: true, sessions: [{ id: "1", projectId: "pB", updatedAt: 5 }] as never });
    lists();
    expect([await a, await b]).toEqual(["9", undefined]);
    expect(posts).toEqual([["/api/sessions", { projectId: "pB" }]]); // (the most recent session's project)
    expect(M.targetReady()).toBe(null);
    // only unusable projects: the picker with its reason, no POST
    L().setState({ projects: [{ id: "pA", path: "/a", available: false, reason: "project_missing" }] as never, sessions: [] });
    posts = [];
    expect(await M.newSession()).toBe(undefined);
    expect([posts, picker.at(-1)]).toEqual([[], ["new", { first: "noneUsable", files: undefined, pasted: false }]]);
    L().setState({ projectsUnreadable: true });
    page.log = [];
    M.askForProject({ files: [] });
    expect([picker.length, page.log]).toEqual([1, [["notice", tt("err.projects_unreadable"), "error"]]]);
  });

  test("one at a time per project (6.8g): a second call gets the first's promise and sends nothing; busy meanwhile (6.8h) and said after a second; a failure said once, the projects again", async () => {
    let release!: (v: unknown) => void;
    answers = [() => new Promise((r) => { release = r; })];
    L().setState({ sessions: [{ id: "1", projectId: "pA", updatedAt: 5 }] as never });
    const a = M.newSession("pA");
    await wait();
    const b = M.newSession("pA");
    expect([M.newBusy("pA"), [...M.ns.getState().pending], document.getElementById("new")!.getAttribute("aria-busy")]).toEqual([true, ["pA"], "true"]);
    expect(page.log.filter((x) => x[0] === "notice")).toEqual([["notice", tt("project.creating", { name: "Alpha" }), "info"]]); // (at once on a repeated call)
    release({ id: 11 });
    expect([await a, await b, posts.length, M.newBusy("pA"), document.getElementById("new")!.hasAttribute("aria-busy")]).toEqual(["11", "11", 1, false, false]);
    expect(page.log.at(-1)).toEqual(["notice", "", "error"]); // (the "creating" line goes when it opens)
    // a failure: said by the call that sent it only
    answers = [() => new Promise((_, no) => { release = () => no(coded("project_missing")); })];
    const c = M.newSession("pB");
    await wait();
    const d = M.newSession("pB");
    page.log = [];
    release(null);
    await Promise.all([c, d]);
    expect(page.log.filter((x) => (x[0] === "notice" && x[1]) || x[0] === "reloadProjects")).toEqual([["notice", tt("project.openFailed", { error: W.lib.requestErrorText("project_missing", "project_missing") }), "error"], ["reloadProjects"]]);
  });

  test("its worktree made after (6.8k, D365): kept pending; the event first (failed: not opened, said); event worktree made / failed for the open, own or another tab's session; a send meanwhile is told it waits", async () => {
    // pending: kept; the pill's state comes from sessionPrepares (app.js)
    expect(M.tookSession({ id: "20", worktreePending: true } as never, "pA")).toBe(true);
    expect([page.sessionPrepares.has("20"), page.sessionProjects["20"]]).toEqual([true, "pA"]);
    // made: the branch, the open session's header; its files too big to copy said
    page.current = "20";
    fns["sse worktree"]!({ data: JSON.stringify({ id: "20", branch: "piayn/20", skipped: 2 }) });
    expect([page.sessionPrepares.has("20"), page.sessionWorktrees["20"], page.log.filter((x) => x[0] !== "refreshSessions")]).toEqual([false, { branch: "piayn/20" }, [["syncHeader"], ["notice", tt("worktree.skipped", { count: 2 }), "info"]]]);
    // the event before the POST's answer: a failure means it is not opened
    fns["sse worktree"]!({ data: JSON.stringify({ id: "21", failed: { error: "e", code: "worktree_failed" } }) });
    page.log = [];
    expect(M.tookSession({ id: "21", worktreePending: true } as never, "pA")).toBe(false);
    expect(page.log).toEqual([["notice", tt("worktree.prepareFailed", { error: W.lib.requestErrorText("worktree_failed", "e") }), "error"]]);
    // failed for the open session: it leaves it with the reason; another tab's: nothing but the lists
    page.current = "22"; page.log = [];
    fns["sse worktree"]!({ data: JSON.stringify({ id: "22", failed: { error: "e", code: "worktree_failed" } }) });
    expect(page.log.map((x) => x[0])).toEqual(["gone", "notice", "refreshSessions"]);
    page.log = [];
    fns["sse worktree"]!({ data: JSON.stringify({ id: "23", failed: { error: "e", code: "worktree_failed" } }) });
    fns["sse worktree"]!({ data: "not json" });
    expect(page.log.map((x) => x[0])).toEqual(["refreshSessions"]);
    // at most WT_HEARD_MAX bodies kept
    for (let i = 0; i < 30; i++) fns["sse worktree"]!({ data: JSON.stringify({ id: `x${i}`, branch: "b" }) });
    expect(page.wtHeard.size).toBe(M.WT_HEARD_MAX);
    // a send while the open session's folder is made: the notice once the send is under way; its event clears it
    page.current = "30"; page.log = [];
    document.getElementById("wt-pill")!.classList.add("preparing");
    page.sending = true; page.sendHold = { sid: "30" };
    fns.composeText!({ phase: "send", sid: "30" });
    fns.composeText!({ phase: "sent", sid: "30" });
    await wait();
    expect(page.log).toEqual([["notice", tt("worktree.sendWaits"), "info"]]);
    fns["sse worktree"]!({ data: JSON.stringify({ id: "30", branch: "piayn/30" }) });
    expect(page.log.slice(1, 2)).toEqual([["notice", "", "error"]]);
    document.getElementById("wt-pill")!.classList.remove("preparing");
  });
});
