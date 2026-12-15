// The session's context as React (Stage 8.7e; were app.d/ctx-dialog.js, Stage 2.2d, app.d/context-panel.js, Stage
// 3.9i, D171, and app.js's renderMeter): web/features/ctx in happy-dom over the page's stores, a fake api and a stand-in
// vanilla hub. Moved here from the source checks of tests/ui-context.test.ts (the dialog's open / close / keys, the
// three flows' requests, watchCompaction and compactEnded, the chip), ui-context-panel.test.ts (the meter's click, the
// panel's buttons, its reads, hooks and overlay), ui-back.test.ts (the layer "ctx-dialog"), ui-overlays.test.ts
// ("open:ctx-dialog"), resend.test.ts (the dialog's option) and hooks.test.ts (the meter's and the chip's hide on
// open / close): the registrations at their numbers; the dialog (focus, count over the cap, Esc / backdrop / Cancel, an IME
// composing, Ctrl+Enter, Tab inside, an error kept open, busy, the option, an opener's list); instructions, compact
// (its 202, the end and a failure told once from the state, Stop) and reset; the instructions chip; the meter; the panel
// (Stage 10.4k, D501: the breakdown the overview draws — read when watched, reread, stopped, its rows, the focus kept,
// a failed read, a tool output's card marked).
// Chrome: tests/e2e.d/context-panel.ts, session-ctx.ts, pip.ts, plan (progress.ts), session-tags.ts.
// Run: bun test tests/web-ctx.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";
import { cssRules, decls } from "./helpers/sheet.ts";
import { readDict } from "../src/web-build.ts";
import { ROOT } from "./helpers/env.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><header><button id="meter" class="meter" type="button" aria-expanded="false" hidden></button>
  <button id="instr-chip" type="button" hidden></button></header><button id="opener">o</button><section id="log"></section>
  <button id="elsewhere">x</button><div id="row-end"></div></div><div id="ctx-dialog" class="confirm" hidden></div>`;
type Answer = unknown | Error | ((body: any) => unknown);
const page = {
  layers: [] as string[], occasions: [] as string[], gets: [] as string[], posts: [] as { path: string; body: any }[],
  answers: {} as Record<string, Answer>, overlays: new Map<string, Record<string, number>>(), notices: [] as [string, string | undefined][],
  focused: [] as unknown[], unfolded: 0, landed: 0, revealed: [] as number[], left: 0,
};
const App = W.lib.hookRegistry(["state", "sessionOpen", "sessionClose", "sessionMenu", "launcher"]);
const legacy: Record<string, unknown> = {
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a),
  closeOverlays: (o: string) => { page.occasions.push(o); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.set(name, o.closeOn),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); } },
  notice: (m: () => string, kind?: string) => page.notices.push([m(), kind]),
  sessionName: (id: string) => `S${id}`,
  focusBack: (n: HTMLElement | null) => { page.focused.push(n); n?.focus(); },
  syncInert: () => {}, leaveSettings: () => { page.left++; },
  groupReveal: (eid: number) => page.revealed.push(eid), groupUnfold: () => { page.unfolded++; }, landLog: (f: () => void) => { page.landed++; f(); },
  loadEarlier: async () => {},
};
setPage(legacy);
afterAll(() => { setPage(null); });

const { setApi } = await import("../web/core/api.ts");
const fake = async (path: string, init?: RequestInit) => {
  const body = init && init.body ? JSON.parse(String(init.body)) : undefined;
  if (init && init.method === "POST") page.posts.push({ path, body }); else page.gets.push(path);
  const a = page.answers[path];
  const v = typeof a === "function" ? (a as (b: any) => unknown)(body) : a;
  if (v instanceof Error) throw v;
  if (v === undefined) throw new Error("HTTP 404");
  return await v;
};
const { stores, setStores } = await import("../web/core/store.ts");
const S0 = stores(); // (the page's stores the parts subscribed to; webEnv makes fresh ones after each test)
await act(async () => { await import("../web/features/ctx/index.ts"); });
// (Stage 8.9f, D438) the places' parts in this page: the meter, the dialog's inside
await W.partsKept("meter", document.getElementById("meter")!); await W.partsKept("ctx-dialog", document.getElementById("ctx-dialog")!);
await W.partsKept("composer.rowEnd", document.getElementById("row-end")!); // (Stage 12.4o) the composer row's gauge: its lazy chunk come
await act(async () => { await import("../web/features/ctx/ComposerMeter.tsx"); for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const D = await import("../web/features/ctx/dialog.ts");
const F = await import("../web/features/ctx/flows.ts");
const P = await import("../web/features/ctx/panel.ts");
await act(async () => { await D.drawDialog(); await P.drawPanel(); }); // (the lazy chunks, as the first openings load them)
const { collect } = await import("../web/core/entries.ts");
const { port } = await import("../web/core/ports.ts");
const provided = new Proxy({}, { get: (_t, k: string) => port(k) }) as Record<string, any>; // (the page's calls: ports)

const $ = (id: string) => document.getElementById(id)! as HTMLElement & HTMLInputElement & HTMLTextAreaElement & HTMLButtonElement;
/** `f` and what it starts (answers, their store writes) inside one act. */
const within = (f: () => unknown) => act(async () => { f(); for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const click = (n: Element) => within(() => fireEvent.click(n));
const key = (n: Element, k: string, o: Record<string, unknown> = {}) => within(() => fireEvent.keyDown(n, { key: k, ...o }));
const type = (v: string) => within(() => { $("cx-text").value = v; fireEvent.input($("cx-text")); });
const shown = () => !$("ctx-dialog").hidden;
const session = (p: Record<string, unknown>) => act(() => { stores().session.setState(p as any); });
const USAGE = { input: 1200, output: 56, cacheRead: 0, cacheWrite: 0, context: 104_300, contextWindow: 200_000, compactAt: 170_000, compactBackgroundAt: 140_000 };
const B = {
  model: "m1", context: 104_300, contextWindow: 200_000, compactAt: 170_000, compactBackgroundAt: 140_000, measured: true, after: 0,
  system: { tokens: 6400, sections: [{ key: "preamble", tokens: 2300 }, { key: "project_context", tokens: 4100 }] },
  tools: { tokens: 13_100, count: 22, groups: [{ kind: "builtin", count: 4, tokens: 13_100 }] },
  summary: { tokens: 0, count: 0 }, images: { tokens: 0, count: 0 },
  messages: { tokens: 17_900, count: 55, user: { tokens: 2100, count: 24 }, assistant: { tokens: 15_800, count: 31 } },
  toolResults: { tokens: 62_700, count: 58, tools: [{ name: "bash", count: 58, tokens: 62_700 }] },
  largest: [{ entryId: 14, callId: "c1", name: "bash", label: "seq 1 4000", tokens: 18_200 }, { entryId: -1, callId: "c2", name: "read", label: "a.ts", tokens: 9100 }],
};
const opts = (o: Partial<Record<string, unknown>> = {}) => ({
  title: () => "T", lead: () => [["", "lead"], ["cf-warn", "warn"]] as [string, string][], label: () => "L", placeholder: () => "ph", ok: () => "OK",
  max: 10, text: "hi", submit: async () => undefined, ...o,
}) as any;

beforeEach(async () => {
  setStores(S0);
  setApi(fake);
  await within(() => { D.closeCtxDialog(); P.resetPanel(); F.resetFlows(); });
  await session({ sid: "1", state: null });
  Object.assign(page, { layers: [], occasions: [], gets: [], posts: [], answers: {}, notices: [], focused: [], unfolded: 0, landed: 0, revealed: [], left: 0 });
  $("opener").focus();
});

describe("(Stage 10.9c) web/features/ctx's chunks", () => {
  test("the dialog, the flows and the breakdown are lazy: the first chunk's side (late.ts) opens the dialog once they came; the breakdown's state hook is plugged in by panel.ts", async () => {
    const late = await import("../web/features/ctx/late.ts");
    expect([late.F, late.D !== null, late.panelState === P.ctxPanelState]).toEqual([null, true, true]); // (this file imported dialog.ts and panel.ts itself)
    await within(() => provided.compactDialog("1")); // (a first opening: the flows' chunk, then the dialog)
    expect([late.F !== null, shown(), $("cx-title").textContent]).toEqual([true, true, tt("ctx.compactTitle", { title: "S1" })]);
    await key($("cx-text"), "Escape");
    expect(shown()).toBe(false);
  });
});

describe("web/features/ctx", () => {
  test("registered at app.d's numbers; the overlays and what the page calls", async () => {
    // (Stage 10.4k, D501) no panel of its own: no overlay "cxp", no sessionOpen 191 / sessionClose 186 (the overview's body
    // starts and stops the reads), no #cxp at #app's end, no openCtxPanel. (Stage 12.4o) sessionMenu 3: the overview's
    // (web/features/overview, imported by the composer gauge's chunk for its click)
    expect([App.orders("sessionMenu"), App.orders("launcher"), App.orders("state"), App.orders("sessionOpen"), App.orders("sessionClose")]).toEqual([[3, 80, 120, 130], [60], [160, 191], [], []]);
    expect(Object.fromEntries(page.overlays)).toEqual({ "ctx-dialog": { login: 30 } });
    for (const n of ["openCtxDialog", "closeCtxDialog", "renderCtxDialog", "cxFailed", "editInstructions", "compactDialog", "resetDialog", "runCompact", "runReset", "stopCompaction"]) expect([n, typeof provided[n]]).toEqual([n, "function"]);
    expect([provided.openCtxPanel, document.getElementById("cxp"), "openCtxPanel" in P, "closeCtxPanel" in P]).toEqual([undefined, null, false, false]);
    expect([provided.cxMax, (await import("../web/features/ctx/dialog.ts")).CX_MAX]).toEqual([undefined, { instructions: 8000, compact: 8000, reset: 20000 }]); // (Stage 8.9i: web/features/pip imports CX_MAX)
    expect(collect("sessionMenu", { id: "1" }).map((e: any) => [e.act, e.icon, e.label])).toEqual([["overview", "gauge", "overview.tab"], ["instructions", "file", "menu.instructions"], ["compact", "shrink", "menu.compact"], ["reset", "rotate-ccw", "menu.reset"]]); // (Stage 8.9c: the icons were ui-context's source check)
  });

  test("the dialog: opened over the page with the field focused; the count against the cap; Esc (not while composing) gives the focus back", async () => {
    await within(() => D.openCtxDialog(opts()));
    expect([shown(), page.occasions, page.layers, $("app").inert, document.activeElement === $("cx-text")]).toEqual([true, ["open:ctx-dialog"], ["ctx-dialog"], true, true]);
    expect([$("cx-title").textContent, [...$("cx-lead").children].map((p) => [p.className, p.textContent]), $("cx-label").textContent, $("cx-text").placeholder, $("cx-text").value, $("cx-ok").textContent, $("cx-cancel").textContent])
      .toEqual(["T", [["", "lead"], ["cf-warn", "warn"]], "L", "ph", "hi", "OK", tt("ctx.cancel")]);
    expect([$("cx-count").textContent, $("cx-opt").hidden, $("cx-list").hidden]).toEqual([tt("ctx.count", { count: 2, max: 10 }), true, true]);
    await type("  12345678901  ");
    expect([$("cx-count").className, $("cx-ok").disabled]).toEqual(["cx-count over", true]);
    await type("ok");
    expect([$("cx-count").className, $("cx-ok").disabled]).toEqual(["cx-count", false]);
    await key($("cx-text"), "Escape", { isComposing: true });
    expect(shown()).toBe(true);
    await key($("cx-text"), "Escape");
    expect([shown(), page.layers, $("app").inert, document.activeElement === $("opener")]).toEqual([false, [], false, true]);
    // opened again: the opener's text, not the last typed one
    await within(() => D.openCtxDialog(opts({ text: "" })));
    expect($("cx-text").value).toBe("");
    await click($("cx-backdrop"));
    expect(shown()).toBe(false);
  });

  test("submit: Ctrl+Enter; busy until the answer; an error text keeps it open; the option's state; Tab stays inside", async () => {
    let release = () => {};
    const got: [string, boolean][] = [];
    let err: (() => string) | undefined = () => "nope";
    await within(() => D.openCtxDialog(opts({ option: { label: () => "Opt", hint: () => "hint", checked: true }, submit: (text: string, checked: boolean) => { got.push([text, checked]); return new Promise((r) => { release = () => r(err); }); } })));
    expect([$("cx-opt").hidden, $("cx-opt-text").textContent, $("cx-opt").title, $("cx-opt-box").checked]).toEqual([false, "Opt", "hint", true]);
    await key($("cx-text"), "Enter", { ctrlKey: true, isComposing: true });
    expect(got).toEqual([]);
    await key($("cx-text"), "Enter", { ctrlKey: true });
    expect([got, $("cx-ok").disabled]).toEqual([[["hi", true]], true]);
    await click($("cx-backdrop")); // (not while busy)
    expect(shown()).toBe(true);
    await within(() => release());
    expect([shown(), $("cx-msg").textContent, $("cx-ok").disabled, document.activeElement === $("cx-text")]).toEqual([true, "nope", false, true]);
    // Tab: the field, the option, Cancel, OK, round again
    const order: string[] = [];
    for (let i = 0; i < 4; i++) { await key(document.activeElement!, "Tab"); order.push(document.activeElement!.id); }
    expect(order).toEqual(["cx-opt-box", "cx-cancel", "cx-ok", "cx-text"]);
    await key($("cx-text"), "Tab", { shiftKey: true });
    expect(document.activeElement === $("cx-ok")).toBe(true);
    fireEvent.click($("cx-opt-box"));
    err = undefined;
    await within(() => ($("cx-form") as unknown as HTMLFormElement).requestSubmit());
    await within(() => release());
    expect([got[1], shown()]).toEqual([["hi", false], false]);
  });

  test("an opener's list: drawn, refilled only when its signature changes (renderCtxDialog)", async () => {
    const o: any = opts({ tags: ["a", "b"] });
    o.list = () => o.tags.map((x: string) => Object.assign(document.createElement("li"), { textContent: x }));
    o.listSig = () => o.tags;
    await within(() => D.openCtxDialog(o));
    const first = $("cx-list").firstElementChild;
    expect([$("cx-list").hidden, [...$("cx-list").children].map((n) => n.textContent)]).toEqual([false, ["a", "b"]]);
    await within(() => D.renderCtxDialog());
    expect($("cx-list").firstElementChild === first).toBe(true);
    o.tags = ["b"];
    await within(() => D.renderCtxDialog());
    expect([...$("cx-list").children].map((n) => n.textContent)).toEqual(["b"]);
  });

  test("instructions: read, edited (the masked parts said), saved with a notice; a failed read is a notice", async () => {
    page.answers["/api/sessions/1/instructions"] = (b: any) => (b ? { text: b.text } : { text: "be brief", masked: true });
    await within(() => provided.editInstructions("1"));
    expect([shown(), $("cx-title").textContent, $("cx-text").value, $("cx-lead").querySelector(".cf-warn")!.textContent]).toEqual([true, tt("ctx.instructionsTitle", { title: "S1" }), "be brief", tt("ctx.instructionsMasked")]);
    await type("be short");
    await within(() => ($("cx-form") as unknown as HTMLFormElement).requestSubmit());
    expect([page.posts, shown(), page.notices]).toEqual([[{ path: "/api/sessions/1/instructions", body: { text: "be short" } }], false, [[tt("ctx.instructionsSaved", { title: "S1" }), "info"]]]);
    page.answers["/api/sessions/2/instructions"] = Object.assign(new Error("x"), { code: "compacting" });
    await within(() => provided.editInstructions("2"));
    expect([shown(), page.notices[1]![0]]).toEqual([false, tt("ctx.loadFailed", { error: W.lib.requestErrorText("compacting", "x") })]);
    // the chip: shown from the live state's instructions; a click opens the editor
    await session({ state: { items: [], instructions: true } });
    expect($("instr-chip").hidden).toBe(false);
    await click($("instr-chip"));
    expect(shown()).toBe(true);
    await session({ sid: null, state: null });
    expect($("instr-chip").hidden).toBe(true);
  });

  test("compact: no text sends none; a 202 waits for the state (done, or a failure told once); Stop forgets it; a failed POST stays in the dialog", async () => {
    let answer: any = { outcome: "started", task: 7 };
    page.answers["/api/sessions/1/compact"] = () => answer;
    await within(() => F.watchCompaction({ items: [], compactionFailure: { taskId: 3, error: "old" } })); // (already there: not told)
    await within(() => provided.compactDialog("1"));
    await within(() => ($("cx-form") as unknown as HTMLFormElement).requestSubmit());
    expect([page.posts[0]!.body, shown(), page.notices]).toEqual([{}, false, [[tt("ctx.compacting"), "info"]]]);
    await within(() => F.watchCompaction({ items: [], compacting: true }));
    expect(page.notices.length).toBe(1);
    await within(() => F.watchCompaction({ items: [], compacting: false }));
    expect(page.notices[1]).toEqual([tt("ctx.compacted"), "info"]);
    // a failure of the pending one: told once (its next states say nothing more)
    expect(await provided.runCompact("1", " keep it ")).toBeUndefined();
    expect(page.posts[1]!.body).toEqual({ instructions: " keep it " });
    await within(() => F.watchCompaction({ items: [], compactionFailure: { taskId: 7, error: "boom" } }));
    await within(() => F.watchCompaction({ items: [], compactionFailure: { taskId: 7, error: "boom" } }));
    expect(page.notices.slice(2)).toEqual([[tt("ctx.compacting"), "info"], [tt("ctx.compactFailed", { error: "boom" }), undefined]]);
    // Stop: the pending one is forgotten (its end is not told as compacted)
    await provided.runCompact("1", "");
    expect(provided.stopCompaction("1")).toBe(true);
    await within(() => F.watchCompaction({ items: [], compacting: false }));
    expect(page.notices.length).toBe(5);
    for (const [outcome, k] of [["done", "ctx.compacted"], ["nothing", "ctx.nothing"], ["aborted", "ctx.compactAborted"]] as const) {
      answer = { outcome };
      await provided.runCompact("1", "");
      expect(page.notices.at(-1)).toEqual([tt(k), "info"]);
    }
    // (Stage 12.3h) `started` (/compact's text leaving the box): once the open session's state shows it running, before
    // the answer (the server waits up to 2.5 s for the outcome); once; not armed while one already runs (refused)
    let answered = (_v: unknown) => {};
    page.answers["/api/sessions/1/compact"] = () => new Promise((r) => { answered = r; });
    const starts: string[] = [];
    let ran!: Promise<unknown>;
    await within(() => { ran = provided.runCompact("1", "", () => starts.push("1")); });
    await within(() => F.watchCompaction({ items: [], compacting: false }));
    expect(starts).toEqual([]);
    await within(() => F.watchCompaction({ items: [], compacting: true }));
    await within(() => F.watchCompaction({ items: [], compacting: true }));
    expect(starts).toEqual(["1"]);
    await within(() => answered({ outcome: "started", task: 9 }));
    expect(await ran).toBeUndefined();
    await session({ compacting: true });
    await within(() => { ran = provided.runCompact("1", "", () => starts.push("again")); });
    await within(() => F.watchCompaction({ items: [], compacting: true }));
    await within(() => answered({ outcome: "started", task: 10 }));
    await ran;
    await session({ compacting: false });
    expect(starts).toEqual(["1"]);
    page.answers["/api/sessions/1/compact"] = Object.assign(new Error("busy"), { code: "compacting" });
    await within(() => provided.compactDialog("1"));
    await within(() => ($("cx-form") as unknown as HTMLFormElement).requestSubmit());
    expect([shown(), $("cx-msg").textContent]).toEqual([true, W.lib.requestErrorText("compacting", "busy")]);
  });

  test("reset: the warning said; the handoff only when typed; done is a notice", async () => {
    page.answers["/api/sessions/1/reset"] = { ok: true };
    await within(() => provided.resetDialog("1"));
    expect([$("cx-title").textContent, $("cx-lead").querySelector(".cf-warn")!.textContent]).toEqual([tt("ctx.resetTitle", { title: "S1" }), tt("ctx.resetWarn")]);
    await type("next: tests");
    await within(() => ($("cx-form") as unknown as HTMLFormElement).requestSubmit());
    expect([page.posts, shown(), page.notices]).toEqual([[{ path: "/api/sessions/1/reset", body: { handoff: "next: tests" } }], false, [[tt("ctx.resetDone"), "info"]]]);
    expect(await provided.runReset("1", "  ")).toBeUndefined();
    expect(page.posts[1]!.body).toEqual({});
  });

  test("ring: pct → dasharray, warn = the word meter.soon, full = meter.full (Stage 9.8f, D463: an SVG arc, no CSSOM width)", async () => {
    const ring = () => {
      const fill = $("meter-fill"), word = $("meter-word");
      return [fill.tagName.toLowerCase(), fill.getAttribute("pathLength"), fill.getAttribute("stroke-dasharray"), fill.getAttribute("style"), $("meter").dataset.level, word ? word.hidden : "none", word ? word.textContent : "none"];
    };
    await session({ state: { items: [], usage: USAGE } }); // 52%: no level, no word
    expect(ring()).toEqual(["circle", "100", "52 100", null, "", true, ""]);
    await session({ state: { items: [], usage: { ...USAGE, context: 150_000 } } }); // past the background compaction: soon full, in a word (no amber)
    expect(ring()).toEqual(["circle", "100", "75 100", null, "warn", false, tt("meter.soon")]);
    await session({ state: { items: [], usage: { ...USAGE, context: 183_616 } } }); // past the blocking one: full
    expect(ring()).toEqual(["circle", "100", "92 100", null, "high", false, tt("meter.full")]);
    expect([tt("meter.soon") !== "meter.soon", tt("meter.full") !== "meter.full"]).toEqual([true, true]);
  });

  test("the meter: hidden with no session or state; the totals, the bar, the level and the tooltip; the composer row's gauge", async () => {
    expect([$("meter").hidden, $("composer-meter").hidden]).toEqual([true, true]);
    await session({ state: { items: [], usage: { ...USAGE, context: 183_616 } } });
    const v = W.lib.meterView({ ...USAGE, context: 183_616 });
    expect([$("meter").hidden, $("meter-tokens").textContent, $("meter-ctx").hidden, $("meter-pct").textContent, $("meter-fill").getAttribute("stroke-dasharray"), $("meter").dataset.level, $("meter").title])
      .toEqual([false, v.short, false, v.pctText, `${v.pct} 100`, "high", `${v.title}\n${tt("meter.clickDetail")}`]);
    // (Stage 12.4o) the composer row's gauge (a lazy chunk, drawn once it came): the same %, ring, level, word and
    // tooltip, its totals hidden; labelled; its click is the top meter's (the overview, aria-expanded while it shows)
    const cm = $("composer-meter"), q = (s: string) => cm.querySelector(s)!;
    expect([cm.hidden, q(".meter-pct").textContent, q(".meter-fill").getAttribute("stroke-dasharray"), cm.dataset.level, (q(".meter-word") as HTMLElement).hidden, q(".meter-word").textContent, cm.title, decls(".composer-meter .meter-tokens", { file: "features/ctx/ctx.css" }), cm.getAttribute("aria-label"), cm.querySelector("[id]")])
      .toEqual([false, v.pctText, `${v.pct} 100`, "high", false, tt("meter.full"), $("meter").title, { display: "none" }, tt("meter.label", { pct: v.pctText }), null]);
    const { asideOpen } = await import("../web/features/aside/aside.ts");
    await click(cm);
    expect([asideOpen(), cm.getAttribute("aria-expanded"), $("meter").getAttribute("aria-expanded")]).toEqual(["overview", "true", "true"]);
    await click(cm);
    expect([asideOpen() === "overview", cm.getAttribute("aria-expanded")]).toEqual([false, "false"]);
    await session({ state: { items: [], usage: { ...USAGE, contextWindow: 0, compactAt: 0, compactBackgroundAt: 0 } } });
    expect([$("meter").hidden, $("meter-ctx").hidden, cm.hidden]).toEqual([false, true, true]); // (the % unknown: no gauge)
    await session({ sid: null, state: null });
    expect([$("meter").hidden, cm.hidden]).toEqual([true, true]);
  });

  // (Stage 10.4k, D501) the context's breakdown is drawn in the overview (no panel of its own): watchCtx(sid) reads it
  // (the overview's body, when it shows), stopCtx() stops; the drawn part (./Panel.tsx, the lazy chunk) here in a root
  /** The reread's debounce past (CXP_REFRESH_MS), then what it started. */
  const settled = async () => { await act(async () => { await new Promise((res) => setTimeout(res, P.CXP_REFRESH_MS + 50)); }); await within(() => {}); };
  const drawn = async () => {
    const { createElement } = await import("react");
    const { C, U } = P.ctxPanelDrawn.getState();
    const r = W.render(createElement("div", { id: "ovx" }, createElement(C!), createElement(U!)));
    return r;
  };

  test("(D501) the breakdown: read when watched, its rows open their parts with the focus kept, no close button, Esc does nothing; a failed read said; stopped: no reread", async () => {
    let gate: (v: unknown) => void = () => {};
    page.answers["/api/sessions/1/context"] = () => new Promise((r) => { gate = r; });
    await session({ state: { items: [], usage: USAGE } });
    const r = await drawn();
    await within(() => P.watchCtx("1"));
    expect([page.gets, page.layers, page.occasions, document.getElementById("cxp-box")]).toEqual([["/api/sessions/1/context"], [], [], null]);
    expect($("ov-cx").querySelector(".cxp-msg")!.textContent).toBe(tt("cxp.loading"));
    await within(() => gate(B));
    expect([...$("ov-cx").querySelectorAll(".cxp-rows > .cxp-row .cxp-sw")].map((n) => n.className.replace(/.*cxp-c-/, ""))).toEqual(["system", "tools", "messages", "results"]);
    expect($("ov-cx").querySelectorAll("svg.cxp-bar .cxp-mark").length).toBe(2);
    const svg = $("ov-cx").querySelector("svg.cxp-bar")!; // (Stage 11.7f: was ui-context-panel's source check)
    expect([svg.getAttribute("viewBox"), svg.getAttribute("preserveAspectRatio"), svg.getAttribute("aria-hidden")]).toEqual(["0 0 1000 10", "none", "true"]);
    // (Stage 10.4y, D509) the kinds are grey steps (no project colours: the shell is neutral, colour is a state's), a
    // hairline gap between two kinds' rects so neighbours part; the biggest results' bar the results' grey
    const rects = [...$("ov-cx").querySelectorAll("svg.cxp-bar rect:not(.cxp-mark)")].map((n) => [Number(n.getAttribute("x")), Number(n.getAttribute("width"))]);
    expect(rects.slice(0, -1).every(([x, w], i) => rects[i + 1]![0]! - (x! + w!) >= 1.5)).toBe(true);
    // (Stage 11.7e, D585) ctx.css parsed (tests/helpers/sheet.ts): each rule's declarations, not its text
    const CTX = "features/ctx/ctx.css", rule = (sel: string) => decls(sel, { file: CTX }) ?? {};
    const kinds = ["system", "tools", "summary", "messages", "results", "images"].map((k) => rule(`.cxp-c-${k}`));
    const usesProj = cssRules(CTX).some((r) => Object.entries(r.decls).some(([p, v]) => `${p}:${v}`.includes("--proj-")));
    expect([usesProj, kinds.every((d) => !!d.fill && d.fill === d.background && /^color-mix\(in oklch, var\(--fg\) \d+%, transparent\)$/.test(d.fill)), new Set(kinds.map((d) => d.fill)).size]).toEqual([false, true, 6]);
    // (Stage 10.8e, R104 #9) the model's name alone (the window is the big line's "/ 200,000"); the numbers tabular in the
    // body's font, the words and the model's name in it too (mono is a tool's name's and code's); no middle-dot clauses,
    // no how-to line over the biggest results (their rows show the arrow)
    expect([$("ov-cx").querySelector(".cxp-total")!.textContent, $("ov-cx").querySelector(".cxp-model")!.textContent, $("ov-cx").querySelector(".cxp-largest h5 small")]).toEqual(["104,300", "m1", null]);
    expect([".cxp-big b", ".cxp-of", ".cxp-model", ".cxp-legend", ".cxp-tok", ".cxp-share"].map((s) => [s, Object.values(rule(s)).some((v) => v.includes("--font-mono"))]))
      .toEqual([".cxp-big b", ".cxp-of", ".cxp-model", ".cxp-legend", ".cxp-tok", ".cxp-share"].map((s) => [s, false]));
    expect([".cxp-big b", ".cxp-of", ".cxp-legend", ".cxp-tok", ".cxp-share"].filter((s) => rule(s)["font-variant-numeric"] !== "tabular-nums")).toEqual([]);
    for (const l of ["en", "ko", "ja", "zh-CN"]) {
      const dict = readDict(ROOT, l) as Record<string, string>;
      expect([l, ["cxp.estMeasured", "cxp.estAfter", "cxp.estAll"].filter((k) => (dict[k] ?? "").includes("·")), "cxp.largestHint" in dict]).toEqual([l, [], false]);
    }
    // (Stage 10.6l) a long model name is cut (an ellipsis), never the number: the total on one line
    const [big, model] = [rule(".cxp-big b"), rule(".cxp-model")];
    expect([[big.flex, big["white-space"]], [model["min-width"], model["text-overflow"], model["white-space"]]]).toEqual([["none", "nowrap"], ["0", "ellipsis", "nowrap"]]);
    // no close button, no footer (compact / new context are the overview row's, instructions the settings group's)
    expect([$("ov-cx").querySelectorAll("[data-act]").length, $("ov-cx").querySelector(".cxp-close, .cxp-foot")]).toEqual([0, null]);
    const row = $("ov-cx").querySelector<HTMLElement>('button.cxp-row[data-kind="results"]')!;
    row.focus();
    await click(row);
    expect([row.getAttribute("aria-expanded"), row.nextElementSibling!.className, document.activeElement === row]).toEqual(["true", "cxp-sub", true]);
    expect([...$("ov-cx").querySelectorAll(".cxp-item")].map((n) => [n.tagName, n.getAttribute("data-eid")])).toEqual([["BUTTON", "14"], ["DIV", null]]);
    await key(row, "Escape");
    expect(document.getElementById("ov-cx")).not.toBeNull();
    // the session's totals: in the usage row's place (the cost pair is the row's own word: not here again)
    expect([$("cxp-usage").hidden, [...$("cxp-usage").querySelectorAll(".cxp-grid > div > span")].map((n) => n.textContent)])
      .toEqual([false, [tt("cxp.u.input"), tt("cxp.u.output"), tt("cxp.u.cacheRead"), tt("cxp.u.cacheWrite"), tt("cxp.u.cacheHit")]]);
    // the context changed and settled: read again; stopped: not
    page.answers["/api/sessions/1/context"] = Object.assign(new Error("gone"), { code: "not_found" });
    const at = page.gets.length;
    await within(() => App.emit("state", { usage: { ...USAGE, context: 120_000 } }));
    await settled();
    expect(page.gets.length).toBe(at + 1);
    expect($("ov-cx").querySelector(".cxp-error")!.textContent).toBe(tt("cxp.failed", { error: W.lib.requestErrorText("not_found", "gone") }));
    await within(() => P.stopCtx());
    await within(() => App.emit("state", { usage: { ...USAGE, context: 130_000 } }));
    await settled();
    expect([page.gets.length, P.cxp.getState().sid]).toEqual([at + 1, null]);
    r.unmount();
  });

  test("(D501) a tool output's card shown and marked (the breakdown stays); not in the log: said", async () => {
    page.answers["/api/sessions/1/context"] = B;
    await session({ state: { items: [], usage: USAGE } });
    const r = await drawn();
    await within(() => P.watchCtx("1"));
    const card = document.createElement("details");
    Object.assign(card.dataset, { eid: "14", itype: "tool" });
    (card as any).__item = { id: "c1", name: "bash" };
    card.innerHTML = "<summary>bash</summary>";
    (card as any).scrollIntoView = () => {};
    $("log").append(card);
    await click($("ov-cx").querySelector("button.cxp-item")!);
    expect([P.cxp.getState().sid, card.dataset.cxpHit, card.open, page.revealed, page.unfolded, page.landed, document.activeElement === card.querySelector("summary")]).toEqual(["1", "1", true, [14], 1, 1, true]);
    card.remove();
    await within(() => P.cxpJump("1", 14, "c1"));
    expect(page.notices.at(-1)).toEqual([tt("cxp.notShown"), "info"]);
    await within(() => P.stopCtx());
    r.unmount();
  });
});
