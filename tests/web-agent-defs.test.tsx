// related: whole-tree web/core/
// Settings > Agent definitions as a React settings tab (Stage 3.9l, D174; React since Stage 8.2i, D417):
// web/features/agent-defs in happy-dom with a fake api and the vanilla parts it borrows (a stand-in page, web/core/page-ref.ts setPage: projects,
// the current project, the model rows, confirmDanger, app.d/mcp.js's mcpSelect as a stand-in; the composer's @ lists: ./mentions.ts). The
// vanilla tab had no UI tests (only tests/e2e.d/agent-defs.ts, unchanged in what it checks); these are new.
// Run: bun test tests/web-agent-defs.test.tsx
import { afterEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { publicSource, settingsTabIcon, settingsTabs } from "./helpers/source.ts";
import { mentions, pageFiles } from "./helpers/ast-names.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { decls, pageDoc } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const g = globalThis as any;
const { default: AgentDefsPane } = await import("../web/features/agent-defs/AgentDefsPane.tsx");
const S = await import("../web/features/agent-defs/store.ts");
const M = await import("../web/features/agent-defs/mentions.ts");
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");
const TW = await import("../web/core/test-window.ts");
const { VERIFIER_DEF } = await import("../src/shared/verifier.ts");
const { VERIFIER_TEMPLATE } = await import("../src/agent-defs.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const DEF = (name: string, o: any = {}) => ({ name, description: `${name} does it`, use: ["subagent", "team"], lock: [], toolset: "all", instructions: "Do.", ...o });
const ANSWER = (scope: string, o: any = {}) => ({ scope, where: scope === "global" ? "/h/agents" : "/p/.piayn/agents", defs: [DEF("rev")], inherited: scope === "global" ? [] : [DEF("rev"), DEF("helper", { shadowed: false })], broken: [], truncated: false, levels: LEVELS, limits: { instructions: 32000 }, ...o });

/** The api: answers by path prefix (a function: called with method, body, path), calls recorded. */
function fakeApi(answers: Record<string, unknown>) {
  const calls: [string, string, unknown][] = [];
  setApi(async (path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null, method = init?.method || "GET";
    calls.push([method, path, body]);
    const k = Object.keys(answers).find((x) => path === x || path.startsWith(`${x}?`));
    const a = k === undefined ? new Error("HTTP 404") : answers[k];
    const v = typeof a === "function" ? (a as Function)(method, body, path) : a;
    if (v instanceof Error) throw v;
    return v;
  });
  return calls;
}
/** The vanilla parts the tab borrows (its pickers: the shared React listbox since Stage 8.7g; `option` finds an open one's row). */
const option = (v: string) => document.querySelector(`.smc-listbox [role="option"][data-value="${v}"]`) as HTMLElement | null;
function host(o: { cur?: string; rows?: any[]; confirm?: boolean } = {}) {
  const log: string[] = [];
  const legacy: any = {
    projects: () => [{ id: "p1", path: "/p", name: "Proj" }],
    currentProjectId: () => o.cur ?? "",
    modelRows: o.rows ?? [{ provider: "x", id: "think", name: "Think", reasoning: true, thinkingLevels: ["off", "low", "high"] }],
    loadModels: () => Promise.resolve([]),
    confirmDanger: async (c: any) => { log.push(`confirm:${c.title()}`); return o.confirm ?? true; },
  };
  setPage(legacy);
  M.agMentionItems({ sid: "s1", m: { start: 0, query: "" } }); // (a session's @ list kept: a save or a delete clears it, Stage 8.7b)
  return { legacy, log };
}
function pane() {
  const section = document.createElement("section");
  section.id = "st-agent-defs";
  document.body.append(section);
  return render(<AgentDefsPane />, { container: section });
}
const showTab = (tab = "agent-defs") => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const key = (k: string) => document.querySelector(`#sag-col [data-ui-key="${k}"]`) as HTMLElement & HTMLInputElement & HTMLButtonElement;
const type = (k: string, v: string) => act(() => { fireEvent.change(key(k), { target: { value: v } }); });

afterEach(() => { act(() => S.resetAgents()); setPage(null); document.body.replaceChildren(); try { localStorage.clear(); } catch {} });

describe("Stage 8.2i: Settings > Agent definitions (React)", () => {
  test("nothing fetched before the tab shows; then the open session's project's view: where, its cards with their chips, the global ones it inherits", async () => {
    host({ cur: "p1" });
    const calls = fakeApi({ "/api/agents": (_m: string, _b: unknown, path: string) => ANSWER(path.includes("scope=p1") ? "p1" : "global"), "/api/settings/subagent-models": { subagentModels: ["x/think"] } });
    pane();
    showTab("models");
    await act(async () => {});
    expect([calls, document.getElementById("sag-col")!.className]).toEqual([[], "pv-col sag-col"]);
    showTab();
    await waitFor(() => expect(document.querySelector(".ag-where")).not.toBeNull());
    expect(calls.map((c) => c[1])).toEqual(["/api/agents?scope=p1", "/api/settings/subagent-models"]);
    expect([document.querySelector(".ag-head .card-title")!.textContent, key("ag-scope").getAttribute("aria-label"), document.querySelector(".ag-where code")!.textContent, document.querySelector(".ag-where span")!.textContent])
      .toEqual([tt("agents.title"), `${tt("agents.view")}: Proj`, "/p/.piayn/agents", tt("agents.whereProject", { count: 1 })]);
    const own = document.querySelector('.ag-card[data-agent="rev"]:not(.ag-inherited)')!;
    expect([own.className, own.querySelector(".ag-desc")!.textContent, [...own.querySelectorAll(".badge")].map((b) => b.textContent), [...own.querySelectorAll("[data-ui-key]")].map((b) => (b as HTMLElement).dataset.uiKey)])
      .toEqual(["card st-card ag-card", "rev does it", [tt("agents.shadows", { name: "rev" })], ["ag-edit:rev", "ag-dup:rev", "ag-del:rev"]]);
    expect((own.querySelector('[data-ui-key="ag-del:rev"]') as HTMLElement).getAttribute("aria-label")).toBe(tt("agents.deleteNamed", { name: "rev" }));
    expect([...own.querySelectorAll(".ag-chip")].map((c) => c.className).length).toBeGreaterThan(0);
    expect(document.querySelector(".ag-sub")!.textContent).toBe(tt("agents.inherited") + tt("agents.inheritedHint"));
    expect([...document.querySelectorAll(".ag-inherited")].map((c) => [(c as HTMLElement).dataset.agent, c.querySelector("[data-ui-key]") && (c.querySelector("[data-ui-key]") as HTMLElement).dataset.uiKey])).toEqual([["rev", "ag-copy:rev"], ["helper", "ag-copy:helper"]]);
    expect(S.agStore.getState().scope).toBe("p1");
  });

  test("the scope picker (the shared listbox): global saved for next time, the view loads again; a broken file and a cut list say so", async () => {
    host({ cur: "p1" });
    const calls = fakeApi({ "/api/agents": (_m: string, _b: unknown, path: string) => (path.includes("scope=global") ? ANSWER("global", { broken: [{ file: "bad.md", error: "<b>no</b>" }], truncated: true }) : ANSWER("p1")), "/api/settings/subagent-models": { subagentModels: [] } });
    pane();
    showTab();
    await waitFor(() => expect(key("ag-scope")).not.toBeNull());
    act(() => { key("ag-scope").click(); });
    expect(option("p1")!.querySelector(".smc-option-label")!.textContent).toBe("Proj");
    act(() => { option("")!.click(); });
    await waitFor(() => expect(document.querySelector(".ag-broken")).not.toBeNull());
    expect([calls.filter((c) => c[1].startsWith("/api/agents")).map((c) => c[1]), localStorage.getItem("piayn.agents.scope"), document.querySelector(".ag-sub")]).toEqual([["/api/agents?scope=p1", "/api/agents?scope=global"], "global", null]);
    expect([document.querySelector(".ag-broken .ag-name")!.textContent, document.querySelector(".ag-broken .ag-desc")!.textContent, document.querySelector(".ag-broken b")!.childElementCount]).toEqual(["bad.md", "<b>no</b>", 0]);
    expect([...document.querySelectorAll(".ag-list > p.field-hint")].map((p) => p.textContent)).toContain(tt("agents.truncated"));
    // the next opening of the tab keeps the saved view
    act(() => S.resetAgents());
    S.pickScope();
    expect(S.agStore.getState().scope).toBe("global");
  });

  test("New agent: the editor, its name focused; the problem line and Save off until it is whole; the path and the file follow; thinking: the model's levels lowest first", async () => {
    const h = host();
    const calls = fakeApi({ "/api/agents": (m: string, b: any) => (m === "PUT" ? { def: { name: b.def.name } } : ANSWER("global", m === "GET" && calls.some((c) => c[0] === "PUT") ? { defs: [DEF("rev"), DEF("e2e")] } : {})), "/api/settings/subagent-models": { subagentModels: ["x/think"] } });
    pane();
    showTab();
    await waitFor(() => expect(key("ag-add")).not.toBeNull());
    act(() => { key("ag-add").click(); });
    expect(document.activeElement).toBe(key("ag-name"));
    expect([key("ag-save").disabled, document.querySelector(".ag-problem")!.hidden, key("ag-delete")]).toEqual([true, false, null]);
    expect([...document.querySelectorAll(".ag-think [role=radio]")].map((b) => (b as HTMLElement).dataset.value)).toEqual(["", "off", "minimal", "low", "medium", "high", "xhigh"]);
    type("ag-name", "e2e");
    type("ag-desc", "an e2e reviewer");
    expect([key("ag-save").disabled, document.querySelector(".ag-problem")!.hidden, document.querySelector(".ag-path code")!.textContent]).toEqual([false, true, "/h/agents/e2e.md"]);
    act(() => { key("ag-toolset:read-only").click(); });
    act(() => { key("ag-use:team").click(); });
    // the model: one of the allowed (the shared listbox); its levels only
    act(() => { key("ag-model").click(); });
    act(() => { option("x/think")!.click(); });
    expect([...document.querySelectorAll(".ag-think [role=radio]")].map((b) => (b as HTMLElement).dataset.value)).toEqual(["", "off", "low", "high"]);
    act(() => { key("ag-thinking:low").click(); });
    act(() => { fireEvent.change(key("ag-instructions"), { target: { value: "Review." } }); });
    expect(document.querySelector(".ag-file-text")!.textContent).toBe('---\nname: e2e\ndescription: "an e2e reviewer"\nmodel: x/think\nthinking: low\ntoolset: read-only\nuse: [subagent]\n---\nReview.\n');
    expect(document.querySelector(".ag-label-row .field-hint")!.textContent).toBe(tt("agents.chars", { n: "7" }));
    act(() => { key("ag-save").click(); });
    await waitFor(() => expect(document.getElementById("sag-msg")!.textContent).toBe(tt("agents.saved", { name: "e2e" })));
    expect(calls.find((c) => c[0] === "PUT")).toEqual(["PUT", "/api/agents?scope=global", { def: { name: "e2e", description: "an e2e reviewer", model: "x/think", thinking: "low", toolset: "read-only", use: ["subagent"], lock: [], instructions: "Review." } }]);
    await waitFor(() => expect(document.activeElement).toBe(key("ag-edit:e2e")));
    expect([h.log, M.agMentionsCached()]).toEqual([[], 0]); // (the composer's @ lists ask again)
  });

  test("Add verifier template (Stage 12.6e, D654): the editor on the template, read-only and locked so, its name free in the view; saved as any new one", async () => {
    host();
    const calls = fakeApi({ "/api/agents": (m: string) => (m === "PUT" ? { def: { name: "verifier-2" } } : ANSWER("global", { defs: [DEF("verifier")] })), "/api/settings/subagent-models": { subagentModels: [] } });
    pane();
    showTab();
    await waitFor(() => expect(key("ag-add-verifier")).not.toBeNull());
    expect(key("ag-add-verifier").textContent).toBe(tt("agents.addVerifier"));
    act(() => { key("ag-add-verifier").click(); });
    expect([key("ag-name").value, key("ag-delete"), key("ag-save").disabled]).toEqual(["verifier-2", null, false]);
    const file = document.querySelector(".ag-file-text")!.textContent!;
    expect(file).toStartWith(VERIFIER_TEMPLATE.replace("name: verifier\n", "name: verifier-2\n").split("\n---\n")[0]);
    act(() => { key("ag-save").click(); });
    await waitFor(() => expect(calls.some((c) => c[0] === "PUT")).toBe(true));
    expect(calls.find((c) => c[0] === "PUT")).toEqual(["PUT", "/api/agents?scope=global", { def: { ...VERIFIER_DEF, name: "verifier-2", model: "", thinking: "" } }]);
  });

  test("editing one: its name kept as `was`; a refusal shows in the problem line; Cancel gives the focus back to its Edit; Delete asks, then DELETE", async () => {
    const h = host();
    const err: any = new Error("taken"); err.code = "agent_exists";
    const calls = fakeApi({ "/api/agents": (m: string) => (m === "PUT" ? err : m === "DELETE" ? { ok: true } : ANSWER("global", calls.some((c) => c[0] === "DELETE") ? { defs: [] } : {})), "/api/settings/subagent-models": { subagentModels: [] } });
    pane();
    showTab();
    await waitFor(() => expect(key("ag-edit:rev")).not.toBeNull());
    act(() => { key("ag-edit:rev").click(); });
    expect([key("ag-name").value, key("ag-delete") !== null]).toEqual(["rev", true]);
    type("ag-desc", "changed");
    act(() => { key("ag-save").click(); });
    await waitFor(() => expect(document.querySelector(".ag-problem")!.hidden).toBe(false));
    expect([calls.find((c) => c[0] === "PUT")![2], document.querySelector(".ag-problem")!.textContent]).toEqual([{ def: expect.objectContaining({ name: "rev", description: "changed" }), was: "rev" }, W.lib.requestErrorText("agent_exists", "taken")]);
    act(() => { key("ag-cancel").click(); });
    expect(document.activeElement).toBe(key("ag-edit:rev"));
    act(() => { key("ag-del:rev").click(); });
    await waitFor(() => expect(document.querySelector(".ag-empty")).not.toBeNull());
    expect([h.log, calls.find((c) => c[0] === "DELETE")![1], document.getElementById("sag-msg")!.textContent]).toEqual([[`confirm:${tt("agents.deleteTitle", { name: "rev" })}`], "/api/agents?scope=global&name=rev", tt("agents.deleted", { name: "rev" })]);
    expect(M.agMentionsCached()).toBe(0);
  });

  test("the vanilla `event: agents` reload: only while the tab shows and no editor is open; a failed load says so", async () => {
    host();
    let fail = false;
    const calls = fakeApi({ "/api/agents": () => (fail ? Object.assign(new Error("x"), { code: "fs" }) : ANSWER("global")), "/api/settings/subagent-models": { subagentModels: [] } });
    pane();
    S.reload();
    await act(async () => {});
    expect(calls).toEqual([]);
    showTab();
    await waitFor(() => expect(key("ag-add")).not.toBeNull());
    const n = calls.length;
    act(() => { key("ag-add").click(); });
    S.reload();
    await act(async () => {});
    expect(calls.length).toBe(n);
    act(() => { key("ag-cancel").click(); });
    fail = true;
    S.reload();
    await waitFor(() => expect(document.getElementById("sag-msg")!.hidden).toBe(false));
    expect([calls.length, document.getElementById("sag-msg")!.className, document.getElementById("sag-msg")!.textContent]).toEqual([n + 1, "pv-meta error", W.lib.requestErrorText("fs", "x")]);
  });

  test("the feature: settings:agent-defs (D417, nothing until the tab shows), the e2e's agScope", async () => {
    TW.resetExposed();
    host();
    fakeApi({ "/api/agents": ANSWER("global"), "/api/settings/subagent-models": { subagentModels: [] } });
    const section = document.createElement("section");
    section.id = "st-agent-defs";
    document.body.append(section);
    try {
      await act(async () => { await import("../web/features/agent-defs/index.ts"); });
      await W.mountPane("agent-defs");
      const provided = TW.exposed() as any; // (Stage 8.9g: what window.__piayn.agScope reads)
      expect([section.childElementCount, provided.agentDefs.agScope]).toEqual([0, null]);
      showTab();
      await waitFor(() => expect(section.querySelector(".ag-where")).not.toBeNull());
      expect(provided.agentDefs.agScope).toBe("global");
    } finally { act(() => TW.resetExposed()); }
  });

  test("the page: the empty pane; the @ list and the event are the feature's (app.d/agent-defs.js gone, Stage 8.7b); CSS", () => {
    // (Stage 11.7e, D585) the markup parsed (tests/helpers/sheet.ts pageDoc), the feature's registrations as calls, the CSS as rules
    const doc = pageDoc(), idx = code(["web/features/agent-defs/index.ts"]);
    expect(doc.getElementById("st-agent-defs")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    // (Stage 8.9c: the page's names, parsed)
    for (const gone of ["renderAgents", "agRenderEditor", "agFetch", "settingsPane", "sag-col"]) expect([gone, mentions(pageFiles(), gone) || !!doc.querySelector(`#${gone}, .${gone}`)]).toEqual([gone, false]);
    expect([callsOf(idx, "hook", "mentionItems").length, callsOf(idx, "sse", "agents").length, callsOf(idx, "onForget").length, idx.names.has("agMentionsForget")]).toEqual([1, 1, 1, true]);
    expect(mentions(pageFiles(), "agMention")).toBe(false);
    expect(mentions(["web/core/page/lent.ts"], "mcpSelect")).toBe(false); // (Stage 8.7g: the pickers are web/ui/listbox.tsx)
    expect([!!decls(".ag-head"), decls(".ag-select-host")?.display]).toEqual([true, "contents"]);
  });
});
