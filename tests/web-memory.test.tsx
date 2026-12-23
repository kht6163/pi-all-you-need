// related: whole-tree web/features/memory/
// Memory as React (Stage 3.1b, 3.2f, 5.5r; React since Stage 8.2e): web/features/memory in happy-dom with a fake api
// and a fake vanilla hub (App.on / App.onSse capture, the open session, the projects). Replaces
// tests/ui-memory.test.ts's index.html, "registrations, one line each" and "loads the counts then the project's notes"
// tests and tests/ui-memory-call.test.ts's "registrations (orders ending in 3), requests ..." test (source regexes of
// app.d/memory.js). tests/e2e.d/memory-call.ts and tests/e2e.test.ts's memory step drive it in Chrome.
// Run: bun test tests/web-memory.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { htmlSource, settingsTabIcon, settingsTabs } from "./helpers/source.ts";
import { names, tsFiles } from "./helpers/ast-names.ts";
import { cssSelectors, cssValues } from "./helpers/css-rules.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage, pageOwn } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const regs: [string, number, (...a: any[]) => unknown][] = [];
const sses: [string, number, string, (ev: any) => unknown][] = [];
let did: string[] = [];
let session = "7", projectId = "p1";
const PROJECTS = [{ id: "p1", name: "one", path: "/w/one" }, { id: "p2", name: "two", path: "/w/two" }];
await standInPage({
  on: (h: string, fn: any, o: number) => regs.push([h, o, fn]),
  onSse: (e: string, fn: any, o: { stream: string; order: number }) => sses.push([e, o.order, o.stream, fn]),
  currentSession: () => session, currentProjectId: () => projectId, projects: () => PROJECTS, loadProjects: async () => {},
  openSettings: (tab: string) => did.push(`settings:${tab}`),
  confirmDanger: async (o: any) => { did.push(`confirm:${o.title()}`); return true; },
  extEventBody: (ev: any) => JSON.parse(ev.data),
});
await import("../web/features/memory/index.ts");
const { default: MemoryPane } = await import("../web/features/memory/MemoryPane.tsx");
const C = await import("../web/features/memory/calls.ts");
const T = await import("../web/features/memory/tab.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { domUnmountAll } = await import("../web/core/dom-root.ts");
// the call parts have roots of their own (web/core/dom-root.ts, not Testing Library): gone after each test, before happy-dom goes
afterEach(() => { act(() => domUnmountAll()); });
const handler = (h: string, o: number) => regs.find(([x, y]) => x === h && y === o)![2];

type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let notes: Record<string, any[]> = {};
let failNext: Error | null = null;
const view = (pid: string) => ({ projectId: pid, enabled: true, limits: { text: 300, approved: 50 }, notes: notes[pid] ?? [] });
const note = (id: number, status: string, text: string, o: Record<string, unknown> = {}) => ({ id, status, text, createdAt: 1_700_000_000_000, source: status === "pending" ? "agent" : "user", ...o });

beforeEach(() => {
  calls = []; did = []; failNext = null; session = "7"; projectId = "p1";
  notes = { p1: [note(1, "pending", "proposed one"), note(2, "approved", "kept one")], p2: [] };
  T.mem.setState(T.initial());
  C.resetCalls();
  C.memUi.setState({ rev: 0, chip: null, sig: "", changes: 0, sigPid: "" });
  (pageOwn() as any).api = undefined;
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (failNext && c.method !== "GET") { const e = failNext; failNext = null; throw e; }
    if (path === "/api/memory") return { projects: [{ id: "p1", pending: 1, approved: 1 }, { id: "p2", pending: 0, approved: 0 }] };
    const m = /^\/api\/memory\/(p\d)(?:\/(\d+))?$/.exec(path);
    if (!m) throw new Error("HTTP 404");
    const pid = m[1]!, id = Number(m[2]);
    if (c.method === "POST" && !id) notes[pid]!.push(note(9, "approved", c.body.text));
    if (c.method === "POST" && id && c.body.action === "approve") notes[pid] = notes[pid]!.map((n) => (n.id === id ? { ...n, status: "approved" } : n));
    if (c.method === "POST" && id && c.body.action === "edit") notes[pid] = notes[pid]!.map((n) => (n.id === id ? { ...n, text: c.body.text } : n));
    if (c.method === "DELETE") notes[pid] = notes[pid]!.filter((n) => n.id !== id);
    return view(pid);
  });
});

const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
async function pane() {
  const host = document.createElement("section");
  host.id = "st-memory";
  document.body.append(host);
  render(<MemoryPane />, { container: host });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "memory", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q("#sme-list .sme-group")).toBe(true));
}

describe("Stage 8.2e: memory (React)", () => {
  test("index.html: the tab before general, an empty panel; the hub's hooks at memory.js's orders; CSS kept", () => {
    expect(settingsTabIcon("memory")).toBe("lightbulb"); // (Stage 8.7g, D426: the settings dialog draws the tab, web/features/settings/Frame.tsx)
    expect(settingsTabs().indexOf("memory")).toBeLessThan(settingsTabs().indexOf("general"));
    expect(new DOMParser().parseFromString(htmlSource(), "text/html").getElementById("st-memory")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    // (Stage 8.9g, D438: the pill is a part of place topbar.afterSched, right after #sched-chip: the pill test below)
    expect(regs.map(([h, o]) => `${h} ${o}`).sort()).toEqual(["headMenu 22", "sessionClose 157", "sessionOpen 193", "sessionOpen 195", "state 155", "toolCard 53"]);
    expect(sses.map(([e, o, s]) => `${e} ${o} ${s}`)).toEqual(["extensions 83 both"]);
    // (Stage 11.7d, D585) the stylesheet as the browser parses it
    expect(["margin", "white-space", "overflow-wrap"].map((p) => cssValues(null, ".sme-text", p))).toEqual([["0px"], ["pre-wrap"], ["anywhere"]]);
    expect([cssValues(null, ".mem-call", "display"), cssValues(null, ".mem-call-host", "display")]).toEqual([["flex"], ["contents"]]);
    expect(cssSelectors().filter((s) => /^\.mem-call-badge\[data-state="?waiting"?\]$/.test(s)).length).toBe(1);
    // the attribution is a comment: its text is the check (stays text, counted in lint-source-text.caps.json)
    const src = readdirSync(join(ROOT, "web/features/memory")).map((f) => readFileSync(join(ROOT, "web/features/memory", f), "utf8")).join("\n");
    expect(src.includes("adapted from pi-pocket (MIT)")).toBe(true);
    // parsed: property chains, calls, names (comments never count)
    const n = names(tsFiles("web/features/memory"));
    expect([[...n.chains].filter((c) => /\.style$/.test(c)), n.ids.has("innerHTML")]).toEqual([[], false]); // (a style attribute: tests/lint-web-dom.test.ts)
  });

  test("the tab: the counts, then the session's project's notes; the chooser with what waits; approve, edit (Ctrl+Enter), delete (asked), add", async () => {
    await pane();
    expect(calls.map((c) => c.path)).toEqual(["/api/memory", "/api/memory/p1"]);
    expect([...q<HTMLSelectElement>("#sme-project")!.options].map((o) => [o.value, o.textContent])).toEqual([["p1", W.I18N.t("mem.projectPending", { name: "one", count: 1 })], ["p2", "two"]]);
    expect([q('#sme-list .sme-pending[data-note="1"] .sme-text')!.textContent, q("#sme-add")!.hidden, q("#sme-off")!.hidden]).toEqual(["proposed one", false, true]);
    fireEvent.click(q('[data-note="1"] [data-mem-act="approve"]')!);
    await waitFor(() => expect(!!q('#sme-list .sme-approved[data-note="1"]')).toBe(true));
    expect([calls.at(-1)!.body, q("#sme-msg")!.textContent, document.activeElement?.getAttribute("data-mem-act")]).toEqual([{ action: "approve", expect: { text: "proposed one" } }, W.I18N.t("mem.approved.done"), "edit"]);
    // edit: the editor focused, Esc does not reach settings, Ctrl+Enter saves
    fireEvent.click(q('[data-note="2"] [data-mem-act="edit"]')!);
    await waitFor(() => expect(document.activeElement?.id).toBe("sme-edit-2"));
    fireEvent.change(q("#sme-edit-2")!, { target: { value: "kept two" } });
    fireEvent.keyDown(q("#sme-edit-2")!, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(q('[data-note="2"] .sme-text')?.textContent).toBe("kept two"));
    expect([calls.at(-1)!.body, document.activeElement?.getAttribute("data-mem-act")]).toEqual([{ action: "edit", text: "kept two" }, "edit"]);
    fireEvent.click(q('[data-note="2"] [data-mem-act="edit"]')!);
    await waitFor(() => expect(!!q("#sme-edit-2")).toBe(true));
    let outside = 0;
    document.body.addEventListener("keydown", () => outside++, { once: true });
    fireEvent.keyDown(q("#sme-edit-2")!, { key: "Escape" });
    await waitFor(() => expect([!!q("#sme-edit-2"), outside]).toEqual([false, 0]));
    // delete asks first; a failed change says why and keeps the focus on its button
    failNext = Object.assign(new Error("x"), { code: "bad_memory" });
    fireEvent.click(q('[data-note="2"] [data-mem-act="delete"]')!);
    await waitFor(() => expect(q("#sme-msg")!.className).toBe("pv-meta error"));
    expect([did, document.activeElement?.getAttribute("data-mem-act")]).toEqual([[`confirm:${W.I18N.t("mem.deleteTitle")}`], "delete"]);
    // add (an empty one says why first)
    fireEvent.submit(q("#sme-add")!);
    await waitFor(() => expect(q("#sme-msg")!.textContent).toBe(W.I18N.t("err.bad_memory")));
    fireEvent.change(q("#sme-add-text")!, { target: { value: "mine" } });
    fireEvent.keyDown(q("#sme-add-text")!, { key: "Enter", metaKey: true });
    await waitFor(() => expect(q<HTMLTextAreaElement>("#sme-add-text")!.value).toBe(""));
    expect([calls.at(-1)!.path, calls.at(-1)!.body, document.activeElement?.id]).toEqual(["/api/memory/p1", { text: "mine" }, "sme-add-text"]);
    // another project
    fireEvent.change(q("#sme-project")!, { target: { value: "p2" } });
    await waitFor(() => expect(q("#sme-list .sme-empty")?.textContent).toBe(W.I18N.t("mem.pendingNone")));
    expect(calls.at(-1)!.path).toBe("/api/memory/p2");
  });

  test("the pill: the state's memory while a session is open; it opens the tab on that project; the signature loads the shown tab again (not while editing); the switch's banner", async () => {
    await W.shell(); // (Stage 8.9g, D438: the pill is a part of place topbar.afterSched, right after #sched-chip)
    act(() => { handler("state", 155)({ memory: { projectId: "p2", pending: 2, approved: 0, rev: 1 } }); });
    const chip = q<HTMLButtonElement>("#mem-chip")!;
    expect([chip.previousElementSibling?.id, chip.className]).toEqual(["sched-chip", "pill mem-chip"]);
    await waitFor(() => expect(chip.hidden).toBe(false));
    expect([q(".mem-chip-text")!.textContent, chip.getAttribute("aria-label")]).toEqual([W.I18N.t("mem.chip", { count: 2 }), W.I18N.t("mem.chipTitle", { count: 2 })]);
    fireEvent.click(chip);
    expect([did, C.openWant.pid]).toEqual([["settings:memory"], "p2"]);
    act(() => { handler("sessionOpen", 195)(); });
    await waitFor(() => expect(chip.hidden).toBe(true));
    // the tab shows p1: a change of p1's signature loads it again; another project's does not
    projectId = "p1";
    C.openWant.pid = ""; C.openWant.n++; C.tabLink.open?.(); // (a plain opening)
    await pane();
    const loads = () => calls.filter((c) => c.path === "/api/memory").length;
    const n = loads();
    act(() => { handler("state", 155)({ memory: { projectId: "p1", pending: 1, approved: 1, rev: 2 } }); });
    await waitFor(() => expect(loads()).toBe(n + 1));
    act(() => { handler("state", 155)({ memory: { projectId: "p2", pending: 0, approved: 0, rev: 2 } }); });
    fireEvent.click(q('[data-note="2"] [data-mem-act="edit"]')!);
    act(() => { handler("state", 155)({ memory: { projectId: "p1", pending: 1, approved: 1, rev: 3 } }); });
    await new Promise((r) => setTimeout(r, 20));
    expect(loads()).toBe(n + 1);
    // the "memory" switch off anywhere: the banner, no request
    const k = calls.length;
    act(() => { sses[0]![3]({ data: JSON.stringify({ extensions: [{ id: "memory", on: false }] }) }); });
    await waitFor(() => expect(q("#sme-off")!.hidden).toBe(false));
    expect(calls.length).toBe(k);
  });

  test("under the call: the proposal waits with Approve / Edit / Reject and opens the card; Approve keeps the focus on the line; the badge; a failed load is not tried again by itself", async () => {
    document.body.innerHTML = '<details class="tool"><summary><span>remember</span><svg class="chev"></svg></summary><div class="tool-body"></div></details>';
    const n = q<HTMLDetailsElement>("details.tool")!, body = q(".tool-body")!;
    const item = { id: "i1", name: "remember", memory: { id: 1, kind: "add", text: "proposed one" } };
    act(() => { handler("toolCard", 53)(n, item, body); });
    expect(n.dataset.memCall).toBe("1");
    await waitFor(() => expect(q(".mem-call")?.getAttribute("data-state")).toBe("waiting"));
    expect([n.open, [...document.querySelectorAll("[data-mem-call-act]")].map((b) => b.getAttribute("data-mem-call-act")), q(".mem-call-text")!.textContent, q("summary .mem-call-badge")!.textContent])
      .toEqual([true, ["approve", "edit", "reject"], "proposed one", W.I18N.t("mem.call.badge.waiting")]);
    expect(q("summary .mem-call-badge")!.nextElementSibling?.getAttribute("class")).toBe("chev");
    // fillTool rebuilt the summary and the body: the part and the badge come back
    q("summary")!.replaceChildren(document.createElement("span"));
    body.replaceChildren();
    act(() => { handler("toolCard", 53)(n, item, body); });
    await waitFor(() => expect([!!q(".tool-body > .mem-call-host > .mem-call"), !!q("summary .mem-call-badge")]).toEqual([true, true]));
    // Approve pressed from the keyboard: the line holds the focus while it is sent, and after
    const b = q<HTMLButtonElement>('[data-mem-call-act="approve"]')!;
    b.focus();
    let resolve!: () => void;
    const held = new Promise<void>((r) => { resolve = r; });
    const plain = (globalThis as any).fetch;
    setApi(async (path, init) => { calls.push({ path, method: init?.method ?? "GET", body: null }); if (init?.method === "POST") await held; notes.p1 = notes.p1!.map((x) => (x.id === 1 ? { ...x, status: "approved" } : x)); return view("p1"); });
    fireEvent.click(b);
    await waitFor(() => expect(document.activeElement?.tagName).toBe("SUMMARY"));
    expect(calls.at(-1)!.path).toBe("/api/memory/p1/1");
    resolve();
    await waitFor(() => expect(q(".mem-call")?.getAttribute("data-state")).toBe("approved"));
    expect([document.activeElement?.tagName, q("summary .mem-call-badge")!.textContent, q(".mem-call-outcome")!.textContent]).toEqual(["SUMMARY", W.I18N.t("mem.call.badge.approved"), W.I18N.t("mem.call.approved")]);
    (globalThis as any).fetch = plain;
    // (Stage 13.0k) the masking switch changed: the notes asked for again
    const { maskingChanged } = await import("../web/features/transcript/earlier.ts"), asked = calls.length;
    (pageOwn() as any).refreshSessions = async () => {};
    await act(async () => { maskingChanged(); });
    expect(calls.slice(asked).map((c) => [c.method, c.path])).toEqual([["GET", "/api/memory/p1"]]);
    await waitFor(() => expect(q(".mem-call")?.getAttribute("data-state")).toBe("approved"));
    // the notes cannot be fetched: one request, no loop from the part's own render; the next load brings it back
    let gets = 0;
    setApi(async () => { gets++; throw new TypeError("offline"); });
    act(() => { C.memCalls.notes = null; C.memCallsRender(); });
    await waitFor(() => expect([gets, C.memCalls.failed]).toEqual([1, true]));
    act(() => { C.memCallsRender(); });
    await new Promise((r) => setTimeout(r, 20));
    expect(gets).toBe(1);
    // Edit goes to the tab's editor
    setApi(async () => view("p1"));
    notes.p1 = [note(3, "pending", "third")];
    await act(() => C.memCallsLoad("p1"));
    const item3 = { id: "i3", name: "remember", memory: { id: 3, kind: "add" } };
    act(() => { handler("toolCard", 53)(n, item3, body); });
    await waitFor(() => expect(!!q('[data-mem-call-act="edit"]')).toBe(true));
    fireEvent.click(q('[data-mem-call-act="edit"]')!);
    expect([did.at(-1), C.openWant.pid, C.openWant.edit]).toEqual(["settings:memory", "p1", 3]);
    // another session: the cache starts again
    act(() => { handler("sessionOpen", 193)(); });
    expect([C.memCalls.pid, C.memCalls.notes]).toEqual(["", null]);
  });

  test("a project's menu: Memory opens the tab on that project", () => {
    const items: any[] = [];
    handler("headMenu", 22)({ item: (o: any) => items.push(o) });
    expect([items[0].act, items[0].icon, items[0].label]).toEqual(["memory", "lightbulb", "mem.open"]);
    items[0].run({ id: "p2" });
    expect([did, C.openWant.pid]).toEqual([["settings:memory"], "p2"]);
  });
});
