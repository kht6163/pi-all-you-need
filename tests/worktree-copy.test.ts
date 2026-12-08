// A new worktree's ignored files and its branch name (Stage 10.3b, D486, D488; design
// .wt/notes/10.3/design/02-settings-api.md §3–§4, 03-security.md §3): the project's copy setting (off by default, the
// owner's answer 3; auto = .worktreeinclude or the env file rule; custom patterns), POST /api/sessions {copy, branch},
// the copy's confinement (a tracked link of the base branch never leads outside, a file there is never replaced, .piayn/
// never copied, at most 1000 files), meta.worktree.copied (worktree-loss does not count an unchanged copy), the branch
// renamed after the attach (the prefix, a name asked for, branch_exists before any session), a fork's plan (its
// source worktree's copies). Every repository is the test's own (no network). Run: bun test tests/worktree-copy.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-wtcopy-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const g = hostGitFor(testHome, { trim: true });
const P = join(tmp, "proj"), OUT = join(tmp, "outside");
const wtPath = (id: string) => join(P, ".piayn", "worktrees", id);
let s: Srv, c: Client, pid = "";
const put = (rel: string, text: string) => { mkdirSync(join(P, rel, ".."), { recursive: true }); writeFileSync(join(P, rel), text); };
const has = (id: string, rel: string) => existsSync(join(wtPath(id), rel));
const setCopy = async (copy: unknown) => expect((await c.post(`/api/projects/${pid}/worktree`, { copy })).status).toBe(200);
const make = async (body: Record<string, unknown> = {}) => {
  const r = await c.post("/api/sessions", { projectId: pid, worktree: true, ...body });
  expect([body, r.status, r.j.code]).toEqual([body, 201, undefined]);
  return r.j;
};

beforeAll(async () => {
  mkdirSync(P, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  g(P, ["init", "-q"]);
  put(".gitignore", ".env\n.env.*\n*.env\nnode_modules/\ncfg/\nbig/\nmany/\n");
  put("a.txt", "one\n");
  g(P, ["add", "-A"]);
  g(P, ["commit", "-q", "-m", "init"]);
  // a base branch tracking a link where the root has an ignored folder (cfg/.env), and one tracking .env itself
  g(P, ["switch", "-q", "-c", "linked"]);
  symlinkSync(OUT, join(P, "cfg"));
  g(P, ["add", "-f", "cfg"]);
  g(P, ["commit", "-q", "-m", "link"]);
  g(P, ["switch", "-q", "main"]);
  g(P, ["switch", "-q", "-c", "tracked"]);
  put(".env", "TRACKED=1\n");
  g(P, ["add", "-f", ".env"]);
  g(P, ["commit", "-q", "-m", "tracked env"]);
  g(P, ["switch", "-q", "main"]);
  // (SR3 F1) a base branch whose .gitignore does not ignore the env files the root ignores
  g(P, ["switch", "-q", "-c", "noignore"]);
  put(".gitignore", "node_modules/\ncfg/\nbig/\nmany/\n");
  g(P, ["commit", "-q", "-am", "env files not ignored"]);
  g(P, ["switch", "-q", "main"]);
  put(".env", "KEY=root\n");
  put(".env.local", "L=1\n");
  put("api/.env", "API=1\n");
  put("prod.env", "P=1\n");
  put(".env.example", "KEY=\n");
  put("node_modules/x/.env", "N=1\n");
  put("cfg/.env", "C=1\n");
  put("big/a.dat", "a\n");
  put("big/skip.dat", "s\n");
  for (let i = 0; i < 1005; i++) put(`many/${String(i).padStart(4, "0")}.txt`, "m\n");
  // the repository's own setup files: never read or run (D487)
  put(".worktreeinclude", "big/*.dat\n!big/skip.dat\n");
  s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
  c = client(s.base);
  pid = (await c.post("/api/projects", { path: P })).j.id;
}, 60_000);
afterAll(async () => { await s?.stop(); });

describe("ignored files into a new worktree (Stage 10.3b, D486)", () => {
  test("off by default: nothing ignored copied, the answer has no copied", async () => {
    const r = await make();
    expect(r.copied).toBeUndefined();
    expect([has(r.id, ".env"), has(r.id, "big/a.dat")]).toEqual([false, false]);
  }, 30_000);

  test("auto with .worktreeinclude: its patterns (! leaves out), ignored files only; copy: true turns an off project on", async () => {
    const r = await make({ copy: true });
    expect(r.copied).toEqual({ count: 1, skipped: 0 });
    expect([has(r.id, "big/a.dat"), has(r.id, "big/skip.dat"), has(r.id, ".env")]).toEqual([true, false, false]);
  }, 30_000);

  test("auto without .worktreeinclude: the env file rule (no templates, not in node_modules, not .piayn/); copy: false turns it off", async () => {
    const inc = readFileSync(join(P, ".worktreeinclude"), "utf8");
    require("node:fs").unlinkSync(join(P, ".worktreeinclude"));
    try {
      await setCopy({ use: "auto" });
      const first = await make();
      expect(readFileSync(join(wtPath(first.id), ".env"), "utf8")).toBe("KEY=root\n");
      const r = await make();
      expect(r.copied).toEqual({ count: 5, skipped: 0 });
      for (const f of [".env", ".env.local", "api/.env", "prod.env", "cfg/.env"]) expect([f, has(r.id, f)]).toEqual([f, true]);
      for (const f of [".env.example", "node_modules/x/.env", ".piayn"]) expect([f, has(r.id, f)]).toEqual([f, false]);
      const off = await make({ copy: false });
      expect([off.copied, has(off.id, ".env")]).toEqual([undefined, false]);
    } finally { writeFileSync(join(P, ".worktreeinclude"), inc); }
  }, 60_000);

  test("custom patterns; at most 1000 files", async () => {
    await setCopy({ use: "custom", patterns: ["many/*"] });
    const r = await make();
    expect(r.copied).toEqual({ count: 1000, skipped: 0, more: true });
    expect(readdirSync(join(wtPath(r.id), "many")).length).toBe(1000);
  }, 60_000);

  test("confined: a base branch's tracked link never leads outside; a file there is never replaced", async () => {
    await setCopy({ use: "custom", patterns: ["cfg/.env", "/.env"] });
    const r = await make({ base: { ref: "refs/heads/linked" } });
    expect(r.copied).toEqual({ count: 1, skipped: 1 });
    expect(readdirSync(OUT)).toEqual([]);
    const t = await make({ base: { ref: "refs/heads/tracked" } });
    expect(t.copied).toEqual({ count: 1, skipped: 1 }); // (cfg/.env: no cfg on that branch; .env: its own)
    expect(readFileSync(join(wtPath(t.id), ".env"), "utf8")).toBe("TRACKED=1\n");
  }, 60_000);

  test("worktree-loss: an unchanged copy is not lost; a changed one is", async () => {
    await setCopy({ use: "custom", patterns: ["/.env", "api/.env"] });
    const r = await make();
    expect(r.copied).toEqual({ count: 2, skipped: 0 });
    let l = await c.get(`/api/sessions/${r.id}/worktree`);
    expect(l.j.loss.env).toEqual({ count: 0, paths: [] });
    writeFileSync(join(wtPath(r.id), "api/.env"), "API=changed\n");
    l = await c.get(`/api/sessions/${r.id}/worktree`);
    expect(l.j.loss.env).toEqual({ count: 1, paths: ["api/.env"] });
    // (SR3 O9) the root's file changed or gone since: the copy is the only one
    const was = readFileSync(join(P, ".env"), "utf8");
    try {
      writeFileSync(join(P, ".env"), "KEY=root, changed\n");
      l = await c.get(`/api/sessions/${r.id}/worktree`);
      expect(l.j.loss.env).toEqual({ count: 2, paths: [".env", "api/.env"] });
      unlinkSync(join(P, ".env"));
      l = await c.get(`/api/sessions/${r.id}/worktree`);
      expect(l.j.loss.env.count).toBe(2);
    } finally { writeFileSync(join(P, ".env"), was); }
    await setCopy(null);
  }, 30_000);
});

describe("security review SR3 (Stage 10.3s)", () => {
  test("F1: a file the base branch does not ignore is never copied (it would be a new file an add -A commits)", async () => {
    await setCopy({ use: "custom", patterns: ["/.env", "api/.env", "big/a.dat"] });
    const r = await make({ base: { ref: "refs/heads/noignore" } });
    expect(r.copied).toEqual({ count: 1, skipped: 2 });
    expect([has(r.id, ".env"), has(r.id, "api/.env"), has(r.id, "big/a.dat")]).toEqual([false, false, true]);
    expect(g(wtPath(r.id), ["status", "--porcelain", "--untracked-files=all"])).toBe("");
    // the env files' rule too
    await setCopy({ use: "auto" });
    const inc = readFileSync(join(P, ".worktreeinclude"), "utf8");
    unlinkSync(join(P, ".worktreeinclude"));
    try {
      const e = await make({ base: { ref: "refs/heads/noignore" } });
      expect(e.copied).toEqual({ count: 1, skipped: 4 }); // (cfg/.env: cfg/ ignored there)
      expect([has(e.id, ".env"), has(e.id, "cfg/.env")]).toEqual([false, true]);
      expect(g(wtPath(e.id), ["status", "--porcelain", "--untracked-files=all"])).toBe("");
    } finally { writeFileSync(join(P, ".worktreeinclude"), inc); await setCopy(null); }
  }, 60_000);

  test("S1: a .worktreeinclude over 64 KB is not read (the env files' rule instead)", async () => {
    const inc = readFileSync(join(P, ".worktreeinclude"), "utf8");
    writeFileSync(join(P, ".worktreeinclude"), `big/*.dat\n#${"x".repeat(70 * 1024)}\n`);
    try {
      await setCopy({ use: "auto" });
      const r = await make();
      expect([has(r.id, "big/a.dat"), has(r.id, ".env")]).toEqual([false, true]);
    } finally { writeFileSync(join(P, ".worktreeinclude"), inc); await setCopy(null); }
  }, 30_000);

  test("S2: a copy never keeps setuid or setgid", async () => {
    put("suid.env", "S=1\n");
    chmodSync(join(P, "suid.env"), 0o6755);
    try {
      await setCopy({ use: "custom", patterns: ["/suid.env"] });
      const r = await make();
      expect(r.copied).toEqual({ count: 1, skipped: 0 });
      expect((statSync(join(wtPath(r.id), "suid.env")).mode & 0o7777).toString(8)).toBe("755");
    } finally { unlinkSync(join(P, "suid.env")); await setCopy(null); }
  }, 30_000);

  test("O4: long paths are checked in pieces (no E2BIG): 1000 copied, more", async () => {
    // eleven 250-byte folders where a path may be 4096 bytes (Linux); fewer where the copy's path in the worktree
    // (.piayn/worktrees/<id>/ below the project, a 208-byte name) must stay within 1024 (macOS's PATH_MAX, Stage 10.6g)
    const levels = Math.min(11, Math.floor(((process.platform === "linux" ? 4096 : 1024) - 1 - Buffer.byteLength(P) - 120 - 208) / 251));
    const deep = join("deep", ..."defghijklmn".slice(0, levels).split("").map((ch) => ch.repeat(250)));
    mkdirSync(join(P, deep), { recursive: true });
    for (let i = 0; i < 1001; i++) writeFileSync(join(P, deep, `${String(i).padStart(4, "0")}${"z".repeat(200)}.dat`), "d\n");
    const exclude = join(P, ".git", "info", "exclude");
    const ex = readFileSync(exclude, "utf8");
    writeFileSync(exclude, `${ex}/deep/\n`);
    try {
      await setCopy({ use: "custom", patterns: ["deep/**"] });
      const r = await make();
      expect(r.copied).toEqual({ count: 1000, skipped: 0, more: true });
    } finally { writeFileSync(exclude, ex); rmSync(join(P, "deep"), { recursive: true, force: true }); await setCopy(null); }
  }, 60_000);
});

describe("the copy's preview (Stage 10.4a, D490)", () => {
  const preview = async () => { const r = await c.get(`/api/projects/${pid}/worktree`); expect(r.status).toBe(200); return r.j.copyPreview; };
  test("GET …/worktree's copyPreview: the copy's own candidates (auto for an off project: the sheet's copy box), sizes, the first 20, more", async () => {
    await setCopy(null);
    expect(await preview()).toEqual({ use: "auto", count: 1, bytes: 2, files: [{ path: "big/a.dat", size: 2 }] }); // (.worktreeinclude: big/*.dat, !big/skip.dat)
    await setCopy({ use: "custom", patterns: ["many/*"] });
    const m = await preview();
    expect([m.use, m.count, m.bytes, m.more, m.files.length, m.files[0]]).toEqual(["custom", 1000, 2000, true, 20, { path: "many/0000.txt", size: 2 }]);
    await setCopy({ use: "custom", patterns: [] });
    expect(await preview()).toEqual({ use: "custom", count: 0, bytes: 0, files: [] });
    await setCopy(null);
  }, 30_000);

  test("the files it names are the ones a new worktree gets; a file it cannot read is still counted (sizes only, never contents)", async () => {
    put("noread.env", "SECRET=1\n");
    chmodSync(join(P, "noread.env"), 0);
    try {
      await setCopy({ use: "custom", patterns: ["/.env", "api/.env", "prod.env", "/noread.env"] });
      const p = await preview();
      expect([p.count, p.files.map((f: any) => f.path).sort()]).toEqual([4, [".env", "api/.env", "noread.env", "prod.env"]]);
      expect(p.files.find((f: any) => f.path === "noread.env").size).toBe(9);
      chmodSync(join(P, "noread.env"), 0o600);
      const r = await make();
      expect(r.copied).toEqual({ count: 4, skipped: 0 });
      for (const f of p.files) expect([f.path, has(r.id, f.path)]).toEqual([f.path, true]);
    } finally { unlinkSync(join(P, "noread.env")); await setCopy(null); }
  }, 30_000);
});

describe("the new branch's name (Stage 10.3b, D488)", () => {
  test("the project's prefix; a name asked for; branch_exists and bad_branch before any session", async () => {
    expect((await c.post(`/api/projects/${pid}/worktree`, { branchPrefix: "wip/" })).status).toBe(200);
    let r = await make();
    expect(r.worktree.branch).toBe(`wip/${r.id}`);
    expect(g(wtPath(r.id), ["rev-parse", "--abbrev-ref", "HEAD"])).toBe(`wip/${r.id}`);
    expect((await c.get(`/api/sessions/${r.id}/worktree`)).j.branch).toBe(`wip/${r.id}`);
    r = await make({ branch: "feat/asked" });
    expect(r.worktree.branch).toBe("feat/asked");
    expect(g(wtPath(r.id), ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("feat/asked");
    const before = (await c.get("/api/sessions")).j.sessions.length;
    for (const [body, status, code] of [[{ branch: "feat/asked" }, 409, "branch_exists"], [{ branch: "-x" }, 400, "bad_branch"], [{ branch: "a..b" }, 400, "bad_branch"], [{ branch: "piayn/77" }, 400, "bad_branch"] /* (SR3 O6: the sessions' own names) */, [{ branch: 3 }, 400, "bad_branch"], [{ worktree: false, branch: "y" }, 400, "bad_worktree"]] as const) {
      const b = await c.post("/api/sessions", { projectId: pid, worktree: true, ...body });
      expect([body, b.status, b.j.code]).toEqual([body, status, code]);
    }
    expect((await c.get("/api/sessions")).j.sessions.length).toBe(before);
    expect((await c.post(`/api/projects/${pid}/worktree`, { branchPrefix: null })).status).toBe(200);
  }, 60_000);
});

describe("a fork's plan (Stage 10.3b)", () => {
  test("its worktree gets the source worktree's copies (as they are there), the project's prefix", async () => {
    await setCopy({ use: "custom", patterns: ["/.env"] });
    const a = await make();
    writeFileSync(join(wtPath(a.id), ".env"), "KEY=in-a\n");
    expect((await c.post(`/api/sessions/${a.id}/messages`, { text: "hello" })).status).toBe(202);
    const st = await pollState(c, a.id, (x) => !x.busy && x.items?.some((i: any) => i.type === "assistant") && x, { ms: 15_000, every: 50, what: "an answer" });
    const entryId = st.items.filter((i: any) => i.type === "assistant")[0].entryId;
    const f = await c.post(`/api/sessions/${a.id}/fork`, { entryId, worktree: true });
    expect(f.status).toBe(201);
    expect(readFileSync(join(wtPath(f.j.id), ".env"), "utf8")).toBe("KEY=in-a\n");
    await setCopy(null);
  }, 60_000);
});
