// The page's frame (Stage 8.8t, D430): web/core/Shell.tsx in happy-dom, drawn into #root as web/core/app-start.ts
// draws it (web/core/app-root.tsx drawApp, Stage 8.9e). Its fixed ids, roles and ARIA (the e2e steps, the page and the features find them by id), its texts after a
// language switch (t(), no data-i18n), and what the page and the islands put in it surviving a new render: a host
// span's island root, a node the page appended, an attribute the page changed. index.html keeps only #root and #layers.
// Run: bun run t tests/web-app-shell.test.tsx (tests/web-shell.test.tsx is the "!cmd" feature's)
import { afterAll, describe, expect, test } from "bun:test";
import { createRoot, type Root } from "react-dom/client";
import { pageDoc } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";

let shell: Root, rootEl: HTMLElement, link: HTMLLinkElement;
// (before webEnv's: the frame goes while the page's globals are still there)
afterAll(() => { W.act(() => shell.unmount()); rootEl.remove(); link.remove(); });
const W = await webEnv();
const { act } = W;
const { drawApp: drawShell } = await import("../web/core/app-root.tsx");
const { MODALS, OPEN_MODALS } = await import("../web/core/host-modal.ts");

const IDS = [
  "login", "app", "sidebar", "side-close", "new", "new-pick", "search", "tag-filter-slot", "launch-btn", "search-kbd", "tag-filter",
  "side-view", "sessions", "settings-btn", "logout", "scrim", "menu", "proj-chip-host", "title-host", "title-input", "tb-pills",
  "instr-chip", "goal-chip", "sched-chip", "meter", "changes-btn", "new-top", "top-more-host", "find", "log", "forked", "earlier", "earlier-btn",
  "hist", "col", "empty-sub", "setup-cta", "jump-latest", "ask-dock", "run-line", "queue-bar", "plan-bar", "esc-hint-host", "setup-bar",
  "setup-text", "setup-link", "shell-bar-host", "notice-host", "model-menu-host", "mention-host", "cmd-host", "form", "attachments",
  "composer-box", "attach", "file-input", "hm-tools", "chip-host", "plan-chip-host", "composer-send", "aside", "settings", "picker", "changes", "confirm",
  "ctx-dialog", "viewer",
];
const HOSTS = ["tag-filter-slot", "tag-filter", "side-view", "sessions", "proj-chip-host", "title-host", "tb-pills", "goal-chip", "sched-chip", "meter",
  "changes-btn", "top-more-host", "find", "forked", "hist", "col", "ask-dock", "run-line", "queue-bar", "plan-bar", "esc-hint-host", "shell-bar-host", "notice-host",
  "model-menu-host", "mention-host", "cmd-host", "attachments", "composer-box", "hm-tools", "chip-host", "plan-chip-host", "composer-send", "settings",
  "picker", "changes", "confirm", "ctx-dialog", "viewer", "login", "aside"];

const $ = (id: string) => document.getElementById(id) as HTMLElement;
link = document.createElement("link");
link.id = "icons"; link.rel = "preload"; link.setAttribute("href", "/assets/icons.0123456789ab.svg");
document.head.append(link);
rootEl = document.createElement("div");
rootEl.id = "root";
document.body.append(rootEl);
W.I18N.setLocale("ko", { persist: false });
act(() => { shell = drawShell(rootEl); });

describe("web/core/Shell.tsx (Stage 8.8t, D430)", () => {
  test("drawn at once (flushSync): the fixed ids in their order, roles and ARIA; every host empty; icons from #icons", () => {
    expect([...rootEl.querySelectorAll("[id]")].map((n) => n.id)).toEqual(IDS);
    for (const id of HOSTS) expect([id, $(id).childNodes.length]).toEqual([id, 0]);
    expect([$("tag-filter").getAttribute("role"), $("side-view").getAttribute("role"), $("find").getAttribute("role")]).toEqual(["group", "radiogroup", "search"]);
    // (was ui-find's index.html check) find's bar: hidden, right after the top bar and before the log
    const find = $("find");
    expect([find.tagName, find.className, find.hidden, find.previousElementSibling!.matches("header.topbar"), find.nextElementSibling!.id]).toEqual(["DIV", "find-bar view-chat", true, true, "log"]);
    expect(["new-pick", "launch-btn", "settings-btn", "menu", "sched-chip", "meter", "changes-btn"].map((id) => [id, $(id).getAttribute("aria-haspopup"), $(id).getAttribute("aria-expanded"), $(id).getAttribute("aria-controls")])).toEqual([
      ["new-pick", "menu", "false", "project-menu"], ["launch-btn", "dialog", null, "launcher"], ["settings-btn", "dialog", null, null],
      ["menu", null, "false", "sidebar"], ["sched-chip", "dialog", null, null], ["meter", "dialog", "false", null], ["changes-btn", "dialog", null, null],
    ]);
    // the modals over everything, outside #app (it can be inert), in stacking order; the title's input in the top bar
    expect([...rootEl.children].map((n) => n.id)).toEqual(["login", "app", "picker", "changes", "confirm", "ctx-dialog", "viewer"]);
    expect([$("title-input").closest(".topbar") !== null, $("title-input").parentElement!.className, ($("title-input") as HTMLInputElement).maxLength, $("title-input").hidden]).toEqual([true, "title", 80, true]);
    // the host modals find themselves and the other open ones in #root (useHostModal, revealHost, peek)
    expect(["picker", "changes", "confirm", "ctx-dialog", "viewer"].map((id) => $(id).matches(MODALS))).toEqual([false, true, true, true, true]);
    expect(document.querySelectorAll(OPEN_MODALS).length).toBe(0);
    expect([$("app").hidden, $("login").hidden, $("settings").hidden, $("viewer").className]).toEqual([true, true, true, "confirm viewer"]);
    const uses = [...rootEl.querySelectorAll("use")].map((u) => u.getAttribute("href")!);
    expect([uses.length, uses.every((u) => u.startsWith("/assets/icons.0123456789ab.svg#i-"))]).toEqual([14, true]);
    // (Stage 9.8d, D459) no suggestion chips (F1) nor key hint (F3); #setup-cta a text button (F2); the glass: the top bar, the
    // composer and the sidebar (their ancestors never a backdrop root); #aside the right panel (web/features/aside), hidden
    expect([document.querySelectorAll(".chips, .empty .chip-btn, .composer .hint").length, $("setup-cta").className]).toEqual([0, "btn setup-cta"]);
    expect([".topbar", "#form", "#sidebar", "#run-line"].map((s) => document.querySelector(s)!.classList.contains("glass"))).toEqual([true, true, true, true]); // (Stage 12.4a, D631: the line above the composer, its cells place composer.runLine)
    expect([$("aside").hidden, $("aside").className, $("aside").parentElement!.id, $("aside").previousElementSibling!.className]).toEqual([true, "aside", "app", "main"]);
    // (Stage 8.7b) the @ popup's host: a span in the composer's wrap (before the form: IDS above)
    expect([$("mention-host").tagName, $("mention-host").className, !!$("mention-host").closest(".composer-wrap")]).toEqual(["SPAN", "host-part", true]);
    // (Stage 9.9c, D466, F16) the composer's attach button is a "+" (the same action)
    expect($("attach").querySelector("use")!.getAttribute("href")!.endsWith("#i-plus")).toBe(true);
    // (Stage 10.1c) the search row's keys only as the launcher button's tooltip (#search-kbd kept for its text); #new-top
    // kept for its click (the drawer's and the home's New session are the ways in) but shown at no width
    expect([$("search-kbd").hidden, $("new-top").hidden, $("new").className]).toEqual([true, true, "new-btn"]);
  });

  test("(Stage 9.8d) the later waves' places: main.home in the empty view, main.board after #log, side.toggle before #side-view", async () => {
    const { part, releaseParts } = await import("../web/core/places.tsx");
    act(() => {
      releaseParts();
      part("main.home", () => <div id="t-home" />);
      part("main.board", () => <div id="t-board" />);
      part("side.toggle", () => <div id="t-toggle" />);
    });
    expect([$("t-home").closest(".empty") !== null, $("t-board").previousElementSibling!.id, $("t-toggle").nextElementSibling!.id]).toEqual([true, "log", "side-view"]);
  });

  test("a language switch draws the texts again (ko -> en); the page's and the islands' changes stay", async () => {
    const ko = { side: W.I18N.t("sidebar.label"), neu: W.I18N.t("session.new") };
    // what the page and the features do to the frame: an island in a host, a node appended, attributes changed
    const island = createRoot($("composer-send"));
    act(() => island.render(<button id="send">x</button>));
    const row = document.createElement("div");
    row.className = "row";
    $("col").append(row);
    $("app").hidden = false;
    $("new-pick").setAttribute("aria-expanded", "true");
    $("search-kbd").textContent = "⌘ K";
    ($("search") as HTMLInputElement).value = "abc";
    const send = $("send");
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    try {
      expect([$("sidebar").getAttribute("aria-label"), $("new").textContent, $("new-top").title, ($("search") as HTMLInputElement).placeholder, $("setup-cta").textContent, $("instr-chip").textContent, $("attachments").getAttribute("aria-label")])
        .toEqual(["sidebar.label", "session.new", "session.new", "search.placeholder", "empty.setupCta", "pill.instructions", "composer.attachments"].map((k) => W.I18N.t(k)));
      expect([W.I18N.t("sidebar.label") !== ko.side, W.I18N.t("session.new") !== ko.neu]).toEqual([true, true]);
      expect([$("send"), $("col").lastElementChild, $("app").hidden, $("new-pick").getAttribute("aria-expanded"), $("search-kbd").textContent, ($("search") as HTMLInputElement).value])
        .toEqual([send, row, false, "true", "⌘ K", "abc"]);
    } finally {
      act(() => island.unmount());
      row.remove();
      $("app").hidden = true;
      await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    }
  });

  test("index.html: the head, #root and #layers; no data-i18n; the markup checks read the frame in #root", () => {
    // (Stage 11.7e, D585) the page parsed (tests/helpers/sheet.ts pageDoc: index.html, #root holding the frame)
    const doc = pageDoc(), body = doc.body;
    const own = [...body.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent!.trim())).map((n) => (n.nodeType === 1 ? `#${(n as Element).id}` : n.textContent!.trim().split(/\s+/).join(" ")));
    expect(own).toEqual(["#root", "#layers", "{{I18N_DICT}} {{WEB_MODULES}}"]);
    expect(doc.getElementById("layers")!.childNodes.length).toBe(0);
    expect([!!doc.querySelector("[data-i18n]"), !!doc.querySelector("head link[rel=preload]#icons"), !!doc.querySelector('head link[rel=preload][as=fetch][href="/api/me"][crossorigin]')]).toEqual([false, true, true]);
    for (const id of IDS) expect([id, !!doc.getElementById(id)]).toEqual([id, true]);
    // (Stage 11.7g, D585; was tests/activity.test.ts) the favicon the tab's marks swap (web/features/sidebar/marks.ts syncTab)
    const icon = doc.querySelector("head > link#favicon");
    expect([icon?.getAttribute("rel"), icon?.getAttribute("href"), icon?.getAttribute("type")]).toEqual(["icon", "/favicon.svg", "image/svg+xml"]);
    const settings = doc.getElementById("settings")!, picker = doc.getElementById("picker")!;
    expect([settings, picker].map((n) => [n.className, n.hasAttribute("hidden"), n.childNodes.length])).toEqual([["settings", true, 0], ["picker", true, 0]]);
    expect([settings.parentElement!.lastElementChild === settings, settings.parentElement!.nextElementSibling === picker]).toEqual([true, true]);
  });
});
