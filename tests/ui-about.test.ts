// Ops polish in the web UI (Stage 2.5v): Settings > General > About from GET /api/version (public/lib.js aboutRows,
// app.js loadAbout / renderAbout, the index.html card) and the CLIProxyAPI list fetch's added / removed counts
// (src/provider.ts listChanges, lib.js listChangesText in pvRequest), with the texts in all four locales.
// Run: bun test tests/ui-about.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { listChanges } from "../src/provider.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
const fn = (start: string, end = "\n}\n") => { const i = app.indexOf(start); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf(end, i)); };
const inEnglish = <T>(f: () => T): T => { const was = I18N.locale(); I18N.setLocale("en"); try { return f(); } finally { I18N.setLocale(was); } };

describe("Stage 2.5v: model list changes", () => {
  test("listChanges: counts against the list before; none without one", () => {
    expect(listChanges(undefined, ["a"])).toBeUndefined();
    expect(listChanges([], ["a", "b"])).toEqual({ added: 2, removed: 0 });
    expect(listChanges(["a", "b"], ["b", "c", "d"])).toEqual({ added: 2, removed: 1 });
    expect(listChanges(["a", "a", "b"], ["b", "a"])).toEqual({ added: 0, removed: 0 }); // ids, not rows
    expect(listChanges(["a"], [])).toEqual({ added: 0, removed: 1 });
  });

  test("listChangesText: the counts, no changes, or nothing", () => inEnglish(() => {
    expect(UI.listChangesText({ added: 2, removed: 1 })).toBe("2 added, 1 removed");
    expect(UI.listChangesText({ added: 0, removed: 3 })).toBe("0 added, 3 removed");
    expect(UI.listChangesText({ added: 0, removed: 0 })).toBe("no changes");
    for (const r of [null, undefined, {}, { added: 1 }, { added: "1", removed: 0 }, { added: -1, removed: 0 }, { added: 1.5, removed: 0 }]) expect(UI.listChangesText(r)).toBe("");
  }));

  test("pvRequest adds it to the loaded line", () => {
    const body = fn("async function pvRequest(");
    expect(body).toContain("const changed = listChangesText(res);");
    expect(body).toContain('(changed ? ` · ${changed}` : "")');
  });
});

describe("Stage 2.5v: Settings > General > About", () => {
  test("aboutRows: version, commit (or a muted note), bun; odd values dropped", () => inEnglish(() => {
    expect(UI.aboutRows({ version: "0.2.0", commit: "abc1234", bun: "1.4.3" })).toEqual([["about.version", "0.2.0", false], ["about.commit", "abc1234", false], ["about.bun", "1.4.3", false]]);
    expect(UI.aboutRows({ version: "0.2.0", bun: "1.4.3" })).toEqual([["about.version", "0.2.0", false], ["about.commit", "(not a git checkout)", true], ["about.bun", "1.4.3", false]]);
    expect(UI.aboutRows({ version: "0.2.0", commit: 5 })).toEqual([["about.version", "0.2.0", false], ["about.commit", "(not a git checkout)", true]]);
    for (const v of [null, undefined, {}, { version: "" }, { version: 1 }, { version: "x".repeat(81) }]) expect(UI.aboutRows(v)).toEqual([]);
  }));

  test("index.html card, app.js loading on the general tab, relocalized; texts in every language", () => {
    expect(html).toMatch(/<section id="sg-about-card" class="card st-card" aria-labelledby="sg-about-h">\s*<h3 id="sg-about-h" class="card-title" data-i18n="settings.about"><\/h3>\s*<dl id="sg-about" class="about-list"><\/dl>\s*<p id="sg-about-msg" class="pv-meta error" role="status" hidden><\/p>/);
    expect(html.indexOf('id="sg-about-card"')).toBeGreaterThan(html.indexOf('id="sg-restart-card"'));
    expect(fn("function selectTab(")).toContain("else { syncSettingsGeneral(); loadAbout(); }");
    const load = fn("async function loadAbout(");
    expect(load).toContain('aboutInfo = await api("/api/version")');
    expect(load).toContain("if (aboutInfo || aboutLoading) return;");
    const render = fn("function renderAbout(");
    expect(render).toContain("aboutRows(aboutInfo)");
    expect(render).toContain("dd.textContent = value;"); // text only, never markup
    expect(render).not.toContain("innerHTML");
    expect(fn("function relocalize(")).toContain("renderAbout();");
    expect(css).toContain(".about-list{");
    const was = I18N.locale();
    try {
      for (const loc of I18N_LOCALES) {
        I18N.setLocale(loc);
        for (const k of ["settings.about", "about.version", "about.commit", "about.bun", "about.noCommit", "about.loadFailed", "pv.noChanges"]) {
          expect([loc, k, I18N.has(k)]).toEqual([loc, k, true]);
          if (k !== "about.bun") expect([loc, k, I18N.t(k) !== k]).toEqual([loc, k, true]);
        }
        const c = I18N.t("pv.changes", { added: 7, removed: 9 });
        expect([loc, c.includes("7") && c.includes("9")]).toEqual([loc, true]);
      }
    } finally { I18N.setLocale(was); }
  });

  test("README lists GET /api/version and the CLI's --help / --version", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    expect(readme).toContain("| `GET /api/version` |");
    expect(readme).toContain("piayn --help");
    expect(readme).toContain("piayn --version");
  });
});
