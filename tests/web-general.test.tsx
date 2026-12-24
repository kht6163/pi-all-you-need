// Settings > General as React (Stage 8.7g, D426): web/features/general/GeneralPane.tsx in happy-dom with a fake vanilla
// side (app.js's setTheme / setAppearance / setShowThinking / setFoldActivity / setBusyMode, confirmDanger) — the
// language picker, the role="radio" rows (their ids, data-*-opt, ARIA, arrows that choose), keep activity folded, the
// shortcuts button, the restart card (shown under --supervise, its confirmation, POST /api/restart, waiting for a new
// boot, its line) and About in it. Replaces the general-tab source checks of tests/ui-launcher.test.ts (appearance),
// export.test.ts (thinking), supervise.test.ts and ui-archive.test.ts (restart) and ui-i18n-load.test.ts's settings
// picker, which read app.js; e2e: lang-load, activity-fold, about-card, tests/e2e.test.ts's language switch.
// Run: bun test tests/web-general.test.tsx
import { afterEach, describe, expect, jest, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage, pageOwn } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render } = W;
const { default: GeneralPane } = await import("../web/features/general/GeneralPane.tsx");
const { stores } = await import("../web/core/store.ts");
const { setApi: setApi0, setApiBase } = await import("../web/core/api.ts");
// (Stage 11.1l) the SYSTEM.md / APPEND_SYSTEM.md card's request (web/features/system-files; its own test:
// tests/web-system-files.test.tsx) never answers here: not in this file's request lists, no late redraw
// (Stage 11.2a, D565) GET /api/drain (what is at work: the restart's confirmation, the wait's line) says nothing is,
// unless a test sets `drainNow`; not in the request lists either
let drainNow: unknown = { counts: { sessions: 0, background: 0, skills: 0 } };
const quiet = <F extends (path: string, init?: RequestInit) => Promise<unknown>>(f: F) => (path: string, init?: RequestInit) => (path.startsWith("/api/system-files") ? new Promise<unknown>(() => {}) : path === "/api/drain" && !init?.method ? Promise.resolve(drainNow) : f(path, init));
setApiBase(quiet(async (path) => { throw new Error(`no fake api for ${path} (tests/helpers/web.ts)`); }));
const setApi = (f: Parameters<typeof setApi0>[0]) => setApi0(f && quiet(f));
const g = globalThis as any;

/** app.js's side: the setters write the ui store (as its store-backed globals do), each call recorded. */
function vanilla(o: { confirm?: boolean } = {}) {
  const calls: string[] = [];
  const ui = () => stores().ui;
  setPage({
    setTheme: (v: string) => { calls.push(`theme:${v}`); ui().setState({ themePref: v }); },
    setAppearance: (k: string, v: string) => { calls.push(`${k}:${v}`); ui().setState((u) => ({ appearance: { ...u.appearance, [k]: v } })); },
    setShowThinking: (on: boolean) => { calls.push(`thinking:${on}`); ui().setState({ showThinking: on }); },
    setFoldActivity: (on: boolean) => { calls.push(`fold:${on}`); ui().setState({ foldActivity: on }); },
    setBusyMode: (m: string) => { calls.push(`busy:${m}`); stores().composer.setState({ busyMode: m as "steer" }); }, // (the composer's store since Stage 8.7a)
    confirmDanger: async (c: any) => { calls.push(`confirm:${c.title()}`); return o.confirm ?? true; },
  });
  return calls;
}
const radios = (id: string) => [...document.querySelectorAll(`#${id} [role="radio"]`)] as HTMLButtonElement[];
const checked = (id: string, attr: string) => radios(id).filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.getAttribute(`data-${attr}`));

afterEach(() => { setPage(null); });

describe("Stage 8.7g: Settings > General (web/features/general)", () => {
  test("the cards in order with the ids, data-*-opt and ARIA they had; the choices from the ui store", async () => {
    vanilla();
    stores().ui.setState({ themePref: "system", appearance: { font: "l", width: "wide", density: "compact" }, showThinking: false, foldActivity: true });
    stores().composer.setState({ busyMode: "followUp" });
    render(<GeneralPane />);
    const col = document.querySelector(".pv-col")!;
    await W.waitFor(() => expect(document.getElementById("sg-about-card")).not.toBeNull()); // (Stage 10.2b: About a chunk of its own)
    expect([...col.children].map((n) => `${n.tagName}${n.id ? `#${n.id}` : ""}`)).toEqual(["P", "SECTION", "SECTION", "SECTION", "SECTION", "SECTION", "SECTION#sg-system-card", "SECTION#sg-restart-card", "SECTION#sg-about-card"]);
    // (Stage 11.7d, D585: was supervise's, web-about's and export's lines of GeneralPane.tsx) the restart and About cards, their button
    expect(["sg-restart-card", "sg-about-card"].map((id) => [id, document.getElementById(id)!.className, document.getElementById(id)!.getAttribute("aria-labelledby")])).toEqual([["sg-restart-card", "card st-card", "sg-restart-h"], ["sg-about-card", "card st-card", "sg-about-h"]]);
    expect([document.querySelector("#sg-about-card #sg-about-h") !== null, document.getElementById("sg-restart")!.className, (document.getElementById("sg-restart") as HTMLButtonElement).type]).toEqual([true, "btn btn-outline", "button"]);
    for (const [id, attr, want] of [["sg-theme", "theme-opt", ["light", "dark", "system"]], ["sg-font", "font-opt", ["s", "m", "l"]], ["sg-width", "width-opt", ["normal", "wide", "full"]], ["sg-density", "density-opt", ["comfortable", "compact"]], ["sg-transparency", "transparency-opt", ["auto", "reduce"]], ["sg-contrast", "contrast-opt", ["auto", "more"]], ["sg-think", "think-opt", ["show", "hide"]], ["sg-busy", "busy-opt", ["steer", "followUp"]]] as const) {
      const grp = document.getElementById(id)!;
      expect([id, grp.className, grp.getAttribute("role"), grp.getAttribute("aria-labelledby"), radios(id).map((b) => b.getAttribute(`data-${attr}`))]).toEqual([id, "seg st-seg", "radiogroup", `${id}-h`, [...want]]);
      expect(radios(id).every((b) => b.className === "seg-btn" && b.type === "button")).toBe(true);
    }
    // (was ui-launcher's) every appearance kind the page applies (lib APPEARANCE) has its row, with its choices
    for (const [k, opts] of Object.entries(W.lib.APPEARANCE as Record<string, string[]>)) expect([k, radios(`sg-${k}`).map((b) => b.getAttribute(`data-${k}-opt`)).sort()]).toEqual([k, [...opts].sort()]);
    expect([checked("sg-theme", "theme-opt"), checked("sg-font", "font-opt"), checked("sg-width", "width-opt"), checked("sg-density", "density-opt"), checked("sg-think", "think-opt"), checked("sg-busy", "busy-opt")])
      .toEqual([["system"], ["l"], ["wide"], ["compact"], ["hide"], ["followUp"]]);
    // (Stage 11.7u) the glass's two, none stored: auto (the OS's); each row named by its heading
    expect([checked("sg-transparency", "transparency-opt"), checked("sg-contrast", "contrast-opt"), document.getElementById("sg-transparency-h")!.textContent, document.getElementById("sg-contrast-h")!.textContent])
      .toEqual([["auto"], ["auto"], W.I18N.t("appearance.transparency"), W.I18N.t("appearance.contrast")]);
    // roving tabindex: the chosen one only
    expect(radios("sg-theme").map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
    expect([(document.getElementById("sg-fold") as HTMLInputElement).checked, document.getElementById("sg-fold")!.closest("label")!.className]).toEqual([true, "ui-check sg-fold"]);
    expect(radios("sg-busy").map((b) => b.title)).toEqual([W.I18N.t("queue.steerTitle"), W.I18N.t("queue.followUpTitle")]);
    expect(radios("sg-theme").map((b) => b.querySelector("use")!.getAttribute("href"))).toEqual(["#i-sun", "#i-moon", "#i-monitor"]);
  });

  test("a click or an arrow chooses (app.js applies and stores it); the row follows the store; the box; the shortcuts", async () => {
    const calls = vanilla();
    stores().ui.setState({ themePref: "dark", appearance: { font: "m", width: "normal", density: "comfortable" } });
    render(<GeneralPane />);
    act(() => radios("sg-theme")[0]!.click());
    expect([calls, checked("sg-theme", "theme-opt")]).toEqual([["theme:light"], ["light"]]);
    radios("sg-font")[1]!.focus();
    act(() => { radios("sg-font")[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect([calls.at(-1), document.activeElement, checked("sg-font", "font-opt")]).toEqual(["font:l", radios("sg-font")[2], ["l"]]);
    act(() => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(calls.at(-1)).toBe("font:s");
    // (Stage 11.7u, was parsed: one ap(kind) call each) the glass's two choose through setAppearance too; the row follows
    act(() => radios("sg-transparency")[1]!.click());
    radios("sg-contrast")[0]!.focus();
    act(() => { radios("sg-contrast")[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect([calls.slice(-2), checked("sg-transparency", "transparency-opt"), checked("sg-contrast", "contrast-opt")]).toEqual([["transparency:reduce", "contrast:more"], ["reduce"], ["more"]]);
    act(() => radios("sg-think")[1]!.click());
    act(() => document.getElementById("sg-fold")!.click());
    act(() => radios("sg-busy")[1]!.click());
    const { keys, closeKeys } = await import("../web/features/launcher/store.ts"); // (Stage 8.9i: imported, was PiaynBridge.provided.openKeys)
    act(() => document.getElementById("sg-keys")!.click());
    expect([calls.slice(-3), keys.getState().open]).toEqual([["thinking:false", "fold:true", "busy:followUp"], true]);
    act(() => closeKeys());
    expect([checked("sg-think", "think-opt"), (document.getElementById("sg-fold") as HTMLInputElement).checked]).toEqual([["hide"], true]);
  });

  test("the language: the dictionaries' names; a pick (the page's plain change event) switches, and the picker follows the language shown", async () => {
    vanilla();
    render(<GeneralPane />);
    const sel = document.getElementById("lang-select") as HTMLSelectElement;
    expect([sel.className, [...sel.options].map((o) => o.value), [...sel.options].map((o) => o.lang), sel.value]).toEqual(["input lang-select", [...W.I18N.LOCALES], [...W.I18N.LOCALES], W.I18N.locale()]);
    const prev = W.I18N.locale();
    try {
      sel.value = "en";
      await act(async () => { sel.dispatchEvent(new Event("change")); await W.I18N.ready(); });
      expect([W.I18N.locale(), sel.value, document.getElementById("sg-theme-h")!.textContent]).toEqual(["en", "en", "Theme"]);
      // a switch made elsewhere (the login card's picker): this one follows
      act(() => { W.I18N.setLocale("ja", { persist: false }); });
      expect(sel.value).toBe("ja");
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("restart: hidden unless supervised; the hint as /api/me's service says; asks first; POST, then waits for a new boot and reloads; a failure says so", async () => {
    const calls = vanilla({ confirm: false });
    stores().me.setState({ me: { boot: "b1" } as any });
    render(<GeneralPane />);
    const card = () => document.getElementById("sg-restart-card")!;
    expect(card().hidden).toBe(true);
    act(() => stores().me.setState({ me: { boot: "b1", supervised: true, service: true } as any }));
    expect([card().hidden, document.getElementById("sg-restart-hint")!.textContent]).toEqual([false, W.I18N.t("settings.restart.hintService")]);
    act(() => stores().me.setState({ me: { boot: "b1", supervised: true } as any }));
    expect(document.getElementById("sg-restart-hint")!.textContent).toBe(W.I18N.t("settings.restart.hint"));
    // (Stage 13.3g, D675) the storage closed: the card comes first (the setup bar's link opens the tab for it), the same one
    const was = card(), place = () => [...was.parentElement!.children].indexOf(card());
    const last = place();
    act(() => stores().me.setState({ me: { boot: "b1", supervised: true, storage: "failed" } as any }));
    expect([place(), card() === was]).toEqual([1, true]);
    act(() => stores().me.setState({ me: { boot: "b1", supervised: true } as any }));
    expect([place(), card() === was, last > 5]).toEqual([last, true, true]);
    // (Stage 10.9u) a restart made by the supervisor keeps the environment of the start; a service's reads .env again
    expect([W.I18N.t("settings.restart.hint"), W.I18N.t("settings.restart.hintService")].map((s: string) => s.includes(".env"))).toEqual([true, true]);
    // no: nothing sent
    const posts: string[] = [];
    let fail: Error | null = Object.assign(new Error("busy"), { code: "nope_code" });
    setApi(async (path) => { posts.push(path); if (fail) throw fail; return {}; });
    await act(async () => { document.getElementById("sg-restart")!.click(); });
    expect([calls, posts]).toEqual([[`confirm:${W.I18N.t("settings.restart.title")}`], []]);
    // yes, refused: the line says why, the button back
    (pageOwn() as any).confirmDanger = async () => true;
    await act(async () => { document.getElementById("sg-restart")!.click(); });
    const line = document.getElementById("sg-restart-msg")!;
    expect([posts, line.hidden, line.className, line.textContent, (document.getElementById("sg-restart") as HTMLButtonElement).disabled]).toEqual([["/api/restart"], false, "pv-meta error", W.I18N.t("settings.restart.error", { error: "busy" }), false]);
    const detail = () => document.getElementById("sg-restart-detail")!;
    expect(detail().hidden).toBe(true);
    // (Stage 9.7b, D454) while the server checks: "checking"; the new code would not start: the reason in the UI's
    // language, the server's text and the check's output below; the server goes on (no wait, no reload)
    let answer!: (e: Error) => void;
    setApi(async (path) => { posts.push(path); return new Promise((_, no) => { answer = no; }); });
    await act(async () => { document.getElementById("sg-restart")!.click(); });
    expect([line.textContent, line.className, (document.getElementById("sg-restart") as HTMLButtonElement).disabled, detail().hidden]).toEqual([W.I18N.t("settings.restart.checking"), "pv-meta", true, true]);
    await act(async () => { answer(Object.assign(new Error("the server's code on disk does not load (exit 1); the running server goes on"), { code: "restart_start", params: { installed: false, detail: "error: Cannot find module 'x'" } })); });
    expect([line.textContent, line.className, (document.getElementById("sg-restart") as HTMLButtonElement).disabled, detail().hidden, detail().textContent]).toEqual([
      W.I18N.t("settings.restart.error", { error: W.I18N.t("err.restart_start") }), "pv-meta error", false, false,
      "the server's code on disk does not load (exit 1); the running server goes on\n\nerror: Cannot find module 'x'",
    ]);
    setApi(async (path) => { posts.push(path); throw Object.assign(new Error("a restart is being prepared already"), { code: "restart_busy" }); });
    await act(async () => { document.getElementById("sg-restart")!.click(); });
    expect([line.textContent, detail().hidden]).toEqual([W.I18N.t("settings.restart.error", { error: W.I18N.t("err.restart_busy") }), true]);
    // (Stage 10.9u) a failed install of that bun.lock a moment ago: the time left, in the UI's language
    setApi(async (path) => { posts.push(path); throw Object.assign(new Error("(… try again in 42 s)"), { code: "restart_deps_wait", params: { installed: false, detail: "", retryInSec: 42 } }); });
    await act(async () => { document.getElementById("sg-restart")!.click(); });
    expect([line.textContent, detail().hidden]).toEqual([W.I18N.t("settings.restart.error", { error: W.I18N.t("err.restart_deps_wait", { retryInSec: 42 }) }), true]);
    expect(line.textContent).toContain("42");
    setApi(async (path) => { posts.push(path); if (fail) throw fail; return {}; });
    // yes: waiting, /api/me until another boot, then a reload
    fail = null;
    const reload = location.reload, fetch0 = g.fetch;
    let reloads = 0, mes = 0;
    location.reload = () => { reloads++; };
    g.fetch = async (p: string) => { mes++; return new Response(JSON.stringify({ ok: true, boot: mes < 2 ? "b1" : "b2" }), { status: 200, headers: { "content-type": "application/json" } }); };
    // (Stage 9.4d) its asks come 500 ms apart: a fake clock moves them (not RTL's waitFor over real ones)
    jest.useFakeTimers();
    try {
      await act(async () => { document.getElementById("sg-restart")!.click(); });
      expect([line.textContent, (document.getElementById("sg-restart") as HTMLButtonElement).disabled]).toEqual([W.I18N.t("settings.restart.waiting"), true]);
      await act(async () => { jest.advanceTimersByTime(500); });
      expect([mes, reloads]).toEqual([1, 0]);
      await act(async () => { jest.advanceTimersByTime(500); });
      expect([mes, reloads]).toEqual([2, 1]);
    } finally { jest.useRealTimers(); location.reload = reload; g.fetch = fetch0; }
  });

  test("(Stage 11.2a, D565) restart with work going on: the confirmation names it; when idle (the primary) POSTs ?when=idle and the card shows the wait with [Now] and [Cancel]", async () => {
    const asked: any[] = [];
    vanilla();
    (pageOwn() as any).confirmDanger = async (c: any) => { asked.push(c); return true; };
    stores().me.setState({ me: { boot: "b1", supervised: true } as any });
    const { drainStore } = await import("../web/features/general/drain-store.ts");
    act(() => drainStore.setState({ view: null }));
    const posts: string[] = [];
    const waiting = { counts: { sessions: 2, background: 1, skills: 0 }, waiting: { kind: "restart", since: 1, until: Date.UTC(2026, 0, 1, 12), phase: "waiting" } };
    drainNow = { counts: { sessions: 2, background: 1, skills: 0 } };
    try {
      setApi(async (path, init) => { posts.push(`${init?.method ?? "GET"} ${path}${init?.body ? ` ${init.body}` : ""}`); return path.startsWith("/api/restart") ? { ok: true, waiting: true, drain: waiting } : { ok: true, drain: { counts: waiting.counts, last: { kind: "restart", at: 2, why: "cancelled" } } }; });
      render(<GeneralPane />);
      await act(async () => { document.getElementById("sg-restart")!.click(); });
      const c = asked[0];
      expect([c.ok(), c.alt?.text(), c.plain, c.body().map((l: [string, string]) => l[1])]).toEqual([
        W.I18N.t("drain.restartIdle"), W.I18N.t("drain.restartNow"), true,
        [W.I18N.t("settings.restart.confirm"), W.I18N.t("drain.busyNow", { what: `${W.I18N.t("drain.sessions", { count: 2 })}, ${W.I18N.t("drain.background", { count: 1 })}` })],
      ]);
      expect(posts).toEqual(["POST /api/restart?when=idle {}"]);
      const box = document.getElementById("sg-drain-restart")!;
      expect(box.textContent).toContain(W.I18N.t("drain.sessions", { count: 2 }));
      expect([(document.getElementById("sg-restart") as HTMLButtonElement).disabled, !!document.getElementById("sg-drain-now-restart")]).toEqual([true, true]);
      await act(async () => { document.getElementById("sg-drain-cancel-restart")!.click(); });
      expect(posts[1]).toBe(`POST /api/drain ${JSON.stringify({ action: "cancel" })}`);
      expect([document.getElementById("sg-drain-restart")!.textContent, (document.getElementById("sg-restart") as HTMLButtonElement).disabled]).toEqual([W.I18N.t("drain.cancelled"), false]);
      // [Now] in the confirmation: the plain POST, as without work going on
      asked.length = 0;
      (pageOwn() as any).confirmDanger = async (c: any) => { c.alt.pick(); return false; };
      setApi(async (path, init) => { posts.push(`${init?.method ?? "GET"} ${path}`); return new Promise(() => {}); });
      await act(async () => { document.getElementById("sg-restart")!.click(); });
      expect(posts.at(-1)).toBe("POST /api/restart");
    } finally { drainNow = { counts: { sessions: 0, background: 0, skills: 0 } }; }
  });
});
