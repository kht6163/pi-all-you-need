// PR comment over HTTP (Stage 3.5b, src/features/pr-comment.ts; D115): a stub server (auth off) whose gh is the fake
// script tests/fixtures/fake-gh (PIAYN_GH; it never reaches GitHub: it records every call in $GH_CONFIG_DIR/gh.log, a
// write's stdin in $GH_CONFIG_DIR/gh.stdin, and answers from $GH_CONFIG_DIR/fake/), a git repository with an `origin`
// on github.com (o/n) as the project, on branch feat-x. The stub model calls pr_comment (STUB_TOOL).
// - the switch off: no tool, a post 409 prc_off; on: the tool;
// - a proposal, GET (no key, process or repository id; firstRepo), POST post: the one write argv, the body on stdin
//   only (never in gh.log), data/pr-comment.json remembers the repository (600), the next proposal is not a first one;
// - the request's shape: no expect / a bad one 400 bad_pr_comment, a different hash 409 prc_changed, Origin required
//   (403), JSON only (415);
// - two posts at once (the first one's write sleeps): one write, the other 409 prc_busy, a reject meanwhile 409 prc_busy;
// - outcomes: a write GitHub rate limited (HTTP 429) -> 429, pending again, posted on the next try; HTTP 422 -> failed
//   (prc_gh_refused); HTTP 502 -> unknown (prc_unknown, no Post button left); an answer naming an /issues/ address ->
//   unknown; the repository replaced (another id) -> 409 prc_moved {what: "id"} with no write;
// - a second project holding gh's config folder: 409 gh_unsafe_project, still pending, no gh run;
// - the sandbox cannot reach the route (the proxy refuses loopback); a removed project's repositories are forgotten.
// Run: bun test tests/pr-comment-http.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowedGhArgs } from "../src/github.ts";
import { allowedGhWriteArgs } from "../src/github-write.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, sh, stubTools, tool, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-prc-http-");
const hasGit = !!Bun.which("git");
const FAKE_GH = join(ROOT, "tests", "fixtures", "fake-gh");
const MARK = "PRC-HTTP-MARK-51c2";
const home = join(tmp, "home"), repo = join(tmp, "repo"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
const hostGit = (cwd: string, args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};
/** The fake gh's calls so far (argv only). */
const calls = (): string[][] => (existsSync(join(cfg, "gh.log"))
  ? [...readFileSync(join(cfg, "gh.log"), "latin1").matchAll(/([^\x1e]*)\x1e([^\x1f]*)\x1f/g)].map((m) => m[1]!.split("\0").slice(0, -1).slice(5))
  : []);
/** What the fake gh got on stdin, per write: [PR number, the JSON]. */
const stdins = (): [string, string][] => (existsSync(join(cfg, "gh.stdin"))
  ? [...readFileSync(join(cfg, "gh.stdin"), "utf8").matchAll(/([^\x1e\0]*)\0([^\x1e]*)\x1e/g)].map((m) => [m[1]!, m[2]!])
  : []);
const answer = (name: string, body: string | object | null) => {
  const p = join(cfg, "fake", name);
  if (body === null) rmSync(p, { force: true }); else writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
};
async function until<T>(f: () => Promise<T | undefined | false> | T | undefined | false, ms = 10_000, what = "condition"): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(20);
  }
}

describe.skipIf(!hasGit)("PR comment over HTTP (fake gh)", () => {
  let s: Srv, c: Client, pid = "";
  beforeAll(async () => {
    for (const d of [repo, join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
    writeFileSync(join(repo, "a.txt"), "x\n");
    hostGit(repo, ["init", "-q"]);
    hostGit(repo, ["add", "-A"]);
    hostGit(repo, ["commit", "-qm", "init"]);
    hostGit(repo, ["switch", "-q", "-c", "feat-x"]);
    hostGit(repo, ["remote", "add", "origin", "https://github.com/o/n.git"]);
    s = await startServer({ home, env: { HOME: fakeHome, PIAYN_GH: FAKE_GH, GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: repo });
    pid = String(p.j.project?.id ?? p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); });
  const mk = async () => { const r = await c.post("/api/sessions", { projectId: pid }); expect(r.status).toBe(201); return String(r.j.id); };
  const sw = (on: boolean) => c.post("/api/extensions", { id: "pr-comment", on });
  const propose = async (id: string, args: Record<string, unknown>) => (await tool(c, id, "pr_comment", args));
  const list = async (id: string) => (await c.get(`/api/sessions/${id}/pr-comment`)).j.proposals as any[];
  const act = (id: string, body: unknown) => c.post(`/api/sessions/${id}/pr-comment`, body);
  const offered = async (id: string) => {
    await c.post(`/api/sessions/${id}/messages`, { text: "STUB_TOOLS" });
    const st = await until(async () => { const x = (await c.get(`/api/sessions/${id}/state`)).j; const a = [...(x.items ?? [])].reverse().find((i: any) => i.type === "assistant"); return !x.busy && a?.text?.startsWith("tools=") ? a : undefined; });
    return stubTools(st.text).names;
  };

  test("the switch: off by default (no tool, a post 409 prc_off); on: the tool", async () => {
    const id = await mk();
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "pr-comment")).toEqual({ id: "pr-comment", on: false, default: false, set: false });
    expect(await offered(id)).not.toContain("pr_comment");
    expect((await c.get(`/api/sessions/${id}/pr-comment`)).j).toEqual({ ok: true, enabled: false, proposals: [] });
    expect((await sw(true)).status).toBe(200);
    expect(await offered(id)).toContain("pr_comment");
  }, 30_000);

  test("propose, GET, post: the one write argv, the body on stdin only, the repository remembered; the next is no first one", async () => {
    const id = await mk();
    const t = await propose(id, { body: `Summary of the change. ${MARK}\nDetails: https://example.com/a` });
    expect([t.status, t.prComment]).toEqual(["done", { id: 1, nonce: expect.stringMatching(/^[0-9a-f]{12}$/) }]);
    const [p] = await list(id);
    expect(p).toEqual({
      id: 1, nonce: t.prComment.nonce, repo: "o/n", private: false, number: 7, url: "https://github.com/o/n/pull/7", title: "Fix the parser", body: `Summary of the change. ${MARK}\nDetails: https://example.com/a`,
      hash: expect.stringMatching(/^[0-9a-f]{64}$/), warnings: { links: ["example.com"], mentions: [] }, counts: { links: 1, mentions: 0 }, status: "pending", createdAt: expect.any(Number), masked: false, firstRepo: true,
    });
    expect((await c.get(`/api/sessions/${id}/state`)).j.prComments).toEqual({ pending: 1, rev: 1 });
    // the request's shape
    for (const body of [{ action: "post", id: 1 }, { action: "post", id: 1, expect: "x" }, { action: "post", id: 1, expect: p.hash.toUpperCase() }, { action: "post", id: "1", expect: p.hash }, { action: "delete", id: 1 }, []]) {
      expect(await act(id, body)).toMatchObject({ status: 400, j: { code: "bad_pr_comment" } });
    }
    expect(await act(id, { action: "post", id: 1, expect: "0".repeat(64) })).toMatchObject({ status: 409, j: { code: "prc_changed" } });
    const noOrigin = await fetch(`${s.base}/api/sessions/${id}/pr-comment`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "post", id: 1, expect: p.hash }) });
    expect(noOrigin.status).toBe(403);
    const form = await fetch(`${s.base}/api/sessions/${id}/pr-comment`, { method: "POST", headers: { origin: s.base, "content-type": "text/plain" }, body: JSON.stringify({ action: "post", id: 1, expect: p.hash }) });
    expect(form.status).toBe(415);
    expect(stdins()).toEqual([]);
    // post
    const r = await act(id, { action: "post", id: 1, expect: p.hash });
    expect(r.status).toBe(200);
    expect(r.j.proposal).toMatchObject({ id: 1, status: "posted", commentUrl: "https://github.com/o/n/pull/7#issuecomment-901" });
    expect(stdins()).toEqual([["7", JSON.stringify({ body: p.body })]]);
    const writes = calls().filter((a) => a[1] === "--method");
    expect(writes).toEqual([["api", "--method", "POST", "repos/o/n/issues/7/comments", "--input", "-"]]);
    expect(calls().every((a) => allowedGhArgs(a) || allowedGhWriteArgs(a))).toBe(true);
    expect(readFileSync(join(cfg, "gh.log"), "latin1")).not.toContain(MARK);
    const file = join(home, "data", "pr-comment.json");
    expect([JSON.parse(readFileSync(file, "utf8")).projects[pid].repos.map((x: any) => [x.id, x.name]), statSync(file).mode & 0o777]).toEqual([[[4242, "o/n"]], 0o600]);
    // the transcript's note; a decided one cannot be posted again
    const st = (await c.get(`/api/sessions/${id}/state`)).j;
    expect(st.items.filter((i: any) => i.type === "note" && i.code?.startsWith("prc_")).map((i: any) => i.code)).toEqual(["prc_posted"]);
    expect(await act(id, { action: "post", id: 1, expect: p.hash })).toMatchObject({ status: 409, j: { code: "prc_decided" } });
    // the next proposal to that repository is not a first one
    await propose(id, { body: "A second remark.", pr: "8" });
    expect((await list(id)).map((x) => [x.id, x.number, x.status, x.firstRepo])).toEqual([[1, 7, "posted", false], [2, 8, "pending", false]]);
    expect(JSON.stringify((await c.get(`/api/sessions/${id}/pr-comment`)).j)).not.toMatch(/"key"|"boot"|"repoId"/);
  }, 40_000);

  test("two posts at once: one write, the other 409 prc_busy (a reject too); then posted", async () => {
    const id = await mk();
    await propose(id, { body: "Posted once.", pr: "21" });
    const [p] = await list(id);
    answer("comment-21.sleep", "1");
    const n0 = stdins().length;
    const first = act(id, { action: "post", id: p.id, expect: p.hash });
    await until(async () => (await list(id))[0].status === "posting", 5000, "posting");
    expect(await act(id, { action: "post", id: p.id, expect: p.hash })).toMatchObject({ status: 409, j: { code: "prc_busy" } });
    expect(await act(id, { action: "reject", id: p.id })).toMatchObject({ status: 409, j: { code: "prc_busy" } });
    expect((await first).status).toBe(200);
    answer("comment-21.sleep", null);
    expect(stdins().length).toBe(n0 + 1);
    expect((await list(id))[0].status).toBe("posted");
  }, 30_000);

  test("outcomes: rate limited -> pending again, then posted; 422 -> failed; 502 and an /issues/ address -> unknown; replaced repository -> prc_moved, no write; reject", async () => {
    const id = await mk();
    for (const n of ["31", "32", "33", "34", "35"]) await propose(id, { body: `On PR ${n}.`, pr: n });
    const one = async (n: number) => (await list(id)).find((x) => x.number === n);
    const post = async (n: number) => { const x = (await one(n))!; return act(id, { action: "post", id: x.id, expect: x.hash }); };
    answer("comment-31.fail", "HTTP 429: API rate limit exceeded for user");
    expect(await post(31)).toMatchObject({ status: 429, j: { code: "prc_gh_busy" } });
    expect(await one(31)).toMatchObject({ status: "pending", error: "prc_gh_busy" });
    answer("comment-31.fail", null);
    expect((await post(31)).status).toBe(200);
    expect(await one(31)).toMatchObject({ status: "posted" });
    expect((await one(31))!.error).toBeUndefined();
    answer("comment-32.fail", "HTTP 422: Validation Failed (https://docs.github.com/rest)");
    expect(await post(32)).toMatchObject({ status: 502, j: { code: "prc_gh_refused" } });
    expect(await one(32)).toMatchObject({ status: "failed", error: "prc_gh_refused" });
    answer("comment-33.fail", "HTTP 502: Bad Gateway");
    expect(await post(33)).toMatchObject({ status: 502, j: { code: "prc_unknown" } });
    expect(await one(33)).toMatchObject({ status: "unknown" });
    answer("comment-34", { id: 77, html_url: "https://github.com/o/n/issues/34#issuecomment-77" });
    expect(await post(34)).toMatchObject({ status: 502, j: { code: "prc_unknown" } });
    // the repository replaced by another of the same name: no write
    answer("repo-o_n", { id: 9999, full_name: "o/n", private: false, permissions: { push: true } });
    const n0 = stdins().length;
    expect(await post(35)).toMatchObject({ status: 409, j: { code: "prc_moved", params: { what: "id" } } });
    expect(stdins().length).toBe(n0);
    answer("repo-o_n", null);
    const st = (await c.get(`/api/sessions/${id}/state`)).j;
    expect(st.items.filter((i: any) => i.type === "note" && i.code?.startsWith("prc_")).map((i: any) => i.code)).toEqual(["prc_posted", "prc_failed", "prc_unknown", "prc_unknown", "prc_failed"]);
    // reject: rejected, then decided
    await propose(id, { body: "Not wanted.", pr: "36" });
    const x = (await one(36))!;
    expect((await act(id, { action: "reject", id: x.id })).j.proposal).toMatchObject({ status: "rejected" });
    expect(await act(id, { action: "reject", id: x.id })).toMatchObject({ status: 409, j: { code: "prc_decided" } });
    expect(await act(id, { action: "reject", id: 99 })).toMatchObject({ status: 404, j: { code: "prc_no_such" } });
  }, 60_000);

  test("a second project holding gh's config: 409 gh_unsafe_project, still pending, no gh run", async () => {
    const id = await mk();
    await propose(id, { body: "Guarded.", pr: "42" });
    const g = (await list(id)).find((x) => x.number === 42);
    const q = await c.post("/api/projects", { path: cfg, name: "dotfiles" });
    expect(q.status).toBe(201);
    const qid = String(q.j.project?.id ?? q.j.id);
    const ran = calls().length;
    expect(await act(id, { action: "post", id: g.id, expect: g.hash })).toMatchObject({ status: 409, j: { code: "gh_unsafe_project", params: { project: "dotfiles" } } });
    expect(calls().length).toBe(ran);
    expect((await list(id)).find((x) => x.number === 42)).toMatchObject({ status: "pending", error: "gh_unsafe_project" });
    expect((await c.post(`/api/projects/${qid}/remove`, {})).status).toBe(200);
  }, 40_000);

  test("the sandbox cannot reach the route (the proxy refuses loopback); a removed project's repositories are forgotten", async () => {
    const id = await mk();
    await propose(id, { body: "From the sandbox?", pr: "51" });
    const [p] = await list(id);
    const t = await sh(c, id, `curl -sS -m 5 -o /dev/null -w 'code=%{http_code}' -X POST -H 'content-type: application/json' -H 'origin: ${s.base}' --data '{"action":"post","id":${p.id},"expect":"${p.hash}"}' http://127.0.0.1:${s.port}/api/sessions/${id}/pr-comment; echo " rc=$?"`);
    expect(t.output).not.toContain("code=200");
    expect(t.output).toMatch(/code=(000|403)/);
    expect((await list(id))[0].status).toBe("pending");
    const file = join(home, "data", "pr-comment.json");
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8")).projects)).toContain(pid);
    expect((await c.post(`/api/projects/${pid}/remove`, { sessions: "delete" })).status).toBe(200);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8")).projects)).not.toContain(pid);
    expect(s.log()).not.toContain(MARK);
    expect(s.log()).toMatch(/PR comment \[1\] posted to o\/n#7 \(comment 901, \d+ chars, peer [^)]+\)/);
  }, 40_000);
});
