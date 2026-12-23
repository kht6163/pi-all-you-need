// related: web/features/progress/ web/features/overview/ web/lib/progress.ts
// The todo plan's marks in the chat (Stage 12.0a, D608; design-dag-todo §4.8, mock MKA): the overview's to-do row (its
// name, what is next and how many are handed off / back with a report on two small lines, Details and the Map icon), the
// work popover's node list (the plan's order, a mark, the id, the title, the state word or "← t2, t4", whose it is and
// its note; where it comes from; Hide and Map), the store's next state redrawing a node's state (handed off → back with a
// report), and the todo tool's card line beside the old progress tool's. (Stage 12.3c, D625) The jobs in the chat: a
// message's job chips, the to-do line above the composer, the card line and the overview row naming the jobs. happy-dom, the session store and the hooks only.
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
const { jobChips } = await import("../web/features/progress/jobs.ts");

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

describe("jobs in the chat (Stage 12.3c, D625)", () => {
  const user = (entryId: number) => ({ type: "user", entryId, text: `m${entryId}` });
  const answer = (entryId: number) => ({ type: "assistant", entryId, text: `a${entryId}` });
  const card = (...jobs: Record<string, unknown>[]) => ({ type: "tool", name: "todo", progress: { done: 0, total: 1, jobs } });
  const A = { id: "j1", name: "Scroll follow", done: 0, total: 2 }, B = { id: "j2", name: "Tool names", done: 1, total: 3 }, C = { id: "j3", name: "MCP", done: 0, total: 1 };
  const shown = (items: unknown[], jobs: unknown[] = []) => [...jobChips(items, jobs as never).chips].map(([k, c]) => [k, c.jobs.map((j) => j.name).join("+"), c.isNew, c.more]);

  test("a chip only where the job is not the one of the chip before; a new job's message says so; an answer only when its job is not its message's; none with one job", () => {
    const items = [
      user(1), answer(2), card({ ...A, new: true }), // opens A
      user(3), card(A), answer(4), // A again: no chip, nor on the answer
      user(5), card({ ...B, new: true }), answer(6), // opens B
      { type: "subagent-report", text: "done" }, answer(7), card(A), // a report of A's answered after B's turn: the answer's chip
      user(8), card(B), // back to B: its chip (the chip before was A's)
      user(9), // a question: no todo call, no chip
    ];
    expect(shown(items)).toEqual([[1, "Scroll follow", true, 0], [5, "Tool names", true, 0], [7, "Scroll follow", false, 0], [8, "Tool names", false, 0]]);
    // the plan's job made at that message (job.from) says "new" though the card did not
    expect(shown([user(1), card(A), user(2), card(B)], [{ ...A, state: "doing", from: "1", at: 1, lastAt: 1 }])[0]).toEqual([1, "Scroll follow", true, 0]);
    // one job in the session: no chips at all (the log as before)
    expect([shown([user(1), card({ ...A, new: true }), user(2), card(A)]), jobChips([user(1), card(A)]).many]).toEqual([[], false]);
    // a message that changed three jobs: two names, then +1 (the new one first)
    expect(shown([user(1), card(A, B, { ...C, new: true })])).toEqual([[1, "MCP+Scroll follow", true, 1]]);
  });

  test("the log's chips (the state's mark, ＋ New job, a press opens the Work map at that job), the to-do line above the composer (two jobs or more; a press opens the Work map), the card line and the overview row", async () => {
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    const { JobChips } = await import("../web/features/progress/JobChips.tsx");
    const jobs = [
      { id: "j1", name: "Scroll follow", state: "doing", done: 1, total: 2, at: 1, lastAt: 5, from: "1" },
      { id: "j2", name: "Tool names", state: "done", done: 3, total: 3, at: 2, lastAt: 4, endedAt: 4 },
    ];
    const items = [user(1), card({ ...jobs[0], new: true }), user(3), card(jobs[1]), answer(4)];
    const nodesOf = [node("s1", "repro", "done", { job: "j1" }), node("s2", "fix", "doing", { job: "j1", after: ["s1"] }), node("n1", "rename", "done", { job: "j2" })];
    await session({ items, progress: { done: 2, total: 3, source: "todo", now: "fix", steps: [], nodes: nodesOf, jobs } });
    await act(async () => { stores().session.setState({ drawn: stores().session.getState().state } as never); });
    const box = document.createElement("div");
    document.body.append(box);
    const r = W.render(<>{items.map((it, i) => <div key={i} data-i={i}><JobChips item={it} /></div>)}</>, { container: box });
    const chips = () => [...box.querySelectorAll<HTMLElement>(".job-chip")].map((c) => [c.closest<HTMLElement>("[data-i]")!.dataset.i, c.dataset.state, c.textContent, c.title]);
    expect(chips()).toEqual([["0", "doing", `＋${tt("todo.jobNew")} · Scroll follow`, tt("todo.jobOpen")], ["2", "done", "✓Tool names", tt("todo.jobOpen")]]);
    await click(box.querySelector('.job-chip[data-job="j2"]')!);
    await W.waitFor(() => expect([agm.getState().open, agm.getState().job]).toEqual([true, "j2"]));
    await act(async () => { closeAgentMap(); });
    // a preview's rows: none
    const p = W.render(<JobChips item={items[0]} off />);
    expect(p.container.querySelector(".job-chip")).toBe(null);
    p.unmount();

    // the line above the composer: "2 jobs in progress"… — one at work, one done, now the job of my node now
    const host = document.createElement("div");
    document.body.append(host);
    await W.partsIn("composer.runLine", host); // (Stage 12.4a, D631: the first cell of the line #run-line)
    const line = () => host.querySelector<HTMLElement>("#job-line");
    expect(line()!.querySelector(".job-line-now")!.textContent).toBe(" · now Scroll follow 1/2");
    expect([line()!.querySelector(".job-line-long")!.textContent, line()!.getAttribute("aria-label")])
      .toEqual([`${tt("todo.jobsRun", { count: 1 })} · ${tt("todo.jobsDone", { count: 1 })}`, `1 job in progress · 1 done · now Scroll follow 1/2. ${tt("todo.jobOpen")}`]);
    // (Stage 13.0b) beside a tool's 실행 중 / 実行中 / 运行中: the jobs not done (open, at work, blocked: jobs.ts jobLineOf) said
    // without a state word (was 진행 중 / 進行中 / 进行中); en keeps "in progress"
    const words: string[] = [];
    for (const l of ["ko", "ja", "zh-CN"]) {
      await act(async () => { await W.I18N.setLocale(l, { persist: false }); });
      words.push([...line()!.querySelectorAll(".job-line-long, .job-line-short")].slice(0, 2).map((n) => n.textContent).join(" | "));
    }
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    expect(words).toEqual(["작업 1개 남음 · 1개 완료 | 작업 1 남음 · 1 완료", "作業 1 件残り · 1 件完了 | 作業 1 残り · 1 完了", "剩余 1 个任务 · 1 个已完成 | 剩余任务 1 · 1 已完成"]);
    await click(line()!);
    await W.waitFor(() => expect([agm.getState().open, agm.getState().job]).toEqual([true, "j1"]));
    await act(async () => { closeAgentMap(); });

    // the card line names the jobs its call changed
    const body = document.createElement("div");
    document.body.append(body);
    await act(async () => { App.emit("toolCard", document.createElement("details"), items[3], body); });
    expect(body.querySelector(".prog-call")!.textContent).toBe(`To-do · Tool names ${tt("todo.done", { done: 3, total: 3 })} · ${tt("progress.allDone")}`);

    // the overview's to-do row says the line's words
    await act(async () => { openAside("overview"); });
    await W.waitFor(() => expect(document.getElementById("ov-progress")).not.toBeNull());
    expect($("ov-progress").querySelector(".ov-v small")!.textContent).toBe("1 job in progress · 1 done · now Scroll follow 1/2");
    await act(async () => { closeAside(); });

    // one job: no line, no chips, the card line and the row as before
    const one = [jobs[0]];
    await session({ items: [user(1), card(jobs[0])], progress: { done: 1, total: 2, source: "todo", now: "fix", steps: [], nodes: nodesOf.slice(0, 2), jobs: one } });
    await act(async () => { stores().session.setState({ drawn: stores().session.getState().state } as never); });
    expect([line(), box.querySelector(".job-chip")]).toEqual([null, null]);
    await act(async () => { App.emit("toolCard", document.createElement("details"), { name: "todo", progress: { done: 1, total: 2, now: "fix", jobs: [jobs[0]] } }, body); });
    expect(body.querySelector(".prog-call")!.textContent).toBe(`${tt("todo.card", { done: 1, total: 2 })} · ${tt("todo.next", { step: "fix" })}`);
    r.unmount();
    box.remove(); host.remove(); body.remove();
  });
});
