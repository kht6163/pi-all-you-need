// Settings > Models as React (Stage 8.7h): web/features/models-tab — the default model (folded to the current one and
// [Change], the list by provider with the starred first, a choice keeping the thinking level when it can), its thinking
// level (arrows only move), code mode and session titles (saved on the server), the link to Subagents & team — in
// happy-dom with a fake api and vanilla side (app.js's loadModels rows, /api/me in the me store). Replaces
// tests/ui-subagent-models.test.ts's fold checks (syncSmFold), titles.test.ts's radioGroup wiring and the models
// tab's source checks of tests/ui-providers.test.ts. The e2e: agent-models-tab. Run: bun test tests/web-models-tab.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage, pageOwn } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const { default: ModelsPane } = await import("../web/features/models-tab/ModelsPane.tsx");
const M = await import("../web/features/models-tab/store.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const g = globalThis as any;
const t = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let did: string[] = [];
const rows = [
  { provider: "p", id: "a", name: "A", reasoning: true, thinkingLevels: ["off", "low", "high"] },
  { provider: "p", id: "b", name: "B", reasoning: true, thinkingLevels: ["off", "high"], toolMode: "code_mode_only" },
  { provider: "q", id: "c", name: "C" },
];
const me = (def: any, pinned = false) => act(() => stores().me.setState({ me: { provider: { default: def, pinned } } as any }));

beforeEach(() => {
  calls = []; did = [];
  M.mt.setState({ codeMode: null, codeBusy: null, autoTitles: null, titlesBusy: false, smBusy: false, smMsg: null, codeMsg: null, titlesMsg: null, smOpen: false, rev: 0 });
  setPage({
    modelRows: rows, favoritesState: ["q/c"], modelsLoading: null,
    loadModels: async () => { did.push("load"); M.modelsTaken({ codeMode: "on", codeModePinned: false, autoTitles: false }); return rows; },
    renderChip: () => did.push("chip"), refreshMe: async () => { did.push("me"); }, openSettings: (tab: string) => did.push(`open:${tab}`),
  });
  setApi(async (path, init) => {
    const c: Call = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (path === "/api/models/default") return { default: c.body };
    if (path === "/api/settings/codemode") return { codeMode: c.body.mode };
    if (path === "/api/settings/titles") return { autoTitles: c.body.on };
    throw new Error("HTTP 404");
  });
});

async function pane() {
  const s = document.createElement("section");
  s.id = "st-models";
  document.body.append(s);
  me({ provider: "p", modelId: "a", thinkingLevel: "low" });
  render(<ModelsPane />, { container: s });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "models", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(M.mt.getState().codeMode).not.toBeNull());
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T | null;

describe("Stage 8.7h: Settings > Models (React)", () => {
  test("the default model: folded to the current one; [Change] unfolds the list (starred first) and keeps the keyboard in it; a choice saves, keeping the level it can", async () => {
    await pane();
    expect(did.slice(0, 3)).toEqual(["me", "load", "chip"]); // (the tab's showing: /api/me, the rows, the chip follows)
    expect([$("sm-current-name").textContent, $("sm-current-id").textContent, $("sm-pick").hidden, $("sm-change").getAttribute("aria-expanded"), $("sm-change-t").textContent]).toEqual(["A", "p/a", true, "false", t("settings.models.change")]);
    act(() => $("sm-change").click());
    expect([$("sm-pick").hidden, $("sm-change").getAttribute("aria-expanded"), $("sm-change-t").textContent, document.activeElement]).toEqual([false, "true", t("settings.models.fold"), q('input[name="sm-model"][value="p/a"]')]);
    expect([...document.querySelectorAll("#sm-list .pv-group")].map((gr) => gr.getAttribute("aria-label"))[0]).toBe(t("model.favorites"));
    // arrows move without saving
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect([document.activeElement, calls.length]).toEqual([q('input[name="sm-model"][value="p/b"]'), 0]);
    await act(async () => { fireEvent.click(q('input[name="sm-model"][value="p/b"]')!); });
    expect([calls[0]!.path, calls[0]!.body, $("sm-msg").textContent, did.at(-1)]).toEqual(["/api/models/default", { provider: "p", modelId: "b" }, t("model.default_saved", { model: "p/b" }), "me"]); // (b has no "low")
    me({ provider: "p", modelId: "b", thinkingLevel: "high" });
    await act(async () => { fireEvent.click(q('input[name="sm-model"][value="p/a"]')!); });
    expect(calls[1]!.body).toEqual({ provider: "p", modelId: "a", thinkingLevel: "high" });
    // the list stays open until [Change] again; under --model folded, the button off
    expect($("sm-pick").hidden).toBe(false);
    me({ provider: "p", modelId: "a" }, true);
    expect([$("sm-pick").hidden, $<HTMLButtonElement>("sm-change").disabled, $("sm-lock").hidden, $("sm-lock").textContent]).toEqual([true, true, false, t("model.pinned", { model: "p/a" })]);
    // (restored 11.7i: J2a left the id unchecked) more than 8 models: the list has its search, #sm-q, and [Change] puts the
    // keyboard there; it filters the rows
    const more = Array.from({ length: 6 }, (_, i) => ({ provider: "r", id: `m${i}`, name: `M${i}` }));
    rows.push(...more);
    try {
      me({ provider: "p", modelId: "a" });
      act(() => { M.mt.setState((x) => ({ smOpen: false, rev: x.rev + 1 })); });
      act(() => $("sm-change").click());
      expect([$("sm-search").hidden, document.activeElement === $("sm-q"), $("sm-q").getAttribute("type")]).toEqual([false, true, "search"]);
      fireEvent.change($("sm-q"), { target: { value: "M3" } });
      expect([...document.querySelectorAll<HTMLInputElement>('input[name="sm-model"]')].map((i) => i.value)).toEqual(["r/m3"]);
    } finally { rows.splice(3); }
  });

  test("thinking: the default model's levels; arrows only move, a click saves; none for a model without levels", async () => {
    await pane();
    const bs = () => [...document.querySelectorAll<HTMLButtonElement>("#sm-think [role=radio]")];
    expect(bs().map((b) => [b.dataset.level, b.getAttribute("aria-checked"), b.tabIndex])).toEqual([["off", "false", -1], ["low", "true", 0], ["high", "false", -1]]);
    bs()[1]!.focus();
    fireEvent.keyDown(bs()[1]!, { key: "ArrowRight" });
    expect([document.activeElement, calls.length]).toEqual([bs()[2], 0]);
    await act(async () => { fireEvent.click(bs()[2]!); });
    expect([calls[0]!.body, $("sm-msg").textContent]).toEqual([{ provider: "p", modelId: "a", thinkingLevel: "high" }, t("settings.models.thinkingSaved", { level: W.lib.thinkingLabel("high") })]);
    me({ provider: "q", modelId: "c" });
    expect([$("sm-think").hidden, $("sm-think-hint").textContent]).toEqual([true, t("settings.models.noThinking")]);
  });

  test("code mode: the server's mode, a save (the select off meanwhile, then focused), the default model's hint; pinned: off with its banner", async () => {
    await pane();
    const sel = $<HTMLSelectElement>("st-codemode");
    expect([sel.value, sel.disabled, [...sel.options].map((o) => o.value), $("sm-code-hint").textContent]).toEqual(["on", false, ["off", "on", "only", "auto"], t("settings.codeMode.hint.on")]);
    await act(async () => { fireEvent.change(sel, { target: { value: "only" } }); });
    await waitFor(() => expect($("sm-code-msg").textContent).toBe(t("settings.codeMode.saved", { mode: t("settings.codeMode.only") })));
    expect([calls[0]!.path, calls[0]!.method, calls[0]!.body, sel.value, sel.disabled, document.activeElement]).toEqual(["/api/settings/codemode", "POST", { mode: "only" }, "only", false, sel]);
    me({ provider: "p", modelId: "b" });
    expect([$("sm-code-model").hidden, $("sm-code-model").textContent]).toEqual([false, t("settings.codeMode.modelHint")]);
    act(() => M.modelsTaken({ codeMode: "off", codeModePinned: true }));
    expect([sel.disabled, $("sm-code-lock").hidden]).toEqual([true, false]);
  });

  test("session titles: unknown until loaded (off), arrows choose and save; a failure puts it back; the link opens Subagents & team", async () => {
    (pageOwn() as any).loadModels = async () => { M.modelsTaken({ codeMode: "off" }); return rows; };
    await pane();
    const opt = (v: string) => q<HTMLButtonElement>(`#sm-titles [data-titles-opt="${v}"]`)!;
    expect([opt("off").disabled, opt("on").disabled]).toEqual([true, true]);
    act(() => M.modelsTaken({ autoTitles: false }));
    expect([opt("off").getAttribute("aria-checked"), opt("off").tabIndex, opt("on").disabled]).toEqual(["true", 0, false]);
    opt("off").focus();
    await act(async () => { fireEvent.keyDown(opt("off"), { key: "ArrowRight" }); });
    await waitFor(() => expect($("sm-titles-msg").textContent).toBe(t("settings.autoTitles.savedOn")));
    expect([calls.at(-1), opt("on").getAttribute("aria-checked"), document.activeElement]).toEqual([{ path: "/api/settings/titles", method: "POST", body: { on: true } }, "true", opt("on")]); // (the method: Stage 11.7u)
    setApi(async () => { throw new Error("HTTP 500"); });
    await act(async () => { fireEvent.click(opt("off")); });
    await waitFor(() => expect($("sm-titles-msg").textContent).toBe(t("settings.autoTitles.error")));
    expect(opt("on").getAttribute("aria-checked")).toBe("true");
    expect($("sml-link").parentElement!.lastElementChild).toBe($("sml-link")); // (the link at the column's end; e2e agent-models-tab 3.8k until Stage 11.7x)
    act(() => $("sml-link").click());
    expect(did.at(-1)).toBe("open:agent-models");
  });
});
