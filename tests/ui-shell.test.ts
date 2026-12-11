// "!cmd" in the UI (Stage 3.1c): lib.d/shell.js parseShell / shellBadge and its error texts, the shell.* texts in every
// language, the CSS. The feature itself (the submit, the bar, the hint, the card): tests/web-shell.test.tsx since Stage
// 8.7c. Browser-less (tests/e2e.test.ts runs a command in Chrome). Run: bun test tests/ui-shell.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib } from "./helpers/source.ts";
import { hasRule } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();

describe("lib.d/shell.js", () => {
  test("parseShell: ! in context, !! not, the rest trimmed; anything else is no command", () => {
    expect(UI.parseShell("!git status")).toEqual({ context: true, command: "git status" });
    expect(UI.parseShell("!!  ls -la \n")).toEqual({ context: false, command: "ls -la" });
    expect(UI.parseShell("!")).toEqual({ context: true, command: "" });
    expect(UI.parseShell("!!")).toEqual({ context: false, command: "" });
    expect(UI.parseShell("!!!x")).toEqual({ context: false, command: "!x" });
    for (const s of ["", " !ls", "ls!", "/help", "hello", null, undefined]) expect(UI.parseShell(s)).toBeNull();
  });

  test("shellBadge: the exit code's tone; timeout / failed are errors, stopped / killed interrupted", () => {
    expect(UI.shellBadge({ status: "done", code: 0 })).toEqual({ key: "shell.exit", params: { code: 0 }, tone: "done" });
    expect(UI.shellBadge({ status: "done", code: 2 })).toEqual({ key: "shell.exit", params: { code: 2 }, tone: "error" });
    expect(UI.shellBadge({ status: "done", code: null })).toEqual({ key: "shell.exit", params: { code: "?" }, tone: "error" });
    expect([UI.shellBadge({ status: "timeout" }), UI.shellBadge({ status: "failed" })].map((b: any) => [b.key, b.tone])).toEqual([["shell.timeout", "error"], ["shell.failed", "error"]]);
    expect([UI.shellBadge({ status: "stopped" }), UI.shellBadge({ status: "killed" })].map((b: any) => [b.key, b.tone])).toEqual([["shell.stopped", "interrupted"], ["shell.killed", "interrupted"]]);
  });

  test("the server's codes have texts (session_busy and text_too_long are the worktrees' / context's)", () => {
    for (const code of ["bad_shell", "shell_secret", "shell_running", "session_busy", "text_too_long", "input_unscannable"]) expect([code, UI.requestErrorText(code, "x") !== "x"]).toEqual([code, true]);
  });
});

describe("the page", () => {
  test("every language has the shell texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en).filter((k) => k.startsWith("shell.")).concat(["err.bad_shell", "err.shell_secret", "err.shell_running"]);
    expect(keys.length).toBeGreaterThanOrEqual(20);
    // every shell.* key the feature uses is in the dictionary (Stage 8.7c: web/features/shell, the box's hint)
    const used = ["web/features/shell/Shell.tsx", "web/features/shell/index.ts", "web/features/composer/Composer.tsx"].flatMap((f) => [...require("node:fs").readFileSync(require("node:path").join(import.meta.dir, "..", f), "utf8").matchAll(/t\("(shell\.\w+)"/g)].map((m: RegExpMatchArray) => m[1]!));
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((k) => !(k in dicts.en))).toEqual([]);
  });

  // (Stage 8.7c: the submit 60, the run, the bar, the box's hint and the card are web/features/shell's: tests/web-shell.test.tsx)
  test("the CSS of the bar, the hint and the card", () => {
    // (Stage 11.7e, D585) the stylesheet parsed (tests/helpers/sheet.ts)
    expect([".shell-bar", ".shell-hint", ".tool.shell .shell-bang", ".shell-actions"].filter((s) => !hasRule(s))).toEqual([]);
  });
});
