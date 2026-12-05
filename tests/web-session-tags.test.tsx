// Session tags (Stage 3.8h, D151; React since Stage 8.5e: web/features/session-tags) in happy-dom over the page's list
// store and a stand-in vanilla hub: the registrations at app.d/session-tags.js's numbers, the switch (event, GET, a late
// GET's answer left out), a row's chips, the filter button and strip, the list's filter, `event: tags`, the editor in the
// shared context dialog, a new session's tags. Replaces tests/ui-session-tags.test.ts's source checks of
// app.d/session-tags.js (registrations, the chip's tap, the editor's dialog). The lib's rules stay in that file.
// Chrome: tests/e2e.d/session-tags.ts. Run: bun test tests/web-session-tags.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, fireEvent, render } = W;
const g = globalThis as any;
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const slot = document.createElement("span"), strip = document.createElement("div"), app = document.createElement("div");
slot.id = "tag-filter-slot"; strip.id = "tag-filter"; strip.hidden = true; app.id = "app";
document.body.append(slot, strip, app);

const App = g.PiaynLib.hookRegistry(["sessionMenu", "launcher", "sessionFilter", "sessionCreated"]);
const rec = { sse: [] as [string, string, number, (e: any) => void][], drawn: 0, refreshed: 0, dialogs: [] as any[], redrawn: 0, notices: [] as string[] };
let switches: unknown = { extensions: [{ id: "session-tags", on: true }] };
let switchesGate: Promise<void> | null = null;
const V: Record<string, any> = {
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a),
  onSse: (event: string, fn: (e: any) => void, o: { stream: string; order: number }) => rec.sse.push([event, o.stream, o.order, fn]),
  renderSessions: () => { rec.drawn++; }, refreshSessions: async () => { rec.refreshed++; }, leaveSettings: () => {},
  openCtxDialog: (o: unknown) => rec.dialogs.push(o), renderCtxDialog: () => { rec.redrawn++; }, sessionName: (id: string) => `name ${id}`,
  notice: (m: () => string) => rec.notices.push(m()),
};
setPage(V);
const { pageStores, setStores, listInitial } = await import("../web/core/store.ts");
const { pageList } = await import("../web/core/list.ts");
const asked: [string, unknown][] = [];
let answers: Record<string, unknown> = {};
pageList({ api: async () => { throw new Error("HTTP 404"); }, storage: () => null as any });
const { setApi } = await import("../web/core/api.ts");
await act(async () => { await import("../web/features/session-tags/index.ts"); });
const S = await import("../web/features/session-tags/store.ts");
await import("../web/features/session-tags/edit.ts"); // (Stage 9.1g: the editor and the saves are its lazy chunk — here first, so they run now)
const { list: slotList } = await import("../web/core/slots.ts");
const { collect } = await import("../web/core/entries.ts");
const Chips = slotList<{ args: unknown[] }>("sessionRow").find((c) => c.order === 13)!.Component;

const btn = () => document.getElementById("tag-filter-btn") as HTMLButtonElement;
const ev = (name: string) => rec.sse.find(([e]) => e === name)![3];
const ROWS = () => [{ id: "1", title: "one", tags: ["ui", "bug"] }, { id: "2", title: "two", tags: ["api"] }, { id: "3", title: "three" }];

beforeEach(async () => {
  setStores(pageStores());
  // (Stage 8.9e, D438) the button and the strip: the places' parts, drawn into this page's hosts (rtl cleans up after each)
  await W.partsIn("tag-filter-slot", slot); await W.partsIn("tag-filter", strip);
  // (Stage 8.8r) the switches come through web/features/extensions extSwitches (GET /api/extensions), not in `asked`
  setApi(async (p: string, init?: RequestInit) => { if (p === "/api/extensions") { if (switchesGate) await switchesGate; return switches; } asked.push([p, init?.body ? JSON.parse(String(init.body)) : undefined]); if (p in answers) { const a = answers[p]; if (a instanceof Error) throw a; return a; } throw new Error("HTTP 404"); });
  act(() => { pageStores().list.setState({ ...listInitial(), sessions: ROWS() as any }); pageStores().session.setState({ sid: "1" }); S.resetTags(); });
  sessionStorage.clear();
  asked.length = 0; answers = {}; switchesGate = null;
  Object.assign(rec, { drawn: 0, refreshed: 0, dialogs: [], redrawn: 0, notices: [] });
});

describe("session tags (React)", () => {
  test("registered at app.d/session-tags.js's numbers; the button hidden until the switch is known on", () => {
    expect([App.orders("sessionFilter"), App.orders("sessionCreated"), App.orders("sessionMenu"), App.orders("launcher")]).toEqual([[13], [13], [13], [63]]);
    expect(rec.sse.map(([e, s, o]) => `${e} ${s} ${o}`)).toEqual(["tags both 143", "extensions both 123", "open both 133"]);
    expect([btn().hidden, strip.hidden, strip.childElementCount]).toEqual([true, true, 0]);
  });

  test("the switch: an event, a stream's open (GET /api/extensions); a GET answered after a newer event is left out", async () => {
    await act(() => { ev("extensions")({ data: JSON.stringify({ extensions: [{ id: "session-tags", on: true }] }) }); });
    expect([S.tags.getState().on, btn().hidden, btn().getAttribute("aria-label"), rec.drawn, rec.refreshed]).toEqual([true, false, T("tags.filter"), 1, 0]);
    let open!: () => void;
    switchesGate = new Promise((r) => { open = r; });
    switches = { extensions: [{ id: "session-tags", on: false }] };
    const late = ev("open")({});
    await act(() => { ev("extensions")({ data: JSON.stringify({ extensions: [{ id: "session-tags", on: true }] }) }); });
    await act(async () => { open(); await late; });
    expect(S.tags.getState().on).toBe(true); // (the GET was asked before the event)
    await act(async () => { await ev("open")({}); });
    // a change after the first value brings the list again (its rows gain or lose their tags)
    expect([S.tags.getState().on, btn().hidden, rec.refreshed]).toEqual([false, true, 1]);
  });

  test("a row's chips: one per tag, chosen ones marked; a tap filters (stored for the tab) without opening the session", async () => {
    await act(() => { S.tags.setState({ on: true }); });
    let opened = 0;
    const r = render(<a href="#1" onClick={() => { opened++; }}><Chips args={[ROWS()[0]]} /></a>);
    const chips = [...r.container.querySelectorAll(".s-tags .s-tag")];
    expect(chips.map((c) => [c.textContent, c.className, c.getAttribute("title")])).toEqual([["ui", "s-tag", T("tags.chipOn", { tag: "ui" })], ["bug", "s-tag", T("tags.chipOn", { tag: "bug" })]]);
    await act(() => { fireEvent.click(chips[1]!); });
    expect([opened, S.tags.getState().filter, JSON.parse(sessionStorage.getItem("piayn.tagFilter")!), rec.drawn, r.container.querySelector(".s-tag.on")!.textContent]).toEqual([0, ["bug"], ["bug"], 1, "bug"]);
    expect([btn().dataset.state, btn().querySelector("#tag-filter-count")!.textContent, btn().getAttribute("aria-label")]).toEqual(["on", "1", T("tags.filterOn", { count: 1 })]);
    // the list's filter: the sessions with every chosen tag; none while off
    const keep = App.first("sessionFilter");
    expect(ROWS().filter(keep).map((s) => s.id)).toEqual(["1"]);
    await act(() => { S.tags.setState({ on: false }); });
    expect([App.first("sessionFilter"), render(<Chips args={[ROWS()[0]]} />).container.childElementCount]).toEqual([undefined, 0]);
  });

  test("the strip: the button opens it; every tag the lists hold and the chosen ones, sorted; Clear; #tag-filter's hidden follows", async () => {
    await act(() => { S.tags.setState({ on: true, filter: ["old"] }); });
    expect(strip.hidden).toBe(true);
    await act(() => { fireEvent.click(btn()); });
    expect([strip.hidden, btn().getAttribute("aria-expanded"), strip.getAttribute("aria-label")]).toEqual([false, "true", T("tags.filterGroup")]);
    expect([...strip.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["api", "false"], ["bug", "false"], ["old", "true"], ["ui", "false"], [T("tags.clear"), null]]);
    await act(() => { fireEvent.click(strip.querySelector('[data-tag="api"]')!); });
    expect(S.tags.getState().filter).toEqual(["old", "api"]);
    await act(() => { fireEvent.click(strip.querySelector(".tag-clear")!); });
    expect([S.tags.getState().filter, document.activeElement === btn(), strip.querySelector(".tag-clear")]).toEqual([[], true, null]);
    await act(() => { pageStores().list.setState({ sessions: [] }); });
    expect(strip.textContent).toBe(T("tags.none"));
    await act(() => { fireEvent.click(btn()); });
    expect([strip.hidden, strip.childElementCount]).toEqual([true, 0]);
  });

  test("`event: tags`: the rows follow (kept for a list on its way); none while off", async () => {
    await act(() => { ev("tags")({ data: JSON.stringify({ id: "3", tags: ["new"] }) }); });
    expect([(pageList().knownSessions()[2] as any).tags, rec.drawn]).toEqual([undefined, 0]);
    await act(() => { S.tags.setState({ on: true }); ev("tags")({ data: JSON.stringify({ id: "3", tags: ["new", 5] }) }); });
    expect([(pageList().knownSessions()[2] as any).tags, rec.drawn]).toEqual([["new"], 1]);
    await act(() => { ev("tags")({ data: JSON.stringify({ id: "1", tags: [] }) }); });
    expect("tags" in (pageList().knownSessions()[0] as any)).toBe(false);
  });

  test("Edit tags: the menu's entry (a listed session, the switch on) and the launcher's open the context dialog; Remove; Save posts the whole list", async () => {
    expect((collect("sessionMenu", { id: "1" }) as any[])[0].hidden).toBe(true);
    await act(() => { S.tags.setState({ on: true }); });
    const [entry] = collect("sessionMenu", { id: "1" }) as any[];
    expect([entry.act, entry.hidden, (collect("sessionMenu", { id: "99" }) as any[])[0].hidden]).toEqual(["tags", false, true]);
    expect(collect("launcher").map((e) => e.label)).toEqual([T("tags.launcher")]);
    entry.run({ id: "1" });
    const o = rec.dialogs[0];
    expect([o.title(), o.tags, o.list().map((li: HTMLElement) => li.querySelector(".s-tag")!.textContent)]).toEqual([T("tags.title", { title: "name 1" }), ["ui", "bug"], ["ui", "bug"]]);
    o.list()[0].querySelector(".tags-remove").click();
    expect([o.tags, rec.redrawn]).toEqual([["bug"], 1]);
    const bad = await o.submit("x".repeat(300)); // (a name too long: said before a request)
    expect([typeof bad, asked.length]).toEqual(["function", 0]);
    answers["/api/sessions/1/tags"] = { tags: ["bug", "ux"] };
    await act(async () => { expect(await o.submit("ux")).toBeUndefined(); });
    expect([asked.at(-1), (pageList().knownSessions()[0] as any).tags, rec.drawn]).toEqual([["/api/sessions/1/tags", { tags: ["bug", "ux"] }], ["bug", "ux"], 1]);
    answers["/api/sessions/1/tags"] = Object.assign(new Error("nope"), { code: "bad_tags" });
    expect(typeof (await o.submit(""))).toBe("function");
  });

  test("a session this tab made while the filter is on gets the chosen tags, then the lists again; off: nothing", async () => {
    App.emit("sessionCreated", "7");
    expect(asked).toEqual([]);
    await act(() => { S.tags.setState({ on: true, filter: ["ui"] }); });
    answers["/api/sessions/7/tags"] = { tags: ["ui"] };
    await act(async () => { App.emit("sessionCreated", "7"); for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
    expect([asked, rec.refreshed]).toEqual([[["/api/sessions/7/tags", { tags: ["ui"] }]], 1]);
  });
});
