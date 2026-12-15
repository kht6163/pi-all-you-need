// The session menu and the project header menu as React (Stage 8.5g; were app.js fillMenu / openMenu / openHeadMenu /
// closeMenu / closeRowMenu / keepRowMenu / placeMenu / followMenus and archive / exportSession / removeSession /
// removeWorktree, Stage 2.2f-4.1k, 7.1b): web/core/menus.ts (the store, open, close, closeRow, keepRow, setHidden) and
// web/features/menus (the host, the actions, their entries) in happy-dom on the vanilla hub's own registry (lib
// hookRegistry) and the menus' own menuKeys / placeUnder (web/ui/menu-keys.ts since Stage 8.8e, imported).
// Moved here: the source-text checks of tests/hooks.test.ts (fillMenu, the click's close-then-run), ui-archive
// (archive's Undo notice and timer, delete's confirmation before the POST), ui-back (the two layers), ui-projects (the
// head menu's toggle, aria-expanded, aria-disabled, Esc), session-ctx (the point kept on screen, never a toggle),
// unit-ui-lib (closeRowMenu / keepRowMenu), export (the export request and file name), ui-menus (their placeUnder lines).
// Chrome: tests/e2e.d/core-menus.ts, tests/e2e.test.ts's session menu, project header menu and fragment menu steps.
// Run: bun test tests/web-menus.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage, pageOwn } from "../web/core/page-ref.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

// the page's places: #app (the session menu's), #sidebar with #sessions (the head menu's)
const app = document.createElement("div");
app.id = "app";
const side = document.createElement("aside");
side.id = "sidebar";
const nav = document.createElement("nav");
nav.id = "sessions";
// the New row: New session and the project chooser's chevron
const newRow = document.createElement("div");
newRow.className = "new-row";
newRow.innerHTML = `<button id="new"></button><button id="new-pick" aria-expanded="false"></button>`;
side.append(newRow, nav);
document.body.append(app, side);


const page = {
  layers: [] as string[],
  notices: [] as [string, string | undefined, any][],
  noticeAction: null as any,
  calls: [] as [string, string | undefined][],
  answers: new Map<string, () => unknown>(),
  confirms: [] as any[],
  confirmSay: true,
  /** (Stage 11.2c) what the person does in the dialog before it answers */
  onConfirm: null as ((o: any) => void) | null,
  log: [] as string[],
  // (Stage 8.8r) the open session: the session store's sid (what the q–z features read; W.keep puts it back after
  // each test's fresh stores) and the stand-in's currentSession
  sid: "1",
  get current() { return this.sid; },
  set current(sid: string) { this.sid = sid; sessionStores().session.setState({ sid }); },
  busy: false,
  occasions: [] as string[],
  overlays: new Map<string, [() => void, Record<string, number>]>(),
};
/** (what the menus gave onViewportResize: their close and follow; coarse: a touch screen) */
const resized: [() => void, () => void][] = [];
let coarse = false;
const App = W.lib.hookRegistry(["sessionMenu", "headMenu", "launcher", "deleteConfirm", "sessionOpen"]);
setPage({
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.set(name, [o.close, o.closeOn]),
  closeOverlays: (occasion: string) => { page.occasions.push(occasion); for (const [, [close, on]] of page.overlays) if (on[occasion] !== undefined) close(); },
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  followOpener: (_b: unknown, place: () => void) => place(),
  onViewportResize: (close: () => void, follow: () => void) => { resized.push([close, follow]); },
  coarse: () => coarse,
  api: async (path: string, init?: RequestInit) => {
    page.calls.push([path, init?.body as string | undefined]);
    const a = page.answers.get(path);
    if (!a) throw Object.assign(new Error("HTTP 404"), { code: "nope" });
    const v = a();
    if (v instanceof Error) throw v;
    return v;
  },
  notice: (m: string | (() => string), kind?: string, action?: unknown) => { page.notices.push([typeof m === "function" ? m() : m, kind, action]); page.noticeAction = m && action ? action : null; },
  noticeAction: () => page.noticeAction,
  refreshSessions: async () => { page.log.push("refresh"); },
  renderSessions: () => page.log.push("render"),
  forgetSession: (id: string) => page.log.push(`forget ${id}`),
  confirmDanger: async (o: any) => { page.confirms.push(o); page.onConfirm?.(o); return page.confirmSay; },
  setDeleting: (id: string | null) => page.log.push(`deleting ${id}`),
  currentSession: () => page.current,
  sessionBusy: () => page.busy,
  dropWorktree: (id: string) => page.log.push(`dropWorktree ${id}`),
  openSettings: (tab: string) => page.log.push(`settings ${tab}`),
  leaveSettings: () => page.log.push("leaveSettings"),
  currentRow: () => ({ id: page.current, title: "Open one" }),
  knownSessions: () => [{ id: "1", title: "One (fresh)" }],
  // (Stage 8.5i) the project chooser's and ssh-warm's
  newTarget: () => "p2", newSession: (pid: string) => page.log.push(`new ${pid}`), newBusy: (pid: string) => pid === "p3",
  syncNewTarget: () => page.log.push("syncNewTarget"), setDrawer: (o: boolean) => page.log.push(`drawer ${o}`), openPicker: (m: string) => page.log.push(`picker ${m}`),
  fetchProjects: async () => { page.log.push("fetchProjects"); },
  currentProjectId: () => "p1", projectById: (id: string) => (pageStores().list.getState().projects as any[]).find((p) => p.id === id),
});
afterAll(() => { setPage(null); });
W.keep(() => sessionStores().session.setState({ sid: page.sid }));

const { pageList } = await import("../web/core/list.ts");
pageList({ api: async () => ({}), storage: () => null });
const { pageStores } = await import("../web/core/stores.ts");
const M = await import("../web/core/menus.ts");
await act(async () => { await import("../web/features/menus/index.ts"); await import("../web/features/ssh-warm/index.ts"); });
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")
// (Stage 9.1f, D442) the menus' inside is a lazy chunk: drawn before the tests, as the boot's idle preload does (its
// frames until then: web-menus-lazy). (9.3j) Its end (web/core/after-boot.ts), not the module's import and five ticks
await act(async () => { await (await import("../web/core/after-boot.ts")).startAfterBoot(); });
const PM = await import("../web/features/menus/ProjectMenu.tsx");
const SW = await import("../web/features/ssh-warm/index.ts");
const A = await import("../web/features/menus/actions.ts");

const menu = () => document.getElementById("session-menu")!;
const head = () => document.getElementById("project-head-menu")!;
const acts = (m: HTMLElement) => [...m.querySelectorAll<HTMLElement>("[data-act], .menu-sep")].map((n) => (n.classList.contains("menu-sep") ? "-" : `${(n as HTMLElement).dataset.act}${(n as HTMLElement).hidden ? ":hidden" : ""}`));
function button(id: string, where: Element = document.body): HTMLButtonElement {
  const b = document.createElement("button");
  b.id = id;
  b.setAttribute("aria-expanded", "false");
  where.append(b);
  return b;
}
/** A sidebar row of session `id` with its ⋯. */
function row(id: string): { row: HTMLElement; more: HTMLButtonElement } {
  const r = document.createElement("div");
  r.className = "s-row";
  r.dataset.id = id;
  const more = document.createElement("button");
  more.className = "s-more";
  r.append(more);
  nav.append(r);
  return { row: r, more };
}
const open = (kind: "session" | "head", arg: unknown, anchor: M.MenuAnchor = {}) => act(() => { M.open(kind, arg, anchor); });
const close = (refocus = false) => act(() => { M.close(refocus); });
const ran: string[] = [];
// a fragment's entries around the feature's, as app.js and the other fragments register them
App.on("sessionMenu", (m: any, s: any) => m.item({ act: "rename", icon: "pencil", label: "menu.rename", refocus: false, run: (x: any, r: any) => ran.push(`rename ${x.id} ${r ? r.dataset.id : "-"}`) }), 10);
App.on("sessionMenu", (m: any) => m.item({ act: "hidden-one", icon: "x", text: "Hidden", hidden: true, run: () => {} }), 45);
App.on("sessionMenu", (m: any, s: any) => m.item({ act: "plan", icon: "x", text: `Plan ${s.id}`, run: (x: any) => ran.push(`plan ${x.id}`) }), 80);
App.on("headMenu", (m: any) => m.item({ act: "model", icon: "cpu", text: "Model", run: (p: any) => ran.push(`model ${p.id}`) }), 10);
App.on("headMenu", (m: any) => m.item({ act: "delete", icon: "trash", label: "project.delete", cls: "danger", run: (p: any) => ran.push(`delete ${p.id}`) }), 30);

beforeEach(async () => {
  await close();
  page.layers = []; page.notices = []; page.calls = []; page.answers.clear(); page.confirms = []; page.confirmSay = true; page.log = []; page.occasions = [];
  page.current = "1"; page.busy = false; ran.length = 0; nav.replaceChildren();
});

describe("the menus' host (web/features/menus/MenuHost.tsx)", () => {
  test("always in its place (#session-menu in #app, #project-head-menu in #sidebar: inert behind a modal or a closed drawer), hidden while closed; named", () => {
    expect([menu().parentElement, head().parentElement, menu().hidden, head().hidden]).toEqual([app, side, true, true]);
    expect([menu().className, menu().getAttribute("role"), menu().getAttribute("aria-label"), head().getAttribute("aria-label")]).toEqual(["menu glass rim", "menu", tt("menu.label"), tt("project.menuLabel")]);
    // (Stage 10.1b, D473) the head menu stays opaque: it is in #sidebar, the desktop's glass (no glass on glass)
    expect(head().className).toBe("menu");
  });

  test("the session menu: app.js's and the feature's entries in one order (separators, a hidden one), the first shown one focused, aria-expanded, a back-stack layer; Esc closes with the focus back", async () => {
    const { more } = row("1");
    await open("session", { id: "1", title: "One" }, { button: more });
    expect(acts(menu())).toEqual(["rename", "archive", "export", "hidden-one:hidden", "worktree:hidden", "-", "plan", "-", "delete"]);
    expect([menu().hidden, document.activeElement === menu().querySelector('[data-act="rename"]'), more.getAttribute("aria-expanded"), page.layers]).toEqual([false, true, "true", ["session-menu"]]);
    // the entries as fillMenu drew them: an icon (not aria-hidden), a label (i18n key: drawn with t) or a text, the class
    const del = menu().querySelector<HTMLElement>('[data-act="delete"]')!;
    expect([del.className, del.getAttribute("role"), del.querySelector("svg use")!.getAttribute("href"), del.querySelector("svg")!.hasAttribute("aria-hidden"), del.textContent]).toEqual(["danger", "menuitem", "#i-trash", false, tt("menu.delete")]);
    expect(menu().querySelector('[data-act="archive"]')!.textContent).toBe(tt("menu.archive"));
    expect(menu().querySelector(".menu-sep")!.getAttribute("role")).toBe("separator");
    // the arrow keys skip the hidden ones, go round; End to the last
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect((document.activeElement as HTMLElement).dataset.act).toBe("delete");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).dataset.act).toBe("plan");
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
    expect([menu().hidden, document.activeElement === more, more.getAttribute("aria-expanded"), page.layers]).toEqual([true, true, "false", []]);
    // Tab closes it the same way
    await open("session", { id: "1" }, { button: more });
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Tab" }); });
    expect([menu().hidden, document.activeElement === more]).toEqual([true, true]);
  });

  test("the same ⋯ again closes it (a toggle, the focus back); another ⋯ moves it; opened at a point it is never a toggle; Back (the layer's close) closes it", async () => {
    const a = row("1").more, b = row("2").more;
    await open("session", { id: "1" }, { button: a });
    await open("session", { id: "1" }, { button: a });
    expect([menu().hidden, document.activeElement === a, a.getAttribute("aria-expanded")]).toEqual([true, true, "false"]);
    await open("session", { id: "1" }, { button: a });
    await open("session", { id: "2", title: "Two" }, { button: b });
    expect([menu().hidden, a.getAttribute("aria-expanded"), b.getAttribute("aria-expanded"), menu().querySelector('[data-act="plan"]')!.textContent]).toEqual([false, "false", "true", "Plan 2"]);
    await open("session", { id: "2" }, { button: b, at: { x: 10, y: 10 } });
    await open("session", { id: "2" }, { button: b, at: { x: 10, y: 10 } });
    expect(menu().hidden).toBe(false);
    await act(async () => { M.close(false); });
    expect([menu().hidden, page.layers]).toEqual([true, []]);
  });

  test("a click runs the entry after the menu closed, with the session and its row (rename keeps the focus it places: refocus false; the others give it back)", async () => {
    const { row: r, more } = row("4");
    await open("session", { id: "4" }, { button: more });
    await act(async () => { (menu().querySelector('[data-act="plan"]') as HTMLElement).click(); });
    expect([ran, menu().hidden, document.activeElement === more]).toEqual([["plan 4"], true, true]);
    document.body.focus();
    (document.activeElement as HTMLElement)?.blur?.();
    await open("session", { id: "4" }, { button: more });
    await act(async () => { (menu().querySelector('[data-act="rename"]') as HTMLElement).click(); });
    expect(ran.at(-1)).toBe(`rename 4 ${r.dataset.id}`);
    expect(document.activeElement === more).toBe(false);
  });

  test("a pointer down outside closes it (not on its ⋯: the click toggles); a language switch relabels the open menu (a text stays as asked)", async () => {
    const { more } = row("1");
    const out = button("out");
    await open("session", { id: "1" }, { button: more });
    await act(async () => { more.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(menu().hidden).toBe(false);
    const before = W.I18N.locale(), other = before === "en" ? "ko" : "en", asked = tt("menu.archive");
    await act(async () => { W.I18N.setLocale(other, { persist: false }); });
    try {
      expect(tt("menu.archive")).not.toBe(asked);
      expect([menu().querySelector('[data-act="delete"]')!.textContent, menu().querySelector('[data-act="archive"]')!.textContent]).toEqual([tt("menu.delete"), asked]);
    } finally { await act(async () => { W.I18N.setLocale(before, { persist: false }); }); }
    await act(async () => { out.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect([menu().hidden, page.layers]).toEqual([true, []]);
    out.remove();
  });

  test("placed under its ⋯ (placeUnder, its right edge), or at the point it opened at: there, left of it / above it without room, inside the 8 px margin", async () => {
    const { more } = row("1");
    more.getBoundingClientRect = () => ({ left: 100, right: 300, top: 50, bottom: 80, width: 200, height: 30, x: 100, y: 50, toJSON() {} });
    Object.defineProperty(menu(), "offsetWidth", { configurable: true, value: 120 });
    Object.defineProperty(menu(), "offsetHeight", { configurable: true, value: 200 });
    await open("session", { id: "1" }, { button: more });
    expect([menu().style.left, menu().style.top]).toEqual(["180px", "84px"]);
    await close();
    await open("session", { id: "1" }, { button: more, at: { x: innerWidth - 50, y: innerHeight - 20 } });
    expect([menu().style.left, menu().style.top]).toEqual([`${innerWidth - 50 - 120}px`, `${innerHeight - 20 - 200}px`]);
    await close();
    await open("session", { id: "1" }, { button: more, at: { x: 2, y: 3 } });
    expect([menu().style.left, menu().style.top]).toEqual(["8px", "8px"]);
  });

  test("closeRow / keepRow (Stage 3.7n, 4.1k): a row's menu stays across a redraw on its new ⋯; a card's menu stays; no new row closes it; the head menu closes", async () => {
    const old = row("1").more;
    await open("session", { id: "1", title: "One" }, { button: old });
    let kept = "";
    act(() => { kept = M.closeRow(); });
    expect(kept).toBe("1");
    nav.replaceChildren();
    const fresh = row("1").more;
    await act(async () => { M.keepRow("1", () => [{ id: "1", title: "One (fresh)" } as any]); });
    expect([menu().hidden, M.openMenu()!.button === fresh, fresh.getAttribute("aria-expanded"), old.getAttribute("aria-expanded"), M.openMenu()!.arg.title]).toEqual([false, true, "true", "false", "One (fresh)"]);
    nav.replaceChildren();
    await act(async () => { M.keepRow("1"); });
    expect(menu().hidden).toBe(true);
    // a card's ⋯ (outside the list, still in the page): it stays, no id
    const card = button("card");
    await open("session", { id: "9", rowless: true }, { button: card });
    act(() => { kept = M.closeRow(); });
    expect([kept, menu().hidden]).toEqual(["", false]);
    card.remove();
    act(() => { kept = M.closeRow(); });
    expect([kept, menu().hidden]).toEqual(["", true]);
    // the head menu closes
    const hb = button("hb");
    await open("head", { id: "p" }, { button: hb });
    act(() => { M.closeRow(); });
    expect(head().hidden).toBe(true);
    hb.remove();
  });

  test("setHidden (push's entry once its switch is known): shown or hidden at once; a focused entry that hides hands the focus to the first", async () => {
    const { more } = row("1");
    await open("session", { id: "1" }, { button: more });
    await act(async () => { M.setHidden("worktree", false); });
    const wt = menu().querySelector<HTMLElement>('[data-act="worktree"]')!;
    expect(wt.hidden).toBe(false);
    wt.focus();
    await act(async () => { M.setHidden("worktree", true); });
    expect([wt.hidden, (document.activeElement as HTMLElement).dataset.act]).toEqual([true, "rename"]);
    await act(async () => { M.setHidden("nope", false); }); // (no such entry: nothing)
  });

  test("the project header menu: in #sidebar, its entries in order, opening closes the \"open:overlay\" overlays (the session menu); one menu at a time; a toggle; aria-disabled does nothing; the run after the close, the ⋯ focused", async () => {
    const { more } = row("1");
    const hb = button("hb", side);
    await open("session", { id: "1" }, { button: more });
    await open("head", { id: "p1" }, { button: hb });
    expect([page.occasions, menu().hidden, head().hidden, acts(head()), page.layers, hb.getAttribute("aria-expanded")]).toEqual([["open:overlay"], true, false, ["model", "settings", "-", "delete"], ["head-menu"], "true"]);
    // (Stage 10.1b, D473) each menu's one red entry is its last, after a separator
    const red = (m: HTMLElement) => [m.querySelectorAll(".danger").length, m.lastElementChild!.classList.contains("danger"), m.lastElementChild!.previousElementSibling!.classList.contains("menu-sep")];
    expect(red(head())).toEqual([1, true, true]);
    expect([head().querySelector('[data-act="settings"]')!.textContent, document.activeElement === head().querySelector('[data-act="model"]')]).toEqual([tt("project.openSettings"), true]);
    head().querySelector('[data-act="model"]')!.setAttribute("aria-disabled", "true");
    await act(async () => { (head().querySelector('[data-act="model"]') as HTMLElement).click(); });
    expect([ran, head().hidden]).toEqual([[], false]);
    await act(async () => { (head().querySelector('[data-act="settings"]') as HTMLElement).click(); });
    expect([page.log, head().hidden, document.activeElement === hb, page.layers]).toEqual([["settings projects"], true, true, []]);
    await open("head", { id: "p1" }, { button: hb });
    await open("head", { id: "p1" }, { button: hb });
    expect([head().hidden, document.activeElement === hb]).toEqual([true, true]);
    // the session menu's overlay closes it too (one menu: the page's occasions)
    await open("head", { id: "p1" }, { button: hb });
    await act(async () => { page.overlays.get("session-menu")![0](); });
    expect(head().hidden).toBe(true);
    hb.remove();
  });
});

describe("its entries and registrations (web/features/menus/index.ts)", () => {
  test("at app.js's numbers: archive 20, export 40, worktree 60, the separators 70 and 140, delete 150; head settings 20; launcher export 50 (only with a session open)", () => {
    const orders = (name: string) => App.handlers(name).map((h: { order: number }) => h.order);
    for (const n of [20, 40, 60, 70, 140, 150]) expect([n, orders("sessionMenu").includes(n)]).toEqual([n, true]);
    expect([orders("headMenu").includes(20), orders("launcher")]).toEqual([true, [50]]);
    const got: string[] = [];
    App.emit("launcher", { act: (label: string, icon: string, run: () => void, more: { keywords: string }) => got.push(`${label} ${icon} ${more.keywords}`), add() {} });
    expect(got).toEqual([`${tt("menu.export")} download markdown`]);
    page.current = "";
    got.length = 0;
    App.emit("launcher", { act: () => got.push("x"), add() {} });
    expect(got).toEqual([]);
    expect(page.overlays.get("session-menu")![1]).toEqual({ login: 15, "open:menu": 10, "open:overlay": 10, "open:ctx-dialog": 20, "open:launcher": 10, "open:picker": 20, "open:settings": 20, settings: 10 });
  });

  test("the archive entry toggles: Archive or Unarchive by the row; the worktree entry only for a session in its own worktree", async () => {
    const { more } = row("1");
    await open("session", { id: "1", archived: true, worktree: { branch: "piayn/1" } }, { button: more });
    const ar = menu().querySelector('[data-act="archive"]')!;
    expect([ar.textContent, ar.querySelector("use")!.getAttribute("href"), menu().querySelector<HTMLElement>('[data-act="worktree"]')!.hidden]).toEqual([tt("menu.unarchive"), "#i-archive-restore", false]);
  });
});

describe("the actions (web/features/menus/actions.ts)", () => {
  test("archive: the row leaves the projects' own lists (they hold active sessions only)", async () => {
    const list = pageStores().list, e = (ids: string[]) => ({ gen: 0, rows: ids.map((id) => ({ id })), loading: false, failed: false, error: "" });
    list.setState({ projLists: { p1: e(["1", "2"]), p2: e(["3"]) } as any });
    page.answers.set("/api/sessions/1/archive", () => ({ ok: true }));
    try {
      await A.archive({ id: "1", title: "One" }, true, false);
      const pl = list.getState().projLists as any;
      expect([pl.p1.rows.map((r: any) => r.id), pl.p2.rows.map((r: any) => r.id)]).toEqual([["2"], ["3"]]);
    } finally { list.setState({ projLists: {}, archived: [] }); }
  });

  test("archive: POST, the archived list in step, an info notice whose Undo unarchives without another notice; the timer clears only its own notice", async () => {
    const list = pageStores().list;
    list.setState({ archived: [{ id: "7", title: "Old" } as any] });
    page.answers.set("/api/sessions/1/archive", () => ({ ok: true }));
    await A.archive({ id: "1", title: "One" }, true);
    expect([page.calls, list.getState().archived.map((r: any) => [r.id, !!r.archived]), page.log]).toEqual([[["/api/sessions/1/archive", '{"archived":true}']], [["1", true], ["7", false]], ["refresh"]]);
    const [text, kind, action] = page.notices.at(-1)!;
    expect([text, kind, action.label()]).toEqual([tt("archive.done", { title: "One" }), "info", tt("archive.undo")]);
    page.notices = [];
    action.run();
    await new Promise((r) => setTimeout(r, 5));
    expect([page.calls.at(-1), page.notices, list.getState().archived.map((r: any) => r.id)]).toEqual([["/api/sessions/1/archive", '{"archived":false}'], [], ["7"]]);
    // the timer: only its own notice goes (another one replaced it: it stays)
    const timers: [() => void, number][] = [];
    const st = g.setTimeout;
    g.setTimeout = (f: () => void, ms: number) => { timers.push([f, ms]); return 0; };
    try { await A.archive({ id: "1", title: "One" }, true); } finally { g.setTimeout = st; }
    expect(timers.map(([, ms]) => ms)).toEqual([A.ARCHIVE_UNDO_MS]);
    page.noticeAction = { other: true };
    const n = page.notices.length;
    timers[0]![0]();
    expect(page.notices.length).toBe(n);
    page.noticeAction = page.notices.at(-1)![2];
    timers[0]![0]();
    expect(page.notices.at(-1)![0]).toBe("");
    // a failure: its own notice, nothing else
    page.answers.set("/api/sessions/1/archive", () => Object.assign(new Error("nope"), { code: "session_busy" }));
    page.log = [];
    await A.archive({ id: "1" }, false);
    expect([page.notices.at(-1)![0].length > 0, page.log]).toEqual([true, []]);
  });

  test("delete: the deleteConfirm lines (a late one dropped), the confirmation before the POST (busy wording for the open working session), this tab's own deleting mark, forget, refresh; cancelled: nothing", async () => {
    App.on("deleteConfirm", (s: any, add: (p: unknown) => void) => { add(() => ["cf-note", `loses ${s.id}`]); add(new Promise(() => {})); add(() => { throw new Error("x"); }); }, 7);
    page.answers.set("/api/sessions/1/delete", () => ({ ok: true }));
    page.busy = true;
    const st = g.setTimeout;
    g.setTimeout = (f: () => void) => st(f, 1); // (the 1.5 s wait for a late line, short)
    try { await A.removeSession({ id: "1", title: "One" }); } finally { g.setTimeout = st; }
    const o = page.confirms[0];
    expect([o.title(), o.ok(), o.cancel(), o.body()]).toEqual([tt("delete.title"), tt("menu.delete"), tt("ctx.cancel"), [["cf-warn", tt("delete.confirmBusy", { title: "One" })], ["cf-note", "loses 1"]]]);
    expect([page.calls.map((c) => c[0]), page.log]).toEqual([["/api/sessions/1/delete"], ["deleting 1", "deleting null", "forget 1", "refresh"]]);
    page.confirmSay = false; page.calls = []; page.log = [];
    await A.removeSession({ id: "2", title: "Two" });
    expect([page.calls, page.log, page.confirms[1].body()[0]]).toEqual([[], [], ["cf-warn", tt("delete.confirm", { title: "Two" })]]);
  });

  test("(Stage 11.2c, D567) delete: an added choice is the confirmation's check (the first only); the POST's body says it as the person left it", async () => {
    const first = { check: { label: () => "too", on: true }, field: "members" };
    App.on("deleteConfirm", (_s: any, add: (p: unknown) => void) => { add(Promise.resolve(first)); add({ check: { label: () => "other", on: true }, field: "other" }); add(() => ["cf-note", "a line"]); }, 8);
    page.answers.set("/api/sessions/4/delete", () => ({ ok: true }));
    page.onConfirm = (o: any) => { o.check.on = false; };
    const st = g.setTimeout;
    g.setTimeout = (f: () => void) => st(f, 1); // (the test above's late line: its 1.5 s wait, short)
    try { await A.removeSession({ id: "4", title: "Four" }); } finally { g.setTimeout = st; page.onConfirm = null; }
    const o = page.confirms[0];
    expect([o.check === first.check, o.body().at(-1)]).toEqual([true, ["cf-note", "a line"]]);
    expect(page.calls).toEqual([["/api/sessions/4/delete", '{"members":false}']]);
  });

  test("remove worktree: the confirmation names the branch; the row from the answer, the cache dropped, a notice; a failure says why", async () => {
    pageStores().list.setState({ sessions: [{ id: "3", title: "T", worktree: { branch: "piayn/3" } } as any] });
    page.answers.set("/api/sessions/3/worktree", () => ({ session: { id: "3", title: "T" }, branch: "piayn/3" }));
    await A.removeWorktree({ id: "3", title: "T", worktree: { branch: "piayn/3" } });
    expect(page.confirms[0].body()).toEqual([["cf-warn", tt("worktree.removeConfirm", { title: "T", branch: "piayn/3" })]]);
    expect([page.log, pageStores().list.getState().sessions[0], page.notices.at(-1)!.slice(0, 2)]).toEqual([["dropWorktree 3", "render"], { id: "3", title: "T" }, [tt("worktree.removed", { branch: "piayn/3" }), "info"]]);
    page.answers.set("/api/sessions/3/worktree", () => Object.assign(new Error("busy"), { code: "session_busy" }));
    page.log = [];
    await A.removeWorktree({ id: "3", title: "T", worktree: { branch: "piayn/3" } });
    expect([page.log, page.notices.at(-1)![1]]).toEqual([[], undefined]);
  });

  test("(Stage 11.9t, D601·D602) remove worktree: its branch gone says so; 409 nested_worktrees asks again with what the inner ones lose, then {nested: discard}; a Cancel removes nothing", async () => {
    pageStores().list.setState({ sessions: [{ id: "5", title: "F", worktree: { branch: "piayn/5" } } as any] });
    page.confirmSay = true; page.confirms = []; page.calls = []; page.log = [];
    let n = 0;
    page.answers.set("/api/sessions/5/worktree", () => (n++ === 0 ? Object.assign(new Error("nested"), { code: "nested_worktrees", params: { count: 2, changes: 3, env: 1, unknown: 0, locked: 1 } }) : { session: { id: "5", title: "F" }, branch: "piayn/5", branchGone: true, nested: 2 }));
    await A.removeWorktree({ id: "5", title: "F", worktree: { branch: "piayn/5" } });
    expect([page.confirms.length, page.confirms[1].ok(), page.confirms[1].body()]).toEqual([2, tt("worktree.nestedYes"), [
      ["cf-warn", tt("worktree.nestedConfirm", { count: 2 })], ["cf-warn", tt("worktree.nestedChanges", { count: 3 })], ["cf-warn", tt("worktree.nestedEnv", { count: 1 })], ["cf-warn", tt("worktree.nestedLocked", { count: 1 })],
    ]]);
    expect([page.calls, page.notices.at(-1)!.slice(0, 2)]).toEqual([[["/api/sessions/5/worktree", undefined], ["/api/sessions/5/worktree", '{"nested":"discard"}']], [tt("worktree.removedGone", { branch: "piayn/5" }), "info"]]);
    // the second confirmation cancelled: nothing more is asked
    n = 0; page.calls = []; page.confirms = [];
    page.onConfirm = () => { if (page.confirms.length === 2) page.confirmSay = false; };
    try { await A.removeWorktree({ id: "5", title: "F", worktree: { branch: "piayn/5" } }); } finally { page.onConfirm = null; page.confirmSay = true; }
    expect(page.calls).toEqual([["/api/sessions/5/worktree", undefined]]);
  });

  test("export: GET /api/sessions/:id/export saved through a blob link named after the session; a failure is a notice", async () => {
    const f = g.fetch, made: string[] = [];
    const cu = URL.createObjectURL, ru = URL.revokeObjectURL;
    let clicked = "";
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { clicked = `${this.download} ${this.href}`; };
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => {};
    try {
      g.fetch = async (u: string, o: RequestInit) => { made.push(`${u} ${o.credentials}`); return new Response("# t", { status: 200 }); };
      await A.exportSession({ id: "5", title: "My chat" });
      expect([made, clicked]).toEqual([["/api/sessions/5/export same-origin"], `${W.lib.exportFileName("My chat", "5")} blob:x`]);
      g.fetch = async () => new Response(JSON.stringify({ error: "gone" }), { status: 404 });
      await A.exportSession({ id: "5", title: "My chat" });
      expect(page.notices.at(-1)![0]).toBe(tt("export.failed", { error: "gone" }));
    } finally { g.fetch = f; URL.createObjectURL = cu; URL.revokeObjectURL = ru; HTMLAnchorElement.prototype.click = click; }
  });
});

describe("deleteConfirm (Stage 3.4b, D104; moved from tests/ui-hook-seams.test.ts)", () => {
  // removeSession with its own hub's deleteConfirm handlers, over a confirmDanger that records the options and answers
  // no (nothing is deleted); setTimeout records its callbacks, fired by the test once the lines meant to arrive did
  function setup(hub: any, texts: Record<string, string> = {}) {
    const asked: any[] = [], timers: [number, () => void][] = [];
    const tr = { ...texts };
    const L = (pageOwn() as any), was = { emit: L.emit, confirmDanger: L.confirmDanger };
    L.emit = (n: string, ...a: unknown[]) => hub.emit(n, ...a);
    L.confirmDanger = (o: any) => { asked.push(o); return Promise.resolve(false); };
    const I = g.PiaynI18n, t0 = I.t;
    I.t = (k: string, p: any = {}) => (tr[k] ?? k).replace(/\{(\w+)\}/g, (_m: string, n: string) => String(p[n]));
    const st = g.setTimeout;
    g.setTimeout = (f: () => void, ms: number) => { timers.push([ms, f]); return 0; };
    const restore = () => { L.emit = was.emit; L.confirmDanger = was.confirmDanger; I.t = t0; g.setTimeout = st; };
    const fire = () => { for (const [, f] of timers.splice(0)) f(); };
    return { asked, timers, fire, tr, restore, removeSession: (x: any) => A.removeSession(x) };
  }
  const hubOf = () => W.lib.hookRegistry(["deleteConfirm"]);
  const s = { id: "9", title: "Old work" };
  const turn = () => new Promise<void>((r) => setImmediate(r)); // (a macrotask: all pending promise jobs run first, as before a fetch's answer)

  test("no handler: the confirmation opens at once (no wait), with its one line", async () => {
    const x = setup(hubOf(), { "delete.confirm": "Delete {title}?" });
    try {
      const done = x.removeSession(s);
      expect(x.asked.length).toBe(1); // before any microtask ran
      expect(x.asked[0].body()).toEqual([["cf-warn", "Delete Old work?"]]);
      expect(x.timers).toEqual([]);
      await done;
    } finally { x.restore(); }
  });

  test("handlers get (s, add); lines in add order after the session's own, incl. one that arrives later but by 1.5 s; late, rejected, non-function and throwing ones add nothing", async () => {
    const hub = hubOf(), got: any[] = [];
    let soon!: (v: unknown) => void, late!: (v: unknown) => void;
    hub.on("deleteConfirm", (y: any, add: any) => { got.push(y); add(Promise.resolve(() => ["cf-warn", "first"])); add(new Promise(() => {})); add(new Promise((r) => { soon = r; })); }, 10);
    hub.on("deleteConfirm", (_y: any, add: any) => { add(Promise.reject(new Error("down"))); add(Promise.resolve(null)); add("text"); add(() => { throw new Error("bad"); }); add(() => "no pair"); add(new Promise((r) => { late = r; })); }, 20);
    hub.on("deleteConfirm", (_y: any, add: any) => add(() => ["cf-note", "second"]), 30); // (a function, no promise)
    const x = setup(hub, { "delete.confirm": "Delete {title}?" });
    try {
      const done = x.removeSession(s);
      expect(got).toEqual([s]);
      expect(x.timers.length).toBe(10); // one 1.5 s cap per add
      for (const [ms] of x.timers) expect(ms).toBe(1500);
      await turn();
      expect(x.asked.length).toBe(0); // waits for the lines first (two never settle, one comes later)
      soon(() => ["cf-note", "async"]);
      await turn();
      expect(x.asked.length).toBe(0);
      x.fire(); // 1.5 s: the rest give up
      late(() => ["cf-note", "too late"]);
      await done;
      expect(x.asked.length).toBe(1);
      expect(x.asked[0].body()).toEqual([["cf-warn", "Delete Old work?"], ["cf-warn", "first"], ["cf-note", "async"], ["cf-note", "second"]]);
    } finally { x.restore(); }
  });

  test("a handler that throws during the emit: the lines added before it stay, the handlers after it are skipped, the confirmation still opens", async () => {
    const hub = hubOf();
    hub.on("deleteConfirm", (_y: any, add: any) => add(() => ["cf-note", "kept"]), 10);
    hub.on("deleteConfirm", (y: any) => { if (!y.team) throw new TypeError("no team on this row"); }, 20);
    hub.on("deleteConfirm", (_y: any, add: any) => add(() => ["cf-note", "skipped"]), 30);
    const x = setup(hub, { "delete.confirm": "Delete {title}?" });
    try {
      await x.removeSession(s);
      expect(x.asked.length).toBe(1);
      expect(x.asked[0].body()).toEqual([["cf-warn", "Delete Old work?"], ["cf-note", "kept"]]);
    } finally { x.restore(); }
    const alone = hubOf();
    alone.on("deleteConfirm", () => { throw new Error("bad"); }, 10);
    const one = setup(alone, { "delete.confirm": "Delete {title}?" });
    try {
      const done = one.removeSession(s);
      expect(one.asked.length).toBe(1); // nothing added: at once, as without a handler
      expect(one.asked[0].body()).toEqual([["cf-warn", "Delete Old work?"]]);
      await done;
    } finally { one.restore(); }
  });

  test("the lines are functions, called at each render: a language switch redraws them", async () => {
    const hub = hubOf();
    let lang = "en";
    hub.on("deleteConfirm", (_y: any, add: any) => add(Promise.resolve(() => ["cf-note", lang === "en" ? "Members stay" : "팀원은 남아요"])), 10);
    const x = setup(hub, { "delete.confirm": "Delete {title}?" });
    try {
      await x.removeSession(s);
      expect(x.asked[0].body()).toEqual([["cf-warn", "Delete Old work?"], ["cf-note", "Members stay"]]);
      lang = "ko"; x.tr["delete.confirm"] = "{title} 삭제할까요?";
      expect(x.asked[0].body()).toEqual([["cf-warn", "Old work 삭제할까요?"], ["cf-note", "팀원은 남아요"]]);
    } finally { x.restore(); }
  });
});

describe("the project chooser (web/features/menus/ProjectMenu.tsx, Stage 8.5i)", () => {
  const chooser = () => document.getElementById("project-menu")!;
  const P = [
    { id: "p1", name: "app", path: "/w/app", display: "~/app", color: "blue", available: true, host: { id: "h1" } },
    { id: "p2", name: "web", path: "/w/web", color: "green", available: true },
    { id: "p3", name: "api", path: "/w/api", available: true, host: { id: "h2" } },
    { id: "p4", name: "gone", path: "/w/gone", available: false, reason: "project_missing", host: { id: "h3" } },
  ];
  const pick = () => document.getElementById("new-pick") as HTMLButtonElement;
  const openIt = () => act(() => { pick().click(); });
  beforeEach(async () => {
    await act(() => { M.closeChooser(false); });
    pageStores().list.setState({ projects: P as any });
    SW.sshWarmedAt.clear();
  });

  test("in #sidebar, hidden while closed; the chevron opens it over the \"open:menu\" overlays: a row per project (the target checked and focused, one on its way busy, an unavailable one disabled with why), Add project (no worktree option: a project's own setting since Stage 10.3d); a layer; a fresher project list asked", async () => {
    expect([chooser().parentElement, chooser().hidden, chooser().className, chooser().getAttribute("aria-label")]).toEqual([side, true, "menu proj-menu", tt("project.choose")]);
    await openIt();
    expect([chooser().hidden, page.occasions, pick().getAttribute("aria-expanded"), page.layers, page.log.includes("fetchProjects")]).toEqual([false, ["open:menu"], "true", ["project-menu"], true]);
    const rows = [...chooser().querySelectorAll<HTMLElement>(".proj-opt")];
    expect(rows.map((b) => [b.dataset.project, b.querySelector(".proj-opt-name")!.textContent, b.getAttribute("aria-disabled"), b.getAttribute("aria-busy"), !!b.querySelector(".proj-opt-check"), !!b.querySelector(".proj-warn")])).toEqual([
      ["p1", "app", null, null, false, false], ["p2", "web", null, null, true, false], ["p3", "api", null, "true", false, false], ["p4", "gone", "true", null, false, true]]);
    expect([rows[0]!.querySelector(".proj-opt-path bdi")!.textContent, rows[0]!.querySelector(".proj-opt-path")!.className, rows[0]!.querySelector(".proj-sq")!.getAttribute("data-color"), rows[1]!.title, rows[3]!.title.length > 0]).toEqual(["~/app", "proj-opt-path path-tail", W.lib.projectColor(P[0]), tt("project.newSession", { name: "web" }), true]);
    expect([document.activeElement === rows[1], [...chooser().children].slice(-3).map((n) => n.className || (n as HTMLElement).dataset.act), chooser().querySelector('[data-act="worktree"], [role="menuitemcheckbox"]')]).toEqual([true, ["menu-sep", "worktree-new", "add"], null]);
    // the chevron again: closed, the focus on it
    await openIt();
    expect([chooser().hidden, document.activeElement === pick(), pick().getAttribute("aria-expanded"), page.layers]).toEqual([true, true, "false", []]);
  });

  test("a project starts a session there; an unavailable one does nothing; Add project opens the picker; ↑ ↓ and Esc as in the other menus", async () => {
    await openIt();
    await act(() => { (chooser().querySelector('[data-project="p4"]') as HTMLElement).click(); });
    await act(() => { (chooser().querySelector('[data-project="p1"]') as HTMLElement).click(); });
    expect(page.log.filter((x) => x.startsWith("new "))).toEqual(["new p1"]);
    (chooser().querySelector('[data-project="p2"]') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).dataset.project).toBe("p3");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect((document.activeElement as HTMLElement).dataset.act).toBe("add");
    await act(async () => { (document.activeElement as HTMLElement).click(); });
    expect([chooser().hidden, page.log.slice(-2)]).toEqual([true, ["drawer false", "picker new"]]);
    await openIt();
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
    expect([chooser().hidden, document.activeElement === pick()]).toEqual([true, true]);
  });

  test("placed under the New row, at least 260 px wide; a pointer down outside closes it, not on the chevron; the overlay \"project-menu\" at its numbers; a language switch closes it", async () => {
    newRow.getBoundingClientRect = () => ({ left: 10, right: 210, top: 40, bottom: 76, width: 200, height: 36, x: 10, y: 40, toJSON() {} });
    await openIt();
    expect([chooser().style.width, chooser().style.left, chooser().style.top]).toEqual(["260px", "10px", "80px"]);
    await act(async () => { pick().dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(chooser().hidden).toBe(false);
    await act(async () => { nav.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(chooser().hidden).toBe(true);
    expect(page.overlays.get("project-menu")![1]).toEqual({ login: 80, "open:overlay": 20, "open:ctx-dialog": 30, "open:launcher": 20, "open:picker": 10 });
    await openIt();
    const before = W.I18N.locale(), other = before === "en" ? "ko" : "en";
    await act(async () => { W.I18N.setLocale(other, { persist: false }); });
    try { expect(chooser().hidden).toBe(true); } finally { await act(async () => { W.I18N.setLocale(before, { persist: false }); }); }
    await openIt();
    await act(() => { page.overlays.get("project-menu")![0](); });
    expect(chooser().hidden).toBe(true);
  });

  test("the list's scroll closes the session menu and the chooser (a touch screen: they stay, moved to their opener); a resize of another size closes them", async () => {
    const { more } = row("1");
    const scroll = () => act(() => { nav.dispatchEvent(new Event("scroll")); });
    const resize = () => act(() => { for (const [c] of resized) c(); });
    const ways: [() => Promise<unknown>, () => HTMLElement][] = [[() => open("session", { id: "1" }, { button: more }), menu], [openIt, chooser]];
    try {
      for (const [openOne, box] of ways) {
        for (const touch of [false, true]) {
          coarse = touch;
          await openOne();
          expect([box().id, box().hidden]).toEqual([box().id, false]);
          await scroll();
          expect([box().id, touch, box().hidden]).toEqual([box().id, touch, !touch]);
        }
        await resize();
        expect([box().id, box().hidden]).toEqual([box().id, true]);
      }
    } finally { coarse = false; await close(); await act(() => { M.closeChooser(false); }); }
  });

  test("ssh-warm (Stage 6.8m, D366): the chooser's opening asks for its usable SSH projects' hosts, a session's opening for its own; once a minute per host; nothing shown", async () => {
    page.answers.set("/api/ssh/warm", () => ({ ok: true }));
    await openIt();
    await act(() => { M.closeChooser(false); });
    expect(page.calls.filter((c) => c[0] === "/api/ssh/warm").map((c) => JSON.parse(c[1]!))).toEqual([{ hosts: ["h1", "h2"] }]);
    await openIt(); // (within the minute: nothing again)
    await act(() => { M.closeChooser(false); });
    page.current = "5";
    App.emit("sessionOpen", "5"); // (its project p1, host h1: asked within the minute already)
    SW.sshWarmedAt.delete("h1");
    SW.sshWarmSession("5");
    SW.sshWarmSession("6"); // (not the open one: nothing)
    expect(page.calls.filter((c) => c[0] === "/api/ssh/warm").map((c) => JSON.parse(c[1]!))).toEqual([{ hosts: ["h1", "h2"] }, { hosts: ["h1"] }]);
    const t0 = 1_000_000;
    SW.sshWarm(Array.from({ length: 20 }, (_, i) => `x${i}`), t0);
    expect(JSON.parse(page.calls.at(-1)![1]!).hosts.length).toBe(16);
    SW.sshWarm(["x0"], t0 + SW.SSH_WARM_EVERY_MS - 1);
    SW.sshWarm(["x0"], t0 + SW.SSH_WARM_EVERY_MS);
    expect(JSON.parse(page.calls.at(-1)![1]!)).toEqual({ hosts: ["x0"] });
    expect(App.handlers("sessionOpen").map((h: { order: number }) => h.order)).toEqual([13]);
  });
});
