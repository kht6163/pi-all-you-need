// The launcher, the shortcuts list, the home menu and the global keys as React (Stage 8.5h; were app.d/launcher.js,
// home-menu.js and app.js's keydown handler / openNthSession, Stage 2.5u, 4.7s, D231): web/features/launcher in
// happy-dom on the vanilla hub's own registry (lib hookRegistry) and a stand-in page. Moved here: tests/ui-launcher.test.ts
// "app.js wiring" (the global handler, openNthSession, the launcher's and the list's modal, Esc, the rows, the entries,
// the overlays' closes) and tests/ui-home-menu.test.ts (the button before #new-top, its label in the page's language).
// The lib parts (fuzzy, rankLauncher, markHits, shortcutAction, SHORTCUTS) stay in tests/ui-launcher.test.ts.
// Chrome: tests/e2e.d/home-menu.ts, core-menus.ts ("?"), tests/e2e.test.ts's launcher steps.
// Run: bun test tests/web-launcher.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { cssRules, decls } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

// the page: #app (a composer, the sidebar's rows), the top bar with #new-top, the sidebar's launcher button
document.body.innerHTML = `<div id="app"><textarea id="text"></textarea><nav id="sessions"></nav>
  <header class="topbar"><button id="menu"></button><button id="new-top"></button></header>
  <button id="launch-btn"><kbd id="search-kbd">x</kbd></button><button id="sg-keys">keys</button></div>`;
const app = document.getElementById("app")!, nav = document.getElementById("sessions")!;
const page = {
  layers: [] as string[], occasions: [] as string[], log: [] as string[],
  overlays: new Map<string, [() => void, Record<string, number>]>(),
};
const App = W.lib.hookRegistry(["launcher", "sessionMenu", "headMenu"]);
await standInPage({
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.set(name, [o.close, o.closeOn]),
  closeOverlays: (o: string) => { page.occasions.push(o); },
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k), whenIdle: (f: () => void) => f() },
  focusBack: (n: HTMLElement | null) => { if (!n || !n.isConnected) return false; n.focus(); return true; },
  syncInert: () => page.log.push("syncInert"),
  focusComposer: () => document.getElementById("text")!.focus(),
  setDrawer: (open: boolean) => { page.log.push(`drawer ${open}`); document.body.classList.toggle("drawer-open", open); },
  leaveSettings: () => page.log.push("leaveSettings"),
  openSession: (id: string, title?: string) => page.log.push(`open ${id} ${title}`),
  newSession: (pid?: string) => page.log.push(`new ${pid ?? "-"}`),
  newTarget: () => "p1",
  projectById: (id: string) => ({ p1: { id: "p1", name: "app", path: "/w/app" } } as Record<string, any>)[id],
  projectLabel: (p: { name?: string; id: string }) => p.name ?? p.id,
  projectOfSession: (s: { id: string }) => (s.id === "1" ? { id: "p1", name: "app", path: "/w/app" } : undefined),
  openPicker: (mode: string) => page.log.push(`picker ${mode}`),
  openSettings: (tab: string) => page.log.push(`settings ${tab}`),
  showProject: (pid: string) => page.log.push(`show ${pid}`),
});
afterAll(() => { setPage(null); });

const { pageList } = await import("../web/core/list.ts");
pageList({ api: async () => ({}), storage: () => null });
const { pageStores } = await import("../web/core/stores.ts");
const S = await import("../web/features/launcher/store.ts");
// a fragment's entries among the feature's, as find.js (30) and the open session's do
App.on("launcher", (L: any) => L.act("Find in session", "search", () => page.log.push("find"), { keys: "Mod F" }), 30);
// (Stage 10.6an) The field, the rows and the shortcuts list's groups are a lazy chunk (LauncherBody.tsx, asked for when
// Launcher.tsx loads; web/core/chunk.ts waits for the dictionary's rest too). Drawing the part does not wait for it: on
// a slow module read (the macOS CI runner) it came after the first test had opened the launcher, so #ln-q was not there
// yet and the field was not focused (run 48040692588). Here the chunk is held (its dictRest, a signal) until the file has
// opened the launcher once — the app's own late path, asserted below ("its body's chunk after it opened") — then let go
// and waited for (W.waitFor waits for the chunks asked for), so every test starts with the field drawn.
const i18n0 = g.PiaynI18n, rest0 = i18n0.rest;
let letGo!: () => void;
const held = new Promise<void>((r) => { letGo = r; });
i18n0.rest = () => held.then(() => rest0.call(i18n0));
const F = await (async () => { let m: any; await act(async () => { m = await import("../web/features/launcher/index.ts"); }); return m; })();
i18n0.rest = rest0; // (asked for once, at Launcher.tsx's load)
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")

const launcher = () => document.getElementById("launcher")!;
const q = () => document.getElementById("ln-q") as HTMLInputElement;
const late = await (async () => {
  const opener = document.getElementById("launch-btn")!;
  opener.focus();
  await act(() => { opener.click(); });
  const atOpen = [launcher().hidden, q(), document.activeElement === opener, app.inert];
  letGo();
  let focused = false;
  try { await W.waitFor(() => expect(document.activeElement === q() && !!q()).toBe(true)); focused = true; } catch { /* asserted in the test */ }
  await act(() => { S.closeLauncher(false); });
  return { atOpen, focused };
})();
await W.waitFor(() => expect(q()).toBeTruthy());
const rows = () => [...document.querySelectorAll<HTMLElement>("#ln-list .ln-opt")];
const labels = () => rows().map((li) => li.querySelector(".ln-label")!.textContent);
const picked = () => rows().find((li) => li.getAttribute("aria-selected") === "true")?.querySelector(".ln-label")!.textContent;
const key = (k: string, o: Record<string, unknown> = {}) => act(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...o }); });
/** A key on the window; AltGr as given (happy-dom's getModifierState says AltGraph for any Alt). */
const keyEvent = (o: KeyboardEventInit, altGraph = false) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o }); Object.defineProperty(e, "getModifierState", { value: (k: string) => k === "AltGraph" && altGraph }); return e; };
const globalKey = (o: KeyboardEventInit) => act(() => { dispatchEvent(keyEvent(o)); });
const A = { id: "1", title: "Fix the login" }, B = { id: "2", title: "Write docs" }, C = { id: "3", title: "Old one" };

beforeEach(async () => {
  await act(() => { S.closeLauncher(false); S.closeKeys(); });
  page.layers = []; page.occasions = []; page.log = [];
  app.inert = false; app.hidden = false;
  document.body.classList.remove("drawer-open");
  pageStores().ui.setState({ picker: false } as any);
  pageStores().list.setState({ sessions: [A, B] as any, archived: [C] as any, projLists: { p1: { rows: [A, { id: "4", title: "Older" }], more: false, gen: 1 } } as any, projects: [{ id: "p1", name: "app", path: "/w/app", display: "~/app", available: true }, { id: "p2", name: "down", path: "/w/down", available: false }] as any });
  nav.innerHTML = `<a class="session" data-id="1" data-title="Fix the login" href="#1"></a><a class="session" data-id="2" data-title="Write docs" href="#2"></a>`;
});

describe("the launcher (web/features/launcher)", () => {
  test("its body's chunk after it opened (a slow module read): the frame opens with no field, the focus left where it was; the field drawn when the chunk comes takes the focus", () => {
    expect(late).toEqual({ atOpen: [false, null, true, true], focused: true });
  });

  test("always in the page (hidden while closed); opening: the \"open:launcher\" overlays, the opener read, then the drawer; #app inert, a layer, the field focused", async () => {
    expect([launcher().hidden, launcher().className, launcher().parentElement === document.body]).toEqual([true, "confirm launcher", true]);
    const opener = document.getElementById("launch-btn")!;
    opener.focus();
    document.body.classList.add("drawer-open");
    await act(() => { opener.click(); });
    expect([launcher().hidden, page.occasions, page.log, app.inert, page.layers, document.activeElement === q(), S.lnView()!.opener === opener]).toEqual([false, ["open:launcher"], ["drawer false"], true, ["launcher"], true, true]);
    const panel = launcher().querySelector(".cf-panel")!;
    expect([panel.className, panel.getAttribute("role"), panel.getAttribute("aria-modal"), panel.getAttribute("aria-label")]).toEqual(["cf-panel ln-panel glass rim", "dialog", "true", tt("launcher.title")]); // (Stage 10.1b: a glass)
    expect([q().getAttribute("role"), q().getAttribute("aria-controls"), q().placeholder]).toEqual(["combobox", "ln-list", tt("launcher.placeholder")]);
    // Esc closes it (consumed: it goes no further), the focus back where it was opened from, #app given back
    let reached = false;
    const after = () => { reached = true; };
    document.addEventListener("keydown", after);
    await key("Escape");
    document.removeEventListener("keydown", after);
    expect([launcher().hidden, reached, document.activeElement === opener, app.inert, page.layers, page.log.includes("syncInert")]).toEqual([true, false, true, false, [], true]);
  });

  test("the rows: every entry in its order (the sessions each once: the active list, the projects' own, the archived), the kinds, a shortcut's keys; the open session's from a fragment among them", async () => {
    await act(() => S.openLauncher());
    const kinds = rows().map((li) => li.querySelector(".ln-kind")!.textContent);
    expect(labels()).toEqual(["Fix the login", "Write docs", "Older", "Old one", tt("session.new"), "Find in session", tt("project.newSession", { name: "app" }), tt("project.add"), tt("settings.appearance"),
      ...W.lib.SETTINGS_TABS.map((tab: string) => tt("launcher.settings", { tab: tt(`settings.${tab}`) })), tt("keys.title"), "app", "down"]);
    expect([kinds[0], kinds[4], kinds.at(-1)]).toEqual([tt("launcher.kindSession"), tt("launcher.kindAction"), tt("launcher.kindProject")]);
    const it = S.lnView()!.items;
    expect([it[0]!.detail, it[3]!.detail, it[4]!.detail, it[4]!.keys]).toEqual(["app · #1", `${tt("launcher.archived")} · #3`, "app", "Alt N"]);
    expect(rows()[4]!.querySelector("kbd")!.textContent).toBe("Alt N");
    expect([rows()[0]!.id, picked(), q().getAttribute("aria-activedescendant")]).toEqual(["ln-opt-0", "Fix the login", "ln-opt-0"]);
  });

  // (Stage 10.2c, FB/FD left; sheet s5 .pal-h) the rows by kind under a head each (the kinds in the order their best row
  // ranks: the first row stays the best match, Enter's row is the picked one); a row's own kind word stays for screen readers
  test("the rows grouped by kind, a head before each group (presentation, not an option), the best match first", async () => {
    await act(() => S.openLauncher());
    const heads = () => [...document.querySelectorAll<HTMLElement>("#ln-list .ln-h")];
    for (const q0 of ["", "o", "e", "do"]) {
      await act(() => { fireEvent.change(q(), { target: { value: q0 } }); });
      const kinds = rows().map((li) => li.querySelector(".ln-kind")!.textContent!);
      const runs = kinds.filter((k, i) => i === 0 || kinds[i - 1] !== k);
      expect([q0, new Set(runs).size === runs.length, heads().map((h) => h.textContent), heads().map((h) => h.getAttribute("role"))]).toEqual([q0, true, runs, runs.map(() => "presentation")]);
      expect(heads().every((h) => !h.classList.contains("ln-opt") && h.nextElementSibling!.classList.contains("ln-opt"))).toBe(true);
      expect([rows()[0]!.id, picked() === labels()[0]]).toEqual(["ln-opt-0", true]);
    }
    await act(() => { fireEvent.change(q(), { target: { value: "docs" } }); });
    expect(labels()[0]).toBe("Write docs");
  });

  test("a session's row is found by its project's path and its tags (lib sessionWords, Stage 8.5h)", async () => {
    pageStores().list.setState({ sessions: [A, { ...B, tags: ["auth"] }] as any });
    await act(() => S.openLauncher());
    const it = S.lnView()!.items;
    expect([it[0]!.keywords, it[1]!.keywords]).toEqual(["/w/app", "\nauth"]);
    await act(() => { fireEvent.change(q(), { target: { value: "auth" } }); });
    expect(labels()[0]).toBe("Write docs");
  });

  test("typing ranks the rows (the matched letters marked; nothing: one empty row), the first picked; ↑ ↓ go round, PageDown by 8; Tab stays in the field", async () => {
    await act(() => S.openLauncher());
    await act(() => { fireEvent.change(q(), { target: { value: "docs" } }); });
    expect([labels()[0], picked(), rows()[0]!.querySelector("mark")!.textContent]).toEqual(["Write docs", "Write docs", "docs"]);
    await act(() => { fireEvent.change(q(), { target: { value: "zzzzqq" } }); });
    expect([rows().length, document.querySelector("#ln-list .ln-empty")!.textContent, q().hasAttribute("aria-activedescendant")]).toEqual([0, tt("launcher.empty"), false]);
    await act(() => { fireEvent.change(q(), { target: { value: "" } }); });
    await key("ArrowUp");
    expect(picked()).toBe("down");
    await key("ArrowDown");
    await key("ArrowDown");
    expect(picked()).toBe("Write docs");
    await key("PageDown");
    expect(picked()).toBe(labels()[9]);
    await key("Tab");
    expect(document.activeElement === q()).toBe(true);
  });

  test("Enter runs the picked row after the launcher closed (its action places the focus); a click runs a row; the pointer picks one as it moves", async () => {
    await act(() => S.openLauncher());
    await key("ArrowDown");
    await key("Enter");
    expect([launcher().hidden, page.log.slice(-3)]).toEqual([true, ["leaveSettings", "open 2 Write docs", "drawer false"]]);
    await act(() => S.openLauncher());
    await act(() => { fireEvent.mouseMove(rows()[5]!.querySelector(".ln-label")!); });
    expect(picked()).toBe("Find in session");
    await act(() => { fireEvent.click(rows()[7]!); });
    expect([launcher().hidden, page.log.at(-1)]).toEqual([true, "picker new"]);
    // the backdrop closes it; without an opener the focus goes to the composer
    (document.activeElement as HTMLElement)?.blur?.();
    await act(() => S.openLauncher());
    await act(() => { fireEvent.click(document.getElementById("ln-backdrop")!); });
    expect([launcher().hidden, document.activeElement === document.getElementById("text")]).toEqual([true, true]);
  });

  test("a language switch while it shows: the rows asked again, the query kept; the launcher button and the home menu named with the keys", async () => {
    await act(() => S.openLauncher());
    await act(() => { fireEvent.change(q(), { target: { value: "Fix" } }); });
    const before = W.I18N.locale(), other = before === "en" ? "ko" : "en";
    await act(async () => { W.I18N.setLocale(other, { persist: false }); });
    try {
      expect([q().value, labels()[0], S.lnView()!.items[4]!.label, rows()[0]!.querySelector(".ln-kind")!.textContent]).toEqual(["Fix", "Fix the login", tt("session.new"), tt("launcher.kindSession")]);
      const btn = document.getElementById("launch-btn")!, home = document.getElementById("home-menu")!;
      expect([btn.title, btn.getAttribute("aria-label"), document.getElementById("search-kbd")!.textContent]).toEqual([tt("launcher.button", { keys: "Ctrl K" }), tt("launcher.button", { keys: "Ctrl K" }), "Ctrl K"]);
      expect([home.title, home.getAttribute("aria-label")]).toEqual([tt("home.menu", { keys: "Ctrl K" }), tt("home.menu", { keys: "Ctrl K" })]);
    } finally { await act(async () => { W.I18N.setLocale(before, { persist: false }); }); }
  });

  test("the home menu: a button in the top bar right before #new-top that opens the launcher, a dialog it controls", async () => {
    const home = document.getElementById("home-menu")!;
    expect([home.parentElement!.className, home.nextElementSibling!.id, home.className, home.getAttribute("aria-haspopup"), home.getAttribute("aria-controls"), home.querySelector("use")!.getAttribute("href"), home.hasAttribute("style")]).toEqual(["topbar", "new-top", "icon-btn home-menu", "dialog", "launcher", "#i-more", false]);
    await act(() => { home.click(); });
    expect(launcher().hidden).toBe(false);
  });
});

describe("the shortcuts list (#keys)", () => {
  test("opens over the \"open:overlay\" overlays, Done focused, lib SHORTCUTS in sections; Esc (consumed), the backdrop and Done close it with the focus back", async () => {
    const opener = document.getElementById("sg-keys")!;
    opener.focus();
    await act(() => S.openKeys());
    const box = document.getElementById("keys")!;
    expect([box.hidden, page.occasions, app.inert, page.layers, document.activeElement!.id]).toEqual([false, ["open:overlay"], true, ["keys"], "keys-close"]);
    const groups = [...box.querySelectorAll(".keys-group h3")].map((h) => h.textContent);
    expect(groups).toEqual(W.lib.SHORTCUTS.map(([title]: [string]) => tt(title)));
    expect([document.getElementById("keys-title")!.textContent, box.querySelector(".keys-list dt kbd")!.textContent!.length > 0]).toEqual([tt("keys.title"), true]);
    await key("Tab");
    expect(document.activeElement!.id).toBe("keys-close");
    await key("Escape");
    expect([box.hidden, app.inert, document.activeElement === opener, page.layers]).toEqual([true, false, true, []]);
    await act(() => S.openKeys());
    await act(() => { fireEvent.click(document.getElementById("keys-backdrop")!); });
    expect(box.hidden).toBe(true);
    await act(() => S.openKeys());
    await act(() => { document.getElementById("keys-close")!.click(); });
    expect(box.hidden).toBe(true);
  });
});

describe("the global keys", () => {
  test("Ctrl+K opens the launcher and closes it again; over the shortcuts list it closes the list and opens the launcher; \"?\" the list; Alt+N a new session; Alt+2 the second row as a click", async () => {
    await globalKey({ key: "k", code: "KeyK", ctrlKey: true });
    expect(launcher().hidden).toBe(false);
    await globalKey({ key: "k", code: "KeyK", ctrlKey: true });
    expect(launcher().hidden).toBe(true);
    await globalKey({ key: "?", code: "Slash", shiftKey: true });
    expect(document.getElementById("keys")!.hidden).toBe(false);
    await globalKey({ key: "k", code: "KeyK", ctrlKey: true });
    expect([document.getElementById("keys")!.hidden, launcher().hidden]).toEqual([true, false]);
    await act(() => S.closeLauncher(false));
    page.log = [];
    await globalKey({ key: "n", code: "KeyN", altKey: true });
    await globalKey({ key: "2", code: "Digit2", altKey: true });
    await globalKey({ key: "9", code: "Digit9", altKey: true }); // (no ninth row: nothing)
    await act(() => { dispatchEvent(keyEvent({ key: "n", code: "KeyN", altKey: true }, true)); }); // (AltGr types a character: nothing)
    expect(page.log).toEqual(["new -", "leaveSettings", "open 2 Write docs", "drawer false"]);
  });

  test("nothing behind a modal (#app inert) but Ctrl+K stays closed; nothing with the folder picker open, the app hidden, or a key already taken; \"?\" not while typing", async () => {
    app.inert = true;
    await globalKey({ key: "n", code: "KeyN", altKey: true });
    await globalKey({ key: "k", code: "KeyK", ctrlKey: true });
    expect([page.log, launcher().hidden]).toEqual([[], true]);
    app.inert = false;
    pageStores().ui.setState({ picker: true } as any);
    await globalKey({ key: "k", code: "KeyK", ctrlKey: true });
    expect(launcher().hidden).toBe(true);
    pageStores().ui.setState({ picker: false } as any);
    app.hidden = true;
    await globalKey({ key: "k", code: "KeyK", ctrlKey: true });
    expect(launcher().hidden).toBe(true);
    app.hidden = false;
    const taken = keyEvent({ key: "k", code: "KeyK", ctrlKey: true });
    taken.preventDefault();
    await act(() => { F.onGlobalKey(taken); });
    expect(launcher().hidden).toBe(true);
    const text = document.getElementById("text")!;
    text.focus();
    await act(() => { text.dispatchEvent(keyEvent({ key: "?", code: "Slash", shiftKey: true })); });
    expect(document.getElementById("keys")!.hidden).toBe(true);
  });
});

describe("its registrations", () => {
  test("the entries at launcher.js's numbers; the overlays launcher (login 40) and keys (login 50); the projects' and appearance's actions", async () => {
    const orders = App.handlers("launcher").map((h: { order: number }) => h.order);
    for (const n of [10, 20, 70, 80, 90, 100, 110, 120]) expect([n, orders.includes(n)]).toEqual([n, true]);
    expect([page.overlays.get("launcher")![1], page.overlays.get("keys")![1]]).toEqual([{ login: 40 }, { login: 50 }]);
    await act(() => S.openLauncher());
    await act(() => { page.overlays.get("launcher")![0](); });
    expect([launcher().hidden, document.activeElement === document.getElementById("text")]).toEqual([true, false]); // (the quiet close: no focus moved)
    page.log = [];
    for (const label of [tt("project.newSession", { name: "app" }), tt("settings.appearance"), "app"]) {
      await act(() => S.openLauncher());
      await act(() => { fireEvent.click(rows()[labels().lastIndexOf(label)]!); });
    }
    expect(page.log.filter((x) => x !== "syncInert")).toEqual(["new p1", "settings general", "leaveSettings", "show p1"]);
    expect(labels().filter((l) => l === tt("project.newSession", { name: "down" }))).toEqual([]); // (an unavailable project: no new session there)
  });
});

describe("the home menu's looks (moved from tests/ui-home-menu.test.ts)", () => {
  test("shown only with no session open (#title-btn disabled exactly then); first row on a phone; a 44 px touch area; its name names the keys in every locale", () => {
    // (Stage 11.7e, D585) the stylesheet parsed (tests/helpers/sheet.ts): which rule gives what, under which condition
    expect(decls(".topbar:not(:has(#title-btn:disabled)) > .home-menu")?.display).toBe("none");
    // (Stage 10.1a, D472, F28) a phone's top bar is one row: the home menu at its right end, as on a desktop (no order)
    expect(cssRules().filter((r) => r.sels.includes(".home-menu") && "order" in r.decls)).toEqual([]);
    expect(decls(".topbar > :not(#menu, .title, .status-pill, .home-menu, #top-more-host)", { wrap: "@media (max-width: 899px)" })?.display).toBe("none");
    const touch = { wrap: "@media (hover: none), (pointer: coarse)" };
    expect([decls(".home-menu", touch)?.position, decls(".home-menu::before", touch)]).toEqual(["relative", { content: '""', position: "absolute", inset: "-4px" }]);
    for (const l of I18N_LOCALES) {
      const v = g.PiaynLocales[l]?.["home.menu"];
      expect([l, typeof v === "string" && v.includes("{keys}")]).toEqual([l, true]);
    }
  });
});
