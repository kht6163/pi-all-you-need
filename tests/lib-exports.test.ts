// The lib's exports (Stage 3.0e; public/lib.js and lib.d then, web/lib/*.ts since Stage 8.1g; Stage 8.8c–8.8f each
// helper a module's named export; Stage 11.4s: the one object web/lib/index.ts made of them is gone, the tests take
// every module's named exports, tests/helpers/web-lib.ts libObject), and the append-only registries (COMMANDS,
// REQUEST_ERRORS, SETTINGS_TABS, SHORTCUTS) take a feature's entries through registerCommand / registerErrors /
// registerSettingsTab / registerShortcut next to its own code. Every name and registry entry of the Stage 3.0e snapshots
// (tests/fixtures/lib-exports.txt, tests/fixtures/request-errors.txt) is still there, in its order: nothing removed or
// renamed. Stage 3.0k: additions are free. A new export needs no fixture edit (the fixture is a floor, not the list;
// the duplicate / undefined checks below cover every export), and the registries are checked only as
// ordered subsequences, here and in their owners' tests (tests/ui-commands, ui-providers, ui-launcher), so a feature
// that registers an entry touches none of these lines. Browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import "./helpers/i18n.ts";
import { loadLib, missingFrom, withLocale } from "./helpers/source.ts";
import { webLibFiles } from "./helpers/web-lib.ts";
import { REQUEST_ERRORS, UPLOAD_ERRORS, registerErrors } from "../web/lib/core-errors.ts";
import { registerCommand } from "../web/lib/core-composer.ts";
import { registerSettingsTab } from "../web/lib/core-models.ts";
import { registerShortcut } from "../web/lib/core-ui.ts";

for (const l of I18N_LOCALES) require(join(ROOT, "public", "i18n", `${l}.js`));
const UI = loadLib();
const I18N = () => (globalThis as any).PiaynI18n;
const fixture = (name: string) => readFileSync(join(ROOT, "tests", "fixtures", name), "utf8").split("\n").filter(Boolean);

/**
 * (Stage 11.7g, D585) web/lib as parsed: the keys of REQUEST_ERRORS' literal and of every registerErrors({…}) call as
 * written (a repeated key parses, the later wins: only the code shows it), and the names every registerCommand({…}) gives.
 */
function libRegistrations() {
  const errorKeys: string[] = [], commands: string[] = [];
  let literals = 0, errorCalls = 0;
  const keysOf = (o: ts.ObjectLiteralExpression) => o.properties.map((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : "?"));
  for (const f of webLibFiles()) {
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === "REQUEST_ERRORS" && n.initializer && ts.isObjectLiteralExpression(n.initializer)) { literals++; errorKeys.push(...keysOf(n.initializer)); }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const objs = n.arguments.filter(ts.isObjectLiteralExpression);
        if (n.expression.text === "registerErrors" && objs.length) { errorCalls++; for (const o of objs) errorKeys.push(...keysOf(o)); }
        if (n.expression.text === "registerCommand") for (const o of objs) for (const p of o.properties) if (ts.isPropertyAssignment(p) && p.name.getText() === "name" && ts.isStringLiteral(p.initializer)) commands.push(p.initializer.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true));
  }
  return { errorKeys, commands, literals, errorCalls };
}

describe("web/lib's exports", () => {
  test("every Stage 3.0e name is still exported (none removed or renamed; new ones need no fixture edit); every value is defined", () => {
    expect(fixture("lib-exports.txt").filter((n) => !Object.hasOwn(UI, n))).toEqual([]);
    expect(Object.keys(UI).filter((k) => UI[k] === undefined)).toEqual([]);
    expect(Object.keys(UI).length).toBeGreaterThan(700);
  });

  test("a name two modules export is one value (one re-exports the other's; a merge of two branches exporting a name would override silently), but two private helpers", async () => {
    const seen = new Map<string, Set<unknown>>();
    for (const f of webLibFiles()) for (const [k, v] of Object.entries(await import(f))) {
      if (k === "register") continue; // (each module's own: web/core/lib-setup.ts calls them all)
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k)!.add(v);
    }
    // (isObj / str: mcp-first.ts's, pip-first.ts's and ssh-first.ts's own checks, exported for their X.ts)
    expect([...seen].filter(([, v]) => v.size > 1).map(([k]) => k).sort()).toEqual(["isObj", "str"]);
  });

  test("(Stage 11.4s) no module has an install(root) or a root of its own (the old one-object layer); core.ts keeps only the i18n lookup and the late names", async () => {
    const bad: string[] = [];
    for (const f of webLibFiles()) {
      const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
      for (const st of sf.statements) {
        if (ts.isFunctionDeclaration(st) && st.name?.text === "install") bad.push(`${f}: install`);
        if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === "root") bad.push(`${f}: root`);
      }
    }
    expect(bad).toEqual([]);
    expect(Object.keys(await import("../web/lib/core.ts")).sort()).toEqual(["I18N", "api", "lateLib", "t"]);
    expect((await import("../web/lib/core.ts")).t).toBe((await import("../web/core/i18n.ts")).t);
  });
});

describe("lib.js registries (Stage 3.0e)", () => {
  test("COMMANDS: the Stage 3.0e names keep their order, help last; the features' commands (plan, until, schedule) come from their own sections", () => {
    const names = UI.COMMANDS.map((c: any) => c.name);
    expect(missingFrom(names, ["compact", "reset", "instructions", "model", "thinking", "stop", "changes", "export", "plan", "until", "schedule", "help"])).toEqual([]);
    expect(names.at(-1)).toBe("help");
    // (Stage 11.7g, D585: was a read of web/lib's text, each call in its feature's section) registered by a
    // registerCommand call, not in the COMMANDS literal, each taking an argument and needing a session
    expect(["plan", "until", "schedule"].filter((n) => !libRegistrations().commands.includes(n))).toEqual([]);
    expect(["plan", "until", "schedule"].map((n) => UI.COMMANDS.find((c: any) => c.name === n)).map((c: any) => [c.name, c.args, c.session]))
      .toEqual([["plan", true, true], ["until", true, true], ["schedule", true, true]]);
  });

  test("REQUEST_ERRORS: the Stage 3.0e codes still read their keys' texts; those under another key than their err.<code> keep their entries, in order (later codes may come anywhere)", () => {
    const want = fixture("request-errors.txt").map((l) => l.split(" "));
    // the snapshot's entries under another key are an ordered subsequence of the map (same key per code); since Stage
    // 5.8l a code whose key is its own err.<code> has none (requestErrorText reads that key without one)
    const entries = want.filter(([c, k]) => k !== `err.${c}`);
    expect(entries.length).toBeGreaterThan(0);
    expect(missingFrom(Object.entries(REQUEST_ERRORS) as string[][], entries, (a, b) => a[0] === b[0] && a[1] === b[1])).toEqual([]);
    withLocale("en", () => { for (const [code, key] of want) expect([code, UI.requestErrorText(code, "x")]).toEqual([code, I18N().t(key)]); });
  });

  test("REQUEST_ERRORS codes and COMMANDS names are unique: every code in the literal and in all registerErrors({…}) once (a merge of two branches registering one code would override silently)", () => {
    // (Stage 11.7g, D585) web/lib parsed (libRegistrations), not read as text
    const { errorKeys: keys, literals, errorCalls } = libRegistrations();
    expect(literals).toBe(1);
    expect(errorCalls).toBeGreaterThan(5);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    // the reader saw every code: the same set as the map web/lib builds
    expect([...keys].sort()).toEqual(Object.keys(REQUEST_ERRORS).sort());
    const names = UI.COMMANDS.map((c: any) => c.name);
    expect(names.filter((n: string, i: number) => names.indexOf(n) !== i)).toEqual([]);
  });

  // (Stage 5.8k, D315) requestErrorText and errText said different things for a code with an err.<code> text but no
  // entry (the server's words against the text): an entry is needed only for a code whose text is another key
  const PARAMS = { reason: "project_missing", max: 7, min: 1, count: 2, name: "X_NAME", names: ["A", "B"], client: "cursor", paths: "a.yml", places: "b.bin", status: 503, field: "f", index: 2 };
  test("requestErrorText: a code with no entry reads its err.<code> text when the dictionaries have one, in every language (the server's words otherwise); attachment codes keep theirs", () => {
    const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
    const dicts = (globalThis as any).PiaynLocales;
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const free = Object.keys(dicts.ko).filter((k) => k.startsWith("err.")).map((k) => k.slice(4))
        .filter((c) => /^[a-z_]{1,40}$/.test(c) && !own(REQUEST_ERRORS, c) && !UPLOAD_ERRORS.has(c));
      expect(free.length).toBeGreaterThan(0);
      const shown = { ...PARAMS, reason: I18N().t(`deny.${PARAMS.reason}`) }; // (params.reason is a deny.<code> key, localized as for an entry)
      for (const c of free) expect([l, c, UI.requestErrorText(c, "SERVER", PARAMS)]).toEqual([l, c, I18N().t(`err.${c}`, shown)]);
      expect(UI.requestErrorText("fs", "SERVER")).toBe(I18N().t("upload.err.fs")); // (err.fs is there too: the attachment's text first, as before)
      for (const c of ["no_such_code_here", "toString", "constructor", "__proto__", "err", "", "Login_busy"]) expect([l, c, UI.requestErrorText(c, "SERVER")]).toEqual([l, c, "SERVER"]);
    });
  });

  test("no entry names its own code's err.<code> key (Stage 5.8l: requestErrorText reads that text without one, with the same params; 357 such entries went)", () => {
    expect(Object.entries(REQUEST_ERRORS as Record<string, string>).filter(([c, k]) => k === `err.${c}`)).toEqual([]);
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
    // (on the page's registries, put back afterwards: Stage 11.4s, no second copy of the lib)
    const was = { commands: [...UI.COMMANDS], tabs: [...UI.SETTINGS_TABS], shortcuts: UI.SHORTCUTS.map((s: any) => [s, s[1].length]) };
    try {
      const tabs = UI.SETTINGS_TABS.slice(0, -1);
      const lastRows = UI.SHORTCUTS.map(([s, rows]: any) => [s, rows.at(-1)]);
      registerCommand({ name: "aa", session: true }, { name: "bb" });
      registerCommand({ name: "cc", args: true, session: true });
      expect(UI.COMMANDS.map((c: any) => c.name).slice(-4)).toEqual(["aa", "bb", "cc", "help"]);
      expect(UI.parseCommand("/cc go")).toMatchObject({ name: "cc", arg: "go" });
      expect(UI.requestErrorText("new_code", "server text")).toBe("server text");
      registerErrors({ new_code: "err.new_code" });
      expect([UI.requestErrorText("new_code", "server text"), Object.keys(REQUEST_ERRORS).at(-1)]).toEqual(["err.new_code", "new_code"]);
      registerSettingsTab("sample");
      registerSettingsTab("sample");
      expect(UI.SETTINGS_TABS).toEqual([...tabs, "sample", "general"]);
      expect(UI.settingsRoute("settings/sample")).toBe("sample");
      // (Stage 3.8k) `after`: right after that tab; never after general, an unknown one: before general as without it
      registerSettingsTab("sample-after", "models");
      registerSettingsTab("sample-gen", "general");
      registerSettingsTab("sample-nope", "nope");
      const at = UI.SETTINGS_TABS;
      expect([at[at.indexOf("models") + 1], at.slice(-3)]).toEqual(["sample-after", ["sample-gen", "sample-nope", "general"]]);
      registerShortcut("keys.sessions", "Alt T", "keys.x");
      registerShortcut("keys.mine", "Mod J", "keys.y");
      expect(UI.SHORTCUTS.map(([s, rows]: any) => [s, rows.at(-1)])).toEqual([
        ...lastRows.map((r: any) => (r[0] === "keys.sessions" ? ["keys.sessions", ["Alt T", "keys.x"]] : r)), ["keys.mine", ["Mod J", "keys.y"]],
      ]);
    } finally {
      UI.COMMANDS.splice(0, UI.COMMANDS.length, ...was.commands);
      UI.SETTINGS_TABS.splice(0, UI.SETTINGS_TABS.length, ...was.tabs);
      UI.SHORTCUTS.splice(0, UI.SHORTCUTS.length, ...was.shortcuts.map(([s]: any) => s));
      for (const [s, n] of was.shortcuts) s[1].length = n;
      delete (REQUEST_ERRORS as Record<string, string>).new_code;
    }
    expect([UI.COMMANDS.length, UI.SETTINGS_TABS.length, UI.SHORTCUTS.length]).toEqual([was.commands.length, was.tabs.length, was.shortcuts.length]);
  });
});
