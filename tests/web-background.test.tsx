// related: whole-tree web/features/background/
// Background tasks (Stage 3.9v, D180; React since Stage 8.2l): web/features/background in happy-dom with a fake api and
// a fake vanilla page (its hub and SSE registries, back stack); the transcript card is a log row view (Stage 8.6l). Replaces tests/ui-background.test.ts's
// "app.d/background.js" registrations and text-only checks and tests/ui-stale-answers.test.ts's "background counts"
// (new Function runs of the fragment). Chrome: tests/e2e.d/background.ts. Run: bun test tests/web-background.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { names, tsFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor } = W;
const g = globalThis as any;
const app = document.createElement("div");
app.id = "app";
const form = document.createElement("form");
form.id = "form";
document.body.append(app, form);

const page = {
  hooks: [] as [string, number][],
  fns: new Map<string, (...a: any[]) => any>(),
  sse: [] as [string, string, number][],
  sseFns: new Map<string, (ev: { data: unknown }) => void>(),
  overlays: [] as [string, Record<string, number>][],
  layers: [] as [string, () => void][],
  log: [] as unknown[][],
  current: "5",
  copied: [] as string[],
};
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.fns.set(name, fn); },
  onSse: (event: string, fn: any, o: { stream: string; order: number }) => { page.sse.push([event, o.stream, o.order]); page.sseFns.set(event, fn); },
  overlay: (name: string, o: { closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn]),
  backStack: { open: (k: string, c: () => void) => { page.layers.push([k, c]); }, close: async (k: string) => { page.layers = page.layers.filter(([x]) => x !== k); }, has: () => false },
  sheetOpener: () => null, focusBack: () => true, syncInert: () => {},
  currentSession: () => page.current,
  renderSessions: () => page.log.push(["renderSessions"]),
  openSession: (id: string) => page.log.push(["openSession", id]),
  knownSessions: () => [{ id: "5", title: "five" }, { id: "6", title: "six" }],
  copyText: async (s: string) => { page.copied.push(s); return true; },
  leaveSettings: () => page.log.push(["leaveSettings"]),
  handlers: () => [],
  notice: (m: () => string) => page.log.push(["notice", m()]),
});
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/background/index.ts"); });
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")
// (Stage 12.1j) the panel's frame as drawn before its lazy chunk (BgParts.tsx) is here: the first test compares it
const beforeChunk = document.getElementById("bg-panel")?.outerHTML ?? null;
await W.partsKept("composer.afterForm");
// (Stage 9.1g: the requests are ./requests.ts, a lazy chunk — imported first, so they run as they did, in the act they start in)
const S = { ...(await import("../web/features/background/store.ts")), ...(await import("../web/features/background/requests.ts")) };
const TW = await import("../web/core/test-window.ts");
const { partsOf } = await import("../web/core/places.tsx");
const EXT = await import("../web/features/extensions/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { transcriptView } = await import("../web/features/transcript/views.ts");
const { createElement } = await import("react");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const ev = (o: unknown) => ({ data: JSON.stringify(o) });
/** A fake api whose answers wait until released (`held`), or answer at once by `answer`. */
function holdApi(answer?: (path: string, init?: RequestInit) => unknown) {
  const held: { path: string; body: any; go: (v: unknown) => void }[] = [];
  setApi((path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (answer) { const v = answer(path, init); if (v !== undefined) return Promise.resolve(v instanceof Error ? Promise.reject(v) : v); }
    return new Promise((r) => held.push({ path, body, go: r }));
  });
  return held;
}
const close = () => act(() => S.closeBg(false));
const task = (id: string, more: Record<string, unknown> = {}) => ({ id, sessionId: "5", command: `cmd ${id}`, status: "running", startedAt: Date.now() - 5000, pid: 42, ...more });

describe("background tasks (React)", () => {
  test("registered: the row view, hooks (state 193, sessionOpen 183, sessionClose 173, extCard 13, launcher 73), the row mark in the sessionRow slot (23), the streams' events, the overlay; openBg by name", async () => {
    expect(!!transcriptView("background")).toBe(true);
    expect(page.hooks).toEqual([["state", 193], ["sessionOpen", 183], ["sessionClose", 173], ["extCard", 13], ["launcher", 73]]);
    expect(page.sse).toEqual([["background", "both", 153], ["open", "both", 173], ["bg-output", "session", 163]]);
    expect(page.overlays).toEqual([["background", { login: 83, hashchange: 43, "open:overlay": 43, "open:launcher": 53, "open:settings": 63, settings: 53 }]]);
    expect(typeof TW.exposed().openBg).toBe("function"); // (window.__piayn.openBg)
    // (Stage 10.4m, D502: no pill under the composer — the third column lists the running tasks, web/features/subagents)
    // (Stage 12.1e) the panel's sheet is a lazy chunk (BgParts.tsx); (Stage 12.1j) until it is here, its closed frame
    // (#bg-panel, hidden: the e2e and the CSS find it by its id, web/core/sheet.tsx) — the same markup as the closed sheet
    await W.waitFor(() => expect([partsOf("composer.afterForm").length, document.getElementById("bg-pill"), $("bg-panel").hidden]).toEqual([0, null, true]));
    const { BgSheet } = await import("../web/features/background/BgParts.tsx");
    const closed = W.render(createElement(BgSheet)); // (a second one, portaled to the body's end)
    expect([beforeChunk, document.querySelectorAll("#bg-panel").length]).toEqual([document.body.lastElementChild!.outerHTML, 2]);
    closed.unmount();
  });

  test("the counts: GET /api/background answered after a `background` event keeps the event's count; answers in the order asked; the open session's state wins", async () => {
    act(() => { S.bg.setState({ counts: {}, session: null }); });
    page.current = "";
    let held = holdApi();
    const r = S.bgLoadCounts(); // a stream (re)opened
    act(() => { page.sseFns.get("background")!(ev({ id: "7", running: 2 })); page.sseFns.get("background")!(ev({ id: "8", running: 0 })); });
    held[0]!.go({ enabled: true, running: [{ sessionId: "7" }, { sessionId: "8" }] }); // made before both
    await act(async () => { await r; });
    expect(S.bg.getState().counts).toEqual({ "7": 2 });
    held = holdApi();
    const a = S.bgLoadCounts(), b = S.bgLoadCounts();
    held[1]!.go({ enabled: true, running: [{ sessionId: "1" }] });
    await act(async () => { await b; });
    held[0]!.go({ enabled: true, running: [{ sessionId: "1" }, { sessionId: "1" }, { sessionId: "2" }] });
    await act(async () => { await a; });
    expect(S.bg.getState().counts).toEqual({ "1": 1 });
    page.current = "2";
    act(() => { S.bg.setState({ session: { running: 3, tasks: [] } }); });
    const c = S.bgLoadCounts();
    held[2]!.go({ enabled: true, running: [{ sessionId: "1" }] });
    await act(async () => { await c; });
    expect(S.bg.getState().counts).toEqual({ "1": 1, "2": 3 });
    page.current = "5";
  });

  test("the open session's tasks (its state; the third column lists them, Stage 10.4m); a session row's mark; openBg opens the panel", async () => {
    holdApi(() => ({ tasks: [], enabled: true, limit: 4 }));
    act(() => { page.fns.get("state")!({ background: { running: 2, tasks: [task("a"), task("b")] } }); });
    expect([S.pillCount(S.bg.getState(), "5"), S.bg.getState().session!.tasks.length]).toEqual([2, 2]);
    // (Stage 8.5d) the row's mark: the sessionRow slot's part at 23 (the list's row draws it with the row's session)
    const Mark = (await import("../web/core/slots.ts")).list<{ args: unknown[] }>("sessionRow").find((c) => c.order === 23)!.Component;
    const line = W.render(<Mark args={[{ id: "5" }]} />).container;
    await W.waitFor(() => expect(line.querySelector(".s-bg-n")).not.toBeNull()); // (Stage 12.1e: a lazy chunk)
    expect([line.querySelector(".s-bg-n")!.textContent, line.querySelector(".s-bg")!.getAttribute("aria-label")]).toEqual(["2", tt("bg.rowMark", { count: 2 })]);
    const none = W.render(<Mark args={[{ id: "99" }]} />).container;
    expect(none.childNodes.length).toBe(0);
    await act(async () => { S.openBg("session"); });
    expect([S.panel.getState().open, S.panel.getState().view]).toEqual([true, "session"]);
    close();
    act(() => { page.fns.get("sessionClose")!("5"); });
    page.current = "";
    act(() => { S.bg.setState({}); });
    expect(S.pillCount(S.bg.getState(), "")).toBe(0);
    page.current = "5";
  });

  test("the panel: a layer, Close focused; the session's rows (tone, command, meta, Stop; Stage 12.4a: the output's last two lines, live); a choice shows the output, its pieces appended live, a gap read again; Stop posts", async () => {
    act(() => { page.fns.get("state")!({ background: { running: 1, tasks: [task("a")] } }); });
    const held = holdApi((p) => (p === "/api/sessions/5/background" ? { tasks: [{ ...task("a"), tail: ["old 1", "old 2"] }], enabled: true, limit: 4 } : undefined));
    const tail = () => [...document.querySelectorAll("#bg-list .bg-row-tail > span")].map((s) => s.textContent);
    await act(async () => { S.openBg("session"); });
    await waitFor(() => expect(document.activeElement?.id).toBe("bg-close"));
    expect([page.layers.map(([k]) => k), app.inert, q("#bg-list .bg-row").dataset.tone, q("#bg-list .bg-row-cmd").textContent]).toEqual([["background"], true, "running", "cmd a"]);
    expect([q("#bg-list .bg-row-meta").textContent!.includes("pid 42"), tail()]).toEqual([true, ["old 1", "old 2"]]);
    await act(async () => { q("#bg-list .bg-row-main").click(); });
    expect([held.at(-1)!.path, $("bg-out").hidden, q("#bg-pre").textContent]).toEqual(["/api/sessions/5/background/a", false, tt("bg.loading")]);
    // a piece while it reads: kept, applied after
    act(() => { page.sseFns.get("bg-output")!(ev({ id: "5", task: "a", from: 6, to: 12, text: "tick2\n" })); });
    await act(async () => { held.at(-1)!.go({ from: 0, to: 6, text: "tick1\n" }); });
    expect([q("#bg-pre").textContent, $("bg-panel").dataset.detail]).toEqual(["tick1\ntick2\n", "1"]);
    act(() => { page.sseFns.get("bg-output")!(ev({ id: "5", task: "a", from: 12, to: 18, text: "tick3\n" })); });
    // the row's preview follows its pieces (a list's last line taken as whole)
    expect([q("#bg-pre").textContent, tail()]).toEqual(["tick1\ntick2\ntick3\n", ["tick2", "tick3"]]);
    // (its lines: a line a carriage return rewrote as it shows last, blank ones skipped, 300 characters at most)
    const { bgPreviewLines } = await import("../web/features/background/BgBody.tsx");
    expect([bgPreviewLines("a\nb\r50%\r100%\n\n  \n"), bgPreviewLines(""), bgPreviewLines("x".repeat(400))[0]!.length]).toEqual([["a", "100%"], [], 300]);
    // another task's piece: nothing; a gap: read again from the end
    act(() => { page.sseFns.get("bg-output")!(ev({ id: "5", task: "z", from: 18, to: 20, text: "xx" })); });
    act(() => { page.sseFns.get("bg-output")!(ev({ id: "5", task: "a", from: 30, to: 36, text: "tick9\n" })); });
    expect(held.at(-1)!.path).toBe("/api/sessions/5/background/a?from=18");
    await act(async () => { held.at(-1)!.go({ from: 18, to: 24, text: "tick4\n" }); });
    expect(q("#bg-pre").textContent).toBe("tick1\ntick2\ntick3\ntick4\n");
    // Copy, Stop
    await act(async () => { q("#bg-panel .bg-copy").click(); });
    expect([page.copied.at(-1), q("#bg-panel .bg-copy span").textContent]).toEqual(["tick1\ntick2\ntick3\ntick4\n", tt("code.copied")]);
    await act(async () => { $("bg-out-stop").click(); });
    expect(held.at(-1)).toMatchObject({ path: "/api/sessions/5/background/stop", body: { id: "a" } });
    await act(async () => { held.at(-1)!.go({}); });
    expect($("bg-msg").textContent).toBe(tt("bg.stopped"));
    // Back (the phone's) to the list: its first row focused
    await act(async () => { q("#bg-panel .bg-back").click(); });
    expect([$("bg-out").hidden, document.activeElement, $("bg-panel").dataset.detail]).toEqual([true, q("#bg-list .bg-row-main"), ""]);
    await act(async () => { $("bg-panel").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([$("bg-panel").hidden, app.inert, page.layers.length]).toEqual([true, false, 0]);
  });

  test("(Stage 11.6c, RV2 #9) the session's list asked before a newer state, landing after it: the state's tasks stay (Stage 12.4a: its rows' previews taken)", async () => {
    act(() => { page.fns.get("state")!({ background: { running: 1, tasks: [task("a")] } }); });
    const held = holdApi();
    await act(async () => { S.openBg("session"); });
    await waitFor(() => expect(held.some((x) => x.path === "/api/sessions/5/background")).toBe(true));
    act(() => { page.fns.get("state")!({ background: { running: 0, tasks: [task("a", { status: "done" })] } }); });
    await act(async () => { held.find((x) => x.path === "/api/sessions/5/background")!.go({ tasks: [{ ...task("a"), tail: ["last"] }], enabled: true, limit: 4 }); });
    expect([S.panel.getState().tasks.map((k) => k.status), S.bg.getState().info, [...document.querySelectorAll("#bg-list .bg-row-tail > span")].map((s) => s.textContent)]).toEqual([["done"], { enabled: true, limit: 4 }, ["last"]]);
    close();
  });

  test("Running now: every session's running tasks with their session; a tap opens that session's task (the session opened first, the task chosen when it opens)", async () => {
    const held = holdApi((p) => (p === "/api/background" ? { enabled: true, limit: 4, running: [task("b", { sessionId: "6" })] } : undefined));
    await act(async () => { S.openBg("all"); });
    await waitFor(() => expect(q("#bg-list .bg-row-cmd")?.textContent).toBe("cmd b"));
    expect([q('#bg-panel [data-bg-view="all"]').getAttribute("aria-pressed"), q("#bg-list .bg-row-meta").textContent!.endsWith("six")]).toEqual(["true", true]);
    await act(async () => { q("#bg-list .bg-row-main").click(); });
    expect(page.log.at(-1)).toEqual(["openSession", "6"]);
    page.current = "6";
    await act(async () => { page.fns.get("sessionOpen")!("6"); });
    expect([S.panel.getState().view, S.panel.getState().selected, held.some((h) => h.path === "/api/sessions/6/background/b")]).toEqual(["session", "b", true]);
    page.current = "5";
    close();
  });

  test("the transcript card (a row view): a fold card, open (how it ended, how long, the output as text, Output and Copy), folded by hand kept by key; tasks that ended together: a box with the title line, the card names the entry", async () => {
    const col = document.createElement("div");
    document.body.append(col);
    const rows = (list: [string, any][]) => list.map(([key, item]) => ({ key, item: { type: "background", ...item }, sig: JSON.stringify(item) }));
    const draw = (list: [string, any][]) => createElement(KeyedRows, { container: col, rows: rows(list), views: (it: any) => transcriptView(it.type) });
    const first: [string, any][] = [["b1", { command: "make <b>", status: "exited", exitCode: 2, ms: 1500, output: "<i>end</i>", task: "t1", at: Date.now(), entryId: 7 }]];
    const r = W.render(draw(first), { container: document.createElement("div") });
    await W.waitFor(() => expect(col.firstElementChild).not.toBeNull()); // (Stage 12.1e: the row view is a lazy chunk)
    const one = col.firstElementChild as HTMLDetailsElement & { __item?: any };
    expect([one.tagName, one.className, one.dataset.status, one.open, one.dataset.key, one.dataset.eid, one.dataset.itype, one.__item.task]).toEqual(["DETAILS", "tool bg-card", "error", true, "b1", "7", "background", "t1"]);
    expect([one.querySelector("summary .target")!.textContent, one.querySelector(".badge")!.className, one.querySelector(".term")!.textContent, one.querySelector("b, i")]).toEqual(["make <b>", "badge st-fail", "<i>end</i>", null]);
    expect(one.querySelector("time.msg-time")).not.toBeNull();
    await act(async () => { (one.querySelector(".bg-card-copy") as HTMLElement).click(); });
    expect(page.copied.at(-1)).toBe("<i>end</i>");
    holdApi(() => ({ tasks: [], enabled: true, limit: 4 }));
    await act(async () => { (one.querySelector(".bg-card-open") as HTMLElement).click(); });
    expect([S.panel.getState().open, S.panel.getState().selected]).toEqual([true, "t1"]);
    close();
    // folded by hand: kept through a new state (its row's key)
    act(() => { stores().session.setState({ sid: "5" }); one.open = false; one.dispatchEvent(new Event("toggle")); });
    act(() => { r.rerender(draw([["b1", { ...first[0]![1], ms: 1600 }]])); });
    expect([col.firstElementChild === one, one.open, one.dataset.user]).toEqual([true, false, "1"]);
    act(() => { r.rerender(draw([...first, ["b2", { command: "a", status: "exited", exitCode: 0, group: 2, gi: 0, groupFailed: 1, output: "a", entryId: 8 }], ["b3", { command: "b", status: "exited", exitCode: 1, group: 2, gi: 1, output: "b" }]])); });
    const box = col.children[1] as HTMLElement, card = box.lastElementChild as HTMLElement;
    expect([box.className, box.dataset.key, box.dataset.eid, box.firstElementChild!.className, box.querySelector(".bg-group-title")!.textContent, box.querySelector(".bg-group-head .badge")!.textContent, card.className, card.dataset.eid])
      .toEqual(["bg-group", "b2", undefined, "bg-group-head", tt("bg.groupHead", { count: 2 }), tt("bg.groupFailed", { count: 1 }), "tool bg-card bg-grouped bg-group-first", "8"]);
    expect([col.children[2]!.className, (col.children[2] as HTMLElement).dataset.key]).toEqual(["tool bg-card bg-grouped bg-group-last", "b3"]);
    r.unmount();
    col.remove();
  });

  test("Settings > Extensions: the background card's limit (extCard), a step saves and the card is drawn again; another switch's card: nothing", async () => {
    act(() => { S.bg.setState({ info: { enabled: true, limit: 4, heavy: 1 } }); });
    const card = document.createElement("section");
    page.fns.get("extCard")!({ id: "pip" }, card);
    expect(card.childNodes.length).toBe(0);
    page.fns.get("extCard")!({ id: "background" }, card);
    expect([card.querySelector(".bg-limit-n")!.textContent, [...card.querySelectorAll<HTMLButtonElement>(".bg-limit-step")].map((b) => [b.dataset.bgStep, b.disabled])]).toEqual(["4", [["-1", false], ["1", false]]]);
    let redrawn = 0;
    const off = EXT.onRedraw(() => { redrawn++; }); // (Stage 8.9g: web/features/extensions imported, was PiaynBridge.provided.extensionsRedraw)
    act(() => { stores().ui.setState({ page: "settings", settingsTab: "extensions" }); });
    const held = holdApi(() => ({ limit: 5 }));
    await act(async () => { (card.querySelector('.bg-limit-step[data-bg-step="1"]') as HTMLElement).click(); });
    await waitFor(() => expect(redrawn).toBe(1));
    expect(S.bg.getState().info.limit).toBe(5);
    // (Stage 10.9g, D542) the heavy tasks at once: its own stepper after the limit's (1 is its least)
    expect([[...card.children].map((n) => n.className), card.querySelector(".bg-heavy-n")!.textContent, [...card.querySelectorAll<HTMLButtonElement>(".bg-heavy-step")].map((b) => [b.dataset.bgStep, b.disabled])])
      .toEqual([["bg-limit", "bg-heavy"], "1", [["-1", true], ["1", false]]]);
    const held2 = holdApi(() => ({ heavy: 2 }));
    await act(async () => { (card.querySelector('.bg-heavy-step[data-bg-step="1"]') as HTMLElement).click(); });
    await waitFor(() => expect(S.bg.getState().info.heavy).toBe(2));
    void held, held2;
    off();
  });

  test("a language switch redraws the panel (no relocalize handler); no vanilla fragment; text only", async () => {
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); page.fns.get("state")!({ background: { running: 1, tasks: [task("a")] } }); });
      holdApi(() => ({ tasks: [task("a")], enabled: true, limit: 4 }));
      await act(async () => { S.openBg("session"); });
      expect(q('#bg-panel [data-bg-view="all"]').textContent).toBe(tt("bg.viewAll"));
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect(q("#bg-title .bg-title-text").textContent).toBe(tt("bg.title"));
      close();
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
    expect(existsSync(join(ROOT, "public/app.d/background.js"))).toBe(false);
    // (Stage 11.7d, D585: parsed — names and property chains, comments never count)
    const n = names(tsFiles("web/features/background"));
    expect(["innerHTML", "insertAdjacentHTML", "dangerouslySetInnerHTML", "fillMarkdown"].filter((w) => n.ids.has(w))).toEqual([]);
    expect([...n.chains].filter((c) => /\.style$/.test(c))).toEqual([]);
  });
});
