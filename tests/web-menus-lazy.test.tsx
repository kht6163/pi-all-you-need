// (Stage 9.1f, D442) The menus' inside (web/features/menus/Menus.tsx, ProjectMenu.tsx) and the fork menu
// (web/features/fork/ForkMenu.tsx) are lazy chunks; their frames (#session-menu, #project-head-menu, #project-menu,
// #fork-menu: ids, roles, hidden) are in the page from the start. An opening before the chunk came shows nothing (never
// an empty menu: the e2e reads a menu's entries as soon as it shows) and shows once the chunk drew it, with its entries,
// the first one focused, its layer. A file of its own: every other menu test runs with the chunk already here
// (tests/web-menus.test.tsx, web-fork.test.tsx). Run: bun test tests/web-menus-lazy.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act } = W;
const g = globalThis as any;

const app = document.createElement("div");
app.id = "app";
const side = document.createElement("aside");
side.id = "sidebar";
side.innerHTML = `<div class="new-row"><button id="new"></button><button id="new-pick" aria-expanded="false"></button></div><nav id="sessions"></nav>`;
document.body.append(app, side);
const layers: string[] = [];
const App = g.PiaynLib.hookRegistry(["sessionMenu", "headMenu", "launcher", "deleteConfirm", "sessionOpen"]);
setPage({
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
  overlay: () => {}, closeOverlays: () => {}, auxStream: () => {},
  backStack: { open: (k: string) => { layers.push(k); }, close: async (k: string) => { layers.splice(layers.indexOf(k), 1); }, has: (k: string) => layers.includes(k) },
  followOpener: (_b: unknown, place: () => void) => place(), onViewportResize: () => {}, coarse: () => false,
  currentSession: () => "1", knownSessions: () => [],
});
afterAll(() => { setPage(null); });
const { stores } = await import("../web/core/store.ts");
W.keep(() => stores().session.setState({ sid: "1" }));
const M = await import("../web/core/menus.ts");
const F = await import("../web/features/fork/menu.ts");
await import("../web/features/menus/index.ts");
await import("../web/features/fork/index.ts");
App.on("sessionMenu", (m: any) => m.item({ act: "rename", icon: "pencil", label: "menu.rename", run: () => {} }), 10);

const box = (id: string) => document.getElementById(id) as HTMLElement;
const acts = (m: HTMLElement) => [...m.querySelectorAll<HTMLElement>("[data-act]")].map((b) => b.dataset.act);

describe("Stage 9.1f (D442): the menus' chunks", () => {
  test("chunk가 오기 전의 열기는 보이지 않다가 온 뒤 내용과 함께 보임: the frames from the start; a menu opened before its chunk shows once it drew, with its entries, focused, its layer", async () => {
    // drawn synchronously (no await: the chunks are not here yet)
    const { HostParts } = await import("../web/core/places.tsx");
    const { createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(document.createElement("div"));
    act(() => { root.render(createElement(HostParts, { place: "layers", host: document.body })); });
    try {
      expect(["session-menu", "project-head-menu", "project-menu", "fork-menu"].map((id) => [box(id)?.parentElement?.id ?? "", box(id)?.getAttribute("role"), box(id)?.hidden, box(id)?.childElementCount]))
        .toEqual([["app", "menu", true, 0], ["sidebar", "menu", true, 0], ["sidebar", "menu", true, 0], ["app", "menu", true, 0]]);
      const more = document.createElement("button"), ans = document.createElement("button");
      app.append(more, ans);
      // the fork menu opened before its chunk: not shown
      act(() => { F.openForkMenu(ans, 3); });
      expect([F.openNow()?.kind, ans.getAttribute("aria-expanded"), box("fork-menu").hidden, box("fork-menu").childElementCount]).toEqual(["fork", "true", true, 0]);
      act(() => { F.closeForkMenu(false); });
      act(() => { M.open("session", { id: "1", title: "One" }, { button: more }); });
      // opened (the store, the opener's aria-expanded) but not shown: no empty menu
      expect([M.openMenu()?.kind, more.getAttribute("aria-expanded"), box("session-menu").hidden, box("session-menu").childElementCount, layers]).toEqual(["session", "true", true, 0, []]);
      for (let i = 0; i < 100 && box("session-menu").hidden; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect([box("session-menu").hidden, acts(box("session-menu")).slice(0, 2), document.activeElement === box("session-menu").querySelector('[data-act="rename"]'), layers]).toEqual([false, ["rename", "archive"], true, ["session-menu"]]);
      act(() => { M.close(false); });
      // the fork menu once its chunk came (meanwhile): shown at once, with its entries
      act(() => { F.openForkMenu(ans, 3); });
      for (let i = 0; i < 100 && box("fork-menu").hidden; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect([box("fork-menu").hidden, acts(box("fork-menu"))]).toEqual([false, ["fork", "worktree"]]);
      act(() => { F.closeForkMenu(false); });
      expect(box("fork-menu").hidden).toBe(true);
    } finally { act(() => root.unmount()); }
  });
});
