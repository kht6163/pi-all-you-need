// The settings dialog as React (Stage 8.7g, D426): web/features/settings — Frame.tsx (the backdrop, the panel, a tab
// per lib SETTINGS_TABS name, a section per tab with its pane — since Stage 8.7h the providers and models tabs too,
// no vanilla pane left) and frame.ts (open with a history entry, select, close, Esc, catching up, the hash) in
// happy-dom with a fake vanilla side. Replaces tests/ui-hook-seams.test.ts's "settingsTab" (selectTab / catchUp over app.js
// stubs), tests/ui-extensions.test.ts's phone tab bar and index.html checks, and the settings source checks of
// tests/ui-providers.test.ts / ui-back.test.ts that read app.js (those now read frame.ts). The e2e (tests/e2e.test.ts,
// about-card, agent-models-tab, ext-switches, lang-load) open it in Chrome. Run: bun test tests/web-settings.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { htmlSource, missingFrom } from "./helpers/source.ts";
import { callCount, callWith, mentions, names } from "./helpers/ast-names.ts";
import { cssValues } from "./helpers/css-rules.ts";
import { webEnv } from "./helpers/web.ts";
import { pageOwn, setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render } = W;
const F = await import("../web/features/settings/frame.ts");
const { SettingsFrame } = await import("../web/features/settings/Frame.tsx");
const { settingsPane, resetPanes } = await import("../web/core/settings.tsx");
const { stores } = await import("../web/core/store.ts");
const { pv } = await import("../web/features/providers/state.ts");
const { setApi } = await import("../web/core/api.ts");
const L = W.lib;

/** The page's vanilla side the dialog asks (app.d/bridge.js legacy), each call recorded in order. */
function vanilla(o: { focusBack?: boolean; layers?: number; idle?: boolean } = {}) {
  const calls: string[] = [];
  const later: (() => void)[] = [];
  setPage({
    closeOverlays: (x: string) => calls.push(`overlays:${x}`), hideEscHint: () => calls.push("escHint"), setDrawer: (on: boolean) => calls.push(`drawer:${on}`),
    syncInert: () => calls.push("inert"), syncRowStates: () => calls.push("rows"), refreshMe: () => calls.push("me"),
    focusBack: (n: Element | null) => { calls.push(`focusBack:${n ? (n as HTMLElement).id : ""}`); return !!o.focusBack; },
    emit: (name: string, ...a: unknown[]) => calls.push(`emit:${name}:${a.join(",")}`),
    backStack: { size: () => o.layers ?? 0, idle: () => o.idle ?? true, whenIdle: (f: () => void) => { if (o.idle === false) later.push(f); else f(); } },
  });
  return { calls, later };
}
/** The page around the dialog: its host, the gear, the composer. */
function page() {
  document.body.innerHTML = `<button id="settings-btn" aria-expanded="false"></button><button id="menu"></button><textarea id="text"></textarea>
    <div id="settings" class="settings" hidden></div>`;
  return render(<SettingsFrame />, { container: document.getElementById("settings")! });
}
const tab = (t: string) => document.getElementById(`st-tab-${t}`) as HTMLButtonElement;
const pane = (t: string) => document.getElementById(`st-${t}`) as HTMLElement;

beforeEach(() => { history.replaceState(null, "", "/"); });
afterEach(() => { setPage(null); document.body.innerHTML = ""; pv.setState({ flow: null, busy: "", modelBusy: false, start: false }); });

describe("Stage 8.7g: the settings dialog (web/features/settings)", () => {
  test("the dialog: its head, a tab per SETTINGS_TABS name (ids, roles, icons, texts, the badge), a section per tab (no vanilla pane left)", () => {
    vanilla();
    page();
    const panel = document.querySelector("#settings > .st-panel")!;
    expect([document.querySelector("#settings > .st-backdrop")!.id, panel.getAttribute("role"), panel.getAttribute("aria-modal"), panel.getAttribute("aria-labelledby")]).toEqual(["st-backdrop", "dialog", "true", "st-title"]);
    expect([document.getElementById("st-title")!.textContent, document.getElementById("st-close")!.getAttribute("aria-label")]).toEqual([W.I18N.t("settings.title"), W.I18N.t("settings.close")]);
    const list = document.getElementById("st-tabs")!;
    expect([list.getAttribute("role"), list.getAttribute("aria-label")]).toEqual(["tablist", W.I18N.t("settings.tabs")]);
    const tabs = [...list.querySelectorAll('[role="tab"]')] as HTMLElement[];
    expect(tabs.map((b) => b.dataset.tab)).toEqual([...L.SETTINGS_TABS]);
    expect(missingFrom(L.SETTINGS_TABS, ["providers", "models", "agent-models", "agent-defs", "projects", "extensions", "lsp", "mcp", "memory", "spend", "ssh", "webhooks", "general"])).toEqual([]);
    expect(L.SETTINGS_TABS[L.SETTINGS_TABS.indexOf("models") + 1]).toBe("agent-models"); // (registerSettingsTab's after: right after models)
    for (const b of tabs) {
      const t = b.dataset.tab!;
      expect([t, b.id, b.className, b.getAttribute("aria-controls"), b.getAttribute("aria-selected"), b.tabIndex, b.querySelector("span")!.textContent])
        .toEqual([t, `st-tab-${t}`, "st-tab", `st-${t}`, t === "providers" ? "true" : "false", t === "providers" ? 0 : -1, W.I18N.t(`settings.${t}`)]);
    }
    const icon = (t: string) => tab(t).querySelector("use")!.getAttribute("href");
    expect(["providers", "models", "agent-models", "agent-defs", "projects", "extensions", "lsp", "mcp", "memory", "spend", "ssh", "webhooks", "general"].map(icon))
      .toEqual(["#i-plug", "#i-box", "#i-users", "#i-sparkle", "#i-folder", "#i-puzzle", "#i-code", "#i-server", "#i-lightbulb", "#i-gauge", "#i-remote", "#i-link", "#i-settings"]);
    // (Stage 3.8k) the Subagents & team tab: the count's badge (hidden from the name) and its words as the description
    expect([tab("agent-models").getAttribute("aria-describedby"), tab("agent-models").querySelector("#sml-badge.st-badge")!.getAttribute("aria-hidden"), (document.getElementById("sml-badge") as HTMLElement).hidden, document.getElementById("sml-badge-sr")!.hidden]).toEqual(["sml-badge-sr", "true", true, true]);
    // a section per tab (providers' with the class its inputs' CSS reads)
    for (const t of L.SETTINGS_TABS) expect([t, pane(t).tagName, pane(t).getAttribute("role"), pane(t).getAttribute("aria-labelledby"), pane(t).closest("#settings > .st-panel > .st-body") !== null]).toEqual([t, "SECTION", "tabpanel", `st-tab-${t}`, true]);
    expect([pane("providers").className, pane("models").className, pane("providers").hidden, pane("models").hidden, pane("general").hidden]).toEqual(["st-pane provider", "st-pane", false, true, true]);
    // index.html: the empty host (no #st-vanilla since Stage 8.7h); the gear outside it
    // (Stage 11.7d, D585: the markup parsed)
    const doc = new DOMParser().parseFromString(htmlSource(), "text/html"), host = doc.getElementById("settings")!;
    expect([host.tagName, host.className, host.hasAttribute("hidden"), host.childNodes.length]).toEqual(["DIV", "settings", true, 0]);
    expect(doc.querySelectorAll('#st-vanilla, .st-vanilla, [id^="st-tab-"], #st-general, #st-extensions').length).toBe(0);
  });

  test("openSettings: a history entry (or the layer entry just left), the layers closed, the dialog shown, the tab focused, loaded, announced, named", () => {
    const { calls } = vanilla();
    page();
    act(() => F.openSettings("models"));
    expect([history.state, location.hash, (document.getElementById("settings") as HTMLElement).hidden, document.getElementById("settings-btn")!.getAttribute("aria-expanded")]).toEqual([{ piaynSettings: 1, piaynLayers: 0 }, "#settings/models", false, "true"]);
    expect(calls).toEqual(["overlays:open:settings", "overlays:settings", "escHint", "drawer:false", "emit:settingsTab:models"]);
    expect([document.activeElement, tab("models").getAttribute("aria-selected"), pane("models").hidden, pane("providers").hidden, stores().ui.getState().page]).toEqual([tab("models"), "true", false, true, "settings"]);
    // open already: a tab switch replaces the hash (no entry); a tab loads on its showing (usePaneShown)
    calls.length = 0;
    act(() => F.openSettings("general"));
    expect([calls, location.hash, history.state, document.activeElement]).toEqual([["emit:settingsTab:general"], "#settings/general", { piaynSettings: 1, piaynLayers: 0 }, tab("general")]);
    // an unknown tab: the first
    act(() => F.showSettings("nope"));
    expect(stores().ui.getState().settingsTab).toBe("providers");
  });

  test("a layer entry just left is taken over; our own go(-n) under way: the open waits for it", () => {
    const a = vanilla({ layers: 1 });
    page();
    history.replaceState({ piaynLayers: 2 }, "", "#5");
    act(() => F.openSettings("general"));
    expect(history.state).toEqual({ piaynSettings: 1, piaynLayers: 1 });
    act(() => F.hideSettings());
    const b = vanilla({ idle: false });
    act(() => F.openSettings("general"));
    expect([stores().ui.getState().page, b.calls]).toEqual(["chat", []]);
    act(() => { (pageOwn()!.backStack as any).idle = () => true; b.later.shift()!(); });
    expect(stores().ui.getState().page).toBe("settings");
    // (Stage 8.9c: was ui-back's source check of syncHash) a route write waits for our go(-n) too, and keeps the entry's state
    const c = vanilla({ idle: false });
    history.replaceState({ piaynSettings: 1, piaynLayers: 1 }, "", "#5");
    F.syncHash();
    expect([location.hash, c.later.length]).toEqual(["#5", 1]);
    c.later.shift()!();
    expect([location.hash, history.state]).toEqual(["#settings/general", { piaynSettings: 1, piaynLayers: 1 }]);
    void a;
  });

  test("the tablist: arrows of either orientation, Home and End move and select; the orientation follows the phone layout", () => {
    vanilla();
    page();
    act(() => F.openSettings("providers"));
    const key = (k: string) => act(() => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    key("ArrowDown");
    expect([document.activeElement, stores().ui.getState().settingsTab, location.hash]).toEqual([tab("models"), "models", "#settings/models"]);
    key("ArrowRight");
    expect(stores().ui.getState().settingsTab).toBe(L.SETTINGS_TABS[2]);
    key("End");
    expect([document.activeElement, stores().ui.getState().settingsTab]).toEqual([tab("general"), "general"]);
    key("ArrowDown"); // (wraps)
    expect(stores().ui.getState().settingsTab).toBe("providers");
    key("Home");
    key("ArrowLeft");
    expect(stores().ui.getState().settingsTab).toBe("general");
    // a click selects; (Stage 10.2b, D483) the focus on another tab follows it (never left on a tab not chosen: a script's
    // or an assistive click moves no focus — the ring stayed on Providers with General open), the focus elsewhere stays
    act(() => tab("models").click());
    expect([stores().ui.getState().settingsTab, pane("models").hidden, document.activeElement]).toEqual(["models", false, tab("models")]);
    document.getElementById("text")!.focus();
    act(() => tab("general").click());
    expect([stores().ui.getState().settingsTab, document.activeElement!.id]).toEqual(["general", "text"]);
    expect(["vertical", "horizontal"]).toContain(document.getElementById("st-tabs")!.getAttribute("aria-orientation"));
  });

  test("closing: the focus back where it was opened from (else the composer, the menu button on a phone); a running sign-in cancelled, the rows' marks seen; Back through our entry", () => {
    const { calls } = vanilla({ focusBack: false });
    page();
    document.getElementById("settings-btn")!.focus();
    act(() => F.openSettings("general"));
    calls.length = 0;
    const cancels: string[] = [];
    setApi(async (u) => { cancels.push(u); return { ok: true }; });
    pv.setState({ start: true, flow: { provider: "p", name: "P", type: "oauth", id: "f1", seq: 0, events: [], pending: "", state: "running", answered: new Map(), answerErr: null, busy: false } });
    try { act(() => F.hideSettings()); } finally { setApi(null); }
    expect([calls, (document.getElementById("settings") as HTMLElement).hidden, document.getElementById("settings-btn")!.getAttribute("aria-expanded"), stores().ui.getState().page]).toEqual([["inert", "rows", "focusBack:settings-btn"], true, "false", "chat"]);
    expect([pv.getState().flow, pv.getState().start, cancels]).toEqual([null, false, ["/api/providers/login/f1/cancel"]]); // (frees its callback port)
    expect(["text", "menu"]).toContain(document.activeElement!.id);
    // closeSettings: our own entry goes back (hashchange then hides it); another entry: closed in place, the hash rewritten
    act(() => F.openSettings("general"));
    let backs = 0;
    const back = history.back;
    history.back = () => { backs++; };
    try { act(() => F.closeSettings()); } finally { history.back = back; }
    expect([backs, stores().ui.getState().page]).toEqual([1, "settings"]);
    history.replaceState(null, "", "#settings/general");
    stores().session.setState({ sid: "7" });
    act(() => F.closeSettings());
    expect([stores().ui.getState().page, location.hash]).toEqual(["chat", "#7"]);
    // leaveSettings: closed, the hash names the open session
    act(() => F.showSettings("general"));
    act(() => F.leaveSettings());
    expect([stores().ui.getState().page, location.hash]).toEqual(["chat", "#7"]);
    // the close button and the backdrop
    act(() => F.showSettings("general"));
    act(() => document.getElementById("st-close")!.click());
    expect(stores().ui.getState().page).toBe("chat");
    act(() => F.showSettings("general"));
    act(() => document.getElementById("st-backdrop")!.click());
    expect(stores().ui.getState().page).toBe("chat");
  });

  test("Esc: closes settings; a filled search box keeps it; a running sign-in closes first; never during a composition or after a handled Esc", () => {
    vanilla();
    page();
    const esc = (o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, ...o }); act(() => F.onEscape(e)); return e.defaultPrevented; };
    expect(esc()).toBe(false); // (settings shut: nothing)
    act(() => F.showSettings("providers"));
    const q = document.createElement("input");
    q.type = "search";
    pane("providers").append(q);
    q.value = "x";
    q.focus();
    expect([esc(), stores().ui.getState().page]).toEqual([false, "settings"]);
    q.value = "";
    expect([esc({ isComposing: true }), stores().ui.getState().page]).toEqual([false, "settings"]);
    // a running sign-in (web/features/providers): it closes first, settings stays
    setApi(async () => ({ ok: true }));
    pv.setState({ flow: { provider: "p", name: "P", type: "oauth", id: "f1", seq: 0, events: [], pending: "", state: "running", answered: new Map(), answerErr: null, busy: false } });
    try { expect([esc(), stores().ui.getState().page, pv.getState().flow]).toEqual([true, "settings", null]); } finally { setApi(null); }
    expect([esc(), stores().ui.getState().page]).toEqual([true, "chat"]);
  });

  test("catchUp (back to this tab): /api/me with settings shut; the open tab loads again and is announced; never under a save or sign-in", () => {
    const chat = vanilla();
    page();
    act(() => F.catchUp());
    expect(chat.calls).toEqual(["me"]);
    act(() => F.showSettings("models"));
    chat.calls.length = 0;
    const shown = stores().ui.getState().tabShown;
    act(() => F.catchUp());
    expect([chat.calls, stores().ui.getState().tabShown]).toEqual([["me", "emit:settingsTab:models"], shown + 1]); // (the pane loads on its showing)
    act(() => F.selectTab("lsp", false));
    chat.calls.length = 0;
    act(() => F.catchUp());
    expect(chat.calls).toEqual(["me", "emit:settingsTab:lsp"]); // (a React tab loads on its showing: usePaneShown)
    // a CLIProxyAPI save or a sign-in under way (web/features/providers): no catching up
    for (const st of [{ busy: "save" as const }, { modelBusy: true }]) {
      const busy = vanilla();
      pv.setState(st);
      act(() => F.catchUp());
      expect(busy.calls).toEqual([]);
      pv.setState({ busy: "", modelBusy: false });
    }
  });

  test("panes: a lazy one drawn the first time its tab shows (kept after); a whenDrawn one's section hidden until it drew", async () => {
    vanilla();
    let loads = 0, wLoads = 0;
    let give: (m: { default: () => React.ReactNode }) => void = () => {};
    resetPanes();
    try {
      settingsPane("lsp", () => { loads++; return Promise.resolve({ default: () => <p id="lazy-pane">lazy</p> }); });
      settingsPane("general", () => { wLoads++; return new Promise((r) => { give = r; }); }, { whenDrawn: true });
      page();
      expect([document.getElementById("lazy-pane"), loads, wLoads]).toEqual([null, 0, 0]);
      // (Stage 9.1f, D442) the whenDrawn tab shown before its chunk came: its section stays hidden, then shows with the pane
      act(() => F.showSettings("general"));
      await act(async () => {});
      expect([pane("general").hidden, pane("general").childElementCount, wLoads]).toEqual([true, 0, 1]);
      await act(async () => { give({ default: () => <p id="waited-pane">waited</p> }); });
      await act(async () => {});
      expect([pane("general").hidden, document.getElementById("waited-pane")?.textContent, wLoads]).toEqual([false, "waited", 1]);
      act(() => F.hideSettings());
      // the tab chosen while settings is shut: still nothing
      act(() => stores().ui.setState({ settingsTab: "lsp" }));
      await act(async () => {});
      expect(document.getElementById("lazy-pane")).toBeNull();
      act(() => F.showSettings("lsp"));
      await act(async () => {});
      expect([document.getElementById("lazy-pane")!.textContent, loads]).toEqual(["lazy", 1]);
      act(() => F.selectTab("general", false));
      expect([document.getElementById("lazy-pane") !== null, pane("lsp").hidden, pane("general").hidden]).toEqual([true, true, false]);
    } finally { resetPanes(); }
  });

  test("(Stage 9.1f, D442) Settings > General: not drawn before its tab shows (a lazy chunk); its section shows once the pane drew, the language picker in it", async () => {
    vanilla();
    resetPanes();
    try {
      await import("../web/features/general/index.ts");
      page();
      await act(async () => {});
      expect([document.getElementById("lang-select"), pane("general").hidden]).toEqual([null, true]);
      act(() => F.showSettings("general"));
      // whenever the section shows, the picker is in it (the e2e reads it as soon as #st-general shows)
      expect(pane("general").hidden || document.getElementById("lang-select") !== null).toBe(true);
      // (9.3j) the chunk's end: the boot's idle preload (web/core/after-boot.ts; whenDrawn registers the pane's chunk there)
      await act(async () => { await (await import("../web/core/after-boot.ts")).startAfterBoot(); });
      expect(pane("general").contains(document.getElementById("lang-select"))).toBe(true);
    } finally { resetPanes(); }
  });

  test("the feature: the dialog in #settings, the names app.js calls, catching up and Esc on the window, the shared listbox's overlay", async () => {
    const regs: [string, Record<string, number>][] = [];
    vanilla();
    pageOwn()!.overlay = (n: string, o: { closeOn: Record<string, number> }) => regs.push([n, o.closeOn]);
    document.body.innerHTML = '<div id="settings" class="settings" hidden></div>';
    // (Stage 8.9f, D438) the dialog is place "settings"'s part, the page's calls its ports
    await act(async () => { await import("../web/features/settings/index.ts"); });
    const { port } = await import("../web/core/ports.ts");
    const { partsOf } = await import("../web/core/places.tsx");
    expect(["openSettings", "showSettings", "selectTab", "hideSettings", "closeSettings", "leaveSettings", "syncHash", "catchUp"].map((n) => port(n))).toEqual([F.openSettings, F.showSettings, F.selectTab, F.hideSettings, F.closeSettings, F.leaveSettings, F.syncHash, F.catchUp]);
    await W.partsIn("settings", document.getElementById("settings")!);
    expect([partsOf("settings").length, regs, document.querySelector("#settings > .st-panel #st-tabs") !== null]).toEqual([1, [["mcp-listbox", { login: 77, hashchange: 37, "open:overlay": 27, settings: 47, "open:settings": 57 }]], true]);
    // app.js keeps one-line adapters for its callers (web/core/page/me.ts's since Stage 8.8i, taken by their names)
    // (Stage 11.7d, D585: parsed — me.ts declares each and calls its port, app.ts names it; the old names gone)
    const ME = ["web/core/page/me.ts"], me = names(ME), app = names(["web/core/page/app.ts"]);
    for (const n of ["showSettings", "hideSettings", "syncHash", "openSettings", "closeSettings", "leaveSettings"]) expect([n, me.fns.has(n), callWith(ME, "callPort", n) > 0, app.ids.has(n)]).toEqual([n, true, true, true]);
    expect([...app.chains].filter((c) => c === "App.settingsPane")).toEqual([]);
    expect(["catchUp", "syncSettingsGeneral"].filter((f) => app.fns.has(f))).toEqual([]);
    for (const gone of ["settingsPanes", "settingsOpener", "stTabs", "settingsLoad", "settingsHidden", "settingsBusy", "settingsEscape"]) expect([gone, mentions(["web/core/page/app.ts"], gone)]).toEqual([gone, false]); // (Stage 8.7h)
  });

  test("the phone's tab bar (Stage 3.7k): scrolls on its own below 600px; the chosen tab kept in view (CSS kept)", () => {
    // (Stage 8.9c: the parsed stylesheet's phone block, not its text)
    const phone = "(max-width: 599px)";
    expect([cssValues(phone, ".st-tabs", "overflow-x"), cssValues(phone, ".st-tab", "flex"), cssValues(phone, ".st-tab:not([aria-selected=true])", "min-width")]).toEqual([["auto"], ["0 0 auto"], ["40px"]]);
    expect(cssValues("(max-width: 599px) and (hover: none), (max-width: 599px) and (pointer: coarse)", ".st-tab:not([aria-selected=true])", "min-width")).toEqual(["44px"]); // (a touch phone's)
    // (Stage 11.7d, D585) the chosen tab kept in view (a click, a resize: the ResizeObserver) runs in tests/e2e.d/mcp.ts
    // (390/360/320 px, then 330 after a scroll away); the same tab again and a bar that fits: the next test.
    // (Stage 10.6n) the bar's own scroll, not scrollIntoView (macOS's Chrome left the bar where it was): parsed
    const FRAME = ["web/features/settings/Frame.tsx"];
    expect([names(FRAME).chains.has("box.scrollLeft"), callCount(FRAME, /(^|\.)scrollIntoView$/)]).toEqual([true, 0]);
  });

  test("(Stage 11.7g, D585) the tab bar's scroll: a tab chosen is brought into view; the same tab announced again leaves a bar a person scrolled; a bar that fits is not scrolled", () => {
    vanilla();
    page();
    // the bar's layout set by the test (happy-dom lays nothing out): 300 px wide, tabs 80 px each from its left edge
    const bar = document.getElementById("st-tabs")!;
    const box = { width: 300, content: 80 * L.SETTINGS_TABS.length };
    const rect = (left: number, width: number) => ({ left, right: left + width, top: 0, bottom: 40, width, height: 40, x: left, y: 0, toJSON() {} }) as DOMRect;
    Object.defineProperties(bar, {
      clientWidth: { get: () => box.width }, scrollWidth: { get: () => box.content }, clientLeft: { get: () => 0 },
      getBoundingClientRect: { value: () => rect(0, box.width) },
    });
    [...bar.querySelectorAll<HTMLElement>('[role="tab"]')].forEach((b, i) => { b.getBoundingClientRect = () => rect(80 * i - bar.scrollLeft, 80); });
    const at = (t: string) => 80 * L.SETTINGS_TABS.indexOf(t);
    act(() => F.openSettings("mcp"));
    // past the end: scrolled by as much as it was past it (its right edge at the bar's)
    expect(bar.scrollLeft).toBe(at("mcp") + 80 - 300);
    // a person scrolls the bar back; the same tab announced again (catchUp's selectTab): the bar stays
    bar.scrollLeft = 0;
    act(() => F.catchUp());
    act(() => F.selectTab("mcp", false));
    expect(bar.scrollLeft).toBe(0);
    // another tab: brought into view again (before the start: scrolled back to it)
    act(() => F.selectTab("general", false));
    expect(bar.scrollLeft).toBe(at("general") + 80 - 300);
    act(() => F.selectTab("models", false));
    expect(bar.scrollLeft).toBe(at("models"));
    // a bar that fits (a desktop's column): never scrolled
    box.content = 300;
    bar.scrollLeft = 0;
    act(() => F.selectTab("general", false));
    expect(bar.scrollLeft).toBe(0);
  });
});
