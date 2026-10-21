// Stage 3.4r (D111): Settings > Models' card "Subagent and team member models" in the UI — lib.d/subagent-models.js
// (the rows: the model list's groups with a checkbox each, listed keys gone from the model list, the full list locking
// the unchecked rows; the summary line; the error code), the sml.* texts in the i18n section linked-models of every
// dictionary, and app.d/subagent-models.js: its registrations (settingsTab 13, relocalize 283), the rows on a fake DOM,
// a burst of changes (answers out of order merged, a failure put back, no load over a change being saved), a load
// joining the Models tab's model load still under way, the --model pin banner on a fake DOM, the card appended to the
// Models tab's column (index.html untouched), no inline style. Browser-less (tests/e2e.d/subagent-models.ts clicks it in
// Chrome). Run: bun test tests/ui-subagent-models.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, htmlSource, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/subagent-models.js");
const libFrag = publicSource("lib.d/subagent-models.js");

const M = (provider: string, id: string, name?: string, providerName?: string) => ({ provider, id, name: name ?? id, providerName: providerName ?? provider });
const MODELS = [M("stub-key", "stub-key-model", "Stub Key model", "Stub Key"), M("stub-key", "stub-key-text", "Stub Key text model", "Stub Key"), M("piayn-stub", "stub", "stub", "Piayn Stub")];

describe("lib.d/subagent-models.js", () => {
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

  test("subagentModelsSummary: none, or how many and the first three names (the rows' names, else the model id)", () => {
    expect(UI.subagentModelsSummary([], MODELS)).toEqual({ key: "sml.none", params: {} });
    expect(UI.subagentModelsSummary(["stub-key/stub-key-model", "openai/gone"], MODELS)).toEqual({ key: "sml.some", params: { count: 2, names: "Stub Key model, gone" } });
    expect(UI.subagentModelsSummary(["piayn-stub/stub", "a/1", "a/2", "a/3"], MODELS).params).toEqual({ count: 4, names: "stub, 1, 2, …" });
    withLocale("en", () => {
      const s = UI.subagentModelsSummary(["piayn-stub/stub"], MODELS);
      expect(I18N.t(s.key, s.params)).toBe("1 model can be picked: stub");
      expect(I18N.t("sml.some", { count: 3, names: "a, b, c" })).toBe("3 models can be picked: a, b, c");
    });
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
  test("every dictionary has it between launcher and login, the same sml.* keys, ko in the -요 style", () => {
    const keys: Record<string, string[]> = {};
    for (const loc of ["ko", "en", "ja", "zh-CN"]) {
      const src = publicSource(`i18n/${loc}.js`);
      const at = src.indexOf("    // ---- linked-models\n");
      expect([loc, at > src.indexOf("    // ---- launcher\n"), at < src.indexOf("    // ---- login\n")]).toEqual([loc, true, true]);
      const sec = src.slice(at, src.indexOf("    // ---- login\n"));
      keys[loc] = [...sec.matchAll(/^\s+"([\w.]+)":/gm)].map((m) => m[1]!);
      for (const k of keys[loc]!) expect(k.startsWith("sml.")).toBe(true);
    }
    for (const loc of ["en", "ja", "zh-CN"]) expect(keys[loc]).toEqual(keys.ko);
    for (const k of ["sml.title", "sml.hint", "sml.none", "sml.some", "sml.pinned", "sml.gone", "sml.goneGroup", "sml.failed", "sml.saveFailed", "sml.search", "sml.err.bad"]) expect(keys.ko).toContain(k);
    withLocale("ko", () => {
      for (const k of ["sml.none", "sml.pinned", "sml.err.bad"]) expect([k, /요\.$/.test(I18N.t(k))]).toEqual([k, true]);
      for (const k of ["sml.failed", "sml.saveFailed"]) expect(I18N.t(k, { error: "x" })).toEndWith("요: x");
    });
  });
});

describe("app.d/subagent-models.js", () => {
  test("registrations: settingsTab 13 (only the Models tab) and relocalize 283; no app.js / index.html edit", () => {
    expect(hooks(app, "settingsTab")).toContainEqual({ fn: '(tab) => { if (tab === "models") void smlLoad(); }', order: 13 });
    expect(hooks(app, "relocalize")).toContainEqual({ fn: '() => { if ($("sml-card")) smlRender(); }', order: 283 });
    expect(app.indexOf("sml")).toBeGreaterThanOrEqual(app.indexOf(frag)); // nothing of the card before its own fragment (app.js untouched)
    expect(htmlSource()).not.toContain("sml-");
    // the card goes into the Models tab's column; the tab's own load never rebuilds that column
    expect(fnBody(app, "smlCard")).toContain('document.querySelector("#st-models .pv-col")');
    expect(htmlSource()).toMatch(/<section id="st-models"[^>]*>\s*<div class="pv-col">/);
    for (const f of ["loadSettingsModels", "renderSettingsModels"]) expect(fnBody(app, f)).not.toMatch(/pv-col|st-models/);
  });

  test("CSP: no inline style in the fragment; its CSS is served", () => {
    expect(frag).not.toMatch(/\.style\b|setProperty|style=/);
    expect(cssSource()).toContain(".sml-sum{");
  });

  test("the rows on a fake DOM: groups of checkbox rows (name, key), a locked row disabled, gone keys in their own group", () => {
    const el = (tag: string, cls?: string, text?: string) => { const n: any = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const rows = new Function("el", "t", `"use strict";\n${fnBody(frag, "smlRowNodes")}\n}\nreturn smlRowNodes;`)(el, (k: string) => `T:${k}`);
    const v = UI.subagentModelRows(MODELS, ["stub-key/stub-key-model", "openai/gone"], "", 2);
    const kids: FakeEl[] = rows(v);
    expect(kids.map((g: any) => g.getAttribute("aria-label"))).toEqual(["Piayn Stub", "Stub Key", "T:sml.goneGroup"]);
    const inputs = (g: any) => g.children.filter((c: any) => c.nodeName === "LABEL").map((l: any) => { const i = l.children[0]; return [i.type, i.name, i.value, i.checked, i.disabled, l.className]; });
    expect(inputs(kids[1])).toEqual([
      ["checkbox", "sml-model", "stub-key/stub-key-model", true, false, "pv-model selected"],
      ["checkbox", "sml-model", "stub-key/stub-key-text", false, true, "pv-model locked"],
    ]);
    expect(ser(kids[1]!.children[1]!)).toContain('<span class="pv-name">Stub Key model</span><span class="pv-id">stub-key/stub-key-model</span>');
    expect(ser(kids[2]!)).toContain('<span class="pv-name">openai/gone</span></span><span class="pv-tags"><span class="tag warn">T:sml.gone</span>');
    expect(rows({ groups: [], gone: [] })).toEqual([]);
  });

  // smlToggle / smlLoad over stubs: api answers when the test says so; renders counted
  function harness(opts: { modelsLoading?: Promise<unknown> } = {}) {
    const pending: { body: any; resolve: (v: any) => void; reject: (e: any) => void }[] = [];
    const env: any = {
      api: (path: string, o?: any) => new Promise((resolve, reject) => pending.push({ body: o?.body ? JSON.parse(o.body) : { get: path }, resolve, reject })),
      t: (k: string, p: any) => `${k}${p?.error ? `:${p.error}` : ""}`, errText: (code: string) => code,
      mergeFavorites: UI.mergeFavorites, loadModels: (force?: boolean) => { env.modelLoads.push(force ?? null); return Promise.resolve([]); }, modelLoads: [] as unknown[],
      modelsLoading: opts.modelsLoading ?? null, page: "settings", settingsTab: "models", renders: 0, msgs: [] as unknown[],
    };
    const f = new Function("env", `"use strict";
      const { api, t, errText, mergeFavorites, loadModels, modelsLoading, page, settingsTab } = env;
      let smlState = { list: [], max: 50, pinned: false, loaded: true }, smlPending = 0, smlSeq = 0, smlLoadSeq = 0, smlLast = null, smlMsg = null;
      const smlDone = new Map();
      const smlCard = () => ({});
      const smlRender = () => { env.renders++; };
      const setSmlMsg = (fn, kind) => { smlMsg = fn ? { fn, kind } : null; env.msgs.push(fn ? fn() : null); };
      ${fnBody(frag, "smlLoad")}
}
      ${fnBody(frag, "smlToggle")}
}
      return { smlLoad, smlToggle, state: () => smlState, set: (s) => { smlState = s; } };`)(env);
    return { env, pending, ...f };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  test("a burst of changes: shown at once, one POST {model, on} each, answers out of order merged; a failure puts that row back", async () => {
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
    // a refused addition: that row back, the message says why
    const d = h.smlToggle("x/c", true);
    expect(h.state().list).toEqual(["x/b", "x/c"]);
    const err: any = new Error("bad"); err.code = "unknown_model";
    h.pending[3]!.reject(err);
    await d;
    expect([h.state().list, h.env.msgs.at(-1)]).toEqual([["x/b"], "sml.saveFailed:unknown_model"]);
  });

  test("a load: the server's list; not while a change is being saved (nor its late answer over one); a failure says so", async () => {
    const h = harness();
    h.set({ list: [], max: 50, pinned: false, loaded: false });
    const l = h.smlLoad();
    await tick();
    h.pending[0]!.resolve({ subagentModels: ["x/a", 3], max: 9, pinned: true });
    await l;
    expect(h.state()).toEqual({ list: ["x/a"], max: 9, pinned: true, loaded: true });
    // a load started before a change: its answer is dropped while the change is in flight
    const l2 = h.smlLoad();
    await tick();
    const t2 = h.smlToggle("x/b", true);
    h.pending[1]!.resolve({ subagentModels: [], max: 50, pinned: false });
    await l2;
    expect(h.state().list).toEqual(["x/a", "x/b"]);
    // a load while it is still in flight does not even ask
    const asked = h.pending.length;
    await h.smlLoad();
    expect(h.pending.length).toBe(asked);
    h.pending[2]!.resolve({ ok: true, subagentModels: ["x/a", "x/b"] });
    await t2;
    const l3 = h.smlLoad();
    await tick();
    const err: any = new Error("boom"); err.code = "fs";
    h.pending[3]!.reject(err);
    await l3;
    expect([h.state().list, h.env.msgs.at(-1)]).toEqual([["x/a", "x/b"], "sml.failed:fs"]);
  });

  test("a load joins the Models tab's own model load still under way (loadModels(true)) rather than taking the 30 s cache", async () => {
    let land!: (v: unknown) => void;
    const inFlight = new Promise((r) => { land = r; });
    const h = harness({ modelsLoading: inFlight });
    const l = h.smlLoad();
    await tick();
    h.pending[0]!.resolve({ subagentModels: ["x/a"], max: 50, pinned: false });
    await tick();
    expect(h.state().list).toEqual([]); // still waiting for the forced model load
    land([]);
    await l;
    expect([h.state().list, h.env.modelLoads]).toEqual([["x/a"], []]);
    // none under way: its own (cached) load
    const h2 = harness();
    const l2 = h2.smlLoad();
    await tick();
    h2.pending[0]!.resolve({ subagentModels: [], max: 50, pinned: false });
    await l2;
    expect(h2.env.modelLoads).toEqual([null]);
  });

  test("the --model pin banner on a fake DOM: shown with sml.pinned when the server pins, hidden and empty when not", () => {
    const el = (tag: string, cls?: string, text?: string) => { const n: any = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const ids: Record<string, any> = {};
    for (const id of ["sml-h", "sml-hint", "sml-pin", "sml-sum", "sml-search", "sml-list", "sml-msg"]) ids[id] = el(id === "sml-list" ? "div" : "p");
    ids["sml-q"] = Object.assign(el("input"), { value: "" });
    ids["sml-list"].querySelectorAll = () => [];
    const render = new Function("$", "t", "el", "document", "UI", "s", `"use strict";
      const { subagentModelRows, subagentModelsSummary } = UI;
      const modelRows = [], modelsLoading = null, smlMsg = null, smlCard = () => ({}), smlRowNodes = () => [], setSmlMsg = () => {};
      const smlState = s;
      ${fnBody(frag, "smlRender")}
}
      return smlRender;`);
    const draw = (pinned: boolean) => render((id: string) => ids[id], (k: string) => `T:${k}`, el, { activeElement: null }, UI, { list: [], max: 50, pinned, loaded: true })();
    ids["sml-pin"].hidden = true;
    draw(true);
    expect([ids["sml-pin"].hidden, ids["sml-pin"].textContent, ids["sml-sum"].textContent]).toEqual([false, "T:sml.pinned", "T:sml.none"]);
    draw(false);
    expect([ids["sml-pin"].hidden, ids["sml-pin"].textContent]).toEqual([true, ""]);
  });
});
