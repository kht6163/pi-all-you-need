// Session tags in the UI, Stage 3.8h (D151): lib.d/session-tags.js (the browser's tag rule, the same as the server's;
// a typed list read into tags; the filter of every chosen tag; the tags the lists hold; a toggle; the tab's filter in
// sessionStorage), the search words (lib.js registerSessionWords: filterSessions and the launcher's sessions find a
// session by its tags), app.js's two new hook seams (sessionFilter in renderSessions, sessionCreated after this tab made
// a session), app.d/session-tags.js's registrations and orders, the index.html parts, the i18n section in four
// languages and the error codes. Browser-less; tests/e2e.d/session-tags.ts tags, filters and searches in Chrome.
// Run: bun test tests/ui-session-tags.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { normalizeTags } from "../src/session-tags.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { decls, pageDoc, spriteIds } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const I18N = (globalThis as any).PiaynI18n;
const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
const UI = loadLib();

/** A storage stub. */
function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}

describe("lib.d/session-tags.js", () => {
  test("tagName is the server's rule (normalizeTags) on the same names", () => {
    const names = ["Bug", " ui ", "web/front", "v1.2", "a+b:c_d-e", "한글", "x".repeat(32), "x".repeat(33), "", " ", "two words", "a,b", "-x", ".x", "#x", "tab\tx", "bidi\u202ex", "zw\u200bx", "é", "e\u0301"];
    for (const n of names) {
      let server: string | null;
      try { server = normalizeTags([n])[0] ?? null; } catch { server = null; }
      expect([n, UI.tagName(n)]).toEqual([n, server]);
    }
    expect(UI.tagName(5)).toBe(null);
    expect([UI.TAG_MAX, UI.TAG_MAX_CHARS]).toEqual([10, 32]);
  });
  test("tagList: the list and the typed names together, each once, sorted; a bad name or too many", () => {
    expect(UI.tagList(["ui"], "Bug, web  bug\nUI")).toEqual({ tags: ["bug", "ui", "web"] });
    expect(UI.tagList([], "")).toEqual({ tags: [] });
    expect(UI.tagList(["a"], "한글、日本，x")).toEqual({ tags: ["a", "x", "日本", "한글"] });
    expect(UI.tagList([], "ok -bad")).toEqual({ error: "bad", name: "-bad" });
    expect(UI.tagList(Array.from({ length: 10 }, (_, i) => `t${i}`), "t0 more")).toEqual({ error: "many" });
    expect(UI.tagList(Array.from({ length: 10 }, (_, i) => `t${i}`), "t3")).toEqual({ tags: Array.from({ length: 10 }, (_, i) => `t${i}`) });
  });
  test("hasTags (every chosen tag), rowTags, knownTags, toggleTag (at most 10)", () => {
    const s = { id: "1", tags: ["bug", "ui"] };
    expect([UI.hasTags(s, ["bug"]), UI.hasTags(s, ["bug", "ui"]), UI.hasTags(s, ["bug", "web"]), UI.hasTags(s, []), UI.hasTags({ id: "2" }, ["bug"]), UI.hasTags({ id: "2" }, [])]).toEqual([true, true, false, true, false, true]);
    expect(UI.rowTags({ tags: ["a", 5, "", "b"] })).toEqual(["a", "b"]);
    expect(UI.rowTags(null)).toEqual([]);
    expect(UI.knownTags([[s, { id: "2", tags: ["web", "bug"] }], null, [{ id: "3" }]])).toEqual(["bug", "ui", "web"]);
    expect(UI.toggleTag(["a"], "b")).toEqual(["a", "b"]);
    expect(UI.toggleTag(["a", "b"], "a")).toEqual(["b"]);
    const ten = Array.from({ length: 10 }, (_, i) => `t${i}`);
    expect(UI.toggleTag(ten, "x")).toEqual(ten);
  });
  test("the tab's filter: read (checked, each once, at most 10) and written (removed when empty) in sessionStorage", () => {
    const st = mem();
    expect(UI.readTagFilter(st)).toEqual([]);
    expect(UI.writeTagFilter(st, ["bug", "ui"])).toBe(true);
    expect(st.m.get("piayn.tagFilter")).toBe(`["bug","ui"]`);
    expect(UI.readTagFilter(st)).toEqual(["bug", "ui"]);
    expect(UI.writeTagFilter(st, [])).toBe(true);
    expect(st.m.has("piayn.tagFilter")).toBe(false);
    expect(UI.readTagFilter(mem({ "piayn.tagFilter": `["Bug","bug","-x",5]` }))).toEqual(["bug"]);
    expect(UI.readTagFilter(mem({ "piayn.tagFilter": "{nope" }))).toEqual([]);
    expect(UI.readTagFilter(mem({ "piayn.tagFilter": `{"a":1}` }))).toEqual([]);
    expect(UI.readTagFilter(null)).toEqual([]);
    expect(UI.writeTagFilter({ setItem() { throw new Error("full"); }, removeItem() {} }, ["a"])).toBe(false);
  });
  test("the search words: filterSessions and the launcher's sessions match a session's tags", () => {
    const list = [{ id: "1", title: "Fix login", tags: ["auth"] }, { id: "2", title: "Docs" }];
    expect(UI.filterSessions(list, "auth").map((s: any) => s.id)).toEqual(["1"]);
    expect(UI.filterSessions(list, "fix auth").map((s: any) => s.id)).toEqual(["1"]);
    expect(UI.filterSessions(list, "docs").map((s: any) => s.id)).toEqual(["2"]);
    expect(UI.sessionWords(list[0])).toBe("\nauth");
    expect(UI.sessionWords(list[1])).toBe("");
    // (the launcher's sessions: tests/web-launcher.test.tsx "a session's row is found by its project's path and its tags …")
    const ranked = UI.rankLauncher([{ kind: "session", label: "Fix login", detail: "#1", keywords: "/srv" + UI.sessionWords(list[0]) }, { kind: "session", label: "Docs", detail: "#2", keywords: "" }], "auth");
    expect(ranked.map((r: any) => r.item.detail)).toEqual(["#1"]);
  });
  test("the error codes have texts in every language", () => {
    for (const code of ["session_tags_off", "bad_tags", "tag_secret", "tags_not_here"]) {
      for (const l of I18N_LOCALES) expect([l, code, withLocale(l, () => UI.requestErrorText(code, "x"))].some((x) => x === `err.${code}`)).toBe(false);
    }
  });
});

describe("app.js seams (the page part: web/features/session-tags)", () => {
  test("renderSessions asks sessionFilter once and filters every view with it; newSession / ensureSession emit sessionCreated", () => {
    // (the list: React since Stage 8.5d, web/features/sidebar/List.tsx; the filter run: tests/web-sidebar.test.tsx)
    // (Stage 11.7e, D585) the filter run: tests/web-sidebar.test.tsx "… a feature's filter (hook sessionFilter) in every view"
    // (weak: it runs the recent view; the grouped and the search views' use of it no longer pinned as text); parsed here:
    const list = code(["web/features/sidebar/List.tsx"]);
    expect([callsOf(list, "first", "sessionFilter").length, callsOf(list, "t", "tags.noMatch").length > 0]).toEqual([1, true]);
    // (ensureSession emits sessionCreated: tests/web-page-sessions.test.ts "ensureSession"; newSession's: web/features/new-session, tests/web-new-session.test.ts)
  });
  // (its registrations, the chips, the filter button and strip, the editor, the events and the switch: React since Stage
  // 8.5e, web/features/session-tags, tests/web-session-tags.test.tsx)
  test("index.html: the filter button's place beside the search, the strip, the tag icon; css.d", () => {
    // (Stage 11.7e, D585) the page, the sprite and the stylesheet parsed (tests/helpers/sheet.ts)
    const doc = pageDoc(), slot = doc.getElementById("tag-filter-slot")!, strip = doc.getElementById("tag-filter")!;
    const after = (a: Element, b: string) => (a.compareDocumentPosition(doc.getElementById(b)!) & 2) === 2;
    expect([slot.tagName, slot.className, slot.childNodes.length]).toEqual(["SPAN", "tag-filter-slot", 0]);
    expect([strip.tagName, strip.className, strip.getAttribute("role"), strip.hidden, strip.childNodes.length]).toEqual(["DIV", "tag-filter", "group", true, 0]);
    expect(spriteIds().filter((i) => i === "i-tag").length).toBe(1);
    expect([after(slot, "search"), after(slot, "launch-btn")]).toEqual([true, false]); // (after #search, before #launch-btn)
    expect(decls(".tag-filter-slot")).toEqual({ display: "contents" });
    expect(decls(".s-line:has(> .s-tags)")?.["flex-wrap"]).toBe("wrap");
    const touch = decls(".tag-filter-btn", { wrap: "@media (hover: none), (pointer: coarse)" });
    expect([touch?.["min-width"], touch?.height]).toEqual(["44px", "44px"]); // (touch)
    // Settings > Extensions hands its list over (as spend / push)
    // (the page's lent extListTaken hands it on: tests/web-page-app.test.ts "the lent extListTaken")
  });
  test("the i18n section in four languages, translated", () => {
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("tags.") || k === "ext.session-tags.title" || k === "ext.session-tags.desc");
    expect(keys.length).toBeGreaterThan(20);
    for (const l of I18N_LOCALES) for (const k of keys) expect([l, k, typeof dicts[l]![k]]).toEqual([l, k, "string"]);
    for (const k of ["tags.menu", "tags.filter", "ext.session-tags.title"]) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k)));
      expect(new Set(texts).size).toBe(I18N_LOCALES.length);
    }
    expect(withLocale("en", () => I18N.t("tags.filterOn", { count: 2 }))).toBe("Filter by tag: 2 chosen");
  });
});
