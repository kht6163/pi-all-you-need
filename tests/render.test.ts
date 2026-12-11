// Stage 4.7p (D228): math and Mermaid diagrams in answers. Where math starts and ends (public/lib.d/math.js through
// loadLib: pandoc's rules, so prices and shell variables stay text; pi-pocket's cases), what renderMarkdown marks for
// web/features/rich/render.ts (math nodes showing their source, a closed ```mermaid / ```math fence only), the files piayn
// serves under /vendor/ (src/vendor.ts: KaTeX, Mermaid without the elk chunk, the render frame with its own CSP, any
// Origin, GET/HEAD only) and the licenses of everything shipped to the browser (the page code: tests/web-rich.test.tsx).
// Run: bun test tests/render.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { join } from "node:path";
import { SECURITY_HEADERS } from "../src/static.ts";
import { EXCLUDED_CHUNK, FRAME_CSP, loadVendor, VENDOR_PUBLIC, vendorPackages } from "../src/vendor.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { MD_LINEAR } from "./helpers/markdown-cases.ts";
import { fakeDoc, ser } from "./helpers/fakedom.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { loadLib } from "./helpers/source.ts";

cleanEnv();
const UI = loadLib();
const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
const at = (s: string, i = 0) => UI.mathAt(s, i, {});

describe("lib.d/math.js: where math starts and ends", () => {
  test("$…$: pandoc's rules (no space inside the delimiters, no letter or digit after the closing one, \\$ never closes, one paragraph)", () => {
    expect(at("$x^2$ rest")).toEqual({ raw: "$x^2$", text: "x^2", display: false });
    expect(at("$a\\$b$")).toEqual({ raw: "$a\\$b$", text: "a\\$b", display: false });
    for (const s of ["$5 and $10", "$5 and $10 or $x$", "$ x$", "$x $", "$x\n\ny$", "$HOME/bin:$PATH", '$value" and "$type"', "$x$é", "$$", "$", "$x"]) expect([s, at(s)]).toEqual([s, null]);
    expect(at(`$${"x".repeat(UI.MATH_LIMIT + 1)}$`)).toBe(null);
    for (const s of ["$a+b$", "$x$, and", "$y$)", "$z$为实数", "$x$です", "$x$\nnext"]) expect([s, !!at(s)]).toEqual([s, true]);
  });
  test("$$…$$ in a line is display math; \\(…\\) and \\[…\\]; an unclosed one is text", () => {
    expect(at("$$x=1$$ after")).toEqual({ raw: "$$x=1$$", text: "x=1", display: true });
    expect(at("$$a $ b$$")).toEqual({ raw: "$$a $ b$$", text: "a $ b", display: true });
    expect(at("$$ x$$")).toBe(null); // (as $…$: no space after the opening delimiter)
    expect(at("\\(a_b\\) c")).toEqual({ raw: "\\(a_b\\)", text: "a_b", display: false });
    expect(at("\\[ \\sum x \\]")).toEqual({ raw: "\\[ \\sum x \\]", text: "\\sum x", display: true });
    for (const s of ["$$x", "\\(x", "\\( \\)", "\\(a\n\nb\\)", "$$ $$", "\\x"]) expect([s, at(s)]).toEqual([s, null]);
    expect(at("a $x$", 2)).toEqual({ raw: "$x$", text: "x", display: false });
  });
  test("blockMath: $$ or \\[ lines of their own, or one line; closed only; at the start of a line", () => {
    expect(UI.blockMath(["$$", "x+y", "$$", "rest"], 0)).toEqual({ end: 3, text: "x+y" });
    expect(UI.blockMath(["  $$x=1$$  "], 0)).toEqual({ end: 1, text: "x=1" });
    expect(UI.blockMath(["\\[", "a", "b", "\\]"], 0)).toEqual({ end: 4, text: "a\nb" });
    expect(UI.blockMath(["\\[ q \\]"], 0)).toEqual({ end: 1, text: "q" });
    for (const lines of [["$$", "x"], ["$$", "$$"], ["echo $$ is the PID"], ["$$$x$$$"], ["    $$x$$"], ["\\[", "x", "$$"]]) expect([lines, UI.blockMath(lines, 0)]).toEqual([lines, null]);
    expect(UI.blockMath(["$$", "x".repeat(UI.MATH_LIMIT + 1), "$$"], 0)).toBe(null);
  });
  test("renderKind: mermaid and math fences (any case), nothing else", () => {
    expect(["mermaid", "Mermaid", "math", "MATH", "latex", "tex", "", "js"].map((l) => UI.renderKind(l))).toEqual(["mermaid", "mermaid", "math", "math", "", "", "", ""]);
  });
  test("many unclosed \\( and \\[, lines of $ amounts render (their time: tests/timing.serial.test.ts, Stage 4.8g)", () => {
    for (const name of ["\\( x 200K", "\\[a x 100K", "$5 x 200K", "$a x 200K", "$$a$ x 50K"]) {
      const text = MD_LINEAR[name]!();
      expect([name, UI.renderMarkdown(fakeDoc, text).map((n: any) => n.textContent).join("").length > 0]).toEqual([name, true]);
    }
  });
});

describe("renderMarkdown: what render.js draws", () => {
  test("math shows its source in .md-math[data-tex] (display: data-display), inline and on lines of its own", () => {
    expect(md("a $x^2$ b")).toBe('<p>a <span data-tex="x^2" class="md-math">$x^2$</span> b</p>');
    expect(md("\\(a\\) and \\[b\\]")).toBe('<p><span data-tex="a" class="md-math">\\(a\\)</span> and <span data-tex="b" data-display="1" class="md-math md-math-display">\\[b\\]</span></p>');
    expect(md("$$\nx\n$$\nafter")).toBe('<div data-tex="x" data-display="1" class="md-math md-math-display">$$\nx\n$$</div><p>after</p>');
    expect(md("- item $y$")).toContain('<li>item <span data-tex="y" class="md-math">$y$</span></li>');
  });
  test("not math: prices, \\$, code spans and code blocks, an unclosed $$ (still streaming)", () => {
    expect(md("$5 and $10")).toBe("<p>$5 and $10</p>");
    expect(md("\\$x$ y")).toBe("<p>$x$ y</p>");
    expect(md("`$x$` and `\\(y\\)`")).toBe("<p><code>$x$</code> and <code>\\(y\\)</code></p>");
    expect(md("```sh\necho $x$\n```")).not.toContain("md-math");
    expect(md("$$\nx^2")).not.toContain("md-math");
  });
  test("a ```mermaid / ```math fence is marked data-render once closed; while it streams it is a plain code block", () => {
    expect(md("```mermaid\ngraph TD\nA-->B\n```")).toContain('<div data-render="mermaid" class="codeblock">');
    expect(md("```math\nE=mc^2\n```")).toContain('<div data-render="math" class="codeblock">');
    expect(md("```mermaid\ngraph TD\nA-->B")).not.toContain("data-render");
    expect(md("```js\nx\n```")).not.toContain("data-render");
    // the code block keeps the source (its Copy copies it)
    expect(md("```mermaid\nA-->B\n```")).toContain("<pre><code>A-->B</code></pre>");
  });
});

describe("served under /vendor/ (src/vendor.ts)", () => {
  const serve = loadVendor(join(ROOT, "public"));
  const get = (p: string, init: RequestInit = {}) => serve(new Request(`http://x${p}`, init), p);
  test("KaTeX (script, stylesheet, woff2 fonts), Mermaid's ESM build, the render frame; nothing else, GET/HEAD only", async () => {
    const js = get("/vendor/katex/katex.min.js")!;
    expect([js.status, js.headers.get("content-type"), js.headers.get("access-control-allow-origin"), js.headers.get("content-security-policy")]).toEqual([200, "text/javascript; charset=utf-8", "*", SECURITY_HEADERS["content-security-policy"]]);
    expect(await js.text()).toBe(readFileSync(join(ROOT, "node_modules/katex/dist/katex.min.js"), "utf8"));
    const css = get("/vendor/katex/katex.min.css")!;
    expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
    const fonts = [...new Set([...(await css.text()).matchAll(/url\(fonts\/([^)]+\.woff2)\)/g)].map((m) => m[1]!))];
    expect(fonts.length).toBeGreaterThan(10);
    for (const f of fonts) expect([f, get(`/vendor/katex/fonts/${f}`)?.headers.get("content-type")]).toEqual([f, "font/woff2"]);
    expect(get("/vendor/mermaid/mermaid.esm.min.mjs")!.status).toBe(200);
    const head = get("/vendor/katex/katex.min.js", { method: "HEAD" })!;
    expect([head.status, await head.text()]).toEqual([200, ""]);
    for (const p of ["/vendor/katex/katex.js", "/vendor/katex/fonts/KaTeX_Main-Regular.ttf", "/vendor/mermaid/mermaid.min.js", "/vendor/mermaid/../../package.json", "/vendor/", "/vendor/render/", "/vendor/mermaid/chunks/mermaid.esm.min/x.mjs.map"]) expect([p, get(p)]).toEqual([p, undefined]);
    expect(get("/vendor/katex/katex.min.js", { method: "POST" })).toBeUndefined();
    expect(get("/assets/app.js")).toBeUndefined();
  });
  test("gzip when asked (not for fonts), ETag and 304", () => {
    const gz = get("/vendor/katex/katex.min.js", { headers: { "accept-encoding": "gzip, br" } })!;
    expect([gz.headers.get("content-encoding"), gz.headers.get("vary")]).toEqual(["gzip", "Accept-Encoding"]);
    expect(get("/vendor/katex/fonts/KaTeX_Main-Regular.woff2", { headers: { "accept-encoding": "gzip" } })!.headers.get("content-encoding")).toBe(null);
    const etag = get("/vendor/katex/katex.min.css")!.headers.get("etag")!;
    expect(get("/vendor/katex/katex.min.css", { headers: { "if-none-match": etag } })!.status).toBe(304);
  });
  test("the render frame: its own CSP (Mermaid's inline styles, no connections, framed only by piayn), no X-Frame-Options", async () => {
    expect(VENDOR_PUBLIC).toEqual(["render/frame.html", "render/frame.js"]);
    const html = get("/vendor/render/frame.html")!;
    expect([html.headers.get("content-security-policy"), html.headers.get("x-frame-options"), html.headers.get("content-type")]).toEqual([FRAME_CSP, null, "text/html; charset=utf-8"]);
    for (const d of ["default-src 'none'", "script-src 'self'", "connect-src 'none'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'"]) expect(FRAME_CSP).toContain(d);
    expect(FRAME_CSP).not.toMatch(/script-src[^;]*'unsafe/);
    expect(await html.text()).toContain('<script type="module" src="/vendor/render/frame.js"></script>');
    const js = get("/vendor/render/frame.js")!;
    expect([js.headers.get("access-control-allow-origin"), js.headers.get("x-frame-options")]).toEqual(["*", "DENY"]);
  });
  test("Mermaid's elk chunk (elkjs, EPL-2.0) is a module that throws, never the file; the frame sets dagre, strict, no HTML labels", async () => {
    const dir = join(ROOT, "node_modules/mermaid/dist/chunks/mermaid.esm.min");
    const elk = await Array.fromAsync(new Bun.Glob("elk-*.mjs").scan(dir));
    expect(elk.length).toBeGreaterThan(0);
    for (const f of elk) expect(await get(`/vendor/mermaid/chunks/mermaid.esm.min/${f}`)!.text()).toBe(EXCLUDED_CHUNK);
    // (Stage 11.7g, D585) the frame's Mermaid settings and its message guard, parsed (the frame runs only in a sandboxed
    // iframe in Chrome: tests/e2e.d/render.ts): the literal settings given to mermaid.initialize, and a message not from
    // the parent page dropped first thing
    const sf = ts.createSourceFile("frame.js", readFileSync(join(ROOT, "public/render/frame.js"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const value = (n: ts.Node): unknown =>
      ts.isObjectLiteralExpression(n) ? Object.fromEntries(n.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(sf), value(p.initializer)]))
      : ts.isStringLiteral(n) ? n.text : n.kind === ts.SyntaxKind.TrueKeyword ? true : n.kind === ts.SyntaxKind.FalseKeyword ? false : ts.isNumericLiteral(n) ? Number(n.text) : undefined;
    const settings: unknown[] = [];
    let guard = 0;
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.getText(sf) === "mermaid.initialize" && n.arguments[0]) settings.push(value(n.arguments[0]));
      if (ts.isIfStatement(n) && ts.isReturnStatement(n.thenStatement) && ts.isBinaryExpression(n.expression) && n.expression.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
        && n.expression.left.getText(sf) === "ev.source" && n.expression.right.getText(sf) === "window.parent") guard++;
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(settings).toEqual([expect.objectContaining({ securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false }, layout: "dagre", state: { layout: "dagre" } })]);
    expect(guard).toBe(1);
  });
  test("licenses: every package shipped to the browser is MIT, ISC, BSD, Apache-2.0, Unlicense or offers one; katex and mermaid pinned", async () => {
    const ok = /^(MIT|ISC|BSD-[23]-Clause|Apache-2\.0|Unlicense|0BSD)$/;
    const pkgs = vendorPackages();
    expect(pkgs.map((p) => p.name)).toEqual(expect.arrayContaining(["katex", "mermaid", "dompurify", "d3", "khroma"]));
    expect(pkgs.map((p) => p.name)).not.toContain("elkjs");
    for (const p of pkgs) {
      // no "license" field: the package's own license file (khroma: MIT)
      const lic = p.license || (/^\s*(The )?MIT License/i.test(readFileSync(join(p.dir, "license"), "utf8")) ? "MIT" : "?");
      const choices = lic.replace(/^\(|\)$/g, "").split(/\s+OR\s+/);
      expect([p.name, choices.some((c) => ok.test(c)), /GPL/i.test(lic)]).toEqual([p.name, true, false]);
    }
    const deps = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).dependencies;
    expect([deps.katex, deps.mermaid].every((v: string) => /^\d+\.\d+\.\d+$/.test(v))).toBe(true);
    const notices = await get("/vendor/NOTICES.txt")!.text();
    expect([notices.includes("== katex "), notices.includes("== mermaid "), notices.includes("elkjs")]).toEqual([true, true, false]);
  });
});

describe("through the server: before the Origin check, after the Host check", () => {
  let srv: Srv;
  // (Stage 5.8f) the server stops before tmpHome's afterAll removes its home (called in the beforeAll, its afterAll ran as
  // soon as that hook ended)
  afterAll(async () => { await srv?.stop(); });
  const home = tmpHome("piayn-render-");
  beforeAll(async () => { srv = await startServer({ home }); }, 40_000);
  test("the frame's module scripts come with Origin: null; the API still refuses it; a wrong Host is refused", async () => {
    const r = await fetch(`${srv.base}/vendor/mermaid/mermaid.esm.min.mjs`, { headers: { origin: "null" } });
    expect([r.status, r.headers.get("access-control-allow-origin")]).toEqual([200, "*"]);
    await r.arrayBuffer();
    expect((await fetch(`${srv.base}/api/sessions`, { headers: { origin: "null" } })).status).toBe(403);
    expect((await fetch(`${srv.base}/vendor/render/frame.html`, { headers: { host: "evil.example" } })).status).toBe(421);
    const page = await fetch(`${srv.base}/`);
    expect(page.headers.get("content-security-policy")).toBe(SECURITY_HEADERS["content-security-policy"]); // (unchanged)
    await page.text();
    expect((await fetch(`${srv.base}/vendor/nope.js`)).status).toBe(404);
  });
});

// (the page code, app.d/render.js until Stage 8.6k: web/features/rich/render.ts — what it does and its security lines:
// tests/web-rich.test.tsx)
