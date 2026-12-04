// The lib's exports by section (Stage 3.0e; public/lib.js and lib.d then, web/lib/*.ts since Stage 8.1g): every section adds its own names with Object.assign(api, {…}) right
// after its code instead of one shared export literal, and the append-only registries (COMMANDS, REQUEST_ERRORS,
// SETTINGS_TABS, SHORTCUTS) take a feature's entries through registerCommand / registerErrors / registerSettingsTab /
// registerShortcut next to its own code. Every name and registry entry of the Stage 3.0e snapshots
// (tests/fixtures/lib-exports.txt, tests/fixtures/request-errors.txt) is still there, in its order: nothing removed or
// renamed. Stage 3.0k: additions are free. A new export needs no fixture edit (the fixture is a floor, not the list;
// the duplicate / undefined / plain-name checks below cover every export), and the registries are checked only as
// ordered subsequences, here and in their owners' tests (tests/ui-commands, ui-providers, ui-launcher), so a feature
// that registers an entry touches none of these lines. Browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { libSource, loadLib, missingFrom, publicSource } from "./helpers/source.ts";
import { runLibOn, webLibFiles } from "./helpers/web-lib.ts";
import { installI18n } from "../web/core/i18n.ts";

const UI = loadLib();
const fixture = (name: string) => readFileSync(join(ROOT, "tests", "fixtures", name), "utf8").split("\n").filter(Boolean);

/**
 * A fresh copy of the lib (web/lib's modules, their types removed, in install order) run against its own root, with core's
 * REQUEST_ERRORS (not on PiaynLib; core-errors.ts exports it) and the register functions handed out: the page's PiaynLib, and this file's, are never
 * changed by the tests below. (The register functions are exports too since Stage 3.0h, for the lib.d fragments.)
 * `locale` (Stage 5.8k): the i18n runtime and the four dictionaries in that root first, as the page has them (`I18N`,
 * `dicts`), started in that language (the root's browser language: no switch of a runtime); without it a text is its key.
 */
function freshLib(locale = "") {
  const root: any = locale ? { navigator: { languages: [locale] } } : {};
  if (locale) {
    for (const f of I18N_LOCALES.map((l) => `i18n/${l}.js`)) new Function("window", publicSource(f))(root);
    installI18n(root);
    expect(root.PiaynI18n.init()).toBe(locale);
  }
  runLibOn(root, "root.inner = { REQUEST_ERRORS, UPLOAD_ERRORS, registerCommand, registerErrors, registerSettingsTab, registerShortcut };");
  return { lib: root.PiaynLib, I18N: root.PiaynI18n, dicts: root.PiaynLocales, ...root.inner };
}

/** The keys of an object literal's body as written (full-line comments left out; values are strings). */
function literalKeys(body: string): string[] {
  return [...body.replace(/^\s*\/\/.*$/gm, "").matchAll(/([A-Za-z_$][\w$]*)\s*:\s*"/g)].map((m) => m[1]);
}

/** The names in the source's Object.assign(api, {…}) calls, in source order (repeats kept). */
function assignedNames(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/Object\.assign\(api, \{([^}]*)\}\);/g)) out.push(...m[1].split(/[\s,]+/).filter(Boolean));
  return out;
}

describe("lib.js exports by section", () => {
  test("every Stage 3.0e name is still exported (none removed or renamed; new ones need no fixture edit); every value is defined", () => {
    expect(fixture("lib-exports.txt").filter((n) => !Object.hasOwn(UI, n))).toEqual([]);
    expect(Object.keys(UI).filter((k) => UI[k] === undefined)).toEqual([]);
  });

  test("every export is named in exactly one Object.assign(api, …) (two branches exporting a name would override silently); no export literal", () => {
    const src = libSource();
    const names = assignedNames(src);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    expect([...names].sort()).toEqual(Object.keys(UI).sort());
    expect(src.match(/const api(?:: any)? = \{[^}]/g)).toBeNull();
    expect(src.match(/const api(?:: any)? = \{\};/g)!.length).toBe(1);
    // every call in the code (not a comment) is the plain form the names above were read from
    expect(src.match(/^ *Object\.assign\(api,/gm)!.length).toBe(src.match(/Object\.assign\(api, \{[^}]*\}\);/g)!.length);
  });

  test("(Stage 8.8c, D433; 8.9a, D437) core.ts makes the export object and puts no name on it; its helpers are core-*.ts's (more than 200 names, each its module's named export, the same value)", async () => {
    const file = join(ROOT, "web", "lib", "core.ts");
    const src = readFileSync(file, "utf8");
    expect(assignedNames(src)).toEqual([]);
    const body = src.slice(src.indexOf("\nexport function install("));
    expect(body.split("\n").filter((l) => /^  \S/.test(l) && !/^  (root = r;|root\.PiaynLib = api;|return api;)/.test(l))).toEqual([]);
    let all = 0;
    for (const f of webLibFiles().filter((f) => /\/core-[\w-]+\.ts$/.test(f))) {
      const mod: any = await import(f);
      const names = assignedNames(readFileSync(f, "utf8"));
      all += names.length;
      expect([f, names.filter((n) => !Object.hasOwn(mod, n) || mod[n] !== UI[n])]).toEqual([f, []]);
    }
    expect(all).toBeGreaterThan(200);
  });

  test("(Stage 8.8f, D433) the feature modules: each name one puts on PiaynLib is also its named export, the same value; its install only registers (Stage 8.8v: its register(), web/core/lib-setup.ts's too) and collects", async () => {
    let all = 0;
    for (const file of webLibFiles().filter((f) => !f.endsWith("/core.ts"))) {
      const mod: any = await import(file);
      const src = readFileSync(file, "utf8");
      const names = assignedNames(src);
      all += names.length;
      expect([file, names.filter((n) => !Object.hasOwn(mod, n) || mod[n] !== UI[n])]).toEqual([file, []]);
      const body = src.slice(src.indexOf("\nexport function install("));
      // (a register call's argument may go on over more lines, indented deeper, closed by `});` / `);`)
      expect([file, body.split("\n").filter((l) => /^  \S/.test(l) && !/^  (Object\.assign\(api, |root = r;|const api = root\.PiaynLib;|register\(\);|\}\);|\);|\/\/ |\/\*\*| \*)/.test(l))]).toEqual([file, []]);
    }
    expect(all).toBeGreaterThan(400);
  });

  test("the names are only what the names say: plain identifiers of the closure, not renamed (`a: b`)", () => {
    for (const n of assignedNames(libSource())) expect([n, /^[A-Za-z_$][\w$]*$/.test(n)]).toEqual([n, true]);
  });
});

describe("lib.js registries (Stage 3.0e)", () => {
  test("COMMANDS: the Stage 3.0e names keep their order, help last; the features' commands (plan, until, schedule) come from their own sections", () => {
    const names = UI.COMMANDS.map((c: any) => c.name);
    expect(missingFrom(names, ["compact", "reset", "instructions", "model", "thinking", "stop", "changes", "export", "plan", "until", "schedule", "help"])).toEqual([]);
    expect(names.at(-1)).toBe("help");
    const src = libSource();
    const section = (head: string) => src.slice(src.indexOf(head), src.indexOf("  // ---- ", src.indexOf(head) + head.length));
    expect(section("// ---- plan mode")).toContain('registerCommand({ name: "plan", args: true, session: true });');
    expect(section('// ---- "done when" goals')).toContain('registerCommand({ name: "until", args: true, session: true });');
    expect(section("// ---- scheduled messages")).toContain('registerCommand({ name: "schedule", args: true, session: true });');
  });

  test("REQUEST_ERRORS: the Stage 3.0e codes still read their keys' texts; those under another key than their err.<code> keep their entries, in order (later codes may come anywhere)", () => {
    const f = freshLib("en");
    const want = fixture("request-errors.txt").map((l) => l.split(" "));
    // the snapshot's entries under another key are an ordered subsequence of the map (same key per code); since Stage
    // 5.8l a code whose key is its own err.<code> has none (requestErrorText reads that key without one)
    const entries = want.filter(([c, k]) => k !== `err.${c}`);
    expect(entries.length).toBeGreaterThan(0);
    expect(missingFrom(Object.entries(f.REQUEST_ERRORS) as string[][], entries, (a, b) => a[0] === b[0] && a[1] === b[1])).toEqual([]);
    for (const [code, key] of want) expect([code, f.lib.requestErrorText(code, "x")]).toEqual([code, f.I18N.t(key)]);
  });

  test("REQUEST_ERRORS codes and COMMANDS names are unique: every code in the literal and in all registerErrors({…}) once (a merge of two branches registering one code would override silently)", () => {
    const src = libSource();
    const head = /\n(?:export )?const REQUEST_ERRORS(?:: [^=]+)? = \{/.exec(src); // (top level since Stage 8.8c; exported since 8.9a)
    expect(head).not.toBeNull();
    const start = head!.index;
    const keys = literalKeys(src.slice(start + head![0].length, src.indexOf("\n};\n", start)));
    const calls = [...src.matchAll(/registerErrors\(\{([^}]*)\}\);/g)];
    expect(calls.length).toBeGreaterThan(5);
    for (const m of calls) keys.push(...literalKeys(m[1]));
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    // the reader saw every code: the same set as the map lib.js builds
    expect([...keys].sort()).toEqual(Object.keys(freshLib().REQUEST_ERRORS).sort());
    const names = UI.COMMANDS.map((c: any) => c.name);
    expect(names.filter((n: string, i: number) => names.indexOf(n) !== i)).toEqual([]);
  });

  // (Stage 5.8k, D315) requestErrorText and errText said different things for a code with an err.<code> text but no
  // entry (the server's words against the text): an entry is needed only for a code whose text is another key
  const PARAMS = { reason: "project_missing", max: 7, min: 1, count: 2, name: "X_NAME", names: ["A", "B"], client: "cursor", paths: "a.yml", places: "b.bin", status: 503, field: "f", index: 2 };
  test("requestErrorText: a code with no entry reads its err.<code> text when the dictionaries have one, in every language (the server's words otherwise); attachment codes keep theirs", () => {
    const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
    for (const l of I18N_LOCALES) {
      const f = freshLib(l);
      const free = Object.keys(f.dicts.ko).filter((k) => k.startsWith("err.")).map((k) => k.slice(4))
        .filter((c) => /^[a-z_]{1,40}$/.test(c) && !own(f.REQUEST_ERRORS, c) && !f.UPLOAD_ERRORS.has(c));
      expect(free.length).toBeGreaterThan(0);
      const shown = { ...PARAMS, reason: f.I18N.t(`deny.${PARAMS.reason}`) }; // (params.reason is a deny.<code> key, localized as for an entry)
      for (const c of free) expect([l, c, f.lib.requestErrorText(c, "SERVER", PARAMS)]).toEqual([l, c, f.I18N.t(`err.${c}`, shown)]);
      expect(f.lib.requestErrorText("fs", "SERVER")).toBe(f.I18N.t("upload.err.fs")); // (err.fs is there too: the attachment's text first, as before)
      for (const c of ["no_such_code_here", "toString", "constructor", "__proto__", "err", "", "Login_busy"]) expect([l, c, f.lib.requestErrorText(c, "SERVER")]).toEqual([l, c, "SERVER"]);
    }
  });

  test("no entry names its own code's err.<code> key (Stage 5.8l: requestErrorText reads that text without one, with the same params; 357 such entries went)", () => {
    expect(Object.entries(freshLib().REQUEST_ERRORS as Record<string, string>).filter(([c, k]) => k === `err.${c}`)).toEqual([]);
  });

  test("SETTINGS_TABS and SHORTCUTS: the Stage 3.0e entries keep their order, general the last tab", () => {
    expect(missingFrom(UI.SETTINGS_TABS, ["providers", "models", "projects", "general"])).toEqual([]);
    expect(UI.SETTINGS_TABS.at(-1)).toBe("general");
    const rows = (list: any[]) => list.flatMap(([sec, r]: any) => r.map(([keys, text]: any) => `${sec} ${keys} ${text}`));
    expect(missingFrom(UI.SHORTCUTS.map(([sec]: any) => sec), ["keys.general", "keys.sessions", "keys.composer"])).toEqual([]);
    expect(missingFrom(rows(UI.SHORTCUTS), rows([
      ["keys.general", [["Mod K", "keys.launcher"], ["?", "keys.help"], ["Esc", "keys.close"]]],
      ["keys.sessions", [["Alt 1 … Alt 9", "keys.jump"], ["Alt N", "keys.new"], ["Mod F", "keys.find"]]],
      ["keys.composer", [["Mod Enter", "keys.send"], ["Enter", "keys.newline"], ["/", "keys.commands"], ["@", "keys.mention"], ["↑", "keys.history"], ["Esc Esc", "keys.stop"]]],
    ]))).toEqual([]);
  });

  test("the register functions: commands before help in call order, error codes known, tabs before general once, shortcut rows appended", () => {
    const f = freshLib();
    const before = [UI.COMMANDS.length, UI.SETTINGS_TABS.length, UI.SHORTCUTS.length];
    const tabs = f.lib.SETTINGS_TABS.slice(0, -1);
    const lastRows = f.lib.SHORTCUTS.map(([s, rows]: any) => [s, rows.at(-1)]);
    f.registerCommand({ name: "aa", session: true }, { name: "bb" });
    f.registerCommand({ name: "cc", args: true, session: true });
    expect(f.lib.COMMANDS.map((c: any) => c.name).slice(-4)).toEqual(["aa", "bb", "cc", "help"]);
    expect(f.lib.parseCommand("/cc go")).toMatchObject({ name: "cc", arg: "go" });
    expect(f.lib.requestErrorText("new_code", "server text")).toBe("server text");
    f.registerErrors({ new_code: "err.new_code" });
    expect([f.lib.requestErrorText("new_code", "server text"), Object.keys(f.REQUEST_ERRORS).at(-1)]).toEqual(["err.new_code", "new_code"]);
    f.registerSettingsTab("sample");
    f.registerSettingsTab("sample");
    expect(f.lib.SETTINGS_TABS).toEqual([...tabs, "sample", "general"]);
    expect(f.lib.settingsRoute("settings/sample")).toBe("sample");
    // (Stage 3.8k) `after`: right after that tab; never after general, an unknown one: before general as without it
    f.registerSettingsTab("sample-after", "models");
    f.registerSettingsTab("sample-gen", "general");
    f.registerSettingsTab("sample-nope", "nope");
    const at = f.lib.SETTINGS_TABS;
    expect([at[at.indexOf("models") + 1], at.slice(-3)]).toEqual(["sample-after", ["sample-gen", "sample-nope", "general"]]);
    f.registerShortcut("keys.sessions", "Alt T", "keys.x");
    f.registerShortcut("keys.mine", "Mod J", "keys.y");
    expect(f.lib.SHORTCUTS.map(([s, rows]: any) => [s, rows.at(-1)])).toEqual([
      ...lastRows.map((r: any) => (r[0] === "keys.sessions" ? ["keys.sessions", ["Alt T", "keys.x"]] : r)), ["keys.mine", ["Mod J", "keys.y"]],
    ]);
    // this file's own PiaynLib is a separate copy, untouched
    expect([UI.COMMANDS.length, UI.SETTINGS_TABS.length, UI.SHORTCUTS.length]).toEqual(before);
  });
});
