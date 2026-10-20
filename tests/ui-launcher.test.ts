// Appearance settings, global shortcuts and the Ctrl+K launcher (Stage 2.5u): public/lib.js appearanceChoice, fuzzy,
// rankLauncher, markHits, isTyping, shortcutAction, SHORTCUTS / shortcutKeys (pure), public/theme.js applying the
// saved appearance before paint (run against a fake document and storage), and the app.js / index.html / app.css
// wiring (source checks), with the new texts in all four locales.
// Run: bun test tests/ui-launcher.test.ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, between, cssSource, fnBody, hookFns, htmlSource, loadLib, missingFrom, overlayNames, overlayRegs, publicSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const DICT = (globalThis as any).PiaynLocales;
const app = appSource();
const html = htmlSource();
const css = cssSource();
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
    expect(UI.APPEARANCE).toEqual({ font: ["m", "s", "l"], width: ["normal", "wide", "full"], density: ["comfortable", "compact"] });
    expect(UI.appearanceChoice("font", "l")).toBe("l");
    expect(UI.appearanceChoice("font", null)).toBe("m");
    expect(UI.appearanceChoice("font", "xl")).toBe("m");
    expect(UI.appearanceChoice("width", "full")).toBe("full");
    expect(UI.appearanceChoice("width", "wide ")).toBe("normal");
    expect(UI.appearanceChoice("density", "compact")).toBe("compact");
    expect(UI.appearanceChoice("density", "comfortable")).toBe("comfortable");
    expect(UI.appearanceChoice("nope", "x")).toBeUndefined();
  });
  test("theme.js: its own lists are lib.js APPEARANCE; only a valid non-default choice sets data-<kind>; storage errors leave the defaults", () => {
    const m = /const kinds = (\{[^}]+\});/.exec(themeSrc);
    expect(m).not.toBeNull();
    expect(new Function(`return ${m![1]}`)()).toEqual(UI.APPEARANCE);
    expect(runTheme({ "piayn.font": "l", "piayn.width": "full", "piayn.density": "compact" })).toEqual({ theme: "dark", font: "l", width: "full", density: "compact" });
    expect(runTheme({ "piayn.font": "m", "piayn.width": "normal", "piayn.density": "comfortable" })).toEqual({ theme: "dark" });
    expect(runTheme({ "piayn.font": "huge", "piayn.width": "<x>", "piayn-theme": "light" })).toEqual({ theme: "light" });
    expect(runTheme({}, true)).toEqual({ theme: "dark" });
    // the theme lines (tests/ui-providers.test.ts) are untouched, and theme.js still loads first in <head>
    expect(themeSrc).toContain('else if (t === "system") delete document.documentElement.dataset.theme;');
    expect(html.indexOf('<script src="{{THEME_JS}}"></script>')).toBeLessThan(html.indexOf("</head>"));
  });
  test("app.css: zoom on the transcript columns (never #log), the message box's size, --col for the width, compact spacing", () => {
    expect(css).toContain(":root[data-font=s] .log > .col{ zoom:.9; }");
    expect(css).toContain(":root[data-font=l] .log > .col{ zoom:1.15; }");
    expect(css).not.toMatch(/\.log\{[^}]*zoom/);
    // zoom scales the column's px max-width too: divided back so the transcript lines up with the message box
    expect(css).toContain(":root[data-font=s]:not([data-width=full]) .log > .col{ max-width:calc(var(--col) / .9); }");
    expect(css).toContain(":root[data-font=l]:not([data-width=full]) .log > .col{ max-width:calc(var(--col) / 1.15); }");
    // the old in-search Ctrl+K hint rule is gone; phone widths hide only the launcher's key hints, not the prefixes
    expect(css).not.toContain(".search:focus-within kbd");
    expect(css).toContain(".ln-foot .ln-key{ display:none; }");
    expect(css).not.toContain(".ln-foot{ display:none; }");
    expect(css).toContain(":root[data-font=l] .composer textarea{ font-size:18px; }");
    expect(css).toContain(":root[data-width=wide]{ --col:1040px; }");
    expect(css).toContain(":root[data-width=full]{ --col:100%; }");
    expect(css).toContain(":root[data-density=compact] .col{");
    expect(css).toContain(":root[data-density=compact] .session{");
  });
  test("settings > general: an Appearance card with three radio groups; app.js applies, saves and syncs them", () => {
    for (const k of ["font", "width", "density"]) {
      expect(html).toContain(`<div id="sg-${k}" class="seg st-seg" role="radiogroup" aria-labelledby="sg-${k}-h">`);
      for (const v of UI.APPEARANCE[k]) expect(html).toContain(`data-${k}-opt="${v}"`);
    }
    const set = between(app, "function setAppearance(kind, v) {");
    expect(set).toContain("v = appearanceChoice(kind, v);");
    expect(set).toContain("if (v === APPEARANCE[kind][0]) delete root.dataset[kind]; else root.dataset[kind] = v;");
    expect(set).toContain("try { localStorage.setItem(`piayn.${kind}`, v); } catch {}");
    expect(between(app, "function syncSettingsGeneral() {")).toContain("for (const k of Object.keys(APPEARANCE)) for (const b of $(`sg-${k}`).querySelectorAll(`[data-${k}-opt]`)) setRadio(b, b.getAttribute(`data-${k}-opt`) === appearance[k]);");
    expect(app).toContain("for (const k of Object.keys(APPEARANCE)) radioGroup($(`sg-${k}`), (b) => setAppearance(k, b.getAttribute(`data-${k}-opt`)));");
    expect(app).toContain('$("sg-keys").onclick = () => openKeys();');
  });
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
      ["keys.composer", [["Enter", "keys.send"], ["Shift Enter", "keys.newline"], ["/", "keys.commands"], ["@", "keys.mention"], ["↑", "keys.history"], ["Esc Esc", "keys.stop"]]],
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

describe("Stage 2.5u: app.js wiring", () => {
  test("Ctrl+K no longer focuses the session search; the global handler uses shortcutAction with e.code, isTyping and AltGraph", () => {
    expect(app).not.toContain('$("search").focus();\n  $("search").select();');
    const h = between(app, "// Global shortcuts (Stage 2.5u;", "\n});\n");
    expect(h).toContain("if ($(\"app\").hidden || pk || e.defaultPrevented) return;");
    expect(h).toContain('const act = shortcutAction(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) });');
    expect(h).toContain("if (ln) { closeLauncher(true); return; }");
    expect(h).toContain("if (!$(\"app\").inert) openLauncher();");
    // a modal blocks the other shortcuts; each one runs its action
    expect(h.indexOf('if ($("app").inert) return;')).toBeLessThan(h.indexOf('if (act === "new") newSession();'));
    expect(h).toContain('else if (act === "help") openKeys();');
    expect(h).toContain("else if (act.session) openNthSession(act.session);");
    const nth = between(app, "function openNthSession(n) {");
    expect(nth).toContain('const a = [...$("sessions").querySelectorAll("a.session")][n - 1];');
    expect(nth).toContain("openSession(a.dataset.id, a.dataset.title);");
    // the shortcut handler comes after isMac (a const: an earlier use is a TDZ error at the first key)
    expect(app.indexOf("const isMac =")).toBeLessThan(app.indexOf("// Global shortcuts (Stage 2.5u;"));
  });
  test("the launcher: a modal (#app inert, a back-stack layer, the focus back), Esc consumed, rows built with el(), rankLauncher", () => {
    const open = between(app, "function openLauncher() {");
    expect(open).toContain('backStack.open("launcher", () => closeLauncher(true));');
    expect(open).toContain('$("app").inert = true;');
    expect(open).toContain('$("ln-q").focus();');
    const close = between(app, "function closeLauncher(refocus) {");
    expect(close).toContain('backStack.close("launcher");');
    expect(close).toContain('$("app").inert = false;');
    expect(close).toContain("syncInert();");
    expect(between(app, '$("launcher").addEventListener("keydown"', "\n});\n")).toContain('if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLauncher(true); }');
    const render = between(app, "function renderLauncher() {");
    expect(render).toContain('ln.rows = rankLauncher(ln.items, $("ln-q").value);');
    expect(render).toContain('label.append(hit ? el("mark", "", text) : document.createTextNode(text));');
    expect(render).toContain('li.setAttribute("role", "option");');
    // a row runs after the launcher closed (its action places the focus and its own history entry)
    const run = between(app, "function runLauncher(i) {");
    expect(run.indexOf("closeLauncher(false);")).toBeLessThan(run.indexOf("r.item.run();"));
    // sessions, projects and the actions
    // (Stage 3.0o: launcherItems emits "launcher"; every entry is an App.on("launcher", ...) line next to its feature)
    const items = hookFns(app, "launcher").map((f) => (/^\w+$/.test(f) ? fnBody(app, f) : f)).join("\n"); // (a named handler: its body)
    for (const s of ['kind: "session"', 'kind: "project"', '"session.new"', '"project.newSession"', '"project.add"', '"find.open"', '"changes.open"', '"menu.export"', '"settings.appearance"', '"launcher.settings"', '"keys.title"', "showProject(p.id)"]) expect(items).toContain(s);
    expect(items).toContain("backStack.whenIdle(() => { openSettings(\"general\");");
    // the open session's actions leave settings first (openFind does nothing under settings)
    for (const s of ["{ leaveSettings(); openFind(); }", "{ leaveSettings(); openChanges(current); }", "{ leaveSettings(); exportSession(currentRow()); }", "{ leaveSettings(); editInstructions(current); }"]) expect(items).toContain(s);
    // the login screen closes both; a language switch re-renders them
    expect(missingFrom(overlayNames(app, "login"), ["launcher", "keys"])).toEqual([]); // (Stage 3.0s: showLogin closes the "login" occasion)
    expect(overlayRegs(app).filter((r) => r.name === "launcher" || r.name === "keys").map((r) => r.close)).toEqual(["() => closeLauncher()", "closeKeys"]);
    expect(app).toContain("syncLaunchBtn(); relocalizeLauncher();");
  });
  test("the shortcuts list: a modal with a back-stack layer; Esc consumed; built from SHORTCUTS", () => {
    const open = between(app, "function openKeys() {");
    expect(open).toContain('backStack.open("keys", closeKeys);');
    expect(open).toContain('$("app").inert = true;');
    expect(between(app, "function closeKeys() {")).toContain('backStack.close("keys");');
    expect(between(app, "function renderKeys() {")).toContain("for (const [title, rows] of SHORTCUTS) {");
    expect(app).toContain('if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeKeys(); }');
  });
  test("index.html: the launcher button replaces the search box's Ctrl K hint; the launcher and keys dialogs", () => {
    expect(html).not.toMatch(/enterkeyhint="go"><kbd/);
    expect(html).toContain('<button id="launch-btn" class="launch-btn" type="button" aria-haspopup="dialog" aria-controls="launcher">');
    expect(html).toContain('<div id="launcher" class="confirm launcher" hidden>');
    expect(html).toContain('role="combobox" aria-expanded="true" aria-controls="ln-list"');
    expect(html).toContain('<ul id="ln-list" class="ln-list" role="listbox"');
    expect(html).toContain('<div id="keys" class="confirm" hidden>');
    for (const id of ["i-command", "i-keyboard", "i-message"]) expect(html).toContain(`<symbol id="${id}"`);
  });
  test("the new texts in all four locales", () => {
    const keys = ["settings.appearance", "appearance.font", "appearance.fontS", "appearance.fontM", "appearance.fontL", "appearance.width", "appearance.widthNormal", "appearance.widthWide", "appearance.widthFull", "appearance.density", "appearance.densityComfortable", "appearance.densityCompact", "launcher.title", "launcher.button", "launcher.placeholder", "launcher.results", "launcher.empty", "launcher.move", "launcher.open", "launcher.close", "launcher.prefixes", "launcher.kindSession", "launcher.kindProject", "launcher.kindAction", "launcher.settings", "launcher.archived", "keys.title", "keys.done"];
    for (const l of I18N_LOCALES) for (const k of keys) expect([l, k, typeof DICT[l][k]]).toEqual([l, k, "string"]);
    expect(DICT.en["launcher.button"]).toContain("{keys}");
    expect(DICT.en["settings.general.lede"]).toContain("appearance");
  });
});
