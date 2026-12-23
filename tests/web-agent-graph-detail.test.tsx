// related: web/features/agent-graph/Detail.tsx web/features/agent-graph/Body.tsx web/features/agent-graph/store.ts web/features/agent-graph/Feedback.tsx web/features/agent-graph/FeedbackRow.tsx web/features/agent-graph/auto.ts
// A Work map card's detail (Stage 12.2f, D621·D622; design 12.2 §3.4–§3.6): web/features/agent-graph in happy-dom with
// the open session's state and a fake api. A card's click (Enter) shows its detail in the graph's place: the head (the
// pill, the id, the level, what it waits for, the whole title, the owner, View session — the preview's link), the parts
// (the work handed, the decisions with their sources and Quote in feedback, the calls — reads in a row one line, the
// running one, a file's +/−, a test run, a commit —, what changed, the feedback sent); the next state asks with
// ?since=<cursor> and merges the calls by id; ↑ ↓ step through the band; Esc and ← Work map show the graph with the focus
// on the card and ask nothing more; a phone: one history step; a refusal's words; a card's "redone" badge.
// (Stage 12.2g, D623) The feedback box at its foot (who and when, the choices, a quote, the POST's body, a refusal's
// words and its other way), the summary's unseen answers, a phone's dot for an answer, the log's feedback card.
// Chrome: tests/e2e.d/work-detail.ts.
// Run: bun run t tests/web-agent-graph-detail.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
const layers: [string, () => void][] = [];
setPage({ currentRow: () => ({ id: "5", title: "pay refactor" }), currentSession: () => "5", desktop: () => true, backStack: {
  open: (k: string, c: () => void) => { if (!layers.some(([x]) => x === k)) layers.push([k, c]); },
  close: async (k: string) => { const i = layers.findIndex(([x]) => x === k); if (i >= 0) layers.splice(i, 1); },
  has: (k: string) => layers.some(([x]) => x === k),
} });
afterAll(() => { setPage(null); });
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

// (Stage 12.4b, D633) a card with a session of its own opens its preview (web/features/peek), the feedback box at its foot
await act(async () => { await import("../web/features/agent-graph/index.ts"); await import("../web/features/peek/index.ts"); });
const { peekStore, peekClose } = await import("../web/features/peek/store.ts");
const { openAgentMap, closeAgentMap, agm } = await import("../web/features/agent-graph/store.ts");
const { detailPace, groupCalls, mergeCalls } = await import("../web/features/agent-graph/Detail.tsx");
detailPace.ms = 0;

const node = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ id, title: `title ${id}`, state, ...extra });
function mapState(lastAt = 100): any {
  return {
    progress: { done: 1, total: 3, source: "todo", steps: [], nodes: [
      node("t1", "open", { note: "scanned", reopened: 2 }),
      node("t2", "doing", { after: ["t1"], since: Date.now() - 5000 }),
      node("t4", "doing", { after: ["t1"], by: { subagent: "runner" }, since: Date.now() - 60_000 }),
    ] },
    subagents: [{ name: "runner", id: "11", status: "working", model: "prov/gpt-x", toolset: "read-only" }],
    linkedProgress: { 11: { turns: 1, tools: 42, tokens: 1200, since: 1, lastAt, now: { tool: "edit", arg: "src/a.ts" } } },
  };
}
/** (Stage 12.4b, D633) t4 mine (no session of its own: its click shows the detail), at work after t1 done. */
function mineState(lastAt = 100): any {
  const s = mapState(lastAt);
  s.progress.nodes[0] = node("t1", "done", { note: "scanned", reopened: 2 });
  s.progress.nodes[2] = node("t4", "doing", { after: ["t1"], since: Date.now() - 60_000 });
  return s;
}
const WORK = "/api/sessions/5/work/todo%3At4", FB = "/api/sessions/5/feedback?key=todo%3At4";
const T0 = Date.UTC(2026, 11, 14, 9, 30);
const call = (id: string, tool: string, extra: Record<string, unknown> = {}) => ({ id, entry: 1, at: T0, tool, state: "ok", ...extra });
const first = {
  key: "todo:t4", owner: { subagent: "runner" }, sessionId: "11", state: "doing",
  asked: { text: "fix the parser, test it first", at: T0 },
  decisions: [{ kind: "decision", text: "keep the old API", at: T0 + 1000 }, { kind: "answer", text: "use the track", at: T0 + 2000 }, { kind: "weird", text: "a note of old" }],
  timeline: [
    call("r1", "read", { arg: "a.ts" }), call("r2", "read", { arg: "b.ts" }), call("r3", "read", { arg: "c.ts" }),
    call("e1", "edit", { arg: "src/a.ts", file: { path: "src/a.ts", added: 3, removed: 1 } }),
    call("b1", "bash", { arg: "bun run t tests/a.test.ts", state: "error", tests: { pass: 11, fail: 2 } }),
    call("c1", "bash", { arg: "git commit -m x", commit: { hash: "0123abcd9999", subject: "fix the parser" } }),
    call("e2", "edit", { arg: "src/b.ts", state: "running" }),
  ],
  earlier: 5,
  changes: { files: [{ path: "src/a.ts", added: 3, removed: 1 }], filesTotal: 1, commits: [{ hash: "0123abcd9999", subject: "fix the parser", at: T0 }], tests: { pass: 11, fail: 2, at: T0, command: "bun run t" } },
  cursor: 37,
};
const fbList = { items: [
  { id: 1, at: T0, key: "todo:t4", target: { kind: "subagent", name: "runner", sessionId: "11" }, text: "make it shorter", when: "pause", tellParent: true, redo: false, state: "answered", takenAt: T0 + 60_000, takenAfter: "edit", answer: { text: "done: shorter now", at: T0 + 120_000, sessionId: "11", entryId: 9 } },
  { id: 2, at: T0, key: "todo:t4", target: { kind: "subagent", name: "runner", sessionId: "11" }, text: "and the tests", when: "after", tellParent: true, redo: false, state: "sent" },
] };

const setState = (s: unknown) => act(() => { stores().session.setState({ sid: "5", state: s }); });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const D = () => $("#amap-map .amap-d");
const card = (k: string) => $(`#amap-map [data-f="${k}"]`)!;
async function open(s: unknown = mapState()) {
  await W.shell();
  await setState(s);
  await act(async () => { openAgentMap(); });
  await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
}
/** A step whose answers (the lazy chunk, the fake api's) land inside act. */
const settle = (f: () => unknown) => act(async () => { await f(); await new Promise((r) => setTimeout(r, 15)); });
const part = (p: string) => $(`#amap-map [data-part="${p}"]`);
const texts = (sel: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(sel)].map((n) => n.textContent);

describe("a Work map card's detail", () => {
  // old code: a linked card was a peek link and mine unfolded its note; no detail, no work route read
  test("a card's click shows its detail (head, the work handed, decisions, calls, changes, feedback); the next state asks ?since and merges by id; Esc: the graph, the focus on the card, no request more", async () => {
    try { localStorage.clear(); } catch {}
    let second: unknown = first;
    W.fakeApi({ [WORK]: () => second, [`${WORK}?since=37`]: () => second, [FB]: fbList });
    await open(mineState());
    await act(async () => { $("#amap-map .amap-g-more")!.click(); }); // (t1 done: the chain's done head, folded)
    W.calls.length = 0;
    // the card's badge: redone twice (state reopened, Stage 12.2b)
    expect(texts(".amap-bd > span", card("todo/t1"))).toEqual([tt("ag.b.reopened", { count: 2 })]);
    await settle(() => card("todo/t4").click());
    await waitFor(() => expect(part("timeline")).not.toBeNull());
    await waitFor(() => expect(part("feedback")).not.toBeNull());
    expect(W.calls.sort()).toEqual([FB, WORK]);
    // the graph is gone, the detail in its place; the focus on its title
    expect([$("#amap-map .amap-body:not(.amap-d-body)"), D()!.dataset.detail, document.activeElement]).toEqual([null, "todo/t4", $("#amap-map .amap-d-h")]);
    // (Stage 12.2g) the answered feedback's View in conversation: the child's preview (data-peek)
    const view = part("feedback")!.querySelector<HTMLAnchorElement>("a.amap-d-view")!;
    expect([view.textContent, view.dataset.peek, view.dataset.peekKind, view.dataset.peekName, part("feedback")!.querySelectorAll(".amap-d-view").length]).toEqual([tt("ag.f.view"), "11", "subagent", "runner", 1]);
    // the head
    expect([$("#amap-map .amap-d-h")!.textContent, $("#amap-map .amap-d-top")!.className, $("#amap-map .amap-d-top .amap-st")!.textContent!.startsWith(tt("todo.live.doing")), $("#amap-map .amap-d-top .amap-said")]).toEqual(["title t4", "amap-d-top amap-n--doing", true, null]); // (Stage 12.4d, D635: the detail's pill keeps its word shown)
    expect(texts(".amap-d-l1 > span:not(.amap-st)")).toEqual(["t4", tt("ag.wave", { n: 2 })]);
    // (Stage 12.4b, D633) mine: no session to view (a card with one opens its preview instead of a detail)
    expect([texts(".amap-d-who > span"), $("#amap-map .amap-d-acts")]).toEqual([["Me", tt("ag.d.askedAt", { time: texts(".amap-d-s[data-part=asked] .amap-d-n")[0] })], null]);
    // the heads and buttons (English here; Stage 12.9t, D667: another language translates them all — only the name Work
    // map stays English; D666 had only those on a line with translated words, D632 none). The box is a lazy chunk (Detail.tsx FeedbackBox): its
    // own sign to wait for — the feedback list above it comes with the fake api's answer, before the chunk may have
    // drawn (Stage 12.7f: CI run 49997177249 asserted the box's label when only the list was there)
    await waitFor(() => expect(part("feedback-box")).not.toBeNull());
    expect([texts("#amap-map .amap-d-s > h3").map((h) => h.replace(/\d.*$/, "")), $("#amap-map .amap-f-l")!.textContent, $("#amap-map .amap-f-send")!.textContent]).toEqual([["Work handed", "Decisions", "What it did", "What changed", "Feedback"], "Feedback on t4", "Send feedback"]);
    // the parts
    expect(part("asked")!.querySelector(".amap-d-box")!.textContent).toBe("fix the parser, test it first");
    expect([...part("decisions")!.querySelectorAll("li")].map((li) => [li.querySelector(".amap-d-tag")!.textContent, li.querySelector(".amap-d-tag")!.className, li.querySelector(".amap-d-pre")!.textContent]))
      .toEqual([[tt("ag.d.k.decision"), "amap-d-tag amap-d-tag--decision", "keep the old API"], [tt("ag.d.k.answer"), "amap-d-tag amap-d-tag--answer", "use the track"], [tt("ag.d.k.note"), "amap-d-tag amap-d-tag--note", "a note of old"]]);
    const quote = part("decisions")!.querySelector<HTMLButtonElement>(".amap-d-quote")!;
    expect(quote.textContent).toBe(tt("ag.d.quote"));
    // (Stage 12.2g) the feedback box takes the quote: its words in the box as a quote, the focus there, the store's words taken
    await act(async () => { quote.click(); });
    await waitFor(() => expect(($("#amap-f-text") as HTMLTextAreaElement).value).toBe("> keep the old API\n\n"));
    expect([agm.getState().quote, document.activeElement?.id]).toEqual([{ n: 1, key: "todo:t4", text: "" }, "amap-f-text"]);
    const calls = [...part("timeline")!.querySelectorAll<HTMLElement>("ol > li")];
    expect(calls.map((li) => [li.className, li.querySelector(".amap-d-tool")!.textContent, li.querySelector(".amap-d-arg")!.textContent, li.querySelector(".amap-d-res")!.textContent])).toEqual([
      ["amap-d-call amap-d-call--ok", tt("ag.d.times", { tool: "read", count: 3 }), "c.ts", ""],
      ["amap-d-call amap-d-call--ok", "edit", "src/a.ts", "+3 −1"],
      ["amap-d-call amap-d-call--error", "bash", "bun run t tests/a.test.ts", tt("ag.b.tests", { pass: 11, fail: 2 })],
      ["amap-d-call amap-d-call--ok", "bash", "git commit -m x", "0123abcd fix the parser"],
      ["amap-d-call amap-d-call--running", "edit", "src/b.ts", ""],
    ]);
    expect([calls[0]!.title, part("timeline")!.querySelector(".amap-d-more")!.textContent]).toEqual(["a.ts\nb.ts\nc.ts", tt("ag.d.earlier", { count: 5 })]);
    expect(texts(".amap-d-stat > b", part("changes")!)).toEqual([tt("ag.b.files", { count: 1 }), tt("ag.b.commits", { count: 1 }), tt("ag.b.tests", { pass: 11, fail: 2 })]);
    expect([...part("feedback")!.querySelectorAll("li")].map((li) => [li.className, li.querySelector(".amap-d-pre")!.textContent, li.querySelector(".amap-d-fbst")!.textContent, li.querySelector(".amap-d-ans")?.textContent ?? ""]))
      .toEqual([["amap-d-box amap-d-fb amap-d-fb--answered", "make it shorter", tt("ag.d.fb.answeredState"), "done: shorter now"], ["amap-d-box amap-d-fb amap-d-fb--sent", "and the tests", tt("ag.d.fb.sentState"), ""]]);
    // the linked session's next record: ?since=37; the running call done and a new one merged by id
    second = { ...first, timeline: [call("e2", "edit", { arg: "src/b.ts", file: { path: "src/b.ts", added: 1, removed: 0 } }), call("x9", "bash", { arg: "ls" })], cursor: 40 };
    W.calls.length = 0;
    await settle(() => stores().session.setState({ sid: "5", state: mineState(200) }));
    await waitFor(() => expect(texts("#amap-map [data-part=timeline] ol > li .amap-d-tool").slice(-1)[0]).toBe("bash"));
    expect(W.calls).toEqual([`${WORK}?since=37`]);
    expect(texts("#amap-map [data-part=timeline] ol > li .amap-d-res").slice(-2)).toEqual(["+1 −0", ""]);
    // Esc: the graph again, the focus on the card; a state change asks nothing more
    await act(async () => { $("#amap-map .amap-d-h")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([D(), agm.getState().open, agm.getState().detail, (document.activeElement as HTMLElement).dataset.f, card("todo/t4").tabIndex]).toEqual([null, true, "", "todo/t4", 0]);
    W.calls.length = 0;
    await setState(mineState(300));
    await new Promise((r) => setTimeout(r, 20));
    expect(W.calls).toEqual([]);
    await act(async () => { closeAgentMap(); });
  });

  test("Enter opens; ↑ ↓ step through the band in the graph's order; ← Work map shows the graph; Close closes the pane; a refusal's words", async () => {
    try { localStorage.clear(); } catch {}
    const gone = Object.assign(new Error("not here"), { code: "work_gone" });
    W.fakeApi({ "/api/sessions/5/work/todo%3At1": gone, "/api/sessions/5/feedback?key=todo%3At1": { items: [] }, "/api/sessions/5/work/todo%3At2": first, "/api/sessions/5/feedback?key=todo%3At2": { items: [] } });
    await open();
    await act(async () => { card("todo/t1").focus(); });
    await settle(() => card("todo/t1").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await waitFor(() => expect($("#amap-map .amap-d-err")).not.toBeNull());
    expect([$("#amap-map .amap-d-err")!.textContent, $("#amap-map .amap-d-err")!.getAttribute("role")]).toEqual([tt("err.work_gone"), "alert"]);
    // t1 first of its band (level 1), t2 next (t4 after it)
    const prev = $("#amap-map .amap-d-prev") as HTMLButtonElement, next = $("#amap-map .amap-d-next") as HTMLButtonElement;
    expect([prev.disabled, next.disabled, prev.getAttribute("aria-label")]).toEqual([true, false, tt("ag.d.prev")]);
    await settle(() => next.click());
    await waitFor(() => expect(D()!.dataset.detail).toBe("todo/t2"));
    await waitFor(() => expect($("#amap-map .amap-d-err")).toBeNull());
    // (Stage 12.4b, D633) t4 has a session of its own (its preview, not a detail): not a step here, t2 the last
    expect([$("#amap-map .amap-d-h")!.textContent, ($("#amap-map .amap-d-prev") as HTMLButtonElement).disabled, ($("#amap-map .amap-d-next") as HTMLButtonElement).disabled]).toEqual(["title t2", false, true]);
    // ← Work map: the graph, the focus on the card it showed last
    await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    expect([D(), (document.activeElement as HTMLElement).dataset.f]).toEqual([null, "todo/t2"]);
    // its Close closes the pane (and the detail with it)
    await settle(() => card("todo/t2").click());
    await waitFor(() => expect(D()).not.toBeNull());
    await act(async () => { ($("#amap-map .amap-d .amap-x") as HTMLButtonElement).click(); });
    expect([agm.getState().open, agm.getState().detail]).toEqual([false, ""]);
  });

  test("a phone: the detail is one history step more (Back: the graph); a workflow node with no session yet: its detail, its Retry and its key", async () => {
    try { localStorage.clear(); } catch {}
    const vp = (width: number, height = 800) => act(() => { (window as any).happyDOM.setViewport({ width, height }); });
    const was = [innerWidth, innerHeight];
    await vp(390);
    try {
      const s = mapState();
      s.workflows = [{ id: "wf1", name: "auth", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "a", state: "failed", wave: 1, dependsOn: [], retryable: true, model: "p/m-1" }] }];
      W.fakeApi({ "/api/sessions/5/work/wf%3Awf1%3Aa": { ...first, asked: undefined, key: "wf:wf1:a", decisions: [], timeline: [], earlier: 0, changes: { files: [], filesTotal: 0, commits: [] } }, "/api/sessions/5/feedback?key=wf%3Awf1%3Aa": { items: [] } });
      await open(s);
      await waitFor(() => expect(layers.map(([k]) => k)).toEqual(["agent-map"]));
      await settle(() => card("wf1/a").click());
      await waitFor(() => expect(part("timeline")).not.toBeNull());
      expect([layers.map(([k]) => k), part("timeline")!.querySelector(".amap-d-none")!.textContent, part("decisions"), part("changes")]).toEqual([["agent-map", "agent-map-detail"], tt("ag.d.noCalls"), null, null]);
      expect([$("#amap-map .amap-d .amap-retry")!.textContent, texts(".amap-d-who > span").slice(1)]).toEqual([tt("wf.retry"), ["m-1"]]);
      // Back: the graph (the map stays)
      await act(async () => { layers[1]![1](); });
      await waitFor(() => expect(layers.map(([k]) => k)).toEqual(["agent-map"]));
      expect([D(), agm.getState().open]).toEqual([null, true]);
    } finally {
      await act(async () => { closeAgentMap(); });
      await vp(was[0]!, was[1]!);
    }
  });

  test("the calls: merged by id (the newer form), the last 40; reads in a row one line (failed when one did), a running read alone", () => {
    const c = (id: string, tool = "bash", state: "ok" | "running" = "ok") => ({ id, tool, state });
    const many = Array.from({ length: 45 }, (_, i) => c(`c${i}`));
    expect(mergeCalls(many.slice(0, 40), [{ ...c("c3"), arg: "new" }, ...many.slice(40)]).map((x) => x.id)).toEqual(many.slice(5).map((x) => x.id));
    expect(mergeCalls([c("a"), c("b", "edit", "running")], [{ ...c("b", "edit") }])).toEqual([c("a"), c("b", "edit")]);
    expect(groupCalls([c("1", "read"), { ...c("2", "read"), state: "error" as const }, c("3", "edit"), c("4", "read"), c("5", "read", "running")]).map((g) => [g.c.id, g.n, g.c.state])).toEqual([["1", 2, "error"], ["3", 1, "ok"], ["4", 1, "ok"], ["5", 1, "running"]]);
  });
});

// ---- Stage 12.2g (D623, the page's side): the feedback box, the refusals' words and their other way, the summary's
// answers, the phone's dot, the log's feedback card
const { setApi } = await import("../web/core/api.ts");
const { agmState } = await import("../web/features/agent-graph/auto.ts");
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { transcriptView } = await import("../web/features/transcript/views.ts");
const { createElement } = await import("react");
const { fmtClock } = await import("../web/lib/core-sessions.ts");
const refusal = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(`refused ${code}`), { code, ...(params ? { params } : {}) });
/** The api: GETs by path, POSTs to `post` (their bodies kept). */
function api2(gets: Record<string, unknown>, post: (b: any) => unknown) {
  const posts: [string, any][] = [], got: string[] = [];
  setApi(async (path, init) => {
    if (init?.method === "POST") { const b = JSON.parse(String(init.body)); posts.push([path, b]); const v = post(b); if (v instanceof Error) throw v; return v; }
    got.push(path);
    const v = gets[path];
    if (v === undefined) throw new Error("HTTP 404");
    return typeof v === "function" ? v() : v;
  });
  return { posts, got };
}
const box = () => $("#amap-f-text") as HTMLTextAreaElement;
const type = (v: string) => act(() => { W.fireEvent.change(box(), { target: { value: v } }); });
const submit = () => settle(() => { $(".amap-f")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const SENT = { id: 3, key: "todo:t4", target: { kind: "subagent", name: "runner", sessionId: "11" }, delivery: "steer" };

describe("a Work map card's feedback (Stage 12.2g, D623)", () => {
  // old code: no box (the detail ended with its parts), no err.feedback_* texts
  // (Stage 12.4b, D633) old code: t4's click showed its detail (the box at the detail's foot)
  test("handed work at work: its card opens its session's preview, the box at its foot (the message box's place); who and when, [At the next pause | When its work ends], Tell the main agent on; sent: emptied, said; a refusal's words and Send it to the main agent", async () => {
    try { localStorage.clear(); } catch {}
    let answer: (b: any) => unknown = () => SENT;
    const a = api2({ [WORK]: first, [FB]: fbList }, (b) => answer(b));
    await open();
    await settle(() => card("todo/t4").click());
    await waitFor(() => expect($("#peek .amap-f")).not.toBeNull());
    expect([peekStore.getState().open, peekStore.getState().id, peekStore.getState().card, D(), $("#peek-form"), document.activeElement?.id, a.got])
      .toEqual([true, "11", "todo/t4", null, null, "amap-f-text", []]);
    expect([$(".amap-f-l")!.textContent, $(".amap-f-line")!.textContent, texts(".amap-f-seg button"), texts(".amap-f-seg button[aria-pressed=true]"), ($(".amap-f-tell input") as HTMLInputElement).checked, ($(".amap-f-send") as HTMLButtonElement).disabled, texts(".amap-f-note"), $(".amap-f-warn")])
      .toEqual([tt("ag.f.label", { id: "t4" }), "To runner · after its current tool call", [tt("ag.f.pause"), tt("ag.f.after")], [tt("ag.f.pause")], true, true, [tt("ag.f.readOnly")], null]);
    // When its work ends, the main agent not told
    await act(async () => { $(".amap-f-seg [data-v=after]")!.click(); });
    await act(async () => { W.fireEvent.click($(".amap-f-tell input")!); });
    await type("  shorter please  ");
    expect([$(".amap-f-line")!.textContent, ($(".amap-f-send") as HTMLButtonElement).disabled]).toEqual(["To runner · when its current work ends", false]);
    await submit();
    await waitFor(() => expect(box().value).toBe(""));
    expect(a.posts.map(([p, b]) => [p, { ...b, requestId: typeof b.requestId }])).toEqual([["/api/sessions/5/feedback", { key: "todo:t4", text: "shorter please", when: "after", tellParent: false, requestId: "string" }]]);
    expect($("#amap-map .amap-said")!.textContent).toBe("Feedback sent — To runner · when its current work ends");
    // a refusal: its words (role alert), the words kept; Send it to the main agent: the same words, to "main", a new request id
    answer = (b) => (b.to === "main" ? { ...SENT, target: { kind: "me", sessionId: "5" }, toMain: true } : refusal("feedback_target_gone", { name: "runner" }));
    await type("one more");
    await submit();
    await waitFor(() => expect($(".amap-f-err")).not.toBeNull());
    expect([$(".amap-f-err p")!.textContent, $(".amap-f-err")!.getAttribute("role"), $(".amap-f-main")!.textContent, box().value]).toEqual([tt("err.feedback_target_gone", { name: "runner" }), "alert", tt("ag.f.toMain"), "one more"]);
    await settle(() => $(".amap-f-main")!.click());
    await waitFor(() => expect($(".amap-f-err")).toBeNull());
    const [, two] = a.posts[1]!, [, three] = a.posts[2]!;
    expect([two.to, three.to, three.text, three.requestId !== two.requestId, box().value, $("#amap-map .amap-said")!.textContent]).toEqual([undefined, "main", "one more", true, "", tt("ag.f.saidMain")]);
    // (Stage 13.0a) the refusal's way's body: the box's at-once way to the main agent sends this shape too
    expect({ ...three, requestId: typeof three.requestId }).toEqual({ key: "todo:t4", text: "one more", when: "after", tellParent: false, to: "main", requestId: "string" });
    // a refusal with no other way: no button; a workflow node's state in words
    answer = () => refusal("feedback_too_long", { max: 4000 });
    await type("x");
    await submit();
    await waitFor(() => expect($(".amap-f-err")).not.toBeNull());
    expect([$(".amap-f-err p")!.textContent, $(".amap-f-main")]).toEqual([tt("err.feedback_too_long", { max: 4000 }), null]);
    answer = () => refusal("feedback_node_cancelled", { state: "skipped" });
    await submit();
    await waitFor(() => expect($(".amap-f-err p")!.textContent).toBe(tt("err.feedback_node_cancelled", { state: tt("wf.state.skipped") })));
    expect($(".amap-f-main")).not.toBeNull();
    // closed: the focus back on its card
    await act(async () => { peekClose(true); });
    expect([peekStore.getState().open, (document.activeElement as HTMLElement).dataset.f]).toEqual([false, "todo/t4"]);
    // (Stage 12.9z) a workflow node's session: the preview's box names its receiver by the short name the detail's does —
    // the node's id —, not the preview's title ("auth · a", where the particle after a · hid the subject)
    const w = mapState();
    w.workflows = [{ id: "wf1", name: "auth", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "a", state: "running", wave: 1, dependsOn: [], sessionId: "12" }] }];
    await setState(w);
    await settle(() => card("wf1/a").click());
    await waitFor(() => expect($("#peek .amap-f")).not.toBeNull());
    expect([peekStore.getState().id, $("#peek .amap-f-line")!.textContent]).toEqual(["12", "To a · after its current tool call"]);
    await act(async () => { peekClose(true); });
    await act(async () => { closeAgentMap(); });
  });

  test("an ended node: [Redo | Opinion only], Redo first; my own step: nobody else to tell; a workflow's ended node: Redo only", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState();
    s.progress.nodes[0] = node("t1", "done", { note: "scanned" });
    s.workflows = [{ id: "wf1", name: "auth", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "a", state: "failed", wave: 1, dependsOn: [], retryable: true }] }];
    const empty = { ...first, asked: undefined, decisions: [], timeline: [], earlier: 0, changes: { files: [], filesTotal: 0, commits: [] } };
    const a = api2({ "/api/sessions/5/work/todo%3At1": empty, "/api/sessions/5/feedback?key=todo%3At1": { items: [] }, "/api/sessions/5/work/wf%3Awf1%3Aa": empty, "/api/sessions/5/feedback?key=wf%3Awf1%3Aa": { items: [] }, "/api/sessions/5/work/todo%3At2": empty, "/api/sessions/5/feedback?key=todo%3At2": { items: [] }, "/api/sessions/5/work/todo%3At5": empty, "/api/sessions/5/feedback?key=todo%3At5": { items: [] }, "/api/sessions/5/work/todo%3At6": empty, "/api/sessions/5/feedback?key=todo%3At6": { items: [] }, "/api/sessions/5/work/todo%3At7": empty, "/api/sessions/5/feedback?key=todo%3At7": { items: [] } }, () => ({ ...SENT, key: "todo:t1", target: { kind: "me", sessionId: "5" }, delivery: "now", reopened: true }));
    await open(s);
    // (Stage 12.4b) t1 done: its chain's done head, folded until opened
    await act(async () => { $("#amap-map .amap-g-more")!.click(); });
    await settle(() => card("todo/t1").click());
    await waitFor(() => expect($("#amap-map .amap-f")).not.toBeNull());
    expect([texts(".amap-f-seg button"), texts(".amap-f-seg button[aria-pressed=true]"), $(".amap-f-warn")!.textContent, $(".amap-f-tell"), $(".amap-f-send")!.textContent, $(".amap-f-line")!.textContent])
      .toEqual([[tt("ag.f.redo"), tt("ag.f.opinion")], [tt("ag.f.redo")], tt("ag.f.redoWarn"), null, tt("ag.f.sendRedo"), "To the main agent · the node reopens and is redone in the same session"]);
    await type("redo it with the track");
    await submit();
    await waitFor(() => expect(a.posts.length).toBe(1));
    await act(async () => { $(".amap-f-seg [data-v=opinion]")!.click(); });
    expect([$(".amap-f-warn"), $(".amap-f-send")!.textContent, $(".amap-f-line")!.textContent]).toEqual([null, tt("ag.f.send"), "To the main agent · your opinion only; the state stays"]);
    await type("fine as it is");
    await submit();
    await waitFor(() => expect(a.posts.length).toBe(2));
    expect(a.posts.map(([, b]) => [b.key, b.redo, "tellParent" in b])).toEqual([["todo:t1", true, false], ["todo:t1", false, false]]);
    // a workflow's failed node: no Opinion only, the main agent told by default
    await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    await settle(() => card("wf1/a").click());
    await waitFor(() => expect($("#amap-map .amap-f")).not.toBeNull());
    expect([$(".amap-f-seg"), $(".amap-f-warn")!.textContent, ($(".amap-f-tell input") as HTMLInputElement).checked, $(".amap-f-l")!.textContent, $(".amap-f-line")!.textContent])
      .toEqual([null, tt("ag.f.redoWarn"), true, tt("ag.f.label", { id: "a" }), "To a · the node reopens and is redone in the same session"]);
    // (Stage 12.9z) the node reopens (the server reopens it, src/features/feedback.ts), then its owner redoes it
    await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    expect($(".amap-f-line")!.textContent).toBe("받는 이 a · 노드가 다시 열리고 같은 세션에서 다시 해요");
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    await type("again, smaller");
    await submit();
    await waitFor(() => expect(a.posts.length).toBe(3));
    expect(a.posts[2]![1]).toMatchObject({ key: "wf:wf1:a", redo: true, tellParent: true, when: "pause" });
    // (Stage 12.9w) my own step not at work (the session at rest): the line says at once, no [After the tool call | When
    // its work ends] that would say otherwise; at work (the box open): the split shows, after the tool call first; at
    // rest again: gone, and what it sends is the line's ("pause", the server's default: a receiver at rest takes it now)
    await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    await settle(() => card("todo/t2").click());
    await waitFor(() => expect($("#amap-map .amap-f")).not.toBeNull());
    expect([$(".amap-f-seg"), $(".amap-f-line")!.textContent]).toEqual([null, "To the main agent · now, in a new turn"]);
    // (Stage 12.9y) the line names who gets it, one sentence: my own step's is the main agent (its split follows the main
    // agent's work, not the node's), handed work's its owner's name, a node with no session yet its agent
    await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    expect($(".amap-f-line")!.textContent).toBe("받는 이 메인 에이전트 · 바로 새 턴으로 받아요");
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    await act(async () => { stores().session.setState({ busy: true }); });
    expect([texts(".amap-f-seg button"), texts(".amap-f-seg button[aria-pressed=true]"), $(".amap-f-line")!.textContent]).toEqual([[tt("ag.f.pause"), tt("ag.f.after")], [tt("ag.f.pause")], "To the main agent · after its current tool call"]);
    await act(async () => { $(".amap-f-seg [data-v=after]")!.click(); });
    await act(async () => { stores().session.setState({ busy: false }); });
    expect([$(".amap-f-seg"), $(".amap-f-line")!.textContent]).toEqual([null, "To the main agent · now, in a new turn"]);
    // at work again: After the tool call first again (the earlier spell's choice not kept)
    await act(async () => { stores().session.setState({ busy: true }); });
    expect(texts(".amap-f-seg button[aria-pressed=true]")).toEqual([tt("ag.f.pause")]);
    await act(async () => { $(".amap-f-seg [data-v=after]")!.click(); });
    await act(async () => { stores().session.setState({ busy: false }); });
    await type("now, please");
    await submit();
    await waitFor(() => expect(a.posts.length).toBe(4));
    expect(a.posts[3]![1]).toMatchObject({ key: "todo:t2", text: "now, please", when: "pause" });
    // (Stage 12.9z) a step not handed yet (its owner has no session): the server refuses it (feedback_no_owner) and the
    // box offers the main agent — the line names the owner by the chip's name and says so; what it sends is the same
    await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    await setState({ ...s, progress: { ...s.progress, nodes: [...s.progress.nodes, node("t5", "open", { by: { subagent: "ci-wait" } })] } });
    await settle(() => card("todo/t5").click());
    await waitFor(() => expect($("#amap-map .amap-f")).not.toBeNull());
    // (Stage 13.0a) the server refuses it surely: the main agent at once — the line says so ("To the main agent · ci-wait
    // has not started yet"), Send it to the main agent the one button, no split, no Tell the main agent
    expect([$(".amap-f-seg"), $(".amap-f-line")!.textContent, $(".amap-f-tell"), $(".amap-f-send")!.textContent, texts(".amap-f button")])
      .toEqual([null, "To the main agent · ci-wait has not started yet", null, tt("ag.f.toMain"), [tt("ag.f.toMain")]]);
    // every language the same shape: the receiver, then why or when — no particle after a name (ko 이(가))
    const lines: string[] = [];
    for (const l of ["ko", "ja", "zh-CN"]) { await act(async () => { await W.I18N.setLocale(l, { persist: false }); }); lines.push($(".amap-f-line")!.textContent!); }
    expect(lines).toEqual(["받는 이 메인 에이전트 · ci-wait 아직 시작 전", "宛先 メインエージェント · ci-wait まだ開始前", "接收方 主代理 · ci-wait 尚未开始"]);
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    await type("start with the lint");
    await submit();
    await waitFor(() => expect(a.posts.length).toBe(5));
    // the refusal's way's body (to: "main", the box's when and tellParent), at once
    expect([{ ...a.posts[4]![1], requestId: typeof a.posts[4]![1].requestId }, $("#amap-map .amap-said")!.textContent])
      .toEqual([{ key: "todo:t5", text: "start with the lint", when: "pause", tellParent: true, to: "main", requestId: "string" }, tt("ag.f.saidMain")]);
    // (Stage 13.0a) (a) a step handed to a whole workflow, no node (the server: feedback_workflow_run, its run at work or
    // not) and (b) one handed to a workflow node still queued — delegated, no session (feedback_node_not_started): no
    // split under a line that says it cannot get it; the main agent at once
    await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    const s2 = { ...s, progress: { ...s.progress, nodes: [...s.progress.nodes, node("t6", "doing", { by: { workflow: "deploy" } }), node("t7", "doing", { by: { workflow: "auth", node: "q" } }), node("t8", "doing", { by: { workflow: "auth", node: "q" } })] },
      workflows: [{ ...s.workflows[0], nodes: [...s.workflows[0].nodes, { id: "q", state: "queued", wave: 1, dependsOn: [] }] }, { id: "wf2", name: "deploy", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "b", state: "running", wave: 1, dependsOn: [], sessionId: "14" }] }] };
    await setState(s2);
    const seen: unknown[] = [];
    for (const k of ["t6", "t7", "t8"]) {
      const handed = card(`todo/${k}`).className.includes("amap-n--delegated");
      await settle(() => card(`todo/${k}`).click());
      await waitFor(() => expect($("#amap-map .amap-f")).not.toBeNull());
      seen.push([k, handed, $(".amap-f-seg"), $(".amap-f-line")!.textContent, $(".amap-f-tell"), $(".amap-f-send")!.textContent]);
      await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    }
    // (Stage 13.0d) t8, a second step naming the same node: its box is the first's (receiver, reason, the one button)
    expect(seen.pop()).toEqual(["t8", ...(seen[1] as unknown[]).slice(1)]);
    expect(seen).toEqual([["t6", true, null, "To the main agent · handed to the whole workflow deploy", null, tt("ag.f.toMain")], ["t7", true, null, "To the main agent · q has not started yet", null, tt("ag.f.toMain")]]);
    await settle(() => card("todo/t6").click());
    await waitFor(() => expect($("#amap-map .amap-f")).not.toBeNull());
    await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    expect($(".amap-f-line")!.textContent).toBe("받는 이 메인 에이전트 · 워크플로 deploy 전체에 맡김");
    // (Stage 13.0d) the refusals' words name who without a particle either
    expect([tt("err.feedback_no_owner", { name: "ci-wait" }), tt("err.feedback_target_gone", { name: "ci-wait" })])
      .toEqual(["아직 시작하지 않은 담당이에요: ci-wait — 메인 에이전트에게 보내세요", "삭제된 담당이에요: ci-wait — 메인 에이전트에게 보내세요"]);
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    await type("deploy later");
    await submit();
    await waitFor(() => expect(a.posts.length).toBe(6));
    expect({ ...a.posts[5]![1], requestId: typeof a.posts[5]![1].requestId }).toEqual({ key: "todo:t6", text: "deploy later", when: "pause", tellParent: true, to: "main", requestId: "string" });
    await act(async () => { closeAgentMap(); });
  });

  test("the summary's Needs a check counts the answers not seen here (its chip goes to their card; the detail shown: seen); a phone: an answer while the conversation shows puts the dot on Work map", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState();
    s.feedback = { "todo:t4": { open: 0, answered: 1 } };
    W.fakeApi({ [WORK]: first, [FB]: fbList });
    await open(s);
    const chip = () => $('#amap-map .amap-sum-b[data-cat="check"]') as HTMLButtonElement | null;
    // (Stage 12.4d, D635) its sentence its name; shown: the icon and "💬 1"
    expect([chip()!.getAttribute("aria-label"), chip()!.textContent, chip()!.disabled]).toEqual([tt("ag.sum.fbAnswers", { count: 1 }), "💬 1", false]);
    await act(async () => { chip()!.click(); });
    expect((document.activeElement as HTMLElement).dataset.f).toBe("todo/t4");
    // (Stage 12.4b) its preview's box shown: its answers seen
    await settle(() => card("todo/t4").click());
    await waitFor(() => expect($("#peek .amap-f")).not.toBeNull());
    await act(async () => { peekClose(true); });
    expect(chip()).toBeNull();
    await act(async () => { closeAgentMap(); });
    // a phone, the conversation showing: one more answer puts the dot (its words: an answer came)
    const vp = (width: number, height = 800) => act(() => { (window as any).happyDOM.setViewport({ width, height }); });
    const was = [innerWidth, innerHeight];
    await vp(390);
    try {
      await act(() => { agmState(s); });
      expect([agm.getState().dot, agm.getState().dotAnswer]).toEqual([false, false]);
      await act(() => { agmState({ ...s, feedback: { "todo:t4": { open: 0, answered: 2 } } }); });
      expect([agm.getState().dot, agm.getState().dotAnswer]).toEqual([true, true]);
    } finally {
      await act(async () => { openAgentMap(); });
      expect([agm.getState().dot, agm.getState().dotAnswer]).toEqual([false, false]);
      await act(async () => { closeAgentMap(); });
      await vp(was[0]!, was[1]!);
    }
  });

  test("the log's feedback card: in the session it was sent from (→ the step and who got it) and in the one that got it (from the main session, reopened); where it is from the sender's list", async () => {
    await act(async () => { stores().session.setState({ sid: "5", state: { items: [], feedback: { "todo:t4": { open: 1, answered: 1 } } } }); });
    W.fakeApi({ "/api/sessions/5/feedback": { items: [
      { id: 1, at: T0, key: "todo:t4", state: "answered", text: "x", takenAt: T0 + 60_000, takenAfter: "edit", answer: { text: "ok", at: T0 + 120_000 } },
      { id: 2, at: T0, key: "todo:t4", state: "sent", text: "y" },
    ] } });
    const items = [
      { type: "feedback", feedback: 1, text: "make it shorter", step: "t4", title: "title t4", to: { kind: "subagent", name: "runner", sessionId: "11" }, entryId: 7, at: T0 },
      { type: "feedback", feedback: 2, text: "and the tests", step: "t4", title: "title t4", fromId: "5", reopened: true, entryId: 8, at: T0 },
    ];
    const host = document.createElement("div");
    document.body.append(host);
    const r = W.render(createElement(KeyedRows, { container: host, rows: items.map((item, i) => ({ key: `f${i}`, item, sig: String(i) })), views: (it: any) => transcriptView(it.type) }), { container: document.createElement("div") });
    try {
      await waitFor(() => expect(host.querySelectorAll(".amap-fr-st").length).toBe(2));
      const rows = [...host.querySelectorAll<HTMLElement>(".amap-fr")];
      expect(rows.map((n) => [n.className, n.dataset.eid, n.querySelector(".tm-from")!.textContent, n.querySelector(".tm-from")!.getAttribute("href"), n.querySelector(".amap-fr-t")!.textContent, texts(".amap-fr-st > *", n), n.querySelector(".amap-fr-redo")?.textContent ?? "", n.querySelector(".amap-fr-src")?.getAttribute("href") ?? ""])).toEqual([
        ["tm-msg amap-fr amap-fr--answered", "7", tt("ag.fr.toStep", { step: "t4", name: "runner" }), "#11", "make it shorter", [tt("ag.d.fb.sent", { time: fmtClock(T0) }), tt("ag.d.fb.takenAfter", { time: fmtClock(T0 + 60_000), tool: "edit" }), tt("ag.d.fb.answeredState")], "", ""],
        ["tm-msg amap-fr amap-fr--sent", "8", tt("ag.fr.about", { about: "t4 title t4" }), null, "and the tests", [tt("ag.d.fb.sent", { time: fmtClock(T0) }), tt("ag.d.fb.sentState")], tt("ag.fr.reopened"), "#5"],
      ]);
      // (Stage 12.3e) the session that got it open (11, the subagent's): its state's mirror of 5's items moves its card —
      // asked again, drawn over with the mirror; 5 gone (its GET fails): the mirror's last step
      const got = () => host.querySelector<HTMLElement>(`.amap-fr[data-eid="8"]`)!;
      const sent = { state: "sent", at: T0 }, answered = { state: "answered", at: T0, takenAt: T0 + 60_000, answeredAt: T0 + 120_000 };
      W.fakeApi({ "/api/sessions/5/feedback": { items: [{ id: 2, at: T0, key: "todo:t4", state: "sent", text: "y" }] } });
      await settle(() => { stores().session.setState({ sid: "11", state: { items: [], feedbackGot: { "5:2": sent } } }); });
      await waitFor(() => expect(got().className).toBe("tm-msg amap-fr amap-fr--sent"));
      W.fakeApi({ "/api/sessions/5/feedback": { items: [{ id: 2, at: T0, key: "todo:t4", state: "answered", text: "y", takenAt: T0 + 60_000, takenAfter: "edit", answer: { text: "ok", at: T0 + 120_000 } }] } });
      await settle(() => { stores().session.setState({ sid: "11", state: { items: [], feedbackGot: { "5:2": answered } } }); });
      await waitFor(() => expect([got().className, texts(".amap-fr-st > *", got())]).toEqual(["tm-msg amap-fr amap-fr--answered", [tt("ag.d.fb.sent", { time: fmtClock(T0) }), tt("ag.d.fb.takenAfter", { time: fmtClock(T0 + 60_000), tool: "edit" }), tt("ag.d.fb.answeredState")]]));
      W.fakeApi({ "/api/sessions/5/feedback": new Error("HTTP 404") });
      await settle(() => { stores().session.setState({ sid: "11", state: { items: [], feedbackGot: { "5:2": answered, "5:3": sent } } }); });
      await waitFor(() => expect([got().className, texts(".amap-fr-st > *", got())]).toEqual(["tm-msg amap-fr amap-fr--answered", [tt("ag.d.fb.sent", { time: fmtClock(T0) }), tt("ag.d.fb.taken", { time: fmtClock(T0 + 60_000) }), tt("ag.d.fb.answeredState")]]));
    } finally {
      r.unmount();
      host.remove();
    }
  });
});
