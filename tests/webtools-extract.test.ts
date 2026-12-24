// web_fetch's extraction (Stage 12.4g, D637; design §3.4, §3.5, §5): HTML → Markdown (src/webtools/html.ts, the worker
// of src/webtools/extract.ts and its plain-text fallback), the kinds and charsets, "the body is empty" (needsRender's
// rules, each with a page that is not), the parts (a code block cut in two), and the cache (TTL, LRU, repeated failures).
import { describe, expect, spyOn, test } from "bun:test";
import { cleanEnv } from "./helpers/env.ts";
import { htmlToMarkdown } from "../src/webtools/html.ts";
import { contentKind, cutPart, decodeText, extractHtml, extractPdf, extractWorkers, needsRender, pageStats, plainTextOf } from "../src/webtools/extract.ts";
import { WebCache } from "../src/webtools/cache.ts";

cleanEnv();
const BASE = "https://docs.example.com/guide/start";
const words = (n: number) => "Lorem ipsum dolor sit amet. ".repeat(n);

/**
 * `f` with a worker that never gets its message, so only the time limit can end the call. (Stage 13.2y) A limit of 0
 * alone raced the warm worker: with the main thread held a moment after the message (a busy macOS CI runner) its answer
 * came first, 60 times of 60 with a hold of 30 ms.
 */
async function unanswered<T>(f: () => Promise<T>): Promise<T> {
  const post = spyOn(Worker.prototype, "postMessage").mockImplementation(() => {});
  try { return await f(); } finally { post.mockRestore(); }
}

describe("web_fetch extraction (Stage 12.4g, D637)", () => {
  test("an article: heading, fenced code with its language, a GFM table, absolute links and images; scripts, script links and chrome dropped", () => {
    const html = `<html><head><title>Start</title><base href="/base/"></head><body><nav>Menu Menu Menu</nav><article><h1>Start here</h1>
      <p>${words(30)}<a href="../other">other</a>, <a href="javascript:alert(1)">run</a>, <a href="#top">top</a>, <img src="pic.png" alt="A pic"><img src="x.png"></p>
      <pre class="highlight"><code class="language-ts"><span class="lineno">1</span>const a = 1;\nconst b = \`x\`;</code></pre>
      <table><thead><tr><th>k</th><th>v</th></tr></thead><tbody><tr><td>a</td><td>~~1~~</td></tr></tbody></table>
      <script>steal()</script><p style="display:none">hidden text</p></article><footer>Footer</footer></body></html>`;
    const p = htmlToMarkdown(html, BASE);
    expect(p.how).toBe("readability");
    expect(p.title).toBe("Start");
    expect(p.markdown).toContain("```ts\nconst a = 1;\nconst b = `x`;\n```");
    expect(p.markdown).toMatch(/\| k +\| v +\|\n\| -+ \| -+ \|\n\| a +\| ~~1~~ \|/);
    expect(p.markdown).toContain("[other](https://docs.example.com/other)");
    expect(p.markdown).toContain("![A pic](https://docs.example.com/base/pic.png)");
    expect(p.markdown).not.toContain("x.png");
    expect(p.markdown).not.toMatch(/javascript:|steal|hidden text|Menu Menu|Footer|\(#top\)/);
    expect(p.markdown).toMatch(/, run, top, /);
  });

  test("Readability finds nothing: the longest main, else the body less its chrome; the plain-text fallback keeps blocks apart", async () => {
    const page = `<html><body><nav>${words(5)}</nav><div><span>${words(60)}</span></div><footer>FOOT</footer></body></html>`;
    const p = htmlToMarkdown(page, BASE);
    expect(p.markdown).toContain("Lorem ipsum");
    expect(p.markdown).not.toContain("FOOT");
    const plain = await plainTextOf("<html><head><style>x{}</style></head><body><h2>Head</h2><p>one</p><p>two</p><script>no()</script></body></html>");
    expect(plain).toBe("## Head\none\ntwo");
  });

  test("a worker extracts; past its time the worker ends and the plain text is given", async () => {
    const html = `<html><body><article><h1>T</h1><p>${words(40)}</p></article></body></html>`;
    const ok = await extractHtml(html, BASE);
    expect(ok.plain).toBeUndefined();
    expect(ok.markdown).toContain("Lorem ipsum");
    expect(extractWorkers()).toBe(1);
    const cut = await unanswered(() => extractHtml(html, BASE, 0));
    expect(cut.plain).toBe(true);
    expect(cut.markdown).toStartWith("# T\nLorem ipsum");
    expect(extractWorkers()).toBe(0);
  });

  test("(12.4j) a PDF in the worker: a heading per page and a part ends at a page; the page cap; no text, broken, past its time", async () => {
    const pdf = new Uint8Array(await Bun.file(`${import.meta.dir}/fixtures/webtools/text-3-pages.pdf`).arrayBuffer());
    const r = await extractPdf(pdf);
    if ("failed" in r) throw new Error(r.failed);
    expect(r).toMatchObject({ title: "Fixture Guide", pages: 3, read: 3, notes: [] });
    expect(r.markdown).toStartWith("## Page 1\n\nFixture guide\nPage one says hello from the first page.\n\n## Page 2\n\n");
    expect(r.markdown).toEndWith("## Page 3\n\nThird page\nThe last page ends the fixture.");
    expect(cutPart(r.markdown, 0, 100, 100).text).toEndWith("first page.");
    expect(pdf[0]).toBe(0x25); // (the caller's bytes are not taken: a copy went to the worker)
    const two = await extractPdf(pdf, undefined, 2);
    expect(two).toMatchObject({ pages: 3, read: 2, notes: ["Read the first 2 of 3 pages."] });
    const scan = new Uint8Array(await Bun.file(`${import.meta.dir}/fixtures/webtools/scan-no-text.pdf`).arrayBuffer());
    expect(await extractPdf(scan)).toEqual({ failed: "no-text", pages: 2 });
    expect(await extractPdf(new TextEncoder().encode("%PDF-1.7 not really"))).toEqual({ failed: "broken", why: expect.stringContaining("Invalid PDF") });
    expect(await unanswered(() => extractPdf(pdf, 0))).toEqual({ failed: "timeout" });
  });

  test("kinds and charsets: by Content-Type, else sniffed; the header's charset, then <meta charset>, then UTF-8", () => {
    const b = (s: string) => new TextEncoder().encode(s);
    expect(contentKind("text/markdown; charset=utf-8", b("#"))).toBe("markdown");
    expect(contentKind("application/ld+json", b("{}"))).toBe("json");
    expect(contentKind("application/rss+xml", b("<rss/>"))).toBe("xml");
    expect(contentKind("text/csv", b("a,b"))).toBe("text");
    expect(contentKind("image/png", b("x"))).toBe("binary");
    expect(contentKind(null, b("%PDF-1.4"))).toBe("pdf");
    expect(contentKind("application/octet-stream", b(" <!DOCTYPE html><p>"))).toBe("html");
    expect(contentKind(null, new Uint8Array([1, 2, 3]))).toBe("binary");
    expect(contentKind(null, b("hello"))).toBe("text");
    const euc = new Uint8Array([...b('<meta charset="euc-kr">'), 0xc7, 0xd1]);
    expect(decodeText(euc, "text/html", true)).toEndWith("한");
    expect(decodeText(new Uint8Array([0xc7, 0xd1]), "text/plain; charset=nonsense")).toBe("\uFFFD\uFFFD".slice(0, decodeText(new Uint8Array([0xc7, 0xd1]), "text/plain; charset=nonsense").length));
    expect(decodeText(b("a\u0000b"), "text/plain")).toBe("ab");
  });

  test("the body is empty (design §3.5): each rule with a page that meets it and one that does not", async () => {
    const st = (html: string) => pageStats(html);
    const plainPage = await st(`<html><body><p>${words(100)}</p></body></html>`);
    expect(needsRender(plainPage, 2800, 200)).toEqual({ render: false });
    // 2: little text and a script
    expect(needsRender(await st(`<html><body><p>Hi</p><script>a()</script></body></html>`), 2, 200)).toEqual({ render: true, why: "little text and scripts" });
    expect(needsRender(await st(`<html><body><p>Hi</p></body></html>`), 2, 200)).toEqual({ render: false });
    // 3: an empty app root (not when it has content)
    const empty = await st(`<html><body><div id="root"></div><p>${words(20)}</p></body></html>`);
    expect(empty.emptyAppRoot).toBe(true);
    expect(needsRender(empty, 560, 200)).toEqual({ render: true, why: "an empty app root" });
    expect((await st(`<html><body><div id="root"><p>x</p></div></body></html>`)).emptyAppRoot).toBe(false);
    expect((await st(`<html><body><div id="app">text</div></body></html>`)).emptyAppRoot).toBe(false);
    // (Stage 13.1m) roots in roots: only the one with nothing in it counts; one closed leaves those around it as they were
    for (const [html, want] of [
      [`<div id="root"><div id="app"></div></div>`, true], [`<div id="root"><div id="app">x</div></div>`, false],
      [`<div id="root"><div id="app">x</div> </div><app-root> </app-root>`, true], [`<div id="root">x<div id="app"><b></b></div></div>`, false],
      [`<div id="root"><script>a()</script></div>`, false], [`<div id="root">`, false],
    ] as const) expect([html, (await st(html)).emptyAppRoot]).toEqual([html, want]);
    // a page of nested roots only: 24 s of the main thread at this size when each element went through every open root
    expect((await st("<p id=app>".repeat(200_000))).emptyAppRoot).toBe(false);
    // 4: a <noscript> asking for JavaScript
    const ns = await st(`<html><body><noscript>Please enable JavaScript to continue.</noscript><p>${words(20)}</p></body></html>`);
    expect(needsRender(ns, 560, 200)).toEqual({ render: true, why: "the page asks for JavaScript" });
    expect(needsRender(ns, 5000, 200)).toEqual({ render: false });
    // 5 (revision 1): a bot check (403/503 with the header, the title or Cloudflare's script): never rendered, said
    const ch = await st(`<html><head><title>Just a moment...</title></head><body><p>${words(20)}</p></body></html>`);
    expect(needsRender(ch, 560, 503)).toEqual({ render: false, why: "a bot check", challenge: true });
    expect(needsRender(ch, 560, 200)).toEqual({ render: false });
    const cf = await st(`<html><body><p>${words(20)}</p><script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script></body></html>`);
    expect(needsRender(cf, 5000, 403)).toEqual({ render: false, why: "a bot check", challenge: true });
    expect(needsRender(plainPage, 2800, 403, new Headers({ "cf-mitigated": "challenge" }))).toEqual({ render: false, why: "a bot check", challenge: true });
    // 6: a large app shell (mostly script bytes)
    const shell = await st(`<html><body><p>${words(20)}</p><script>${"x".repeat(80 * 1024)}</script></body></html>`);
    expect(shell.scriptBytes).toBe(80 * 1024);
    expect(needsRender(shell, 400, 200)).toEqual({ render: true, why: "an app shell" });
    expect(needsRender(shell, 5000, 200)).toEqual({ render: false });
    // the visible text leaves out scripts, styles, noscript and the head
    expect((await st(`<html><head><title>T</title><style>.a{}</style></head><body>ab<script>xyz</script></body></html>`)).visibleChars).toBe(2);
  });

  test("parts: the end moves back to an empty line or a heading; a code block cut in two is closed and opened again", () => {
    const md = `# A\n\n${"a ".repeat(200)}\n\n## B\n\n${"b ".repeat(200)}`;
    const p = cutPart(md, 0, 700);
    expect(md.slice(p.end)).toStartWith("## B");
    expect(p.text).toEndWith("a");
    const code = `intro\n\n\`\`\`ts\n${Array.from({ length: 300 }, (_, i) => `line${i}`).join("\n")}\n\`\`\`\n\nafter`;
    const one = cutPart(code, 0, 200, 50);
    expect(one.end).toBe(code.indexOf("```ts")); // before the block, which starts in this part
    const two = cutPart(code, one.end, 1000, 50);
    expect(two.text).toStartWith("```ts\nline0");
    expect(two.text).toEndWith("\n```");
    const three = cutPart(code, two.end, 1000, 50);
    expect(three.text).toStartWith("(continued code block)\n```ts\nline");
    const whole = cutPart(code, 0, 1_000_000);
    expect([whole.text, whole.end]).toEqual([code, code.length]);
    expect(cutPart(code, code.length + 5, 100)).toMatchObject({ start: code.length, end: code.length, text: "" });
  });

  test("the cache: fresh for 15 minutes, aliases, least recently used out past the total, too large not kept; a failure three times", () => {
    let now = 0;
    const c = new WebCache<{ markdown: string }>(() => now, { cacheMs: 1000, cacheChars: 10, entryChars: 6, failRepeat: 3, failWindowMs: 100 });
    c.set("a", { markdown: "aaaa" }, ["a2"]);
    expect(c.get("a2")?.markdown).toBe("aaaa");
    c.set("b", { markdown: "bbbb" });
    expect(c.get("a")?.markdown).toBe("aaaa"); // a is now the most recent
    c.set("c", { markdown: "cccc" });
    expect([c.get("b"), c.get("a")?.markdown, c.get("c")?.markdown]).toEqual([undefined, "aaaa", "cccc"]);
    c.set("big", { markdown: "1234567" });
    expect(c.get("big")).toBeUndefined();
    now = 1001;
    expect([c.get("a"), c.get("a2"), c.chars]).toEqual([undefined, undefined, 4]);
    c.failed("u", "boom"); c.failed("u", "boom");
    expect(c.repeatedFailure("u")).toBeUndefined();
    c.failed("u", "boom");
    expect(c.repeatedFailure("u")).toBe("boom");
    now += 101;
    expect(c.repeatedFailure("u")).toBeUndefined();
  });
});
