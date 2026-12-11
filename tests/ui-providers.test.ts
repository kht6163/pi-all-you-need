// related: whole-tree web/core/
// Web UI helpers of settings (providers / models tabs) and the composer's model picker (public/lib.js), under a tiny fake DOM; plus
// wiring checks of app.js / index.html that a browser-less test can make (no network, no server).
import { callsOf, code, pageFiles } from "./helpers/code-ast.ts";
import { pageRegistries } from "./helpers/web-registries.ts";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { CALL_ROWS_HEAD, codemodeCalls, MAX_CALL_ROWS } from "../src/codemode.ts";
import { loadLib, missingFrom, missingKeys, publicSource, withLocale } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

const row = (o: any) => ({ id: "x", name: "X", kind: "builtin", configured: false, source: null, sourceLabel: null, authType: null, apiKeyLogin: true, oauth: null, needsSignIn: false, modelCount: 3, legacy: false, extra: null, ...o });

describe("providers page helpers (lib.js)", () => {
  test("sortProviders: CLIProxyAPI first, then needs sign-in, configured, the rest by name; filterProviders by id / name / label", () => {
    const rows = [
      row({ id: "zai", name: "ZAI" }), row({ id: "anthropic", name: "Anthropic", configured: true }), row({ id: "cliproxyapi", name: "CLIProxyAPI", kind: "custom" }),
      row({ id: "xai", name: "xAI", configured: true, needsSignIn: true, oauth: { label: "Sign in with SuperGrok or X Premium", subscription: true } }), row({ id: "groq", name: "Groq" }),
    ];
    expect(UI.sortProviders(rows).map((r: any) => r.id)).toEqual(["cliproxyapi", "xai", "anthropic", "groq", "zai"]);
    expect(rows[0].id).toBe("zai"); // a copy, the input is untouched
    expect(UI.filterProviders(rows, "  ").length).toBe(5);
    expect(UI.filterProviders(rows, "GROK").map((r: any) => r.id)).toEqual(["xai"]);
    expect(UI.filterProviders(rows, "custom").map((r: any) => r.id)).toEqual(["cliproxyapi"]);
    expect(UI.filterProviders(rows, "an thr").map((r: any) => r.id)).toEqual(["anthropic"]);
    const t0 = performance.now();
    UI.filterProviders(Array.from({ length: 2000 }, (_, i) => row({ id: `p${i}`, name: "n".repeat(40) })), "q".repeat(100000));
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  test("providerRowStatus: stored key / OAuth / env var name / ambient / needs sign-in; logout only for stored", () => {
    withLocale("en", () => {
      const s = (o: any) => UI.providerRowStatus(row(o));
      expect(s({})).toEqual({ tone: "none", text: "Not configured", canLogout: false, envManaged: false });
      expect(s({ configured: true, source: "stored", authType: "api_key" })).toEqual({ tone: "ok", text: "Signed in · stored key", canLogout: true, envManaged: false });
      expect(s({ configured: true, source: "stored", authType: "oauth" }).text).toBe("Signed in · subscription");
      expect(s({ configured: true, source: "env", sourceLabel: "ANTHROPIC_API_KEY" })).toEqual({ tone: "ok", text: "Signed in · env var ANTHROPIC_API_KEY", canLogout: false, envManaged: true });
      expect(s({ configured: true, source: "ambient" }).text).toBe("Signed in · server local credentials");
      expect(s({ configured: true, source: null }).text).toBe("Set up");
      expect(s({ configured: true, source: "stored", authType: "oauth", needsSignIn: true })).toEqual({ tone: "warn", text: "Needs sign-in", canLogout: true, envManaged: false });
    });
    expect(UI.providerRowStatus(row({ configured: true, source: "env", sourceLabel: "K" })).text).toBe("로그인됨 · 환경변수 K");
  });

  test("sign-in button labels: pi-ai's 'Sign in with X' and 'Provider (Plan)' become the plan name", () => {
    const o = (name: string, label: string) => row({ name, oauth: { label, subscription: true } });
    expect(UI.oauthLabel(o("OpenAI", "Sign in with ChatGPT"))).toBe("ChatGPT");
    expect(UI.oauthLabel(o("Anthropic", "Anthropic (Claude Pro/Max)"))).toBe("Claude Pro/Max");
    expect(UI.oauthLabel(o("GitHub Copilot", "GitHub Copilot"))).toBe("GitHub Copilot");
    expect(UI.oauthLabel(row({ name: "Kimi", oauth: { label: "" } }))).toBe("Kimi");
    withLocale("en", () => expect(UI.signInText(o("xAI", "Sign in with SuperGrok or X Premium"))).toBe("Sign in with SuperGrok or X Premium"));
    withLocale("ja", () => expect(UI.signInText(o("OpenAI", "Sign in with ChatGPT"))).toBe("ChatGPT でサインイン"));
    expect(UI.signInText(o("OpenAI", "Sign in with ChatGPT"))).toBe("ChatGPT(으)로 로그인");
  });

  test("errText / flowErrorText: err.<code> in the UI language, the server's message for unknown codes", () => {
    withLocale("en", () => {
      expect(UI.errText("login_busy", "x")).toBe("Another sign-in is in progress. Finish or cancel it first");
      expect(UI.errText("brand_new", "server says")).toBe("server says");
      expect(UI.errText("<bad code>", "")).toBe("<bad code>");
      expect(UI.errText(undefined, "")).toBe(I18N.t("error.unknown"));
      expect(UI.flowErrorText("oauth_port_in_use")).toContain("callback port");
      expect(UI.flowErrorText("weird")).toBe("Sign-in failed");
      expect(UI.flowErrorText(undefined)).toBe("Sign-in failed");
    });
  });

  test("blockReason: why a message cannot be sent, by the next model's state", () => {
    withLocale("en", () => {
      expect(UI.blockReason("ok", 0)).toBe("");
      expect(UI.blockReason(undefined, 0)).toBe("");
      expect(UI.blockReason("needs_sign_in", 2)).toBe("Sign-in expired. Sign in again under Providers");
      expect(UI.blockReason("model_unavailable", 1)).toBe("The selected model is not available");
      expect(UI.blockReason("provider_unconfigured", 1)).toBe("No default model. Choose a model to use.");
      expect(UI.blockReason("provider_unconfigured", 0)).toBe(I18N.t("send.blockReason"));
      // a default (or the session's own model) whose provider was logged out: there is a model, its provider is gone
      expect(UI.blockReason("provider_unconfigured", 1, true)).toBe("This model's provider is not set up");
      expect(UI.blockReason("provider_unconfigured", 0, true)).toBe("This model's provider is not set up");
    });
  });
  // (flowNoticeDom became the sign-in card's React Notice in Stage 8.7h: tests/web-providers.test.tsx)
});

describe("model picker helpers (lib.js)", () => {
  const models = [
    { provider: "openai", providerName: "OpenAI", id: "gpt-5", name: "GPT-5", reasoning: true, vision: true, contextWindow: 400000, thinkingLevels: ["off", "low", "medium", "high"], needsSignIn: false },
    { provider: "anthropic", providerName: "Anthropic", id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", reasoning: true, thinkingLevels: ["off", "minimal", "low", "medium", "high"] },
    { provider: "cliproxyapi", providerName: "CLIProxyAPI", id: "vendor/model:free", name: "" },
    { provider: "anthropic", providerName: "Anthropic", id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
  ];
  test("groupModelRows by provider name, server order inside; filterModelRows over provider, name and id; keys keep '/' ids", () => {
    expect(UI.groupModelRows(models).map((g: any) => [g.label, g.models.map((m: any) => m.id)])).toEqual([["Anthropic", ["claude-sonnet-4-5", "claude-haiku-4-5"]], ["CLIProxyAPI", ["vendor/model:free"]], ["OpenAI", ["gpt-5"]]]);
    expect([...UI.filterModelRows(models, "haiku")]).toEqual(["anthropic/claude-haiku-4-5"]);
    expect([...UI.filterModelRows(models, "anthropic 4.5")].sort()).toEqual(["anthropic/claude-haiku-4-5", "anthropic/claude-sonnet-4-5"]);
    expect([...UI.filterModelRows(models, "VENDOR/")]).toEqual(["cliproxyapi/vendor/model:free"]);
    expect(UI.filterModelRows(models, "").size).toBe(4);
    // Stage 3.8l: punctuation left out on both sides, so "haiku 45" / "haiku45" / "claude haiku-4.5" find Claude Haiku 4.5
    // (claude-haiku-4-5); a compacted word never spans two fields; a word of punctuation only matches as typed
    expect([...UI.filterModelRows(models, "haiku 45")]).toEqual(["anthropic/claude-haiku-4-5"]);
    expect([...UI.filterModelRows(models, "HAIKU45")]).toEqual(["anthropic/claude-haiku-4-5"]);
    expect([...UI.filterModelRows(models, "claude haiku-4.5")]).toEqual(["anthropic/claude-haiku-4-5"]);
    expect([...UI.filterModelRows(models, "sonnet45")]).toEqual(["anthropic/claude-sonnet-4-5"]);
    expect([...UI.filterModelRows(models, "gpt5")]).toEqual(["openai/gpt-5"]);
    expect([...UI.filterModelRows(models, "vendormodelfree")]).toEqual(["cliproxyapi/vendor/model:free"]);
    expect(UI.filterModelRows(models, "icclaude").size).toBe(0); // "anthropic" + "claude-..." are two fields
    expect(UI.filterModelRows(models, "haiku 46").size).toBe(0);
    expect([...UI.filterModelRows(models, "-")].sort()).toEqual(["anthropic/claude-haiku-4-5", "anthropic/claude-sonnet-4-5", "openai/gpt-5"]);
    expect(UI.filterModelRows(models, "...").size).toBe(0);
    const t0 = performance.now();
    UI.filterModelRows(Array.from({ length: 3000 }, (_, i) => ({ provider: "p", providerName: "P", id: `m${i}`, name: "x".repeat(60) })), "q".repeat(100000));
    expect(performance.now() - t0).toBeLessThan(1000);
  });
  test("modelRefLabel, thinkingLabel (the level's id in every locale, Stage 3.6k), stepIndex wraps", () => {
    expect(UI.modelRefLabel({ provider: "openai", modelId: "gpt-5" }, models)).toBe("GPT-5");
    expect(UI.modelRefLabel({ provider: "cliproxyapi", modelId: "vendor/model:free" }, models)).toBe("vendor/model:free");
    expect(UI.modelRefLabel({ provider: "x", modelId: "unknown" }, [])).toBe("unknown");
    expect(UI.modelRefLabel(null, models)).toBe(I18N.t("model.unset"));
    const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
    for (const l of I18N_LOCALES) withLocale(l, () => expect(levels.map(UI.thinkingLabel)).toEqual(levels));
    expect(UI.thinkingLabel("brand-new")).toBe("brand-new");
    expect([UI.stepIndex(3, -1, "ArrowDown"), UI.stepIndex(3, -1, "ArrowUp"), UI.stepIndex(3, 2, "ArrowDown"), UI.stepIndex(3, 0, "ArrowUp"), UI.stepIndex(3, 1, "Home"), UI.stepIndex(3, 1, "End"), UI.stepIndex(0, 0, "ArrowDown")]).toEqual([0, 2, 0, 2, 0, 2, -1]);
  });
});

describe("model favorites (Stage 2.5s): groupModelRows, the star, the routes' client side", () => {
  const models = [
    { provider: "openai", providerName: "OpenAI", id: "gpt-5", name: "GPT-5" },
    { provider: "anthropic", providerName: "Anthropic", id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
    { provider: "cliproxyapi", providerName: "CLIProxyAPI", id: "vendor/model:free", name: "" },
    { provider: "anthropic", providerName: "Anthropic", id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
  ];
  const shape = (gs: any[]) => gs.map((g) => [g.label, !!g.favorites, g.models.map((m: any) => m.id)]);
  test("favorites move to a first group (provider-group order), shown once; empty provider groups drop; unknown keys skipped", () => {
    withLocale("en", () => {
      expect(shape(UI.groupModelRows(models, ["openai/gpt-5", "cliproxyapi/vendor/model:free", "gone/x", "anthropic/claude-haiku-4-5"]))).toEqual([
        ["Favorites", true, ["claude-haiku-4-5", "vendor/model:free", "gpt-5"]],
        ["Anthropic", false, ["claude-sonnet-4-5"]],
      ]);
      // no favorites (or none the list has, or junk): the plain provider groups
      const plain = shape(UI.groupModelRows(models));
      expect(plain).toEqual([["Anthropic", false, ["claude-sonnet-4-5", "claude-haiku-4-5"]], ["CLIProxyAPI", false, ["vendor/model:free"]], ["OpenAI", false, ["gpt-5"]]]);
      for (const f of [[], ["gone/x"], null, "openai/gpt-5", undefined]) expect(shape(UI.groupModelRows(models, f))).toEqual(plain);
      // a model id holding "/" is matched whole (provider/id, split at the first "/")
      expect(shape(UI.groupModelRows(models, ["cliproxyapi/vendor"]))).toEqual(plain);
      // every key once across all groups
      const keys = UI.groupModelRows(models, ["anthropic/claude-sonnet-4-5"]).flatMap((g: any) => g.models.map((m: any) => UI.modelKey(m.provider, m.id)));
      expect(new Set(keys).size).toBe(models.length);
    });
    for (const l of I18N_LOCALES) withLocale(l, () => expect(UI.groupModelRows(models, ["openai/gpt-5"])[0].label).not.toContain("model."));
  });
  test("modelRowText: a Favorites row names its provider (the same model under two providers stays apart); the star always does", () => {
    const a = { provider: "anthropic", providerName: "Anthropic", id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" };
    const b = { provider: "cliproxyapi", id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" };
    expect(UI.modelRowText(a, false)).toEqual({ label: "Claude Sonnet 4.5", sub: "claude-sonnet-4-5", star: "Anthropic/Claude Sonnet 4.5" });
    expect(UI.modelRowText({ ...a, name: "" }, false)).toEqual({ label: "claude-sonnet-4-5", sub: "", star: "Anthropic/claude-sonnet-4-5" });
    expect(UI.modelRowText(a, true)).toEqual({ label: "Claude Sonnet 4.5", sub: "Anthropic · claude-sonnet-4-5", star: "Anthropic/Claude Sonnet 4.5" });
    expect(UI.modelRowText(b, true)).toEqual({ label: "Claude Sonnet 4.5", sub: "cliproxyapi · claude-sonnet-4-5", star: "cliproxyapi/Claude Sonnet 4.5" });
    const fav = UI.groupModelRows([a, b], ["anthropic/claude-sonnet-4-5", "cliproxyapi/claude-sonnet-4-5"])[0];
    const texts = fav.models.map((m: any) => UI.modelRowText(m, fav.favorites));
    expect(new Set(texts.map((x: any) => x.sub)).size).toBe(2);
    expect(new Set(texts.map((x: any) => x.star)).size).toBe(2);
  });
  test("mergeFavorites: the newest-sent answer, with the burst's own saves on top (answers out of order)", () => {
    const done = (o: Record<string, [boolean, number]>) => new Map(Object.entries(o).map(([k, [on, seq]]) => [k, { on, seq }]));
    // A (seq 1) starred a, B (seq 2) starred b; B's answer was built before A landed: a is put back
    expect(UI.mergeFavorites(["x/1", "p/b"], done({ "p/a": [true, 1], "p/b": [true, 2] }))).toEqual(["x/1", "p/b", "p/a"]);
    // an unstar in the burst drops the key even when the kept answer still had it; other tabs' stars stay
    expect(UI.mergeFavorites(["x/1", "p/a", "p/b"], done({ "p/a": [false, 2], "p/b": [true, 1] }))).toEqual(["x/1", "p/b"]);
    expect(UI.mergeFavorites(["x/1"], new Map())).toEqual(["x/1"]);
    expect(UI.mergeFavorites(null, done({ "p/a": [true, 1] }))).toEqual(["p/a"]);
  });
  test("wiring: every model menu groups with the favorites; i18n", () => {
    // (the chip menu, its star, its saves and their merge: web/core/models.ts and web/features/model-chip since Stage 8.7d,
    // tests/web-model-chip.test.tsx; Settings > Models and Projects: React, Stage 8.7h)
    for (const f of ["web/features/models-tab/ModelsPane.tsx", "web/features/projects/ProjectsPane.tsx", "web/features/model-chip/ModelChip.tsx"]) expect(readFileSync(join(ROOT, f), "utf8")).toContain("groupModelRows(rows, ");
    expect(code(pageFiles()).calls.filter((c) => c.name === "groupModelRows" && c.args.length === 1)).toEqual([]); // (AST: never without the favorites)
    // (the star's icon is a symbol of the sprite: tests/icons.test.ts "every icon name … is a symbol of the sprite")
    // (resend's "other model" list, favorites first: tests/web-fork.test.tsx "Resend: this model …")
    // (every language has ko's keys: tests/unit-ui-lib.test.ts "parity")
    expect(missingKeys(["model.favorites", "model.star", "model.unstar", "model.favorite_failed", "err.bad_favorites"])).toEqual([]);
  });
});

describe("providers page and model chip wiring (app.js / index.html)", () => {
  // (Stage 11.7c, D585) the frame's ids — #chip-host in the composer, #model-menu-host, none of the old vanilla ids — at
  // runtime: tests/web-app-shell.test.tsx "drawn at once …" (every [id] in order, the hosts empty); the icons, each once and
  // every name used a symbol: tests/icons.test.ts
  test("Settings > Providers (web/features/providers): answers and the key are cleared once sent and never stored; a closed card / left page / closed tab cancels the sign-in", () => {
    const dir = join(ROOT, "web/features/providers");
    const store = readFileSync(join(dir, "store.ts"), "utf8") + readFileSync(join(dir, "state.ts"), "utf8"), flow = readFileSync(join(dir, "Flow.tsx"), "utf8"), pane = readFileSync(join(dir, "ProvidersPane.tsx"), "utf8");
    expect(store).toContain('if (input) input.value = ""; // gone from the page once the server has it');
    expect(store).toContain('if (key) key.value = ""; // the key is gone from the page once the server has it');
    expect(flow).toContain('type={ev.type === "secret" ? "password" : "text"} autoComplete={ev.type === "secret" ? "new-password" : "off"}');
    // the key field is uncontrolled (no value= written), its value read only for the POST body
    const key = pane.slice(pane.indexOf('<input id="pv-key"'), pane.indexOf("/>", pane.indexOf('<input id="pv-key"')));
    expect(key).toContain('type="password"');
    expect(key).not.toMatch(/\bvalue=/);
    for (const src of [store, flow, pane]) for (const line of src.split("\n").filter((l) => /localStorage|sessionStorage|console\.|notice\(/.test(l))) expect(line).not.toMatch(/\bvalue\b|answer|apiKey|key\.current/);
    expect(store).toMatch(/addEventListener\("pagehide", \(\) => \{ const f = get\(\)\.flow; if \(f && f\.id && f\.state === "running"\) cancelFlowId\(f\.id, true\); \}\)/);
    expect(store).toContain("keepalive: true"); // (Stage 11.6g: only the pagehide cancel is a keepalive fetch; the others api())
    expect(store).toContain("closeFlow(); // leaving the page cancels a running sign-in");
    expect(store).toContain("export const providersBusy = (): boolean => !!get().busy || get().modelBusy || flowActive();"); // (no catching up then: web/features/settings asks)
    for (const src of [store, flow, pane]) expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write/);
  });
  // (Stage 11.7c) sending is gated on the next model's state (the open session's, its project's default, the global one):
  // tests/web-page-me.test.ts "the send gate: …" (and the images following the open session's model there); the model's
  // POST: web-page-me "/thinking <level> posts the open session's model …"; the empty state's line:
  // tests/web-page-app.test.ts "/api/me's model reaches the empty state's line", web-page-sessions "syncBusy and setView: …";
  // the sign-in card's focus across an empty long-poll: tests/web-providers.test.tsx; the model menu's keyboard across a
  // rebuild: tests/web-model-chip.test.tsx
});

describe("settings view (#settings/<tab>): one dialog with providers / models / projects / general tabs", () => {
  test("settingsRoute: #settings, #settings/<tab>, the old #provider; anything else is not settings", () => {
    // (append-only: registerSettingsTab puts a later tab before general; Stage 3.0k pins the known ones in order)
    expect(missingFrom(UI.SETTINGS_TABS, ["providers", "models", "projects", "general"])).toEqual([]);
    expect([UI.SETTINGS_TABS[0], UI.SETTINGS_TABS.at(-1)]).toEqual(["providers", "general"]); // the default tab first, general last
    expect(["settings", "settings/providers", "settings/models", "settings/projects", "settings/general", "provider", "settings/nope", "settings/"].map(UI.settingsRoute))
      .toEqual(["providers", "providers", "models", "projects", "general", "providers", "providers", "providers"]);
    for (const h of ["", "12", "providers", "settingsx", "models", "#settings", null, undefined]) expect(UI.settingsRoute(h)).toBeNull();
    expect(["light", "dark", "system", null, "", "blue"].map(UI.themeChoice)).toEqual(["light", "dark", "system", "dark", "dark", "dark"]);
  });
  // (Stage 11.7c, D585) the frame at runtime: tests/web-app-shell.test.tsx "drawn at once …" — every [id] in order (the
  // sidebar's foot: #settings-btn and #logout, no model name; #settings an empty hidden host after .main's; none of the
  // vanilla ids); the dialog, its tablist, a tab and a section per tab with their roles and ARIA: tests/web-settings.test.tsx
  // "the dialog: …"; the providers pane's search and list: tests/web-providers.test.tsx, the endpoints' card between the
  // CLIProxyAPI card and the list: tests/web-endpoints.test.tsx; the models pane's list, levels and pin:
  // tests/web-models-tab.test.tsx; the language pickers: web-frame (login) and web-general
  test("app.js: push on open, replace on tab switch, #provider redirect, Esc / Back close, focus in and back, inert behind", () => {
    // (Stage 8.7g, D426) the dialog's moves: web/features/settings/frame.ts (behaviour: tests/web-settings.test.tsx)
    // (Stage 11.7c) pushed (or taking over a layer entry just left), the depth under it recorded: tests/web-settings.test.tsx
    // "openSettings: a history entry …", "a layer entry just left is taken over …"; a tab switch replaces: web-settings
    // selectTab, tests/ui-back.test.ts; the #settings/<tab> route: tests/web-page-sessions.test.ts (hashchange → showSettings);
    // closing goes Back through our entry and the focus goes back to the opener: web-settings "closing: …"
    // Esc is kept only by a filled search box; the CLIProxyAPI address (always filled), the key and a sign-in answer
    // fall through to cancel the sign-in / close settings
    // (onEscape: tests/web-settings.test.tsx "Esc: closes settings; a filled search box keeps it")
    // a login after a 401 refreshes /api/me (footer model, gear target) and puts focus back into an open settings view
    // (signIn: tests/web-frame.test.tsx — the lists, /api/me ("me") and the open settings tab focused)
    // (syncInert: tests/web-frame.test.tsx "Stage 8.7i: the drawer and what is inert", "a desktop: … settings makes the sidebar
    // and the chat inert"; the gear's dot: tests/web-page-me.test.ts "the send gate: …", "(Stage 10.9o, D548) a newer release …")
    // the queue bar's toggle is scoped: the settings radios are .seg-btn too
    const page = code(pageFiles()); // (AST)
    expect(callsOf(page, "querySelectorAll", ".seg-btn")).toEqual([]);
    // (the models tab saves the default: tests/web-models-tab.test.tsx "the default model: …")
    for (const k of ["piaynProvider", "openProvider", "closeProvider", "leaveProvider"]) expect([k, page.names.has(k)]).toEqual([k, false]);
    for (const k of ["provider", "theme-toggle", "provider-btn"]) expect([k, [...page.strings].some((x) => x === k || x.includes(`#${k}`) || x === `${k}-btn`)]).toEqual([k, false]);
    // theme.js, run: a saved "system" drops the attribute (tokens.css then follows prefers-color-scheme), light / dark set it
    const theme = (saved: string | null) => {
      const documentElement = { dataset: { theme: "dark" } as Record<string, string> };
      new Function("localStorage", "document", publicSource("theme.js"))({ getItem: (k: string) => (k === "piayn-theme" ? saved : null) }, { documentElement });
      return documentElement.dataset.theme ?? null;
    };
    expect(["system", "light", "dark", null, "blue"].map(theme)).toEqual([null, "light", "dark", "dark", "dark"]);
  });
});

describe("code mode UI helpers (lib.js) and wiring", () => {
  test("toolSummary for a script: verb, target from the first code line (skipping // @options), call count chip", () => {
    const item = { type: "tool", name: "codemode", status: "running", args: { code: '\n// @options: {"timeout_ms": 500}\n  const a = await tools.read({path: "x"});\ntext(a);' }, calls: [{ id: "1" }, { id: "2" }], callsDropped: 3 };
    const ko = withLocale("ko", () => UI.toolSummary(item));
    expect([ko.icon, ko.verb, ko.target, ko.chip]).toEqual(["code", "스크립트", 'const a = await tools.read({path: "x"});', "도구 호출 5개"]);
    const en = withLocale("en", () => UI.toolSummary({ ...item, calls: [{ id: "1" }], callsDropped: 0 }));
    expect([en.verb, en.chip]).toEqual(["Script", "1 tool call"]);
    expect(withLocale("en", () => UI.toolSummary({ ...item, calls: [] })).chip).toBe("");
    expect(UI.scriptHead("x".repeat(200)).length).toBe(120);
    expect([UI.fmtDuration(350), UI.fmtDuration(1234), UI.fmtDuration(undefined), UI.fmtDuration(-1)]).toEqual(["350ms", "1.2s", "", ""]);
    // (Stage 9.5b, pi-pocket f5713c98) past a minute as the working line counts: a 75-minute call is not "4500.0s"
    expect([UI.fmtDuration(59_949), UI.fmtDuration(60_000), UI.fmtDuration(125_400), UI.fmtDuration(4_500_000), UI.fmtDuration(4_559_999)]).toEqual(["59.9s", "1m 00s", "2m 05s", "1h 15m", "1h 15m"]);
  });

  test("modelTags: a code tag for CLIProxyAPI's tool_mode; CODE_MODES", () => {
    expect(withLocale("en", () => UI.modelTags({ contextWindow: 200000, toolMode: "code_mode_only" }))).toEqual(["200K", "code"]);
    expect(withLocale("ja", () => UI.modelTags({ toolMode: "code_mode" }))).toEqual(["コード"]);
    expect(UI.modelTags({ toolMode: "other" })).toEqual([]);
    expect(UI.CODE_MODES).toEqual(["off", "on", "only", "auto"]);
  });

  test("wiring: settings select, the code icon, the script card", () => {
    // (the select and its save: tests/web-models-tab.test.tsx "code mode: …"; the code icon a symbol: tests/icons.test.ts)
    // over 256 calls the "N more" line goes into the gap after the server's first rows, not after the list: the card draws
    // it after row 50 (tests/web-items.test.tsx "a script card: … the gap after the server's first 50 …"), the server's head
    expect(CALL_ROWS_HEAD).toBe(50);
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, name: "read", args: { path: `f${i}.txt` }, status: "ok" }));
    const r = codemodeCalls("x", undefined, { calls: rows }, true);
    expect([r.calls.length, r.callsDropped, r.calls[CALL_ROWS_HEAD - 1]!.target, r.calls[CALL_ROWS_HEAD]!.target]).toEqual([MAX_CALL_ROWS, 44, "f49.txt", "f94.txt"]);
    for (const m of UI.CODE_MODES) for (const l of ["ko", "en", "ja", "zh-CN"]) {
      expect(I18N.has(`settings.codeMode.${m}`)).toBe(true);
      expect(withLocale(l, () => I18N.t(`settings.codeMode.hint.${m}`)).length).toBeGreaterThan(10);
    }
  });
});

describe("expired sign-in notice (Stage 2.5l)", () => {
  test("signInChange: an event: providers payload (string or object), else null", () => {
    expect(UI.signInChange('{"provider":{"id":"anthropic","name":"Anthropic"},"needsSignIn":true,"count":2}')).toEqual({ id: "anthropic", name: "Anthropic", needsSignIn: true, count: 2 });
    expect(UI.signInChange({ provider: { id: "x" }, needsSignIn: false, count: -1 })).toEqual({ id: "x", name: "x", needsSignIn: false, count: 0 });
    for (const bad of ["", "{", "null", { provider: {}, needsSignIn: true }, { provider: { id: "x" } }, { provider: { id: "x" }, needsSignIn: "yes" }, null]) expect(UI.signInChange(bad)).toBeNull();
  });
  test("signInNext: a new mark names itself; a cleared one hands over to the latest mark left, else null", () => {
    const marks = new Map<string, string>();
    const ch = (id: string, needsSignIn: boolean) => ({ id, name: id.toUpperCase(), needsSignIn, count: 0 });
    expect(UI.signInNext(marks, ch("a", true))).toEqual({ id: "a", name: "A" });
    expect(UI.signInNext(marks, ch("b", true))).toEqual({ id: "b", name: "B" });
    expect(UI.signInNext(marks, ch("b", false))).toEqual({ id: "a", name: "A" }); // A still needs sign-in
    expect(UI.signInNext(marks, ch("c", true))).toEqual({ id: "c", name: "C" });
    expect(UI.signInNext(marks, ch("a", true))).toEqual({ id: "a", name: "A" }); // marked again: the latest
    expect(UI.signInNext(marks, ch("a", false))).toEqual({ id: "c", name: "C" });
    expect(UI.signInNext(marks, ch("x", false))).toEqual({ id: "c", name: "C" }); // a mark never seen
    expect(UI.signInNext(marks, ch("c", false))).toBeNull();
    expect(marks.size).toBe(0);
  });
  test("texts in every language, with the provider's name", () => {
    for (const l of ["ko", "en", "ja", "zh-CN"]) {
      expect(withLocale(l, () => I18N.t("prov.expired_notice", { name: "Stub Z" }))).toContain("Stub Z");
      expect(withLocale(l, () => I18N.t("prov.expired_link")).length).toBeGreaterThan(1);
    }
  });
  test("wiring: both streams listen; the notice links to Settings > Providers and goes with its mark", () => {
    // (the page's "providers" handler on both streams, at runtime: tests/helpers/web-registries.ts)
    const sse = pageRegistries().sse;
    for (const stream of ["session", "list"] as const) expect([stream, sse[stream].some((h) => h.who.startsWith("providers ") && h.who.includes("onSignInChange"))]).toEqual([stream, true]);
    // (Stage 8.8i, D429: web/core/page/me.ts) the notice with its link, handed to the next mark, gone with the last, kept
    // through the composer's clearNotice (keepNotice), not reloading under a running sign-in: tests/web-page-me.test.ts
    // "an expired sign-in: …" (its env makes the page's composer part, as the page does)
    // a send, a command, a plan approval or a "!" command (Stage 3.1c) clears the notice line but not a standing sign-in notice
    // (Stage 8.7a: web/core/composer.ts clearNotice asks the page's keepNotice; the line itself: tests/web-composer.test.tsx)
    // pinned per caller, not by count (Stage 3.5y): another fragment may clear the notice too
    // (Stage 8.7c: a command's run and a !cmd's: web/features/composer/commands.ts, web/features/shell)
    for (const f of ["web/features/composer/commands.ts", "web/features/shell/index.ts"]) expect([f, readFileSync(join(ROOT, f), "utf8").includes("cp?.clearNotice();")]).toEqual([f, true]);
    // a message's send: tests/web-composer.test.tsx "a send clears the notice line …"; a plan approval: tests/web-cards.test.tsx
    // "the bar: …"; the other plain notice("") callers: the link's click (web-composer "an error by default, …"), the archive
    // undo's timer, only its own notice, Stage 2.5q (web-menus "archive: … the timer clears only its own notice")
    // (a language switch keeps the link: web/features/composer NoticeLine draws the text function and the action again)
  });
});
