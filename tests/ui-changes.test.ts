// The Changes view in the web UI (Stage 2.5a): lib.js helpers (changesUrl, changeRows with the π-only filter,
// changeCount, isBinaryDiff, changeHunks, capHunks' cap), the error and note texts in every language, and app.css. The
// view itself (the #changes modal, the header badge, the menu entry, Revert through #confirm, the count refreshed when a
// run ends) is React since Stage 8.3e: tests/web-changes.test.tsx. Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { decls, hasRule } from "./helpers/sheet.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const LOCALES = (globalThis as any).PiaynLocales;

const LIST = {
  git: true, more: 2,
  files: [
    { path: "src/a.ts", status: "M", added: 3, removed: 1, byPi: true },
    { path: "notes.txt", status: "??", added: 1, removed: 0, byPi: false },
    { path: "img.png", status: "A", byPi: true },
    { path: "b2.txt", from: "b.txt", status: "R", byPi: false },
    { path: "odd", status: "X", byPi: false },
  ],
  piOnly: [{ path: "done.md", entryId: 7 }, { path: "[REDACTED].txt", entryId: 9, masked: true }],
};

describe("the Changes view (lib.js)", () => {
  test("changesUrl: the list, one file's diff (encoded)", () => {
    expect(UI.changesUrl("12")).toBe("/api/sessions/12/changes");
    expect(UI.changesUrl("12", "my dir/a&b.ts")).toBe("/api/sessions/12/changes/diff?path=my%20dir%2Fa%26b.ts");
  });
  test("changeRows: the changed files, then the agent's files without a change; π only keeps the agent's", () => {
    const all = UI.changeRows(LIST, false);
    expect(all.map((r: any) => [r.path, r.status, !!r.noChange])).toEqual([
      ["src/a.ts", "M", false], ["notes.txt", "??", false], ["img.png", "A", false], ["b2.txt", "R", false], ["odd", "M", false],
      ["done.md", "", true], ["[REDACTED].txt", "", true],
    ]);
    expect(all[6]).toMatchObject({ masked: true, byPi: true, entryId: 9 });
    expect(UI.changeRows(LIST, true).map((r: any) => r.path)).toEqual(["src/a.ts", "img.png", "done.md", "[REDACTED].txt"]);
    // outside git: only the agent's files
    expect(UI.changeRows({ git: false, files: [], more: 0, piOnly: [{ path: "x", entryId: 1 }] }, false)).toEqual([{ path: "x", status: "", byPi: true, noChange: true, entryId: 1 }]);
    expect(UI.changeRows(null, false)).toEqual([]);
  });
  test("changeCount: git changes (listed and not), else the agent's files", () => {
    expect(UI.changeCount(LIST)).toBe(7);
    expect(UI.changeCount({ git: false, files: [], more: 0, piOnly: [{}, {}] })).toBe(2);
    expect(UI.changeCount(undefined)).toBe(0);
  });
  test("isBinaryDiff and changeHunks: file headers dropped, rename lines kept, numbered lines, capped", () => {
    expect(UI.isBinaryDiff("diff --git a/i.png b/i.png\nindex 1..2\nBinary files a/i.png and b/i.png differ\n")).toBe(true);
    expect(UI.isBinaryDiff("@@ -1 +1 @@\n-Binary files a and b differ\n+x\n")).toBe(false);
    const d = "diff --git a/a.txt b/b.txt\nsimilarity index 80%\nrename from a.txt\nrename to b.txt\nindex 1..2 100644\n--- a/a.txt\n+++ b/b.txt\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n";
    const h = UI.changeHunks(d);
    expect(h[0].lines.map((l: any) => l.s)).toEqual(["similarity index 80%", "rename from a.txt", "rename to b.txt"]);
    expect(h[1]).toMatchObject({ header: "@@ -1,2 +1,2 @@", numbered: true, add: 1, del: 1 });
    expect(h[1].lines.map((l: any) => [l.t, l.o, l.n])).toEqual([["ctx", 1, 1], ["del", 2, undefined], ["add", undefined, 2]]);
    const big = `@@ -0,0 +1,6000 @@\n${Array.from({ length: 6000 }, (_, i) => `+l${i}`).join("\n")}\n`;
    const c = UI.changeHunks(big);
    expect(c[0].lines.length).toBe(UI.CHANGE_DIFF_LINES);
    expect(c[0].more).toBe(6000 - UI.CHANGE_DIFF_LINES);
    expect(UI.capHunks(UI.parseUnifiedDiff(big)).at(-1).lines.length).toBe(400); // the default cap is the cards' own
  });
  test("error texts: no_such_change, not_revertible with its reason, git_failed, session_busy", () => {
    withLocale("en", () => {
      expect(UI.requestErrorText("not_revertible", "x", { reason: "renamed" })).toBe("This file can't be reverted here (it was renamed): use git");
      expect(UI.requestErrorText("no_such_change", "x")).toBe("That file has no uncommitted changes anymore");
      expect(UI.requestErrorText("git_failed", "x")).toBe("git failed. Try again");
      expect(UI.requestErrorText("session_busy", "x")).toBe("The session is working: stop it first");
    });
    expect(withLocale("ko", () => UI.requestErrorText("not_revertible", "x", { reason: "conflict" }))).toContain("병합 충돌");
  });
  test("the Changes keys (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const keys = Object.keys(LOCALES.ko).filter((k) => k.startsWith("changes.") || k.startsWith("note.file_reverted") || ["err.no_such_change", "err.not_revertible", "err.git_failed", "deny.renamed", "deny.conflict", "deny.folder"].includes(k));
    expect(keys.length).toBeGreaterThanOrEqual(52); // (52 as of Stage 3.0k)
    expect(withLocale("en", () => I18N.t("changes.count", { count: 0 }))).toBe("No uncommitted changes");
    expect(withLocale("en", () => I18N.t("changes.openCount", { count: 3 }))).toBe("Changes: 3 changed files");
    expect(withLocale("en", () => I18N.t("note.file_reverted", { path: "a.txt" }))).toBe("Reverted a.txt to the last commit.");
  });
});

describe("the Changes view (app.css; the view itself is React since Stage 8.3e: tests/web-changes.test.tsx)", () => {
  test("app.css: the panel, rows, the band and badge; #aside wider while it shows the tab, #changes never drawn (Stage 9.9b)", () => {
    // (Stage 11.7e, D585: the stylesheet parsed)
    const panel = decls(".ch-panel");
    expect([panel?.display, panel?.["flex-direction"], panel?.height]).toEqual(["flex", "column", "100%"]);
    for (const s of [".ch-row", ".ch-st.D", ".pf", ".changes-count"]) expect([s, hasRule(s)]).toEqual([s, true]);
    expect([decls(".changes-count[hidden]")?.display, decls("#changes")?.display]).toEqual(["none", "none"]);
    expect(decls(":root:has(#ch-panel)")?.["--panel-w"]).toMatch(/^\d+px$/);
  });
});
