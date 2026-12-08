// Projects (src/projects.ts): path normalization, no deny rules (any readable folder), the store (projects.json), resolveFor (the env
// factory's project choice), folder browse and mkdir. Host fs only (temp dirs), no project runner. Run:
//   bun test tests/projects.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { autoColor, browseDirs, displayPath, makeDir, MAX_PROJECTS, normalizeInputPath, piaynHomeOf, PROJECT_COLORS, PROJECT_ID, ProjectError, ProjectStore } from "../src/projects.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-proj-");

// A fake host: home h (with credential dirs), PIAYN_HOME ph (data, logs, workspace), and project folders under code/.
const h = join(tmp, "h");
const ph = join(tmp, "ph");
const data = join(ph, "data");
const ws = join(ph, "workspace");
for (const d of [join(h, ".ssh"), join(h, ".pi"), join(h, ".config", "gcloud"), join(h, "code", "app"), data, join(ph, "logs"), ws]) mkdirSync(d, { recursive: true });
const codeOf = (fn: () => unknown) => { try { fn(); return "ok"; } catch (e: any) { return e instanceof ProjectError ? `${e.status} ${e.code}` : `other: ${e?.message}`; } };

describe("normalizeInputPath", () => {
  test("~, relative, NUL / control characters, length, missing, file, loop, dangling symlink, read-only", () => {
    expect(normalizeInputPath("~")).toBe(realpathSync(homedir()));
    expect(codeOf(() => normalizeInputPath("code/app"))).toBe("400 path_not_absolute");
    expect(codeOf(() => normalizeInputPath(`${tmp}\0x`))).toBe("400 bad_path");
    expect(codeOf(() => normalizeInputPath(`${tmp}/\x01`))).toBe("400 bad_path");
    expect(codeOf(() => normalizeInputPath(`${tmp}/\x85`))).toBe("400 bad_path"); // C1
    expect(codeOf(() => normalizeInputPath(`/${"a".repeat(4096)}`))).toBe("400 bad_path"); // 4097 characters
    expect(codeOf(() => normalizeInputPath(42 as any))).toBe("400 bad_path");
    expect(codeOf(() => normalizeInputPath(join(tmp, "missing")))).toBe("404 path_missing");
    writeFileSync(join(tmp, "file.txt"), "x");
    expect(codeOf(() => normalizeInputPath(join(tmp, "file.txt")))).toBe("400 not_directory");
    expect(codeOf(() => normalizeInputPath(join(tmp, "file.txt", "sub")))).toBe("400 not_directory");
    symlinkSync(join(tmp, "loop-b"), join(tmp, "loop-a"));
    symlinkSync(join(tmp, "loop-a"), join(tmp, "loop-b"));
    expect(codeOf(() => normalizeInputPath(join(tmp, "loop-a")))).toBe("400 path_loop");
    symlinkSync(join(tmp, "nowhere"), join(tmp, "dangling"));
    expect(codeOf(() => normalizeInputPath(join(tmp, "dangling")))).toBe("404 path_missing");
    // a symlink is resolved: the realpath comes back, trailing slash and .. too
    symlinkSync(join(h, "code"), join(tmp, "codelink"));
    expect(normalizeInputPath(join(tmp, "codelink", "app") + "/")).toBe(join(h, "code", "app"));
    expect(normalizeInputPath(join(h, "code", "app", "..", "app"))).toBe(join(h, "code", "app"));
    if (process.getuid?.() !== 0) {
      const ro = join(tmp, "readonly");
      mkdirSync(ro);
      chmodSync(ro, 0o500);
      expect(normalizeInputPath(ro)).toBe(ro); // write access is not required
      const noread = join(tmp, "noread");
      mkdirSync(noread);
      chmodSync(noread, 0o300); // not listable: refused
      expect(codeOf(() => normalizeInputPath(noread))).toBe("403 path_no_access");
      chmodSync(noread, 0o700);
      chmodSync(ro, 0o700);
    }
  });
});

describe("helpers", () => {
  test("helpers: displayPath, autoColor, the id shape", () => {
    expect(displayPath(join(h, "code", "app"), h)).toBe("~/code/app");
    expect(displayPath(h, h)).toBe("~");
    expect(displayPath("/srv/x", h)).toBe("/srv/x");
    expect(PROJECT_COLORS).toContain(autoColor("/a/app"));
    expect(autoColor("/a/app")).toBe(autoColor("/b/app")); // the folder name only
    expect(!PROJECT_ID.test("default") && PROJECT_ID.test("p0123456789") && !PROJECT_ID.test("p012345678") && !PROJECT_ID.test("P0123456789")).toBe(true);
  });
});

describe("ProjectStore", () => {
  const mk = (file: string, logs: string[] = [], now?: () => number) => {
    const s = new ProjectStore({ file, log: (l) => logs.push(l), now });
    s.load();
    return s;
  };
  test("add / rename / recolor / remove; file 600, atomic (no temp file left); duplicates, bad input", async () => {
    const dir = join(tmp, "store1");
    mkdirSync(dir);
    const file = join(dir, "projects.json");
    const s = mk(file);
    expect(s.list()).toEqual([]); // no default project
    const a = await s.add({ path: join(h, "code", "app") });
    expect(a.id).toMatch(/^p[a-z0-9]{10}$/);
    expect(a.path).toBe(join(h, "code", "app"));
    expect((statSync(file).mode & 0o777).toString(8)).toBe("600");
    expect(readdirSync(dir)).toEqual(["projects.json"]);
    await expect(s.add({ path: join(h, "code", "app") })).rejects.toMatchObject({ status: 409, code: "project_exists", params: { id: a.id } });
    await expect(s.add({ path: join(tmp, "codelink", "app") })).rejects.toMatchObject({ code: "project_exists" }); // same realpath
    mkdirSync(join(h, "code", "b"), { recursive: true });
    await expect(s.add({ path: join(h, "code", "b"), color: "pink" })).rejects.toMatchObject({ status: 400, code: "bad_color" });
    await expect(s.add({ path: join(h, "code", "b"), name: "x".repeat(81) })).rejects.toMatchObject({ status: 400, code: "bad_name" });
    const b = await s.add({ path: join(h, "code", "b"), name: "  My   app  ", color: "green" });
    expect([b.name, b.color]).toEqual(["My app", "green"]);
    expect(s.rename(b.id, "").name).toBe("");
    expect(s.recolor(b.id, null).color).toBeNull();
    expect(codeOf(() => s.recolor(b.id, "#ff0000"))).toBe("400 bad_color");
    expect(codeOf(() => s.rename("pzzzzzzzzzz", "x"))).toBe("404 no_such_project");
    // there is no "default" project to rename / remove
    expect(codeOf(() => s.rename("default", "Scratch"))).toBe("404 no_such_project");
    await expect(s.remove("default", async () => ({ active: 0, archived: 0 }))).rejects.toMatchObject({ status: 404, code: "no_such_project" });
    const disk = JSON.parse(readFileSync(file, "utf8"));
    expect(disk.projects.map((p: any) => p.id)).toEqual([a.id, b.id]);
    // reload keeps everything
    const s2 = mk(file);
    expect(s2.list().map((p) => [p.id, p.name])).toEqual([[a.id, ""], [b.id, ""]]);
    expect(s2.list().map((p) => p.path)).toEqual([a.path, b.path]);
    // remove: in use refused, unknown count refused, then removed (folder kept)
    await expect(s.remove(a.id, async () => ({ active: 1, archived: 2 }))).rejects.toMatchObject({ status: 409, code: "project_in_use", params: { active: 1, archived: 2 } });
    await expect(s.remove(a.id, async () => undefined)).rejects.toMatchObject({ status: 409, code: "project_in_use_unknown" });
    await s.remove(a.id, async () => ({ active: 0, archived: 0 }));
    expect(s.get(a.id)).toBeUndefined();
    expect(existsSync(join(h, "code", "app"))).toBe(true);
    await expect(s.remove(a.id, async () => ({ active: 0, archived: 0 }))).rejects.toMatchObject({ status: 404 });
  });
  test("a store given no $PIAYN_HOME: no path rules (/, home, $PIAYN_HOME and data/, credential folders, system and runtime folders, nested / containing projects)", async () => {
    const dir = join(tmp, "store-any");
    mkdirSync(dir);
    const s = mk(join(dir, "projects.json"));
    mkdirSync(join(h, "code", "nest", "inner"), { recursive: true });
    const added: string[] = [];
    // (every folder below was refused by the old deny list: root, home, piayn_home, piayn_data, piayn_state,
    // credential_dir, runtime, system, nested, contains_project)
    for (const p of ["/", h, ph, data, join(ph, "logs"), join(h, ".ssh"), join(h, ".pi"), join(h, ".config", "gcloud"), "/dev", "/usr", tmp,
      join(h, "code", "nest"), join(h, "code", "nest", "inner"), join(h, "code"), join(ws, "..", "workspace", ".")]) {
      const r = await s.add({ path: p });
      added.push(r.path);
      expect(s.check(r)).toEqual({ available: true });
    }
    expect(added).toContain(join(h, ".ssh"));
    expect(added).toContain(data);
    expect(added).toContain(ws); // the old default project's folder is just a folder
    expect(s.row(s.list().find((p) => p.path === "/")!)).toMatchObject({ available: true, defaultName: "/", display: "/" });
    expect(s.row(s.list().find((p) => p.path === h)!)).toMatchObject({ available: true, display: "~".replace("~", displayPath(h)), defaultName: "h" });
  });
  test("with $PIAYN_HOME (Stage 6.5i, D354): it and piayn's own folders there (and inside them) refused, its other folders not; one that holds them only with holdsHome; links followed both ways", async () => {
    const dir = join(tmp, "store-home");
    mkdirSync(join(dir, "ph", "data", "run"), { recursive: true });
    mkdirSync(join(dir, "ph", "workspace", "app"), { recursive: true });
    for (const d of ["logs", "homes", "mcp", "skills", "mine"]) mkdirSync(join(dir, "ph", d), { recursive: true });
    mkdirSync(join(dir, "other"), { recursive: true });
    const home = join(dir, "ph");
    symlinkSync(home, join(dir, "ph-link"));
    symlinkSync(join(home, "data"), join(dir, "data-link"));
    // a second home whose data/ is a link to another disk: that disk's folder counts as data/
    mkdirSync(join(dir, "disk", "pdata", "run"), { recursive: true });
    mkdirSync(join(dir, "ph2"), { recursive: true });
    symlinkSync(join(dir, "disk", "pdata"), join(dir, "ph2", "data"));
    // where a folder lies: inside / holds / neither, $PIAYN_HOME as written or through a link
    for (const [p, hm, want] of [[home, home, "inside"], [join(home, "data", "run"), home, "inside"], [join(home, "logs"), home, "inside"], [join(home, "homes"), home, "inside"], [join(home, "mcp"), home, "inside"],
      [join(home, "workspace"), home, undefined], [join(home, "workspace", "app"), home, undefined], [join(home, "skills"), home, undefined], [join(home, "mine"), home, undefined], [join(home, "datax"), home, undefined],
      [dir, home, "holds"], ["/", home, "holds"], [join(dir, "other"), home, undefined], [`${home}x`, home, undefined], [join(home, "data"), join(dir, "ph-link"), "inside"], [dir, join(dir, "ph-link"), "holds"],
      [join(dir, "disk", "pdata", "run"), join(dir, "ph2"), "inside"], [join(dir, "disk"), join(dir, "ph2"), "holds"]] as const) {
      expect([p, hm, piaynHomeOf(p, hm)]).toEqual([p, hm, want]);
    }
    for (const hm of [home, join(dir, "ph-link")]) {
      const s = new ProjectStore({ file: join(dir, `projects-${hm === home ? "a" : "b"}.json`), home: hm });
      s.load();
      for (const p of [home, join(dir, "ph-link"), join(home, "data"), join(dir, "data-link"), join(home, "data", "run"), join(home, "logs")]) {
        await expect(s.add({ path: p })).rejects.toMatchObject({ status: 400, code: "project_in_piayn_home" });
        await expect(s.add({ path: p, holdsHome: true })).rejects.toMatchObject({ status: 400, code: "project_in_piayn_home" });
      }
      for (const p of [dir, "/"]) await expect(s.add({ path: p })).rejects.toMatchObject({ status: 409, code: "project_holds_piayn_home" });
      expect(s.list()).toEqual([]); // nothing was added
      const added: string[] = [];
      for (const p of [join(home, "workspace"), join(home, "workspace", "app"), join(home, "skills"), join(dir, "other")]) added.push((await s.add({ path: p })).path);
      added.push((await s.add({ path: dir, holdsHome: true })).path);
      expect(added).toEqual([join(home, "workspace"), join(home, "workspace", "app"), join(home, "skills"), join(dir, "other"), dir]);
      expect([s.nearHome(dir), s.nearHome(join(home, "data")), s.nearHome(join(dir, "other"))]).toEqual(["holds", "inside", undefined]);
    }
  });
  test("a corrupt file is never overwritten; mutations answer 503 projects_unreadable; no project is listed", async () => {
    const file = join(tmp, "corrupt.json");
    writeFileSync(file, "{not json");
    const logs: string[] = [];
    const s = mk(file, logs);
    expect(s.unreadable).toBe(true);
    expect(logs.join("\n")).toContain("cannot be read");
    expect(s.list()).toEqual([]);
    await expect(s.add({ path: join(h, "code", "app") })).rejects.toMatchObject({ status: 503, code: "projects_unreadable" });
    await expect(s.adoptLegacy(ws)).rejects.toMatchObject({ status: 503, code: "projects_unreadable" });
    expect(codeOf(() => s.rename("pabcdefghij", "x"))).toBe("503 projects_unreadable");
    s.touch("pabcdefghij");
    expect(readFileSync(file, "utf8")).toBe("{not json");
    expect(codeOf(() => s.resolveFor({ conversationId: 1 }))).toBe("409 project_unavailable");
  });
  test("defaultModel (Stage 2.4d): set / clear, stored and reloaded, a malformed one dropped, bad shapes refused, rolled back on a failed write", async () => {
    const dir = join(tmp, "store-model");
    mkdirSync(dir);
    const file = join(dir, "projects.json");
    const s = mk(file);
    mkdirSync(join(h, "code", "m1"), { recursive: true });
    const a = await s.add({ path: join(h, "code", "m1") });
    expect([a.defaultModel, s.row(a).defaultModel]).toEqual([null, null]);
    expect(JSON.parse(readFileSync(file, "utf8")).projects[0].defaultModel).toBeUndefined(); // none: not written
    const set = s.setDefaultModel(a.id, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
    expect(set.defaultModel).toEqual({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
    expect(s.row(set).defaultModel).toEqual({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
    expect(JSON.parse(readFileSync(file, "utf8")).projects[0].defaultModel).toEqual({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
    expect(mk(file).get(a.id)!.defaultModel).toEqual({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
    // a copy: changing what get() returned does not change the store
    s.get(a.id)!.defaultModel!.modelId = "changed";
    expect(s.get(a.id)!.defaultModel!.modelId).toBe("stub-key-model");
    // without a level: none stored
    expect(s.setDefaultModel(a.id, { provider: "cliproxyapi", modelId: "vendor/model:free" }).defaultModel).toEqual({ provider: "cliproxyapi", modelId: "vendor/model:free" });
    for (const bad of [{ provider: "Bad Provider", modelId: "x" }, { provider: "p", modelId: "has space" }, { provider: "p", modelId: "" }, { provider: "p", modelId: "x", thinkingLevel: "huge" }, { provider: 1, modelId: "x" }] as any[]) {
      expect(codeOf(() => s.setDefaultModel(a.id, bad))).toBe("400 bad_model");
    }
    expect(codeOf(() => s.setDefaultModel("pzzzzzzzzzz", null))).toBe("404 no_such_project");
    expect(s.get(a.id)!.defaultModel).toEqual({ provider: "cliproxyapi", modelId: "vendor/model:free" });
    // a failed write keeps the old value
    chmodSync(dir, 0o500);
    try { expect(() => s.setDefaultModel(a.id, null)).toThrow(); } finally { chmodSync(dir, 0o700); }
    expect(s.get(a.id)!.defaultModel).toEqual({ provider: "cliproxyapi", modelId: "vendor/model:free" });
    expect(s.setDefaultModel(a.id, null).defaultModel).toBeNull();
    expect(JSON.parse(readFileSync(file, "utf8")).projects[0].defaultModel).toBeUndefined();
    // stored by hand: a malformed record (or an unknown level) is dropped on load, the project kept
    const f2 = join(dir, "hand.json");
    const P = (id: string, defaultModel: unknown) => ({ id, path: join(h, "code", "m1"), name: "", color: null, createdAt: 1, lastUsed: 1, defaultModel });
    writeFileSync(f2, JSON.stringify({ v: 1, projects: [P("pmodel00001", { provider: "x", modelId: "y z" }), P("pmodel00002", "stub/x"), P("pmodel00003", { provider: "x", modelId: "y", thinkingLevel: "huge" })] }));
    expect(mk(f2).list().map((p) => [p.id, p.defaultModel])).toEqual([["pmodel00001", null], ["pmodel00002", null], ["pmodel00003", { provider: "x", modelId: "y" }]]);
  });
  test("at most 200 projects; lastUsed is touched", async () => {
    const file = join(tmp, "many.json");
    const root = join(h, "many");
    const projects = [];
    for (let i = 0; i < MAX_PROJECTS; i++) {
      mkdirSync(join(root, `d${i}`), { recursive: true });
      projects.push({ id: `p${String(i).padStart(10, "0")}`, path: join(root, `d${i}`), name: "", color: null, createdAt: 1, lastUsed: 1 });
    }
    writeFileSync(file, JSON.stringify({ v: 1, projects }));
    let t = 1000;
    const s = mk(file, [], () => t);
    mkdirSync(join(h, "one-more"), { recursive: true });
    await expect(s.add({ path: join(h, "one-more") })).rejects.toMatchObject({ status: 409, code: "too_many_projects" });
    t = 5000;
    s.touch("p0000000007");
    expect(s.get("p0000000007")!.lastUsed).toBe(5000);
    expect(JSON.parse(readFileSync(file, "utf8")).projects.find((p: any) => p.id === "p0000000007").lastUsed).toBe(5000);
  });
  test("resolveFor: by projectId, by cwd (subagents; a session worktree inside a project), no project (refused, logged once), removed, missing, replaced", async () => {
    const dir = join(tmp, "store2");
    mkdirSync(dir);
    const logs: string[] = [];
    const file = join(dir, "projects.json");
    const s = mk(file, logs);
    const pa = join(h, "code", "ra");
    mkdirSync(pa, { recursive: true });
    const a = await s.add({ path: pa });
    expect(s.resolveFor({ conversationId: 1, projectId: a.id }).path).toBe(pa);
    expect(s.resolveFor({ conversationId: 2, cwd: pa }).id).toBe(a.id); // a subagent: no meta, the parent's cwd
    // a subagent of a session in its worktree (<root>/.piayn/worktrees/<id>): that project; any other folder inside a
    // project is refused (a subagent of a removed project must not fall into an enclosing one)
    expect(s.resolveFor({ conversationId: 2, cwd: join(pa, ".piayn", "worktrees", "12") }).id).toBe(a.id);
    expect(s.resolveFor({ conversationId: 2, cwd: join(pa, ".piayn", "worktrees", "12", "src") }).id).toBe(a.id);
    expect(codeOf(() => s.resolveFor({ conversationId: 10, cwd: join(pa, "inner") }))).toBe("409 project_unavailable");
    expect(codeOf(() => s.resolveFor({ conversationId: 11, cwd: join(pa, ".piayn", "worktrees") }))).toBe("409 project_unavailable");
    expect(codeOf(() => s.resolveFor({ conversationId: 12, cwd: join(pa, ".piayn", "uploads", "1") }))).toBe("409 project_unavailable");
    // no default to fall back to: a cwd matching no project, a piayn session without a project (null), nothing at all
    expect(codeOf(() => s.resolveFor({ conversationId: 3, cwd: ws }))).toBe("409 project_unavailable");
    expect(codeOf(() => s.resolveFor({ conversationId: 4, cwd: "/somewhere/else" }))).toBe("409 project_unavailable");
    expect(codeOf(() => s.resolveFor({ conversationId: 4, cwd: "/somewhere/else" }))).toBe("409 project_unavailable");
    expect(logs.filter((l) => l.includes("conversation 4") || l.includes("session 4:")).length).toBe(1);
    expect(codeOf(() => s.resolveFor({ conversationId: 8, projectId: null }))).toBe("409 project_unavailable");
    expect(codeOf(() => s.resolveFor({ conversationId: 9 }))).toBe("409 project_unavailable");
    expect(codeOf(() => s.resolveFor({ conversationId: 5, projectId: "pnotthere00" }))).toBe("409 project_unavailable");
    try { s.resolveFor({ conversationId: 5, projectId: "pnotthere00" }); } catch (e: any) { expect(e.params).toEqual({ reason: "project_removed" }); }
    const reason = (t: any) => { try { s.resolveFor(t); return "ok"; } catch (e: any) { return e.params?.reason; } };
    // the folder moved away: missing; a symlink put in its place: replaced
    renameSync(pa, `${pa}-moved`);
    expect(reason({ conversationId: 6, projectId: a.id })).toBe("project_missing");
    symlinkSync(`${pa}-moved`, pa);
    expect(reason({ conversationId: 6, projectId: a.id })).toBe("project_replaced");
    rmSync(pa);
    renameSync(`${pa}-moved`, pa);
    expect(reason({ conversationId: 6, projectId: a.id })).toBe("ok");
    expect(s.row(s.get(a.id)!)).toMatchObject({ available: true, display: "~/code/ra".replace("~", displayPath(h)), colorAuto: true, defaultName: "ra" });
    // a stored path edited by hand to $HOME: usable (no path rules); the project inside it stays usable too
    const raw = JSON.parse(readFileSync(file, "utf8"));
    raw.projects.push({ id: "phomehomeho", path: h, name: "", color: null, createdAt: 1, lastUsed: 1 });
    writeFileSync(file, JSON.stringify(raw));
    s.load();
    expect(reason({ conversationId: 7, projectId: "phomehomeho" })).toBe("ok");
    expect(s.row(s.get(a.id)!)).toMatchObject({ available: true });
    // resolveChecked (session create): 404 / 409 with the reason
    expect(codeOf(() => s.resolveChecked("nope"))).toBe("404 no_such_project");
    renameSync(pa, `${pa}-moved`);
    expect(codeOf(() => s.resolveChecked(a.id))).toBe("409 project_unavailable");
    renameSync(`${pa}-moved`, pa);
    expect(codeOf(() => s.resolveChecked("default"))).toBe("404 no_such_project");
  });
  test("adoptLegacy: the old default folder becomes a normal project (once); an existing project with that path is marked; a missing folder still gets an entry", async () => {
    const dir = join(tmp, "store-legacy");
    mkdirSync(dir);
    const file = join(dir, "projects.json");
    // the old default project had a name and a color: carried over, the {id:"default"} entry is dropped
    writeFileSync(file, JSON.stringify({ v: 1, projects: [{ id: "default", name: "Scratch", color: "green" }] }));
    let s = mk(file);
    expect(s.list()).toEqual([]);
    expect(s.legacyId).toBeUndefined();
    const r = await s.adoptLegacy(ws);
    expect(r.created).toBe(true);
    expect(r.id).toMatch(PROJECT_ID);
    expect(s.legacyId).toBe(r.id);
    expect(s.get(r.id)).toMatchObject({ path: ws, name: "Scratch", color: "green", legacy: true });
    let disk = JSON.parse(readFileSync(file, "utf8"));
    expect(disk.projects).toEqual([{ id: r.id, path: ws, name: "Scratch", color: "green", createdAt: expect.any(Number), lastUsed: expect.any(Number), legacy: "default" }]);
    expect((statSync(file).mode & 0o777).toString(8)).toBe("600");
    expect(readdirSync(dir)).toEqual(["projects.json"]);
    // idempotent: a second call (and a reload) keeps the one project
    expect(await s.adoptLegacy(join(h, "code", "app"))).toEqual({ id: r.id, created: false });
    s = mk(file);
    expect(s.legacyId).toBe(r.id);
    expect(s.list().length).toBe(1);
    expect(s.row(s.get(r.id)!)).toMatchObject({ defaultName: "workspace", available: true });
    // an ordinary project: rename, recolor, remove (the mark goes with it)
    expect(s.rename(r.id, "").name).toBe("");
    expect(s.recolor(r.id, null).color).toBeNull();
    await s.remove(r.id, async () => ({ active: 0, archived: 0 }));
    expect(s.legacyId).toBeUndefined();
    expect(JSON.parse(readFileSync(file, "utf8")).projects).toEqual([]);
    // a folder that already is a project: marked, not duplicated (one project per realpath)
    const a = await s.add({ path: ws });
    expect(await s.adoptLegacy(ws)).toEqual({ id: a.id, created: false });
    expect(s.list().map((p) => [p.id, p.legacy])).toEqual([[a.id, true]]);
    await s.remove(a.id, async () => ({ active: 0, archived: 0 }));
    // a missing folder: the entry is still added, listed unavailable
    const gone = join(tmp, "gone-workspace");
    const m = await s.adoptLegacy(gone);
    expect(m.created).toBe(true);
    expect(s.row(s.get(m.id)!)).toMatchObject({ path: gone, available: false, reason: "project_missing", defaultName: "gone-workspace" });
    disk = JSON.parse(readFileSync(file, "utf8"));
    expect(disk.projects.map((p: any) => [p.path, p.legacy])).toEqual([[gone, "default"]]);
    // a hand-edited file with two marked projects: only the first counts
    disk.projects.push({ id: "pzzzzzzzzz1", path: h, name: "", color: null, createdAt: 1, lastUsed: 1, legacy: "default" });
    writeFileSync(file, JSON.stringify(disk));
    s = mk(file);
    expect(s.legacyId).toBe(m.id);
    expect(s.get("pzzzzzzzzz1")!.legacy).toBeUndefined();
  });
});

describe("browseDirs / makeDir", () => {
  const root = join(h, "browse");
  mkdirSync(join(root, "b10"), { recursive: true });
  mkdirSync(join(root, "b9"));
  mkdirSync(join(root, ".hidden"));
  writeFileSync(join(root, "file.txt"), "x");
  symlinkSync(join(h, "code"), join(root, "link-to-code"));
  symlinkSync(join(root, "file.txt"), join(root, "link-to-file"));
  symlinkSync(h, join(root, "link-to-home"));
  test("directories only (and links to directories), hidden flag, natural order, writable flags, project ids", () => {
    const c = new Map([[ws, "pworkspace0"], [join(h, "code"), "pabcdefghij"]]);
    const r = browseDirs(root, false, c);
    expect(r.path).toBe(root);
    expect(r.parent).toBe(h);
    expect(r.dirs.map((d) => d.name)).toEqual(["b9", "b10", "link-to-code", "link-to-home"]);
    expect(r.dirs.find((d) => d.name === "link-to-code")).toMatchObject({ link: true, writable: true, projectId: "pabcdefghij" });
    expect(r.dirs.find((d) => d.name === "link-to-home")).toMatchObject({ link: true, writable: true });
    expect(r.dirs.every((d) => !("allowed" in d) && !("reason" in d))).toBe(true);
    expect(r.writable).toBe(true);
    expect(browseDirs(root, true, c).dirs.map((d) => d.name)).toContain(".hidden");
    expect(browseDirs(h, true, c).dirs.find((d) => d.name === ".ssh")).toMatchObject({ name: ".ssh", writable: true });
    expect(browseDirs("/", false, c).parent).toBeNull();
    expect(browseDirs("/", false, c).dirs.map((d) => d.name)).toContain("usr");
    if (process.getuid?.() !== 0) expect(browseDirs("/usr", false, c).writable).toBe(false); // a hint only
  });
  // (Stage 10.6g: /dev, a system folder on Linux and macOS alike; /proc was Linux's only)
  test("any readable folder can be listed: piayn's data / state, credential folders, /dev", () => {
    expect(browseDirs(data, false).path).toBe(data);
    expect(browseDirs(join(ph, "logs"), false).path).toBe(join(ph, "logs"));
    expect(browseDirs(join(h, ".ssh"), false).path).toBe(join(h, ".ssh"));
    expect(browseDirs(ph, false).dirs.map((d) => d.name)).toEqual(["data", "logs", "workspace"]);
    expect(browseDirs("/dev", false).path).toBe("/dev");
    expect(codeOf(() => browseDirs(join(root, "nope"), false))).toBe("404 path_missing");
  });
  test("at most 1000 entries (truncated)", () => {
    const big = join(h, "big");
    for (let i = 0; i < 1005; i++) mkdirSync(join(big, `d${i}`), { recursive: true });
    const r = browseDirs(big, false);
    expect(r.dirs.length).toBe(1000);
    expect(r.truncated).toBe(true);
    expect(r.dirs[0]!.name).toBe("d0");
    expect(r.dirs[2]!.name).toBe("d2"); // numeric order
  });
  test("makeDir: creates one folder (anywhere writable); exists, bad names, missing parent", () => {
    const c = new Map([[ws, "pworkspace0"]]);
    const r = makeDir(join(root, "new-one"), c);
    expect(r.path).toBe(join(root, "new-one"));
    expect(statSync(join(root, "new-one")).isDirectory()).toBe(true);
    expect(codeOf(() => makeDir(join(root, "new-one"), c))).toBe("409 path_exists");
    expect(codeOf(() => makeDir(`${root}/..`, c))).toBe("400 bad_path");
    expect(codeOf(() => makeDir(join(root, "a\nb"), c))).toBe("400 bad_path");
    expect(codeOf(() => makeDir("rel/x", c))).toBe("400 path_not_absolute");
    // (refused by the old deny list: piayn_state, nested in the old default project folder, inside data/)
    expect(makeDir(join(ph, "newstate"), c).path).toBe(join(ph, "newstate"));
    expect(makeDir(join(ws, "inner"), c).path).toBe(join(ws, "inner"));
    expect(makeDir(join(data, "x"), c).path).toBe(join(data, "x"));
  });
  test("makeDir: creates missing parents too (mkdir -p); the existing part normalised, new names checked", () => {
    const deep = makeDir(join(root, "no", "such", "deep"));
    expect(deep.path).toBe(join(root, "no", "such", "deep"));
    expect(statSync(join(root, "no", "such", "deep")).isDirectory()).toBe(true);
    expect(codeOf(() => makeDir(join(root, "no", "such")))).toBe("409 path_exists");
    expect(codeOf(() => makeDir(`${join(root, "no")}/`))).toBe("409 path_exists");
    // the existing ancestor may go through ".." and symlinks (realpath'd)
    expect(makeDir(`${root}/b9/../link-to-code/p1/p2`).path).toBe(join(h, "code", "p1", "p2"));
    // new names: no "." / "..", <= 255 characters; nothing is created on refusal
    expect(codeOf(() => makeDir(join(root, "m1") + "/../m2"))).toBe("400 bad_path");
    expect(codeOf(() => makeDir(`${root}/m3/./m4`))).toBe("400 bad_path");
    expect(codeOf(() => makeDir(join(root, "m5", "x".repeat(256))))).toBe("400 bad_path");
    expect(codeOf(() => makeDir(`${root}/m6/.`))).toBe("400 bad_path");
    // NAME_MAX is 255 bytes, not characters: 100 Hangul characters (300 bytes) deeper down are refused up front
    expect(codeOf(() => makeDir(join(root, "m7", "가".repeat(100))))).toBe("400 bad_path");
    expect(makeDir(join(root, "m8", "가".repeat(85))).path).toBe(join(root, "m8", "가".repeat(85))); // 255 bytes: fine
    for (const n of ["m1", "m2", "m3", "m5", "m6", "m7"]) expect(existsSync(join(root, n))).toBe(false);
    // the deepest existing part must be a folder; a dangling symlink in the way is "exists"
    expect(codeOf(() => makeDir(join(root, "file.txt", "x", "y")))).toBe("400 not_directory");
    symlinkSync(join(root, "gone"), join(root, "dangling"));
    expect(codeOf(() => makeDir(join(root, "dangling", "x")))).toBe("409 path_exists");
    if (process.getuid?.() !== 0) { // a read-only parent: 403, nothing made
      const ro = join(root, "ro");
      mkdirSync(ro);
      chmodSync(ro, 0o555);
      try { expect(codeOf(() => makeDir(join(ro, "a", "b")))).toBe("403 path_no_access"); } finally { chmodSync(ro, 0o755); }
      expect(existsSync(join(ro, "a"))).toBe(false);
    }
  });
});
