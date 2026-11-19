// The file viewer in the web UI (Stage 2.4a): lib.js path helpers (looksLikePath, splitLine, fromBase, dirOf,
// viewerLang, viewUrl), inline code paths marked in rendered Markdown, the error texts, and source checks of
// index.html / app.js / app.css (the #viewer modal, the delegated click on #log, tool card paths). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, overlayRegs, withLocale } from "./helpers/source.ts";
import { type FakeEl, type FakeNode, fakeDoc } from "./helpers/fakedom.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

// renderMarkdown renders into the shared fake DOM (tests/helpers/fakedom.ts)
const doc = fakeDoc;
const codes = (n: FakeNode): FakeEl[] => (n.nodeName === "CODE" ? [n as FakeEl] : n.childNodes.flatMap(codes));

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
    expect(UI.viewUrl("7", "/p/d.html", "html")).toBe("/api/sessions/7/html?path=%2Fp%2Fd.html"); // Stage 3.8o preview frame
    expect(UI.viewUrl("7", "/p/r #1.zip", "download")).toBe("/api/sessions/7/download?path=%2Fp%2Fr%20%231.zip"); // Stage 5.0p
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
    const path = c.find((n: FakeEl) => n.textContent === "src/app.ts:12")!;
    expect(path.attrs).toEqual({ "data-path": "src/app.ts:12", role: "button", tabindex: "0", title: withLocale("ko", () => I18N.t("viewer.open", { path: "src/app.ts:12" })) });
    expect(c.find((n: FakeEl) => n.textContent === "npm test")!.attrs).toEqual({});
    // inside a link label the code is marked too, but app.js leaves a click in a link to the link
    expect(c.find((n: FakeEl) => n.textContent === "a.md")!.attrs["data-path"]).toBe("a.md");
    const fence = c.find((n: FakeEl) => n.textContent === "src/x.ts")!;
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
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: #viewer is a modal outside #app with its controls", () => {
    const i = html.indexOf('<div id="viewer"');
    expect(i).toBeGreaterThan(html.indexOf('<div id="ctx-dialog"'));
    const d = html.slice(i, html.indexOf("<!-- dictionaries", i));
    expect(d).toContain('class="confirm viewer" hidden');
    expect(d).toContain('role="dialog" aria-modal="true" aria-labelledby="fv-title"');
    for (const id of ["fv-backdrop", "fv-panel", "fv-up", "fv-title", "fv-mode", "fv-copy", "fv-close", "fv-meta", "fv-body"]) expect(d).toContain(`id="${id}"`);
    // (Stage 5.0p, D269) Download: a link the browser downloads (no blob), hidden until a file that can be
    expect(d).toContain('<a id="fv-download" class="icon-btn" download hidden data-i18n-aria-label="viewer.download" data-i18n-title="viewer.download"><svg class="i"><use href="#i-download"/></svg></a>');
    const render = fnBody(app, "renderFileViewer");
    expect(render).toContain('dl.hidden = !(v && v.download);');
    expect(render).toContain('const href = viewUrl(fv.sid, v.path, "download");');
    expect(app).toContain('const r = await fetch(`${href}&check=1`, { credentials: "same-origin" });');
    expect(app).not.toMatch(/fv-download[^\n]*createObjectURL/);
    for (const k of ["viewer.up", "viewer.copyPath", "viewer.close", "viewer.label"]) expect(d).toContain(`"${k}"`);
  });

  test("app.js: #log clicks and keys open paths, tool cards mark their path, the dialog closes on Esc / login and re-renders", () => {
    const click = app.slice(app.indexOf('$("log").addEventListener("click"'));
    expect(click.slice(0, 300)).toContain('const fp = e.target.closest("[data-path]");');
    expect(click.slice(0, 300)).toContain('if (fp && !fp.closest("a")) { openPathFrom(e, fp); return; }');
    const from = fnBody(app, "openPathFrom");
    for (const s of ["e.preventDefault()", "sel.containsNode(p, true)", "splitLine(p.dataset.path)", "openFileViewer(path, line)"]) expect(from).toContain(s);
    expect(fnBody(app, "fillTool")).toContain("if (PATH_TOOLS.has(item.name) && typeof a.path === \"string\" && a.path && !a.path.includes(\"\\n\")) markPath(target, a.path);");
    expect(fnBody(app, "fillCall")).toContain("markPath(target, c.line > 1 ? `${c.path}:${c.line}` : c.path)"); // codemode.ts callPath: uncut
    expect(app).toContain('const PATH_TOOLS = new Set(["read", "write", "edit"]);');
    const open = fnBody(app, "openFileViewer");
    for (const s of ['$("app").inert = true', "loadFileView(fv)", 'App.closeOverlays("open:overlay");']) expect(open).toContain(s); // (the menus close: Stage 3.0s)
    expect(fnBody(app, "loadFileView")).toContain("api(viewUrl(st.sid, st.path))");
    expect(fnBody(app, "closeFileViewer")).toContain("syncInert()");
    const keys = app.slice(app.indexOf('$("viewer").addEventListener("keydown"'));
    expect(keys.slice(0, 300)).toMatch(/e\.key === "Escape" && !e\.isComposing\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeFileViewer\(\); \}/);
    // showLogin and a hash change close it (Stage 3.0s: its registration's occasions)
    expect(overlayRegs(app).find((r) => r.name === "viewer")).toMatchObject({ close: "closeFileViewer", closeOn: { login: 60, hashchange: 20 } });
    expect(hookFns(app, "relocalize")).toContain("renderFileViewer");
    // the body: highlight / Markdown / the raw image route / folder entries carry absolute paths
    const body = fnBody(app, "fileViewBody");
    for (const s of ["renderMarkdown(document, text, undefined, { image: (p) => viewUrl(fv.sid, fromBase(base, p), true) })", "highlightFile(viewerLang(v.lang, v.path), text)", "viewUrl(fv.sid, v.path, true)", "b.dataset.path = `${v.path.replace(/\\/+$/, \"\")}/${e.name}`"]) expect(body).toContain(s);
    expect(app).toContain("openFileViewer(fromBase(dirOf(fv.view.path), path), line)");
    // (Stage 4.7w, D233) the image's error and a frame /view did not read ask the route why: the access codes as text
    expect(body).toContain("const code = await fvFailCode(img.src);");
    expect(body).toContain('if (v.kind === "text") frame.src = src;\n    else fvFailCode(`${src}&check=1`).then((code) => {');
    expect(app).toContain('const FV_ACCESS = new Set(["file_no_access", "folder_no_access"]);');
    // an entry whose name came masked (view.ts): disabled, no path to open
    expect(body).toContain('if (e.masked) { b.disabled = true; b.title = t("viewer.maskedName"); }');
    // Tab stays in the panel, links of a viewed Markdown file included; Back (hashchange) closes the viewer first
    expect(keys.slice(0, 600)).toContain('querySelectorAll("button, a[href], input, select, textarea, [tabindex]")');
    const hash = app.slice(app.indexOf('addEventListener("hashchange"'));
    expect(hash.slice(0, 200)).toContain('App.closeOverlays("hashchange");');
  });

  test("app.css: the panel, full screen on phones, path styling", () => {
    expect(css).toContain(".fv-panel{ width:min(960px, 100%); height:min(86vh, 100%);");
    expect(css).toMatch(/@media \(max-width: 599px\)\{\n  \.viewer\{ padding:0; \}\n  \.fv-panel\{ width:100%; height:100%;/);
    expect(css).toContain("code[data-path]{ cursor:pointer;");
    expect(css).toContain("padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }"); // notches
  });
});
