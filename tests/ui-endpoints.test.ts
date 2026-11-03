// OpenAI-compatible endpoints in the UI (Stage 4.7q, D229): lib.d/endpoints.js (typed ids, the save and Find models
// bodies: a key only when typed, the saved endpoint's id only without one, no key sends none; the status line never a
// key), every server error code with a text in four languages, app.d/endpoints.js's registrations, the shared form
// controls (no native ones), server strings as text, and the built-in list leaving endpoint rows to their card.
// Browser-less; tests/e2e.d/endpoints.ts adds one in Chrome.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { appSource, hooks, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
const UI = loadLib();

describe("lib.d/endpoints.js", () => {
  test("typed ids, the save body and the Find models body", () => {
    expect(UI.endpointTypedIds(" a, b\nc  a ,,")).toEqual(["a", "b", "c"]);
    const found = [{ id: "m1", contextWindow: 4096 }, { id: "m2" }, { id: "m3" }];
    const d = { name: " Box ", baseUrl: " http://127.0.0.1:1/v1 ", apiKey: " sk-x ", noKey: false, found, picked: new Set(["m1", "m3"]), typed: "m3 typed", allowLocal: false, id: "ep-box" };
    expect(UI.endpointBody(d)).toEqual({ name: "Box", baseUrl: "http://127.0.0.1:1/v1", apiKey: "sk-x", models: [{ id: "m1", contextWindow: 4096 }, { id: "m3" }, { id: "typed" }] });
    expect(UI.endpointBody({ ...d, noKey: true, allowLocal: true })).toEqual({ name: "Box", baseUrl: "http://127.0.0.1:1/v1", noKey: true, allowLocal: true, models: [{ id: "m1", contextWindow: 4096 }, { id: "m3" }, { id: "typed" }] });
    expect(UI.endpointBody({ ...d, apiKey: "" })).not.toHaveProperty("apiKey");
    // Find models: the typed key, else the saved endpoint (its own key, the server's to use), and with No key neither (pi-pocket 57460c19)
    expect(UI.endpointDiscoverBody(d)).toEqual({ baseUrl: "http://127.0.0.1:1/v1", apiKey: "sk-x" });
    expect(UI.endpointDiscoverBody({ ...d, apiKey: "" })).toEqual({ baseUrl: "http://127.0.0.1:1/v1", id: "ep-box" });
    expect(UI.endpointDiscoverBody({ ...d, noKey: true })).toEqual({ baseUrl: "http://127.0.0.1:1/v1", noKey: true });
  });
  test("the status line: the key's state, the count, a non-public address", () => {
    withLocale("en", () => {
      expect(UI.endpointStatus({ key: "set", models: [{ id: "a" }], net: "loopback" })).toBe("Key saved · 1 model · on this machine");
      expect(UI.endpointStatus({ key: "none", models: [], net: "public" })).toBe("No key · 0 models");
      expect(UI.endpointStatus({ key: "sk-leak?", models: [] , net: "private" })).toBe("Key needed: enter it in Edit · 0 models · on the local network");
      expect(UI.endpointWindow(32768)).toBe("33K context");
      expect(UI.endpointWindow(undefined)).toBe("");
    });
  });
  test("every error code the server sends has its text, in every language with the same placeholders", () => {
    const server = readFileSync(join(ROOT, "src/endpoints.ts"), "utf8");
    const codes = [...new Set([...server.matchAll(/fail\("(ep_[a-z_]+)"/g)].map((m) => m[1]!))].sort();
    expect(codes.length).toBeGreaterThan(20);
    for (const c of codes) {
      expect([c, UI.requestErrorText(c, "server text", {})]).not.toEqual([c, "server text"]);
      for (const l of ["ko", "en", "ja", "zh-CN"]) expect([c, l, typeof dicts[l]![`ep.err.${c}`]]).toEqual([c, l, "string"]);
    }
    withLocale("en", () => expect(UI.requestErrorText("ep_redirect", "", { status: 302 })).toContain("HTTP 302"));
    // ja / zh-CN are translations, not English
    const keys = Object.keys(dicts.ko!).filter((k) => k.startsWith("ep."));
    expect(keys.length).toBeGreaterThan(60);
    for (const l of ["ja", "zh-CN"]) expect(keys.filter((k) => !["ep.net.tailnet"].includes(k) && dicts[l]![k] === dicts.en![k])).toEqual([]);
  });
});

describe("app.d/endpoints.js", () => {
  const src = publicSource("app.d/endpoints.js");
  test("registrations: the providers tab loads the card, a language switch redraws it", () => {
    expect(hooks(appSource(), "settingsTab").filter((h) => h.fn.includes("epLoad"))).toEqual([{ fn: '(tab) => { if (tab === "providers" && !epBusy) void epLoad(); }', order: 16 }]);
    expect(hooks(appSource(), "relocalize").filter((h) => h.fn.includes("epRender")).map((h) => h.order)).toEqual([296]);
  });
  test("the shared form controls only, server strings as text, the key field a password that is never refilled", () => {
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|fillMarkdown|<select|createElement\("select"\)|el\("select"|el\("input"/);
    expect(src).toContain('secret: true');
    expect(src).toContain('d.apiKey = ""'); // gone from the page once the server has it
    expect(src).toContain('el("div", "card pv-sub ep-form")'); // a div, not a form (no password-saving heuristics)
    expect(src).not.toMatch(/console\.(log|info|debug)/);
  });
  test("the built-in provider list leaves endpoint rows to their card", () => {
    expect(appSource()).toContain('shown.filter((r) => r.kind !== "custom" && r.kind !== "endpoint")');
  });
});
