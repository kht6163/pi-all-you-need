// @ file mentions over HTTP (Stage 2.4c, src/files.ts): GET /api/sessions/:id/files (a walk through the server's file
// helper outside git: hidden and dependency folders skipped, links not followed; git ls-files inside a repository:
// ignored files left out; a worktree session lists its worktree; .piayn/ and secret-named paths never listed),
// ?since= and ?q=, and the FileLists cache (unit). Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp
// PIAYN_HOME and HOME. Run:
//   bun test tests/files.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FileLists, filterFiles, type FileList } from "../src/files.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-files-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "files-http-stub-secret-0123456789abcdef";
const hasGit = !!Bun.which("git");
const hostGit = hostGitFor(testHome);
const git = (cwd: string, ...args: string[]) => hostGit(cwd, args);

const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET };

describe("FileLists (unit)", () => {
  const list = (n: number): FileList => ({ files: [`f${n}`], truncated: false, version: `v${n}`, source: "walk" });
  test("one make at a time per key, fresh for 10x the folder's quickest make (2 s at least; the first make: 2 s), a failure not kept", async () => {
    let now = 1000, made = 0, fail = false, takes = 0;
    const lists = new FileLists(() => now, async () => { made++; if (fail) throw new Error("x"); await Bun.sleep(0); now += takes; return list(made); });
    const o = {} as any;
    const [a, b] = await Promise.all([lists.get("k", o), lists.get("k", o)]);
    expect([a.version, b.version, made]).toEqual(["v1", "v1", 1]);
    now += 1999; expect((await lists.get("k", o)).version).toBe("v1");
    now += 2; expect((await lists.get("k", o)).version).toBe("v2");
    expect((await lists.get("other", o)).version).toBe("v3");
    now += 5000; fail = true;
    await expect(lists.get("k", o)).rejects.toThrow("x");
    fail = false;
    expect((await lists.get("k", o)).version).toBe("v5");
    // (Stage 12.3s, CI run 49212977864 macos-b) a folder's first make slowed by the machine (2.5 s: its load, git's or
    // the file helper's first start) is kept 2 s, not 25 s: a file made since is in the next list; once the folder made
    // a list in 50 ms, a slow make (load) is kept 10x that (2 s at least), not 10x its own time
    takes = 2500; expect((await lists.get("slow-first", o)).version).toBe("v6");
    takes = 50;
    now += 2000; expect((await lists.get("slow-first", o)).version).toBe("v7");
    takes = 3000; now += 2000; expect((await lists.get("slow-first", o)).version).toBe("v8");
    takes = 0; now += 2000; expect((await lists.get("slow-first", o)).version).toBe("v9");
    // a large folder (every make 3 s): from its second make, kept 30 s
    takes = 3000; expect((await lists.get("large", o)).version).toBe("v10");
    now += 2000; expect((await lists.get("large", o)).version).toBe("v11");
    now += 29_999; expect((await lists.get("large", o)).version).toBe("v11");
    now += 2; expect((await lists.get("large", o)).version).toBe("v12");
  });
  test("(Stage 11.1s) fresh: never a plain ask's kept list; another fresh ask's if it started 500 ms ago at most; kept for the plain asks", async () => {
    let now = 1000, made = 0;
    const lists = new FileLists(() => now, async () => { made++; return list(made); });
    const o = {} as any;
    expect((await lists.get("k", o)).version).toBe("v1");
    now += 1; expect((await lists.get("k", o, true)).version).toBe("v2");
    expect((await lists.get("k", o)).version).toBe("v2");
    const [a, b] = await Promise.all([lists.get("k", o, true), lists.get("k", o, true)]);
    now += 500; const c = await lists.get("k", o, true);
    expect([a.version, b.version, c.version, made]).toEqual(["v2", "v2", "v2", 2]);
    now += 1; expect((await lists.get("k", o, true)).version).toBe("v3");
  });
  test("filterFiles: any case, the list as it is for an empty q", () => {
    const l: FileList = { files: ["src/App.ts", "README.md", "lib/app.js"], truncated: true, version: "v", source: "git" };
    expect(filterFiles(l, "APP").files).toEqual(["src/App.ts", "lib/app.js"]);
    expect(filterFiles(l, "APP").truncated).toBe(true);
    expect(filterFiles(l, "")).toBe(l);
  });
});

describe("GET /files", () => {
  const home = join(tmp, "home1");
  let s: Srv;
  const J = () => ({ "content-type": "application/json", origin: s.base });
  const get = async (path: string) => { const r = await fetch(`${s.base}${path}`); return { status: r.status, j: await r.json() as any }; };
  const pids = new Map<string, string>();
  const session = async (path: string, worktree = false) => {
    if (!pids.has(path)) { const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J(), body: JSON.stringify({ path }) })).json() as any; pids.set(path, p.project?.id ?? p.id); }
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J(), body: JSON.stringify({ projectId: pids.get(path), ...(worktree ? { worktree: true } : {}) }) })).json() as any;
    expect(String(r.id)).toMatch(/^\d+$/);
    return String(r.id);
  };

  beforeAll(async () => { s = await startServer({ home, env: SERVER_ENV }); }, 40000);

  test("outside git: a walk, nearest first; hidden and dependency folders skipped, links not followed, .piayn and secrets left out", async () => {
    await maskingOn(s);
    const P = join(tmp, "plain"), OUT = join(tmp, "outside");
    for (const d of ["src/deep", "node_modules/pkg", ".cache", ".piayn/uploads/1", "my dir"]) mkdirSync(join(P, d), { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "far.txt"), "x");
    for (const f of ["README.md", ".env", "src/app.ts", "src/deep/x.ts", "node_modules/pkg/index.js", ".cache/c", ".piayn/uploads/1/a.png", "my dir/notes 1.md", `src/key-${SECRET}.txt`]) writeFileSync(join(P, f), "x");
    symlinkSync(OUT, join(P, "linked"));
    const sid = await session(P);
    const r = await get(`/api/sessions/${sid}/files`);
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ truncated: false, source: "walk" });
    expect(r.j.files).toEqual([".env", "README.md", "linked", "my dir/notes 1.md", "src/app.ts", "src/deep/x.ts"]);
    expect(r.j.version).toMatch(/^[\w-]{16}$/);
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
    // unchanged: only {same}; q: a prefilter (any case)
    expect((await get(`/api/sessions/${sid}/files?since=${r.j.version}`)).j).toEqual({ same: true, version: r.j.version });
    expect((await get(`/api/sessions/${sid}/files?since=old`)).j.files.length).toBe(6);
    expect((await get(`/api/sessions/${sid}/files?q=SRC/`)).j.files).toEqual(["src/app.ts", "src/deep/x.ts"]);
    // (Stage 11.1s) a file made since: ?fresh=1 has it while the kept list (fresh for 2 s at least) does not
    writeFileSync(join(P, "src/deep/new-one.ts"), "x");
    const kept = (await get(`/api/sessions/${sid}/files?q=new-one`)).j;
    const made = (await get(`/api/sessions/${sid}/files?q=new-one&fresh=1`)).j;
    expect(made.files).toEqual(["src/deep/new-one.ts"]);
    if (kept.version === r.j.version) expect(kept.files).toEqual([]); // (unless 2 s went by, a slow machine)
    expect((await get(`/api/sessions/${sid}/files?q=${"a".repeat(257)}`)).j.code).toBe("bad_query");
    expect((await get(`/api/sessions/${sid}/files?q=a%00b`)).status).toBe(400);
    expect((await get(`/api/sessions/99999/files`)).status).toBe(404);
  }, 60000);

  test.skipIf(!hasGit)("in git: tracked and new files, ignored ones left out; a worktree session lists its worktree", async () => {
    await maskingOn(s);
    const G = join(tmp, "gitproj");
    for (const d of ["src", "build", "node_modules/dep"]) mkdirSync(join(G, d), { recursive: true });
    writeFileSync(join(G, ".gitignore"), "build/\nnode_modules/\n");
    for (const f of ["src/a.ts", "build/out.js", "node_modules/dep/i.js", "tracked.md"]) writeFileSync(join(G, f), "x");
    git(G, "init", "-q"); git(G, "add", "-A"); git(G, "commit", "-qm", "init");
    writeFileSync(join(G, "new file.txt"), "x");
    writeFileSync(join(G, `key-${SECRET}.txt`), "x");
    const sid = await session(G);
    const r = await get(`/api/sessions/${sid}/files`);
    expect(r.j).toMatchObject({ truncated: false, source: "git" });
    expect([...r.j.files].sort()).toEqual([".gitignore", "new file.txt", "src/a.ts", "tracked.md"]);
    const wid = await session(G, true);
    const W = join(G, ".piayn", "worktrees", wid);
    writeFileSync(join(W, "only-here.ts"), "x");
    const w = await get(`/api/sessions/${wid}/files`);
    expect(w.j.source).toBe("git");
    expect([...w.j.files].sort()).toEqual([".gitignore", "new file.txt", "only-here.ts", "src/a.ts", "tracked.md"]);
    // the main checkout never lists the worktrees (.piayn/)
    expect((await get(`/api/sessions/${sid}/files?q=only-here`)).j.files).toEqual([]);
    expect(s.log()).not.toContain(SECRET);
  }, 60000);

  afterAll(async () => { await s?.stop(); });
});
