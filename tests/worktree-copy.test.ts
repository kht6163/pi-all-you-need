// A new worktree's ignored files and its branch name (Stage 10.3b, D486, D488; design
// .wt/notes/10.3/design/02-settings-api.md §3–§4, 03-security.md §3): the project's copy setting (off by default, the
// owner's answer 3; auto = .worktreeinclude or the env file rule; custom patterns), POST /api/sessions {copy, branch},
// the copy's confinement (a tracked link of the base branch never leads outside, a file there is never replaced, .piayn/
// never copied, at most 1000 files), meta.worktree.copied (worktree-loss does not count an unchanged copy), the branch
// renamed after the attach (the prefix, a name asked for, branch_exists before any session), a fork's plan (its
// source worktree's copies). Every repository is the test's own (no network). Run: bun test tests/worktree-copy.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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
    await setCopy(null);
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
    for (const [body, status, code] of [[{ branch: "feat/asked" }, 409, "branch_exists"], [{ branch: "-x" }, 400, "bad_branch"], [{ branch: "a..b" }, 400, "bad_branch"], [{ branch: 3 }, 400, "bad_branch"], [{ worktree: false, branch: "y" }, 400, "bad_worktree"]] as const) {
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
