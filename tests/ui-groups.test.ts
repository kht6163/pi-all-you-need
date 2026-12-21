// related: whole-tree web/core/
// Tool-call groups in the log (Stage 2.5h): lib.js groupSummary (an MCP call by its server's tool name, Stage 3.7k) / groupItems / groupOpen, the toolGroup.* texts in every
// language, and source checks of app.js / app.css (the group's line, its body reconciled with the members' keys, #col
// and #hist both grouped). Browser-less.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { FakeEl } from "./helpers/fakedom.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

const tool = (id: string, name: string, args: any = {}, status = "done") => ({ type: "tool", id, name, args, status, output: "" });

describe("groupSummary", () => {
  // (Stage 12.9m, D665) built-in tools in words: one alone a sentence, several a short word and count each, " · "
  // between; other tools (an extension's, an MCP tool) by name (D620 before: names in every language)
  test("first-seen order, files once per path, commands per call", () => {
    const calls = [
      tool("1", "read", { path: "a.ts" }), tool("2", "read", { path: "b.ts" }), tool("3", "read", { path: "a.ts" }),
      tool("4", "bash", { command: "ls" }), tool("5", "edit", { path: "a.ts" }), tool("6", "bash", { command: "ls" }),
      tool("7", "edit", { path: "c.ts" }), tool("8", "bash", { command: "bun test" }),
    ];
    const s = withLocale("en", () => UI.groupSummary(calls));
    expect(s).toEqual({ text: "Read 2 · Command 3 · Edit 2", tools: 8, failed: 0, interrupted: 0, running: 0 });
    expect(withLocale("ko", () => UI.groupSummary(calls).text)).toBe("읽기 2 · 명령 3 · 고치기 2");
    expect(withLocale("en", () => UI.groupSummary([tool("1", "write", { path: "x" }), tool("2", "codemode", { code: "1" })])).text).toBe("Write 1 · Script 1");
    const scene = [tool("1", "bash", { command: "ls" }), tool("2", "codemode", { code: "1" }), { type: "thinking", text: "hm" }, tool("3", "bash", { command: "pwd" }), tool("4", "write", { path: "x" }), tool("5", "subagent", { name: "w1" })];
    expect(withLocale("ko", () => UI.groupSummary(scene).text)).toBe("명령 2 · 스크립트 1 · 쓰기 1 · 서브에이전트 1");
    // the user's scenes (2026-12-21): bash ×4 a sentence (no "bash 4"); bash, todo, team once each
    const bash = (n: number) => Array.from({ length: n }, (_, i) => tool(`b${i}`, "bash", { command: "ls" }));
    expect(["ko", "en"].flatMap((l) => [1, 4].map((n) => withLocale(l, () => UI.groupSummary(bash(n)).text))))
      .toEqual(["명령 1개 실행", "명령 4개 실행", "Ran 1 command", "Ran 4 commands"]);
    const mixed = [tool("1", "bash"), tool("2", "todo"), tool("3", "team")];
    expect(["ko", "en"].map((l) => withLocale(l, () => UI.groupSummary(mixed).text))).toEqual(["명령 1 · 할 일 1 · 팀 1", "Command 1 · Todo 1 · Team 1"]);
    // files: distinct paths, a sentence alone
    const reads = [tool("1", "read", { path: "a" }), tool("2", "read", { path: "b" }), tool("3", "read", { path: "a" }), tool("4", "read", { path: "c" })];
    expect(["ko", "en"].map((l) => withLocale(l, () => UI.groupSummary(reads).text))).toEqual(["파일 3개 읽음", "Read 3 files"]);
  });

  test("other tools by name per call (never capitalized), thinking ignored, a call without a path counted once", () => {
    const s = withLocale("en", () => UI.groupSummary([tool("1", "grep"), { type: "thinking", text: "hm" }, tool("2", "grep"), tool("3", "read")]));
    expect(s.text).toBe("Search 2 · Read 1");
    expect(withLocale("en", () => UI.groupSummary([tool("1", "myTool"), tool("2", "myTool")])).text).toBe("myTool 2");
    expect(withLocale("ko", () => UI.groupSummary([tool("1", "myTool"), tool("2", "read", { path: "a" })])).text).toBe("myTool 1 · 읽기 1");
    expect(withLocale("en", () => UI.groupSummary([tool("1", "read"), tool("2", "read")])).text).toBe("Read 2 files");
  });

  test("an MCP call (item.mcp, Stage 3.7i) by the server's own tool name, as its card; grouped by its exposed name (Stage 3.7k)", () => {
    const mcp = (id: string, name: string, m: any, status = "done") => ({ ...tool(id, name, {}, status), mcp: m });
    const shot = "mcp__playwright__browser_take_screenshot";
    const pw = { server: "playwright", transport: "stdio", tool: "browser_take_screenshot" };
    expect(withLocale("en", () => UI.groupSummary([mcp("1", shot, pw), mcp("2", shot, pw)])).text).toBe("browser_take_screenshot 2");
    // a running member first (no item.mcp yet): still one part, named once the result says the tool
    expect(withLocale("en", () => UI.groupSummary([tool("1", shot, {}, "running"), mcp("2", shot, pw), tool("3", "read", { path: "a" })])).text).toBe("browser_take_screenshot 2 · Read 1");
    // an MCP tool named as a built-in stays its name (not "Ran 2 commands")
    expect(withLocale("en", () => UI.groupSummary([mcp("1", "mcp__x__bash", { server: "x", tool: "bash" }), mcp("2", "mcp__x__bash", { server: "x", tool: "bash" })])).text).toBe("bash 2");
    // two servers' tools of one name stay two parts (the key is the exposed name); a control character is shown, not run
    const other = { server: "other", transport: "http", tool: "browser_take_screenshot" };
    expect(withLocale("en", () => UI.groupSummary([mcp("1", shot, pw), mcp("2", "mcp__other__browser_take_screenshot", other)])).text).toBe("browser_take_screenshot 1 · browser_take_screenshot 1");
    expect(withLocale("en", () => UI.groupSummary([mcp("1", "mcp__x__a", { server: "x", tool: "a\u202Eb" })])).text).toBe("a\\u{202e}b 1");
    // no item.mcp, or one without a tool name: the exposed name as before
    expect(withLocale("en", () => UI.groupSummary([tool("1", shot), mcp("2", shot, { server: "playwright" })])).text).toBe(`${shot} 2`);
  });

  test("failed (error), interrupted (a warning, not a failure) and running (pending, running) counts", () => {
    const s = UI.groupSummary([tool("1", "bash", {}, "error"), tool("2", "bash", {}, "interrupted"), tool("3", "bash", {}, "aborted"), tool("4", "read", {}, "running"), tool("5", "read", {}, "pending")]);
    expect([s.tools, s.failed, s.interrupted, s.running]).toEqual([5, 1, 1, 2]);
    expect(UI.groupSummary([])).toEqual({ text: "", tools: 0, failed: 0, interrupted: 0, running: 0 });
    expect(UI.groupSummary(undefined).tools).toBe(0);
  });

  test("every language: each built-in tool's sentence and word (keys made at run time), never the key", () => {
    const names = ["bash", "read", "edit", "write", "grep", "find", "ls", "todo", "team", "subagent", "lsp", "lsp_rename", "codemode", "web_fetch", "web_search", "background", "session_history", "ask", "tool_search"];
    for (const l of I18N_LOCALES) for (const n of names) {
      const one = withLocale(l, () => UI.groupSummary([tool("1", n, { path: "a" }), tool("2", n, { path: "b" })]).text);
      const two = withLocale(l, () => UI.groupSummary([tool("1", n, { path: "a" }), tool("2", "myTool")]).text);
      expect([l, n, one.includes("toolGroup") || one === `${n} 2`, /2/.test(one), two.includes("toolGroup") || two.startsWith(`${n} `), two.endsWith(" 1 · myTool 1")]).toEqual([l, n, false, true, false, true]);
    }
  });
});

describe("groupItems", () => {
  const user = (text: string, extra: any = {}) => ({ type: "user", text, ...extra });
  const say = (text: string) => ({ type: "assistant", text });
  const think = (text: string) => ({ type: "thinking", text });

  test("two or more calls in a row fold; one stays a card; text, notes and users end a run", () => {
    const items = [user("go"), tool("a", "read"), say("hm"), tool("b", "read"), tool("c", "bash"), { type: "note", code: "aborted", text: "Stopped." }, tool("d", "bash")];
    const keys = UI.itemKeys(items);
    const g = UI.groupItems(items, keys);
    expect(g.items.map((it: any) => it.type)).toEqual(["user", "tool", "assistant", "group", "note", "tool"]);
    expect(g.keys).toEqual([keys[0], "t:a", keys[2], "g:t:b", keys[5], "t:d"]);
    expect(g.items[3].memberKeys).toEqual(["t:b", "t:c"]);
    expect(g.items[3].members).toEqual([items[3], items[4]]);
  });

  test("thinking between and just before the calls joins the group; a trailing one stays outside before the answer", () => {
    const items = [user("go"), think("first"), tool("a", "read"), think("mid"), tool("b", "edit"), think("after"), say("done")];
    const keys = UI.itemKeys(items);
    const g = UI.groupItems(items, keys);
    expect(g.items.map((it: any) => it.type)).toEqual(["user", "group", "thinking", "assistant"]);
    expect(g.keys[1]).toBe("g:t:a"); // the first call's key, not the thinking before it
    expect(g.items[1].memberKeys).toEqual(keys.slice(1, 5));
    expect(g.keys[2]).toBe(keys[5]);
    // between steps (only the working row, queued inputs or the end after it): the trailing thinking stays in the group
    for (const tail of [[], [{ type: "working" }], [{ type: "working" }, user("q", { queued: true, id: "q1" })], [user("q", { queued: true, id: "q1" })]]) {
      const live = [...items.slice(0, 6), ...tail], lk = UI.itemKeys(live), lg = UI.groupItems(live, lk);
      expect(lg.items.map((it: any) => it.type)).toEqual(["user", "group", ...tail.map((it: any) => it.type)]);
      expect([lg.keys[1], lg.items[1].memberKeys]).toEqual(["g:t:a", lk.slice(1, 6)]);
    }
    // a note after it (a stopped turn) ends the run as text does
    const stopped = [...items.slice(0, 6), { type: "note", code: "aborted", text: "Stopped." }];
    expect(UI.groupItems(stopped, UI.itemKeys(stopped)).items.map((it: any) => it.type)).toEqual(["user", "group", "thinking", "note"]);
    // thinking alone, or with one call, is no group
    const one = [think("x"), tool("a", "read"), think("y")];
    expect(UI.groupItems(one, UI.itemKeys(one)).items).toEqual(one);
  });

  test("the group's key holds while it grows and when the live answer is stored; queued inputs and the working row end it", () => {
    const live = [user("go"), tool("a", "read", {}, "done"), tool("b", "bash", {}, "running")];
    const g1 = UI.groupItems(live, UI.itemKeys(live));
    const grown = [...live.slice(0, 2), tool("b", "bash", {}, "done"), tool("c", "edit", {}, "pending"), { type: "working" }, user("next", { queued: true, id: "q1" })];
    const keys2 = UI.itemKeys(grown);
    const g2 = UI.groupItems(grown, keys2);
    expect(g1.keys[1]).toBe("g:t:a");
    expect(g2.keys).toEqual([keys2[0], "g:t:a", keys2[4], "q:q1"]);
    expect(g2.items[1].memberKeys).toEqual(["t:a", "t:b", "t:c"]);
    expect([g1.items[1].live, g2.items[1].live]).toEqual([true, true]);
    const done = UI.groupItems(grown.slice(0, 3), UI.itemKeys(grown.slice(0, 3)));
    expect(done.items[1].live).toBe(false);
  });

  test("recent: after the last (not queued) user message; never with recent: false; earlier keys keep the h: prefix", () => {
    const items = [user("one"), tool("a", "read"), tool("b", "read"), say("ok"), user("two"), tool("c", "read"), tool("d", "read"), user("later", { queued: true })];
    const g = UI.groupItems(items, UI.itemKeys(items));
    expect(g.items.filter((it: any) => it.type === "group").map((it: any) => it.recent)).toEqual([false, true]);
    const hist = UI.earlierView(items.slice(0, 4), []);
    const h = UI.groupItems(hist.items, hist.keys, { recent: false });
    expect(h.keys[1]).toBe("g:h:t:a");
    expect(h.items[1].recent).toBe(false);
    // no user message in the window: every group is in the newest turn
    const tail = [tool("e", "read"), tool("f", "read")];
    expect(UI.groupItems(tail, UI.itemKeys(tail)).items[0].recent).toBe(true);
  });

  test("groupOpen: live or recent, unless the reader chose", () => {
    expect([UI.groupOpen({ live: true }), UI.groupOpen({ recent: true }), UI.groupOpen({ live: false, recent: false })]).toEqual([true, true, false]);
    expect([UI.groupOpen({ live: true }, false), UI.groupOpen({ recent: false }, true), UI.groupOpen(null)]).toEqual([false, true, false]);
  });

  // Stage 3.9z2 (D185): Keep activity folded
  test("Keep activity folded: groups, cards and thinking stay folded, also while running; a reader's choice still wins; off by default", () => {
    expect([UI.groupOpen({ live: true }, undefined, true), UI.groupOpen({ recent: true }, undefined, true), UI.groupOpen({ live: true }, true, true), UI.groupOpen({ live: true }, undefined, false)]).toEqual([false, false, true, true]);
    expect(["running", "error", "interrupted", "done"].map((s) => UI.toolOpen(s, true))).toEqual([false, false, false, false]);
    expect(["running", "error", "done"].map((s) => UI.toolOpen(s, false))).toEqual([false, false, false]); // (Stage 10.9x, D553: folded in every state, its preview instead)
    expect([UI.thinkingShown(true, true), UI.thinkingShown(true, false), UI.thinkingShown(false, false)]).toEqual([false, true, false]);
    expect([UI.foldActivityChoice(null), UI.foldActivityChoice("0"), UI.foldActivityChoice("junk"), UI.foldActivityChoice("1")]).toEqual([false, false, false, true]);
    const dicts = (globalThis as any).PiaynLocales;
    for (const l of Object.keys(dicts)) for (const k of ["settings.foldActivity", "settings.foldActivityHint"]) expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
  });
});

describe("tool-call group texts and wiring", () => {
  const dicts = (globalThis as any).PiaynLocales;
  const KEYS = ["toolGroup.failed", "toolGroup.interrupted", "toolGroup.earlier"];
  test("every text in every language", () => {
    for (const l of I18N_LOCALES) for (const k of KEYS) expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
    expect(withLocale("en", () => I18N.t("toolGroup.failed", { count: 2 }))).toBe("2 failed");
    expect(withLocale("en", () => I18N.t("toolGroup.interrupted", { count: 2 }))).toBe("2 interrupted");
    expect(withLocale("en", () => [1, 6].map((count) => I18N.t("toolGroup.earlier", { count })))).toEqual(["Show 1 earlier step", "Show 6 earlier steps"]);
    expect(withLocale("ko", () => I18N.t("toolGroup.earlier", { count: 6 }))).toBe("이전 단계 6개 보기");
    for (const l of I18N_LOCALES) expect(withLocale(l, () => I18N.t("toolGroup.earlier", { count: 7 }))).toContain("7");
  });

  // (Stage 11.7f, D585) both lists grouped, the group's body reconciled with its members' keys, the reader's choice kept:
  // the live rows grouped: tests/web-transcript.test.tsx "live rows: … tool calls in a row grouped"; the group is a React
  // view (Stage 8.6e): its members keyed in its body, open in the newest turn, the reader's choice by key (folds.ts), its
  // failed and interrupted counts: tests/web-items.test.tsx "a group: its line with the failed count, …"; its rules:
  // tests/web-ui-css.test.tsx "ui-groups"
});

describe("a group adopts the log's cards (the same nodes)", () => {
  // app.js makeItem / fillItem / makeGroup / fillGroup, reduced to what moves nodes: a group is a node whose last child
  // is its body; the body adopts its members from the log, then is reconciled with their keys
  let made = 0;
  const fillGroup = (n: FakeEl, item: any, parent = n.parentNode) => {
    UI.adoptNodes(parent, item.memberKeys, n.lastChild);
    UI.reconcile(n.lastChild, item.memberKeys, item.members, item.members.map((it: any) => JSON.stringify(it)), make, fill);
  };
  const make = (item: any, key: string, parent: FakeEl): FakeEl => {
    made++;
    const n = new FakeEl(item.type);
    if (item.type === "group") { n.dataset.key = key; n.appendChild(new FakeEl("body")); fillGroup(n, item, parent); }
    return n;
  };
  const fill = (n: FakeEl, item: any) => { if (item.type === "group") fillGroup(n, item); };
  const render = (col: FakeEl, items: any[]) => {
    const keys = UI.itemKeys(items).map((k: string, i: number) => (items[i].type === "working" ? "working" : k)); // (as render splices it in)
    const shown = UI.groupItems(items, keys);
    return UI.reconcile(col, shown.keys, shown.items, shown.items.map((it: any) => JSON.stringify(it)), make, fill);
  };
  const user = { type: "user", text: "go" };
  const think = (text: string) => ({ type: "thinking", text });

  test("the first card and the thinking before it, opened by hand, keep their nodes when a second call arrives", () => {
    const col = new FakeEl("col");
    made = 0;
    render(col, [user, think("plan"), tool("a", "bash", {}, "done"), { type: "working" }]);
    const [, th, card] = col.children;
    card.dataset.user = "1"; th.dataset.user = "1";
    const st = render(col, [user, think("plan"), tool("a", "bash", {}, "done"), tool("b", "read", {}, "running"), { type: "working" }]);
    expect(col.children.map((c) => c.dataset.key)).toEqual(["s/0:user", "g:t:a", "working"]);
    const body = col.children[1].lastChild;
    expect(body.children[0]).toBe(th);
    expect(body.children[1]).toBe(card);
    expect([card.dataset.user, th.dataset.user, body.children.length]).toEqual(["1", "1", 3]);
    expect(st.removed).toBe(0); // (moved, not removed)
    expect(made).toBe(4 + 2); // user, thinking, card, working; then the group and the new card only
  });

  test("thinking between steps stays the same node as the run grows; it leaves the group once, when the answer starts", () => {
    const col = new FakeEl("col");
    const base = [user, tool("a", "bash"), tool("b", "read")];
    render(col, [...base, think("next"), { type: "working" }]);
    const group = col.children[1], th = group.lastChild.children[2];
    expect([th.nodeName, th.dataset.key]).toEqual(["thinking", "t:b/0:thinking"]);
    th.dataset.user = "1";
    render(col, [...base, think("next"), tool("c", "edit", {}, "running"), { type: "working" }]);
    expect(col.children[1]).toBe(group);
    expect(group.lastChild.children[2]).toBe(th);
    expect(group.lastChild.children.map((c) => c.dataset.key)).toEqual(["t:a", "t:b", "t:b/0:thinking", "t:c"]);
  });

  test("adoptNodes: only the named keys move; same parent or none moves nothing", () => {
    const from = new FakeEl("from"), to = new FakeEl("to");
    for (const k of ["x", "y", "z"]) { const n = new FakeEl("div"); n.dataset.key = k; from.appendChild(n); }
    expect(UI.adoptNodes(from, ["y", "z", "w"], to)).toBe(2);
    expect([from.children.map((c) => c.dataset.key), to.children.map((c) => c.dataset.key)]).toEqual([["x"], ["y", "z"]]);
    expect([UI.adoptNodes(null, ["x"], to), UI.adoptNodes(from, ["x"], from)]).toEqual([0, 0]);
  });
});

describe("a long group draws its newest steps (Stage 3.8d: groupCut / groupHides)", () => {
  const user = { type: "user", text: "go" };
  /** A run of `n` calls (entry i, ids c0..), a thinking before every fifth one; then the working row. */
  const run = (n: number, last = "done") => {
    const out: any[] = [user];
    for (let i = 0; i < n; i++) {
      if (i % 5 === 4) out.push({ type: "thinking", text: `t${i}`, entryId: 100 + i });
      out.push({ ...tool(`c${i}`, "read", { path: `f${i}` }, i === n - 1 ? last : "done"), entryId: 100 + i });
    }
    return [...out, { type: "working" }];
  };
  const group = (items: any[]) => {
    const keys = UI.itemKeys(items).map((k: string, i: number) => (items[i].type === "working" ? "working" : k));
    return UI.groupItems(items, keys).items.find((it: any) => it.type === "group");
  };

  test("24 newest members drawn, the rest counted; whole: all; short groups untouched", () => {
    expect(UI.GROUP_STEPS).toBe(24);
    const g = group(run(30)); // 30 calls + 6 thinking = 36 members
    expect(g.members.length).toBe(36);
    const cut = UI.groupCut(g, false);
    expect([cut.hidden, cut.members.length, cut.keys.length]).toEqual([12, 24, 24]);
    expect(cut.members).toEqual(g.members.slice(12));
    expect(cut.keys).toEqual(g.memberKeys.slice(12));
    expect(cut.keys.at(-1)).toBe("t:c29");
    const whole = UI.groupCut(g, true);
    expect([whole.hidden, whole.members, whole.keys]).toEqual([0, g.members, g.memberKeys]);
    const short = group(run(20)); // 24 members exactly
    expect(short.members.length).toBe(24);
    expect(UI.groupCut(short, false).hidden).toBe(0);
    expect(UI.groupCut(group(run(21)), false)).toMatchObject({ hidden: 1 });
    expect(UI.groupCut(null, false)).toEqual({ members: [], keys: [], hidden: 0 });
  });

  test("keys stay the members' own: a growing run moves the cut, every drawn key is the one it had, nothing re-keys when it shows whole", () => {
    const a = group(run(30, "running")), b = group(run(31, "running"));
    const ca = UI.groupCut(a, false), cb = UI.groupCut(b, false);
    expect(cb.hidden).toBe(ca.hidden + 1); // 31 calls + 6 thinking = 37 members
    expect(cb.keys.slice(0, -1)).toEqual(ca.keys.slice(1)); // the oldest drawn one left, the new call c30 joined at the end
    expect(cb.keys.at(-1)).toBe("t:c30");
    expect(cb.keys).toEqual(b.memberKeys.slice(cb.hidden));
    for (const k of cb.keys) expect(UI.groupCut(b, true).keys).toContain(k);
    // the group's own key holds while it grows
    const keysOf = (items: any[]) => UI.groupItems(items, UI.itemKeys(items)).keys;
    expect(keysOf(run(30))[1]).toBe(keysOf(run(31))[1]);
  });

  test("groupHides: only a left-out member's entry; never when whole or short", () => {
    const g = group(run(30));
    const hiddenIds = g.members.slice(0, 12).map((m: any) => m.entryId), shownIds = g.members.slice(12).map((m: any) => m.entryId);
    for (const id of hiddenIds) expect(UI.groupHides(g, false, id)).toBe(true);
    for (const id of shownIds) if (!hiddenIds.includes(id)) expect(UI.groupHides(g, false, id)).toBe(false);
    expect(UI.groupHides(g, true, hiddenIds[0])).toBe(false);
    expect(UI.groupHides(group(run(5)), false, 100)).toBe(false);
    expect(UI.groupHides(g, false, 99999)).toBe(false);
  });

  test("the body reconciled with the cut: the drawn part follows the run, kept steps are the same nodes, whole adds the rest above", () => {
    const body = new FakeEl("body");
    const make = (it: any) => new FakeEl(it.type);
    const draw = (g: any, whole: boolean) => {
      const c = UI.groupCut(g, whole);
      return UI.reconcile(body, c.keys, c.members, c.members.map((it: any) => JSON.stringify(it)), make, () => {});
    };
    draw(group(run(30, "running")), false);
    expect(body.children.length).toBe(24);
    const last = body.children.find((c) => c.dataset.key === "t:c28");
    const st = draw(group(run(31, "running")), false);
    expect(body.children.length).toBe(24);
    expect(body.children.find((c) => c.dataset.key === "t:c28")).toBe(last);
    expect([st.created, st.removed]).toEqual([1, 1]);
    expect(body.children.at(-1)!.dataset.key).toBe("t:c30");
    const kept = body.children.slice();
    const w = draw(group(run(31, "running")), true);
    expect([w.created, w.removed, body.children.length]).toEqual([13, 0, 37]);
    expect(body.children.slice(13)).toEqual(kept); // the same nodes, after the ones shown now
  });

  // (the cut, the button's text, hidden once whole: tests/web-items.test.tsx "a group: … a long one draws its newest 24
  // with Show earlier"; Find's jump showing a folded group whole: tests/e2e.d/group-fold.ts "… the button and Find show it
  // whole"; hidden while [hidden] or folded: tests/web-ui-css.test.tsx "ui-groups")
});
