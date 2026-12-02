// Find in session in the UI (Stage 2.5i): lib.js findNeedle / findRanges / findStep / findTarget / findWho / findCount,
// the find.* texts in every language, and source checks of index.html / app.js / app.css (#find, Ctrl+F / ⌘F, the
// session ⋯ menu entry, Esc consumed, items stamped with data-eid / data-itype, earlier history loaded for a match,
// CSS Custom Highlight marks). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, htmlSource, loadLib, menuEntries, menuEntry, missingKeys, withLocale } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("lib.js find helpers", () => {
  test("findNeedle: trimmed, white space runs as one space, lowercased", () => {
    expect([UI.findNeedle("  Foo \n\t Bar "), UI.findNeedle(""), UI.findNeedle(undefined), UI.findNeedle("   ")]).toEqual(["foo bar", "", "", ""]);
  });

  test("findRanges: every hit ignoring case, spaces match any white space, regex characters literal, capped", () => {
    expect(UI.findRanges("Parser parser PARSER", "parser")).toEqual([[0, 6], [7, 13], [14, 20]]);
    expect(UI.findRanges("foo\n  bar foo bar", "foo bar")).toEqual([[0, 9], [10, 17]]);
    expect(UI.findRanges("a.b axb (x)* [y]", "a.b")).toEqual([[0, 3]]);
    expect(UI.findRanges("f(x)* [y] \\d", "(x)* [y] \\d")).toEqual([[1, 12]]);
    expect(UI.findRanges("aaaa", "a", 2)).toEqual([[0, 1], [1, 2]]);
    expect(UI.findRanges("aaaa", "aa")).toEqual([[0, 2], [2, 4]]); // not overlapping
    expect([UI.findRanges("abc", ""), UI.findRanges("", "a"), UI.findRanges(undefined, "a")]).toEqual([[], [], []]);
    expect(UI.findRanges("한국어 검색 테스트", "검색")).toEqual([[4, 6]]);
  });

  test("findStep: older (1) and newer (-1), wrapping; none chosen starts at the newest (or the oldest going newer)", () => {
    expect([UI.findStep(-1, 3, 1), UI.findStep(-1, 3, -1), UI.findStep(0, 3, 1), UI.findStep(2, 3, 1), UI.findStep(0, 3, -1), UI.findStep(1, 3, -1)]).toEqual([0, 2, 1, 0, 2, 0]);
    expect([UI.findStep(0, 0, 1), UI.findStep(5, 3, 1)]).toEqual([-1, 0]);
  });

  test("findTarget: the n-th item of the entry when its type fits, else the first of the type, else the first", () => {
    const c = [{ type: "thinking", node: "T" }, { type: "assistant", node: "A1" }, { type: "tool", node: "X" }, { type: "assistant", node: "A2" }];
    expect(UI.findTarget(c, { type: "assistant", n: 3 })).toBe("A2");
    expect(UI.findTarget(c, { type: "tool", n: 2 })).toBe("X");
    expect(UI.findTarget(c, { type: "assistant", n: 0 })).toBe("A1"); // (the log shows the entry differently)
    expect(UI.findTarget(c, { type: "note", n: 0 })).toBe("T");
    expect([UI.findTarget([], { type: "user", n: 0 }), UI.findTarget(c, null)]).toEqual([undefined, undefined]);
  });

  test("findWho and findCount", () => {
    withLocale("en", () => {
      expect([UI.findWho({ type: "user" }), UI.findWho({ type: "assistant" }), UI.findWho({ type: "thinking" }), UI.findWho({ type: "note" }), UI.findWho({ type: "tool", name: "bash" }), UI.findWho({ type: "tool" })]).toEqual(["You", "π", "Thinking", "Note", "bash", "Tool"]);
      expect(UI.findCount({ loading: true, q: "x" })).toBe("Searching…");
      expect(UI.findCount({ q: "" })).toBe("");
      expect(UI.findCount({ q: "x", total: 0 })).toBe("No matches");
      expect(UI.findCount({ q: "x", total: 1, i: -1 })).toBe("1 match");
      expect(UI.findCount({ q: "x", total: 7, i: -1 })).toBe("7 matches");
      expect(UI.findCount({ q: "x", total: 7, i: 2 })).toBe("3 of 7");
      expect(UI.requestErrorText("bad_find_query", "x", { max: 200 })).toBe("Type 1 to 200 characters to find");
    });
  });
});

describe("find texts and wiring", () => {
  const dicts = (globalThis as any).PiaynLocales;
  const KEYS = ["find.open", "find.label", "find.placeholder", "find.prev", "find.next", "find.close", "find.searching", "find.none", "find.count", "find.total", "find.newest", "find.failed", "find.badQuery", "find.notShown", "find.you", "find.pi", "find.thinking", "find.note", "find.tool"];
  test("every text (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    expect(missingKeys(KEYS)).toEqual([]);
  });

  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: the bar between the top bar and the log, the menu entry", () => {
    expect(html).toContain('<div id="find" class="find-bar view-chat" role="search" hidden>');
    for (const id of ["find-q", "find-count", "find-prev", "find-next", "find-close", "find-snip"]) expect(html).toContain(`id="${id}"`);
    expect(html.indexOf('id="find"')).toBeGreaterThan(html.indexOf('<header class="topbar">'));
    expect(html.indexOf('id="find"')).toBeLessThan(html.indexOf('<section id="log"'));
    expect(html).toContain('type="search" enterkeyhint="search" maxlength="200"');
    // the session menu's entry, before export (Stage 3.0o: App.on("sessionMenu", ...) lines, built when the menu opens)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(acts.indexOf("find")).toBeLessThan(acts.indexOf("export"));
    // the export comment stays right above the export button
  });

  test("app.js: items carry their entry; Ctrl+F / ⌘F guarded; Esc consumed; the menu opens it for the open session", () => {
    const fill = fnBody(app, "fillItem");
    expect(fill).toContain('n.dataset.eid = String(item.entryId); n.dataset.itype = item.type;');
    expect(fill.indexOf("dataset.eid")).toBeLessThan(fill.indexOf("App.itemTypeOf(item.type).fill(n, item);")); // (every type)
    expect(app).toContain('if ((e.key || "").toLowerCase() !== "f" || e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;');
    expect(app).toContain('if ($("app").hidden || $("app").inert || page === "settings" || pk || !current || root.dataset.view !== "chat") return;');
    expect(app).toContain('if (document.activeElement === $("find-q")) return;');
    // (an Esc that cancels an IME composition in the box does not close the bar)
    expect(app).toContain('if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closeFind(true); return; }');
    expect(menuEntry(app, "sessionMenu", "find")).toContain("run: () => openFind()");
    // a phone: the menu is in the drawer, which would cover the bar
    expect(fnBody(app, "openFind")).toContain('if (document.body.classList.contains("drawer-open")) setDrawer(false);');
    expect(menuEntry(app, "sessionMenu", "find")).toBe('(menu, s) => menu.item({ act: "find", icon: "search", label: "find.open", hidden: s.id !== current || !findShows(), run: () => openFind() })');
    // (Stage 7.3a, D382) an empty session's view hides the bar: the menu's and the launcher's Find only where the log
    // shows, as Ctrl+F (tests/e2e.d/find-empty.ts)
    expect(fnBody(app, "findShows")).toBe('function findShows() { return !!current && root.dataset.view === "chat";');
    expect(app).toContain('App.on("launcher", (L) => { if (findShows()) L.act(t("find.open"), "search", () => { leaveSettings(); openFind(); }, { keys: "Mod F" }); }, 30);');
    // another session closes it; declared before resetEarlier can run
    expect(fnBody(app, "resetEarlier")).toContain("if (sid !== earlier.sid) closeFind(false);");
    expect(app.indexOf("let find = {")).toBeLessThan(app.indexOf("function resetEarlier("));
  });

  test("app.js: the server search, earlier history loaded for a match, unfolded, marked without touching the log", () => {
    expect(fnBody(app, "runFind")).toContain("api(`/api/sessions/${sid}/search?q=${encodeURIComponent(q)}`)");
    const go = fnBody(app, "findGo");
    expect(go).toContain("await loadEarlier();");
    expect(go).toContain("oldest <= m.entryId || !more");
    expect(go).toContain("groupChoice.set(groupChoiceKey(p), true); showGroup(p, true);");
    expect(go).toContain('node.scrollIntoView({ block: "center"');
    // a hit in a clipped tool output's start: the full output is loaded first
    expect(go).toContain('const full = node.querySelector(".tool-body > .tool-full");');
    expect(go.indexOf("await showFullOutput(full);")).toBeGreaterThan(0);
    expect(go.indexOf("await showFullOutput(full);")).toBeLessThan(go.indexOf("node.scrollIntoView("));
    const paint = fnBody(app, "paintFind");
    expect(paint).toContain('CSS.highlights.set("piayn-find", new Highlight(...all));');
    expect(paint).toContain('typeof Highlight === "function"');
    expect(app).toContain("findObserver.observe($(\"log\"), { childList: true, subtree: true, characterData: true });");
    expect(css).toContain("::highlight(piayn-find){");
    expect(css).toContain(".find-bar[hidden]{ display:none; }");
    for (const k of ["--find-bg", "--find-current-bg", "--find-fg"]) expect(css.split(`${k}:`).length - 1).toBe(3); // light, dark, system dark
  });
});
