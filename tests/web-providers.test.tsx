// Settings > Providers as React (Stage 8.7h): web/features/providers — the CLIProxyAPI card (address + write-only key,
// the model list), the built-in providers' rows, the sign-in card (events, prompts, answers, cancel) — and the limits
// card (web/features/limits/SettingsCard.tsx), in happy-dom with a fake api and vanilla side. Replaces the providers and
// sign-in source checks of tests/ui-providers.test.ts (flowNoticeDom's), unit-provider's modelListDom, ui-archive's
// hidden-model confirmation order (now also run here) and app.d/limits.js. The e2e: limits, endpoints, e2e.test.ts.
// Run: bun test tests/web-providers.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const { default: ProvidersPane } = await import("../web/features/providers/ProvidersPane.tsx");
const P = await import("../web/features/providers/store.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const g = globalThis as any;
const t = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const KEY = "sk-test-cliproxy-key-0123456789";
type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let did: string[] = [];
let confirmAnswer: boolean | (() => boolean) = true;
let lastConfirm: any;
let provider: any;
let rows: any[];
let polls: any[];
let pending: ((v: unknown) => void)[];
let cancelAnswer: (c: Call) => unknown;

const model = (id: string, o: any = {}) => ({ id, name: id.toUpperCase(), ownedBy: "acme", api: "openai-completions", ...o });
beforeEach(() => {
  calls = []; did = []; confirmAnswer = true; polls = []; pending = []; cancelAnswer = () => ({ ok: true });
  provider = { baseUrl: "http://127.0.0.1:8317", keyStored: true, modelCount: 3, fetchedAt: Date.now(), source: "stored", status: "ok", managed: true,
    model: { current: "a", source: "saved", saved: "a" }, models: [model("a"), model("b", { name: '<img src=x onerror=alert(1)>' }), model("img", { hidden: true })] };
  rows = [
    { id: "custom", kind: "custom", name: "CLIProxyAPI", configured: true, modelCount: 3, source: "stored" },
    { id: "zeta", kind: "builtin", name: "Zeta", configured: false, oauth: { name: "Sign in with Zeta" }, apiKeyLogin: false },
    { id: "alpha", kind: "builtin", name: "Alpha", configured: true, source: "stored", apiKeyLogin: true, modelCount: 2 },
    { id: "old", kind: "builtin", name: "Old", configured: false, legacy: true, apiKeyLogin: true },
    { id: "ep-1", kind: "endpoint", name: "My endpoint", configured: true },
  ];
  P.pv.setState({ provider: null, rows: null, msg: null, pvError: "", pvLocal: "", pvMeta: null, modelMsg: null, busy: "", modelBusy: false, refocus: null, url: null, keyTyped: false, start: false, checking: false, flow: null, rev: 0 });
  setPage({
    confirmDanger: async (o: any) => { did.push(`confirm:${o.title()}`); lastConfirm = o; return typeof confirmAnswer === "function" ? confirmAnswer() : confirmAnswer; },
    refreshMe: async () => { did.push("me"); }, afterProviderChange: () => did.push("changed"), modelsStale: () => did.push("stale"),
    copyText: async (s: string) => { did.push(`copy:${s}`); return true; }, providerReady: true,
    notice: (m: () => string, kind?: string) => did.push(`notice ${kind ?? "error"}: ${m()}`),
  });
  g.fetch = (u: string, init?: RequestInit) => { did.push(`fetch:${u}${init?.keepalive ? " keepalive" : ""}`); return Promise.resolve(new Response("{}")); };
  setApi(async (path, init) => {
    const c: Call = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (path === "/api/provider" && c.method === "GET") return provider;
    if (path === "/api/provider") { provider = { ...provider, baseUrl: c.body.baseUrl, keyStored: true, modelCount: 3, models: provider.models, added: 2, removed: 1 }; return provider; }
    if (path === "/api/provider/model") return { model: c.body.model };
    if (path === "/api/provider/responses") { provider = { ...provider, responses: c.body.on, codexCount: 1, models: provider.models.map((m: any) => (m.codex ? { ...m, api: c.body.on ? "openai-responses" : "openai-completions" } : m)) }; return provider; }
    if (path === "/api/providers") return { providers: rows };
    if (path === "/api/providers/check") return { providers: rows, sweep: {} };
    if (path === "/api/limits" && c.method === "GET") return { hours: 6 };
    if (path === "/api/limits") return { hours: c.body.hours };
    if (path === "/api/limits/seen") return { now: Date.now(), seen: [{ at: Date.now() - 60000, provider: "codex", status: 429, kind: "rate", decision: "wait" }] };
    if (path === "/api/endpoints") return { endpoints: [] };
    if (/\/api\/providers\/[^/]+\/login$/.test(path)) return { flowId: "f1" };
    if (path.startsWith("/api/providers/login/f1?")) return polls.length ? polls.shift() : new Promise((r) => pending.push(r));
    if (path === "/api/providers/login/f1/answer" || path === "/api/providers/login/f1/cancel") return cancelAnswer(c);
    if (/\/logout$/.test(path)) return { ok: true };
    throw Object.assign(new Error("HTTP 404"), { code: "not_found" });
  });
});
afterEach(() => { act(() => P.closeFlow()); for (const r of pending) r({ seq: 0, events: [], state: "running" }); document.body.innerHTML = ""; });

/** The pane in its section, the tab shown (it loads). */
async function pane() {
  const s = document.createElement("section");
  s.id = "st-providers";
  document.body.append(s);
  const r = render(<ProvidersPane />, { container: s });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "providers", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(document.querySelectorAll("#pv-models input").length).toBe(3));
  await waitFor(() => expect(document.querySelectorAll("#prov-list .prov-row").length).toBe(3));
  return r;
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T | null;

describe("Stage 8.7h: Settings > Providers (React)", () => {
  test("the CLIProxyAPI card: the address and the write-only key; a save posts the key once, clears it, says what loaded; the key never in the page", async () => {
    await pane();
    // (Stage 11.7d, D585: was web-endpoints' line of ProvidersPane.tsx) the endpoints' <details> right after the CLIProxyAPI card, the list after it
    const ep = $("ep-card");
    expect([ep.tagName, ep.className, ep.previousElementSibling!.id, ep.nextElementSibling!.id, !!ep.querySelector(".ep-title")]).toEqual(["DETAILS", "card prov-custom ep-card", "pv-card", "prov-list", true]);
    expect([$<HTMLInputElement>("pv-url").value, $<HTMLInputElement>("pv-key").placeholder, $("pv-key-hint").textContent, $("pv-current-id").textContent]).toEqual(["http://127.0.0.1:8317", t("pv.keyPlaceholderStored"), t("pv.keyHintStored"), "a"]);
    expect($("pv-card-status").textContent).toContain(t("prov.models_n", { count: 3 }));
    // a new address without a key: asked for the key, nothing sent
    fireEvent.change($("pv-url"), { target: { value: "http://127.0.0.1:9999" } });
    expect($<HTMLButtonElement>("pv-refresh").disabled).toBe(true); // (typed, not saved: Refresh would fetch the old one)
    await act(async () => { fireEvent.submit($("pv-form")); });
    expect([$("pv-error").hidden, $("pv-error").textContent, calls.some((c) => c.path === "/api/provider" && c.method === "POST"), document.activeElement]).toEqual([false, W.lib.providerErrorText("key_required", "", { baseChanged: true }), false, $("pv-key")]);
    // typed: posted once, then gone from the field; the result line
    const key = $<HTMLInputElement>("pv-key");
    key.value = KEY;
    fireEvent.input(key);
    expect($("pv-error").hidden).toBe(true); // (the fields changed)
    // (Stage 11.7g, D585: was unit-provider.test.ts's lines of store.ts / ProvidersPane.tsx) the console and both storages
    // never see the key: what they are given while it is saved
    const con = console as any, said: string[] = [], kept = ["log", "info", "warn", "error", "debug"].map((m) => [m, con[m]] as const);
    for (const [m] of kept) con[m] = (...a: unknown[]) => { said.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x) ?? String(x))).join(" ")); };
    try {
      await act(async () => { fireEvent.submit($("pv-form")); });
      await waitFor(() => expect($("pv-meta").className).toBe("pv-meta ok"));
    } finally { for (const [m, f] of kept) con[m] = f; }
    const stored = (s: Storage) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i)!)}`).join("\n");
    expect([said.join("\n").includes(KEY), stored(localStorage).includes(KEY), stored(sessionStorage).includes(KEY)]).toEqual([false, false, false]);
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body])).toEqual([["/api/provider", { baseUrl: "http://127.0.0.1:9999", apiKey: KEY }]]);
    // (Stage 8.9c: was ui-about's source check of pvRequest) the line says what this fetch added and removed
    expect([key.value, $("pv-meta").textContent!.startsWith(`${t("pv.loaded", { count: 3, model: "A" })} · ${t("pv.changes", { added: 2, removed: 1 })}`), did.includes("stale")]).toEqual(["", true, true]);
    expect(document.body.outerHTML).not.toContain(KEY);
    expect(JSON.stringify(P.pv.getState(), (_k, v) => (v instanceof Map ? [...v] : v))).not.toContain(KEY);
  });

  // (Stage 10.4r, D506) the switch back for pure Codex models: on by default; off posts {on: false}, the rows' api follows
  test("'Send GPT through Responses': on by default, a change posts it and says so; the row's title names the api; locked while managed elsewhere", async () => {
    provider = { ...provider, responses: true, codexCount: 1, models: [model("a"), model("b"), model("cx", { ownedBy: "openai", codex: true, api: "openai-responses" })] };
    P.pv.setState({ respBusy: false, respMsg: null });
    await pane();
    const box = () => q<HTMLInputElement>('#pv-responses-card input[data-ui-key="pv-responses"]')!;
    const title = () => q('#pv-models label[data-id="cx"]')!.getAttribute("title");
    expect([box().checked, box().disabled, $("pv-responses-card").textContent!.includes(t("pv.responsesHint")), title(), $("pv-responses-msg").hidden]).toEqual([true, false, true, "OpenAI Responses API", true]);
    await act(async () => { fireEvent.click(box()); });
    await waitFor(() => expect($("pv-responses-msg").hidden).toBe(false));
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body])).toEqual([["/api/provider/responses", { on: false }]]);
    expect([box().checked, $("pv-responses-msg").textContent, title(), did.includes("stale")]).toEqual([false, t("pv.responsesOff", { count: 1 }), "OpenAI Chat Completions API", true]);
    await act(async () => { fireEvent.click(box()); });
    await waitFor(() => expect($("pv-responses-msg").textContent).toBe(t("pv.responsesOn", { count: 1 })));
    expect([box().checked, title()]).toEqual([true, "OpenAI Responses API"]);
    act(() => { P.pv.setState({ provider: { ...P.pv.getState().provider, managedExternally: true, codexCount: 0 } }); });
    expect([box().disabled, $("pv-responses-card").textContent!.includes(t("pv.responsesNone"))]).toEqual([true, true]);
  });

  test("the model list: by owner, names as text, the non-chat models folded; a choice saves (a hidden one asked first); arrows only move; locked while pinned", async () => {
    await pane();
    const ids = [...document.querySelectorAll<HTMLElement>("#pv-models label[data-id]")].map((r) => r.dataset.id);
    expect(ids).toEqual(["a", "b", "img"]);
    const b = q('#pv-models label[data-id="b"] .pv-name')!;
    expect([b.textContent, b.children.length]).toEqual(['<img src=x onerror=alert(1)>', 0]);
    expect([q("#pv-models details.pv-hidden")!.hasAttribute("open"), q<HTMLInputElement>('#pv-models input[value="a"]')!.checked]).toEqual([false, true]);
    // arrows: the focus moves, nothing is saved
    const a = q<HTMLInputElement>('#pv-models input[value="a"]')!;
    a.focus();
    fireEvent.keyDown(a, { key: "ArrowDown" });
    expect([document.activeElement, calls.filter((c) => c.method === "POST").length]).toEqual([q('#pv-models input[value="b"]'), 0]);
    // a choice
    await act(async () => { fireEvent.click(q('#pv-models input[value="b"]')!); });
    await waitFor(() => expect($("pv-current-id").textContent).toBe("b"));
    expect([calls.at(-1)!.path, calls.at(-1)!.body, $("pv-model-msg").className]).toEqual(["/api/provider/model", { model: "b" }, "pv-meta ok"]);
    // a hidden model: asked first (no: nothing saved)
    confirmAnswer = false;
    const n = calls.length;
    await act(async () => { fireEvent.click(q('#pv-models input[value="img"]')!); });
    expect([did.at(-1), calls.length, $("pv-current-id").textContent, lastConfirm.plain]).toEqual([`confirm:${t("pv.hiddenTitle")}`, n, "b", true]);
    // (Stage 8.9c: was ui-archive's source order of chooseModel) yes, but the model left the list while the dialog was
    // open: checked again after it, nothing saved; then yes: saved
    confirmAnswer = () => { P.pv.setState({ provider: { ...P.pv.getState().provider, models: P.pv.getState().provider.models.filter((x: any) => x.id !== "img") } }); return true; };
    await act(async () => { fireEvent.click(q('#pv-models input[value="img"]')!); });
    expect([calls.length, $("pv-current-id").textContent]).toEqual([n, "b"]);
    act(() => P.pv.setState({ provider: { ...P.pv.getState().provider, models: [...P.pv.getState().provider.models, model("img", { hidden: true })] } }));
    confirmAnswer = true;
    await act(async () => { fireEvent.click(q('#pv-models input[value="img"]')!); });
    await waitFor(() => expect($("pv-current-id").textContent).toBe("img"));
    expect([calls.at(-1)!.path, calls.at(-1)!.body]).toEqual(["/api/provider/model", { model: "img" }]);
    // a search opens the fold that matches
    fireEvent.change($("pv-q"), { target: { value: "img" } });
    expect([q("#pv-models details.pv-hidden")!.hasAttribute("open"), q<HTMLElement>('#pv-models label[data-id="a"]')!.hidden]).toEqual([true, true]);
    // pinned (--model): rows aria-disabled, a click saves nothing
    act(() => P.pv.setState({ provider: { ...P.pv.getState().provider, model: { current: "b", pinned: true, source: "flag" } } }));
    expect([q('#pv-models input[value="a"]')!.getAttribute("aria-disabled"), $("pv-lock").hidden]).toEqual(["true", false]);
    const m = calls.length;
    fireEvent.change($("pv-q"), { target: { value: "" } });
    await act(async () => { fireEvent.click(q('#pv-models input[value="a"]')!); });
    expect(calls.length).toBe(m);
  });

  test("the built-in rows: sorted, the custom and endpoint rows left to their cards, the legacy ones folded; search; logout asks first", async () => {
    await pane();
    const names = [...document.querySelectorAll("#prov-list .prov-row")].map((r) => (r as HTMLElement).dataset.id);
    const sorted = W.lib.sortProviders(rows).filter((r: any) => r.kind === "builtin");
    expect(names).toEqual([...sorted.filter((r: any) => !r.legacy), ...sorted.filter((r: any) => r.legacy)].map((r: any) => r.id)); // (the legacy ones in their fold, last)
    expect([q("#prov-list details.prov-legacy")!.hasAttribute("open"), q('#prov-list details.prov-legacy .prov-row[data-id="old"]') !== null]).toEqual([false, true]);
    expect(q('.prov-row[data-id="zeta"] .prov-actions button')!.className).toBe("btn btn-sm btn-outline"); // (Stage 9.8c, D458: one filled button a screen — the pane's save; a row's sign-in is an outline button)
    fireEvent.change($("prov-q"), { target: { value: "nothing-like-it" } });
    expect([document.querySelectorAll("#prov-list .prov-row").length, $("prov-empty").hidden, $("pv-card").hidden]).toEqual([0, false, true]);
    fireEvent.keyDown($("prov-q"), { key: "Escape" });
    expect(document.querySelectorAll("#prov-list .prov-row").length).toBe(3);
    confirmAnswer = false;
    await act(async () => { fireEvent.click(q('.prov-row[data-id="alpha"] .btn-ghost')!); });
    expect([did.at(-1), calls.some((c) => c.path.endsWith("/logout"))]).toEqual([`confirm:${t("prov.logout_title", { name: "Alpha" })}`, false]);
    confirmAnswer = true;
    await act(async () => { fireEvent.click(q('.prov-row[data-id="alpha"] .btn-ghost')!); });
    expect([calls.at(-1)!.path, $("prov-msg").textContent, did.at(-1)]).toEqual(["/api/providers/alpha/logout", t("prov.logged_out", { name: "Alpha" }), "changed"]);
    // (restored 11.7i: J2a left the id unchecked) #prov-check, beside the search: checks them all (POST), says so
    expect($("prov-check").parentElement === $("prov-q").closest(".prov-tools")).toBe(true);
    await act(async () => { $("prov-check").click(); });
    expect([calls.at(-1)!.path, calls.at(-1)!.method, $<HTMLButtonElement>("prov-check").disabled, $("prov-msg").textContent]).toEqual(["/api/providers/check", "POST", false, t("prov.checked")]);
  });

  test("a sign-in: the card in its row; links checked (new tab, no opener), the device code copied; a secret answered then cleared; done refreshes; Esc and closing cancel it", async () => {
    await pane();
    polls.push({ seq: 3, state: "running", pending: "p1", events: [
      { seq: 1, kind: "event", type: "auth_url", url: "https://auth.example/o?x=1&y=2", instructions: "<b>paste</b>" },
      { seq: 2, kind: "event", type: "device_code", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device" },
      { seq: 3, kind: "prompt", type: "secret", promptId: "p1", message: "Paste the key" },
    ] });
    await act(async () => { fireEvent.click(q('.prov-row[data-id="zeta"] .prov-actions button')!); });
    expect(calls.find((c) => c.path === "/api/providers/zeta/login")!.body).toEqual({ type: "oauth" });
    await waitFor(() => expect(q(".flow-card [data-answer]")).not.toBeNull());
    const card = q('.prov-row[data-id="zeta"] .flow-card')!;
    expect([card.getAttribute("aria-label"), card.getAttribute("role")]).toEqual([t("flow.title", { name: "Zeta" }), "group"]);
    const links = [...card.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]);
    expect(links).toEqual([["https://auth.example/o?x=1&y=2", "_blank", "noopener noreferrer"], ["https://github.com/login/device", "_blank", "noopener noreferrer"]]);
    expect([card.textContent!.includes("<b>paste</b>"), q(".flow-code")!.textContent, card.textContent!.includes(t("flow.device_code", { uri: "github.com/login/device" }))]).toEqual([true, "ABCD-1234", true]);
    await act(async () => { fireEvent.click(q(".flow-copy")!); });
    expect([did.includes("copy:ABCD-1234"), q(".flow-copy span")!.textContent]).toEqual([true, t("code.copied")]);
    // the new step has the keyboard; a secret field is a password; an empty answer is refused
    const field = q<HTMLInputElement>(".flow-card [data-answer]")!;
    expect([document.activeElement, field.type, field.autocomplete]).toEqual([field, "password", "new-password"]);
    await act(async () => { fireEvent.submit(field.form!); });
    expect([q(".flow-err")!.textContent, calls.some((c) => c.path.endsWith("/answer"))]).toEqual([t("err.empty_answer"), false]);
    field.value = "secret-answer-123";
    await act(async () => { fireEvent.submit(field.form!); });
    expect([calls.find((c) => c.path.endsWith("/answer"))!.body, field.value]).toEqual([{ promptId: "p1", value: "secret-answer-123" }, ""]);
    expect(document.body.outerHTML).not.toContain("secret-answer-123");
    expect(q(".flow-prompt.past .tag")!.textContent).toBe(t("flow.answered"));
    // while it runs: the dialog may not catch up; Esc closes the card first (its cancel sent), the focus on its button
    expect(P.providersBusy()).toBe(true);
    let esc = false;
    act(() => { esc = P.providersEscape(); });
    expect([esc, P.pv.getState().flow, calls.at(-1)!.path, document.activeElement]).toEqual([true, null, "/api/providers/login/f1/cancel", q('.prov-row[data-id="zeta"] .prov-actions button')]);
    // again, to the end: done -> afterProviderChange, the foot says so
    polls.push({ seq: 1, state: "done", pending: "", events: [], defaultSet: true, default: { provider: "zeta", modelId: "z1" } });
    await act(async () => { fireEvent.click(q('.prov-row[data-id="zeta"] .prov-actions button')!); });
    await waitFor(() => expect(q(".flow-foot.ok")).not.toBeNull());
    expect([did.at(-1), q(".flow-note")!.textContent, P.flowActive()]).toEqual(["changed", t("warn.default_set", { model: "zeta/z1" }), false]);
    // a failed one: its text, Retry
    act(() => P.closeFlow());
    polls.push({ seq: 1, state: "failed", pending: "", events: [], error: { code: "login_failed", detail: "boom" } });
    await act(async () => { fireEvent.click(q('.prov-row[data-id="alpha"] .prov-actions button')!); });
    await waitFor(() => expect(q(".flow-foot.error")).not.toBeNull());
    expect([q(".flow-detail pre")!.textContent, q(".flow-retry") !== null]).toEqual(["boom", true]);
  });

  test("a sign-in's empty long-poll draws nothing again (the card, its focus, a Copied label kept)", async () => {
    await pane();
    polls.push({ seq: 1, state: "running", pending: "", events: [{ seq: 1, kind: "event", type: "device_code", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device" }] });
    await act(async () => { fireEvent.click(q('.prov-row[data-id="zeta"] .prov-actions button')!); });
    await waitFor(() => expect(q(".flow-code")).not.toBeNull());
    await act(async () => { fireEvent.click(q(".flow-copy")!); });
    await waitFor(() => expect(pending.length).toBe(1)); // (the next long-poll, held)
    const rev = P.pv.getState().rev;
    await act(async () => { pending.shift()!({ seq: 1, state: "running", pending: "", events: [] }); await new Promise((r) => setTimeout(r, 0)); });
    expect([P.pv.getState().rev, q(".flow-copy span")!.textContent]).toEqual([rev, t("code.copied")]);
  });

  test("the help card: pv.help.p1's {path} is a <code>", async () => {
    await pane();
    const p = q(".pv-help p")!, [a, b] = t("pv.help.p1").split("{path}");
    expect([p.querySelector("code")!.textContent, p.textContent]).toEqual(["$PIAYN_HOME/data/provider-key", `${a}$PIAYN_HOME/data/provider-key${b}`]);
  });

  test("(Stage 11.6g, RV4 #5) a sign-in's cancel the server did not hear says so (neutral); an ended one (flow_gone) says nothing; the page going: keepalive fetch", async () => {
    await pane();
    for (const refusal of [new Error("HTTP 502"), Object.assign(new Error("This sign-in has ended"), { code: "flow_gone" })]) {
      cancelAnswer = () => { throw refusal; };
      polls.push({ seq: 0, state: "running", pending: "", events: [] });
      await act(async () => { fireEvent.click(q('.prov-row[data-id="zeta"] .prov-actions button')!); });
      await waitFor(() => expect(P.flowActive()).toBe(true));
      await act(async () => { P.closeFlow(); await new Promise((r) => setTimeout(r, 0)); });
      expect(calls.at(-1)!.path).toBe("/api/providers/login/f1/cancel");
    }
    expect(did.filter((d) => d.startsWith("notice"))).toEqual([`notice info: ${t("prov.cancelFailed", { error: "HTTP 502" })}`]);
    // the dialog closed (providersHidden) cancels a running sign-in; the page going (pagehide): a keepalive fetch, only while one runs
    cancelAnswer = () => ({});
    const running = async () => {
      polls.push({ seq: 0, state: "running", pending: "", events: [] });
      await act(async () => { fireEvent.click(q('.prov-row[data-id="zeta"] .prov-actions button')!); });
      await waitFor(() => expect(P.flowActive()).toBe(true));
    };
    await running();
    const sent = calls.length;
    await act(async () => { P.providersHidden(); await new Promise((r) => setTimeout(r, 0)); });
    expect([P.flowActive(), calls.slice(sent).map((c) => c.path)]).toEqual([false, ["/api/providers/login/f1/cancel"]]);
    const fetched = did.filter((d) => d.startsWith("fetch:")).length;
    window.dispatchEvent(new Event("pagehide"));
    expect(did.filter((d) => d.startsWith("fetch:")).length).toBe(fetched); // (none running: nothing)
    await running();
    window.dispatchEvent(new Event("pagehide"));
    expect(did.at(-1)).toBe("fetch:/api/providers/login/f1/cancel keepalive");
  });

  test("the limits card: the hours (the server's), a save, the limits seen lately as text", async () => {
    await pane();
    await waitFor(() => expect(q('#lim-card [role="radio"][aria-checked="true"]')).not.toBeNull());
    expect([$("lim-h").textContent, q('#lim-card [aria-checked="true"]')!.getAttribute("data-value"), document.querySelectorAll("#lim-card .lim-seen-row:not(.lim-seen-none)").length]).toEqual([t("limits.title"), "6", 1]);
    await act(async () => { fireEvent.click(q('#lim-card [data-value="12"]')!); });
    await waitFor(() => expect(q("#lim-card .lim-msg")!.textContent).toBe(t("limits.saved")));
    expect([calls.find((c) => c.path === "/api/limits" && c.method === "POST")!.body, q('#lim-card [aria-checked="true"]')!.getAttribute("data-value")]).toEqual([{ hours: 12 }, "12"]);
  });

  test("the feature: the tab's lazy pane; the page's ports: the list's load and whether a sign-in runs", async () => {
    const S = await import("../web/core/settings.tsx");
    const { port } = await import("../web/core/ports.ts");
    S.resetPanes();
    try {
      await import("../web/features/providers/index.ts");
      expect([typeof port("loadProviders"), port("flowActive"), S.paneWaits("providers"), !!S.paneOf("providers")]).toEqual(["function", P.flowActive, false, true]);
    } finally { S.resetPanes(); }
  });

  test("(Stage 10.8e, R104 #14) one name for a provider in each dictionary: the Settings tab's (what the owner sees first), no other word", () => {
    // [locale, the tab's word, the other words that named it] (Stage 11.7d, D585: the loaded dictionaries' texts, not their files)
    const names: [string, string, string[]][] = [["ko", "프로바이더", ["제공자", "제공사"]], ["ja", "プロバイダー", ["提供元"]], ["zh-CN", "提供商", ["服务商", "提供方"]]];
    const out = names.map(([l, word, others]) => {
      const dict = (globalThis as any).PiaynLocales[l] as Record<string, string>, texts = Object.values(dict);
      return [l, dict["settings.providers"] === word, others.filter((o) => texts.some((s) => s.includes(o)))];
    });
    expect(out).toEqual(names.map(([l]) => [l, true, []]));
  });
});
