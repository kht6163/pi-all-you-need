// related: whole-tree web/features/endpoints/
// OpenAI-compatible endpoints as React (Stage 4.7q, D229; Stage 5.0f, D264; React since Stage 8.2d):
// web/features/endpoints' card in happy-dom with a fake api and fake app.js functions. Replaces
// tests/ui-endpoints.test.ts's "registrations" and "the shared form controls only, server strings as text, the key
// field a password that is never refilled" tests (source regexes of app.d/endpoints.js). tests/e2e.d/endpoints.ts adds
// one in Chrome against a fake OpenAI server.
// Run: bun test tests/web-endpoints.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ROOT } from "./helpers/env.ts";
import { htmlSource, loadLib } from "./helpers/source.ts";
import { names, tsFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
loadLib();
const { default: EndpointsCard } = await import("../web/features/endpoints/EndpointsCard.tsx");
const M = await import("../web/features/endpoints/model.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");

type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let did: string[] = [];
let rows: any[] = [];
const KEY = "sk-test-endpoint-key-0123456789";

beforeEach(() => {
  calls = []; did = []; rows = [];
  M.ep.setState({ rows: null, draft: null, busy: false, msg: null, focus: null, rev: 0 });
  setPage({
    confirmDanger: async (o: any) => { did.push(`confirm:${o.title()}`); return true; },
    afterProviderChange: () => did.push("providers changed"),
  });
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (path === "/api/endpoints" && c.method === "GET") return { endpoints: rows };
    if (path === "/api/endpoints/check") return { confirm: true, net: "loopback" };
    if (path === "/api/endpoints/discover") return { models: [{ id: "big", contextWindow: 32768 }, { id: "small" }] };
    if (path === "/api/endpoints" || path.startsWith("/api/endpoints/ep-")) {
      if (path.endsWith("/delete")) { rows = []; return { ok: true }; }
      const r = { id: "ep-x", name: c.body.name, baseUrl: c.body.baseUrl, key: c.body.apiKey ? "set" : "missing", models: c.body.models, net: "loopback" };
      rows = [r];
      return { endpoint: r };
    }
    throw new Error("HTTP 404");
  });
});

/** The card as index.html holds it (right after #pv-card), the providers tab shown. */
async function card() {
  const pv = document.createElement("details");
  pv.id = "pv-card";
  const host = document.createElement("details");
  host.id = "ep-card";
  host.className = "card prov-custom ep-card";
  host.hidden = true;
  document.body.append(pv, host);
  render(<EndpointsCard />, { container: host });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "providers", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q<HTMLButtonElement>(".ep-add") && !q<HTMLButtonElement>(".ep-add")!.disabled).toBe(true));
  return host;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T | null;
const input = (key: string) => q<HTMLInputElement>(`#ep-card input[data-ui-key="${key}"]`)!;
const type = (key: string, v: string) => fireEvent.change(input(key), { target: { value: v } });

describe("Stage 8.2d: the endpoints card (React)", () => {
  test("index.html: the <details> right after the CLIProxyAPI card, hidden until drawn; the providers tab loads it; its fold kept", async () => {
    // (Stage 8.7h) the providers pane draws the <details> right after the CLIProxyAPI card, the card in it (no island)
    // (Stage 11.7d, D585) its place in the pane, drawn: tests/web-providers.test.tsx "the CLIProxyAPI card: …"
    expect(new DOMParser().parseFromString(htmlSource(), "text/html").getElementById("ep-card")).toBeNull();
    localStorage.setItem("piayn-ep-card", "1");
    const host = await card();
    expect([host.hidden, (host as HTMLDetailsElement).open, calls.map((c) => c.path)]).toEqual([false, true, ["/api/endpoints"]]);
    expect([q(".ep-title")!.textContent, q(".ep-sum-status")!.textContent, q(".ep-lede")!.textContent]).toEqual([W.I18N.t("ep.title"), W.I18N.t("ep.none"), W.I18N.t("ep.lede")]);
    (host as HTMLDetailsElement).open = false;
    host.dispatchEvent(new Event("toggle"));
    expect(localStorage.getItem("piayn-ep-card")).toBe("0");
    // another tab: nothing more; providers again: loaded again
    act(() => { stores().ui.setState((u) => ({ settingsTab: "models", tabShown: u.tabShown + 1 })); });
    act(() => { stores().ui.setState((u) => ({ settingsTab: "providers", tabShown: u.tabShown + 1 })); });
    await waitFor(() => expect(calls.map((c) => c.path)).toEqual(["/api/endpoints", "/api/endpoints"]));
  });

  test("the code: the app's controls only (no native select or form), no markup, the key a password; no console output", () => {
    // (Stage 11.7d, D585) parsed: names, JSX tags and calls (comments never count); the form, the key's field and the key
    // gone from the page once the server has it run in "add: …" below
    const files = tsFiles("web/features/endpoints"), n = names(files), tags = new Set<string>();
    for (const f of files) {
      const sf = ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (x: ts.Node): void => { if (ts.isJsxOpeningElement(x) || ts.isJsxSelfClosingElement(x)) tags.add(x.tagName.getText(sf)); ts.forEachChild(x, visit); };
      visit(sf);
    }
    expect(["innerHTML", "dangerouslySetInnerHTML"].filter((w) => n.ids.has(w))).toEqual([]);
    expect(["select", "form", "input"].filter((w) => tags.has(w))).toEqual([]);
    expect(tags.has("UiInput")).toBe(true); // (the scan sees the code's tags)
    expect(n.calls.filter((c) => /^console\.(log|info|debug)$/.test(c))).toEqual([]);
  });

  test("add: the name focused, Find models asks about a local address first, the models picked, Save; the key gone from the page", async () => {
    await card();
    fireEvent.click(q(".ep-add")!);
    await waitFor(() => expect(document.activeElement === input("ep-name")).toBe(true));
    expect([input("ep-key").type, q(".ep-form")!.getAttribute("aria-label")]).toEqual(["password", W.I18N.t("ep.addTitle")]);
    // (Stage 11.7d, D585: was the code's lines) a div, not a form (no password-saving heuristics); the key a secret mono field
    const form = q(".ep-form")!;
    expect([form.tagName, form.className, form.getAttribute("role"), document.querySelector("form, select"), input("ep-key").closest(".ui-input")!.classList.contains("ui-input-mono")]).toEqual(["DIV", "card pv-sub ep-form", "group", null, true]);
    type("ep-name", "Fake");
    type("ep-url", "http://127.0.0.1:9/v1");
    type("ep-key", KEY);
    fireEvent.click(q(".ep-find")!);
    await waitFor(() => expect(document.querySelectorAll('.ep-models input[type="checkbox"]').length).toBe(2));
    expect(did).toEqual([`confirm:${W.I18N.t("ep.localTitle")}`]);
    expect(calls.slice(1).map((c) => [c.path, c.body])).toEqual([["/api/endpoints/check", { baseUrl: "http://127.0.0.1:9/v1" }], ["/api/endpoints/discover", { baseUrl: "http://127.0.0.1:9/v1", apiKey: KEY, allowLocal: true }]]);
    expect([...document.querySelectorAll<HTMLInputElement>('.ep-models input[type="checkbox"]')].map((n) => n.checked)).toEqual([true, true]);
    expect(q(".ep-msg")!.textContent).toBe(W.I18N.t("ep.found", { count: 2 }));
    fireEvent.click(input("ep-m:small"));
    type("ep-typed", "typed-one");
    fireEvent.click(q(".ep-save")!);
    await waitFor(() => expect(!!q('.ep-row[data-id="ep-x"]') && !q(".ep-form")).toBe(true));
    const save = calls.find((c) => c.path === "/api/endpoints" && c.method === "POST")!;
    expect([save.body.name, save.body.apiKey, save.body.allowLocal, save.body.models.map((m: any) => m.id)]).toEqual(["Fake", KEY, true, ["big", "typed-one"]]);
    expect([q(".ep-msg")!.textContent, q(".ep-row .ep-status")!.textContent, did.at(-1)]).toEqual([W.I18N.t("ep.saved", { name: "Fake" }), loadLib().endpointStatus(rows[0]), "providers changed"]);
    expect(document.body.innerHTML.includes(KEY) || [...document.querySelectorAll("input")].some((n) => n.value.includes(KEY))).toBe(false);
    // Edit: the saved key kept (its placeholder), Esc cancels
    fireEvent.click(q('[data-ui-key="ep-edit:ep-x"]')!);
    await waitFor(() => expect(input("ep-key").placeholder).toBe(W.I18N.t("ep.keyKeep")));
    expect([input("ep-key").value, input("ep-url").value, !!q('.ep-row[data-id="ep-x"]')]).toEqual(["", "http://127.0.0.1:9/v1", false]);
    fireEvent.keyDown(input("ep-name"), { key: "Escape" });
    await waitFor(() => expect(!q(".ep-form") && !!q('.ep-row[data-id="ep-x"]')).toBe(true));
    // Remove, confirmed
    fireEvent.click(q('[data-ui-key="ep-remove:ep-x"]')!);
    await waitFor(() => expect(q(".ep-msg")!.textContent).toBe(W.I18N.t("ep.removed", { name: "Fake" })));
    expect([!!q(".ep-row"), calls.at(-2)!.path, did.at(-2)]).toEqual([false, "/api/endpoints/ep-x/delete", `confirm:${W.I18N.t("ep.removeTitle", { name: "Fake" })}`]);
  });

  test("Stage 5.0f: a model's More: folded with its line; open, images, thinking's default levels, Free hides the price", async () => {
    rows = [{ id: "ep-x", name: "Fake", baseUrl: "http://x/v1", key: "set", models: [{ id: "big", contextWindow: 32768 }] }];
    await card();
    fireEvent.click(q('[data-ui-key="ep-edit:ep-x"]')!);
    await waitFor(() => expect(!!q(".ep-meta")).toBe(true));
    const meta = q<HTMLDetailsElement>(".ep-meta")!;
    expect([meta.open, q(".ep-meta-line")!.textContent, !!input("ep-meta:big:images")]).toEqual([false, "33K / —", false]);
    meta.open = true;
    fireEvent(meta, new Event("toggle"));
    await waitFor(() => expect(!!input("ep-meta:big:images")).toBe(true));
    fireEvent.click(input("ep-meta:big:images"));
    fireEvent.click(input("ep-meta:big:thinking"));
    await waitFor(() => expect(input("ep-meta:big:lvv:high")?.value).toBe("high"));
    expect(loadLib().ENDPOINT_LEVELS.map((l: string) => input(`ep-meta:big:lv:${l}`).checked)).toEqual([true, true, true, true, true, false, false]);
    expect(!!input("ep-meta:big:p:input")).toBe(true);
    fireEvent.click(input("ep-meta:big:free"));
    await waitFor(() => expect(!!input("ep-meta:big:p:input")).toBe(false));
    expect(q(".ep-meta-line")!.textContent).toBe([W.I18N.t("ep.meta.sumImages"), W.I18N.t("ep.meta.sumThinking", { count: 5 }), "33K / —", W.I18N.t("ep.meta.sumFree")].join(" · "));
  });
});
