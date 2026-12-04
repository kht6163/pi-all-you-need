// All designs (Stage 4.5b, D209; React since Stage 8.3j, D418): web/features/all-designs in happy-dom with a fake api
// and a fake vanilla page (its hub, overlay registry, back stack, sheetOpener / focusBack, openSession). Replaces the
// fragment's checks of tests/ui-all-designs.test.ts (a session's card on a fake DOM, the registrations, the open and
// close, a row opening its design); the lib's pieces, the texts and the CSS stay there. Chrome: tests/e2e.d/all-designs.ts.
// Run: bun test tests/web-all-designs.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor } = W;
const g = globalThis as any;
g.PiaynLib ??= loadLib();

const page = {
  hooks: [] as [string, number, (...a: any[]) => any][],
  commands: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as [string, () => void][],
  log: [] as unknown[][],
  current: "4",
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
document.body.append(opener);
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order, fn]); },
  command: (name: string, run: any) => { page.commands.set(name, run); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  sheetOpener: () => { page.log.push(["sheetOpener"]); const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); n?.focus(); return !!n; },
  syncInert: () => {},
  projectById: (id: string) => (id === "p2" ? { id: "p2", path: "/x/storefront", name: "Storefront", color: "green" } : undefined),
  currentSession: () => page.current,
  leaveSettings: () => page.log.push(["leaveSettings"]),
  openSession: (id: string) => page.log.push(["openSession", id]),
  closeOverlays: () => {},
});
afterAll(() => { setPage(null); });

const store = await import("../web/features/all-designs/store.ts");
await act(async () => { await import("../web/features/all-designs/index.ts"); });
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")
const { ad, openAllDesigns, closeAllDesigns } = store;
const { AdGroup } = await import("../web/features/all-designs/AdBody.tsx");

const d = (id: string, version: number, at: number, extra: Record<string, unknown> = {}) => ({ id, version, at, versions: version, open: 0, ...extra });
const answer = {
  on: true, now: 9, more: 3,
  sessions: [
    { id: "4", title: "Pricing work", projectId: "p1", updatedAt: 50, at: 400, designs: [d("h-pricing", 2, 400, { title: "Pricing", open: 2 })], more: 0 },
    { id: "7", title: "Shop", projectId: "p2", worktree: { branch: "feat/basket" }, updatedAt: 60, at: 300, designs: [d("a-checkout", 1, 100, { type: "workflow" }), d("h-cart", 3, 300, { title: "Cart", pruned: 1, versions: 2 })], more: 4 },
  ],
};
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const search = () => document.querySelector('#all-designs [data-ui-key="ad-q"]') as HTMLInputElement;
const key = (target: Element, k: string) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

async function open(answerOf: unknown = answer) {
  W.fakeApi({ "/api/design/all": answerOf });
  opener.focus();
  await act(async () => { openAllDesigns(); });
  await waitFor(() => expect(!!document.getElementById("ad-body") && !!(ad.getState().view || ad.getState().error)).toBe(true));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function shut() { await act(async () => { closeAllDesigns(); }); page.log.length = 0; }

describe("all designs (web/features/all-designs)", () => {
  test("registrations: orders ending in 4 (track 4.5b), the overlay's occasions, /designs; no state, SSE or menu hooks", async () => {
    expect(page.hooks.map(([n, o]) => [n, o])).toEqual([["launcher", 84]]);
    expect(page.overlays.map(([n, on]) => [n, on])).toEqual([["all-designs", { login: 74, hashchange: 44, "open:overlay": 44, "open:launcher": 54, "open:settings": 64, settings: 54 }]]);
    expect([...page.commands.keys()]).toEqual(["designs"]);
    expect(g.PiaynLib.COMMANDS.find((c: any) => c.name === "designs")).toEqual({ name: "designs" });
    // the launcher's entry: leaves settings, opens it
    const acts: unknown[][] = [];
    W.fakeApi({ "/api/design/all": answer });
    await act(async () => { page.hooks[0]![2]({ act: (label: string, icon: string, run: () => void, more: object) => { acts.push([label, icon, more]); run(); } }); });
    expect(acts).toEqual([[tt("ad.menu"), "panel", { keywords: "designs all sessions html archify canvas" }]]);
    expect(page.log[0]).toEqual(["leaveSettings"]);
    expect(ad.getState().open).toBe(true);
    await shut();
    await act(async () => { await page.commands.get("designs")!(); });
    expect([ad.getState().open, page.log[0]]).toEqual([true, ["leaveSettings"]]);
    // the registry's close is the quiet one (no focus back)
    await act(async () => { page.overlays[0]![2](); });
    expect([ad.getState().open, ad.getState().refocus]).toEqual([false, false]);
    page.log.length = 0;
  });

  test("a session's card: the project's color, the title linking to the session with its project and branch, the time; a row per design; N more", () => {
    withLocale("en", () => {
      const groups = g.PiaynLib.allDesignsGroups(g.PiaynLib.allDesignsView(answer), "");
      const { container } = W.render(<AdGroup g={groups[1]} now={1000} />);
      const n = container.querySelector(".ad-group") as HTMLElement;
      const head = n.children[0] as HTMLElement, link = head.children[1] as HTMLAnchorElement;
      expect([n.dataset.sid, n.getAttribute("aria-label"), head.className, (head.children[0] as HTMLElement).dataset.color, head.children[0]!.className]).toEqual(["7", "Shop", "ad-head", "green", "proj-sq ad-sq"]);
      expect([link.getAttribute("href"), link.dataset.go, link.title, link.textContent, head.children[2]!.className]).toEqual(["#7", "7", "Open Shop", "ShopStorefront · feat/basket", "ad-when"]);
      const rows = [...n.querySelectorAll<HTMLButtonElement>(".ad-row")];
      expect(rows.map((r) => [r.dataset.sid, r.dataset.did, r.type])).toEqual([["7", "h-cart", "button"], ["7", "a-checkout", "button"]]);
      expect(rows[0]!.getAttribute("aria-label")).toBe(`Cart, Current version: 3 (2 versions kept), ${g.PiaynLib.relTime(300, 1000)}`);
      expect([...rows[0]!.children].map((c) => c.getAttribute("class"))).toEqual(["i ad-icon", "ad-main", "ad-side"]);
      expect([rows[0]!.querySelector(".ad-name")!.textContent, rows[0]!.querySelector(".ad-what")!.textContent, rows[0]!.querySelector(".ad-version")!.textContent]).toEqual(["Cart", "HTML · cart", "v3"]);
      expect([rows[0]!.querySelector("use")!.getAttribute("href"), rows[1]!.querySelector("use")!.getAttribute("href")]).toEqual(["#i-code", "#i-git-branch"]);
      expect(n.lastElementChild!.outerHTML).toBe('<p class="ad-more">4 more designs in this session are not shown</p>');
      W.cleanup();
      // open comments: a count with its words; a session without a project or branch, untitled
      const one = W.render(<AdGroup g={{ ...groups[0], title: "(untitled)", projectId: "gone" }} now={1000} />).container;
      expect(one.querySelector(".ad-open")!.textContent).toBe("2");
      expect((one.querySelector(".ad-open") as HTMLElement).title).toBe("2 open comments");
      expect([one.querySelector(".ad-session")!.textContent, one.querySelector(".ad-session")!.children.length]).toEqual([W.I18N.t("session.new"), 1]);
      W.cleanup();
      // a server string stays text: markup is never parsed
      const bad = W.render(<AdGroup g={{ ...groups[1], title: "<img src=x onerror=alert(1)>" }} now={1000} />).container;
      expect([bad.querySelector("img"), bad.querySelector(".ad-session-name")!.textContent]).toEqual([null, "<img src=x onerror=alert(1)>"]);
    });
  });

  test("open: a modal over the app (a back-stack layer, #app inert), the list read, the newest session first, the counts; close gives the focus back", async () => {
    await open();
    expect([$("all-designs").hidden, $("all-designs").className, page.layers.map(([k]) => k), app.inert, page.log[0]]).toEqual([false, "confirm ad-list", ["all-designs"], true, ["sheetOpener"]]);
    const panel = document.querySelector("#all-designs .cf-panel") as HTMLElement;
    expect([panel.tagName, panel.className, panel.getAttribute("role"), panel.getAttribute("aria-labelledby"), panel.tabIndex]).toEqual(["SECTION", "cf-panel ad-panel", "dialog", "ad-title", -1]);
    expect(W.calls).toEqual(["/api/design/all"]);
    expect([...document.querySelectorAll<HTMLElement>("#ad-body .ad-group")].map((n) => n.dataset.sid)).toEqual(["4", "7"]);
    expect($("ad-sub").textContent).toBe(tt("ad.sub", { count: 3, sessions: 2 }));
    expect($("ad-body").lastElementChild!.className).toBe("ad-more ad-more-sessions");
    expect([document.querySelector("#ad-title .ad-title-text")!.textContent, $("ad-close").getAttribute("aria-label"), search().placeholder, search().closest(".ui-input")!.className]).toEqual([tt("ad.title"), tt("ad.close"), tt("ad.search"), "ui-input ad-search"]);
    // a desktop: the search has the focus
    expect(document.activeElement).toBe(search());
    // Close: the layer goes, #app not inert, the focus back to the opener
    await act(async () => { $("ad-close").click(); });
    expect([$("all-designs").hidden, page.layers.length, app.inert, document.querySelector("#ad-body"), page.log.at(-1)]).toEqual([true, 0, false, null, ["focusBack", "opener"]]);
    page.log.length = 0;
  });

  test("the search keeps the matching designs; Esc clears it, then closes; the arrows move from the search to the stops", async () => {
    await open();
    await act(async () => { W.fireEvent.change(search(), { target: { value: "cart" } }); });
    expect([...document.querySelectorAll<HTMLElement>("#ad-body .ad-row")].map((r) => r.dataset.did)).toEqual(["h-cart"]);
    await act(async () => { W.fireEvent.change(search(), { target: { value: "nothing here" } }); });
    expect($("ad-body").firstElementChild!.textContent).toBe(tt("ad.noMatch", { q: "nothing here" }));
    await key(search(), "Escape");
    expect([search().value, ad.getState().open, document.querySelectorAll("#ad-body .ad-row").length]).toEqual(["", true, 3]);
    // ArrowDown from the search: the first stop; Down again, End, Home; letters in the search do nothing
    await key(search(), "ArrowDown");
    const stops = [...document.querySelectorAll<HTMLElement>("#ad-body .ad-session, #ad-body .ad-row")];
    expect(document.activeElement).toBe(stops[0]!);
    await key(stops[0]!, "ArrowDown");
    expect(document.activeElement).toBe(stops[1]!);
    await key(stops[1]!, "End");
    expect(document.activeElement).toBe(stops.at(-1)!);
    await key(stops.at(-1)!, "Home");
    expect(document.activeElement).toBe(stops[0]!);
    // Esc outside the search closes it (the focus back)
    await key(stops[0]!, "Escape");
    expect([ad.getState().open, page.log.at(-1)]).toEqual([false, ["focusBack", "opener"]]);
    page.log.length = 0;
  });

  test("a row closes it and opens its session's canvas on that design (a view, never a mark); the open session's link just closes it", async () => {
    await open();
    // (Stage 8.3l: the canvas's openDesign, web/features/design: session 7 opened, the canvas there on that design)
    const main = document.createElement("main");
    main.className = "main";
    document.body.append(main);
    W.fakeApi({});
    // (Stage 8.9g: the canvas's part, web/features/design/CanvasPart.tsx, is not drawn here: its two elements stand in;
    // its drawing is tests/web-design.test.tsx's)
    main.innerHTML = '<div id="design-grip" hidden></div><section id="design" hidden></section>';
    await act(async () => { (document.querySelector('#ad-body .ad-row[data-did="h-cart"]') as HTMLElement).click(); });
    const canvas = await import("../web/features/design/store.ts");
    expect([ad.getState().open, page.log.at(-1), canvas.cv?.sid, canvas.memOf("7").want, canvas.memOf("7").n, W.calls.includes("/api/sessions/7/design/open")]).toEqual([false, ["openSession", "7"], "7", { design: "h-cart", name: undefined }, 3, false]);
    await act(async () => { canvas.close(false); });
    main.remove();
    await shut();
    await open();
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => { document.querySelector('#ad-body .ad-group[data-sid="4"] .ad-session')!.dispatchEvent(ev); });
    expect([ev.defaultPrevented, ad.getState().open]).toEqual([true, false]);
    await shut();
    // another session's link: left to the route (its hashchange closes the list)
    await open();
    const ev2 = new MouseEvent("click", { bubbles: true, cancelable: true });
    ev2.preventDefault = () => { throw new Error("prevented"); };
    await act(async () => { document.querySelector('#ad-body .ad-group[data-sid="7"] .ad-session')!.dispatchEvent(ev2); });
    expect(ad.getState().open).toBe(true);
    await shut();
  });

  test("empty, off and failed: what the list says", async () => {
    await open({ on: false, sessions: [] });
    expect([$("ad-body").textContent, $("ad-sub").textContent]).toEqual([tt("ad.empty"), ""]);
    await shut();
    await open({ on: true, sessions: [] });
    expect($("ad-body").textContent).toBe(tt("ad.emptyOn"));
    await shut();
    await open({ ...answer, on: false });
    expect([$("ad-body").firstElementChild!.className, $("ad-body").firstElementChild!.textContent]).toEqual(["ad-note", tt("ad.off")]);
    await shut();
    const err = Object.assign(new Error("boom"), { code: "x" });
    await open(err);
    await waitFor(() => expect($("ad-body").textContent).toBe(tt("ad.failed", { error: g.PiaynLib.requestErrorText("x", "boom", undefined) })));
    await shut();
  });

  test("CSP: the feature's code has no inline style, no markup parsing", () => {
    const dir = join(ROOT, "web", "features", "all-designs");
    for (const f of readdirSync(dir)) expect([f, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|style=\{|\.style\b|setProperty/.test(readFileSync(join(dir, f), "utf8"))]).toEqual([f, false]);
  });
});
