// Settings > Projects as React (Stage 2.2b, 2.4d, 6.0k; React since Stage 8.5k, D417's tab): web/features/projects in
// happy-dom with a fake api and a fake vanilla page (its hub's App.on, confirmDanger, notice, the model list, the lists'
// redraws). Replaces tests/ui-projects.test.ts's settings-projects.js source checks (the rename, deleteProject, the
// model entry and openProjectModel, the row's model list and its save, the tab's load) and tests/web-cleanup.test.tsx's
// "deleteProject asks the project's look first" check. Chrome: tests/e2e.d/cleanup.ts (__piayn.deleteProject).
// Run: bun test tests/web-projects.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { settingsTabIcon, settingsTabs } from "./helpers/source.ts";
import { pageDoc } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const MODELS = [
  { provider: "stub", id: "a", name: "Model A", reasoning: true, thinkingLevels: ["off", "low", "high"] },
  { provider: "stub", id: "b", name: "Model B", reasoning: true, thinkingLevels: ["off", "high"] },
  { provider: "stub", id: "c", name: "Model C" },
];
const page = {
  hooks: new Map<string, (...a: any[]) => any>(),
  log: [] as unknown[][],
  answer: true,
  confirms: [] as { title: string; body: string[][] }[],
  current: "", pid: "", pinned: false, favs: null as string[] | null,
};
const pane = document.createElement("section");
pane.id = "st-projects";
document.body.append(pane);
const newBtn = document.createElement("button");
newBtn.id = "new";
document.body.append(newBtn);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.set(`${name} ${order}`, fn); },
  closeOverlays: (o: string) => page.log.push(["closeOverlays", o]), renderConfirm: () => page.log.push(["renderConfirm"]),
  confirmDanger: async (o: any) => { page.confirms.push({ title: o.title(), body: o.body() }); return page.answer; },
  notice: (fn: () => string, kind: string) => page.log.push(["notice", fn(), kind]),
  renderSessions: () => page.log.push(["renderSessions"]),
  refreshSessions: async () => { page.log.push(["refreshSessions"]); },
  syncReady: () => page.log.push(["syncReady"]),
  refreshSessionModel: () => page.log.push(["refreshSessionModel"]),
  forgetSession: (id: string, render: boolean) => page.log.push(["forget", id, render]),
  setDeleting: (id: string | null) => page.log.push(["deleting", id]),
  deletingNow: () => (page.log.filter((x) => x[0] === "deleting").at(-1)?.[1] ?? null),
  currentSession: () => page.current, currentProjectId: () => page.pid,
  openSettings: (tab: string) => { page.log.push(["openSettings", tab]); act(() => { pageStores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); }); },
  loadModels: async () => { page.log.push(["loadModels"]); },
  get modelRows() { return MODELS; }, modelsLoading: false,
  get meDefault() { return { provider: "stub", modelId: "c" }; }, get mePinned() { return page.pinned; }, get favoritesState() { return page.favs; },
});
afterAll(() => { setPage(null); });

let answers: Record<string, unknown> = {};
let calls: { path: string; method: string; body: any }[] = [];
const sysAsked: string[] = [];
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
const fakeApi = async (path: string, init?: RequestInit) => {
  // (Stage 11.1l) a row's SYSTEM.md / APPEND_SYSTEM.md lines (web/features/system-files; their own test:
  // tests/web-system-files.test.tsx): never answered here, not in this file's request list (in sysAsked)
  if (path.startsWith("/api/system-files")) { sysAsked.push(path.replace(/^.*=/, "")); return new Promise<unknown>(() => {}); }
  calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
  let a = answers[path];
  if (typeof a === "function") a = await (a as (i?: RequestInit) => unknown)(init);
  if (a instanceof Error) throw a;
  return a ?? {};
};
const { pageStores } = await import("../web/core/stores.ts");
const { setStores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { pageList } = await import("../web/core/list.ts");
const PK = await import("../web/features/picker/store.ts"); // (Stage 8.9h: the tab opens the picker by importing it)
const slots = await import("../web/core/slots.ts");
pageList({ api: (p) => fakeApi(p), storage: () => localStorage });
slots.contribute("settingsProjects", { order: 19, id: "before", Component: () => <p id="t-before">before</p> });
slots.contribute("settingsProjects", { order: 26, id: "after", Component: () => <p id="t-after">after</p> });
await import("../web/features/projects/index.ts");
await W.mountPane("projects"); // (Stage 8.7g: the settings dialog draws the registered pane in #st-projects)
const S = await import("../web/features/projects/store.ts");
const P = await W.exposed() as Record<string, any>; // (Stage 8.9h: what it exposes)

const proj = (o: Record<string, unknown> = {}) => ({ id: "p1", path: "/w/alpha", name: "", color: "blue", colorAuto: true, available: true, sessions: { active: 2, archived: 1 }, defaultModel: null, ...o });
const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const flush = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise((r) => setTimeout(r, 0))); };
const row = (id = "p1") => q(`.sp-row[data-project="${id}"]`)!;
const posts = () => calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body]);

async function show() {
  act(() => { pageStores().ui.setState((u) => ({ page: "settings", settingsTab: "projects", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q("#sp-list .sp-row")).toBe(true));
  await flush();
}

beforeEach(async () => {
  setStores(pageStores());
  setApi(fakeApi);
  answers = { "/api/projects?counts=1": { projects: [proj(), proj({ id: "p2", path: "/w/beta", name: "Beta", colorAuto: false, color: "red", available: false, reason: "project_missing", sessions: undefined })] } };
  calls = [];
  sysAsked.length = 0;
  Object.assign(page, { log: [], answer: true, confirms: [], current: "", pid: "", pinned: false, favs: null });
  act(() => { S.sp.setState({ rows: null, msg: null, edit: null, color: null, model: null, modelBusy: false, query: "", focus: null }); pageStores().ui.setState({ page: "chat" }); });
});

describe("Stage 8.5k: Settings > Projects (React)", () => {
  test("the page and the hub: an empty tab panel, the project menu's entries at 10 and 30, what it lends", async () => {
    expect(pageDoc().getElementById("st-projects")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    expect([...page.hooks.keys()].sort()).toEqual(["headMenu 10", "headMenu 30"]);
    expect(["deleteProject", "projectAdded"].map((n) => typeof P[n])).toEqual(["function", "undefined"]); // (Stage 8.9i: the picker imports ./store.ts projectAdded)
    // the entries (built when the menu opens): the project's model as its text; delete as danger
    const items: any[] = [];
    const menu = { item: (o: any) => items.push(o) };
    page.hooks.get("headMenu 10")!(menu, proj({ defaultModel: { provider: "stub", modelId: "a" } }));
    page.hooks.get("headMenu 30")!(menu, proj());
    expect(items.map((i) => [i.act, i.icon, i.labelClass ?? i.cls, i.text ?? i.label])).toEqual([["model", "sparkle", "hm-model", tt("project.model.current", { model: "Model A" })], ["delete", "trash", "danger", "project.delete"]]);
    // "Default model": this tab with that project's list open
    await act(async () => { items[0].run(proj()); await new Promise((r) => setTimeout(r, 0)); }); // (the store: the tab's lazy chunk since Stage 8.8g2)
    await waitFor(() => expect(!!q('.sp-row[data-project="p1"] .sp-models')).toBe(true));
    expect(page.log.filter((x) => x[0] === "openSettings" || x[0] === "loadModels")).toEqual([["openSettings", "projects"], ["loadModels"]]);
    await waitFor(() => expect((document.activeElement as HTMLInputElement).name).toBe("sp-model"));
    expect((document.activeElement as HTMLInputElement).value).toBe(""); // (the checked row: the global default)
  });

  test("shown: its list loads (GET ?counts=1), the page's projects follow; each row's name, path, counts, status, model; a feature's parts around the list; the add button opens the picker in \"add\" mode", async () => {
    await show();
    expect(calls.map((c) => c.path)).toEqual(["/api/projects?counts=1"]);
    expect([pageStores().list.getState().projects.map((p) => p.id), page.log.filter((x) => x[0] !== "notice").map((x) => x[0])]).toEqual([["p1", "p2"], ["renderSessions", "syncReady"]]);
    expect(qa("#sp-list .sp-row").map((r) => [r.className, r.querySelector(".sp-name")!.textContent, r.querySelector(".sp-path")!.textContent, r.querySelector(".sp-meta")!.textContent, r.querySelector(".sp-model")!.textContent]))
      .toEqual([
        ["sp-row", "alpha", "/w/alpha", `${tt("settings.projects.sessions", { active: 2, archived: 1 })}·${tt("settings.projects.available")}`, tt("project.model.current", { model: W.lib.projectModelText(proj(), MODELS) })],
        ["sp-row unavailable", "Beta", "/w/beta", `${W.lib.projectReasonText({ available: false, reason: "project_missing" })}`, tt("project.model.current", { model: W.lib.projectModelText(proj(), MODELS) })],
      ]);
    const kids = [...q("#st-projects .pv-col")!.children].map((n) => n.id || n.className);
    expect(kids).toEqual(["pv-lede", "sp-tools", "sp-msg", "t-before", "sp-list", "t-after"]);
    // (Stage 12.3w) each row's SYSTEM.md lines ask once the tab's list came; p2 removed elsewhere (another tab, an API
    // call): back to the tab (catchUp, a showing) asks for none until the list comes again, then only for the rows in it;
    // the tab hidden asks for nothing (was: every row at once at each showing and hiding, p2's answered 404)
    await waitFor(() => expect(sysAsked.toSorted()).toEqual(["p1", "p2"]));
    let listed!: (v: unknown) => void;
    answers["/api/projects?counts=1"] = () => new Promise((r) => { listed = r; });
    sysAsked.length = 0;
    act(() => { pageStores().ui.setState((u) => ({ tabShown: u.tabShown + 1 })); });
    await flush();
    expect([sysAsked, qa("#sp-list .sp-row").length, typeof listed]).toEqual([[], 2, "function"]);
    await act(async () => { listed({ projects: [proj()] }); });
    await flush();
    expect([sysAsked, qa("#sp-list .sp-row").map((r) => r.dataset.project)]).toEqual([["p1"], ["p1"]]);
    answers["/api/projects?counts=1"] = { projects: [proj()] };
    act(() => { pageStores().ui.setState({ page: "chat" }); });
    await flush();
    act(() => { pageStores().ui.setState((u) => ({ page: "settings", tabShown: u.tabShown + 1 })); });
    await flush();
    act(() => { pageStores().ui.setState({ page: "chat" }); });
    await flush();
    expect(sysAsked).toEqual(["p1", "p1"]); // (the showing: once more after its list; the hidings: none)
    act(() => { pageStores().ui.setState((u) => ({ page: "settings", tabShown: u.tabShown + 1 })); });
    await flush();
    act(() => { fireEvent.click(q("#sp-add")!); });
    expect([PK.pk.getState().open, PK.pk.getState().mode]).toEqual([true, "add"]);
    act(() => { PK.pk.setState({ open: false }); });
    // a load failure says so; projects.json unreadable warns
    answers["/api/projects?counts=1"] = coded("io_failed");
    await act(() => S.loadSettingsProjects());
    expect([q("#sp-msg")!.className, q("#sp-msg")!.textContent]).toEqual(["pv-meta error", tt("project.loadFailed", { error: W.lib.requestErrorText("io_failed", "io_failed") })]);
    act(() => { S.setSpMsg(null); pageStores().list.setState({ projectsUnreadable: true }); });
    expect([q("#sp-msg")!.className, q("#sp-msg")!.textContent]).toEqual(["pv-meta warn", tt("err.projects_unreadable")]);
    act(() => { pageStores().list.setState({ projectsUnreadable: false }); });
  });

  test("rename in place: the stored name (the automatic one as the placeholder), Enter saves, an emptied field saves \"\", Esc saves nothing; the focus back on the name", async () => {
    await show();
    act(() => S.setSpMsg(() => "old", "ok"));
    fireEvent.click(row().querySelector(".sp-name")!);
    const input = () => row().querySelector<HTMLInputElement>(".sp-rename")!;
    expect([input().value, input().placeholder, document.activeElement, q("#sp-msg")!.hidden]).toEqual(["", "alpha", input(), true]);
    answers["/api/projects/p1/rename"] = (i?: RequestInit) => proj({ name: JSON.parse(String(i!.body)).name });
    input().value = "Renamed";
    await act(async () => { fireEvent.keyDown(input(), { key: "Enter" }); });
    await flush();
    expect([posts().at(-1), row().querySelector(".sp-name")!.textContent, document.activeElement, q("#sp-msg")!.textContent]).toEqual([["/api/projects/p1/rename", { name: "Renamed" }], "Renamed", row().querySelector(".sp-name"), tt("settings.projects.saved")]);
    fireEvent.click(row().querySelector(".sp-name")!);
    input().value = "";
    await act(async () => { fireEvent.keyDown(input(), { key: "Enter" }); });
    await flush();
    expect(posts().at(-1)).toEqual(["/api/projects/p1/rename", { name: "" }]);
    const n = calls.length;
    fireEvent.click(row().querySelector(".sp-name")!);
    input().value = "Nope";
    await act(async () => { fireEvent.keyDown(input(), { key: "Escape" }); });
    await flush();
    expect([calls.length, !!row().querySelector(".sp-rename"), document.activeElement]).toEqual([n, false, row().querySelector(".sp-name")]);
  });

  test("the color palette: opened on the chosen swatch, arrows move without choosing, a click saves; Esc closes it (not settings), the focus back on its button", async () => {
    await show();
    fireEvent.click(row().querySelector('[data-act="color"]')!);
    const sw = () => [...row().querySelectorAll<HTMLElement>(".sp-swatch")];
    expect([row().querySelector('[data-act="color"]')!.getAttribute("aria-expanded"), (document.activeElement as HTMLElement).dataset.colorOpt, sw().map((b) => b.tabIndex)[0]]).toEqual(["true", "", 0]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect([(document.activeElement as HTMLElement).dataset.colorOpt, calls.length]).toEqual([W.lib.PROJECT_COLORS[0], 1]);
    answers["/api/projects/p1/recolor"] = proj({ colorAuto: false, color: "green" });
    await act(async () => { fireEvent.click(sw().find((b) => b.dataset.colorOpt === "green")!); });
    await flush();
    expect([posts().at(-1), (document.activeElement as HTMLElement).dataset.colorOpt, sw().find((b) => b.dataset.colorOpt === "green")!.getAttribute("aria-checked")]).toEqual([["/api/projects/p1/recolor", { color: "green" }], "green", "true"]);
    let out = 0;
    const win = () => { out++; };
    addEventListener("keydown", win);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    removeEventListener("keydown", win);
    await flush();
    expect([out, !!row().querySelector(".sp-palette"), document.activeElement]).toEqual([0, false, row().querySelector('[data-act="color"]')]);
  });

  test("the model list: the global default first, the models by provider; a choice saves (keeping a level the model has); the levels; the open session's chip follows; locked under --model", async () => {
    page.current = "s1"; page.pid = "p1";
    answers["/api/projects?counts=1"] = { projects: [proj({ defaultModel: { provider: "stub", modelId: "a", thinkingLevel: "high" } })] };
    await show();
    fireEvent.click(row().querySelector('[data-act="model"]')!);
    await flush();
    const ins = () => [...row().querySelectorAll<HTMLInputElement>('input[name="sp-model"]')];
    expect([ins().map((i) => [i.value, i.checked]), (document.activeElement as HTMLInputElement).value]).toEqual([[["", false], ["stub/a", true], ["stub/b", false], ["stub/c", false]], "stub/a"]);
    expect(row().querySelector(".pv-model.selected .pv-name")!.textContent).toBe("Model A");
    // arrows move without choosing
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect([(document.activeElement as HTMLInputElement).value, posts().length]).toEqual(["stub/b", 0]);
    answers["/api/projects/p1/model"] = (i?: RequestInit) => { const b = JSON.parse(String(i!.body)); return proj({ defaultModel: b.model === null ? null : { provider: b.provider, modelId: b.modelId, thinkingLevel: b.thinkingLevel } }); };
    await act(async () => { fireEvent.click(ins()[2]!); });
    await flush();
    expect(posts().at(-1)).toEqual(["/api/projects/p1/model", { provider: "stub", modelId: "b", thinkingLevel: "high" }]); // (b has "high")
    expect(page.log.filter((x) => x[0] === "refreshSessionModel" || x[0] === "syncReady").slice(-2)).toEqual([["refreshSessionModel"], ["syncReady"]]);
    expect([q("#sp-msg")!.textContent, (document.activeElement as HTMLInputElement).value]).toEqual([tt("project.model.saved", { name: "alpha", model: "Model B" }), "stub/b"]);
    // its levels: a click saves another
    expect([...row().querySelectorAll<HTMLElement>("[data-plevel]")].map((b) => [b.dataset.plevel, b.getAttribute("aria-checked")])).toEqual([["off", "false"], ["high", "true"]]);
    await act(async () => { fireEvent.click(row().querySelector('[data-plevel="off"]')!); });
    await flush();
    expect([posts().at(-1), (document.activeElement as HTMLElement).dataset.plevel]).toEqual([["/api/projects/p1/model", { provider: "stub", modelId: "b", thinkingLevel: "off" }], "off"]);
    // the global default: {model: null}
    await act(async () => { fireEvent.click(ins()[0]!); });
    await flush();
    expect([posts().at(-1), q("#sp-msg")!.textContent]).toEqual([["/api/projects/p1/model", { model: null }], tt("project.model.cleared", { name: "alpha" })]);
    // Esc closes the list, the focus back on its button
    fireEvent.keyDown(ins()[0]!, { key: "Escape" });
    await flush();
    expect([!!row().querySelector(".sp-models"), document.activeElement]).toEqual([false, row().querySelector('[data-act="model"]')]);
    // --model pins it: every row disabled, nothing saved
    page.pinned = true;
    fireEvent.click(row().querySelector('[data-act="model"]')!);
    await flush();
    expect([ins().every((i) => i.disabled), row().querySelector(".pv-banner")!.textContent]).toEqual([true, tt("model.pinned", { model: "stub/c" })]);
    // the favorites first, as in every model menu (groupModelRows with the favorites)
    page.pinned = false; page.favs = ["stub/c"];
    fireEvent.keyDown(ins()[0]!, { key: "Escape" });
    await flush();
    fireEvent.click(row().querySelector('[data-act="model"]')!);
    await flush();
    const first = row().querySelector(".pv-group")!;
    expect([first.className, first.getAttribute("aria-label"), [...first.querySelectorAll<HTMLInputElement>('input[name="sp-model"]')].map((i) => i.value)]).toEqual(["pv-group fav", tt("model.favorites"), ["stub/c"]]);
  });

  test("delete (settings and the sidebar): the project's worktree look asked first, the counts, #confirm; changed counts ask again; Cancel sends nothing; yes removes with the counts, forgets the deleted sessions", async () => {
    // (Stage 8.9h) the project's worktree look: web/features/cleanup's, imported (its GET first, then the counts')
    answers["/api/cleanup/worktrees?project=p1"] = { worktrees: 2, changes: 3 };
    await show();
    page.current = "s7"; page.pid = "p1";
    calls = [];
    page.answer = false;
    await act(async () => { fireEvent.click(row().querySelector('[data-act="remove"]')!); });
    await flush();
    expect([calls.map((c) => c.path), page.confirms.at(-1)!.title]).toEqual([["/api/cleanup/worktrees?project=p1", "/api/projects?counts=1", "/api/memory/p1", "/api/mcp?project=p1"], tt("project.deleteTitle", { name: "alpha" })]);
    expect(page.confirms.at(-1)!.body).toEqual([["cf-warn", tt("project.deleteSessions", { total: 3, active: 2, archived: 1 })], ["cf-note", tt("cleanup.total", { count: 2 })], ["cf-warn", tt("cleanup.totalChanges", { count: 3 })], ["cf-note", tt("project.deleteKeeps")]]);
    expect(posts()).toEqual([]);
    // yes: the server saw other counts first (409 project_changed): asked again with them, saying they changed
    page.answer = true;
    let n = 0;
    answers["/api/projects/p1/remove"] = (i?: RequestInit) => {
      n++;
      if (n === 1) throw coded("project_changed", { active: 4, archived: 0, trash: 2 });
      expect(page.log.filter((x) => x[0] === "deleting").at(-1)).toEqual(["deleting", "s7"]); // (the open session's own `gone` shows no notice)
      return { deleted: ["s7", "s8"] };
    };
    await act(async () => { await S.deleteProject(proj() as never, "settings"); });
    await flush();
    expect(posts()).toEqual([["/api/projects/p1/remove", { sessions: "delete", expect: { active: 2, archived: 1, trash: 0 } }], ["/api/projects/p1/remove", { sessions: "delete", expect: { active: 4, archived: 0, trash: 2 } }]]);
    expect(page.confirms.at(-1)!.body[0]).toEqual(["cf-warn", tt("err.project_changed", { active: 4, archived: 0, trash: 2 })]);
    expect(page.confirms.at(-1)!.body[2]).toEqual(["cf-warn", tt("project.deleteTrash", { count: 2 })]);
    expect(page.log.filter((x) => x[0] === "forget")).toEqual([["forget", "s7", false], ["forget", "s8", false]]);
    expect([q("#sp-msg")!.textContent, document.activeElement?.id]).toEqual([tt("project.deleted", { name: "alpha", count: 2 }), "sp-add"]);
    // from the sidebar: the notice line, the focus on New session
    page.current = ""; calls = []; page.log = [];
    answers["/api/projects/p1/remove"] = { deleted: [] };
    await act(async () => { await S.deleteProject(proj() as never, "sidebar"); });
    expect([page.log.find((x) => x[0] === "notice"), document.activeElement?.id]).toEqual([["notice", tt("project.deleted", { name: "alpha", count: 0 }), "info"], "new"]);
    // (Stage 13.1e, D672) only sessions in the trash, its notes and its own MCP servers (not a global one): each said
    const rows = answers["/api/projects?counts=1"];
    answers["/api/projects?counts=1"] = { projects: [proj({ sessions: { active: 0, archived: 0, trash: 2 } })] };
    answers["/api/memory/p1"] = { notes: [{ id: "a" }, { id: "b" }, { id: "c" }] };
    answers["/api/mcp?project=p1"] = { servers: [{ id: "g", scope: "global" }, { id: "x", scope: "project", projectId: "p1" }] };
    await act(async () => { await S.deleteProject(proj() as never, "sidebar"); });
    expect(page.confirms.at(-1)!.body).toEqual([["cf-warn", tt("project.deleteTrash", { count: 2 })], ["cf-note", tt("cleanup.total", { count: 2 })], ["cf-warn", tt("cleanup.totalChanges", { count: 3 })], ["cf-warn", tt("project.deleteNotes", { count: 3 })], ["cf-warn", tt("project.deleteMcp", { count: 1 })], ["cf-note", tt("project.deleteKeeps")]]);
    expect(posts().at(-1)).toEqual(["/api/projects/p1/remove", { sessions: "delete", expect: { active: 0, archived: 0, trash: 2 } }]);
    // (Stage 13.2a) asked again after a delete that did not end: no session is there any more, one is still being cleaned
    // up — it and what its worktrees lose are said (before: "has no sessions"); the answer's `left` is said
    answers["/api/projects?counts=1"] = { projects: [proj({ sessions: { active: 0, archived: 0, left: 1 } })] };
    answers["/api/projects/p1/remove"] = { deleted: [], left: 1 };
    await act(async () => { await S.deleteProject(proj() as never, "sidebar"); });
    expect(page.confirms.at(-1)!.body.slice(0, 3)).toEqual([["cf-warn", tt("project.deleteLeft", { count: 1 })], ["cf-note", tt("cleanup.total", { count: 2 })], ["cf-warn", tt("cleanup.totalChanges", { count: 3 })]]);
    expect(page.log.filter((x) => x[0] === "notice").at(-1)?.[1]).toBe(`${tt("project.deleted", { name: "alpha", count: 0 })}. ${tt("project.deletedLeft", { count: 1 })}`);
    // (Stage 13.2v) its SSH host not connected: the uploads stay there, so not "deleted" in the same window
    const look = answers["/api/cleanup/worktrees?project=p1"];
    answers["/api/cleanup/worktrees?project=p1"] = { worktrees: 1, unknown: 1, offline: true };
    await act(async () => { await S.deleteProject(proj() as never, "sidebar"); });
    const said = page.confirms.at(-1)!.body.map((x: string[]) => x[1]);
    expect([said.includes(tt("cleanup.totalOffline")), said.at(-1), said.includes(tt("project.deleteKeeps"))]).toEqual([true, tt("project.deleteKeepsOffline"), false]);
    answers["/api/cleanup/worktrees?project=p1"] = look;
    // one of these not read: said, not asked (nothing goes unsaid)
    const asked = page.confirms.length;
    answers["/api/mcp?project=p1"] = coded("mcp_x");
    await act(async () => { await S.deleteProject(proj() as never, "sidebar"); });
    expect([page.confirms.length, page.log.filter((x) => x[0] === "notice").at(-1)?.[2]]).toEqual([asked, "error"]);
    answers["/api/projects?counts=1"] = rows;
  });

  test("the folder picker's \"add\": said in the tab's line, the lists again", async () => {
    await show();
    calls = [];
    await act(async () => { S.projectAdded("p2", proj({ id: "p2", name: "Beta" }) as never); await new Promise((r) => setTimeout(r, 0)); });
    await flush();
    expect([q("#sp-msg")!.textContent, calls.map((c) => c.path), page.log.some((x) => x[0] === "renderSessions")]).toEqual([tt("settings.projects.added", { name: "Beta" }), ["/api/projects?counts=1"], true]);
  });

  test("(Stage 11.6c, RV2 #3) a recolor's answer: the tab's GET and the sidebar's, asked before it and landing after, do not take it back", async () => {
    await show();
    const late: (() => void)[] = [];
    const held = (v: unknown) => () => new Promise((r) => { late.push(() => r(v)); });
    const old = { projects: [proj(), proj({ id: "p2", path: "/w/beta" })] };
    answers["/api/projects?counts=1"] = held(old);
    answers["/api/projects"] = held(old);
    let tab!: Promise<void>, side!: Promise<void>;
    act(() => { tab = S.loadSettingsProjects(); side = pageList().loadProjects(); });
    answers["/api/projects/p1/recolor"] = proj({ colorAuto: false, color: "green" });
    await act(() => S.recolorProject(proj() as never, "green"));
    await act(async () => { for (const go of late) go(); await tab; await side; });
    expect([S.sp.getState().rows!.find((r) => r.id === "p1")!.color, pageStores().list.getState().projects.find((p) => p.id === "p1")!.color]).toEqual(["green", "green"]);
  });
});
