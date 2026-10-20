// The Files tile in the web UI (Stage 3.1d): lib.d/files.js (treeUrl, treeParents, the remembered open folders,
// treeRows / treeWanted, filesShortcut, the "?" row and the error text), the files.* texts in every language, and
// source checks that the tile takes part only through the registries (its own app.d / lib.d / css.d fragments: the
// overlay, the hooks, the launcher and menu entries; no line in app.js, lib.js, app.css or index.html). Browser-less;
// tests/e2e.test.ts opens it in Chrome.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, hookFns, loadLib, menuEntry, overlayRegs } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const inEnglish = <T,>(f: () => T): T => { const was = I18N.locale(); I18N.setLocale("en", { persist: false }); try { return f(); } finally { I18N.setLocale(was, { persist: false }); } };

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
    inEnglish(() => {
      expect(UI.requestErrorText("not_a_folder", "x")).toBe("Not a folder");
      expect(I18N.t("files.found", { count: 1 })).toBe("1 match");
      expect(I18N.t("files.hiddenGit", { count: 3 })).toBe("3 hidden or git-ignored entries (turn on Hidden to see)");
    });
    const keys = ["files.open", "files.title", "files.goTo", "files.showHidden", "files.fold", "files.refresh", "files.close", "files.matches", "files.loading",
      "files.empty", "files.more", "files.failed", "files.listing", "files.listFailed", "files.found", "files.noMatch", "files.hidden", "files.hiddenGit", "keys.files", "err.not_a_folder"];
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
    // the file opens in the existing viewer, a relative path from the session's folder
    expect(frag).toContain("openFileViewer(path)");
    expect(frag).toContain("openFileViewer(it.path)");
    // every browser storage access is guarded
    for (const line of frag.split("\n").filter((l) => l.includes("localStorage"))) expect(line).toMatch(/try \{/);
  });
  test("no hub lines: app.js, lib.js, app.css and index.html do not name the tile; the CSS is the fragment's", () => {
    for (const f of ["app.js", "lib.js", "app.css", "index.html"]) {
      const src = readFileSync(join(ROOT, "public", f), "utf8");
      expect([f, /openFiles|ft-tree|files-open|treeRows|filesShortcut/.test(src)]).toEqual([f, false]);
    }
    const css = cssSource();
    expect(css).toContain("body.files-open .app{ margin-right:360px; }");
    expect(css).toMatch(/@media \(max-width: 599px\)\{\n  \.files\{ width:100%;/);
  });
});
