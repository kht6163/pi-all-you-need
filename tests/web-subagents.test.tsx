// The subagents' parts (Stage 3.2h; teams 3.3g; 3.4s, 3.4v, 5.2c, 5.8s, 5.8t, 5.8v; React since Stage 8.4c):
// web/features/subagents in happy-dom with a fake vanilla side (the hub's hooks and overlays, the session menu, the
// header); the chat's cards, reports and messages are log row views (Stage 8.6l), drawn here by the log's KeyedRows. Replaces tests/ui-subagents.test.ts's source checks and
// fake-DOM runs of app.d/subagents.js (item types, hooks and entries, the area and its sheet, the card, the group's head
// and fold, the model and read-only chips, a row's ⋯, the reports, the parent's message), tests/ui-teams.test.ts's
// (a member's start card, its model chip, deleteConfirm 22) and tests/ui-peek.test.ts's "the card's Open".
// Chrome: tests/e2e.d/subagents.ts, tests/e2e.d/peek.ts. Run: bun test tests/web-subagents.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { cssValues } from "./helpers/css-rules.ts";
import { cssRules, decls } from "./helpers/sheet.ts";
import { readDict } from "../src/web-build.ts";
import { ROOT } from "./helpers/env.ts";
import { setPage } from "../web/core/page-ref.ts";
import { pageStores, stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const app = document.createElement("div"), log = document.createElement("section"), forked = document.createElement("div"), col = document.createElement("div");
const bar = document.createElement("div"), title = document.createElement("h1");
app.id = "app";
forked.id = "forked";
col.id = "col";
bar.id = "queue-bar";
title.id = "title";
title.textContent = "Child";
log.append(forked, col);
app.append(log, bar);
document.body.append(app, title);

const rec = {
  hooks: [] as [string, number, (...a: any[]) => any][], overlays: [] as [string, () => void, Record<string, number>][],
  menus: [] as unknown[][], own: [] as string[][], stack: [] as string[],
};
let current = "9", known: any[] = [];
const V: Record<string, any> = {
  on: (name: string, fn: (...a: any[]) => any, order: number) => rec.hooks.push([name, order, fn]),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => rec.overlays.push([name, o.close, o.closeOn]),
  handlers: () => [],
  currentSession: () => current, currentProjectId: () => "p1", knownSessions: () => known,
  openMenu: (s: unknown, b: unknown) => rec.menus.push([s, b]), currentRow: () => ({ id: current, title: "Child" }),
  setOwnTitle: (id: string, raw: string) => rec.own.push([id, raw]),
  backStack: { open: (k: string) => { rec.stack.push(k); }, close: async (k: string) => { rec.stack = rec.stack.filter((x) => x !== k); }, has: () => false, size: () => 0, idle: () => true },
  sheetOpener: () => { const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { n?.focus(); return !!n; }, syncInert: () => {},
};
setPage(V);
afterAll(() => { setPage(null); });
// (Stage 8.8r) the open session and the model list are the stores' (session sid, me models)
W.keep(() => stores().session.setState({ sid: current }));
await act(async () => { await import("../web/features/subagents/index.ts"); });
// (Stage 8.9h, D438) the parts in their places, drawn for the whole file as the page keeps them: the parent line in the
// log (its place log.afterForked), the panel at #app's end, (Stage 12.4a, D631) the line #run-line's cells in its box
// right before #queue-bar (web/core/Shell.tsx; place composer.runLine), the sheet
const lineBox = document.createElement("div"), layers = document.createElement("div");
bar.before(lineBox);
document.body.append(layers);
await W.partsKept("log.afterForked", log);
await W.partsKept("app.end", app);
// (the frame as web/core/Shell.tsx draws it: a Place in the line's element, its cells plain children in their order)
{
  const { createElement: h } = await import("react");
  const { part, Place } = await import("../web/core/places.tsx");
  part("t-line", () => h("div", { id: "run-line", className: "run-line" }, h(Place, { name: "composer.runLine" })));
  await W.partsKept("t-line", lineBox);
}
const runLine = lineBox.firstElementChild as HTMLElement;
await W.partsKept("layers", layers);
const S = await import("../web/features/subagents/store.ts");
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { transcriptView, transcriptViewTypes } = await import("../web/features/transcript/views.ts");
const { createElement } = await import("react");
const { list: slotList, Slot } = await import("../web/core/slots.ts");
const Aside = await import("../web/features/aside/aside.ts");
Aside.asideTab("overview", () => "Overview", async () => ({ default: () => null }), 10); // (a stand-in: openSubagents opens it)

// (Stage 8.8g3) the row views are lazy parts: drawn once here so their chunk is in before the steps read rows at once
{
  const box = document.createElement("div");
  const items = [{ type: "subagent", sessionId: "1", name: "w" }, { type: "subagent-report", reports: [], text: "" }, { type: "subagent-message", text: "" }];
  const r = W.render(createElement(KeyedRows, { container: box, rows: items.map((item, i) => ({ key: `w${i}`, item, sig: String(i) })), views: (it: any) => transcriptView(it.type) }), { container: document.createElement("div") });
  for (let i = 0; i < 200 && box.querySelectorAll("[data-key]").length < 3; i++) await act(async () => { await new Promise((f) => setTimeout(f, 5)); });
  r.unmount();
}
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const hookFn = (name: string, order: number) => rec.hooks.find(([n, o]) => n === name && o === order)![2];
/** The chat's items (the open session's state.items) as the log keys them (lib itemKeys). */
let logItems: any[] = [];
const logKeys = (): string[] => W.lib.itemKeys(logItems);
/** The open session's state: the chat's items, its children (subagents), its team, their progress. */
const sync = (state: Record<string, unknown>) => act(async () => { S.syncSubagents({ items: logItems, ...state }); });
const kid = (id: string, status: string, more: Record<string, unknown> = {}) => ({ name: `n${id}`, id, status, ...more });
/** The chat in #col: its rows drawn by the log's KeyedRows with the registered row views. */
let logRoot: ReturnType<typeof W.render> | null = null;
function drawLog(): void {
  const keys = logKeys();
  const el = createElement(KeyedRows, { container: col, rows: logItems.map((item, i) => ({ key: keys[i]!, item, sig: JSON.stringify(item) })), views: (it: any) => transcriptView(it.type) });
  if (logRoot) logRoot.rerender(el); else logRoot = W.render(el, { container: document.createElement("div") });
}
/** A row of `item` added to the chat. */
function row(item: Record<string, unknown>): HTMLElement {
  logItems.push(item);
  drawLog();
  return col.querySelector(`[data-key="${logKeys().at(-1)}"]`) as HTMLElement;
}
/** A spawn card in the chat (the log's row). */
const card = (sid: string, name: string, type = "subagent", agent?: unknown) => row({ type, sessionId: sid, name, agent });
const shown = (n: Element) => n.outerHTML.replace(/<use href="#i-(\w[\w-]*)"><\/use>/g, "$1").replace(/ (title|aria-hidden|href|data-peek[\w-]*|aria-label|type)="[^"]*"/g, "");
async function fresh() {
  current = "9";
  stores().session.setState({ sid: current });
  known = [];
  stores().me.setState({ models: null });
  logItems = [];
  logRoot = null; // (each test's renders are unmounted after it)
  drawLog();
  localStorage.clear();
  await act(async () => { S.saSheetClose(false); S.saClear(); });
  S.saUnfolded.clear();
  Object.assign(rec, { menus: [], own: [], stack: [] });
}

/** The overview's slot drawn in a box (as its body draws it); the group's chunk in before it returns. */
async function overview() {
  const box = document.createElement("div");
  document.body.append(box);
  const r = W.render(createElement(Slot, { name: "overview", props: {} }), { container: box });
  for (let i = 0; i < 200 && hasSa() && !box.querySelector("#ov-agents"); i++) await act(async () => { await new Promise((f) => setTimeout(f, 5)); });
  return { box, done: () => { r.unmount(); box.remove(); } };
}
/** (Stage 12.3d, D626) The right panel's Agents tab's body drawn in a box (as the panel draws it). */
async function agentsTab() {
  const A = await import("../web/features/subagents/Area.tsx");
  const box = document.createElement("div");
  document.body.append(box);
  const r = W.render(createElement(A.AgentsTab), { container: box });
  return { box, done: () => { r.unmount(); box.remove(); } };
}
const hasSa = () => S.hasSubagents();

describe("registrations (index.ts)", () => {
  test("the row views, the hooks (orders as before, no relocalize), the sheet's overlay, the hosts' places", () => {
    expect(transcriptViewTypes()).toEqual(["subagent", "subagent-message", "subagent-report", "team-member"]);
    expect(rec.hooks.map(([n, o]) => `${n} ${o}`)).toEqual(["state 189", "sessionOpen 189", "sessionClose 159", "deleteConfirm 22", "launcher 69", "sessionMenu 69", "headMenu 19"]);
    expect(rec.overlays.map(([n, , c]) => [n, c])).toEqual([["subagents", { login: 59, hashchange: 29, "open:overlay": 19, "open:launcher": 39, "open:settings": 39 }]]);
    // the parent line in the log (place log.afterForked: after #forked, a sibling of #col), the panel #app's last column,
    // the line before #queue-bar (place composer.beforeQueue); Stage 8.9h: their places, tests/web-app-root.test.tsx
    // (Stage 10.0d, F26) the overview's Agents group (slot "overview") and a phone's sheet; (Stage 10.4m, D502) again the
    // third column #lp at #app's end, hidden with nothing to list; (Stage 12.4a, D631; was a phone's line #lp-line) the
    // line #run-line's background and agents cells (orders 20, 30: after the jobs' 10), none with nothing to list
    expect([$("sa-parent").parentElement === log, $("sa-parent").className, $("sa-parent").hidden, app.lastElementChild?.id, $("lp").hidden, $("lp-line"), slotList("place:composer.runLine").map((c) => [c.id, c.order]), runLine.children.length, $("lp-sheet").hidden, slotList("overview").map((c) => [c.id, c.order]), Aside.tabs.map((x) => [x.name, x.order])])
      .toEqual([true, "col forked sa-parent", true, "lp", true, null, [["bg-line", 20], ["agents-line", 30]], 0, true, [["agents", 10]], [["overview", 10], ["agents", 30]]]); // (Stage 12.3d, D626: the right panel's Agents tab after Changes' 20)
  });

  test("the entries (the launcher's, the open session's menu, the project header's) while it has live linked sessions; deleteConfirm 22: its live subagents, not its team", async () => {
    await fresh();
    const items: any[] = [], acts: string[] = [];
    const entries = () => {
      hookFn("launcher", 69)({ act: (label: string) => acts.push(label) });
      hookFn("sessionMenu", 69)({ item: (o: any) => items.push(o) }, { id: "9" });
      hookFn("headMenu", 19)({ item: (o: any) => items.push(o) }, { id: "p2" });
    };
    entries();
    expect([acts, items.map((o) => o.hidden)]).toEqual([[], [true, true]]);
    await sync({ subagents: [kid("11", "idle"), kid("12", "deleted"), kid("13", "working")], team: { role: "lead", members: [{ name: "m", id: "14", status: "idle" }], relay: { sent: 1, max: 20 } } });
    items.length = 0;
    entries();
    expect([acts, items.map((o) => [o.act, o.text, o.icon, o.hidden])]).toEqual([[T("team.listLinked")], [["subagents", T("team.listLinked"), "users", false], ["subagents", T("team.listLinked"), "users", true]]]);
    const added: unknown[] = [];
    hookFn("deleteConfirm", 22)({ id: "9" }, (f: () => unknown) => added.push(f()));
    hookFn("deleteConfirm", 22)({ id: "4" }, (f: () => unknown) => added.push(f()));
    expect(added).toEqual([["cf-warn", T("sa.deleteChildren", { count: 2 })]]);
  });
});

describe("the chat's cards", () => {
  // (Stage 10.0d, D471; sheet s6 DelegateRow / Report) no card: a Trace row — the verb, the name (its preview), the state
  // in a word (failure red, the quiet ones muted, none while it works or is done), what it does now, its turn and time
  // while it works, its ⋯; the report under it a fold with the guide line; the moving icon gone (only the top's dot moves)
  test("a delegation is a Trace row with its folded report", async () => {
    await fresh();
    await sync({
      subagents: [kid("41", "working", { asked: "run" }), kid("42", "failed", { error: "boom" }), kid("43", "queued", { model: { provider: "p", modelId: "m" }, toolset: "read-only" })],
      linkedProgress: { 41: { turns: 2, tools: 1, since: Date.now() - 5000, now: { tool: "bash", arg: "ls" } } },
    });
    const w = card("41", "alpha"), f = card("42", "beta"), q = card("43", "gamma");
    const look = (n: HTMLElement) => {
      const h = n.querySelector(".sa-head")!, name = h.querySelector(".sa-label") as HTMLElement;
      return [[...n.classList].join(" "), h.querySelector(".verb")!.textContent, name.tagName, name.textContent, name.dataset.peek ?? null, h.querySelector(".sa-badge")?.className ?? null, h.querySelector(".sa-now")?.textContent ?? null, !!h.querySelector(".sa-elapsed"), [...h.querySelectorAll(".i")].some((i) => !i.closest(".sa-more")), !!n.querySelector(".sa-model, .sa-ro")];
    };
    expect([look(w), look(f), look(q)]).toEqual([
      ["sa-card tr dg live", T("sa.verb"), "A", "alpha", "41", null, "bash ls", true, false, false],
      ["sa-card tr dg", T("sa.verb"), "A", "beta", "42", "badge sa-badge st-fail", "boom", false, false, false],
      ["sa-card tr dg", T("sa.verb"), "A", "gamma", "43", "badge sa-badge st-q", null, false, false, false],
    ]);
    expect(w.querySelector(".sa-turn")!.textContent).toBe(T("sa.progress.turn", { turns: "2" }) + ` (${T("sa.progress.tools", { count: 1 })})`);
    const r = row({ type: "subagent-report", reports: [{ name: "alpha", sessionId: "41", status: "answered" }], text: "[subagent alpha answered, no reply needed]\n<subagent-answer>\nok\n</subagent-answer>" }) as HTMLDetailsElement;
    expect([r.tagName, r.classList.contains("rep"), r.open, r.querySelector("summary .verb")!.textContent, !!r.querySelector(".tool-body.rep-b > .sa-rep-h > .sa-raw"), r.querySelector(".sa-raw")!.className]).toEqual(["DETAILS", true, false, T("sa.reportVerb"), true, "lnk sa-raw"]);
    // the looks: no card face, the report's guide line, nothing moves when motion is reduced (a workflow's card too)
    const css = (f: string) => require("node:fs").readFileSync(`${import.meta.dir}/../web/features/${f}`, "utf8") as string;
    const sa = css("subagents/subagents.css"), wf = css("workflows/workflows.css");
    expect([/\.sa-card\{[^}]*border:1px/.test(sa), /\.sa-card\{[^}]*background/.test(sa), sa.includes(".sa-report .rep-b{") && /\.rep-b\{[^}]*inset 1px 0 0 var\(--border\)/.test(sa), /animation:spin/.test(sa)]).toEqual([false, false, true, false]);
    expect(/@media \(prefers-reduced-motion: reduce\)\{ *\.wf-card\[data-status=running\] \.wf-head > \.i\{ *animation:none/.test(wf)).toBe(true);
  });

  // (Stage 10.2c; AG/FB left, FC agents / agents-overview) a state's word upright (an em); a delegation's ⋯ is 44 only
  // under a finger (a hover:none mouse keeps the Trace row's height, the rows' gap the log's); the overview's progress line
  // one line (no wrapped line that starts with its dot); a report's time and Original on one line
  test("the agents' rows' looks: an upright word, a finger's ⋯, one progress line, the report's head on one line", () => {
    expect(cssValues(null, ".sa-badge", "font-style")).toEqual(["normal"]);
    expect([cssValues("(hover: none), (pointer: coarse)", ".sa-head .sa-more", "width"), cssValues("(pointer: coarse)", ".sa-head .sa-more", "width"), cssValues("(hover: none), (pointer: coarse)", ".sa-head .sa-more", "opacity")]).toEqual([[], ["44px"], ["1"]]);
    expect([cssValues(null, ".lp-body .sa-rows .sa-progress", "flex-wrap"), cssValues(null, ".sa-progress", "flex-wrap"), cssValues(null, ".sa-progress-now", "white-space")]).toEqual([[], [], ["nowrap"]]);
    expect([cssValues(null, ".sa-rep-h", "display"), cssValues(null, ".sa-rep-h", "justify-content")]).toEqual([["flex"], ["flex-end"]]);
  });

  test("a spawn's card: its name, live status, Open (its preview), its ⋯ (the session menu, rowless); small; a status change redraws it with the same ⋯; deleted: no Open, no ⋯; unlisted: no status", async () => {
    await fresh();
    await sync({ subagents: [kid("16", "working", { asked: "run the tests" })] });
    const n = row({ type: "subagent", sessionId: "16", name: "helper", entryId: 5 });
    expect([n.className, n.dataset.sid, n.dataset.kind, n.dataset.status, n.dataset.eid, n.dataset.itype, n.parentElement === col]).toEqual(["sa-card tr dg live", "16", "subagent", "working", "5", "subagent", true]);
    expect(shown(n)).toContain(`<div class="sa-head"><span class="verb">${T("sa.verb")}</span><a class="sa-label sa-open">helper</a><button class="icon-btn sa-more" aria-haspopup="menu" aria-expanded="false"><svg class="i">more</svg></button></div>`);
    const open = n.querySelector(".sa-open") as HTMLElement;
    expect([open.getAttribute("href"), { ...open.dataset }, open.title]).toEqual(["#16", { peek: "16", peekName: "helper", peekKind: "subagent" }, T("peek.openTitle")]);
    expect(n.textContent).not.toContain("run the tests"); // (Stage 5.8v: the area's rows have the task; 10.0d: the row says what it does now)
    const more = n.querySelector(".sa-more") as HTMLElement;
    fireEvent.click(more);
    expect(rec.menus).toEqual([[{ archived: false, rowless: true, id: "16", title: "helper" }, more]]);
    more.focus();
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })] });
    expect([n.dataset.status, n.querySelector(".sa-badge")!.textContent, n.querySelector(".sa-more") === more, document.activeElement === more, n.querySelector(".sa-now")!.textContent]).toEqual(["failed", T("sa.status.failed"), true, true, "model gone"]);
    // (Stage 12.1l) a state that changes nothing of the linked sessions (most of a stream's: the answer's words, busy)
    // tells the store's subscribers nothing; one that does (progress, a "!cmd" changed in place in the state) still draws
    let told = 0;
    const un = S.saStore.subscribe(() => { told++; });
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })], busy: true, live: { text: "words" } });
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })], busy: false });
    const quiet = told;
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })], linkedProgress: { 16: { turns: 2, tools: 1 } } });
    const sh = { command: "make" };
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })], linkedProgress: { 16: { turns: 2, tools: 1 } }, shell: { running: sh } });
    const was = told;
    sh.command = "make test";
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })], linkedProgress: { 16: { turns: 2, tools: 1 } }, shell: { running: sh } });
    un();
    expect([quiet, was > quiet + 1, told > was, S.saStore.getState().progress["16"]?.turns]).toEqual([0, true, true, 2]);
    await sync({ subagents: [kid("16", "failed", { error: "model gone" })] });
    await sync({ subagents: [kid("16", "deleted")] });
    expect([n.querySelector(".sa-open"), n.querySelector(".sa-more"), n.dataset.status]).toEqual([null, null, "deleted"]);
    // a card whose child the state does not list (a fork's copy, no state yet): no status, no menu, its Open stays
    const m = card("3", "x");
    expect([m.dataset.status, !!m.querySelector(".sa-badge"), !!m.querySelector(".sa-more"), !!m.querySelector(".sa-open")]).toEqual([undefined, false, false, true]);
  });

  test("a team member's card (Stage 3.3g, 3.4w): users, its own words, its status; kinds do not mix; the agent definition's lines (3.9l)", async () => {
    await fresh();
    await sync({ subagents: [kid("17", "idle")], team: { role: "lead", members: [{ name: "rev", id: "16", status: "working" }], relay: { sent: 0, max: 20 } } });
    const n = card("16", "rev", "team-member");
    expect([n.dataset.kind, n.dataset.status, n.querySelector(".sa-head .verb")!.textContent, n.querySelector(".sa-label")!.textContent, (n.querySelector(".sa-open") as HTMLElement).dataset.peekKind]).toEqual(["team", "working", T("team.verb"), "rev", "team"]);
    expect(card("17", "rev", "team-member").dataset.status).toBeUndefined(); // (a subagent with that id is not a member)
    const a = card("18", "def", "subagent", { name: "reviewer", scope: "global", by: "agent", over: ["model"] });
    // (Stage 10.8e, SM) the definition's line is the preview's head's (web/features/peek), not the row's: the row's link names it
    expect([a.querySelector(".ag-def"), a.querySelector(".ag-over"), JSON.parse((a.querySelector(".sa-open") as HTMLElement).dataset.peekAgent!), (a as any).__agent.name])
      .toEqual([null, null, { name: "reviewer", scope: "global", by: "agent", over: ["model"] }, "reviewer"]);
    expect((n.querySelector(".sa-open") as HTMLElement).dataset.peekAgent).toBeUndefined();
  });

  test("the model chip (Stage 3.4s: the list's name once loaded, the key in its title) and the read-only chip (3.4v): not on the chat's row (10.0d) but on the area's; none when deleted", async () => {
    await fresh();
    const kids = (status: string) => [kid("16", status, { model: { provider: "stub-key", modelId: "stub-key-model" }, toolset: "read-only" })];
    await sync({ subagents: kids("idle") });
    const n = card("16", "looker"), v = await agentsTab();
    const r = () => document.querySelector('#sa-rows a.sa-row-link[href="#16"]') as HTMLElement;
    expect([!!n.querySelector(".sa-model, .sa-ro"), r().querySelector(".sa-model")!.textContent, (r().querySelector(".sa-model") as HTMLElement).title, (r().querySelector(".sa-ro") as HTMLElement).title, r().querySelector(".sa-ro .sa-ro-text")!.textContent])
      .toEqual([false, "stub-key-model", T("sa.modelTitle", { model: "stub-key/stub-key-model" }), T("sa.readOnlyTitle"), T("sa.readOnly")]);
    stores().me.setState({ models: [{ provider: "stub-key", id: "stub-key-model", name: "Stub Key model" }] });
    await sync({ subagents: kids("idle") });
    expect(r().querySelector(".sa-model")!.textContent).toBe("Stub Key model");
    await sync({ subagents: kids("deleted") });
    expect([r(), document.querySelector("#sa-rows .sa-model, #sa-rows .sa-ro")]).toEqual([null, null]);
    v.done();
  });

  test("(5.2c) a group of cards: its counts in its first card's head; a group of 7 folds its finished cards past the first, \"+K\" opens and closes it", async () => {
    await fresh();
    const sts = ["idle", "working", "idle", "queued", "failed", "stopped", "idle"];
    await sync({ subagents: sts.map((s, i) => kid(String(900001 + i), s)) });
    const cards = sts.map((_, i) => card(String(900001 + i), `n${i}`));
    await sync({ subagents: sts.map((s, i) => kid(String(900001 + i), s)) });
    expect([cards.map((c) => c.dataset.fold || "").join(","), cards[0]!.querySelectorAll(".sa-run-head").length, cards[1]!.querySelector(".sa-run-head")]).toEqual([",,1,,,1,1", 1, null]);
    const head = cards[0]!.querySelector(".sa-run-head")!;
    expect([head.querySelector(".sa-run-counts")!.textContent, head.querySelector(".sa-run-fold")!.textContent, head.querySelector(".sa-run-fold")!.getAttribute("aria-expanded")])
      .toEqual([W.I18N.t ? W.lib.subagentGroupText(W.lib.subagentGroupCounts(sts.map((status) => ({ status })))) : "", T("sa.run.more", { count: 3 }), "false"]);
    await act(async () => { (head.querySelector(".sa-run-fold") as HTMLElement).click(); });
    expect([cards.map((c) => c.dataset.fold || "").join(","), cards[0]!.querySelector(".sa-run-fold")!.textContent, S.saUnfolded.has("900001")]).toEqual([",,,,,,", T("sa.run.fold"), true]);
    // a new state draws the cards again: the group's head and fold stay (the store's runs, by row key)
    await sync({ subagents: sts.map((s, i) => kid(String(900001 + i), s)) });
    expect([cards[0]!.querySelectorAll(".sa-run-head").length, cards[0]!.querySelector(".sa-run-fold")!.textContent, cards.every((c, i) => col.children[i] === c)]).toEqual([1, T("sa.run.fold"), true]);
  });

  test("(the groups come from the state's items, not the log's nodes) a group's counts and fold with no card drawn yet; the cards drawn later show them; a row between two cards splits them", async () => {
    await fresh();
    const L = W.lib;
    const kids = [kid("31", "idle"), kid("32", "working"), kid("33", "idle"), kid("34", "idle"), kid("35", "failed")];
    logItems = [
      { type: "user", text: "go" },
      ...["31", "32", "33"].map((id) => ({ type: "subagent", sessionId: id, name: `n${id}` })),
      { type: "assistant", text: "ok" },
      { type: "subagent", sessionId: "34", name: "n34" }, { type: "subagent", sessionId: "35", name: "n35" },
    ];
    await sync({ subagents: kids });
    expect(col.querySelector(".sa-card")).toBeNull(); // (no card drawn yet: a lazy or late row)
    const keys = logKeys(), runs = S.saStore.getState().runs;
    const text = (ids: string[]) => L.subagentGroupText(L.subagentGroupCounts(kids.filter((k) => ids.includes(k.id))));
    expect([keys[1], keys[2], keys[3], keys[5], keys[6]].map((k) => runs[k!])).toEqual([
      { run: { key: "31", text: text(["31", "32", "33"]), fold: 0, open: false }, fold: false }, { run: null, fold: false }, { run: null, fold: false },
      { run: { key: "34", text: text(["34", "35"]), fold: 0, open: false }, fold: false }, { run: null, fold: false },
    ]);
    // drawn now: the first card of each group has its head
    drawLog();
    const cards = [...col.querySelectorAll(".sa-card")] as HTMLElement[];
    expect(cards.map((c) => c.querySelector(".sa-run-counts")?.textContent ?? "")).toEqual([text(["31", "32", "33"]), "", "", text(["34", "35"]), ""]);
  });

  test("the reports: who and how in the summary; each under its head (Open: the child's preview), its answer as Markdown in this session; Original and back, the focus kept; another shape as it is; cut", async () => {
    await fresh();
    const answer = "## Found\n- a.txt ![p](p.png)";
    const text = `[subagent a answered, no reply needed]\n<subagent-answer>\n${answer}\n</subagent-answer>\n\n[subagent b failed: its model is not available here]`;
    const n = row({ type: "subagent-report", reports: [{ name: "a", sessionId: "21", status: "answered" }, { name: "b", sessionId: "22", status: "failed" }], text, entryId: 6 }) as HTMLDetailsElement;
    expect([n.tagName, n.className, n.open, n.dataset.eid, n.querySelector("summary")!.textContent]).toEqual(["DETAILS", "tool sa-report rep", false, "6", `${T("sa.reportVerb")}${T("sa.report", { count: 2 })}a · ${T("sa.reportStatus.answered")}b · ${T("sa.reportStatus.failed")}`]);
    // opened by hand: kept by its row's key through a redraw
    act(() => { n.open = true; n.dispatchEvent(new Event("toggle")); });
    act(() => { drawLog(); });
    expect([n.open, n.dataset.user]).toEqual([true, "1"]);
    const parts = [...n.querySelectorAll(".sa-part")] as HTMLElement[];
    expect(parts.map((p) => [p.dataset.kind, p.querySelector(".sa-report-who")!.textContent, (p.querySelector(".sa-open") as HTMLElement).dataset.peek])).toEqual([["answer", `a · ${T("sa.reportStatus.answered")}`, "21"], ["line", `b · ${T("sa.reportStatus.failed")}`, "22"]]);
    // (its Markdown in this session's folder: web/features/rich fillMarkdown)
    expect([parts[0]!.querySelector(".sa-part-md h2")?.textContent, parts[0]!.querySelector(".sa-part-md img")!.getAttribute("src"), parts[1]!.querySelector(".sa-part-line")!.textContent]).toEqual(["Found", "/api/sessions/9/raw?path=p.png", "[subagent b failed: its model is not available here]"]);
    const raw = n.querySelector(".sa-raw") as HTMLButtonElement;
    await act(async () => { raw.click(); });
    expect([raw.getAttribute("aria-pressed"), n.querySelector("pre.sa-report-text")!.textContent, n.querySelectorAll(".sa-part").length, document.activeElement === raw, n.querySelector(".sa-raw") === raw]).toEqual(["true", text, 0, true, true]);
    await act(async () => { raw.click(); });
    expect([raw.getAttribute("aria-pressed"), n.querySelectorAll(".sa-part").length]).toEqual(["false", 2]);
    // a text in another shape (before Stage 5.3c's fence): as it is, no Original; the server clipped it: says so
    const m = row({ type: "subagent-report", reports: [{ name: "a", status: "answered" }], text: "[subagent a answered] ok", clipped: true });
    expect([m.querySelector("pre.sa-report-text")!.textContent, !!m.querySelector(".sa-raw"), m.querySelector(".sa-cut")!.textContent]).toEqual(["[subagent a answered] ok", false, T("sa.reportCut")]);
  });

  test("the parent's message in a child (Stage 4.7n): from the parent session (a link), the message as Markdown in this session, the cut note", async () => {
    await fresh();
    const n = row({ type: "subagent-message", fromId: "4", text: "**check** a.txt ![p](p.png)", clipped: true, at: 1 });
    expect([n.className, n.dataset.from, n.querySelector("a.tm-from")!.getAttribute("href"), (n.querySelector(".tm-from") as HTMLElement).title, n.querySelector(".tm-body strong")?.textContent, n.querySelector(".tm-body img")!.getAttribute("src"), n.querySelector(".tm-cut")!.textContent])
      .toEqual(["tm-msg sa-msg", "subagent", "#4", T("sa.fromParentTitle"), "check", "/api/sessions/9/raw?path=p.png", T("sa.msgCut")]);
    const m = row({ type: "subagent-message", fromId: "", text: "go" });
    expect([m.querySelector("span.tm-from")!.textContent, m.querySelector(".tm-cut")]).toEqual([T("sa.fromParent"), null]);
  });
});

describe("the overview's Agents row and the right panel's Agents tab (Stage 12.3d, D626; the group of Stage 10.0d, D471, F26; the area of Stage 5.8v, D321)", () => {

  test("the overview has one row (none without live linked sessions): how many at work and done, the working ones' names, Open (the Agents tab); the tab is in the panel's row only with them; its segment At work | Done (At work first), the rows at work (groups, a working one's progress line, a failure's error, the paused team's relay n/m and Continue, its waiting member), the board's link; Subagents opens the tab on its first row", async () => {
    await fresh();
    const v = await overview(), tab = await agentsTab();
    const shownTabs = () => Aside.asideTabsShown().map((x) => x.name);
    try {
      expect([v.box.querySelector("#ov-agents"), shownTabs().includes("agents")]).toEqual([null, false]);
      await sync({
        subagents: [kid("11", "working", { asked: "go" }), kid("12", "failed", { error: "model said no" }), kid("13", "deleted"), kid("15", "working"), kid("16", "working"), kid("17", "queued", { asked: "wait" })],
        team: { role: "lead", members: [{ name: "m", id: "14", status: "idle", asked: "look" }], relay: { sent: 20, max: 20, paused: true } },
        linkedProgress: { 11: { turns: 3, tools: 5, since: Date.now() - 65_000, now: { tool: "bash", arg: "ls" } } },
      });
      for (let i = 0; i < 200 && !v.box.querySelector("#ov-agents"); i++) await act(async () => { await new Promise((f) => setTimeout(f, 5)); });
      // the overview: one row in the overview's looks (no rows, no counts line, no board link)
      const g = v.box.querySelector("#ov-agents") as HTMLElement;
      expect([g.className, g.querySelector(".ov-k")!.textContent, g.querySelector(".ov-v")!.firstChild!.textContent, g.querySelector(".ov-v small")!.textContent, $("ov-agents-open").textContent, v.box.querySelectorAll(".ov-kv").length, !!v.box.querySelector("#sa-rows, #sa-counts, .sa-board-link")])
        .toEqual(["ov-kv", T("sa.ovGroup"), T("sa.ovCounts", { active: 6, done: 1 }), T("sa.ovNamesMore", { names: "n11, n15", count: 1 }), T("overview.open"), 1, false]);
      expect(shownTabs().includes("agents")).toBe(true);
      await act(async () => { fireEvent.click($("ov-agents-open")); });
      expect(Aside.asideOpen()).toBe("agents");
      // the tab: the segment (a radio group, At work picked: some work), the rows at work
      const seg = tab.box.querySelector('#sa-tab [role="radiogroup"]') as HTMLElement;
      const radios = [...seg.querySelectorAll('[role="radio"]')] as HTMLElement[];
      expect([seg.getAttribute("aria-label"), radios.map((r) => [r.textContent, r.getAttribute("aria-checked"), r.tabIndex]), !!tab.box.querySelector("#sa-counts"), !!tab.box.querySelector(".lnk.sa-board-link")])
        .toEqual([T("sa.segLabel"), [[T("sa.segActive", { count: 6 }), "true", 0], [T("sa.segDone", { count: 1 }), "false", -1]], false, true]);
      // (Stage 10.1c) a subagent that answered (idle) says the counts' word for it ("done"), as the transcript's group head does
      expect(T("sa.status.idle").toLowerCase()).toBe(T("sa.count.done", { count: 1 }).replace(/\s*1\s*/, "").toLowerCase());
      const rows = [...tab.box.querySelectorAll("#sa-rows > li")] as HTMLElement[];
      expect(rows.map((r) => r.className)).toEqual(["sa-group", "sa-row", "sa-row", "sa-row", "sa-row", "sa-row", "sa-group tm-group", "sa-row"]);
      const work = rows[1]!.querySelector(".sa-row-link") as HTMLElement;
      expect([work.getAttribute("href"), work.dataset.peekKind, work.querySelector(".sa-progress-now")!.textContent, (work.querySelector(".sa-progress-elapsed") as HTMLElement).dataset.since !== undefined, rows[1]!.querySelector(".sa-row-more")!.getAttribute("data-sid")]).toEqual(["#11", "subagent", "bash ls", true, "11"]);
      expect([rows[2]!.querySelector(".ln-detail")!.textContent, rows[5]!.querySelector(".ln-detail")!.textContent]).toEqual(["model said no", "wait"]);
      expect([rows[6]!.querySelector(".tm-relay-count")!.textContent, (rows[6]!.querySelector(".tm-relay-count") as HTMLElement).dataset.paused, (rows[7]!.querySelector(".sa-row-link") as HTMLElement).dataset.peekKind]).toEqual([T("team.relay", { sent: 20, max: 20 }), "true", "team"]);
      // (Stage 8.8r) Continue is web/features/teams teamResume: it posts for the page's open session
      pageStores().session.setState({ sid: "9" });
      W.fakeApi({ "/api/sessions/9/team": {} });
      await act(async () => { (rows[6]!.querySelector(".tm-resume") as HTMLElement).click(); });
      expect(W.calls.filter((c) => c === "/api/sessions/9/team").length).toBe(1);
      // Subagents (an entry): the tab, its first row focused; ↓ ↑ move between the rows' links
      await act(async () => { Aside.openAside("overview"); });
      await act(async () => { S.openSubagents(); });
      const links = [...tab.box.querySelectorAll("#sa-rows a[href]")] as HTMLElement[];
      for (let i = 0; i < 50 && document.activeElement !== links[0]; i++) await act(async () => { await new Promise((f) => setTimeout(f, 5)); });
      expect([Aside.asideOpen(), document.activeElement === links[0]]).toEqual(["agents", true]);
      fireEvent.keyDown(links[0]!, { key: "ArrowDown" });
      expect(document.activeElement === links[1]).toBe(true);
      fireEvent.keyDown(links[1]!, { key: "ArrowUp" });
      fireEvent.keyDown(links[0]!, { key: "ArrowUp" });
      expect(document.activeElement === links.at(-1)).toBe(true);
      // a row's ⋯: the menu at it
      fireEvent.click(rows[1]!.querySelector(".sa-row-more")!);
      expect(rec.menus).toEqual([[{ archived: false, rowless: true, id: "11", title: "n11" }, rows[1]!.querySelector(".sa-row-more")]]);
      // the segment's arrows pick Done: the deleted one (a team member waits: "idle" is at work for a team)
      radios[0]!.focus();
      await act(async () => { fireEvent.keyDown(radios[0]!, { key: "ArrowRight" }); });
      const done = [...tab.box.querySelectorAll("#sa-rows > li")] as HTMLElement[];
      expect([seg.querySelector('[aria-checked="true"]')!.textContent, done.map((r) => [r.className, (r.querySelector(".sa-row-link") as HTMLElement | null)?.dataset.peekKind ?? "", !!r.querySelector(".sa-badge")])])
        .toEqual([T("sa.segDone", { count: 1 }), [["sa-row", "", true]]]);
      // a state with none left: the tab gives way to the overview and leaves the row; the session closed: no row
      await sync({ subagents: [kid("13", "deleted")] });
      expect([Aside.asideOpen(), shownTabs().includes("agents"), v.box.querySelector("#ov-agents")]).toEqual(["overview", false, null]);
      await act(async () => { hookFn("sessionClose", 159)(); });
      expect(v.box.querySelector("#ov-agents")).toBeNull();
    } finally { await act(async () => { Aside.closeAside(); }); v.done(); tab.done(); } // (Stage 10.4m: the third column hears it)
  });

  test("the Done segment: picked at first with none at work; the last to end first, a row's second line its last answer's first line (the state's reports; else what it was asked), 20 and More (the next ones, the first of them focused); At work with none says so", async () => {
    await fresh();
    const many = Array.from({ length: 25 }, (_, i) => kid(String(500 + i), i === 3 ? "stopped" : "idle", { asked: `TASK: job ${i}`, answeredAt: 1_000 + i }));
    many[2] = { ...many[2]!, answeredAt: 9_000 }; // (ended last)
    logItems = [{ type: "subagent-report", reports: [{ name: "n502", sessionId: "502", status: "answered" }], text: "[subagent n502 answered, no reply needed]\n<subagent-answer>\n\n## **Done**: all 3 fixed\nmore\n</subagent-answer>" }];
    const tab = await agentsTab();
    try {
      await act(async () => { stores().session.setState({ state: { items: logItems } } as never); }); // (the open session's state: its reports)
      await sync({ subagents: many });
      const seg = () => [...tab.box.querySelectorAll('#sa-tab [role="radio"]')].map((r) => [r.textContent, r.getAttribute("aria-checked")]);
      const ids = () => [...tab.box.querySelectorAll("#sa-rows .sa-row-link")].map((a) => a.getAttribute("href")!.slice(1));
      expect(seg()).toEqual([[T("sa.segActive", { count: 0 }), "false"], [T("sa.segDone", { count: 25 }), "true"]]);
      expect(ids()).toEqual(["502", ...Array.from({ length: 25 }, (_, i) => String(524 - i)).filter((x) => x !== "502").slice(0, 19)]);
      const line = (id: string) => tab.box.querySelector(`#sa-rows a[href="#${id}"] .ln-detail`)!.textContent;
      expect([line("502"), line("524")]).toEqual(["Done: all 3 fixed", "TASK: job 24"]);
      const more = $("sa-done-more");
      expect(more.textContent).toBe(T("sa.doneMore", { count: 5 }));
      await act(async () => { fireEvent.click(more); await new Promise((f) => requestAnimationFrame(() => f(null))); });
      expect([ids().length, ids().at(-1), document.getElementById("sa-done-more"), document.activeElement === tab.box.querySelectorAll("#sa-rows > li")[20]!.querySelector("a")]).toEqual([25, "500", null, true]);
      await act(async () => { fireEvent.click(tab.box.querySelector('#sa-tab [role="radio"]')!); });
      expect(tab.box.querySelector("#sa-rows .ln-empty")!.textContent).toBe(T("sa.noneActive"));
    } finally { await act(async () => { stores().session.setState({ state: null } as never); }); tab.done(); }
  });

  test("a phone: Subagents opens the sheet with the body (one layer, its row focused), the Agents tab's body leaves it meanwhile; a row's ⋯ closes it quietly and opens the menu at the top's ⋯; Esc closes it", async () => {
    await fresh();
    const top = document.createElement("button");
    top.id = "top-more";
    document.body.append(top);
    await sync({ subagents: [kid("11", "working"), kid("12", "idle")] });
    const v = await agentsTab();
    const mm = g.matchMedia;
    g.matchMedia = (q: string) => ({ matches: q === "(max-width: 899px)", media: q, addEventListener() {}, removeEventListener() {} });
    try {
      top.focus();
      await act(async () => { S.openSubagents(); });
      expect([$("lp-sheet").hidden, $("lp-sheet").contains($("lp-body")), v.box.contains($("lp-body")), rec.stack, (document.activeElement as HTMLElement).classList.contains("sa-row-link")]).toEqual([false, true, false, ["subagents"], true]);
      fireEvent.click(document.querySelector("#lp-sheet .sa-row-more")!);
      await act(async () => {});
      expect([$("lp-sheet").hidden, rec.menus.at(-1)]).toEqual([true, [{ archived: false, rowless: true, id: "11", title: "n11" }, top]]);
      await act(async () => { S.openSubagents(); });
      expect($("lp-sheet").hidden).toBe(false);
      await act(async () => { fireEvent.keyDown($("sa-close"), { key: "Escape" }); });
      expect([$("lp-sheet").hidden, !!v.box.querySelector("#lp-body"), rec.stack]).toEqual([true, true, []]); // (Stage 10.4m: the third column has one too)
    } finally { g.matchMedia = mm; top.remove(); v.done(); }
  });
});

describe("the child's parent line (#sa-parent)", () => {
  test("whose subagent it is (a link that goes up), the read-only chip, its ⋯ (the open child's menu); its own title to the header once; a member's lead and the other members; none for a parent", async () => {
    await fresh();
    const state = { subagentOf: { name: "kid", sessionId: "4", title: "Parent", ownTitle: "kid", toolset: "read-only" } };
    await sync(state);
    const box = $("sa-parent");
    const link = box.querySelector(".sa-parent-link") as HTMLAnchorElement;
    expect([box.hidden, link.getAttribute("href"), link.textContent, !!box.querySelector(".sa-ro"), rec.own]).toEqual([false, "#4", T("sa.parent", { name: "kid", title: "Parent" }), true, [["9", "kid"]]]);
    await sync(state);
    expect(rec.own.length).toBe(1); // (once per title: a cached state never undoes a rename)
    const more = box.querySelector(".sa-parent-more") as HTMLElement;
    more.focus();
    await act(async () => { S.saSyncParent({ subagentOf: { ...state.subagentOf, title: "Other" } }); });
    expect([box.textContent!.includes("Other"), box.querySelector(".sa-parent-more") === more, document.activeElement === more]).toEqual([true, true, true]);
    fireEvent.click(more);
    expect(rec.menus).toEqual([[{ archived: false, rowless: true, id: "9", title: "Child" }, more]]);
    // (Stage 12.1l) its ⋯ names the header's title as it is after a rename (with no state since)
    await act(async () => { stores().topbar.setState({ title: "Renamed" }); });
    expect(more.getAttribute("aria-label")).toBe(T("menu.rowLabel", { title: "Renamed" }));
    await act(async () => { stores().topbar.setState({ title: null }); });
    // the link goes up: no parent's entry under this one, the parent takes the child's place
    const replaced: string[] = [];
    const real = location.replace;
    (location as any).replace = (u: string) => replaced.push(u);
    try { fireEvent.click(link); } finally { (location as any).replace = real; }
    expect(replaced).toEqual(["#4"]);
    // a member: its lead, the users icon, the other members (3 at most, then +N)
    await sync({ team: { role: "member", name: "rev", lead: { id: "4", title: "Lead", gone: false }, members: [{ name: "a", id: "7", status: "idle" }, { name: "b", id: "8", status: "working" }, { name: "c", id: "10", status: "idle" }, { name: "d", id: "15", status: "idle" }], relay: { sent: 0, max: 20 } } });
    expect([box.querySelector(".sa-parent-line")!.getAttribute("data-kind"), box.querySelector(".sa-parent-line use")!.getAttribute("href"), [...box.querySelectorAll(".tm-peer")].map((a) => a.textContent), box.querySelector(".tm-peer-more")!.textContent]).toEqual(["team", "#i-users", ["a", "b", "c"], T("team.more", { count: 1 })]);
    await sync({ subagents: [kid("11", "idle")] });
    expect([box.hidden, box.children.length]).toEqual([true, 0]);
  });
});

describe("the third column (Stage 10.4m, D502; was Stage 5.8v's, gone in 10.0d)", () => {
  const B = () => import("../web/features/background/store.ts");
  /** The open session's background tasks as its state brings them (web/features/background bgFromState). */
  const tasks = async (list: Record<string, unknown>[]) => { const m = await B(); await act(async () => { m.bgFromState({ background: { running: list.filter((x) => x.status === "running").length, tasks: list as any } }); }); };
  /** The panel's body once the area's chunk drew it. */
  const drawn = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };

  test("none without; the linked sessions: the panel (its title, its rows), the fold to a rail kept per browser with how many work; the Agents tab open: no rows of its own (one #sa-rows)", async () => {
    await fresh();
    await tasks([]);
    expect([$("lp").hidden, $("agents-line"), app.dataset.lp]).toEqual([true, null, undefined]);
    await sync({ subagents: [kid("11", "working"), kid("12", "idle")], team: { role: "lead", members: [{ name: "m", id: "14", status: "idle" }], relay: { sent: 1, max: 20 } } });
    await drawn(() => !!document.querySelector("#lp #sa-rows"));
    // (Stage 12.4a, D631 ②-a) the line's agents cell only while the column does not list them (here: folded to its rail)
    expect([$("lp").hidden, !!$("agents-line"), app.dataset.lp, $("lp").getAttribute("aria-label"), $("lp-title").textContent, document.querySelectorAll("#lp #sa-rows .sa-row-link").length]).toEqual([false, S.saFolded(), S.saFolded() ? "closed" : "open", T("lp.title"), T("lp.title"), 3]);
    const A = await import("../web/features/subagents/Area.tsx");
    await act(async () => { A.saFold(false, false); });
    expect([app.dataset.lp, $("lp-fold").getAttribute("aria-expanded"), $("lp-fold").querySelector(".lp-badge")!.textContent, A.lpColumnShown(), $("agents-line"), runLine.children.length]).toEqual(["open", "true", "1", true, null, 0]);
    await act(async () => { $("lp-fold").click(); });
    expect([app.dataset.lp, localStorage.getItem("piayn.linkedPanel"), $("lp-fold").getAttribute("aria-expanded"), $("lp-fold").title, document.activeElement === $("lp-fold")]).toEqual(["closed", "closed", "false", T("sa.panelShow"), true]);
    // folded to its 64 px rail: the cell is back (3 live, 1 working; its button's name says so); a press: the right
    // panel's Agents tab
    expect([A.lpColumnShown(), $("agents-line")?.querySelector("b")?.textContent, $("agents-line")?.getAttribute("aria-label")]).toEqual([false, "3", `${T("lp.agentsAria", { count: 3, working: 1 })}. ${T("sa.lineTitle")}`]);
    await act(async () => { fireEvent.click($("agents-line")); });
    expect(Aside.asideOpen()).toBe("agents");
    await act(async () => { Aside.closeAside(); });
    await act(async () => { $("lp-fold").click(); });
    expect($("agents-line")).toBe(null);
    // the Work map takes the column: the cell is back; closed, it goes again
    const G = await import("../web/features/agent-graph/store.ts");
    await act(async () => { G.agm.setState({ open: true }); });
    expect([A.lpColumnShown(), !!$("agents-line")]).toEqual([false, true]);
    await act(async () => { G.agm.setState({ open: false }); });
    expect($("agents-line")).toBe(null);
    const v = await agentsTab();
    try {
      await act(async () => { Aside.openAside("agents"); }); // (Stage 12.3d: the Agents tab, not the overview, draws the body)
      expect([document.querySelectorAll("#sa-rows").length, !!v.box.querySelector("#sa-rows"), !!$("lp").querySelector("#sa-rows")]).toEqual([1, true, false]);
      // (Stage 12.4a) the right panel open (any tab) takes the column: the cell is back
      expect([A.lpColumnShown(), !!$("agents-line")]).toEqual([false, true]);
      await act(async () => { Aside.closeAside(); });
      expect($("agents-line")).toBe(null);
      // (here the tab's box stays drawn; the app's tab is gone once closed)
      expect([document.querySelectorAll("#sa-rows").length, !!$("lp").querySelector("#sa-rows")]).toEqual([2, true]);
    } finally { await act(async () => { Aside.closeAside(); }); v.done(); } // (Stage 10.4m: the third column hears it)
    await act(async () => { hookFn("sessionClose", 159)(); });
    expect([$("lp").hidden, runLine.children.length, app.dataset.lp]).toEqual([true, 0, undefined]);
  });

  test("the running commands in one group: the agent's background tasks (a row opens its output) and a \"!cmd\" (its row: Stop), with no linked session too; (12.4a) the line's background cell counts the tasks while the column does not", async () => {
    await fresh();
    const stop = document.createElement("button");
    stop.id = "shell-stop";
    document.body.append(stop);
    W.fakeApi({});
    const A = await import("../web/features/subagents/Area.tsx");
    try {
      await tasks([{ id: "bg1", command: "bun run dev", status: "running", startedAt: Date.now() - 65_000 }, { id: "bg2", command: "old", status: "exited" }]);
      await sync({ shell: { running: { command: "sleep 30", at: Date.now() - 5_000, id: "s1", context: true } } });
      await drawn(() => !!document.querySelector("#lp #lp-cmds"));
      expect([$("lp").hidden, app.dataset.lp !== undefined, document.querySelector("#lp #sa-rows"), $("lp-cmds-h").textContent, [...document.querySelectorAll("#lp .lp-cmd")].map((r) => [(r as HTMLElement).dataset.kind, r.querySelector(".lp-cmd-text")!.textContent])])
        .toEqual([false, true, null, T("lp.cmds"), [["shell", "!sleep 30"], ["bg", "bun run dev"]]]);
      await act(async () => { A.saFold(false, false); });
      expect([$("lp-fold").querySelector(".lp-badge")!.textContent, A.lpColumnShown(), $("bg-line")]).toEqual(["2", true, null]);
      // (Stage 12.4a, D631) folded: the line's background cell — the agent's tasks (not the "!cmd": its bar has Stop), the
      // oldest one's time in minutes (no agents: no agents cell)
      await act(async () => { A.saFold(true, false); });
      expect([$("bg-line")?.querySelector("b")?.textContent, $("bg-line")?.querySelector(".bg-line-time")?.textContent, $("bg-line")?.getAttribute("aria-label"), $("agents-line"), [...runLine.children].map((c) => c.id)])
        .toEqual(["1", " · 1m", `${T("lp.bgAria", { count: 1 })}, 1m. ${T("sa.lineTitle")}`, null, ["bg-line"]]);
      await act(async () => { A.saFold(false, false); });
      fireEvent.click(document.querySelector('#lp .lp-cmd[data-kind="shell"] button')!);
      expect(document.activeElement === stop).toBe(true);
      const m = await B();
      await act(async () => { fireEvent.click(document.querySelector('#lp .lp-cmd[data-kind="bg"] button')!); });
      expect([m.panel.getState().open, m.panel.getState().selected]).toEqual([true, "bg1"]);
      await act(async () => { m.closeBg(); });
      // (Stage 12.4a, D631) a phone: the cell is there (no column), a press opens the panel on this session's tasks
      const mm = g.matchMedia;
      g.matchMedia = (q: string) => ({ matches: q === "(max-width: 899px)", media: q, addEventListener() {}, removeEventListener() {} });
      try {
        await act(async () => { S.saStore.setState((s) => ({ fold: s.fold + 1 })); });
        await act(async () => { fireEvent.click($("bg-line")); });
        expect([m.panel.getState().open, m.panel.getState().view, m.panel.getState().selected]).toEqual([true, "session", null]);
        await act(async () => { m.closeBg(); });
      } finally { g.matchMedia = mm; }
      // done: none
      await tasks([]);
      await sync({});
      expect([$("lp").hidden, runLine.children.length, app.dataset.lp]).toEqual([true, 0, undefined]);
    } finally { stop.remove(); }
  });

  // (Stage 10.4y, D509; R104 fixes 1, 2, small 6, 7) a phone's sheet is "Running" with its activity icon whatever it
  // lists (as the panel's head and the line's aria; it was "Linked sessions" with linked ones though it lists commands
  // too); its "!cmd" row closes it and goes to Stop (the bar above the composer, under the sheet before); Esc gives the
  // focus back to the line that opened it; the folded rail's button is the activity icon with how many work.
  test("(10.4y) a phone's sheet: \"Running\" always; the \"!cmd\" row closes it for Stop; Esc back to the line; the rail's button", async () => {
    await fresh();
    const stop = document.createElement("button");
    stop.id = "shell-stop";
    document.body.append(stop);
    W.fakeApi({});
    const mm = g.matchMedia;
    try {
      await tasks([]);
      await sync({ subagents: [kid("11", "working")], team: { role: "lead", members: [{ name: "m", id: "14", status: "idle" }], relay: { sent: 0, max: 20 } }, shell: { running: { command: "sleep 30", at: Date.now() - 5_000, id: "s1", context: true } } });
      await drawn(() => !!document.querySelector("#lp #lp-cmds"));
      g.matchMedia = (q: string) => ({ matches: q === "(max-width: 899px)", media: q, addEventListener() {}, removeEventListener() {} });
      await act(async () => { S.saStore.setState((s) => ({ fold: s.fold + 1 })); }); // (Stage 12.4a: a phone, no column — the line's agents cell)
      await act(async () => { fireEvent.click($("agents-line")); });
      await drawn(() => !!document.querySelector("#lp-sheet #lp-cmds"));
      expect([$("lp-sheet").hidden, $("lp-sheet-title").textContent, $("lp-sheet-title").querySelector("use")!.getAttribute("href")]).toEqual([false, T("lp.title"), "#i-activity"]);
      await act(async () => { fireEvent.click(document.querySelector('#lp-sheet .lp-cmd[data-kind="shell"] button')!); });
      expect([$("lp-sheet").hidden, document.activeElement === stop]).toEqual([true, true]);
      await act(async () => { fireEvent.click($("agents-line")); });
      expect($("lp-sheet").hidden).toBe(false);
      await act(async () => { fireEvent.keyDown($("sa-close"), { key: "Escape" }); });
      expect([$("lp-sheet").hidden, document.activeElement === $("agents-line")]).toEqual([true, true]);
      // (Stage 12.4a, D631) the line's cells in order: the jobs' (web/features/progress, drawn here as it registers it),
      // the background tasks', the agents'; a cell with nothing goes
      const { JobLine } = await import("../web/features/progress/JobChips.tsx");
      const { part } = await import("../web/core/places.tsx");
      const job = (id: string, state: string) => ({ id, name: `job ${id}`, state, done: 1, total: 2, lastAt: 1 });
      await act(async () => { part("composer.runLine", JobLine, { order: 10, id: "job-line" }); });
      await tasks([{ id: "bg1", command: "sleep 9", status: "running", startedAt: Date.now() - 1000 }]);
      await act(async () => { stores().session.setState({ state: { progress: { jobs: [job("a", "doing"), job("b", "open")] } } } as never); });
      expect([...runLine.children].map((c) => c.id)).toEqual(["job-line", "bg-line", "agents-line"]);
      expect(runLine.querySelector("#bg-line .bg-line-time")?.textContent).toBe(" · <1m");
      await act(async () => { stores().session.setState({ state: {} } as never); });
      expect([...runLine.children].map((c) => c.id)).toEqual(["bg-line", "agents-line"]);
      await tasks([]);
      g.matchMedia = mm;
      const A = await import("../web/features/subagents/Area.tsx");
      await act(async () => { A.saFold(true, false); });
      expect([$("lp-fold").querySelector("use")!.getAttribute("href"), $("lp-fold").getAttribute("aria-label"), $("lp-fold").querySelector(".lp-badge")!.textContent]).toEqual(["#i-activity", T("sa.panelShow"), "2"]);
      await act(async () => { A.saFold(false, false); });
      expect($("lp-fold").querySelector("use")!.getAttribute("href")).toBe("#i-panel");
      const ko = readDict(ROOT, "ko");
      expect([ko["sa.panelShow"], ko["sa.panelHide"]]).toEqual(["실행 중 펼치기", "실행 중 접기"]);
      await tasks([]);
      await sync({});
    } finally { g.matchMedia = mm; stop.remove(); }
  });

  test("(10.4y) a phone's line and sheet are a finger's (44 px: the line, the rows, a row's ⋯, the commands, the board's link), the rows clear of the edge; a member's second line one line", () => {
    // (Stage 11.7e, D585) subagents.css parsed (tests/helpers/sheet.ts): each rule's declarations under its condition
    const SA = "features/subagents/subagents.css", phone = { file: SA, wrap: "@media (max-width: 899px)" }, top = { file: SA };
    expect([
      // (Stage 12.4a, D631) the line #run-line and its cells (web/styles/shell.css; was #lp-line's .lp-ln)
      [decls(".run-line", { file: "styles/shell.css", wrap: "@media (max-width: 899px)" })?.["min-height"], decls(".rl-cell", { file: "styles/parts.css", wrap: "@media (max-width: 899px)" })?.["min-height"]],
      decls(".lp-sheet .sa-row-more", phone),
      [".lp-sheet .lp-cmd-btn", ".lp-sheet .sa-board-link", ".lp-sheet .lp-body .sa-rows .sa-row-link"].map((s) => decls(s, phone)?.["min-height"]),
      decls(".lp-sheet .lp-body .sa-rows .sa-row-link", top)?.["padding-left"],
      decls(".lp-sheet .lp-cmd-btn", top),
      decls(".sa-rows .ln-detail", top)?.["-webkit-line-clamp"],
    ]).toEqual([["44px", "44px"], { width: "44px", height: "44px" }, ["44px", "44px", "44px"], "var(--s-4)", { "padding-left": "var(--s-4)" }, "1"]);
    // (Stage 10.8e) the sheet's Close: on touch its area 44 x 44 around the button that still looks as before (an
    // absolutely placed ::before, Stage 10.6ae's way; a tablet's 36 px .icon-btn too)
    const touch = { file: SA, wrap: "@media (hover: none), (pointer: coarse)" };
    expect([decls("#sa-close", touch), decls("#sa-close::before", touch)]).toEqual([{ position: "relative" }, { content: '""', position: "absolute", inset: "calc(50% - 22px)" }]);
  });

  test("the rules: the panel #app's last column (a rail folded; none under an open right panel), (12.4a) the line #run-line the composer's width, none when empty; a preview a modal in the middle on every screen", () => {
    // (Stage 11.7e, D585) parsed (tests/helpers/sheet.ts): the rules' declarations under their condition
    const SA = "features/subagents/subagents.css", wide = { file: SA, wrap: "@media (min-width: 900px)" };
    expect([
      /^var\(--sb-w\) minmax\(0,1fr\) var\(--lp-w/.test(decls(".app[data-lp]:has(> .lp-pn)", wide)?.["grid-template-columns"] ?? ""),
      !!decls('.app[data-lp="closed"]:has(> .lp-pn)', wide)?.["--lp-w"],
      decls(".app[data-lp]:has(> .lp-pn):has(> #aside:not([hidden]))", wide)?.["--lp-w"],
      [decls(".run-line", { file: "styles/shell.css" })?.["max-width"], decls(".run-line", { file: "styles/shell.css" })?.margin, decls(".run-line:empty", { file: "styles/shell.css" })?.display, decls(".composer", { file: "styles/shell.css" })?.["max-width"]],
    ]).toEqual([true, true, "0px", ["var(--col)", "0 auto 6px", "none", "var(--col)"]]);
    const PEEK = "features/peek/peek.css";
    expect([decls(".peek", { file: PEEK })?.["place-items"], cssRules(PEEK).some((r) => r.decls["place-items"] === "stretch end")]).toEqual(["center", false]);
  });
});
