// The queue as React (Stage 8.6g; was app.js's queue block, index.html's #queue-row and public/app.d/held.js — the
// source pins of tests/ui-queue-modes.test.ts and tests/ui-held.test.ts went here): the queue bar's held group (Stage
// 5.0d, D263: count, View, Send / Edit / ×, Send all, aria-disabled in flight) and its send-mode row (Stage 3.8b, D145:
// shown while working or queued, Interrupt only while working, the pressed mode from the ui store, Cancel all); a queued
// message's part (Stage 3.8c, D146; 4.1g, D195: one row open at a time, Edit / Move / Interrupt asking once more within
// 4 s, aria-disabled in flight, Esc closes it back to its "…", a tap on the bubble, × withdraws). The browser flows:
// tests/e2e.d/queue-modes.ts, tests/e2e.d/held.ts. Run: bun test tests/web-queue.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, fireEvent, render } = W;
const g = globalThis as any;
const rec = { notices: [] as string[], modes: [] as string[], put: [] as unknown[][] };
setPage({
  notice: (m: () => string) => rec.notices.push(typeof m === "function" ? m() : m),
  setBusyMode: (m: string) => rec.modes.push(m), putInComposer: (sid: string, o: unknown) => rec.put.push([sid, o]),
  handlers: () => [],
});
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");
const { domUnmountAll } = await import("../web/core/dom-root.ts");
await import("../web/features/queue/index.ts");
const { QueueBar } = await import("../web/features/queue/QueueBar.tsx");
const Q = await import("../web/features/queue/store.ts");
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { itemView } = await import("../web/features/transcript/items.tsx");

const calls: [string, string, any][] = [];
let answer: (path: string) => unknown = () => ({});
function api() {
  setApi(async (path, init) => {
    calls.push([init?.method ?? "GET", path, init?.body ? JSON.parse(String(init.body)) : null]);
    const v = answer(path);
    if (v instanceof Error) throw v;
    return v;
  });
}
const tick = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
beforeEach(() => { act(() => { domUnmountAll(); }); Q.resetQueue(); calls.length = 0; rec.notices.length = 0; rec.modes.length = 0; rec.put.length = 0; answer = () => ({}); document.body.replaceChildren(); api(); });

function bar() {
  const host = document.createElement("div");
  host.id = "queue-bar";
  host.className = "queue-bar";
  document.body.append(host);
  render(<QueueBar />, { container: host });
  return { host, q: (sel: string) => host.querySelector<HTMLElement>(sel)! };
}

describe("the queue bar's row", () => {
  test("(Stage 9.9c, D466, Q5) only while something is queued: the count and Cancel all; no send-mode buttons (Settings > General's row)", async () => {
    act(() => { stores().session.setState({ sid: "s1", busy: true, queuedCount: 0 }); });
    const b = bar();
    expect([b.q("#queue-row").hidden, b.host.querySelectorAll(".seg, [data-mode]").length, b.host.firstElementChild!.id]).toEqual([true, 0, "held-group"]);
    await act(() => { stores().session.setState({ busy: false, queuedCount: 2 }); });
    expect([b.q("#queue-row").hidden, b.q("#queue-count").textContent, b.q("#withdraw-all").hidden]).toEqual([false, T("queue.count", { count: 2 }), false]);
    await act(async () => { fireEvent.click(b.q("#withdraw-all")); });
    await tick();
    expect([calls, rec.notices]).toEqual([[["DELETE", "/api/sessions/s1/queue", null]], []]);
  });
});

describe("the queue's chips in the composer (Stage 9.9c, D466, F13)", () => {
  test("a queued item is a chip in the form with its mode menu: \"After it ⌄\" / \"Now ⌄\", its words, x; the menu's radios move it, Esc closes back on its button, Interrupt asks once more; a report has no menu", async () => {
    const form = document.createElement("form");
    form.id = "form";
    document.body.append(form);
    const { QueueChips } = await import("../web/features/queue/Chips.tsx");
    render(<QueueChips />, { container: form });
    const items = [
      { type: "user", queued: true, id: "q1", mode: "followUp", text: "PR  description\ntoo" },
      { type: "user", queued: true, id: "q2", mode: "steer", text: "now this" },
      { type: "user", queued: true, mode: "report", text: "a report" },
      { type: "user", queued: true, id: "w1", mode: "write", text: "x" },
      { type: "user", text: "sent" },
    ];
    await act(() => { stores().session.setState({ sid: "s1", state: { items } as any }); });
    const chips = [...form.querySelectorAll<HTMLElement>(".q-chip")];
    expect(chips.map((c) => [c.querySelector(".q-mode")!.textContent, c.querySelector(".q-text")!.textContent, !!c.querySelector(".q-chip-x")])).toEqual([
      [T("queue.after"), "PR description too", true], [T("queue.now"), "now this", true], [T("queue.metaOther"), "a report", false]]);
    const mode = chips[0]!.querySelector<HTMLButtonElement>(".q-mode")!;
    expect([mode.getAttribute("aria-haspopup"), mode.getAttribute("aria-expanded")]).toEqual(["menu", "false"]);
    await act(async () => { fireEvent.click(mode); });
    const menu = chips[0]!.querySelector<HTMLElement>(".q-menu")!;
    expect([menu.getAttribute("role"), mode.getAttribute("aria-expanded"), [...menu.querySelectorAll<HTMLElement>("button")].map((x) => [x.dataset.to, x.getAttribute("aria-checked")])]).toEqual(["menu", "true", [["steer", "false"], ["followUp", "true"], ["interrupt", null], ["edit", null]]]);
    expect(document.activeElement === menu.querySelector('[data-to="followUp"]')).toBe(true);
    fireEvent.keyDown(menu, { key: "Escape" });
    await tick();
    expect([chips[0]!.querySelector(".q-menu"), document.activeElement === mode]).toEqual([null, true]);
    await act(async () => { fireEvent.click(mode); });
    await act(async () => { fireEvent.click(chips[0]!.querySelector('.q-menu [data-to="steer"]')!); });
    await tick();
    expect([calls.at(-1), chips[0]!.querySelector(".q-menu")]).toEqual([["POST", "/api/sessions/s1/queue/q1", { mode: "steer" }], null]);
    // Interrupt asks once more (the menu stays), the second tap sends it first
    await act(async () => { fireEvent.click(chips[1]!.querySelector(".q-mode")!); });
    const int = () => chips[1]!.querySelector<HTMLElement>('.q-menu [data-to="interrupt"]')!;
    await act(async () => { fireEvent.click(int()); });
    expect([int().textContent, int().dataset.armed, calls.length]).toEqual([T("queue.interruptConfirm"), "1", 1]);
    await act(async () => { fireEvent.click(int()); });
    await tick();
    expect(calls.at(-1)).toEqual(["POST", "/api/sessions/s1/queue/q2", { mode: "interrupt" }]);
    // x takes it out of the queue
    await act(async () => { fireEvent.click(chips[0]!.querySelector(".q-chip-x")!); });
    await tick();
    expect(calls.at(-1)).toEqual(["DELETE", "/api/sessions/s1/queue/q1", null]);
    await act(() => { stores().session.setState({ state: { items: [] } as any }); });
    expect(form.querySelectorAll(".q-chip").length).toBe(0);
  });
});

describe("the held group", () => {
  const HELD = [{ key: "12", mode: "followUp", text: "held   one\nmore", from: "person", editable: true }, { key: "13", mode: "steer", text: "two", from: "webhook", editable: false }];
  test("its first row: count, View lists who from, the mode, Send / Edit / ×; Edit into the composer; Send all; in flight aria-disabled (the focus stays); none left: hidden and folded", async () => {
    act(() => { stores().session.setState({ sid: "s1", state: { items: [], held: HELD } }); });
    const b = bar();
    expect([b.q("#held-group").hidden, b.q("#held-group").getAttribute("aria-label"), b.q("#held-count").textContent, b.q("#held-list").hidden]).toEqual([false, T("held.region"), T("held.count", { count: 2 }), true]);
    expect([b.q("#held-view").textContent, b.q("#held-view").getAttribute("aria-expanded"), b.q("#held-send-all").title]).toEqual([T("held.view"), "false", T("held.sendAllTitle")]);
    await act(() => { fireEvent.click(b.q("#held-view")); });
    const item = (k: string) => b.q(`.held-item[data-key="${k}"]`);
    expect([b.q("#held-view").textContent, b.q("#held-view").getAttribute("aria-expanded"), b.q("#held-list").hidden]).toEqual([T("held.hide"), "true", false]);
    expect([item("12").querySelector(".held-text")!.textContent, item("13").querySelector(".held-meta")!.textContent]).toEqual(["held one more", `${T("held.from.webhook")} · ${T("held.mode.steer")}`]);
    expect([[...item("12").querySelectorAll("button")].map((x) => (x as HTMLElement).dataset.hact), [...item("13").querySelectorAll("button")].map((x) => (x as HTMLElement).dataset.hact)]).toEqual([["send", "edit", "drop"], ["send", "drop"]]);
    expect([item("13").querySelector(".held-drop")!.textContent, (item("13").querySelector(".held-drop") as HTMLElement).title]).toEqual(["×", T("queue.withdraw")]);
    // Edit: its words into the composer; while it is on its way the buttons say so and keep the focus
    let release = () => {};
    answer = (p) => (p.endsWith("/held/12") ? new Promise((r) => { release = () => r({ text: "held one", attachments: [] }); }) : {});
    const edit = item("12").querySelector<HTMLElement>(".held-edit")!;
    edit.focus();
    await act(async () => { fireEvent.click(edit); });
    expect([edit.getAttribute("aria-disabled"), b.q("#held-send-all").getAttribute("aria-disabled"), document.activeElement === edit]).toEqual(["true", "true", true]);
    await act(async () => { fireEvent.click(item("13").querySelector(".held-send")!); }); // one request at a time
    await act(async () => { release(); });
    await tick();
    expect([calls, rec.put, edit.getAttribute("aria-disabled")]).toEqual([[["POST", "/api/sessions/s1/held/12", { mode: "edit" }]], [["s1", { text: "held one", attachments: [] }]], null]);
    answer = () => ({});
    await act(async () => { fireEvent.click(b.q("#held-send-all")); });
    await tick();
    await act(async () => { fireEvent.click(item("13").querySelector(".held-drop")!); });
    await tick();
    expect(calls.slice(1)).toEqual([["POST", "/api/sessions/s1/held", { action: "send" }], ["DELETE", "/api/sessions/s1/held/13", null]]);
    // a refusal says why
    answer = () => Object.assign(new Error("x"), { code: "held_gone" });
    await act(async () => { fireEvent.click(item("13").querySelector(".held-send")!); });
    await tick();
    expect(rec.notices).toEqual([T("held.failed", { error: g.PiaynLib.requestErrorText("held_gone", "x") })]);
    // none left: hidden, and the next ones start folded
    await act(() => { stores().session.setState({ state: { items: [] } }); });
    expect(b.q("#held-group").hidden).toBe(true);
    await act(() => { stores().session.setState({ state: { items: [], held: HELD } }); });
    expect([b.q("#held-group").hidden, b.q("#held-list").hidden]).toEqual([false, true]);
    // no session: hidden
    await act(() => { stores().session.setState({ sid: null }); });
    expect(b.q("#held-group").hidden).toBe(true);
  });
});

// (Stage 8.6l) the log's queued user row (web/features/transcript items.tsx UserView) draws the part after its bubble
describe("a queued message's row and part", () => {
  /** A queued user row as the log draws it: its bubble, then the part; again(item): the next state's. */
  function bubble(item: Record<string, unknown>) {
    const col = document.createElement("div");
    document.body.append(col);
    const rows = (it: Record<string, unknown>) => [{ key: `q:${it.id ?? "x"}`, item: { type: "user", ...it }, sig: JSON.stringify(it) }];
    const r = render(<KeyedRows container={col} rows={rows(item)} views={itemView} />, { container: document.createElement("div") });
    const n = col.firstElementChild as HTMLElement;
    const bub = n.querySelector<HTMLElement>(":scope > .bubble")!;
    const q = (sel: string) => n.querySelector<HTMLElement>(sel);
    return { n, bub, q, act: (k: string) => q(`.q-act[data-qkey="${k}"]`)!, again: (it: Record<string, unknown>) => act(() => { r.rerender(<KeyedRows container={col} rows={rows(it)} views={itemView} />); }) };
  }
  test("the row: msg-user queued, its bubble, no time, Edit / Resend or entry marks; the part after the bubble; __text for ↑", () => {
    act(() => { stores().session.setState({ sid: "s1" }); });
    const a = bubble({ id: "q1", mode: "followUp", queued: true, text: "m1", entryId: 4, at: 1 });
    expect([a.n.className, a.n.dataset.key, a.n.dataset.eid, a.bub.textContent, a.q("time"), a.q(".user-actions"), (a.n as any).__text]).toEqual(["msg-user queued", "q:q1", undefined, "m1", null, null, "m1"]);
    expect([...a.n.children].map((c) => c.className)).toEqual(["bubble", "q-meta"]);
  });
  test("a new state (its mode moved) keeps the same nodes: the focused control keeps the focus", async () => {
    act(() => { stores().session.setState({ sid: "s1" }); });
    const a = bubble({ id: "q1", mode: "followUp", queued: true, text: "m1" });
    await act(() => { fireEvent.click(a.q(".q-more")!); });
    const mv = a.act("move");
    mv.focus();
    a.again({ id: "q1", mode: "steer", queued: true, text: "m1" });
    expect([a.act("move") === mv, document.activeElement === mv, mv.textContent, a.q(".q-meta span")!.textContent]).toEqual([true, true, T("queue.toFollowUp"), T("queue.metaSteer")]);
  });
  test("its mode; a movable one's … opens the row (one at a time), Esc closes it back to its …, a tap on the bubble too; × withdraws", async () => {
    act(() => { stores().session.setState({ sid: "s1" }); });
    const a = bubble({ id: "q1", mode: "followUp", queued: true, text: "m1" }), b = bubble({ id: "q2", mode: "steer", queued: true, text: "m2" });
    const fixed = bubble({ mode: "compact", queued: true });
    expect([a.q(".q-meta")!.textContent, b.q(".q-meta")!.textContent, fixed.q(".q-meta")!.textContent, fixed.q(".q-more"), fixed.q(".q-withdraw")]).toEqual([T("queue.metaFollowUp"), T("queue.metaSteer"), T("queue.metaOther"), null, null]);
    expect([a.q(".q-more")!.getAttribute("aria-label"), a.q(".q-more")!.getAttribute("aria-expanded"), a.q(".q-actions")]).toEqual([T("queue.actions"), "false", null]);
    await act(() => { fireEvent.click(a.q(".q-more")!); });
    expect([a.q(".q-more")!.getAttribute("aria-expanded"), [...a.q(".q-actions")!.children].map((x) => x.textContent), a.q(".q-actions")!.getAttribute("role")]).toEqual(["true", [T("queue.edit"), T("queue.toSteer"), T("queue.interrupt")], "group"]);
    expect([a.act("move").dataset.to, a.act("move").title, a.act("edit").title]).toEqual(["steer", T("queue.steerTitle"), T("queue.editTitle")]);
    await act(() => { fireEvent.click(b.bub); }); // a tap on the other's bubble: one row at a time
    expect([a.q(".q-actions"), !!b.q(".q-actions"), b.act("move").textContent]).toEqual([null, true, T("queue.toFollowUp")]);
    b.act("move").focus();
    await act(() => { fireEvent.keyDown(b.act("move"), { key: "Escape" }); });
    expect([b.q(".q-actions"), document.activeElement === b.q(".q-more")]).toEqual([null, true]);
    // × (cancel sending it): DELETE, its button off on its way; already sent: it says so
    answer = () => ({ withdrawn: false });
    await act(async () => { fireEvent.click(a.q(".q-withdraw")!); });
    await tick();
    expect([calls, rec.notices, (a.q(".q-withdraw") as HTMLButtonElement).disabled]).toEqual([[["DELETE", "/api/sessions/s1/queue/q1", null]], [T("queue.alreadySent")], true]);
  });

  test("Move and Edit: one request at a time (aria-disabled, the focus stays); Edit puts the words in the composer and closes; Interrupt asks once more within 4 s, a third tap sends nothing", async () => {
    act(() => { stores().session.setState({ sid: "s1" }); });
    const a = bubble({ id: "q1", mode: "followUp", queued: true });
    await act(() => { fireEvent.click(a.q(".q-more")!); });
    let release = () => {};
    answer = () => new Promise((r) => { release = () => r({}); });
    const mv = a.act("move");
    mv.focus();
    await act(async () => { fireEvent.click(mv); });
    expect([a.act("move").getAttribute("aria-disabled"), a.act("int").getAttribute("aria-disabled"), document.activeElement === mv]).toEqual(["true", "true", true]);
    await act(async () => { fireEvent.click(a.act("edit")); }); // in flight: nothing
    await act(async () => { release(); });
    await tick();
    expect([calls, a.act("move").getAttribute("aria-disabled")]).toEqual([[["POST", "/api/sessions/s1/queue/q1", { mode: "steer" }]], null]);
    // Interrupt: the first tap only asks
    answer = () => ({});
    await act(() => { fireEvent.click(a.act("int")); });
    expect([a.act("int").dataset.armed, a.act("int").textContent, a.act("int").title, calls.length]).toEqual(["1", T("queue.interruptConfirm"), T("queue.interruptConfirmTitle"), 1]);
    await act(async () => { fireEvent.click(a.act("int")); fireEvent.click(a.act("int")); });
    await tick();
    expect([calls.slice(1), a.q(".q-actions")]).toEqual([[["POST", "/api/sessions/s1/queue/q1", { mode: "interrupt" }]], null]); // it left the queue: the row closed
    // Edit: out of the queue, its words and files into the composer
    await act(() => { fireEvent.click(a.q(".q-more")!); });
    answer = () => ({ text: "fix it", attachments: [{ name: "a.png" }] });
    await act(async () => { fireEvent.click(a.act("edit")); });
    await tick();
    expect([calls.slice(2), rec.put, a.q(".q-actions")]).toEqual([[["POST", "/api/sessions/s1/queue/q1", { mode: "edit" }]], [["s1", { text: "fix it", attachments: [{ name: "a.png" }] }]], null]);
    // a refusal says why, nothing changed
    await act(() => { fireEvent.click(a.q(".q-more")!); });
    answer = () => Object.assign(new Error("x"), { code: "queue_text_masked" });
    await act(async () => { fireEvent.click(a.act("edit")); });
    await tick();
    expect([rec.notices, !!a.q(".q-actions")]).toEqual([[T("queue.editFailed", { error: g.PiaynLib.requestErrorText("queue_text_masked", "x") })], true]);
  });

  test("an armed Interrupt goes back after 4 s", async () => {
    act(() => { stores().session.setState({ sid: "s1" }); });
    const a = bubble({ id: "q1", mode: "steer", queued: true });
    await act(() => { fireEvent.click(a.q(".q-more")!); });
    const real = globalThis.setTimeout;
    let fire: (() => void) | null = null;
    (globalThis as any).setTimeout = (f: () => void, ms: number) => (ms === 4000 ? ((fire = f), 0) : real(f, ms));
    try { await act(() => { fireEvent.click(a.act("int")); }); } finally { globalThis.setTimeout = real; }
    expect(a.act("int").dataset.armed).toBe("1");
    await act(() => { fire!(); });
    expect([a.act("int").dataset.armed, a.act("int").textContent, calls]).toEqual([undefined, T("queue.interrupt"), []]);
  });
});
