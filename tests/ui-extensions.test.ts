// Settings > Extensions in the UI (Stage 3.1a): lib.d/extensions.js (the tab before general, its error codes,
// extensionRows / extensionChoice / extensionNote), the texts in every language, and source checks of index.html (the tab
// and its panel), app.js (App.settingsPane: selectTab and catchUp load a registered tab) and app.d/extensions.js (its
// registration lines). Stage 3.2e: extensionRev / extensionNewer (a restarted server's lower revisions under another
// boot are taken), and the live list (`event: extensions` replaces the list and re-renders the tab, no request; the newest
// revision stays; a stream that (re)opens reloads the tab when it shows). Browser-less; tests/e2e.test.ts switches one in
// a real page and sends it an event and a stream open. Stage 3.7k: the phone's settings tab bar (app.d/extensions.js
// stTabIntoView, settingsTab 17; css.d/extensions.css), checked in a real page by tests/e2e.d/mcp.ts at 390 / 360 / 320 px.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, between, cssSource, extSwitchSource, fnBody, hookFns, hooks, htmlSource, isDictionary, loadLib, missingFrom, missingKeys, publicSource, sseFns, sseRegs, uiSources, withLocale } from "./helpers/source.ts";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();

describe("lib.d/extensions.js", () => {
  test("the tab comes right before general (and opens by its URL); its error codes have texts", () => {
    // (another feature's tab may come between them: memory, Stage 3.1b)
    expect([UI.SETTINGS_TABS.filter((t: string) => t === "extensions" || t === "general"), UI.SETTINGS_TABS.at(-1)]).toEqual([["extensions", "general"], "general"]);
    expect(UI.settingsRoute("settings/extensions")).toBe("extensions");
    for (const code of ["unknown_extension", "bad_extension"]) expect(UI.requestErrorText(code, "server text")).toBe(I18N.t(`err.${code}`));
  });

  test("extensionRows: the server's rows with their texts (an id without texts shows itself); malformed rows left out", () => withLocale("en", () => {
    const rows = UI.extensionRows({ extensions: [
      { id: "context-files", on: false, default: true, set: true },
      { id: "brand-new", on: true, default: true, set: false },
      { id: "Bad", on: true, default: true }, { id: "x", on: "yes", default: true }, { on: true, default: true }, null, "s",
    ] });
    expect(rows).toEqual([
      { id: "context-files", on: false, default: true, set: true, title: I18N.t("ext.context-files.title"), desc: I18N.t("ext.context-files.desc") },
      { id: "brand-new", on: true, default: true, set: false, title: "brand-new", desc: "" },
    ]);
    expect(rows[0].title).toBe("Project context files (AGENTS.md / CLAUDE.md)");
    for (const v of [null, undefined, {}, { extensions: "x" }]) expect(UI.extensionRows(v)).toEqual([]);
    // rows already made go through again unchanged (a language switch re-derives only the texts)
    expect(UI.extensionRows({ extensions: rows })).toEqual(rows);
  }));

  test("extensionChoice: back at its default it follows the default (null); extensionNote: default or changed", () => {
    const row = { id: "context-files", on: true, default: true };
    expect([UI.extensionChoice(row, false), UI.extensionChoice({ ...row, on: false }, true)]).toEqual([{ id: "context-files", on: false }, { id: "context-files", on: null }]);
    expect(UI.extensionChoice({ id: "m", on: false, default: false }, true)).toEqual({ id: "m", on: true });
    expect(withLocale("en", () => [UI.extensionNote(row), UI.extensionNote({ ...row, on: false }), UI.extensionNote({ id: "m", on: false, default: false })]))
      .toEqual(["Default: on", "Changed (default: on)", "Default: off"]);
  });

  test("extensionRev: an answer's or an event's {rev, boot} (else null); extensionNewer: within a boot an event must be newer, an answer may equal; another boot always", () => {
    expect([UI.extensionRev({ rev: 5, boot: "a" }), UI.extensionRev('{"extensions":[],"rev":7,"boot":"b"}'), UI.extensionRev({}), UI.extensionRev({ rev: 5 }), UI.extensionRev({ rev: 5, boot: "" }), UI.extensionRev({ rev: 5, boot: 1 }), UI.extensionRev({ rev: "5", boot: "a" }), UI.extensionRev({ rev: NaN, boot: "a" }), UI.extensionRev("{bad"), UI.extensionRev(null)])
      .toEqual([{ rev: 5, boot: "a" }, { rev: 7, boot: "b" }, null, null, null, null, null, null, null, null]);
    const m = (rev: number, boot = "a") => ({ rev, boot });
    expect([UI.extensionNewer(m(5), m(5), true), UI.extensionNewer(m(6), m(5), true), UI.extensionNewer(m(4), m(5), true), UI.extensionNewer(m(5), m(5), false), UI.extensionNewer(m(4), m(5), false), UI.extensionNewer(m(1), null, true), UI.extensionNewer(null, m(9), true)])
      .toEqual([false, true, false, true, false, true, true]);
    // the page's sequence (app.d takeExtensions: a taken list's revision becomes the one shown) across a server restart
    // whose revisions start over below the one held (no wall clock in them): the new server's GET answer and events are
    // taken, its old revisions are not compared with the new ones
    let shown: any = null;
    const take = (body: unknown, event: boolean) => {
      const got = UI.extensionRev(body);
      if (!UI.extensionNewer(got, shown, event)) return false;
      if (got) shown = got;
      return true;
    };
    // (a5 answer, its own event; restart: b1 answer, its own event, a newer event, a late older answer)
    expect([take({ rev: 5, boot: "a" }, false), take('{"rev":5,"boot":"a"}', true), take({ rev: 1, boot: "b" }, false), take('{"rev":1,"boot":"b"}', true), take('{"rev":2,"boot":"b"}', true), take({ rev: 1, boot: "b" }, false)])
      .toEqual([true, false, true, false, true, false]);
    expect(shown).toEqual({ rev: 2, boot: "b" });
  });
});

// (Stage 5.6k, D294) GitHub's three switches on one card: lib.d registerExtensionGroup (a line in each member's fragment)
// and extensionGroups, app.d/extensions.js extCards / extGroupCard / extSwitchBlock; tests/e2e.d/ext-switches.ts clicks it
describe("Settings > Extensions: a group's card (GitHub)", () => {
  const row = (id: string, on = false) => ({ id, on, default: false, set: false, title: `T ${id}`, desc: `D ${id}` });
  test("extensionGroups: the members on one entry where the first stands, in the server's order (also apart, or one alone)", () => {
    for (const f of ["pr-watch", "push", "pr-comment"]) expect(publicSource(`lib.d/${f}.js`)).toContain(`api.registerExtensionGroup("github", "${f}");`);
    const ids = (out: any[]) => out.map((g) => (g.group ? `${g.group}[${g.rows.map((r: any) => r.id).join(",")}]` : g.row.id));
    expect(ids(UI.extensionGroups([row("memory"), row("webhooks"), row("pr-watch"), row("push"), row("pr-comment"), row("subagents")])))
      .toEqual(["memory", "webhooks", "github[pr-watch,push,pr-comment]", "subagents"]);
    expect(ids(UI.extensionGroups([row("push"), row("mcp"), row("pr-watch")]))).toEqual(["github[push,pr-watch]", "mcp"]);
    expect(ids(UI.extensionGroups([row("pr-comment")]))).toEqual(["github[pr-comment]"]);
    expect([UI.extensionGroups(null), UI.extensionGroups([])]).toEqual([[], []]);
    // a switch belongs to its first group; a bad name is not taken
    UI.registerExtensionGroup("sample", "push");
    UI.registerExtensionGroup("Bad", "sample-a");
    expect(ids(UI.extensionGroups([row("push"), row("sample-a")]))).toEqual(["github[push]", "sample-a"]);
    expect(missingKeys(["ext.group.github.title", "ext.group.github.desc"])).toEqual([]);
  });

  test("the tab's cards: one GitHub card with a labelled block per switch (its own text, Off / On, default line, extCard); the rest a card each", () => withLocale("en", () => {
    const app = appSource();
    const emitted: [string, string, string][] = [];
    const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const env = { el, t: I18N.t, extensionGroups: UI.extensionGroups, extensionNote: UI.extensionNote, extBusy: false,
      setRadio: (b: FakeEl, on: boolean) => b.setAttribute("aria-checked", String(on)), radioGroup: () => {}, saveExtension: () => {},
      App: { emit: (name: string, r: any, card: FakeEl) => emitted.push([name, r.id, card.className]) } };
    const cards: FakeEl[] = new Function(...Object.keys(env), `${["extSwitchBlock", "extGroupCard"].map((n) => `${fnBody(app, n)}\n}\n`).join("")}${fnBody(app, "extCards")} }\nreturn extCards;`)(...Object.values(env))(
      UI.extensionRows({ extensions: ["memory", "pr-watch", "push", "pr-comment", "mcp"].map((id) => ({ id, on: id === "push", default: false })) }));
    expect(cards.map((c) => [c.nodeName, c.className, c.dataset.ext ?? c.dataset.extGroup]))
      .toEqual([["SECTION", "card st-card se-card", "memory"], ["SECTION", "card st-card se-card se-group", "github"], ["SECTION", "card st-card se-card", "mcp"]]);
    const gh = cards[1]!;
    expect([gh.attrs["aria-labelledby"], gh.children[0]!.textContent, gh.children[1]!.textContent]).toEqual(["se-g-github", "GitHub", I18N.t("ext.group.github.desc")]);
    const subs = gh.children.slice(2) as FakeEl[];
    expect(subs.map((s) => [s.nodeName, s.className, s.dataset.ext, s.attrs.role, s.attrs["aria-labelledby"]]))
      .toEqual(["pr-watch", "push", "pr-comment"].map((id) => ["DIV", "se-sub", id, "group", `se-h-${id}`]));
    for (const s of subs) {
      const id = s.dataset.ext!;
      const [h, desc, seg, note] = s.children as FakeEl[];
      // each member's own title and description, byte for byte (the warnings stay where they were), its own switch
      expect([h!.nodeName, h!.id, h!.textContent, desc!.textContent, seg!.attrs.role, seg!.attrs["aria-labelledby"]])
        .toEqual(["H4", `se-h-${id}`, I18N.t(`ext.${id}.title`), I18N.t(`ext.${id}.desc`), "radiogroup", `se-h-${id}`]);
      expect(seg!.children.map((b: any) => [b.dataset.extOpt, b.attrs["aria-checked"]])).toEqual([["off", String(id !== "push")], ["on", String(id === "push")]]);
      expect(note!.textContent).toBe(UI.extensionNote({ on: id === "push", default: false }));
    }
    expect(I18N.t("ext.push.desc")).toContain("--auth off");
    // the extCard hook once per switch, its block the card a feature adds to (subagents' stalled time, background's limit)
    expect(emitted).toEqual([["extCard", "memory", "card st-card se-card"], ...["pr-watch", "push", "pr-comment"].map((id) => ["extCard", id, "se-sub"] as [string, string, string]), ["extCard", "mcp", "card st-card se-card"]]);
    expect(fnBody(app, "renderExtensions")).toContain("extCards(extList)");
    expect(cssSource()).toContain(".se-sub{ display:flex; flex-direction:column;");
  }));
});

describe("Settings > Extensions in the page", () => {
  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    // (another feature's own switch texts, ext.<id>.title / .desc, are that feature's test's: memory, webhooks, ...)
    const keys = Object.keys(dicts.en!).filter((k) => (k.startsWith("ext.") && !(/^ext\.[a-z0-9-]+\.(title|desc)$/.test(k) && !k.startsWith("ext.context-files."))) || k === "settings.extensions" || k === "settings.extensions.lede" || k.endsWith("_extension"));
    // (Stage 3.3c: Extensions' own keys in their order, not a count: another feature's key may match the filter too)
    expect(missingFrom(keys, ["settings.extensions", "settings.extensions.lede", "ext.on", "ext.off", "ext.stateOn", "ext.stateOff", "ext.note.default", "ext.note.changed", "ext.loading", "ext.loadFailed", "ext.none", "ext.saveFailed", "ext.savedOn", "ext.savedOff", "ext.context-files.title", "ext.context-files.desc", "err.unknown_extension", "err.bad_extension"])).toEqual([]);
  });

  test("index.html: the tab before general and its panel (lede, list, status line)", () => {
    const html = htmlSource();
    expect(html).toContain('<button id="st-tab-extensions" class="st-tab" type="button" role="tab" data-tab="extensions" aria-controls="st-extensions" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-puzzle"/></svg><span data-i18n="settings.extensions"></span></button>');
    expect(html.indexOf('id="st-tab-extensions"')).toBeLessThan(html.indexOf('id="st-tab-general"'));
    const pane = html.slice(html.indexOf('<section id="st-extensions"'), html.indexOf('<section id="st-general"'));
    expect(pane).toContain('role="tabpanel" aria-labelledby="st-tab-extensions" tabindex="-1" hidden');
    for (const s of ['data-i18n="settings.extensions.lede"', 'id="se-list"', 'id="se-msg" class="pv-meta" role="status" hidden']) expect(pane).toContain(s);
    expect((html.match(/id="i-puzzle"/g) ?? []).length).toBe(1);
  });

  test("app.js: a registered pane loads when its tab is selected and when the page catches up; registration checked", () => {
    const app = appSource();
    expect(between(app, "function selectTab(")).toContain("else if (settingsPanes.has(tab)) settingsPanes.get(tab)();\n  else if (tab === \"general\") syncSettingsGeneral();");
    expect(fnBody(app, "catchUp")).toContain("else if (settingsPanes.has(settingsTab)) settingsPanes.get(settingsTab)();");
    const reg = between(app, "App.settingsPane = ", "\n};\n");
    expect(reg).toContain("settingsPanes.has(tab) || !SETTINGS_TABS.includes(tab) || !$(`st-tab-${tab}`) || !$(`st-${tab}`)");
    // one registration per tab, on one line at column 0, from the feature's fragment
    expect([...app.matchAll(/^App\.settingsPane\("([\w-]+)", \{ load: (\w+) \}\);$/gm)].map((m) => [m[1], m[2]])).toContainEqual(["extensions", "loadExtensions"]);
    expect(publicSource("app.js").indexOf("App.settingsPane(\"extensions\"")).toBeGreaterThan(app.indexOf("// ---- Settings > Extensions"));
  });

  test("app.d/extensions.js: GET to load, POST the choice, the old value back on a failure, relocalized while shown", () => {
    const app = appSource();
    const load = fnBody(app, "loadExtensions");
    expect(load).toContain("const r = await extSwitches();"); // (Stage 5.3k: the GET a stream's open shares)
    // a fresh list (not older than the one shown) clears the last save's line (it may contradict a switch changed in
    // another tab), and the line is hidden
    expect(load).toContain("if (takeExtensions(r, false)) extMsg = null;");
    expect(fnBody(app, "renderExtensions")).toContain("setExtMsg(extMsg && extMsg.fn, extMsg && extMsg.kind);");
    // a load that a save overtook does not overwrite the save's answer
    expect(load).toContain("if (seq !== extSeq) return;");
    const save = fnBody(app, "saveExtension");
    expect(save).toContain('api("/api/extensions", { method: "POST", body: JSON.stringify(extensionChoice(row, on)) })');
    // a failure puts back the last list the server sent (an event during the save may have changed it); an answer older
    // than an event seen meanwhile leaves that event's list and shows no saved line
    expect(save).toContain("extList = extServer;");
    expect(save).toContain("else { extList = extServer; setExtMsg(null); }");
    expect(save).not.toContain("prev");
    // a click on the state shown still POSTs (the card may be stale: changed from another tab)
    expect(save).toContain("if (extBusy || !row) return;");
    expect(save).not.toContain("row.on === on");
    expect(save).toContain("extSeq++;");
    expect(fnBody(app, "extSwitchBlock")).toContain('radioGroup(seg, (b) => saveExtension(row.id, b.dataset.extOpt === "on"));');
    expect(hookFns(app, "relocalize")).toContain('() => { if (page === "settings" && settingsTab === "extensions") renderExtensions(); }');
    expect(cssSource()).toContain(".se-list{ display:flex; flex-direction:column;");
  });

  // (Stage 5.3k, review fe-perf §2 / fe-dup §2) one GET at a stream's open for every switch reader, one parse of an event
  // for its ten handlers; tests/e2e.d/ext-switches.ts counts the GETs in a real page
  test("extSwitches: one GET while one is under way, a new one after; extEventBody: an event parsed once", async () => {
    const app = appSource();
    const calls: { go: (v: any) => void; fail: (e: any) => void }[] = [];
    const api = (path: string) => { expect(path).toBe("/api/extensions"); return new Promise((go, fail) => calls.push({ go, fail })); };
    const h = new Function("api", `${extSwitchSource(app)}\nreturn { extSwitches, extEventBody, under: () => extSwitchesLoad };`)(api);
    const a = h.extSwitches(), b = h.extSwitches();
    expect([a === b, calls.length]).toEqual([true, 1]);
    const list = { extensions: [{ id: "sample", on: true }], rev: 1, boot: "b" };
    calls[0]!.go(list);
    expect([await a, await b]).toEqual([list, list]);
    expect(h.under()).toBeNull();
    // settled: the next asks again; a failure reaches every caller, and the one after asks again
    const c = h.extSwitches(), d = h.extSwitches();
    expect(calls.length).toBe(2);
    calls[1]!.fail(new Error("offline"));
    expect(await Promise.allSettled([c, d]).then((r) => r.map((x) => x.status))).toEqual(["rejected", "rejected"]);
    void h.extSwitches();
    expect(calls.length).toBe(3);
    // an event's body: parsed at the first handler's call, the same object for the rest; not JSON: null
    let reads = 0;
    const ev = { get data() { reads++; return JSON.stringify(list); } };
    const first = h.extEventBody(ev);
    expect([first, h.extEventBody(ev) === first, h.extEventBody(ev) === first, reads]).toEqual([list, true, true, 1]);
    expect(h.extEventBody({ data: "{" })).toBeNull();
    // every reader of the switches uses them: no other GET of the list, no handler of the event parses it itself
    for (const f of ["push", "spend", "session-tags", "design", "ssh", "extensions"]) {
      const src = publicSource(`app.d/${f}.js`);
      expect([f, [...src.matchAll(/api\("\/api\/extensions"\)/g)].length]).toEqual([f, f === "extensions" ? 1 : 0]);
    }
    const handlers = sseRegs(app).filter((r) => r.event === "extensions").map((r) => r.fn);
    for (const fn of ["onExtensionsEvent", "onMemSwitch", "onMcpSwitch", "onPipSwitch", "onPushSwitch", "onSpendSwitch", "onTagSwitch", "onDesignSwitch", "onSshSwitch"]) expect(handlers).toContain(fn);
    for (const fn of handlers.filter((f) => /^\w+$/.test(f))) expect([fn, fnBody(app, fn).includes("JSON.parse(ev.data)"), fnBody(app, fn).includes("extEventBody(ev)")]).toEqual([fn, false, true]);
    // a stream's open: the switch readers share it, also while Settings > Extensions shows (that tab's load joins it)
    for (const fn of ["loadPushSwitch", "loadSpendSwitch", "loadTagSwitch", "onDesignStreamOpen"]) {
      expect([fn, fnBody(app, fn).includes("await extSwitches()"), fnBody(app, fn).includes('settingsTab === "extensions"')]).toEqual([fn, true, false]);
    }
  });

  test("the phone's settings tab bar (3.7k): scrolls on its own below 600px, the chosen tab kept in view (settingsTab 17, a resize)", () => {
    const app = appSource(), css = cssSource();
    expect(hooks(app, "settingsTab").find((h) => h.fn === "stTabIntoView")).toEqual({ fn: "stTabIntoView", order: 17 });
    // a new tab only (catchUp announces the same one again: a bar a person scrolled stays), not before the bar is laid out
    expect(fnBody(app, "stTabIntoView")).toContain("if (!bar || !bar.clientWidth || tab === stTabSeen) return;");
    expect(fnBody(app, "stTabShow")).toContain("bar.scrollWidth > bar.clientWidth");
    expect(app).toContain("for (const n of [$(\"st-tabs\"), ...$(\"st-tabs\").querySelectorAll('[role=\"tab\"]')]) ro.observe(n);");
    const phone = between(css, "@media (max-width: 599px){\n  .st-tabs{", "}\n}");
    for (const r of [".st-tabs{ overflow-x:auto;", ".st-tab{ flex:0 0 auto; }", ".st-tab:not([aria-selected=true]){ min-width:40px;"]) expect([r, phone.includes(r)]).toEqual([r, true]);
    expect(css).toContain(".st-tab:not([aria-selected=true]){ min-width:44px; }");
    expect(css).not.toContain("@media (max-width: 359px){ .st-tab .i{ display:none; } }");
  });

  test("live (3.2e): event: extensions on both streams replaces the list, re-renders the tab, sends no request", () => {
    const app = appSource();
    // (other features may listen too, e.g. memory's banner (3.2f): the tab's own handler, first, on both streams)
    const reg = sseRegs(app).filter((r) => r.event === "extensions" && r.fn === "onExtensionsEvent");
    expect(reg.map((r) => [r.fn, r.stream])).toEqual([["onExtensionsEvent", "both"]]);
    expect(reg[0]!.order % 10).toBe(3); // (track 3.2e's digit)
    for (const stream of ["session", "list"] as const) expect(sseFns(app, stream, "extensions")[0]).toBe("onExtensionsEvent");
    const take = fnBody(app, "takeExtensions");
    expect(take).toContain("if (!extensionNewer(rev, extRev, event)) return false;\n  if (rev) extRev = rev;");
    expect(take).toContain("extList = extServer = extensionRows(body);");
    const on = fnBody(app, "onExtensionsEvent");
    // nothing new (its own save's event after the answer, a repeat): nothing re-rendered, the saved line kept
    expect(on).toContain("if (!takeExtensions(body, true)) return;");
    // a GET started before the change is left out (the stale-GET guard)
    expect(on).toContain("extSeq++;");
    expect(on).toContain('if (page === "settings" && settingsTab === "extensions") renderExtensions();');
    expect(on).not.toMatch(/\bapi\(|fetch\(|loadExtensions\(/);
    // the save's answer goes through the same revision check
    expect(fnBody(app, "saveExtension")).toContain("if (takeExtensions(r, false)) setExtMsg(");
    // a stream that opens or reconnects (EventSource's own `open`) reloads the tab when it shows: an event sent while it
    // was down is not replayed
    const open = sseRegs(app).filter((r) => r.event === "open" && r.fn === "onExtensionsStreamOpen");
    expect(open.map((r) => r.stream)).toEqual(["both"]);
    expect(open[0]!.order % 10).toBe(3);
    for (const stream of ["session", "list"] as const) expect(sseFns(app, stream, "open")).toContain("onExtensionsStreamOpen");
    expect(fnBody(app, "onExtensionsStreamOpen")).toEndWith('{\n  if (page === "settings" && settingsTab === "extensions") loadExtensions();');
  });

  // Stage 6.5b (D353): the host mode's switch "host-projects" (Stage 4.7c, D220) went from the server in 6.5a; its page
  // went with it: the three fragments, Settings > Projects' sandbox line, button and dialog, the topbar chip's shield,
  // the folder picker's note, the switch's texts and the route's codes in every language, the shield-off icon
  test("(Stage 6.5b) no host mode in the page: no fragment, no handler, no texts, no icon", () => {
    const sources = uiSources();
    expect(sources.map((s) => s.name).filter((n) => /host-mode/.test(n))).toEqual([]);
    expect(["app.d/host-mode.js", "lib.d/host-mode.js", "css.d/host-mode.css"].filter((f) => existsSync(join(ROOT, "public", f)))).toEqual([]);
    const app = appSource();
    for (const h of ["projectRow", "projectChip", "pickerFoot"]) expect([h, hookFns(app, h)]).toEqual([h, []]);
    // (Stage 6.6r) and the three seams themselves: not in the hooks' list, emitted nowhere in the page
    const declared: string[] = JSON.parse(/const App = window\.PiaynLib\.hookRegistry\((\[[^\]]*\])\);/.exec(app)![1]!);
    expect(["projectRow", "projectChip", "pickerFoot"].filter((h) => declared.includes(h) || sources.some((s) => s.src.includes(`emit("${h}"`)))).toEqual([]);
    expect(sseRegs(app).filter((r) => /^hm[A-Z]/.test(r.fn)).map((r) => r.fn)).toEqual([]);
    expect(["host-projects", "/sandbox`", "hostMode", "shield-off", "sp-sandbox", "hm-chip", "hm-pk-note"].filter((w) => sources.some((s) => !isDictionary(s.name) && s.src.includes(w)))).toEqual([]);
    expect(Object.keys(UI).filter((k) => /^hostMode/.test(k))).toEqual([]);
    for (const loc of I18N_LOCALES) {
      const d = publicSource(`i18n/${loc}.js`);
      expect([loc, [...d.matchAll(/^\s*"((?:ext\.host-projects|hm)\.[\w.-]+|err\.(?:host_projects_off|sandbox_confirm|bad_sandbox|host_unsafe_project|host_overlap|host_remote_project))":/gm)].map((m) => m[1]), d.includes("// ---- host-mode")]).toEqual([loc, [], false]);
    }
  });

  // Stage 6.5c (D353): no text says the tools, background tasks, goal checks, MCP servers, Archify or language servers run
  // in (or outside) a sandbox, or that an SSH host differs by having none: every local project runs on this computer as
  // the user since 6.4a (D351). A design page's isolated frame is said without the word too.
  test("(Stage 6.5c) no text in any language says sandbox", () => {
    for (const loc of I18N_LOCALES) {
      const src = publicSource(`i18n/${loc}.js`);
      // (every value: one with a comment after it too, escapes kept; the count is the dictionary's whole key set)
      const values = [...src.matchAll(/^\s*"([^"]+)":\s*"((?:[^"\\]|\\.)*)"/gm)];
      expect([loc, values.length]).toEqual([loc, Object.keys((globalThis as any).PiaynLocales[loc]).length]);
      const said = values.filter((m) => /sandbox|샌드박스|サンドボックス|沙箱|沙盒/i.test(m[2]!)).map((m) => m[1]);
      expect([loc, said]).toEqual([loc, []]);
      // (6.5f) ext.ssh.desc, rewritten in 6.5c, no longer says Archify is off for remote projects: it runs on this
      // server for them since Stage 3.9m (D175; src/ssh/types.ts SSH_REMOTE_OFF is push since wave 7.6, D402)
      expect([loc, values.find((m) => m[1] === "ext.ssh.desc")![2]!.includes("Archify")]).toEqual([loc, false]);
    }
  });
});
