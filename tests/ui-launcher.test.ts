// related: whole-tree web/core/
// Appearance settings, global shortcuts and the Ctrl+K launcher (Stage 2.5u): public/lib.js appearanceChoice, fuzzy,
// rankLauncher, markHits, isTyping, shortcutAction, SHORTCUTS / shortcutKeys (pure), public/theme.js applying the
// saved appearance before paint (run against a fake document and storage), and the app.js / index.html / app.css
// wiring (source checks), with the new texts in all four locales.
// Run: bun test tests/ui-launcher.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, missingFrom, publicSource } from "./helpers/source.ts";
import { callWith, pageFiles } from "./helpers/ast-names.ts";
import { cssRules, decls, hasRule, pageDoc, rulesFor, spriteIds } from "./helpers/sheet.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const DICT = (globalThis as any).PiaynLocales;
const themeSrc = publicSource("theme.js");

/** Runs theme.js against a fake <html> and localStorage holding `stored`; returns the dataset it leaves. */
function runTheme(stored: Record<string, string>, throws = false) {
  const dataset: Record<string, string> = { theme: "dark" };
  const ls = { getItem: (k: string) => { if (throws) throw new Error("denied"); return k in stored ? stored[k] : null; } };
  new Function("document", "localStorage", themeSrc)({ documentElement: { dataset } }, ls);
  return dataset;
}

describe("Stage 2.5u: appearance", () => {
  test("appearanceChoice: a stored choice of the kind, else its default (the first); unknown kinds undefined", () => {
    // (Stage 9.8d, D460) the glass's two: transparency (auto = the OS's prefers-reduced-transparency) and contrast
    // (Stage 12.0c, D609) the content width's default is wide (1040 px): the first
    expect(UI.APPEARANCE).toEqual({ font: ["m", "s", "l"], width: ["wide", "normal", "full"], density: ["comfortable", "compact"], transparency: ["auto", "reduce"], contrast: ["auto", "more"] });
    expect(UI.appearanceChoice("transparency", "reduce")).toBe("reduce");
    expect(UI.appearanceChoice("contrast", "high")).toBe("auto");
    expect(UI.appearanceChoice("font", "l")).toBe("l");
    expect(UI.appearanceChoice("font", null)).toBe("m");
    expect(UI.appearanceChoice("font", "xl")).toBe("m");
    expect(UI.appearanceChoice("width", "full")).toBe("full");
    expect(UI.appearanceChoice("width", "wide ")).toBe("wide");
    expect(UI.appearanceChoice("width", "normal")).toBe("normal");
    expect(UI.appearanceChoice("density", "compact")).toBe("compact");
    expect(UI.appearanceChoice("density", "comfortable")).toBe("comfortable");
    expect(UI.appearanceChoice("nope", "x")).toBeUndefined();
  });
  test("theme.js: its own lists are lib.js APPEARANCE; only a valid non-default choice sets data-<kind>; storage errors leave the defaults", () => {
    // (Stage 11.7e, D585) its lists agree with APPEARANCE by running it: each kind's non-default choices set, its default does not
    for (const [k, vs] of Object.entries(UI.APPEARANCE as Record<string, string[]>)) {
      expect([k, vs.map((v) => runTheme({ [`piayn.${k}`]: v, "piayn.width.picked": "1" })[k] ?? null)]).toEqual([k, vs.map((v, i) => (i ? v : null))]);
    }
    // (Stage 12.0c, D609) a "normal" stored before wide became the default (no piayn.width.picked: it was the default
    // then, choosing it changed nothing) follows the new default; one chosen since (the mark) stays
    expect([runTheme({ "piayn.width": "normal" }), runTheme({ "piayn.width": "normal", "piayn.width.picked": "1" }), runTheme({ "piayn.width": "wide" }), runTheme({ "piayn.width": "full" })])
      .toEqual([{ theme: "dark" }, { theme: "dark", width: "normal" }, { theme: "dark" }, { theme: "dark", width: "full" }]);
    expect(runTheme({ "piayn.font": "l", "piayn.width": "full", "piayn.density": "compact" })).toEqual({ theme: "dark", font: "l", width: "full", density: "compact" });
    expect(runTheme({ "piayn.transparency": "reduce", "piayn.contrast": "more" })).toEqual({ theme: "dark", transparency: "reduce", contrast: "more" });
    expect(runTheme({ "piayn.transparency": "auto", "piayn.contrast": "x" })).toEqual({ theme: "dark" });
    expect(runTheme({ "piayn.font": "m", "piayn.width": "normal", "piayn.density": "comfortable" })).toEqual({ theme: "dark" });
    expect(runTheme({ "piayn.font": "huge", "piayn.width": "<x>", "piayn-theme": "light" })).toEqual({ theme: "light" });
    expect(runTheme({}, true)).toEqual({ theme: "dark" });
    // the theme lines (tests/ui-providers.test.ts) are untouched ("system" drops the attribute), and theme.js still loads first in <head>
    expect(runTheme({ "piayn-theme": "system" })).toEqual({});
    expect([...pageDoc().head.querySelectorAll("script")].map((s) => s.getAttribute("src"))).toEqual(["{{THEME_JS}}"]);
  });
  // (Stage 11.7e, D585) the stylesheet parsed (tests/helpers/sheet.ts): what each selector is given, not the rule's text
  test("app.css: zoom on the transcript columns (never #log), the message box's size, --col for the width, compact spacing", () => {
    expect(decls(":root[data-font=s] .log > .col")?.zoom).toBe(".9");
    expect(decls(":root[data-font=l] .log > .col")?.zoom).toBe("1.15");
    expect(cssRules().filter((r) => r.sels.some((s) => s === ".log" || s === "#log" || / [.#]log$/.test(s)) && "zoom" in r.decls)).toEqual([]);
    // zoom scales the column's px max-width too: divided back so the transcript lines up with the message box
    expect(decls(":root[data-font=s]:not([data-width=full]) .log > .col")?.["max-width"]).toBe("calc(var(--col) / .9)");
    expect(decls(":root[data-font=l]:not([data-width=full]) .log > .col")?.["max-width"]).toBe("calc(var(--col) / 1.15)");
    // the old in-search Ctrl+K hint rule is gone; phone widths hide only the launcher's key hints, not the prefixes
    expect(hasRule(".search:focus-within kbd", { wrap: null })).toBe(false);
    expect(decls(".ln-foot .ln-key", { wrap: "@media (max-width: 599px)" })?.display).toBe("none");
    expect(rulesFor(".ln-foot", { wrap: null }).filter((r) => r.decls.display === "none")).toEqual([]);
    expect(decls(":root[data-font=l] .composer textarea")?.["font-size"]).toBe("18px");
    // (Stage 12.0c, D609) wide (1040) is the default: --col itself; normal the narrower 720
    expect([decls(":root[data-width=normal]")?.["--col"], hasRule(":root[data-width=wide]")]).toEqual(["720px", false]);
    expect(decls(":root[data-width=full]")?.["--col"]).toBe("100%");
    expect([hasRule(":root[data-density=compact] .col"), hasRule(":root[data-density=compact] .session")]).toEqual([true, true]);
  });
  // (the Appearance card's rows — one per lib APPEARANCE kind, their ids, data-*-opt and choices, setAppearance on a
  // choice: tests/web-general.test.tsx "the cards in order …" and "a click or an arrow chooses …"; setAppearance applying
  // and saving a choice: tests/web-frame.test.tsx)
});

describe("Stage 2.5u: fuzzy matching and the launcher's ranking", () => {
  test("fuzzy: contiguous beats scattered, word starts count, far scattered letters do not match, case-insensitive", () => {
    expect(UI.fuzzy("Fix the login loop", "")).toEqual({ score: 0, hits: [] });
    const plain = UI.fuzzy("Fix the Login loop", "login");
    expect(plain.hits).toEqual([8, 9, 10, 11, 12]);
    expect(UI.fuzzy("fix the login loop", "files")).toBeNull();
    const scattered = UI.fuzzy("new session", "nse");
    expect(scattered.hits).toEqual([0, 4, 5]);
    expect(plain.score).toBeGreaterThan(scattered.score);
    expect(UI.fuzzy("abc", "abd")).toBeNull();
    // a word start beats a mid-word hit of the same query
    expect(UI.fuzzy("settings: models", "mod").score).toBeGreaterThan(UI.fuzzy("commodity", "mod").score);
    // spaces in the query are skipped in a scattered match
    expect(UI.fuzzy("new session", "n s").hits).toEqual([0, 4]);
  });
  const items = [
    { kind: "session", label: "Refactor the parser", detail: "web · #3" },
    { kind: "session", label: "Login bug", detail: "api · #2", keywords: "/home/u/api" },
    { kind: "action", label: "New session", detail: "web" },
    { kind: "action", label: "Settings: Models" },
    { kind: "project", label: "api", detail: "~/api" },
    { kind: "project", label: "web", detail: "~/web" },
  ];
  test("rankLauncher: an empty query keeps the order; a query ranks by the label, then the detail at half weight; ties keep the order", () => {
    expect(UI.rankLauncher(items, "").map((r: any) => r.item.label)).toEqual(items.map((x) => x.label));
    const r = UI.rankLauncher(items, "api");
    expect(r.map((x: any) => x.item.label)).toEqual(["api", "Login bug"]); // the project's label first, then the session by its detail
    expect(r[0].hits).toEqual([0, 1, 2]);
    expect(r[1].hits).toEqual([]); // a detail match marks nothing in the label
    expect(UI.rankLauncher(items, "  set mod ").map((x: any) => x.item.label)).toEqual(["Settings: Models"]);
    expect(UI.rankLauncher(items, "zzz")).toEqual([]);
  });
  test("rankLauncher: > @ # keep one kind; the empty list shows only the first LAUNCHER_RECENT sessions (all of them under @); limit", () => {
    expect(UI.rankLauncher(items, ">").map((x: any) => x.item.kind)).toEqual(["action", "action"]);
    expect(UI.rankLauncher(items, "@ log").map((x: any) => x.item.label)).toEqual(["Login bug"]);
    expect(UI.rankLauncher(items, "#").map((x: any) => x.item.label)).toEqual(["api", "web"]);
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: "session", label: `s${i}` }));
    const list = [...many, { kind: "action", label: "New session" }];
    const empty = UI.rankLauncher(list, "");
    expect(empty.length).toBe(UI.LAUNCHER_RECENT + 1);
    expect(empty[empty.length - 1].item.label).toBe("New session");
    expect(UI.rankLauncher(list, "@").length).toBe(20);
    expect(UI.rankLauncher(list, "s", 5).length).toBe(5);
    expect(UI.rankLauncher(null, "x")).toEqual([]);
    expect(UI.rankLauncher([{ kind: "action" }, null, { kind: "action", label: "ok" }], "")).toEqual([{ item: { kind: "action", label: "ok" }, hits: [] }]);
  });
  test("markHits: the label in runs of matched and plain letters", () => {
    expect(UI.markHits("Login bug", [0, 1, 2])).toEqual([["Log", true], ["in bug", false]]);
    expect(UI.markHits("abc", [])).toEqual([["abc", false]]);
    expect(UI.markHits("abc", [0, 2])).toEqual([["a", true], ["b", false], ["c", true]]);
    expect(UI.markHits("", [0])).toEqual([]);
  });
});

describe("Stage 2.5u: global shortcuts", () => {
  const ev = (o: any) => ({ key: "", code: "", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, keyCode: 0, repeat: false, ...o });
  const S = UI.shortcutAction;
  test("Ctrl+K (⌘K on a Mac) is the launcher, by code or by key; not with Shift / Alt, not the other platform's modifier", () => {
    expect(S(ev({ key: "k", code: "KeyK", ctrlKey: true }), {})).toBe("launcher");
    expect(S(ev({ key: "ㅏ", code: "KeyK", ctrlKey: true }), {})).toBe("launcher"); // a Hangul layout: the physical key
    expect(S(ev({ key: "k", code: "KeyV", ctrlKey: true }), {})).toBe("launcher"); // Dvorak: the letter
    expect(S(ev({ key: "t", code: "KeyK", ctrlKey: true }), {})).toBeNull(); // Dvorak's Ctrl+T stays the browser's new tab
    expect(S(ev({ key: "n", code: "KeyK", ctrlKey: true }), {})).toBeNull(); // Colemak's Ctrl+N
    expect(S(ev({ key: "л", code: "KeyK", ctrlKey: true }), {})).toBe("launcher"); // Cyrillic: no Latin letter, the code
    expect(S(ev({ key: "k", code: "KeyK", metaKey: true }), { mac: true })).toBe("launcher");
    expect(S(ev({ key: "k", code: "KeyK", ctrlKey: true }), { mac: true })).toBeNull(); // Ctrl+K edits text on a Mac
    expect(S(ev({ key: "k", code: "KeyK", metaKey: true }), {})).toBeNull();
    expect(S(ev({ key: "K", code: "KeyK", ctrlKey: true, shiftKey: true }), {})).toBeNull();
    expect(S(ev({ key: "k", code: "KeyK", ctrlKey: true, altKey: true }), {})).toBeNull();
    expect(S(ev({ key: "k", code: "KeyK", ctrlKey: true, isComposing: true }), {})).toBeNull();
    expect(S(ev({ key: "Process", code: "KeyK", ctrlKey: true, keyCode: 229 }), {})).toBeNull();
  });
  test("Alt+1…9 a session, Alt+N new, by e.code (Option's characters on a Mac); not with AltGr, not on a Mac while typing", () => {
    expect(S(ev({ key: "1", code: "Digit1", altKey: true }), {})).toEqual({ session: 1 });
    expect(S(ev({ key: "¡", code: "Digit9", altKey: true }), { mac: true })).toEqual({ session: 9 });
    expect(S(ev({ key: "0", code: "Digit0", altKey: true }), {})).toBeNull();
    expect(S(ev({ key: "1", code: "Numpad1", altKey: true }), {})).toBeNull();
    expect(S(ev({ key: "Dead", code: "KeyN", altKey: true }), { mac: true })).toBe("new");
    expect(S(ev({ key: "n", code: "KeyN", altKey: true }), { typing: true })).toBe("new"); // typing elsewhere is fine
    expect(S(ev({ key: "˜", code: "KeyN", altKey: true }), { mac: true, typing: true })).toBeNull();
    expect(S(ev({ key: "1", code: "Digit1", altKey: true }), { altGraph: true })).toBeNull();
    expect(S(ev({ key: "1", code: "Digit1", altKey: true, ctrlKey: true }), {})).toBeNull();
    expect(S(ev({ key: "!", code: "Digit1", altKey: true, shiftKey: true }), {})).toBeNull();
    expect(S(ev({ key: "x", code: "KeyX", altKey: true }), {})).toBeNull();
  });
  test("never on auto-repeat: a held Alt+N makes one session, a held Ctrl+K does not toggle the launcher", () => {
    expect(S(ev({ key: "n", code: "KeyN", altKey: true, repeat: true }), {})).toBeNull();
    expect(S(ev({ key: "1", code: "Digit1", altKey: true, repeat: true }), {})).toBeNull();
    expect(S(ev({ key: "k", code: "KeyK", ctrlKey: true, repeat: true }), {})).toBeNull();
    expect(S(ev({ key: "k", code: "KeyK", metaKey: true, repeat: true }), { mac: true })).toBeNull();
    expect(S(ev({ key: "n", code: "KeyN", altKey: true }), {})).toBe("new");
  });
  test('"?" opens the list while not typing (Shift is how it is typed); never with Ctrl / ⌘ / Alt or on auto-repeat', () => {
    expect(S(ev({ key: "?", code: "Slash", shiftKey: true }), {})).toBe("help");
    expect(S(ev({ key: "?", code: "Minus", shiftKey: true }), { mac: true })).toBe("help"); // another layout's place
    expect(S(ev({ key: "?", code: "Slash", shiftKey: true }), { typing: true })).toBeNull();
    expect(S(ev({ key: "?", code: "Slash", shiftKey: true, ctrlKey: true }), {})).toBeNull();
    expect(S(ev({ key: "?", code: "Slash", shiftKey: true, repeat: true }), {})).toBeNull();
    expect(S(ev({ key: "/", code: "Slash" }), {})).toBeNull();
    expect(S(null, {})).toBeNull();
  });
  test("isTyping: text fields, textareas, selects and editable elements; not buttons, checkboxes, the body", () => {
    expect(UI.isTyping({ nodeType: 1, tagName: "TEXTAREA" })).toBe(true);
    expect(UI.isTyping({ nodeType: 1, tagName: "INPUT", type: "search" })).toBe(true);
    expect(UI.isTyping({ nodeType: 1, tagName: "INPUT", type: "" })).toBe(true);
    expect(UI.isTyping({ nodeType: 1, tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(UI.isTyping({ nodeType: 1, tagName: "INPUT", type: "radio" })).toBe(false);
    expect(UI.isTyping({ nodeType: 1, tagName: "SELECT" })).toBe(true);
    expect(UI.isTyping({ nodeType: 1, tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(UI.isTyping({ nodeType: 1, tagName: "BUTTON" })).toBe(false);
    expect(UI.isTyping({ nodeType: 9 })).toBe(false); // the document (a keydown with nothing focused)
    expect(UI.isTyping(null)).toBe(false);
  });
  test("SHORTCUTS: the sections and rows in order (a later registerShortcut row or section may come anywhere: Stage 3.0k); every row's text exists in all locales; Mod is ⌘ or Ctrl; … is plain", () => {
    const rows = (list: any[]) => list.flatMap(([sec, r]: any) => r.map(([keys, text]: any) => `${sec} | ${keys} | ${text}`));
    expect(missingFrom(UI.SHORTCUTS.map(([sec]: any) => sec), ["keys.general", "keys.sessions", "keys.composer"])).toEqual([]);
    expect(missingFrom(rows(UI.SHORTCUTS), rows([
      ["keys.general", [["Mod K", "keys.launcher"], ["?", "keys.help"], ["Esc", "keys.close"]]],
      ["keys.sessions", [["Alt 1 … Alt 9", "keys.jump"], ["Alt N", "keys.new"], ["Mod F", "keys.find"]]],
      ["keys.composer", [["Mod Enter", "keys.send"], ["Enter", "keys.newline"], ["/", "keys.commands"], ["@", "keys.mention"], ["↑", "keys.history"], ["Esc Esc", "keys.stop"]]],
    ]))).toEqual([]);
    // the shape every entry keeps: [section key, [[keys, text key], ...]], one section per key
    const secs = UI.SHORTCUTS.map(([sec]: any) => sec);
    expect(secs.filter((s: string, i: number) => secs.indexOf(s) !== i)).toEqual([]);
    for (const [sec, r] of UI.SHORTCUTS) for (const row of r) expect([sec, row.length, typeof row[0], typeof row[1]]).toEqual([sec, 2, "string", "string"]);
    for (const [title, rows] of UI.SHORTCUTS) {
      for (const l of I18N_LOCALES) expect([l, title, typeof DICT[l][title]]).toEqual([l, title, "string"]);
      for (const [, what] of rows) for (const l of I18N_LOCALES) expect([l, what, typeof DICT[l][what]]).toEqual([l, what, "string"]);
    }
    expect(UI.shortcutKeys("Mod K", true)).toEqual([["⌘", true], ["K", true]]);
    expect(UI.shortcutKeys("Mod K", false)).toEqual([["Ctrl", true], ["K", true]]);
    expect(UI.shortcutKeys("Alt 1 … Alt 9", false)).toEqual([["Alt", true], ["1", true], ["…", false], ["Alt", true], ["9", true]]);
  });
});

// (Stage 8.5h) the launcher, the shortcuts list, the global keys and their entries are React (web/features/launcher):
// their behaviour runs in tests/web-launcher.test.tsx; what is left here is the page's
describe("Stage 2.5u: the page", () => {
  test("index.html: the launcher button replaces the search box's Ctrl K hint; the launcher and keys dialogs are drawn by React; the icons", () => {
    expect(callWith(pageFiles(), "$", "search")).toBe(0); // (Stage 8.9c: the page's calls, parsed)
    const doc = pageDoc(); // (Stage 11.7e, D585: the page parsed)
    expect([doc.querySelector("#search")?.getAttribute("enterkeyhint"), doc.querySelector("#search + kbd")]).toEqual(["go", null]);
    const btn = doc.getElementById("launch-btn")!;
    expect([btn.tagName, btn.className, btn.getAttribute("type"), btn.getAttribute("aria-haspopup"), btn.getAttribute("aria-controls")]).toEqual(["BUTTON", "launch-btn", "button", "dialog", "launcher"]);
    expect([doc.getElementById("launcher"), doc.getElementById("keys")]).toEqual([null, null]);
    expect(["i-command", "i-keyboard", "i-message"].filter((id) => !spriteIds().includes(id))).toEqual([]);
    expect(missingFrom(pageRegistries().overlays.login!.map((h) => h.who), ["launcher", "keys"])).toEqual([]); // (Stage 3.0s: showLogin closes the "login" occasion)
  });
  test("the new texts in all four locales", () => {
    // (the t() keys: tests/lint-i18n-keys.test.ts, Stage 11.7k; the ones made from a value:)
    const keys = ["appearance.font", "appearance.fontS", "appearance.fontM", "appearance.fontL", "appearance.width", "appearance.widthNormal", "appearance.widthWide", "appearance.widthFull", "appearance.density", "appearance.densityComfortable", "appearance.densityCompact", "launcher.kindSession", "launcher.kindProject", "launcher.kindAction"];
    for (const l of I18N_LOCALES) for (const k of keys) expect([l, k, typeof DICT[l][k]]).toEqual([l, k, "string"]);
    expect(DICT.en["launcher.button"]).toContain("{keys}");
    expect(DICT.en["settings.general.lede"]).toContain("appearance");
  });
});
