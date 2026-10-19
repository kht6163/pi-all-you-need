// @ file mentions over HTTP (Stage 2.4c, src/files.ts): GET /api/sessions/:id/files (a walk through the sandbox file
// helper outside git: hidden and dependency folders skipped, links not followed; git ls-files inside a repository:
// ignored files left out; a worktree session lists its worktree; .piayn/ and secret-named paths never listed),
// ?since= and ?q=, and the FileLists cache (unit). Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp
// PIAYN_HOME and HOME. Run:
//   bun test tests/files.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileLists, filterFiles, type FileList } from "../src/files.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-files-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "files-http-stub-secret-0123456789abcdef";
const hasGit = !!Bun.which("git");
const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: SECRET })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

describe("FileLists (unit)", () => {
  const list = (n: number): FileList => ({ files: [`f${n}`], truncated: false, version: `v${n}`, source: "walk" });
  test("one make at a time per key, fresh for 10x what it took (2 s at least), a failure not kept", async () => {
    let now = 1000, made = 0, fail = false;
    const lists = new FileLists(() => now, async () => { made++; if (fail) throw new Error("x"); return list(made); });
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

  test("start", async () => { s = await startServer(home); }, 40000);

  test("outside git: a walk, nearest first; hidden and dependency folders skipped, links not followed, .piayn and secrets left out", async () => {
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
    expect((await get(`/api/sessions/${sid}/files?q=${"a".repeat(257)}`)).j.code).toBe("bad_query");
    expect((await get(`/api/sessions/${sid}/files?q=a%00b`)).status).toBe(400);
    expect((await get(`/api/sessions/99999/files`)).status).toBe(404);
  }, 60000);

  test.skipIf(!hasGit)("in git: tracked and new files, ignored ones left out; a worktree session lists its worktree", async () => {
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

  test("stop", async () => { await s.stop(); });
});
