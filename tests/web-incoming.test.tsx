// A session's "Incoming automation" sheet as React (Stage 5.6l, D295; React since Stage 8.5i, was app.d/incoming.js):
// web/features/incoming in happy-dom with a stand-in page (its api, the switches' GET, the state, the other features'
// openers as stand-ins in its store's `openers`). Moved here: tests/ui-incoming.test.ts "app.d/incoming.js" (its registrations; the
// three groups drawn on a fake DOM, each button going where the thing is changed; a reopened sheet keeps its opener;
// the answers of an older opening dropped). incomingView itself stays there (lib). Chrome: tests/e2e.d/incoming.ts.
// Run: bun test tests/web-incoming.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><button id="opener">⋯</button></div>`;
const app = document.getElementById("app")!;
type Held = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
const page = {
  layers: [] as string[], log: [] as string[], current: "7", last: null as unknown,
  overlays: new Map<string, [() => void, Record<string, number>]>(),
  held: new Map<string, Held[]>(),
};
/** A request held until the test answers it. */
const hold = (path: string) => new Promise((resolve, reject) => { const l = page.held.get(path) ?? []; l.push({ resolve, reject }); page.held.set(path, l); });
const answer = async (path: string, v: unknown) => { const h = page.held.get(path)?.shift(); if (!h) throw new Error(`nothing asked: ${path}`); await act(async () => { if (v instanceof Error) h.reject(v); else h.resolve(v); }); };
const App = g.PiaynLib.hookRegistry(["sessionMenu", "launcher", "state", "sessionForget"]);
await standInPage({
    on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
    overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.set(name, [o.close, o.closeOn]),
    backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
    sheetOpener: () => { const a = document.activeElement; return a && a !== document.body ? a : null; },
    focusBack: (n: HTMLElement | null) => { if (!n || !n.isConnected) return false; n.focus(); return true; },
    syncInert: () => {},
    api: (path: string) => hold(path),
    extSwitches: () => hold("switches"),
    currentSession: () => page.current,
    lastState: () => page.last,
    sessionName: (id: string) => `Session ${id}`,
    openExtension: (id: string) => page.log.push(`ext ${id}`),
    leaveSettings: () => page.log.push("leaveSettings"),
  });
afterAll(() => { setPage(null); });

const S = await import("../web/features/incoming/store.ts");
// (Stage 8.9g) the other features' openers the sheet's buttons call: stand-ins
Object.assign(S.openers, {
  schedules: async (...a: unknown[]) => { page.log.push(`schedules ${a.join(" ")}`); },
  prWatch: () => { page.log.push("prw"); },
  webhook: (id: string) => { page.log.push(`webhook ${id}`); },
  webhookNew: (sid: string) => { page.log.push(`webhookNew ${sid}`); },
});
await act(async () => { await import("../web/features/incoming/index.ts"); });
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")
await act(async () => { await import("../web/features/incoming/Body.tsx"); });

const sheet = () => document.getElementById("inc-sheet")!;
const key = (k: string) => document.querySelector<HTMLElement>(`#inc-body [data-inc-key="${k}"]`);
const group = (kind: string) => document.querySelector<HTMLElement>(`#inc-body [data-inc="${kind}"]`)!;
const AT = Date.UTC(2026, 11, 5, 9, 0);
const STATE = { schedules: [{ id: "1", text: "Check the deploy", next: AT, zone: "UTC", createdAt: 1, runs: 0 }, { id: "2", text: "Weekly report", next: AT + 60_000, zone: "UTC", createdAt: 1, runs: 0, paused: true }],
  prWatches: [{ id: 1, number: 12, repo: "acme/api", url: "https://github.com/acme/api/pull/12", status: "watching", checks: "pending", sent: 0, max: 10, createdAt: 1 }] };
const SWITCHES = { extensions: [{ id: "pr-watch", on: true }, { id: "webhooks", on: true }] };
const HOOKS = { enabled: true, hooks: [{ id: "hookAAA1", name: "deploy", kind: "generic", session: "7" }, { id: "hookBBB2", name: "other", kind: "generic", session: "9" }] };

beforeEach(async () => {
  await act(() => { S.closeIncoming(false); });
  page.layers = []; page.log = []; page.held.clear(); page.current = "7"; page.last = null;
});

describe("the sheet (web/features/incoming)", () => {
  test("its registrations: the session menu's entry 113 and the launcher's 103 (the open session's), state 203, sessionForget 73, the overlay at its numbers", () => {
    const order = (n: string) => App.handlers(n).map((h: { order: number }) => h.order);
    expect([order("sessionMenu"), order("launcher"), order("state"), order("sessionForget")]).toEqual([[113], [103], [203], [73]]);
    const items: any[] = [];
    App.emit("sessionMenu", { item: (o: any) => items.push(o), sep() {} }, { id: "3" });
    expect(items.map((o) => [o.act, o.icon, o.label])).toEqual([["incoming", "log-in", "inc.menu"]]);
    const acts: string[] = [];
    App.emit("launcher", { act: (label: string, icon: string, _run: unknown, more: { keywords: string }) => acts.push(`${label} ${icon} ${more.keywords.includes("webhook")}`), add() {} });
    page.current = "";
    App.emit("launcher", { act: () => acts.push("x"), add() {} });
    expect(acts).toEqual([`${tt("inc.launcher")} log-in true`]);
    expect(page.overlays.get("incoming")![1]).toEqual({ login: 63, hashchange: 53, "open:overlay": 53, "open:launcher": 63, "open:settings": 53, settings: 63 });
  });

  test("another session's sheet: a modal with its title, the panel focused; its state, the webhooks and the switches asked; each group drawn as its answer comes; Esc closes it with the focus back", async () => {
    const opener = document.getElementById("opener")!;
    opener.focus();
    await act(() => { S.openIncoming("3"); });
    await waitFor(() => expect(document.getElementById("inc-title")).not.toBe(null));
    expect([sheet().hidden, app.inert, page.layers, document.activeElement === document.querySelector("#inc-sheet .inc-pnl"), document.querySelector(".inc-title-text")!.textContent]).toEqual([false, true, ["incoming"], true, tt("inc.title", { title: "Session 3" })]);
    expect([...page.held.keys()]).toEqual(["/api/sessions/3/state", "/api/webhooks", "switches"]);
    expect([group("schedules").textContent!.includes(tt("inc.loading")), group("hooks").textContent!.includes(tt("inc.loading"))]).toEqual([true, true]);
    await answer("/api/sessions/3/state", STATE);
    expect([!!key("sched:1"), key("sched:2")!.hasAttribute("data-paused"), key("sched:2")!.querySelector(".inc-badge")!.textContent, key("sched-open")!.textContent]).toEqual([true, true, tt("sched.paused"), tt("inc.sched.open")]);
    await answer("switches", SWITCHES);
    // (another session: its watches are changed from its own dialog)
    expect([group("prw").querySelector(".inc-name")!.textContent, group("prw").textContent!.includes(tt("inc.prw.elsewhere")), key("prw-open")]).toEqual([tt("prw.pr", { number: 12, repo: "acme/api" }), true, null]);
    await answer("/api/webhooks", HOOKS);
    // (only the hooks posting to this session: none of these posts to #3)
    expect([[...document.querySelectorAll("#inc-body .inc-hook")].length, key("hooks-new")!.textContent, group("hooks").textContent!.includes(tt("inc.hooks.none"))]).toEqual([0, tt("inc.hooks.make"), true]);
    await act(async () => { fireEvent.keyDown(document.querySelector("#inc-sheet .inc-pnl")!, { key: "Escape" }); });
    expect([sheet().hidden, app.inert, document.activeElement === opener, page.layers]).toEqual([true, false, true, []]);
  });

  test("the open session's sheet: from its state (no GET), following it; its buttons go where things are changed (the opener's focus back first where the next sheet needs it)", async () => {
    page.last = STATE;
    await act(() => { S.openIncoming("7"); });
    await waitFor(() => expect(key("sched:1")).not.toBe(null));
    expect([...page.held.keys()]).toEqual(["/api/webhooks", "switches"]);
    await answer("switches", { extensions: [{ id: "pr-watch", on: false }, { id: "webhooks", on: false }] });
    await answer("/api/webhooks", { hooks: [] });
    expect([!!key("prw-ext"), !!key("hooks-ext"), !!key("hooks-new"), group("hooks").textContent!.includes(tt("inc.hooks.off"))]).toEqual([true, true, true, true]);
    // the state hook: a schedule gone
    await act(() => { App.emit("state", { ...STATE, schedules: [STATE.schedules[1]] }); });
    expect([key("sched:1"), !!key("sched:2")]).toEqual([null, true]);
    await act(() => { key("sched:2")!.click(); });
    expect([sheet().hidden, page.log]).toEqual([true, ["schedules 7 2"]]);
    for (const [k, want] of [["sched-open", "schedules 7"], ["prw-ext", "ext pr-watch"], ["hooks-ext", "ext webhooks"], ["hooks-new", "webhookNew 7"]] as const) {
      page.log = [];
      page.held.clear();
      await act(() => { S.openIncoming("7"); });
      await answer("switches", { extensions: [{ id: "pr-watch", on: false }, { id: "webhooks", on: false }] });
      await answer("/api/webhooks", { hooks: [] });
      await act(() => { key(k)!.click(); });
      expect([k, sheet().hidden, page.log]).toEqual([k, true, [want]]);
    }
    // the switches on: the open session's PR watch dialog; a hook's Show in settings
    page.held.clear();
    await act(() => { S.openIncoming("7"); });
    await answer("switches", SWITCHES);
    await answer("/api/webhooks", HOOKS);
    expect(key("prw-open")!.textContent).toBe(tt("inc.prw.manage"));
    expect([...document.querySelectorAll<HTMLElement>("#inc-body .inc-hook")].map((n) => [n.dataset.hook, n.querySelector(".inc-name")!.textContent])).toEqual([["hookAAA1", "deploy"]]);
    await act(() => { key("hook:hookAAA1")!.click(); });
    expect(page.log.at(-1)).toBe("webhook hookAAA1");
  });

  test("a reopened sheet (another session) keeps its first opener; an older opening's answers are dropped; a failed GET says why; a forgotten session's sheet closes", async () => {
    const opener = document.getElementById("opener")!;
    opener.focus();
    await act(() => { S.openIncoming("3"); });
    await act(() => { S.openIncoming("4"); });
    expect(S.inc.getState().opener === opener).toBe(true);
    await answer("/api/sessions/3/state", STATE); // (the first opening's: dropped)
    expect(S.inc.getState().state).toBe(null);
    await answer("/api/sessions/4/state", Object.assign(new Error("gone"), { code: "no_such_session" }));
    await waitFor(() => expect(group("schedules").querySelector(".inc-error")).not.toBe(null));
    await answer("/api/webhooks", new Error("down"));
    await answer("/api/webhooks", new Error("down"));
    expect(group("hooks").querySelector(".inc-error")!.textContent).toBe(tt("inc.hooks.failed"));
    await act(() => { App.emit("sessionForget", "9"); });
    expect(sheet().hidden).toBe(false);
    await act(() => { App.emit("sessionForget", "4"); });
    expect([sheet().hidden, document.activeElement === opener]).toEqual([true, false]);
  });

  test("drawn in the opening's and the closing's own task: the first frame shows PR watch neither on nor off (D325); a button's next sheet finds the focus back on the opener", async () => {
    const { preloadBody } = await import("../web/features/incoming/IncomingSheet.tsx");
    await act(async () => { await preloadBody(); });
    page.last = STATE;
    const opener = document.getElementById("opener")!;
    opener.focus();
    act(() => {
      S.openIncoming("7");
      const g0 = document.querySelector('#inc-body [data-inc="prw"]');
      expect([!!g0, g0 && g0.querySelectorAll("[data-inc-key]").length, g0 && g0.lastElementChild!.textContent]).toEqual([true, 0, tt("inc.loading")]);
    });
    let at: Element | null = null;
    act(() => { S.incGo(true, () => { at = document.activeElement; }); });
    expect(at === opener).toBe(true);
  });
});
