// The Files tile (Stage 3.1d; React since Stage 8.3f): web/features/files in happy-dom with a fake api and a fake
// vanilla page (its hub, overlay registry, back stack, pnlNote, focusBack). Replaces the source checks of
// tests/ui-files.test.ts (the overlay line, the hooks state 101 / sessionOpen 65 / sessionClose 155 / sessionForget 50 /
// relocalize 225, the launcher / session menu / header menu entries, the layer, the panel inside #app, FT_TREE_PARALLEL,
// one /tree/status per load, the deleted count opening Changes, the guarded storage; Stage 3.5i's opener row kept
// through a draw) and of tests/ui-panels.test.ts (openFiles / closeFiles record only a person's open and close). Chrome:
// tests/e2e.d/files.ts and the files tile steps of tests/e2e.test.ts.
// Run: bun test tests/web-files.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;

const page = {
  hooks: [] as [string, number][],
  hookFns: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as [string, () => void][],
  log: [] as unknown[][],
  picker: false,
  // (Stage 8.8r) the open session: the stand-in's currentSession and the session store's sid (what the viewer reads;
  // the stores are fresh after each test: W.keep puts it back)
  sid: "",
  get current() { return this.sid; },
  set current(sid: string) { this.sid = sid; stores().session.setState({ sid }); },
};
W.keep(() => stores().session.setState({ sid: page.sid }));
// (Stage 8.8r) no happy-dom element inside an expect: a failing one's diff prints the element, and bun's printing of
// it grew without end (2026-12-04's OOM, .wt/notes/8.8/oom-incident.md) — compare identities as booleans
const isFocused = (n: Element | undefined) => !!n && document.activeElement === n;
const app = document.createElement("div");
app.id = "app";
const opener = document.createElement("button");
opener.id = "opener";
app.append(opener);
document.body.append(app);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.hookFns.set(name, fn); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  closeOverlays: (o: string) => page.log.push(["closeOverlays", o]),
  currentSession: () => page.current,
  currentProjectId: () => (page.current ? "p1" : ""),
  projectById: (id: string) => (id === "p1" ? { id: "p1", path: "/home/u/proj" } : null),
  pnlNote: (sid: string, k: string, v: number) => page.log.push(["pnlNote", sid, k, v]),
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); if (n && n.isConnected) { n.focus(); return true; } return false; },
  leaveSettings: () => page.log.push(["leaveSettings"]),
  pickerOpen: () => page.picker,
});
afterAll(() => { setPage(null); });

await act(async () => { await import("../web/features/files/index.ts"); });
await W.partsKept("app.end", app); // (Stage 8.9g: the tile is a part of place app.end)
const { files, openFiles, closeFiles } = await import("../web/features/files/store.ts");
const FT = await import("../web/features/files/FilesPanel.tsx");
const { FT_TREE_PARALLEL } = FT;
const { viewer } = await import("../web/features/viewer/store.ts");
const { changes } = await import("../web/features/changes/store.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const host = $("files");
const TOP = "/api/sessions/7/tree?path=";
const SUB = "/api/sessions/7/tree?path=src";
const MARKS = "/api/sessions/7/tree/status";
const ANSWERS: Record<string, unknown> = {
  [TOP]: { entries: [{ name: "src", dir: true }, { name: "[REDACTED]", dir: true, masked: true }, { name: "a.md", dir: false }, { name: "n.ts", dir: false }], hidden: 2, git: true },
  [SUB]: { entries: [{ name: "main.ts", dir: false }] },
  [MARKS]: { git: true, files: [{ path: "n.ts", status: "??" }, { path: "src/main.ts", status: "M" }], dirs: ["src"], deleted: 1 },
  "/api/sessions/7/files": { files: ["a.md", "n.ts", "src/main.ts", "src/"], version: "v1" },
};
const row = (p: string) => [...document.querySelectorAll<HTMLButtonElement>("#ft-tree .ft-row")].find((b) => b.dataset.path === p)!;
const paths = () => [...document.querySelectorAll<HTMLButtonElement>("#ft-tree .ft-row")].map((b) => b.dataset.path);
const key = async (k: string, target: Element = document.activeElement!, o: KeyboardEventInit = {}) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };
async function openTile(answers = ANSWERS) {
  W.fakeApi(answers);
  page.current = "7";
  opener.focus();
  await act(async () => { openFiles(); });
  await waitFor(() => expect(row("a.md")).toBeTruthy());
}
async function shut() { await act(async () => { closeFiles(false); }); page.log.length = 0; localStorage.clear(); }

describe("registrations", () => {
  test("the hub's hooks at app.d/files.js's orders, the overlay; the panel an aside at the end of #app, hidden while closed", () => {
    expect(page.hooks).toEqual([["state", 101], ["sessionOpen", 65], ["sessionClose", 155], ["sessionForget", 50], ["launcher", 45], ["sessionMenu", 55], ["headMenu", 17]]);
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["files", { login: 65, settings: 30, "open:settings": 40 }]]);
    expect([host.tagName, host.parentElement === app, app.lastElementChild === host, host.className, host.getAttribute("role"), host.getAttribute("aria-labelledby"), host.hidden, host.children.length])
      .toEqual(["ASIDE", true, true, "files", "dialog", "ft-title", true, 0]);
    expect(FT_TREE_PARALLEL).toBe(4);
  });

  test("the launcher's entry (with a session; it leaves settings first), the session menu's (the open one's) and the header menu's (its project's)", async () => {
    const acts: unknown[][] = [];
    page.current = "";
    page.hookFns.get("launcher")!({ act: (...a: unknown[]) => acts.push(a) });
    expect(acts).toEqual([]);
    page.current = "7";
    page.hookFns.get("launcher")!({ act: (...a: unknown[]) => acts.push(a) });
    expect([acts[0]![0], acts[0]![1], acts[0]![3]]).toEqual([tt("files.open"), "folder", { keys: "Alt E", keywords: "files tree browse go to file" }]);
    const items: Record<string, any>[] = [];
    page.hookFns.get("sessionMenu")!({ item: (o: Record<string, any>) => items.push(o) }, { id: "7" });
    page.hookFns.get("sessionMenu")!({ item: (o: Record<string, any>) => items.push(o) }, { id: "8" });
    page.hookFns.get("headMenu")!({ item: (o: Record<string, any>) => items.push(o) }, { id: "p1" });
    page.hookFns.get("headMenu")!({ item: (o: Record<string, any>) => items.push(o) }, { id: "p2" });
    expect(items.map(({ act: a, icon, label, hidden }) => [a, icon, label, hidden])).toEqual([["files", "folder", "files.open", false], ["files", "folder", "files.open", true], ["files", "folder", "files.open", false], ["files", "folder", "files.open", true]]);
    W.fakeApi(ANSWERS);
    await act(async () => { (acts[0]![2] as () => void)(); });
    expect(page.log.slice(0, 2)).toEqual([["leaveSettings"], ["closeOverlays", "open:overlay"]]);
    expect(files.getState().open).toBe(true);
    await shut();
  });
});

describe("the tile", () => {
  test("opening: the menus close, files-open on the body, layer \"files\", recorded, the focus in the filter; the tree with its marks", async () => {
    await openTile();
    expect(page.log.slice(0, 2)).toEqual([["closeOverlays", "open:overlay"], ["pnlNote", "7", "f", 1]]);
    expect([host.hidden, document.body.classList.contains("files-open"), page.layers.map(([k]) => k), host.getAttribute("aria-modal"), app.inert]).toEqual([false, true, ["files"], "false", false]);
    await waitFor(() => expect(document.activeElement?.id).toBe("ft-q"));
    expect([$("ft-title").textContent, $("ft-fold").title, $("ft-close").getAttribute("aria-label"), ($("ft-q") as HTMLInputElement).placeholder]).toEqual([`${tt("files.title")}proj`, tt("files.fold"), tt("files.close"), tt("files.goTo")]);
    expect(paths()).toEqual(["src", "[REDACTED]", "a.md", "n.ts"]);
    await waitFor(() => expect(row("n.ts").querySelector(".ft-st")?.textContent).toBe("U"));
    // one /tree/status per tree load, never per folder
    expect(W.calls.filter((c) => c === MARKS).length).toBe(1);
    expect([row("n.ts").className, row("n.ts").querySelector(".ft-st")!.getAttribute("aria-label"), !!row("src").querySelector(".ft-dot"), row("src").getAttribute("aria-expanded")]).toEqual(["ft-row file changed", tt("changes.status.new"), true, "false"]);
    // a masked name: no path, never opens; the roving Tab stop on the first row
    expect([row("[REDACTED]").getAttribute("aria-disabled"), row("[REDACTED]").title, row("[REDACTED]").hasAttribute("aria-expanded"), row("src").tabIndex, row("a.md").tabIndex]).toEqual(["true", tt("viewer.maskedName"), false, 0, -1]);
    expect([$("ft-meta").textContent, $("ft-gone").hidden, $("ft-gone").textContent]).toEqual([tt("files.hiddenGit", { count: 2 }), false, tt("files.deleted", { count: 1 })]);
    await act(async () => { $("ft-gone").click(); });
    expect([changes.getState().open, changes.getState().sid]).toEqual([true, "7"]);
    await act(async () => { changes.setState({ open: false }); });
  });

  test("a folder opens in place (remembered), a file opens in the viewer; a later draw keeps the viewer's opener row the same node", async () => {
    W.fakeApi(ANSWERS);
    await act(async () => { row("src").click(); });
    await waitFor(() => expect(row("src/main.ts")).toBeTruthy());
    expect([row("src").getAttribute("aria-expanded"), localStorage.getItem("piayn.files.open.7"), row("src/main.ts").dataset.depth, row("src/main.ts").querySelector(".ft-st")?.textContent]).toEqual(["true", '["src"]', "1", "M"]);
    const file = row("src/main.ts");
    file.focus();
    await act(async () => { file.click(); });
    expect([viewer.getState().open, viewer.getState().path, viewer.getState().opener === file]).toEqual([true, "src/main.ts", true]);
    // (Stage 3.5i) a draw while the viewer shows (a run's end lists the tree again, the marks come again): the row is
    // still the opener and in the page
    W.calls.length = 0;
    await act(async () => { page.hookFns.get("state")!({ busy: true, items: [] }); page.hookFns.get("state")!({ busy: false, items: [{ type: "tool", entryId: 5 }] }); });
    await waitFor(() => expect(W.calls.filter((c) => c === SUB || c === MARKS).length).toBe(2));
    await waitFor(() => expect(row("src/main.ts").querySelector(".ft-st")?.textContent).toBe("M"));
    expect([row("src/main.ts") === file, file.isConnected]).toEqual([true, true]);
    await act(async () => { viewer.setState({ open: false }); });
  });

  test("the keys: ↓/↑, → into a folder, ← closes it or goes up; Fold closes every folder", async () => {
    W.fakeApi(ANSWERS);
    row("src").focus();
    await key("ArrowDown");
    expect(isFocused(row("src/main.ts"))).toBe(true);
    expect([row("src/main.ts").tabIndex, row("src").tabIndex]).toEqual([0, -1]);
    // (12.1g, W6) a key moving the Tab stop draws the two rows it moved between, not the tree; no listener added again
    const drawn = FT.ftRowDraws.n, added: string[] = [], add = host.addEventListener, qAdd = $("ft-q").addEventListener;
    host.addEventListener = function (this: HTMLElement, ...a: Parameters<HTMLElement["addEventListener"]>) { added.push(String(a[0])); return add.apply(this, a); } as any;
    $("ft-q").addEventListener = function (this: HTMLElement, ...a: Parameters<HTMLElement["addEventListener"]>) { added.push(`q:${a[0]}`); return qAdd.apply(this, a); } as any;
    try {
      await key("ArrowLeft");
      expect([FT.ftRowDraws.n - drawn, added, isFocused(row("src")), row("src").tabIndex, row("src/main.ts").tabIndex]).toEqual([2, [], true, 0, -1]);
    } finally { delete (host as any).addEventListener; delete ($("ft-q") as any).addEventListener; }
    await key("ArrowLeft");
    expect([row("src").getAttribute("aria-expanded"), paths()]).toEqual(["false", ["src", "[REDACTED]", "a.md", "n.ts"]]);
    await key("ArrowRight");
    await waitFor(() => expect(row("src/main.ts")).toBeTruthy());
    await key("End");
    expect(isFocused(row("n.ts"))).toBe(true);
    await act(async () => { $("ft-fold").click(); });
    expect([paths(), localStorage.getItem("piayn.files.open.7")]).toEqual([["src", "[REDACTED]", "a.md", "n.ts"], null]);
  });

  test("Go to file: a script's value and \"input\" event (the e2e's) rank the list; Enter opens the first match; Esc empties, then closes (recorded, the focus back)", async () => {
    W.fakeApi(ANSWERS);
    const q = $("ft-q") as HTMLInputElement;
    q.focus();
    await act(async () => { q.value = "main"; q.dispatchEvent(new Event("input")); });
    await waitFor(() => expect(document.querySelectorAll("#ft-found .ft-hit").length).toBeGreaterThan(0));
    expect([$("ft-tree").hidden, $("ft-found").hidden, $("ft-found").getAttribute("aria-label"), document.querySelector<HTMLElement>("#ft-found .ft-hit")!.title]).toEqual([true, false, tt("files.matches"), "src/main.ts"]);
    expect([document.querySelector("#ft-found .ft-hit .ft-name mark")?.textContent, $("ft-meta").textContent, $("ft-gone").hidden]).toEqual(["main", tt("files.found", { count: 1 }), true]);
    await key("Enter", q);
    expect([viewer.getState().open, viewer.getState().path]).toEqual([true, "src/main.ts"]);
    await act(async () => { viewer.setState({ open: false }); });
    // a folder match: shown open in the tree, revealed, the filter emptied
    await act(async () => { q.value = "src"; q.dispatchEvent(new Event("input")); });
    await waitFor(() => expect([...document.querySelectorAll<HTMLElement>("#ft-found .ft-hit")].some((b) => b.title === "src/")).toBe(true));
    const i = [...document.querySelectorAll<HTMLElement>("#ft-found .ft-hit")].findIndex((b) => b.title === "src/");
    await act(async () => { document.querySelectorAll<HTMLElement>("#ft-found .ft-hit")[i]!.click(); });
    await waitFor(() => expect(isFocused(row("src"))).toBe(true));
    expect([q.value, $("ft-tree").hidden, row("src").getAttribute("aria-expanded")]).toEqual(["", false, "true"]);
    await act(async () => { q.value = "zz"; q.dispatchEvent(new Event("input")); });
    page.log.length = 0;
    await key("Escape", q);
    expect([q.value, $("ft-tree").hidden, $("ft-found").hidden, host.hidden]).toEqual(["", false, true, false]);
    await key("Escape", q);
    expect([host.hidden, document.body.classList.contains("files-open"), page.layers.length, document.activeElement?.id]).toEqual([true, false, 0, "opener"]);
    expect(page.log).toEqual([["pnlNote", "7", "f", 0], ["focusBack", "opener"]]);
  });

  test("put back quietly (panels.js): no focus, nothing recorded; a session switch shows its folder; its close closes without a record", async () => {
    localStorage.clear();
    page.log.length = 0;
    W.fakeApi({ ...ANSWERS, "/api/sessions/8/tree?path=": { entries: [{ name: "b.md", dir: false }] }, "/api/sessions/8/tree/status": { git: false } });
    page.current = "7";
    opener.focus();
    await act(async () => { openFiles({ quiet: true }); });
    await waitFor(() => expect(row("a.md")).toBeTruthy());
    expect([page.log.some((l) => l[0] === "pnlNote"), document.activeElement?.id, document.body.classList.contains("files-open")]).toEqual([false, "opener", true]);
    page.current = "8";
    await act(async () => { page.hookFns.get("sessionOpen")!("8"); });
    await waitFor(() => expect(paths()).toEqual(["b.md"]));
    await act(async () => { page.hookFns.get("sessionClose")!("7"); });
    expect(host.hidden).toBe(false); // (not its session)
    await act(async () => { page.hookFns.get("sessionClose")!("8"); });
    expect([host.hidden, page.log.some((l) => l[0] === "pnlNote"), page.log.some((l) => l[0] === "focusBack")]).toEqual([true, false, false]);
    // a deleted session: its remembered open folders go
    localStorage.setItem("piayn.files.open.9", '["x"]');
    page.hookFns.get("sessionForget")!("9");
    expect(localStorage.getItem("piayn.files.open.9")).toBeNull();
    await shut();
  });

  test("a run's end lists the open tree again in place (rows kept meanwhile, the marks asked again); at most FT_TREE_PARALLEL listings at once", async () => {
    await openTile();
    await waitFor(() => expect(row("n.ts").querySelector(".ft-st")).toBeTruthy());
    const state = page.hookFns.get("state")!;
    W.calls.length = 0;
    await act(async () => { state({ busy: true, items: [] }); state({ busy: false, items: [{ type: "tool", entryId: 9 }] }); });
    await waitFor(() => expect(W.calls.filter((c) => c === TOP || c === MARKS).length).toBe(2));
    expect(paths()).toContain("a.md");
    await shut();
    // many remembered open folders: four asked, the rest wait for a slot
    const dirs = Array.from({ length: 8 }, (_, i) => `d${i}`);
    localStorage.setItem("piayn.files.open.7", JSON.stringify(dirs));
    const waiting: (() => void)[] = [];
    const answers: Record<string, unknown> = { [TOP]: { entries: dirs.map((name) => ({ name, dir: true })) }, [MARKS]: { git: false } };
    for (const d of dirs) answers[`/api/sessions/7/tree?path=${d}`] = () => new Promise((r) => waiting.push(() => r({ entries: [] })));
    W.fakeApi(answers);
    await act(async () => { openFiles({ quiet: true }); });
    await waitFor(() => expect(waiting.length).toBe(FT_TREE_PARALLEL));
    await act(async () => { waiting[0]!(); });
    await waitFor(() => expect(waiting.length).toBe(FT_TREE_PARALLEL + 1));
    await act(async () => { for (const w of waiting) w(); });
    await shut();
  });

  test("Alt+E opens the tile and closes it again; not behind the folder picker, not in settings", async () => {
    W.fakeApi(ANSWERS);
    page.current = "7";
    // (happy-dom says AltGraph for any Alt: Chrome's left Alt is not AltGraph)
    const altE = async () => {
      const e = new KeyboardEvent("keydown", { key: "e", code: "KeyE", altKey: true, bubbles: true, cancelable: true });
      Object.defineProperty(e, "getModifierState", { value: (m: string) => m === "Alt" });
      await act(async () => { document.body.dispatchEvent(e); });
    };
    page.picker = true;
    await altE();
    expect(files.getState().open).toBe(false);
    page.picker = false;
    const ui = W.stores().ui;
    ui.setState({ page: "settings" });
    await altE();
    expect(files.getState().open).toBe(false);
    ui.setState({ page: "chat" });
    await altE();
    expect(files.getState().open).toBe(true);
    await waitFor(() => expect(row("a.md")).toBeTruthy());
    await altE();
    expect([files.getState().open, host.hidden]).toEqual([false, true]);
    await shut();
  });
});
