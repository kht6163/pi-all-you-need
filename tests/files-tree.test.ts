// The Files tile's folder listing (Stage 3.1d, src/tree.ts, src/features/files-tree.ts): GET /api/sessions/:id/tree.
// Confinement (relative paths only, no "..", no link out of the session's folder, a worktree session kept in its
// worktree), hiding (outside git: dot entries and dependency folders; in git: what git ignores, and .git; .piayn at the
// top), all=1, the entry cap, masked names. One stub server (PIAYN_STUB=1, random port, temp PIAYN_HOME and HOME) for
// the file. Run:
//   bun test tests/files-tree.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TREE_ENTRIES, TreeError, treePath } from "../src/tree.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();

const tmp = tmpHome("piayn-tree-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "tree-http-stub-secret-0123456789abcdef";
const hasGit = !!Bun.which("git");
const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};

describe("treePath (unit)", () => {
  test("relative paths made plain; absolute, ~ (not ~name) and NUL refused (400), a .. part refused (403)", () => {
    expect([treePath(""), treePath(undefined), treePath("."), treePath("./src//deep/"), treePath("a/./b")]).toEqual(["", "", "", "src/deep", "a/b"]);
    const code = (p: unknown) => { try { treePath(p); return "ok"; } catch (e) { return e instanceof TreeError ? `${e.status} ${e.code}` : String(e); } };
    expect(["/etc", "~", "~/x", "a\0b", 7, "x".repeat(4097)].map(code)).toEqual(Array(6).fill("400 bad_path"));
    expect(["..", "../x", "src/../..", "a/.."].map(code)).toEqual(Array(4).fill("403 outside_project"));
    // only a real tilde is refused: "~notes" (and "a/~b") are ordinary names
    expect([treePath("~notes"), treePath("~$tmp/x"), treePath("a/~b")]).toEqual(["~notes", "~$tmp/x", "a/~b"]);
  });
});

describe("GET /tree", () => {
  let s: Srv;
  beforeAll(async () => { s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome, PIAYN_STUB_SECRET: SECRET } }); }, 40000);
  afterAll(async () => { await s?.stop(); });
  const J = () => ({ "content-type": "application/json", origin: s.base });
  const get = async (sid: string, q: string) => { const r = await fetch(`${s.base}/api/sessions/${sid}/tree${q}`); return { status: r.status, j: await r.json() as any }; };
  const names = (j: any) => j.entries.map((e: any) => `${e.name}${e.dir ? "/" : ""}${e.link ? "@" : ""}${e.ignored ? " (ignored)" : ""}${e.masked ? " (masked)" : ""}`);
  const pids = new Map<string, string>();
  const session = async (path: string, worktree = false) => {
    if (!pids.has(path)) { const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J(), body: JSON.stringify({ path }) })).json() as any; pids.set(path, p.project?.id ?? p.id); }
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J(), body: JSON.stringify({ projectId: pids.get(path), ...(worktree ? { worktree: true } : {}) }) })).json() as any;
    expect(String(r.id)).toMatch(/^\d+$/);
    return String(r.id);
  };

  test("outside git: hidden and dependency entries hidden (all=1 marks them), folders first, lazy per folder, links listed not followed, secret names masked", async () => {
    const P = join(tmp, "plain"), OUT = join(tmp, "outside");
    for (const d of ["src/deep", "node_modules/pkg", ".cache", ".piayn/uploads/1", "my dir", "big"]) mkdirSync(join(P, d), { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "far.txt"), "x");
    for (const f of ["README.md", ".env", "src/app.ts", "src/deep/x.ts", "node_modules/pkg/index.js", ".cache/c", "my dir/notes 1.md", `src/key-${SECRET}.txt`]) writeFileSync(join(P, f), "x");
    for (let i = 0; i < TREE_ENTRIES + 5; i++) writeFileSync(join(P, "big", `f${String(i).padStart(4, "0")}`), "");
    symlinkSync(OUT, join(P, "linked"));
    symlinkSync(join(P, "src"), join(P, "src-link"));
    const sid = await session(P);
    const top = await get(sid, "");
    expect(top.status).toBe(200);
    expect(top.j).toMatchObject({ path: "", truncated: false, hidden: 4, git: false });
    expect(names(top.j)).toEqual(["big/", "my dir/", "src/", "README.md", "linked@", "src-link@"]);
    expect(names((await get(sid, "?all=1")).j)).toEqual([".cache/ (ignored)", ".piayn/ (ignored)", "big/", "my dir/", "node_modules/ (ignored)", "src/",
      ".env (ignored)", "README.md", "linked@", "src-link@"]);
    expect((await get(sid, "?all=1")).j.hidden).toBe(0);
    // a folder at a time, by its relative path (a trailing "/" and "./" are fine)
    const src = await get(sid, "?path=./src/");
    expect(src.j.path).toBe("src");
    expect(names(src.j)).toEqual(["deep/", "app.ts", "key-[REDACTED].txt (masked)"]);
    expect(JSON.stringify(src.j)).not.toContain(SECRET);
    expect(names((await get(sid, `?path=${encodeURIComponent("my dir")}`)).j)).toEqual(["notes 1.md"]);
    // a link to a folder inside: listed as that folder (its path as asked for, the real one's entries)
    const viaLink = await get(sid, "?path=src-link");
    expect([viaLink.status, viaLink.j.path, names(viaLink.j)[0]]).toEqual([200, "src", "deep/"]);
    // the cap: the first TREE_ENTRIES (by name), truncated
    const big = await get(sid, "?path=big");
    expect([big.j.entries.length, big.j.truncated, big.j.entries[0].name, big.j.entries.at(-1).name]).toEqual([TREE_ENTRIES, true, "f0000", `f${String(TREE_ENTRIES - 1).padStart(4, "0")}`]);
  }, 60000);

  test("confinement: .., absolute paths, ~ and a link out are refused before anything is listed; files, missing folders, unknown sessions", async () => {
    const sid = await session(join(tmp, "plain"));
    const bad = [["..", 403, "outside_project"], ["src/../..", 403, "outside_project"], ["%2Fetc", 400, "bad_path"], [encodeURIComponent(join(tmp, "plain", "src")), 400, "bad_path"],
      ["~", 400, "bad_path"], ["a%00b", 400, "bad_path"], ["x".repeat(4097), 400, "bad_path"], ["linked", 403, "outside_project"],
      ["README.md", 400, "not_a_folder"], ["nope", 404, "no_such_file"], ["src/nope/deeper", 404, "no_such_file"]] as const;
    for (const [p, status, code] of bad) {
      const r = await get(sid, `?path=${p}`);
      expect([p, r.status, r.j.code]).toEqual([p, status, code]);
      // fixed texts: never the path (or what it points at)
      expect(JSON.stringify(r.j)).not.toContain(tmp);
      expect(JSON.stringify(r.j)).not.toContain("far.txt");
    }
    // a top folder whose name starts with "~" lists like any other
    mkdirSync(join(tmp, "plain", "~notes"));
    writeFileSync(join(tmp, "plain", "~notes", "n.md"), "x");
    const tilde = await get(sid, `?path=${encodeURIComponent("~notes")}`);
    expect([tilde.status, tilde.j.path, names(tilde.j)]).toEqual([200, "~notes", ["n.md"]]);
    expect((await get("99999", "")).status).toBe(404);
    expect((await fetch(`${s.base}/api/sessions/${sid}/tree`, { method: "POST", headers: J(), body: "{}" })).status).toBe(405);
  }, 30000);

  test.skipIf(!hasGit)("in git: ignored entries and .git hidden (all=1 marks them); a worktree session's tree is its worktree, a link back to the project refused", async () => {
    const G = join(tmp, "gitproj");
    for (const d of ["src", "build", "node_modules/dep"]) mkdirSync(join(G, d), { recursive: true });
    writeFileSync(join(G, ".gitignore"), "build/\nnode_modules/\n*.log\n");
    for (const f of ["src/a.ts", "src/debug.log", "build/out.js", "node_modules/dep/i.js", "tracked.md", ".editorconfig"]) writeFileSync(join(G, f), "x");
    git(G, "init", "-q"); git(G, "add", "-A"); git(G, "commit", "-qm", "init");
    writeFileSync(join(G, "new file.txt"), "x");
    const sid = await session(G);
    const top = await get(sid, "");
    expect(top.j).toMatchObject({ git: true, hidden: 3, truncated: false }); // .git, build/, node_modules/
    expect(names(top.j)).toEqual(["src/", ".editorconfig", ".gitignore", "new file.txt", "tracked.md"]);
    expect(names((await get(sid, "?all=1")).j)).toEqual([".git/ (ignored)", "build/ (ignored)", "node_modules/ (ignored)", "src/", ".editorconfig", ".gitignore", "new file.txt", "tracked.md"]);
    expect(names((await get(sid, "?path=src")).j)).toEqual(["a.ts"]);
    expect((await get(sid, "?path=.git")).status).toBe(200); // hidden, not refused (all=1 shows it)
    // a worktree session: its worktree is the top; the project root above it is outside, even through a link
    const wid = await session(G, true);
    const W = join(G, ".piayn", "worktrees", wid);
    writeFileSync(join(W, "only-here.ts"), "x");
    symlinkSync(G, join(W, "up"));
    const w = await get(wid, "");
    expect(w.j.git).toBe(true);
    expect(names(w.j)).toEqual(["src/", ".editorconfig", ".gitignore", "new file.txt", "only-here.ts", "tracked.md", "up@"]);
    expect([(await get(wid, "?path=up")).status, (await get(wid, "?path=..")).status]).toEqual([403, 403]);
    // the main checkout hides piayn's data folder (the worktrees) at its top
    expect(names(top.j)).not.toContain(".piayn/");
    expect(names((await get(sid, "?all=1")).j)).toContain(".piayn/ (ignored)");
    expect(s.log()).not.toContain(SECRET);
  }, 60000);
});
