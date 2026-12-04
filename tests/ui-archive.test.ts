// Archive undo and in-app confirmations (Stage 2.5q): archiving shows an info notice with Undo that unarchives (and
// goes after ARCHIVE_UNDO_MS); every confirmation goes through #confirm (confirmDanger), none through window.confirm /
// alert / prompt; the new texts in all four locales. Source checks of app.js, browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appSource, between, menuEntry, uiCode } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
const app = appSource();
const LOCALES = ["ko", "en", "ja", "zh-CN"];
for (const l of LOCALES) require(`../public/i18n/${l}.js`);
const DICT = (globalThis as any).PiaynLocales;

describe("Stage 2.5q: archive undo", () => {
  // (Stage 8.5g) archive() and its Undo notice: web/features/menus/actions.ts, tests/web-menus.test.tsx
  test("the notice's action button runs the action after clearing the notice", () => {
    const n = between(app, "function notice(msg, kind, action)", "\n}\n");
    expect(n).toContain('b.onclick = () => { const run = noticeAction && noticeAction.run; notice(""); if (run) run(); };');
  });
});

describe("Stage 2.5q: in-app confirmations", () => {
  test("no window.confirm / alert / prompt anywhere in public/*.js", () => {
    // every UI script but the dictionaries, as served (fragments included; tests/helpers/source.ts uiCode, Stage 3.0t)
    for (const { name: f, src } of uiCode().filter((s) => s.name.endsWith(".js"))) {
      // strip line comments so a mention in prose does not count
      const code = src.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
      expect([f, code.match(/(^|[^\w.$])(window\.)?(confirm|alert|prompt)\(/g)]).toEqual([f, null]);
    }
  });
  test("hidden model, provider logout and restart ask through confirmDanger before acting (Stage 8.5g: delete, tests/web-menus.test.tsx)", () => {
    const pv = between(app, '$("pv-models").addEventListener("change", async', "\n});\n");
    expect(pv).toContain('title: () => t("pv.hiddenTitle")');
    expect(pv).toContain("plain: true");
    expect(pv.indexOf("await confirmDanger(")).toBeLessThan(pv.indexOf("/api/provider/model"));
    // the dialog does not block: locks and the model list are checked again after it, before the POST
    const recheck = pv.indexOf("rowsLocked() || !((provider && provider.models) || []).some((m) => m.id === id)");
    expect(recheck).toBeGreaterThan(pv.indexOf("await confirmDanger("));
    expect(recheck).toBeLessThan(pv.indexOf("/api/provider/model"));
    expect(pv).toContain('?.querySelector("input")?.focus()');
    const lo = between(app, "async function logoutProvider", "\n}\n");
    expect(lo).toContain('title: () => t("prov.logout_title", { name: r.name })');
    expect(lo.indexOf("await confirmDanger(")).toBeLessThan(lo.indexOf("/logout`"));
    // (Settings > General's restart: web/features/general since Stage 8.7g)
    const gp = readFileSync(join(ROOT, "web", "features", "general", "GeneralPane.tsx"), "utf8");
    const rs = gp.slice(gp.indexOf("const restart = async () => {"), gp.indexOf("/api/restart", gp.indexOf("const restart = async () => {")));
    expect(rs).toContain('title: () => t("settings.restart.title")');
    expect(rs).toContain('const ok = await call("confirmDanger", {');
    expect(rs).toContain("if (!ok) return;");
  });
  test("renderConfirm: plain uses the primary button, otherwise the red one", () => {
    const r = between(app, "function renderConfirm()", "\n}\n");
    expect(r).toContain('$("cf-ok").className = cf.o.plain ? "btn btn-primary" : "btn sp-danger";');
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
