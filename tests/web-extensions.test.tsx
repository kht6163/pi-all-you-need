// related: whole-tree web/core/
// Settings > Extensions as a React settings tab (Stage 3.1a, 3.2e, 5.6k; React since Stage 8.2b, D417):
// web/features/extensions' store and pane in happy-dom with a fake api and a fake vanilla side (what bridge.js lends:
// extSwitches, extCard, extListTaken). Stage 8.7g (D426): the "No progress" card (NoProgressCard.tsx, was
// app.d/no-progress.js: replaces tests/ui-no-progress.test.ts) and the shared parts (shared.ts, was app.d/extensions.js:
// replaces tests/ui-extensions.test.ts's extSwitches / extEventBody harness and its source checks). Replaces tests/ui-extensions.test.ts's
// "the tab's cards" (the source runs of extSwitchBlock / extGroupCard / extCards) and "GET to load, POST the choice, the old value
// back on a failure, relocalized while shown" (source regexes of loadExtensions / saveExtension / renderExtensions), and
// that file's live checks of takeExtensions / onExtensionsEvent's body. tests/e2e.test.ts and tests/e2e.d/ext-switches.ts
// click it in Chrome. Run: bun test tests/web-extensions.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { htmlSource, missingKeys, withLocale } from "./helpers/source.ts";
import { callWith, mentions, names, pageFiles } from "./helpers/ast-names.ts";
import { cssValues } from "./helpers/css-rules.ts";
import { code } from "./helpers/code-ast.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render, waitFor } = W;
const { default: ExtensionsPane, msgText } = await import("../web/features/extensions/ExtensionsPane.tsx");
const S = await import("../web/features/extensions/store.ts");
const { setSwitchesStandIn } = await import("../web/features/extensions/switches.ts");
const { NoProgressCard, npSpan } = await import("../web/features/extensions/NoProgressCard.tsx");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { domUnmountAll } = await import("../web/core/dom-root.ts");
const { resetExposed } = await import("../web/core/test-window.ts");
/** (Stage 8.9i: was web/core/bridge.ts resetBridge) the small roots and the exposed names, forgotten. */
const resetBridge = () => { domUnmountAll(); resetExposed(); };
const L = W.lib;

const showTab = (tab: string) => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const ROWS = (on: Record<string, boolean> = {}) => ["context-files", "pr-watch", "push", "pr-comment", "background"].map((id) => ({ id, on: on[id] ?? id === "context-files", default: id === "context-files", set: false }));
const LIST = (rev = 1, on?: Record<string, boolean>, boot = "a") => ({ extensions: ROWS(on), rev, boot });

/** The vanilla side: extSwitches (counts its GETs), extCard (adds a marker to background's card), extListTaken. */
function vanilla(get: () => unknown) {
  const v = { gets: 0, taken: [] as unknown[], emitted: [] as string[], notices: [] as unknown[] };
  // (Stage 9.0b) the store imports extSwitches (./switches.ts): its test setter
  setSwitchesStandIn({ extSwitches: async () => { v.gets++; const a = get(); if (a instanceof Error) throw a; return a; } });
  setPage({
    extCard: (row: { id: string; on: boolean }, card: Element) => {
      v.emitted.push(row.id);
      if (row.id !== "background") return;
      const box = document.createElement("div");
      box.className = "bg-limit";
      box.textContent = `limit ${v.emitted.length}`;
      card.append(box);
    },
    extListTaken: (body: unknown) => v.taken.push(body),
  });
  return v;
}
function pane() {
  const section = document.createElement("section");
  section.id = "st-extensions";
  document.body.append(section);
  return render(<ExtensionsPane />, { container: section });
}
const list = () => document.getElementById("se-list")!;
const msg = () => document.getElementById("se-msg")!;
const card = (id: string) => list().querySelector(`[data-ext="${id}"]`) as HTMLElement;
const checked = (id: string) => (card(id).querySelector('[aria-checked="true"]') as HTMLElement).dataset.extOpt;
const opt = (id: string, o: string) => card(id).querySelector(`[data-ext-opt="${o}"]`) as HTMLButtonElement;
/** POSTs answer through `post` (resolve or reject later); GETs as `get`. */
function api(get: () => unknown) {
  const posts: unknown[] = [];
  const pending: { go: (v: unknown) => void; fail: (e: unknown) => void }[] = [];
  setApi(async (path, init) => {
    // (the No progress card's two reads)
    if (path === "/api/subagents/settings") return { stalledMinutes: 30 };
    if (path === "/api/background") return { quietMinutes: 60 };
    expect(path).toBe("/api/extensions");
    if (init?.method !== "POST") return get();
    posts.push(JSON.parse(String(init.body)));
    return new Promise((go, fail) => pending.push({ go, fail }));
  });
  return { posts, pending };
}

/** Runs `f` (async) with the page in English, the language put back after. */
async function inEnglish(f: () => Promise<void>) {
  const prev = W.I18N.locale();
  act(() => { W.I18N.setLocale("en", { persist: false }); });
  try { await f(); } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
}

/** The No progress card's two reads answered (its rows show their times): nothing of it lands after the test's last act. */
const npRead = () => waitFor(() => expect(document.querySelector('#np-rows [data-ui-key="bg-quiet"] .smc-select-value')!.textContent).not.toBe("…"));

// (Stage 8.7l) a test that sets no api of its own still answers the No progress card's two reads here: without it they
// went to happy-dom's real fetch of http://localhost/api/… (setApi(null) after each test), whose failure came late under
// load and set the card's line outside act (the act warning of "a stream's open loads again…"). Any other path throws.
beforeEach(() => {
  S.extStore.setState(S.extInitial());
  setPage(null);
  setSwitchesStandIn(null);
  setApi(async (path) => {
    if (path === "/api/subagents/settings") return { stalledMinutes: 30 };
    if (path === "/api/background") return { quietMinutes: 60 };
    throw new Error(`web-extensions: no fake api for ${path}`);
  });
});

describe("Stage 8.2b: Settings > Extensions (React)", () => {
  test("before the tab shows: the lede, the No progress card, 'loading', a hidden line; nothing asked", async () => {
    const v = vanilla(() => LIST());
    api(() => LIST());
    pane();
    const col = document.querySelector("#st-extensions > .pv-col")!;
    expect([...col.children].map((n) => `${n.tagName}${n.id ? `#${n.id}` : ""}.${n.className}`)).toEqual(["P.pv-lede", "SECTION#np-card.card st-card se-card np-card", "DIV#se-list.se-list", "P#se-msg.pv-meta"]);
    expect([col.firstElementChild!.textContent, document.getElementById("np-card")!.getAttribute("aria-labelledby"), document.getElementById("np-title")!.textContent]).toEqual([W.I18N.t("settings.extensions.lede"), "np-title", W.I18N.t("np.title")]);
    expect([list().textContent, msg().hidden, msg().getAttribute("role")]).toEqual([W.I18N.t("ext.loading"), true, "status"]);
    // the card's rows wait for their times ("…", disabled): nothing read before the tab shows
    expect([...document.querySelectorAll("#np-rows .smc-select")].map((b) => [b.getAttribute("data-ui-key"), (b as HTMLButtonElement).disabled, b.querySelector(".smc-select-value")!.textContent])).toEqual([["sb-stall", true, "…"], ["bg-quiet", true, "…"]]);
    await act(async () => {});
    expect(v.gets).toBe(0);
    showTab("extensions");
    await waitFor(() => expect(v.gets).toBe(1));
    await waitFor(() => expect(document.querySelector('#np-rows [data-ui-key="bg-quiet"]')!.textContent).toContain(W.I18N.t("np.hours", { count: 1 })));
  });

  test("the cards: one per switch, GitHub's three as blocks of one card, Off / On, the default line; extCard per block; extListTaken", () => inEnglish(async () => {
    const v = vanilla(() => LIST());
    pane();
    showTab("extensions");
    await waitFor(() => expect(card("context-files")).not.toBeNull());
    expect([...list().children].map((c) => [c.tagName, c.className, (c as HTMLElement).dataset.ext ?? (c as HTMLElement).dataset.extGroup]))
      .toEqual([["SECTION", "card st-card se-card", "context-files"], ["SECTION", "card st-card se-card se-group", "github"], ["SECTION", "card st-card se-card", "background"]]);
    const one = card("context-files");
    expect([one.getAttribute("aria-labelledby"), one.children[0]!.tagName, one.children[0]!.id, one.children[0]!.className, one.children[0]!.textContent, one.children[1]!.textContent])
      .toEqual(["se-h-context-files", "H3", "se-h-context-files", "card-title", "Project context files (AGENTS.md / CLAUDE.md)", W.I18N.t("ext.context-files.desc")]);
    const seg = one.querySelector(".seg.st-seg")!;
    expect([seg.getAttribute("role"), seg.getAttribute("aria-labelledby")]).toEqual(["radiogroup", "se-h-context-files"]);
    expect([...seg.children].map((b) => [b.className, (b as HTMLButtonElement).type, b.getAttribute("role"), (b as HTMLElement).dataset.extOpt, b.getAttribute("aria-checked"), (b as HTMLElement).tabIndex, b.textContent]))
      .toEqual([["seg-btn", "button", "radio", "off", "false", -1, "Off"], ["seg-btn", "button", "radio", "on", "true", 0, "On"]]);
    expect(one.querySelector("p.field-hint.se-note")!.textContent).toBe("Default: on");
    const gh = list().querySelector('[data-ext-group="github"]')!;
    expect([gh.getAttribute("aria-labelledby"), gh.children[0]!.id, gh.children[0]!.textContent, gh.children[1]!.textContent]).toEqual(["se-g-github", "se-g-github", "GitHub", W.I18N.t("ext.group.github.desc")]);
    expect([...gh.querySelectorAll(":scope > .se-sub")].map((s) => [s.tagName, (s as HTMLElement).dataset.ext, s.getAttribute("role"), s.getAttribute("aria-labelledby"), s.children[0]!.tagName, s.children[0]!.className, s.children[0]!.textContent]))
      .toEqual(["pr-watch", "push", "pr-comment"].map((id) => ["DIV", id, "group", `se-h-${id}`, "H4", "se-sub-title", W.I18N.t(`ext.${id}.title`)]));
    // a feature's own setting: on the switch's block, after the block's own parts (background's limit)
    expect(v.emitted.sort()).toEqual(["background", "context-files", "pr-comment", "pr-watch", "push"]);
    expect([...card("background").children].map((n) => n.className).at(-1)).toBe("bg-limit");
    expect(v.taken).toEqual([LIST()]);
    await npRead();
  }));

  test("(Stage 11.8a, FX4 found 3) a switch that does not run on this OS: its On disabled, why under it; Off and the others as ever", () => inEnglish(async () => {
    const odd = () => ({ ...LIST(), extensions: ROWS().map((r) => (r.id === "push" ? { ...r, unsupported: true } : r)) });
    vanilla(odd);
    const { posts } = api(odd);
    pane();
    showTab("extensions");
    await waitFor(() => expect(card("push")).not.toBeNull());
    const why = card("push").querySelector("p.se-why") as HTMLElement;
    expect([opt("push", "on").disabled, opt("push", "off").disabled, opt("pr-watch", "on").disabled, why?.className, why?.textContent, opt("push", "on").getAttribute("aria-describedby"), why?.id])
      .toEqual([true, false, false, "field-hint se-why", W.I18N.t("ext.err.platform"), "se-why-push", "se-why-push"]);
    expect([card("pr-watch").querySelector(".se-why"), opt("pr-watch", "on").hasAttribute("aria-describedby")]).toEqual([null, false]);
    act(() => opt("push", "on").click());
    expect(posts).toEqual([]);
    await npRead();
  }));

  test("a choice is saved at once: POST, buttons disabled meanwhile, the saved line, the focus back on the chosen option", () => inEnglish(async () => {
    vanilla(() => LIST());
    const { posts, pending } = api(() => LIST());
    pane();
    showTab("extensions");
    await waitFor(() => expect(card("context-files")).not.toBeNull());
    act(() => { opt("context-files", "off").focus(); opt("context-files", "off").click(); });
    expect(posts).toEqual([{ id: "context-files", on: false }]);
    expect([checked("context-files"), opt("context-files", "on").disabled, opt("push", "on").disabled]).toEqual(["off", true, true]);
    act(() => opt("push", "on").click()); // (one at a time)
    expect(posts.length).toBe(1);
    await act(async () => { pending[0]!.go(LIST(2, { "context-files": false })); });
    await waitFor(() => expect(opt("context-files", "on").disabled).toBe(false));
    expect([msg().hidden, msg().className, msg().textContent]).toEqual([false, "pv-meta ok", W.I18N.t("ext.savedOff", { name: "Project context files (AGENTS.md / CLAUDE.md)" })]);
    expect(document.activeElement).toBe(opt("context-files", "off"));
    // back at its default: it follows the default again (null)
    act(() => opt("context-files", "on").click());
    expect(posts[1]).toEqual({ id: "context-files", on: null });
  }));

  test("a failed save puts back the server's list and says so (its code's text, else the fallback); a sign-out says nothing", () => inEnglish(async () => {
    vanilla(() => LIST());
    const { pending } = api(() => LIST());
    pane();
    showTab("extensions");
    await waitFor(() => expect(card("push")).not.toBeNull());
    act(() => opt("push", "on").click());
    await act(async () => { pending[0]!.fail(Object.assign(new Error("nope"), { code: "unknown_extension" })); });
    await waitFor(() => expect(msg().hidden).toBe(false));
    expect([checked("push"), msg().className, msg().textContent]).toEqual(["off", "pv-meta error", L.requestErrorText("unknown_extension", "nope")]);
    act(() => opt("push", "on").click());
    await act(async () => { pending[1]!.fail(new Error("HTTP 500")); });
    await waitFor(() => expect(msg().textContent).toBe(W.I18N.t("ext.saveFailed")));
    act(() => opt("push", "on").click());
    await act(async () => { pending[2]!.fail(new Error("unauthorized")); });
    await waitFor(() => expect(msg().hidden).toBe(true));
    expect(checked("push")).toBe("off");
  }));

  test("live (3.2e): a newer event replaces the list and the line, an older one nothing; a GET or answer older than an event left out", async () => {
    let get: () => unknown = () => LIST(5);
    const v = vanilla(() => get());
    const { pending } = api(() => LIST(5));
    pane();
    showTab("extensions");
    await waitFor(() => expect(checked("push")).toBe("off"));
    S.onEvent(LIST(5, { push: true })); // (the same revision: nothing new)
    await act(async () => {});
    expect(checked("push")).toBe("off");
    act(() => S.onEvent(LIST(6, { push: true })));
    expect(checked("push")).toBe("on");
    // a GET started before an event: its answer left out
    let answer: (v: unknown) => void = () => {};
    get = () => new Promise((r) => { answer = r; });
    showTab("extensions");
    await waitFor(() => expect(v.gets).toBe(2));
    act(() => S.onEvent(LIST(7, { push: false, "pr-watch": true })));
    await act(async () => { answer(LIST(6, { push: true })); });
    expect([checked("push"), checked("pr-watch")]).toEqual(["off", "on"]);
    // a save whose answer is older than an event seen meanwhile: the event's list stays, no saved line
    act(() => opt("pr-comment", "on").click());
    act(() => S.onEvent(LIST(9, { "pr-watch": true, "pr-comment": false, background: true })));
    await act(async () => { pending[0]!.go(LIST(8, { "pr-comment": true })); });
    await waitFor(() => expect(opt("pr-comment", "on").disabled).toBe(false));
    expect([checked("pr-comment"), checked("background"), msg().hidden]).toEqual(["off", "on", true]);
    // a restarted server (another boot): its lower revision taken
    act(() => S.onEvent(LIST(1, { background: false }, "b")));
    expect(checked("background")).toBe("off");
    expect(v.taken.length).toBe(1); // (events reach the switch readers themselves)
  });

  test("a stream's open loads again only while the tab shows; a failed first load says so, none listed says so", async () => {
    let get: () => unknown = () => new Error("HTTP 500");
    const v = vanilla(() => get());
    S.onStreamOpen();
    await act(async () => {});
    expect(v.gets).toBe(0);
    pane();
    showTab("extensions");
    await waitFor(() => expect(list().textContent).toBe(W.I18N.t("ext.loadFailed")));
    get = () => ({ extensions: [], rev: 1, boot: "a" });
    act(() => S.onStreamOpen());
    await waitFor(() => expect(list().textContent).toBe(W.I18N.t("ext.none")));
    expect(v.gets).toBe(2);
    await npRead();
    act(() => { stores().ui.setState({ page: "chat" }); });
    S.onStreamOpen();
    await act(async () => {});
    expect(v.gets).toBe(2);
  });

  test("openExtension's card: scrolled into view and its switch focused once the list shows; arrows move and choose", async () => {
    vanilla(() => LIST());
    const { posts } = api(() => LIST());
    pane();
    let scrolled = "";
    (HTMLElement.prototype as any).scrollIntoView = function () { scrolled = this.dataset.ext; };
    act(() => S.want("pr-comment"));
    showTab("extensions");
    await waitFor(() => expect(document.activeElement).toBe(opt("pr-comment", "off")));
    expect([scrolled, S.extStore.getState().want]).toEqual(["pr-comment", null]);
    act(() => { opt("pr-comment", "off").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect([document.activeElement === opt("pr-comment", "on"), posts]).toEqual([true, [{ id: "pr-comment", on: true }]]);
  });

  test("renderExtensions draws the cards a feature added to again at once; a language switch redraws the texts and the line", async () => {
    const v = vanilla(() => LIST());
    const { pending } = api(() => LIST());
    pane();
    showTab("extensions");
    await waitFor(() => expect(card("background")).not.toBeNull());
    const before = card("background").querySelectorAll(".bg-limit");
    S.redraw();
    const after = card("background").querySelectorAll(".bg-limit");
    expect([before.length, after.length, after[0] !== before[0], v.emitted.filter((x) => x === "background").length]).toEqual([1, 1, true, 2]);
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      act(() => opt("push", "on").click());
      await act(async () => { pending[0]!.go(LIST(2, { push: true })); });
      await waitFor(() => expect(msg().textContent).toBe(W.I18N.t("ext.savedOn", { name: W.I18N.t("ext.push.title") })));
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      withLocale("ko", () => {
        expect(msg().textContent).toBe(W.I18N.t("ext.savedOn", { name: W.I18N.t("ext.push.title") }));
        expect(card("push").querySelector("h4")!.textContent).toBe(W.I18N.t("ext.push.title"));
        expect(document.querySelector("#st-extensions .pv-lede")!.textContent).toBe(W.I18N.t("settings.extensions.lede"));
      });
      expect(card("background").querySelectorAll(".bg-limit").length).toBe(1); // (drawn again for the new language, once)
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("msgText: none, a save's line with the title shown now, an error's code text or the fallback", () => withLocale("en", () => {
    const t = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
    expect(msgText(null, null, t)).toBe("");
    expect(msgText({ kind: "ok", id: "x", on: true, title: "Old" }, [{ id: "x", on: true, default: false, set: false, title: "New", desc: "" }], t)).toBe(t("ext.savedOn", { name: "New" }));
    expect(msgText({ kind: "ok", id: "x", on: false, title: "Old" }, [], t)).toBe(t("ext.savedOff", { name: "Old" }));
    expect(msgText({ kind: "error", code: "bad_extension" }, null, t)).toBe(t("err.bad_extension"));
    expect(msgText({ kind: "error" }, null, t)).toBe(t("ext.saveFailed"));
    // (Stage 11.7y) a switch that does not run on this OS: its words, not the server's English
    expect(msgText({ kind: "error", code: "platform_unsupported", message: "this feature does not run on macOS yet" } as any, null, t)).toBe(t("ext.err.platform"));
  }));

  test("the feature: its pane, the page's ports (what it lends the features) and what the e2e reads", async () => {
    resetBridge();
    try {
      await act(async () => { await import("../web/features/extensions/index.ts"); });
      const { paneOf } = await import("../web/core/settings.tsx");
      const { port } = await import("../web/core/ports.ts");
      const { exposed } = await import("../web/core/test-window.ts");
      const Sh = await import("../web/features/extensions/shared.ts");
      expect(typeof paneOf("extensions")).toBe("object");
      // (Stage 9.0b) not ports: the features import them from shared.ts / switches.ts
      expect([port("extSwitches" as any), port("extEventBody" as any), port("openExtension" as any)]).toEqual([undefined, undefined, undefined]);
      const e = exposed();
      expect([e.extensions, e.extSwitchesLoad, e.openExtension]).toEqual([S.extStore, Sh.extSwitchesLoad, Sh.openExtension]);
    } finally { act(() => resetBridge()); setPage(null); }
  });

  test("the page: no panel in index.html (the settings dialog draws it); the vanilla fragments gone, bridge.js's adapters gone (8.7f)", () => {
    // (Stage 11.7d, D585) the markup parsed; lent.ts's functions and calls parsed (comments never count)
    const LENT = ["web/core/page/lent.ts"], lent = names(LENT);
    expect(new DOMParser().parseFromString(htmlSource(), "text/html").getElementById("st-extensions")).toBeNull();
    for (const f of ["extensions", "no-progress", "mcp-listbox"]) expect([f, existsSync(join(ROOT, "public", "app.d", `${f}.js`))]).toEqual([f, false]);
    for (const gone of ["se-msg", "extBusy", "extensionGroups", "extCards", "npRender", "mcpSelect", "stTabIntoView"]) expect([gone, mentions(pageFiles(), gone)]).toEqual([gone, false]); // (Stage 8.9c: the page's names, parsed)
    // (Stage 8.7f) no vanilla adapters left (spend.js went; mcp.js asks bridgeCall itself): the React features borrow the provided ones through legacy
    expect(["extSwitches", "extEventBody", "openExtension"].filter((f) => lent.fns.has(f))).toEqual([]);
    expect(["extEventBody", "extSwitches", "openExtension"].filter((p) => callWith(LENT, "callPort", p))).toEqual([]); // (Stage 9.0b: imported)
    expect([callWith(LENT, "emit", "extCard"), callWith(LENT, "callPort", "spendFromExtList")]).toEqual([1, 1]);
    // (Stage 8.8j: app.d/mcp.js is gone; web/features/mcp/index.ts parses the event once through shared.ts — run in
    // tests/web-mcp.test.tsx "index.ts: the `extensions` event's body …")
    expect(existsSync(join(ROOT, "public", "app.d", "mcp.js"))).toBe(false);
  });
});

describe("Stage 8.7g: the shared parts (web/features/extensions/shared.ts; was app.d/extensions.js)", () => {
  // (Stage 5.3k, review fe-perf §2 / fe-dup §2) one GET at a stream's open for every switch reader, one parse of an
  // event for its ten handlers; tests/e2e.d/ext-switches.ts counts the GETs in a real page
  test("extSwitches: one GET while one is under way, a new one after; extEventBody: an event parsed once", async () => {
    const Sh = await import("../web/features/extensions/shared.ts");
    const calls: { go: (v: any) => void; fail: (e: any) => void }[] = [];
    setApi((path) => { expect(path).toBe("/api/extensions"); return new Promise((go, fail) => calls.push({ go, fail })); });
    const a = Sh.extSwitches(), b = Sh.extSwitches();
    expect([a === b, calls.length, Sh.extSwitchesLoad() === a]).toEqual([true, 1, true]);
    const list = { extensions: [{ id: "sample", on: true }], rev: 1, boot: "b" };
    calls[0]!.go(list);
    expect([await a, await b]).toEqual([list, list]);
    expect(Sh.extSwitchesLoad()).toBeNull();
    // settled: the next asks again; a failure reaches every caller, and the one after asks again
    const c = Sh.extSwitches(), d = Sh.extSwitches();
    expect(calls.length).toBe(2);
    calls[1]!.fail(new Error("offline"));
    expect(await Promise.allSettled([c, d]).then((r) => r.map((x) => x.status))).toEqual(["rejected", "rejected"]);
    void Sh.extSwitches().catch(() => {});
    expect(calls.length).toBe(3);
    calls[2]!.fail(new Error("offline"));
    // an event's body: parsed at the first handler's call, the same object for the rest; not JSON: null
    let reads = 0;
    const ev = { get data() { reads++; return JSON.stringify(list); } };
    const first = Sh.extEventBody(ev);
    expect([first, Sh.extEventBody(ev) === first, Sh.extEventBody(ev) === first, reads]).toEqual([list, true, true, 1]);
    expect(Sh.extEventBody({ data: "{" })).toBeNull();
  });

  test("the streams: event: extensions (63) and open (73) on both, to the tab's store; openExtension: the card wanted, then the tab", async () => {
    const Sh = await import("../web/features/extensions/shared.ts");
    const regs: [string, string, number][] = [], opened: string[] = [];
    const fns: Record<string, (ev: { data: unknown }) => unknown> = {};
    setPage({
      onSse: (event: string, fn: any, o: { stream: string; order: number }) => { regs.push([event, o.stream, o.order]); fns[event] = fn; },
      openSettings: (tab: string) => opened.push(tab),
    });
    setSwitchesStandIn({ extSwitches: async () => LIST() });
    try {
      Sh.startShared();
      expect(regs).toEqual([["extensions", "both", 63], ["open", "both", 73]]);
      act(() => { fns.extensions!({ data: JSON.stringify(LIST(4, { push: true })) }); });
      expect([S.extStore.getState().rev, S.extStore.getState().list!.find((r) => r.id === "push")!.on]).toEqual([{ rev: 4, boot: "a" }, true]);
      Sh.openExtension("pr-comment");
      expect([S.extStore.getState().want, opened]).toEqual(["pr-comment", ["extensions"]]);
    } finally { setPage(null); setSwitchesStandIn(null); }
  });
});

describe("Stage 8.7g: Settings > Extensions > No progress (NoProgressCard.tsx; was app.d/no-progress.js, Stage 5.6d)", () => {
  const t = (k: string, p?: any) => W.I18N.t(k, p);

  test("the times' names: never, whole hours, minutes", () => {
    expect(withLocale("en", () => [0, 30, 60, 90, 120].map((m) => npSpan(t, m)))).toEqual(["Never", "30 minutes", "1 hour", "90 minutes", "2 hours"]);
    expect(withLocale("ko", () => [0, 15, 240].map((m) => npSpan(t, m)))).toEqual(["멈추지 않음", "15분", "4시간"]);
  });

  test("the words: \"No progress\" wherever a person reads it; the card's keys in every language; the switches' cards carry neither time", () => {
    const dict = (loc: string) => (globalThis as any).PiaynLocales[loc] as Record<string, string>;
    expect(missingKeys(["np.title", "np.lede", "np.agents", "np.agentsHint", "np.bg", "np.bgHint", "np.never", "np.minutes", "np.hours", "np.failed", "np.loadFailed"])).toEqual([]);
    const en = dict("en"), ko = dict("ko");
    expect([en["sb.stalled"], ko["sb.stalled"], en["np.title"], ko["np.title"]]).toEqual([en["rn.stalled"], ko["rn.stalled"], en["rn.stalled"], ko["rn.stalled"]]);
    expect([en["bg.status.quiet"], ko["bg.status.quiet"]]).toEqual(["stopped: no progress", "진행 없어 멈춤"]);
    for (const k of ["sb.stalledTitle", "err.bad_stall_setting", "err.bad_background_quiet"]) expect([k, /no.progress/i.test(en[k]!), ko[k]!.includes("진행 없음")]).toEqual([k, true, true]);
    for (const loc of ["en", "ko", "ja", "zh-CN"]) expect([loc, Object.keys(dict(loc)).filter((k) => /^ext\.subagents\.(stalled|minutes|hours)|^bg\.quiet/.test(k))]).toEqual([loc, []]);
    expect([...code(["web/features/background/index.ts"]).strings].filter((s) => s.includes("bg-quiet"))).toEqual([]); // (AST)
    expect([L.stallChoices(45), L.bgQuietChoices(0)]).toEqual([[10, 15, 30, 45, 60, 120, 240], [0, 15, 30, 60, 120, 240, 480]]);
    expect([cssValues(null, ".np-row", "display"), cssValues(null, ".np-row", "grid-template-columns")]).toEqual([["grid"], ["minmax(0, 1fr) auto"]]);
  });

  test("reads and saves: both read at each showing; an older read never undoes a save; a failed save says so and keeps the time; listbox picks", async () => {
    const held: { path: string; body?: any; go: (v: any) => void; fail: (e: any) => void }[] = [];
    setApi((path, init) => new Promise((go, fail) => held.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined, go, fail })));
    render(<NoProgressCard />);
    const sel = (k: string) => document.querySelector(`[data-ui-key="${k}"]`) as HTMLButtonElement;
    const value = (k: string) => sel(k).querySelector(".smc-select-value")!.textContent;
    expect(held.length).toBe(0);
    showTab("extensions");
    expect(held.map((h) => h.path)).toEqual(["/api/subagents/settings", "/api/background"]);
    await act(async () => { held[0]!.go({ stalledMinutes: 30 }); held[1]!.go({ quietMinutes: 60 }); });
    expect([value("sb-stall"), value("bg-quiet"), sel("sb-stall").disabled]).toEqual([t("np.minutes", { count: 30 }), t("np.hours", { count: 1 }), false]);
    // shown again: read again; a save before its answer: the read's answer, older, is left out
    showTab("extensions");
    expect(held.length).toBe(4);
    act(() => sel("sb-stall").click());
    expect([...document.querySelectorAll('.smc-listbox [role="option"]')].map((o) => (o as HTMLElement).dataset.value)).toEqual(["10", "15", "30", "60", "120", "240"]);
    act(() => (document.querySelector('.smc-listbox [role="option"][data-value="60"]') as HTMLElement).click());
    expect([held[4]!.path, held[4]!.body, document.activeElement === sel("sb-stall")]).toEqual(["/api/subagents/settings", { stalledMinutes: 60 }, true]);
    await act(async () => { held[4]!.go({ stalledMinutes: 60 }); });
    await act(async () => { held[2]!.go({ stalledMinutes: 30 }); held[3]!.go({ quietMinutes: 15 }); });
    expect([value("sb-stall"), value("bg-quiet")]).toEqual([t("np.hours", { count: 1 }), t("np.hours", { count: 1 })]);
    // a failed save: the card's line, the saved time kept; the next save clears the line
    act(() => sel("bg-quiet").click());
    act(() => (document.querySelector('.smc-listbox [role="option"][data-value="0"]') as HTMLElement).click());
    await act(async () => { held[5]!.fail(Object.assign(new Error("no"), { code: "bad_background_quiet", params: { max: 10080 } })); });
    const line = document.getElementById("np-msg")!;
    expect([value("bg-quiet"), line.hidden, line.className, line.textContent]).toEqual([t("np.hours", { count: 1 }), false, "pv-meta np-msg error", t("np.failed", { error: L.requestErrorText("bad_background_quiet", "no", { max: 10080 }) })]);
    act(() => sel("bg-quiet").click());
    expect([...document.querySelectorAll('.smc-listbox [role="option"]')].map((o) => (o as HTMLElement).dataset.value)).toEqual(["0", "15", "30", "60", "120", "240", "480"]);
    act(() => (document.querySelector('.smc-listbox [role="option"][data-value="0"]') as HTMLElement).click());
    await act(async () => { held[6]!.go({ quietMinutes: 0 }); });
    expect([value("bg-quiet"), line.hidden, held[6]!.body, document.activeElement === sel("bg-quiet")]).toEqual([t("np.never"), true, { quietMinutes: 0 }, true]);
    // the same time picked again: nothing sent
    act(() => sel("bg-quiet").click());
    act(() => (document.querySelector('.smc-listbox [role="option"][data-value="0"]') as HTMLElement).click());
    expect(held.length).toBe(7);
  });
});
