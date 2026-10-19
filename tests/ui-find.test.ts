// Find in session in the UI (Stage 2.5i): lib.js findNeedle / findRanges / findStep / findTarget / findWho / findCount,
// the find.* texts in every language, and source checks of index.html / app.js / app.css (#find, Ctrl+F / ⌘F, the
// session ⋯ menu entry, Esc consumed, items stamped with data-eid / data-itype, earlier history loaded for a match,
// CSS Custom Highlight marks). Browser-less.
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
    const prev = I18N.locale();
    I18N.setLocale("en");
    try {
      expect([UI.findWho({ type: "user" }), UI.findWho({ type: "assistant" }), UI.findWho({ type: "thinking" }), UI.findWho({ type: "note" }), UI.findWho({ type: "tool", name: "bash" }), UI.findWho({ type: "tool" })]).toEqual(["You", "π", "Thinking", "Note", "bash", "Tool"]);
      expect(UI.findCount({ loading: true, q: "x" })).toBe("Searching…");
      expect(UI.findCount({ q: "" })).toBe("");
      expect(UI.findCount({ q: "x", total: 0 })).toBe("No matches");
      expect(UI.findCount({ q: "x", total: 1, i: -1 })).toBe("1 match");
      expect(UI.findCount({ q: "x", total: 7, i: -1 })).toBe("7 matches");
      expect(UI.findCount({ q: "x", total: 7, i: 2 })).toBe("3 of 7");
      expect(UI.requestErrorText("bad_find_query", "x", { max: 200 })).toBe("Type 1 to 200 characters to find");
    } finally { I18N.setLocale(prev); }
  });
});

describe("find texts and wiring", () => {
  const dicts = (globalThis as any).PiaynLocales;
  const KEYS = ["find.open", "find.label", "find.placeholder", "find.prev", "find.next", "find.close", "find.searching", "find.none", "find.count", "find.total", "find.newest", "find.failed", "find.badQuery", "find.notShown", "find.you", "find.pi", "find.thinking", "find.note", "find.tool"];
  test("every text in every language, placeholders kept", () => {
    for (const l of I18N_LOCALES) for (const k of KEYS) {
      expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
      for (const p of (dicts.en[k].match(/\{(\w+)[,}]/g) ?? [])) expect([l, k, p, dicts[l][k].includes(p.slice(0, -1))]).toEqual([l, k, p, true]);
    }
  });

  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.search(new RegExp(`(async )?function ${name}\\(`)); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: the bar between the top bar and the log, the menu entry", () => {
    expect(html).toContain('<div id="find" class="find-bar view-chat" role="search" hidden>');
    for (const id of ["find-q", "find-count", "find-prev", "find-next", "find-close", "find-snip"]) expect(html).toContain(`id="${id}"`);
    expect(html.indexOf('id="find"')).toBeGreaterThan(html.indexOf('<header class="topbar">'));
    expect(html.indexOf('id="find"')).toBeLessThan(html.indexOf('<section id="log"'));
    expect(html).toContain('type="search" enterkeyhint="search" maxlength="200"');
    expect(html).toContain('data-act="find"><svg class="i"><use href="#i-search"/></svg><span data-i18n="find.open"></span>');
    // the export comment stays right above the export button
    expect(html).toContain('(Stage 2.2f, GET /api/sessions/:id/export) -->\n      <button type="button" role="menuitem" data-act="export">');
  });

  test("app.js: items carry their entry; Ctrl+F / ⌘F guarded; Esc consumed; the menu opens it for the open session", () => {
    const fill = fn("fillItem");
    expect(fill).toContain('n.dataset.eid = String(item.entryId); n.dataset.itype = item.type;');
    expect(fill.indexOf("dataset.eid")).toBeLessThan(fill.indexOf('if (item.type === "working")'));
    expect(app).toContain('if ((e.key || "").toLowerCase() !== "f" || e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;');
    expect(app).toContain('if ($("app").hidden || $("app").inert || page === "settings" || pk || !current || root.dataset.view !== "chat") return;');
    expect(app).toContain('if (document.activeElement === $("find-q")) return;');
    // (an Esc that cancels an IME composition in the box does not close the bar)
    expect(app).toContain('if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closeFind(true); return; }');
    expect(app).toContain('else if (b.dataset.act === "find") openFind();');
    // a phone: the menu is in the drawer, which would cover the bar
    expect(fn("openFind")).toContain('if (document.body.classList.contains("drawer-open")) setDrawer(false);');
    expect(fn("openMenu")).toContain(`m.querySelector('[data-act="find"]').hidden = s.id !== current;`);
    // another session closes it; declared before resetEarlier can run
    expect(fn("resetEarlier")).toContain("if (sid !== earlier.sid) closeFind(false);");
    expect(app.indexOf("let find = {")).toBeLessThan(app.indexOf("function resetEarlier("));
  });

  test("app.js: the server search, earlier history loaded for a match, unfolded, marked without touching the log", () => {
    expect(fn("runFind")).toContain("api(`/api/sessions/${sid}/search?q=${encodeURIComponent(q)}`)");
    const go = fn("findGo");
    expect(go).toContain("await loadEarlier();");
    expect(go).toContain("oldest <= m.entryId || !more");
    expect(go).toContain("groupChoice.set(groupChoiceKey(p), true); showGroup(p, true);");
    expect(go).toContain('node.scrollIntoView({ block: "center"');
    // a hit in a clipped tool output's start: the full output is loaded first
    expect(go).toContain('const full = node.querySelector(".tool-body > .tool-full");');
    expect(go.indexOf("await showFullOutput(full);")).toBeGreaterThan(0);
    expect(go.indexOf("await showFullOutput(full);")).toBeLessThan(go.indexOf("node.scrollIntoView("));
    const paint = fn("paintFind");
    expect(paint).toContain('CSS.highlights.set("piayn-find", new Highlight(...all));');
    expect(paint).toContain('typeof Highlight === "function"');
    expect(app).toContain("findObserver.observe($(\"log\"), { childList: true, subtree: true, characterData: true });");
    expect(css).toContain("::highlight(piayn-find){");
    expect(css).toContain(".find-bar[hidden]{ display:none; }");
    for (const k of ["--find-bg", "--find-current-bg", "--find-fg"]) expect(css.split(`${k}:`).length - 1).toBe(3); // light, dark, system dark
  });
});
