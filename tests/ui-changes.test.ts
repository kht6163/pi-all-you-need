// The Changes view in the web UI (Stage 2.5a): lib.js helpers (changesUrl, changeRows with the π-only filter,
// changeCount, isBinaryDiff, changeHunks, capHunks' cap), the error and note texts in every language, and source checks
// of index.html / app.js / app.css (the #changes modal, the header badge, the menu entry, Revert through #confirm, the
// count refreshed when a run ends). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, hookFns, htmlSource, loadLib, menuEntry, overlayRegs } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const LOCALES = (globalThis as any).PiaynLocales;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };
const html = htmlSource();
const app = appSource();
const css = cssSource();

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
  test("every language has the Changes keys with the same placeholders", () => {
    const keys = Object.keys(LOCALES.ko).filter((k) => k.startsWith("changes.") || k.startsWith("note.file_reverted") || ["err.no_such_change", "err.not_revertible", "err.git_failed", "deny.renamed", "deny.conflict", "deny.folder"].includes(k));
    expect(keys.length).toBeGreaterThanOrEqual(52); // (52 as of Stage 3.0k; a later changes.* key is checked by the loop below too)
    const holes = (s: string) => [...s.matchAll(/\{(\w+)[},]/g)].map((m) => m[1]).sort().join(",");
    for (const l of I18N_LOCALES) for (const k of keys) expect([l, k, holes(LOCALES[l][k] ?? "")]).toEqual([l, k, holes(LOCALES.ko[k])]);
    expect(withLocale("en", () => I18N.t("changes.count", { count: 0 }))).toBe("No uncommitted changes");
    expect(withLocale("en", () => I18N.t("changes.openCount", { count: 3 }))).toBe("Changes: 3 changed files");
    expect(withLocale("en", () => I18N.t("note.file_reverted", { path: "a.txt" }))).toBe("Reverted a.txt to the last commit.");
  });
});

describe("the Changes view (index.html, app.js, app.css)", () => {
  test("index.html: #changes outside #app, before #confirm and #viewer (they open over it); header button with badge; menu entry", () => {
    const at = html.indexOf('<div id="changes"');
    expect(at).toBeGreaterThan(html.indexOf("</main>"));
    expect(at).toBeLessThan(html.indexOf('<div id="confirm"'));
    expect(at).toBeLessThan(html.indexOf('<div id="viewer"'));
    const d = html.slice(at, html.indexOf('<div id="confirm"'));
    expect(d).toContain('role="dialog" aria-modal="true" aria-labelledby="ch-title" aria-describedby="ch-meta"');
    for (const id of ["ch-backdrop", "ch-back", "ch-title", "ch-refresh", "ch-close", "ch-filter", "ch-open", "ch-revert", "ch-meta", "ch-body"]) expect(d).toContain(`id="${id}"`);
    expect(d).toContain('data-filter="pi"');
    expect(html).toMatch(/<button id="changes-btn" class="icon-btn changes-btn" type="button" aria-haspopup="dialog" data-i18n-title="changes.open" hidden>.*id="changes-count"/);
    expect(menuEntry(app, "sessionMenu", "changes")).toBe('(menu) => menu.item({ act: "changes", icon: "file-diff", label: "changes.open", run: (s) => openChanges(s.id) })'); // (Stage 3.0o)
    expect(html).toContain('<symbol id="i-file-diff"');
  });
  test("app.js: opened from the button and the menu; closed by Esc, a hash change, the login form, another session", () => {
    expect(app).toContain('$("changes-btn").onclick = () => openChanges();');
    const hc = app.slice(app.indexOf('addEventListener("hashchange"'), app.indexOf("async function newSession"));
    expect(hc).toContain('App.closeOverlays("hashchange");');
    expect(overlayRegs(app).find((r) => r.name === "changes")).toMatchObject({ close: "closeChanges", closeOn: { login: 70, hashchange: 30 } }); // showLogin, a hash change (Stage 3.0s)
    expect(hookFns(app, "sessionClose")).toContain("(id) => { changeCounts.delete(id); if (ch && ch.sid === id) closeChanges(); syncChangesBtn(); }"); // the open session deleted
    expect(hookFns(app, "sessionOpen")).toContain("(id) => { if (ch && ch.sid !== id) closeChanges(); changesSeen = null; changesBusy = false; syncChangesBtn(); refreshChangeCount(id); }");
    const keys = app.slice(app.indexOf('$("changes").addEventListener("keydown"'));
    expect(keys.slice(0, 900)).toContain('if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeChanges(); }');
    expect(hookFns(app, "relocalize")).toContain("() => { renderChanges(); syncChangesBtn(); }"); // the Changes view, if open
  });
  test("app.js: the badge refreshes when an idle state holds a newer tool call; Revert asks first, then POSTs; #confirm and #viewer keep #app inert over it", () => {
    const st = hookFns(app, "state");
    expect(st.indexOf("syncChangesAfter")).toBeGreaterThan(-1);
    expect(st.indexOf("syncChangesAfter")).toBeLessThan(st.indexOf("syncBusy")); // (still sees the old busy)
    const after = app.slice(app.indexOf("function syncChangesAfter(state)"), app.indexOf("function setChangeCount("));
    expect(after).toContain("if (state.busy) { changesBusy = true; return; }");
    expect(after).toContain("if (changesSeen !== null ? tool > changesSeen : changesBusy) refreshChangeCount(current);");
    expect(app).toContain("changesSeen = null; changesBusy = false; syncChangesBtn(); refreshChangeCount(id);");
    // a count asked while one runs: once more after it
    expect(app).toContain("if (under) { under.again = true; return; }");
    const rv = app.slice(app.indexOf("async function revertChange()"), app.indexOf("function changeNums("));
    expect(rv.indexOf("await confirmDanger(")).toBeLessThan(rv.indexOf("/changes/revert"));
    expect(rv).toContain('{ method: "POST", body: JSON.stringify({ path: f.path }) }');
    expect(app).toContain('$("app").inert = !$("changes").hidden; // a confirmation over the Changes view');
    expect(app).toContain('$("app").inert = !$("changes").hidden; // opened from the Changes view');
    // a masked path is never sent back; a row without a change opens the viewer
    expect(app).toContain("if (!st || !row || row.masked) return;");
    expect(app).toContain("if (row.noChange) { if (st.sid === current) openFileViewer(row.path); return; }");
    expect(app).toContain('localStorage.setItem("piayn.changesFilter", chFilter)');
    // another session's row without a change cannot open (the viewer is the current session's); no Revert the server refuses
    expect(app).toContain('else if (f.noChange && st.sid !== current) { b.disabled = true; b.title = t("changes.otherSession"); }');
    expect(app).toContain('$("ch-revert").hidden = !f || !!f.noChange || !!f.masked || f.status === "R" || !!f.conflict;');
  });
  test("app.css: the panel, rows and badge; full screen on phones", () => {
    for (const s of [".ch-panel{", ".ch-row{", ".ch-st.D{", ".changes-count{", ".changes-count[hidden]{ display:none; }"]) expect(css).toContain(s);
    const phone = css.slice(css.indexOf("@media (max-width: 599px){\n  .viewer{"));
    expect(phone.slice(0, 800)).toContain(".ch-panel{ width:100%; height:100%;");
  });
});
