// The "New worktree session" sheet and its ways in (Stage 10.3e; design .wt/notes/10.3/design/01-choice-ui.md §2–3, §5):
// web/features/worktree-setup's sheet (a lazy chunk) in happy-dom with a fake api and a stand-in page. A project whose
// new sessions are "ask each time" opens the sheet from New session instead of making one; the sheet's base (local /
// remote groups), a fetch only from a remote-tracking base, the changes carried only from the HEAD, ignored files and
// the setup command on or off, the new branch's name; Enter makes it (POST /api/sessions with what the sheet says), Esc
// closes it; a refusal stays in the sheet. The home's "Worktree settings…" applies it to this tab's next session.
// `event: worktree`'s steps keep the session preparing; its end says what did not go as asked.
// Server side: tests/worktree-base.test.ts, tests/worktree-copy.test.ts, tests/worktree-setup.test.ts; Chrome:
// tests/e2e.d/worktree-setup.ts. Run: bun run t tests/web-worktree-sheet.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";
import { decls } from "./helpers/sheet.ts";
// (Stage 11.7e, D585) worktree-setup.css parsed (tests/helpers/sheet.ts): a rule's declarations, not its text
const wts = (sel: string) => decls(sel, { file: "features/worktree-setup/worktree-setup.css" }) ?? {};

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = {
  hooks: [] as [string, number][], hookFns: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>][], layers: [] as [string, () => void][], log: [] as unknown[][],
  current: "", sessionProjects: {} as Record<string, string>, sessionWorktrees: {} as Record<string, { branch: string }>,
  sessionPrepares: new Set<string>(), wtHeard: new Map<string, any>(),
};
const app = document.createElement("main");
app.id = "app";
for (const id of ["new", "new-top", "text", "wt-pill"]) { const b = document.createElement(id === "text" ? "textarea" : "button"); b.id = id; app.append(b); }
document.body.append(app);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.hookFns.set(`${name} ${order}`, fn); },
  onSse: () => {},
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  sheetOpener: () => null, focusBack: () => false, syncInert: () => {},
  notice: (m: any, kind?: string) => page.log.push(["notice", typeof m === "function" ? m() : m, kind ?? "error"]),
  noticeMsg: "",
  leaveSettings: () => page.log.push(["leaveSettings"]), closeProjectMenu: () => {}, setDrawer: (o: boolean) => page.log.push(["drawer", o]),
  openSessionAs: (id: string) => { page.current = id; page.log.push(["open", id]); }, emit: () => {},
  refreshSessions: async () => {}, reloadProjects: () => {}, syncNewTarget: () => page.log.push(["syncNewTarget"]), syncHeader: () => {},
  currentSession: () => page.current, currentProjectId: () => "",
  get sessionProjects() { return page.sessionProjects; }, get sessionWorktrees() { return page.sessionWorktrees; },
  get sessionPrepares() { return page.sessionPrepares; }, get wtHeard() { return page.wtHeard; },
  projectLabel: (p: any) => p?.name || p?.path, projectById: (id: string) => ({ id, path: `/w/${id}`, name: id }),
});
afterAll(() => { setPage(null); });

let answers: Record<string, unknown> = {};
let calls: { path: string; method: string; body: any }[] = [];
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
const fakeApi = async (path: string, init?: RequestInit) => {
  calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
  let a = answers[`${init?.method ?? "GET"} ${path}`] ?? answers[path];
  if (typeof a === "function") a = await (a as (i?: RequestInit) => unknown)(init);
  if (a instanceof Error) throw a;
  return a ?? {};
};
const { pageStores } = await import("../web/core/stores.ts");
const { setStores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
await act(async () => { await import("../web/features/new-session/index.ts"); await import("../web/features/worktree-setup/index.ts"); });
await W.partsKept("layers");
const M = await import("../web/features/new-session/model.ts");
const S = await import("../web/features/worktree-setup/store.ts");

const SETTINGS = { env: "ask", base: { kind: "head" }, fetch: false, carry: true, copy: { use: "off", patterns: [] }, setup: null as null | { command: string }, branchPrefix: "piayn/" };
const LOOK = (s: Record<string, unknown> = {}) => ({ settings: { ...SETTINGS, ...s }, support: { ok: true }, head: { branch: "main" }, defaultBranch: "origin/main", remotes: ["origin"], include: false });
const BRANCHES = { head: "main", local: [{ name: "main", ref: "refs/heads/main" }, { name: "feat/x", ref: "refs/heads/feat/x" }], remote: [{ name: "origin/main", ref: "refs/remotes/origin/main" }], more: false };
const proj = (id: string, env = "ask") => ({ id, path: `/w/${id}`, name: id, available: true, worktree: { env, set: true } });
const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const flush = async () => { for (let i = 0; i < 8; i++) await act(() => new Promise((r) => setTimeout(r, 0))); };
const sessionPosts = () => calls.filter((c) => c.method === "POST" && c.path === "/api/sessions").map((c) => c.body);
async function opened(look = LOOK(), mode: "make" | "apply" = "make") {
  answers["/api/projects/p1/worktree"] = look;
  act(() => S.openWorktreeSheet("p1", mode));
  await waitFor(() => expect(!!$("wts-base")).toBe(true));
  await flush();
}

beforeEach(() => {
  setStores(pageStores());
  setApi(fakeApi);
  answers = { "/api/projects/p1/worktree": LOOK(), "/api/projects/p2/worktree": LOOK(), "/api/projects/p2/branches": BRANCHES, "/api/projects/p1/branches": BRANCHES, "POST /api/sessions": { id: "7", projectId: "p1", worktreePending: true } };
  calls = []; page.log = []; page.current = "";
  pageStores().list.setState({ projects: [proj("p1"), proj("p2", "here")], projectsLoaded: true, loaded: true } as never);
});
afterEach(async () => { act(() => S.closeWorktreeSheet(false)); await flush(); });

describe("its ways in", () => {
  test("the head menu's entry 13, the launcher's 23, the overlay's occasions; the frame (a lazy chunk, early) hidden, a glass sheet", async () => {
    expect(page.hooks.filter(([n]) => n === "headMenu" || n === "launcher")).toEqual([["headMenu", 13], ["launcher", 23]]);
    expect(page.overlays.filter(([n]) => n === "worktree-sheet")).toEqual([["worktree-sheet", { login: 93, hashchange: 63, "open:overlay": 63, "open:launcher": 73, "open:settings": 73, settings: 73 }]]);
    await waitFor(() => expect(!!$("wts-sheet")).toBe(true));
    expect([$("wts-sheet").className, $("wts-sheet").hidden, $("wts-sheet").querySelector(".cf-panel")!.getAttribute("aria-labelledby")]).toEqual(["confirm wts-board", true, "wts-title"]);
    // the head menu's item opens it for that project
    let item: any;
    page.hookFns.get("headMenu 13")!({ item: (o: object) => { item = o; } }, { id: "p2", available: true });
    expect([item.label, item.icon, item.hidden]).toEqual(["worktree.newWith", "git-branch", false]);
    await act(async () => item.run({ id: "p2" }));
    await flush();
    expect([S.wtSheet.getState().open, S.wtSheet.getState().pid, S.wtSheet.getState().mode]).toEqual([true, "p2", "make"]);
  });

  test("a project whose new sessions ask: New session posts nothing and opens no sheet yet (Stage 12.4m, D638: its env menu, whose Worktree settings… opens it — tests/web-new-session.test.ts); one that does not: a session at once", async () => {
    const menus = await import("../web/core/menus.ts");
    await act(async () => { await M.newSession("p1"); });
    expect([sessionPosts(), S.wtSheet.getState().open, menus.openMenu()?.kind]).toEqual([[], false, "env"]);
    await flush();
    act(() => menus.close(false));
    answers["POST /api/sessions"] = { id: "8", projectId: "p2" };
    await act(async () => { await M.newSession("p2"); });
    await flush();
    expect([sessionPosts(), S.wtSheet.getState().open]).toEqual([[{ projectId: "p2" }], false]);
  });
});

describe("the sheet", () => {
  test("the base: the HEAD, origin's default branch, local and remote groups; a fetch only from a remote-tracking base, the changes carried only from the HEAD; Enter makes it with what it says", async () => {
    await opened();
    expect($("wts-title").textContent).toBe(tt("worktree.sheet.title"));
    const base = $<HTMLSelectElement>("wts-base");
    expect([...base.querySelectorAll("optgroup")].map((g) => [g.label, [...g.querySelectorAll("option")].map((o) => o.value)])).toEqual([
      [tt("settings.projects.wt.local"), ["ref:refs/heads/main", "ref:refs/heads/feat/x"]], [tt("settings.projects.wt.remote"), ["ref:refs/remotes/origin/main"]]]);
    expect([base.value, document.activeElement === base]).toEqual(["head", true]);
    expect([!!$("wts-fetch"), $<HTMLInputElement>("wts-carry").disabled, $<HTMLInputElement>("wts-carry").checked, $<HTMLInputElement>("wts-copy").checked]).toEqual([false, false, true, false]);
    expect(!!document.querySelector("#wts-sheet .wts-nosetup")).toBe(true); // (no setup command set: a line, no box)
    await act(async () => { base.value = "ref:refs/remotes/origin/main"; fireEvent.change(base); });
    expect([!!$("wts-fetch"), $<HTMLInputElement>("wts-carry").disabled]).toEqual([true, true]);
    await act(async () => { fireEvent.click($("wts-fetch")); fireEvent.click($("wts-copy")); });
    await act(async () => { fireEvent.change($("wts-branch"), { target: { value: "feat/y" } }); });
    expect($("wts-go").textContent).toBe(tt("worktree.sheet.make"));
    expect(document.querySelectorAll("#wts-sheet .btn-primary").length).toBe(1);
    await act(async () => { fireEvent.keyDown($("wts-branch"), { key: "Enter" }); });
    await flush();
    expect(sessionPosts()).toEqual([{ projectId: "p1", worktree: true, background: true, base: { ref: "refs/remotes/origin/main" }, fetch: true, carry: false, copy: true, branch: "feat/y" }]);
    expect([S.wtSheet.getState().open, page.current]).toEqual([false, "7"]);
  });

  test("a setup command set: its box, on; off goes as setup false; the HEAD's changes as the project says", async () => {
    await opened(LOOK({ setup: { command: "bun install" }, carry: false, copy: { use: "auto", patterns: [] } }));
    expect([$<HTMLInputElement>("wts-setup").checked, $<HTMLInputElement>("wts-carry").checked, $<HTMLInputElement>("wts-copy").checked]).toEqual([true, false, true]);
    expect(document.querySelector("#wts-sheet .wts-cmd")!.textContent).toBe("bun install");
    await act(async () => { fireEvent.click($("wts-setup")); });
    await act(async () => { fireEvent.click($("wts-go")); });
    await flush();
    expect(sessionPosts()).toEqual([{ projectId: "p1", worktree: true, background: true, base: "head", fetch: false, carry: false, copy: true, setup: false }]);
  });

  test("Stage 10.4a: more than 9 branches: a search list (combobox + listbox); typing narrows it, arrows and Enter pick, Esc closes only the list", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `topic-${i}`, ref: `refs/heads/topic-${i}` }));
    answers["/api/projects/p1/branches"] = { head: "main", local: many, remote: [], more: false };
    await opened();
    const btn = $("wts-base");
    expect([btn.tagName, btn.getAttribute("aria-haspopup"), btn.getAttribute("aria-expanded"), document.activeElement === btn]).toEqual(["BUTTON", "listbox", "false", true]);
    expect(btn.textContent).toBe(tt("settings.projects.wt.baseHead", { branch: "main" }));
    await act(async () => { fireEvent.click(btn); });
    const box = $<HTMLInputElement>("wts-base-q");
    expect([box.getAttribute("role"), box.getAttribute("aria-controls"), $("wts-base-lb").getAttribute("role"), document.activeElement === box, btn.getAttribute("aria-expanded")]).toEqual(["combobox", "wts-base-lb", "listbox", true, "true"]);
    expect(document.querySelectorAll("#wts-base-lb [role=option]").length).toBe(14); // (HEAD, origin's default, 12)
    await act(async () => { fireEvent.change(box, { target: { value: "topic-1" } }); });
    const shown = () => [...document.querySelectorAll("#wts-base-lb [role=option]")].map((o) => o.textContent);
    expect(shown()).toEqual(["topic-1", "topic-10", "topic-11"]);
    expect(box.getAttribute("aria-activedescendant")).toBe(document.querySelector("#wts-base-lb [role=option]")!.id);
    await act(async () => { fireEvent.keyDown(box, { key: "ArrowDown" }); });
    await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
    expect([!!$("wts-base-q"), btn.textContent, document.activeElement === btn, sessionPosts()]).toEqual([false, "topic-10", true, []]);
    await act(async () => { fireEvent.click(btn); });
    await act(async () => { fireEvent.keyDown($("wts-base-q"), { key: "Escape" }); });
    expect([!!$("wts-base-q"), S.wtSheet.getState().open]).toEqual([false, true]);
    await act(async () => { fireEvent.click(btn); });
    await act(async () => { fireEvent.change($("wts-base-q"), { target: { value: "nothing-like-it" } }); });
    expect([shown(), document.querySelector("#wts-base-lb .wts-none")!.textContent]).toEqual([[], tt("worktree.base.none")]);
    await act(async () => { fireEvent.keyDown($("wts-base-q"), { key: "Escape" }); });
    await act(async () => { fireEvent.click($("wts-go")); });
    await flush();
    expect(sessionPosts()[0].base).toEqual({ ref: "refs/heads/topic-10" });
  });

  test("Stage 10.8d: the search list's rows have a gray line: the session that uses the branch, its last commit's time (relative) and subject", async () => {
    const now = Date.now(), day = 86_400_000;
    const many: any[] = Array.from({ length: 10 }, (_, i) => ({ name: `topic-${i}`, ref: `refs/heads/topic-${i}` }));
    many[0] = { ...many[0], at: now - 3 * day - 60_000, subject: "Fix the list" };
    many[1] = { ...many[1], at: now - 5 * 60_000, subject: "Wip", elsewhere: { where: "session", sessionId: "12" } };
    many[2] = { ...many[2], elsewhere: { where: "session" } };
    many[3] = { ...many[3], elsewhere: { where: "root" }, at: now - 400 * day };
    answers["/api/projects/p1/branches"] = { head: "main", local: many, remote: [{ name: "origin/x", ref: "refs/remotes/origin/x", at: now - 40 * day, subject: "Remote one" }], more: false };
    await opened();
    await act(async () => { fireEvent.click($("wts-base")); });
    const rel = (n: number, u: Intl.RelativeTimeFormatUnit) => new Intl.RelativeTimeFormat(W.I18N.locale(), { numeric: "always" }).format(-n, u);
    const rows = [...document.querySelectorAll("#wts-base-lb [role=option]")].map((o) => [o.querySelector(".wts-opt-name")?.textContent ?? o.textContent, o.querySelector(".wts-opt-hint")?.textContent ?? null]);
    expect(rows.slice(2, 6)).toEqual([
      ["topic-0", `${rel(3, "day")} · Fix the list`],
      ["topic-1", `${tt("worktree.base.inSession", { id: "12" })} · ${rel(5, "minute")} · Wip`],
      ["topic-2", tt("worktree.base.inSessionAny")],
      ["topic-3", rel(1, "year")], // (the project folder's own branch: no line for that)
    ]);
    expect(rows.slice(0, 2).map(([, h]) => h)).toEqual([null, null]); // (HEAD, origin's default)
    expect(rows.at(-1)).toEqual(["origin/x", `${rel(1, "month")} · Remote one`]);
    // the option's name for a screen reader: the branch, then its line
    expect(document.querySelector("#wts-base-o3")!.getAttribute("aria-label")).toBe(`topic-1, ${tt("worktree.base.inSession", { id: "12" })} · ${rel(5, "minute")} · Wip`);
    expect(wts(".wts-opt-hint").color).toBe("var(--fg-muted)");
  });

  test("Stage 10.4a (D490): the copy's preview under the copy row while it is on: how many, their size, the names (a click opens them), the last filter's line", async () => {
    const files = [{ path: ".env", size: 1024 }, { path: "api/.env", size: 1000 }, { path: "prod.env", size: 24 }];
    await opened({ ...LOOK(), copyPreview: { use: "auto", count: 25, bytes: 4096, files } } as any);
    expect(document.querySelector("#wts-sheet .wts-prev")).toBe(null); // (copying off)
    await act(async () => { fireEvent.click($("wts-copy")); });
    const prev = document.querySelector("#wts-sheet details.wts-prev")!;
    expect(prev.querySelector("summary")!.textContent).toBe(tt("worktree.copy.preview", { count: 25, size: "4.0 KB" }));
    // (Stage 10.4y, D509) its head a chevron icon as the other folds (no marker triangle); the base's search trigger as
    // tall as the project's select (40 px)
    expect([prev.querySelector("summary use")?.getAttribute("href"), wts(".wts-prev summary"), wts(".wts-prev summary::-webkit-details-marker"), wts(".wts-prev[open] > summary .wts-prev-chev"), wts(".wts-pick-btn").height])
      .toEqual(["#i-chevron", { display: "inline-flex", "align-items": "center", gap: "6px", cursor: "pointer", "list-style": "none" }, { display: "none" }, { transform: "rotate(90deg)" }, "40px"]);
    // (Stage 10.8d, R104 #12) a name and its size apart, in the sentence font (not mono, no middle dot)
    expect([...prev.querySelectorAll("li")].map((l) => [l.querySelector(".wts-prev-path")?.textContent, l.querySelector(".wts-prev-size")?.textContent])).toEqual([[".env", "1.0 KB"], ["api/.env", "1000 B"], ["prod.env", "24 B"]]);
    expect([Object.values(wts(".wts-prev-list")).some((v) => v.includes("font-mono")), wts(".wts-prev-size")["font-variant-numeric"]]).toEqual([false, "tabular-nums"]);
    expect([prev.querySelector(".wts-prev-rest")!.textContent, prev.querySelector(".wts-prev-note")!.textContent]).toEqual([tt("worktree.copy.rest", { count: 22 }), tt("worktree.copy.note")]);
    await act(async () => { fireEvent.click($("wts-copy")); });
    expect(document.querySelector("#wts-sheet .wts-prev")).toBe(null);
    // none to copy; none known (an old SSH helper, too slow): no line
    act(() => S.closeWorktreeSheet(false));
    await flush();
    await opened({ ...LOOK({ copy: { use: "auto", patterns: [] } }), copyPreview: { use: "auto", count: 0, bytes: 0, files: [] } } as any);
    expect(document.querySelector("#wts-sheet .wts-prev")!.textContent).toBe(tt("worktree.copy.none"));
    act(() => S.closeWorktreeSheet(false));
    await flush();
    await opened({ ...LOOK({ copy: { use: "auto", patterns: [] } }), copyPreview: null } as any);
    expect(document.querySelector("#wts-sheet .wts-prev")).toBe(null);
  });

  test("Stage 11.1n (D572): the base's Fetch POSTs …/branches/fetch (disabled while it runs), then reads the branches again; a failure in words", async () => {
    let release!: () => void;
    answers["POST /api/projects/p1/branches/fetch"] = () => new Promise((r) => { release = () => { answers["/api/projects/p1/branches"] = { ...BRANCHES, remote: [...BRANCHES.remote, { name: "origin/feat/new", ref: "refs/remotes/origin/feat/new" }] }; r({ ok: true, remotes: ["origin"] }); }; });
    await opened();
    const btn = $<HTMLButtonElement>("wts-base-fetch");
    expect([btn.getAttribute("type"), btn.disabled, btn.textContent]).toEqual(["button", false, tt("branch.fetch")]);
    await act(async () => { fireEvent.click(btn); });
    expect([btn.disabled, btn.getAttribute("aria-busy")]).toEqual([true, "true"]);
    await act(async () => { release(); });
    await flush();
    const base = $<HTMLSelectElement>("wts-base");
    expect([...base.querySelectorAll("optgroup")].at(-1)!.querySelectorAll("option").length).toBe(2);
    expect(calls.filter((c) => c.path.startsWith("/api/projects/p1/branches")).map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/projects/p1/branches", "POST /api/projects/p1/branches/fetch", "GET /api/projects/p1/branches"]);
    expect(btn.disabled).toBe(false);
    answers["POST /api/projects/p1/branches/fetch"] = coded("fetch_no_remote");
    await act(async () => { fireEvent.click(btn); });
    await flush();
    expect([$("wts-base-fetch-err").textContent, $("wts-base-fetch-err").getAttribute("role")]).toEqual([tt("branch.fetchFailed", { error: tt("err.fetch_no_remote") }), "alert"]);
  });

  test("a refusal stays in the sheet, in its words (409 branch_exists, 400 bad_worktree {reason}); Esc closes it", async () => {
    answers["POST /api/sessions"] = coded("branch_exists");
    await opened();
    await act(async () => { fireEvent.click($("wts-go")); });
    await flush();
    expect([S.wtSheet.getState().open, $("wts-err").textContent, $("wts-err").getAttribute("role")]).toEqual([true, tt("err.branch_exists"), "alert"]);
    answers["POST /api/sessions"] = coded("bad_worktree", { reason: "carry_needs_head" });
    await act(async () => { fireEvent.click($("wts-go")); });
    await flush();
    expect($("wts-err").textContent).toBe(tt("worktree.sheet.err.carry_needs_head"));
    await act(async () => { fireEvent.keyDown($("wts-base"), { key: "Escape" }); });
    expect(S.wtSheet.getState().open).toBe(false);
  });

  test("one way to close it besides Esc: the head's × (Close, as the other sheets), no Cancel button (Stage 10.3z)", async () => {
    await opened();
    const x = $<HTMLButtonElement>("wts-close");
    expect([!!$("wts-no"), document.querySelectorAll("#wts-sheet .cf-actions .btn").length, x.closest(".wts-head") !== null, x.getAttribute("aria-label"), x.title]).toEqual([false, 1, true, tt("worktree.sheet.close"), tt("worktree.sheet.close")]);
    await act(async () => { fireEvent.click(x); });
    expect(S.wtSheet.getState().open).toBe(false);
  });

  test("a project that cannot have a worktree: why, and nothing to make", async () => {
    await opened({ ...LOOK(), support: { ok: false, reason: "not_git" } } as never);
    expect([!!document.querySelector("#wts-sheet .wts-why"), $<HTMLButtonElement>("wts-go").disabled]).toEqual([true, true]);
  });

  test("the home's Worktree settings…: Apply keeps it for this tab's next session in that project, the new session's request carries it", async () => {
    await opened(LOOK(), "apply");
    expect($("wts-go").textContent).toBe(tt("worktree.sheet.apply"));
    await act(async () => { fireEvent.change($("wts-branch"), { target: { value: "try/1" } }); });
    await act(async () => { fireEvent.click($("wts-go")); });
    expect([sessionPosts(), S.wtSheet.getState().open]).toEqual([[], false]);
    expect((pageStores().ui.getState() as any).homeEnv).toEqual({ pid: "p1", env: "worktree", opts: { base: "head", fetch: false, carry: true, copy: false, branch: "try/1" } });
    await act(async () => { await M.postSession("p1"); });
    expect(sessionPosts()).toEqual([{ projectId: "p1", worktree: true, background: true, base: "head", fetch: false, carry: true, copy: false, branch: "try/1" }]);
    expect((pageStores().ui.getState() as any).homeEnv).toBe(null);
  });
});

describe("event: worktree", () => {
  test("a step keeps the session preparing and names the step; its end says what did not go as asked", async () => {
    page.sessionPrepares.add("7");
    M.wtPrepEvent({ data: JSON.stringify({ id: "7", step: "setup" }) });
    expect([page.sessionPrepares.has("7"), M.ns.getState().steps["7"]]).toEqual([true, "setup"]);
    M.wtPrepEvent({ data: JSON.stringify({ id: "7", branch: "piayn/7", base: "origin/main", fetched: { failed: "fetch_failed" }, copied: { count: 2, skipped: 1 }, setup: { status: "done", code: 1 } }) });
    expect([page.sessionPrepares.has("7"), M.ns.getState().steps["7"]]).toEqual([false, undefined]);
    await waitFor(() => expect(page.log.filter((l) => l[0] === "notice").length).toBe(1));
    const [, text, kind] = page.log.find((l) => l[0] === "notice") as [string, string, string];
    expect(kind).toBe("info");
    for (const k of [tt("worktree.made.fetchFailed", { base: "origin/main" }), tt("worktree.made.copySkipped", { count: 1 }), tt("worktree.made.setupFailed", { code: 1 })]) expect(text).toContain(k);
  });
});
