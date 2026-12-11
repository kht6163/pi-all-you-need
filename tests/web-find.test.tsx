// Find in session as React (Stage 8.6i; was app.d/find.js, Stage 2.5i, 7.3a): web/features/find in happy-dom on the
// vanilla hub's own registry (lib hookRegistry), a stand-in page (#find in #app, a log with items stamped
// data-eid / data-itype, the composer's box) and a fake api. Moved here from tests/ui-find.test.ts's source checks:
// the bar's markup (ids, search box attributes, the snippet as text with its hit in a <mark>), Ctrl+F / ⌘F and its
// guards, Esc consumed (not while composing), Enter / Shift+Enter (not while composing), the session menu's Find (30,
// before export 40; only for the open session's shown log) and the launcher's (30), the server search, earlier history
// loaded for a match, its group unfolded, a clipped output loaded before it is scrolled to, the CSS highlights, the
// layer "find". The lib helpers, the texts and the CSS stay in tests/ui-find.test.ts. Chrome: tests/e2e.d/find-empty.ts,
// log-visibility.ts (5.7p find), fork-menu.ts (3.4a), phone-keyboard.ts.
// Run: bun test tests/web-find.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.documentElement.dataset.view = "chat";
document.body.innerHTML = `<div id="app"><main class="main"><header class="topbar"></header>
  <div id="find" class="find-bar view-chat" role="search" hidden></div>
  <section id="log"><div id="col"></div></section><textarea id="text"></textarea></main></div>`;
const col = document.getElementById("col")!, host = document.getElementById("find")!;
const page = { layers: [] as string[], occasions: [] as string[], log: [] as string[], api: [] as string[], answers: {} as Record<string, unknown> };
const App = W.lib.hookRegistry(["launcher", "sessionMenu", "headMenu"]);
setPage({
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
  api: async (path: string) => { page.api.push(path); const a = page.answers[path] ?? page.answers["*"]; if (a instanceof Error) throw a; return typeof a === "function" ? (a as () => unknown)() : a; },
  closeOverlays: (o: string) => { page.occasions.push(o); },
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  setDrawer: (open: boolean) => { page.log.push(`drawer ${open}`); document.body.classList.toggle("drawer-open", open); },
  leaveSettings: () => page.log.push("leaveSettings"),
  groupReveal: (eid: number) => page.log.push(`reveal ${eid}`),
  groupUnfold: (n: Element) => page.log.push(`unfold ${(n as HTMLElement).dataset.eid}`),
  setUserFold: (n: Element, open: boolean) => page.log.push(`userFold ${(n as HTMLElement).dataset.eid} ${open}`),
  showFullOutput: async (b: Element) => { page.log.push("full"); b.closest("[data-eid]")!.querySelector(".tool-body")!.prepend("needle at the start "); },
  landLog: (f: () => void) => { page.log.push("land"); f(); },
  loadEarlier: async () => {
    page.log.push("earlier");
    const s = pageStores().session;
    // the page brought entry 3 (the oldest now), no more before it
    col.insertAdjacentHTML("afterbegin", `<div class="msg-assistant" data-eid="3" data-itype="assistant">old needle</div>`);
    s.setState({ earlier: { ...s.getState().earlier, items: [{ entryId: 3, type: "assistant" }], hasMore: false } });
  },
});
afterAll(() => { setPage(null); delete g.Highlight; if (cssWas) Object.defineProperty(globalThis, "CSS", cssWas); });
Element.prototype.scrollIntoView = function () { page.log.push(`scroll ${(this as HTMLElement).dataset.eid}`); };
// the CSS Custom Highlight API (Chrome's): what was set
const highlights = new Map<string, { ranges: Range[] }>();
// (happy-dom's CSS is a read-only getter without highlights: a stand-in for this file)
const cssWas = Object.getOwnPropertyDescriptor(globalThis, "CSS");
Object.defineProperty(globalThis, "CSS", { value: { highlights }, configurable: true, writable: true });
g.Highlight = class { ranges: Range[]; constructor(...r: Range[]) { this.ranges = r; } };

const { pageStores } = await import("../web/core/stores.ts");
App.on("sessionMenu", (menu: any) => menu.item({ act: "export", icon: "download", label: "menu.export", run: () => {} }), 40);
await act(async () => { await import("../web/features/find/index.ts"); });
const drawn = () => W.partsIn("find", host); // (Stage 8.9e: the part of #find, drawn per test: rtl cleans up after each)
const { find, view } = await import("../web/features/find/store.ts");
const { port } = await import("../web/core/ports.ts");
const provided = { ...(await W.exposed()), findClose: port("findClose") } as any;

const $ = (id: string) => document.getElementById(id)! as HTMLInputElement;
const open = () => act(() => { provided.find.open(); });
const close = () => act(() => { provided.find.close(false); });
const ticks = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
/** A key down, and what it starts (a search, a load) settled inside the same act. */
const key = (target: Element, k: string, more: Record<string, unknown> = {}) => act(async () => { fireEvent.keyDown(target, { key: k, ...more }); await ticks(); });
const ctrlF = (target: Element = document.body) => act(() => { fireEvent.keyDown(target, { key: "f", ctrlKey: true, metaKey: true }); });
const settle = () => act(ticks);
const menuOf = (sid: string) => { const out: string[] = []; App.emit("sessionMenu", { item: (o: any) => out.push(o.hidden ? `${o.act}:hidden` : o.act), sep() {} }, { id: sid }); return out; };

beforeEach(async () => {
  await drawn();
  await close();
  pageStores().session.setState({ sid: "7", state: { items: [{ entryId: 5 }, { entryId: 9 }], earlier: true }, earlier: { sid: "7", items: [], hasMore: true, loading: false, anchor: undefined } });
  pageStores().ui.setState({ page: "chat", picker: false });
  document.documentElement.dataset.view = "chat";
  col.innerHTML = `<div class="msg-user" data-eid="5" data-itype="user">a needle here</div><div class="tool-group"><div class="tool" data-eid="9" data-itype="tool"><div class="tool-body"><button class="tool-full"></button>only the end</div></div></div>`;
  $("find-q").value = "";
  page.layers = []; page.occasions = []; page.log = []; page.api = []; page.answers = {};
  highlights.clear();
  document.body.classList.remove("drawer-open");
});

describe("(Stage 10.9c) the search's chunk", () => {
  test("the search and the moves (logic.ts) are a lazy chunk: an opening before it came opens the bar once it came (hidden until then, nothing half drawn); after it, at once", async () => {
    const late = await import("../web/features/find/late.ts");
    expect(late.L).toBe(null);
    let before: unknown[] = [];
    // (read within the call: the chunk may come before act returns)
    await act(() => { provided.find.open(); before = [host.hidden, view.getState().open, [...page.layers]]; });
    expect(before).toEqual([true, false, []]);
    await act(async () => { await late.logic(); });
    expect([late.L !== null, host.hidden, view.getState().open, document.activeElement === $("find-q"), page.layers]).toEqual([true, false, true, true, ["find"]]);
    await close();
    await open(); // (here now: the bar shows within the call, as before)
    expect([host.hidden, page.layers]).toEqual([false, ["find"]]);
  });
});

describe("the bar", () => {
  test("its markup in #find: the box (search, Enter key hint, 200 at most, no autocomplete or spellcheck), the count, the arrows, close, the snippet", async () => {
    expect(host.hidden).toBe(true);
    await open();
    expect(host.hidden).toBe(false);
    const q = $("find-q");
    expect([q.type, q.getAttribute("enterkeyhint"), q.maxLength, q.getAttribute("autocomplete"), q.getAttribute("spellcheck"), q.getAttribute("aria-label"), q.placeholder]).toEqual(["search", "search", 200, "off", "false", tt("find.label"), tt("find.placeholder")]);
    expect([...host.querySelectorAll("[id]")].map((n) => n.id)).toEqual(["find-q", "find-count", "find-prev", "find-next", "find-close", "find-snip"]);
    expect([$("find-count").getAttribute("role"), $("find-prev").disabled, $("find-next").disabled, $("find-close").title, $("find-snip").hidden]).toEqual(["status", true, true, tt("find.close"), true]);
    // opened: the box has the focus, a layer stands, the other menus closed
    expect([document.activeElement === q, page.layers, page.occasions]).toEqual([true, ["find"], ["open:menu"]]);
    // a phone's drawer (the menu is in it, over the bar) closes
    await close();
    document.body.classList.add("drawer-open");
    await open();
    expect(page.log).toContain("drawer false");
  });

  test("Esc closes it and is consumed (the composer gets the focus); not while an IME composes", async () => {
    await open();
    const q = $("find-q");
    let reached = false;
    const outer = () => { reached = true; };
    document.addEventListener("keydown", outer);
    await key(q, "Escape", { isComposing: true });
    expect([host.hidden, reached]).toEqual([false, true]);
    reached = false;
    await key(q, "Escape", { keyCode: 229 });
    expect(host.hidden).toBe(false);
    reached = false;
    await key(q, "Escape");
    document.removeEventListener("keydown", outer);
    expect([host.hidden, reached, document.activeElement === $("text"), page.layers]).toEqual([true, false, true, []]);
  });

  test("Ctrl+F / ⌘F opens it over the chat; not in settings, the picker, an empty session, nor without a session; a second one in its box is the browser's", async () => {
    pageStores().ui.setState({ page: "settings" });
    await ctrlF();
    expect(host.hidden).toBe(true);
    pageStores().ui.setState({ page: "chat", picker: true });
    await ctrlF();
    expect(host.hidden).toBe(true);
    pageStores().ui.setState({ picker: false });
    document.documentElement.dataset.view = "empty";
    await ctrlF();
    expect(host.hidden).toBe(true);
    document.documentElement.dataset.view = "chat";
    await act(() => { fireEvent.keyDown(document.body, { key: "f", ctrlKey: true, metaKey: true, shiftKey: true }); });
    expect(host.hidden).toBe(true);
    await ctrlF();
    expect(host.hidden).toBe(false);
    const second = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true });
    await act(() => { $("find-q").dispatchEvent(second); });
    expect(second.defaultPrevented).toBe(false);
  });

  test("the session menu's Find (30, before export) for the open session's shown log only; the launcher's (30) opens it", async () => {
    expect(menuOf("7")).toEqual(["find", "export"]);
    expect(menuOf("8")).toEqual(["find:hidden", "export"]);
    document.documentElement.dataset.view = "empty";
    expect(menuOf("7")).toEqual(["find:hidden", "export"]);
    const acts: { label: string; run: () => void; keys?: string }[] = [];
    App.emit("launcher", { act: (label: string, _i: string, run: () => void, more: { keys?: string }) => acts.push({ label, run, ...more }), add() {} });
    expect(acts).toEqual([]);
    document.documentElement.dataset.view = "chat";
    App.emit("launcher", { act: (label: string, _i: string, run: () => void, more: { keys?: string }) => acts.push({ label, run, ...more }), add() {} });
    expect(acts.map((a) => [a.label, a.keys])).toEqual([[tt("find.open"), "Mod F"]]);
    await act(() => { acts[0]!.run(); });
    expect([page.log, host.hidden]).toEqual([["leaveSettings"], false]);
  });
});

describe("the search and the way to a match", () => {
  test("typing searches the server once it rests; the newest match in the log is outlined, scrolled to, marked; the snippet is text with its hit in a <mark>", async () => {
    page.answers["*"] = { matches: [{ entryId: 5, type: "user", n: 0, snippet: "a <b>needle</b> here", from: 5, len: 6 }], total: 1 };
    await open();
    $("find-q").value = "needle";
    await act(() => { fireEvent.input($("find-q")); });
    expect(page.api).toEqual([]);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); await ticks(); });
    expect(page.api).toEqual(["/api/sessions/7/search?q=needle"]);
    const n = col.querySelector<HTMLElement>('[data-eid="5"]')!;
    expect([n.dataset.find, page.log]).toEqual(["1", ["reveal 5", "userFold 5 true", "unfold 5", "land", "scroll 5"]]);
    const snip = $("find-snip");
    expect([snip.hidden, snip.querySelector(".find-who")!.textContent, snip.querySelector("mark")!.textContent, snip.textContent, snip.querySelector("b")]).toEqual([false, tt("find.you"), "needle", `${tt("find.you")}a <b>needle</b> here`, null]);
    expect([$("find-count").textContent, $("find-prev").disabled]).toEqual([tt("find.count", { index: 1, total: 1 }), false]);
    // every hit in the log's text: the outlined item's in the current color
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(0))); });
    expect([highlights.get("piayn-find")!.ranges.length, highlights.get("piayn-find-current")!.ranges.map((r) => r.toString())]).toEqual([0, ["needle"]]);
    // closed: the marks and the outline go
    await close();
    expect([n.dataset.find, highlights.size]).toEqual([undefined, 0]);
  });

  test("Enter: a match before the loaded history loads earlier pages until it is there; Shift+Enter goes newer; a failed search says why", async () => {
    page.answers["*"] = { matches: [{ entryId: 3, type: "assistant", n: 0, snippet: "old needle", from: 4, len: 6 }, { entryId: 5, type: "user", n: 0, snippet: "a needle", from: 2, len: 6 }], total: 2 };
    await open();
    $("find-q").value = "needle";
    await key($("find-q"), "Enter", { isComposing: true }); // (composing: nothing)
    expect(page.api).toEqual([]);
    await key($("find-q"), "Enter");
    await settle();
    expect([page.api.length, page.log.includes("earlier"), col.querySelector<HTMLElement>('[data-eid="3"]')!.dataset.find]).toEqual([1, true, "1"]);
    page.log = [];
    await key($("find-q"), "Enter", { shiftKey: true });
    await settle();
    expect([find.i, col.querySelector<HTMLElement>('[data-eid="5"]')!.dataset.find, col.querySelector<HTMLElement>('[data-eid="3"]')!.dataset.find]).toEqual([1, "1", undefined]);
    // a failed search: its reason under the box
    page.answers["*"] = Object.assign(new Error("bad"), { code: "bad_find_query", params: { max: 200 } });
    $("find-q").value = "x";
    await key($("find-q"), "Enter");
    await settle();
    expect([$("find-snip").textContent, $("find-snip").className]).toEqual([tt("find.failed", { error: W.I18N.t("find.badQuery", { max: 200 }) }), "find-snip find-error"]);
  });

  test("a hit in a clipped output's start loads the whole output before it is scrolled to; a match not loaded while typing is not chosen", async () => {
    page.answers["*"] = { matches: [{ entryId: 9, type: "tool", n: 0, snippet: "needle at the start", from: 0, len: 6 }], total: 1 };
    await open();
    $("find-q").value = "needle";
    await key($("find-q"), "Enter");
    await settle();
    expect(page.log.slice(page.log.indexOf("full"))).toEqual(["full", "land", "scroll 9"]);
    // (while typing: entry 1 is not in the log, and not loaded)
    page.answers["*"] = { matches: [{ entryId: 1, type: "user", n: 0, snippet: "x", from: 0, len: 1 }], total: 1 };
    pageStores().session.setState({ earlier: { sid: "7", items: [], hasMore: false, loading: false, anchor: undefined }, state: { items: [{ entryId: 5 }], earlier: false } });
    $("find-q").value = "x";
    await act(() => { fireEvent.input($("find-q")); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); await ticks(); });
    expect([find.i, $("find-count").textContent]).toEqual([-1, tt("find.total", { count: 1 })]);
    await key($("find-q"), "Enter");
    await settle();
    expect($("find-count").textContent).toBe(tt("find.notShown"));
  });

  test("window.__piayn's find: the one object the e2e puts a match in, findGo shows it; another session's reset closes the bar", async () => {
    await open();
    Object.assign(provided.find.state, { sid: "7", q: "needle", matches: [{ entryId: 5, type: "user", n: 0 }], total: 1, i: -1 });
    await act(async () => { await provided.find.go(0, false); });
    expect(col.querySelector<HTMLElement>('[data-eid="5"]')!.dataset.find).toBe("1");
    expect(provided.find.state).toBe(find);
    await act(() => { (provided.findClose as (r: boolean) => void)(false); });
    expect([host.hidden, view.getState().open, find.matches]).toEqual([true, false, []]);
  });
});

describe("the marks' look (Stage 9.8f, D463: no yellow — a match is a face and an underline, the current one reversed)", () => {
  // (Stage 11.7e, D585) find.css and tokens.css parsed (tests/helpers/sheet.ts): a selector's declarations at the top level
  const sheet = require("./helpers/sheet.ts") as typeof import("./helpers/sheet.ts");
  const FIND = "features/find/find.css";
  const decls = (sel: string) => sheet.decls(sel, { file: FIND });
  test("current match = reversed tokens: the current one fg on bg (no underline), a match --find-bg with an underline; the snippet's hit the same", () => {
    expect(decls("::highlight(piayn-find-current)")).toEqual({ "background-color": "var(--find-current-bg)", color: "var(--find-current-fg)", "text-decoration": "none" });
    expect(decls("::highlight(piayn-find)")).toEqual({ "background-color": "var(--find-bg)", "text-decoration": "underline 1px" });
    expect(decls(".find-snip mark")).toEqual({ background: "var(--find-bg)", color: "inherit", "text-decoration": "underline 1px", "text-underline-offset": "3px", "border-radius": "2px" });
    // the reversal is the theme's own ink: the current face is the text colour, its text the page's
    const t = sheet.decls(":root", { file: "styles/tokens.css" })!;
    expect([t["--find-current-bg"], t["--find-current-fg"], t["--find-bg"]]).toEqual(["var(--fg)", "var(--bg)", "var(--active)"]);
    // (was ui-find's app.css check) those three defined once in all the page's CSS; the hidden bar takes no room
    for (const k of ["--find-bg", "--find-current-bg", "--find-current-fg"]) expect([k, sheet.cssRules().filter((r) => k in r.decls).length]).toEqual([k, 1]);
    expect(sheet.decls(".find-bar[hidden]")?.display).toBe("none");
    // tokens only, no amber
    expect(sheet.cssRules(FIND).flatMap((r) => Object.values(r.decls)).filter((v) => /--attn|--warning|#[0-9a-f]{3,8}\b|oklch\(/i.test(v))).toEqual([]);
  });
});
