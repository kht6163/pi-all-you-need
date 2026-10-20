// Settings > Extensions in the UI (Stage 3.1a): lib.d/extensions.js (the tab before general, its error codes,
// extensionRows / extensionChoice / extensionNote), the texts in every language, and source checks of index.html (the tab
// and its panel), app.js (App.settingsPane: selectTab and catchUp load a registered tab) and app.d/extensions.js (its
// registration lines). Browser-less; tests/e2e.test.ts switches one in a real page.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, between, cssSource, fnBody, hookFns, htmlSource, loadLib, publicSource } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();

describe("lib.d/extensions.js", () => {
  test("the tab comes right before general (and opens by its URL); its error codes have texts", () => {
    // (another feature's tab may come between them: memory, Stage 3.1b)
    expect([UI.SETTINGS_TABS.filter((t: string) => t === "extensions" || t === "general"), UI.SETTINGS_TABS.at(-1)]).toEqual([["extensions", "general"], "general"]);
    expect(UI.settingsRoute("settings/extensions")).toBe("extensions");
    for (const code of ["unknown_extension", "bad_extension"]) expect(UI.requestErrorText(code, "server text")).toBe(I18N.t(`err.${code}`));
  });

  test("extensionRows: the server's rows with their texts (an id without texts shows itself); malformed rows left out", () => {
    I18N.setLocale("en");
    const rows = UI.extensionRows({ extensions: [
      { id: "context-files", on: false, default: true, set: true },
      { id: "brand-new", on: true, default: true, set: false },
      { id: "Bad", on: true, default: true }, { id: "x", on: "yes", default: true }, { on: true, default: true }, null, "s",
    ] });
    expect(rows).toEqual([
      { id: "context-files", on: false, default: true, set: true, title: I18N.t("ext.context-files.title"), desc: I18N.t("ext.context-files.desc") },
      { id: "brand-new", on: true, default: true, set: false, title: "brand-new", desc: "" },
    ]);
    expect(rows[0].title).toBe("Project context files (AGENTS.md / CLAUDE.md)");
    for (const v of [null, undefined, {}, { extensions: "x" }]) expect(UI.extensionRows(v)).toEqual([]);
    // rows already made go through again unchanged (a language switch re-derives only the texts)
    expect(UI.extensionRows({ extensions: rows })).toEqual(rows);
  });

  test("extensionChoice: back at its default it follows the default (null); extensionNote: default or changed", () => {
    const row = { id: "context-files", on: true, default: true };
    expect([UI.extensionChoice(row, false), UI.extensionChoice({ ...row, on: false }, true)]).toEqual([{ id: "context-files", on: false }, { id: "context-files", on: null }]);
    expect(UI.extensionChoice({ id: "m", on: false, default: false }, true)).toEqual({ id: "m", on: true });
    I18N.setLocale("en");
    expect([UI.extensionNote(row), UI.extensionNote({ ...row, on: false }), UI.extensionNote({ id: "m", on: false, default: false })])
      .toEqual(["Default: on", "Changed (default: on)", "Default: off"]);
  });
});

describe("Settings > Extensions in the page", () => {
  test("every language has the texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => (k.startsWith("ext.") && !k.startsWith("ext.memory.")) || k === "settings.extensions" || k === "settings.extensions.lede" || k.endsWith("_extension"));
    expect(keys.length).toBe(18);
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const loc of Object.keys(dicts)) for (const k of keys) expect([loc, k, holes(dicts[loc]![k] ?? "")]).toEqual([loc, k, holes(dicts.en![k]!)]);
  });

  test("index.html: the tab before general and its panel (lede, list, status line)", () => {
    const html = htmlSource();
    expect(html).toContain('<button id="st-tab-extensions" class="st-tab" type="button" role="tab" data-tab="extensions" aria-controls="st-extensions" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-puzzle"/></svg><span data-i18n="settings.extensions"></span></button>');
    expect(html.indexOf('id="st-tab-extensions"')).toBeLessThan(html.indexOf('id="st-tab-general"'));
    const pane = html.slice(html.indexOf('<section id="st-extensions"'), html.indexOf('<section id="st-general"'));
    expect(pane).toContain('role="tabpanel" aria-labelledby="st-tab-extensions" tabindex="-1" hidden');
    for (const s of ['data-i18n="settings.extensions.lede"', 'id="se-list"', 'id="se-msg" class="pv-meta" role="status" hidden']) expect(pane).toContain(s);
    expect((html.match(/id="i-puzzle"/g) ?? []).length).toBe(1);
  });

  test("app.js: a registered pane loads when its tab is selected and when the page catches up; registration checked", () => {
    const app = appSource();
    expect(between(app, "function selectTab(")).toContain("else if (settingsPanes.has(tab)) settingsPanes.get(tab)();\n  else { syncSettingsGeneral(); loadAbout(); }");
    expect(fnBody(app, "catchUp")).toContain("else if (settingsPanes.has(settingsTab)) settingsPanes.get(settingsTab)();");
    const reg = between(app, "App.settingsPane = ", "\n};\n");
    expect(reg).toContain("settingsPanes.has(tab) || !SETTINGS_TABS.includes(tab) || !$(`st-tab-${tab}`) || !$(`st-${tab}`)");
    // one registration per tab, on one line at column 0, from the feature's fragment
    expect([...app.matchAll(/^App\.settingsPane\("([\w-]+)", \{ load: (\w+) \}\);$/gm)].map((m) => [m[1], m[2]])).toContainEqual(["extensions", "loadExtensions"]);
    expect(publicSource("app.js").indexOf("App.settingsPane(\"extensions\"")).toBeGreaterThan(app.indexOf("// ---- Settings > Extensions"));
  });

  test("app.d/extensions.js: GET to load, POST the choice, the old value back on a failure, relocalized while shown", () => {
    const app = appSource();
    const load = fnBody(app, "loadExtensions");
    expect(load).toContain('const r = await api("/api/extensions");');
    expect(load).toContain("extList = extensionRows(r);");
    // a fresh list clears the last save's line (it may contradict a switch changed in another tab), and the line is hidden
    expect(load).toContain("extMsg = null;");
    expect(fnBody(app, "renderExtensions")).toContain("setExtMsg(extMsg && extMsg.fn, extMsg && extMsg.kind);");
    // a load that a save overtook does not overwrite the save's answer
    expect(load).toContain("if (seq !== extSeq) return;");
    const save = fnBody(app, "saveExtension");
    expect(save).toContain('api("/api/extensions", { method: "POST", body: JSON.stringify(extensionChoice(row, on)) })');
    expect(save).toContain("extList = prev;");
    // a click on the state shown still POSTs (the card may be stale: changed from another tab)
    expect(save).toContain("if (extBusy || !row) return;");
    expect(save).not.toContain("row.on === on");
    expect(save).toContain("extSeq++;");
    expect(fnBody(app, "extCard")).toContain('radioGroup(seg, (b) => saveExtension(row.id, b.dataset.extOpt === "on"));');
    expect(hookFns(app, "relocalize")).toContain('() => { if (page === "settings" && settingsTab === "extensions") renderExtensions(); }');
    expect(cssSource()).toContain(".se-list{ display:flex; flex-direction:column;");
  });
});
