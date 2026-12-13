// related: whole-tree web/features/workflows/
// A workflow run's card in the chat (Stage 5.2k, D276; React since Stage 8.2j): web/features/workflows in happy-dom
// with a fake api and a fake vanilla page (its hub, notice, confirmDanger); the card is the log's row view (KeyedRows). Replaces tests/ui-workflows.test.ts's
// "app.d/workflows.js" test (the item type and the hooks by source, the texts). Chrome: tests/e2e.d/workflow.ts.
// Run: bun test tests/web-workflows.test.tsx
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { missingKeys, withLocale } from "./helpers/source.ts";
import { names, tsFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
const g = globalThis as any;

const page = {
  hooks: [] as [string, number][],
  fns: new Map<string, (...a: any[]) => any>(),
  notices: [] as string[],
  confirm: null as null | { o: any; answer: (yes: boolean) => void },
  current: "5",
};
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.fns.set(name, fn); },
  currentSession: () => page.current,
  notice: (msg: () => string) => page.notices.push(msg()),
  confirmDanger: (o: any) => new Promise<boolean>((r) => { page.confirm = { o, answer: r }; }),
});
afterAll(() => { setPage(null); });
// (Stage 8.8r) the open session the card reads: the session store's sid
W.keep(() => stores().session.setState({ sid: page.current }));
await act(async () => { await import("../web/features/workflows/index.ts"); });
const WS = await import("../web/features/workflows/store.ts");
const { wf } = WS;
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { transcriptView, transcriptViewTypes } = await import("../web/features/transcript/views.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const node = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ id, state, wave: 1, dependsOn: [], attempt: 1, ...extra });
const stateOf = (nodes: unknown[], extra: Record<string, unknown> = {}) => ({ workflows: [{ id: "wf1", name: "auth", status: "running", waves: { total: 2, current: 1 }, nodes, ...extra }] });
const push = (state: unknown) => act(() => { page.fns.get("state")!(state); });
/** The log's rows drawn so far (each test's go at its end). */
const drawn: { col: HTMLElement; done: () => void }[] = [];
afterEach(() => { act(() => { for (const d of drawn.splice(0)) d.done(); }); });
/** A workflow item's row as the log draws it (KeyedRows: the row view's root is the node, a direct child of the list). */
async function card(item = { type: "workflow", run: "wf1", name: "auth" }, entryId?: number) {
  const col = document.createElement("div");
  document.body.append(col);
  const draw = (list: unknown[]) => createElement(KeyedRows, { container: col, rows: list.map((it, i) => ({ key: `w${i}`, item: it, sig: JSON.stringify(it) })), views: (it: any) => transcriptView(it.type) });
  let r!: ReturnType<typeof W.render>;
  await act(async () => { r = W.render(draw([entryId === undefined ? item : { ...item, entryId }]), { container: document.createElement("div") }); });
  // (Stage 8.8g, D432) the card is a lazy part: its first draw waits for its chunk
  for (let i = 0; i < 50 && !col.firstElementChild; i++) await act(async () => { await new Promise((res) => setTimeout(res, 2)); });
  const d = { col, done: () => { r.unmount(); col.remove(); }, drop: () => act(() => { r.rerender(draw([])); }) };
  drawn.push(d);
  return Object.assign(col.firstElementChild as HTMLElement, { drop: d.drop });
}
const rows = (n: HTMLElement) => [...n.querySelectorAll(".wf-node")].map((r) => (r as HTMLElement).dataset.node);

describe("the workflow card (React)", () => {
  test("registered: row view workflow, hooks toolCard 63, state 183, sessionOpen 173, sessionClose 183; nothing for relocalize", () => {
    expect([transcriptViewTypes().includes("workflow"), transcriptViewTypes().includes("team-message")]).toEqual([true, false]);
    expect(page.hooks).toEqual([["toolCard", 63], ["state", 183], ["sessionOpen", 173], ["sessionClose", 183]]);
  });

  test("the head (title, status badge, counts) and the rows (at work first, then waiting, failed); a row's symbol, its word for screen readers, its line, Open, Retry", async () => {
    push(stateOf([node("c", "failed", { error: "the check broke", retryable: true, toolset: "read-only" }), node("b", "pending", { dependsOn: ["a"] }), node("a", "running", { startedAt: Date.now() - 61_000, sessionId: "12" })]));
    const n = await card(undefined, 7);
    expect([n.className, n.dataset.key, n.parentElement!.firstElementChild === n, n.dataset.run, n.dataset.status, n.dataset.eid, n.dataset.itype]).toEqual(["wf-card", "w0", true, "wf1", "running", "7", "workflow"]);
    expect([n.querySelector(".wf-title")!.textContent, n.querySelector(".wf-badge")!.textContent, (n.querySelector(".wf-badge") as HTMLElement).dataset.status]).toEqual([tt("wf.card", { name: "auth" }), tt("wf.status.running"), "running"]);
    expect(n.querySelector(".wf-sum")!.textContent).toBe(`${tt("wf.wave", { current: 1, total: 2 })} · ${tt("wf.done", { done: 0, total: 3 })}, ${tt("wf.running", { count: 1 })}, ${tt("wf.failed", { count: 1 })}`);
    expect(rows(n)).toEqual(["a", "b", "c"]);
    const c = n.querySelector('.wf-node[data-node="c"]')!;
    expect([c.querySelector(".wf-sym")!.textContent, c.querySelector(".wf-sym")!.getAttribute("aria-hidden"), c.querySelector(".wf-sr")!.textContent, c.querySelector(".wf-line-why")!.textContent, !!c.querySelector(".sa-ro"), !!c.querySelector(".wf-retry")]).toEqual(["✕", "true", tt("wf.state.failed"), "the check broke", true, true]);
    expect(n.querySelector('.wf-node[data-node="b"] .wf-line')!.textContent).toBe(tt("wf.needs", { ids: "a" }));
    const open = n.querySelector('.wf-node[data-node="a"] .wf-open') as HTMLAnchorElement;
    expect([open.getAttribute("href"), open.dataset.peek, open.dataset.peekName, open.dataset.peekKind, open.textContent]).toEqual(["#12", "12", "auth · a", "workflow", tt("sa.open")]);
    const time = n.querySelector('.wf-node[data-node="a"] [data-since]') as HTMLElement;
    expect(time.textContent).toBe(W.lib.fmtElapsed(Date.now() - Number(time.dataset.since)));
    expect([...n.querySelectorAll(".wf-foot button")].map((b) => b.className)).toEqual(["chip-btn wf-retry-all", "chip-btn wf-cancel"]);
  });

  test("(Stage 12.0g, D615) a worktree node's row has its branch chip; a node without one none", async () => {
    push(stateOf([node("a", "running", { sessionId: "12", branch: "piayn/12" }), node("b", "pending")]));
    const n = await card();
    const chip = n.querySelector('.wf-node[data-node="a"] .wf-wt') as HTMLElement;
    expect([chip.textContent, chip.title, !!chip.querySelector("svg, .icon, [class*=icon]"), !!n.querySelector('.wf-node[data-node="b"] .wf-wt')]).toEqual(["piayn/12", "piayn/12", true, false]);
  });

  test("Retry posts the node, its button waits while it goes; a failure says so in the notice line", async () => {
    push(stateOf([node("c", "failed", { retryable: true })]));
    const n = await card();
    let done!: (v: unknown) => void;
    W.fakeApi({ "/api/sessions/5/workflows/wf1/retry": () => new Promise((r) => { done = r; }) });
    await act(async () => { (n.querySelector(".wf-retry") as HTMLElement).click(); });
    expect([W.calls, (n.querySelector(".wf-retry") as HTMLButtonElement).disabled, (n.querySelector(".wf-cancel") as HTMLButtonElement).disabled]).toEqual([["/api/sessions/5/workflows/wf1/retry"], true, true]);
    await act(async () => { done({}); });
    expect((n.querySelector(".wf-retry") as HTMLButtonElement).disabled).toBe(false);
    W.fakeApi({ "/api/sessions/5/workflows/wf1/retry": Object.assign(new Error("gone"), { code: "no_such_workflow" }) });
    await act(async () => { (n.querySelector(".wf-retry-all") as HTMLElement).click(); });
    await waitFor(() => expect(page.notices.length).toBe(1));
    expect(page.notices[0]).toBe(tt("wf.retryFailedMsg", { error: W.lib.requestErrorText("no_such_workflow", "gone") }));
  });

  test("(Stage 11.9y, D607) the head's Graph opens the agent map on this run", async () => {
    push(stateOf([node("a", "running", { startedAt: 1 })]));
    const n = await card();
    const { agm, closeAgentMap } = await import("../web/features/agent-graph/store.ts");
    const b = n.querySelector<HTMLButtonElement>(".wf-head .wf-graph")!;
    expect([b.textContent, b.title]).toEqual([tt("ag.open"), tt("ag.openTitle")]);
    await act(async () => { b.click(); });
    expect([agm.getState().open, agm.getState().run]).toEqual([true, "wf1"]);
    act(() => { closeAgentMap(); });
  });

  test("Cancel run asks first (how many at work); no keeps it, yes posts cancel", async () => {
    push(stateOf([node("a", "running", { startedAt: 1 }), node("b", "held")]));
    const n = await card();
    W.fakeApi({ "/api/sessions/5/workflows/wf1/cancel": {} });
    await act(async () => { (n.querySelector(".wf-cancel") as HTMLElement).click(); });
    expect([page.confirm!.o.title(), page.confirm!.o.body(), page.confirm!.o.ok()]).toEqual([tt("wf.cancelTitle", { name: "auth" }), [["", tt("wf.cancelBody", { count: 2 })]], tt("wf.cancelOk")]);
    await act(async () => { page.confirm!.answer(false); });
    expect(W.calls).toEqual([]);
    await act(async () => { (n.querySelector(".wf-cancel") as HTMLElement).click(); });
    await act(async () => { page.confirm!.answer(true); });
    await waitFor(() => expect(W.calls).toEqual(["/api/sessions/5/workflows/wf1/cancel"]));
  });

  test("an ended run folds to its failed rows; Show all brings the rest, Show less folds again; the status leaves the row with the run", async () => {
    push(stateOf([node("a", "cancelled"), node("c", "failed")], { status: "cancelled" }));
    const n = await card();
    expect([rows(n), n.dataset.status, n.querySelector(".wf-more")!.textContent, n.querySelector(".wf-more")!.getAttribute("aria-expanded")]).toEqual([["c"], "cancelled", tt("wf.showAll", { count: 1 }), "false"]);
    expect(n.querySelector(".wf-cancel")).toBeNull();
    await act(async () => { (n.querySelector(".wf-more") as HTMLElement).click(); });
    expect([rows(n).sort(), n.querySelector(".wf-more")!.textContent]).toEqual([["a", "c"], tt("wf.less")]);
    await act(async () => { (n.querySelector(".wf-more") as HTMLElement).click(); });
    expect(rows(n)).toEqual(["c"]);
    await act(async () => { page.fns.get("sessionOpen")!("6"); });
    expect([n.dataset.status, n.querySelector(".wf-nodes"), n.querySelector(".wf-title")!.textContent]).toEqual([undefined, null, tt("wf.card", { name: "auth" })]);
  });

  test("a language switch redraws the card's words (no relocalize handler); server strings are text, never markup", async () => {
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      push(stateOf([node("c", "failed", { error: "<b>x</b>" })], { status: "cancelled", name: "<i>r</i>" }));
      const n = await card({ type: "workflow", run: "wf1", name: "" });
      expect([n.querySelector(".wf-badge")!.textContent, n.querySelector(".wf-title")!.textContent, n.querySelector(".wf-line-why")!.textContent, n.querySelector("b, i")]).toEqual(["Cancelled", "Workflow <i>r</i>", "<b>x</b>", null]);
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect(n.querySelector(".wf-badge")!.textContent).toBe(withLocale("ko", () => tt("wf.status.cancelled")));
      } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("a card whose row the log dropped ends: its node goes, the store's next change draws nothing there", async () => {
    push(stateOf([node("a", "running", { startedAt: 1 })]));
    const n = await card();
    const col = n.parentElement!;
    n.drop();
    expect([n.isConnected, col.childElementCount]).toEqual([false, 0]);
    push(stateOf([node("a", "completed")], { status: "completed" }));
    expect([col.childElementCount, n.dataset.status]).toEqual([0, "running"]);
  });

  test("the guide call's tool card says what it is and hides its arguments; other calls are left alone", () => {
    const tool = () => {
      const n = document.createElement("details"), s = document.createElement("summary"), tg = document.createElement("span"), body = document.createElement("div"), args = document.createElement("pre");
      tg.className = "target"; tg.textContent = "{…}"; s.append(tg); args.className = "args"; body.append(args); n.append(s, body);
      return { n, tg, body, args };
    };
    const a = tool();
    page.fns.get("toolCard")!(a.n, { name: "subagent", workflow: { op: "guide" } }, a.body);
    expect([a.n.dataset.wfGuide, a.tg.textContent, a.args.hidden]).toEqual(["1", tt("wf.guideCard"), true]);
    const b = tool();
    page.fns.get("toolCard")!(b.n, { name: "subagent", workflow: { op: "start" } }, b.body);
    expect([b.n.dataset.wfGuide, b.tg.textContent, b.args.hidden]).toEqual([undefined, "{…}", false]);
  });

  test("the subagents list's run groups (wfListGroups, imported by web/features/subagents): the runs with a node among the children, their head and ids", () => {
    push(stateOf([node("a", "running", { sessionId: "12" }), node("b", "completed", { sessionId: "13" }), node("c", "pending")]));
    const P = { wfListGroups: (c: { id: string }[]) => WS.wfListGroups(c, tt) };
    expect(P.wfListGroups!([{ id: "13" }, { id: "12" }, { id: "99" }])).toEqual([{ head: `${tt("wf.card", { name: "auth" })} · ${W.lib.wfHead(wf.getState().runs[0])}`, ids: ["12", "13"] }]);
    expect(P.wfListGroups!([{ id: "99" }])).toEqual([]);
    act(() => { page.fns.get("sessionClose")!("5"); });
    expect(P.wfListGroups!([{ id: "12" }])).toEqual([]);
  });

  test("no vanilla fragment left; the texts in every language", () => {
    expect(existsSync(join(ROOT, "public/app.d/workflows.js"))).toBe(false);
    // (Stage 11.7d, D585) the feature's code parsed: names, property chains, string literals (comments never count)
    const n = names(tsFiles("web/features/workflows"));
    expect(["innerHTML", "insertAdjacentHTML"].filter((w) => n.ids.has(w))).toEqual([]);
    expect([...n.chains].filter((c) => /\.style$/.test(c))).toEqual([]);
    // (its wf.* literals are t() keys: tests/lint-i18n-keys.test.ts, Stage 11.7k; the ones made from a value:)
    expect(missingKeys(["wf.state.skipped", "wf.status.cancelled", "err.no_such_workflow"])).toEqual([]);
  });
});
