// Settings > Subagents & team (Stage 3.8k, D153; a card of Settings > Models since Stage 3.4r, D111) in the UI —
// lib.d/subagent-models.js (the tab after "models"; the add card's rows: the model list's groups with a checkbox each,
// listed keys gone from the model list, the full list locking the unchecked rows; the chips and the tab's count; where
// the focus goes once a chip is removed; the error code), the texts in the i18n section linked-models of every
// dictionary, index.html's tab, the Models tab's link and fold, and app.js's fold of the default model card. The tab
// itself is React since Stage 8.2g: tests/web-subagent-models.test.tsx. Browser-less (tests/e2e.d/agent-models-tab.ts
// clicks it in Chrome). Run: bun test tests/ui-subagent-models.test.ts
import { describe, expect, test } from "bun:test";
import { fakeDoc } from "./helpers/fakedom.ts";
import { appSource, fnBody, htmlSource, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const html = htmlSource();
const libFrag = publicSource("lib.d/subagent-models.js");

const M = (provider: string, id: string, name?: string, providerName?: string) => ({ provider, id, name: name ?? id, providerName: providerName ?? provider });
const MODELS = [M("stub-key", "stub-key-model", "Stub Key model", "Stub Key"), M("stub-key", "stub-key-text", "Stub Key text model", "Stub Key"), M("piayn-stub", "stub", "stub", "Piayn Stub")];

describe("lib.d/subagent-models.js", () => {
  test("the tab: right after models (registerSettingsTab's after), its route", () => {
    const tabs = UI.SETTINGS_TABS;
    expect([tabs[tabs.indexOf("models") + 1], tabs.at(-1), UI.settingsRoute("settings/agent-models")]).toEqual(["agent-models", "general", "agent-models"]);
    expect(libFrag).toContain('api.registerSettingsTab("agent-models", "models");');
  });

  test("subagentModelRows: provider groups (no Favorites group), checked rows, gone keys apart, the query, a full list locks the rest", () => {
    const v = UI.subagentModelRows(MODELS, ["stub-key/stub-key-text", "openai/gone", 7], "", 50);
    expect(v.groups.map((g: any) => [g.label, g.rows.map((r: any) => [r.key, r.name, r.on, r.locked])])).toEqual([
      ["Piayn Stub", [["piayn-stub/stub", "stub", false, false]]],
      ["Stub Key", [["stub-key/stub-key-model", "Stub Key model", false, false], ["stub-key/stub-key-text", "Stub Key text model", true, false]]],
    ]);
    expect([v.gone, v.count, v.full]).toEqual([[{ key: "openai/gone", on: true }], 2, false]);
    // the query: model rows by every word (as the other lists), gone keys by their key
    const q = UI.subagentModelRows(MODELS, ["openai/gone"], "text", 50);
    expect([q.groups.flatMap((g: any) => g.rows.map((r: any) => r.key)), q.gone]).toEqual([["stub-key/stub-key-text"], []]);
    expect(UI.subagentModelRows(MODELS, ["openai/gone"], "gone", 50).gone).toEqual([{ key: "openai/gone", on: true }]);
    // full: the unchecked rows are locked (an addition would be refused), the checked ones stay changeable
    const full = UI.subagentModelRows(MODELS, ["piayn-stub/stub"], "", 1);
    expect([full.full, full.groups.flatMap((g: any) => g.rows.map((r: any) => [r.key, r.locked]))]).toEqual([true, [["piayn-stub/stub", false], ["stub-key/stub-key-model", true], ["stub-key/stub-key-text", true]]]);
    // malformed input: nothing
    expect(UI.subagentModelRows(null, null)).toEqual({ groups: [], gone: [], count: 0, full: false });
    expect(UI.favoritesState).toBeUndefined(); // (never reads the favorites)
  });

  test("subagentModelChips: the list's order, name and provider name, a gone key as itself; the count (the badge), full", () => {
    const c = UI.subagentModelChips(MODELS, ["stub-key/stub-key-text", "openai/gone", 7, "piayn-stub/stub", "openai/gone"], 50);
    expect(c).toEqual({
      chips: [
        { key: "stub-key/stub-key-text", name: "Stub Key text model", provider: "Stub Key", gone: false },
        { key: "openai/gone", name: "openai/gone", provider: "", gone: true },
        { key: "piayn-stub/stub", name: "stub", provider: "Piayn Stub", gone: false },
      ],
      count: 3, full: false,
    });
    expect(UI.subagentModelChips([M("p", "only-id", ""), { provider: "q", id: "no-name" }], ["p/only-id", "q/no-name"], 2)).toEqual({
      chips: [{ key: "p/only-id", name: "only-id", provider: "p", gone: false }, { key: "q/no-name", name: "no-name", provider: "q", gone: false }], count: 2, full: true,
    });
    expect(UI.subagentModelChips(null, null, 50)).toEqual({ chips: [], count: 0, full: false });
  });

  test("subagentChipFocus: the next chip (same index), the one before for the last, none (-1) when it was the only one", () => {
    expect([UI.subagentChipFocus(0, 3), UI.subagentChipFocus(1, 3), UI.subagentChipFocus(2, 3), UI.subagentChipFocus(0, 1), UI.subagentChipFocus(0, 0)]).toEqual([0, 1, 1, -1, -1]);
  });

  test("the error code: bad_subagent_models shows sml.err.bad in every language; unknown_model keeps its text", () => {
    for (const loc of ["ko", "en", "ja", "zh-CN"]) {
      withLocale(loc, () => {
        expect(UI.requestErrorText("bad_subagent_models", "x", {})).toBe(I18N.t("sml.err.bad"));
        expect(I18N.t("sml.err.bad")).not.toBe("sml.err.bad");
        expect(UI.requestErrorText("unknown_model", "x", {})).toBe(I18N.t("err.unknown_model"));
      });
    }
    expect(libFrag).toContain('api.registerErrors({ bad_subagent_models: "sml.err.bad" });');
  });
});

describe("i18n section linked-models", () => {
  test("every dictionary has it between launcher and login, the same keys (sml.* and the tab's name, SHORT), ko in the -요 style", () => {
    const keys: Record<string, string[]> = {};
    for (const loc of ["ko", "en", "ja", "zh-CN"]) {
      const src = publicSource(`i18n/${loc}.js`);
      const at = src.indexOf("    // ---- linked-models\n");
      expect([loc, at > src.indexOf("    // ---- launcher\n"), at < src.indexOf("    // ---- login\n")]).toEqual([loc, true, true]);
      const sec = src.slice(at, src.indexOf("    // ---- login\n"));
      keys[loc] = [...sec.matchAll(/^\s+"([\w.-]+)":/gm)].map((m) => m[1]!);
      for (const k of keys[loc]!) expect([k, k.startsWith("sml.") || k === "settings.agent-models"]).toEqual([k, true]);
      for (const k of ["settings.agent-models", "sml.gone", "sml.allowedTag"]) expect(sec).toMatch(new RegExp(`"${k.replace(/\./g, "\\.")}": "[^"]+", // SHORT\\n`));
      // the Models tab's fold button (section settings)
      expect(src).toMatch(/"settings\.models\.change": "[^"]+", \/\/ SHORT\n\s+"settings\.models\.fold": "[^"]+", \/\/ SHORT\n/);
    }
    for (const loc of ["en", "ja", "zh-CN"]) expect(keys[loc]).toEqual(keys.ko);
    for (const k of ["settings.agent-models", "sml.lede", "sml.allowed", "sml.none", "sml.remove", "sml.removeHint", "sml.badge", "sml.pinned", "sml.gone", "sml.add", "sml.search", "sml.showAll", "sml.hideAll", "sml.allowedTag", "sml.moved", "sml.movedCount", "sml.failed", "sml.saveFailed", "sml.err.bad"]) expect(keys.ko).toContain(k);
    withLocale("ko", () => {
      for (const k of ["sml.none", "sml.pinned", "sml.err.bad", "sml.lede", "sml.removeHint", "sml.moved"]) expect([k, /요\.?$/.test(I18N.t(k))]).toEqual([k, true]);
      for (const k of ["sml.failed", "sml.saveFailed"]) expect(I18N.t(k, { error: "x" })).toEndWith("요: x");
      expect(I18N.t("sml.movedCount", { count: 4 })).toEndWith("지금 4개 허용");
    });
    withLocale("en", () => {
      expect([I18N.t("sml.badge", { count: 1 }), I18N.t("sml.badge", { count: 3 }), I18N.t("sml.showAll", { count: 113 })]).toEqual(["1 allowed model", "3 allowed models", "Show all models (113)"]);
    });
  });
});

describe("index.html", () => {
  test("the tab after Models (users icon, the badge hidden from the name, described by the count's words), its pane (React draws it), the sprite's users", () => {
    const tabs = [...html.matchAll(/id="st-tab-([\w-]+)"/g)].map((m) => m[1]);
    expect(tabs.slice(tabs.indexOf("models"), tabs.indexOf("models") + 2)).toEqual(["models", "agent-models"]);
    expect(html).toContain('<button id="st-tab-agent-models" class="st-tab" type="button" role="tab" data-tab="agent-models" aria-controls="st-agent-models" aria-selected="false" tabindex="-1" aria-describedby="sml-badge-sr"><svg class="i"><use href="#i-users"/></svg><span data-i18n="settings.agent-models"></span><b id="sml-badge" class="st-badge" aria-hidden="true" hidden></b></button>');
    expect(html).toContain('<section id="st-agent-models" class="st-pane" role="tabpanel" aria-labelledby="st-tab-agent-models" tabindex="-1" hidden></section>');
    expect(html.match(/<symbol id="i-users" /g)?.length).toBe(1);
  });

  test("the Models tab: the default model folded (#sm-change controls #sm-pick, which holds the search and the list), the link to the new tab last", () => {
    const models = html.slice(html.indexOf('id="st-models"'), html.indexOf('id="st-agent-models"'));
    expect(models).toContain('<button id="sm-change" type="button" class="btn btn-outline sm-change" aria-expanded="false" aria-controls="sm-pick">');
    const pick = models.slice(models.indexOf('<div id="sm-pick" class="sm-pick" hidden>'));
    expect([pick.length < models.length, pick.indexOf('id="sm-search"') > 0, pick.indexOf('id="sm-list"') > pick.indexOf('id="sm-search"')]).toEqual([true, true, true]);
    expect(models.indexOf('id="sm-msg"')).toBeLessThan(models.indexOf('id="sm-pick"')); // (the save message shows folded too)
    expect(models.indexOf('id="sml-link"')).toBeGreaterThan(models.indexOf('id="sm-titles"'));
    expect(models).not.toContain("sml-card");
  });
});

describe("app.js: the default model card folded", () => {
  test("syncSmFold from renderSettingsModels: #sm-pick shown only when opened and not pinned; the button's state and text", () => {
    expect(fnBody(app, "renderSettingsModels")).toContain("syncSmFold();");
    const ids: Record<string, any> = {};
    for (const id of ["sm-pick", "sm-change", "sm-change-t"]) ids[id] = fakeDoc.createElement("div");
    const sync = (open: boolean, pinned: boolean) => new Function("$", "t", "smOpen", "mePinned", `"use strict";\n${fnBody(app, "syncSmFold")}\n}\nsyncSmFold();`)((id: string) => ids[id], (k: string) => `T:${k}`, open, pinned);
    const st = () => [ids["sm-pick"].hidden, ids["sm-change"].disabled, ids["sm-change"].getAttribute("aria-expanded"), ids["sm-change-t"].textContent];
    sync(false, false);
    expect(st()).toEqual([true, false, "false", "T:settings.models.change"]);
    sync(true, false);
    expect(st()).toEqual([false, false, "true", "T:settings.models.fold"]);
    sync(true, true); // --model: folded, the button off (#sm-lock says why)
    expect(st()).toEqual([true, true, "false", "T:settings.models.change"]);
    expect(app).toContain("let smMsg = null, smBusy = false, smOpen = false;");
  });
});
