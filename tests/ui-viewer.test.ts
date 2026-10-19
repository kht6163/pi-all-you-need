// The file viewer in the web UI (Stage 2.4a): lib.js path helpers (looksLikePath, splitLine, fromBase, dirOf,
// viewerLang, viewUrl), inline code paths marked in rendered Markdown, the error texts, and source checks of
// index.html / app.js / app.css (the #viewer modal, the delegated click on #log, tool card paths). Browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };

// a minimal DOM for renderMarkdown (as tests/unit.test.ts)
class N { childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; dataset: Record<string, string> = {}; className = ""; data = "";
  constructor(public nodeName: string, text = "") { this.data = text; }
  appendChild(n: N) { n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ns: (N | string)[]) { for (const n of ns) this.appendChild(typeof n === "string" ? new N("#text", n) : n); }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener() {}
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.childNodes = []; this.append(String(v)); }
}
const doc = { createElement: (t: string) => new N(t.toUpperCase()), createElementNS: (_: string, t: string) => new N(t), createTextNode: (s: string) => new N("#text", s), createDocumentFragment: () => new N("#fragment") };
const codes = (n: N): N[] => (n.nodeName === "CODE" ? [n] : n.childNodes.flatMap(codes));

describe("file paths and the viewer (lib.js)", () => {
  test("looksLikePath: files and folders with an extension, common bare names, line suffixes; never URLs, commands, ~ or /", () => {
    const yes = ["src/app.ts", "./run.sh", "./run", "../x/y.md", "/etc/hosts", "/p/src/", "app.ts:42", "src/a.ts:10-20", "package.json", "README.md", "Makefile", "Dockerfile", ".gitignore", ".env.local", "docs/notes.weird", "@scope/pkg/index.js", "node.js"];
    const no = ["store.state", "https://x.com/a.ts", "http://a/b.md", "file:///etc/hosts", "npm install", "git status", "$ ls src", "/", "//", "~/x.md", "~", "a/b", "v1.2.3", "src/", "a b.ts", "x".repeat(298) + ".ts", "", "foo()", "a.ts:", "<b>.md"];
    for (const s of yes) expect([s, UI.looksLikePath(s)]).toEqual([s, true]);
    for (const s of no) expect([s, UI.looksLikePath(s)]).toEqual([s, false]);
    expect(UI.looksLikePath(undefined)).toBe(false);
  });
  test("splitLine, fromBase, dirOf, viewerLang, isMarkdown, viewUrl", () => {
    expect(UI.splitLine("src/a.ts:42")).toEqual({ path: "src/a.ts", line: 42 });
    expect(UI.splitLine("src/a.ts:4-9")).toEqual({ path: "src/a.ts", line: 4 });
    expect(UI.splitLine("src/a.ts")).toEqual({ path: "src/a.ts", line: 0 });
    expect(UI.splitLine(":5")).toEqual({ path: ":5", line: 0 });
    expect(UI.fromBase("/p/docs", "../src/a.ts")).toBe("/p/src/a.ts");
    expect(UI.fromBase("/p/docs", "./b.md")).toBe("/p/docs/b.md");
    expect(UI.fromBase("/p/docs", "/abs/c")).toBe("/abs/c");
    expect(UI.fromBase("/p", "../../../x")).toBe("/x"); // never above "/" (the server confines it anyway)
    expect(UI.fromBase("", "a/b")).toBe("a/b");
    expect([UI.dirOf("/p/src/a.ts"), UI.dirOf("/a"), UI.dirOf("/p/src")]).toEqual(["/p/src", "/", "/p"]);
    expect([UI.viewerLang("ts", "/p/a.ts"), UI.viewerLang("yml", "/p/a.yml"), UI.viewerLang("mts", "/p/a.mts"), UI.viewerLang("", "/p/Makefile"), UI.viewerLang("toString", "/p/x")]).toEqual(["js", "yaml", "js", "makefile", ""]);
    expect([UI.isMarkdown("md"), UI.isMarkdown("mdx"), UI.isMarkdown("txt")]).toEqual([true, true, false]);
    expect(UI.viewUrl("7", "src/a b&c.ts")).toBe("/api/sessions/7/view?path=src%2Fa%20b%26c.ts");
    expect(UI.viewUrl("7", "/p/x.png", true)).toBe("/api/sessions/7/raw?path=%2Fp%2Fx.png");
  });
  test("highlightFile: a viewed file past a chat block's caps is highlighted; past the viewer's budget, its first lines", () => {
    const line = "const a = 1; // c\n";
    const join = (segs: [string, string][]) => segs.map((x) => x[1]).join("");
    const mid = line.repeat(2000); // ~38 KB, 2000 lines: over HL_MAX_CHARS / HL_MAX_LINES
    expect(UI.highlight("ts", mid)).toBeNull();
    const m = UI.highlightFile("ts", mid) as [string, string][];
    expect(join(m)).toBe(mid);
    expect(m.filter(([c, t]) => c === "kw" && t === "const").length).toBe(2000);
    const big = line.repeat(6000); // over VIEW_HL_LINES: 5000 lines highlighted, the rest one plain segment
    const b = UI.highlightFile("ts", big) as [string, string][];
    expect(join(b)).toBe(big);
    expect(b.filter(([c, t]) => c === "kw" && t === "const").length).toBe(5000);
    expect(b[b.length - 1]).toEqual(["", "\n" + line.repeat(1000)]); // the last line's newline, then the rest
    const wide = ("const " + "x".repeat(93) + "\n").repeat(3000); // 300 KB, over VIEW_HL_CHARS: cut at a line end
    const w = UI.highlightFile("ts", wide) as [string, string][];
    expect([join(w), w.filter(([c, t]) => c === "kw" && t === "const").length]).toEqual([wide, 2000]);
    expect([UI.highlightFile("", mid), UI.highlightFile("nope", "x")]).toEqual([null, null]);
    expect(UI.highlightFile("ts", "let x")).toEqual(UI.highlight("ts", "let x"));
  });
  test("renderMarkdown: inline code that names a file gets data-path, role=button, tabindex, a title; code blocks and other code do not", () => {
    const blocks = UI.renderMarkdown(doc, "See `src/app.ts:12` and `npm test` and [`a.md`](https://e.com).\n\n```\nsrc/x.ts\n```");
    const c = blocks.flatMap(codes);
    const path = c.find((n: N) => n.textContent === "src/app.ts:12")!;
    expect(path.attrs).toEqual({ "data-path": "src/app.ts:12", role: "button", tabindex: "0", title: withLocale("ko", () => I18N.t("viewer.open", { path: "src/app.ts:12" })) });
    expect(c.find((n: N) => n.textContent === "npm test")!.attrs).toEqual({});
    // inside a link label the code is marked too, but app.js leaves a click in a link to the link
    expect(c.find((n: N) => n.textContent === "a.md")!.attrs["data-path"]).toBe("a.md");
    const fence = c.find((n: N) => n.textContent === "src/x.ts")!;
    expect(fence.attrs["data-path"]).toBeUndefined();
  });
  test("error texts: outside_project, no_such_file, bad_path in every locale", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const code of ["outside_project", "no_such_file", "bad_path"]) expect(UI.requestErrorText(code, "x")).not.toBe("x");
      expect(I18N.t("viewer.items", { count: 3 })).toContain("3");
    });
    expect(withLocale("en", () => UI.requestErrorText("outside_project", "x"))).toBe("This path is outside the project");
    expect(withLocale("en", () => I18N.t("viewer.items", { count: 1 }))).toBe("1 item");
  });
});

describe("the file viewer in the page (source checks)", () => {
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: #viewer is a modal outside #app with its controls", () => {
    const i = html.indexOf('<div id="viewer"');
    expect(i).toBeGreaterThan(html.indexOf('<div id="ctx-dialog"'));
    const d = html.slice(i, html.indexOf("<!-- dictionaries", i));
    expect(d).toContain('class="confirm viewer" hidden');
    expect(d).toContain('role="dialog" aria-modal="true" aria-labelledby="fv-title"');
    for (const id of ["fv-backdrop", "fv-panel", "fv-up", "fv-title", "fv-mode", "fv-copy", "fv-close", "fv-meta", "fv-body"]) expect(d).toContain(`id="${id}"`);
    for (const k of ["viewer.up", "viewer.copyPath", "viewer.close", "viewer.label"]) expect(d).toContain(`"${k}"`);
  });

  test("app.js: #log clicks and keys open paths, tool cards mark their path, the dialog closes on Esc / login and re-renders", () => {
    const click = app.slice(app.indexOf('$("log").addEventListener("click"'));
    expect(click.slice(0, 300)).toContain('const fp = e.target.closest("[data-path]");');
    expect(click.slice(0, 300)).toContain('if (fp && !fp.closest("a")) { openPathFrom(e, fp); return; }');
    const from = fn("openPathFrom");
    for (const s of ["e.preventDefault()", "sel.containsNode(p, true)", "splitLine(p.dataset.path)", "openFileViewer(path, line)"]) expect(from).toContain(s);
    expect(fn("fillTool")).toContain("if (PATH_TOOLS.has(item.name) && typeof a.path === \"string\" && a.path && !a.path.includes(\"\\n\")) markPath(target, a.path);");
    expect(fn("fillCall")).toContain("markPath(target, c.line > 1 ? `${c.path}:${c.line}` : c.path)"); // codemode.ts callPath: uncut
    expect(app).toContain('const PATH_TOOLS = new Set(["read", "write", "edit"]);');
    const open = fn("openFileViewer");
    for (const s of ['$("app").inert = true', "loadFileView(fv)", "closeMenu(false)"]) expect(open).toContain(s);
    expect(fn("loadFileView")).toContain("api(viewUrl(st.sid, st.path))");
    expect(fn("closeFileViewer")).toContain("syncInert()");
    const keys = app.slice(app.indexOf('$("viewer").addEventListener("keydown"'));
    expect(keys.slice(0, 300)).toMatch(/e\.key === "Escape" && !e\.isComposing\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeFileViewer\(\); \}/);
    const login = app.slice(app.indexOf("function showLogin()"), app.indexOf("\n", app.indexOf("function showLogin()")));
    expect(login.indexOf("closeFileViewer()")).toBeLessThan(login.indexOf('$("login").hidden = false'));
    expect(fn("relocalize")).toContain("renderFileViewer()");
    // the body: highlight / Markdown / the raw image route / folder entries carry absolute paths
    const body = fn("fileViewBody");
    for (const s of ["renderMarkdown(document, text, undefined, { image: (p) => viewUrl(fv.sid, fromBase(base, p), true) })", "highlightFile(viewerLang(v.lang, v.path), text)", "viewUrl(fv.sid, v.path, true)", "b.dataset.path = `${v.path.replace(/\\/+$/, \"\")}/${e.name}`"]) expect(body).toContain(s);
    expect(app).toContain("openFileViewer(fromBase(dirOf(fv.view.path), path), line)");
    // an entry whose name came masked (view.ts): disabled, no path to open
    expect(body).toContain('if (e.masked) { b.disabled = true; b.title = t("viewer.maskedName"); }');
    // Tab stays in the panel, links of a viewed Markdown file included; Back (hashchange) closes the viewer first
    expect(keys.slice(0, 600)).toContain('querySelectorAll("button, a[href], input, select, textarea, [tabindex]")');
    const hash = app.slice(app.indexOf('addEventListener("hashchange"'));
    expect(hash.slice(0, 200)).toContain("closeFileViewer();");
  });

  test("app.css: the panel, full screen on phones, path styling", () => {
    expect(css).toContain(".fv-panel{ width:min(960px, 100%); height:min(86vh, 100%);");
    expect(css).toMatch(/@media \(max-width: 599px\)\{\n  \.viewer\{ padding:0; \}\n  \.fv-panel\{ width:100%; height:100%;/);
    expect(css).toContain("code[data-path]{ cursor:pointer;");
    expect(css).toContain("padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }"); // notches
  });
});
