// related: whole-tree web/core/
// Settings > Subagents & team as a React island (Stage 3.8k, D153; React since Stage 8.2g): web/features/subagent-models
// in happy-dom with a fake api and a fake page model list (the me store, setPage), and what still holds it in the page.
// Replaces tests/ui-subagent-models.test.ts's app.d/subagent-models.js tests (registrations, the rows, the chips, the
// tab drawn, the focus after a removal, a burst of changes, a load, a load joining the Models tab's): the same
// assertions on the component and its store. Run: bun test tests/web-subagent-models.test.tsx
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { settingsTabIcon, settingsTabs } from "./helpers/source.ts";
import { code } from "./helpers/code-ast.ts";
import { decls, pageDoc } from "./helpers/sheet.ts";
import { mentions, pageFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const g = globalThis as any;
const { default: SubagentModelsPane } = await import("../web/features/subagent-models/SubagentModelsPane.tsx");
const { startOutside } = await import("../web/features/subagent-models/outside.ts");
const { SmlLink } = await import("../web/features/models-tab/ModelsPane.tsx");
const { smlStore, smlLoad, smlToggle, resetSml } = await import("../web/features/subagent-models/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");

const M = (provider: string, id: string, name?: string, providerName?: string) => ({ provider, id, name: name ?? id, providerName: providerName ?? provider });
const MODELS = [M("stub-key", "stub-key-model", "Stub Key model", "Stub Key"), M("stub-key", "stub-key-text", "Stub Key text model", "Stub Key"), M("piayn-stub", "stub", "stub", "Piayn Stub")];
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

/** api calls as {path, body} with answers the test gives (a queue per call, resolved when the test says). */
function deferredApi() {
  const pending: { path: string; body: any; resolve: (v: any) => void; reject: (e: any) => void }[] = [];
  setApi((path, init) => new Promise((resolve, reject) => pending.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null, resolve, reject })));
  return pending;
}
/** The page's model list (the me store's models / modelsLoading, Stage 8.8r) and its loadModels (setPage). */
function host(o: { rows?: unknown[]; modelsLoading?: Promise<unknown> | null } = {}) {
  const loads: unknown[] = [];
  const legacy: any = { modelRows: o.rows ?? MODELS, modelsLoading: o.modelsLoading ?? null, loadModels: (force?: boolean) => { loads.push(force ?? null); return Promise.resolve(legacy.modelRows); }, openSettings: (tab: string) => loads.push(`open:${tab}`) };
  stores().me.setState({ models: legacy.modelRows, modelsLoading: legacy.modelsLoading });
  setPage(legacy);
  return { legacy, loads };
}
/** The tab button's badge and its words (markup outside the pane), wired (outside.ts); the Models tab's link (its own since Stage 8.7h). */
function outside() {
  const b = document.createElement("b"); b.id = "sml-badge"; b.hidden = true;
  const sr = document.createElement("p"); sr.id = "sml-badge-sr"; sr.hidden = true;
  const box = document.createElement("div");
  document.body.append(b, sr, box);
  act(() => startOutside());
  render(<SmlLink />, { container: box });
  return { badge: b, sr, link: document.getElementById("sml-link-t")!, button: document.getElementById("sml-link") as HTMLButtonElement };
}
function pane() {
  const section = document.createElement("section");
  section.id = "st-agent-models";
  document.body.append(section);
  return render(<SubagentModelsPane />, { container: section });
}
const showTab = (tab: string) => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const $ = (id: string) => document.getElementById(id) as any;
const chips = () => [...document.querySelectorAll("#sml-chips .sml-chip")].map((c) => (c.querySelector(".sml-x") as HTMLElement).dataset.key + (c.classList.contains("gone") ? ":gone" : ""));
const setState = (list: string[], o: { max?: number; pinned?: boolean } = {}) => act(() => { smlStore.setState({ state: { list, max: o.max ?? 50, pinned: o.pinned ?? false, loaded: true }, rows: MODELS }); });

afterEach(() => { act(() => resetSml()); setPage(null); document.body.replaceChildren(); });

describe("Stage 8.2g: the Subagents & team tab (React)", () => {
  test("the same ids, classes and ARIA; nothing counted and nothing fetched before a settings tab shows", () => {
    host();
    const pending = deferredApi();
    const o = outside();
    pane();
    expect(document.getElementById("st-agent-models")!.childElementCount).toBe(1); // (drawn when mounted directly; the page's island waits for the tab: D417)
    const ids = [...document.querySelectorAll("#st-agent-models [id]")].map((n) => n.id);
    expect(ids).toEqual(["sml-pin", "sml-card", "sml-h", "sml-count", "sml-empty", "sml-chips", "sml-hint", "sml-msg", "sml-add", "sml-add-h", "sml-search", "sml-q", "sml-all", "sml-all-t", "sml-list"]);
    expect([$("sml-card").className, $("sml-card").getAttribute("aria-labelledby"), $("sml-chips").getAttribute("role"), $("sml-chips").getAttribute("aria-labelledby"), $("sml-msg").className, $("sml-msg").getAttribute("role")]).toEqual(["card st-card", "sml-h", "list", "sml-h", "pv-meta", "status"]);
    expect([$("sml-q").type, $("sml-q").getAttribute("aria-controls"), $("sml-q").getAttribute("aria-label"), $("sml-q").placeholder, $("sml-all").getAttribute("aria-expanded"), $("sml-all").getAttribute("aria-controls"), $("sml-list").getAttribute("role"), $("sml-list").getAttribute("aria-labelledby")])
      .toEqual(["search", "sml-list", tt("sml.search"), tt("sml.search"), "false", "sml-list", "group", "sml-add-h"]);
    expect(document.querySelector("#st-agent-models .pv-lede")!.textContent).toBe(tt("sml.lede"));
    // before the load: nothing counted, no chips, no rows, the link without a count
    expect([o.badge.hidden, $("sml-count").textContent, $("sml-chips").hidden, $("sml-empty").hidden, o.link.textContent, $("sml-list").hidden, $("sml-pin").hidden, $("sml-msg").hidden]).toEqual([true, "", true, true, tt("sml.moved"), true, true, true]);
    expect(pending).toEqual([]);
  });

  test("another settings tab's showing loads the list alone (outside.ts); the tab's own showing with the model rows; the badge, its words, the counter, the chips, the link", async () => {
    const h = host();
    const pending = deferredApi();
    const o = outside();
    pane();
    showTab("models"); // another tab: the list alone, for the badge and the link
    await waitFor(() => expect(pending.length).toBe(1));
    expect([pending[0]!.path, h.loads]).toEqual(["/api/settings/subagent-models", []]);
    await act(async () => { pending[0]!.resolve({ subagentModels: ["piayn-stub/stub", "openai/gone", 7], max: 50, pinned: false }); });
    expect([o.badge.hidden, o.badge.textContent, o.sr.textContent, $("sml-count").textContent, o.link.textContent]).toEqual([false, "2", tt("sml.badge", { count: 2 }), "2 / 50", tt("sml.movedCount", { count: 2 })]);
    expect([chips(), $("sml-chips").hidden, $("sml-hint").hidden, $("sml-hint").textContent, $("sml-empty").hidden, $("sml-pin").hidden]).toEqual([["piayn-stub/stub", "openai/gone:gone"], false, false, tt("sml.removeHint"), true, true]);
    showTab("agent-models"); // the tab itself: once (the pane's load), with the model rows (the 30 s cache)
    await waitFor(() => expect(pending.length).toBe(2));
    await act(async () => {});
    expect([pending.length, h.loads]).toEqual([2, [null]]);
    // none allowed and pinned: the empty text, no badge, the banner
    await act(async () => { pending[1]!.resolve({ subagentModels: [], max: 9, pinned: true }); });
    expect([o.badge.hidden, o.badge.textContent, o.sr.textContent, $("sml-empty").hidden, $("sml-empty").textContent, $("sml-chips").hidden, $("sml-hint").hidden, $("sml-count").textContent]).toEqual([true, "", "", false, tt("sml.none"), true, true, "0 / 9"]);
    expect([$("sml-pin").hidden, $("sml-pin").textContent]).toEqual([false, tt("sml.pinned")]);
    // settings closed: no showing, no load
    act(() => { stores().ui.setState((u) => ({ page: "chat", tabShown: u.tabShown + 1 })); });
    await act(async () => {});
    expect(pending.length).toBe(2);
    // the link opens the tab
    act(() => { o.button.click(); });
    expect(h.loads.at(-1)).toBe("open:agent-models");
  });

  test("the chips: name and provider, a gone one struck with sml.gone; x named for what it removes (text, never markup)", () => {
    host();
    pane();
    setState(["piayn-stub/stub", "openai/<b>gone</b>"]);
    const lis = [...document.querySelectorAll("#sml-chips li")];
    expect(lis.map((li) => [li.className, li.querySelector(".sml-chip-name")!.textContent, li.querySelector(".sml-chip-sub")!.textContent])).toEqual([["sml-chip", "stub", "Piayn Stub"], ["sml-chip gone", "openai/<b>gone</b>", tt("sml.gone")]]);
    const xs = [...document.querySelectorAll<HTMLButtonElement>("#sml-chips .sml-x")];
    expect(xs.map((x) => [x.type, x.getAttribute("aria-label"), x.title, x.querySelector("svg use")!.getAttribute("href")])).toEqual([
      ["button", tt("sml.remove", { name: "stub (Piayn Stub)" }), tt("sml.remove", { name: "stub (Piayn Stub)" }), "#i-x"],
      ["button", tt("sml.remove", { name: "openai/<b>gone</b>" }), tt("sml.remove", { name: "openai/<b>gone</b>" }), "#i-x"],
    ]);
    expect(document.querySelector("#sml-chips b")).toBeNull();
  });

  test("the add card: rows only while searching or shown; groups of checkbox rows, Allowed on a checked one, a full list locks the rest; no match", () => {
    host();
    pane();
    setState(["stub-key/stub-key-model"], { max: 1 });
    expect([$("sml-list").hidden, $("sml-list").children.length, $("sml-all").hidden, $("sml-all-t").textContent]).toEqual([true, 0, false, tt("sml.showAll", { count: 3 })]);
    act(() => { fireEvent.change($("sml-q"), { target: { value: " text " } }); });
    expect([$("sml-list").hidden, [...$("sml-list").querySelectorAll("input")].map((i: any) => i.value)]).toEqual([false, ["stub-key/stub-key-text"]]);
    act(() => { fireEvent.change($("sml-q"), { target: { value: "zzz" } }); });
    expect($("sml-list").textContent).toBe(tt("model.no_match", { query: "zzz" }));
    // Esc with a search clears it (and goes no further: settings stays open)
    let outer = 0;
    document.addEventListener("keydown", () => outer++, { once: true });
    act(() => { fireEvent.keyDown($("sml-q"), { key: "Escape" }); });
    expect([$("sml-q").value, $("sml-list").hidden, outer]).toEqual(["", true, 0]);
    act(() => { $("sml-all").click(); });
    expect([$("sml-all").getAttribute("aria-expanded"), $("sml-all-t").textContent, $("sml-list").hidden]).toEqual(["true", tt("sml.hideAll"), false]);
    const groups = [...$("sml-list").querySelectorAll(".pv-group")];
    expect(groups.map((gr: any) => [gr.getAttribute("role"), gr.getAttribute("aria-label"), gr.querySelector(".pv-group-h").textContent])).toEqual([["group", "Piayn Stub", "Piayn Stub"], ["group", "Stub Key", "Stub Key"]]);
    const rows = [...$("sml-list").querySelectorAll("label")].map((l: any) => { const i = l.querySelector("input"); return [i.type, i.name, i.value, i.checked, i.disabled, l.className, l.querySelector(".pv-name").textContent, l.querySelector(".pv-id")?.textContent ?? null, l.querySelector(".pv-tags .tag")?.textContent ?? null]; });
    expect(rows).toEqual([
      ["checkbox", "sml-model", "piayn-stub/stub", false, true, "pv-model locked", "stub", "piayn-stub/stub", null],
      ["checkbox", "sml-model", "stub-key/stub-key-model", true, false, "pv-model selected", "Stub Key model", "stub-key/stub-key-model", tt("sml.allowedTag")],
      ["checkbox", "sml-model", "stub-key/stub-key-text", false, true, "pv-model locked", "Stub Key text model", "stub-key/stub-key-text", null],
    ]);
    act(() => { $("sml-all").click(); });
    expect($("sml-list").hidden).toBe(true);
  });

  test("checking a row saves {model, on} and shows it at once; removing chips moves the focus to the next one, else the search", async () => {
    host();
    const pending = deferredApi();
    pane();
    setState(["piayn-stub/stub", "stub-key/stub-key-model", "stub-key/stub-key-text"]);
    act(() => { fireEvent.change($("sml-q"), { target: { value: "stub" } }); });
    // the second chip removed: the chip now at its place
    act(() => { (document.querySelectorAll<HTMLButtonElement>("#sml-chips .sml-x")[1]!).click(); });
    expect([chips(), (document.activeElement as HTMLElement).dataset.key, pending.map((p) => p.body)]).toEqual([["piayn-stub/stub", "stub-key/stub-key-text"], "stub-key/stub-key-text", [{ model: "stub-key/stub-key-model", on: false }]]);
    await act(async () => { pending[0]!.resolve({ ok: true, subagentModels: ["piayn-stub/stub", "stub-key/stub-key-text"] }); });
    expect((document.activeElement as HTMLElement).dataset.key).toBe("stub-key/stub-key-text"); // (a rebuild keeps it)
    // the last of them removed: the one before
    act(() => { (document.activeElement as HTMLElement).click(); });
    expect((document.activeElement as HTMLElement).dataset.key).toBe("piayn-stub/stub");
    act(() => { (document.activeElement as HTMLElement).click(); });
    expect([chips(), document.activeElement]).toEqual([[], $("sml-q")]);
    // a row checked: a chip at once and a POST
    const row = () => document.querySelector<HTMLInputElement>('#sml-list input[value="piayn-stub/stub"]')!;
    act(() => { row().click(); });
    expect([chips(), row().checked, pending.at(-1)!.body]).toEqual([["piayn-stub/stub"], true, { model: "piayn-stub/stub", on: true }]);
  });

  test("a burst of changes: one POST each, answers out of order merged (the newest send wins); a failure puts that one back and says why", async () => {
    host();
    const pending = deferredApi();
    pane();
    setState([]);
    const a = smlToggle("x/a", true), b = smlToggle("x/b", true), c = smlToggle("x/a", false);
    expect(smlStore.getState().state.list).toEqual(["x/b"]);
    expect(pending.map((p) => [p.path, p.body])).toEqual([["/api/settings/subagent-models", { model: "x/a", on: true }], ["/api/settings/subagent-models", { model: "x/b", on: true }], ["/api/settings/subagent-models", { model: "x/a", on: false }]]);
    await act(async () => {
      pending[2]!.resolve({ ok: true, subagentModels: ["x/b"] });
      pending[1]!.resolve({ ok: true, subagentModels: ["x/a", "x/b"] });
      pending[0]!.resolve({ ok: true, subagentModels: ["x/a"] });
      await Promise.all([a, b, c]);
    });
    expect(smlStore.getState().state.list).toEqual(["x/b"]);
    const err: any = new Error("bad"); err.code = "unknown_model";
    const d = smlToggle("x/c", true);
    expect(smlStore.getState().state.list).toEqual(["x/b", "x/c"]);
    await act(async () => { pending[3]!.reject(err); await d; });
    expect([smlStore.getState().state.list, $("sml-msg").hidden, $("sml-msg").className, $("sml-msg").textContent]).toEqual([["x/b"], false, "pv-meta error", tt("sml.saveFailed", { error: tt("err.unknown_model") })]);
    // a refused removal: the chip back; a success clears the message
    const e = smlToggle("x/b", false);
    expect(smlStore.getState().state.list).toEqual([]);
    await act(async () => { pending[4]!.reject(err); await e; });
    expect(smlStore.getState().state.list).toEqual(["x/b"]);
    const f = smlToggle("x/d", true);
    await act(async () => { pending[5]!.resolve({ ok: true, subagentModels: ["x/b", "x/d"] }); await f; });
    expect([smlStore.getState().state.list, $("sml-msg").hidden]).toEqual([["x/b", "x/d"], true]);
    // signed out: nothing said
    const s = smlToggle("x/e", true);
    await act(async () => { pending[6]!.reject(new Error("unauthorized")); await s; });
    expect([smlStore.getState().state.list, $("sml-msg").hidden]).toEqual([["x/b", "x/d"], true]);
  });

  test("a load: the server's list; not while a change is being saved (nor its late answer over one); a failure says so", async () => {
    const h = host();
    const pending = deferredApi();
    const l = smlLoad(true);
    await waitFor(() => expect(pending.length).toBe(1));
    pending[0]!.resolve({ subagentModels: ["x/a", 3], max: 9, pinned: true });
    await l;
    expect([smlStore.getState().state, h.loads]).toEqual([{ list: ["x/a"], max: 9, pinned: true, loaded: true }, [null]]);
    // a load started before a change: its answer is dropped while the change is in flight
    const l2 = smlLoad(true);
    await waitFor(() => expect(pending.length).toBe(2));
    const t2 = smlToggle("x/b", true);
    pending[1]!.resolve({ subagentModels: [], max: 50, pinned: false });
    await l2;
    expect(smlStore.getState().state.list).toEqual(["x/a", "x/b"]);
    // a load while it is still in flight does not even ask
    await smlLoad(true);
    expect(pending.length).toBe(3);
    pending[2]!.resolve({ ok: true, subagentModels: ["x/a", "x/b"] });
    await t2;
    const l3 = smlLoad(false);
    await waitFor(() => expect(pending.length).toBe(4));
    const err: any = new Error("boom"); err.code = "fs";
    pending[3]!.reject(err);
    await l3;
    expect([smlStore.getState().state.list, smlStore.getState().msg]).toEqual([["x/a", "x/b"], { key: "sml.failed", error: W.lib.errText("fs", "boom"), kind: "error" }]);
    // the next good load takes the error away; the list alone asks for no models
    const l4 = smlLoad(false);
    await waitFor(() => expect(pending.length).toBe(5));
    pending[4]!.resolve({ subagentModels: ["x/c"], max: 50, pinned: false });
    await l4;
    expect([smlStore.getState().state.list, smlStore.getState().msg, h.loads.length]).toEqual([["x/c"], null, 2]); // (the two loads with models only)
  });

  test("a load joins the Models tab's own model load still under way (loadModels(true)) rather than taking the 30 s cache", async () => {
    let land!: (v: unknown) => void;
    const h = host({ modelsLoading: new Promise((r) => { land = r; }) });
    const pending = deferredApi();
    const l = smlLoad(true);
    await waitFor(() => expect(pending.length).toBe(1));
    pending[0]!.resolve({ subagentModels: ["x/a"], max: 50, pinned: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(smlStore.getState().state.list).toEqual([]); // still waiting for the forced model load
    land([]);
    await l;
    expect([smlStore.getState().state.list, h.loads]).toEqual([["x/a"], []]);
  });

  test("a language switch redraws the tab (no relocalize handler) and the link; the message in the new language", async () => {
    const prev = W.I18N.locale();
    try {
      host();
      const o = outside();
      pane();
      setState(["piayn-stub/stub"]);
      act(() => { smlStore.setState({ msg: { key: "sml.failed", error: "x", kind: "error" } }); });
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      expect([$("sml-h").textContent, o.link.textContent, $("sml-msg").textContent]).toEqual(["Allowed models", W.I18N.t("sml.movedCount", { count: 1 }), W.I18N.t("sml.failed", { error: "x" })]);
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect([$("sml-h").textContent, $("sml-msg").textContent]).toEqual([W.I18N.t("sml.allowed"), W.I18N.t("sml.failed", { error: "x" })]);
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("the feature registers settings:agent-models (D417): nothing in #st-agent-models until its tab shows, then the pane", async () => {
    host();
    deferredApi();
    const section = document.createElement("section");
    section.id = "st-agent-models";
    document.body.append(section);
    try {
      await act(async () => { await import("../web/features/subagent-models/index.ts"); });
      await W.mountPane("agent-models");
      expect([section.childElementCount, ((await W.exposed()).subagentModels as { store: unknown }).store === smlStore]).toEqual([0, true]);
      showTab("models");
      await act(async () => {});
      expect(section.childElementCount).toBe(0);
      showTab("agent-models");
      await waitFor(() => expect(section.querySelector("#sml-card")).not.toBeNull());
    } finally { /* (afterAll: the exposed names) */ }
  });

  test("the page: the empty pane in index.html, no vanilla fragment, what bridge.js lends, the CSS", () => {
    // (Stage 11.7e, D585) the markup and the CSS parsed (tests/helpers/sheet.ts), the lent object's names (code-ast)
    expect(pageDoc().getElementById("st-agent-models")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    expect(existsSync(join(ROOT, "public", "app.d", "subagent-models.js"))).toBe(false);
    for (const gone of ["smlLoad", "smlToggle", "sml-q"]) expect([gone, mentions(pageFiles(), gone)]).toEqual([gone, false]); // (Stage 8.9c: the page's names, parsed)
    const lent = code(["web/core/page/lent.ts"]).names; // (weak: the names, not that they read the page when called)
    expect(["loadModels", "modelRows", "modelsLoading"].filter((n) => !lent.has(n))).toEqual([]);
    for (const r of [".st-badge", ".sml-chip", ".sml-x", ".sml-link"]) expect([r, !!decls(r)]).toEqual([r, true]);
    expect(decls(".sml-chip.gone .sml-chip-name")?.["text-decoration"]).toBe("line-through"); // (a gone chip struck; e2e agent-models-tab 3.8k until Stage 11.7x)
    const x = decls(".sml-x", { wrap: "@media (pointer: coarse)" });
    expect([x?.width, x?.height]).toEqual(["44px", "44px"]);
  });
});
