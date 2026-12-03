// Settings > Extensions as a React settings tab (Stage 3.1a, 3.2e, 5.6k; React since Stage 8.2b, D417):
// web/features/extensions' store and pane in happy-dom with a fake api and a fake vanilla side (what app.d/extensions.js
// lends: extSwitches, extCard, extListTaken; no-progress's extensionsDrawn). Replaces tests/ui-extensions.test.ts's
// "the tab's cards" (fnBody of extSwitchBlock / extGroupCard / extCards) and "GET to load, POST the choice, the old value
// back on a failure, relocalized while shown" (source regexes of loadExtensions / saveExtension / renderExtensions), and
// that file's live checks of takeExtensions / onExtensionsEvent's body. tests/e2e.test.ts and tests/e2e.d/ext-switches.ts
// click it in Chrome. Run: bun test tests/web-extensions.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, htmlSource, withLocale } from "./helpers/source.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render, waitFor } = W;
const { default: ExtensionsPane, msgText } = await import("../web/features/extensions/ExtensionsPane.tsx");
const S = await import("../web/features/extensions/store.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { resetBridge, install } = await import("../web/core/bridge.ts");
const L = (globalThis as any).PiaynLib;

const showTab = (tab: string) => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const ROWS = (on: Record<string, boolean> = {}) => ["context-files", "pr-watch", "push", "pr-comment", "background"].map((id) => ({ id, on: on[id] ?? id === "context-files", default: id === "context-files", set: false }));
const LIST = (rev = 1, on?: Record<string, boolean>, boot = "a") => ({ extensions: ROWS(on), rev, boot });

/** The vanilla side: extSwitches (counts its GETs), extCard (adds a marker to background's card), extListTaken, extensionsDrawn. */
function vanilla(get: () => unknown) {
  const v = { gets: 0, taken: [] as unknown[], drawn: 0, emitted: [] as string[], notices: [] as unknown[] };
  (globalThis as any).PiaynBridge = { ready: Promise.resolve(), resolve() {}, legacy: {
    extSwitches: async () => { v.gets++; const a = get(); if (a instanceof Error) throw a; return a; },
    extCard: (row: { id: string; on: boolean }, card: Element) => {
      v.emitted.push(row.id);
      if (row.id !== "background") return;
      const box = document.createElement("div");
      box.className = "bg-limit";
      box.textContent = `limit ${v.emitted.length}`;
      card.append(box);
    },
    extListTaken: (body: unknown) => v.taken.push(body),
    extensionsDrawn: () => { v.drawn++; },
  } };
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

beforeEach(() => { S.extStore.setState(S.extInitial()); delete (globalThis as any).PiaynBridge; });

describe("Stage 8.2b: Settings > Extensions (React)", () => {
  test("before the tab shows: the lede, no-progress's empty card, 'loading', a hidden line; nothing asked; no-progress told", async () => {
    const v = vanilla(() => LIST());
    pane();
    const col = document.querySelector("#st-extensions > .pv-col")!;
    expect([...col.children].map((n) => `${n.tagName}${n.id ? `#${n.id}` : ""}.${n.className}`)).toEqual(["P.pv-lede", "SECTION#np-card.card st-card se-card np-card", "DIV#se-list.se-list", "P#se-msg.pv-meta"]);
    expect([col.firstElementChild!.textContent, document.getElementById("np-card")!.getAttribute("aria-labelledby"), document.getElementById("np-card")!.childNodes.length]).toEqual([W.I18N.t("settings.extensions.lede"), "np-title", 0]);
    expect([list().textContent, msg().hidden, msg().getAttribute("role")]).toEqual([W.I18N.t("ext.loading"), true, "status"]);
    await act(async () => {});
    expect([v.gets, v.drawn]).toEqual([0, 1]);
    // no-progress fills its card; a render of the pane leaves it (React draws no children there)
    document.getElementById("np-card")!.append(Object.assign(document.createElement("h3"), { id: "np-title", textContent: "No progress" }));
    showTab("extensions");
    await waitFor(() => expect(v.gets).toBe(1));
    expect(document.getElementById("np-title")?.textContent).toBe("No progress");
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
  }));

  test("the feature: island settings:extensions, and what the vanilla page calls (bridgeCall names) and reads", async () => {
    resetBridge();
    try {
      await act(async () => { await import("../web/features/extensions/index.ts"); });
      const b = install();
      expect(b.islands()).toContain("settings:extensions");
      expect([b.provided.extensions, b.provided.extensionsEvent, b.provided.extensionsStreamOpen, b.provided.extensionsWant, b.provided.extensionsRedraw])
        .toEqual([S.extStore, S.onEvent, S.onStreamOpen, S.want, S.redraw]);
    } finally { act(() => resetBridge()); delete (globalThis as any).PiaynBridge; }
  });

  test("the page: an empty panel in index.html; the vanilla fragment keeps the shared parts only", () => {
    const html = htmlSource(), app = appSource();
    expect(html).toContain('<section id="st-extensions" class="st-pane" role="tabpanel" aria-labelledby="st-tab-extensions" tabindex="-1" hidden></section>');
    expect(existsSync(join(ROOT, "public", "app.d", "extensions.js"))).toBe(true);
    for (const gone of ["se-msg", "extBusy = ", "extensionGroups", "extCards("]) expect([gone, app.includes(gone)]).toEqual([gone, false]);
  });
});
