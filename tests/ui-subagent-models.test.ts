// Settings > Subagents & team (Stage 3.8k, D153; a card of Settings > Models since Stage 3.4r, D111) in the UI —
// lib.d/subagent-models.js (the tab after "models"; the add card's rows: the model list's groups with a checkbox each,
// listed keys gone from the model list, the full list locking the unchecked rows; the chips and the tab's count; where
// the focus goes once a chip is removed; the error code), the texts in the i18n section linked-models of every
// dictionary, index.html's tab, pane, the Models tab's link and fold, and app.d/subagent-models.js: its registrations
// (settingsPane, settingsTab 13, relocalize 283), the rows and chips on a fake DOM, the whole tab drawn on a fake DOM
// (badge, counter, chips, empty, pin banner, rows only while searching or shown, focus after a removal), a burst of
// changes (answers out of order merged, a failure put back, no load over a change being saved), a load joining the
// Models tab's model load still under way, and app.js's fold of the default model card. Browser-less
// (tests/e2e.d/agent-models-tab.ts clicks it in Chrome). Run: bun test tests/ui-subagent-models.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, htmlSource, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const html = htmlSource();
const frag = publicSource("app.d/subagent-models.js");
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
  test("the tab after Models (users icon, the badge hidden from the name, described by the count's words), its pane, the sprite's users", () => {
    const tabs = [...html.matchAll(/id="st-tab-([\w-]+)"/g)].map((m) => m[1]);
    expect(tabs.slice(tabs.indexOf("models"), tabs.indexOf("models") + 2)).toEqual(["models", "agent-models"]);
    expect(html).toContain('<button id="st-tab-agent-models" class="st-tab" type="button" role="tab" data-tab="agent-models" aria-controls="st-agent-models" aria-selected="false" tabindex="-1" aria-describedby="sml-badge-sr"><svg class="i"><use href="#i-users"/></svg><span data-i18n="settings.agent-models"></span><b id="sml-badge" class="st-badge" aria-hidden="true" hidden></b></button>');
    expect(html).toContain('<section id="st-agent-models" class="st-pane" role="tabpanel" aria-labelledby="st-tab-agent-models" tabindex="-1" hidden>');
    const pane = html.slice(html.indexOf('id="st-agent-models"'), html.indexOf('id="st-projects"'));
    for (const id of ["sml-pin", "sml-badge-sr", "sml-card", "sml-h", "sml-count", "sml-empty", "sml-chips", "sml-hint", "sml-msg", "sml-add", "sml-q", "sml-all", "sml-all-t", "sml-list"]) expect([id, pane.includes(`id="${id}"`)]).toEqual([id, true]);
    expect(pane).toContain('<p id="sml-msg" class="pv-meta" role="status" hidden></p>');
    expect(pane).toMatch(/<button id="sml-all" [^>]*aria-expanded="false" aria-controls="sml-list">/);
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

describe("app.d/subagent-models.js", () => {
  test("registrations: the tab's pane, settingsTab 13 (every other tab: the list alone), relocalize 283; the link opens the tab", () => {
    expect(frag).toContain('\nApp.settingsPane("agent-models", { load: () => void smlLoad(true) });\n');
    expect(hooks(app, "settingsTab")).toContainEqual({ fn: '(tab) => { if (tab !== "agent-models") void smlLoad(false); }', order: 13 });
    expect(hooks(app, "relocalize")).toContainEqual({ fn: "() => smlRender()", order: 283 });
    expect(frag).toContain('$("sml-link").addEventListener("click", () => openSettings("agent-models"));');
    expect(app.indexOf("sml")).toBeGreaterThanOrEqual(app.indexOf(frag)); // nothing of the tab before its own fragment
  });

  test("CSP: no inline style in the fragment; its CSS is served", () => {
    expect(frag).not.toMatch(/\.style\b|setProperty|style=/);
    for (const r of [".st-badge{", ".sml-chip{", ".sml-x{", ".sm-cur-row{", ".sml-link{"]) expect(cssSource()).toContain(r);
    // the x and the buttons 44 px on a touch screen; the badge a dot on a phone's icon tab
    expect(cssSource()).toMatch(/@media \(pointer: coarse\)\{\n\s+\.sml-x\{ width:44px; height:44px; \}/);
    expect(cssSource()).toContain("@media (max-width: 599px){\n  .st-tab:not([aria-selected=true]) .st-badge{ position:absolute;");
  });

  const el = (tag: string, cls?: string, text?: string) => { const n: any = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = (name: string) => el("svg", "i", name);
  const tt = (k: string, p?: any) => `T:${k}${p ? `:${JSON.stringify(p)}` : ""}`;

  test("the rows on a fake DOM: groups of checkbox rows (name, key, Allowed on a checked one), a locked row disabled", () => {
    const rows = new Function("el", "t", `"use strict";\n${fnBody(frag, "smlRowNodes")}\n}\nreturn smlRowNodes;`)(el, (k: string) => `T:${k}`);
    const v = UI.subagentModelRows(MODELS, ["stub-key/stub-key-model", "openai/gone"], "", 2);
    const kids: FakeEl[] = rows(v);
    expect(kids.map((g: any) => g.getAttribute("aria-label"))).toEqual(["Piayn Stub", "Stub Key"]); // (gone ones are chips, not rows)
    const inputs = (g: any) => g.children.filter((c: any) => c.nodeName === "LABEL").map((l: any) => { const i = l.children[0]; return [i.type, i.name, i.value, i.checked, i.disabled, l.className]; });
    expect(inputs(kids[1])).toEqual([
      ["checkbox", "sml-model", "stub-key/stub-key-model", true, false, "pv-model selected"],
      ["checkbox", "sml-model", "stub-key/stub-key-text", false, true, "pv-model locked"],
    ]);
    expect(ser(kids[1]!.children[1]!)).toBe('<label class="pv-model selected"><input></input><span class="pv-text"><span class="pv-name">Stub Key model</span><span class="pv-id">stub-key/stub-key-model</span></span><span class="pv-tags"><span class="tag">T:sml.allowedTag</span></span></label>');
    expect(ser(kids[1]!.children[2]!)).not.toContain("pv-tags");
    expect(rows({ groups: [], gone: [] })).toEqual([]);
  });

  test("the chips on a fake DOM: name and provider, a gone one struck with sml.gone; x named for what it removes", () => {
    const chips = new Function("el", "t", "icon", `"use strict";\n${fnBody(frag, "smlChipNodes")}\n}\nreturn smlChipNodes;`)(el, tt, icon);
    const kids = chips(UI.subagentModelChips(MODELS, ["piayn-stub/stub", "openai/gone"], 50).chips);
    expect(kids.map(ser)).toEqual([
      '<li class="sml-chip"><span class="sml-chip-t"><span class="sml-chip-name">stub</span><span class="sml-chip-sub">Piayn Stub</span></span><button aria-label="T:sml.remove:{"name":"stub (Piayn Stub)"}" class="sml-x"><svg class="i">x</svg></button></li>',
      '<li class="sml-chip gone"><span class="sml-chip-t"><span class="sml-chip-name">openai/gone</span><span class="sml-chip-sub">T:sml.gone</span></span><button aria-label="T:sml.remove:{"name":"openai/gone"}" class="sml-x"><svg class="i">x</svg></button></li>',
    ]);
    expect(kids.map((li: any) => [li.children[1].type, li.children[1].dataset.key, li.children[1].title])).toEqual([["button", "piayn-stub/stub", 'T:sml.remove:{"name":"stub (Piayn Stub)"}'], ["button", "openai/gone", 'T:sml.remove:{"name":"openai/gone"}']]);
  });

  // the whole tab on a fake DOM: smlRender with its two builders and the lib helpers
  function drawRig() {
    const doc: any = { activeElement: null };
    const walk = (n: any): any[] => n.children.flatMap((c: any) => [c, ...walk(c)]);
    const mk = (tag: string) => {
      const n: any = el(tag);
      n.contains = (x: any) => x === n || walk(n).includes(x);
      n.querySelectorAll = (sel: string) => walk(n).filter((c: any) => (sel.startsWith(".") ? c.className.split(" ").includes(sel.slice(1)) : c.nodeName === sel.toUpperCase()));
      Object.defineProperty(n, "childElementCount", { get: () => n.children.length });
      return n;
    };
    const ids: Record<string, any> = {};
    for (const id of ["st-agent-models", "sml-badge", "sml-badge-sr", "sml-link-t", "sml-pin", "sml-count", "sml-empty", "sml-hint", "sml-chips", "sml-all", "sml-all-t", "sml-list", "sml-msg"]) ids[id] = mk(id === "sml-chips" ? "ul" : "div");
    ids["sml-q"] = Object.assign(mk("input"), { value: "" });
    const focusable = (n: any) => { n.focus = () => { doc.activeElement = n; }; return n; };
    focusable(ids["sml-q"]);
    const elF = (tag: string, cls?: string, text?: string) => focusable(Object.assign(mk(tag), cls ? { className: cls } : {}, text !== undefined ? { textContent: text } : {}));
    const make = new Function("$", "t", "el", "icon", "document", "UI", `"use strict";
      const { subagentModelRows, subagentModelChips } = UI;
      let modelRows = [], modelsLoading = null, smlMsg = null, smlShowAll = false, smlFocusAt = null;
      let smlState = { list: [], max: 50, pinned: false, loaded: false };
      const setSmlMsg = () => {};
      ${fnBody(frag, "smlRowNodes")}
}
      ${fnBody(frag, "smlChipNodes")}
}
      ${fnBody(frag, "smlRender")}
}
      return { smlRender, set: (o) => { if ("state" in o) smlState = o.state; if ("rows" in o) modelRows = o.rows; if ("all" in o) smlShowAll = o.all; if ("focusAt" in o) smlFocusAt = o.focusAt; } };`);
    const r = make((id: string) => ids[id], tt, elF, (name: string) => elF("svg", "i", name), doc, UI);
    return { ids, doc, ...r };
  }

  test("the tab drawn: before the load nothing counted; then the badge, its words, the counter, the chips, the hint; empty; pinned", () => {
    const g = drawRig();
    g.smlRender();
    expect([g.ids["sml-badge"].hidden, g.ids["sml-count"].textContent, g.ids["sml-chips"].hidden, g.ids["sml-empty"].hidden, g.ids["sml-link-t"].textContent, g.ids["sml-list"].hidden, g.ids["sml-all"].hidden]).toEqual([true, "", true, true, "T:sml.moved", true, true]);
    g.set({ rows: MODELS, state: { list: ["piayn-stub/stub", "openai/gone"], max: 50, pinned: false, loaded: true } });
    g.smlRender();
    expect([g.ids["sml-badge"].hidden, g.ids["sml-badge"].textContent, g.ids["sml-badge-sr"].textContent, g.ids["sml-count"].textContent, g.ids["sml-link-t"].textContent]).toEqual([false, "2", 'T:sml.badge:{"count":2}', "2 / 50", 'T:sml.movedCount:{"count":2}']);
    expect([g.ids["sml-chips"].hidden, g.ids["sml-chips"].children.map((c: any) => c.className), g.ids["sml-hint"].hidden, g.ids["sml-empty"].hidden, g.ids["sml-pin"].hidden]).toEqual([false, ["sml-chip", "sml-chip gone"], false, true, true]);
    // the add card: no rows until searching or shown
    expect([g.ids["sml-list"].hidden, g.ids["sml-list"].children.length, g.ids["sml-all"].getAttribute("aria-expanded"), g.ids["sml-all-t"].textContent]).toEqual([true, 0, "false", 'T:sml.showAll:{"count":3}']);
    g.ids["sml-q"].value = " text ";
    g.smlRender();
    expect([g.ids["sml-list"].hidden, g.ids["sml-list"].querySelectorAll("input").map((i: any) => i.value)]).toEqual([false, ["stub-key/stub-key-text"]]);
    g.ids["sml-q"].value = "zzz";
    g.smlRender();
    expect(g.ids["sml-list"].textContent).toBe('T:model.no_match:{"query":"zzz"}');
    g.ids["sml-q"].value = "";
    g.set({ all: true });
    g.smlRender();
    expect([g.ids["sml-list"].hidden, g.ids["sml-list"].querySelectorAll("input").length, g.ids["sml-all"].getAttribute("aria-expanded"), g.ids["sml-all-t"].textContent]).toEqual([false, 3, "true", "T:sml.hideAll"]);
    // none allowed: the empty text, no badge, no chips, no hint; pinned: the banner
    g.set({ state: { list: [], max: 50, pinned: true, loaded: true } });
    g.smlRender();
    expect([g.ids["sml-badge"].hidden, g.ids["sml-badge"].textContent, g.ids["sml-badge-sr"].textContent, g.ids["sml-empty"].hidden, g.ids["sml-empty"].textContent, g.ids["sml-chips"].hidden, g.ids["sml-hint"].hidden, g.ids["sml-count"].textContent]).toEqual([true, "", "", false, "T:sml.none", true, true, "0 / 50"]);
    expect([g.ids["sml-pin"].hidden, g.ids["sml-pin"].textContent]).toEqual([false, "T:sml.pinned"]);
  });

  test("the focus after a removal: the chip now at that place (the next one), else the search box; a rebuild keeps a focused x", () => {
    const g = drawRig();
    g.set({ rows: MODELS, state: { list: ["piayn-stub/stub", "stub-key/stub-key-model", "stub-key/stub-key-text"], max: 50, pinned: false, loaded: true } });
    g.smlRender();
    const xs = () => g.ids["sml-chips"].querySelectorAll(".sml-x");
    // the second one removed (smlToggle draws once the list has changed)
    g.set({ focusAt: UI.subagentChipFocus(1, 3), state: { list: ["piayn-stub/stub", "stub-key/stub-key-text"], max: 50, pinned: false, loaded: true } });
    g.smlRender();
    expect(g.doc.activeElement.dataset.key).toBe("stub-key/stub-key-text");
    // a rebuild (another change landing) keeps it
    g.smlRender();
    expect([g.doc.activeElement === xs()[1], g.doc.activeElement.dataset.key]).toEqual([true, "stub-key/stub-key-text"]);
    // the last one left removed: the search box
    g.set({ focusAt: UI.subagentChipFocus(0, 1), state: { list: [], max: 50, pinned: false, loaded: true } });
    g.smlRender();
    expect(g.doc.activeElement).toBe(g.ids["sml-q"]);
  });

  // smlToggle / smlLoad over stubs: api answers when the test says so; renders counted
  function harness(opts: { modelsLoading?: Promise<unknown> } = {}) {
    const pending: { body: any; resolve: (v: any) => void; reject: (e: any) => void }[] = [];
    const env: any = {
      api: (path: string, o?: any) => new Promise((resolve, reject) => pending.push({ body: o?.body ? JSON.parse(o.body) : { get: path }, resolve, reject })),
      t: (k: string, p: any) => `${k}${p?.error ? `:${p.error}` : ""}`, errText: (code: string) => code,
      mergeFavorites: UI.mergeFavorites, loadModels: (force?: boolean) => { env.modelLoads.push(force ?? null); return Promise.resolve([]); }, modelLoads: [] as unknown[],
      modelsLoading: opts.modelsLoading ?? null, renders: 0, msgs: [] as unknown[], $: () => ({}),
    };
    const f = new Function("env", `"use strict";
      const { api, t, errText, mergeFavorites, loadModels, modelsLoading, $ } = env;
      let smlState = { list: [], max: 50, pinned: false, loaded: true }, smlPending = 0, smlSeq = 0, smlLoadSeq = 0, smlLast = null, smlMsg = null;
      const smlDone = new Map();
      const smlRender = () => { env.renders++; };
      const setSmlMsg = (fn, kind) => { smlMsg = fn ? { fn, kind } : null; env.msgs.push(fn ? fn() : null); };
      ${fnBody(appSource(), "loggedOut")}
}
      ${fnBody(frag, "smlLoad")}
}
      ${fnBody(frag, "smlToggle")}
}
      return { smlLoad, smlToggle, state: () => smlState, set: (s) => { smlState = s; } };`)(env);
    return { env, pending, ...f };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  test("a burst of changes: shown at once, one POST {model, on} each, answers out of order merged; a failure puts that one back", async () => {
    const h = harness();
    const a = h.smlToggle("x/a", true), b = h.smlToggle("x/b", true), c = h.smlToggle("x/a", false);
    expect(h.state().list).toEqual(["x/b"]);
    expect(h.pending.map((p) => p.body)).toEqual([{ model: "x/a", on: true }, { model: "x/b", on: true }, { model: "x/a", on: false }]);
    // the third answers first, then the second (built before it), then the first: the newest send wins
    h.pending[2]!.resolve({ ok: true, subagentModels: ["x/b"] });
    h.pending[1]!.resolve({ ok: true, subagentModels: ["x/a", "x/b"] });
    h.pending[0]!.resolve({ ok: true, subagentModels: ["x/a"] });
    await Promise.all([a, b, c]);
    expect(h.state().list).toEqual(["x/b"]);
    // a refused addition: that one back, the message says why
    const d = h.smlToggle("x/c", true);
    expect(h.state().list).toEqual(["x/b", "x/c"]);
    const err: any = new Error("bad"); err.code = "unknown_model";
    h.pending[3]!.reject(err);
    await d;
    expect([h.state().list, h.env.msgs.at(-1)]).toEqual([["x/b"], "sml.saveFailed:unknown_model"]);
    // a refused removal (a chip's x): the chip back
    const e2 = h.smlToggle("x/b", false);
    expect(h.state().list).toEqual([]);
    h.pending[4]!.reject(err);
    await e2;
    expect(h.state().list).toEqual(["x/b"]);
  });

  test("a load: the server's list; not while a change is being saved (nor its late answer over one); a failure says so; the list alone off the tab", async () => {
    const h = harness();
    h.set({ list: [], max: 50, pinned: false, loaded: false });
    const l = h.smlLoad(true);
    await tick();
    h.pending[0]!.resolve({ subagentModels: ["x/a", 3], max: 9, pinned: true });
    await l;
    expect([h.state(), h.env.modelLoads]).toEqual([{ list: ["x/a"], max: 9, pinned: true, loaded: true }, [null]]);
    // a load started before a change: its answer is dropped while the change is in flight
    const l2 = h.smlLoad(true);
    await tick();
    const t2 = h.smlToggle("x/b", true);
    h.pending[1]!.resolve({ subagentModels: [], max: 50, pinned: false });
    await l2;
    expect(h.state().list).toEqual(["x/a", "x/b"]);
    // a load while it is still in flight does not even ask
    const asked = h.pending.length;
    await h.smlLoad(true);
    expect(h.pending.length).toBe(asked);
    h.pending[2]!.resolve({ ok: true, subagentModels: ["x/a", "x/b"] });
    await t2;
    const l3 = h.smlLoad(true);
    await tick();
    const err: any = new Error("boom"); err.code = "fs";
    h.pending[3]!.reject(err);
    await l3;
    expect([h.state().list, h.env.msgs.at(-1)]).toEqual([["x/a", "x/b"], "sml.failed:fs"]);
    // another tab (the badge, the Models tab's link): the list alone, no model load
    const loads = h.env.modelLoads.length;
    const l4 = h.smlLoad(false);
    await tick();
    h.pending[4]!.resolve({ subagentModels: ["x/c"], max: 50, pinned: false });
    await l4;
    expect([h.state().list, h.env.modelLoads.length, h.env.msgs.at(-1)]).toEqual([["x/c"], loads, null]);
  });

  test("a load joins the Models tab's own model load still under way (loadModels(true)) rather than taking the 30 s cache", async () => {
    let land!: (v: unknown) => void;
    const inFlight = new Promise((r) => { land = r; });
    const h = harness({ modelsLoading: inFlight });
    const l = h.smlLoad(true);
    await tick();
    h.pending[0]!.resolve({ subagentModels: ["x/a"], max: 50, pinned: false });
    await tick();
    expect(h.state().list).toEqual([]); // still waiting for the forced model load
    land([]);
    await l;
    expect([h.state().list, h.env.modelLoads]).toEqual([["x/a"], []]);
  });
});
