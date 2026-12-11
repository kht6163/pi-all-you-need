// The file viewer in the web UI (Stage 2.4a): lib.js path helpers (looksLikePath, splitLine, fromBase, dirOf,
// viewerLang, viewUrl), inline code paths marked in rendered Markdown, the error texts, and source checks of app.js /
// app.d/file-paths.js / app.css (the delegated click on #log, tool card paths, the CSS). The viewer itself is React
// since Stage 8.3d: tests/web-viewer.test.tsx. Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale, itemsSource } from "./helpers/source.ts";
import { decls } from "./helpers/sheet.ts";
import { fileNode } from "./helpers/fn-ast.ts";
import ts from "typescript";
import { type FakeEl, type FakeNode, fakeDoc } from "./helpers/fakedom.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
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
  test("looksLikePath (Stage 9.5b, pi-pocket #485): spaced and bracketed names, relative folders, any script's letters; sentences, URLs and command lines stay code", () => {
    const yes = [
      // spaces (a path with a /, ending in an extension or a folder's /)
      "./Q2 review/Site visit.md", "./Q2 review/plan/", "reports/Q2 review/plan/", "/home/u/My Docs/a.md", "./a b/c.md", "reports/v1.0 review/plan.md", "docs/Q&A (draft), v2.md", "notes/a b.md:12",
      // a relative folder; brackets of a route folder
      "reports/2026/", "src/(group)/page.tsx", "app/(auth)/login/page.tsx",
      // Korean and other scripts' letters and digits
      "docs/회의록.md", "회의록.md", "notes/메모 1.md", "문서/한글 폴더/", "./자료/보고서.pdf", "/home/u/문서/a.md", "docs/café.md", "src/日本語/ファイル.ts:3", "docs/２０２６/a.md",
    ];
    const no = [
      // sentences, in any script
      "see the notes", "this is a test.", "파일을 확인하세요.", "한글 문장입니다", "참고: docs/a.md", "see docs/a.md now", "파일.txt를", "입력/출력", "예/아니오.", "버전 2.0", "3.14", "and/or",
      // URLs
      "https://x.com/a b.md", "http://a/문서.md", "file:///etc/a b.md", "mailto:a@b.md",
      // command lines (pi-pocket a4df0357, c57b5884)
      "npm run build", "/compact keep the plan", "node --check web/app.js", "git diff src/app.ts", "/model openai/gpt-5", "./scripts/run.sh prod", "/usr/bin/env node", "src/a.ts and src/b.ts", "/etc/hosts (read-only)", "cat docs/회의록.md", "rm -rf 자료/",
      // home stays out (the viewer opens the project's files); a lone name with spaces; code with brackets
      "~/Site visit.md", "~/문서.md", "Site visit.md", "한글 이름.md", "foo()", "fn(src/a.ts)", "(src/a.ts)", "a.ts,b.ts", "src/", "자료/",
    ];
    for (const s of yes) expect([s, UI.looksLikePath(s)]).toEqual([s, true]);
    for (const s of no) expect([s, UI.looksLikePath(s)]).toEqual([s, false]);
    // a link's target is a path already: a spaced first name, a command-like target
    for (const s of ["Q2 review/Site visit.md", "My Docs/a b.md", "a b/c d/", "./run.sh prod/x.md"]) expect([s, UI.looksLikePath(s), UI.looksLikePath(s, true)]).toEqual([s, false, true]);
    // 300 characters of spaced names: decided at once
    const t0 = performance.now();
    for (const s of [`${"a ".repeat(149)}b`, `x/${"a ".repeat(148)}`, `${"가/".repeat(150)}`]) UI.looksLikePath(s, true), UI.looksLikePath(s);
    expect(performance.now() - t0).toBeLessThan(200);
  });
  test("renderMarkdown (Stage 9.5b): spaced and Korean paths in inline code and links get data-path; a command line does not", () => {
    const blocks = UI.renderMarkdown(doc, "Notes: `./Q2 review/Site visit.md`, `docs/회의록.md`, `npm run build`, `git diff src/app.ts`; [n](<문서/한글 폴더/>)");
    const marked = blocks.flatMap(codes).map((c: FakeEl) => [c.textContent, c.attrs["data-path"] ?? null]);
    // the link's chip shows its label (n) and opens its target, a spaced Korean folder
    expect(marked).toEqual([["./Q2 review/Site visit.md", "./Q2 review/Site visit.md"], ["docs/회의록.md", "docs/회의록.md"], ["npm run build", null], ["git diff src/app.ts", null], ["n", "문서/한글 폴더/"]]);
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

describe("the transcript's paths (the viewer itself is React since Stage 8.3d: tests/web-viewer.test.tsx)", () => {
  test("tool cards mark their path; #log's own click leaves a path to web/features/rich (its click and keys: tests/web-rich.test.tsx)", () => {
    // (Stage 8.8j: web/core/page/sessions.ts onLogClick, app.js adds it)
    // (#log's click is the session's, tests/web-page-app.test.ts "the page's listeners"; a path left alone:
    // tests/web-page-sessions.test.ts "#log's click leaves a path")
    // (Stage 8.6e) the tool card and a script's call rows are React (web/features/transcript/items.tsx): a path as data-path
    // (a read tool's path as data-path: tests/web-items.test.tsx "… a path is marked for the viewer …" - weak: a path with
    // a newline left unmarked is not run there; Stage 11.7e, D585)
    const items = itemsSource();
    expect(items).toContain("(c.line > 1 ? `${c.path}:${c.line}` : c.path)"); // codemode.ts callPath: uncut (no runtime check of a script call's path yet)
    // (Stage 11.7e) the marked target is a button to the keyboard: by the JSX's AST (the click and keys: tests/web-rich.test.tsx)
    const targets: Record<string, string | true>[] = [];
    const v = (n: ts.Node): void => {
      if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === "code") {
        const at: Record<string, string | true> = {};
        for (const a of n.attributes.properties) if (ts.isJsxAttribute(a)) at[a.name.getText()] = !a.initializer ? true : ts.isStringLiteral(a.initializer) ? a.initializer.text : "{}";
        if (at["data-path"]) targets.push(at);
      }
      ts.forEachChild(n, v);
    };
    v(fileNode("web/features/transcript/items.tsx"));
    expect(targets.filter((t) => t.className === "target").map((t) => [t.role, t.tabIndex, t.title])).toEqual([["button", "{}", "{}"]]);
    // (the hashchange handler closes the viewer first: tests/web-page-sessions.test.ts "the #hash route")
  });

  test("app.css: the panel, full screen on phones, path styling", () => {
    // (Stage 11.7e, D585: the stylesheet parsed)
    const panel = decls(".fv-panel"), phone = { wrap: "@media (max-width: 599px)" };
    expect([panel?.width, panel?.height]).toEqual(["min(960px, 100%)", "min(86vh, 100%)"]);
    // (Stage 9.8b: .viewer's rules in viewer.css, the panel's (.fv-*, shared with Changes) in parts.css)
    expect(decls(".viewer", phone)?.padding).toBe("0");
    const full = decls(".fv-panel", phone);
    expect([full?.width, full?.height, full?.padding]).toEqual(["100%", "100%", "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)"]); // notches
    expect(decls("code[data-path]")?.cursor).toBe("pointer");
  });
});
