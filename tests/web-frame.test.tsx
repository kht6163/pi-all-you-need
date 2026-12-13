// The app's frame (Stage 8.7i): web/core/prefs.ts (this browser's display choices), web/features/frame — drawer.ts (the
// drawer, inert, the resize helpers), confirm.ts + Confirm.tsx (#confirm) and login.ts + Login.tsx (#login) — in
// happy-dom with a fake vanilla side. Replaces the app.js source checks of tests/ui-back.test.ts (the drawer's and the
// confirmation's layers), ui-overlays.test.ts (showLogin, confirmDanger), ui-projects.test.ts (the confirmation),
// ui-i18n-load.test.ts (the login card's picker), hooks.test.ts (their relocalize handlers), unit-sessions.test.ts and
// ui-providers.test.ts (now read drawer.ts / login.ts), export.test.ts and ui-launcher.test.ts (now read prefs.ts). The
// e2e (header, touch-targets, phone-keyboard, queue-phone, lang-load, tests/e2e.test.ts's drawer, Back, language and
// login steps) run them in Chrome. Run: bun test tests/web-frame.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { pageOwn, setPage } from "../web/core/page-ref.ts";
import { pageDoc } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const P = await import("../web/core/prefs.ts");
const D = await import("../web/features/frame/drawer.ts");
const C = await import("../web/features/frame/confirm.ts");
const { Confirm, confirmKeys } = await import("../web/features/frame/Confirm.tsx");
const G = await import("../web/features/frame/login.ts");
const { LoginCard } = await import("../web/features/frame/Login.tsx");
const { stores } = await import("../web/core/store.ts");
const g = globalThis as any;

const { standInPorts } = await import("./helpers/ports.ts");
const foldsPort: Record<string, (() => unknown) | undefined> = standInPorts({}, ["foldsChanged"]);
/** The page's side (a stand-in page: web/core/page-ref.ts setPage), each call recorded in order; `media`: what matchMedia answers. */
function vanilla(o: { mobile?: boolean; coarse?: boolean } = {}) {
  const calls: string[] = [];
  const layers = new Map<string, () => void>();
  g.matchMedia = (q: string) => ({ matches: q.includes("max-width") ? !!o.mobile : q.includes("coarse") ? !!o.coarse : q.includes("dark") ? true : false, addEventListener() {}, removeEventListener() {} });
  setPage({
    closeOverlays: (x: string) => calls.push(`overlays:${x}`),
    backStack: { open: (k: string, f: () => void) => { calls.push(`open:${k}`); layers.set(k, f); }, close: (k: string) => { calls.push(`close:${k}`); layers.delete(k); return Promise.resolve(); }, has: (k: string) => layers.has(k) },
    focusBack: (n: HTMLElement | null) => { calls.push(`focusBack:${n ? n.id || n.className : ""}`); n?.focus(); return !!n; },
    closeStream: () => calls.push("stream"), syncList: () => calls.push(document.getElementById("app")?.hidden === false ? "feed:app-shown" : "feed"), // (showLogin: after hiding the app, else it would reopen)
    refreshSessions: async (pre: unknown) => { calls.push(`refresh:${pre ?? ""}`); }, openSession: (id: string) => calls.push(`openSession:${id}`),
    keepAsked: (id?: string | null) => calls.push(`keepAsked:${id ?? ""}`), refreshMe: async () => { calls.push("me"); },
  });
  return { calls, back: (k: string) => layers.get(k)?.() };
}
function page() {
  document.body.innerHTML = `<div id="login" class="login" hidden></div>
    <div id="app" class="app"><aside id="sidebar" class="sidebar"><nav id="sessions"><div class="s-row" data-id="7"><button class="s-more">⋯</button></div></nav><button id="side-close"></button><button id="logout"></button></aside><div id="scrim"></div>
    <main class="main"><button id="menu" aria-expanded="false"></button></main></div><div id="changes" hidden></div><div id="confirm" class="confirm" hidden></div>`;
}
const $ = (id: string) => document.getElementById(id) as HTMLElement;

beforeEach(() => { page(); localStorage.clear(); stores().ui.setState({ page: "chat", drawer: false }); });
afterEach(() => { setPage(null); document.body.innerHTML = ""; });

describe("Stage 8.7i: this browser's display choices (web/core/prefs.ts)", () => {
  test("set: the ui store, <html>, localStorage and the theme color; the saved ones read back at a load (prefsInit)", () => {
    vanilla();
    document.head.innerHTML = '<meta name="theme-color" content="#0a0a0a">';
    const meta = () => document.querySelector('meta[name="theme-color"]')!.getAttribute("content");
    const html = document.documentElement;
    P.setTheme("light");
    expect([stores().ui.getState().themePref, html.dataset.theme, localStorage.getItem("piayn-theme"), meta()]).toEqual(["light", "light", "light", "#ffffff"]);
    P.setTheme("system");
    expect([html.dataset.theme, localStorage.getItem("piayn-theme")]).toEqual([undefined, "system"]);
    P.setShowThinking(false);
    expect([stores().ui.getState().showThinking, html.classList.contains("hide-thinking"), localStorage.getItem("piayn.showThinking")]).toEqual([false, true, "0"]);
    P.setAppearance("font", "l");
    P.setAppearance("font", "nope"); // (not a choice: the default)
    expect([stores().ui.getState().appearance.font, html.dataset.font, localStorage.getItem("piayn.font")]).toEqual(["m", undefined, "m"]);
    // (Stage 12.0c, D609) wide is the default (no attribute); a width chosen by hand is marked (piayn.width.picked)
    P.setAppearance("width", "normal");
    expect([html.dataset.width, localStorage.getItem("piayn.width"), localStorage.getItem("piayn.width.picked")]).toEqual(["normal", "normal", "1"]);
    P.setAppearance("width", "wide");
    P.setAppearance("bogus", "x"); // (not a kind: nothing)
    expect([html.dataset.width, localStorage.getItem("piayn.width"), localStorage.getItem("piayn.bogus")]).toEqual([undefined, "wide", null]);
    // keep activity folded: the React rows told, a vanilla fold card refolded (not one the reader folded by hand)
    let told = 0;
    foldsPort.foldsChanged = () => told++; // (the transcript's port: tests/helpers/ports.ts, Stage 8.9i)
    $("app").insertAdjacentHTML("beforeend", '<section id="log"><details class="tool" open></details><details class="tool" data-user="1" open></details></section>');
    const [auto, own] = [...document.querySelectorAll("#log details")] as (HTMLDetailsElement & { __item?: unknown })[];
    auto!.__item = { status: "done" };
    P.setFoldActivity(true);
    expect([told, auto!.open, own!.open, localStorage.getItem("piayn.foldActivity"), stores().ui.getState().foldActivity]).toEqual([1, false, true, "1", true]);
    // a load: the saved choices into the store (once)
    localStorage.setItem("piayn-theme", "light"); localStorage.setItem("piayn.showThinking", "1"); localStorage.setItem("piayn.foldActivity", "0"); localStorage.setItem("piayn.density", "compact");
    // (D609) a "normal" saved while it was the default (no mark): the new default
    localStorage.setItem("piayn.width", "normal"); localStorage.removeItem("piayn.width.picked");
    P.prefsInit();
    expect([stores().ui.getState().themePref, stores().ui.getState().showThinking, stores().ui.getState().foldActivity, stores().ui.getState().appearance]).toEqual(["light", true, false, { font: "m", width: "wide", density: "compact", transparency: "auto", contrast: "auto" }]);
    expect([html.classList.contains("hide-thinking"), meta()]).toEqual([false, "#ffffff"]);
    html.removeAttribute("data-width"); html.removeAttribute("data-theme");
  });
});

describe("Stage 8.7i: the drawer and what is inert (web/features/frame/drawer.ts)", () => {
  test("a phone: the menu button opens it (a Back layer, the store, aria-expanded, the sidebar reachable); the scrim, Esc and Back close it", () => {
    const v = vanilla({ mobile: true });
    D.installDrawer();
    expect([v.calls, document.body.classList.contains("drawer-open"), ($("sidebar") as any).inert]).toEqual([["close:drawer"], false, true]);
    v.calls.length = 0;
    $("menu").click();
    expect([v.calls, stores().ui.getState().drawer, document.body.classList.contains("drawer-open"), $("menu").getAttribute("aria-expanded"), ($("sidebar") as any).inert]).toEqual([["open:drawer"], true, true, "true", false]);
    $("scrim").click();
    expect([stores().ui.getState().drawer, ($("sidebar") as any).inert, $("menu").getAttribute("aria-expanded")]).toEqual([false, true, "false"]);
    $("menu").click();
    $("sidebar").classList.add("side-search");
    const esc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    dispatchEvent(esc);
    expect([esc.defaultPrevented, document.activeElement === $("menu"), stores().ui.getState().drawer, $("sidebar").classList.contains("side-search")]).toEqual([true, true, false, false]);
    $("menu").click();
    v.back("drawer");
    expect(document.body.classList.contains("drawer-open")).toBe(false);
    // the side's close button: closed, the focus on the menu button
    $("menu").click();
    $("side-close").click();
    expect([document.body.classList.contains("drawer-open"), document.activeElement === $("menu")]).toEqual([false, true]);
    // Esc with the drawer closed: not consumed (the Esc-Esc stop may count it)
    const esc2 = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    dispatchEvent(esc2);
    expect(esc2.defaultPrevented).toBe(false);
  });

  test("a desktop: the sidebar collapses and comes back, never inert; settings makes the sidebar and the chat inert", () => {
    vanilla({ mobile: false });
    D.installDrawer();
    expect(($("sidebar") as any).inert).toBe(false);
    $("side-close").click();
    expect($("app").classList.contains("side-collapsed")).toBe(true);
    D.openSidebar();
    expect([$("app").classList.contains("side-collapsed"), document.body.classList.contains("drawer-open")]).toEqual([false, false]);
    stores().ui.setState({ page: "settings" });
    D.syncInert();
    expect([($("sidebar") as any).inert, (document.querySelector(".main") as any).inert]).toEqual([true, true]);
    stores().ui.setState({ page: "chat" });
    D.syncInert();
    expect([($("sidebar") as any).inert, (document.querySelector(".main") as any).inert]).toEqual([false, false]);
    // (Stage 10.4y, D509) everything else of #app behind settings too (the third column #lp, the right panel #aside);
    // settings itself stays
    $("app").insertAdjacentHTML("beforeend", '<aside id="lp"></aside><div id="aside"></div><div id="settings"></div>');
    stores().ui.setState({ page: "settings" });
    D.syncInert();
    expect(["lp", "aside", "settings"].map((id) => !!($(id) as any).inert)).toEqual([true, true, false]);
    stores().ui.setState({ page: "chat" });
    D.syncInert();
    expect(["lp", "aside", "settings"].map((id) => !!($(id) as any).inert)).toEqual([false, false, false]);
    for (const id of ["lp", "aside", "settings"]) $(id).remove();
  });

  test("onViewportResize: only a size that changed; on a touch screen a height alone is the keyboard; followOpener", () => {
    vanilla({ coarse: true });
    D.installDrawer();
    const seen: string[] = [];
    D.onViewportResize(() => seen.push("fn"), () => seen.push("kb"));
    const size = (w: number, h: number) => { (window as any).innerWidth = w; (window as any).innerHeight = h; dispatchEvent(new Event("resize")); };
    size(innerWidth, innerHeight); // (the same size again: Chrome's late re-send)
    size(innerWidth, innerHeight - 200);
    size(innerWidth - 10, innerHeight);
    expect(seen).toEqual(["kb", "fn"]);
    const out: string[] = [];
    D.followOpener(null, () => out.push("place"), () => out.push("close"));
    const b = $("menu");
    b.getClientRects = () => [{}] as any;
    b.getBoundingClientRect = () => ({ top: 10, bottom: 30, left: 10, right: 30 }) as DOMRect;
    D.followOpener(b, () => out.push("place"), () => out.push("close"));
    b.getBoundingClientRect = () => ({ top: -50, bottom: -20, left: 10, right: 30 }) as DOMRect;
    D.followOpener(b, () => out.push("place"), () => out.push("close"));
    expect(out).toEqual(["close", "place", "close"]);
  });
});

describe("Stage 8.7i: the confirmation (web/features/frame, #confirm)", () => {
  const text = (o: Partial<Record<"title" | "ok" | "cancel", string>> & { lines?: [string, string][]; plain?: boolean } = {}) => ({
    title: () => o.title ?? "Delete?", body: () => o.lines ?? [["", "It goes."], ["cf-warn", "For good."]], ok: () => o.ok ?? "Delete", cancel: () => o.cancel ?? "Cancel", plain: o.plain,
  });
  const mount = () => render(<Confirm />, { container: $("confirm") });

  test("opens over the app (its texts, Cancel focused, a Back layer, #app inert); the red button says yes; the focus back on its opener", async () => {
    const v = vanilla();
    mount();
    $("confirm").addEventListener("keydown", confirmKeys);
    $("menu").focus();
    let p!: Promise<boolean>;
    act(() => { p = C.confirmDanger(text()); });
    expect([$("confirm").hidden, $("cf-title").textContent, [...$("cf-body").children].map((n) => [n.className, n.textContent]), $("cf-ok").textContent, $("cf-ok").className, $("cf-cancel").textContent, document.activeElement === $("cf-cancel"), ($("app") as any).inert])
      .toEqual([false, "Delete?", [["", "It goes."], ["cf-warn", "For good."]], "Delete", "btn btn-outline danger", "Cancel", true, true]);
    const panel = document.querySelector("#confirm > .cf-panel")!;
    expect([document.querySelector("#confirm > .cf-backdrop")!.id, panel.getAttribute("role"), panel.getAttribute("aria-modal"), panel.getAttribute("aria-labelledby"), panel.getAttribute("aria-describedby")]).toEqual(["cf-backdrop", "alertdialog", "true", "cf-title", "cf-body"]);
    expect(v.calls).toEqual(["overlays:open:overlay", "open:confirm"]);
    // Tab and Shift+Tab: the other button
    $("cf-cancel").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(document.activeElement === $("cf-ok")).toBe(true);
    act(() => { $("cf-ok").click(); });
    expect([await p, $("confirm").hidden, ($("app") as any).inert, v.calls.slice(2)]).toEqual([true, true, false, ["close:confirm", "focusBack:menu"]]);
    expect(document.activeElement === $("menu")).toBe(true);
  });

  test("(Stage 11.2c, D567) a choice: its checkbox under the lines (none without one), the dialog writes `on`, its line drawn again; Tab goes round the three", async () => {
    vanilla();
    mount();
    $("confirm").addEventListener("keydown", confirmKeys);
    act(() => { void C.confirmDanger(text()); });
    expect(document.getElementById("cf-check")).toBeNull();
    act(() => { C.closeConfirm(false); });
    const check: any = { label: () => "Delete 2 too", on: true, note: () => (check.on ? ["cf-warn", "1 at work"] : ["cf-note", "They stay"]) };
    let p!: Promise<boolean>;
    act(() => { p = C.confirmDanger({ ...text(), check }); });
    const box = () => $("cf-check") as HTMLInputElement;
    const note = () => { const n = document.getElementById("cf-check-note"); return n ? [n.className, n.textContent] : null; };
    expect([box().checked, box().closest("label")!.textContent, note(), document.activeElement === $("cf-cancel")]).toEqual([true, "Delete 2 too", ["cf-warn", "1 at work"], true]);
    act(() => { box().click(); });
    expect([check.on, box().checked, note()]).toEqual([false, false, ["cf-note", "They stay"]]);
    const tab = (shift = false) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true }));
    const at = () => (document.activeElement as HTMLElement).id;
    tab(); const a = at(); tab(); const b = at(); tab(true); const c = at(); tab(true); const d = at();
    expect([a, b, c, d]).toEqual(["cf-ok", "cf-check", "cf-ok", "cf-cancel"]);
    act(() => { $("cf-ok").click(); });
    expect([await p, check.on]).toEqual([true, false]);
  });

  test("a danger confirm has no filled button (Stage 9.8e, D462): Close on the left a glyph button, the danger one red words on an outlined button; plain alone is filled", () => {
    vanilla();
    mount();
    act(() => { void C.confirmDanger(text()); });
    const buttons = () => [...document.querySelectorAll("#confirm .cf-actions > button")].map((b) => [b.id, b.className]);
    expect(buttons()).toEqual([["cf-cancel", "btn"], ["cf-ok", "btn btn-outline danger"]]);
    expect(document.querySelectorAll("#confirm .btn-primary").length).toBe(0);
    act(() => { C.closeConfirm(false); });
    act(() => { void C.confirmDanger(text({ plain: true })); });
    expect(buttons()).toEqual([["cf-cancel", "btn"], ["cf-ok", "btn btn-primary"]]);
    act(() => { C.closeConfirm(false); });
  });

  test("Esc (not while composing), the backdrop, Cancel and Back say no; a second one answers the first no; plain is the primary button; over Changes the app stays inert", async () => {
    const v = vanilla();
    mount();
    $("confirm").addEventListener("keydown", confirmKeys);
    const answers: boolean[] = [];
    const ask = (o = text()) => { act(() => { void C.confirmDanger(o).then((a) => answers.push(a)); }); };
    ask();
    $("cf-cancel").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }));
    expect($("confirm").hidden).toBe(false);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { $("cf-cancel").dispatchEvent(esc); });
    ask();
    act(() => { $("cf-backdrop").click(); });
    ask();
    act(() => { $("cf-cancel").click(); });
    ask();
    act(() => { v.back("confirm"); });
    ask(text({ plain: true, ok: "OK" }));
    expect([$("cf-ok").className, $("cf-ok").textContent]).toEqual(["btn btn-primary", "OK"]);
    // (Stage 9.9b) another modal open under it (#changes is no modal now: the stand-in takes the modals' class)
    $("changes").className = "confirm";
    $("changes").hidden = false;
    ask(); // (answers the plain one no)
    act(() => { C.closeConfirm(true); });
    await Promise.resolve();
    expect([answers, esc.defaultPrevented, ($("app") as any).inert, $("confirm").hidden]).toEqual([[false, false, false, false, false, true], true, true, true]);
    // closed: closing again does nothing
    C.closeConfirm(false);
    expect(answers.length).toBe(6);
  });

  test("a row's ⋯ drawn again while it is open: the focus goes to the new one; a later body line (renderConfirm); a language switch draws it again", async () => {
    const v = vanilla();
    mount();
    const more = document.querySelector<HTMLElement>("#sessions .s-more")!;
    more.focus();
    let late = "";
    act(() => { void C.confirmDanger({ ...text(), body: () => [["", late || "…"]], title: () => W.I18N.t("delete.title") }); });
    late = "3 files";
    act(() => { C.renderConfirm(); });
    expect($("cf-body").textContent).toBe("3 files");
    const before = W.I18N.locale();
    await act(async () => { W.I18N.setLocale(before === "en" ? "ko" : "en"); await W.I18N.ready(); });
    expect($("cf-title").textContent).toBe(W.I18N.t("delete.title"));
    await act(async () => { W.I18N.setLocale(before); await W.I18N.ready(); });
    $("sessions").innerHTML = '<div class="s-row" data-id="7"><button class="s-more" id="again">⋯</button></div>'; // (the list drawn again)
    act(() => { C.closeConfirm(false); });
    expect([v.calls.at(-1), document.activeElement!.id]).toEqual(["focusBack:again", "again"]);
  });

  test("index.html: the empty host outside #app (it can make #app inert)", () => {
    const doc = pageDoc(), host = doc.getElementById("confirm")!, app = doc.getElementById("app")!; // (Stage 11.7e, D585: parsed)
    expect([host.tagName, host.className, host.hasAttribute("hidden"), host.childNodes.length, app.contains(host)]).toEqual(["DIV", "confirm", true, 0, false]);
    expect(app.compareDocumentPosition(host) & 4).toBe(4); // (after #app)
  });
});

describe("Stage 8.7i: the login form (web/features/frame, #login)", () => {
  const mount = () => render(<LoginCard />, { container: $("login") });
  const answer = (status: number) => { const sent: any[] = []; g.fetch = async (url: string, init: any) => { sent.push([url, JSON.parse(init.body)]); return { ok: status === 200, status }; }; return sent; };

  test("the card (ids, the token field, a picker per language); a wrong token says so (by key: a language switch draws it again); the field is emptied at once", async () => {
    vanilla();
    mount();
    const token = $("token") as HTMLInputElement;
    expect([$("login-form").className, token.type, token.autocomplete, token.required, token.getAttribute("aria-label"), $("login-error").textContent]).toEqual(["login-card", "password", "current-password", true, W.I18N.t("login.tokenLabel"), ""]);
    const sel = $("login-lang") as HTMLSelectElement;
    expect([sel.className, [...sel.options].map((o) => [o.value, o.lang]), sel.value]).toEqual(["lang-select", W.I18N.LOCALES.map((c: string) => [c, c]), W.I18N.locale()]);
    for (const [status, key] of [[401, "login.invalidToken"], [429, "login.tooMany"], [500, "login.failed"]] as const) {
      const sent = answer(status);
      token.value = "s3cret";
      await act(async () => { $("login-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      expect([sent, token.value, $("login-error").textContent]).toEqual([[["/api/login", { token: "s3cret" }]], "", W.I18N.t(key)]);
    }
    expect(G.loginStore.getState()).toEqual({ error: "login.failed" }); // (the key, never the token)
    const before = W.I18N.locale();
    await act(async () => { W.I18N.setLocale(before === "en" ? "ko" : "en"); await W.I18N.ready(); });
    expect([$("login-error").textContent, sel.value]).toEqual([W.I18N.t("login.failed"), W.I18N.locale()]);
    // a pick in the picker switches the page
    await act(async () => { sel.value = before; sel.dispatchEvent(new Event("change", { bubbles: true })); await W.I18N.ready(); });
    expect([W.I18N.locale(), sel.value]).toEqual([before, before]);
  });

  test("a right token: the app (the lists, the session the page names), /api/me, settings' tab focused if a 401 left it open; Sign out and showLogin", async () => {
    const v = vanilla();
    mount();
    $("app").hidden = true;
    $("login").hidden = false;
    stores().session.setState({ sid: "12" });
    stores().ui.setState({ page: "settings", settingsTab: "general" });
    document.body.insertAdjacentHTML("beforeend", '<button id="st-tab-general"></button>');
    answer(200);
    ($("token") as HTMLInputElement).value = "t";
    await act(async () => { $("login-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect([v.calls, $("login").hidden, $("app").hidden, document.activeElement!.id]).toEqual([["refresh:", "keepAsked:12", "me"], true, false, "st-tab-general"]); // (showApp's open: keepAsked's, Stage 9.2a)
    // showLogin: the stream ends, the login occasion closes its overlays, the app hides, the feed follows, the token field focused
    v.calls.length = 0;
    G.showLogin();
    expect([v.calls, $("app").hidden, $("login").hidden, document.activeElement!.id]).toEqual([["stream", "overlays:login", "feed"], true, false, "token"]);
    // showApp(pre): boot's requests; a 401 meanwhile (the app hidden again): the session is not opened
    v.calls.length = 0;
    (pageOwn() as any).refreshSessions = async (pre: unknown) => { v.calls.push(`refresh:${pre}`); $("app").hidden = true; };
    await G.showApp("pre");
    expect(v.calls).toEqual(["refresh:pre", "keepAsked:"]);
    stores().ui.setState({ page: "chat" });
    stores().session.setState({ sid: null });
  });

  test("(Stage 11.6g, RV4 #3) Sign out: the form once the server said so (a 401: already out); a failed request says so (red) and the app stays", async () => {
    const v = vanilla();
    const own = pageOwn() as any;
    const notes: [string, string][] = [];
    own.notice = (m: () => string, kind?: string) => notes.push([m(), kind ?? "error"]);
    let fail: Error | null = null;
    own.api = async (path: string, init: any) => { v.calls.push(`${init.method} ${path}`); if (fail) throw fail; return { ok: true }; };
    const out = ["POST /api/logout", "stream", "overlays:login", "feed"];
    await G.signOut();
    expect([v.calls, notes, $("app").hidden]).toEqual([out, [], true]);
    for (const [err, shown] of [[new Error("HTTP 502"), false], [new Error("unauthorized"), true]] as const) {
      page();
      v.calls.length = 0;
      fail = err;
      await G.signOut();
      expect([v.calls, $("app").hidden]).toEqual([shown ? out : ["POST /api/logout"], shown]);
    }
    expect(notes).toEqual([[W.I18N.t("logout.failed", { error: "HTTP 502" }), "error"]]);
  });
});
