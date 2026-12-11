// related: whole-tree web/core/
// Settings > Extensions in the UI (Stage 3.1a): lib.d/extensions.js (the tab before general, its error codes,
// extensionRows / extensionChoice / extensionNote) and the texts in every language. Stage 3.2e: extensionRev /
// extensionNewer (a restarted server's lower revisions under another boot are taken). Browser-less. Since Stage 8.7g
// (D426) the page's parts are React: the tab and the shared GET, event parsing and streams in
// tests/web-extensions.test.tsx, the dialog and the phone's tab bar (Stage 3.7k) in tests/web-settings.test.tsx;
// tests/e2e.test.ts switches one in a real page and sends it an event and a stream open.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { headSource, cssSource, htmlSource, isDictionary, loadLib, missingFrom, missingKeys, publicSource, uiSources, withLocale } from "./helpers/source.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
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
    for (const f of ["pr-watch", "push", "pr-comment"]) expect(publicSource(`lib.d/${f}.js`)).toContain(`  registerExtensionGroup("github", "${f}");`); // (Stage 8.8v: its register())
    expect(readFileSync(join(ROOT, "web/features/pr-create/index.ts"), "utf8")).toContain(`registerExtensionGroup("github", "pr-create");`); // (Stage 9.9f: in the feature's first lines)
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

});

describe("Settings > Extensions in the page", () => {
  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    // (another feature's own switch texts, ext.<id>.title / .desc, are that feature's test's: memory, webhooks, ...)
    const keys = Object.keys(dicts.en!).filter((k) => (k.startsWith("ext.") && !(/^ext\.[a-z0-9-]+\.(title|desc)$/.test(k) && !k.startsWith("ext.context-files."))) || k === "settings.extensions" || k === "settings.extensions.lede" || k.endsWith("_extension"));
    // (Stage 3.3c: Extensions' own keys in their order, not a count: another feature's key may match the filter too)
    expect(missingFrom(keys, ["settings.extensions", "settings.extensions.lede", "ext.on", "ext.off", "ext.stateOn", "ext.stateOff", "ext.note.default", "ext.note.changed", "ext.loading", "ext.loadFailed", "ext.none", "ext.saveFailed", "ext.savedOn", "ext.savedOff", "ext.context-files.title", "ext.context-files.desc", "err.unknown_extension", "err.bad_extension"])).toEqual([]);
  });

  // Stage 6.5b (D353): the host mode's switch "host-projects" (Stage 4.7c, D220) went from the server in 6.5a; its page
  // went with it: the three fragments, Settings > Projects' sandbox line, button and dialog, the topbar chip's shield,
  // the folder picker's note, the switch's texts and the route's codes in every language, the shield-off icon
  test("(Stage 6.5b) no host mode in the page: no fragment, no handler, no texts, no icon", () => {
    const sources = uiSources();
    expect(sources.map((s) => s.name).filter((n) => /host-mode/.test(n))).toEqual([]);
    expect(["app.d/host-mode.js", "lib.d/host-mode.js", "css.d/host-mode.css"].filter((f) => existsSync(join(ROOT, "public", f)))).toEqual([]);
    // (Stage 8.9c: the page as it runs registers none of them - an unknown hook name throws there - and calls none)
    expect(["projectRow", "projectChip", "pickerFoot"].filter((h) => pageRegistries().called.includes(h))).toEqual([]);
    // (Stage 6.6r) and the three seams themselves: not in the hooks' list, emitted nowhere in the page
    const declared: string[] = JSON.parse(/hookRegistry\((\[[^\]]*\])\)/.exec(headSource())![1]!); // (the page head, Stage 8.8e)
    expect(["projectRow", "projectChip", "pickerFoot"].filter((h) => declared.includes(h) || sources.some((s) => s.src.includes(`emit("${h}"`)))).toEqual([]);
    expect([...names(pageFiles()).ids].filter((n) => /^hm[A-Z]/.test(n))).toEqual([]);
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
