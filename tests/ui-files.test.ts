// The Files tile in the web UI (Stage 3.1d): lib.d/files.js (treeUrl, treeParents, the remembered open folders,
// treeRows / treeWanted, filesShortcut, the "?" row and the error text; Stage 3.2d: readTreeMarks, treeRunEnded, a
// reload that keeps a folder's rows), the files.* texts in every language, and
// source checks that the tile takes part only through the registries (its own app.d / lib.d / css.d fragments: the
// overlay, the hooks, the launcher and menu entries; no line in app.js, lib.js, app.css or index.html); Stage 3.5i: a
// tree drawn again while the file viewer is open hands the viewer the new row of its opener (fake DOM). Browser-less;
// tests/e2e.test.ts and tests/e2e.d/files.ts open it in Chrome.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hookFns, loadLib, menuEntry, overlayRegs, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

/** A Storage stand-in: a Map, or one whose every call throws (a private window, blocked site data). */
function memStore(throws = false) {
  const m = new Map<string, string>();
  const no = () => { throw new Error("blocked"); };
  return throws ? { getItem: no, setItem: no, removeItem: no, m } : { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), m };
}

describe("lib.d/files.js", () => {
  test("treeUrl, treeJoin, treeParents", () => {
    expect(UI.treeUrl("7", "")).toBe("/api/sessions/7/tree?path=");
    expect(UI.treeUrl("7", "my dir/a&b", true)).toBe("/api/sessions/7/tree?path=my%20dir%2Fa%26b&all=1");
    expect([UI.treeJoin("", "a"), UI.treeJoin("a/b", "c")]).toEqual(["a", "a/b/c"]);
    expect([UI.treeParents("a/b/c"), UI.treeParents("a"), UI.treeParents("")]).toEqual([["a", "a/b"], [], []]);
  });

  test("the open folders per session: stored as JSON, capped (the newest kept), junk dropped; a storage that throws is no error", () => {
    const s = memStore();
    UI.writeOpenFolders(s, "7", new Set(["src", "src/lib"]));
    expect(s.m.get("piayn.files.open.7")).toBe('["src","src/lib"]');
    expect([...UI.readOpenFolders(s, "7")]).toEqual(["src", "src/lib"]);
    expect(UI.readOpenFolders(s, "8").size).toBe(0);
    UI.writeOpenFolders(s, "7", new Set());
    expect(s.m.has("piayn.files.open.7")).toBe(false); // none open: the key goes
    UI.writeOpenFolders(s, "7", null);
    const many = Array.from({ length: UI.FILES_OPEN_MAX + 20 }, (_, i) => `d${i}`);
    UI.writeOpenFolders(s, "7", new Set(many));
    const back = [...UI.readOpenFolders(s, "7")];
    expect([back.length, back[0], back.at(-1)]).toEqual([UI.FILES_OPEN_MAX, "d20", `d${UI.FILES_OPEN_MAX + 19}`]);
    s.m.set("piayn.files.open.9", '["ok", 3, "", null, {"a":1}]');
    expect([...UI.readOpenFolders(s, "9")]).toEqual(["ok"]);
    s.m.set("piayn.files.open.9", "{not json");
    expect(UI.readOpenFolders(s, "9").size).toBe(0);
    const bad = memStore(true);
    expect(UI.readOpenFolders(bad, "7").size).toBe(0);
    expect(() => UI.writeOpenFolders(bad, "7", new Set(["a"]))).not.toThrow();
    expect([UI.readOpenFolders(null, "7").size, UI.writeOpenFolders(null, "7", new Set(["a"]))]).toEqual([0, undefined]);
  });

  test("treeRows: the open folders' rows under their folder; loading, failed, empty and cut folders; masked folders and links never open", () => {
    const folders = new Map<string, any>([
      ["", { entries: [{ name: "src", dir: true }, { name: "empty", dir: true }, { name: "gone", dir: true }, { name: "[REDACTED]", dir: true, masked: true }, { name: "ln", dir: false, link: true }, { name: "a.md", dir: false, ignored: true }], truncated: false }],
      ["src", { entries: [{ name: "lib", dir: true }, { name: "main.ts", dir: false }], truncated: true }],
      ["src/lib", { loading: true }],
      ["empty", { entries: [], truncated: false }],
      ["gone", { error: () => "boom" }],
    ]);
    const open = new Set(["src", "src/lib", "empty", "gone", "[REDACTED]", "ln"]);
    const rows = UI.treeRows(folders, open);
    const show = rows.map((r: any) => (r.kind === "entry" ? `${"  ".repeat(r.depth)}${r.name}${r.dir ? "/" : ""}${r.open ? " (open)" : ""}${r.ignored ? " (ignored)" : ""}${r.masked ? " (masked)" : ""}${r.link ? " @" : ""}` : `${"  ".repeat(r.depth)}[${r.kind}${r.count !== undefined ? ` ${r.count}` : ""}]`));
    expect(show).toEqual([
      "src/ (open)", "  lib/ (open)", "    [loading]", "  main.ts", "  [more 2]",
      "empty/ (open)", "  [empty]", "gone/ (open)", "  [error]", "[REDACTED]/ (masked)", "ln @", "a.md (ignored)",
    ]);
    expect(rows.find((r: any) => r.path === "src/lib")).toMatchObject({ kind: "entry", depth: 1, open: true });
    expect(rows.find((r: any) => r.kind === "error").error()).toBe("boom");
    // nothing listed yet: one loading row for the top; the folders to ask for are the open ones nobody asked for yet
    expect(UI.treeRows(new Map(), new Set())).toEqual([{ kind: "loading", path: "", depth: 0 }]);
    expect(UI.treeWanted(new Map(), new Set(["src"]))).toEqual([""]);
    const half = new Map<string, any>([["", { entries: [{ name: "a", dir: true }, { name: "b", dir: true }, { name: "c", dir: true }] }], ["b", { loading: true }]]);
    expect(UI.treeWanted(half, new Set(["a", "b", "x"]))).toEqual(["a"]);
  });

  test("Stage 3.2d: readTreeMarks (one /tree/status answer: statuses by path, folders with a dot, the deleted count; junk left out; none outside git)", () => {
    expect(UI.treeStatusUrl("7")).toBe("/api/sessions/7/tree/status");
    const m = UI.readTreeMarks({ git: true, files: [{ path: "a.md", status: "M" }, { path: "n.ts", status: "??" }, { path: "b", status: "A" }, { path: "r", status: "R" },
      { path: "x", status: "D" }, { path: "y", status: "Q" }, { path: "", status: "M" }, null, { status: "M" }], dirs: ["src", "", 3, "src/deep"], deleted: 2, more: -1 });
    expect([[...m.files], [...m.dirs], m.deleted, m.more]).toEqual([[["a.md", "M"], ["n.ts", "??"], ["b", "A"], ["r", "R"]], ["src", "src/deep"], 2, 0]);
    expect([UI.readTreeMarks({ git: false, files: [{ path: "a", status: "M" }] }), UI.readTreeMarks(null), UI.readTreeMarks("x")]).toEqual([null, null, null]);
    expect(UI.readTreeMarks({ git: true })).toEqual({ files: new Map(), dirs: new Set(), deleted: 0, more: 0 });
    // the line under the meta (#ft-gone): the deleted count, and the changes left unmarked past the server's cap
    expect(UI.treeMarksNotes({ deleted: 2, more: 7 })).toEqual([["files.deleted", { count: 2 }], ["files.marksMore", { count: 7 }]]);
    expect([UI.treeMarksNotes({ deleted: 0, more: 3 }), UI.treeMarksNotes({ deleted: 0, more: 0 }), UI.treeMarksNotes(null)]).toEqual([[["files.marksMore", { count: 3 }]], [], []]);
  });

  test("Stage 3.2d: a folder asked for again keeps its rows (stale, then loading with its entries); treeWanted asks for the shown stale ones, top first", () => {
    const folders = new Map<string, any>([
      ["", { entries: [{ name: "a", dir: true }, { name: "b", dir: true }, { name: "f.txt", dir: false }], stale: true }],
      ["a", { entries: [{ name: "x.ts", dir: false }], loading: true }],
      ["b", { entries: [{ name: "y.ts", dir: false }], stale: true }],
    ]);
    expect(UI.treeRows(folders, new Set(["a"])).map((r: any) => `${r.kind}:${r.path}`)).toEqual(["entry:a", "entry:a/x.ts", "entry:b", "entry:f.txt"]);
    // b is stale but closed: asked for when it opens; a is under way already
    expect(UI.treeWanted(folders, new Set(["a"]))).toEqual([""]);
    expect(UI.treeWanted(folders, new Set(["a", "b"]))).toEqual(["", "b"]);
  });

  test("Stage 3.2d: treeRunEnded: idle after busy (an answer or a \"!\" command), a newer tool or shell entry, a branch or worktree change; not the first idle state, not text alone, not a branch first known", () => {
    const tr: any = {};
    const st = (o: any = {}) => ({ busy: false, items: [], ...o });
    const tool = (id: number, type = "tool") => ({ type, entryId: id });
    // a session opened mid-run: its first idle state after a busy one counts
    expect(UI.treeRunEnded(tr, st({ busy: true, items: [tool(2)] }), "1")).toBe(false);
    expect(UI.treeRunEnded(tr, st({ items: [tool(3)] }), "1")).toBe(true);
    // then by the entries: an answer without tools changes no file; a newer tool entry does (busy seen or not: a quick
    // run's states can all come idle)
    expect(UI.treeRunEnded(tr, st({ busy: true, items: [tool(3)] }), "1")).toBe(false);
    expect(UI.treeRunEnded(tr, st({ items: [tool(3), { type: "assistant", entryId: 9 }] }), "1")).toBe(false);
    expect(UI.treeRunEnded(tr, st({ items: [tool(3), tool(11)] }), "1")).toBe(true);
    expect(UI.treeRunEnded(tr, st({ shell: { running: { id: "s" } }, items: [tool(11)] }), "1")).toBe(false);
    expect(UI.treeRunEnded(tr, st({ items: [tool(11), tool(12, "shell")] }), "1")).toBe(true); // a "!" command's card
    // another session: tracked afresh (its first idle state: nothing ran since it opened)
    expect(UI.treeRunEnded(tr, st({ items: [tool(40)] }), "2")).toBe(false);
    // its branch: first known (no change), switched (a change), the same again (none); a worktree attached (a change)
    expect(UI.treeRunEnded(tr, st({ items: [tool(40)], branch: "main" }), "2")).toBe(false);
    expect(UI.treeRunEnded(tr, st({ items: [tool(40)], branch: "dev" }), "2")).toBe(true);
    expect(UI.treeRunEnded(tr, st({ items: [tool(40)], branch: "dev" }), "2")).toBe(false);
    expect(UI.treeRunEnded(tr, st({ items: [tool(40)], branch: "dev", worktree: { branch: "piayn/2" } }), "2")).toBe(true);
    expect(UI.treeRunEnded(tr, null, "2")).toBe(false);
  });

  test("filesShortcut: Alt+E by e.code, not with other modifiers, AltGr, auto-repeat or IME; on a Mac not while typing", () => {
    const k = (o: any) => ({ code: "KeyE", key: "e", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, keyCode: 69, ...o });
    expect(UI.filesShortcut(k({}))).toBe(true);
    expect(UI.filesShortcut(k({ key: "´" }), { mac: true })).toBe(true); // Option+E's dead key on a Mac, not typing
    expect(UI.filesShortcut(k({ key: "ㄷ" }))).toBe(true); // a Hangul layout
    for (const o of [{ altKey: false }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }, { keyCode: 229 }, { code: "KeyR" }])
      expect([o, UI.filesShortcut(k(o))]).toEqual([o, false]);
    expect([UI.filesShortcut(k({}), { altGraph: true }), UI.filesShortcut(k({}), { mac: true, typing: true }), UI.filesShortcut(k({}), { typing: true })]).toEqual([false, false, true]);
    expect(UI.filesShortcut(null)).toBe(false);
  });

  test("the \"?\" list has the row, not_a_folder has its text, every files.* text in every language", () => {
    const sessions = UI.SHORTCUTS.find(([s]: any) => s === "keys.sessions")[1];
    expect(sessions).toContainEqual(["Alt E", "keys.files"]);
    withLocale("en", () => {
      expect(UI.requestErrorText("not_a_folder", "x")).toBe("Not a folder");
      expect(I18N.t("files.found", { count: 1 })).toBe("1 match");
      expect(I18N.t("files.hiddenGit", { count: 3 })).toBe("3 hidden or git-ignored entries (turn on Hidden to see)");
      expect([I18N.t("files.deleted", { count: 1 }), I18N.t("files.deleted", { count: 2 })]).toEqual(["1 deleted file", "2 deleted files"]);
      expect([I18N.t("files.marksMore", { count: 1 }), I18N.t("files.marksMore", { count: 9 })]).toEqual(["1 more change not marked", "9 more changes not marked"]);
    });
    const keys = ["files.open", "files.title", "files.goTo", "files.showHidden", "files.fold", "files.refresh", "files.close", "files.matches", "files.loading",
      "files.empty", "files.more", "files.failed", "files.listing", "files.listFailed", "files.found", "files.noMatch", "files.hidden", "files.hiddenGit", "files.dirChanged", "files.deleted", "files.deletedOpen", "files.marksMore", "keys.files", "err.not_a_folder"];
    for (const loc of I18N_LOCALES) for (const key of keys) expect([loc, key, typeof (globalThis as any).PiaynLocales[loc][key]]).toEqual([loc, key, "string"]);
  });
});

describe("app wiring (registries only)", () => {
  const app = appSource();
  test("the overlay, the hooks and the entries are registered from the fragment", () => {
    expect(overlayRegs(app).find((r) => r.name === "files")).toMatchObject({ close: "() => closeFiles(false)", closeOn: { login: 65, settings: 30, "open:settings": 40 } });
    expect(hookFns(app, "launcher")).toContain('(L) => { if (current) L.act(t("files.open"), "folder", () => { leaveSettings(); openFiles(); }, { keys: "Alt E", keywords: "files tree browse go to file" }); }');
    expect(menuEntry(app, "sessionMenu", "files")).toBe('(menu, s) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: s.id !== current, run: () => openFiles() })');
    expect(menuEntry(app, "headMenu", "files")).toBe('(menu, p) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: !current || currentProjectId() !== p.id, run: () => openFiles() })');
    expect(hookFns(app, "sessionOpen")).toContain('(id) => { if (ft && ft.sid !== id) { ft = ftState(id, ft.opener); ftDom.q.value = ""; renderFiles(); ftLoad(); } }');
    expect(hookFns(app, "sessionClose")).toContain("(id) => { if (ft && ft.sid === id) closeFiles(false); }");
    expect(hookFns(app, "sessionForget")).toContain("(id) => writeOpenFolders(store(), id, null)");
    expect(hookFns(app, "relocalize")).toContain("renderFiles");
    // Stage 3.2d: a run's end lists the open tree again in place (state hook 101); one status request per tree load
    expect(hookFns(app, "state")).toContain("ftAfterRun");
    expect(app).toContain("App.on(\"state\", ftAfterRun, 101);");
    // opening: closes the menus, a Back layer of its own; closing takes the layer off
    const frag = readFileSync(join(ROOT, "public/app.d/files.js"), "utf8");
    expect(frag).toContain('App.closeOverlays("open:overlay");');
    expect(frag).toContain('backStack.open("files", () => closeFiles(true));');
    expect(frag).toContain('backStack.close("files");');
    // the panel lives inside #app (a modal that makes #app inert covers it); folder listings: at most FT_TREE_PARALLEL at once
    expect(frag).toContain('$("app").append(box);');
    expect(frag).not.toContain("document.body.append(");
    expect(frag).toContain("const FT_TREE_PARALLEL = 4;");
    expect(frag).toContain("if (ft.treeBusy >= FT_TREE_PARALLEL) break; ftList(ft, p);");
    expect(frag).toContain("finally { st.treeBusy--; }");
    // Stage 3.2d: the marks are asked for once per tree load (ftLoad when none, Refresh, a reload), never per folder
    // (ftList does not ask); a reload keeps the rows and the scroll; deleted files: a count that opens the Changes view
    expect(frag).toContain("if (!ft.marksAt && !ft.marksBusy) ftMarks(ft);");
    expect(frag.match(/api\(treeStatusUrl\(/g)?.length).toBe(1);
    expect(frag.slice(frag.indexOf("async function ftList("), frag.indexOf("function ftRefresh("))).not.toContain("ftMarks");
    expect(frag).toContain("d.tree.scrollTop = scrolled;");
    expect(frag).toContain('gone.onclick = () => { if (ft) bridgeCall("changesOpen"); };'); // (the Changes view: React since Stage 8.3e)
    expect(frag).toContain("const notes = ft.query ? [] : treeMarksNotes(ft.marks);");
    // the file opens in the existing viewer, a relative path from the session's folder
    expect(frag).toContain("openFileViewer(path)");
    expect(frag).toContain("openFileViewer(it.path)");
    // every browser storage access is guarded
    for (const line of frag.split("\n").filter((l) => l.includes("localStorage"))) expect(line).toMatch(/try \{/);
  });
  // Stage 3.5i: the viewer keeps the focused row as its opener; every renderTree builds the rows again (a late marks
  // answer, a folder listed, a reload after a run, a language switch), so the viewer's opener moves to the new row of its
  // path (closeFileViewer focuses only a connected opener: the old row would leave the focus on <body>)
  test("Stage 3.5i: renderTree while the viewer is open: its opener becomes the new row of the same path", () => {
    const frag = appSource();
    class El extends FakeEl {
      classList = { add: (c: string) => { this.className += ` ${c}`; } };
      scrollTop = 0;
      focus() { doc.activeElement = this; }
      scrollIntoView() {}
      get isConnected(): boolean { let n: any = this; while (n.parentNode) n = n.parentNode; return n === tree; }
      contains(x: any): boolean { for (let n = x; n; n = n.parentNode) if (n === this) return true; return false; }
      querySelectorAll(sel: string): any[] {
        const out: any[] = [], cls = sel.replace(/^\./, "");
        const walk = (n: any) => { for (const c of n.children) { if (` ${c.className} `.includes(` ${cls} `)) out.push(c); walk(c); } };
        walk(this);
        return out;
      }
    }
    const doc: any = { ...fakeDoc, activeElement: null, createElement: (t: string) => new El(t.toUpperCase()) };
    const tree = new El("DIV");
    const el = (tag: string, cls: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const folders = new Map<string, any>([["", { entries: [{ name: "d", dir: true }, { name: "top.txt", dir: false }] }], ["d", { entries: [{ name: "f.txt", dir: false }] }]]);
    const ft: any = { folders, open: new Set(["d"]), marks: null, focus: null, reveal: null };
    const env: Record<string, unknown> = { document: doc, ft, ftDom: { tree }, treeRows: UI.treeRows, t: (k: string) => k, el, icon: () => el("svg", "icon"), FT_DEPTH_MAX: 12, CHANGE_STATUS: {}, syncFilesMeta: () => {} };
    const keys = Object.keys(env);
    // (ftRow and ftFocusRow are one-line functions: their own line; renderTree up to its closing brace)
    const oneLine = (f: string) => frag.split("\n").find((l) => l.startsWith(`function ${f}(`))!;
    const fns = `${oneLine("ftRow")}\n${oneLine("ftFocusRow")}\n${fnBody(frag, "renderTree")}\n}\n`;
    // (Stage 8.3d) the viewer is React: its opener read and set through bridgeCall("viewerOpener"[, row])
    const call = (viewer: any) => (name: string, n?: any) => (name === "viewerOpener" && viewer ? (n ? (viewer.opener = n) : viewer.opener) : undefined);
    const make = (viewer: unknown) => new Function(...keys, "bridgeCall", `"use strict";\n${fns}return { renderTree, ftRow };`)(...keys.map((k) => env[k]), call(viewer));
    // no viewer: the tree drawn, nothing to follow
    const none = make(null);
    none.renderTree();
    const old = none.ftRow("d/f.txt");
    expect(old?.dataset.path).toBe("d/f.txt");
    // the viewer open from that row (the focus in the viewer, not in the tree), then the tree drawn again (the marks came)
    const v = { opener: old };
    const run = make(v);
    ft.marks = { files: new Map([["d/f.txt", "??"]]), dirs: new Set(["d"]) };
    run.renderTree();
    expect(old.isConnected).toBe(false);
    expect([v.opener !== old, v.opener.isConnected, v.opener.dataset.path, v.opener === run.ftRow("d/f.txt")]).toEqual([true, true, "d/f.txt", true]);
    // an opener outside the tree (the Go to file list, a tool card) is left alone; a row gone keeps the old opener
    const other = new El("BUTTON");
    const w = { opener: other };
    make(w).renderTree();
    expect(w.opener).toBe(other);
    const before = v.opener;
    ft.open = new Set();
    run.renderTree();
    expect([v.opener === before, v.opener.isConnected]).toEqual([true, false]);
  });
  test("no hub lines: app.js, lib.js, app.css and index.html do not name the tile; the CSS is the fragment's", () => {
    for (const f of ["app.js", "lib.js", "app.css", "index.html"]) {
      const src = readFileSync(f === "lib.js" ? join(ROOT, "web", "lib", "core.ts") : join(ROOT, "public", f), "utf8"); // (Stage 8.1g: lib.js's hub is web/lib/core.ts)
      expect([f, /openFiles|ft-tree|files-open|treeRows|filesShortcut/.test(src)]).toEqual([f, false]);
    }
    const css = cssSource();
    expect(css).toContain("body.files-open .app{ margin-right:360px; }");
    expect(css).toMatch(/@media \(max-width: 599px\)\{\n  \.files\{ width:100%;/);
  });
});
