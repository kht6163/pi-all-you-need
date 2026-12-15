// A new worktree's base and the project's worktree settings (Stage 10.3a, D484 server side, D485; design
// .wt/notes/10.3/design/02-settings-api.md): POST /api/sessions {base, carry} (head / the default branch origin/HEAD /
// a local or remote-tracking ref, made at its sha, no upstream), the refusals before any session exists, `worktree`
// left out = the project's env, GET/POST /api/projects/:id/worktree, GET /api/projects/:id/branches (local refs only),
// copy / setup / branch refused until Stage 10.3b, PiP session_start's base. Every remote is a local path the test
// made (no network). Run: bun test tests/worktree-base.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, tool, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-wtbase-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const g = hostGitFor(testHome, { trim: true });
const P = join(tmp, "proj"), O = join(tmp, "origin.git"), W = join(tmp, "other"), N = join(tmp, "plain");
const wtPath = (id: string) => join(P, ".piayn", "worktrees", id);
let s: Srv, c: Client, pid = "", nid = "";
const sha = (dir: string, ref = "HEAD") => g(dir, ["rev-parse", ref]);
const count = async () => (await c.get("/api/sessions")).j.sessions.length;

beforeAll(async () => {
  for (const d of [P, W, N]) mkdirSync(d, { recursive: true });
  g(tmp, ["init", "-q", "--bare", O]);
  g(P, ["init", "-q"]);
  writeFileSync(join(P, "a.txt"), "one\n");
  g(P, ["add", "-A"]);
  g(P, ["commit", "-q", "-m", "init"]);
  g(P, ["branch", "topic"]);
  g(P, ["switch", "-q", "topic"]);
  writeFileSync(join(P, "t.txt"), "topic\n");
  g(P, ["add", "-A"]);
  g(P, ["commit", "-q", "-m", "topic"]);
  g(P, ["switch", "-q", "main"]);
  g(P, ["remote", "add", "origin", O]);
  g(P, ["push", "-q", "origin", "main", "main:feature"]);
  // the remote moves on (another clone): fetched once, so origin/main is ahead of the local main
  g(tmp, ["clone", "-q", O, W]);
  writeFileSync(join(W, "r.txt"), "remote\n");
  g(W, ["add", "-A"]);
  g(W, ["commit", "-q", "-m", "remote"]);
  g(W, ["push", "-q", "origin", "main"]);
  g(P, ["fetch", "-q", "origin"]);
  g(P, ["remote", "set-head", "origin", "main"]);
  writeFileSync(join(P, "a.txt"), "one\nuncommitted\n");
  s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
  c = client(s.base);
  pid = (await c.post("/api/projects", { path: P })).j.id;
  nid = (await c.post("/api/projects", { path: N })).j.id;
}, 60_000);
afterAll(async () => { await s?.stop(); });

describe("a new worktree's base (Stage 10.3a, D485)", () => {
  test("head (the default): the source's HEAD and its changes, the answer as before", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    expect(r.j.worktree).toEqual({ branch: `piayn/${r.j.id}` });
    expect(sha(wtPath(r.j.id))).toBe(sha(P));
    expect(readFileSync(join(wtPath(r.j.id), "a.txt"), "utf8")).toBe("one\nuncommitted\n");
  }, 30_000);

  test("the default branch (origin/HEAD), a local ref and a remote-tracking ref: made at that commit, no upstream, nothing carried", async () => {
    for (const [base, ref] of [["default", "refs/remotes/origin/main"], [{ ref: "refs/heads/topic" }, "refs/heads/topic"], [{ ref: "refs/remotes/origin/feature" }, "refs/remotes/origin/feature"]] as const) {
      const r = await c.post("/api/sessions", { projectId: pid, worktree: true, base });
      expect([ref, r.status]).toEqual([ref, 201]);
      const w = wtPath(r.j.id);
      expect([ref, sha(w)]).toEqual([ref, sha(P, ref)]);
      expect(r.j.worktree.branch).toBe(`piayn/${r.j.id}`);
      expect(r.j.worktree.base).toBe(ref.replace(/^refs\/(heads|remotes)\//, ""));
      expect(readFileSync(join(w, "a.txt"), "utf8")).toBe("one\n"); // (the root's change not carried)
      expect(() => g(w, ["rev-parse", "--abbrev-ref", "@{upstream}"])).toThrow();
    }
    expect(sha(P, "refs/remotes/origin/main")).not.toBe(sha(P, "main"));
  }, 60_000);

  test("refused before any session exists: not_worktree, bad_base, fetch_needs_remote, carry_needs_head, no_such_base, bad_copy, bad_setup", async () => {
    const before = await count();
    const cases: [Record<string, unknown>, number, string, unknown][] = [
      [{ worktree: false, base: "default" }, 400, "bad_worktree", { reason: "not_worktree" }],
      [{ carry: true }, 400, "bad_worktree", { reason: "not_worktree" }],
      [{ worktree: true, base: "main" }, 400, "bad_worktree", { reason: "bad_base" }],
      [{ worktree: true, base: { ref: "main" } }, 400, "bad_worktree", { reason: "bad_base" }],
      [{ worktree: true, base: { ref: "refs/heads/-x" } }, 400, "bad_worktree", { reason: "bad_base" }],
      [{ worktree: true, base: { ref: "refs/heads/a..b" } }, 400, "bad_worktree", { reason: "bad_base" }],
      [{ worktree: true, fetch: "yes", base: "default" }, 400, "bad_worktree", { reason: "bad_fetch" }],
      [{ worktree: true, fetch: true }, 400, "bad_worktree", { reason: "fetch_needs_remote" }],
      [{ worktree: true, fetch: true, base: { ref: "refs/heads/topic" } }, 400, "bad_worktree", { reason: "fetch_needs_remote" }],
      [{ worktree: true, carry: true, base: "default" }, 400, "bad_worktree", { reason: "carry_needs_head" }],
      [{ worktree: true, base: { ref: "refs/heads/nope" } }, 400, "worktree_unavailable", { reason: "no_such_base" }],
      [{ worktree: true, base: { ref: "refs/remotes/origin/nope" } }, 400, "worktree_unavailable", { reason: "no_such_base" }],
      [{ worktree: true, copy: "yes" }, 400, "bad_worktree", { reason: "bad_copy" }],
      [{ worktree: false, copy: true }, 400, "bad_worktree", { reason: "not_worktree" }],
      [{ worktree: true, setup: "bun install" }, 400, "bad_worktree", { reason: "bad_setup" }],
    ];
    for (const [body, status, code, params] of cases) {
      const r = await c.post("/api/sessions", { projectId: pid, ...body });
      expect([body, r.status, r.j.code, r.j.params]).toEqual([body, status, code, params]);
    }
    expect(await count()).toBe(before);
  }, 30_000);
});

describe("the project's worktree settings (Stage 10.3a, D484)", () => {
  test("GET: defaults filled (env ask where a worktree can be made — D638, base head, copy off), support, head, the default branch, remotes; a folder without git says why (env here)", async () => {
    const r = await c.get(`/api/projects/${pid}/worktree`);
    expect(r.status).toBe(200);
    expect(r.j.settings).toEqual({ env: "ask", base: { kind: "head" }, fetch: false, carry: true, copy: { use: "off", patterns: [] }, setup: null, branchPrefix: "piayn/" });
    expect(r.j.support).toEqual({ ok: true });
    expect(r.j.head).toEqual({ branch: "main" });
    expect(r.j.defaultBranch).toBe("origin/main");
    expect(r.j.remotes).toEqual(["origin"]);
    expect(r.j.include).toBe(false);
    const n = await c.get(`/api/projects/${nid}/worktree`);
    expect([n.status, n.j.support, n.j.settings.env]).toEqual([200, { ok: false, reason: "not_git" }, "here"]);
    expect((await c.get("/api/projects/pzzzzzzzzzz/worktree")).status).toBe(404);
  }, 30_000);

  test("GET /branches: local and remote-tracking refs, not origin/HEAD", async () => {
    const r = await c.get(`/api/projects/${pid}/branches`);
    expect(r.status).toBe(200);
    expect(r.j.head).toEqual({ branch: "main" });
    expect(r.j.local.map((b: any) => b.ref).filter((x: string) => !x.startsWith("refs/heads/piayn/")).sort()).toEqual(["refs/heads/main", "refs/heads/topic"]);
    expect(r.j.local.find((b: any) => b.name === "main")).toMatchObject({ current: true, subject: "init" });
    // (Stage 10.8d) what the sheet's search list says under a row: the session using it, the last commit's time and subject
    const used = r.j.local.find((b: any) => b.name.startsWith("piayn/"));
    expect(used?.elsewhere).toEqual({ where: "session", sessionId: used.name.slice("piayn/".length) });
    expect([typeof used.at, used.at > Date.now() - 600_000, typeof used.subject]).toEqual(["number", true, "string"]);
    expect(r.j.remote.find((b: any) => b.name === "origin/main")).toMatchObject({ subject: "remote", at: expect.any(Number) });
    expect(r.j.remote.map((b: any) => [b.name, b.ref]).sort()).toEqual([["origin/feature", "refs/remotes/origin/feature"], ["origin/main", "refs/remotes/origin/main"]]);
    expect(r.j.more).toBe(0);
  }, 30_000);

  test("POST: partial merge, null back to the default, refused fields; the row's worktree {env, set, chosen} (D638: env never picked = ask where a worktree can be made, else here; a picked here is kept)", async () => {
    let r = await c.post(`/api/projects/${pid}/worktree`, { base: { kind: "ref", ref: "refs/heads/topic" }, copy: { use: "custom", patterns: [".env", "!x"] }, setup: { command: "bun install" }, branchPrefix: "wip/" });
    expect(r.status).toBe(200);
    expect(r.j.settings).toMatchObject({ env: "ask", base: { kind: "ref", ref: "refs/heads/topic" }, copy: { use: "custom", patterns: [".env", "!x"] }, setup: { command: "bun install", timeoutS: 600 }, branchPrefix: "wip/" });
    for (const [body, field] of [[{ env: "maybe" }, "env"], [{ base: { kind: "ref", ref: "main" } }, "base"], [{ fetch: 1 }, "fetch"], [{ copy: { use: "custom", patterns: ["a\\b"] } }, "copy"],
      [{ setup: { command: "" } }, "setup"], [{ setup: { command: "x", timeoutS: 5 } }, "setup"], [{ branchPrefix: "-x/" }, "branchPrefix"], [{ nope: 1 }, "nope"]] as const) {
      const b = await c.post(`/api/projects/${pid}/worktree`, body);
      expect([body, b.status, b.j.code, b.j.params]).toEqual([body, 400, "bad_worktree_settings", { field }]);
    }
    r = await c.post(`/api/projects/${pid}/worktree`, { base: null, copy: null, setup: null, branchPrefix: null });
    expect(r.j.settings).toEqual({ env: "ask", base: { kind: "head" }, fetch: false, carry: true, copy: { use: "off", patterns: [] }, setup: null, branchPrefix: "piayn/" });
    const row = (await c.get("/api/projects")).j.projects.find((x: any) => x.id === pid);
    expect(row.worktree).toEqual({ env: "ask", set: false, chosen: false });
    expect((await c.get("/api/projects")).j.projects.find((x: any) => x.id === nid).worktree).toEqual({ env: "here", set: false, chosen: false });
    // this folder picked: stored, so the default no longer applies (GET, POST's answer and the row say here)
    r = await c.post(`/api/projects/${pid}/worktree`, { env: "here" });
    expect(r.j.settings.env).toBe("here");
    expect(JSON.parse(readFileSync(join(tmp, "home", "data", "projects.json"), "utf8")).projects.find((x: any) => x.id === pid).worktree).toEqual({ env: "here" });
    expect([(await c.get(`/api/projects/${pid}/worktree`)).j.settings.env, (await c.get("/api/projects")).j.projects.find((x: any) => x.id === pid).worktree]).toEqual(["here", { env: "here", set: true, chosen: true }]);
    r = await c.post(`/api/projects/${pid}/worktree`, { env: null });
    expect([r.j.settings.env, (await c.get("/api/projects")).j.projects.find((x: any) => x.id === pid).worktree]).toEqual(["ask", { env: "ask", set: false, chosen: false }]);
  }, 30_000);

  test("worktree left out = the project's env; an old client's explicit worktree: false / true as before; the project's base", async () => {
    let r = await c.post("/api/sessions", { projectId: pid }); // (an old tab: worktree off is left out)
    expect([r.status, r.j.worktree]).toEqual([201, undefined]);
    expect((await c.post(`/api/projects/${pid}/worktree`, { env: "worktree", base: { kind: "ref", ref: "refs/heads/topic" } })).status).toBe(200);
    expect((await c.get("/api/projects")).j.projects.find((x: any) => x.id === pid).worktree).toEqual({ env: "worktree", set: true, chosen: true });
    r = await c.post("/api/sessions", { projectId: pid });
    expect(r.status).toBe(201);
    expect(r.j.worktree?.branch).toBe(`piayn/${r.j.id}`);
    expect(sha(wtPath(r.j.id))).toBe(sha(P, "topic")); // (the project's base; its carry quietly off)
    r = await c.post("/api/sessions", { projectId: pid, worktree: false });
    expect([r.status, r.j.worktree]).toEqual([201, undefined]);
    r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: "head" });
    expect(sha(wtPath(r.j.id))).toBe(sha(P));
    expect((await c.post(`/api/projects/${pid}/worktree`, { env: "ask", base: null })).status).toBe(200);
    r = await c.post("/api/sessions", { projectId: pid });
    expect([r.status, r.j.worktree]).toEqual([201, undefined]);
    expect((await c.post(`/api/projects/${pid}/worktree`, { env: null })).j.settings.env).toBe("ask");
    r = await c.post("/api/sessions", { projectId: pid }); // (the default ask: the server still makes no worktree unasked)
    expect([r.status, r.j.worktree]).toEqual([201, undefined]);
  }, 60_000);

  test("PiP session_start: base by its short name (a local, then a remote-tracking branch), refused when there is none", async () => {
    const pip = String((await c.post("/api/pip/open", {})).j.id);
    const before = new Set((await c.get("/api/sessions")).j.sessions.map((x: any) => String(x.id)));
    const t = await tool(c, pip, "session_start", { project: pid, worktree: true, base: "origin/feature" });
    expect(t.status).toBe("done");
    const made = (await c.get("/api/sessions")).j.sessions.map((x: any) => String(x.id)).filter((id: string) => !before.has(id) && id !== pip);
    expect(made.length).toBe(1);
    expect(sha(wtPath(made[0]))).toBe(sha(P, "refs/remotes/origin/feature"));
    const bad = await tool(c, pip, "session_start", { project: pid, worktree: true, base: "nope" });
    expect([bad.status, bad.output]).toEqual(["error", expect.stringContaining("(worktree_unavailable): there is no such base branch")]);
  }, 60_000);
});
