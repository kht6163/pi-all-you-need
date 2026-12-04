// Web UI helpers of settings (providers / models tabs) and the composer's model picker (public/lib.js), under a tiny fake DOM; plus
// wiring checks of app.js / index.html that a browser-less test can make (no network, no server).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { CALL_ROWS_HEAD, codemodeCalls, MAX_CALL_ROWS } from "../src/codemode.ts";
import { appSource, between, cssSource, fnBody, htmlSource, loadLib, missingFrom, publicSource, sseFns, withLocale, itemsSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

class Node0 {
  parentNode: Node0 | null = null;
  childNodes: Node0[] = [];
  attrs: Record<string, string> = {};
  className = "";
  constructor(public nodeName: string, public data = "") {}
  appendChild(n: Node0) { n.parentNode = this; this.childNodes.push(n); return n; }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  set textContent(v: string) { this.childNodes = [new Node0("#text", String(v))]; }
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
}
const doc = {
  createElement: (t: string) => new Node0(t.toUpperCase()),
  createElementNS: (_ns: string, t: string) => new Node0(t),
  createTextNode: (s: string) => new Node0("#text", s),
};
const all = (n: Node0, name: string): Node0[] => [...(n.nodeName === name ? [n] : []), ...n.childNodes.flatMap((c) => all(c, name))];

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

  test("flowNoticeDom: auth_url link (query intact, new tab, no opener), device code + copy, info links; unsafe URLs dropped", () => {
    const url = "https://auth.example/oauth/authorize?client_id=c&code_challenge=abc&state=s1&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fcb";
    const a = UI.flowNoticeDom(doc, { kind: "event", type: "auth_url", url, instructions: "<b>paste</b>" });
    const link = all(a, "A")[0];
    expect(link.attrs.href).toBe(url);
    expect([link.attrs.target, link.attrs.rel]).toEqual(["_blank", "noopener noreferrer"]);
    expect(a.textContent).toContain("<b>paste</b>"); // text, never markup
    const bad = UI.flowNoticeDom(doc, { kind: "event", type: "auth_url", url: "javascript:alert(1)" });
    expect(all(bad, "A").length).toBe(0);
    withLocale("en", () => {
      const d = UI.flowNoticeDom(doc, { kind: "event", type: "device_code", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device" });
      expect(all(d, "CODE")[0].textContent).toBe("ABCD-1234");
      expect(all(d, "BUTTON")[0].attrs["data-copy"]).toBe("ABCD-1234");
      expect(d.textContent).toContain("Enter this code at github.com/login/device");
      expect(all(d, "A")[0].attrs.href).toBe("https://github.com/login/device");
    });
    const i = UI.flowNoticeDom(doc, { kind: "event", type: "info", message: "note", links: [{ url: "https://x.example/a", label: "docs" }, { url: "file:///etc/passwd" }] });
    expect(all(i, "A").map((n) => n.attrs.href)).toEqual(["https://x.example/a"]);
    expect(UI.flowNoticeDom(doc, { kind: "prompt", type: "secret" })).toBe(null);
    expect(UI.flowNoticeDom(doc, { kind: "event", type: "unknown" })).toBe(null);
  });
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
  test("wiring: every model menu groups with the favorites; the chip menu's star; i18n and the star icon", () => {
    const app = appSource(), html = htmlSource();
    expect(app.split("groupModelRows(rows, favoritesState)").length).toBe(3); // the chip menu and modelRadioGroups (settings, project)
    expect(app).not.toContain("groupModelRows(rows)");
    expect(app).toContain('if (Array.isArray(r.favorites) && !favPending) favoritesState = r.favorites;');
    expect(app).toContain('api("/api/settings/favorites", { method: "POST", body: JSON.stringify({ model: key, on }) })');
    expect(app).toContain('if (star) { toggleFavorite(star.dataset.key); return; }');
    expect(app).toContain('star.setAttribute("aria-pressed", String(on));');
    expect(app).toContain("const txt = modelRowText(m, g.favorites);"); // a Favorites row names its provider
    expect(app).toContain('t(on ? "model.unstar" : "model.star", { model: txt.star })');
    expect(app).toContain("if (favLast) favoritesState = mergeFavorites(favLast.list, favDone);");
    expect(app).not.toContain("favPending === 1");
    expect(html).toContain('<symbol id="i-star"');
    expect(readFileSync(join(ROOT, "web/features/fork/ForkMenu.tsx"), "utf8")).toContain("return [...others.filter(starred), ...others.filter((x) => !starred(x))];"); // resend "other model" list (React since Stage 8.6i)
    for (const f of I18N_LOCALES) {
      const src = publicSource(`i18n/${f}.js`);
      for (const k of ["model.favorites", "model.star", "model.unstar", "model.favorite_failed", "err.bad_favorites"]) expect([f, k, src.includes(`"${k}":`)]).toEqual([f, k, true]);
    }
  });
});

describe("providers page and model chip wiring (app.js / index.html)", () => {
  const app = appSource();
  const html = htmlSource();
  test("index.html: the CLIProxyAPI form lives in a foldable card on the providers page; the chip and menu are in the composer", () => {
    const card = html.slice(html.indexOf('<details id="pv-card"'), html.indexOf('<div id="prov-list"'));
    for (const id of ["pv-form", "pv-url", "pv-key", "pv-models", "pv-q"]) expect(card).toContain(`id="${id}"`);
    for (const id of ["prov-q", "prov-check", "prov-list", "prov-msg", "model-chip", "model-menu", "model-q", "model-list", "model-default"]) expect((html.match(new RegExp(`id="${id}"`, "g")) ?? []).length).toBe(1);
    for (const id of ["i-external", "i-chevron-down", "i-lock", "i-key", "i-log-in", "i-box"]) expect((html.match(new RegExp(`id="${id}"`, "g")) ?? []).length).toBe(1);
    const composer = html.slice(html.indexOf('<form id="form"'), html.indexOf("</form>", html.indexOf('<form id="form"')));
    expect(composer).toContain('id="model-chip"');
  });
  test("app.js: answers are cleared once sent and never stored; a closed card / left page / closed tab cancels the sign-in", () => {
    const flowPart = app.slice(app.indexOf("// -- sign-in card"), app.indexOf("// -- composer model chip"));
    expect(flowPart).toContain('if (input) input.value = ""');
    expect(flowPart).toContain('input.type = ev.type === "secret" ? "password" : "text"');
    expect(flowPart).toContain('input.autocomplete = ev.type === "secret" ? "new-password" : "off"');
    for (const line of app.split("\n").filter((l) => /localStorage|sessionStorage|console\.|notice\(/.test(l))) expect(line).not.toMatch(/\bvalue\b.*answer|answerFlow|data-answer/);
    expect(flowPart).toMatch(/addEventListener\("pagehide", \(\) => \{ if \(flow && flow\.id && flow\.state === "running"\) cancelFlowId\(flow\.id, true\); \}\)/);
    expect(flowPart).toContain("keepalive: !!keepalive");
    expect(app).toContain("closeFlow(); // leaving the page cancels a running sign-in");
    expect(app).toContain("function settingsBusy() { return pvBusy || pvModelBusy || flowActive(); }"); // (no catching up then: web/features/settings asks)
    // DOM-only: no HTML parsing anywhere
    expect(app).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });
  test("app.js: sending is gated on the next model's state (not on 'any provider configured')", () => {
    expect(app).toContain("providerReady = blockState() === \"ok\";");
    expect(app).toContain('  if (current && sessionInfo && sessionInfo.sid === current) return sessionInfo.state || "ok";\n  const p = mePinned ? null : projectById(current ? currentProjectId() : newTarget());\n  return projectModelRef(p) ? p.defaultModelState || "ok" : meState;');
    expect(app).toContain('const tab = settingsRoute(h) || (!anyConfigured ? "providers" : null);');
    expect(app).toContain("/api/sessions/${sid}/model");
  });
  test("app.js: focus and per-session state survive rebuilds (model menu, sign-in card, empty state, images)", () => {
    // an empty long-poll does not rebuild the card; a rebuild puts the focus back on the same control
    expect(app).toContain("if (!same) renderFlow(f);");
    expect(app).toContain("restoreFlowFocus(f.el, fk)");
    expect(app).toContain("b.dataset.opt = String(o.id);");
    // the model menu keeps the keyboard across a rebuild and closes when Tab leaves it
    expect(app).toContain("focusedLevel && [...$(\"model-list\").querySelectorAll(\".mm-level\")]");
    expect(app).toMatch(/\$\("model-menu"\)\.addEventListener\("focusout", \(e\) => \{\n  const to = e\.relatedTarget;\n  if \(!to \|\| \$\("model-menu"\)\.contains\(to\) \|\| \$\("model-chip"\)\.contains\(to\)\) return;\n  closeModelMenu\(false\);/);
    // the empty state names the chip's model; images follow the open session's model
    expect((app.match(/providerReady \? readyModelText\(\) :/g) ?? []).length).toBe(2);
    expect(app).toContain('vision = current && sessionInfo && sessionInfo.sid === current && typeof sessionInfo.vision === "boolean" ? sessionInfo.vision : meVision;');
  });
});

describe("settings view (#settings/<tab>): one dialog with providers / models / projects / general tabs", () => {
  const app = appSource();
  const html = htmlSource();
  const css = cssSource();
  test("settingsRoute: #settings, #settings/<tab>, the old #provider; anything else is not settings", () => {
    // (append-only: registerSettingsTab puts a later tab before general; Stage 3.0k pins the known ones in order)
    expect(missingFrom(UI.SETTINGS_TABS, ["providers", "models", "projects", "general"])).toEqual([]);
    expect([UI.SETTINGS_TABS[0], UI.SETTINGS_TABS.at(-1)]).toEqual(["providers", "general"]); // the default tab first, general last
    expect(["settings", "settings/providers", "settings/models", "settings/projects", "settings/general", "provider", "settings/nope", "settings/"].map(UI.settingsRoute))
      .toEqual(["providers", "providers", "models", "projects", "general", "providers", "providers", "providers"]);
    for (const h of ["", "12", "providers", "settingsx", "models", "#settings", null, undefined]) expect(UI.settingsRoute(h)).toBeNull();
    expect(["light", "dark", "system", null, "", "blue"].map(UI.themeChoice)).toEqual(["light", "dark", "system", "dark", "dark", "dark"]);
  });
  test("index.html: the sidebar footer holds only the gear and logout (no model name); settings is a modal dialog with a tablist", () => {
    const foot = html.slice(html.indexOf('<div class="side-foot">'), html.indexOf("</aside>"));
    expect([...foot.matchAll(/<button id="([^"]+)"/g)].map((m) => m[1])).toEqual(["settings-btn", "logout"]);
    for (const gone of ["foot-model", "foot-meta"]) expect(html).not.toContain(gone);
    for (const gone of ["provider-btn", "theme-toggle", "lang-pick", "pv-close", "page-title", 'id="provider"', "view-provider"]) expect(html).not.toContain(gone);
    expect((html.match(/id="i-settings"/g) ?? []).length).toBe(1);
    // (Stage 8.7g, D426) the dialog, its tablist and a section per tab are drawn by React (web/features/settings,
    // tests/web-settings.test.tsx); index.html keeps the empty host and the vanilla tabs' panes in #st-vanilla
    expect(html).toContain('<div id="settings" class="settings" hidden></div>');
    expect(html.indexOf('<div id="settings"')).toBeGreaterThan(html.indexOf("</main>")); // a sibling of .main (inert behind it)
    const frame = readFileSync(join(ROOT, "web", "features", "settings", "Frame.tsx"), "utf8");
    for (const s of ['role="dialog" aria-modal="true" aria-labelledby="st-title"', 'role="tablist"', 'role="tab" data-tab={x} aria-controls={`st-${x}`}', 'role="tabpanel" aria-labelledby={`st-tab-${tab}`}']) expect([s, frame.includes(s)]).toEqual([s, true]);
    const st = html.slice(html.indexOf('<div id="st-vanilla" hidden>'));
    // the providers sheet moved as a whole (the CLIProxyAPI card before the built-in list)
    const prov = st.slice(st.indexOf('id="st-providers"'), st.indexOf('id="st-models"'));
    for (const id of ["prov-q", "prov-check", "pv-card", "pv-form", "pv-key", "pv-models", "prov-list"]) expect(prov).toContain(`id="${id}"`);
    expect(prov.indexOf('id="pv-card"')).toBeLessThan(prov.indexOf('id="prov-list"'));
    const models = st.slice(st.indexOf('id="st-models"'));
    for (const id of ["sm-list", "sm-think", "sm-q", "sm-lock"]) expect(models).toContain(`id="${id}"`);
    expect(html).not.toContain('id="st-general"'); // (language, theme and busy mode: web/features/general, tests/web-general.test.tsx)
    expect((html.match(/class="input lang-select"|class="lang-select"/g) ?? []).length).toBe(0); // (the login card's and Settings > General's: React, web/features/frame and general)
  });
  test("app.js: push on open, replace on tab switch, #provider redirect, Esc / Back close, focus in and back, inert behind", () => {
    // (Stage 8.7g, D426) the dialog's moves: web/features/settings/frame.ts (behaviour: tests/web-settings.test.tsx)
    const frame = readFileSync(join(ROOT, "web", "features", "settings", "frame.ts"), "utf8");
    // pushed (or taking over a layer entry just left, Stage 2.5t tests/ui-back.test.ts), the depth under it recorded
    expect(frame).toContain("const entry = { piaynSettings: 1, piaynLayers: n };");
    expect(frame).toContain('else history.pushState(entry, "", `#settings/${tab}`);');
    const sel = fnBody(frame, "selectTab");
    expect(sel).toContain("syncHash();"); // (a replace, once the back stack is idle: tests/ui-back.test.ts)
    expect(sel).not.toContain("pushState");
    expect(app).toContain("if (tab) { showSettings(tab); return; }");
    expect(frame).toContain('if (history.state && history.state.piaynSettings) { history.back(); return; }');
    expect(frame).toMatch(/if \(e\.key !== "Escape" \|\| ui\(\)\.getState\(\)\.page !== "settings" \|\| e\.defaultPrevented/);
    expect(frame).toContain("opener = a && a !== document.body ? a : null;");
    // Esc is kept only by a filled search box; the CLIProxyAPI address (always filled), the key and a sign-in answer
    // fall through to cancel the sign-in / close settings
    const esc = fnBody(frame, "onEscape");
    expect(esc).toContain('if (a && a.tagName === "INPUT" && a.type === "search" && a.value) return;');
    expect(esc).not.toContain('a.tagName === "TEXTAREA"');
    // a login after a 401 refreshes /api/me (footer model, gear target) and puts focus back into an open settings view
    const login = fnBody(readFileSync(join(ROOT, "web", "features", "frame", "login.ts"), "utf8"), "signIn"); // (Stage 8.7i)
    expect(login).toContain("await L().refreshMe?.();");
    expect(login).toContain("$(`st-tab-${ui.settingsTab}`)?.focus();");
    // the models tab's message is re-rendered on a language switch whichever tab shows
    const rel = app.slice(app.indexOf("function relocalizeProviders"));
    expect(rel.slice(0, rel.indexOf("\n}"))).toMatch(/\n  if \(smMsg\) setSmMsg\(smMsg\.fn, smMsg\.kind\);/);
    const drawer = readFileSync(join(ROOT, "web", "features", "frame", "drawer.ts"), "utf8"); // (syncInert: Stage 8.7i)
    expect(drawer).toContain('if (side) side.inert = st || (isMobile() && !document.body.classList.contains("drawer-open"));');
    expect(drawer).toContain("if (main) main.inert = st;");
    expect(app).toContain('$("settings-btn").classList.toggle("badge-dot", attention);');
    // the queue bar's toggle is scoped: the settings radios are .seg-btn too
    expect(app).not.toContain('document.querySelectorAll(".seg-btn")');
    expect(app.slice(app.indexOf("async function saveDefault"))).toContain('api("/api/models/default"'); // the models tab saves the default
    for (const k of ["piaynProvider", 'page === "provider"', "openProvider", "closeProvider", "leaveProvider", "theme-toggle", "provider-btn"]) expect(app).not.toContain(k);
    for (const k of ["#theme-toggle", "lang-pick", "data-page=provider", "#provider-btn", "view-provider"]) expect(css).not.toContain(k);
    expect(publicSource("theme.js")).toContain('else if (t === "system") delete document.documentElement.dataset.theme;');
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
  });

  test("modelTags: a code tag for CLIProxyAPI's tool_mode; CODE_MODES", () => {
    expect(withLocale("en", () => UI.modelTags({ contextWindow: 200000, toolMode: "code_mode_only" }))).toEqual(["200K", "code"]);
    expect(withLocale("ja", () => UI.modelTags({ toolMode: "code_mode" }))).toEqual(["コード"]);
    expect(UI.modelTags({ toolMode: "other" })).toEqual([]);
    expect(UI.CODE_MODES).toEqual(["off", "on", "only", "auto"]);
  });

  test("wiring: settings select, the code icon, the script card", () => {
    const html = htmlSource();
    const app = appSource();
    expect(html).toContain('id="st-codemode"');
    expect((html.match(/id="i-code"/g) ?? []).length).toBe(1);
    expect(app).toContain('api("/api/settings/codemode", { method: "POST"');
    const items = itemsSource(); // (Stage 8.6e: the script card is React, web/features/transcript/items.tsx)
    expect(items).toContain('if (item.name === "codemode") {');
    // over 256 calls the "N more" line goes into the gap after the server's first rows, not after the list
    expect(items).toContain(`const CALL_ROWS_HEAD = ${CALL_ROWS_HEAD};`);
    expect(items).toContain("[...calls.slice(0, CALL_ROWS_HEAD), { gap: dropped }, ...calls.slice(CALL_ROWS_HEAD)]");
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
    const app = appSource();
    for (const stream of ["session", "list"] as const) expect(sseFns(app, stream, "providers")).toContain("(ev) => onSignInChange(ev.data)");
    expect(app).toContain('const signInAction = { label: () => t("prov.expired_link"), run: () => openSettings("providers") };');
    expect(app).toContain('const showSignIn = (p) => notice(() => t("prov.expired_notice", { name: p.name }), undefined, signInAction);');
    expect(app).toContain("const next = signInNext(signInMarks, c);");
    expect(app).toContain('if (noticeNow().action === signInAction) { if (next) showSignIn(next); else notice(""); }');
    // a send, a command, a plan approval or a "!" command (Stage 3.1c) clears the notice line but not a standing sign-in notice
    // (Stage 8.7a: web/core/composer.ts clearNotice asks the page's keepNotice; the line itself: tests/web-composer.test.tsx)
    expect(app).toContain("keepNotice: (action) => action === signInAction && signInMarks.has(signInNoticeFor),");
    // pinned per caller, not by count (Stage 3.5y): another fragment may clear the notice too
    for (const f of ["runCommand", "runShell"]) expect(fnBody(app, f)).toContain("clearNotice();");
    expect(readFileSync(join(ROOT, "web/core/composer.ts"), "utf8")).toContain("c.clearNotice();"); // a message's send
    // a plan approval (web/features/plan since Stage 8.6h: legacy clearNotice)
    expect(readFileSync(join(ROOT, "web/features/plan/Plan.tsx"), "utf8")).toContain("V().clearNotice?.();");
    // the other plain notice("") callers: the link's click, the archive undo's timer (only its own notice, Stage 2.5q)
    expect(readFileSync(join(ROOT, "web/features/composer/Composer.tsx"), "utf8")).toContain('onClick={() => { const run = act.run; actions()?.notice(""); run(); }}');
    expect(readFileSync(join(ROOT, "web/features/menus/actions.ts"), "utf8")).toContain('if (L().noticeAction?.() === action) L().notice("");'); // (Stage 8.5g)
    // (a language switch keeps the link: web/features/composer NoticeLine draws the text function and the action again)
    expect(app).toContain("if (!flowActive()) afterProviderChange();");
  });
});
