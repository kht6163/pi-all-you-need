// The composer's model chip, its menu and the thinking chip as React (Stage 8.7d, D428; were app.js's chip and menu
// section, Stage 2.4–2.5s, and app.d/think-chip.js, Stage 3.6i, D130): web/core/models.ts over the `me` store with
// web/features/model-chip in happy-dom, a fake api and vanilla hub. Moved here from the source checks of
// tests/ui-providers.test.ts (the menu's star and its saves, the focus kept across a rebuild, Tab out closes),
// ui-thinking.test.ts (think-chip wiring), ui-projects.test.ts (chipRef's project default, the "Follow" row),
// ui-back.test.ts (the layer "model-menu") and ui-overlays.test.ts (the outside click next to the close): the chip's
// label, warning, "own" and title; the thinking chip (two levels or more, "off" too, disabled while pinned; Stage 13.0f)
// and its menu; the menu's "Follow default" / project row, groups with the starred first, a thinking row under the
// current model, the search box over 8 models, the pinned line and "Make default"; the keys (↑ ↓ Home End, Enter in the
// search box, Esc in two steps, nothing while an IME composes), Tab out and a pointer down outside, the layers and the
// overlays' occasions; a pick POSTs and closes with the focus in the box; the stars at once, put back on a failure,
// answers out of order merged; a stale session model answer dropped.
// Chrome: tests/e2e.d/thinking.ts, core-menus.ts, pip.ts (the shared list), agent-models-tab.ts, page-scroll.ts.
// Run: bun test tests/web-model-chip.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><textarea id="text"></textarea><div id="model-menu-host" class="host-part"></div>
  <form id="form"><span id="chip-host" class="host-part"></span></form><button id="elsewhere">x</button></div>`;
type Answer = unknown | Error | ((body: any) => unknown);
const page = {
  layers: [] as string[], back: new Map<string, () => void>(), occasions: [] as string[], gets: [] as string[], posts: [] as { path: string; body: any }[],
  answers: {} as Record<string, Answer>, overlays: new Map<string, [() => void, Record<string, number>]>(),
  meDefault: { provider: "p", modelId: "a", thinkingLevel: "" } as any, mePinned: false, projectDefault: null as any,
  block: "ok", synced: 0, settings: [] as string[], meAgain: 0, notices: [] as string[],
};
const api = async (path: string, init?: RequestInit) => {
  const body = init && init.body ? JSON.parse(String(init.body)) : undefined;
  if (init && init.method === "POST") page.posts.push({ path, body }); else page.gets.push(path);
  const a = page.answers[path];
  const v = typeof a === "function" ? (a as (b: any) => unknown)(body) : a;
  if (v instanceof Error) throw v;
  return await v;
};
const legacy: Record<string, unknown> = {
  on: () => {},
  closeOverlays: (o: string) => { page.occasions.push(o); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.set(name, [o.close, o.closeOn]),
  backStack: { open: (k: string, close: () => void) => { page.layers.push(k); page.back.set(k, close); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); } },
  openSettings: (tab: string) => page.settings.push(tab),
  notice: (f: () => string) => { page.notices.push(f()); },
};
setPage(legacy);
afterAll(() => { setPage(null); });

const { pageStores } = await import("../web/core/stores.ts");
const M = await import("../web/core/models.ts");
const S = pageStores();
const { setStores } = await import("../web/core/store.ts");
const put = (st: { setState: (p: any) => void }, p: Record<string, unknown>) => act(() => { st.setState(p); });
const errText = W.lib.errText as (c?: string, m?: string) => string;
const models = M.createModels(S.me, S.session, {
  api, t: tt, meDefault: () => page.meDefault, mePinned: () => page.mePinned, projectDefault: () => page.projectDefault,
  blockState: () => page.block, syncReady: () => { page.synced++; models.sync(); },
  ensureSession: async () => { await put(S.session, { sid: "new1" }); return "new1"; }, askedForProject: () => false,
  loggedOut: (e: any) => e && e.message === "unauthorized" && !e.code, errText: (c, m) => errText(c, m),
  refreshMe: async () => { page.meAgain++; }, closeMenu: () => provided.modelMenuPicked!(),
});
M.setPageModels(models);
afterAll(() => M.setPageModels(undefined));
await act(async () => { await import("../web/features/model-chip/index.ts"); });
// (Stage 8.9e, D438) the page's calls are web/core/ports.ts ports; thinkMenuClose the e2e's (exposed)
const { port } = await import("../web/core/ports.ts");
const { exposed } = await import("../web/core/test-window.ts");
const provided = new Proxy({}, { get: (_t, k: string) => port(k) ?? exposed()[k] }) as Record<string, (...a: any[]) => any>; // (the ports; thinkMenuClose is exposed)

const $ = (id: string) => document.getElementById(id)!;
/** `f` and what it starts (answers, their store writes) inside one act. */
const within = (f: () => unknown) => act(async () => { f(); for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const settle = () => within(() => {});
const click = (n: Element) => within(() => fireEvent.click(n));
const key = (n: Element, k: string, o: Record<string, unknown> = {}) => within(() => fireEvent.keyDown(n, { key: k, ...o }));
const opts = () => [...$("model-list").querySelectorAll<HTMLElement>(".mm-opt")];
const sync = () => act(() => { models.sync(); });
const ROWS = [
  { provider: "p", id: "a", name: "Alpha", reasoning: true, thinkingLevels: ["off", "low", "high"], contextWindow: 200000 },
  { provider: "p", id: "b", name: "Beta" },
  { provider: "q", id: "c", name: "Gamma", vision: true, needsSignIn: true },
];
const modelsAnswer = (rows = ROWS, favorites: string[] = []) => ({ models: rows, favorites, codeMode: "off" });

beforeEach(async () => {
  setStores(S); // (webEnv puts fresh stores in after each test: the page's are app.js's and the islands')
  // (Stage 8.9e) the chips and the menu: the places' parts in this page's hosts (rtl cleans up after each)
  await W.partsIn("chip-host", document.getElementById("chip-host")!); await W.partsIn("model-menu-host", document.getElementById("model-menu-host")!);
  await act(() => { provided.modelMenuClose!(false); });
  page.layers = []; page.occasions = []; page.gets = []; page.posts = []; page.synced = 0; page.settings = []; page.meAgain = 0; page.notices = [];
  page.meDefault = { provider: "p", modelId: "a", thinkingLevel: "" }; page.mePinned = false; page.projectDefault = null; page.block = "ok";
  page.answers = { "/api/models": modelsAnswer(), "/api/sessions/s1/model": { model: { provider: "p", modelId: "a" }, thinkingLevel: "low", modelSet: true, follows: "global" } };
  await put(S.me, { models: ROWS, modelsAt: Date.now(), modelsLoading: null, favorites: [], sessionModel: null, sessionModelGen: 0, modelMsg: null });
  await put(S.session, { sid: null });
  await sync();
});

describe("the chips", () => {
  test("the model chip: the next model's name, amber while it cannot send, own when the session chose it, its title", async () => {
    const chip = $("model-chip");
    expect([chip.className, $("model-chip-text").textContent]).toEqual(["model-chip", "Alpha"]);
    expect(chip.getAttribute("aria-controls")).toBe("model-menu");
    expect(chip.title).toBe(`${tt("model.chip_label", { model: "p/a" })} · ${tt("model.following")}`);
    page.block = "model_unavailable";
    await put(S.session, { sid: "s1" });
    await put(S.me, { sessionModel: { sid: "s1", model: { provider: "q", modelId: "c" }, thinkingLevel: "", modelSet: true } });
    await sync();
    expect([chip.className, $("model-chip-text").textContent, chip.title]).toEqual(["model-chip warn own", "Gamma", tt("model.chip_label", { model: "q/c" })]);
    // an answer of another session is not this one's: the default it follows (a project's when it has one)
    await put(S.me, { sessionModel: { sid: "s0", model: { provider: "q", modelId: "c" }, modelSet: true } });
    page.block = "ok"; page.projectDefault = { provider: "p", modelId: "b", thinkingLevel: "" };
    await put(S.session, { sid: null });
    await sync();
    expect([chip.className, $("model-chip-text").textContent, chip.title]).toEqual(["model-chip", "Beta", `${tt("model.chip_label", { model: "p/b" })} · ${tt("model.following_project")}`]);
    page.meDefault = null; page.projectDefault = null;
    await sync();
    expect($("model-chip-text").textContent).toBe(tt("model.unset"));
  });

  test("two chips (Stage 13.0f, D668; one since 9.9c, D466): the model's name and a chevron; the level its own chip beside it, \"off\" too; none for a model with nothing to choose; pinned: disabled, its title says why", async () => {
    const chips = () => [...$("chip-host").querySelectorAll("button.model-chip, button.think-chip")].map((n) => n.id);
    const tc = () => document.getElementById("think-chip") as HTMLButtonElement | null;
    const level = async (modelId: string, thinkingLevel: string) => { page.meDefault = { provider: "p", modelId, thinkingLevel }; await sync(); };
    await level("a", "low");
    expect([chips(), $("model-chip").textContent, tc()!.textContent]).toEqual([["model-chip", "think-chip"], "Alpha", "low"]);
    for (const n of [$("model-chip"), tc()!]) expect([...n.querySelectorAll("use")].map((u) => u.getAttribute("href")!.replace(/^.*#i-/, ""))).toEqual(["chevron-down"]);
    expect([tc()!.disabled, tc()!.title, tc()!.getAttribute("aria-label"), tc()!.getAttribute("aria-haspopup"), tc()!.getAttribute("aria-expanded")])
      .toEqual([false, tt("tc.label", { level: "low" }), tt("tc.label", { level: "low" }), "menu", "false"]);
    // off (or no level said): the chip says "off", to turn it on there
    await level("a", "off");
    expect(tc()!.textContent).toBe("off");
    await level("a", "");
    expect(tc()!.textContent).toBe("off");
    // --model: disabled, the title says why; a click opens nothing
    page.mePinned = true;
    await level("a", "low");
    expect([tc()!.disabled, tc()!.title]).toEqual([true, `${tt("tc.label", { level: "low" })} · ${tt("cmd.modelPinned")}`]);
    await click(tc()!);
    expect($("think-menu").hidden).toBe(true);
    page.mePinned = false;
    // no reasoning (levels listed or not), one level, a model not in the list: no chip
    await put(S.me, { models: [...ROWS, { provider: "p", id: "one", name: "One", reasoning: true, thinkingLevels: ["high"] }, { provider: "p", id: "flat", name: "Flat", reasoning: false, thinkingLevels: ["off", "low"] }] });
    for (const id of ["b", "one", "flat", "unknown"]) { await level(id, "high"); expect([id, chips()]).toEqual([id, ["model-chip"]]); }
  });

  test("the level menu (Stage 13.0f, D668): the model's levels, the current one checked and focused; ↑ ↓ Home End, Esc; a pick POSTs the level and closes it, the model menu never open", async () => {
    await put(S.session, { sid: "s1" });
    await put(S.me, { sessionModel: { sid: "s1", model: { provider: "p", modelId: "a" }, thinkingLevel: "low", modelSet: true } });
    await sync();
    const menu = $("think-menu"), tc = $("think-chip"), items = () => [...menu.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
    const at = () => (document.activeElement as HTMLElement).dataset.level;
    await click(tc);
    expect([menu.hidden, menu.getAttribute("role"), tc.getAttribute("aria-expanded"), page.layers, $("model-menu").hidden]).toEqual([false, "menu", "true", ["think-menu"], true]);
    expect([items().map((n) => [n.textContent, n.getAttribute("aria-checked")]), at()]).toEqual([[["off", "false"], ["low", "true"], ["high", "false"]], "low"]);
    for (const [k, want] of [["ArrowDown", "high"], ["ArrowDown", "off"], ["ArrowUp", "high"], ["Home", "off"], ["End", "high"]] as const) { await key(menu, k); expect([k, at()]).toEqual([k, want]); }
    await key(menu, "Escape");
    expect([menu.hidden, document.activeElement === tc, page.layers, tc.getAttribute("aria-expanded")]).toEqual([true, true, [], "false"]);
    // the chip again closes it
    await click(tc); await click(tc);
    expect(menu.hidden).toBe(true);
    // the level it has: closes, nothing sent; another: sent, closed, the focus on the chip (no text field: a phone's keyboard stays down)
    await click(tc); await click(items()[1]!);
    expect([menu.hidden, page.posts]).toEqual([true, []]);
    page.answers["/api/sessions/s1/model"] = (b: any) => ({ model: { provider: "p", modelId: "a" }, thinkingLevel: b.thinkingLevel, modelSet: true });
    await click(tc); await click(items()[2]!);
    expect([menu.hidden, $("model-menu").hidden, page.posts, tc.textContent, document.activeElement === tc, page.layers])
      .toEqual([true, true, [{ path: "/api/sessions/s1/model", body: { provider: "p", modelId: "a", thinkingLevel: "high" } }], "high", true, []]);
    // a refusal (the model menu's line, not open here) is said above the composer
    page.answers["/api/sessions/s1/model"] = (b: any) => (b ? new Error("nope") : { model: { provider: "p", modelId: "a" }, thinkingLevel: "high", modelSet: true });
    await click(tc); await click(items()[0]!);
    expect([menu.hidden, tc.textContent, page.notices]).toEqual([true, "high", [tt("model.change_failed", { error: "nope" })]]);
  });

  test("the level menu closes on a pointer down outside, the focus leaving, Back, another overlay's occasion and its chip gone; never open beside the model menu", async () => {
    page.meDefault = { provider: "p", modelId: "a", thinkingLevel: "low" };
    await sync();
    const hidden = () => document.getElementById("think-menu")?.hidden;
    const reopen = async () => { await click($("think-chip")); expect([hidden(), $("model-menu").hidden]).toEqual([false, true]); };
    await reopen();
    await act(() => { fireEvent.pointerDown($("think-menu")); });
    expect(hidden()).toBe(false);
    await act(() => { fireEvent.pointerDown($("elsewhere")); });
    expect(hidden()).toBe(true);
    await reopen();
    await act(() => { fireEvent.blur(document.activeElement!, { relatedTarget: null }); });
    expect(hidden()).toBe(false);
    await act(() => { fireEvent.blur(document.activeElement!, { relatedTarget: $("elsewhere") }); });
    expect([hidden(), page.layers]).toEqual([true, []]);
    await reopen();
    await act(() => { page.back.get("think-menu")!(); });
    expect(hidden()).toBe(true);
    let n = S.ui.getState().occasion.n;
    for (const name of ["login", "hashchange", "settings", "open:menu", "open:overlay", "open:launcher", "open:picker", "open:settings"]) {
      await reopen();
      await put(S.ui, { occasion: { name, n: ++n } });
      expect([name, hidden()]).toEqual([name, true]);
    }
    // each of the two menus closes the other
    await reopen();
    await act(() => { provided.modelMenuOpen!(); });
    await settle();
    expect([hidden(), $("model-menu").hidden, page.layers]).toEqual([true, false, ["model-menu"]]);
    await reopen();
    expect(page.layers).toEqual(["think-menu"]);
    // its model changed under it to one without levels: gone, and closed when one with levels is back
    page.meDefault = { provider: "p", modelId: "b", thinkingLevel: "" };
    await sync();
    expect([hidden(), page.layers]).toEqual([undefined, []]);
    page.meDefault = { provider: "p", modelId: "a", thinkingLevel: "" };
    await sync();
    expect(hidden()).toBe(true);
  });
});

describe("the model menu", () => {
  test("opens with its layer: the rows asked for again, the open session's model too; Follow, groups, tags, the thinking row; Esc back on the chip", async () => {
    await put(S.session, { sid: "s1" });
    await click($("model-chip"));
    const menu = $("model-menu");
    expect([menu.hidden, $("model-chip").getAttribute("aria-expanded"), page.layers]).toEqual([false, "true", ["model-menu"]]);
    expect(page.gets.sort()).toEqual(["/api/models", "/api/sessions/s1/model"]);
    const o = opts();
    expect(o.map((x) => x.dataset.key)).toEqual(["@follow", "p/a", "p/b", "q/c"]);
    expect(o[0]!.textContent).toBe(tt("model.follow_default", { model: "Alpha" }));
    expect(o.map((x) => x.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]); // (the session chose Alpha)
    expect(document.activeElement === o[0]!).toBe(true); // (opened before the session's answer: none selected yet; the focus stays put)
    expect([...o[3]!.querySelectorAll(".mm-tags > .tag")].map((x) => x.className)).toEqual(["tag warn", "tag"]); // (lib Tags, the menu's class)
    expect([...$("model-list").querySelectorAll(".mm-level")].map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual(["off", "low", "high"].map((l) => [W.lib.thinkingLabel(l), String(l === "low")]));
    expect([$("model-search").hidden, $("model-lock").hidden, $("model-default").hidden]).toEqual([true, true, false]);
    await key(menu, "ArrowDown");
    expect(document.activeElement === opts()[1]!).toBe(true);
    await key(menu, "End");
    expect(document.activeElement === opts()[3]!).toBe(true);
    await key(menu, "ArrowDown", { isComposing: true }); // (an IME composing: nothing)
    expect(document.activeElement === opts()[3]!).toBe(true);
    await key(menu, "Escape");
    expect([menu.hidden, document.activeElement === $("model-chip"), page.layers, $("model-chip").getAttribute("aria-expanded")]).toEqual([true, true, [], "false"]);
    expect(Object.entries(page.overlays.get("model-menu")![1])).toEqual(Object.entries({ login: 25, "open:overlay": 35, "open:launcher": 30, "open:picker": 30, "open:settings": 30, settings: 20 }));
    // behind the settings dialog it never opens
    await put(S.ui, { page: "settings" });
    await click($("model-chip"));
    expect(menu.hidden).toBe(true);
    await put(S.ui, { page: "chat" });
  });

  test("a project's default: its Follow row; an open session following one says so (the server's follows, not the rows)", async () => {
    page.projectDefault = { provider: "p", modelId: "b" };
    await sync();
    await click($("model-chip"));
    expect(opts()[0]!.textContent).toBe(tt("model.follow_project", { model: "Beta" }));
    await act(() => { provided.modelMenuClose!(false); });
    await put(S.session, { sid: "s1" });
    page.answers["/api/sessions/s1/model"] = { model: { provider: "q", modelId: "c" }, modelSet: false, follows: "project" };
    await click($("model-chip"));
    expect([opts()[0]!.textContent, opts()[0]!.getAttribute("aria-selected")]).toEqual([tt("model.follow_project", { model: "Gamma" }), "true"]);
    expect($("model-default").hidden).toBe(true); // (not the session's own)
  });

  test("a pick POSTs the session's model and closes with the focus in the box; Follow; a level keeps the menu and its focus", async () => {
    await put(S.session, { sid: "s1" });
    page.answers["/api/sessions/s1/model"] = (b: any) => (b ? { model: b.follow ? { provider: "p", modelId: "a" } : { provider: b.provider, modelId: b.modelId }, thinkingLevel: b.thinkingLevel ?? "", modelSet: !b.follow, follows: "global" } : { model: { provider: "p", modelId: "a" }, thinkingLevel: "low", modelSet: true, follows: "global" });
    await click($("model-chip"));
    await click(opts().find((o) => o.dataset.key === "p/b")!);
    expect([$("model-menu").hidden, document.activeElement === $("text"), page.posts.at(-1)]).toEqual([true, true, { path: "/api/sessions/s1/model", body: { provider: "p", modelId: "b" } }]);
    expect([$("model-chip-text").textContent, page.synced > 0]).toEqual(["Beta", true]);
    await click($("model-chip"));
    await click(opts()[0]!);
    expect(page.posts.at(-1)!.body).toEqual({ follow: true });
    // a level: the menu stays, the keyboard on the same level after the redraw
    await click($("model-chip"));
    await settle();
    const high = () => [...$("model-list").querySelectorAll<HTMLElement>(".mm-level")].find((b) => b.dataset.level === "high")!;
    await act(() => { high().focus(); });
    await click(high());
    expect([$("model-menu").hidden, page.posts.at(-1)!.body, document.activeElement === high(), high().getAttribute("aria-pressed")]).toEqual([false, { provider: "p", modelId: "a", thinkingLevel: "high" }, true, "true"]);
    // no session open: one is made first (as a first attachment)
    await act(() => { provided.modelMenuClose!(false); });
    await put(S.session, { sid: null });
    page.answers["/api/sessions/new1/model"] = { model: { provider: "q", modelId: "c" }, modelSet: true };
    await click($("model-chip"));
    await click(opts().find((o) => o.dataset.key === "q/c")!);
    expect(page.posts.at(-1)).toEqual({ path: "/api/sessions/new1/model", body: { provider: "q", modelId: "c" } });
    // a refused change says why in the menu
    page.answers["/api/sessions/new1/model"] = Object.assign(new Error("nope"), { code: "bad_model" });
    await click($("model-chip"));
    await click(opts().find((o) => o.dataset.key === "p/b")!);
    expect([$("model-menu").hidden, $("model-msg").hidden, $("model-msg").className]).toEqual([false, false, "mm-note error"]);
  });

  test("(Stage 10.4s, D505) a Fast model with a session open: the speed row under its thinking row (its own chunk), the session's speed read and set, the cost said; none for another model", async () => {
    const { setApi } = await import("../web/core/api.ts");
    setApi(api);
    try {
      const fastRows = [{ ...ROWS[0], fast: true }, ...ROWS.slice(1)];
      page.answers["/api/models"] = modelsAnswer(fastRows);
      await put(S.me, { models: fastRows });
      await put(S.session, { sid: "s1" });
      page.answers["/api/sessions/s1/speed"] = (b: any) => (b ? { ok: true, speed: b.speed } : { speed: "standard" });
      let cur = { provider: "p", modelId: "a" };
      page.answers["/api/sessions/s1/model"] = (b: any) => { if (b) cur = { provider: b.provider, modelId: b.modelId }; return { model: cur, thinkingLevel: "low", modelSet: true, follows: "global" }; };
      await click($("model-chip"));
      let row: HTMLElement | null = null;
      for (let i = 0; i < 50 && !(row = $("model-list").querySelector<HTMLElement>(".mm-speed")); i++) await settle();
      for (let i = 0; i < 50 && row!.querySelector("[aria-pressed=true]") === null; i++) await settle();
      const btn = (s: string) => $("model-list").querySelector<HTMLButtonElement>(`.mm-speed-btn[data-speed="${s}"]`)!;
      expect([row!.previousElementSibling?.className, row!.getAttribute("aria-label"), [...row!.querySelectorAll("button")].map((b) => b.textContent), btn("standard").getAttribute("aria-pressed")])
        .toEqual(["mm-think", tt("fast.speed"), [tt("fast.standard"), "Fast", "Ultra Fast"], "true"]);
      // (Stage 10.4y, D509) the chip says the speed beside the level, in its muted words, as the menu names it
      const chipSpeed = () => $("model-chip").querySelector(".mc-speed")?.textContent ?? null;
      expect(chipSpeed()).toBeNull();
      await click(btn("fast"));
      expect([page.posts.at(-1), btn("fast").getAttribute("aria-pressed"), $("model-menu").hidden, $("model-msg").textContent]).toEqual([{ path: "/api/sessions/s1/speed", body: { speed: "fast" } }, "true", false, tt("fast.hint", { speed: "Fast" })]);
      for (let i = 0; i < 50 && chipSpeed() === null; i++) await settle();
      expect([chipSpeed(), $("model-chip").querySelector(".mc-speed")!.classList.contains("mc-think")]).toEqual(["· Fast", true]);
      await click(btn("ultrafast"));
      expect(chipSpeed()).toBe("· Ultra Fast");
      await click(btn("standard"));
      expect(chipSpeed()).toBeNull();
      await click(btn("fast"));
      // a model without tiers: no row
      await click(opts().find((o) => o.dataset.key === "p/b")!);
      await click($("model-chip"));
      await settle();
      expect([$("model-list").querySelector(".mm-speed"), chipSpeed()]).toEqual([null, null]);
      await act(() => { provided.modelMenuClose!(false); });
      await settle();
    } finally { setApi(null); }
  });

  test("(Stage 11.6c, RV2 #8) a pick under way: a read the menu asked meanwhile (the server's speed before the pick) does not take it back, landing before or after the pick's answer", async () => {
    const { setApi } = await import("../web/core/api.ts");
    setApi(api);
    try {
      const fastRows = [{ ...ROWS[0], fast: true }, ...ROWS.slice(1)];
      page.answers["/api/models"] = modelsAnswer(fastRows);
      await put(S.me, { models: fastRows });
      await put(S.session, { sid: "s3" });
      page.answers["/api/sessions/s3/model"] = { model: { provider: "p", modelId: "a" }, thinkingLevel: "low", modelSet: true, follows: "global" };
      // the server's speed; a read in "hold" answers what it read when asked, once let go; a pick is saved when let go
      const h = { server: "standard", hold: false, post: null as null | (() => void), gets: [] as (() => void)[] };
      page.answers["/api/sessions/s3/speed"] = (b: any) => {
        if (b) return new Promise((r) => { h.post = () => { h.server = b.speed; r({ ok: true, speed: b.speed }); }; });
        if (!h.hold) return { speed: h.server };
        const at = h.server;
        return new Promise((r) => { h.gets.push(() => r({ speed: at })); });
      };
      const btn = (s: string) => $("model-list").querySelector<HTMLButtonElement>(`.mm-speed-btn[data-speed="${s}"]`)!;
      const pressed = () => $("model-list").querySelector(".mm-speed-btn[aria-pressed=true]")?.getAttribute("data-speed") ?? null;
      const pickAndReopen = async (s: string) => {
        h.post = null;
        h.gets.length = 0;
        act(() => { fireEvent.click(btn(s)); });
        for (let i = 0; i < 50 && !h.post; i++) await settle();
        await act(() => { provided.modelMenuClose!(false); });
        await click($("model-chip"));
        for (let i = 0; i < 50 && !h.gets.length; i++) await settle();
      };
      await click($("model-chip"));
      for (let i = 0; i < 50 && pressed() !== "standard"; i++) await settle();
      h.hold = true;
      // the read lands after the pick's answer
      await pickAndReopen("fast");
      await act(async () => { h.post!(); });
      await act(async () => { for (const go of h.gets.splice(0)) go(); });
      await settle();
      expect([pressed(), h.server]).toEqual(["fast", "fast"]);
      // the read lands before the pick's answer
      await pickAndReopen("ultrafast");
      await act(async () => { for (const go of h.gets.splice(0)) go(); });
      await settle();
      await act(async () => { h.post!(); });
      await settle();
      expect([pressed(), h.server]).toEqual(["ultrafast", "ultrafast"]);
      await act(() => { provided.modelMenuClose!(false); });
      await settle();
    } finally { setApi(null); }
  });

  test("pinned (--model): the lock line, no picks, no Make default; Make default saves this session's model and keeps the keyboard in", async () => {
    await put(S.session, { sid: "s1" });
    page.answers["/api/models/default"] = { default: { provider: "p", modelId: "a" } };
    await click($("model-chip"));
    $("model-default").focus();
    await click($("model-default"));
    expect([page.posts.at(-1), page.meAgain, $("model-msg").textContent, $("model-menu").contains(document.activeElement)]).toEqual([
      { path: "/api/models/default", body: { provider: "p", modelId: "a", thinkingLevel: "low" } }, 1, tt("model.default_saved", { model: "p/a" }), true]);
    await act(() => { provided.modelMenuClose!(false); });
    page.posts = [];
    page.answers["/api/sessions/s1/model"] = { model: { provider: "p", modelId: "a" }, thinkingLevel: "low", modelSet: true, pinned: true };
    await click($("model-chip"));
    expect([$("model-lock").hidden, $("model-lock").textContent, $("model-default").hidden]).toEqual([false, tt("model.pinned", { model: "p/a" }), true]);
    expect(opts().every((o) => o.getAttribute("aria-disabled") === "true")).toBe(true);
    await click(opts()[2]!);
    expect(page.posts).toEqual([]);
  });

  test("the search box over 8 models: it takes the focus, filters, Enter picks the first model; Esc empties it first", async () => {
    const many = [...ROWS, ...Array.from({ length: 7 }, (_, i) => ({ provider: "m", id: `m${i}`, name: `Many ${i}` }))];
    page.answers["/api/models"] = modelsAnswer(many);
    await put(S.me, { models: many });
    await put(S.session, { sid: "s1" });
    page.answers["/api/sessions/s1/model"] = { model: { provider: "p", modelId: "a" }, modelSet: true };
    await click($("model-chip"));
    const q = $("model-q") as HTMLInputElement;
    expect([$("model-search").hidden, document.activeElement === q]).toEqual([false, true]);
    await act(() => { fireEvent.change(q, { target: { value: "many 3" } }); });
    expect(opts().map((o) => o.dataset.key)).toEqual(["m/m3"]); // (no Follow row while searching)
    await act(() => { fireEvent.change(q, { target: { value: "zzz" } }); });
    expect($("model-list").textContent).toBe(tt("model.no_match", { query: "zzz" }));
    await key(q, "Escape");
    expect([$("model-menu").hidden, q.value]).toEqual([false, ""]);
    await act(() => { fireEvent.change(q, { target: { value: "gamma" } }); });
    await key(q, "Enter");
    expect([$("model-menu").hidden, page.posts.at(-1)!.body]).toEqual([true, { provider: "q", modelId: "c" }]);
    // "/model <several>" (app.d/commands.js): the search set
    await click($("model-chip"));
    await act(() => { provided.modelMenuQuery!("many"); });
    expect(q.value).toBe("many");
  });

  test("Tab out or a pointer down outside closes it; a null relatedTarget (a rebuild, the window) keeps it; Manage opens Settings > Providers", async () => {
    await click($("model-chip"));
    await act(() => { fireEvent.blur(opts()[1]!, { relatedTarget: null }); });
    expect($("model-menu").hidden).toBe(false);
    await act(() => { fireEvent.blur(opts()[1]!, { relatedTarget: $("model-chip") }); });
    expect($("model-menu").hidden).toBe(false);
    await act(() => { fireEvent.blur(opts()[1]!, { relatedTarget: $("elsewhere") }); });
    expect([$("model-menu").hidden, page.layers]).toEqual([true, []]);
    await click($("model-chip"));
    await act(() => { fireEvent.pointerDown($("model-list")); });
    expect($("model-menu").hidden).toBe(false);
    await act(() => { fireEvent.pointerDown($("elsewhere")); });
    expect($("model-menu").hidden).toBe(true);
    await click($("model-chip"));
    await click($("model-manage"));
    expect([$("model-menu").hidden, page.settings]).toEqual([true, ["providers"]]);
    // the overlay's close and the layer's
    await click($("model-chip"));
    await act(() => { page.overlays.get("model-menu")![0](); });
    expect($("model-menu").hidden).toBe(true);
  });
});

describe("the list and the stars (web/core/models.ts)", () => {
  test("GET /api/models cached 30 s, one request at a time; a forced one asks again; the rest of the answer to app.js", async () => {
    const taken: unknown[] = [];
    let n = 0;
    const m = M.createModels(S.me, S.session, { api: async (p: string) => { n++; return { models: [{ provider: "z", id: p }], favorites: ["z//api/models"], codeMode: "auto" }; }, t: tt,
      meDefault: () => null, mePinned: () => false, projectDefault: () => null, blockState: () => "ok", taken: (r) => taken.push(r.codeMode),
      syncReady: () => {}, ensureSession: async () => "x", askedForProject: () => false, loggedOut: () => false, errText: () => "", refreshMe: async () => {}, closeMenu: () => {} });
    await put(S.me, { models: null, modelsAt: 0 });
    let a: Promise<unknown> = Promise.resolve(), b: Promise<unknown> = Promise.resolve();
    await act(async () => { [a, b] = [m.load(), m.load()]; await a; await m.load(); });
    expect(a === b).toBe(true);
    expect([n, taken, S.me.getState().favorites, S.me.getState().modelsLoading]).toEqual([1, ["auto"], ["z//api/models"], null]);
    await act(async () => { await m.load(true); });
    expect(n).toBe(2);
  });

  test("a star shows at once in every menu and is saved; a failure puts it back and says so; answers out of order merged", async () => {
    await click($("model-chip"));
    let release: ((v: unknown) => void)[] = [];
    page.answers["/api/settings/favorites"] = () => new Promise((r) => release.push(r));
    const star = (k: string) => $("model-list").querySelector<HTMLElement>(`.mm-star[data-key="${k}"]`)!;
    await click(star("q/c"));
    expect([star("q/c").getAttribute("aria-pressed"), S.me.getState().favorites]).toEqual(["true", ["q/c"]]);
    expect($("model-list").querySelector(".mm-group.fav .mm-opt")!.getAttribute("data-key")).toBe("q/c"); // (a Favorites group first)
    await click(star("p/b"));
    // B (seq 2) answers first, built before A landed; A's answer (seq 1) comes last: the newest-sent one wins, the burst's own on top
    await within(() => release[1]!({ favorites: ["x/1", "p/b"] }));
    expect(S.me.getState().favorites).toEqual(["q/c", "p/b"]); // (still on the way: the screen as clicked)
    await within(() => release[0]!({ favorites: ["x/1", "q/c"] }));
    expect(S.me.getState().favorites).toEqual(["x/1", "p/b", "q/c"]);
    expect(page.posts.map((p) => p.body)).toEqual([{ model: "q/c", on: true }, { model: "p/b", on: true }]);
    release = [];
    page.answers["/api/settings/favorites"] = Object.assign(new Error("no"), { code: "bad_favorites" });
    await click(star("p/b"));
    expect([S.me.getState().favorites, star("p/b").getAttribute("aria-pressed"), $("model-msg").hidden]).toEqual([["x/1", "q/c", "p/b"], "true", false]); // (put back: at the end)
  });

  test("the open session's model: an answer after a newer request or another session is dropped", async () => {
    let release: ((v: unknown) => void)[] = [];
    page.answers["/api/sessions/s1/model"] = () => new Promise((r) => release.push(r));
    await put(S.session, { sid: "s1" });
    const first = models.refreshSession(), second = models.refreshSession();
    await act(async () => { release[1]!({ model: { provider: "p", modelId: "b" }, modelSet: true }); await second; });
    await act(async () => { release[0]!({ model: { provider: "q", modelId: "c" }, modelSet: true }); await first; });
    expect(S.me.getState().sessionModel.model).toEqual({ provider: "p", modelId: "b" });
    release = [];
    const third = models.refreshSession();
    await put(S.session, { sid: "s2" });
    await act(async () => { release[0]!({ model: { provider: "q", modelId: "c" } }); await third; });
    expect(S.me.getState().sessionModel.sid).toBe("s1");
    await put(S.session, { sid: null });
    await act(async () => { await models.refreshSession(); });
    expect(S.me.getState().sessionModel).toBe(null);
  });

  test("a model chosen with no session: a project asked for says nothing more, nothing posted; another failure says why", async () => {
    const err = new Error("no project");
    let asked = true;
    const m = M.createModels(S.me, S.session, { api, t: tt, meDefault: () => null, mePinned: () => false, projectDefault: () => null, blockState: () => "ok",
      syncReady: () => {}, ensureSession: async () => { throw err; }, askedForProject: (e) => asked && e === err, loggedOut: () => false, errText: () => "", refreshMe: async () => {}, closeMenu: () => {} });
    await act(async () => { await m.choose({ provider: "p", modelId: "b" }, false); });
    expect([S.me.getState().modelMsg, page.posts]).toEqual([null, []]);
    asked = false;
    await act(async () => { await m.choose({ provider: "p", modelId: "b" }, false); });
    const msg = S.me.getState().modelMsg!;
    expect([msg.fn(), msg.kind, page.posts]).toEqual([tt("model.change_failed", { error: "no project" }), "error", []]);
  });
});

describe("(Stage 11.7f, D585) Tags (web/ui/model-rows.tsx; was ui-sheets' source order)", () => {
  test("Tags: needs sign-in, the context, images, reasoning, code mode, in that order (the settings' radios' class by default)", async () => {
    const { Tags } = await import("../web/ui/model-rows.tsx");
    const { createElement } = await import("react");
    const { fmtContext } = await import("../web/lib/core-models.ts");
    const host = document.createElement("div");
    const r = W.render(createElement(Tags, { m: { needsSignIn: true, contextWindow: 200000, vision: true, reasoning: true, toolMode: "code_mode" } }), { container: host });
    expect([host.firstElementChild!.className, [...host.querySelectorAll(".tag")].map((x) => x.textContent)])
      .toEqual(["pv-tags", [tt("prov.needs_sign_in"), fmtContext(200000), tt("pv.tag.vision"), tt("pv.tag.reasoning"), tt("model.tag.codeMode")]]);
    r.unmount();
  });
});
