// The session's context as React (Stage 8.7e; were app.d/ctx-dialog.js, Stage 2.2d, app.d/context-panel.js, Stage
// 3.9i, D171, and app.js's renderMeter): web/features/ctx in happy-dom over the page's stores, a fake api and a stand-in
// vanilla hub. Moved here from the source checks of tests/ui-context.test.ts (the dialog's open / close / keys, the
// three flows' requests, watchCompaction and compactEnded, the chip), ui-context-panel.test.ts (the meter's click, the
// panel's buttons, its reads, hooks and overlay), ui-back.test.ts (the layer "ctx-dialog"), ui-overlays.test.ts
// ("open:ctx-dialog"), resend.test.ts (the dialog's option) and hooks.test.ts (the meter's and the chip's hide on
// open / close): the registrations at their numbers; the dialog (focus, count over the cap, Esc / backdrop / Cancel, an IME
// composing, Ctrl+Enter, Tab inside, an error kept open, busy, the option, an opener's list); instructions, compact
// (its 202, the end and a failure told once from the state, Stop) and reset; the instructions chip; the meter; the panel
// (open / toggle / Esc / outside, its rows, the focus kept, a failed read, its buttons, a tool output's card marked).
// Chrome: tests/e2e.d/context-panel.ts, session-ctx.ts, pip.ts, plan (progress.ts), session-tags.ts.
// Run: bun test tests/web-ctx.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><header><button id="meter" class="meter" type="button" aria-expanded="false" hidden></button>
  <button id="instr-chip" type="button" hidden></button></header><button id="opener">o</button><section id="log"></section>
  <button id="elsewhere">x</button></div><div id="ctx-dialog" class="confirm" hidden></div>`;
type Answer = unknown | Error | ((body: any) => unknown);
const page = {
  layers: [] as string[], occasions: [] as string[], gets: [] as string[], posts: [] as { path: string; body: any }[],
  answers: {} as Record<string, Answer>, overlays: new Map<string, Record<string, number>>(), notices: [] as [string, string | undefined][],
  focused: [] as unknown[], unfolded: 0, landed: 0, revealed: [] as number[], left: 0,
};
const App = g.PiaynLib.hookRegistry(["state", "sessionOpen", "sessionClose", "sessionMenu", "launcher"]);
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
// (Stage 8.9f, D438) the places' parts in this page: the meter, the dialog's inside, #cxp at #app's end
await W.partsKept("meter", document.getElementById("meter")!); await W.partsKept("ctx-dialog", document.getElementById("ctx-dialog")!);
await W.partsKept("app.end", document.getElementById("app")!);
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
/** (Stage 9.9a, D464) The panel opened (again: closed) as the overview's Details does: from a focused button. */
const openP = () => within(() => { $("opener").focus(); P.openCtxPanel("1"); });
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

describe("web/features/ctx", () => {
  test("registered at app.d's numbers; the overlays and what the page calls", async () => {
    expect([App.orders("sessionMenu"), App.orders("launcher"), App.orders("state"), App.orders("sessionOpen"), App.orders("sessionClose")]).toEqual([[80, 120, 130], [60], [160, 191], [191], [186]]);
    expect(Object.fromEntries(page.overlays)).toEqual({
      "ctx-dialog": { login: 30 },
      cxp: { login: 81, hashchange: 41, settings: 51, "open:menu": 21, "open:overlay": 41, "open:ctx-dialog": 41, "open:launcher": 41, "open:picker": 41, "open:settings": 61 },
    });
    for (const n of ["openCtxDialog", "closeCtxDialog", "renderCtxDialog", "cxFailed", "editInstructions", "compactDialog", "resetDialog", "runCompact", "runReset", "stopCompaction", "openCtxPanel"]) expect([n, typeof provided[n]]).toEqual([n, "function"]);
    expect([provided.cxMax, (await import("../web/features/ctx/dialog.ts")).CX_MAX]).toEqual([undefined, { instructions: 8000, compact: 8000, reset: 20000 }]); // (Stage 8.9i: web/features/pip imports CX_MAX)
    expect(collect("sessionMenu", { id: "1" }).map((e: any) => [e.act, e.icon, e.label])).toEqual([["instructions", "file", "menu.instructions"], ["compact", "shrink", "menu.compact"], ["reset", "rotate-ccw", "menu.reset"]]); // (Stage 8.9c: the icons were ui-context's source check)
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
    expect([shown(), page.notices[1]![0]]).toEqual([false, tt("ctx.loadFailed", { error: g.PiaynLib.requestErrorText("compacting", "x") })]);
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
    page.answers["/api/sessions/1/compact"] = Object.assign(new Error("busy"), { code: "compacting" });
    await within(() => provided.compactDialog("1"));
    await within(() => ($("cx-form") as unknown as HTMLFormElement).requestSubmit());
    expect([shown(), $("cx-msg").textContent]).toEqual([true, g.PiaynLib.requestErrorText("compacting", "busy")]);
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

  test("the meter: hidden with no session or state; the totals, the bar, the level and the tooltip", async () => {
    expect($("meter").hidden).toBe(true);
    await session({ state: { items: [], usage: { ...USAGE, context: 183_616 } } });
    const v = g.PiaynLib.meterView({ ...USAGE, context: 183_616 });
    expect([$("meter").hidden, $("meter-tokens").textContent, $("meter-ctx").hidden, $("meter-pct").textContent, $("meter-fill").getAttribute("stroke-dasharray"), $("meter").dataset.level, $("meter").title])
      .toEqual([false, v.short, false, v.pctText, `${v.pct} 100`, "high", `${v.title}\n${tt("meter.clickDetail")}`]);
    await session({ state: { items: [], usage: { ...USAGE, contextWindow: 0, compactAt: 0, compactBackgroundAt: 0 } } });
    expect([$("meter").hidden, $("meter-ctx").hidden]).toEqual([false, true]);
    await session({ sid: null, state: null });
    expect($("meter").hidden).toBe(true);
  });

  test("the panel: opened from a button (Stage 9.9a: the overview's Details; again: closes it, the focus back there); its rows open their parts with the focus kept; Esc, outside, a failed read", async () => {
    let gate: (v: unknown) => void = () => {};
    page.answers["/api/sessions/1/context"] = () => new Promise((r) => { gate = r; });
    await session({ state: { items: [], usage: USAGE } });
    await openP();
    expect([$("cxp").hidden, page.occasions, page.layers, document.activeElement === $("cxp-box"), page.gets]).toEqual([false, ["open:overlay"], ["cxp"], true, ["/api/sessions/1/context"]]);
    expect($("cxp-box").querySelector(".cxp-msg")!.textContent).toBe(tt("cxp.loading"));
    await within(() => gate(B));
    expect([...$("cxp-box").querySelectorAll(".cxp-rows > .cxp-row .cxp-sw")].map((n) => n.className.replace(/.*cxp-c-/, ""))).toEqual(["system", "tools", "messages", "results"]);
    expect($("cxp-box").querySelectorAll("svg.cxp-bar .cxp-mark").length).toBe(2);
    expect($("cxp-usage").hidden).toBe(false);
    const row = $("cxp-box").querySelector<HTMLElement>('button.cxp-row[data-kind="results"]')!;
    row.focus();
    await click(row);
    expect([row.getAttribute("aria-expanded"), row.nextElementSibling!.className, document.activeElement === row]).toEqual(["true", "cxp-sub", true]);
    expect([...$("cxp-box").querySelectorAll(".cxp-item")].map((n) => [n.tagName, n.getAttribute("data-eid")])).toEqual([["BUTTON", "14"], ["DIV", null]]);
    await key(row, "Escape", { isComposing: true });
    expect($("cxp").hidden).toBe(false);
    await key(row, "Escape");
    expect([$("cxp").hidden, page.layers, document.activeElement === $("opener")]).toEqual([true, [], true]);
    // a second click closes it; a pointer down outside closes it
    page.answers["/api/sessions/1/context"] = Object.assign(new Error("gone"), { code: "not_found" });
    await openP();
    expect($("cxp-box").querySelector(".cxp-error")!.textContent).toBe(tt("cxp.failed", { error: g.PiaynLib.requestErrorText("not_found", "gone") }));
    await openP();
    expect([$("cxp").hidden, document.activeElement === $("opener")]).toEqual([true, true]);
    await openP();
    await within(() => fireEvent.pointerDown($("elsewhere")));
    expect($("cxp").hidden).toBe(true);
    // a session opened or closed closes it
    await openP();
    await within(() => App.emit("sessionOpen", "2"));
    expect($("cxp").hidden).toBe(true);
  });

  test("the panel's buttons: compact / new context / instructions in the dialog (the panel closed); a tool output's card shown and marked", async () => {
    page.answers["/api/sessions/1/context"] = B;
    await session({ state: { items: [], usage: USAGE } });
    for (const [act, title] of [["compact", tt("ctx.compactTitle", { title: "S1" })], ["reset", tt("ctx.resetTitle", { title: "S1" })]] as const) {
      await openP();
      await click($("cxp-box").querySelector(`[data-act="${act}"]`)!);
      expect([$("cxp").hidden, shown(), $("cx-title").textContent]).toEqual([true, true, title]);
      await within(() => D.closeCtxDialog());
    }
    // the card in the log: its group revealed and unfolded, scrolled to, marked, focused
    const card = document.createElement("details");
    Object.assign(card.dataset, { eid: "14", itype: "tool" });
    (card as any).__item = { id: "c1", name: "bash" };
    card.innerHTML = "<summary>bash</summary>";
    (card as any).scrollIntoView = () => {};
    $("log").append(card);
    await openP();
    await click($("cxp-box").querySelector("button.cxp-item")!);
    expect([$("cxp").hidden, card.dataset.cxpHit, card.open, page.revealed, page.unfolded, page.landed, document.activeElement === card.querySelector("summary")]).toEqual([true, "1", true, [14], 1, 1, true]);
    // not in the log (and no earlier history to load): said
    card.remove();
    await within(() => P.cxpJump("1", 14, "c1"));
    expect(page.notices.at(-1)).toEqual([tt("cxp.notShown"), "info"]);
  });
});
