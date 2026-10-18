// Projects (src/projects.ts): path normalization, no deny rules (any readable folder), the store (projects.json), resolveFor (the env
// factory's project choice), folder browse and mkdir. Host fs only (temp dirs), no sandbox. Run:
//   bun test tests/projects.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { autoColor, browseDirs, displayPath, makeDir, MAX_PROJECTS, normalizeInputPath, PROJECT_COLORS, PROJECT_ID, ProjectError, ProjectStore } from "../src/projects.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-proj-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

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
    expect(PROJECT_ID.test("default") && PROJECT_ID.test("p0123456789") && !PROJECT_ID.test("p012345678") && !PROJECT_ID.test("P0123456789")).toBe(true);
  });
});

describe("ProjectStore", () => {
  const mk = (file: string, logs: string[] = [], now?: () => number) => {
    const s = new ProjectStore({ file, defaultPath: ws, log: (l) => logs.push(l), now });
    s.load();
    return s;
  };
  test("add / rename / recolor / remove; file 600, atomic (no temp file left); duplicates, bad input", async () => {
    const dir = join(tmp, "store1");
    mkdirSync(dir);
    const file = join(dir, "projects.json");
    const s = mk(file);
    expect(s.list().map((p) => p.id)).toEqual(["default"]);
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
    // the default: name and color only (never a path in the file)
    expect(s.rename("default", "Scratch").name).toBe("Scratch");
    const disk = JSON.parse(readFileSync(file, "utf8"));
    expect(disk.projects[0]).toEqual({ id: "default", name: "Scratch", color: null });
    // reload keeps everything
    const s2 = mk(file);
    expect(s2.list().map((p) => [p.id, p.name])).toEqual([["default", "Scratch"], [a.id, ""], [b.id, ""]]);
    expect(s2.list().map((p) => p.path)).toEqual([ws, a.path, b.path]);
    // remove: default never, in use refused, unknown count refused, then removed (folder kept)
    await expect(s.remove("default", async () => ({ active: 0, archived: 0 }))).rejects.toMatchObject({ status: 400, code: "project_default" });
    await expect(s.remove(a.id, async () => ({ active: 1, archived: 2 }))).rejects.toMatchObject({ status: 409, code: "project_in_use", params: { active: 1, archived: 2 } });
    await expect(s.remove(a.id, async () => undefined)).rejects.toMatchObject({ status: 409, code: "project_in_use_unknown" });
    await s.remove(a.id, async () => ({ active: 0, archived: 0 }));
    expect(s.get(a.id)).toBeUndefined();
    expect(existsSync(join(h, "code", "app"))).toBe(true);
    await expect(s.remove(a.id, async () => ({ active: 0, archived: 0 }))).rejects.toMatchObject({ status: 404 });
  });
  test("no path rules: /, home, $PIAYN_HOME and data/, credential folders, system and runtime folders, nested / containing projects", async () => {
    const dir = join(tmp, "store-any");
    mkdirSync(dir);
    const s = mk(join(dir, "projects.json"));
    mkdirSync(join(h, "code", "nest", "inner"), { recursive: true });
    const added: string[] = [];
    // (every folder below was refused by the old deny list: root, home, piayn_home, piayn_data, piayn_state,
    // credential_dir, runtime, system, nested, contains_project)
    for (const p of ["/", h, ph, data, join(ph, "logs"), join(h, ".ssh"), join(h, ".pi"), join(h, ".config", "gcloud"), "/proc", "/usr", tmp,
      join(h, "code", "nest"), join(h, "code", "nest", "inner"), join(h, "code"), join(ws, "..", "workspace", ".")]) {
      if (realpathSync(p) === ws) { await expect(s.add({ path: p })).rejects.toMatchObject({ code: "project_exists", params: { id: "default" } }); continue; }
      const r = await s.add({ path: p });
      added.push(r.path);
      expect(s.check(r)).toEqual({ available: true });
    }
    expect(added).toContain(join(h, ".ssh"));
    expect(added).toContain(data);
    expect(s.row(s.list().find((p) => p.path === "/")!)).toMatchObject({ available: true, defaultName: "/", display: "/" });
    expect(s.row(s.list().find((p) => p.path === h)!)).toMatchObject({ available: true, display: "~".replace("~", displayPath(h)), defaultName: "h" });
  });
  test("a corrupt file is never overwritten; mutations answer 503 projects_unreadable; the default still works", async () => {
    const file = join(tmp, "corrupt.json");
    writeFileSync(file, "{not json");
    const logs: string[] = [];
    const s = mk(file, logs);
    expect(s.unreadable).toBe(true);
    expect(logs.join("\n")).toContain("cannot be read");
    expect(s.list().map((p) => p.id)).toEqual(["default"]);
    await expect(s.add({ path: join(h, "code", "app") })).rejects.toMatchObject({ status: 503, code: "projects_unreadable" });
    expect(codeOf(() => s.rename("default", "x"))).toBe("503 projects_unreadable");
    s.touch("default");
    expect(readFileSync(file, "utf8")).toBe("{not json");
    expect(s.resolveFor({ conversationId: 1 }).id).toBe("default");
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
  test("resolveFor: by projectId, by cwd (subagents), default (logged once), removed, missing, replaced", async () => {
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
    expect(s.resolveFor({ conversationId: 3, cwd: ws }).id).toBe("default");
    expect(s.resolveFor({ conversationId: 4, cwd: "/somewhere/else" }).id).toBe("default");
    s.resolveFor({ conversationId: 4, cwd: "/somewhere/else" });
    expect(logs.filter((l) => l.includes("matches no project")).length).toBe(1);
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
    expect(s.resolveChecked("default").path).toBe(ws);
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
    const c = new Map([[ws, "default"], [join(h, "code"), "pabcdefghij"]]);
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
  test("any readable folder can be listed: piayn's data / state, credential folders, /proc", () => {
    expect(browseDirs(data, false).path).toBe(data);
    expect(browseDirs(join(ph, "logs"), false).path).toBe(join(ph, "logs"));
    expect(browseDirs(join(h, ".ssh"), false).path).toBe(join(h, ".ssh"));
    expect(browseDirs(ph, false).dirs.map((d) => d.name)).toEqual(["data", "logs", "workspace"]);
    expect(browseDirs("/proc", false).path).toBe("/proc");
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
    const c = new Map([[ws, "default"]]);
    const r = makeDir(join(root, "new-one"), c);
    expect(r.path).toBe(join(root, "new-one"));
    expect(statSync(join(root, "new-one")).isDirectory()).toBe(true);
    expect(codeOf(() => makeDir(join(root, "new-one"), c))).toBe("409 path_exists");
    expect(codeOf(() => makeDir(`${root}/..`, c))).toBe("400 bad_path");
    expect(codeOf(() => makeDir(join(root, "a\nb"), c))).toBe("400 bad_path");
    expect(codeOf(() => makeDir("rel/x", c))).toBe("400 path_not_absolute");
    // (refused by the old deny list: piayn_state, nested in the default project, inside data/)
    expect(makeDir(join(ph, "newstate"), c).path).toBe(join(ph, "newstate"));
    expect(makeDir(join(ws, "inner"), c).path).toBe(join(ws, "inner"));
    expect(makeDir(join(data, "x"), c).path).toBe(join(data, "x"));
    expect(codeOf(() => makeDir(join(root, "no", "such"), c))).toBe("404 path_missing");
  });
});
