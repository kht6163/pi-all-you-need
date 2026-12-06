// The queue as React (Stage 8.6g; was app.js's queue block, index.html's #queue-row and public/app.d/held.js — the
// source pins of tests/ui-queue-modes.test.ts and tests/ui-held.test.ts went here): the queue bar's held group (Stage
// 5.0d, D263: count, View, Send / Edit / ×, Send all, aria-disabled in flight) and its send-mode row (Stage 3.8b, D145:
// shown while working or queued, Interrupt only while working, the pressed mode from the ui store, Cancel all); a queued
// message's part (Stage 3.8c, D146; 4.1g, D195: one row open at a time, Edit / Move / Interrupt asking once more within
// 4 s, aria-disabled in flight, Esc closes it back to its "…", a tap on the bubble, × withdraws). The browser flows:
// tests/e2e.d/queue-modes.ts, tests/e2e.d/held.ts. (Stage 9.9q) The part is the chip's menu now (the log draws no
// queued message). Run: bun test tests/web-queue.test.tsx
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
const { QueueBar, QueueChipsPart } = await import("../web/features/queue/QueueBar.tsx");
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
  test("(Stage 9.9c, D466, Q5) only while something is queued: the count and Cancel all; no send-mode buttons (Settings > General's row); (Stage 10.1r, review R100 fix 4) in the composer's glass above the chips, not the bar over the log", async () => {
    act(() => { stores().session.setState({ sid: "s1", busy: true, queuedCount: 0 }); });
    const b = bar();
    const form = document.createElement("form"), chips = document.createElement("div");
    form.id = "form";
    chips.id = "queue-chips";
    chips.className = "q-chips";
    form.append(chips);
    document.body.append(form);
    render(<QueueChipsPart />, { container: chips });
    await tick();
    const row = () => document.getElementById("queue-row");
    expect([row()?.hidden ?? true, b.host.querySelector("#queue-row"), b.host.querySelectorAll(".seg, [data-mode]").length, b.host.firstElementChild!.id]).toEqual([true, null, 0, "held-group"]);
    await act(() => { stores().session.setState({ busy: false, queuedCount: 2 }); });
    await tick();
    expect([!!row()?.closest("#form > #queue-chips"), chips.firstElementChild === row(), row()!.hidden, document.getElementById("queue-count")!.textContent, document.getElementById("withdraw-all")!.hidden])
      .toEqual([true, true, false, T("queue.count", { count: 2 }), false]);
    await act(async () => { fireEvent.click(document.getElementById("withdraw-all")!); });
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

// (Stage 9.9q) a queued message shows once: its chip in the composer (the log draws no bubble for it, tests/
// web-transcript.test.tsx). What the bubble's row did (Move, Edit, Interrupt asking once more, ×, its quote block) is the
// chip's: its menu and its quote mark.
const { QueueChips } = await import("../web/features/queue/Chips.tsx");
describe("a queued message's chip (Stage 9.9q: was its bubble's row in the log)", () => {
  function chips(items: Record<string, unknown>[]) {
    const form = document.createElement("form");
    form.id = "form";
    document.body.append(form);
    act(() => { stores().session.setState({ sid: "s1", state: { items: items.map((i) => ({ type: "user", queued: true, ...i })) } as any }); });
    return form;
  }
  const draw = (form: HTMLElement) => render(<QueueChips />, { container: form });
  const chip = (form: HTMLElement, id: string) => form.querySelector<HTMLElement>(`.q-chip[data-qid="${id}"]`)!;
  const opt = (form: HTMLElement, id: string, to: string) => chip(form, id).querySelector<HTMLElement>(`.q-menu [data-to="${to}"]`)!;

  test("the log's queued row is only a queued write's (no chip): its bubble and Waiting, no actions", () => {
    act(() => { stores().session.setState({ sid: "s1" }); });
    const col = document.createElement("div");
    document.body.append(col);
    const item = { type: "user", id: "w1", mode: "write", queued: true, text: "a summary", entryId: 4 };
    render(<KeyedRows container={col} rows={[{ key: "q:w1", item, sig: "x" }]} views={itemView} />, { container: document.createElement("div") });
    const n = col.firstElementChild as HTMLElement;
    expect([n.className, n.dataset.eid, [...n.children].map((c) => c.className), n.querySelector(".q-meta")!.textContent, n.querySelector(".q-more, .q-withdraw, .q-actions, time")]).toEqual(["msg-user queued", undefined, ["bubble", "q-meta"], T("queue.metaOther"), null]);
    const form = chips([item]);
    draw(form);
    expect(form.querySelectorAll(".q-chip").length).toBe(0); // (and no chip: shown once)
  });

  test("a quote reply's chip: its passage as a quote mark before its words (the bubble's quote block before), the whole passage in its title", async () => {
    const form = chips([{ id: "q1", mode: "followUp", text: "> a passage\n> of two lines\n\nmy reply" }, { id: "q2", mode: "steer", text: "plain" }]);
    draw(form);
    const q = chip(form, "q1").querySelector<HTMLElement>(".q-quote")!;
    expect([q.textContent, q.title, chip(form, "q1").querySelector(".q-text")!.textContent, chip(form, "q2").querySelector(".q-quote")]).toEqual(["a passage of two lines", "a passage\nof two lines", "my reply", null]);
    expect([...chip(form, "q1").children].map((c) => c.className)).toEqual(["q-mode", "q-quote", "q-text", "icon-btn q-chip-x"]);
  });

  test("a new state (its mode moved) keeps the chip and its open menu: the focused option keeps the focus", async () => {
    const form = chips([{ id: "q1", mode: "followUp", text: "m1" }]);
    draw(form);
    const node = chip(form, "q1");
    await act(async () => { fireEvent.click(node.querySelector(".q-mode")!); });
    const steer = opt(form, "q1", "steer");
    steer.focus();
    await act(() => { stores().session.setState({ state: { items: [{ type: "user", queued: true, id: "q1", mode: "steer", text: "m1" }] } as any }); });
    expect([chip(form, "q1") === node, opt(form, "q1", "steer") === steer, document.activeElement === steer, steer.getAttribute("aria-checked"), node.querySelector(".q-mode")!.textContent]).toEqual([true, true, true, "true", T("queue.now")]);
  });

  test("one request at a time (aria-disabled); Edit puts the words and files in the composer; a refusal says why", async () => {
    const form = chips([{ id: "q1", mode: "followUp", text: "fix it" }]);
    draw(form);
    const mode = chip(form, "q1").querySelector<HTMLElement>(".q-mode")!;
    let release = () => {};
    answer = () => new Promise((r) => { release = () => r({}); });
    await act(async () => { fireEvent.click(mode); });
    await act(async () => { fireEvent.click(opt(form, "q1", "steer")); });
    expect([chip(form, "q1").querySelector(".q-menu"), document.activeElement === mode]).toEqual([null, true]); // the menu closed back on its button
    await act(async () => { fireEvent.click(mode); });
    expect([...chip(form, "q1").querySelectorAll(".q-menu button")].map((b) => b.getAttribute("aria-disabled"))).toEqual(["true", "true", "true", "true"]);
    await act(async () => { fireEvent.click(opt(form, "q1", "edit")); }); // in flight: nothing
    await act(async () => { release(); });
    await tick();
    expect([calls, opt(form, "q1", "edit").getAttribute("aria-disabled")]).toEqual([[["POST", "/api/sessions/s1/queue/q1", { mode: "steer" }]], null]);
    // Edit: out of the queue, its words and files into the composer
    answer = () => ({ text: "fix it", attachments: [{ name: "a.png" }] });
    await act(async () => { fireEvent.click(opt(form, "q1", "edit")); });
    await tick();
    expect([calls.slice(1), rec.put, chip(form, "q1").querySelector(".q-menu")]).toEqual([[["POST", "/api/sessions/s1/queue/q1", { mode: "edit" }]], [["s1", { text: "fix it", attachments: [{ name: "a.png" }] }]], null]);
    // a refusal says why, nothing changed
    answer = () => Object.assign(new Error("x"), { code: "queue_text_masked" });
    await act(async () => { fireEvent.click(mode); });
    await act(async () => { fireEvent.click(opt(form, "q1", "edit")); });
    await tick();
    expect([rec.notices, !!chip(form, "q1")]).toEqual([[T("queue.editFailed", { error: g.PiaynLib.requestErrorText("queue_text_masked", "x") })], true]);
    // x: already sent says so
    answer = () => ({ withdrawn: false });
    await act(async () => { fireEvent.click(chip(form, "q1").querySelector(".q-chip-x")!); });
    await tick();
    expect([calls.at(-1), rec.notices.at(-1)]).toEqual([["DELETE", "/api/sessions/s1/queue/q1", null], T("queue.alreadySent")]);
  });

  test("an armed Interrupt goes back after 4 s", async () => {
    const form = chips([{ id: "q1", mode: "steer", text: "m" }]);
    draw(form);
    await act(async () => { fireEvent.click(chip(form, "q1").querySelector(".q-mode")!); });
    const real = globalThis.setTimeout;
    let fire: (() => void) | null = null;
    (globalThis as any).setTimeout = (f: () => void, ms: number) => (ms === 4000 ? ((fire = f), 0) : real(f, ms));
    try { await act(() => { fireEvent.click(opt(form, "q1", "interrupt")); }); } finally { globalThis.setTimeout = real; }
    expect([opt(form, "q1", "interrupt").dataset.armed, opt(form, "q1", "interrupt").title]).toEqual(["1", T("queue.interruptConfirmTitle")]);
    await act(() => { fire!(); });
    expect([opt(form, "q1", "interrupt").dataset.armed, opt(form, "q1", "interrupt").textContent, calls]).toEqual([undefined, T("queue.interrupt"), []]);
  });
});
