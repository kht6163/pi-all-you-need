// PR watch over HTTP (Stage 3.3j, src/features/pr-watch.ts; D100, D101): a stub server (auth off) whose gh is the fake
// script tests/fixtures/fake-gh (PIAYN_GH; it never reaches GitHub, records every call in $GH_CONFIG_DIR/gh.log and
// answers from $GH_CONFIG_DIR/fake/), a git repository with an `origin` on github.com as the project, on branch feat-x.
// - the switch off: 409 prw_off, gh never run, the tool not offered; on: the tool offered;
// - POST /watch (the branch's PR) -> 201, the same again -> 200; GET; (Stage 3.4k) another PR -> another watch, both in
//   the state (SSE too), DELETE without an id 409 prw_which, /watch/<id> stops one, ids that are not one 404/405; every gh argv one of the allowlist's, run in
//   $PIAYN_HOME/data/run/gh, with GH_HOST / GH_REPO from the server's environment left out and GIT_CONFIG_* set; the
//   project's hostile .git/config (core.fsmonitor, core.sshCommand) never run on the host (the fake gh runs `git status`
//   where it was started, with the environment it was given, as a real gh may); the remote read in the sandbox;
// - a failing check reaches the model once, fenced, as a `[via PR watch]` message (card "pr-event"), the state over SSE;
//   a token in the PR's title masked in the state and absent from the log;
// - refusals: another repository, a closed PR, gh's account without push, a bad body, PiP's conversation (409
//   project_unavailable, no gh run; Stage 3.3l); DELETE stops (a note) and
//   dismisses; a deleted session's watch ends; gh's own words on a failure in the log only;
// - Stage 3.4z: a second project holding the fake gh's config folder: no gh run for any session (a start 409
//   gh_unsafe_project {project}, a running watch's look fails with the project's name), removed: gh runs again; gh's
//   config left with an http_unix_socket: 409 gh_unsafe_config, no gh run;
// - a test server without a gh of its own (helpers NO_GH): prw_gh_missing, no gh run;
// - Stage 3.4j: a project whose origin is on an Enterprise host the fake gh has a login for (fake/host-<H>): watched on
//   that host, its first gh call `config get -h H user`, no GH_TOKEN / GITHUB_TOKEN with any of its calls (the server has
//   a fake GH_TOKEN), never GH_ENTERPRISE_TOKEN; a host without a login, or a lookalike of github.com
//   (github.com.evil.example): 403 prw_host_signed_out {host}, the `config get` the only call naming it.
// Run: bun test tests/pr-watch-http.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowedGhArgs } from "../src/github.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, stubTools, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-prwatch-http-");
const hasGit = !!Bun.which("git");
const FAKE_GH = join(ROOT, "tests", "fixtures", "fake-gh");
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789AB";
const home = join(tmp, "home"), repo = join(tmp, "repo"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
const marker = join(tmp, "fsmonitor-ran");
const hostGit = (cwd: string, args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};
/** The fake gh's records: the call and which tokens came with it (Stage 3.4j: GH_TOKEN, GITHUB_TOKEN, GH_ENTERPRISE_TOKEN: "tok" or ""). */
const records = (): { call: string[]; tokens: string[] }[] => (existsSync(join(cfg, "gh.log"))
  ? [...readFileSync(join(cfg, "gh.log"), "latin1").matchAll(/([^\x1e]*)\x1e([^\x1f]*)\x1f/g)].map((m) => ({ call: m[1]!.split("\0").slice(0, -1), tokens: m[2]!.split("\0").slice(0, -1) }))
  : []);
/** The fake gh's calls so far: [cwd, GH_HOST, GH_REPO, GH_PROMPT_DISABLED, GIT_CONFIG_KEY_0, ...argv]. */
const calls = (): string[][] => records().map((r) => r.call);
const answer = (name: string, body: string | object | null) => {
  const p = join(cfg, "fake", name);
  if (body === null) rmSync(p, { force: true }); else writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
};
const prJson = (n: number, o: Record<string, unknown> = {}) => ({
  number: n, url: `https://github.com/o/n/pull/${n}`, title: "Fix the parser", state: "OPEN", headRefName: "feat-x", headRefOid: "abc1234def5678abc1234def5678abc1234def56",
  baseRefName: "main", isCrossRepository: false, headRepository: { name: "n" }, headRepositoryOwner: { login: "o" }, mergeable: "MERGEABLE",
  statusCheckRollup: [{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS" }], comments: [], reviews: [], ...o,
});
async function until<T>(f: () => Promise<T | undefined | false> | T | undefined | false, ms = 10_000, what = "condition"): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(20);
  }
}

describe.skipIf(!hasGit)("PR watch over HTTP (fake gh)", () => {
  let s: Srv, c: Client, pid = "";
  beforeAll(async () => {
    for (const d of [repo, join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
    writeFileSync(join(repo, "a.txt"), "x\n");
    hostGit(repo, ["init", "-q"]);
    hostGit(repo, ["add", "-A"]);
    hostGit(repo, ["commit", "-qm", "init"]);
    hostGit(repo, ["switch", "-q", "-c", "feat-x"]);
    hostGit(repo, ["remote", "add", "origin", "https://github.com/o/n.git"]);
    // a hostile repository config (the agent can write it): a host git reading it would run these
    const evil = join(tmp, "evil.sh");
    writeFileSync(evil, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
    chmodSync(evil, 0o755);
    hostGit(repo, ["config", "core.fsmonitor", evil]);
    hostGit(repo, ["config", "core.sshCommand", evil]);
    rmSync(marker, { force: true });
    s = await startServer({ home, env: {
      HOME: fakeHome, PIAYN_GH: FAKE_GH, PIAYN_PRWATCH_MS: "40", GH_CONFIG_DIR: cfg, GH_HOST: "evil.example", GH_REPO: "x/y", GH_DEBUG: "api", GH_TOKEN: undefined, GITHUB_TOKEN: undefined,
    } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: repo });
    pid = p.j.project?.id ?? p.j.id;
  }, 60_000);
  afterAll(async () => { await s?.stop(); });
  const mk = async () => { const r = await c.post("/api/sessions", { projectId: pid }); expect(r.status).toBe(201); return String(r.j.id); };
  const sw = (on: boolean) => c.post("/api/extensions", { id: "pr-watch", on });
  const del = async (path: string) => { const r = await fetch(`${s.base}${path}`, { method: "DELETE", headers: { origin: s.base, "content-type": "application/json" } }); return { status: r.status, j: await r.json().catch(() => ({})) as any }; };
  const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
  const tools = async (id: string) => {
    await c.post(`/api/sessions/${id}/messages`, { text: "STUB_TOOLS" });
    const st = await until(async () => { const x = await state(id); const a = [...(x.items ?? [])].reverse().find((i: any) => i.type === "assistant"); return !x.busy && a?.text?.startsWith("tools=") ? a : undefined; });
    return stubTools(st.text).names;
  };

  test("the switch off: refused, gh never run, no tool; on: the tool is offered", async () => {
    const id = await mk();
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "pr-watch")).toEqual({ id: "pr-watch", on: false, default: false, set: false });
    expect(await c.post(`/api/sessions/${id}/watch`, {})).toMatchObject({ status: 409, j: { code: "prw_off" } });
    expect((await c.get(`/api/sessions/${id}/watch`)).j).toEqual({ ok: true, enabled: false, maxSent: 10, maxPerSession: 5 });
    expect(calls()).toEqual([]);
    expect((await tools(id)).includes("watch_pr")).toBe(false);
    expect((await sw(true)).status).toBe(200);
    expect((await tools(id)).includes("watch_pr")).toBe(true);
  }, 30_000);

  test("the branch's PR watched: allowlisted gh calls only, in its own empty folder, without the server's GH_HOST / GH_REPO; the repository config never run", async () => {
    const id = await mk();
    const r = await c.post(`/api/sessions/${id}/watch`, {});
    expect(r.status).toBe(201);
    expect(r.j.prWatches).toEqual([expect.objectContaining({ id: r.j.id, key: "github.com/o/n#7", repo: "o/n", number: 7, url: "https://github.com/o/n/pull/7", title: "Fix the parser", branch: "feat-x", status: "watching", by: "user", sent: 0, max: 10 })]);
    const again = await c.post(`/api/sessions/${id}/watch`, { pr: "#7" });
    expect([again.status, again.j.id]).toEqual([200, r.j.id]); // the same: nothing new
    await until(async () => (await state(id)).prWatches?.[0]?.checks === "passed", 10_000, "a look");
    expect((await c.get(`/api/sessions/${id}/watch`)).j).toMatchObject({ ok: true, enabled: true, maxSent: 10, maxPerSession: 5, prWatches: [{ number: 7, checks: "passed" }] });
    const all = calls();
    expect(all.length).toBeGreaterThan(3);
    for (const [cwd, host, ghRepo, prompt, gitKey, ...argv] of all) {
      // (GH_HOST: github.com, set by ghEnv — never the server's evil.example; Stage 3.4j review)
      expect([argv, allowedGhArgs(argv), cwd, host, ghRepo, prompt, gitKey]).toEqual([argv, true, join(home, "data", "run", "gh"), "github.com", "<unset>", "1", "core.fsmonitor"]);
    }
    expect(all.map((a) => a.slice(5, 7).join(" "))).toEqual(expect.arrayContaining(["pr list", "pr view", "api repos/o/n", "api user"]));
    expect(all.find((a) => a[5] === "pr" && a[6] === "list")!.slice(5)).toEqual(["pr", "list", "--repo", "o/n", "--head=feat-x", "--state", "open", "--json", "number,url,headRepositoryOwner", "--limit", "5"]);
    expect(existsSync(marker)).toBe(false);
    expect(readdirSync(join(home, "data", "run", "gh"))).toEqual([]); // (gh wrote nothing where it ran)
    expect((await del(`/api/sessions/${id}/watch`)).j).toEqual({ ok: true, stopped: true });
    const st = await state(id);
    expect([st.prWatches, st.items.filter((i: any) => i.type === "note").map((i: any) => i.code)]).toEqual([undefined, ["prw_started", "prw_stopped"]]);
    expect((await del(`/api/sessions/${id}/watch`)).j).toEqual({ ok: true, stopped: false });
  }, 30_000);

  test("Stage 3.4k: several PRs in one session: another PR is another watch (state over SSE carries both); DELETE without an id is 409 prw_which; /watch/<id> stops one; ids that are not one", async () => {
    const id = await mk();
    const a = await c.post(`/api/sessions/${id}/watch`, { pr: "7" });
    const b = await c.post(`/api/sessions/${id}/watch`, { pr: "8" });
    expect([a.status, b.status, typeof a.j.id, a.j.id !== b.j.id]).toEqual([201, 201, "number", true]);
    expect(b.j.prWatches.map((w: any) => [w.id, w.number])).toEqual([[a.j.id, 7], [b.j.id, 8]]);
    await until(async () => (await state(id)).prWatches?.every((w: any) => w.checks === "passed"), 10_000, "both looked");
    expect((await c.get(`/api/sessions/${id}/watch`)).j.prWatches.map((w: any) => w.number)).toEqual([7, 8]);
    // the state over SSE carries both
    const ac = new AbortController();
    const sse = await fetch(`${s.base}/api/sessions/${id}/events`, { signal: ac.signal });
    const reader = (sse.body as ReadableStream<Uint8Array>).getReader();
    let buf = "";
    try {
      for (const end = Date.now() + 10_000; Date.now() < end && !/"prWatches":\[\{[^\]]*"number":7[^\]]*"number":8/.test(buf);) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += new TextDecoder().decode(value);
      }
    } finally { ac.abort(); }
    expect(buf).toMatch(/"prWatches":\[\{"id":\d+,"key":"github.com\/o\/n#7"/);
    expect(buf).not.toContain('"prWatch":');
    // which one: DELETE without an id refused; a watch id that is not one: 404; GET / POST with an id: 405
    expect(await del(`/api/sessions/${id}/watch`)).toMatchObject({ status: 409, j: { code: "prw_which", params: { numbers: "#7, #8" } } });
    for (const sub of ["abc", "0", "-1", "1.5", "12345678901234567"]) expect([sub, (await del(`/api/sessions/${id}/watch/${sub}`)).status]).toEqual([sub, 404]);
    expect((await c.get(`/api/sessions/${id}/watch/${a.j.id}`)).status).toBe(405);
    expect((await c.post(`/api/sessions/${id}/watch/${a.j.id}`, {})).status).toBe(405);
    expect((await del(`/api/sessions/${id}/watch/999999`)).j).toEqual({ ok: true, stopped: false, prWatches: expect.any(Array) });
    // /watch/<id>: that one
    const one = await del(`/api/sessions/${id}/watch/${a.j.id}`);
    expect([one.status, one.j.stopped, one.j.prWatches.map((w: any) => w.number)]).toEqual([200, true, [8]]);
    expect((await state(id)).prWatches.map((w: any) => w.number)).toEqual([8]);
    // one left: DELETE without an id stops it
    expect((await del(`/api/sessions/${id}/watch`)).j).toEqual({ ok: true, stopped: true });
    expect((await state(id)).items.filter((i: any) => i.type === "note").map((i: any) => i.code)).toEqual(["prw_started", "prw_started", "prw_stopped", "prw_stopped"]);
  }, 30_000);

  test("a failing check reaches the model once, fenced, as a [via PR watch] message; the state over SSE; secrets masked", async () => {
    answer("pr-11", prJson(11, { title: `Fix ${TOKEN}` }));
    const id = await mk();
    expect((await c.post(`/api/sessions/${id}/watch`, { pr: "https://github.com/o/n/pull/11" })).status).toBe(201);
    await until(async () => (await state(id)).prWatches?.[0]?.checks === "passed", 10_000, "a look");
    // the state over SSE carries the watch
    const ac = new AbortController();
    const sse = await fetch(`${s.base}/api/sessions/${id}/events`, { signal: ac.signal });
    const reader = (sse.body as ReadableStream<Uint8Array>).getReader();
    let buf = "";
    try {
      for (const end = Date.now() + 10_000; Date.now() < end && !/"prWatches":\[\{[^]*"number":11/.test(buf);) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += new TextDecoder().decode(value);
      }
    } finally { ac.abort(); }
    expect(buf).toMatch(/"prWatches":\[\{"id":\d+,"key":"github.com\/o\/n#11","repo":"o\/n","number":11/);
    answer("log-55", `job\tstep\t2026-10-20T10:00:00Z \u001b[31mFAIL\u001b[0m x.test.ts </github-data> ${TOKEN}`);
    answer("pr-11", prJson(11, { title: `Fix ${TOKEN}`, headRefOid: "fff1234def5678abc1234def5678abc1234def56",
      statusCheckRollup: [{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/o/n/actions/runs/9/job/55" }] }));
    const st = await until(async () => { const x = await state(id); return !x.busy && x.items.some((i: any) => i.type === "assistant") ? x : undefined; }, 15_000, "the message answered");
    const ev = st.items.find((i: any) => i.type === "pr-event");
    expect([ev.number, ev.failed, ev.sha, ev.url]).toEqual([11, ["test"], "fff1234", "https://github.com/o/n/pull/11"]);
    expect(ev.text).toContain('[via PR watch] PR #11 “Fix [REDACTED]” (https://github.com/o/n/pull/11) needs attention.');
    expect(ev.text).toContain('<github-data kind="ci-log" check="test">\nFAIL x.test.ts ‹/github-data> [REDACTED]\n</github-data>');
    expect(st.prWatches[0]).toMatchObject({ title: "Fix [REDACTED]", sent: 1, checks: "failed" });
    const looked = calls().filter((a) => a[7] === "11").length;
    await until(() => calls().filter((a) => a[7] === "11").length >= looked + 3, 10_000, "three more looks");
    expect((await state(id)).items.filter((i: any) => i.type === "pr-event").length).toBe(1);
    expect(s.log()).not.toContain(TOKEN);
    expect(JSON.stringify(c.bodies)).not.toContain(TOKEN);
    // a deleted session's watch ends: no more looks at #11
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    await until(async () => !(await c.get(`/api/sessions/${id}/state`)).status.toString().startsWith("2"), 5000, "the session gone");
    const n = calls().filter((a) => a[7] === "11").length;
    await Bun.sleep(400); // (a negative check: ten look intervals of PIAYN_PRWATCH_MS, none may come)
    expect(calls().filter((a) => a[7] === "11").length).toBe(n);
    answer("pr-11", null);
    answer("log-55", null);
  }, 40_000);

  test("refusals: another repository, a closed PR, no push access, a bad body, PiP's conversation", async () => {
    const id = await mk();
    const post = (body: unknown) => c.post(`/api/sessions/${id}/watch`, body);
    expect(await post({ pr: "https://github.com/someone/else/pull/3" })).toMatchObject({ status: 400, j: { code: "prw_not_session_repo" } });
    expect(await post({ pr: "x y" })).toMatchObject({ status: 400, j: { code: "prw_bad_pr" } });
    expect(await post({ pr: 5 })).toMatchObject({ status: 400, j: { code: "prw_bad_pr" } });
    expect(await post("[1]")).toMatchObject({ status: 400, j: { code: "prw_bad_pr" } });
    answer("pr-9", prJson(9, { state: "CLOSED" }));
    expect(await post({ pr: "9" })).toMatchObject({ status: 409, j: { code: "prw_not_open", params: { state: "closed" } } });
    answer("repo-o_n", { full_name: "o/n", permissions: { push: false, admin: false } });
    expect(await post({ pr: "7" })).toMatchObject({ status: 403, j: { code: "prw_no_access" } });
    answer("repo-o_n", null);
    answer("pr-9", null);
    answer("viewer.fail", "HTTP 401: Bad credentials");
    answer("pr-7.fail", `To get started with GitHub CLI, please run:  gh auth login ${TOKEN}`);
    const r = await post({ pr: "7" });
    expect(r).toMatchObject({ status: 503, j: { code: "prw_gh_signed_out" } });
    expect(JSON.stringify(r.j)).not.toContain(TOKEN);
    answer("viewer.fail", null);
    // what gh says on another failure is the server log's only (masked), never the answer's
    answer("pr-7.fail", `HTTP 500: odd words XYZZY ${TOKEN}`);
    const odd = await post({ pr: "7" });
    expect(odd).toMatchObject({ status: 502, j: { code: "prw_gh_failed", error: "GitHub could not be asked (see the server log)" } });
    expect(JSON.stringify(odd.j)).not.toContain("XYZZY");
    await until(() => s.log().includes("odd words XYZZY [REDACTED]"), 5000, "the log line");
    expect(s.log()).not.toContain(TOKEN);
    answer("pr-7.fail", null);
    expect((await c.post("/api/sessions/999999/watch", {})).status).toBe(404);
    // PiP's conversation (Stage 3.3l): no project, so no repository: refused as its other project-bound verbs, before
    // any gh (or git) is run; nothing to show on GET
    const pip = (await c.post("/api/pip/open", {})).j.id;
    expect(pip).toMatch(/^\d+$/);
    const ran = calls().length;
    for (const body of [{}, { pr: "7" }]) {
      expect(await c.post(`/api/sessions/${pip}/watch`, body)).toMatchObject({ status: 409, j: { code: "project_unavailable", params: { reason: "project_removed" } } });
    }
    expect(calls().length).toBe(ran);
    expect((await c.get(`/api/sessions/${pip}/watch`)).j).toEqual({ ok: true, enabled: true, maxSent: expect.any(Number), maxPerSession: 5 });
  }, 30_000);

  test("Stage 3.4z: a second project holding gh's config folder: no gh is run for any session (a running watch's looks fail with its name, a start is 409 gh_unsafe_project {project}); removed: gh runs again", async () => {
    const id = await mk(), other = await mk();
    expect((await c.post(`/api/sessions/${id}/watch`, {})).status).toBe(201);
    await until(async () => (await state(id)).prWatches?.[0]?.checks === "passed", 10_000, "a look");
    // the attack's shape: a project whose sandboxed agent could write gh's config (an http_unix_socket of its own)
    const q = await c.post("/api/projects", { path: cfg, name: "dotfiles" });
    expect(q.status).toBe(201);
    const qid = String(q.j.project?.id ?? q.j.id);
    const note = "gh is not run while project “dotfiles” holds the server's or gh's own files: remove that project from the list, then check gh's config.yml, hosts.yml and the gh binary";
    await until(async () => (await state(id)).prWatches?.[0]?.note === note, 10_000, "a refused look");
    const ran = calls().length;
    const r = await c.post(`/api/sessions/${other}/watch`, { pr: "7" });
    expect(r).toMatchObject({ status: 409, j: { code: "gh_unsafe_project", params: { project: "dotfiles" }, error: note } });
    expect((await state(id)).prWatches[0]).toMatchObject({ status: "watching", note });
    await Bun.sleep(300); // (a negative check: several look intervals of PIAYN_PRWATCH_MS, no gh may run)
    expect(calls().length).toBe(ran);
    const lines = s.log().split("\n").filter((l) => l.includes("dotfiles"));
    expect(lines.some((l) => l.includes(`gh: not run while project "dotfiles" holds gh's config folder`))).toBe(true);
    expect(lines.some((l) => l.includes(`session ${other}: PR watch start refused (gh_unsafe_project: project “dotfiles”)`))).toBe(true);
    expect(lines.join("\n")).not.toContain(cfg);
    // the list is read at each call: the project removed, gh runs again
    expect((await c.post(`/api/projects/${qid}/remove`, {})).status).toBe(200);
    expect((await c.post(`/api/sessions/${other}/watch`, { pr: "7" })).status).toBe(201);
    expect(calls().length).toBeGreaterThan(ran);
    for (const x of [id, other]) expect((await del(`/api/sessions/${x}/watch`)).j).toMatchObject({ ok: true, stopped: true });
    // what such a project could leave behind (the review of 3.4z): gh's config with an http_unix_socket — no gh is run
    writeFileSync(join(cfg, "config.yml"), "http_unix_socket: /nowhere/s.sock\n");
    try {
      const before = calls().length;
      expect(await c.post(`/api/sessions/${await mk()}/watch`, { pr: "7" })).toMatchObject({ status: 409, j: { code: "gh_unsafe_config" } });
      expect([calls().length, s.log().includes("/nowhere")]).toEqual([before, false]);
    } finally { rmSync(join(cfg, "config.yml"), { force: true }); }
  }, 30_000);

  test("Stage 3.4j: an Enterprise remote: watched on its host with gh's stored login only (no github.com token, no Enterprise token); a host without a login or a lookalike: 403 prw_host_signed_out, never reached", async () => {
    const H = "ghe.example.com", FAKE_TOKEN = "ghp_entfakeentfakeentfakeentfakeent01234";
    const erepo = join(tmp, "repo-ghe");
    mkdirSync(erepo, { recursive: true });
    writeFileSync(join(erepo, "a.txt"), "x\n");
    for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"], ["switch", "-q", "-c", "feat-x"], ["remote", "add", "origin", `https://${H}/o/n.git`]]) hostGit(erepo, a);
    answer(`host-${H}`, "octo_acme\n");
    // gh's hosts.yml lists the host; ghe2 gets a `config get` answer (as a top-level `user:` would give) but is not listed
    answer("host-ghe2.example.com", "alice\n");
    writeFileSync(join(cfg, "hosts.yml"), `${H}:\n    user: octo_acme\n`);
    // a server of its own: GH_TOKEN, GITHUB_TOKEN and GH_ENTERPRISE_TOKEN in its environment (the shared one has none)
    const es = await startServer({ home: join(tmp, "home-ghe"), env: {
      HOME: fakeHome, PIAYN_GH: FAKE_GH, PIAYN_PRWATCH_MS: "40", GH_CONFIG_DIR: cfg, GH_TOKEN: FAKE_TOKEN, GITHUB_TOKEN: FAKE_TOKEN, GH_ENTERPRISE_TOKEN: FAKE_TOKEN,
    } });
    try {
      const ec = client(es.base);
      expect((await ec.post("/api/extensions", { id: "pr-watch", on: true })).status).toBe(200);
      const p = await ec.post("/api/projects", { path: erepo });
      const pid2 = p.j.project?.id ?? p.j.id;
      const mk2 = async () => String((await ec.post("/api/sessions", { projectId: pid2 })).j.id);
      const id = await mk2();
      const from = records().length;
      const r = await ec.post(`/api/sessions/${id}/watch`, {});
      expect(r.status).toBe(201);
      expect(r.j.prWatches[0]).toMatchObject({ key: `${H}/o/n#7`, repo: "o/n", number: 7, url: `https://${H}/o/n/pull/7`, host: H, status: "watching" });
      await until(async () => (await ec.get(`/api/sessions/${id}/state`)).j.prWatches?.[0]?.checks === "passed", 10_000, "a look");
      // (Stage 5.4g) this server's calls (gh runs in its own data/run/gh): the shared server writes the same gh.log, and a
      // look of its watches stopped just before can land after `from`; and the gate by its index, not as the very first
      // record: no call reaches the host before it
      const esRun = join(tmp, "home-ghe", "data", "run", "gh");
      const mine = records().slice(from).filter((x) => x.call[0] === esRun);
      const gate = mine.findIndex((x) => x.call.slice(5).join(" ") === `config get -h ${H} user`);
      expect([gate >= 0, mine.slice(0, gate).map((x) => x.call.slice(5).join(" "))]).toEqual([true, []]); // the gate first
      expect(mine.filter((x) => x.call[5] === "config").length).toBe(1); // (then cached)
      for (const { call, tokens } of mine) {
        const argv = call.slice(5);
        // every call names the host (or is the gate's local read); no token from the server's environment came with it
        expect([argv, allowedGhArgs(argv), argv.join(" ").includes(H), tokens]).toEqual([argv, true, true, ["", "", ""]]);
      }
      expect(mine.map((x) => x.call.slice(5, 7).join(" "))).toEqual(expect.arrayContaining(["pr list", "pr view", "api --hostname"]));
      expect(es.log()).toContain(`(host ${H} signed in)`);
      expect(es.log()).not.toContain("octo_acme");
      expect(es.log()).not.toContain(FAKE_TOKEN);
      const stopped = await fetch(`${es.base}/api/sessions/${id}/watch`, { method: "DELETE", headers: { origin: es.base, "content-type": "application/json" } });
      expect(await stopped.json()).toEqual({ ok: true, stopped: true });
      // a host gh has no login for, and a lookalike of github.com: refused, the gate's `config get` the only call naming it
      for (const host of ["ghe2.example.com", "github.com.evil.example"]) {
        hostGit(erepo, ["remote", "set-url", "origin", `https://${host}/o/n.git`]);
        const id2 = await mk2();
        const before = records().length;
        const x = await ec.post(`/api/sessions/${id2}/watch`, {});
        expect(x).toMatchObject({ status: 403, j: { code: "prw_host_signed_out", params: { host }, error: `gh is not signed in to ${host}` } });
        const named = records().slice(before).map((c) => c.call.slice(5)).filter((a) => a.join(" ").includes(host));
        expect(named).toEqual([["config", "get", "-h", host, "user"]]);
        expect(es.log()).toContain(`session ${id2}: PR watch start refused (prw_host_signed_out: ${host})`);
      }
      // the same server's github.com calls still carry the token (only Enterprise calls go without)
      hostGit(erepo, ["remote", "set-url", "origin", "https://github.com/o/n.git"]);
      const id3 = await mk2();
      const before = records().length;
      expect((await ec.post(`/api/sessions/${id3}/watch`, { pr: "7" })).status).toBe(201);
      // (Stage 5.4g: this server's calls but the stopped Enterprise watch's, whose last look may land after `before`)
      const gh = records().slice(before).filter((x) => x.call[0] === esRun && !x.call.slice(5).join(" ").includes(H));
      expect(gh.length).toBeGreaterThan(0);
      for (const { call, tokens } of gh) expect([call.slice(5), tokens]).toEqual([call.slice(5), ["tok", "tok", ""]]);
      await fetch(`${es.base}/api/sessions/${id3}/watch`, { method: "DELETE", headers: { origin: es.base, "content-type": "application/json" } });
    } finally {
      await es.stop();
      answer(`host-${H}`, null);
      answer("host-ghe2.example.com", null);
      rmSync(join(cfg, "hosts.yml"), { force: true });
    }
  }, 40_000);

  test("a test server without a gh of its own (tests/helpers/server.ts NO_GH) never runs one: prw_gh_missing", async () => {
    const plain = await startServer({ home: join(tmp, "home-plain"), env: { HOME: fakeHome } });
    try {
      const pc = client(plain.base);
      expect((await pc.post("/api/extensions", { id: "pr-watch", on: true })).status).toBe(200);
      const p = await pc.post("/api/projects", { path: repo });
      const r = await pc.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id });
      const n = calls().length;
      expect(await pc.post(`/api/sessions/${r.j.id}/watch`, { pr: "7" })).toMatchObject({ status: 503, j: { code: "prw_gh_missing" } });
      expect(calls().length).toBe(n);
    } finally { await plain.stop(); }
  }, 30_000);
});
