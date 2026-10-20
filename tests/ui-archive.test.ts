// Archive undo and in-app confirmations (Stage 2.5q): archiving shows an info notice with Undo that unarchives (and
// goes after ARCHIVE_UNDO_MS); every confirmation goes through #confirm (confirmDanger), none through window.confirm /
// alert / prompt; the new texts in all four locales. Source checks of app.js, browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { appSource, between, menuEntry, uiCode } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
const app = appSource();
const LOCALES = ["ko", "en", "ja", "zh-CN"];
for (const l of LOCALES) require(`../public/i18n/${l}.js`);
const DICT = (globalThis as any).PiaynLocales;

describe("Stage 2.5q: archive undo", () => {
  test("archive(): an info notice with an Undo action that unarchives without another notice; a timer clears only its own notice", () => {
    const a = between(app, "async function archive(s, archived, undo = true)", "\n}\n");
    expect(app).toContain("const ARCHIVE_UNDO_MS = 6000;");
    expect(a).toContain("if (archived && undo) {");
    expect(a).toContain('const action = { label: () => t("archive.undo"), run: () => archive(s, false, false) };');
    expect(a).toContain('notice(() => t("archive.done", { title: sessionTitle(s.title) }), "info", action);');
    expect(a).toContain("setTimeout(() => { if (noticeAction === action) notice(\"\"); }, ARCHIVE_UNDO_MS);");
    // the notice comes after the request succeeded (a failure returns early with its own notice)
    expect(a.indexOf("/archive`")).toBeLessThan(a.indexOf('t("archive.done"'));
    expect(a.indexOf('"unarchive.failed"')).toBeLessThan(a.indexOf('t("archive.done"'));
    // the menu still toggles with the default (undo shown when archiving)
    expect(menuEntry(app, "sessionMenu", "archive")).toBe('(menu, s) => menu.item({ act: "archive", icon: s.archived ? "archive-restore" : "archive", text: t(s.archived ? "menu.unarchive" : "menu.archive"), run: (s) => archive(s, !s.archived) })'); // (Stage 3.0o)
  });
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
  test("delete, hidden model, provider logout and restart ask through confirmDanger before acting", () => {
    const del = between(app, "async function removeSession", "async function removeWorktree");
    expect(del).toContain('title: () => t("delete.title")');
    expect(del.indexOf("await confirmDanger(")).toBeLessThan(del.indexOf("/delete`"));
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
    const rs = between(app, '$("sg-restart").addEventListener("click"', "/api/restart");
    expect(rs).toContain('title: () => t("settings.restart.title")');
    expect(rs).toContain("if (!ok || restarting) return;");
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
