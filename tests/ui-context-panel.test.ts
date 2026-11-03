// The meter's context panel in the UI (Stage 3.9i, D171): lib.d/context-panel.js ctxView / ctxUsage / ctxSectionLabel
// under no DOM, the fragment's registrations (the meter's click, hooks, overlay), CSP (SVG bars, no style writes), and
// its dictionary keys in every locale. The browser flow: tests/e2e.d/context-panel.ts.
// Run: bun test tests/ui-context-panel.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, loadLib, overlayRegs, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

/** A breakdown as GET /api/sessions/:id/context answers (src/context-usage.ts). */
const B = {
  model: "claude-sonnet-5", context: 104_300, contextWindow: 200_000, compactAt: 170_000, compactBackgroundAt: 140_000, measured: true, after: 2,
  system: { tokens: 6400, sections: [{ key: "preamble", tokens: 2300 }, { key: "project_context", tokens: 3600 }, { key: "skills", tokens: 400 }, { key: "instructions", tokens: 100 }, { key: "my_new", tokens: 0 }] },
  tools: { tokens: 13_100, count: 22, groups: [{ kind: "mcp", server: "notion", count: 9, tokens: 7400 }, { kind: "builtin", count: 4, tokens: 3200 }, { kind: "piayn", count: 9, tokens: 2500 }] },
  summary: { tokens: 4200, count: 1 }, images: { tokens: 0, count: 0 },
  messages: { tokens: 17_900, count: 55, user: { tokens: 2100, count: 24 }, assistant: { tokens: 11_600, count: 31 }, thinking: { tokens: 4200 } },
  toolResults: { tokens: 62_700, count: 58, tools: [{ name: "read", count: 21, tokens: 31_200 }, { name: "bash", count: 19, tokens: 18_000 }, { name: "", count: 18, tokens: 13_500 }] },
  largest: [{ entryId: 14, callId: "c1", name: "read", label: "src/agent.ts", tokens: 18_200 }, { entryId: -1, callId: "c2", name: "bash", label: "bun test", tokens: 9100 }],
};

describe("ctxView / ctxUsage (lib.d/context-panel.js)", () => {
  test("the total, the window, the thresholds as marks and level, the rows in order with their shares and parts", () => withLocale("en", () => {
    const v = UI.ctxView(B);
    expect([v.total, v.window, v.pctText, v.level, v.model, v.windowShort, v.warn]).toEqual(["104,300", "200,000", "52%", "", "claude-sonnet-5", "200k", ""]);
    expect(v.marks.map((m: any) => [m.kind, m.at, m.text])).toEqual([["bg", 0.7, "Summary prep 140k"], ["at", 0.85, "Auto-summary 170k"]]);
    // images (0 tokens) are left out; each row's bar part is its share of the window
    expect(v.rows.map((r: any) => [r.kind, r.tokens, r.share])).toEqual([["system", "6.4k", "6%"], ["tools", "13k", "13%"], ["summary", "4.2k", "4%"], ["messages", "18k", "17%"], ["results", "63k", "60%"]]);
    expect(v.rows[0].frac).toBeCloseTo(6400 / 200_000);
    // parts: biggest first, a 0-token one left out, names from the dictionary (an unknown section by its key)
    expect(v.rows[0].sub.map((s: any) => s.label)).toEqual(["Project instructions (AGENTS.md)", "Base instructions", "Skills list", "This session's instructions"]);
    expect(v.rows[1].sub.map((s: any) => s.label)).toEqual(["MCP notion · 9", "Built-in · 4", "piayn tools · 9"]);
    expect(v.rows[3].sub.map((s: any) => s.label)).toEqual(["Answers · 31", "Thinking", "Your messages · 24"]);
    expect(v.rows[4].sub.map((s: any) => s.label)).toEqual(["read · 21 calls", "bash · 19 calls", "Other · 18 calls"]);
    expect([v.rows[1].note, v.rows[4].note, v.rows[2].note]).toEqual(["22", "58 calls", ""]);
    expect(UI.ctxSectionLabel("my_new")).toBe("my_new");
    expect(UI.ctxSectionLabel("")).toBe("Other");
    // the biggest outputs: their share of the biggest; one without its answer entry cannot be shown (entryId null)
    expect(v.largest.map((x: any) => [x.name, x.label, x.tokens, x.frac, x.entryId, x.callId])).toEqual([["read", "src/agent.ts", "18k", 1, 14, "c1"], ["bash", "bun test", "9.1k", 0.5, null, "c2"]]);
    expect(v.estimate).toBe("As of the last answer · the 2 messages after it and the parts are estimates");
  }));

  test("levels and lines: warn from the background threshold, high (with its warning) from the auto-summary one; estimates", () => withLocale("en", () => {
    expect(UI.ctxView({ ...B, context: 150_000 }).level).toBe("warn");
    const h = UI.ctxView({ ...B, context: 171_000 });
    expect([h.level, h.warn.startsWith("Past the auto-summary point (170k)")]).toEqual(["high", true]);
    expect(UI.ctxView({ ...B, after: 0 }).estimate).toBe("As of the last answer · the parts are estimates");
    expect(UI.ctxView({ ...B, measured: false }).estimate).toBe("No answer yet: all estimated");
    // an unknown window: no percentage, no marks; the bar parts are shares of the whole
    const u = UI.ctxView({ ...B, contextWindow: 0, compactAt: 0, compactBackgroundAt: 0 });
    expect([u.pct, u.pctText, u.marks, u.window]).toEqual([null, "", [], ""]);
    expect(u.rows.reduce((a: number, r: any) => a + r.frac, 0)).toBeCloseTo(1);
    // a sliver: "<1%"; an empty context: its own line, no rows
    expect(UI.ctxView({ ...B, context: 1000 }).pctText).toBe("<1%");
    const e = UI.ctxView({ context: 0, contextWindow: 200_000 });
    expect([e.rows, e.largest, e.estimate]).toEqual([[], [], "The context is still empty"]);
    expect(UI.ctxView(null)).toBeNull();
  }));

  test("ctxUsage: the session's totals, cache hit and cost (only when known)", () => withLocale("en", () => {
    expect(UI.ctxUsage({ input: 1_204_880, output: 48_210, cacheRead: 9_812_400, cacheWrite: 640_112, cost: 4.12 })).toEqual([
      ["Input", "1,204,880"], ["Output", "48,210"], ["Cache read", "9,812,400"], ["Cache write", "640,112"], ["Cache hit", "84%"], ["Estimated cost", "≈$4.12"],
    ]);
    expect(UI.ctxUsage({ input: 10, output: 5 }).map((p: string[]) => p[0])).toEqual(["Input", "Output", "Cache read", "Cache write", "Cache hit"]);
    // (Stage 4.7m) billed by the provider: its own label, no "≈"; part of it: the estimate
    expect(UI.ctxUsage({ input: 10, output: 5, cost: 4.12, billed: "all" }).at(-1)).toEqual(["Billed cost", "$4.12"]);
    expect(UI.ctxUsage({ input: 10, output: 5, cost: 4.12, billed: "part" }).at(-1)).toEqual(["Estimated cost", "≈$4.12"]);
    expect(UI.ctxUsage({ input: 0, output: 0 })).toEqual([]);
    expect(UI.ctxUsage(undefined)).toEqual([]);
  }));
});

describe("the fragment (app.d/context-panel.js)", () => {
  const app = appSource();
  const frag = publicSource("app.d/context-panel.js");

  test("the meter opens the panel; its buttons open the dialogs that were behind the meter and the menu", () => {
    expect(app).toContain('$("meter").onclick = () => { if (current) openCtxPanel(current); };');
    expect(app).not.toContain("compactDialog(current); };"); // (the old meter click)
    const click = fnBody(app, "cxpClick");
    for (const s of ["compactDialog(sid)", "resetDialog(sid)", "editInstructions(sid)", "cxpJump(sid, eid, call)"]) expect(click).toContain(s);
    // read when it opens, again after the context changed (not while an answer runs)
    expect(fnBody(app, "openCtxPanel")).toContain('App.closeOverlays("open:overlay")');
    expect(fnBody(app, "cxpLoad")).toContain("api(`/api/sessions/${sid}/context`)");
    expect(fnBody(app, "cxpState")).toContain("!(lastState && lastState.busy)");
  });

  test("hooks and the overlay", () => {
    expect(hookFns(app, "state")).toContain("cxpState");
    for (const h of ["sessionOpen", "sessionClose"]) expect(hookFns(app, h)).toContain("() => cxpClose(false)");
    expect(hookFns(app, "relocalize")).toContain("() => { if (cxp) cxpRender(); }");
    expect(overlayRegs(app).find((r) => r.name === "cxp")).toMatchObject({ close: "() => cxpClose(false)", closeOn: { login: 81, "open:overlay": 41, "open:ctx-dialog": 41, settings: 51 } });
    expect(fnBody(app, "cxpClose")).toContain('backStack.close("cxp")');
  });

  test("CSP: the bars are SVG attributes, no style writes; server strings go in as text", () => {
    expect(frag).not.toMatch(/\.style\b|setAttribute\("style"|innerHTML|insertAdjacentHTML/);
    expect(frag).toContain('createElementNS(SVG_NS, tag)');
    const css = cssSource();
    for (const k of ["system", "tools", "summary", "messages", "results", "images"]) expect(css).toContain(`.cxp-c-${k}{ fill:`);
    expect(css).toContain(".cxp-wrap[hidden]{ display:none; }");
  });

  test("its keys in every locale (real translations)", () => {
    const L = (globalThis as any).PiaynLocales;
    const keys = Object.keys(L.ko).filter((k) => k.startsWith("cxp.") || k === "meter.clickDetail");
    expect(keys.length).toBeGreaterThanOrEqual(65);
    for (const l of I18N_LOCALES) expect([l, keys.filter((k) => !(k in L[l]))]).toEqual([l, []]);
    for (const k of keys) {
      const p = { count: 2, tokens: "1k", window: "2", error: "E", name: "n", server: "s" };
      const by = Object.fromEntries(I18N_LOCALES.map((l: string) => [l, withLocale(l, () => I18N.t(k, p))]));
      for (const l of ["ko", "ja", "zh-CN"]) expect([k, l, by[l] === by.en]).toEqual([k, l, false]);
    }
  });
});
