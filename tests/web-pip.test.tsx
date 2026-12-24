// related: whole-tree web/features/
// The PiP panel as React (Stage 3.3i, D99; 3.4o–3.4q, 3.5f, 3.6b, 4.7z, 4.8g, 4.9d, 5.0r–5.0u, 5.6n, 7.9a; React since
// Stage 8.3a, D419): web/features/pip in happy-dom with a fake api and a fake vanilla side (what public/app.d/bridge.js
// lends: the hub's App.on / onSse / overlay / auxStream / command, the back stack, the upload queue and its chips, the
// composer's quotes, the model list, PiP's log rows of app.d/pip-rows.js). Replaces tests/ui-pip.test.ts's source checks
// and fake-DOM runs of app.d/pip.js (registrations and orders, the isolation from the main view, images, Send to PiP,
// the chips going with a send, PiP's model and context, the images' flow, "via PiP", the compactions), tests/
// ui-pip-window.test.ts's (the stylesheet sink, the wiring, the geometry run on a fake DOM, 4.8g's resize) and tests/
// ui-stale-answers.test.ts's GET /api/pip races. tests/e2e.d/pip.ts drives the panel in Chrome.
// Run: bun test tests/web-pip.test.tsx
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { webLibFiles } from "./helpers/web-lib.ts";
import { STATIC_ASSETS } from "../src/static.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent, render } = W;
const I18N = W.I18N;
const T = (k: string, p?: Record<string, unknown>) => I18N.t(k, p);
const L = W.lib;

// ---- the page and the vanilla side, before the feature loads (its top level registers and reads the stored keys)
const rec = {
  hooks: [] as [string, number, (...a: any[]) => any][], sse: [] as [string, string, number, (ev: any) => any][],
  overlays: [] as [string, () => void, Record<string, number>][], aux: [] as [string, any][], commands: [] as [string, (arg: string) => any][],
  syncHash: 0, opened: [] as string[], closedAux: [] as string[], stack: [] as string[], stackClose: new Map<string, () => void>(), focused: [] as unknown[],
  occasions: [] as string[], drawer: [] as boolean[], enqueued: [] as [string, any][], resize: [] as (() => void)[],
  confirm: true, ctxDialog: null as any, emitted: [] as unknown[][],
};
const V: Record<string, any> = {
  on: (name: string, fn: (...a: any[]) => any, order: number) => rec.hooks.push([name, order, fn]),
  onSse: (event: string, fn: (ev: any) => any, o: { stream: string; order: number }) => rec.sse.push([event, o.stream, o.order, fn]),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => rec.overlays.push([name, o.close, o.closeOn]),
  auxStream: (kind: string, h: any) => rec.aux.push([kind, h]),
  command: (name: string, f: (arg: string) => any) => rec.commands.push([name, f]),
  openAux: (kind: string, id: string) => { rec.opened.push(`${kind}:${id}`); return { kind, id, close: () => rec.closedAux.push(id) }; },
  backStack: { open: (k: string, close: () => void) => { rec.stack.push(k); rec.stackClose.set(k, close); }, close: async (k: string) => { rec.stack = rec.stack.filter((x) => x !== k); }, has: (k: string) => rec.stack.includes(k) },
  focusBack: (n: HTMLElement | null) => { rec.focused.push(n); n?.focus(); return !!n; },
  closeOverlays: (o: string) => rec.occasions.push(o), setDrawer: (open: boolean) => rec.drawer.push(open), leaveSettings: () => {},
  syncHash: () => { rec.syncHash++; }, emit: (...a: unknown[]) => rec.emitted.push(a), unknownBusy: () => {}, currentSession: () => "12",
  extEventBody: (ev: { data: string }) => JSON.parse(ev.data), listEvents: 0, lastActivity: null, busyMode: "steer", uuid: () => "u", uploadMax: 100,
  nextAttKey: (() => { let k = 0; return () => ++k; })(),
  enqueueUpload: (sid: string, a: any) => rec.enqueued.push([sid, a]), // (the chips: the composer's AttChip since Stage 8.7b, tests/web-attachments.test.tsx)
  confirmDanger: async () => rec.confirm, openCtxDialog: (o: any) => { rec.ctxDialog = o; }, cxMax: { compact: 8000 },
  modelRows: [] as any[], favoritesState: [], meDefault: null, meSeq: 1, modelsLoading: null, loadModels: () => Promise.resolve(),
  onViewportResize: (f: () => void) => rec.resize.push(f), pickerOpen: () => false,
  // (Stage 8.4a) every answer's renderer: the rows themselves are web/ui/pip-rows.tsx (tests/web-peek.test.tsx)
};
await standInPage(V);
const topbar = document.createElement("header"), pill = document.createElement("span"), app = document.createElement("div"), form = document.createElement("form"), title = document.createElement("h1");
topbar.className = "topbar";
pill.className = "status-pill";
app.id = "app";
form.id = "form";
title.id = "title";
title.textContent = "The build";
topbar.append(pill);
document.body.append(topbar, app, form, title);
// stored from before: PiP's id with the route on it, 3.4n's stepped size, a tab's 5.0u quote
localStorage.setItem("piayn.pip.id", "17");
localStorage.setItem("piayn.pip.size", '{"w":7,"h":8}');
sessionStorage.setItem("piayn.pip.quote", JSON.stringify({ sid: "5", title: "t", text: "old one" }));
location.hash = "#17";
const loadedAt = { open: "", geo: "", size: "", quotes: "", oldQuote: "" as string | null };
await import("../web/features/pip/index.ts");
// (Stage 8.9h, D438) the button's and the panel's parts (their own hosts .pip-btn-slot, .pip-host), drawn for the whole
// file (the panel stays drawn after it closed, as in the page)
const { partsOf } = await import("../web/core/places.tsx");
await W.partsKept("topbar.beforeStatus", topbar);
await W.partsKept("app.end", app);
Object.assign(loadedAt, { open: sessionStorage.getItem("piayn.pip.open"), geo: localStorage.getItem("piayn.pip.geo"), size: localStorage.getItem("piayn.pip.size"), quotes: localStorage.getItem("piayn.pip.quotes"), oldQuote: sessionStorage.getItem("piayn.pip.quote") });
const P = await import("../web/features/pip/store.ts");
const A = await import("../web/features/pip/actions.ts");
const G = await import("../web/features/pip/geo.ts");
const Q = await import("../web/features/quote-reply/store.ts");
const { pageStores } = await import("../web/core/stores.ts");
const { list: slotParts } = await import("../web/core/slots.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");

/** The fake api: GETs from `get` by path, POSTs recorded and answered by `post` (an Error: thrown). */
function api(get: Record<string, unknown> = {}, post: (path: string, body: any) => unknown = () => ({})) {
  const posts: [string, any][] = [], gets: string[] = [];
  setApi(async (path, init) => {
    if (init?.method === "POST") { const body = init.body ? JSON.parse(String(init.body)) : null; posts.push([path, body]); const a = await post(path, body); if (a instanceof Error) throw a; return a; }
    gets.push(path);
    const a = typeof get[path] === "function" ? (get[path] as () => unknown)() : get[path];
    if (a instanceof Error) throw a;
    if (a === undefined) throw new Error("HTTP 404");
    return a;
  });
  return { posts, gets };
}
const media = (sheet: boolean) => { (globalThis as any).matchMedia = (q: string) => ({ matches: sheet && q === "(max-width: 899px)", media: q, addEventListener() {}, removeEventListener() {} }); };
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const err = () => { const e = P.pipStore.getState().err; return e ? [e.kind, e.kind ? "status" : "alert", e.fn()] : null; };

/** A fresh start: closed, PiP on with id 17, nothing stored, the window form. */
async function fresh(now: Partial<{ enabled: boolean; id: string | null; busy: boolean }> = {}) {
  await act(async () => { if (P.pipStore.getState().shown) await P.closePip(false); P.resetPip(); });
  localStorage.clear();
  sessionStorage.clear();
  media(false);
  V.modelRows = [];
  V.meSeq = 1;
  Object.assign(rec, { opened: [], closedAux: [], stack: [], occasions: [], drawer: [], enqueued: [], focused: [], emitted: [], confirm: true, ctxDialog: null });
  Q.resetQuotes();
  Q.qrSet("12", ["a", "b"]); // (the composer's quotes: web/features/quote-reply since Stage 8.6j)
  await act(async () => { pageStores().session.setState({ sid: "12" }); });
  await act(async () => { P.pipStore.setState({ now: { enabled: true, id: "17", busy: false, ...now }, quotes: [] }); });
}
/** Opens the panel (its lazy chunk drawn). */
async function open(o?: { focus?: boolean }) {
  await act(async () => { await P.openPip(o); });
  await waitFor(() => expect($("pip").hidden).toBe(false));
}

/** In a describe whose steps drive the store directly (no events): the islands drawn meanwhile are not waited for (React's act warnings off). */
function storeDriven() {
  beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false; });
  afterAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
}

describe("registrations and the load (index.ts)", () => {
  test("the hooks a vanilla host calls, the SSE handlers, the overlays' occasions, the aux kind, /pip: the orders as before; no relocalize", async () => {
    expect(slotParts("quoteOffer").concat(slotParts("quoteStrips")).map((c) => `${c.id} ${c.order}`)).toEqual(["pip 4", "pip 13"]); // (Stage 8.6j: the composer's quotes' slots)
    expect(rec.hooks.map(([n, o]) => `${n} ${o}`)).toEqual(["notAPage 41", "sessionOpen 34", "sessionForget 54", "sessionForget 83", "launcher 46", "sessionMenu 53", "sessionMenu 56", "userCard 54"]); // (53: the top bar's ⋯ PiP window, Stage 9.9a3)
    expect(rec.sse.map(([e, s, o]) => [e, s, o])).toEqual([["open", "both", 94], ["extensions", "both", 104], ["sessions", "both", 114]]);
    const ov = Object.fromEntries(rec.overlays.map(([n, , c]) => [n, c]));
    expect(ov).toEqual({ pip: { login: 64, settings: 34, "open:settings": 44 }, "pip-model": { "open:overlay": 14, "open:menu": 14, "open:launcher": 34 }, "pip-route": { hashchange: 24 } }); // (no hashchange for the panel: the window stays while sessions change)
    expect([rec.aux.map(([k]) => k), rec.commands.map(([n]) => n)]).toEqual([["pip"], ["pip"]]);
    // the header button's place before the status pill; the panel's inside #app (a modal's #app.inert covers it): their
    // own hosts (Stage 8.9h: parts of places topbar.beforeStatus and app.end); the button is the lazy Host.tsx's (Stage
    // 12.1e): drawn once its chunk is here
    await waitFor(() => expect($("pip-btn")).not.toBeNull());
    expect([partsOf("topbar.beforeStatus").length, partsOf("app.end").length, $("pip-btn").parentElement?.className, app.lastElementChild?.className]).toEqual([1, 1, "pip-btn-slot", "pip-host"]);
  });

  test("the load: #<PiP's id> as stored drops the route (syncHash) and asks for the panel; 3.4n's size and a tab's old quote moved once", () => {
    expect([rec.syncHash, loadedAt.open]).toEqual([1, "1"]);
    expect([loadedAt.geo, loadedAt.size]).toEqual(['{"w":600,"h":680}', null]);
    expect([JSON.parse(loadedAt.quotes!), loadedAt.oldQuote]).toEqual([[{ sid: "5", title: "t", text: "old one" }], null]);
  });

  test("the button: hidden while off; its label and dot follow the panel and PiP's work; it toggles the panel", async () => {
    await fresh({ enabled: false });
    await waitFor(() => expect($("pip-btn")?.hidden).toBe(true)); // (the lazy Host.tsx drew it, Stage 12.1e)
    await act(async () => { P.pipStore.setState({ now: { enabled: true, id: "17", busy: true } }); });
    const b = $("pip-btn");
    expect([b.hidden, b.dataset.state, b.getAttribute("aria-expanded"), b.title]).toEqual([false, "busy", "false", `${T("pip.open")} · ${T("pip.working")}`]);
    await act(async () => { P.pipStore.setState({ now: { enabled: true, id: "17", busy: false, endedAt: 5 } }); });
    expect([b.dataset.state, b.getAttribute("aria-label")]).toEqual(["unread", `${T("pip.open")} · ${T("pip.unread")}`]);
    // #pip is there (closed) before the panel's chunk ever drew: a step that reads it finds it hidden
    expect($("pip").hidden).toBe(true);
    b.focus();
    await act(async () => { b.click(); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    expect([b.getAttribute("aria-expanded"), b.dataset.state, localStorage.getItem("piayn.pip.seen")]).toEqual(["true", undefined, "5"]); // (seen once shown)
    await act(async () => { b.click(); });
    expect([$("pip").hidden, document.activeElement === b]).toEqual([true, true]);
  });
});

describe("the panel", () => {
  test("the window: PiP's own aux stream, its states only to the log island; Esc closes it, the focus back, the stream closed", async () => {
    await fresh();
    const { gets } = api({ "/api/sessions/17/model": { model: { provider: "p", modelId: "m" }, thinkingLevel: "off", modelSet: false, state: "ok" } });
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await open();
    expect([$("pip").dataset.form, $("pip").getAttribute("aria-modal"), $("pip-scrim").hidden, rec.stack, rec.occasions]).toEqual(["window", "false", true, [], ["open:overlay"]]);
    expect([rec.opened, document.body.classList.contains("pip-window"), sessionStorage.getItem("piayn.pip.open"), document.activeElement === $("pip-text")]).toEqual([["pip:17"], true, "1", true]);
    // the stream's state: the log draws its rows (an answer through the page's renderer, no folder), the state line and
    // Stop follow; PiP's model is read
    const [, handlers] = rec.aux[0]!;
    expect($("pip-log").textContent).toBe(T("pip.loading"));
    await act(async () => { handlers.state({ busy: true, items: [{ type: "assistant", text: "**hi**", at: 5 }], model: "p/m", thinking: "off" }, { id: "17" }); });
    expect([[...$("pip-log").children].map((n) => n.className), $("pip-log").querySelector(".pip-answer strong")?.textContent]).toEqual([["pip-msg pip-answer", "pip-working"], "hi"]);
    expect([$("pip-state").textContent, $("pip-stop").hidden, gets]).toEqual([T("status.working"), false, ["/api/sessions/17/model"]]);
    // (Stage 13.3f) a code block's own words follow a language switch; #12 is linked again
    await act(async () => { handlers.state({ busy: true, items: [{ type: "assistant", text: `see #12\n\n\`\`\`js\n${"x;\n".repeat(60)}\`\`\``, at: 5 }], model: "p/m", thinking: "off" }, { id: "17" }); });
    const words = () => ["cb-copy", "cb-fold", "pip-ref"].map((k) => $("pip-log").querySelector(`.pip-md .${k}`)!.textContent), was = I18N.locale(), here = words();
    try {
      await act(async () => { I18N.setLocale(was === "en" ? "ko" : "en", { persist: false }); });
      expect([words()[0], words()[1] === here[1], words()[2]]).toEqual([T("code.copy"), false, "#12"]);
    } finally { await act(async () => { I18N.setLocale(was, { persist: false }); }); }
    expect(words()).toEqual(here);
    await act(async () => { handlers.state({ busy: false, items: [] }, { id: "99" }); }); // (another id's: not PiP's now)
    expect($("pip-stop").hidden).toBe(false);
    await act(async () => { handlers.down(); });
    expect($("pip-state").textContent).toBe(T("status.reconnecting"));
    // Esc: closed, never the page's (stopped at the panel), the focus back to what opened it
    let reached = 0;
    const onWin = () => { reached++; };
    addEventListener("keydown", onWin);
    await act(async () => { fireEvent.keyDown($("pip-text"), { key: "Escape" }); });
    removeEventListener("keydown", onWin);
    expect([$("pip").hidden, reached, document.activeElement === opener, rec.closedAux, document.body.classList.contains("pip-window"), sessionStorage.getItem("piayn.pip.open")]).toEqual([true, 0, true, ["17"], false, null]);
  });

  test("the sheet (below 900px): a Back layer, its scrim, the drawer closed; Back closes it; a width change closes it", async () => {
    await fresh();
    api({});
    media(true);
    document.body.classList.add("drawer-open");
    await open();
    document.body.classList.remove("drawer-open");
    expect([$("pip").dataset.form, $("pip").getAttribute("aria-modal"), $("pip-scrim").hidden, rec.stack, rec.drawer]).toEqual(["sheet", "true", false, ["pip"], [false]]);
    await act(async () => { rec.stackClose.get("pip")!(); }); // (Back)
    expect([$("pip").hidden, $("pip-scrim").hidden, rec.stack]).toEqual([true, true, []]);
    await open();
    await act(async () => { $("pip-scrim").click(); });
    expect($("pip").hidden).toBe(true);
    await open();
    media(false);
    await act(async () => { P.formChanged(); });
    expect($("pip").hidden).toBe(true);
  });

  test("the line under the log: an error is an alert, an outcome a status; shown again with the same words after a hand hid it", async () => {
    await fresh();
    api({});
    await open();
    await act(async () => { P.setErr(() => T("ctx.nothing"), "info"); });
    const e = $("pip-err");
    expect([e.hidden, e.dataset.kind, e.getAttribute("role"), e.textContent]).toEqual([false, "info", "status", T("ctx.nothing")]);
    e.hidden = true;
    await act(async () => { P.setErr(null); P.setErr(() => T("ctx.nothing"), "info"); });
    expect(e.hidden).toBe(false);
    await act(async () => { P.setErr(() => "boom"); });
    expect([e.dataset.kind, e.getAttribute("role"), e.textContent]).toEqual([undefined, "alert", "boom"]);
    // images only (a drag enters each child): set once while it shows
    await act(async () => { A.imagesOnly(); });
    const first = P.pipStore.getState().err;
    await act(async () => { A.imagesOnly(); });
    expect([P.pipStore.getState().err === first, e.textContent]).toEqual([true, T("pip.imagesOnly")]);
  });

  test("a dragged file: an image's is taken (the drop effect copy, the panel marked), another's refused with the line; never the composer's", async () => {
    await fresh();
    api({});
    await open();
    let bubbled = 0;
    const onWin = () => { bubbled++; };
    addEventListener("dragover", onWin);
    const dt = (types: string[]) => ({ types: ["Files"], items: types.map((type) => ({ kind: "file", type })), files: [], dropEffect: "" });
    const img = dt(["image/png"]);
    const drag = (type: string, dt: object) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, "dataTransfer", { value: dt }); $("pip-log").dispatchEvent(e); };
    await act(async () => { drag("dragover", img); });
    expect([img.dropEffect, $("pip").classList.contains("pip-drop"), bubbled]).toEqual(["copy", true, 0]);
    const txt = dt(["text/plain"]);
    await act(async () => { drag("dragenter", txt); });
    expect([txt.dropEffect, err()]).toEqual(["none", ["info", "status", T("pip.imagesOnly")]]);
    removeEventListener("dragover", onWin);
  });

  test("the box: Enter is a new line, ⌘/Ctrl+Enter sends (busy mode), a suggestion fills it; Start fresh asks first; Stop", async () => {
    await fresh();
    const { posts } = api({}, (path) => (path.endsWith("/messages") ? { ok: true } : {}));
    await open();
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "hello" } }); });
    expect(localStorage.getItem("piayn.pip.draft")).toBe("hello");
    await act(async () => { fireEvent.keyDown($("pip-text"), { key: "Enter" }); });
    expect(posts).toEqual([]);
    await act(async () => { fireEvent.keyDown($("pip-text"), { key: "Enter", ctrlKey: true }); });
    await flush();
    expect(posts).toEqual([["/api/sessions/17/messages", { text: "hello", whenBusy: "steer", requestId: "u" }]]);
    expect([($("pip-text") as HTMLTextAreaElement).value, localStorage.getItem("piayn.pip.draft"), ($("pip-send") as HTMLButtonElement).disabled]).toEqual(["", null, true]);
    await act(async () => { A.suggest("from a suggestion"); });
    expect([($("pip-text") as HTMLTextAreaElement).value, document.activeElement === $("pip-text")]).toEqual(["from a suggestion", true]);
    rec.confirm = false;
    await act(async () => { $("pip-fresh").click(); });
    await flush();
    expect(posts.length).toBe(1);
    rec.confirm = true;
    await act(async () => { $("pip-fresh").click(); });
    await flush();
    expect(posts.at(-1)).toEqual(["/api/sessions/17/reset", {}]);
    await act(async () => { $("pip-stop").click(); });
    await flush();
    expect(posts.at(-1)![0]).toBe("/api/sessions/17/abort");
  });

  test("(4.9d) the box holds still while its words go: read-only, the form marked; words a session's ⋯ added meanwhile stay", async () => {
    await fresh();
    let release: (v: unknown) => void = () => {};
    api({}, () => new Promise((r) => { release = r; }));
    await open();
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "pip words" } }); });
    let going: Promise<boolean> = Promise.resolve(false);
    await act(async () => { going = A.send(); });
    expect([($("pip-text") as HTMLTextAreaElement).readOnly, $("pip-form").hasAttribute("data-sending"), P.pipStore.getState().sending]).toEqual([true, true, true]);
    await act(async () => { await A.askAbout({ id: "30" }); });
    await act(async () => { release({ ok: true }); await going; });
    expect([($("pip-text") as HTMLTextAreaElement).value, ($("pip-text") as HTMLTextAreaElement).readOnly, $("pip-form").hasAttribute("data-sending")]).toEqual(["#30", false, false]);
  });
});

describe("images for PiP (Stage 3.5f, D118) and the send", () => {
  test("the upload queue (4 at most, others a line), the chips, the send carries the uploaded ones; ✕ while going does nothing; quotes go first", async () => {
    await fresh();
    let answer: any = { images: { sent: 1, skipped: 0 } };
    const { posts } = api({ "/api/sessions/17/model": { model: { provider: "p", modelId: "m" }, vision: false } }, () => answer);
    await open();
    await act(async () => { await A.modelLoad(); });
    expect($("pip-attach").title).toBe(T("pip.attachNoVision"));
    const file = (name: string, type: string, size = 10) => new File(["x".repeat(size)], name, { type });
    await act(async () => { await A.addFiles([file("a.txt", "text/plain")], false); });
    expect([err()![2], rec.enqueued.length, $("pip-atts").hidden]).toEqual([T("pip.imagesOnly"), 0, true]);
    await act(async () => { await A.addFiles([file("a.png", "image/png"), file("b.jpg", "image/jpeg"), file("big.png", "image/png", 1000), file("c.gif", "image/gif"), file("d.webp", "image/webp")], false); });
    expect(err()![2]).toBe(T("pip.maxImages", { max: 4 }));
    expect(rec.enqueued.map(([sid, a]) => [sid, a.uploadName])).toEqual([["17", "a.png"], ["17", "b.jpg"], ["17", "c.gif"]]); // (big.png: over uploadMax, an error chip)
    expect(A.atts.map((a) => [a.display, a.status, a.code])).toEqual([["a.png", "reading", undefined], ["b.jpg", "reading", undefined], ["big.png", "error", "too_large"], ["c.gif", "reading", undefined]]);
    expect([$("pip-atts").hidden, $("pip-atts").children.length]).toEqual([false, 4]);
    // a send while one uploads or one failed: a line, nothing posted
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "look" } }); });
    expect([await A.send(), err()![2], posts.length]).toEqual([false, T("send.waitUpload"), 0]);
    for (const a of A.atts) if (a.status === "reading") Object.assign(a, { status: "done", name: a.uploadName, image: true, size: 70 });
    expect([await A.send(), err()![2], posts.length]).toEqual([false, T("send.fixFailed"), 0]);
    // a tick that changes no chip's status re-attaches none; the failed one's ✕ takes it off
    await act(async () => { A.attsTick(); });
    const kids = [...$("pip-atts").children];
    await act(async () => { A.attsTick(); });
    expect([...$("pip-atts").children].every((c, i) => c === kids[i])).toBe(true);
    const big = A.atts[2], chipOf = (i: number) => $("pip-atts").children[i] as HTMLElement;
    await act(async () => { (chipOf(2).lastElementChild as HTMLButtonElement).click(); });
    expect([A.atts.includes(big), big.removed, $("pip-atts").children.length]).toEqual([false, true, 3]);
    // the send: the text and the uploaded ones; they leave the chips; a model that sees none: the line
    answer = { images: { sent: 0, skipped: 3 } };
    let ok = false;
    await act(async () => { ok = await A.send(); });
    expect(ok).toBe(true);
    expect(posts.at(-1)).toEqual(["/api/sessions/17/messages", { text: "look", whenBusy: "steer", requestId: "u", attachments: [{ name: "a.png", display: "a.png" }, { name: "b.jpg", display: "b.jpg" }, { name: "c.gif", display: "c.gif" }] }]);
    expect([A.atts.length, $("pip-atts").hidden, err()![2]]).toEqual([0, true, T("pip.imagesSkipped")]);
    // "/pip <text>" (textIn) never takes the chips; a pasted one is named by pasteName
    await act(async () => { await A.addFiles([file("image.png", "image/png")], true); });
    expect(A.atts[0].uploadName.startsWith("paste-")).toBe(true);
    Object.assign(A.atts[0], { status: "done", name: "p.png", image: true });
    await act(async () => { await A.send("from the command"); });
    expect([posts.at(-1)![1].attachments, A.atts.length]).toEqual([undefined, 1]);
    // (5.0r) while a send carries a chip its ✕ does nothing (dimmed); once that send failed, the ✕ removes it
    let fail: (e: Error) => void = () => {};
    answer = new Promise((_, rej) => { fail = rej; });
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "hold" } }); });
    let held: Promise<boolean> = Promise.resolve(true);
    await act(async () => { held = A.send(); });
    const y = A.atts[0];
    expect(chipOf(0).hasAttribute("data-going")).toBe(true);
    await act(async () => { (chipOf(0).lastElementChild as HTMLButtonElement).click(); });
    expect([A.atts.includes(y), y.removed]).toEqual([true, undefined]);
    await act(async () => { fail(Object.assign(new Error("x"), { code: "boom" })); expect(await held).toBe(false); });
    await act(async () => { (chipOf(0).lastElementChild as HTMLButtonElement).click(); });
    expect([A.atts.includes(y), y.removed]).toEqual([false, true]);
    // (5.0u; 5.6n) quotes over the box: the box's message goes with them first and about their sessions; alone nothing;
    // once taken the sent ones go; a quoted session deleted elsewhere meanwhile: the line names it, the quotes stay
    answer = { images: { sent: 0, skipped: 0 } };
    const q1 = { sid: "12", title: "the build", text: "it failed" }, q2 = { sid: "13", title: "", text: "and this" };
    await act(async () => { A.quotesSet([q1, q2]); });
    expect([...$("pip").querySelectorAll(".pip-quote .qr-from, .pip-quote .qr-strip")].map((n) => [n.className, n.className === "qr-strip" ? `${n.querySelector(".qr-text")!.textContent}|${n.querySelector("button")!.disabled}` : n.textContent])).toEqual([["qr-from", T("pip.quoteFrom", { id: "12", title: "the build" })], ["qr-strip", "it failed|false"], ["qr-from", T("pip.quoteFrom", { id: "13", title: T("session.new") })], ["qr-strip", "and this|false"]]);
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "" } }); });
    const n = posts.length;
    expect([await A.send(), posts.length]).toEqual([false, n]);
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "why?" } }); });
    await act(async () => { await A.send(); });
    expect([posts.at(-1)![1].text, posts.at(-1)![1].about, P.pipStore.getState().quotes]).toEqual(["> it failed\n\n> and this\n\nwhy?", { sessions: ["12", "13"] }, []]);
    expect(localStorage.getItem("piayn.pip.quotes")).toBeNull();
    await act(async () => { A.quotesSet([q1]); fireEvent.change($("pip-text"), { target: { value: "still?" } }); });
    answer = Object.assign(new Error("no such session"), { code: "no_such_session", params: { session: "12" } });
    expect(await A.send()).toBe(false);
    expect([err()![2], P.pipStore.getState().quotes]).toEqual([T("pip.quoteGone", { session: "12" }), [q1]]);
    // PiP changed: every chip called off and gone
    await act(async () => { await A.addFiles([file("z.png", "image/png")], false); });
    const z = A.atts.at(-1);
    await act(async () => { A.attsClear(); });
    expect([z.removed, A.atts.length, $("pip-atts").hidden]).toEqual([true, 0, true]);
  });
});

describe("PiP's model (Stage 3.4o, D110; 3.5r; 7.9a)", () => {
  const ROWS = [{ provider: "p", providerName: "P", id: "m", name: "Em", reasoning: true, thinkingLevels: ["off", "low", "high"] }, { provider: "p", providerName: "P", id: "n", name: "En", reasoning: false, thinkingLevels: ["off"] }];
  const MANY = [...ROWS, ...Array.from({ length: 9 }, (_, i) => ({ provider: "e2e-many", providerName: "Many", id: `many-${i}`, name: `Many ${i}`, reasoning: false, thinkingLevels: ["off"] }))];
  let model: any;
  async function panel(rows: any[]) {
    await fresh();
    V.modelRows = rows;
    model = { model: { provider: "p", modelId: "m" }, thinkingLevel: "low", modelSet: false, state: "ok" };
    const io = api({ "/api/sessions/17/model": () => model }, (_p, body) => { model = { ...model, modelSet: !body.follow, ...(body.thinkingLevel ? { thinkingLevel: body.thinkingLevel } : {}), ...(body.modelId ? { model: { provider: body.provider, modelId: body.modelId } } : {}) }; return model; });
    await open();
    await act(async () => { rec.aux[0]![1].state({ busy: false, items: [], model: "p/m", thinking: "low" }, { id: "17" }); });
    await flush();
    return io;
  }

  test("the chip: PiP's model and level, following the default; its menu inside the panel: a level, Follow the default, Esc and a click outside close only the menu", async () => {
    const { posts } = await panel(ROWS);
    const chip = $("pip-model");
    expect([chip.hidden, chip.title, chip.classList.contains("own"), chip.querySelector(".pip-model-lv")!.textContent]).toEqual([false, `${T("pip.model", { model: "p/m" })} · ${T("model.following")}`, false, "low"]);
    await act(async () => { chip.click(); });
    expect([$("pip-model-menu").hidden, chip.getAttribute("aria-expanded"), rec.occasions.at(-1)]).toEqual([false, "true", "open:menu"]);
    const opts = () => [...$("pip-model-list").querySelectorAll<HTMLElement>(".pip-model-opt")];
    expect(opts().map((o) => [o.dataset.follow ?? o.dataset.key, o.getAttribute("aria-selected")])).toEqual([["1", "true"], ["p/m", "false"], ["p/n", "false"]]);
    expect(document.activeElement).toBe(opts()[0]!); // (8 models or fewer: no search; the chosen option)
    await act(async () => { fireEvent.keyDown(opts()[0]!, { key: "ArrowDown" }); });
    expect(document.activeElement).toBe(opts()[1]!);
    // a level of the model PiP uses: its own model at that level, the menu stays
    await act(async () => { ($("pip-model-list").querySelector('.pip-model-level[data-level="high"]') as HTMLElement).click(); });
    await flush();
    expect([posts.at(-1), $("pip-model-menu").hidden, chip.classList.contains("own")]).toEqual([["/api/sessions/17/model", { provider: "p", modelId: "m", thinkingLevel: "high" }], false, true]);
    // Esc in the menu: the menu only (the panel stays), the focus on the chip
    await act(async () => { fireEvent.keyDown(opts()[1]!, { key: "Escape" }); });
    expect([$("pip-model-menu").hidden, $("pip").hidden, document.activeElement === chip]).toEqual([true, false, true]);
    // a press outside the menu closes it
    await act(async () => { chip.click(); });
    await act(async () => { $("pip-title").dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect([$("pip-model-menu").hidden, $("pip").hidden]).toEqual([true, false]);
    // Follow the default: the menu closes, PiP follows again
    await act(async () => { chip.click(); });
    await act(async () => { opts()[0]!.click(); });
    await flush();
    expect([posts.at(-1), $("pip-model-menu").hidden, chip.classList.contains("own"), document.activeElement === chip]).toEqual([["/api/sessions/17/model", { follow: true }], true, false, true]);
    // the "pip-model" overlay: another menu opening closes it
    await act(async () => { chip.click(); });
    await act(async () => { rec.overlays.find(([n]) => n === "pip-model")![1](); });
    expect($("pip-model-menu").hidden).toBe(true);
  });

  test("(3.5r) more than 8 models: the search shown and focused, no match, Esc clears it then closes the menu, Enter picks the first model", async () => {
    const { posts } = await panel(MANY);
    await act(async () => { $("pip-model").click(); });
    const q = $("pip-model-q") as HTMLInputElement;
    expect([(q.parentElement as HTMLElement).hidden, document.activeElement === q]).toEqual([false, true]);
    await act(async () => { fireEvent.change(q, { target: { value: "zzz" } }); });
    expect([$("pip-model-list").querySelectorAll(".pip-model-opt").length, $("pip-model-list").querySelector(".pip-model-empty")!.textContent]).toEqual([0, T("model.no_match", { query: "zzz" })]);
    await act(async () => { fireEvent.keyDown(q, { key: "Escape" }); });
    expect([q.value, $("pip-model-menu").hidden, !!$("pip-model-list").querySelector("[data-follow]")]).toEqual(["", false, true]);
    await act(async () => { fireEvent.keyDown(q, { key: "Escape" }); });
    expect([$("pip-model-menu").hidden, $("pip").hidden]).toEqual([true, false]);
    // "many 3" and Enter: that model becomes PiP's own; the menu closed
    await act(async () => { $("pip-model").click(); });
    expect(q.value).toBe(""); // (opened again: the search empty)
    await act(async () => { fireEvent.change(q, { target: { value: "many 3" } }); });
    await act(async () => { fireEvent.keyDown(q, { key: "Enter" }); });
    await flush();
    expect([posts.at(-1), $("pip-model-menu").hidden]).toEqual([["/api/sessions/17/model", { provider: "e2e-many", modelId: "many-3" }], true]);
  });

  test("(7.9a) each /api/me answer (the me store) reads PiP's model again while the panel shows, also when its signature looks the same", async () => {
    const { gets } = await panel(ROWS);
    const stop = P.watchMe(); // (on this test's stores)
    const n = gets.length;
    await act(async () => { stores().me.setState({ me: {} as any }); });
    await flush();
    expect(gets.length).toBe(n); // (the same meSeq: no new answer)
    V.meSeq = 2;
    await act(async () => { stores().me.setState({ me: {} as any }); });
    await flush();
    expect(gets.slice(n).filter((p) => p === "/api/sessions/17/model").length).toBe(1);
    V.meSeq = 3;
    await act(async () => { await P.closePip(false); stores().me.setState({ me: {} as any }); });
    await flush();
    expect(gets.slice(n).filter((p) => p === "/api/sessions/17/model").length).toBe(1); // (closed: nothing)
    stop();
  });
});

describe("PiP's context (Stage 3.4p, D110): the meter, the dialog, the compactions", () => {
  storeDriven();
  test("the meter opens the context dialog on PiP's own /compact; \"/compact\" in the box sends nothing to PiP", async () => {
    await fresh();
    const { posts } = api({}, (path) => (path.endsWith("/compact") ? { ok: true, outcome: "nothing" } : {}));
    await open();
    await act(async () => { rec.aux[0]![1].state({ busy: false, items: [], usage: { input: 900, output: 100, context: 1000, contextWindow: 200000 } }, { id: "17" }); });
    const m = $("pip-meter");
    const v = L.meterView({ input: 900, output: 100, context: 1000, contextWindow: 200000 });
    expect([m.hidden, m.getAttribute("aria-label")]).toEqual([false, v.pct === null ? T("pip.compact") : `${T("pip.meter", { pct: v.pctText })} · ${T("pip.compact")}`]);
    await act(async () => { m.click(); });
    expect([rec.ctxDialog.title(), rec.ctxDialog.max]).toEqual([T("pip.compactTitle"), 8000]);
    await act(async () => { expect(await rec.ctxDialog.submit("keep the plan")).toBeUndefined(); });
    expect([posts.at(-1), err()]).toEqual([["/api/sessions/17/compact", { instructions: "keep the plan" }], ["info", "status", T("ctx.nothing")]]);
    await act(async () => { fireEvent.change($("pip-text"), { target: { value: "/compact keep this" } }); });
    await act(async () => { await A.send(); });
    expect([posts.at(-1), posts.some(([p]) => p.endsWith("/messages")), ($("pip-text") as HTMLTextAreaElement).value]).toEqual([["/api/sessions/17/compact", { instructions: "keep this" }], false, ""]);
  });

  /** PiP's compactions with an api answering as scripted (compact, stop, the stream's states). */
  async function compactHarness() {
    await fresh({ id: "7" });
    P.pipStore.setState({ shown: { opener: null, sheet: false, focus: false } }); // (the stream's states reach a shown panel)
    const calls: [string, any][] = [], answers: any[] = [];
    setApi(async (url, o) => { calls.push([url, o && o.body ? JSON.parse(String(o.body)) : null]); const a = answers.shift(); if (a instanceof Error) throw a; return (typeof a === "function" ? a() : a) ?? {}; });
    const state = (s: object) => A.streamState({ items: [], ...s }, { id: P.pipStore.getState().now.id! });
    return { calls, answers, state };
  }

  test("each outcome a line (info or error); a summary still running ends from the state; Stop; automatic failures told once", async () => {
    const { calls, answers, state } = await compactHarness();
    state({ busy: false, compacting: false, pipCompact: { taskId: 2, error: "old" } }); // (the first state: learned, not told)
    expect(err()).toBeNull();
    for (const [outcome, key] of [["done", "ctx.compacted"], ["nothing", "ctx.nothing"], ["aborted", "ctx.compactAborted"]] as const) {
      answers.push({ ok: true, outcome });
      expect(await A.compact(outcome === "done" ? "keep the plan" : "  ")).toBeNull();
      expect([outcome, err()]).toEqual([outcome, ["info", "status", T(key)]]);
    }
    const posted = calls.filter((c) => c[1]); // (the first state also read PiP's model: a GET)
    expect(posted.map((c) => c[1])).toEqual([{ instructions: "keep the plan" }, {}, {}]);
    expect(posted.every((c) => c[0] === "/api/sessions/7/compact")).toBe(true);
    state({ compacting: false, pipCompact: { taskId: 5, error: "x" } }); // (an automatic one: told)
    expect(err()).toEqual(["", "alert", T("pip.compactAutoFailed", { error: "x" })]);
    answers.push({ ok: true, outcome: "failed", error: "down" });
    await A.compact("");
    expect(err()).toEqual(["", "alert", T("ctx.compactFailed", { error: "down" })]);
    state({ compacting: false, pipCompact: { taskId: 6, error: "down" } });
    expect(err()![2]).toBe(T("ctx.compactFailed", { error: "down" })); // (not told again)
    // still summarizing: "compacting…", then the state's end says compacted, or its failure
    const started = (task: number) => () => { state({ compacting: true }); return { ok: true, outcome: "started", task }; };
    answers.push(started(9));
    await A.compact("");
    expect(err()).toEqual(["info", "status", T("ctx.compacting")]);
    state({ compacting: false });
    expect(err()).toEqual(["info", "status", T("ctx.compacted")]);
    answers.push(started(11));
    await A.compact("");
    state({ compacting: false, pipCompact: { taskId: 11, error: "no notes" } });
    expect(err()).toEqual(["", "alert", T("ctx.compactFailed", { error: "no notes" })]);
    // Stop: cleared before the abort goes, so the state's end is not "compacted"; the line says cancelled
    answers.push(started(12));
    await A.compact("");
    answers.push({ ok: true });
    await A.stop();
    expect(calls.at(-1)![0]).toBe("/api/sessions/7/abort");
    state({ compacting: false });
    expect(err()).toEqual(["info", "status", T("ctx.compactAborted")]);
    // a request error is returned (the dialog or the box shows it)
    const e = Object.assign(new Error("busy"), { code: "compacting" });
    answers.push(e);
    expect(await A.compact("")).toBe(e);
    expect(err()).toBeNull();
    // a second one while one still summarizes (409): the first stays watched and its end is told
    answers.push(started(13));
    await A.compact("");
    answers.push(e);
    expect(await A.compact("")).toBe(e);
    state({ compacting: false });
    expect(err()).toEqual(["info", "status", T("ctx.compacted")]);
  });

  test("(3.5p) failed before the panel learned anything: the answer's task is learned, so an older failure in the first state is not told twice", async () => {
    const { answers, state } = await compactHarness();
    let release: (v: any) => void = () => {};
    answers.push(() => new Promise((r) => { release = r; }));
    const first = A.compact("");
    state({ compacting: false, pipCompact: { taskId: 4, error: "older" } });
    expect(err()).toBeNull();
    release({ ok: true, outcome: "failed", error: "mine", task: 5 });
    expect(await first).toBeNull();
    expect(err()).toEqual(["", "alert", T("ctx.compactFailed", { error: "mine" })]);
    P.setErr(null);
    state({ compacting: false, pipCompact: { taskId: 5, error: "mine" } });
    expect(err()).toBeNull();
    state({ compacting: false, pipCompact: { taskId: 6, error: "auto" } });
    expect(err()).toEqual(["", "alert", T("pip.compactAutoFailed", { error: "auto" })]);
  });
});

describe("what the server says about PiP (GET /api/pip, events)", () => {
  storeDriven();
  /** GET /api/pip answers held until the step lets each go. */
  function held() {
    const waits: ((v: unknown) => void)[] = [];
    setApi(() => new Promise((r) => waits.push(r)));
    return waits;
  }
  const sessions = (a: object) => { V.lastActivity = a; V.listEvents++; P.onActivity({ data: JSON.stringify(a) }); };

  test("(4.8g) an answer made before a `sessions` event keeps PiP's busy as the event said", async () => {
    await fresh();
    const w = held();
    const r = P.sync();
    sessions({ busy: ["17"], ended: {} });
    w[0]!({ enabled: true, id: "17", busy: false });
    await r;
    expect(P.pipStore.getState().now).toMatchObject({ id: "17", busy: true });
    V.lastActivity = null;
  });

  test("(4.8g) an answer made before the switch went off keeps it off; answers in the order asked", async () => {
    await fresh();
    const w = held();
    const r = P.sync();
    P.onSwitch({ data: JSON.stringify({ extensions: [{ id: "pip", on: false }] }) });
    w[0]!({ enabled: true, id: "17", busy: false });
    await r;
    expect(P.pipStore.getState().now.enabled).toBe(false);
    const a = P.sync(), b = P.sync();
    w[2]!({ enabled: false });
    await b;
    w[1]!({ enabled: true, id: "18" });
    await a;
    expect([P.pipStore.getState().now.enabled, P.pipStore.getState().now.id]).toEqual([false, null]);
  });

  test("the switch off closes the panel; a reload's open flag opens it once PiP's state is known; PiP deleted here closes it", async () => {
    await fresh();
    api({});
    await open();
    await act(async () => { P.onSwitch({ data: JSON.stringify({ extensions: [{ id: "pip", on: false }] }) }); });
    expect([$("pip").hidden, $("pip-btn").hidden, sessionStorage.getItem("piayn.pip.open")]).toEqual([true, true, null]);
    sessionStorage.setItem("piayn.pip.open", "1");
    api({ "/api/pip": { enabled: true, id: "17" } });
    await act(async () => { await P.sync(); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    expect(document.activeElement === $("pip-text")).toBe(false); // (a reload's reopening takes no focus)
    await act(async () => { P.forget("17"); });
    expect([$("pip").hidden, P.pipStore.getState().now.id, localStorage.getItem("piayn.pip.id")]).toEqual([true, null, null]);
  });

  test("(4.7z, D236) PiP is never a page: notAPage takes its id (or a /state of PiP's project) and opens the panel; the route's guard", async () => {
    await fresh();
    api({ "/api/pip": { enabled: true, id: "17" } });
    expect([P.elsewhere("12"), P.elsewhere("12", { projectId: "p1234567890" })]).toEqual([false, false]);
    await act(async () => { expect(P.elsewhere("17")).toBe(true); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    await act(async () => { await P.closePip(false); });
    // an id this page does not know yet, the server's /state says PiP: the panel asked for, GET /api/pip
    await act(async () => { P.pipStore.setState({ now: { enabled: true, id: null, busy: false } }); });
    await act(async () => { expect(P.elsewhere("40", { projectId: "pip" })).toBe(true); });
    expect(sessionStorage.getItem("piayn.pip.open")).toBe("1");
    await act(async () => { await P.closePip(false); });
    // the route: #<PiP's id> goes back to the open session's address, the panel opens
    const n = rec.syncHash;
    location.hash = "#17";
    await act(async () => { P.route(); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    expect(rec.syncHash).toBe(n + 1);
    await act(async () => { await P.closePip(false); });
    // PiP's id opened as a page all the same: that view closes, the panel opens
    V.currentSession = () => "17";
    await act(async () => { P.notAPage("17"); await new Promise((r) => setTimeout(r, 0)); });
    V.currentSession = () => "12";
    expect(rec.emitted).toEqual([["sessionClose", "17"]]);
  });

  test("/pip <text>: off says so; on opens the panel and sends; Alt+A toggles it, not behind a modal or the picker", async () => {
    await fresh({ enabled: false });
    const run = rec.commands[0]![1];
    expect((await run("x"))()).toBe(T("err.pip_off"));
    await fresh();
    const { posts } = api({}, () => ({ ok: true }));
    await act(async () => { expect(await run("hello command")).toBeUndefined(); });
    expect([$("pip").hidden, posts.at(-1)![1].text]).toEqual([false, "hello command"]);
    await act(async () => { await P.closePip(false); });
    // (happy-dom says AltGraph for any Alt: the browser's own answer here is no)
    const altA = () => { const e = new KeyboardEvent("keydown", { key: "a", code: "KeyA", altKey: true, cancelable: true }); e.getModifierState = () => false; dispatchEvent(e); return e; };
    let e: KeyboardEvent | null = null;
    await act(async () => { e = altA(); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    expect(e!.defaultPrevented).toBe(true);
    await act(async () => { altA(); });
    expect($("pip").hidden).toBe(true);
    app.inert = true;
    await act(async () => { e = altA(); });
    app.inert = false;
    V.pickerOpen = () => true;
    await act(async () => { altA(); });
    V.pickerOpen = () => false;
    expect([e!.defaultPrevented, $("pip").hidden]).toEqual([false, true]);
  });
});

describe("the vanilla hosts' parts (hooks)", () => {
  const hookFn = (name: string, order: number) => rec.hooks.find(([n, o]) => n === name && o === order)![2];

  test("\"via PiP\" over a message PiP sent (after a schedule's mark); others none", () => {
    const n = document.createElement("div"), mark = document.createElement("div"), bubble = document.createElement("div");
    mark.className = "sched-mark";
    bubble.className = "bubble";
    n.append(mark, bubble);
    hookFn("userCard", 54)(n, { via: "pip" });
    expect([...n.children].map((c) => c.className)).toEqual(["sched-mark", "pip-via", "bubble"]);
    expect(n.querySelector(".pip-via")!.textContent).toBe(T("pip.via"));
    const m = document.createElement("div");
    hookFn("userCard", 54)(m, { via: "schedule" });
    expect(m.children.length).toBe(0);
  });

  test("Send to PiP beside Reply (slot quoteOffer 4): offered for a passage while PiP is on and the session is not PiP; it stacks the passage and opens PiP", async () => {
    await fresh();
    api({});
    const C = slotParts<{ args: unknown[] }>("quoteOffer")[0]!.Component;
    const r = render(<div className="qr-offers"><C args={["a passage"]} /></div>);
    await waitFor(() => expect(r.container.querySelector(".pip-ask")).not.toBeNull()); // (Stage 12.1e: QuoteParts.tsx is a lazy chunk)
    const pill = r.container.querySelector(".qr-offer.pip-ask") as HTMLButtonElement;
    expect([pill.hidden, pill.textContent]).toEqual([false, T("pip.askQuote")]);
    r.rerender(<div className="qr-offers"><C args={[""]} /></div>);
    expect([pill.hidden, r.container.querySelectorAll(".pip-ask").length]).toEqual([true, 1]);
    r.rerender(<div className="qr-offers"><C args={["a passage"]} /></div>);
    await act(async () => { Q.qr.setState({ sel: "a passage" }); pill.click(); await new Promise((r) => setTimeout(r, 0)); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    expect([P.pipStore.getState().quotes, Q.qr.getState().sel, JSON.parse(localStorage.getItem("piayn.pip.quotes")!)]).toEqual([[{ sid: "12", title: "The build", text: "a passage" }], "", [{ sid: "12", title: "The build", text: "a passage" }]]);
    r.unmount();
    // a deleted session's quotes leave PiP's list (sessionForget 83)
    await act(async () => { hookFn("sessionForget", 83)("12"); await new Promise((r) => setTimeout(r, 0)); });
    expect(P.pipStore.getState().quotes).toEqual([]);
  });

  test("the composer's strips' Send to PiP (slot quoteStrips 13): all of them after PiP's, or none past the limit (the line says so)", async () => {
    await fresh();
    api({});
    const C = slotParts<{ args: unknown[] }>("quoteStrips")[0]!.Component;
    const r = render(<div className="qr-acts"><C args={["12", 2, false]} /></div>);
    await waitFor(() => expect(r.container.querySelector(".pip-to-pip")).not.toBeNull()); // (Stage 12.1e: a lazy chunk)
    const b = r.container.querySelector(".qr-act.pip-to-pip") as HTMLButtonElement;
    expect([b.hidden, b.disabled, b.textContent, b.title]).toEqual([false, false, T("quote.toPip"), T("quote.toPipTitle")]);
    r.rerender(<div className="qr-acts"><C args={["12", 2, true]} /></div>);
    expect(b.disabled).toBe(true); // (a message on its way)
    await act(async () => { pageStores().session.setState({ sid: "17" }); });
    r.rerender(<div className="qr-acts"><C args={["17", 2, false]} /></div>);
    expect(b.hidden).toBe(true); // (PiP's own session)
    await act(async () => { pageStores().session.setState({ sid: "12" }); });
    r.rerender(<div className="qr-acts"><C args={["12", 2, false]} /></div>);
    await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); });
    await waitFor(() => expect($("pip").hidden).toBe(false));
    expect([P.pipStore.getState().quotes, Q.qrGet("12")]).toEqual([[{ sid: "12", title: "The build", text: "a" }, { sid: "12", title: "The build", text: "b" }], []]);
    r.unmount();
    await act(async () => { A.quotesSet(Array.from({ length: 9 }, (_, i) => ({ sid: "1", title: "", text: `p${i}` }))); });
    Q.qrSet("12", ["x", "y"]);
    await act(async () => { A.quotesFromComposer(); });
    expect([P.pipStore.getState().quotes!.length, Q.qrGet("12"), err()![2]]).toEqual([9, ["x", "y"], T("quote.full", { n: L.QUOTES_MAX })]);
  });

  test("the launcher's entry (46) while on; a session's ⋯ (56): hidden while off, its #id into PiP's box, the focus there", async () => {
    await fresh();
    api({});
    const acts: string[] = [];
    hookFn("launcher", 46)({ act: (label: string) => acts.push(label) });
    const items: any[] = [];
    hookFn("sessionMenu", 56)({ item: (o: object) => items.push(o) });
    expect([acts, items[0].act, items[0].label, items[0].hidden]).toEqual([[T("pip.title")], "pip", "pip.askAbout", false]);
    await act(async () => { items[0].run({ id: "30" }); await new Promise((r) => setTimeout(r, 0)); });
    await waitFor(() => expect(($("pip-text") as HTMLTextAreaElement).value).toBe("#30 "));
    expect(document.activeElement).toBe($("pip-text"));
    await act(async () => { P.pipStore.setState({ now: { enabled: false, id: "17", busy: false } }); });
    acts.length = 0;
    items.length = 0;
    hookFn("launcher", 46)({ act: (label: string) => acts.push(label) });
    hookFn("sessionMenu", 56)({ item: (o: object) => items.push(o) });
    expect([acts, items[0].hidden]).toEqual([[], true]);
  });

  test("(Stage 9.9a3) the top bar's ⋯ (53): the PiP window, only there (`top`) and while the switch is on; Open / Close", async () => {
    await fresh();
    const items: any[] = [];
    const take = (s: object) => { items.length = 0; hookFn("sessionMenu", 53)({ item: (o: object) => items.push(o) }, s); return [items[0].act, items[0].label, items[0].hidden]; };
    expect([take({ id: "3", top: true }), take({ id: "3" })]).toEqual([["pip-window", "pip.open", false], ["pip-window", "pip.open", true]]);
    expect(items[0].run).toBe(P.togglePip);
    await act(async () => { P.pipStore.setState({ shown: { opener: null, sheet: false, focus: false } } as never); });
    expect(take({ id: "3", top: true })[1]).toBe("pip.close");
    await act(async () => { P.pipStore.setState({ shown: null, now: { enabled: false, id: "17", busy: false } } as never); });
    expect(take({ id: "3", top: true })[2]).toBe(true);
  });
});

describe("the window's geometry (Stage 3.6b, D126; geo.ts)", () => {
  storeDriven();
  const DOCKED = { left: 864, top: 284, width: 400, height: 600 };
  let started = false;
  function harness(start: object = {}, sheet = false) {
    Object.defineProperty(globalThis, "innerWidth", { value: 1280, configurable: true, writable: true });
    Object.defineProperty(globalThis, "innerHeight", { value: 900, configurable: true, writable: true });
    const mk = (tag: string, cls: string, parent: Element) => { const n = document.createElement(tag); n.className = cls; parent.append(n); return n; };
    const box = document.createElement("aside");
    box.className = "pip-geo-test";
    document.body.append(box);
    const head = mk("div", "pip-head", box), title = mk("h2", "pip-title", head), freshB = mk("button", "icon-btn", head), grip = mk("button", "pip-grip", box), text = mk("textarea", "pip-text", box);
    const edges: Record<string, HTMLElement> = {};
    for (const k of ["n", "s", "e", "w", "ne", "se", "sw"]) { edges[k] = mk("span", "pip-edge", box); edges[k]!.dataset.edge = k; }
    let rect = { ...DOCKED };
    box.getBoundingClientRect = () => rect as DOMRect;
    const log: string[] = [], caps = new Map<Element, Set<number>>();
    for (const n of [head, grip, ...Object.values(edges)]) {
      (n as any).setPointerCapture = (id: number) => { caps.set(n, new Set([...(caps.get(n) ?? []), id])); log.push(`capture ${n.tagName.toLowerCase()}.${n.className}`); };
      (n as any).hasPointerCapture = (id: number) => !!caps.get(n)?.has(id);
      (n as any).releasePointerCapture = (id: number) => { caps.get(n)?.delete(id); log.push("release"); G.pointerEnd({ pointerId: id } as PointerEvent, false); };
    }
    const roots: string[] = [], boxes: string[] = [], frames: (() => void)[] = [];
    (globalThis as any).requestAnimationFrame = (f: () => void) => (frames.push(f), frames.length);
    (globalThis as any).cancelAnimationFrame = () => { frames.length = 0; };
    localStorage.clear();
    document.body.className = "";
    for (const k of ["pipAx", "pipAy", "pipDrag"]) delete document.body.dataset[k];
    if (!started) { started = true; G.geoStart(() => !sheet); }
    let isSheet = sheet;
    G.geoTest({ root: (t) => roots.push(t), box: (t) => boxes.push(t) }, start, () => !isSheet);
    G.bind({ box, grip, text });
    let prevented = 0;
    const ev = (target: Element, x: number, y: number, o: object = {}) => ({ button: 0, pointerId: 1, clientX: x, clientY: y, target, preventDefault: () => { prevented++; }, ...o }) as unknown as PointerEvent;
    const key = (k: string, o: object = {}) => ({ key: k, preventDefault: () => { prevented++; }, ...o }) as unknown as KeyboardEvent;
    const body = document.body;
    const stored = () => localStorage.getItem("piayn.pip.geo");
    return { box, head, title, fresh: freshB, grip, text, edges, log, caps, roots, boxes, frames, flush: () => frames.splice(0).forEach((f) => f()), ev, key, body, stored, setRect: (r: typeof rect) => { rect = r; }, sheet: (s: boolean) => { isSheet = s; }, get prevented() { return prevented; }, up: () => G.pointerEnd({ pointerId: 1 } as PointerEvent, false) };
  }
  beforeEach(async () => { if (P.pipStore.getState().shown) await act(async () => { await P.closePip(false); }); });

  test("the stylesheet sink: only geo.ts adopts and writes stylesheets (and the System view's dssSheet); its text only from pipGeoCss", () => {
    const sink = /adoptedStyleSheets|replaceSync|insertRule|deleteRule|CSSStyleSheet/;
    // the served scripts and markup (web/lib, src/static.ts STATIC_ASSETS, index.html: a new asset is covered), as a list of the bad ones (Stage 11.7d, D585)
    const served = [...webLibFiles(), ...[...STATIC_ASSETS, "index.html"].map((n) => join(ROOT, "public", n))];
    expect(served.length).toBeGreaterThan(10);
    expect(served.filter((f) => sink.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f))).toEqual([]);
    const dir = join(ROOT, "web", "features");
    const web = readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
    expect(web.filter((f) => sink.test(readFileSync(join(dir, f), "utf8"))).sort()).toEqual([join("design-system", "store.ts"), join("pip", "geo.ts")]); // (Stage 8.3k: the System view's one sheet, tests/web-design-system.test.tsx)
    const geo = readFileSync(join(dir, "pip", "geo.ts"), "utf8");
    expect(geo).toContain("document.adoptedStyleSheets = [...document.adoptedStyleSheets, root, box];"); // (appended: another adopted sheet stays)
    expect(geo.split("replaceSync(").length).toBe(3);
    expect(geo.split("write.box(").length - 1 + geo.split("write.root(").length - 1).toBe(2); // (only apply writes, with pipGeoCss's text)
    expect(geo).toContain("write.box(css.box);");
    expect(geo).toContain("if (commit) write.root(pipGeoCss(rest).root + pipRiseCss(rise));");
    expect(geo).not.toMatch(/\.style\b/);
  });

  test("a) the head moves it: past 24px from docked it floats, the column's room kept while dragging, one sheet write per frame; saved on release", () => {
    const w = harness();
    G.down(w.ev(w.title, 900, 300));
    expect(G.geoNow().grab).toMatchObject({ kind: "move", docked: true, moved: false });
    expect([w.log, document.activeElement === w.text]).toEqual([["capture div.pip-head"], true]);
    G.move(w.ev(w.title, 910, 300));
    expect([w.body.classList.contains("pip-dragging"), w.frames.length]).toEqual([false, 0]);
    const [r0, b0] = [w.roots.length, w.boxes.length];
    G.move(w.ev(w.title, 850, 270));
    G.move(w.ev(w.title, 820, 260));
    G.move(w.ev(w.title, 800, 250));
    expect([w.body.classList.contains("pip-dragging"), w.body.classList.contains("pip-hold"), w.body.dataset.pipDrag, w.boxes.length]).toEqual([true, true, "move", b0]);
    w.flush();
    expect([w.boxes.length, w.boxes.at(-1), w.body.dataset.pipAx, w.body.dataset.pipAy, w.roots.length, w.stored()]).toEqual([b0 + 1, ".pip{--pip-w:400px;--pip-h:600px;--pip-x:116px;--pip-y:66px;}", "r", "b", r0, null]);
    w.up();
    expect([G.geoNow().grab, w.roots.length, w.stored(), w.body.classList.contains("pip-dragging"), w.body.classList.contains("pip-hold"), w.body.dataset.pipDrag, w.log.at(-1)]).toEqual([null, r0 + 1, '{"x":116,"y":66,"ax":"r","ay":"b"}', false, false, undefined, "release"]);
  });

  test("b) a press on a head button, another button, or another pointer's events: no drag", () => {
    const w = harness();
    G.down(w.ev(w.fresh, 900, 300));
    G.down(w.ev(w.title, 900, 300, { button: 2 }));
    expect([G.geoNow().grab, w.prevented, w.log]).toEqual([null, 0, []]);
    G.down(w.ev(w.title, 900, 300));
    G.move(w.ev(w.title, 500, 100, { pointerId: 2 }));
    G.pointerEnd({ pointerId: 2 } as PointerEvent, false);
    expect(G.geoNow().grab).toMatchObject({ moved: false });
    w.up();
    expect([G.geoNow().grab, w.stored()]).toEqual([null, null]);
  });

  test("c, d) docked: the left strip resizes it in place; under the thresholds (20px moving docked, 3px resizing) nothing; 6px resizes", () => {
    let w = harness();
    G.down(w.ev(w.edges.w!, 866, 500));
    G.move(w.ev(w.edges.w!, 806, 500));
    expect([w.body.classList.contains("pip-hold"), w.body.dataset.pipDrag]).toEqual([true, "w"]);
    w.up();
    expect([w.body.dataset.pipAx, w.stored(), w.roots.at(-1)]).toEqual([undefined, '{"w":460}', ":root{--pip-pw:460px}"]);
    w = harness();
    G.down(w.ev(w.title, 900, 300));
    G.move(w.ev(w.title, 880, 300));
    w.up();
    G.down(w.ev(w.edges.n!, 1000, 285));
    G.move(w.ev(w.edges.n!, 1000, 282));
    w.up();
    expect([w.stored(), w.frames.length, w.body.classList.contains("pip-dragging")]).toEqual([null, 0, false]);
    G.down(w.ev(w.edges.n!, 1000, 285));
    G.move(w.ev(w.edges.n!, 1000, 279));
    w.up();
    expect(w.stored()).toBe('{"h":606}');
  });

  test("d2) a floating window: the head moves it past 4px, the main column's room not held; e) the sheet: presses, double clicks and keys do nothing", () => {
    let w = harness({ w: 400, h: 600, x: 100, y: 100, ax: "l", ay: "t" });
    w.setRect({ left: 100, top: 100, width: 400, height: 600 });
    G.down(w.ev(w.title, 300, 110));
    G.move(w.ev(w.title, 306, 110));
    expect([w.body.classList.contains("pip-dragging"), w.body.classList.contains("pip-hold")]).toEqual([true, false]);
    w.up();
    expect(w.stored()).toBe('{"x":106,"y":100,"ax":"l","ay":"t"}');
    w = harness({ w: 500, x: 10, y: 10, ax: "l", ay: "t" }, true);
    G.down(w.ev(w.title, 100, 100));
    G.dbl({ target: w.title } as unknown as MouseEvent);
    G.dbl({ target: w.grip } as unknown as MouseEvent);
    G.dock();
    G.keyDown(w.key("Home"));
    G.keyDown(w.key("ArrowLeft"));
    expect([G.geoNow().grab, w.stored(), w.prevented, w.roots, w.boxes, G.geoNow().rest]).toEqual([null, null, 0, [], [], { w: 500, x: 10, y: 10, ax: "l", ay: "t" }]);
  });

  test("f) Esc during a drag (cancel): back where it was, nothing stored, the pointer let go; the panel's Esc calls the drag off, not the panel", async () => {
    const w = harness();
    G.down(w.ev(w.title, 900, 300));
    G.move(w.ev(w.title, 700, 200));
    w.flush();
    expect(w.body.dataset.pipAx).toBe("r");
    expect(G.cancel()).toBe(true);
    expect([G.geoNow().grab, w.stored(), w.body.dataset.pipAx, w.body.classList.contains("pip-dragging"), w.caps.get(w.head)!.size, w.boxes.at(-1)]).toEqual([null, null, undefined, false, 0, ""]);
    w.up();
    expect(w.stored()).toBeNull();
    // in the panel: Esc while a handle is held cancels the drag and the panel stays
    await fresh();
    api({});
    await open();
    const box = $("pip"), head = box.querySelector(".pip-head") as HTMLElement;
    (head as any).setPointerCapture = () => {};
    box.getBoundingClientRect = () => DOCKED as DOMRect;
    await act(async () => { fireEvent.pointerDown($("pip-title"), { button: 0, pointerId: 3, clientX: 900, clientY: 300 }); });
    expect(G.dragging()).toBe(true);
    await act(async () => { fireEvent.keyDown($("pip-text"), { key: "Escape" }); });
    expect([G.dragging(), $("pip").hidden]).toEqual([false, false]);
  });

  test("g) double clicks: the grip the default size (the place kept), the head back docked (the size kept), as #pip-dock; h) a release inside stop saves once", () => {
    let w = harness({ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" });
    G.dbl({ target: w.grip } as unknown as MouseEvent);
    expect([G.geoNow().rest, w.stored()]).toEqual([{ x: 100, y: 40, ax: "r", ay: "b" }, '{"x":100,"y":40,"ax":"r","ay":"b"}']);
    w = harness({ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" });
    G.dbl({ target: w.title } as unknown as MouseEvent);
    expect([G.geoNow().rest, w.stored(), w.body.dataset.pipAx]).toEqual([{ w: 520, h: 640 }, '{"w":520,"h":640}', undefined]);
    w = harness({ w: 520, x: 100, y: 40, ax: "l", ay: "t" });
    G.dbl({ target: w.fresh } as unknown as MouseEvent);
    expect(G.geoNow().rest).toMatchObject({ ax: "l" });
    G.dock();
    expect([G.geoNow().rest, w.stored()]).toEqual([{ w: 520 }, '{"w":520}']);
    w = harness();
    G.down(w.ev(w.grip, 866, 286));
    expect([w.log, document.activeElement === w.grip]).toEqual([["capture button.pip-grip"], true]);
    G.move(w.ev(w.grip, 846, 266));
    w.up();
    expect([w.stored(), w.log]).toEqual(['{"w":420,"h":620}', ["capture button.pip-grip", "release"]]);
  });

  test("i) another tab (the storage event): its key or a clear read again; other keys and a held handle ignore it; 4.8g: a viewport resize ends a drag", () => {
    const w = harness();
    localStorage.setItem("piayn.pip.geo", '{"w":500,"h":500,"x":40,"y":80,"ax":"l","ay":"t"}');
    dispatchEvent(new StorageEvent("storage", { key: "piayn.pip.draft" }));
    expect(G.geoNow().rest).toEqual({});
    dispatchEvent(new StorageEvent("storage", { key: "piayn.pip.geo" }));
    expect([G.geoNow().rest, w.body.dataset.pipAx, w.boxes.at(-1), w.roots.at(-1)]).toEqual([{ w: 500, h: 500, x: 40, y: 80, ax: "l", ay: "t" }, "l", ".pip{--pip-w:500px;--pip-h:500px;--pip-x:40px;--pip-y:80px;}", ":root{--pip-pw:500px}"]);
    localStorage.clear();
    G.down(w.ev(w.title, 100, 100));
    dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(G.geoNow().rest).toMatchObject({ ax: "l" }); // (held: this tab's commit wins)
    G.cancel();
    dispatchEvent(new StorageEvent("storage", { key: null }));
    expect([G.geoNow().rest, w.body.dataset.pipAx]).toEqual([{}, undefined]);
    // (Stage 4.8g) a drag ends on app.js onViewportResize (only a resize that changed the window's size: D241), never a raw resize
    expect(rec.resize.length % 2).toBe(0); // (two per geoStart: the drag's end and the composer's lift)
    G.down(w.ev(w.title, 900, 300));
    G.move(w.ev(w.title, 700, 200));
    dispatchEvent(new Event("resize"));
    expect(G.dragging()).toBe(true);
    rec.resize.at(-2)!();
    expect([G.dragging(), w.stored()]).toEqual([false, '{"x":216,"y":116,"ax":"r","ay":"b"}']); // (kept where it was dragged)
  });

  test("j) the grip's keys: an arrow resizes from the drawn rect and stores it, Shift+arrow floats it, Home clears it all; Esc and Alt+arrows pass", () => {
    const w = harness();
    G.keyDown(w.key("ArrowLeft"));
    expect(w.stored()).toBe('{"w":420}');
    w.setRect({ left: 844, top: 284, width: 420, height: 600 });
    G.keyDown(w.key("ArrowUp"));
    expect([w.stored(), w.body.dataset.pipAx]).toEqual(['{"w":420,"h":620}', undefined]);
    w.setRect({ left: 844, top: 264, width: 420, height: 620 });
    G.keyDown(w.key("ArrowUp", { shiftKey: true }));
    expect([G.geoNow().rest, w.body.dataset.pipAx, w.body.dataset.pipAy]).toEqual([{ w: 420, h: 620, x: 16, y: 36, ax: "r", ay: "b" }, "r", "b"]);
    const before = w.prevented;
    G.keyDown(w.key("Escape"));
    G.keyDown(w.key("ArrowLeft", { altKey: true }));
    expect(w.prevented).toBe(before);
    G.keyDown(w.key("Home"));
    expect([w.stored(), G.geoNow().rest, w.boxes.at(-1), w.roots.at(-1), w.body.dataset.pipAx]).toEqual([null, {}, "", "", undefined]);
  });
});
