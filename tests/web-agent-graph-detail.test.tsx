// related: web/features/agent-graph/Detail.tsx web/features/agent-graph/Body.tsx web/features/agent-graph/store.ts
// A Work map card's detail (Stage 12.2f, D621·D622; design 12.2 §3.4–§3.6): web/features/agent-graph in happy-dom with
// the open session's state and a fake api. A card's click (Enter) shows its detail in the graph's place: the head (the
// pill, the id, the level, what it waits for, the whole title, the owner, View session — the preview's link), the parts
// (the work handed, the decisions with their sources and Quote in feedback, the calls — reads in a row one line, the
// running one, a file's +/−, a test run, a commit —, what changed, the feedback sent); the next state asks with
// ?since=<cursor> and merges the calls by id; ↑ ↓ step through the band; Esc and ← Work map show the graph with the focus
// on the card and ask nothing more; a phone: one history step; a refusal's words; a card's "redone" badge.
// Chrome: tests/e2e.d/work-detail.ts.
// Run: bun run t tests/web-agent-graph-detail.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
const layers: [string, () => void][] = [];
setPage({ currentRow: () => ({ id: "5", title: "pay refactor" }), backStack: {
  open: (k: string, c: () => void) => { if (!layers.some(([x]) => x === k)) layers.push([k, c]); },
  close: async (k: string) => { const i = layers.findIndex(([x]) => x === k); if (i >= 0) layers.splice(i, 1); },
  has: (k: string) => layers.some(([x]) => x === k),
} });
afterAll(() => { setPage(null); });
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

await act(async () => { await import("../web/features/agent-graph/index.ts"); });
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
    await open();
    W.calls.length = 0;
    // the card's badge: redone twice (state reopened, Stage 12.2b)
    expect(texts(".amap-bd > span", card("todo/t1"))).toEqual([tt("ag.b.reopened", { count: 2 })]);
    await settle(() => card("todo/t4").click());
    await waitFor(() => expect(part("timeline")).not.toBeNull());
    await waitFor(() => expect(part("feedback")).not.toBeNull());
    expect(W.calls.sort()).toEqual([FB, WORK]);
    // the graph is gone, the detail in its place; the focus on its title
    expect([$("#amap-map .amap-body:not(.amap-d-body)"), D()!.dataset.detail, document.activeElement]).toEqual([null, "todo/t4", $("#amap-map .amap-d-h")]);
    // the head
    expect([$("#amap-map .amap-d-h")!.textContent, $("#amap-map .amap-d-top")!.className, $("#amap-map .amap-d-top .amap-st")!.textContent!.startsWith(tt("todo.live.delegated"))]).toEqual(["title t4", "amap-d-top amap-n--delegated", true]);
    expect(texts(".amap-d-l1 > span:not(.amap-st)")).toEqual(["t4", tt("ag.wave", { n: 2 }), tt("ag.needs", { ids: "t1" })]);
    expect(texts(".amap-d-who > span")).toEqual(["runner", "gpt-x", "read-only", tt("ag.d.askedAt", { time: texts(".amap-d-s[data-part=asked] .amap-d-n")[0] }), tt("ag.d.tools", { count: 42 }), tt("ag.d.tokens", { n: "1.2k" })]);
    const peek = $("#amap-map .amap-d-peek") as HTMLAnchorElement;
    expect([peek.tagName, peek.getAttribute("href"), peek.dataset.peek, peek.dataset.peekKind, peek.dataset.peekName, peek.textContent]).toEqual(["A", "#11", "11", "subagent", "runner", tt("ag.d.peek")]);
    // the parts
    expect(part("asked")!.querySelector(".amap-d-box")!.textContent).toBe("fix the parser, test it first");
    expect([...part("decisions")!.querySelectorAll("li")].map((li) => [li.querySelector(".amap-d-tag")!.textContent, li.querySelector(".amap-d-tag")!.className, li.querySelector(".amap-d-pre")!.textContent]))
      .toEqual([[tt("ag.d.k.decision"), "amap-d-tag amap-d-tag--decision", "keep the old API"], [tt("ag.d.k.answer"), "amap-d-tag amap-d-tag--answer", "use the track"], [tt("ag.d.k.note"), "amap-d-tag amap-d-tag--note", "a note of old"]]);
    const quote = part("decisions")!.querySelector<HTMLButtonElement>(".amap-d-quote")!;
    expect(quote.textContent).toBe(tt("ag.d.quote"));
    await act(async () => { quote.click(); });
    expect(agm.getState().quote).toEqual({ n: 1, key: "todo:t4", text: "keep the old API" });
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
    await settle(() => stores().session.setState({ sid: "5", state: mapState(200) }));
    await waitFor(() => expect(texts("#amap-map [data-part=timeline] ol > li .amap-d-tool").slice(-1)[0]).toBe("bash"));
    expect(W.calls).toEqual([`${WORK}?since=37`]);
    expect(texts("#amap-map [data-part=timeline] ol > li .amap-d-res").slice(-2)).toEqual(["+1 −0", ""]);
    // Esc: the graph again, the focus on the card; a state change asks nothing more
    await act(async () => { $("#amap-map .amap-d-h")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([D(), agm.getState().open, agm.getState().detail, (document.activeElement as HTMLElement).dataset.f, card("todo/t4").tabIndex]).toEqual([null, true, "", "todo/t4", 0]);
    W.calls.length = 0;
    await setState(mapState(300));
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
    expect([$("#amap-map .amap-d-h")!.textContent, ($("#amap-map .amap-d-prev") as HTMLButtonElement).disabled, $("#amap-map .amap-d-peek")]).toEqual(["title t2", false, null]);
    // ← Work map: the graph, the focus on the card it showed last
    await act(async () => { ($("#amap-map .amap-d-back") as HTMLButtonElement).click(); });
    expect([D(), (document.activeElement as HTMLElement).dataset.f]).toEqual([null, "todo/t2"]);
    // its Close closes the pane (and the detail with it)
    await settle(() => card("todo/t2").click());
    await waitFor(() => expect(D()).not.toBeNull());
    await act(async () => { ($("#amap-map .amap-d .amap-x") as HTMLButtonElement).click(); });
    expect([agm.getState().open, agm.getState().detail]).toEqual([false, ""]);
  });

  test("a phone: the detail is one history step more (Back: the graph); a workflow card's detail has its View session and its key", async () => {
    try { localStorage.clear(); } catch {}
    const vp = (width: number, height = 800) => act(() => { (window as any).happyDOM.setViewport({ width, height }); });
    const was = [innerWidth, innerHeight];
    await vp(390);
    try {
      const s = mapState();
      s.workflows = [{ id: "wf1", name: "auth", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "a", state: "failed", wave: 1, dependsOn: [], sessionId: "21", retryable: true, model: "p/m-1" }] }];
      W.fakeApi({ "/api/sessions/5/work/wf%3Awf1%3Aa": { ...first, asked: undefined, key: "wf:wf1:a", decisions: [], timeline: [], earlier: 0, changes: { files: [], filesTotal: 0, commits: [] } }, "/api/sessions/5/feedback?key=wf%3Awf1%3Aa": { items: [] } });
      await open(s);
      await waitFor(() => expect(layers.map(([k]) => k)).toEqual(["agent-map"]));
      await settle(() => card("wf1/a").click());
      await waitFor(() => expect(part("timeline")).not.toBeNull());
      expect([layers.map(([k]) => k), part("timeline")!.querySelector(".amap-d-none")!.textContent, part("decisions"), part("changes")]).toEqual([["agent-map", "agent-map-detail"], tt("ag.d.noCalls"), null, null]);
      const peek = $("#amap-map .amap-d-peek") as HTMLAnchorElement;
      expect([peek.dataset.peek, peek.dataset.peekKind, peek.dataset.peekName, $("#amap-map .amap-d .amap-retry")!.textContent, texts(".amap-d-who > span").slice(1)]).toEqual(["21", "workflow", "auth · a", tt("wf.retry"), ["m-1"]]);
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
