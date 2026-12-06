// PR create over HTTP (Stage 9.9f, D477-D478; src/features/pr-create.ts): a stub server (auth off) whose gh is the fake
// script tests/fixtures/fake-gh (PIAYN_GH; it never reaches GitHub: every call in $GH_CONFIG_DIR/gh.log, a write's stdin in
// $GH_CONFIG_DIR/gh.stdin, answers from $GH_CONFIG_DIR/fake/), a git repository with an `origin` on github.com (o/n) on
// branch feat-x as the project, and the push record (data/push.json) written as push writes it.
// - the switch off by default: GET {enabled: false}, preview 409 pr_off, no gh;
// - on: GET (branch, pushed, ahead), the PR the fake lists for the branch -> {existing}; none: preview -> create with the
//   token and hash: the one write argv (six words), its JSON on stdin only (five keys), gh's own working folder, the
//   transcript note the agent reads, data/pr-create.json (600), a log line with the peer and no title;
// - the request's shape: Origin required (403), JSON only (415), 400 bad_pr; GitHub's 5xx: 502 pr_unknown, not again.
// Run: bun test tests/pr-create-http.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ghWriteArgs } from "../src/github-write.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-prc-create-");
const hasGit = !!Bun.which("git");
const FAKE_GH = join(ROOT, "tests", "fixtures", "fake-gh");
const home = join(tmp, "home"), repo = join(tmp, "repo"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
const hostGit = hostGitFor(fakeHome, { trim: true });
/** The fake gh's calls so far: [cwd, argv]. */
const calls = (): [string, string[]][] => (existsSync(join(cfg, "gh.log"))
  ? [...readFileSync(join(cfg, "gh.log"), "latin1").matchAll(/([^\x1e]*)\x1e([^\x1f]*)\x1f/g)].map((m) => { const f = m[1]!.split("\0").slice(0, -1); return [f[0]!, f.slice(5)]; })
  : []);
const stdins = (): string[] => (existsSync(join(cfg, "gh.stdin")) ? readFileSync(join(cfg, "gh.stdin"), "utf8").split("\x1e").filter(Boolean) : []);
const fake = (name: string, body: string | object | null) => {
  const p = join(cfg, "fake", name);
  if (body === null) rmSync(p, { force: true }); else writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
};

describe.skipIf(!hasGit)("PR create over HTTP (fake gh)", () => {
  let s: Srv, c: Client, pid = "", sha = "";
  beforeAll(async () => {
    for (const d of [repo, join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
    writeFileSync(join(repo, "a.txt"), "x\n");
    hostGit(repo, ["init", "-q", "-b", "main"]);
    hostGit(repo, ["add", "-A"]);
    hostGit(repo, ["commit", "-qm", "init"]);
    hostGit(repo, ["switch", "-q", "-c", "feat-x"]);
    writeFileSync(join(repo, "a.txt"), "y\n");
    hostGit(repo, ["commit", "-qam", "Fix the parser"]);
    hostGit(repo, ["remote", "add", "origin", "https://github.com/o/n.git"]);
    sha = hostGit(repo, ["rev-parse", "HEAD"]);
    s = await startServer({ home, env: { HOME: fakeHome, PIAYN_GH: FAKE_GH, GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: repo });
    pid = String(p.j.project?.id ?? p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); });
  const mk = async () => { const r = await c.post("/api/sessions", { projectId: pid }); expect(r.status).toBe(201); return String(r.j.id); };
  const pr = (id: string, body: unknown) => c.post(`/api/sessions/${id}/pr`, body);
  const record = (branches: { name: string; sha: string; at: number }[]) =>
    writeFileSync(join(home, "data", "push.json"), JSON.stringify({ v: 1, projects: { [pid]: { repo: "o/n", confirmedAt: 1, branches } } }));

  test("the switch: off by default (GET enabled false, preview 409 pr_off, no gh); on: GET, the open PR there, preview -> create", async () => {
    const id = await mk();
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "pr-create")).toEqual({ id: "pr-create", on: false, default: false, set: false });
    expect((await c.get(`/api/sessions/${id}/pr`)).j).toEqual({ ok: true, enabled: false });
    expect(await pr(id, { action: "preview" })).toMatchObject({ status: 409, j: { code: "pr_off" } });
    expect(calls()).toEqual([]);
    expect((await c.post("/api/extensions", { id: "pr-create", on: true })).status).toBe(200);
    // not pushed yet, then pushed
    expect((await c.get(`/api/sessions/${id}/pr`)).j).toEqual({ ok: true, enabled: true, branch: "feat-x", head: sha, ahead: false });
    expect(await pr(id, { action: "preview" })).toMatchObject({ status: 409, j: { code: "pr_not_pushed" } });
    record([{ name: "feat-x", sha, at: 77 }]);
    expect((await c.get(`/api/sessions/${id}/pr`)).j).toEqual({ ok: true, enabled: true, branch: "feat-x", head: sha, pushed: { repo: "o/n", sha, at: 77 }, ahead: false });
    expect(calls()).toEqual([]); // (GET asks no gh)
    // the fake lists PR #7 for any head (its owner o): it is shown, nothing made
    expect(await pr(id, { action: "preview" })).toEqual({ status: 200, j: { existing: { number: 7, url: "https://github.com/o/n/pull/7" } } });
    fake("prlist", "[]");
    fake("pull-sha", sha);
    const pv = await pr(id, { action: "preview", body: "What and why.\nSee https://example.com/x", draft: true });
    expect(pv.status).toBe(200);
    expect(pv.j.preview).toMatchObject({ repo: "o/n", private: false, base: "main", head: "feat-x", sha, title: "Fix the parser", body: "What and why.\nSee https://example.com/x", draft: true, warnings: { links: ["example.com"] }, firstRepo: true });
    // the request's shape: Origin, JSON, the body's fields
    const raw = (headers: Record<string, string>) => fetch(`${s.base}/api/sessions/${id}/pr`, { method: "POST", headers, body: JSON.stringify({ action: "create", token: pv.j.preview.token, expect: pv.j.preview.hash }) });
    expect((await raw({ "content-type": "application/json" })).status).toBe(403);
    expect((await raw({ origin: s.base, "content-type": "text/plain" })).status).toBe(415);
    for (const b of [[], { action: "make" }, { action: "create", token: pv.j.preview.token }, { action: "create", token: "x", expect: pv.j.preview.hash }]) expect(await pr(id, b)).toMatchObject({ status: 400, j: { code: "bad_pr" } });
    expect(stdins()).toEqual([]);
    const done = await pr(id, { action: "create", token: pv.j.preview.token, expect: pv.j.preview.hash });
    expect(done).toEqual({ status: 200, j: { ok: true, pr: { number: 12, url: "https://github.com/o/n/pull/12", draft: true, headSha: sha } } });
    // the write: six words, its JSON on stdin only (the five keys), in gh's own working folder
    expect(stdins()).toEqual([`pulls\0${JSON.stringify({ title: "Fix the parser", head: "feat-x", base: "main", body: "What and why.\nSee https://example.com/x", draft: true })}`]);
    const writes = calls().filter(([, a]) => a[1] === "--method");
    expect(writes.map(([, a]) => a)).toEqual([ghWriteArgs.pullCreate("o/n")]);
    expect(writes[0]![0]).toBe(join(home, "data", "run", "gh"));
    expect(readFileSync(join(cfg, "gh.log"), "latin1")).not.toContain("What and why");
    await waitLog(s, `session ${id}: pull request #12 created on o/n (feat-x → main; peer 127.0.0.1)`);
    expect(s.log()).not.toContain("Fix the parser");
    const mem = join(home, "data", "pr-create.json");
    expect([statSync(mem).mode & 0o777, JSON.parse(readFileSync(mem, "utf8")).projects[pid].repos.map((r: any) => r.id)]).toEqual([0o600, [4242]]);
    // the transcript's note; the token is spent
    let st: any;
    for (let i = 0; i < 200 && !(st?.items ?? []).some((x: any) => x.type === "note"); i++) { st = (await c.get(`/api/sessions/${id}/state`)).j; await Bun.sleep(20); }
    expect(st.items.filter((x: any) => x.type === "note").map((x: any) => [x.code, x.params])).toEqual([["pr_created", { number: 12, repo: "o/n", head: "feat-x", base: "main" }]]);
    expect(await pr(id, { action: "create", token: pv.j.preview.token, expect: pv.j.preview.hash })).toMatchObject({ status: 409, j: { code: "pr_expired" } });
  }, 40_000);

  test("GitHub's 5xx: 502 pr_unknown (the compare address), never made again with that preview; ahead: pr_push_first", async () => {
    const id = await mk();
    record([{ name: "feat-x", sha, at: 77 }]);
    fake("prlist", "[]");
    fake("pull-o__n.fail", "gh: Server Error (HTTP 502)\n");
    const pv = await pr(id, { action: "preview", title: "Another try" });
    expect(pv.status).toBe(200);
    expect((await c.get(`/api/sessions/${id}/pr`)).j.pushed).toEqual({ repo: "o/n", sha, at: 77 });
    const before = stdins().length;
    const r = await pr(id, { action: "create", token: pv.j.preview.token, expect: pv.j.preview.hash });
    expect(r).toEqual({ status: 502, j: { error: expect.any(String), code: "pr_unknown", params: { compareUrl: "https://github.com/o/n/compare/main...feat-x" } } });
    expect(JSON.stringify(r.j)).not.toContain("Server Error");
    expect(await pr(id, { action: "create", token: pv.j.preview.token, expect: pv.j.preview.hash })).toMatchObject({ status: 409, j: { code: "pr_expired" } });
    expect(stdins().length).toBe(before + 1);
    fake("pull-o__n.fail", null);
    // a commit after the push: push it first
    writeFileSync(join(repo, "a.txt"), "z\n");
    hostGit(repo, ["commit", "-qam", "later"]);
    expect((await c.get(`/api/sessions/${id}/pr`)).j).toMatchObject({ pushed: { sha }, ahead: true });
    expect(await pr(id, { action: "preview" })).toMatchObject({ status: 409, j: { code: "pr_push_first" } });
  }, 40_000);

  test("SR2 S2: GitHub's branch moved after the preview (gh's read of its tip): 409 pr_head_moved, nothing written", async () => {
    const id = await mk();
    const now = hostGit(repo, ["rev-parse", "HEAD"]);
    record([{ name: "feat-x", sha: now, at: 78 }]);
    fake("prlist", "[]");
    fake("pull-sha", now);
    const pv = await pr(id, { action: "preview", title: "Moved" });
    expect(pv.status).toBe(200);
    expect(calls().map(([, a]) => a.join(" "))).toContain("api repos/o/n/git/ref/heads/feat-x");
    fake("ref-o__n", { ref: "refs/heads/feat-x", object: { sha: "f".repeat(40), type: "commit" } });
    const before = stdins().length;
    expect(await pr(id, { action: "create", token: pv.j.preview.token, expect: pv.j.preview.hash })).toMatchObject({ status: 409, j: { code: "pr_head_moved", params: { branch: "feat-x", sha7: "fffffff" } } });
    expect(stdins().length).toBe(before);
    fake("ref-o__n", null);
  }, 40_000);
});
