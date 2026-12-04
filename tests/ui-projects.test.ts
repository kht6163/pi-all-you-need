// Web UI of project-based sessions (public/lib.js helpers, under no DOM), plus wiring checks of index.html / app.js /
// app.css that a browser-less test can make: the sidebar's Recent | Projects | Archived switch, project groups, the
// new-session target, the topbar chip, the folder picker and settings > projects.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { PROJECT_COLORS, autoColor, displayPath as serverDisplayPath } from "../src/projects.ts";
import { appSource, between, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntry, missingFrom, overlayNames, overlayRegs, publicSource, uiCode, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const proj = (o: any) => ({ id: "p0000000001", name: "", defaultName: "app", path: "/home/u/app", display: "~/app", color: "blue", colorAuto: false, createdAt: 1, lastUsed: 1, available: true, ...o });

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

  test("displayPath matches the server's; projectLabel: own name, the folder name (no default project text)", () => {
    for (const [p, h] of [["/home/u", "/home/u"], ["/home/u/a/b", "/home/u"], ["/home/uu/a", "/home/u"], ["/tmp/x", "/home/u"], ["/", "/home/u"]]) expect(UI.displayPath(p, h)).toBe(serverDisplayPath(p, h));
    expect(UI.displayPath("/a", "")).toBe("/a");
    withLocale("ko", () => {
      expect(UI.projectLabel(proj({ name: "My app" }))).toBe("My app");
      expect(UI.projectLabel(proj({}))).toBe("app");
      expect(UI.projectLabel(proj({ defaultName: "", path: "/x/y/" }))).toBe("y");
      // a project that took over the old default project's sessions is named after its folder, like any other
      expect(UI.projectLabel(proj({ id: "pworkspace0", defaultName: "workspace", path: "/home/u/.piayn/workspace", isDefault: true }))).toBe("workspace");
      // a stand-in group of sessions that belong to no project (projectId "")
      expect(UI.projectLabel({ id: "", name: "", defaultName: "", path: "" })).toBe("프로젝트 없음");
    });
    withLocale("en", () => expect(UI.projectLabel({ id: "", name: "", defaultName: "", path: "" })).toBe("No project"));
    expect(UI.sessionProject({})).toBe("");
    expect(UI.sessionProject({ projectId: "" })).toBe("");
    expect(UI.DEFAULT_PROJECT).toBeUndefined();
    expect(UI.sessionProject({ projectId: "pabc" })).toBe("pabc");
  });

  test("groupByProject: the projects in list order whatever their sessions (Stage 4.7a, D218), sessions newest first; unknown ids get a stand-in after them", () => {
    const P = [proj({ id: "pw", lastUsed: 0, createdAt: 0 }), proj({ id: "pa", lastUsed: 50, createdAt: 5 }), proj({ id: "pb", lastUsed: 10, createdAt: 9 }), proj({ id: "pc", lastUsed: 10, createdAt: 20 }), proj({ id: "pd", lastUsed: 99 })];
    const S = [{ id: "1", projectId: "pw", updatedAt: 100 }, { id: "2", projectId: "pb", updatedAt: 300 }, { id: "3", projectId: "pb", updatedAt: 200 }, { id: "4", projectId: "pgone", updatedAt: 150 }, { id: "5", projectId: "pb", updatedAt: 400 }, { id: "6", projectId: "", updatedAt: 50 }];
    const order = (s: any[]) => UI.groupByProject(s, P).map((x: any) => x.project.id);
    const g = UI.groupByProject(S, P);
    expect(g.map((x: any) => x.project.id)).toEqual(["pw", "pa", "pb", "pc", "pd", "pgone", ""]); // the stand-ins: newest session first
    expect(g[2].sessions.map((s: any) => s.id)).toEqual(["5", "2", "3"]);
    expect(g[5].project.available).toBe(false);
    expect(g[6].project).toMatchObject({ available: false, reason: "project_removed" }); // no project: a stand-in too
    expect(g.some((x: any) => "isDefault" in x.project)).toBe(false);
    expect(g.find((x: any) => x.project.id === "pc").sessions).toEqual([]);
    // a session deleted or archived (its project's newest, or its last one) or a newer one leaves the projects where they are
    const listed = ["pw", "pa", "pb", "pc", "pd"];
    expect(order(S.filter((s) => s.id !== "5")).slice(0, 5)).toEqual(listed);
    expect(order(S.filter((s) => s.id !== "1")).slice(0, 5)).toEqual(listed);
    expect(order([...S, { id: "7", projectId: "pd", updatedAt: 999 }]).slice(0, 5)).toEqual(listed);
    expect(order([])).toEqual(listed);
    expect(UI.groupByProject([], [])).toEqual([]);
  });

  test("newSessionTarget: the open session's project if usable, else the most recently used usable one, else null (ask for a project)", () => {
    const P = [proj({ id: "pw", lastUsed: 0 }), proj({ id: "pa", lastUsed: 50 }), proj({ id: "pb", lastUsed: 10, available: false, reason: "project_missing" })];
    expect(UI.newSessionTarget("pa", P, [])).toBe("pa");
    expect(UI.newSessionTarget("pb", P, [])).toBe("pa"); // unusable: falls back
    expect(UI.newSessionTarget(null, P, [{ projectId: "pw", updatedAt: 999 }])).toBe("pw");
    expect(UI.newSessionTarget(null, P, [{ projectId: "pb", updatedAt: 999 }])).toBe("pa");
    expect(UI.newSessionTarget(null, P, [{ projectId: "", updatedAt: 9999 }])).toBe("pa");
    // no project, or none usable: null (there is no default to fall back to)
    expect(UI.newSessionTarget(null, [], [])).toBeNull();
    expect(UI.newSessionTarget("default", [], [{ projectId: "default", updatedAt: 1 }])).toBeNull();
    expect(UI.newSessionTarget(null, [P[2]], [])).toBeNull();
    expect(UI.newSessionTarget("pb", [P[2]], [])).toBeNull();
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
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();
  test("index.html: the view switch is a radio group of four (Stage 4.1e: priority), the old toggle is gone; chooser, chip, picker, settings pane", () => {
    expect(html).not.toContain("archived-toggle");
    const seg = html.slice(html.indexOf('<div id="side-view"'), html.indexOf("</div>", html.indexOf('<div id="side-view"')));
    expect(seg).toContain('role="radiogroup"');
    expect([...seg.matchAll(/data-side="(\w+)"/g)].map((m) => m[1])).toEqual(["recent", "projects", "priority", "archived"]);
    expect([...seg.matchAll(/role="radio"/g)].length).toBe(4);
    for (const id of ["new", "new-pick", "project-menu", "proj-chip", "proj-chip-name", "picker", "pk-places", "pk-crumbs", "pk-list", "pk-open", "pk-path", "pk-hidden", "pk-new", "st-tab-projects", "st-projects", "sp-list", "sp-add"]) expect(html).toContain(`id="${id}"`);
    expect(html.indexOf('id="proj-chip"')).toBeLessThan(html.indexOf('<h1 class="title">')); // the chip before the title
    const pk = html.slice(html.indexOf('<div id="picker"'));
    expect(pk).toContain('role="dialog" aria-modal="true" aria-labelledby="pk-title"');
    expect(html.indexOf('<div id="picker"')).toBeGreaterThan(html.lastIndexOf("</main>")); // outside #app: it can make #app inert
    for (const sym of ["i-folder", "i-folder-plus", "i-home", "i-hard-drive", "i-corner-left-up", "i-link"]) expect((html.match(new RegExp(`id="${sym}"`, "g")) ?? []).length).toBe(1);
    // the tab order of settings follows SETTINGS_TABS
    const order = [...html.matchAll(/id="st-tab-([\w-]+)"/g)].map((m) => m[1]); // (a tab id may have a hyphen: Stage 3.3c)
    expect(order).toEqual(UI.SETTINGS_TABS);
    expect(html).not.toMatch(/\sstyle="/); // CSP style-src 'self': no inline style attributes
  });
  test("app.js: colors as data-color (never an inline style), POST /api/sessions names the project, picker consumes its Esc", () => {
    expect(app).not.toMatch(/setAttribute\("style"/);
    expect(app).not.toMatch(/\.style\.(?:setProperty|cssText)/);
    expect(app).toContain("n.dataset.color = projectColor(p)");
    // newSession + ensureSession through postSession; the body names the project (newSessionBody adds worktree: true
    // when that option is on, with background: true since Stage 6.8k; postSession retries without it where the project
    // cannot have one)
    expect((app.match(/await postSession\(pid\)/g) ?? []).length).toBe(2);
    expect((app.match(/api\("\/api\/sessions", \{ method: "POST", body: newSessionBody\(pid(?:, false)?\) \}\)/g) ?? []).length).toBe(2);
    expect(app).toContain("const newSessionBody = (pid, worktree = ownWorktree) => JSON.stringify(worktree ? { projectId: pid, worktree: true, background: true } : { projectId: pid });");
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
  const app = appSource();
  const css = cssSource();

  test("mergeSessionLists / projectEmptyState: 'No sessions' only when known, never from a full (capped) global list", () => {
    const row = (id: string, projectId = "pW") => ({ id, projectId, title: id, updatedAt: Number(id) });
    expect(UI.SESSION_LIST_MAX).toBe(200);
    expect(UI.sessionListFull(Array.from({ length: 199 }, (_, i) => row(String(i + 1))))).toBe(false);
    expect(UI.sessionListFull(Array.from({ length: 200 }, (_, i) => row(String(i + 1))))).toBe(true);
    // (Stage 5.0b) the server's `more` wins: a list its scan cap stopped short of 200 rows is not every session
    expect(UI.sessionListFull(Array.from({ length: 166 }, (_, i) => row(String(i + 1))), true)).toBe(true);
    expect(UI.sessionListFull(Array.from({ length: 200 }, (_, i) => row(String(i + 1))), false)).toBe(false);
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
    const render = fnBody(app, "renderSessions");
    expect(render).toContain("sessionListFull(sessionList, sessionMore)");
    expect(render).toContain("ensureProjectList(");
    expect(render).toContain("projectEmptyState(");
    expect(readFileSync(join(ROOT, "web", "core", "list.ts"), "utf8")).toContain("/api/sessions?project="); // (Stage 8.5a: the list's data actions; tests/web-list.test.ts)
    for (const k of ["project.loadingSessions", "project.sessionsFailed"]) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { error: "E1" })));
      for (const x of texts) expect(x).not.toBe(k);
      expect(new Set(texts).size).toBe(I18N_LOCALES.length); // a real translation in each locale
      if (k === "project.sessionsFailed") for (const x of texts) expect(x).toContain("E1");
    }
    // rename / archive / delete keep the loaded per-project lists in step
    // (Stage 8.5a: LIST.patchRow / forget change every list that holds the row, tests/web-list.test.ts)
    expect(fnBody(app, "renameSession")).toContain("LIST.patchRow(id, session)");
    expect(fnBody(app, "archive")).toContain("patchProjLists(s.id)");
    expect(hookFns(app, "sessionForget").join("\n")).toContain("LIST.forget(id)"); // forgetSession (Stage 3.0p)
  });

  test("a 401 closes the picker (and the project menu) before the login form shows; Back closes only the picker", () => {
    // (showLogin closes the "login" occasion's overlays before it shows the form, Stage 3.0s)
    expect(missingFrom(overlayNames(app, "login"), ["picker", "project-menu"])).toEqual([]);
    expect(overlayRegs(app).find((r) => r.name === "picker")).toMatchObject({ close: "closePicker", closeOn: { login: 10, hashchange: 10 } });
    expect(overlayRegs(app).find((r) => r.name === "project-menu")!.close).toBe("() => closeProjectMenu(false)");
    // a layer of the back stack (Stage 2.5t, tests/ui-back.test.ts): Back closes it; closing it takes its entry off
    expect(fnBody(app, "openPicker")).toContain('backStack.open("picker", () => closePicker());');
    const close = fnBody(app, "closePicker");
    expect(close).toContain('const popped = backStack.close("picker");');
    expect(close).toContain("return popped;");
    expect(app).toContain('addEventListener("popstate", () => backStack.onPop());');
    expect(app).not.toContain("pickerPopWait");
    expect(app).toMatch(/addEventListener\("hashchange", \(\) => \{\n  App\.closeOverlays\("hashchange"\);/); // (the picker first: Stage 3.0s)
    // Open navigates only after the picker's history entry is gone
    expect(app).toContain("await closePicker();\n  if (mode === \"add\")");
  });

  test("a project's name can be reset: an emptied field saves \"\" (the automatic name is the placeholder)", () => {
    const edit = fnBody(app, "editTitle");
    expect(edit).toContain("(t || opts.allowEmpty) && t !== old");
    const ren = fnBody(app, "renameProjectInRow");
    expect(ren).toContain('const old = String(p.name || "")');
    expect(ren).toContain("input.placeholder = projectLabel({ ...p, name: \"\" })");
    expect(ren).toContain("{ allowEmpty: true }");
    expect(ren).toContain("setSpMsg(null)");
    // session titles keep refusing an empty title
    expect(fnBody(app, "renameInRow")).not.toContain("allowEmpty");
  });

  test("the sidebar view buttons are content-sized (プロジェクト fits); no default project in any locale", () => {
    expect(css).toMatch(/\.side-seg \.seg-btn\{[^}]*flex:1 1 auto;/);
    expect(publicSource("i18n/ja.js")).not.toContain("既定");
    // the keys are gone and no text names a default project (ko 기본 프로젝트, en default project, ja デフォルトプロジェクト, zh 默认项目)
    for (const l of I18N_LOCALES) {
      const d = (globalThis as any).PiaynLocales[l];
      for (const k of ["project.default", "err.project_default", "settings.projects.defaultNote"]) expect([l, k, d[k]]).toEqual([l, k, undefined]);
      const all = Object.values(d).join("\n");
      for (const re of [/기본 ?프로젝트/, /default project/i, /デフォルト ?プロジェクト/, /默认项目/]) expect([l, re.source, re.test(all)]).toEqual([l, re.source, false]);
    }
    for (const { name: f, src } of uiCode()) { // every asset but the dictionaries, and index.html, as served (with the fragments)
      expect([f, /기본 ?프로젝트|isDefault\b(?! =)|project\.default\b|defaultNote|DEFAULT_PROJECT/.test(src.replace(/const isDefault = meDefault[^\n]*\n[^\n]*\n/, ""))]).toEqual([f, false]);
    }
  });
});

describe("project delete: the header menu, the in-app confirmation, settings > projects (deleteProject)", () => {
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: a shared header menu (default model, settings, delete as danger) and #confirm outside #app as a modal alertdialog", () => {
    expect(html).toContain('<div id="project-head-menu" class="menu" role="menu" data-i18n-aria-label="project.menuLabel" hidden></div>');
    // (its entries: App.on("headMenu", ...) lines, Stage 3.0o; their order is pinned in tests/hooks.test.ts)
    expect(menuEntry(app, "headMenu", "delete")).toBe('(menu) => menu.item({ act: "delete", icon: "trash", label: "project.delete", cls: "danger", run: (p) => deleteProject(p, "sidebar") })');
    expect(menuEntry(app, "headMenu", "settings")).toContain('label: "project.openSettings", run: () => openSettings("projects")');
    expect(html.indexOf('<div id="confirm"')).toBeGreaterThan(html.indexOf('<div id="picker"')); // outside #app: it can make #app inert
    const cf = html.slice(html.indexOf('<div id="confirm"'));
    expect(cf).toContain('role="alertdialog" aria-modal="true" aria-labelledby="cf-title" aria-describedby="cf-body"');
    for (const id of ["cf-title", "cf-body", "cf-cancel", "cf-ok", "cf-backdrop"]) expect(cf).toContain(`id="${id}"`);
    expect(cf).toMatch(/id="cf-ok" type="button" class="btn sp-danger"/);
    expect(css).toMatch(/\.confirm\{[^}]*z-index:80;/); // above the folder picker (70)
  });

  test("app.js: the header ⋯ (aria-haspopup, toggles, Esc / Tab return the focus), closed with every other menu; delete is never disabled (no default project)", () => {
    const head = fnBody(app, "projectHead");
    expect(head).toContain('el("button", "proj-btn proj-more")');
    expect(head).toContain('more.setAttribute("aria-haspopup", "menu")');
    expect(head).toContain('t("project.menuFor", { name })');
    expect(head).toContain("const known = projectById(p.id)"); // no menu on a stand-in group
    expect(fnBody(app, "closeMenu")).toContain("closeHeadMenu(false)");
    const open = fnBody(app, "openHeadMenu");
    expect(open).not.toContain("aria-disabled");
    expect(open).not.toContain("defaultNote");
    expect(open).toContain('btn.setAttribute("aria-expanded", "true")');
    // (Stage 5.5t) the menus' keys are menuKeys: Esc and Tab close it with the focus back on the ⋯
    expect(app).toContain('$("project-head-menu").addEventListener("keydown", (e) => menuKeys(e, headMenuItems(), closeHeadMenu));');
    expect(fnBody(app, "menuKeys")).toMatch(/e\.key === "Escape"\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); close\(true\); \}/);
    const click = app.slice(app.indexOf('$("project-head-menu").addEventListener("click"'));
    expect(click.slice(0, 600)).toContain('b.getAttribute("aria-disabled") === "true"');
    expect(click.slice(0, 600)).toContain("if (r) r.run(p);");
  });

  test("deleteProject: counts from ?counts=1, the in-app confirmation (never window.confirm), {sessions: \"delete\"}, forgets the deleted sessions", () => {
    const del = fnBody(app, "deleteProject");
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
    const cd = fnBody(app, "confirmDanger");
    expect(cd).toContain('$("app").inert = true');
    expect(cd).toContain('$("cf-cancel").focus()');
    expect(fnBody(app, "closeConfirm")).toContain("syncInert()");
    expect(app).toMatch(/\$\("confirm"\)\.addEventListener\("keydown", \(e\) => \{\n  if \(e\.key === "Escape" && !e\.isComposing\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeConfirm\(false\); \}/);
    // a 401 closes it before the login form; a language switch re-renders it
    expect(overlayRegs(app).find((r) => r.name === "confirm")).toMatchObject({ close: "() => closeConfirm(false)", closeOn: { login: 20 } }); // showLogin (Stage 3.0s)
    expect(hookFns(app, "relocalize")).toContain("renderConfirm");
    // settings > projects uses the same flow; the inline confirm is gone
    expect(app).toContain('else if (act === "remove") { if (b.getAttribute("aria-disabled") === "true") return; spColor = null; spModel = null; deleteProject(p, "settings"); }');
    expect(app).not.toContain("spConfirm");
    expect(app).not.toContain("sp-confirm");
    // forgetting the open session keeps #settings/<tab> while settings is open
    expect(hookFns(app, "sessionClose")).toContain("syncHash");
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

describe("no default project: a new session needs a project (askForProject)", () => {
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("newSession / ensureSession ask for a project when no project can take the session; callers stay quiet", () => {
    const ask = fnBody(app, "askForProject");
    expect(ask).toContain("const why = projectAskReason(projects, projectsUnreadable);");
    // projects.json unreadable: adding a project would fail (503) -> a notice, no picker
    expect(ask).toContain('if (why === "unreadable") { notice(() => t("err.projects_unreadable")); return; }');
    expect(ask.indexOf('why === "unreadable"')).toBeLessThan(ask.indexOf("openPicker("));
    expect(ask).toContain('openPicker("new", { first: why });');
    const ns = fnBody(app, "newSession");
    expect(ns).toContain("if (!pid) { setDrawer(false); askForProject(); return; }");
    expect(ns.indexOf("if (!pid)")).toBeLessThan(ns.indexOf('postSession(pid)'));
    const es = fnBody(app, "ensureSession");
    expect(es).toContain("if (!pid) { askForProject(ask); throw Object.assign(new Error(\"project_required\"), { askedForProject: true }); }");
    expect(es.indexOf("if (!pid)")).toBeLessThan(es.indexOf('postSession(pid)'));
    // the send, attachment and model paths show no extra error for it (the text and files stay in the draft)
    expect(app).toContain("if (askedForProject(err)) { /* the folder picker asks for a project; the text stays for after it */ }");
    expect(app).toContain('if (!askedForProject(err)) notice(() => t("att.sessionFailed"');
    expect(app).toContain('if (!askedForProject(err)) setModelMsg(() => t("model.change_failed"');
    // the new-session buttons go through newSession (no direct POST without a project)
    expect(app).toContain('$("new").onclick = () => newSession();');
    expect(app).toContain('$("new-top").onclick = () => newSession();');
    // the picker's Open in "new" mode adds the folder and then starts the session in it
    expect(app).toContain("const sid = await newSession(id);");
    expect(fnBody(app, "newSession")).toContain("return String(r.id);");
  });

  test("the new-session target waits for the projects and the session list still loading after the app shows (Stage 3.0l)", () => {
    // targetReady: null once both lists answered (no extra await), else both in-flight requests (settled, not raced)
    const tr = fnBody(app, "targetReady");
    expect(tr).toContain("if (projectsLoaded && sessionsLoaded) return null;");
    expect(tr).toContain("Promise.allSettled([projectsLoaded ? null : loadProjects(), sessionsLoaded ? null : sessionsLoading])");
    const rs = fnBody(app, "refreshSessions");
    expect(rs).toContain("if (!sessionsLoaded) sessionsLoading = lp;");
    expect(rs).toContain("LIST.takeActive(ask, listed);"); // (Stage 8.5a: sessions and loaded set there, tests/web-list.test.ts)
    expect(rs.indexOf("sessionsLoading = lp")).toBeLessThan(rs.indexOf("await lp"));
    // newSession with no project named (the buttons, Alt N, the launcher's "New session") waits before newTarget();
    // a named project does not wait; a 401 meanwhile (login shown) opens no picker
    const ns = fnBody(app, "newSession");
    expect(ns).toContain('const wait = typeof projectId === "string" ? null : targetReady();');
    // nothing shows while it waits: a repeated call meanwhile (a second click, Alt N) is dropped, not a second session
    expect(app).toContain("let newWaiting = false;");
    expect(ns).toContain('if (wait) {\n    if (newWaiting) return;\n    newWaiting = true; await wait; newWaiting = false;\n    if ($("app").hidden) return;\n  }');
    expect(ns.indexOf("targetReady()")).toBeLessThan(ns.indexOf("newTarget()"));
    expect(ns.indexOf("targetReady()")).toBeLessThan(ns.indexOf("askForProject()"));
    // ensureSession (a first message, attachment or model change with no session) too
    const es = fnBody(app, "ensureSession");
    expect(es.indexOf("const wait = targetReady();")).toBeGreaterThan(-1);
    expect(es.indexOf("const wait = targetReady();")).toBeLessThan(es.indexOf("newTarget()"));
    expect(es).toContain('if ($("app").hidden) throw new Error("unauthorized");');
    expect(es).toContain("if (current) return current;");
    // every other new-session entry without a project goes through newSession()
    expect(app).toContain('if (act === "new") newSession();');
    expect(app).toContain('act(t("session.new"), "plus", () => newSession()');
  });

  test("one new session at a time per project (Stage 6.8g): newSession and ensureSession make it through newOnce", () => {
    // (the browser side: tests/e2e.d/new-busy.ts — a click, New session, Alt N and the menu's entry send one POST)
    const once = fnBody(app, "newOnce");
    expect(once).toContain("let run = newPending.get(pid);\n  if (run) { newSay(pid); return run; }");
    // (Stage 6.8h) the controls show it: set as it starts and ends, and where they are drawn again
    expect(once.indexOf("newPending.set(pid, run);\n  syncNewBusy();")).toBeGreaterThan(-1);
    expect(once).toContain("newPending.delete(pid);\n    syncNewBusy();");
    expect(fnBody(app, "projectHead")).toContain("busyMark(plus, newPending.has(p.id));");
    expect(fnBody(app, "openProjectMenu")).toContain("busyMark(b, newPending.has(p.id));");
    expect(fnBody(app, "syncNewTarget")).toContain('busyMark($("new"), on); busyMark($("new-top"), on);');
    expect(fnBody(app, "newSession")).toContain("return await newOnce(pid, async () => {\n      const r = await postSession(pid);");
    expect(fnBody(app, "ensureSession")).toContain("return newOnce(pid, async () => {\n      const r = await postSession(pid), id = r.id;");
    // every POST of a new session goes through newOnce (postSession is called nowhere else)
    expect((app.match(/postSession\(/g) ?? []).length).toBe(3); // its definition and the two above
  });

  test("chipFor (attachment chips) does not shadow t() with a local named t: it once did, and every chip threw", () => {
    // (Stage 5.5z) the chip is app.js attachmentChip, which chipFor and PiP's call
    for (const f of ["chipFor", "attachmentChip"]) expect([f, /\b(const|let|var) t\s*=/.test(fnBody(app, f))]).toEqual([f, false]);
    expect(fnBody(app, "attachmentChip")).toContain('x.title = t("att.remove");');
  });

  test("projectAskReason: unreadable projects.json, only unusable projects, none at all", () => {
    expect(UI.projectAskReason([], true)).toBe("unreadable");
    expect(UI.projectAskReason([proj({})], true)).toBe("unreadable");
    expect(UI.projectAskReason([proj({ available: false, reason: "project_missing" })], false)).toBe("noneUsable");
    expect(UI.projectAskReason([], false)).toBe("addFirst");
    expect(UI.projectAskReason(undefined, false)).toBe("addFirst");
  });

  test("files pasted or dropped with no project wait in the picker and are attached to the session Open starts", () => {
    expect(fnBody(app, "addFiles")).toContain("await ensureSession(undefined, { files, pasted })");
    expect(fnBody(app, "askForProject")).toContain("if (pk && opts.files && opts.files.length) pk.pending = { files: [...opts.files], pasted: !!opts.pasted };");
    const open = app.slice(app.indexOf('$("pk-open").onclick'), app.indexOf('$("pk-cancel").onclick'));
    // read before closePicker (it clears pk), attached only to the session just opened
    expect(open.indexOf("pending = p.pending")).toBeLessThan(open.indexOf("await closePicker()"));
    expect(open).toContain("if (sid && pending && current === sid) addFiles(pending.files, pending.pasted);");
  });

  test("a folder that holds $PIAYN_HOME (Stage 6.5i, D354): the first Open shows the warning in the picker, a second Open of that folder sends holdsHome; $PIAYN_HOME itself: the server's refusal as an error", () => {
    const open = app.slice(app.indexOf('$("pk-open").onclick'), app.indexOf('$("pk-cancel").onclick'));
    expect(open).toContain("const holdsHome = !p.host && p.homeAck === tg.path;");
    expect(open).toContain('JSON.stringify(p.host ? { host: p.host, path: tg.path } : { path: tg.path, ...(holdsHome ? { holdsHome: true } : {}) })');
    const warn = open.slice(open.indexOf('err.code === "project_holds_piayn_home"'));
    expect(warn.slice(0, warn.indexOf("} else {"))).toContain('p.homeAck = tg.path;\n      p.busy = false;\n      syncPickerFoot();\n      setPkMsg(() => t("picker.holdsHome"), "warn");\n      return;');
    expect(fnBody(app, "pickerGo")).toContain("p.homeAck = null;"); // (another folder shown: warned again)
    expect(cssSource()).toContain(".pk-msg.warn{ color:var(--warning); }");
    for (const l of I18N_LOCALES) {
      for (const k of ["picker.holdsHome", "err.project_in_piayn_home"]) expect([l, k, I18N.has(k), withLocale(l, () => I18N.t(k)) !== k]).toEqual([l, k, true, true]);
      expect(withLocale(l, () => UI.requestErrorText("project_in_piayn_home"))).toBe(withLocale(l, () => I18N.t("err.project_in_piayn_home")));
    }
  });
  test("\"Create it\": a typed path that is missing offers .pk-create, which makes it (parents too) and shows the new folder", () => {
    expect(app).toContain('$("pk-path-form").onsubmit = (e) => { e.preventDefault(); const v = $("pk-path").value.trim(); if (v) pickerGo(v, { typed: true }); };');
    // only a typed path that is missing gets the button, with the path as typed (the server expands "~" and makes parents)
    expect(fnBody(app, "pickerGo")).toContain('setPkMsg(() => pkErr(err), "error", opts.typed && err.code === "path_missing" ? String(path) : undefined);');
    const msg = fnBody(app, "setPkMsg");
    expect(msg).toContain('el("button", "btn btn-sm btn-outline pk-create")');
    expect(msg).toContain('t("picker.createIt", { path: create })');
    expect(msg).toContain("b.onclick = () => pickerMkdir(create);");
    const mk = fnBody(app, "pickerMkdir");
    expect(mk).toContain('api("/api/fs/mkdir", { method: "POST", body: JSON.stringify(p.host ? { host: p.host, path } : { path }) })'); // (Stage 3.9f: on an SSH host, its id too)
    expect(mk).toContain("p.asked++;"); // an earlier browse must not replace the new folder
    expect(mk).toContain("showListing(r, { typed: true });");
    expect(mk).toContain('setPkMsg(() => pkErr(err), "error");'); // a refusal: the error, no second Create button
    for (const l of I18N_LOCALES) expect(withLocale(l, () => I18N.t("picker.createIt", { path: "~/a/b" }))).toContain("~/a/b");
  });
  test("the picker's lead line (#pk-lead): shown only when opened by askForProject; translated in every locale", () => {
    const pk = html.slice(html.indexOf('<div id="picker"'));
    expect(pk).toContain('<p id="pk-lead" class="pk-lead" data-i18n="project.addFirst" hidden></p>');
    expect(pk.indexOf('id="pk-lead"')).toBeLessThan(pk.indexOf('class="pk-body"'));
    const op = fnBody(app, "openPicker");
    expect(op).toContain("lead.hidden = !opts.first;");
    // the reason picks the text (kept in data-i18n so a language switch refills it); the lead describes the dialog
    expect(op).toContain('lead.dataset.i18n = opts.first === "noneUsable" ? "project.noneUsable" : "project.addFirst";');
    expect(op).toContain('panel.setAttribute("aria-describedby", "pk-lead");');
    expect(op).toContain('} else panel.removeAttribute("aria-describedby");');
    expect(html).toContain('<div class="pk-panel" role="dialog" aria-modal="true" aria-labelledby="pk-title">');
    expect(css).toMatch(/\.pk-lead\{[^}]*border-bottom:1px solid var\(--border\);/);
    for (const k of ["project.addFirst", "project.noneUsable", "err.project_required", "err.projects_unreadable", "project.none"]) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k)));
      for (const x of texts) expect([k, x]).not.toEqual([k, k]);
      expect([k, new Set(texts).size]).toEqual([k, I18N_LOCALES.length]);
    }
    withLocale("ko", () => expect(I18N.t("project.addFirst")).toContain("프로젝트를 먼저 추가하세요"));
    for (const l of I18N_LOCALES) expect(withLocale(l, () => I18N.t("project.noneUsable"))).not.toBe(withLocale(l, () => I18N.t("project.addFirst")));
    withLocale("en", () => expect(UI.requestErrorText("project_required", "x")).toBe("Choose a project for the new session"));
  });
});

describe("per-project default model (Stage 2.4d)", () => {
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();
  const models = [{ provider: "stub-key", id: "stub-key-model", name: "Stub Key model" }];

  test("projectModelRef: the stored model unless the registry does not know it; projectModelText: global / name / why not", () => {
    expect(UI.projectModelRef(null)).toBeNull();
    expect(UI.projectModelRef(proj({ defaultModel: null }))).toBeNull();
    const d = { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" };
    expect(UI.projectModelRef(proj({ defaultModel: d, defaultModelState: "ok" }))).toEqual(d);
    expect(UI.projectModelRef(proj({ defaultModel: d }))).toEqual(d); // a row patched without a state
    expect(UI.projectModelRef(proj({ defaultModel: d, defaultModelState: "needs_sign_in" }))).toEqual(d); // chosen; the send gate says why
    expect(UI.projectModelRef(proj({ defaultModel: d, defaultModelState: "model_unavailable" }))).toBeNull(); // follows the global one
    expect(UI.projectModelRef(proj({ defaultModel: { provider: "x" } }))).toBeNull();
    withLocale("en", () => {
      expect(UI.projectModelText(proj({ defaultModel: null }), models)).toBe("Global default");
      expect(UI.projectModelText(proj({ defaultModel: d, defaultModelState: "ok" }), models)).toBe("Stub Key model");
      expect(UI.projectModelText(proj({ defaultModel: { provider: "stub-key", modelId: "gone" }, defaultModelState: "model_unavailable" }), models)).toBe("gone: not available, the global default is used");
      expect(UI.projectModelText(proj({ defaultModel: d, defaultModelState: "provider_unconfigured" }), models)).toBe("Stub Key model: This model's provider is not set up");
      expect(I18N.t("project.model.current", { model: "M" })).toBe("Default model: M");
    });
    withLocale("ko", () => expect(UI.projectModelText(proj({ defaultModel: null }), [])).toBe("전역 기본값"));
  });

  test("the header menu shows the project's model and opens settings > projects with its list", () => {
    // its entry (Stage 3.0o: the menu is built when it opens, the text worked out then)
    expect(menuEntry(app, "headMenu", "model")).toBe('(menu, p) => menu.item({ act: "model", icon: "sparkle", labelClass: "hm-model", text: t("project.model.current", { model: projectModelText(p, modelRows) }), run: (p) => openProjectModel(p) })');
    const o = fnBody(app, "openProjectModel");
    expect(o).toContain('openSettings("projects")');
    expect(o).toContain("spModel = p.id;");
    expect(css).toMatch(/\.hm-model\{[^}]*text-overflow:ellipsis/);
  });

  test("settings > projects: a model button per row, the shared radio rows, POST /api/projects/:id/model, the chip follows", () => {
    const row = fnBody(app, "spRow");
    expect(row).toContain('spButton("icon-btn sp-mbtn", "sparkle", t("project.model.label"), "model")');
    expect(row).toContain("if (spModel === p.id) row.append(spModelPanel(p));");
    const panel = fnBody(app, "spModelPanel");
    expect(panel).toContain('modelRadioGroups(rows, keep, cur, "sp-model", locked)');
    expect(panel).toContain('modelRadioRow("sp-model", "", t("project.model.globalOption"');
    expect(fnBody(app, "renderSettingsModels")).toContain('modelRadioGroups(rows, keep, cur, "sm-model", locked)'); // one builder for both
    const save = fnBody(app, "setProjectModel");
    expect(save).toContain("api(`/api/projects/${encodeURIComponent(p.id)}/model`, { method: \"POST\", body: JSON.stringify(body) })");
    expect(save).toContain("patchProject({ defaultModelState: undefined, ...row })");
    expect(save).toContain("refreshSessionModel()");
    expect(app).toContain("setProjectModel(p, { model: null }, \"m:\")");
    expect(app).toContain('$("sp-list").addEventListener("change"');
    expect(app).toContain('modelRadioKeys(e, r0, "sp-model")');
    // the chip and its menu: the project's default first, then the global one
    expect(fnBody(app, "chipRef")).toContain('project: sessionInfo.follows === "project"');
    expect(app).toContain('const projectDefault = () => (mePinned ? null : projectModelRef(projectById(current ? currentProjectId() : newTarget())));');
    expect(fnBody(app, "renderModelMenu")).toContain('t(pd ? "model.follow_project" : "model.follow_default", { model: def })');
    // an open session that follows a default: the server's follows decides the "Follow ..." row, not the cached rows
    expect(fnBody(app, "renderModelMenu")).toContain('const pd = known ? (sessionInfo.follows === "project" ? sessionInfo.model : null) : projectDefault();');
    // the send gate with no session open checks the default the chip shows: the target project's, else the global one
    const gate = fnBody(app, "blockState");
    expect(gate).toContain("const p = mePinned ? null : projectById(current ? currentProjectId() : newTarget());");
    expect(gate).toContain('return projectModelRef(p) ? p.defaultModelState || "ok" : meState;');
    // the rows' defaultModelState stays in step: a projects reload re-syncs; a provider change reloads the projects
    expect(app).toContain("onProjects: () => syncReady()"); // (Stage 8.5a: LIST.loadProjects calls it once projectsLoaded is set, tests/web-list.test.ts)
    expect(fnBody(app, "afterProviderChange")).toContain("loadProjects().catch(() => {});");
    expect(fnBody(app, "setProjectModel")).toContain("syncReady();");
    expect(css).toMatch(/\.sp-mlist\{[^}]*overflow-y:auto/);
  });

  test("the new keys in every locale", () => {
    const keys = ["project.model.label", "project.model.current", "project.model.global", "project.model.globalOption", "project.model.unavailable", "project.model.saved", "project.model.cleared", "project.model.hint", "model.follow_project", "model.following_project"];
    for (const k of keys) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { name: "N", model: "M" })));
      for (const x of texts) expect([k, x]).not.toEqual([k, k]);
      expect([k, new Set(texts).size]).toEqual([k, I18N_LOCALES.length]);
    }
  });
});

describe("folder picker keys (Stage 2.5p): Ctrl+Enter, Alt+Up, type-ahead", () => {
  const app = appSource();
  // the dialog's key handler and pickerTypeAhead after it, to its closing brace (Stage 5.7a: not to the next section's
  // head, which moves into a fragment named after the picker's: the cut would run on over other fragments)
  const keys = between(app, '$("picker").addEventListener("keydown"', "\n}\n");
  test("outside a text field: Ctrl/Cmd+Enter clicks Open, Alt+Up clicks the parent button, a letter jumps", () => {
    expect(keys.indexOf("if (inField) return;")).toBeGreaterThan(0);
    const after = keys.slice(keys.indexOf("if (inField) return;"));
    expect(after).toContain('else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); $("pk-open").click(); }');
    expect(after).toContain('else if (e.key === "ArrowUp" && e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $("pk-up").click(); }');
    // Space stays the list's select key; IME composition never reaches here (the handler's first line)
    expect(after).toContain('else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) pickerTypeAhead(e);');
    expect(keys).toMatch(/^\$\("picker"\)\.addEventListener\("keydown", \(e\) => \{\n  if \(e\.isComposing \|\| e\.keyCode === 229\) return;/);
    // the list's own handler ignores modified keys, so Ctrl+Enter / Alt+Up bubble to the dialog's
    const list = app.slice(app.indexOf('$("pk-list").addEventListener("keydown"'));
    expect(list.slice(0, 200)).toContain("if (!b || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;");
  });
  test("pickerTypeAhead: typeAhead over the shown names, moves the focus (roving tabindex) without selecting", () => {
    const fn = fnBody(app, "pickerTypeAhead");
    expect(keys).toContain("function pickerTypeAhead(e) {");
    expect(fn).toContain('pkTyped = typeAhead(pkTyped, e.key, Date.now(), items.map((b) => b.querySelector(".pk-item-name").textContent));');
    expect(fn).toContain("for (const x of items) x.tabIndex = x === n ? 0 : -1; n.focus();");
    expect(fn).not.toContain("pickerSelect");
    expect(app).toMatch(/const \{[^}]*\btypeAhead\b[^}]*\} = window\.PiaynLib;/);
    // a new listing (pickerGo / Backspace / Enter into a folder) and closing the dialog start the typed text over
    const show = app.slice(app.indexOf("function showListing("), app.indexOf("function focusPickerList("));
    const close = app.slice(app.indexOf("function closePicker("), app.indexOf("function closePicker(") + 200);
    expect([show.includes("pkTyped = null;"), close.includes("pk = null;\n  pkTyped = null;")]).toEqual([true, true]);
    expect(app.indexOf("let pkTyped = null;")).toBeLessThan(app.indexOf("function closePicker("));
  });
  test("the list's hint names the keys in every locale", () => {
    const L = (globalThis as any).PiaynLocales;
    for (const loc of I18N_LOCALES) expect([loc, L[loc]["picker.hint"].includes("Ctrl+Enter"), L[loc]["picker.hint"].includes("Alt+↑")]).toEqual([loc, true, true]);
  });
});

describe("Stage 5.0b: a list the server stopped short keeps the older sessions' drafts", () => {
  test("pruneStaleDrafts prunes only when neither list says `more`, whatever their length", async () => {
    const app = appSource();
    const code = `${fnBody(app, "pruneStaleDrafts")}\n}\n`;
    const rows = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: String(from + i) }));
    const attempt = async (more: boolean, archived: { sessions: any[]; more?: boolean }) => {
      const pruned: string[][] = [];
      const env: Record<string, any> = {
        draftsPruned: false, seenPruned: true, sessionList: rows(166), sessionMore: more, archivedList: [], archivedMore: undefined, sideView: "recent",
        api: async () => archived, sessionListFull: UI.sessionListFull, store: () => null, current: null, shownFor: null, draftFor: undefined, texts: new Map(),
        pruneDrafts: (_s: any, keep: string[]) => { pruned.push(keep); }, pruneSeen: () => {},
      };
      await new Function("env", `with (env) { return (() => {\n${code}\nreturn pruneStaleDrafts;\n})(); }`)(env)();
      return pruned.length;
    };
    // 166 rows the server's scan cap stopped at (300 sessions with five subagents each): nothing pruned
    expect(await attempt(true, { sessions: [], more: false })).toBe(0);
    expect(await attempt(false, { sessions: rows(3, 500), more: true })).toBe(0);
    expect(await attempt(false, { sessions: rows(3, 500), more: false })).toBe(1);
  });

  test("rows out of view skip layout (measured: 200 rows 45 -> 7 ms, 1000 rows 357 -> 33 ms), the focus ring inside the row", () => {
    const css = cssSource();
    expect(css).toContain(".s-row{ content-visibility:auto; contain-intrinsic-size:auto 52px; }");
    expect(css).toContain(".s-row .session:focus-visible{ outline-offset:-2px; }");
  });
});

