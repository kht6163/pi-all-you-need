// Archive undo and in-app confirmations (Stage 2.5q): archiving shows an info notice with Undo that unarchives (and
// goes after ARCHIVE_UNDO_MS); every confirmation goes through #confirm (confirmDanger), none through window.confirm /
// alert / prompt; the new texts in all four locales. Browser-less.
// (Stage 8.9c, D439) What ran here as source checks runs in the component tests: the archive's Undo notice in
// tests/web-menus.test.tsx "archive: POST, … an info notice whose Undo unarchives …"; the hidden model's and a provider
// logout's confirmation before the request, and the model list checked again after the dialog, in
// tests/web-providers.test.tsx "the model list …" and "the built-in rows … logout asks first"; the restart's in
// tests/web-general.test.tsx "restart: … asks first"; plain = the primary button in tests/web-frame.test.tsx "… plain is
// the primary button …".
import { describe, expect, test } from "bun:test";
import { uiCode } from "./helpers/source.ts";

const LOCALES = ["ko", "en", "ja", "zh-CN"];
for (const l of LOCALES) require(`../public/i18n/${l}.js`);
const DICT = (globalThis as any).PiaynLocales;

describe("Stage 2.5q: in-app confirmations", () => {
  test("no window.confirm / alert / prompt anywhere in public/*.js", () => {
    // every UI script but the dictionaries, as served (fragments included; tests/helpers/source.ts uiCode, Stage 3.0t)
    for (const { name: f, src } of uiCode().filter((s) => s.name.endsWith(".js"))) {
      // strip line comments so a mention in prose does not count
      const code = src.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
      expect([f, code.match(/(^|[^\w.$])(window\.)?(confirm|alert|prompt)\(/g)]).toEqual([f, null]);
    }
  });
  test("the new texts exist in every locale (archive.done keeps {title}, prov.logout_title keeps {name})", () => {
    for (const l of LOCALES) {
      const d = DICT[l];
      for (const k of ["archive.done", "archive.undo", "delete.title", "settings.restart.title", "pv.hiddenTitle", "pv.hiddenYes", "prov.logout_title"]) expect([l, k, typeof d[k]]).toEqual([l, k, "string"]);
      expect(d["archive.done"]).toContain("{title}");
      expect(d["prov.logout_title"]).toContain("{name}");
    }
  });
});
