// related: web/features/progress/ web/features/overview/ web/lib/progress.ts
// The todo plan's marks in the chat (Stage 12.0a, D608; design-dag-todo §4.8, mock MKA): the overview's to-do row (its
// name, what is next and how many are handed off / back with a report on two small lines, Details and the Map icon), the
// work popover's node list (the plan's order, a mark, the id, the title, the state word or "← t2, t4", whose it is and
// its note; where it comes from; Hide and Map), the store's next state redrawing a node's state (handed off → back with a
// report), and the todo tool's card line beside the old progress tool's. happy-dom, the session store and the hooks only.
// Chrome: tests/e2e.d/todo.ts. Run: bun run t tests/web-todo.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id)!;

const App = W.lib.hookRegistry(["state", "sessionOpen", "sessionClose", "sessionMenu", "launcher", "toolCard"]);
setPage({
  on: App.on, onSse: () => {}, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), overlay: () => {}, closeOverlays: () => {},
  backStack: { open: () => {}, close: async () => {}, has: () => false },
  currentSession: () => "1", currentProjectId: () => "p1", lastState: () => null, branchPickable: () => false,
  notice: () => {}, syncInert: () => {}, focusBack: (n: HTMLElement | null) => n?.focus(),
});
afterAll(() => { setPage(null); });

const { stores, setStores } = await import("../web/core/store.ts");
const S0 = stores();
document.body.innerHTML = `<div id="app"><header><span id="goal-chip" class="work-wrap" hidden></span><button id="meter" class="meter" type="button" aria-expanded="false" hidden></button></header>
  <div id="aside" class="aside" hidden></div></div>`;
await act(async () => { await import("../web/features/aside/index.ts"); await import("../web/features/overview/index.ts"); });
await W.partsKept("aside", $("aside"));
await act(async () => { await import("../web/features/ctx/index.ts"); });
await W.partsKept("meter", $("meter"));
await act(async () => { await import("../web/features/progress/index.ts"); });
await W.partsKept("goal-chip", $("goal-chip"));
const { closeAside, openAside } = await import("../web/features/aside/aside.ts");
const { agm, closeAgentMap } = await import("../web/features/agent-graph/store.ts");
const { progUi } = await import("../web/features/progress/store.ts");

const node = (id: string, title: string, state: string, extra: Record<string, unknown> = {}) => ({ id, title, state, ...extra });
/** A plan of five: t1 done (a note), t2 mine at work after t1, t4 handed to the subagent runner, t5 after t2 and t4, t9 to hand to dave. */
function plan(runner: Record<string, unknown> = { status: "working" }): Record<string, unknown> {
  return {
    items: [],
    progress: { done: 1, total: 5, source: "todo", now: "build", steps: [], nodes: [
      node("t1", "scan", "done", { note: "read every file" }),
      node("t2", "build", "doing", { after: ["t1"] }),
      node("t4", "test", "open", { after: ["t1"], by: { subagent: "runner" } }),
      node("t5", "docs", "open", { after: ["t2", "t4"] }),
      node("t9", "notes", "open", { by: { team: "dave" } }),
    ] },
    subagents: [{ name: "runner", id: "11", ...runner }],
  };
}
const session = (state: Record<string, unknown>) => act(async () => { setStores(S0); stores().session.setState({ sid: "1", state } as never); });
const click = (n: Element) => act(async () => { fireEvent.click(n); });
const nodes = () => [...document.querySelectorAll<HTMLElement>("#progress-pop .pp-node")].map((n) => [
  n.dataset.id, n.className.replace("pp-node pp-node--", ""), n.querySelector(".pp-nsym")!.textContent, n.querySelector(".pp-text")!.textContent,
  n.querySelector(".pp-nst")!.textContent, n.querySelector(".pp-nl2")?.textContent ?? null,
]);

describe("the todo plan in the chat (Stage 12.0a, D608)", () => {
  test("the overview's to-do row: its name, what is next and the counts on two lines, Details and the Map icon (opens the agent map)", async () => {
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    await session(plan());
    await act(async () => { openAside("overview"); });
    await W.waitFor(() => expect(document.getElementById("ov-progress")).not.toBeNull());
    const row = $("ov-progress");
    expect([row.querySelector(".ov-k")!.textContent, row.querySelector(".ov-v")!.firstChild!.textContent, [...row.querySelectorAll(".ov-v small")].map((n) => n.textContent)])
      .toEqual(["To-do", "1/5", [tt("progress.now", { step: "build" }), tt("todo.handed", { count: 1 })]]);
    const map = $("ov-progress-map");
    expect([[...row.querySelectorAll(".ov-a")].map((b) => b.id), map.getAttribute("aria-label"), map.textContent, !!map.querySelector("svg.i")])
      .toEqual([["ov-progress-more", "ov-progress-map"], "Work map", "", true]);
    await click(map);
    expect(agm.getState().open).toBe(true);
    await act(async () => { closeAgentMap(); });
    // a checklist answer: the row as before (its name, one small line, Details only)
    await session({ items: [], progress: { done: 1, total: 3, now: "b", source: "answer", steps: [] } });
    expect([row.querySelector(".ov-k")!.textContent, row.querySelectorAll(".ov-v small").length, document.getElementById("ov-progress-map")]).toEqual([tt("overview.progress"), 1, null]);
    await act(async () => { closeAside(); });
  });

  test("the popover: the nodes in the plan's order (mark, id, title, state or ← ids, whose, note), where they come from, Hide and Map; the next state redraws a node", async () => {
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    await session(plan());
    await act(async () => { openAside("overview"); });
    await W.waitFor(() => expect(document.getElementById("ov-progress-more")).not.toBeNull());
    await click($("ov-progress-more"));
    await W.waitFor(() => expect(document.querySelector("#ov #progress-pop:not([hidden]) .pp-nodes")).not.toBeNull());
    expect([$("progress-pop").querySelector(".pp-title")!.textContent, $("progress-pop").querySelector(".pp-count")!.textContent, $("progress-pop").querySelector(".pp-src")!.textContent, document.querySelector("#progress-pop .pp-steps")])
      .toEqual(["To-do", `1/5 · ${tt("todo.handed", { count: 1 })}`, "The agent's to-do graph", null]);
    expect(nodes()).toEqual([
      ["t1", "done", "✓", "scan", "Done", "read every file"],
      ["t9", "ready", "○", "notes", "Ready", tt("todo.byPlanned", { name: "dave" })],
      ["t2", "doing", "●", "build", "Doing", null],
      ["t4", "delegated", "◐", "test", "Handed off", "runner"],
      ["t5", "waiting", "◌", "docs", "Waiting ← t2, t4", null],
    ]);
    // the buttons: Hide first (it has the focus), then Map
    expect([[...$("progress-pop").querySelectorAll("button")].map((b) => (b as HTMLElement).dataset.pp), document.activeElement === $("progress-pop").querySelector(".pp-hide")]).toEqual([["hide", "map", "goal-set"], true]);
    // runner answered (idle): t4 is back with a report, the head says so
    await act(async () => { stores().session.setState({ state: plan({ status: "idle", answeredAt: Date.now() }) } as never); });
    expect([nodes()[3]!.slice(0, 2), $("progress-pop").querySelector(".pp-count")!.textContent]).toEqual([["t4", "reported"], `1/5 · ${tt("todo.check", { count: 1 })}`]);
    // Map: the popover closes, the map opens
    await click($("progress-pop").querySelector(".pp-map")!);
    expect([progUi.getState().open, agm.getState().open]).toEqual([false, true]);
    await act(async () => { closeAgentMap(); closeAside(); });
  });

  test("the todo tool's card line in the plan's words; the old progress tool's card as it was; ko", async () => {
    const body = document.createElement("div");
    document.body.append(body);
    const fill = (item: unknown) => act(async () => { App.emit("toolCard", document.createElement("details"), item, body); });
    const line = () => body.querySelector<HTMLElement>(":scope > .prog-call-host > .prog-call");
    for (const loc of ["en", "ko"]) {
      await act(async () => { W.I18N.setLocale(loc, { persist: false }); });
      await fill({ name: "todo", progress: { done: 2, total: 9, now: "t2 API" } });
      expect([line()!.textContent, line()!.dataset.state]).toEqual([`${tt("todo.card", { done: 2, total: 9 })} · ${tt("todo.next", { step: "t2 API" })}`, "open"]);
      await fill({ name: "progress", progress: { done: 2, total: 5, now: "c" } });
      expect(line()!.textContent).toBe(`${tt("progress.card", { done: 2, total: 5 })} · ${tt("progress.now", { step: "c" })}`);
    }
    expect(tt("todo.card", { done: 2, total: 9 })).toBe("할 일 2/9");
    await fill({ name: "todo", progress: { done: 3, total: 3 } });
    expect([line()!.textContent, line()!.dataset.state]).toEqual([`할 일 3/3 · ${tt("progress.allDone")}`, "done"]);
    await fill({ name: "todo", progress: null });
    expect(body.querySelector(".prog-call-host")).toBe(null);
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    body.remove();
  });
});
