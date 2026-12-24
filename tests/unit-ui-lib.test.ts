// related: whole-tree src/ bin/ public/ web/core/i18n.ts
// public/lib.js under a tiny fake DOM (keyed #log updates, markdown, relative time; syntax highlighting, folding,
// usage meter) and the i18n runtime and dictionaries (web/core/i18n.ts, public/i18n/<locale>.js).
// Run: bun test tests/unit-ui-lib.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { I18N_LOCALES, loadStatic, minifyScript, placeholder, STATIC_ASSETS } from "../src/static.ts";
import { cssFiles } from "../src/web-build.ts";
import { webLibFiles } from "./helpers/web-lib.ts";
import { callsOf, code } from "./helpers/code-ast.ts";

/** (Stage 11.7d, D585) The UI's served scripts by path (web/lib's modules, src/static.ts STATIC_ASSETS): the tree lints read them, a new file is covered. */
const servedScripts = (): string[] => [...webLibFiles().map((f) => relative(ROOT, f)), ...STATIC_ASSETS.map((n) => `public/${n}`)];
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { loadLib, publicSource, serverFeatureFiles, withLocale, sessionsSource } from "./helpers/source.ts";
import { FakeEl, FakeNode, fakeDoc, ser } from "./helpers/fakedom.ts";
import { HIGHLIGHT_PATHOLOGICAL } from "./helpers/highlight-cases.ts";
import { MD_LINEAR } from "./helpers/markdown-cases.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// the i18n runtime and its dictionaries first (as index.html loads them): lib.js looks texts up through PiaynI18n
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("Stage 2.0 UI (public/lib.js)", () => {
  test("itemKeys: tool ids anchor the keys; a live answer keeps its key when stored; window slides keep tool-anchored keys", () => {
    const live = [{ type: "user", text: "hi" }, { type: "tool", id: "a", name: "bash" }, { type: "thinking", text: "x", live: true }, { type: "assistant", text: "par", live: true }];
    const done = [{ type: "user", text: "hi" }, { type: "tool", id: "a", name: "bash" }, { type: "thinking", text: "x" }, { type: "assistant", text: "partial and more" }, { type: "user", text: "next", queued: true }];
    expect(UI.itemKeys(live)).toEqual(["s/0:user", "t:a", "t:a/0:thinking", "t:a/1:assistant"]);
    expect(UI.itemKeys(done)).toEqual(["s/0:user", "t:a", "t:a/0:thinking", "t:a/1:assistant", "q:0"]);
    expect(UI.itemKeys(done.slice(1)).slice(0, 3)).toEqual(["t:a", "t:a/0:thinking", "t:a/1:assistant"]); // first item dropped by the 400 window
    const dup = UI.itemKeys([{ type: "tool", id: "a" }, { type: "tool", id: "a" }]);
    expect(new Set(dup).size).toBe(2);
  });

  test("reconcile: only changed items are updated, unchanged nodes are the same objects, removals and order handled", () => {
    const parent = fakeDoc.createElement("section");
    let made = 0, updated = 0;
    const make = (it: any) => { made++; const n = fakeDoc.createElement("div"); n.textContent = it.text ?? ""; return n; };
    const update = (n: any, it: any) => { updated++; n.textContent = it.text ?? ""; };
    const run = (items: any[]) => UI.reconcile(parent, UI.itemKeys(items), items, items.map((i) => JSON.stringify(i)), make, update);
    const a = [{ type: "user", text: "q1" }, { type: "assistant", text: "a", live: true }];
    expect(run(a)).toMatchObject({ created: 2, updated: 0, removed: 0 });
    const first = parent.children[0];
    const second = parent.children[1];
    // streaming: only the live answer changes
    expect(run([a[0], { type: "assistant", text: "ab", live: true }])).toMatchObject({ created: 0, updated: 1, kept: 1, placed: 0 });
    expect(parent.children[0]).toBe(first);
    expect(parent.children[1]).toBe(second);
    expect(parent.textContent).toBe("q1ab");
    // identical state again: nothing touched
    expect(run([a[0], { type: "assistant", text: "ab", live: true }])).toMatchObject({ created: 0, updated: 0, kept: 2, placed: 0 });
    // tool appended, then the queued input disappears and becomes a real user item
    const b = [a[0], { type: "assistant", text: "ab" }, { type: "tool", id: "t1", name: "bash", status: "running" }, { type: "user", text: "more", queued: true }];
    expect(run(b)).toMatchObject({ created: 2, updated: 1 });
    const c = [a[0], { type: "assistant", text: "ab" }, { type: "tool", id: "t1", name: "bash", status: "done" }, { type: "user", text: "more" }];
    expect(run(c)).toMatchObject({ created: 1, updated: 1, removed: 1 });
    expect(parent.textContent).toBe("q1abmore");
    expect(parent.children.map((n: any) => n.dataset.key)).toEqual(["s/0:user", "s/1:assistant", "t:t1", "t:t1/0:user"]);
    expect(made).toBe(5);
    expect(updated).toBe(3);
    // switching to an unrelated list replaces everything; stray non-keyed children are dropped
    parent.appendChild(fakeDoc.createElement("p"));
    expect(run([{ type: "note", text: "n" }])).toMatchObject({ created: 1, removed: 4 });
    expect(parent.children.length).toBe(1);
  });
  test("tool cards: line diff, edit/write hunks with +/- counts, summary rows, collapsed when completed / expanded on failure", () => {
    expect(UI.lineDiff("a\nb\nc", "a\nB\nc")).toEqual([{ t: "ctx", s: "a" }, { t: "del", s: "b" }, { t: "add", s: "B" }, { t: "ctx", s: "c" }]);
    expect(UI.lineDiff("x", "x")).toEqual([{ t: "ctx", s: "x" }]);
    expect(UI.lineDiff("", "new")).toEqual([{ t: "del", s: "" }, { t: "add", s: "new" }]);
    const edit = { type: "tool", id: "e", name: "edit", status: "done", args: { path: "src/a.ts", edits: [{ oldText: "a\nb", newText: "a\nc\nd" }, { oldText: "z", newText: "y" }] } };
    const hunks = UI.toolHunks("edit", edit.args);
    expect(hunks.map((h: any) => [h.header, h.add, h.del])).toEqual([["변경 1/2", 2, 1], ["변경 2/2", 1, 1]]);
    expect(UI.toolHunks("edit", { path: "p", oldText: "q", newText: "r" })).toHaveLength(1); // single-replacement form
    expect(UI.toolSummary(edit)).toMatchObject({ icon: "pencil", verb: "edit", target: "src/a.ts", count: { add: 3, del: 2 }, badge: "", statusIcon: "check" });
    const big = UI.toolHunks("write", { path: "f", content: Array.from({ length: 450 }, (_, i) => `l${i}`).join("\n") + "\n" });
    expect([big[0].lines.length, big[0].more, big[0].add, big[0].lines.every((l: any) => l.t === "add")]).toEqual([400, 50, 450, true]);
    expect(UI.toolSummary({ name: "bash", status: "error", args: { command: "bun test\n  && echo ok" } })).toMatchObject({ target: "$ bun test ⏎ && echo ok", badge: "실패", tone: "danger", statusIcon: "alert", count: null });
    expect(UI.toolSummary({ name: "read", status: "running", args: { path: "x", offset: 60, limit: 16 } })).toMatchObject({ chip: "L60–75", statusIcon: "loader" });
    expect(UI.toolSummary({ name: "grep", status: "interrupted", args: { q: 1 } })).toMatchObject({ icon: "wrench", verb: "grep", target: '{"q":1}', badge: "중단됨" });
    // (Stage 10.9x, D553) folded in every state: what it did is its preview (toolPeek), not an open card that folds again
    expect(["pending", "running", "done", "error", "interrupted", "aborted"].map((s) => UI.toolOpen(s))).toEqual([false, false, false, false, false, false]);
    expect([UI.PEEK_LINES, UI.toolPeek({ name: "bash", status: "running", output: "" }), UI.toolPeek({ name: "bash", status: "done", output: "\n\n" }), UI.toolPeek(null)]).toEqual([3, null, null, null]);
    expect(UI.toolPeek({ name: "bash", status: "done", output: `a\r\n${"x".repeat(500)}\r\nz\r\n`, truncated: true })).toEqual({ lines: ["a", "x".repeat(240), "z"], more: true });
    expect(UI.toolPeek({ name: "grep", status: "done", output: "m1\nm2", images: 1 })).toEqual({ lines: ["m1", "m2"], more: true });
    expect([UI.toolPeek({ name: "write", status: "done", output: "ok" }), UI.toolPeek({ name: "read", status: "interrupted", output: "stopped" })]).toEqual([null, { lines: ["stopped"], more: false }]);
    expect(UI.toolPeek({ name: "codemode", status: "done", calls: [{ id: 1 }], callsDropped: 300 })).toEqual({ calls: [{ id: 1 }], rest: 299, more: true });
  });
  test("markdown: DOM nodes only (no HTML parsing), blocks, inline formatting, safe links, masked text literal", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md("Hello **bold** and *it* and _em_ and ~~old~~ and `a<b>`")).toBe('<p>Hello <strong>bold</strong> and <em>it</em> and <em>em</em> and <del>old</del> and <code>a&lt;b></code></p>');
    // model text that looks like HTML stays text (escaped in this serializer = it is a text node, not an element)
    expect(md('<img src=x onerror="alert(1)"> <script>alert(1)</script>')).toBe('<p>&lt;img src=x onerror="alert(1)"> &lt;script>alert(1)&lt;/script></p>');
    expect(md("# Title\n## Sub *x*\n###### six")).toBe("<h1>Title</h1><h2>Sub <em>x</em></h2><h6>six</h6>");
    expect(md("#hashtag is not a heading")).toBe("<p>#hashtag is not a heading</p>");
    expect(md("line one\nline two\n\nnext para")).toBe("<p>line one<br></br>line two</p><p>next para</p>");
    expect(md("- a\n- **b**\n  - nested\n- c")).toBe("<ul><li>a</li><li><strong>b</strong><ul><li>nested</li></ul></li><li>c</li></ul>");
    expect(md("3. three\n4. four")).toBe('<ol start="3"><li>three</li><li>four</li></ol>');
    expect(md("> quoted **x**\n> more\n\nafter")).toBe("<blockquote><p>quoted <strong>x</strong><br></br>more</p></blockquote><p>after</p>");
    expect(md("---")).toBe("<hr></hr>");
    // fenced code: language, copy button, content verbatim (markdown inside is not interpreted)
    const code = md("```ts\nconst a = **1** < 2;\n<b>x</b>\n```\nafter");
    expect(code).toContain('<span class="cb-lang">ts</span>');
    expect(code).toContain('class="cb-copy"');
    // highlighted (ts -> js) but the code text is the source exactly, and no markdown inside it is interpreted
    const cb = UI.renderMarkdown(fakeDoc, "```ts\nconst a = **1** < 2;\n<b>x</b>\n```\nafter")[0];
    expect(cb.childNodes[1].childNodes[0].textContent).toBe("const a = **1** < 2;\n<b>x</b>");
    expect(code).toContain('<code><span class="hl-kw">const</span>');
    expect(code).not.toContain("<strong>");
    expect(code.endsWith("<p>after</p>")).toBe(true);
    // unclosed fence while streaming runs to the end; its source key changes once it is closed (block gets replaced)
    const open = UI.renderMarkdown(fakeDoc, "```\nabc");
    const closed = UI.renderMarkdown(fakeDoc, "```\nabc\n```");
    expect([open.length, open[0].textContent.endsWith("abc"), open[0].__src === closed[0].__src]).toEqual([1, true, false]);
    // links: http/https only, target=_blank, rel=noopener noreferrer; other schemes stay literal text (a local path is a
    // path chip that opens the viewer since Stage 3.8o: tests/images.test.ts)
    expect(md("[docs](https://example.com/a?b=1)")).toBe('<p><a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">docs</a></p>');
    expect(md("[x](javascript:alert(1)) [y](data:text/html,hi)")).toBe("<p>[x](javascript:alert(1)) [y](data:text/html,hi)</p>");
    expect(md("see https://example.com/path_(x)). and <http://a.example/>")).toBe('<p>see <a href="https://example.com/path_(x)" target="_blank" rel="noopener noreferrer">https://example.com/path_(x)</a>). and <a href="http://a.example/" target="_blank" rel="noopener noreferrer">http://a.example/</a></p>');
    expect(UI.safeHref("https://ok.example/x")).toBe("https://ok.example/x");
    expect([UI.safeHref("javascript:alert(1)"), UI.safeHref("https://a b"), UI.safeHref("ftp://x")]).toEqual([undefined, undefined, undefined]);
    // display-masked secrets and identifiers survive as-is
    expect(md("key: [REDACTED] and [REDACTED](not-a-url) and snake_case_name and 2 * 3 * 4")).toBe("<p>key: [REDACTED] and [REDACTED](not-a-url) and snake_case_name and 2 * 3 * 4</p>");
    expect(md("\\*not em\\* and `[REDACTED]`")).toBe("<p>*not em* and <code>[REDACTED]</code></p>");
    // pathological input stays fast (bounded closer search)
    const t0 = performance.now();
    UI.renderMarkdown(fakeDoc, "*a _b ~~c `d [e ".repeat(20000));
    expect(performance.now() - t0).toBeLessThan(3000);
  });
  // (Stage 11.7g, D585: index.html's same-origin assets and viewport-fit=cover, read as parsed: tests/web-core.test.tsx
  // "(Stage 11.7g) the page's frame as parsed ...")
  test("public/*.js never parse HTML strings", () => {
    // every script asset as served (src/static.ts STATIC_ASSETS, fragments included: servedScripts above)
    // (Stage 11.7d, D585: a tree lint over the served scripts' paths, the bad ones listed)
    expect(servedScripts().filter((f) => /innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(readFileSync(join(ROOT, f), "utf8")))).toEqual([]);
  });
  test("session list: title fallback, relative time (오늘/어제/date) and day groups in local time, search filter", () => {
    expect([UI.sessionTitle("  fix   the\nbug "), UI.sessionTitle("(untitled)"), UI.sessionTitle(""), UI.sessionTitle(undefined)]).toEqual(["fix the bug", "새 세션", "새 세션", "새 세션"]);
    const now = new Date(2026, 9, 18, 9, 30).getTime(); // local time, so the test holds in any TZ
    const at = (...a: number[]) => new Date(...(a as [number, number, number, number, number])).getTime();
    expect([
      UI.relTime(now - 20_000, now), UI.relTime(now - 5 * 60_000, now), UI.relTime(at(2026, 9, 18, 0, 10), now),
      UI.relTime(at(2026, 9, 17, 23, 20), now), UI.relTime(at(2026, 9, 17, 0, 5), now), UI.relTime(at(2026, 9, 17, 12, 0), now),
      UI.relTime(at(2026, 9, 3, 8, 0), now), UI.relTime(at(2025, 11, 31, 8, 0), now), UI.relTime(0, now),
    ]).toEqual(["방금", "5분 전", "9시간 전", "어제 오후 11:20", "어제 오전 12:05", "어제 오후 12:00", "10월 3일", "2025. 12. 31.", ""]);
    // just after midnight: 23:59 yesterday is "어제", not "N분 전"
    const early = at(2026, 9, 18, 0, 1);
    expect([UI.relTime(at(2026, 9, 17, 23, 59), early), UI.dayGroup(at(2026, 9, 17, 23, 59), early)]).toEqual(["어제 오후 11:59", "어제"]);
    expect([UI.dayGroup(now - 1000, now), UI.dayGroup(at(2026, 9, 17, 1, 0), now), UI.dayGroup(at(2026, 9, 13, 1, 0), now), UI.dayGroup(at(2026, 9, 1, 1, 0), now), UI.dayGroup(0, now)]).toEqual(["오늘", "어제", "지난 7일", "이전", "이전"]);
    const list = [{ id: "1", title: "SSE 재연결 버그" }, { id: "2", title: "README auth" }, { id: "3", title: "" }];
    expect(UI.filterSessions(list, "").map((s: any) => s.id)).toEqual(["1", "2", "3"]);
    expect(UI.filterSessions(list, "readme").map((s: any) => s.id)).toEqual(["2"]);
    expect(UI.filterSessions(list, "sse 버그").map((s: any) => s.id)).toEqual(["1"]);
    expect(UI.filterSessions(list, "새 세션").map((s: any) => s.id)).toEqual(["3"]);
    expect(UI.filterSessions(list, "nothing").length).toBe(0);
  });
  test("2.0b M1: a #id outside the 200-session list is checked via its state: only 404 drops it, errors keep it", async () => {
    const list = [{ id: "5", title: "a" }];
    const calls: string[] = [];
    const fake = (status: number, body: any = {}) => async (u: string) => { calls.push(u); return { status, ok: status >= 200 && status < 300, json: async () => body } as any; };
    expect(await UI.checkSession("5", list, fake(500))).toEqual({ status: "ok" }); // in the list: no request
    expect(calls).toEqual([]);
    const st = { items: [{ type: "user", text: "  오래된   세션 질문 " }, { type: "assistant", text: "x" }] };
    expect(await UI.checkSession("3", list, fake(200, st))).toEqual({ status: "ok", state: st });
    expect(calls).toEqual(["/api/sessions/3/state"]);
    expect(await UI.checkSession("999", list, fake(404))).toEqual({ status: "missing" });
    expect(await UI.checkSession("3", list, fake(401))).toEqual({ status: "login" });
    expect(await UI.checkSession("3", list, fake(503))).toEqual({ status: "error", error: "HTTP 503" });
    expect(await UI.checkSession("3", list, async () => { throw new Error("Failed to fetch"); })).toEqual({ status: "error", error: "Failed to fetch" });
    // (Stage 13.2s) a lost stream's question: missing only by the server's own words, never a proxy's 404
    const html = async () => ({ status: 404, ok: false, json: async () => { throw new SyntaxError("<html>"); } });
    const asked = await Promise.all([fake(404, { error: "no such session" }), fake(404, { error: "not found" }), html, fake(502), fake(401), fake(200, st)].map((f) => UI.probeSession("3", f)));
    expect(asked).toEqual(["missing", "error", "error", "error", "login", "ok"]);
    expect([UI.titleFromState(st), UI.titleFromState({ items: [] }), UI.titleFromState(null)]).toEqual(["오래된 세션 질문", "새 세션", "새 세션"]);
  });
  test("2.0b R1: ')' x 80K after a URL and '[' x 400K render correctly (their time: tests/timing.serial.test.ts)", () => {
    const case_ = (name: string) => UI.renderMarkdown(fakeDoc, MD_LINEAR[name]!());
    const b1 = case_("parens after a URL");
    const a = (b1[0] as FakeEl).childNodes[1] as FakeEl; // "see " then the link (no closing parens in it), then the rest as text
    expect([a.nodeName, a.attrs.href, (b1[0] as FakeNode).textContent.length]).toEqual(["A", "https://example.com/a", 25 + 80000]);
    const b2 = case_("[ x 400K");
    expect([b2.length, (b2[0] as FakeNode).textContent === "[".repeat(400000)]).toEqual([1, true]);
    const b3 = case_("[ x 200K then a link"); // only the innermost "[x](…)" is a link
    const p3 = b3[0] as FakeEl, last = p3.childNodes[p3.childNodes.length - 1] as FakeEl;
    expect([p3.textContent === "[".repeat(199999) + "x", last.nodeName, last.attrs.href]).toEqual([true, "A", "https://e.example/"]);
    // balanced / unbalanced parentheses in bare URLs and normal links behave as before
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md("https://en.wikipedia.org/wiki/Foo_(bar)), [a](https://x.example/(y)")).toBe('<p><a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">https://en.wikipedia.org/wiki/Foo_(bar)</a>), <a href="https://x.example/(y" target="_blank" rel="noopener noreferrer">a</a></p>');
    expect(md("[one](https://a.example/) and [two](https://b.example/x) [no]")).toBe('<p><a href="https://a.example/" target="_blank" rel="noopener noreferrer">one</a> and <a href="https://b.example/x" target="_blank" rel="noopener noreferrer">two</a> [no]</p>');
  });
  test("2.0c: header title follows the session title: list entry, else first message in state, else an earlier title", () => {
    const st = { items: [{ type: "user", text: "titlecheck   first message" }, { type: "assistant", text: "stub reply" }] };
    expect(UI.headerTitle(undefined, { items: [] }, undefined)).toBe("새 세션"); // brand-new session
    expect(UI.headerTitle(undefined, st, undefined)).toBe("titlecheck first message"); // first send, list not refreshed yet
    expect(UI.headerTitle({ id: "7", title: "" }, st, undefined)).toBe("titlecheck first message"); // listed before the first message
    expect(UI.headerTitle({ id: "7", title: "titlecheck first message" }, null, undefined)).toBe("titlecheck first message"); // list refresh
    expect(UI.headerTitle({ id: "7", title: "renamed  title" }, st, "old")).toBe("renamed title"); // the server's title wins
    expect(UI.headerTitle(undefined, null, "오래된 세션 질문")).toBe("오래된 세션 질문"); // outside the 200 list
    expect(UI.headerTitle(undefined, { items: [{ type: "user", text: "queued", queued: true }] }, undefined)).toBe("새 세션");
    // the page's wiring: the header is synced from renderSessions() and render(state) (its "state" hook), not only from
    // openSession() (Stage 8.9b, D439: run in tests/web-page-sessions.test.ts "renderSessions: … then the header" and
    // tests/hooks.test.ts "state: …" — syncHeader on the hub's state hook)
  });
  test("2.0c: GFM tables: alignment, optional outer pipes, escaped \\|, inline markdown, cell count normalization", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md("| 이름 | 수량 | 가격 | 메모 |\n|---|:---:|---:|:---|\n| **사과** | 3 | `1,000` | [링크](https://a.example/) |\n| 배 | 10 | 2,500 | a \\| b |")).toBe(
      '<div class="table-wrap"><table><thead><tr><th>이름</th><th class="ta-center">수량</th><th class="ta-right">가격</th><th class="ta-left">메모</th></tr></thead>' +
      '<tbody><tr><td><strong>사과</strong></td><td class="ta-center">3</td><td class="ta-right"><code>1,000</code></td><td class="ta-left"><a href="https://a.example/" target="_blank" rel="noopener noreferrer">링크</a></td></tr>' +
      '<tr><td>배</td><td class="ta-center">10</td><td class="ta-right">2,500</td><td class="ta-left">a | b</td></tr></tbody></table></div>');
    // no outer pipes, short / long rows padded / truncated to the header, escaped pipe inside code
    expect(md("a | b\n--- | ---\n1\n1 | 2 | 3\n`x \\| y` | z")).toBe(
      '<div class="table-wrap"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr><tr><td><code>x | y</code></td><td>z</td></tr></tbody></table></div>');
    // header only; a table interrupts a paragraph and ends at a blank line / another block
    expect(md("intro line\n| h |\n| - |\n\nafter")).toBe('<p>intro line</p><div class="table-wrap"><table><thead><tr><th>h</th></tr></thead></table></div><p>after</p>');
    expect(md("| a | b |\n|---|---|\n| 1 | 2 |\n# Next")).toBe('<div class="table-wrap"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div><h1>Next</h1>');
    // not tables: cell count mismatch, bad delimiter, no pipe in the header, pipes inside a code fence
    expect(md("| a | b |\n|---|\n| 1 | 2 |")).toBe("<p>| a | b |<br></br>|---|<br></br>| 1 | 2 |</p>");
    expect(md("| a | b |\n|-x-|---|")).toBe("<p>| a | b |<br></br>|-x-|---|</p>");
    expect(md("a\n---")).not.toContain("table");
    expect(md("```\n| a | b |\n|---|---|\n```")).not.toContain("<table>");
    // literal markup in cells stays text (DOM nodes only)
    expect(md("| x |\n|---|\n| <img src=x onerror=alert(1)> |")).toContain("<td>&lt;img src=x onerror=alert(1)></td>");
  });
  test("2.0c: a partially streamed table renders sanely at every prefix and ends as the full table", () => {
    const full = "표입니다:\n\n| 항목 | 값 |\n|:--|--:|\n| **a** | 1 |\n| b | `2` |\n\n끝.";
    for (let n = 0; n <= full.length; n++) {
      const out = UI.renderMarkdown(fakeDoc, full.slice(0, n));
      for (const b of out) expect(typeof (b as FakeNode).textContent).toBe("string");
    }
    const at = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(at("| 항목 | 값 |\n|:-")).toBe("<p>| 항목 | 값 |<br></br>|:-</p>"); // delimiter still incomplete: a paragraph, no crash
    expect(at("| 항목 | 값 |\n|:--|--:|\n| **a")).toBe('<div class="table-wrap"><table><thead><tr><th class="ta-left">항목</th><th class="ta-right">값</th></tr></thead><tbody><tr><td class="ta-left">**a</td><td class="ta-right"></td></tr></tbody></table></div>');
    expect(at(full)).toContain('<tr><td class="ta-left">b</td><td class="ta-right"><code>2</code></td></tr></tbody></table></div><p>끝.</p>');
  });
  test("2.0c: tables: 100K rows, a 1 MB row of pipes, many |/- lines without a delimiter render correctly (their time: tests/timing.serial.test.ts)", () => {
    const md = (name: string) => UI.renderMarkdown(fakeDoc, MD_LINEAR[name]!());
    const b1 = md("a table of 100K rows");
    const tb = ((b1[0] as FakeEl).childNodes[0] as FakeEl).childNodes[1] as FakeEl;
    expect([b1.length, tb.nodeName, tb.childNodes.length, tb.childNodes[99999].textContent]).toEqual([1, "TBODY", 100000, "99999x"]);
    for (const name of ["1 MiB of pipes", "1 MiB of pipes, a delimiter row", "a header, a delimiter, 1 MiB of pipes", "1 MiB of pipes, 1 MiB of |-"]) {
      expect([name, md(name).map((n: FakeNode) => n.textContent).join("").length > 0]).toEqual([name, true]);
    }
    const b3 = md("50K |/- lines without a delimiter");
    expect([b3.length, (b3[0] as FakeEl).nodeName]).toEqual([1, "P"]);
    expect(md("50K -|/||| lines").map((n: FakeNode) => n.textContent).join("").length).toBeGreaterThan(0);
  });
  test("2.0c: a fast double hash change never opens the earlier session (out-of-order list/state responses)", async () => {
    let hash = "";
    const deferred = () => { let resolve!: (v?: any) => void; const p = new Promise((r) => (resolve = r)); return { p, resolve }; };
    // #10 then quickly #20: #10's list refresh resolves last
    const list10 = deferred(), list20 = deferred();
    hash = "10"; const r10 = UI.resolveHash("10", () => list10.p, async () => "ok", () => hash);
    hash = "20"; const r20 = UI.resolveHash("20", () => list20.p, async () => "ok", () => hash);
    list20.resolve(); expect(await r20).toBe("ok");
    list10.resolve(); expect(await r10).toBe("stale");
    // the id check (GET /state for an id outside the list) of the earlier change resolves last
    const st1 = deferred(), st2 = deferred();
    hash = "1"; const a = UI.resolveHash("1", async () => {}, () => st1.p, () => hash);
    await Promise.resolve(); await Promise.resolve();
    hash = "2"; const b = UI.resolveHash("2", async () => {}, () => st2.p, () => hash);
    st2.resolve("ok"); st1.resolve("ok");
    expect([await a, await b]).toEqual(["stale", "ok"]);
    // nothing changed meanwhile: the check's own result
    hash = "5";
    for (const r of ["ok", "missing", "login"]) expect(await UI.resolveHash("5", async () => {}, async () => r, () => hash)).toBe(r);
    // the page's hashchange handler goes through resolveHash and only acts on its result (Stage 8.9b, D439: run in
    // tests/web-page-sessions.test.ts "the #hash route: …" — ok opens, login keeps the #id, a gone one syncs the hash)
  });
  test("2.0c: a 401 from /state keeps the #hash and shows the login (both call sites)", async () => {
    const fake = (status: number) => async () => ({ status, ok: false, json: async () => ({}) }) as any;
    expect(await UI.checkSession("3", [], fake(401))).toEqual({ status: "login" });
    // (Stage 8.9b, D439: run in tests/web-page-sessions.test.ts) sessionUsable shows the login form on a 401 ("sessionUsable:
    // a 401 …"); a list refresh while signed out keeps the #id, a dropped #id goes through syncHash, the hashchange keeps a
    // signed-out #id as the open one ("the #hash route: signed out keeps the #id …", "refreshSessions: a #id that is gone …")
    // (showApp's open through keepAsked, the #id only while the app shows: tests/web-frame.test.tsx "a right token: …")
  });
  // 3.7n: a list refresh keeps an open session's kept title and a session menu that is no sidebar row's (the browser
  // proof: tests/e2e.d/subagents.ts, the 3.5w step's refreshSessions() in a child with its parent line's menu open).
  // (Stage 8.9b, D439: run in tests/web-page-sessions.test.ts) a kept title wins over the state's ("sessionUsable: … a
  // kept one wins"); the list drawn with the row menu taken off and put on its new row, nothing else closed
  // ("renderSessions: a row menu …"). (Stage 8.5g) closeRowMenu / keepRowMenu: web/core/menus.ts closeRow / keepRow (a
  // detached ⋯ closes it, no new row closes it): tests/web-menus.test.tsx
  test("2.0c: bare URLs link at most 2048 characters after the scheme; long input stays correct (its time: tests/timing.serial.test.ts)", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t);
    const long = "https://e.example/" + "a".repeat(200000);
    expect(MD_LINEAR["a 200K-character bare URL"]!()).toBe("x " + long + " y");
    const b = md("x " + long + " y");
    const p = b[0] as FakeEl, link = p.childNodes[1] as FakeEl;
    expect([link.nodeName, link.attrs.href.length, link.attrs.href === long.slice(0, 8 + 2048), p.textContent === "x " + long + " y"]).toEqual(["A", 8 + 2048, true, true]); // "https://" + at most 2048
    const many = MD_LINEAR["300 long bare URLs, 100K schemes"]!();
    const b2 = md(many);
    expect((b2[0] as FakeNode).textContent).toBe(many.trimEnd());
    // normal URLs unchanged; a quote ends a bare URL
    const ser1 = (t: string) => md(t).map(ser).join("");
    expect(ser1("see https://a.example/x?y=1.")).toBe('<p>see <a href="https://a.example/x?y=1" target="_blank" rel="noopener noreferrer">https://a.example/x?y=1</a>.</p>');
    expect(ser1('src="https://a.example/i.png"')).toBe('<p>src="<a href="https://a.example/i.png" target="_blank" rel="noopener noreferrer">https://a.example/i.png</a>"</p>');
  });
});


// ---------------------------------------------------------------------------------------------------------------------
// Feature 5: syntax highlighting, folded long code blocks, the token / cost / context meter.
describe("Feature 5: highlighting, folding, usage meter", () => {
  const hl = (lang: string, code: string) => UI.highlight(lang, code) as [string, string][] | null;
  const has = (segs: [string, string][] | null, cls: string, text: string) => !!segs && segs.some(([c, t]) => c === cls && t === text);
  const joined = (segs: [string, string][] | null) => (segs ?? []).map((x) => x[1]).join("");

  test("highlight: per-language samples, exact round-trip, aliases, extensions, caps", () => {
    const ts = hl("ts", 'const a: Foo = await bar("x\\"y", `t\n${z}`) // c\n/* b */ 0x1F + 1.5e3');
    for (const [c, t] of [["kw", "const"], ["type", "Foo"], ["kw", "await"], ["fn", "bar"], ["str", '"x\\"y"'], ["str", "`t\n${z}`"], ["com", "// c"], ["com", "/* b */"], ["num", "0x1F"], ["num", "1.5e3"]]) expect([c, t, has(ts, c, t)]).toEqual([c, t, true]);
    const py = hl("python", 'def f(x):\n    """doc\n    """\n    return None  # hi\n@dec\nclass A: pass');
    expect([has(py, "str", '"""doc\n    """'), has(py, "lit", "None"), has(py, "com", "# hi"), has(py, "meta", "@dec"), has(py, "kw", "def")]).toEqual([true, true, true, true, true]);
    const sh = hl("bash", 'echo "$HOME/${X}" \'lit $x\' # c\nif [ -f a ]; then x=1; fi a#b');
    expect([has(sh, "str", '"$HOME/${X}"'), has(sh, "str", "'lit $x'"), has(sh, "com", "# c"), has(sh, "kw", "then"), joined(sh).includes("a#b"), sh!.some(([c, t]) => c === "com" && t.includes("a#b"))]).toEqual([true, true, true, true, true, false]);
    const rs = hl("rs", "fn f<'a>(x: &'a str) -> Option<i32> { let c = 'x'; println!(\"{}\", '\\n'); }");
    expect([has(rs, "meta", "'a"), has(rs, "str", "'x'"), has(rs, "str", "'\\n'"), has(rs, "fn", "println"), has(rs, "type", "Option")]).toEqual([true, true, true, true, true]);
    const js = hl("json", '{"a": 1, "b" : [true, null, "s"]}');
    expect([has(js, "prop", '"a"'), has(js, "prop", '"b"'), has(js, "str", '"s"'), has(js, "lit", "true")]).toEqual([true, true, true, true]);
    const ym = hl("yml", 'key: value\n- name: "x" # c\n  port: 80\nurl: http://a:b\nflag: true\nprice: $5');
    expect([has(ym, "prop", "key"), has(ym, "prop", "name"), has(ym, "prop", "port"), has(ym, "prop", "url"), has(ym, "lit", "true"), has(ym, "com", "# c")]).toEqual([true, true, true, true, true, true]);
    expect(ym!.filter(([c]) => c === "prop").map(([, t]) => t)).toEqual(["key", "name", "port", "url", "flag", "price"]); // "http://a:b" is no key
    const df = hl("patch", "diff --git a b\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n ctx");
    expect([has(df, "meta", "--- a"), has(df, "meta", "@@ -1 +1 @@"), has(df, "del", "-old"), has(df, "ins", "+new")]).toEqual([true, true, true, true]);
    const sq = hl("sql", "SELECT a, 'x''y' FROM t where b = 1 -- c");
    expect([has(sq, "kw", "SELECT"), has(sq, "kw", "where"), has(sq, "str", "'x''y'"), has(sq, "com", "-- c")]).toEqual([true, true, true, true]);
    const ht = hl("html", '<!-- c --><div class="x" id=a>t &amp; <br/></div>');
    expect([has(ht, "com", "<!-- c -->"), has(ht, "tag", "<div"), has(ht, "attr", "class"), has(ht, "str", '"x"')]).toEqual([true, true, true, true]);
    const css = hl("scss", "@media (x) { .a:hover { color: #fff; } }");
    expect([has(css, "kw", "@media"), has(css, "num", "#fff"), has(css, "prop", "color")]).toEqual([true, true, true]);
    // every language round-trips exactly (the text nodes are the source)
    const src = 'a = "b" # c\n/* d */ `e` \'f\' 1.5 $x ${y} <p q="r"> -- s\n+ t\n- u: v';
    const src2 = "#x\n[a]\nk = 1\nt: d\n\t$(V) $@ --[[ c ]] [[s]] " + "'".repeat(3) + "x" + "'".repeat(3) + ' """y""" @z #include';
    for (const l of ["js", "json", "py", "sh", "go", "rust", "css", "sql", "yaml", "html", "diff", "java", "kotlin", "c", "cpp", "csharp", "php", "ruby", "toml", "swift", "lua", "dockerfile", "makefile"]) {
      expect([l, joined(hl(l, src))]).toEqual([l, src]);
      expect([l, joined(hl(l, src2))]).toEqual([l, src2]);
    }
    expect(["TS", "tsx", "golang", "zsh", "yml", "svg", "patch", "jsonc"].map(UI.hlLang)).toEqual(["js", "js", "go", "sh", "yaml", "html", "diff", "json"]);
    expect(["__proto__", "constructor", "toString", "weird", ""].map(UI.hlLang)).toEqual(["", "", "", "", ""]);
    expect([UI.langFromPath("src/a.TS"), UI.langFromPath("Makefile"), UI.langFromPath("x.__proto__"), UI.langFromPath("a.yml")]).toEqual(["js", "makefile", "", "yaml"]);
    expect(hl("weird", "x")).toBe(null);
    expect(hl("js", "a".repeat(20001))).toBe(null);
    expect(hl("js", "a\n".repeat(1000))).toBe(null); // 1001 lines
    expect(hl("js", "a\n".repeat(999) + "a")).not.toBe(null);
    expect(JSON.stringify(UI.splitLines([["kw", "a\nb"], ["", "c\n"]]))).toBe('[[["kw","a"]],[["kw","b"],["","c"]],[]]');
  });

  test("highlight (Stage 2.5p): java, kotlin, c, cpp, csharp, php, ruby, toml, swift, lua, dockerfile, makefile", () => {
    const java = hl("java", '@Override public static void main(String[] a) { int x = 0x1F; System.out.println("hi"); } // c');
    expect([has(java, "meta", "@Override"), has(java, "kw", "public"), has(java, "type", "void"), has(java, "fn", "main"), has(java, "num", "0x1F"), has(java, "str", '"hi"'), has(java, "com", "// c")]).toEqual([true, true, true, true, true, true, true]);
    const kt = hl("kt", 'fun main() { val s: String = """a\nb"""; println(s) }');
    expect([has(kt, "kw", "fun"), has(kt, "kw", "val"), has(kt, "type", "String"), has(kt, "str", '"""a\nb"""'), has(kt, "fn", "println")]).toEqual([true, true, true, true, true]);
    const c = hl("c", "#include <stdio.h>\nint main(void) { char c = 'x'; return NULL; } /* b */\n  #define X 1\nx = a # b;");
    expect([has(c, "meta", "#include <stdio.h>"), has(c, "meta", "#define X 1"), has(c, "type", "int"), has(c, "str", "'x'"), has(c, "lit", "NULL"), has(c, "com", "/* b */"), c!.some(([k, t]) => k === "meta" && t.includes("# b"))]).toEqual([true, true, true, true, true, true, false]);
    const cpp = hl("c++", "template<typename T> class A : public B { std::vector<int> v = nullptr; };");
    expect([has(cpp, "kw", "template"), has(cpp, "kw", "typename"), has(cpp, "type", "vector"), has(cpp, "lit", "nullptr")]).toEqual([true, true, true, true]);
    const cs = hl("cs", '#region x\npublic class A { string s = "x"; var y = null; }');
    expect([has(cs, "meta", "#region x"), has(cs, "kw", "class"), has(cs, "type", "string"), has(cs, "kw", "var"), has(cs, "lit", "null")]).toEqual([true, true, true, true, true]);
    const php = hl("php", '<?php function f($a) { ECHO "x"; return NULL; } # c\n// d');
    expect([has(php, "kw", "function"), has(php, "var", "$a"), has(php, "kw", "ECHO"), has(php, "lit", "NULL"), has(php, "com", "# c"), has(php, "com", "// d")]).toEqual([true, true, true, true, true, true]);
    const attr = hl("php", '#[Route("/x")]\nclass A {} # c');
    expect([has(attr, "meta", "#["), has(attr, "fn", "Route"), has(attr, "str", '"/x"'), has(attr, "kw", "class"), has(attr, "com", "# c"), attr!.some(([k, t]) => k === "com" && t.includes("Route"))]).toEqual([true, true, true, true, true, false]);
    const rb = hl("rb", 'def f(x) @a = nil; puts "x" end # c\nclass Foo; end');
    expect([has(rb, "kw", "def"), has(rb, "meta", "@a"), has(rb, "lit", "nil"), has(rb, "str", '"x"'), has(rb, "com", "# c"), has(rb, "type", "Foo")]).toEqual([true, true, true, true, true, true]);
    const toml = hl("toml", '# c\n[server]\nport = 80\n"a b" = "x"\nok = true\n[[arr]]\nv = [1, 2]\nurl = "a = b"');
    expect([has(toml, "com", "# c"), has(toml, "meta", "[server]"), has(toml, "meta", "[[arr]]"), has(toml, "prop", "port"), has(toml, "prop", '"a b"'), has(toml, "str", '"x"'), has(toml, "lit", "true"), has(toml, "num", "80")]).toEqual([true, true, true, true, true, true, true, true]);
    expect(toml!.filter(([k]) => k === "prop").map(([, t]) => t)).toEqual(["port", '"a b"', "ok", "v", "url"]);
    // a multi-line array's rows are not [table] headers (depth), nor is a "[" followed by more than a comment
    const arr = hl("toml", "m = [\n  [1, 2],\n  [3]\n]\n[t] # c\n[x] = 1");
    expect(arr!.filter(([k]) => k === "meta").map(([, t]) => t)).toEqual(["[t]"]);
    expect([has(arr, "num", "1"), has(arr, "num", "3"), has(arr, "com", "# c")]).toEqual([true, true, true]);
    const sw = hl("swift", '@objc func f() -> Int { let s = """\nx\n"""; return nil } // c');
    expect([has(sw, "meta", "@objc"), has(sw, "kw", "func"), has(sw, "type", "Int"), has(sw, "str", '"""\nx\n"""'), has(sw, "lit", "nil"), has(sw, "com", "// c")]).toEqual([true, true, true, true, true, true]);
    const lua = hl("lua", "local function f(x) --[[ block\n]] return nil end -- c\nlocal s = [[long\nstr]]");
    expect([has(lua, "kw", "local"), has(lua, "com", "--[[ block\n]]"), has(lua, "com", "-- c"), has(lua, "str", "[[long\nstr]]"), has(lua, "lit", "nil"), has(lua, "fn", "f")]).toEqual([true, true, true, true, true, true]);
    const dk = hl("Dockerfile", "FROM node:20 AS build\nRUN npm run build && echo $HOME ${X}\n# c\n  copy . .");
    expect([has(dk, "kw", "FROM"), has(dk, "kw", "RUN"), has(dk, "kw", "copy"), has(dk, "var", "$HOME"), has(dk, "var", "${X}"), has(dk, "com", "# c"), has(dk, "kw", "run")]).toEqual([true, true, true, true, true, true, false]);
    const mk = hl("make", ".PHONY: all\nCC := gcc\nall: main.o\n\t$(CC) -o $@ $^ # c\n\techo a: b\nifeq ($(X),1)\nendif");
    expect([has(mk, "fn", ".PHONY"), has(mk, "var", "CC"), has(mk, "fn", "all"), has(mk, "var", "$(CC)"), has(mk, "var", "$@"), has(mk, "var", "$^"), has(mk, "com", "# c"), has(mk, "kw", "ifeq"), has(mk, "fn", "echo a")]).toEqual([true, true, true, true, true, true, true, true, false]);
    const mk2 = hl("make", "export CC := gcc\noverride X = 1\nprivate Y += 2\nexport\n\texport Z=1");
    expect([has(mk2, "kw", "export"), has(mk2, "var", "CC"), has(mk2, "kw", "override"), has(mk2, "var", "X"), has(mk2, "kw", "private"), has(mk2, "var", "Y"), mk2!.some(([k, t]) => t.includes("export CC"))]).toEqual([true, true, true, true, true, true, false]);
    // aliases (fence infos) and paths (write cards, the file viewer): extensions and well-known file names
    expect(["kt", "kts", "h", "c++", "cc", "hpp", "cs", "c#", "rb", "docker", "containerfile", "make", "mk", "psql", "java", "php", "toml", "swift", "lua", "dockerfile", "makefile", "sql"].map(UI.hlLang))
      .toEqual(["kotlin", "kotlin", "c", "cpp", "cpp", "cpp", "csharp", "csharp", "ruby", "dockerfile", "dockerfile", "makefile", "makefile", "sql", "java", "php", "toml", "swift", "lua", "dockerfile", "makefile", "sql"]);
    expect(["a/B.java", "x.kt", "m.c", "m.h", "m.cpp", "m.hxx", "P.cs", "i.php", "r.rb", "Cargo.toml", "a.swift", "a.lua", "q.sql", "/p/Dockerfile", "Dockerfile.dev", "app.dockerfile", "Containerfile", "/p/makefile", "GNUmakefile", "rules.mk", "Gemfile", "/p/Makefile.bak", "dockerfile/x"].map(UI.langFromPath))
      .toEqual(["java", "kotlin", "c", "c", "cpp", "cpp", "csharp", "php", "ruby", "toml", "swift", "lua", "sql", "dockerfile", "dockerfile", "dockerfile", "dockerfile", "makefile", "makefile", "makefile", "ruby", "", ""]);
  });

  test("typeAhead: letters typed within TYPE_AHEAD_MS add up; a pause starts over; case-insensitive; -1 for no match", () => {
    const names = ["Apps", "api", "build", "Bin", "docs"];
    let s = UI.typeAhead(null, "b", 1000, names);
    expect(s).toEqual({ text: "b", at: 1000, index: 2 });
    s = UI.typeAhead(s, "I", 1000 + UI.TYPE_AHEAD_MS - 1, names);
    expect([s.text, s.index]).toEqual(["bi", 3]);
    s = UI.typeAhead(s, "x", s.at + 10, names);
    expect([s.text, s.index]).toEqual(["bix", -1]);
    s = UI.typeAhead(s, "a", s.at + UI.TYPE_AHEAD_MS, names); // the pause: a new search
    expect([s.text, s.index]).toEqual(["a", 0]);
    s = UI.typeAhead(s, "p", s.at + 100, names);
    s = UI.typeAhead(s, "i", s.at + 100, names);
    expect([s.text, s.index]).toEqual(["api", 1]);
    expect(UI.typeAhead({ text: "zz", at: 5000 }, "d", 4000, names)).toEqual({ text: "d", at: 4000, index: 4 }); // a clock that went back
    expect(UI.typeAhead(null, "a", 0, []).index).toBe(-1);
    expect(UI.TYPE_AHEAD_MS).toBe(800);
  });

  test("highlight: pathological inputs round-trip", () => {
    // (Stage 4.7y) their time is bounded in tests/timing.serial.test.ts ("highlight"), on CPU time with no other test
    // workers running; here only that each round-trips
    for (const [l, s] of HIGHLIGHT_PATHOLOGICAL) {
      const r = hl(l, s);
      expect([l, s.slice(0, 6), r !== null && joined(r) === s]).toEqual([l, s.slice(0, 6), true]);
    }
    // a streaming open fence re-rendered on every tick: 20K characters of code in 200-character steps
    const code = readFileSync(join(ROOT, "web/core/page/sessions.ts"), "utf8").slice(0, 20000);
    const t0 = performance.now();
    for (let i = 200; i <= code.length; i += 200) UI.renderMarkdown(fakeDoc, "```ts\n" + code.slice(0, i));
    expect(performance.now() - t0).toBeLessThan(3000);
  }, 30000);

  test("rendered code blocks: hl-* spans only, masked text stays text, unknown languages plain, no class from the input", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md('```js\n"[REDACTED]"\n```')).toContain('<code><span class="hl-str">"[REDACTED]"</span></code>');
    expect(md("```weird\n<b>\n```")).toContain("<code>&lt;b></code>");
    const all = md('```html\n<div class="hl-x evil" onclick="a">\n```\n```kw\nx\n```');
    const classes = [...all.matchAll(/class="([^"]*)"/g)].map((m) => m[1]);
    for (const c of classes) expect(["codeblock", "cb-head", "cb-lang", "cb-copy", "i", "hl-tag", "hl-attr", "hl-str"]).toContain(c);
  });

  test("fold: > 40 lines fold behind a button; setFold toggles; carryFold keeps an expanded block expanded", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join("\n");
    const [b41] = UI.renderMarkdown(fakeDoc, "```\n" + lines(41) + "\n```");
    expect([b41.dataset.fold, b41.__fold.label.textContent, b41.__fold.button.getAttribute("aria-expanded"), b41.__fold.button.className]).toEqual(["closed", "전체 41줄 보기", "false", "cb-fold"]);
    expect(b41.childNodes.length).toBe(3); // head, pre, fold button
    const [b40] = UI.renderMarkdown(fakeDoc, "```\n" + lines(40) + "\n```");
    expect([b40.__fold, b40.dataset.fold, b40.childNodes.length, UI.setFold(b40, true)]).toEqual([undefined, undefined, 2, false]);
    expect(UI.setFold(b41, true)).toBe(true);
    expect([b41.dataset.fold, b41.__fold.label.textContent, b41.__fold.button.getAttribute("aria-expanded")]).toEqual(["open", "접기", "true"]);
    // streaming (unclosed) blocks are not folded (no 40 -> 20 line jump, progress stays visible); they fold once on close
    const [live] = UI.renderMarkdown(fakeDoc, "```\n" + lines(50));
    expect([live.dataset.fold, live.__fold.label.textContent]).toEqual(["open", "접기"]);
    const [done] = UI.renderMarkdown(fakeDoc, "```\n" + lines(50) + "\n```");
    expect(live.__src === done.__src).toBe(false);
    UI.carryFold(live, done); // not set by hand: the closed block takes its own default
    expect(done.dataset.fold).toBe("closed");
    // a fold set by hand wins, open or closed, through ticks and the close
    const [opened] = UI.renderMarkdown(fakeDoc, "```\n" + lines(50) + "\n```");
    UI.setFold(live, true, true);
    UI.carryFold(live, opened);
    expect(opened.dataset.fold).toBe("open");
    const [tick1] = UI.renderMarkdown(fakeDoc, "```\n" + lines(50));
    UI.setFold(tick1, false, true); // the user collapsed the streaming block
    const [tick2] = UI.renderMarkdown(fakeDoc, "```\n" + lines(51));
    UI.carryFold(tick1, tick2);
    expect([tick2.dataset.fold, tick2.__fold.user]).toEqual(["closed", true]);
    const [closedNew] = UI.renderMarkdown(fakeDoc, "```\n" + lines(51) + "\n```");
    UI.carryFold(tick2, closedNew);
    expect(closedNew.dataset.fold).toBe("closed");
    UI.carryFold(fakeDoc.createElement("p"), closedNew); // a non-block old node: no effect, no throw
    expect(closedNew.dataset.fold).toBe("closed");
  });

  test("renderMarkdown with prev: unchanged code blocks are not rebuilt (no highlight per tick), the streaming one is", () => {
    const fence = (n: number) => "```ts\n" + Array.from({ length: 30 }, (_, i) => `const v${n}_${i} = ${i};`).join("\n") + "\n```";
    const done = [1, 2, 3, 4].map(fence).join("\n\n");
    const first = UI.renderMarkdown(fakeDoc, done + "\n\n```ts\nlet x");
    expect(first.map((b: any) => !!b.__same)).toEqual([false, false, false, false, false]);
    const prev = first.map((b: any) => b.__src);
    const next = UI.renderMarkdown(fakeDoc, done + "\n\n```ts\nlet x = 1;\n```\ntail", prev);
    // the four finished blocks are stand-ins (same source), the closed fence and the new paragraph are built
    expect(next.map((b: any) => !!b.__same)).toEqual([true, true, true, true, false, false]);
    expect(next.slice(0, 4).every((b: any, i: number) => b.__src === prev[i] && b.nodeName === undefined)).toBe(true);
    expect(next[4].className).toBe("codeblock");
    // a shifted index (a block inserted before) is rebuilt, not mistaken for the shown one
    const shifted = UI.renderMarkdown(fakeDoc, "intro\n\n" + done, prev);
    expect(shifted.map((b: any) => !!b.__same)).toEqual([false, false, false, false, false]);
    // (Stage 13.2l) every kind of finished block, not code alone; an item more, a row more, a loose list: built again
    const kinds = ["# h", "a **p**", "- a\n- b", "| a | b |\n|---|---|\n| 1 | 2 |", "> q", "---", "$$\nx\n$$"];
    const shown = UI.renderMarkdown(fakeDoc, kinds.join("\n\n")).map((b: any) => b.__src);
    expect(shown).toEqual(kinds);
    expect(UI.renderMarkdown(fakeDoc, kinds.join("\n\n") + "\n\nmore", shown).map((b: any) => !!b.__same)).toEqual([...kinds.map(() => true), false]);
    expect(["- a\n- b\n\n- c", "- a\n- b\n\n  more"].map((s) => UI.renderMarkdown(fakeDoc, s, ["- a\n- b"]).map((b: any) => !!b.__same))).toEqual([[false], [false]]);
    expect(UI.renderMarkdown(fakeDoc, kinds[3] + "\n| 3 | 4 |", [kinds[3]]).map((b: any) => !!b.__same)).toEqual([false]);
    // without prev nothing changes: every block is a real node
    expect(UI.renderMarkdown(fakeDoc, done).every((b: any) => !b.__same && b.className === "codeblock")).toBe(true);
  });

  test("write cards are highlighted by extension across lines; edit hunks are not", () => {
    const [w] = UI.toolHunks("write", { path: "src/a.ts", content: "const s = `one\ntwo` + 1;\nx\n" });
    expect(w.lang).toBe("js");
    expect([w.add, w.del, w.lines.length]).toEqual([3, 0, 3]);
    const segs = UI.hunkSegments(w);
    expect(segs.length).toBe(w.lines.length);
    expect(segs[1][0]).toEqual(["str", "two`"]); // the template literal opened on line 1 continues on line 2
    expect(segs.map((l: any) => l.map((x: any) => x[1]).join(""))).toEqual(w.lines.map((l: any) => l.s));
    expect(UI.hunkSegments(UI.toolHunks("write", { path: "README", content: "x" })[0])).toBe(null);
    expect(UI.hunkSegments(UI.toolHunks("edit", { path: "a.ts", oldText: "a", newText: "b" })[0])).toBe(null);
    const body = fakeDoc.createElement("span");
    UI.appendSegs(fakeDoc, body, [["kw", "if"], ["", " <x>"], ["bogus", "y"]]);
    expect(ser(body)).toBe('<span><span class="hl-kw">if</span> &lt;x>y</span>'); // unknown classes become text
  });

  test("summarize: usage totals (models + tools), context from the newest measured response plus estimates, thresholds", async () => {
    const { summarize, usageSummary } = await import("../src/agent.ts");
    const { estimateMessageTokens } = await import("@earendil-works/pi-ai/utils/estimate");
    const usage = { input: 10, output: 5, cacheRead: 900, cacheWrite: 85, totalTokens: 1000, cost: { total: 0.5 } };
    const tr = { role: "toolResult", toolCallId: "c", content: [{ type: "text", text: "y".repeat(400) }] };
    const value = {
      entries: [
        { kind: "pi.user", model: [{ role: "user", content: [{ type: "text", text: "hi" }] }] },
        { kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text: "x" }], usage }] },
        { kind: "pi.tool-result", model: [tr] },
      ],
      docs: {
        "pi.agent": { model: { provider: "p", modelId: "m" } },
        "pi.usage": { models: { "p/m": usage }, tools: { t: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { total: 0.25 } } } },
      },
    };
    const est = estimateMessageTokens(tr as any);
    expect(est).toBeGreaterThan(0);
    const s = summarize(value, { contextWindow: (p: string, m: string) => (p === "p" && m === "m" ? 200000 : undefined) });
    expect(s.usage).toEqual({ input: 11, output: 6, cacheRead: 900, cacheWrite: 85, cost: 0.75, context: 1000 + est, contextWindow: 200000, compactAt: 183616, compactBackgroundAt: 150848 });
    expect(Object.values(s.usage).every((v) => typeof v === "number")).toBe(true); // numbers only, no per-model keys
    expect(summarize(value).usage).toMatchObject({ contextWindow: 0, compactAt: 0, compactBackgroundAt: 0, context: 1000 + est });
    // an errored response (0 usage) after the measured one is estimated, not taken as the measure
    const errored = { role: "assistant", content: [{ type: "text", text: "z".repeat(40) }], stopReason: "error", usage: { ...usage, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 } };
    const v2 = { ...value, entries: [...value.entries, { kind: "pi.assistant", model: [errored] }] };
    expect(usageSummary(v2).context).toBe(1000 + est + estimateMessageTokens(errored as any));
    // after a compaction: a kept response from before the head marker (id <= marker id) is not the measure, only estimated
    // (the marker's model message is a user message holding the summary, as compaction.js placeSummary writes it)
    const summary = { role: "user", content: [{ type: "text", text: "s".repeat(200) }], timestamp: 0 };
    const kept = { role: "assistant", content: [{ type: "text", text: "k" }], usage: { ...usage, totalTokens: 150000 } };
    const ents = [{ id: 10, head: 3, kind: "pi.compaction", model: [summary] }, { id: 4, kind: "pi.assistant", model: [kept] }, { id: 5, kind: "pi.tool-result", model: [tr] }];
    const estAll = (es: any[]) => es.reduce((n, e) => n + e.model.reduce((m: number, x: any) => m + estimateMessageTokens(x), 0), 0);
    expect(usageSummary({ entries: ents }).context).toBe(estAll(ents));
    expect(usageSummary({ entries: ents }).context).toBeLessThan(150000);
    // a response appended after the marker measures again (and the kept one before it stays out)
    const after = [...ents, { id: 11, kind: "pi.assistant", model: [{ ...kept, usage }] }, { id: 12, kind: "pi.tool-result", model: [tr] }];
    expect(usageSummary({ entries: after }).context).toBe(1000 + est);
    expect(usageSummary({})).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, context: 0, contextWindow: 0, compactAt: 0, compactBackgroundAt: 0 });
    // unpriced (Stage 3.4f): tokens of models with no cost, only beside a known cost (the meter's estimate leaves them out)
    const mixed = { docs: { "pi.usage": { models: { "a/x": { input: 10, output: 5, cacheRead: 100, cacheWrite: 1, cost: { total: 0.5 } }, "b/y": { input: 7, output: 3, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } }, tools: { t: { input: 2, output: 1, cacheRead: 0, cacheWrite: 0 } } } } };
    expect(usageSummary(mixed)).toMatchObject({ cost: 0.5, unpriced: 13 });
    expect(usageSummary({ docs: { "pi.usage": { models: { "b/y": mixed.docs["pi.usage"].models["b/y"] } } } })).not.toHaveProperty("unpriced"); // nothing priced
    expect(usageSummary({ docs: { "pi.usage": { models: { "a/x": mixed.docs["pi.usage"].models["a/x"] } } } })).not.toHaveProperty("unpriced"); // all priced
    // a throwing / garbage window callback and junk usage never break the state
    expect(usageSummary(value, { contextWindow: () => NaN }).contextWindow).toBe(0);
    expect(usageSummary({ docs: { "pi.usage": { models: { a: { input: "9", output: -1, cost: { total: Infinity } } } } } }).input).toBe(0);
    // the existing items are unchanged by the new field
    expect(s.items.map((i: any) => i.type)).toEqual(["user", "assistant"]);
  });

  test("meterView / fmtTokens / fmtCost", () => {
    expect([UI.meterView(undefined), UI.meterView(null), UI.meterView({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, context: 0 })]).toEqual([null, null, null]);
    expect([999, 1234, 9999, 10000, 12345, 999499, 1234567].map(UI.fmtTokens)).toEqual(["999", "1.2k", "10k", "10k", "12k", "999k", "1.2M"]);
    expect([UI.fmtCost(0.0042), UI.fmtCost(1.234)]).toEqual(["$0.0042", "$1.23"]);
    const base = { input: 1234, output: 56, cacheRead: 0, cacheWrite: 0, cost: 0, context: 1000, contextWindow: 200000, compactAt: 183616, compactBackgroundAt: 150848 };
    const v = UI.meterView(base);
    expect(v).toMatchObject({ text: "입력 1.2k · 출력 56", pct: 1, pctText: "1%", level: "" });
    expect(v.title).toContain("컨텍스트 1,000 / 200,000 토큰 (1%)");
    expect(v.title).toContain("자동 요약: 183,616 토큰부터");
    expect(v.title).not.toContain("비용");
    // (Stage 10.1c, review R100 small 13; mock d1 "38% $0.42") the bar's short word beside the ring: the cost when
    // there is one, else the tokens in one word; the numbers stay in the tooltip and the overview
    expect([v.short, UI.meterView({ ...base, cacheRead: 5000, cost: 0.0042 }).short, UI.meterView({ ...base, cost: 1.5, billed: "all" }).short]).toEqual(["1.3k 토큰", "≈$0.0042", "$1.50"]);
    withLocale("en", () => expect(UI.meterView(base).short).toBe("1.3k tokens"));
    // the cost is an estimate at list prices (Stage 3.4f): "≈" in the text and the title, and the unpriced tokens it leaves out
    expect(UI.meterView({ ...base, cacheRead: 5000, cost: 0.0042 }).text).toBe("입력 1.2k · 출력 56 · 캐시 5k · ≈$0.0042");
    expect(UI.meterView({ ...base, cost: 1.23 }).title).toContain("예상 비용 ≈$1.23 (정가 기준 추정");
    expect(UI.meterView({ ...base, cost: 1.23 }).title).not.toContain("단가를 모르는");
    expect(UI.meterView({ ...base, cost: 1.23, unpriced: 1234567 }).title).toContain("단가를 모르는 1,234,567 토큰은 추정에 들어가지 않았어요");
    expect(UI.meterView({ ...base, cost: 0, unpriced: 1234567 }).title).not.toContain("단가를 모르는"); // no estimate: nothing to qualify
    expect(UI.meterView({ ...base, cost: 1.23, unpriced: -5 }).title).not.toContain("단가를 모르는");
    withLocale("en", () => expect(UI.meterView({ ...base, cost: 1.23, unpriced: 10 }).title).toContain("Estimated cost ≈$1.23 at list prices (not what a subscription pays)\n10 tokens at an unknown price are not in the estimate"));
    expect(UI.meterView({ ...base, context: 500 }).pctText).toBe("<1%");
    expect(UI.meterView({ ...base, contextWindow: 0, compactAt: 0, compactBackgroundAt: 0 })).toMatchObject({ pct: null, level: "" });
    expect(UI.meterView({ ...base, contextWindow: 0, compactAt: 0 }).title).toContain("모델 컨텍스트 크기를 모름");
    expect(UI.meterView({ ...base, context: 150848 }).level).toBe("warn");
    expect(UI.meterView({ ...base, context: 183616 }).level).toBe("high");
    expect(UI.meterView({ ...base, context: 300000 }).pct).toBe(100);
  });

  // (Stage 11.7g, D585: was a read of index.html, Meter.tsx and the stylesheet) the frame's #meter: tests/web-app-shell.test.tsx
  // "drawn at once (flushSync): the fixed ids ..."; its inside's ids (the top bar's, a preview's none): tests/web-ctx.test.tsx
  // and tests/web-peek.test.tsx; the hl tokens in all three theme blocks: tests/web-highlight.test.tsx "(Stage 11.7g) the
  // stylesheet gives the hl tokens ..."
});


// i18n: web/core/i18n.ts (runtime, Stage 8.8n) + public/i18n/<locale>.js (dictionaries; ko is the source). Locale list: src/static.ts.
describe("i18n (web UI languages)", () => {
  const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
  const KO = dicts.ko;
  /** Placeholder names of a value: {name}, the variable of {x, plural, ...} and the {names} inside its forms. */
  const placeholders = (v: string) => new Set([...v.matchAll(/\{\s*(\w+)\s*(?:,\s*plural\s*,|\})/g)].map((m) => m[1]));
  /** Plural groups of a value: [variable, [categories]]. */
  const plurals = (v: string) => [...v.matchAll(/\{\s*(\w+)\s*,\s*plural\s*,((?:[^{}]|\{[^{}]*\})*)\}/g)].map((m) => [m[1], [...m[2].matchAll(/(=\d+|zero|one|two|few|many|other)\s*\{/g)].map((c) => c[1])] as const);

  test("locales: one list (src/static.ts = web/core/i18n.ts), every dictionary registered, lang.name in its own script", () => {
    expect([...I18N_LOCALES]).toEqual(I18N.LOCALES);
    expect(Object.keys(dicts).sort()).toEqual([...I18N_LOCALES].sort());
    expect(I18N_LOCALES.map((l) => I18N.nameOf(l))).toEqual(["한국어", "English", "日本語", "简体中文"]);
    expect(I18N.locale()).toBe("ko"); // the source locale under bun (no navigator.languages, no localStorage)
  });

  test("(Stage 10.2c, R5 words 3) one action one name, two actions two: a failed run's retry (same session) vs a message's resend (a new session); PR watch and the preview's words", () => {
    for (const l of I18N_LOCALES) {
      const d = dicts[l]!;
      // the home's, the board's and the session's failure cards: one name each; the resend's in a message and on an error note: one name
      // (one key each since 10.2c commit 2: the home's and the board's cards say runfail.*, an error note's Retry resend.action)
      expect(["home.retry" in d, "home.compactRetry" in d, "resend.retry" in d]).toEqual([false, false, false]);
      expect(d["runfail.continue"] === d["resend.action"] || d["runfail.compactRetry"]!.includes(d["resend.action"]!)).toBe(false);
      expect([l, /·/.test(d["prw.pr"]!)]).toEqual([l, false]);
    }
    expect([KO["runfail.continue"], KO["runfail.compactRetry"], KO["resend.action"], KO["prw.pr"]]).toEqual(["이어서 실행", "요약하고 이어서 실행", "새 세션에서 다시 보내기", "{repo}의 PR #{number}"]);
    expect([KO["prw.sent"]!.includes("중"), KO["sa.fromParent"]!.startsWith("보낸 쪽")]).toEqual([false, false]); // (team.from, team.fromLead: unused, gone at Stage 11.7z)
  });

  test("parity: every locale has exactly ko's keys (as a set), string values, the same placeholders and valid plurals", () => {
    const keys = Object.keys(KO);
    expect(keys.length).toBeGreaterThan(200);
    for (const l of I18N_LOCALES) {
      const d = dicts[l];
      // order-free (sections keep the files aligned; see the next test): a failure names the key, not the whole list
      expect([l, keys.filter((k) => !Object.hasOwn(d, k)), Object.keys(d).filter((k) => !Object.hasOwn(KO, k))]).toEqual([l, [], []]);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect([l, k, [...placeholders(d[k])].sort()]).toEqual([l, k, [...placeholders(KO[k])].sort()]);
        for (const [v, cats] of plurals(d[k])) {
          expect([l, k, v, cats.includes("other")]).toEqual([l, k, v, true]);
        }
        expect([l, k, (d[k].match(/\{/g) ?? []).length]).toEqual([l, k, (d[k].match(/\}/g) ?? []).length]); // balanced braces
        expect(d[k]).not.toMatch(/<[a-z/!]/i); // plain text only (values are never parsed as HTML anyway)
      }
    }
    // en is a real translation: no Hangul left in it (ja / zh-CN hold English placeholders until translated)
    for (const k of keys) if (k !== "lang.name") expect([k, /[가-힣]/.test(dicts.en[k])]).toEqual([k, false]);
  });

  test("(Stage 11.1m) ko speaks 해요체: no value ends a sentence in 합니다체 (~습니다 / ~ㅂ니다 / ~니까)", () => {
    // The user's UI register is 해요체 ("~해요", "~예요", "~없어요"); 합니다체 endings crept in (212 values before 11.1m). No exceptions:
    // a value that must quote a formal sentence would need an allowlist here, with its reason.
    // ~ㅂ니다 is any syllable with the ㅂ final + 니다 (입니다, 합니다, 됩니다, 갑니다 ...); 니까 likewise (습니까, 합니까).
    const finalB = (c: string) => c >= "가" && c <= "힣" && (c.charCodeAt(0) - 0xac00) % 28 === 17;
    const formal = (v: string) => [...v.matchAll(/([가-힣])니[다까]/g)].some((m) => m[1] === "습" || finalB(m[1]!));
    const bad = Object.entries(KO).filter(([, v]) => formal(v)).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  test("source: no key written twice in a file; the same '// ---- <feature>' sections (sorted) with the same keys in every locale", () => {
    /** A dictionary file's sections, in file order: [name, keys]. Read as text: a repeated key parses (the later wins). */
    const sectionsOf = (src: string) => {
      const out: [string, string[]][] = [];
      for (const m of src.matchAll(/^ *(?:\/\/ ---- (.*)|"([^"]+)":)/gm)) {
        if (m[1] !== undefined) out.push([m[1], []]);
        else if (out.length) out.at(-1)![1].push(m[2]);
        else out.push(["(before the first section)", [m[2]]]);
      }
      return out;
    };
    const sections = (l: string) => sectionsOf(publicSource(`i18n/${l}.js`));
    // the reader itself: keys before any section and repeated keys are kept, so the checks below see them
    expect(sectionsOf(`    "a.b": "0",\n    // ---- x\n    "x.y": "1", // SHORT\n    "x.y": "2",\n`)).toEqual([["(before the first section)", ["a.b"]], ["x", ["x.y", "x.y"]]]);
    const ko = sections("ko");
    const names = ko.map(([n]) => n);
    expect(names.length).toBeGreaterThan(20);
    for (const n of names) expect([n, /^[a-z][a-z0-9-]*$/.test(n)]).toEqual([n, true]);
    expect(names).toEqual([...new Set(names)].sort()); // unique, in byte order: a new feature's section has one place
    for (const l of I18N_LOCALES) {
      const s = sections(l), all = s.flatMap(([, ks]) => ks);
      expect([l, all.filter((k, i) => all.indexOf(k) !== i)]).toEqual([l, []]);
      expect([l, all.length]).toEqual([l, Object.keys(dicts[l]).length]); // every key line was seen
      expect([l, s.map(([n]) => n)]).toEqual([l, names]);
      s.forEach(([n, ks], i) => expect([l, n, [...ks].sort()]).toEqual([l, n, [...ko[i][1]].sort()]));
    }
  });

  test("t(): placeholders, numbers per locale, ICU-lite plurals, fallback (locale -> ko -> key)", () => {
    expect(I18N.t("rename.failed", { error: "boom" })).toBe("이름을 바꾸지 못했어요: boom");
    expect(I18N.t("rename.failed")).toBe("이름을 바꾸지 못했어요: {error}"); // a missing param stays visible
    expect(I18N.t("pv.count", { count: 1234 })).toBe("모델 1,234개");
    expect(I18N.t("no.such.key")).toBe("no.such.key");
    expect(I18N.interpolate("{a} {b} {c}", { a: "x", b: 0 })).toBe("x 0 {c}");
    expect(I18N.interpolate("{n, plural, =0 {none} one {# item} other {# items}}", { n: 0 })).toBe("none");
    expect(I18N.interpolate("{n, plural, one {#} other {}}", {})).toBe(""); // no count: the other form
    expect(I18N.interpolate("{x, plural, other {a {y} b}}", { x: 2, y: "Y" })).toBe("a Y b");
    expect(I18N.interpolate("{unterminated", {})).toBe("{unterminated");
    withLocale("en", () => {
      expect(I18N.t("code.expand", { count: 1 })).toBe("Show all 1 line");
      expect(I18N.t("code.expand", { count: 41 })).toBe("Show all 41 lines");
      expect(I18N.t("pv.loaded", { count: 2, model: "M" })).toBe("Loaded 2 models. Default model: M");
      expect(I18N.t("diff.more", { count: 1000 })).toBe("… 1,000 more lines");
      // a key missing in en falls back to ko, then to the key
      dicts.ko["test.only.ko"] = "한국어만";
      try { expect(I18N.t("test.only.ko")).toBe("한국어만"); } finally { delete dicts.ko["test.only.ko"]; }
      expect(I18N.t("test.only.ko")).toBe("test.only.ko");
    });
    withLocale("ja", () => expect(I18N.t("code.expand", { count: 1 })).toBe("全1行を表示")); // ja has only "other"
    // linear on pathological values
    const t0 = performance.now();
    I18N.interpolate("{".repeat(50000) + "}".repeat(10), {});
    I18N.interpolate("{x, plural, ".repeat(5000), { x: 1 });
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  test("locale choice: normalize / detect (ko, en, ja, zh -> zh-CN; nothing matching -> ko); setLocale ignores unknown tags", () => {
    expect(["ko-KR", "EN-gb", "ja", "zh-TW", "zh-Hans-CN", "zh", "fr", "", undefined].map((x) => I18N.normalize(x))).toEqual(["ko", "en", "ja", "zh-CN", "zh-CN", "zh-CN", "", "", ""]);
    expect([I18N.detect(["fr-FR", "ja-JP", "en"]), I18N.detect(["de"]), I18N.detect([]), I18N.detect(undefined)]).toEqual(["ja", "ko", "ko", "ko"]);
    expect(I18N.setLocale("fr", { persist: false })).toBe(false);
    expect(I18N.locale()).toBe("ko");
  });

  test("lib.js follows the locale at call time (dates via Intl, labels, error texts); ko output is unchanged", () => {
    const now = new Date(2026, 9, 18, 9, 30).getTime();
    const at = (...a: number[]) => new Date(...(a as [number, number, number, number, number])).getTime();
    const sample = () => [UI.relTime(now - 10_000, now), UI.relTime(now - 5 * 60_000, now), UI.relTime(at(2026, 9, 17, 23, 20), now), UI.relTime(at(2026, 9, 3, 12, 0), now), UI.relTime(at(2025, 11, 31, 12, 0), now), UI.dayGroup(now, now), UI.sessionTitle(""), UI.toolSummary({ name: "edit", status: "error", args: {} }).verb, UI.uploadErrorText("secret"), UI.providerErrorText("unauthorized")];
    expect(sample()).toEqual(["방금", "5분 전", "어제 오후 11:20", "10월 3일", "2025. 12. 31.", "오늘", "새 세션", "edit", "서버의 비밀 값이 들어 있어 거부됐어요", "API 키가 거부됐어요. 키를 확인하세요"]);
    expect(withLocale("en", sample)).toEqual(["Just now", "5 minutes ago", "Yesterday 11:20 PM", "October 3", "12/31/2025", "Today", "New session", "edit", "Refused: it contains a server secret", "The API key was rejected. Check the key"]);
    expect(withLocale("zh-CN", () => [UI.relTime(now - 5 * 60_000, now), UI.relTime(at(2026, 9, 3, 12, 0), now)])).toEqual(["5分钟前", "10月3日"]);
    // header titles: the "new session" text is never taken for a real title, in any language
    expect(withLocale("en", () => UI.headerTitle({ title: "" }, { items: [] }, ""))).toBe("New session");
    expect(UI.headerTitle({ title: "(untitled)" }, null, "kept")).toBe("kept");
    // every error / tag code a table names has a text of its own in every locale
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const c of ["too_large", "secret", "unscannable", "too_many", "too_many_attachments", "busy", "not_found", "not_plain", "bad_data", "bad_attachment", "exists", "network", "fs"]) expect([l, c, UI.uploadErrorText(c) === I18N.t("upload.failed", { detail: c }) || /^upload\./.test(UI.uploadErrorText(c))]).toEqual([l, c, false]);
      for (const c of ["invalid_url", "key_required", "bad_key", "unreachable", "timeout", "unauthorized", "redirect", "http_error", "too_large", "bad_json", "bad_shape", "empty", "busy", "unconfigured", "managed_externally", "model_pinned", "unknown_model", "fs", "network"]) expect(UI.providerErrorText(c, "server")).not.toMatch(/^pv\.err|^server$/);
    });
  });

  test("send / rename error codes, server chat notes and the provider fetched line are localized", () => {
    // send-side codes have their own texts; a too_large on a send is "message too long", never "file too large"
    expect(UI.requestErrorText("too_large", "request too large")).toBe(I18N.t("send.err.message_too_large"));
    expect(UI.requestErrorText("message_too_large", "message too large")).not.toBe(UI.uploadErrorText("too_large"));
    expect(withLocale("ja", () => UI.requestErrorText("queue_full", "queue full", { max: 10 }))).toContain("10");
    expect(withLocale("en", () => UI.requestErrorText("title_too_long", "x", { max: 80 }))).toBe("The name is too long (max 80 characters)");
    expect(UI.requestErrorText("not_found", "x")).toBe(UI.uploadErrorText("not_found")); // attachment codes keep theirs
    expect(UI.requestErrorText("whatever", "server text")).toBe("server text");
    expect(UI.requestErrorText("toString", "server text")).toBe("server text"); // no prototype keys
    expect(UI.requestErrorText(undefined, "")).toBe(I18N.t("error.unknown"));
    // project codes; params.reason (a deny code) is localized
    expect(withLocale("en", () => UI.requestErrorText("project_in_use", "x", { active: 2, archived: 1 }))).toBe("Can't remove: it still has sessions (2 active, 1 archived)");
    expect(withLocale("en", () => UI.requestErrorText("project_unavailable", "x", { reason: "project_missing" }))).toBe("The project folder can't be used: Folder not found");
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const c of ["message_too_large", "text_required", "bad_json_body", "input_unscannable", "queue_full", "title_required", "title_too_long", "title_unscannable"]) expect([l, c, UI.requestErrorText(c, "server", { max: 1 })]).not.toEqual([l, c, "server"]);
    });
    // server chat notes: every note code the transcript emits is declared by its entry view and has a text in every
    // dictionary (tests/entry-views.test.ts, Stage 3.0y: registry-based, no hand-kept list)
    // yesterday: its own wording (not "loaded Yesterday 11:20 PM"); ko text unchanged
    const now = new Date(2026, 9, 18, 9, 30).getTime(), y = new Date(2026, 9, 17, 23, 20).getTime();
    expect(UI.providerStatus({ modelCount: 1, fetchedAt: y }, now).meta).toBe("모델 1개 · 어제 오후 11:20에 불러옴");
    expect(withLocale("en", () => UI.providerStatus({ modelCount: 1, fetchedAt: y }, now).meta)).toBe("1 model · loaded yesterday at 11:20 PM");
    expect(withLocale("zh-CN", () => UI.providerStatus({ modelCount: 1, fetchedAt: new Date(2025, 11, 31).getTime() }, now).meta)).toContain("2025/12/31 加载");
  });

  test("no hardcoded Hangul outside the dictionaries (every UI asset but the dictionaries, index.html; server and CLI messages English)", () => {
    // public/: every asset as served (fragments included) but i18n/<locale>.js, and index.html (servedScripts, src/web-build.ts cssFiles);
    // server: every src/**/*.ts and bin/*.ts (derived: a new module is covered). The one exception: src/legacy.ts names
    // the old default project's Korean name in a comment (a comment line there; any other line still fails); and
    // web/core/i18n.ts's NAMES line (Stage 5.7t2: each language's own name, never translated = the dictionaries' lang.name; public/i18n.js's until 8.8n).
    const server = [...(readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => `src/${f}`),
      ...readdirSync(join(ROOT, "bin")).filter((f) => f.endsWith(".ts")).map((f) => `bin/${f}`)].sort();
    expect(server).toEqual(expect.arrayContaining(["src/server.ts", ...serverFeatureFiles(), "src/provider.ts", "src/upload.ts", "src/agent.ts"]));
    // (Stage 11.7d, D585: the UI's served code by path — web/lib, theme.js, the stylesheet's files, index.html — the bad lines listed)
    const ui = [...servedScripts().filter((f) => !f.startsWith("public/i18n/")), ...cssFiles(ROOT).map((c) => relative(ROOT, c.file)), "public/index.html"];
    expect(ui).toEqual(expect.arrayContaining(["web/lib/core.ts", "public/theme.js", "public/index.html"]));
    const hits = [...ui, ...server, "web/core/i18n.ts"].flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n").map((l, i) => `${f}:${i + 1}: ${l}`)
      .filter((at) => { const l = at.slice(at.indexOf(": ") + 2); return /[가-힣]/.test(l) && !(at.startsWith("src/legacy.ts:") && /^\s*\/\//.test(l)) && !(at.startsWith("web/core/i18n.ts:") && /^const NAMES: /.test(l)); }));
    expect(hits).toEqual([]);
  });

  test("every key the UI names exists: the frame's t() keys (web/core/Shell.tsx), dotted key literals in every UI script but the dictionaries", () => {
    // (Stage 8.8t, D430) index.html has no data-i18n* any more: its frame is web/core/Shell.tsx's, texts t("key") (Stage
    // 11.7g, D585: read as parsed in tests/web-core.test.tsx "(Stage 11.7g) the page's frame as parsed ...")
    // (Stage 11.7d, D585: Shell.tsx parsed — its t("…") calls)
    const shellKeys = callsOf(code(["web/core/Shell.tsx"]), "t").filter((c) => c.callee === "t" && c.args.length === 1 && c.args[0] !== null).map((c) => c.args[0]!);
    expect(shellKeys.length).toBeGreaterThan(20);
    expect(shellKeys.filter((k) => !(k in KO))).toEqual([]);
    // a dotted literal whose first segment is a dictionary namespace (derived from ko's keys: a new namespace is covered)
    const NAMESPACES = new Set(Object.keys(KO).map((k) => k.split(".")[0]));
    // (Stage 7.8h) a segment may have a "-" (ext.pr-watch.title, cmd.design-open; 19 keys of ko): [\w.] missed them
    const isKey = (x: string) => /^[a-z][\w-]*\.[\w.-]+$/.test(x) && NAMESPACES.has(x.split(".")[0]);
    const literals = (src: string) => [...src.matchAll(/"([a-z][\w.-]*)"/g)].map((m) => m[1]).filter(isKey);
    expect(literals('t("ext.pr-watch.title"); t("cmd.design-open.args"); x("a-b"); t("ext." + n)')).toEqual(["ext.pr-watch.title", "cmd.design-open.args"]);
    expect(Object.keys(KO).filter((k) => k.includes("-")).every(isKey)).toBe(true);
    // every UI script but the dictionaries, as served (servedScripts: a new file is covered)
    // (Stage 11.7d, D585: by path, the missing keys listed)
    const code_ = servedScripts().filter((f) => !f.startsWith("public/i18n/")).map((f) => ({ f, lits: literals(readFileSync(join(ROOT, f), "utf8")) }));
    expect(code_.filter(({ f }) => f.startsWith("web/lib/")).flatMap(({ lits }) => lits).length).toBeGreaterThan(20); // (web/lib's)
    expect(code_.flatMap(({ f, lits }) => lits.filter((k) => !(k in KO)).map((k) => `${f}: ${k}`))).toEqual([]);
    // pv.help.p1's {path} keeps its <code> (the CLIProxyAPI card: React since Stage 8.7h, split at {path}; drawn in
    // tests/web-providers.test.tsx "the help card: …")
    for (const l of ["ko", "en", "ja", "zh-CN"]) expect([l, withLocale(l, () => (globalThis as any).PiaynI18n.t("pv.help.p1")).split("{path}").length]).toEqual([l, 2]);
  });

  test("applyDom: text, attributes and slotted rich text; never HTML", () => {
    const mk = (attrs: Record<string, string>, kids: any[] = []) => {
      const n: any = { dataset: {} as Record<string, string>, attrs: {} as Record<string, string>, kids, textContent: "" };
      for (const [k, v] of Object.entries(attrs)) n.dataset[k.replace(/^data-/, "").replace(/-(\w)/g, (_m: string, c: string) => c.toUpperCase())] = v;
      n.setAttribute = (k: string, v: string) => { n.attrs[k] = v; };
      n.querySelectorAll = (sel: string) => (sel === "[data-slot]" ? kids.filter((c) => c.dataset.slot) : []);
      n.replaceChildren = (...parts: any[]) => { n.kids = parts; };
      return n;
    };
    const code = mk({ "data-slot": "path" });
    const p = mk({ "data-i18n": "pv.help.p1" }, [code]), b = mk({ "data-i18n": "login.submit" }), inp = mk({ "data-i18n-placeholder": "search.placeholder", "data-i18n-aria-label": "search.placeholder" });
    const root = { querySelectorAll: (sel: string) => ({ "[data-i18n]": [p, b], "[data-i18n-placeholder]": [inp], "[data-i18n-title]": [], "[data-i18n-aria-label]": [inp] } as any)[sel] ?? [] };
    withLocale("en", () => I18N.applyDom(root));
    expect(b.textContent).toBe("Sign in");
    expect(inp.attrs).toEqual({ placeholder: "Search sessions", "aria-label": "Search sessions" });
    expect(p.kids[0]).toBe("The key is stored only in this server's ");
    expect(p.kids[1]).toBe(code); // the <code> element itself is kept
    expect(p.kids[2]).toStartWith(" file (mode 600)");
    I18N.applyDom(root); // back in ko
    expect([b.textContent, p.kids[0], p.kids[1]]).toEqual(["로그인", "키는 이 서버의 ", code]);
  });

  test("static: the dictionaries are content-hashed immutable assets, in load order, with the CSP; no placeholder left", () => {
    expect([placeholder("app.js"), placeholder("i18n/zh-CN.js")]).toEqual(["APP_JS", "I18N_ZH_CN_JS"]);
    const serve = loadStatic(join(ROOT, "public"));
    const get = (path: string, enc = "") => serve(new Request(`http://x${path}`, { headers: enc ? { "accept-encoding": enc } : {} }), path)!;
    return (async () => {
      const page = await get("/").text();
      expect(page).not.toMatch(/\{\{|\}\}/);
      const scriptsOf = (html: string) => [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]!);
      const orderOf = (html: string) => scriptsOf(html).map((u) => u.replace(/\.[0-9a-f]{12}\.js$/, ".js"));
      // (Stage 5.7t3, D309) the page carries one dictionary: the cookie's, else Accept-Language's, else ko; the meta
      // #i18n names all four (a later pick fetches one; Stage 8.8n: without a web build each whole, no -rest part)
      const pageFor = (headers: Record<string, string>) => serve(new Request("http://x/", { headers }), "/")!.text();
      const order = (l: string) => ["/assets/theme.js", `/assets/i18n/${l}.js`]; // (app.js went in Stage 8.8m, lib.js in 8.8o: the module bundle has web/lib and the page)
      expect(orderOf(page)).toEqual(order("ko"));
      expect(orderOf(await pageFor({ cookie: "piayn-lang=en" }))).toEqual(order("en"));
      expect(orderOf(await pageFor({ "accept-language": "zh-TW,zh;q=0.9" }))).toEqual(order("zh-CN"));
      const scripts = scriptsOf(page);
      const named = /<meta id="i18n" data-ko="([^"]+)" data-en="([^"]+)" data-ja="([^"]+)" data-zh-cn="([^"]+)">/.exec(page)!;
      expect(named.slice(1).map((u) => u.replace(/\.[0-9a-f]{12}\.js$/, ".js"))).toEqual(I18N_LOCALES.map((l) => `/assets/i18n/${l}.js`));
      for (const u of named.slice(1)) if (!scripts.includes(u)) scripts.push(u);
      for (const u of scripts) {
        const r = get(u, "gzip");
        expect([u, r.status, r.headers.get("content-type"), r.headers.get("cache-control"), r.headers.get("content-encoding")]).toEqual([u, 200, "text/javascript; charset=utf-8", "public, max-age=31536000, immutable", "gzip"]);
        expect(r.headers.get("content-security-policy")).toContain("script-src 'self'");
      }
      const ko = await get(scripts.find((u) => u.startsWith("/assets/i18n/ko."))!).text();
      expect(ko).toBe(await minifyScript(readFileSync(join(ROOT, "public/i18n/ko.js"), "utf8"))); // (Stage 5.7t1) printed without whitespace and comments
      expect(get("/assets/i18n/ko.js")).toBeUndefined(); // only hashed names are served
    })();
  });
});
