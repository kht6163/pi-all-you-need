// Tool-call groups in the log (Stage 2.5h): lib.js groupSummary (an MCP call by its server's tool name, Stage 3.7k) / groupItems / groupOpen, the toolGroup.* texts in every
// language, and source checks of app.js / app.css (the group's line, its body reconciled with the members' keys, #col
// and #hist both grouped). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, loadLib, withLocale } from "./helpers/source.ts";
import { FakeEl } from "./helpers/fakedom.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

const tool = (id: string, name: string, args: any = {}, status = "done") => ({ type: "tool", id, name, args, status, output: "" });

describe("groupSummary", () => {
  test("first-seen order, files once per path, commands per call, plurals (en)", () => {
    const calls = [
      tool("1", "read", { path: "a.ts" }), tool("2", "read", { path: "b.ts" }), tool("3", "read", { path: "a.ts" }),
      tool("4", "bash", { command: "ls" }), tool("5", "edit", { path: "a.ts" }), tool("6", "bash", { command: "ls" }),
      tool("7", "edit", { path: "c.ts" }), tool("8", "bash", { command: "bun test" }),
    ];
    const s = withLocale("en", () => UI.groupSummary(calls));
    expect(s).toEqual({ text: "Read 2 files, ran 3 commands, edited 2 files", tools: 8, failed: 0, interrupted: 0, running: 0 });
    expect(withLocale("en", () => UI.groupSummary([tool("1", "write", { path: "x" }), tool("2", "codemode", { code: "1" })])).text).toBe("Wrote 1 file, ran 1 script");
  });

  test("other tools by name (never capitalized), thinking ignored, a call without a path counted once", () => {
    const s = withLocale("en", () => UI.groupSummary([tool("1", "grep"), { type: "thinking", text: "hm" }, tool("2", "grep"), tool("3", "read")]));
    expect(s.text).toBe("Used grep 2 times, read 1 file");
    expect(withLocale("en", () => UI.groupSummary([tool("1", "myTool"), tool("2", "myTool")])).text).toBe("Used myTool 2 times");
    expect(withLocale("ko", () => UI.groupSummary([tool("1", "grep"), tool("2", "read", { path: "a" })])).text).toBe("grep 1회 사용, 파일 1개 읽음");
    expect(withLocale("en", () => UI.groupSummary([tool("1", "read"), tool("2", "read")])).text).toBe("Read 2 files");
  });

  test("an MCP call (item.mcp, Stage 3.7i) by the server's own tool name, as its card; grouped by its exposed name (Stage 3.7k)", () => {
    const mcp = (id: string, name: string, m: any, status = "done") => ({ ...tool(id, name, {}, status), mcp: m });
    const shot = "mcp__playwright__browser_take_screenshot";
    const pw = { server: "playwright", transport: "stdio", tool: "browser_take_screenshot" };
    expect(withLocale("en", () => UI.groupSummary([mcp("1", shot, pw), mcp("2", shot, pw)])).text).toBe("Used browser_take_screenshot 2 times");
    // a running member first (no item.mcp yet): still one part, named once the result says the tool
    expect(withLocale("en", () => UI.groupSummary([tool("1", shot, {}, "running"), mcp("2", shot, pw), tool("3", "read", { path: "a" })])).text).toBe("Used browser_take_screenshot 2 times, read 1 file");
    // two servers' tools of one name stay two parts (the key is the exposed name); a control character is shown, not run
    const other = { server: "other", transport: "http", tool: "browser_take_screenshot" };
    expect(withLocale("en", () => UI.groupSummary([mcp("1", shot, pw), mcp("2", "mcp__other__browser_take_screenshot", other)])).text).toBe("Used browser_take_screenshot, used browser_take_screenshot");
    expect(withLocale("en", () => UI.groupSummary([mcp("1", "mcp__x__a", { server: "x", tool: "a\u202Eb" })])).text).toBe("Used a\\u{202e}b");
    // no item.mcp, or one without a tool name: the exposed name as before
    expect(withLocale("en", () => UI.groupSummary([tool("1", shot), mcp("2", shot, { server: "playwright" })])).text).toBe(`Used ${shot} 2 times`);
  });

  test("failed (error), interrupted (a warning, not a failure) and running (pending, running) counts", () => {
    const s = UI.groupSummary([tool("1", "bash", {}, "error"), tool("2", "bash", {}, "interrupted"), tool("3", "bash", {}, "aborted"), tool("4", "read", {}, "running"), tool("5", "read", {}, "pending")]);
    expect([s.tools, s.failed, s.interrupted, s.running]).toEqual([5, 1, 1, 2]);
    expect(UI.groupSummary([])).toEqual({ text: "", tools: 0, failed: 0, interrupted: 0, running: 0 });
    expect(UI.groupSummary(undefined).tools).toBe(0);
  });

  test("every language: its own separator and plural forms", () => {
    const calls = [tool("1", "read", { path: "a" }), tool("2", "edit", { path: "a" }), tool("3", "edit", { path: "b" }), tool("4", "bash")];
    expect(withLocale("ko", () => UI.groupSummary(calls).text)).toBe("파일 1개 읽음, 파일 2개 수정, 명령 1개 실행");
    expect(withLocale("ja", () => UI.groupSummary(calls).text)).toBe("ファイル 1 件を読み取り、ファイル 2 件を編集、コマンド 1 件を実行");
    expect(withLocale("zh-CN", () => UI.groupSummary(calls).text)).toBe("读取 1 个文件，编辑 2 个文件，运行 1 条命令");
    expect(withLocale("en", () => UI.groupSummary(calls).text)).toBe("Read 1 file, edited 2 files, ran 1 command");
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
});

describe("tool-call group texts and wiring", () => {
  const dicts = (globalThis as any).PiaynLocales;
  const KEYS = ["toolGroup.read", "toolGroup.edit", "toolGroup.write", "toolGroup.bash", "toolGroup.codemode", "toolGroup.other", "toolGroup.sep", "toolGroup.failed", "toolGroup.interrupted"];
  test("every text in every language", () => {
    for (const l of I18N_LOCALES) for (const k of KEYS) expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
    expect(withLocale("en", () => I18N.t("toolGroup.failed", { count: 2 }))).toBe("2 failed");
    expect(withLocale("en", () => I18N.t("toolGroup.interrupted", { count: 2 }))).toBe("2 interrupted");
  });

  test("app.js: both lists grouped, the group's body reconciled with its members' keys, the reader's choice kept", () => {
    const app = appSource();
    expect(app).toContain("const shown = groupItems(items, keys);");
    expect(app).toContain("groupItems(items, v.keys, { recent: false })");
    expect(app).toContain("reconcile(n.lastChild, item.memberKeys, item.members,");
    expect(app).toContain("showGroup(n, groupOpen(item, groupChoice.get(groupChoiceKey(n))));");
    // the log's cards move into a group's body before it is reconciled (a new group: from the log passed to make)
    expect(app).toContain("function makeItem(item, key, parent) {");
    expect(app).toContain('\nApp.itemType("group", { make: makeGroup, fill: fillGroup });'); // (makeItem passes the parent on)
    expect(app).toContain("fillGroup(n, item, parent);");
    expect(app.indexOf("adoptNodes(parent, item.memberKeys, n.lastChild);")).toBeGreaterThan(0);
    expect(app.indexOf("adoptNodes(parent, item.memberKeys, n.lastChild);")).toBeLessThan(app.indexOf("reconcile(n.lastChild, item.memberKeys,"));
    expect(app).toContain('t("toolGroup.interrupted", { count: sm.interrupted })');
    const css = cssSource();
    for (const s of [".tool-group{", ".tool-group-head{", ".tool-group-body{", ".tool-group.open > .tool-group-head .chev{"]) expect(css).toContain(s);
  });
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
