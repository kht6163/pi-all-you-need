// Settings > Projects > a project's "Worktree" group (Stage 10.3d, D484; design .wt/notes/10.3/design/01-choice-ui.md
// §4, 02-settings-api.md §1–2): web/features/projects' row button and web/features/worktree-setup's group (a lazy
// chunk) in happy-dom with a fake api and a fake vanilla page. What a new session starts in, its base, a fetch first,
// the changes carried, ignored files copied (off by default: the owner's answer 3), a setup command, the branch
// prefix; each saved the moment it changes (POST /api/projects/:id/worktree, a text field on blur or Enter); a project
// that cannot have a worktree has every control off and says why. The server's side: tests/unit-worktree-settings.test.ts.
// Run: bun test tests/web-project-worktree.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = { log: [] as unknown[][] };
const pane = document.createElement("section");
pane.id = "st-projects";
document.body.append(pane);
await standInPage({
  on: () => {}, closeOverlays: () => {}, renderConfirm: () => {}, confirmDanger: async () => true,
  notice: (fn: () => string, kind: string) => page.log.push(["notice", fn(), kind]),
  renderSessions: () => page.log.push(["renderSessions"]), refreshSessions: async () => {}, syncReady: () => {}, syncNewTarget: () => page.log.push(["syncNewTarget"]),
  refreshSessionModel: () => {}, forgetSession: () => {}, setDeleting: () => {}, deletingNow: () => null,
  currentSession: () => "", currentProjectId: () => "", openSettings: () => {}, loadModels: async () => {},
  modelRows: [], modelsLoading: false, meDefault: null, mePinned: false, favoritesState: null,
});
afterAll(() => { setPage(null); });

let answers: Record<string, unknown> = {};
let calls: { path: string; method: string; body: any }[] = [];
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
const fakeApi = async (path: string, init?: RequestInit) => {
  // (Stage 11.1l) a row's SYSTEM.md / APPEND_SYSTEM.md lines (web/features/system-files; their own test:
  // tests/web-system-files.test.tsx): never answered here, not in this file's request list
  if (path.startsWith("/api/system-files")) return new Promise<unknown>(() => {});
  calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
  let a = answers[`${init?.method ?? "GET"} ${path}`] ?? answers[path];
  if (typeof a === "function") a = await (a as (i?: RequestInit) => unknown)(init);
  if (a instanceof Error) throw a;
  return a ?? {};
};
const { pageStores } = await import("../web/core/stores.ts");
const { setStores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { pageList } = await import("../web/core/list.ts");
pageList({ api: (p) => fakeApi(p), storage: () => localStorage });
await import("../web/features/projects/index.ts");
await W.mountPane("projects");
const S = await import("../web/features/projects/store.ts");

const proj = (o: Record<string, unknown> = {}) => ({ id: "p1", path: "/w/alpha", name: "", color: "blue", colorAuto: true, available: true, sessions: { active: 0, archived: 0 }, defaultModel: null, worktree: { env: "here", set: false }, ...o });
const SETTINGS = { env: "here", base: { kind: "head" }, fetch: false, carry: true, copy: { use: "off", patterns: [] }, setup: null, branchPrefix: "piayn/" };
const LOOK = { settings: SETTINGS, support: { ok: true }, head: { branch: "main" }, defaultBranch: "origin/main", remotes: ["origin"], include: false, copyPreview: null };
const BRANCHES = { head: "main", local: [{ name: "main", ref: "refs/heads/main" }, { name: "feat/x", ref: "refs/heads/feat/x" }], remote: [{ name: "origin/main", ref: "refs/remotes/origin/main" }, { name: "origin/***", ref: "refs/remotes/origin/s", masked: true }], more: false };
const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
const flush = async () => { for (let i = 0; i < 8; i++) await act(() => new Promise((r) => setTimeout(r, 0))); };
const row = (id = "p1") => q(`.sp-row[data-project="${id}"]`)!;
const field = <E extends HTMLElement = HTMLInputElement>(k: string) => row().querySelector(`[data-wt="${k}"]`) as E;
const posts = () => calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body]);
/** The settings the server answers to a POST: the patch over what it had (null: the default). */
let stored: Record<string, unknown> = {};
const saving = (i?: RequestInit) => { const b = JSON.parse(String(i!.body)); for (const [k, v] of Object.entries(b)) stored[k] = v === null ? (SETTINGS as any)[k] : v; return { settings: { ...stored } }; };
const change = async (el: HTMLSelectElement | HTMLInputElement, v: string | boolean) => {
  await act(async () => { if (typeof v === "boolean") fireEvent.click(el); else { el.value = v; fireEvent.change(el); } });
  await flush();
};

async function openGroup(look: unknown = LOOK) {
  answers["/api/projects/p1/worktree"] = look;
  act(() => { pageStores().ui.setState((u) => ({ page: "settings", settingsTab: "projects", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q("#sp-list .sp-row")).toBe(true));
  await flush();
  fireEvent.click(row().querySelector('[data-act="worktree"]')!);
  await waitFor(() => expect(!!row().querySelector(".wts-group")).toBe(true));
  await flush();
}

beforeEach(() => {
  setStores(pageStores());
  setApi(fakeApi);
  stored = { ...SETTINGS };
  answers = { "/api/projects?counts=1": { projects: [proj(), proj({ id: "p2", path: "/w/beta", name: "Beta", worktree: { env: "worktree", set: true } })] }, "/api/projects/p1/branches": BRANCHES, "POST /api/projects/p1/worktree": saving };
  calls = []; page.log = [];
  act(() => { S.sp.setState({ rows: null, msg: null, edit: null, color: null, model: null, wt: null, modelBusy: false, query: "", focus: null } as never); pageStores().ui.setState({ page: "chat" }); });
});

describe("Stage 10.3d: a project's worktree settings", () => {
  test("each row has a Worktree button (git-branch, collapsed); a project whose new sessions get a worktree says so under its name", async () => {
    await openGroup();
    const b = (id: string) => row(id).querySelector<HTMLElement>('[data-act="worktree"]')!;
    expect([b("p2").className, b("p2").getAttribute("aria-expanded"), b("p2").getAttribute("aria-label"), !!b("p2").querySelector("use[href$='#i-git-branch']")]).toEqual(["icon-btn sp-mbtn sp-wbtn", "false", tt("settings.projects.wt.title"), true]);
    expect([row("p1").querySelector(".sp-wtenv"), row("p2").querySelector(".sp-wtenv")?.textContent]).toEqual([null, tt("settings.projects.wt.meta", { env: tt("settings.projects.wt.envWorktree") })]);
    expect(b("p1").getAttribute("aria-expanded")).toBe("true");
  });

  test("opened: the settings and the branches asked (no network: the server's local git), the group's rows as stored — copying off by default, its patterns hidden", async () => {
    await openGroup();
    expect(calls.filter((c) => c.path !== "/api/projects?counts=1").map((c) => c.path).sort()).toEqual(["/api/projects/p1/branches", "/api/projects/p1/worktree"]);
    const g1 = row().querySelector(".wts-group")!;
    expect([g1.getAttribute("role"), g1.getAttribute("aria-label")]).toEqual(["group", tt("settings.projects.wt.title")]);
    const base = field<HTMLSelectElement>("base");
    expect([...base.querySelectorAll("option")].map((o) => [o.value, o.textContent])).toEqual([
      ["head", tt("settings.projects.wt.baseHead", { branch: "main" })], ["default", tt("settings.projects.wt.baseDefault", { branch: "origin/main" })],
      ["ref:refs/heads/main", "main"], ["ref:refs/heads/feat/x", "feat/x"], ["ref:refs/remotes/origin/main", "origin/main"]]); // (a masked name cannot be picked)
    expect([field<HTMLSelectElement>("env").value, base.value, field("fetch").checked, field("fetch").disabled, field("carry").checked, field("carry").disabled, field<HTMLSelectElement>("copy").value, field("patterns"), field<HTMLTextAreaElement>("setup").value, field("prefix").value])
      .toEqual(["here", "head", false, true, true, false, "off", null, "", "piayn/"]);
    expect(!!row().querySelector(".wts-group .ui-select .smc-select")).toBe(true); // (the settings' select part, 10.2b)
    // (the setup command's limit is the server's, !cmd's MAX_SHELL_COMMAND: 4001 characters are a 400 bad_worktree_settings)
    expect(field<HTMLTextAreaElement>("setup").maxLength).toBe(4000);
  });

  test("Stage 10.4a (D490): the copy's preview under the copy row (not while off); a change to the copy asks again", async () => {
    await openGroup({ ...LOOK, copyPreview: { use: "auto", count: 2, bytes: 10, files: [{ path: ".env", size: 6 }, { path: "a/.env", size: 4 }] } });
    expect(row().querySelector(".wts-prev")).toBe(null);
    answers["/api/projects/p1/worktree"] = { ...LOOK, settings: { ...SETTINGS, copy: { use: "auto", patterns: [] } }, copyPreview: { use: "auto", count: 2, bytes: 10, files: [{ path: ".env", size: 6 }, { path: "a/.env", size: 4 }] } };
    const asked = calls.filter((c) => c.path === "/api/projects/p1/worktree" && c.method === "GET").length;
    await change(field<HTMLSelectElement>("copy"), "auto");
    await flush();
    expect(calls.filter((c) => c.path === "/api/projects/p1/worktree" && c.method === "GET").length).toBe(asked + 1);
    const prev = row().querySelector("details.wts-prev")!;
    expect([prev.querySelector("summary")!.textContent, [...prev.querySelectorAll("li")].map((l) => [...l.children].map((c) => c.textContent)), !!prev.querySelector(".wts-prev-rest")])
      .toEqual([tt("worktree.copy.preview", { count: 2, size: "10 B" }), [[".env", "6 B"], ["a/.env", "4 B"]], false]); // (Stage 10.8d: the name and its size apart)
  });

  test("each change saved at once: the env (the page's row follows), the base (fetch only from a remote one, carry only from HEAD), fetch, copying with its patterns, the setup command, the prefix; a refusal says why", async () => {
    await openGroup();
    await change(field<HTMLSelectElement>("env"), "worktree");
    expect([posts().at(-1), q("#sp-msg")!.textContent, (pageStores().list.getState().projects as any[]).find((p) => p.id === "p1").worktree]).toEqual([["/api/projects/p1/worktree", { env: "worktree" }], tt("settings.projects.saved"), { env: "worktree", set: true }]);
    expect(row().querySelector(".sp-wtenv")!.textContent).toBe(tt("settings.projects.wt.meta", { env: tt("settings.projects.wt.envWorktree") }));
    await change(field<HTMLSelectElement>("base"), "ref:refs/remotes/origin/main");
    expect([posts().at(-1), field("fetch").disabled, field("carry").disabled]).toEqual([["/api/projects/p1/worktree", { base: { kind: "ref", ref: "refs/remotes/origin/main" } }], false, true]);
    await change(field("fetch"), true);
    expect([posts().at(-1), field("fetch").checked]).toEqual([["/api/projects/p1/worktree", { fetch: true }], true]);
    await change(field<HTMLSelectElement>("base"), "head");
    expect([posts().at(-1), field("fetch").disabled, field("carry").disabled]).toEqual([["/api/projects/p1/worktree", { base: { kind: "head" } }], true, false]);
    await change(field<HTMLSelectElement>("copy"), "custom");
    expect(posts().at(-1)).toEqual(["/api/projects/p1/worktree", { copy: { use: "custom", patterns: [] } }]);
    const pat = field<HTMLTextAreaElement>("patterns");
    pat.value = ".env*\n!.env.example\n";
    await act(async () => { fireEvent.blur(pat); });
    await flush();
    expect(posts().at(-1)).toEqual(["/api/projects/p1/worktree", { copy: { use: "custom", patterns: [".env*", "!.env.example"] } }]);
    const n = posts().length;
    await act(async () => { fireEvent.blur(field<HTMLTextAreaElement>("patterns")); }); // (nothing changed: nothing sent)
    expect(posts().length).toBe(n);
    const setup = field<HTMLTextAreaElement>("setup");
    setup.value = "bun install";
    await act(async () => { fireEvent.blur(setup); });
    await flush();
    expect(posts().at(-1)).toEqual(["/api/projects/p1/worktree", { setup: { command: "bun install" } }]);
    field<HTMLTextAreaElement>("setup").value = "  ";
    await act(async () => { fireEvent.blur(field<HTMLTextAreaElement>("setup")); });
    await flush();
    expect(posts().at(-1)).toEqual(["/api/projects/p1/worktree", { setup: null }]);
    const prefix = field("prefix");
    prefix.value = "wt/";
    await act(async () => { fireEvent.keyDown(prefix, { key: "Enter" }); });
    await flush();
    expect(posts().at(-1)).toEqual(["/api/projects/p1/worktree", { branchPrefix: "wt/" }]);
    answers["POST /api/projects/p1/worktree"] = coded("bad_worktree_settings", { field: "branchPrefix" });
    field("prefix").value = "-x";
    await act(async () => { fireEvent.blur(field("prefix")); });
    await flush();
    expect([q("#sp-msg")!.className, q("#sp-msg")!.textContent]).toEqual(["pv-meta error", tt("settings.projects.wt.bad", { field: "branchPrefix" })]);
  });

  test("a project that cannot have a worktree: every control off, and why; no branch list asked", async () => {
    await openGroup({ settings: SETTINGS, support: { ok: false, reason: "not_git" }, remotes: [], include: false, copyPreview: null });
    expect(row().querySelector(".wts-why")!.textContent).toBe(g.PiaynLib.requestErrorText("worktree_unavailable", "x", { reason: "not_git" }));
    for (const k of ["env", "base", "fetch", "carry", "copy", "setup", "prefix"]) expect([k, field(k).disabled]).toEqual([k, true]);
    expect(calls.some((c) => c.path.endsWith("/branches"))).toBe(false);
  });

  test("Esc in the group closes it (not settings), the focus back on its button; the color palette and the model list close it", async () => {
    await openGroup();
    field<HTMLSelectElement>("prefix").focus();
    fireEvent.keyDown(field("prefix"), { key: "Escape" });
    await flush();
    expect([!!row().querySelector(".wts-group"), document.activeElement === row().querySelector('[data-act="worktree"]')]).toEqual([false, true]);
    fireEvent.click(row().querySelector('[data-act="worktree"]')!);
    await flush();
    fireEvent.click(row().querySelector('[data-act="color"]')!);
    await flush();
    expect([!!row().querySelector(".wts-group"), !!row().querySelector(".sp-palette")]).toEqual([false, true]);
  });
});
