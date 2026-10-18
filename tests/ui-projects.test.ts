// Web UI of project-based sessions (public/lib.js helpers, under no DOM), plus wiring checks of index.html / app.js /
// app.css that a browser-less test can make: the sidebar's Recent | Projects | Archived switch, project groups, the
// new-session target, the topbar chip, the folder picker and settings > projects.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { PROJECT_COLORS, autoColor, displayPath as serverDisplayPath } from "../src/projects.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };
const proj = (o: any) => ({ id: "p0000000001", name: "", defaultName: "app", path: "/home/u/app", display: "~/app", color: "blue", colorAuto: false, createdAt: 1, lastUsed: 1, isDefault: false, available: true, ...o });

describe("project helpers (lib.js)", () => {
  test("projectColor: the server's autoColor exactly (ASCII, Hangul, surrogates, trailing slash, root); an own color wins", () => {
    expect(UI.PROJECT_COLORS).toEqual([...PROJECT_COLORS]);
    const paths = ["/home/u/app", "/home/u/piayn", "/tmp/x/workspace", "/srv/프로젝트", "/srv/😀emoji", "/a/b/", "/", "/home/u/.config", "/x/" + "z".repeat(300), "/x/a b c", "/x/Ä"];
    for (let i = 0; i < 200; i++) paths.push(`/r/${String.fromCharCode(...Array.from({ length: 1 + (i % 9) }, (_, k) => 33 + ((i * 7 + k * 13) % 0x3000)))}`.replace(/\//g, "_").replace(/^_r_/, "/r/"));
    for (const p of paths) expect([p, UI.projectColor({ path: p, color: null })]).toEqual([p, autoColor(p)]);
    expect(UI.projectColor({ path: "/a/x", color: "red" })).toBe("red");
    expect(UI.projectColor({ path: "/a/x", color: "#ff0000" })).toBe(autoColor("/a/x")); // never a free color
    for (const p of paths) expect(UI.PROJECT_COLORS).toContain(UI.projectColor({ path: p }));
  });

  test("displayPath matches the server's; projectLabel: own name, the default project's text, the folder name", () => {
    for (const [p, h] of [["/home/u", "/home/u"], ["/home/u/a/b", "/home/u"], ["/home/uu/a", "/home/u"], ["/tmp/x", "/home/u"], ["/", "/home/u"]]) expect(UI.displayPath(p, h)).toBe(serverDisplayPath(p, h));
    expect(UI.displayPath("/a", "")).toBe("/a");
    withLocale("ko", () => {
      expect(UI.projectLabel(proj({ name: "My app" }))).toBe("My app");
      expect(UI.projectLabel(proj({}))).toBe("app");
      expect(UI.projectLabel(proj({ id: "default", isDefault: true, defaultName: "Default project" }))).toBe("기본 프로젝트");
      expect(UI.projectLabel(proj({ defaultName: "", path: "/x/y/" }))).toBe("y");
    });
    withLocale("en", () => expect(UI.projectLabel(proj({ id: "default", isDefault: true }))).toBe("Default project"));
    expect(UI.sessionProject({})).toBe("default");
    expect(UI.sessionProject({ projectId: "pabc" })).toBe("pabc");
  });

  test("groupByProject: groups with sessions by newest session, empty ones by lastUsed then createdAt; unknown ids get a stand-in", () => {
    const P = [proj({ id: "default", isDefault: true, lastUsed: 0, createdAt: 0 }), proj({ id: "pa", lastUsed: 50, createdAt: 5 }), proj({ id: "pb", lastUsed: 10, createdAt: 9 }), proj({ id: "pc", lastUsed: 10, createdAt: 20 }), proj({ id: "pd", lastUsed: 99 })];
    const S = [{ id: "1", updatedAt: 100 }, { id: "2", projectId: "pb", updatedAt: 300 }, { id: "3", projectId: "pb", updatedAt: 200 }, { id: "4", projectId: "pgone", updatedAt: 150 }, { id: "5", projectId: "pb", updatedAt: 400 }];
    const g = UI.groupByProject(S, P);
    expect(g.map((x: any) => x.project.id)).toEqual(["pb", "pgone", "default", "pd", "pa", "pc"]);
    expect(g[0].sessions.map((s: any) => s.id)).toEqual(["5", "2", "3"]);
    expect(g[1].project.available).toBe(false);
    expect(g.find((x: any) => x.project.id === "pc").sessions).toEqual([]);
    expect(UI.groupByProject([], [])).toEqual([]);
  });

  test("newSessionTarget: the open session's project if usable, else the most recently used usable one, else default", () => {
    const P = [proj({ id: "default", isDefault: true, lastUsed: 0 }), proj({ id: "pa", lastUsed: 50 }), proj({ id: "pb", lastUsed: 10, available: false, reason: "project_missing" })];
    expect(UI.newSessionTarget("pa", P, [])).toBe("pa");
    expect(UI.newSessionTarget("pb", P, [])).toBe("pa"); // unusable: falls back
    expect(UI.newSessionTarget(null, P, [{ projectId: "default", updatedAt: 999 }])).toBe("default");
    expect(UI.newSessionTarget(null, P, [{ projectId: "pb", updatedAt: 999 }])).toBe("pa");
    expect(UI.newSessionTarget(null, [], [])).toBe("default");
  });

  test("projectReasonText, pathCrumbs, pushRecent, sideViewChoice", () => {
    withLocale("en", () => {
      expect(UI.projectReasonText(proj({}))).toBe("");
      expect(UI.projectReasonText(proj({ available: false, reason: "project_replaced" }))).toBe("The folder was replaced by a link to somewhere else");
      expect(UI.projectReasonText(proj({ available: false, reason: "nested" }))).toBe("Folder not found"); // old deny codes are gone
      expect(UI.projectReasonText(proj({ available: false, reason: "weird_new_code" }))).toBe("Folder not found");
      expect(UI.projectReasonText(proj({ available: false, reason: "<b>" }))).toBe("Folder not found");
      // request errors carry the reason code; it is localized through deny.<code>
      expect(UI.requestErrorText("project_unavailable", "", { reason: "project_missing" })).toBe("The project folder can't be used: Folder not found");
      expect(UI.requestErrorText("path_denied", "server text", { reason: "home" })).toBe("server text"); // no longer a client code
      expect(UI.requestErrorText("project_in_use", "", { active: 2, archived: 1 })).toBe("Can't remove: it still has sessions (2 active, 1 archived)");
    });
    expect(UI.pathCrumbs("/home/u/a/b", "/home/u")).toEqual([{ label: "~", path: "/home/u" }, { label: "a", path: "/home/u/a" }, { label: "b", path: "/home/u/a/b" }]);
    expect(UI.pathCrumbs("/home/u", "/home/u")).toEqual([{ label: "~", path: "/home/u" }]);
    expect(UI.pathCrumbs("/tmp/x", "/home/u")).toEqual([{ label: "/", path: "/" }, { label: "tmp", path: "/tmp" }, { label: "x", path: "/tmp/x" }]);
    expect(UI.pathCrumbs("/", "/home/u")).toEqual([{ label: "/", path: "/" }]);
    expect(UI.pathCrumbs("rel", "/home/u")).toEqual([]);
    expect(UI.pushRecent(["/a", "/b", 3, "x", "/c"], "/b")).toEqual(["/b", "/a", "/c"]);
    expect(UI.pushRecent(Array.from({ length: 20 }, (_, i) => `/d${i}`), "/n")).toHaveLength(8);
    expect(UI.pushRecent("junk", "")).toEqual([]);
    expect(["projects", "recent", "archived", null, "x"].map(UI.sideViewChoice)).toEqual(["projects", "recent", "recent", "recent", "recent"]);
  });

  test("filterSessions also matches the project's name and path", () => {
    const P = new Map([["pa", proj({ id: "pa", name: "Website", path: "/srv/site", display: "/srv/site" })]]);
    const S = [{ id: "1", title: "fix bug", projectId: "pa" }, { id: "2", title: "other" }];
    const of = (s: any) => P.get(s.projectId);
    expect(UI.filterSessions(S, "website", of).map((s: any) => s.id)).toEqual(["1"]);
    expect(UI.filterSessions(S, "srv/site fix", of).map((s: any) => s.id)).toEqual(["1"]);
    expect(UI.filterSessions(S, "other").map((s: any) => s.id)).toEqual(["2"]);
    expect(UI.filterSessions(S, "website").map((s: any) => s.id)).toEqual([]); // without projectOf: titles only
  });
});

describe("project UI wiring (index.html / app.js / app.css)", () => {
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  test("index.html: the view switch is a radio group of three, the old toggle is gone; chooser, chip, picker, settings pane", () => {
    expect(html).not.toContain("archived-toggle");
    const seg = html.slice(html.indexOf('<div id="side-view"'), html.indexOf("</div>", html.indexOf('<div id="side-view"')));
    expect(seg).toContain('role="radiogroup"');
    expect([...seg.matchAll(/data-side="(\w+)"/g)].map((m) => m[1])).toEqual(["recent", "projects", "archived"]);
    expect([...seg.matchAll(/role="radio"/g)].length).toBe(3);
    for (const id of ["new", "new-pick", "project-menu", "proj-chip", "proj-chip-name", "picker", "pk-places", "pk-crumbs", "pk-list", "pk-open", "pk-path", "pk-hidden", "pk-new", "st-tab-projects", "st-projects", "sp-list", "sp-add"]) expect(html).toContain(`id="${id}"`);
    expect(html.indexOf('id="proj-chip"')).toBeLessThan(html.indexOf('<h1 class="title">')); // the chip before the title
    const pk = html.slice(html.indexOf('<div id="picker"'));
    expect(pk).toContain('role="dialog" aria-modal="true" aria-labelledby="pk-title"');
    expect(html.indexOf('<div id="picker"')).toBeGreaterThan(html.lastIndexOf("</main>")); // outside #app: it can make #app inert
    for (const sym of ["i-folder", "i-folder-plus", "i-home", "i-hard-drive", "i-corner-left-up", "i-link"]) expect((html.match(new RegExp(`id="${sym}"`, "g")) ?? []).length).toBe(1);
    // the tab order of settings follows SETTINGS_TABS
    const order = [...html.matchAll(/id="st-tab-(\w+)"/g)].map((m) => m[1]);
    expect(order).toEqual(UI.SETTINGS_TABS);
    expect(html).not.toMatch(/\sstyle="/); // CSP style-src 'self': no inline style attributes
  });
  test("app.js: colors as data-color (never an inline style), POST /api/sessions names the project, picker consumes its Esc", () => {
    expect(app).not.toMatch(/setAttribute\("style"/);
    expect(app).not.toMatch(/\.style\.(?:setProperty|cssText)/);
    expect(app).toContain("n.dataset.color = projectColor(p)");
    expect((app.match(/api\("\/api\/sessions", \{ method: "POST", body: JSON\.stringify\(\{ projectId: pid \}\) \}\)/g) ?? []).length).toBe(2); // newSession + ensureSession
    expect(app).not.toMatch(/api\("\/api\/sessions", \{ method: "POST" \}\)/);
    const esc = app.slice(app.indexOf('$("picker").addEventListener("keydown"'));
    expect(esc.slice(0, 600)).toMatch(/e\.key === "Escape"\) \{\s*e\.preventDefault\(\); e\.stopPropagation\(\);/);
    expect(app).toContain('$("app").inert = true');
    // a stale browse answer is dropped
    expect(app).toMatch(/if \(pk !== p \|\| my !== p\.asked\) return;/);
    // Archived is never remembered; recent / projects are
    expect(app).toContain('if (v !== "archived") try { localStorage.setItem("piayn.sideView", v); } catch {}');
    // the settings tab loads its list, also on returning to the tab
    expect((app.match(/loadSettingsProjects\(\);/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  test("app.css: --proj-* tokens in all three theme blocks, a data-color rule per color", () => {
    const blocks = [css.slice(css.indexOf(":root{"), css.indexOf("}", css.indexOf(":root{"))), css.slice(css.indexOf(":root[data-theme=dark]{"), css.indexOf("}", css.indexOf(":root[data-theme=dark]{"))), css.slice(css.indexOf(":root:not([data-theme=light]){"), css.indexOf("}", css.indexOf(":root:not([data-theme=light]){")))];
    for (const b of blocks) for (const c of PROJECT_COLORS) expect(b).toMatch(new RegExp(`--proj-${c}:#[0-9a-f]{6};`));
    for (const c of PROJECT_COLORS) expect(css).toContain(`[data-color=${c}]{ --proj:var(--proj-${c}); }`);
  });
  test("i18n: every project key in all four locales, real translations (ja / zh-CN differ from en)", () => {
    const L = (globalThis as any).PiaynLocales;
    const keys = Object.keys(L.ko).filter((k) => /^(project|picker|sidebar\.(view|recent|projects|archived)|settings\.projects|color)\b/.test(k));
    expect(keys.length).toBeGreaterThan(60);
    for (const loc of ["en", "ja", "zh-CN"]) for (const k of keys) expect([loc, k, typeof L[loc][k]]).toEqual([loc, k, "string"]);
    const same = (loc: string) => keys.filter((k) => L[loc][k] === L.en[k] && !/^\{|^[A-Za-z]$/.test(L.en[k]));
    expect(same("ja")).toEqual([]);
    expect(same("zh-CN")).toEqual([]);
    expect(L.ko["archived.show"]).toBeUndefined(); // the old toggle's texts are gone
  });
});

describe("review fixes: older project sessions, picker vs login / Back, name reset, ja sidebar, ja wording", () => {
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("mergeSessionLists / projectEmptyState: 'No sessions' only when known, never from a full (capped) global list", () => {
    const row = (id: string, projectId = "default") => ({ id, projectId, title: id, updatedAt: Number(id) });
    expect(UI.SESSION_LIST_MAX).toBe(200);
    expect(UI.sessionListFull(Array.from({ length: 199 }, (_, i) => row(String(i + 1))))).toBe(false);
    expect(UI.sessionListFull(Array.from({ length: 200 }, (_, i) => row(String(i + 1))))).toBe(true);
    const fresh = { ...row("5"), title: "fresh" };
    expect(UI.mergeSessionLists([fresh, row("6")], [[row("5"), row("1", "pA")], null, [row("1", "pA"), row("2", "pB")]]).map((s: any) => [s.id, s.title]))
      .toEqual([["5", "fresh"], ["6", "6"], ["1", "1"], ["2", "2"]]);
    expect(UI.projectEmptyState(false, undefined)).toBe("none");
    expect(UI.projectEmptyState(true, undefined)).toBe("loading");
    expect(UI.projectEmptyState(true, { rows: null, loading: true })).toBe("loading");
    expect(UI.projectEmptyState(true, { rows: null, loading: false, failed: true })).toBe("failed");
    expect(UI.projectEmptyState(true, { rows: [], loading: false })).toBe("none");
    expect(UI.projectEmptyState(true, { rows: [], loading: true })).toBe("none"); // an earlier load stays shown while refreshing
    // the Projects view loads ?project= per expanded group while the list is full, and the new texts exist everywhere
    const render = fn("renderSessions");
    expect(render).toContain("sessionListFull(sessionList)");
    expect(render).toContain("ensureProjectList(");
    expect(render).toContain("projectEmptyState(");
    expect(fn("ensureProjectList")).toContain("/api/sessions?project=");
    for (const k of ["project.loadingSessions", "project.sessionsFailed"]) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { error: "E1" })));
      for (const x of texts) expect(x).not.toBe(k);
      expect(new Set(texts).size).toBe(I18N_LOCALES.length); // a real translation in each locale
      if (k === "project.sessionsFailed") for (const x of texts) expect(x).toContain("E1");
    }
    // rename / archive / delete keep the loaded per-project lists in step
    expect(fn("renameSession")).toContain("patchProjLists(id, session)");
    expect(fn("archive")).toContain("patchProjLists(s.id)");
    expect(fn("forgetSession")).toContain("patchProjLists(id)");
  });

  test("a 401 closes the picker (and the project menu) before the login form shows; Back closes only the picker", () => {
    const login = app.slice(app.indexOf("function showLogin()"), app.indexOf("\n", app.indexOf("function showLogin()")));
    expect(login.indexOf("closePicker()")).toBeGreaterThan(-1);
    expect(login.indexOf("closePicker()")).toBeLessThan(login.indexOf('$("login").hidden = false'));
    expect(login).toContain("closeProjectMenu(false)");
    expect(fn("openPicker")).toContain("history.pushState({ piaynPicker: 1 }");
    const close = fn("closePicker");
    expect(close).toContain("history.back()");
    expect(close).toContain("opts.fromPop");
    expect(app).toMatch(/addEventListener\("popstate", \(\) => \{\n  if \(pickerPopWait\) \{ pickerPopWait\(\); return; \}\n  if \(pk\) closePicker\(\{ fromPop: true \}\);/);
    expect(app).toMatch(/addEventListener\("hashchange", \(\) => \{\n  if \(pk\) closePicker\(\{ fromPop: true \}\);/);
    // Open navigates only after the picker's history entry is gone
    expect(app).toContain("await closePicker();\n  if (mode === \"add\")");
  });

  test("a project's name can be reset: an emptied field saves \"\" (the automatic name is the placeholder)", () => {
    const edit = fn("editTitle");
    expect(edit).toContain("(t || opts.allowEmpty) && t !== old");
    const ren = fn("renameProjectInRow");
    expect(ren).toContain('const old = String(p.name || "")');
    expect(ren).toContain("input.placeholder = projectLabel({ ...p, name: \"\" })");
    expect(ren).toContain("{ allowEmpty: true }");
    expect(ren).toContain("setSpMsg(null)");
    // session titles keep refusing an empty title
    expect(fn("renameInRow")).not.toContain("allowEmpty");
  });

  test("the sidebar view buttons are content-sized (プロジェクト fits); ja says デフォルト for the default project throughout", () => {
    expect(css).toMatch(/\.side-seg \.seg-btn\{[^}]*flex:1 1 auto;/);
    const ja = withLocale("ja", () => ({ "err.project_default": I18N.t("err.project_default"), "project.default": I18N.t("project.default") }));
    expect(ja["err.project_default"]).toContain("デフォルト");
    expect(ja["project.default"]).toContain("デフォルト");
    expect(readFileSync(join(ROOT, "public/i18n/ja.js"), "utf8")).not.toContain("既定");
  });
});

describe("project delete: the header menu, the in-app confirmation, settings > projects (deleteProject)", () => {
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: a shared header menu (settings, delete as danger) and #confirm outside #app as a modal alertdialog", () => {
    const m = html.slice(html.indexOf('<div id="project-head-menu"'), html.indexOf("</div>", html.indexOf('<div id="project-head-menu"')));
    expect(m).toContain('role="menu" data-i18n-aria-label="project.menuLabel" hidden');
    expect([...m.matchAll(/data-act="(\w+)"/g)].map((x) => x[1])).toEqual(["settings", "delete"]);
    expect(m).toMatch(/data-act="delete" class="danger"/);
    expect(html.indexOf('<div id="confirm"')).toBeGreaterThan(html.indexOf('<div id="picker"')); // outside #app: it can make #app inert
    const cf = html.slice(html.indexOf('<div id="confirm"'));
    expect(cf).toContain('role="alertdialog" aria-modal="true" aria-labelledby="cf-title" aria-describedby="cf-body"');
    for (const id of ["cf-title", "cf-body", "cf-cancel", "cf-ok", "cf-backdrop"]) expect(cf).toContain(`id="${id}"`);
    expect(cf).toMatch(/id="cf-ok" type="button" class="btn sp-danger"/);
    expect(css).toMatch(/\.confirm\{[^}]*z-index:80;/); // above the folder picker (70)
  });

  test("app.js: the header ⋯ (aria-haspopup, toggles, Esc / Tab return the focus), closed with every other menu; default disabled with a tooltip", () => {
    const head = fn("projectHead");
    expect(head).toContain('el("button", "proj-btn proj-more")');
    expect(head).toContain('more.setAttribute("aria-haspopup", "menu")');
    expect(head).toContain('t("project.menuFor", { name })');
    expect(head).toContain("const known = projectById(p.id)"); // no menu on a stand-in group
    expect(fn("closeMenu")).toContain("closeHeadMenu(false)");
    const open = fn("openHeadMenu");
    expect(open).toContain('del.setAttribute("aria-disabled", "true"); del.title = t("settings.projects.defaultNote")');
    expect(open).toContain('btn.setAttribute("aria-expanded", "true")');
    const keys = app.slice(app.indexOf('$("project-head-menu").addEventListener("keydown"'));
    expect(keys.slice(0, 700)).toMatch(/e\.key === "Escape"\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeHeadMenu\(true\); \}/);
    const click = app.slice(app.indexOf('$("project-head-menu").addEventListener("click"'));
    expect(click.slice(0, 600)).toContain('b.getAttribute("aria-disabled") === "true"');
    expect(click.slice(0, 600)).toContain('deleteProject(p, "sidebar")');
  });

  test("deleteProject: counts from ?counts=1, the in-app confirmation (never window.confirm), {sessions: \"delete\"}, forgets the deleted sessions", () => {
    const del = fn("deleteProject");
    expect(del).toContain('api("/api/projects?counts=1")');
    expect(del).toContain("await confirmDanger(");
    expect(del).not.toMatch(/(^|[^\w])confirm\(/);
    expect(del).toContain('JSON.stringify({ sessions: "delete", expect: { active, archived } })');
    // the server found other counts than the confirmed ones: ask again with the fresh counts, saying they changed
    expect(del).toContain('if (err.code === "project_changed" && err.params) { c = err.params; changed = true; continue; }');
    expect(del).toContain('t("err.project_changed", { active, archived })');
    expect(del).toContain("forgetSession(id, false)");
    expect(del).toContain('t("project.deleteKeeps")');
    expect(del).toContain("if (open) deleting = open;"); // the open session's own `gone` shows no notice
    const cd = fn("confirmDanger");
    expect(cd).toContain('$("app").inert = true');
    expect(cd).toContain('$("cf-cancel").focus()');
    expect(fn("closeConfirm")).toContain("syncInert()");
    expect(app).toMatch(/\$\("confirm"\)\.addEventListener\("keydown", \(e\) => \{\n  if \(e\.key === "Escape" && !e\.isComposing\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeConfirm\(false\); \}/);
    // a 401 closes it before the login form; a language switch re-renders it
    const login = app.slice(app.indexOf("function showLogin()"), app.indexOf("\n", app.indexOf("function showLogin()")));
    expect(login.indexOf("closeConfirm(false)")).toBeLessThan(login.indexOf('$("login").hidden = false'));
    expect(fn("relocalize")).toContain("renderConfirm()");
    // settings > projects uses the same flow; the inline confirm is gone
    expect(app).toContain('else if (act === "remove") { if (b.getAttribute("aria-disabled") === "true") return; spColor = null; deleteProject(p, "settings"); }');
    expect(app).not.toContain("spConfirm");
    expect(app).not.toContain("sp-confirm");
    // forgetting the open session keeps #settings/<tab> while settings is open
    expect(fn("forgetSession")).toContain("syncHash()");
  });

  test("error texts and the new keys in every locale", () => {
    withLocale("en", () => {
      expect(UI.requestErrorText("project_busy", "", { busy: 2 })).toBe("Can't delete: sessions are still working (2). Stop them first");
      expect(UI.requestErrorText("project_delete_failed", "", { deleted: 1, total: 3 })).toBe("Not every session could be deleted (1 of 3 deleted); the project was kept");
      expect(UI.requestErrorText("project_changed", "", { active: 2, archived: 1 })).toBe("Its sessions changed while you were confirming (2 active, 1 archived)");
      expect(I18N.t("project.deleteKeeps")).toBe("The project folder and its files on disk are kept.");
      expect(I18N.t("project.deleteSessions", { total: 1, active: 1, archived: 0 })).toBe("Its 1 session (1 active, 0 archived) will be deleted too. Deleted sessions can't be opened again.");
    });
    const keys = ["project.menuLabel", "project.menuFor", "project.openSettings", "project.delete", "project.deleteTitle", "project.deleteSessions", "project.deleteNoSessions", "project.deleteKeeps", "project.deleteYes", "project.deleteCancel", "project.deleted", "project.deleteFailed", "err.project_busy", "err.project_delete_failed", "err.bad_remove_mode", "err.project_changed"];
    for (const k of keys) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { name: "N", total: 3, active: 2, archived: 1, count: 3, error: "E", busy: 1, deleted: 1 })));
      for (const x of texts) expect([k, x]).not.toEqual([k, k]);
      expect([k, new Set(texts).size]).toEqual([k, I18N_LOCALES.length]);
    }
    // deleteKeeps covers the folder only (the same dialog deletes the sessions): no "only leaves the list"
    for (const l of I18N_LOCALES) expect(withLocale(l, () => I18N.t("project.deleteKeeps"))).not.toMatch(/piayn/);
    for (const gone of ["settings.projects.removeConfirm", "settings.projects.removeYes", "settings.projects.keep", "settings.projects.removed", "settings.projects.remove"]) expect((globalThis as any).PiaynLocales.ko[gone]).toBeUndefined();
  });
});
