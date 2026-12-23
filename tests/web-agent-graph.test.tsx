// related: whole-tree web/features/agent-graph/ web/lib/agent-graph.ts
// The agent map (Stage 11.9y, D607; a pane beside the conversation since Stage 12.0c, D610): web/features/agent-graph in happy-dom (the page's one root, W.shell) with the
// open session's state in the session store and a fake api. The plan's band first (every card one button that opens
// its detail — Stage 12.2f; tests/web-agent-graph-detail.test.tsx), the run a node handed work to under it (its Fold), the agents no node
// names, an ended run folded; the graph view's edges (one path per `after`), the list view's "← t1" and no SVG (kept in
// this browser); the store's next state redraws a card's state; Retry posts the node; no button in a link; the workflow
// card's and the Agents group's ways in. The pure side: tests/web-agent-graph.test.ts; Chrome: tests/e2e.d/agent-graph.ts.
// Run: bun run t tests/web-agent-graph.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
// (Stage 12.0d) the page's back stack: the phone's map screen is one layer (`close`: what Back does)
const layers: [string, () => void][] = [];
setPage({ currentRow: () => ({ id: "5", title: "pay refactor" }), backStack: {
  open: (k: string, c: () => void) => { if (!layers.some(([x]) => x === k)) layers.push([k, c]); },
  close: async (k: string) => { const i = layers.findIndex(([x]) => x === k); if (i >= 0) layers.splice(i, 1); },
  has: (k: string) => layers.some(([x]) => x === k),
} });
afterAll(() => { setPage(null); });
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

await act(async () => { await import("../web/features/agent-graph/index.ts"); });
const { openAgentMap, closeAgentMap, closeDetail, agm } = await import("../web/features/agent-graph/store.ts");
const { agmSession, agmState, MAP_MIN } = await import("../web/features/agent-graph/auto.ts");
const { BOX, GRAPH_WIDTH } = await import("../web/lib/agent-graph.ts");
const { fmtClock } = await import("../web/lib/core-sessions.ts");
const { peekStore, peekClose } = await import("../web/features/peek/store.ts");

const node = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ id, title: `title ${id}`, state, ...extra });
function mapState(): any {
  return {
    progress: { done: 1, total: 4, source: "todo", steps: [], nodes: [
      node("t1", "done", { note: "read every file of the payment module" }),
      node("t2", "doing", { after: ["t1"], since: Date.now() - 5000 }),
      node("t4", "doing", { after: ["t1"], by: { subagent: "runner" } }),
      node("t7", "doing", { by: { workflow: "auth" } }),
    ] },
    subagents: [{ name: "runner", id: "11", status: "working" }, { name: "loose", id: "12", status: "idle" }, { name: "wf-a", id: "21", status: "working" }],
    linkedProgress: { 11: { turns: 1, tools: 2, since: 1, now: { tool: "bash", arg: "bun test" }, todo: { done: 2, total: 4 } } },
    workflows: [
      { id: "wf1", name: "auth", status: "running", waves: { total: 2, current: 1 }, nodes: [
        { id: "a", state: "running", wave: 1, dependsOn: [], sessionId: "21", startedAt: 10 },
        { id: "b", state: "failed", wave: 2, dependsOn: ["a"], retryable: true, error: "broke" },
      ] },
      { id: "wf2", name: "lint", status: "completed", endedAt: 5, waves: { total: 1, current: 1 }, nodes: [{ id: "x", state: "completed", wave: 1, dependsOn: [] }] },
    ],
  };
}
const setState = (s: unknown) => act(() => { stores().session.setState({ sid: "5", state: s }); });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
/** (Stage 12.4d, D635) what an element shows (its words for a screen reader only, .amap-said, left out). */
const seen = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll(".amap-said").forEach((x) => x.remove()); return c.textContent; };
/** (D635) the icon a pill or a chip shows (its sprite symbol's name), or "ring" / "dot" (CSS). */
const icon = (el: Element) => el.querySelector("use")?.getAttribute("href")?.replace(/.*#i-/, "") ?? (el.querySelector(".amap-pd--on") ? "dot" : el.querySelector(".amap-pd") ? "ring" : "");
const band = (id: string) => $(`#amap-map [data-band="${id}"]`);
async function open(s: unknown = mapState()) {
  await W.shell();
  await setState(s);
  await act(async () => { openAgentMap(); });
  await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
}

describe("the agent map pane", () => {
  // (Stage 12.0c, D610) old code: no #amap-btn, no pane column, no automatic opening (the sheet only)
  test("a pane in #app: the top bar's button, opened by itself once a plan with open steps shows, the person's closing kept per session, Esc", async () => {
    try { localStorage.clear(); } catch {}
    await W.shell();
    await act(async () => { stores().session.setState({ sid: "5", state: {} }); });
    const btn = $("#amap-btn") as HTMLButtonElement;
    expect([btn.hidden, $("#amap-map")!.parentElement!.id, $("#amap-map")!.hidden]).toEqual([true, "app", true]);
    // a plan, all done: no automatic opening; the button shows
    const done = { progress: { done: 1, total: 1, source: "todo", steps: [], nodes: [node("t1", "done")] } };
    await setState(done);
    await act(async () => { agmState(done); });
    await waitFor(() => expect([btn.hidden, agm.getState().open]).toEqual([false, false])); // (the button: the pane's chunk, fetched at the first idle)
    // (Stage 12.2a, D621) its name: "Work map" as it is in every language (a tool's name), the button its icon and the name
    const L = (globalThis as any).PiaynLocales;
    expect(Object.keys(L).sort().map((l) => [l, L[l]["ag.title"], L[l]["ag.map"], L[l]["todo.openMap"], ["ag.switch", "ag.resize", "ag.mapChanged", "ag.openTitle"].filter((k) => !L[l][k].includes("Work map"))]))
      .toEqual(["en", "ja", "ko", "zh-CN"].map((l) => [l, "Work map", "Work map", "Work map", []]));
    // (Stage 12.9t, D667; D632 had every structure word English, D666 the words on a line with translated ones) ja, ko,
    // zh-CN: every word in the map is translated — only its name "Work map" stays English (the record
    // .wt/notes/12.9/amap-fix5.md has the table); the words the map shows outside ag.* too
    const SHOWN = ["todo.byMe", "todo.byPlanned", "todo.check", "todo.done", "todo.handed", "todo.openMap", "wf.card", "wf.done", "wf.failed", "wf.retry", "sb.stalled", "sb.stalledTitle"];
    const english = (l: string) => Object.keys(L[l]).filter((k) => (k.startsWith("ag.") || k.startsWith("todo.live.") || k.startsWith("wf.state.") || k.startsWith("wf.status.") || SHOWN.includes(k))
      && /[A-Za-z]/.test(L[l][k].replace(/\{\w+\}/g, "").replaceAll("Work map", "")));
    expect(["ja", "ko", "zh-CN"].map((l) => [l, english(l)])).toEqual(["ja", "ko", "zh-CN"].map((l) => [l, []]));
    // (Stage 12.9t) a job head's "n/m done": the run head's word (wf.done), not the waves' (ag.wave: a run's level heads);
    // English as it was
    expect(["en", "ja", "ko", "zh-CN"].map((l) => [l, L[l]["ag.jobSteps"], L[l]["wf.done"].includes(L[l]["ag.jobSteps"]), L[l]["ag.wave"].includes(L[l]["ag.jobSteps"])]))
      .toEqual([["en", "steps", false, false], ["ja", "完了", true, false], ["ko", "완료", true, false], ["zh-CN", "已完成", true, false]]);
    // (Stage 12.9u, D667 supplement) the detail's timeline head is not one letter off the To-do band (ko 한 일 / 할 일,
    // ja やったこと / やること); the split button's first half says when: after the tool call (ag.f.atPause under it)
    // (Stage 12.9v) ja 実行履歴, zh-CN 执行记录 (12.9u's 進行記録 / 进展记录 read as a progress note)
    const TL = { ja: ["実行履歴", "ツール呼び出しの後で"], ko: ["진행 기록", "도구 호출 뒤에"], "zh-CN": ["执行记录", "工具调用之后"] } as Record<string, string[]>;
    expect(Object.keys(TL).map((l) => [l, L[l]["ag.d.timeline"], L[l]["ag.f.pause"], L[l]["ag.d.timeline"].includes(L[l]["ag.todo"]) || L[l]["ag.todo"].includes(L[l]["ag.d.timeline"])]))
      .toEqual(Object.keys(TL).map((l) => [l, ...TL[l], false]));
    // (Stage 12.9u) one word for one idea in the map's own keys (the record .wt/notes/12.9/amap-fix6.md has the table):
    // a job (the shared todo.job* word), one piece of work (Tasks, Chain), handed (the shared todo.live.delegated word) and
    // working (ag.sum.working's word); a job, a piece of work and the To-do are three different words
    const W8 = {
      ja: { job: "作業", item: "タスク", handed: "委任", working: "実行中" }, ko: { job: "작업", item: "일", handed: "맡", working: "실행 중" },
      "zh-CN": { job: "任务", item: "工作", handed: "委派", working: "运行中" },
    } as Record<string, Record<string, string>>;
    const ITEM = ["ag.tasks", "ag.chain", "ag.tasksHint", "ag.lg.d.queued", "ag.lg.d.waiting", "ag.f.atAfter", "ag.f.after", "ag.d.asked"];
    const words = (l: string) => {
      const w = W8[l], has = (keys: string[], s: string) => keys.filter((k) => !L[l][k].includes(s));
      return [l, has(["ag.jobEnded", "ag.jobNotShown", "todo.jobOpen"], w.job), has(ITEM, w.item), ITEM.filter((k) => L[l][k].includes(w.job)),
        has(["ag.aOwner", "ag.d.askedAt", "ag.d.asked", "ag.lg.d.working", "todo.live.delegated"], w.handed),
        has(["ag.follow", "ag.nowTitle", "ag.sum.working", "ag.lg.working", "ag.lg.d.working"], w.working),
        ["ag.todo", "ag.tasks", "ag.chain"].filter((k) => L[l][k].includes(w.job)), ["ag.tasks", "ag.chain", "ag.jobEnded"].filter((k) => L[l][k].includes(L[l]["ag.todo"]))];
    };
    expect(Object.keys(W8).map(words)).toEqual(Object.keys(W8).map((l) => [l, [], [], [], [], [], [], []]));
    // (Stage 12.9x, a person's decision) ko: one word for running — 실행 중, as ja 実行中 and zh-CN 运행中 — an agent's, a
    // session's, a subagent's, a member's, a node's, a tool's, in the map and out of it (the record
    // .wt/notes/12.9/amap-fix8.md has the table): no 작업 중 / 일하는 중 / 일하는 곳 is left but two other meanings (the
    // middle of a piece of work, a place); 작업 stays the job word (and the background tasks' name)
    const KO_KEEP = { "queue.steerTitle": "작업 중간", "worktree.pillTitle": "워크트리에서 작업 중" } as Record<string, string>;
    const KO_RUN = ["ag.follow", "ag.sum.working", "ag.lg.working", "ag.lg.d.working", "ag.nowTitle", "board.working", "board.agents.working", "branch.busy",
      "err.sessions_busy", "live.working", "cleanup.stayed", "cleanup.orphansBusy", "cleanup.orphanBusy", "cleanup.tmpBusy", "composer.busySteer",
      "composer.busyFollowUp", "composer.busyInterrupt", "queue.groupLabel", "pip.working", "err.project_busy", "err.push_busy", "rn.open", "rn.openCount",
      "rn.sub", "rn.busy", "rn.linked", "rn.linkedNote", "rn.tabAtWork", "sched.lead", "sessions.working", "sessions.linked",
      "sessions.line.team", "settings.general.lede", "keys.sendOther", "keys.stop", "sa.status.working", "sa.count.working", "sa.ovCounts", "sa.segActive",
      "sa.noneActive", "lp.working", "lp.agentsAria", "sb.atWork", "sb.tileLabel", "sb.working", "team.deleteBusy", "team.status.working", "status.working",
      "drain.sessions", "err.session_busy",
      // (Stage 12.9z) the ones 12.9x's search missed: the settings' busy hints beside queue.groupLabel, a tool's state, …
      "settings.busyHint", "general.busyModeHint", "settings.foldActivityHint", "pip.suggest.follow", "trace.running", "delete.confirmBusy", "trash.lost"];
    const OLD = /작업 ?중|일하는 (중|곳|동안|세션들)|작업하는 중|진행 중인 작업/;
    // (Stage 12.9z) not a state word: a message is not run (rn.workingOn); the shortcut's sentence breaks after its condition;
    // a to-do's progress keeps 진행 (todo.live.doing); (Stage 13.0b) the jobs not done, beside 실행 중: no state word
    expect([L.ko["rn.workingOn"], L.ko["keys.sendOther"].startsWith("실행 중에 반대 방식으로 보내기"), L.ko["trace.running"], L.ko["todo.live.doing"], L.ko["todo.jobsRun"]])
      .toEqual(["처리 중인 메시지", true, "실행 중", "진행", "작업 {count}개 남음"]);
    expect([KO_RUN.filter((k) => L.ko[k].split("실행 중").length !== 2 || OLD.test(L.ko[k])), Object.keys(L.ko).filter((k) => OLD.test(L.ko[k]) && !(k in KO_KEEP)),
      Object.keys(KO_KEEP).filter((k) => !L.ko[k].includes(KO_KEEP[k]!)), ["ag.jobEnded", "ag.jobNotShown", "todo.jobOpen", "bg.title"].filter((k) => !L.ko[k].includes("작업")),
      ["en", "ja", "zh-CN"].map((l) => [L[l]["status.working"], L[l]["sa.status.working"], L[l]["ag.sum.working"], L[l]["trace.running"]])])
      .toEqual([[], [], [], [], [["Working", "Working", "Working {count}", "running"], ["作業中", "作業中", "実行中 {count}", "実行中"], ["运行中", "工作中", "运行中 {count}", "运行中"]]]);
    // (Stage 12.9v) the shared words too (a person's decision: the workflow card's state words change with them; the
    // background tasks' name bg.title and en.js stay): a workflow's running is ko 실행 중, ja 実行中, zh-CN 运行中 — not the
    // job word (ko 작업, ja 作業) nor zh-CN's piece of work (工作); ja·zh-CN's map working keys say the same word (W8 above)
    const RUN = { ko: "실행 중", ja: "実行中", "zh-CN": "运行中" } as Record<string, string>;
    const NOT = { ko: ["작업"], ja: ["作業", "タスク"], "zh-CN": ["任务", "工作"] } as Record<string, string[]>;
    expect(Object.keys(RUN).map((l) => [l, ["wf.state.running", "wf.running", "wf.cancelBody"].filter((k) => !L[l][k].includes(RUN[l]) || NOT[l]!.some((w) => L[l][k].includes(w)))]))
      .toEqual(Object.keys(RUN).map((l) => [l, []]));
    expect(["en", "ja", "ko", "zh-CN"].map((l) => [L[l]["bg.title"], L[l]["wf.state.running"]])).toEqual([["Background tasks", "running"], ["バックグラウンドタスク", "実行中"], ["백그라운드 작업", "실행 중"], ["后台任务", "运行中"]]);
    // zh-CN: done is 已完成 (todo.live.done's), never a bare 完成 in the map's words; handed is 委派 (todo.live.delegated's,
    // 8 keys against 交给's 2 labels) — the planned owner (todo.byPlanned, the to-do panel's too) and a refusal's words.
    // (完成 as the verb "finish" stays: ag.lg.d.waiting 等待…完成, ag.lg.d.check 已报告完成)
    const zh = L["zh-CN"], MAPKEYS = Object.keys(zh).filter((k) => (k.startsWith("ag.") || k.startsWith("wf.") || k.startsWith("todo.") || k.startsWith("err.feedback")) && !["ag.lg.d.waiting", "ag.lg.d.check"].includes(k));
    expect([MAPKEYS.filter((k) => /(?<!已)完成/.test(zh[k])), MAPKEYS.filter((k) => /交给|交办|交付/.test(zh[k])), ["todo.byPlanned", "err.feedback_workflow_run", "agy.run.task", "todo.live.delegated", "ag.aOwner"].filter((k) => !zh[k].includes("委派"))])
      .toEqual([[], [], []]);
    expect([btn.getAttribute("aria-label"), btn.querySelector(".amap-btn-t")?.textContent, !!btn.querySelector("svg.i")]).toEqual(["Work map", "Work map", true]);
    // open steps: it opens by itself, the focus stays where it was; the column on #app, the edge a separator
    const s = mapState();
    await setState(s);
    btn.blur();
    await act(async () => { agmState(s); });
    await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
    const sep = $("#amap-map .amap-sep")!;
    expect([$("#amap-map")!.hidden, $("#app")!.classList.contains("amap-on"), btn.getAttribute("aria-pressed"), document.activeElement === $("#amap-map"), JSON.parse(localStorage.getItem("piayn.agmap.pane")!)])
      .toEqual([false, true, "true", false, { 5: 1 }]);
    expect([sep.getAttribute("role"), sep.getAttribute("aria-orientation"), sep.getAttribute("aria-valuemin"), Number(sep.getAttribute("aria-valuenow")) >= MAP_MIN, sep.getAttribute("aria-label")]).toEqual(["separator", "vertical", String(MAP_MIN), true, tt("ag.resize")]);
    // Esc in it: closed, remembered (no automatic opening again), the focus to the button (it was opened by itself)
    await act(async () => { $("#amap-map")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await waitFor(() => expect($("#amap-map")!.hidden).toBe(true));
    expect([$("#app")!.classList.contains("amap-on"), document.activeElement, JSON.parse(localStorage.getItem("piayn.agmap.pane")!)]).toEqual([false, btn, { 5: 0 }]);
    await act(async () => { agmState(s); });
    expect(agm.getState().open).toBe(false);
    // another session with no record opens by itself; back to 5: closed as left; to 6 again: open as left
    await act(async () => { stores().session.setState({ sid: "6", state: s }); agmSession("6"); agmState(s); });
    expect(agm.getState().open).toBe(true);
    await act(async () => { stores().session.setState({ sid: "5", state: s }); agmSession("5"); });
    expect(agm.getState().open).toBe(false);
    await act(async () => { stores().session.setState({ sid: "6", state: s }); agmSession("6"); });
    expect(agm.getState().open).toBe(true);
    // the button: a person's opening moves the focus in, its click closes
    await act(async () => { btn.click(); });
    expect([agm.getState().open, JSON.parse(localStorage.getItem("piayn.agmap.pane")!)]).toEqual([false, { 5: 0, 6: 0 }]);
    await act(async () => { btn.click(); });
    await waitFor(() => expect(document.activeElement).toBe($("#amap-map")));
    await act(async () => { $("#amap-map .amap-x")!.click(); });
    expect([agm.getState().open, document.activeElement]).toEqual([false, btn]);
    // (Stage 12.3n; e2e agent-graph's jobs step waits for this, not clicking) a plan of named jobs (Stage 12.3k, D628:
    // kept once a job ends) opens by itself while a job has an open step, its band drawn; every job ended: no opening
    const jobsPlan = (open: boolean) => ({ progress: { done: open ? 2 : 4, total: 4, source: "todo", steps: [], nodes: [
      node("w1", "done", { job: "j1" }), node("w2", open ? "doing" : "done", { job: "j1", after: ["w1"] }), node("w3", open ? "open" : "done", { job: "j1", after: ["w2"] }), node("s1", "done", { job: "j2" }),
    ], jobs: [
      { id: "j1", name: "Work map", state: open ? "doing" : "done", done: open ? 1 : 3, total: 3, at: 10, lastAt: 20, ...(open ? {} : { endedAt: 30 }) },
      { id: "j2", name: "Scroll follow", state: "done", done: 1, total: 1, at: 10, lastAt: 10, endedAt: 10 },
    ] } });
    await act(async () => { stores().session.setState({ sid: "8", state: jobsPlan(false) }); agmSession("8"); agmState(jobsPlan(false)); });
    expect([agm.getState().open, btn.hidden]).toEqual([false, false]);
    await act(async () => { stores().session.setState({ sid: "7", state: jobsPlan(true) }); agmSession("7"); agmState(jobsPlan(true)); });
    await waitFor(() => expect($('#amap-map [data-f="todo/w3"]')).not.toBeNull());
    expect([$("#amap-map")!.hidden, btn.getAttribute("aria-pressed"), [...document.querySelectorAll<HTMLElement>("#amap-map [data-job]")].map((b) => b.dataset.job), JSON.parse(localStorage.getItem("piayn.agmap.pane")!)])
      .toEqual([false, "true", ["j1"], { 5: 0, 6: 0, 7: 1 }]); // (Stage 12.9h: the ended j2 behind the folded Ended jobs line)
    await act(async () => { stores().session.setState({ sid: "5", state: s }); agmSession("5"); });
  });

  test("the bands: the plan first, the run under t7, the agents no node names, the ended run folded; cards: one button each", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    expect($("#amap-map")!.hidden).toBe(false);
    expect($("#amap-title")!.textContent).toBe(tt("ag.title")); // (Stage 12.0c: beside its session, no session's title)
    expect([...document.querySelectorAll<HTMLElement>("#amap-map [data-band]")].map((b) => b.dataset.band)).toEqual(["todo", "run:wf1", "agents", "ended"]);
    // (Stage 12.4d, D635) the band's numbers: an icon and a number each, their sentence its title and a screen reader's
    expect([...band("todo")!.querySelectorAll(".amap-bs .amap-bw")].map((x) => [icon(x), seen(x), x.getAttribute("title"), x.querySelector(".amap-said")?.textContent]))
      .toEqual([["check", "1/4", tt("todo.done", { done: 1, total: 4 }), tt("todo.done", { done: 1, total: 4 })], ["dot", "2", tt("todo.handed", { count: 2 }), tt("todo.handed", { count: 2 })]]);
    // t4 (a subagent's): with its plan row and what it does; (Stage 12.2f) a button like mine, no peek link (its detail's View session is)
    const t4 = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t4"]')!;
    expect([t4.tagName, t4.getAttribute("role"), t4.getAttribute("href"), t4.dataset.peek, t4.className]).toEqual(["DIV", "button", null, undefined, "amap-n amap-t amap-n--delegated"]);
    expect(t4.querySelector(".amap-l3")!.textContent).toBe("bash bun test · ☑ 2/4");
    // (Stage 12.4b, D632) the band by what is linked: Tasks first (t7, linked to none: a row), then the chain t1 → t2, t4
    // (its box; its words English here, Stage 12.9t, D667: translated in another language), its done head (t1) folded at
    // its head's right until opened
    const todo = band("todo")!;
    expect([todo.querySelector(".amap-band-h .amap-bt")!.textContent, [...todo.querySelectorAll<HTMLElement>(".amap-g")].map((g) => g.dataset.group ?? `chain:${g.dataset.chain}`)])
      .toEqual(["To-do", ["tasks", "chain:t1"]]);
    const tasks = todo.querySelector<HTMLElement>('[data-group="tasks"]')!, chain = todo.querySelector<HTMLElement>('[data-chain="t1"]')!;
    expect([tasks.querySelector(".amap-g-t")!.textContent, [...tasks.querySelectorAll<HTMLElement>("[data-f]")].map((n) => [n.dataset.f, n.getAttribute("role"), n.classList.contains("amap-row")])])
      .toEqual(["Tasks", [["todo/t7", "button", true]]]);
    // (Stage 12.9o, D664 supplement) a group's head: its word (Tasks: its hint) and the fold at its right only — no state
    // pill, no count (the cards and the job's head say them); (Stage 12.4d, D635) a task's row: an icon pill (a round chip, no time), the word its title only
    expect([tasks, chain].map((g) => { const h = g.querySelector(".amap-g-h")!; return [h.querySelector(".amap-st, .amap-g-n, .amap-pi, .amap-pd, .amap-said"), h.textContent]; }))
      .toEqual([[null, `Tasks${tt("ag.tasksHint")}`], [null, "Chain▸✓Done 1"]]);
    const heads = [tasks.querySelector('[data-f="todo/t7"] .amap-st')!];
    expect(heads.map((p) => [icon(p), seen(p), p.getAttribute("title"), p.classList.contains("amap-st--solo")]))
      .toEqual([["dot", "", tt("todo.live.delegated"), true]]);
    // (Stage 12.9h, D664) two groups: each its small head; the chain's head says no flow in words (its arrows do)
    const more = chain.querySelector<HTMLElement>(".amap-g-more")!;
    expect([chain.querySelector(".amap-g-t")!.textContent, chain.querySelector(".amap-g-flow"), more.textContent, more.getAttribute("aria-expanded"), [...chain.querySelectorAll<HTMLElement>("[data-f]")].map((n) => n.dataset.f)])
      .toEqual(["Chain", null, "▸✓Done 1", "false", ["todo/t2", "todo/t4"]]);
    await act(async () => { more.click(); });
    const t1 = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t1"]')!;
    expect([t1.tagName, t1.getAttribute("role"), t1.querySelector(".amap-l3")!.textContent, more.getAttribute("aria-expanded")]).toEqual(["DIV", "button", "read every file of the payment module", "true"]);
    // (Stage 12.9h, D664) a card's first line only for a pill with a time: t1 (mine, no time) its mark at its title's start,
    // no owner chip (mine: no "Me"); t4 (runner's, no time) its owner chip at its title line's right; t7's row has its chip
    const t4c = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t4"]')!, t7r = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t7"]')!;
    expect([t1.querySelector(".amap-l1"), icon(t1.querySelector(".amap-tt > .amap-st--in")!), t1.querySelector(".amap-by"), t4c.querySelector(".amap-l1"), t4c.querySelector(".amap-tl > .amap-tt > .amap-st--in") !== null, t4c.querySelector(".amap-tl > .amap-by")?.textContent, t7r.classList.contains("amap-row--bare")])
      .toEqual([null, "check", null, null, true, "runner", false]);
    expect([document.querySelectorAll("#amap-map .amap-by--me").length, /(^|\W)Me(\W|$)/.test(band("todo")!.textContent!)]).toEqual([0, false]);
    // the run under t7 (its Fold folds it), the agents (folded while the plan shows: only "loose", not the run's node), the ended run folded
    expect(band("run:wf1")!.closest(".amap-band--sub, [data-band='todo']")).not.toBeNull();
    const a = band("run:wf1")!.querySelector<HTMLElement>('[data-f="wf1/a"]')!;
    expect([a.tagName, a.getAttribute("role"), a.dataset.peek]).toEqual(["DIV", "button", undefined]);
    expect(band("agents")!.querySelector(".amap-tog")!.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { band("agents")!.querySelector<HTMLElement>(".amap-tog")!.click(); });
    expect([...band("agents")!.querySelectorAll<HTMLElement>("[data-f]")].map((n) => n.dataset.f)).toEqual(["agent/12"]);
    // (Stage 12.2a, D621) the ended runs in one group, folded; unfolded, each run's band folded
    expect([band("ended")!.querySelector(".amap-bt")!.textContent, band("run:wf2")]).toEqual([`${tt("ag.ended")} 1`, null]);
    await act(async () => { band("ended")!.querySelector<HTMLElement>(".amap-tog")!.click(); });
    expect(band("run:wf2")!.querySelector("[data-f]")).toBeNull();
    const fold = band("todo")!.querySelector<HTMLElement>(".amap-fold")!;
    await act(async () => { fold.click(); });
    expect(band("run:wf1")).toBeNull();
    await act(async () => { band("todo")!.querySelector<HTMLElement>(".amap-fold")!.click(); });
    expect(band("run:wf1")).not.toBeNull();
    // no button inside a link
    expect(document.querySelectorAll("#amap-map a button").length).toBe(0);
    await act(async () => { closeAgentMap(); });
    expect($("#amap-map")!.hidden).toBe(true);
    // (Stage 12.4b) opened again: folded again (a fold is never kept)
    await act(async () => { openAgentMap(); });
    await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
    expect([$('#amap-map [data-f="todo/t1"]'), $("#amap-map .amap-g-more")!.getAttribute("aria-expanded"), localStorage.getItem("piayn.agmap.fold")?.includes("t1") ?? false]).toEqual([null, "false", false]);
    await act(async () => { closeAgentMap(); });
  });

  test("the graph view: one edge per after, the levels top to bottom (Stage 12.1o, D617); the list view: no SVG, \"← t1\", kept in this browser", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    const todo = band("todo")!;
    // (Stage 12.4b, D632) the chain's small graph: its done head t1 folded — no edge until it opens; t7 (linked to none) a row, in no graph
    expect([todo.querySelector(".amap-chain")!.querySelectorAll("svg.amap-edges path.amap-e").length, todo.querySelectorAll(".amap-g .amap-graph").length]).toEqual([0, 1]);
    await act(async () => { todo.querySelector<HTMLElement>(".amap-g-more")!.click(); });
    expect(todo.querySelector(".amap-graph")!.querySelectorAll("svg.amap-edges path.amap-e").length).toBe(2);
    // (Stage 12.2a, D621) an arrowhead each; not measured here (no layout): the band is GRAPH_WIDTH wide — one card a
    // line (BOX.w 240); t1 (something waits for it) on its level's last line, t1 → t4 passes t2: the cards right of the lane
    expect([...todo.querySelector(".amap-graph")!.querySelectorAll<SVGPathElement>("path.amap-e")].map((p) => [p.getAttribute("class"), p.getAttribute("marker-end"), $(`#amap-map marker${p.getAttribute("marker-end")!.slice(4, -1)}`)?.tagName.toLowerCase()]))
      .toEqual([["amap-e amap-e--hot", "url(#amap-arr-todo_c_t1-hot)", "marker"], ["amap-e amap-e--hot", "url(#amap-arr-todo_c_t1-hot)", "marker"]]);
    const at = (k: string) => { const s = todo.querySelector<HTMLElement>(`[data-k="${k}"]`)!.style; return [...(s.transform.match(/translate\((\d+)px, (\d+)px\)/) ?? []).slice(1).map(Number), s.width]; };
    const [x1, y1, w] = at("t1"), [x2, y2] = at("t2"), [, y4] = at("t4");
    expect([y1! < y2!, y2! < y4!, x1, x2, w, todo.querySelector('[data-k="t7"]')]).toEqual([true, true, BOX.lane, BOX.lane, `${GRAPH_WIDTH - BOX.lane}px`, null]);
    // no level head lines in a chain (its edges say the order): the first card at the top
    expect([todo.querySelector(".amap-chain")!.querySelectorAll(".amap-col-h").length, y1]).toEqual([0, 0]);
    expect(todo.querySelector<HTMLElement>(".amap-cards")!.style.width).toBe(`${GRAPH_WIDTH}px`);
    // the head's List | Graph shows at every width (the graph is no wider than its band) (English here; Stage 12.9t,
    // D667: translated in another language)
    expect([...document.querySelectorAll("#amap-map .amap-seg-b")].map((b) => b.textContent)).toEqual(["List", "Graph"]);
    // (Stage 12.9h, D664) the graph view: the arrows only — no card's line of links, no "← t1"
    expect([todo.querySelectorAll(".amap-rel").length, [...todo.querySelectorAll(".amap-l3")].some((x) => x.textContent!.includes("←"))]).toEqual([0, false]);
    expect([...band("run:wf1")!.querySelectorAll(".amap-col-h")].map((h) => h.textContent)).toEqual([tt("ag.wave", { n: 1 }), tt("ag.wave", { n: 2 })]);
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".amap-seg-b")].find((b) => b.textContent === tt("ag.viewList"))!.click(); });
    expect([document.querySelectorAll("#amap-map svg.amap-edges").length, localStorage.getItem("piayn.agmap.view")]).toEqual([0, "list"]);
    // (Stage 12.9o) the list view's group heads: their words only too (no state pill, no count)
    expect([...band("todo")!.querySelectorAll(".amap-g-h")].map((h) => [h.querySelector(".amap-st, .amap-g-n, .amap-said"), h.querySelector(".amap-g-t")!.textContent]))
      .toEqual([[null, "Tasks"], [null, "Chain"]]);
    // (Stage 12.4b; the mock's line B) the list view (no arrows): a chain card's links — t2 waits for t1 (done: ✓), t1 frees t2 and t4
    expect([band("todo")!.querySelector('[data-f="todo/t2"] .amap-rel')!.textContent, band("todo")!.querySelector('[data-f="todo/t1"] .amap-rel')!.textContent]).toEqual([`${tt("todo.live.waiting")}t1✓`, "→ t2· t4"]);
    const s = mapState();
    s.progress.nodes[0] = node("t1", "open");
    await setState(s);
    // (t1 open: no done head; t2's line B in place of the old "← t1", in the list view too)
    expect([band("todo")!.querySelector('[data-f="todo/t2"] .amap-rel')!.textContent, band("todo")!.querySelector('[data-f="todo/t2"] .amap-l3')]).toEqual([`${tt("todo.live.waiting")}t1`, null]);
    expect(band("todo")!.querySelector('[data-f="todo/t2"]')!.className).toBe("amap-n amap-t amap-n--waiting");
    // (Stage 12.9h, D664) none done: no empty bar; (Stage 12.9j) no jobs: no ✓ chip either — the band's head says 0/4
    expect([$("#amap-map .amap-sum-b--done"), $("#amap-map .amap-sum-w > progress"), seen(band("todo")!.querySelector(".amap-bs .amap-bw--done")!)]).toEqual([null, null, "0/4"]);
    await act(async () => { closeAgentMap(); });
    await act(async () => { openAgentMap(); });
    await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
    expect(document.querySelectorAll("#amap-map svg.amap-edges").length).toBe(0);
    localStorage.removeItem("piayn.agmap.view");
    await act(async () => { closeAgentMap(); });
  });

  test("the next state redraws a card's state; Retry posts the node; nothing to show: the empty line", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    const s = mapState();
    s.subagents[0] = { name: "runner", id: "11", status: "idle", answeredAt: Date.now() };
    await setState(s);
    expect(band("todo")!.querySelector('[data-f="todo/t4"]')!.className).toBe("amap-n amap-t amap-n--reported");
    // (Stage 12.5d, D645) its own background task will wake it: handed off, the card says what it waits for
    await setState({ ...s, subagents: [{ ...s.subagents[0], waking: true }, ...s.subagents.slice(1)] });
    const t4 = band("todo")!.querySelector('[data-f="todo/t4"]')!;
    expect([t4.className, t4.querySelector(".amap-l3")?.textContent]).toEqual(["amap-n amap-t amap-n--delegated", `${tt("ag.bgWaits")} · ☑ 2/4`]);
    await setState(s);
    W.fakeApi({ "/api/sessions/5/workflows/wf1/retry": {} });
    await act(async () => { band("run:wf1")!.querySelector<HTMLElement>(".amap-retry")!.click(); });
    await waitFor(() => expect(W.calls).toEqual(["/api/sessions/5/workflows/wf1/retry"]));
    // (Stage 12.9p, D664 supplement) a plan of runs only: each run's band head says done of total (wf.done), so the
    // summary has no ✓ chip and no bar — the head's words are not said again
    const wf1 = { ...s.workflows[0], nodes: [{ id: "c", state: "completed", wave: 1, dependsOn: [] }, ...s.workflows[0].nodes] };
    await setState({ workflows: [wf1], subagents: [s.subagents[2]] });
    await waitFor(() => expect(band("todo")).toBeNull());
    // (Stage 12.9q) nor a working or failed chip: the head says "running" and its failed count (no chip left: no summary
    // line); the head says each thing once — no "wave 1/2" (the level heads say it), no "1 running" ("running" says it)
    const runHead = () => band("run:wf1")!.querySelector(".amap-band-h .amap-bs")!.textContent;
    expect([[...document.querySelectorAll<HTMLElement>("#amap-map .amap-sum-b")].map((b) => b.dataset.cat), $("#amap-map .amap-sum"), $("#amap-map .amap-sum-w > progress"), runHead()])
      .toEqual([[], null, null, `${tt("wf.status.running")} · ${tt("wf.done", { done: 1, total: 3 })}, ${tt("wf.failed", { count: 1 })}`]);
    // an agent at work: its chip (no run head says it)
    await setState({ workflows: [wf1], subagents: [s.subagents[2], { ...s.subagents[1], status: "working" }] });
    await waitFor(() => expect([...document.querySelectorAll<HTMLElement>("#amap-map .amap-sum-b")].map((b) => b.dataset.cat)).toEqual(["working"]));
    // a run that failed (ended: opened for it): its state says its one failed node, no failed count after it
    await setState({ workflows: [{ ...wf1, status: "failed" }], subagents: [s.subagents[2]] });
    await act(async () => { openAgentMap({ run: "wf1" }); });
    await waitFor(() => expect(runHead()).toBe(`${tt("wf.status.failed")} · ${tt("wf.done", { done: 1, total: 3 })}`));
    // (Stage 12.9s) two failed or stopped nodes: the state word does not say how many — the count stays
    const failedHead = `${tt("wf.status.failed")} · ${tt("wf.done", { done: 1, total: 4 })}, ${tt("wf.failed", { count: 2 })}`;
    const more = (state: string) => ({ ...wf1, status: "failed", nodes: [...wf1.nodes, { id: "d", state, wave: 2, dependsOn: ["a"] }] });
    await setState({ workflows: [more("failed")], subagents: [s.subagents[2]] });
    await waitFor(() => expect(runHead()).toBe(failedHead));
    await setState({ workflows: [more("stopped")], subagents: [s.subagents[2]] });
    await waitFor(() => expect(runHead()).toBe(failedHead));
    await setState({});
    expect([$("#amap-map .amap-empty")!.textContent, document.querySelectorAll("#amap-map [data-band]").length]).toEqual([tt("ag.empty"), 0]);
    await act(async () => { closeAgentMap(); });
  });

  // (Stage 12.0d, D611) old code: no #amap-sw, the phone's pane over the whole screen (no layer, no dot)
  test("a phone: the [Conversation | Map] switch in the top bar, the map screen in the log's place (one history step: Back, Esc, Conversation), the dot when the plan changes", async () => {
    try { localStorage.clear(); } catch {}
    const vp = (width: number, height = 800) => act(() => { (window as any).happyDOM.setViewport({ width, height }); });
    const was = [innerWidth, innerHeight];
    await vp(390);
    try {
      await W.shell();
      await act(async () => { stores().session.setState({ sid: "5", state: {} }); agmSession("5"); agmState({}); });
      const sw = $("#amap-sw")!, btn = $("#amap-btn") as HTMLButtonElement;
      expect([sw.hidden, sw.parentElement!.classList.contains("topbar") || !!sw.closest(".topbar")]).toEqual([true, true]);
      // a plan shows: the switch (not the desktop's button), no automatic opening on a phone — a dot on Map (the plan is new)
      const s = mapState();
      await setState(s);
      await act(async () => { agmState(s); });
      await waitFor(() => expect(sw.hidden).toBe(false));
      const chat = sw.querySelector<HTMLButtonElement>(".amap-sw-chat")!, map = sw.querySelector<HTMLButtonElement>(".amap-sw-map")!;
      expect([btn.hidden, agm.getState().open, sw.getAttribute("role"), sw.getAttribute("aria-label"), chat.textContent, chat.getAttribute("aria-pressed"), map.textContent, map.getAttribute("aria-pressed"), !!map.querySelector(".amap-dot")])
        .toEqual([true, false, "group", tt("ag.switch"), tt("ag.chat"), "true", tt("ag.map"), "false", true]);
      expect(map.getAttribute("aria-label")).toBe(tt("ag.mapChanged"));
      // the same plan again: nothing new (the dot stays until the map shows)
      await act(async () => { agmState(mapState()); });
      expect([agm.getState().open, agm.getState().dot]).toEqual([false, true]);
      // Map: the map screen (no edge, the log's place: #app.amap-phone), one layer, the dot gone
      await act(async () => { map.click(); });
      await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
      expect([$("#amap-map")!.hidden, $("#app")!.classList.contains("amap-phone"), $("#app")!.classList.contains("amap-on"), $("#amap-map .amap-sep"), layers.map(([k]) => k), map.getAttribute("aria-pressed"), chat.getAttribute("aria-pressed"), !!map.querySelector(".amap-dot")])
        .toEqual([false, true, false, null, ["agent-map"], "true", "false", false]);
      // Back (the layer's close): the conversation again, the focus to where it was opened from
      await act(async () => { layers[0][1](); });
      await waitFor(() => expect(layers.length).toBe(0));
      expect([$("#amap-map")!.hidden, $("#app")!.classList.contains("amap-phone"), chat.getAttribute("aria-pressed"), document.activeElement]).toEqual([true, false, "true", map]);
      // Conversation returns too; Esc on the switch or in the map too
      await act(async () => { map.click(); });
      await act(async () => { chat.click(); });
      await waitFor(() => expect([agm.getState().open, layers.length]).toEqual([false, 0]));
      await act(async () => { map.click(); });
      await act(async () => { sw.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await waitFor(() => expect([agm.getState().open, layers.length, document.activeElement]).toEqual([false, 0, chat]));
      await act(async () => { map.click(); });
      await act(async () => { $("#amap-map")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await waitFor(() => expect([agm.getState().open, layers.length]).toEqual([false, 0]));
      // the plan changes while the conversation shows: the dot again (still no switch); a state with no change: none
      const s2 = mapState();
      s2.progress.nodes[1] = node("t2", "done", { after: ["t1"] });
      await setState(s2);
      await act(async () => { agmState(s2); });
      expect([agm.getState().open, !!map.querySelector(".amap-dot"), map.getAttribute("aria-label")]).toEqual([false, true, tt("ag.mapChanged")]);
      await act(async () => { map.click(); });
      await act(async () => { chat.click(); agmState(s2); });
      expect([agm.getState().open, agm.getState().dot, map.getAttribute("aria-label")]).toEqual([false, false, null]);
      // a way in (a workflow card's Graph): the map screen with that run; another session: closed, no dot
      await act(async () => { openAgentMap({ run: "wf1" }); });
      await waitFor(() => expect([$("#amap-map")!.hidden, layers.length]).toEqual([false, 1]));
      await act(async () => { agmState(mapState()); });
      await act(async () => { stores().session.setState({ sid: "6", state: s }); agmSession("6"); agmState(s); });
      await waitFor(() => expect([agm.getState().open, agm.getState().dot, layers.length]).toEqual([false, false, 0]));
    } finally {
      await act(async () => { closeAgentMap(); stores().session.setState({ sid: "5", state: {} }); });
      await vp(was[0], was[1]);
    }
  });

  // (Stage 12.2a, D621) old code: no summary, no working-now box, no pill, no badges, one tab stop a card
  test("(Stage 12.2a, D621) seen at a glance: the summary's chips go to their cards, the working-now box, a card's pill, owner, whole title, badges and name; one tab stop with the map's keys; a polite sentence for a new state", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState(), t0 = Date.now();
    s.progress.nodes[0] = node("t1", "done", { startedAt: t0 - 400_000, since: t0 - 100_000, doneAt: t0 - 40_000 }); // (took: from its first doing)
    s.progress.nodes[2] = node("t4", "doing", { after: ["t1"], by: { subagent: "runner" }, since: t0 - 60_000 });
    s.progress.nodes.push(node("t5", "doing", { after: ["t1"], by: { subagent: "runner" }, since: t0 - 1000 }));
    s.linkedProgress[11].work = { files: 2, commits: 1, testsPass: 18, testsFail: 0 };
    s.feedback = { "todo:t4": { open: 1, answered: 0 }, "todo:t1": { open: 0, answered: 1 } };
    await open(s);
    const card = (k: string) => $(`#amap-map [data-f="${k}"]`)!;
    // the summary: working (t7, t2, t4, the run's a), its turn (t5), the answer on t1 not seen, failed (b); no zero chips
    const chips = [...document.querySelectorAll<HTMLButtonElement>("#amap-map .amap-sum-b")];
    // (Stage 12.4d, D635) a chip: its icon and its number; its sentence its name and its title (no state word shows)
    expect(chips.map((b) => [b.dataset.cat, icon(b), seen(b), b.getAttribute("aria-label"), b.title])).toEqual([
      ["working", "dot", "4", tt("ag.sum.working", { count: 4 }), tt("ag.sum.working", { count: 4 })], ["queued", "clock", "1", tt("ag.sum.queued", { count: 1 }), tt("ag.sum.queued", { count: 1 })],
      ["check", "triangle-alert", "💬 1", tt("ag.sum.fbAnswers", { count: 1 }), tt("ag.sum.fbAnswers", { count: 1 })], ["failed", "x", "1", tt("ag.sum.failed", { count: 1 }), tt("ag.sum.failed", { count: 1 })]]);
    // (Stage 12.9j, D664 supplement) a plan of no jobs: the To-do band's head says done of total — no ✓ chip, no summary bar
    expect([$("#amap-map .amap-sum")!.getAttribute("role"), $("#amap-map progress.amap-bar"), seen(band("todo")!.querySelector(".amap-bs .amap-bw--done")!)]).toEqual(["group", null, "1/5"]);
    // a chip: its first card in the drawn order (the band one card a line here: t7 first), again the next; the tab stop follows
    await act(async () => { chips[0]!.click(); });
    expect((document.activeElement as HTMLElement).dataset.f).toBe("todo/t7");
    await act(async () => { chips[0]!.click(); });
    expect([(document.activeElement as HTMLElement).dataset.f, card("todo/t2").tabIndex, card("todo/t7").tabIndex]).toEqual(["todo/t2", 0, -1]);
    // (Stage 12.4b) a chip to a card behind its chain's folded done head (t1's answer) — the fold opens, the focus on it
    expect($('#amap-map [data-f="todo/t1"]')).toBeNull();
    await act(async () => { chips[2]!.click(); });
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.f).toBe("todo/t1"));
    expect($("#amap-map .amap-g-more")!.getAttribute("aria-expanded")).toBe("true");
    // (Stage 12.9h, D664) the working-now box leaves out the rows whose card the map shows unfolded: here every one, no box
    expect($("#amap-map .amap-now")).toBeNull();
    // the To-do band folded: the box lists its cards at work (wf1/a's band is in it too), then t5 waiting its turn after
    // t4; my row says no "Me"; a row opens its card's detail (Stage 12.2f)
    await act(async () => { band("todo")!.querySelector<HTMLElement>(".amap-band-h .amap-tog")!.click(); });
    const rows = [...document.querySelectorAll<HTMLButtonElement>("#amap-map .amap-now-r")];
    expect(rows.map((r) => r.dataset.go)).toEqual(["todo/t2", "todo/t4", "todo/t7", "wf1/a", "todo/t5"]);
    expect([$("#amap-map .amap-now-h")!.textContent, rows[0]!.querySelector(".amap-now-d"), rows[1]!.querySelector(".amap-now-d")!.textContent, rows[4]!.querySelector(".amap-now-d")!.textContent])
      .toEqual([`${tt("ag.nowTitle", { count: 4 })} · ${tt("ag.nowQueued", { count: 1 })}`, null, "runner · bash bun test", `runner · ${tt("ag.turnAfter", { id: "t4" })}`]);
    // (Stage 12.4b, D633; old code: t4's detail) t4 (runner's: a session of its own) opens that session's preview, its
    // feedback box at its foot (store `card`), no detail; t2 (mine) its detail; a run node's card by Space, an agent's: their preview
    await act(async () => { rows[1]!.click(); });
    const pk = () => { const p = peekStore.getState(); return [p.open, p.id, p.card, p.kind, p.label, agm.getState().detail]; };
    expect(pk()).toEqual([true, "11", "todo/t4", "subagent", "runner", ""]);
    await act(async () => { peekClose(false); });
    await act(async () => { rows[0]!.click(); });
    await waitFor(() => expect($('#amap-map [data-detail="todo/t2"]')).not.toBeNull());
    expect(peekStore.getState().open).toBe(false);
    await act(async () => { closeDetail(); });
    // unfolded again: no box; a run node's card by Space opens its preview; a card's detail, back: the focus on the card
    await act(async () => { band("todo")!.querySelector<HTMLElement>(".amap-band-h .amap-tog")!.click(); });
    expect($("#amap-map .amap-now")).toBeNull();
    await act(async () => { card("wf1/a").dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })); });
    expect(pk()).toEqual([true, "21", "wf1/a", "workflow", "auth · a", ""]);
    await act(async () => { peekClose(false); });
    await act(async () => { card("todo/t2").click(); });
    await waitFor(() => expect($('#amap-map [data-detail="todo/t2"]')).not.toBeNull());
    await act(async () => { closeDetail(); });
    expect((document.activeElement as HTMLElement).dataset.f).toBe("todo/t2");
    // a card: the pill (its word and time: how long it took), the owner at the right, the whole title as its title, the badges (a linked session's)
    const t1 = card("todo/t1"), t4 = card("todo/t4"), t5 = card("todo/t5");
    // (Stage 12.4d, D635) the pill: its icon and the time; its word a title and a screen reader's, none shown
    const st1 = t1.querySelector(".amap-st")!, st5 = t5.querySelector(".amap-st")!;
    // (Stage 12.9h, D664) a pill with a time keeps its first line (mine: no owner chip there)
    expect([icon(st1), seen(st1), st1.getAttribute("title"), st1.querySelector(".amap-said")!.textContent, st1.parentElement!.className, t1.querySelector(".amap-by"), t1.querySelector(".amap-tt")!.getAttribute("title"), t1.querySelector(".amap-bd")?.textContent])
      .toEqual(["check", "6m 00s", `${tt("todo.live.done")} · 6m 00s`, tt("todo.live.done"), "amap-l1", null, "t1 title t1", tt("ag.b.fbAnswered", { count: 1 })]);
    expect([t4.querySelector(".amap-l1 > .amap-by")?.textContent, t4.querySelector(".amap-l1 > .amap-st .amap-tm") !== null]).toEqual(["runner", true]);
    expect([t5.className, icon(st5), st5.getAttribute("title")!.startsWith(tt("ag.turn")), seen(st5)!.includes(tt("ag.turn")), t4.className]).toEqual(["amap-n amap-t amap-n--queued-turn", "clock", true, false, "amap-n amap-t amap-n--delegated"]);
    expect([...t4.querySelectorAll(".amap-bd > span")].map((n) => n.textContent)).toEqual([tt("ag.b.files", { count: 2 }), tt("ag.b.commits", { count: 1 }), tt("ag.b.tests", { pass: 18, fail: 0 }), tt("ag.b.fbOpen", { count: 1 })]);
    const name = t4.getAttribute("aria-label")!;
    expect([name.startsWith(`t4, title t4, ${tt("todo.live.delegated")} 1m`), name.includes(tt("ag.aOwner", { name: "runner" })), name.endsWith(tt("ag.b.fbOpen", { count: 1 }))]).toEqual([true, true, true]);
    // the keys: Home, End, ] (the next needing attention), ← → within a level, ↓ the next card (no layout here)
    const key = (k: string) => act(async () => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    const at = () => (document.activeElement as HTMLElement).dataset.f;
    await key("Home");
    expect(at()).toBe("todo/t7");
    await key("]");
    expect(at()).toBe("todo/t2"); // (t1, done, passed)
    await key("ArrowRight");
    expect(at()).toBe("todo/t4");
    await key("ArrowLeft");
    await key("ArrowDown");
    expect(at()).toBe("todo/t4");
    await key("End");
    expect(at()).toBe("wf1/b");
    await key("[");
    expect(at()).toBe("wf1/a");
    expect([...document.querySelectorAll<HTMLElement>("#amap-map [data-f]")].filter((n) => n.tabIndex === 0).map((n) => n.dataset.f)).toEqual(["wf1/a"]);
    // a new state: one polite sentence
    const s2 = structuredClone(s);
    s2.progress.nodes[1] = node("t2", "done", { after: ["t1"] });
    await setState(s2);
    await waitFor(() => expect($("#amap-map .amap-said")!.textContent).toBe(`t2 ${tt("todo.live.done")}`));
    expect($("#amap-map .amap-said")!.getAttribute("aria-live")).toBe("polite");
    await act(async () => { closeAgentMap(); });
  });

  // (Stage 12.0f, D614) old code: the to-do card and the run's band show the node twice
  // (Stage 12.4d, D635) old code: no legend
  // (Stage 12.9o) old code: ? at the summary's end, a summary line with no chip
  test("(Stage 12.4d, D635) the icons' legend: ? in the pane's head beside List | Graph (Stage 12.9o) opens it (8 states, their words), Esc closes it and gives the focus back, the pane stays; the first-use line until Got it", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    const help = $("#amap-map .amap-head > .amap-seg + .amap-sum-help") as HTMLButtonElement;
    expect([!!help, $("#amap-map .amap-sum .amap-sum-help")]).toEqual([true, null]);
    const pop = () => $("#amap-map .amap-legend");
    const first = () => $("#amap-map .amap-first");
    // the first-use line: under the summary, the icons and their words, Got it
    expect([help.getAttribute("aria-expanded"), help.getAttribute("aria-label"), help.title, pop(), !!first()]).toEqual(["false", tt("ag.lg.title"), tt("ag.lg.title"), null, true]);
    expect(first()!.textContent!.includes(tt("todo.live.reported"))).toBe(true);
    await act(async () => { help.click(); });
    const words = [tt("ag.lg.working"), tt("ag.turn"), tt("todo.live.waiting"), tt("todo.live.reported"), tt("todo.live.blocked"), tt("todo.live.failed"), tt("todo.live.done"), tt("todo.live.dropped")];
    expect([help.getAttribute("aria-expanded"), help.getAttribute("aria-controls") === pop()!.id, pop()!.getAttribute("role"), pop()!.getAttribute("aria-label"),
      [...pop()!.querySelectorAll(".amap-lg-w")].map((x) => x.textContent), [...pop()!.querySelectorAll(".amap-lg-i")].map(icon), pop()!.contains(document.activeElement)])
      .toEqual(["true", true, "dialog", tt("ag.lg.title"), words, ["dot", "clock", "ring", "triangle-alert", "circle-stop", "x", "check", "minus"], true]);
    // Esc: closed, the focus on ?, the pane still open (the pane's own Esc would close it)
    await act(async () => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect([pop(), document.activeElement === help, help.getAttribute("aria-expanded"), $("#amap-map")!.hidden]).toEqual([null, true, "false", false]);
    // a click outside closes it too
    await act(async () => { help.click(); });
    expect(pop()).not.toBeNull();
    await act(async () => { $("#amap-map .amap-head")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(pop()).toBeNull();
    // the focus leaving it closes it too
    await act(async () => { help.click(); });
    await act(async () => { $("#amap-map .amap-x")!.focus(); });
    expect(pop()).toBeNull();
    // Got it: the line gone, kept in this browser (opened again: no line, ? still there)
    await act(async () => { first()!.querySelector<HTMLButtonElement>("button")!.click(); });
    expect([first(), localStorage.getItem("piayn.agmap.legend")]).toEqual([null, "1"]);
    await act(async () => { closeAgentMap(true); });
    await act(async () => { openAgentMap(); });
    await waitFor(() => expect($("#amap-map .amap-head .amap-sum-help")).not.toBeNull());
    expect(first()).toBeNull();
    // (Stage 12.9j, D664 supplement) nothing at work: no working chip (D621 had a grey "0"), no ✓ chip (the band's head
    // says 0/2) — ? stays; one chain alone with no fold at its head: no group head (the job's or band's head says it)
    await setState({ progress: { done: 0, total: 2, source: "todo", steps: [], nodes: [node("t1", "open"), node("t2", "open", { after: ["t1"] })] } });
    await waitFor(() => expect($('#amap-map [data-f="todo/t2"]')).not.toBeNull());
    // (Stage 12.9o) no chip: no summary line (? is in the head)
    expect([document.querySelectorAll("#amap-map .amap-sum-b").length, $("#amap-map .amap-sum"), !!$("#amap-map .amap-head .amap-sum-help"), document.querySelectorAll("#amap-map .amap-chain").length, $("#amap-map .amap-g-h")]).toEqual([0, null, true, 1, null]);
    // the first-use line still shows with no chip (at the body's top, where the summary would be)
    localStorage.removeItem("piayn.agmap.legend");
    await act(async () => { closeAgentMap(true); });
    await act(async () => { openAgentMap(); });
    await waitFor(() => expect(first()).not.toBeNull());
    expect([$("#amap-map .amap-sum"), first()!.closest(".amap-body") !== null]).toEqual([null, true]);
    await setState(mapState()); // (the next test opens on this state: no change of what works to follow)
    await act(async () => { closeAgentMap(); });
  });

  test("a to-do node by {workflow, node}: one card, that node's (its session, its state, its Retry); the run's band without it", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState();
    s.progress.nodes[3] = node("t7", "open", { by: { workflow: "auth", node: "b" } });
    s.progress.nodes.push(node("t8", "open", { by: { workflow: "auth", node: "a" } }));
    await open(s);
    expect([...document.querySelectorAll<HTMLElement>("#amap-map [data-band]")].map((b) => b.dataset.band)).toEqual(["todo", "agents", "ended"]);
    expect(document.querySelectorAll('#amap-map [data-f^="wf1/"]').length).toBe(0);
    const t8 = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t8"]')!;
    expect([t8.tagName, t8.className]).toEqual(["DIV", "amap-n amap-t amap-row amap-n--delegated"]); // (linked to none: a task's row)
    expect(t8.querySelector(".amap-by")!.textContent).toBe(`${tt("wf.card", { name: "auth" })} · a`);
    const t7 = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t7"]')!;
    expect([t7.tagName, t7.className]).toEqual(["DIV", "amap-n amap-t amap-row amap-n--failed"]);
    W.fakeApi({ "/api/sessions/5/workflows/wf1/retry": {} });
    await act(async () => { t7.parentElement!.querySelector<HTMLElement>(".amap-retry")!.click(); });
    await waitFor(() => expect(W.calls).toEqual(["/api/sessions/5/workflows/wf1/retry"]));
    expect(document.querySelectorAll("#amap-map a button").length).toBe(0);
    await act(async () => { closeAgentMap(); });
  });

  test("(Stage 12.0g, D615) a worktree node's card has its branch chip: in the run's band, and on the to-do card that is that node's", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState();
    s.workflows[0].nodes[0].branch = "piayn/21";
    await open(s);
    const chip = $('#amap-map [data-f="wf1/a"] .amap-wt')!;
    expect([chip.textContent, chip.title, !!$('#amap-map [data-f="wf1/b"] .amap-wt')]).toEqual(["piayn/21", "piayn/21", false]);
    await act(async () => { closeAgentMap(); });
    const m = mapState();
    m.workflows[0].nodes[0].branch = "piayn/21";
    m.progress.nodes.push(node("t8", "open", { by: { workflow: "auth", node: "a" } }));
    await open(m);
    expect(band("todo")!.querySelector('[data-f="todo/t8"] .amap-wt')!.textContent).toBe("piayn/21");
    await act(async () => { closeAgentMap(); });
  });

  test("opened for a run: that run's band shows unfolded (an ended one too)", async () => {
    try { localStorage.clear(); } catch {}
    await W.shell();
    await setState(mapState());
    await act(async () => { openAgentMap({ run: "wf2" }); });
    await waitFor(() => expect(band("run:wf2")?.querySelector('[data-f="wf2/x"]')).not.toBeNull());
    expect(agm.getState().run).toBe("wf2");
    await act(async () => { closeAgentMap(); });
  });
  // (Stage 12.3b, D625; design jobs §1) old code: no job band (one "To-do" band of all the nodes)
  // (Stage 12.9h, D664) old code: the filter row, the ended jobs a line each under a heading, ✓ and a bar at 0, Me in a job's head
  test("a plan of more jobs: a band per job in order, no filter, the ended ones folded in one line (their count, when the last ended; this pane's) that a way in opens, Show in chat", async () => {
    try { localStorage.clear(); } catch {}
    const jobState = (): any => ({
      progress: { done: 2, total: 5, source: "todo", steps: [], nodes: [
        node("w1", "done", { job: "j1" }), node("w2", "doing", { job: "j1", after: ["w1"], since: Date.now() - 1000, by: { subagent: "helper" } }),
        node("s1", "blocked", { job: "j2" }),
        node("d1", "done", { job: "j3" }), node("d2", "done", { job: "j3", after: ["d1"] }),
      ], jobs: [
        { id: "j1", name: "Work map", state: "doing", done: 1, total: 2, at: 10, lastAt: 300, from: "41" },
        { id: "j2", name: "Scroll", state: "blocked", done: 0, total: 1, blocked: 1, at: 20, lastAt: 100 },
        { id: "j3", name: "Tool names", state: "done", done: 2, total: 2, at: 5, lastAt: 90, endedAt: 90, from: "7" },
      ] },
    });
    await open(jobState());
    const jobs = () => [...document.querySelectorAll<HTMLElement>("#amap-map [data-job]")];
    await waitFor(() => expect(jobs().map((x) => x.dataset.job)).toEqual(["j2", "j1"]));
    expect([band("todo"), $("#amap-map .amap-jf"), $("#amap-map .amap-job-hid"), localStorage.getItem("piayn.agmap.jobs")]).toEqual([null, null, null, null]);
    const [j2, j1] = jobs();
    // (Stage 12.9p, D664 supplement; was: two open jobs, the summary's ✓ and its bar) no ✓ chip, no summary bar however many
    // jobs are open — each job's head says its done of total (and its bar once one is done); no "Me"
    const doneChip = () => $("#amap-map .amap-sum-b--done");
    expect([doneChip(), $("#amap-map .amap-sum-w > progress"), [...document.querySelectorAll<HTMLElement>("#amap-map .amap-sum-b")].map((b) => b.dataset.cat), !!j2!.querySelector(".amap-job-bar"), !!j1!.querySelector(".amap-job-bar"), j1!.querySelector(".amap-job-c b")?.textContent, j1!.querySelector(".amap-job-o"), /(^|\W)Me(\W|$)/.test(j1!.querySelector(".amap-job-h")!.textContent!)])
      .toEqual([null, null, ["blocked"], false, true, "1/2", null, false]);
    // (Stage 12.4b) the chain w1 → w2 in the job's band, its done head w1 folded until opened (one chain: its head for the fold)
    expect([...j1!.querySelectorAll("[data-f]")].map((x) => (x as HTMLElement).dataset.f)).toEqual(["todo/w2"]);
    await act(async () => { j1!.querySelector<HTMLElement>(".amap-g-more")!.click(); });
    expect([...j1!.querySelectorAll("[data-f]")].map((x) => (x as HTMLElement).dataset.f)).toEqual(["todo/w1", "todo/w2"]);
    expect(j1!.querySelectorAll(".amap-edges path.amap-e").length).toBe(1);
    // s1 (mine, blocked, linked to none): a bare row — no owner chip, no time
    expect(j2!.querySelector('[data-f="todo/s1"]')!.className).toBe("amap-n amap-t amap-row amap-row--bare amap-n--blocked");
    // the head's words in English
    expect([j1!.querySelector(".amap-job-c small")!.textContent, j1!.querySelector(".amap-job-go")!.textContent, j1!.querySelector(".amap-job-w")!.textContent]).toEqual(["steps", "Show in chat ↗", tt("ag.jobLast", { time: fmtClock(300) })]);
    // (Stage 12.9t, D667; Stage 12.9r, D666: only the words on a line with translated ones; D632: English in every
    // language) on a Korean screen every word of the map is Korean: n/m done (not "steps": the run heads' waves are
    // 단계), last, Show in chat, the Ended jobs line — no English word but the people's (ids, titles, names)
    const was = W.I18N.locale();
    try {
      await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
      await waitFor(() => expect(jobs()[1]!.querySelector(".amap-job-go")!.textContent).toBe("대화에서 보기 ↗"));
      const k1 = jobs()[1]!;
      expect([k1.querySelector(".amap-job-c")!.textContent, k1.querySelector(".amap-job-w")!.textContent, $("#amap-map .amap-jl-t")!.textContent])
        .toEqual(["1/2 완료", `마지막 ${fmtClock(300)}`, "끝난 작업 1"]);
      const pane = $("#amap-map")!, people = /\b(Work map|Scroll|Tool names|helper|title [a-z]\d|[a-z]\d)\b/g, texts: string[] = [];
      // (the live region's last sentence left out: said before, in English)
      for (let w = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT), n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement!.closest("[aria-live]")) texts.push(n.nodeValue!);
      for (const e of pane.querySelectorAll("[title], [aria-label]")) texts.push(e.getAttribute("title") || "", e.getAttribute("aria-label") || "");
      expect(texts.filter((s) => /[A-Za-z]/.test(s.replace(people, "")))).toEqual([]);
    } finally {
      await act(async () => { W.I18N.setLocale(was, { persist: false }); });
    }
    // (Stage 12.4d, D635) a job's head: its state an icon, its word the title and the head button's name
    const js = j2!.querySelector(".amap-job-st")!;
    expect([icon(js), seen(js), js.getAttribute("title"), js.querySelector(".amap-said")?.textContent, j1!.querySelector(".amap-job-c b")?.textContent, !!j1!.querySelector(".amap-job-go")]).toEqual(["circle-stop", "", tt("todo.live.blocked"), tt("todo.live.blocked"), "1/2", true]);
    // the ended job: behind one folded line, its count and when the last ended (as an ended job's line says it)
    const ended = () => $("#amap-map .amap-ended-b")!;
    expect([ended().textContent, ended().getAttribute("aria-expanded"), ended().querySelector(".amap-jl-r")!.textContent, $('#amap-map [data-job="j3"]')])
      .toEqual([`▸${tt("ag.jobEnded", { count: 1 })}${fmtClock(90)}`, "false", fmtClock(90), null]);
    await act(async () => { ended().click(); });
    const j3 = () => $('#amap-map [data-job="j3"]')!;
    expect([ended().getAttribute("aria-expanded"), j3().classList.contains("amap-job--line"), j3().querySelectorAll("[data-f]").length, localStorage.getItem("piayn.agmap.fold")]).toEqual(["true", true, 0, null]);
    // the job unfolded by the person: its cards, kept in this browser
    await act(async () => { j3().querySelector<HTMLButtonElement>(".amap-jl-b")!.click(); });
    // (Stage 12.4b) its chain all done: under "Done 2" (folded), then the chain's line, then its cards (no head: the line says it)
    await waitFor(() => expect(j3().querySelector(".amap-end")?.textContent).toBe("▸✓Done 2"));
    expect(j3().querySelectorAll("[data-f]").length).toBe(0);
    await act(async () => { j3().querySelector<HTMLElement>(".amap-end")!.click(); });
    await act(async () => { j3().querySelector<HTMLElement>(".amap-end--chain")!.click(); });
    expect([j3().querySelector(".amap-end--chain")!.textContent, j3().querySelectorAll("[data-f]").length, j3().querySelectorAll(".amap-chain .amap-g-h").length]).toEqual(["▾✓Chaind1 → d22", 2, 0]);
    expect(Object.entries(JSON.parse(localStorage.getItem("piayn.agmap.fold") || "{}"))).toEqual([["job:j3@5:90", false]]);
    // opened again (the job's fold forgotten here): the Ended jobs line folded again; a way in for that job (a job
    // chip in the conversation) opens the line and unfolds the job
    await act(async () => { closeAgentMap(); localStorage.removeItem("piayn.agmap.fold"); });
    await act(async () => { openAgentMap(); });
    await waitFor(() => expect(ended().getAttribute("aria-expanded")).toBe("false"));
    expect($('#amap-map [data-job="j3"]')).toBeNull();
    await act(async () => { openAgentMap({ job: "j3" }); });
    await waitFor(() => expect([ended().getAttribute("aria-expanded"), !!j3()?.querySelector(".amap-job-h")]).toEqual(["true", true]));
    // the summary's chip to a card behind it (a feedback answer not seen on d1): the line, the job and the folds open
    await act(async () => { closeAgentMap(); localStorage.removeItem("piayn.agmap.fold"); });
    await open({ ...jobState(), feedback: { "todo:d1": { open: 0, answered: 1 } } });
    await waitFor(() => expect(ended().getAttribute("aria-expanded")).toBe("false"));
    await act(async () => { $('#amap-map .amap-sum-b--check')!.click(); });
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.f).toBe("todo/d1"));
    expect([ended().getAttribute("aria-expanded"), !!j3().querySelector(".amap-job-h")]).toEqual(["true", true]);
    // one open job: no ✓ chip (its head says done of total), no summary bar
    await setState({ progress: { ...jobState().progress, nodes: jobState().progress.nodes.map((n: any) => (n.id === "s1" ? { ...n, state: "done" } : n)),
      jobs: jobState().progress.jobs.map((j: any) => (j.id === "j2" ? { ...j, state: "done", done: 1, endedAt: 120 } : j)) } });
    await waitFor(() => expect(jobs().filter((x) => !x.closest(".amap-ended")).map((x) => x.dataset.job)).toEqual(["j1"]));
    expect([doneChip(), $("#amap-map .amap-sum-w > progress"), ended().querySelector(".amap-jl-t")!.textContent, ended().querySelector(".amap-jl-r")!.textContent]).toEqual([null, null, tt("ag.jobEnded", { count: 2 }), fmtClock(120)]);
    // (Stage 12.9j, D664 supplement; mock N5) a job's owners in its head only while it is folded (unfolded, its cards' chips say them)
    const j1h = () => $('#amap-map [data-job="j1"]')!;
    // (Stage 12.9o) the not-handed chip: its sentence its title (no aria-label on a span); (Stage 12.9p) the card's name
    // says it ("To hand to helper", not "handed to helper" — a card is a button: its own name is what is read), the chip
    // hidden from a screen reader (the sentence not read twice)
    const w2 = j1h().querySelector<HTMLElement>('[data-f="todo/w2"]')!, w2c = w2.querySelector(".amap-by")!;
    expect([w2c.getAttribute("title"), w2c.getAttribute("aria-label"), w2c.querySelector(".amap-byw")!.textContent, w2c.getAttribute("aria-hidden"), j1h().querySelector(".amap-job-o")])
      .toEqual([tt("todo.byPlanned", { name: "helper" }), null, tt("todo.byPlanned", { name: "helper" }), "true", null]);
    expect([w2.getAttribute("aria-label")!.includes(tt("todo.byPlanned", { name: "helper" })), w2.getAttribute("aria-label")!.includes(tt("ag.aOwner", { name: "helper" }))]).toEqual([true, false]);
    await act(async () => { j1h().querySelector<HTMLElement>(".amap-job-b")!.click(); });
    expect([j1h().querySelector("[data-f]"), j1h().querySelector(".amap-job-o")?.textContent]).toEqual([null, "helper"]);
    await act(async () => { j1h().querySelector<HTMLElement>(".amap-job-b")!.click(); });
    expect(j1h().querySelector(".amap-job-o")).toBeNull();
    // Show in chat: the message that opened the job in the log, its ring
    const log = $("#log")!, row = document.createElement("div");
    row.dataset.eid = "41"; row.dataset.itype = "user";
    log.appendChild(row);
    await act(async () => { $('#amap-map [data-job="j1"] .amap-job-go')!.click(); });
    await waitFor(() => expect([row.dataset.jobHit, document.activeElement === row]).toEqual(["1", true]));
    row.remove();
    await act(async () => { closeAgentMap(); });
  });
  // (Stage 12.3b; map-look's proposal) old code: opening scrolled to the card at work, the summary and the box above it out of sight
  test("opening does not scroll away from the summary and the working-now box; a change of what works is followed", async () => {
    try { localStorage.clear(); } catch {}
    const went: string[] = [], was = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { went.push(this.dataset.f || this.dataset.run || this.dataset.job || this.className); };
    try {
      await open();
      // (Stage 12.9h: no working-now box — every card at work shows unfolded)
      await waitFor(() => expect([!!$("#amap-map .amap-sum"), !!$("#amap-map .amap-now"), !!$('#amap-map [data-f="todo/t2"]')]).toEqual([true, false, true]));
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      expect([went, $("#amap-map .amap-body")!.scrollTop]).toEqual([[], 0]);
      // opened again (the button, a way in): still no scroll
      await act(async () => { openAgentMap(); });
      expect(went).toEqual([]);
      // what works changes (t2 done; t4 handed off is the first at work now): the pane follows it
      const s = mapState();
      s.progress.nodes[1].state = "done";
      await setState(s);
      await waitFor(() => expect([...new Set(went)]).toEqual(["todo/t4"]));
    } finally {
      HTMLElement.prototype.scrollIntoView = was;
      await act(async () => { closeAgentMap(); });
    }
  });
});
