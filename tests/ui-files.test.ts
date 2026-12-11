// The Files tile in the web UI (Stage 3.1d): lib.d/files.js (treeUrl, treeParents, the remembered open folders,
// treeRows / treeWanted, filesShortcut, the "?" row and the error text; Stage 3.2d: readTreeMarks, treeRunEnded, a
// reload that keeps a folder's rows), the files.* texts in every language and the tile's CSS. The tile itself is React
// since Stage 8.3f: tests/web-files.test.tsx; tests/e2e.test.ts and tests/e2e.d/files.ts open it in Chrome.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { decls } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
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

describe("the tile's CSS (css.d/files.css)", () => {
  test("docked on the right beside the chat on wide screens, full width on phones", () => {
    // (Stage 11.7e, D585: the stylesheet parsed)
    expect(decls("body.files-open .app", { wrap: "@media (min-width: 1200px)" })?.["margin-right"]).toBe("360px");
    expect(decls(".files", { wrap: "@media (max-width: 599px)" })?.width).toBe("100%");
  });
});
