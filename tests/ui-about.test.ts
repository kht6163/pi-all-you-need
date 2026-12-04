// Ops polish in the web UI (Stage 2.5v): the CLIProxyAPI list fetch's added / removed counts (src/provider.ts
// listChanges, lib.js listChangesText in pvRequest) and the docs of GET /api/version. Settings > General > About itself
// is React since Stage 8.1d: tests/web-about.test.tsx.
// Run: bun test tests/ui-about.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { listChanges } from "../src/provider.ts";
import { appSource, between, loadLib, withLocale } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const app = appSource();

describe("Stage 2.5v: model list changes", () => {
  test("listChanges: counts against the list before; none without one", () => {
    expect(listChanges(undefined, ["a"])).toBeUndefined();
    expect(listChanges([], ["a", "b"])).toEqual({ added: 2, removed: 0 });
    expect(listChanges(["a", "b"], ["b", "c", "d"])).toEqual({ added: 2, removed: 1 });
    expect(listChanges(["a", "a", "b"], ["b", "a"])).toEqual({ added: 0, removed: 0 }); // ids, not rows
    expect(listChanges(["a"], [])).toEqual({ added: 0, removed: 1 });
  });

  test("listChangesText: the counts, no changes, or nothing", () => withLocale("en", () => {
    expect(UI.listChangesText({ added: 2, removed: 1 })).toBe("2 added, 1 removed");
    expect(UI.listChangesText({ added: 0, removed: 3 })).toBe("0 added, 3 removed");
    expect(UI.listChangesText({ added: 0, removed: 0 })).toBe("no changes");
    for (const r of [null, undefined, {}, { added: 1 }, { added: "1", removed: 0 }, { added: -1, removed: 0 }, { added: 1.5, removed: 0 }]) expect(UI.listChangesText(r)).toBe("");
  }));

  test("its texts in every language", () => {
    for (const loc of I18N_LOCALES) withLocale(loc, () => {
      expect([loc, I18N.t("pv.noChanges") !== "pv.noChanges"]).toEqual([loc, true]);
      const c = I18N.t("pv.changes", { added: 7, removed: 9 });
      expect([loc, c.includes("7") && c.includes("9")]).toEqual([loc, true]);
    });
  });

  test("pvRequest adds it to the loaded line", () => {
    const body = between(readFileSync(join(ROOT, "web/features/providers/store.ts"), "utf8"), "export async function pvRequest("); // (React since Stage 8.7h)
    expect(body).toContain("changed = L().listChangesText(res);");
    expect(body).toContain('(changed ? ` · ${changed}` : "")');
  });
});

describe("Stage 2.5v: GET /api/version in the docs", () => {
  test("GUIDE lists GET /api/version and README the CLI's --help / --version", () => {
    // the HTTP route table lives in GUIDE.md (the full reference) since Stage 3.6d; README.md keeps the quick start
    expect(readFileSync(join(ROOT, "GUIDE.md"), "utf8")).toContain("| `GET /api/version` |");
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    expect(readme).toContain("piayn --help");
    expect(readme).toContain("piayn --version");
  });
});
