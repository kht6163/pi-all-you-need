// Push over HTTP (Stage 3.5e, D116; src/features/push.ts over src/push.ts and src/git-host.ts; design push.md §5.1,
// §8.3): a stub server (auth off) whose gh is the fake script tests/fixtures/fake-gh (PIAYN_GH: GitHub's view of the
// repository and git's credential helper; it never reaches GitHub) and whose push remote is a loopback git-http-backend
// in this test process (PIAYN_PUSH_REMOTE names its port; tests/helpers/git-remote.ts): nothing reaches the
// network, and every push lands in a test folder. The project is a clone of the remote's main (origin named as GitHub's
// acme/api), on branch feat.
// - the switch off by default (GET says so, a preview 409 push_off), the start log line naming the test remote; the
//   request's shape (400 bad_push, Origin 403, JSON 415, 2 KB 413);
// - a first target: stage "target" with no request to the remote, the name typed (wrong: 400 push_retype), ready, the
//   push lands exactly the previewed commit, the transcript note, the log line with the peer and without the token,
//   data/push.json; a cancel; a second push as a fast-forward with no target check; two pushes with one token (one
//   lands, the twin 409 push_running); a cancel with the switch off still drops the mirror's refs;
// - the request's signal (review B3): a preview whose remote hangs, aborted by the browser, kills the host git's group
//   (its pgid file goes, and the .seen the lifeline wrote while it ran: waited for first — Stage 10.5e c2, what loaded
//   lanes hit by chance); the handler has no idle timeout (a source pin: no 70 s wait); the switch runs on macOS too;
// - PiP's conversation 409 project_unavailable, a subagent's session (GET refused, POST 409 push_subagent), a busy
//   session 409 push_busy;
// - a removed project's mirrors and record go; the start sweep (an unknown project's mirror and data/push/tmp go, none
//   when the project list cannot be read); the server's one gh runner (a source pin: PR watch's budget);
// - (Stage 6.5j, D354) projects that hold gh's config folder and $PIAYN_HOME (with its data/push) no longer stop a push;
//   gh's config with an http_unix_socket still does (409 gh_unsafe_config).
// Run: bun test tests/push-http.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { fileNode, namesIn } from "./helpers/fn-ast.ts";
import { callSites, keysOf, lit, propOf, shape } from "./helpers/ts-calls.ts";
import { poll } from "./helpers/poll.ts";
import { branchOf, gitHttpRemote, gitIn, headOf, HTTP_BACKEND, FAKE_GH_TOKEN, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, tool, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-push-http-");
const FAKE_GH = join(ROOT, "tests", "fixtures", "fake-gh");
const home = join(tmp, "home"), repo = join(tmp, "repo"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
/** The host git groups' pgid files push left (data/run/pgids/push-<pid>). */
const pgidFiles = () => { try { return readdirSync(join(home, "data", "run", "pgids")).filter((f) => f.startsWith("push-")); } catch { return []; } };

describe("the route's source", () => {
  test("a preview and a push have no idle timeout and run on the request's signal (review B3); the server's one gh runner (PR watch's budget)", async () => {
    // (Stage 11.7b, D585: the route's calls as the parser reads them)
    const routes = callSites("src/features/push.ts").filter((c) => c.callee === "sessionRoute" && lit(c.args[0]) === "push");
    expect(routes.length).toBe(1);
    const handler = callSites(routes[0]!.args[2]!);
    const timeouts = handler.filter((c) => c.callee === "srv.timeout");
    expect(timeouts.map((c) => c.args.map((a) => shape(a)))).toEqual([["req", "0"]]);
    const guard = timeouts[0]!.node.parent.parent; // (the call's statement, then the if around it)
    // its if: body.action === "preview" || body.action === "push"
    const either = ts.isIfStatement(guard) && ts.isBinaryExpression(guard.expression) && guard.expression.operatorToken.kind === ts.SyntaxKind.BarBarToken ? [guard.expression.left, guard.expression.right] : [];
    expect(either.map((s) => ts.isBinaryExpression(s) && s.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && shape(s.left) === "body.action" && lit(s.right))).toEqual(["preview", "push"]);
    const requests = handler.filter((c) => c.callee === "push.request");
    expect(requests.map((c) => [shape(c.args[0]), shape(c.args[1]), shape(propOf(c.args[2], "signal")), keysOf(c.args[2]).includes("peer")])).toEqual([["cid", "body", "req.signal", true]]);
    // the gh checks and the read runner are the server's (githubRunners): push makes no runner or checks of its own
    const used = namesIn(fileNode("src/features/push.ts"));
    expect(["createGhRunner", "createGhChecks", "githubRunners"].filter((n) => used.has(n))).toEqual([]);
    // (Stage 8.9b, D439: that push hands on the server's gh — checks and runner — is the line above plus server.ts's
    // `gh: ghRunners` below; the checks at run time: "Stage 6.5j (D354): … gh's config with an http_unix_socket still does" below)
    const server = callSites("src/server.ts");
    expect(server.filter((c) => c.callee === "registerPushRoutes").map((c) => shape(propOf(c.args[0], "gh")))).toStrictEqual(["ghRunners"]);
    expect(server.filter((c) => c.callee === "prWatchOptions").map((c) => shape(propOf(c.args[0], "gh")))).toStrictEqual(["ghRunners.gh"]);
    // the switch: order 37, off by default (run: the module registers it when loaded)
    const { PUSH_EXTENSION } = await import("../src/features/push.ts");
    const { extensions } = await import("../src/features/extensions.ts");
    expect(extensions.get(PUSH_EXTENSION)).toMatchObject({ order: 37, default: false });
  });
  test("(Stage 10.5e c2, D520) the push switch runs on macOS: turned on there (it was 409 platform_unsupported, Stage 10.5c)", async () => {
    await import("../src/features/push.ts");
    const ext = await import("../src/features/extensions.ts");
    expect(ext.extensions.get("push")).toEqual({ id: "push", order: 37, default: false });
    const mac = ext.extensionSettings({ file: join(tmp, "ext-mac.json"), os: "darwin" });
    expect(mac.set("push", true).on).toBe(true);
    expect(mac.list().find((v) => v.id === "push")).toEqual({ id: "push", on: true, default: false, set: true });
  });
});

describe.skipIf(!HTTP_BACKEND)("push over HTTP (fake gh, loopback git-http-backend)", () => {
  let s: Srv, c: Client, remote: GitHttpRemote, pid = "";
  const env = () => ({ HOME: fakeHome, PIAYN_GH: FAKE_GH, GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined, PIAYN_PUSH_REMOTE: `http://127.0.0.1:${remote.port}/` });
  beforeAll(async () => {
    for (const d of [repo, join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
    remote = gitHttpRemote(join(tmp, "remote"));
    remote.repo("acme/api");
    gitIn(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "README"), "api\n");
    gitIn(repo, ["add", "README"]);
    gitIn(repo, ["commit", "-qm", "base"]);
    gitIn(repo, ["push", "-q", remote.path("acme/api"), "main"]);
    gitIn(repo, ["remote", "add", "origin", "https://github.com/acme/api.git"]);
    gitIn(repo, ["checkout", "-qb", "feat"]);
    s = await startServer({ home, env: env() });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: repo });
    pid = String(p.j.project?.id ?? p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });
  const mk = async () => { const r = await c.post("/api/sessions", { projectId: pid }); expect(r.status).toBe(201); return String(r.j.id); };
  const sw = (on: boolean) => c.post("/api/extensions", { id: "push", on });
  const act = (id: string, body: unknown) => c.post(`/api/sessions/${id}/push`, body);
  /** A commit on the project's branch (no request is in flight: gitIn blocks this process, the remote's too). */
  const commit = (file: string, text: string) => {
    writeFileSync(join(repo, file), text);
    gitIn(repo, ["add", "--", file]);
    gitIn(repo, ["commit", "-qm", `add ${file}`]);
    return headOf(repo); // (Stage 10.6ax: the branch's ref file; git rev-parse HEAD when it is not one)
  };
  const remoteHead = (b: string) => branchOf(remote.path("acme/api"), b); // (Stage 10.6ax: its ref file, else git)

  test("the switch off by default; the start names the test remote; the request's shape", async () => {
    const id = await mk();
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "push")).toEqual({ id: "push", on: false, default: false, set: false });
    expect((await c.get(`/api/sessions/${id}/push`)).j).toEqual({ ok: true, enabled: false });
    expect(await act(id, { action: "preview" })).toMatchObject({ status: 409, j: { code: "push_off" } });
    await waitLog(s, `push: pushes go to http://127.0.0.1:${remote.port}/ (tests only: PIAYN_PUSH_REMOTE) instead of GitHub`);
    expect((await sw(true)).status).toBe(200);
    expect((await c.get(`/api/sessions/${id}/push`)).j).toEqual({ ok: true, enabled: true });
    expect((await act(id, "x")).status).toBe(400); // (not JSON)
    for (const bad of [[], { action: "nope" }, { action: "push" }, { action: "push", token: "t", sha: "zz" }, { action: "cancel" }, { action: "preview", remote: "fork" }, { action: "push", token: "t", sha: "a".repeat(40), acks: ["all"] }]) {
      expect([bad, await act(id, bad)]).toMatchObject([bad, { status: 400, j: { code: "bad_push" } }]);
    }
    expect((await c.post(`/api/sessions/${id}/push`, { action: "preview" }, { "content-type": "application/json" })).status).toBe(403); // no Origin
    expect((await c.post(`/api/sessions/${id}/push`, "x", { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
    expect((await act(id, { action: "cancel", token: "x".repeat(3000) })).status).toBe(413);
    expect((await act(id, { action: "cancel", token: "nope" })).j).toEqual({ ok: true, cancelled: false });
    expect((await c.get("/api/sessions/999999/push")).status).toBe(404);
  });

  test("a first target: no host git before the name is typed; ready; the push lands the previewed commit; note, log, record; a cancel; a fast-forward", async () => {
    const id = await mk();
    const sha = commit("a.txt", "one\n");
    const asked = remote.requests.length;
    const t1 = await act(id, { action: "preview" });
    expect(t1).toMatchObject({ status: 200, j: { preview: { stage: "target", repo: "acme/api", private: false, target: "first", needs: { retype: "repo", acks: [] } } } });
    expect(remote.requests.length).toBe(asked); // (review B1 (c): nothing fetched for a target nobody confirmed)
    expect(pgidFiles()).toEqual([]);
    expect(await act(id, { action: "preview", token: t1.j.preview.token, retype: "acme/other" })).toMatchObject({ status: 400, j: { code: "push_retype" } });
    const r = await act(id, { action: "preview", token: t1.j.preview.token, retype: "ACME/api" });
    expect(r.status).toBe(200);
    const pv = r.j.preview;
    expect(pv).toMatchObject({ stage: "ready", repo: "acme/api", remote: "origin", remotes: ["origin"], defaultBranch: "main", branch: "feat", sha, newBranch: true, target: "first", ahead: 1, more: 0,
      diffstat: { files: 1, added: 1, removed: 0 }, warnings: [], needs: { acks: [] } });
    expect(pv.commits).toEqual([{ sha7: sha.slice(0, 7), subject: "add a.txt", author: "A U Thor", authorEmail: "author@example.com", committer: "C O Mitter", committerEmail: "committer@example.com" }]);
    // a commit after the preview is not pushed: the previewed one is
    const later = commit("b.txt", "two\n");
    const done = await act(id, { action: "push", token: pv.token, sha, acks: [] });
    expect(done).toMatchObject({ status: 200, j: { ok: true, pushed: { repo: "acme/api", branch: "feat", sha, newBranch: true, compareUrl: "https://github.com/acme/api/compare/main...feat" } } });
    expect(remoteHead("feat")).toBe(sha);
    // the transcript's note (the model's [note] too), the log line with the peer and never the token, the record
    const st = await poll("the push note", async () => { const x = (await c.get(`/api/sessions/${id}/state`)).j; return x.items?.find((i: any) => i.type === "note" && i.code === "push_done") ? x : undefined; }, { ms: 10_000 });
    expect(st.items.find((i: any) => i.code === "push_done")).toMatchObject({ params: { repo: "acme/api", branch: "feat", sha7: sha.slice(0, 7), count: 1, kind: "new" } });
    await waitLog(s, `session ${id}: pushed ${sha.slice(0, 7)} to acme/api:feat (1 commit, new branch) from 127.0.0.1`);
    expect(s.log()).not.toContain(FAKE_GH_TOKEN);
    const rec = JSON.parse(readFileSync(join(home, "data", "push.json"), "utf8"));
    expect(rec.projects[pid]).toMatchObject({ repo: "acme/api", branches: [{ name: "feat", sha }] });
    expect(pgidFiles()).toEqual([]);
    // the same target now: straight to a ready preview; a cancel drops it
    const p2 = await act(id, { action: "preview" });
    expect(p2.j.preview).toMatchObject({ stage: "ready", sha: later, newBranch: false, target: "same", ahead: 1 });
    expect((await act(id, { action: "cancel", token: p2.j.preview.token })).j).toEqual({ ok: true, cancelled: true });
    expect(await act(id, { action: "push", token: p2.j.preview.token, sha: later, acks: [] })).toMatchObject({ status: 404, j: { code: "push_no_preview" } });
    // previewed again and pushed: a fast-forward of the branch piayn pushed
    const p3 = (await act(id, { action: "preview" })).j.preview;
    expect(await act(id, { action: "push", token: p3.token, sha: later })).toMatchObject({ status: 200, j: { pushed: { sha: later, newBranch: false } } });
    expect(remoteHead("feat")).toBe(later);
    await waitLog(s, `session ${id}: pushed ${later.slice(0, 7)} to acme/api:feat (1 commit, fast-forward) from 127.0.0.1`);
    expect(await act(id, { action: "preview" })).toMatchObject({ status: 409, j: { code: "push_up_to_date" } });
  }, 60_000);

  test("Stage 6.5j (D354): projects that hold gh's config folder and $PIAYN_HOME do not stop a push (D117's guard is gone); gh's config with an http_unix_socket still does", async () => {
    const extra = [(await c.post("/api/projects", { path: cfg, name: "ghconf" })).j, (await c.post("/api/projects", { path: tmp, name: "outer", holdsHome: true })).j];
    try {
      expect(extra.map((x) => typeof x.id)).toEqual(["string", "string"]);
      const id = await mk();
      const sha = commit("g.txt", "guard\n");
      const pv = (await act(id, { action: "preview" })).j.preview;
      expect(pv).toMatchObject({ stage: "ready", sha });
      expect(await act(id, { action: "push", token: pv.token, sha, acks: [] })).toMatchObject({ status: 200, j: { pushed: { sha } } });
      expect(remoteHead("feat")).toBe(sha);
      expect(s.log()).not.toContain("not run while project");
      writeFileSync(join(cfg, "config.yml"), "http_unix_socket: /nowhere/s.sock\n");
      try { expect(await act(id, { action: "preview" })).toMatchObject({ status: 409, j: { code: "gh_unsafe_config" } }); }
      finally { rmSync(join(cfg, "config.yml")); }
    } finally { for (const x of extra) await c.post(`/api/projects/${x.id}/remove`, {}); }
  }, 60_000);

  test("two pushes with one token: one lands, the twin is refused at once (409 push_running); a cancel with the switch off still drops the mirror's refs", async () => {
    const id = await mk();
    const sha = commit("d.txt", "four\n");
    const pv = (await act(id, { action: "preview" })).j.preview;
    expect(pv).toMatchObject({ stage: "ready", sha, target: "same" });
    const both = await Promise.all([act(id, { action: "push", token: pv.token, sha }), act(id, { action: "push", token: pv.token, sha })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.j.code).toBe("push_running");
    expect(remoteHead("feat")).toBe(sha);
    // (Stage 9.1d: the line is written before the answer but read from the server's stdout in this process's own loop —
    // waited for, then counted: it read 0 once under load)
    const line = `session ${id}: pushed ${sha.slice(0, 7)}`;
    expect((await waitLog(s, line)).split("\n").filter((l) => l.includes(line)).length).toBe(1);
    // the switch off: the delete-only cleanup of a shown preview's mirror refs still runs (log-pending 3.5e: AGENTS §3)
    commit("e.txt", "five\n");
    const p2 = (await act(id, { action: "preview" })).j.preview;
    const mirror = join(home, "data", "push", pid, "acme__api.git");
    const refs = () => gitIn(mirror, ["for-each-ref", "--format=%(refname)", `refs/piayn/s${id}/`]).trim();
    expect(refs()).not.toBe("");
    try {
      expect((await sw(false)).status).toBe(200);
      expect((await act(id, { action: "cancel", token: p2.token })).j).toEqual({ ok: true, cancelled: true });
      expect(refs()).toBe("");
    } finally { await sw(true); }
  }, 60_000);

  test("the request's signal (review B3): an aborted preview kills the host git's group at once; the next preview runs", async () => {
    const id = await mk();
    const sha = commit("c.txt", "three\n");
    remote.delayMs = 60_000;
    const ac = new AbortController();
    const pending = fetch(`${s.base}/api/sessions/${id}/push`, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: JSON.stringify({ action: "preview" }), signal: ac.signal }).catch((e) => e);
    try {
      await poll("a host git waiting on the remote", () => pgidFiles().length > 0, { ms: 15_000 });
      // (Stage 10.5e c2) the lifeline saw the git's children first (push-<pid>.seen): what a loaded lane did by chance —
      // a launch's release that left the .seen (before trackPid, Stage 10.5e) left it here for good
      await poll("the lifeline's look below the host git", () => pgidFiles().some((f) => f.endsWith(".seen")), { ms: 15_000 });
      ac.abort();
      await pending;
      await poll("the host git's group killed", () => pgidFiles().length === 0, { ms: 5_000 });
    } finally { remote.delayMs = 0; }
    const pv = await poll("the project's lock let go", async () => { const r = await act(id, { action: "preview" }); return r.j.code === "push_running" ? undefined : r; }, { ms: 10_000 });
    expect(pv).toMatchObject({ status: 200, j: { preview: { stage: "ready", sha } } });
    await act(id, { action: "cancel", token: pv.j.preview.token });
  }, 60_000);

  test("PiP's conversation, a subagent's session, a busy session", async () => {
    const pip = (await c.post("/api/pip/open", {})).j.id;
    expect(pip).toMatch(/^\d+$/);
    expect(await act(pip, { action: "preview" })).toMatchObject({ status: 409, j: { code: "project_unavailable", params: { reason: "project_removed" } } });
    const parent = await mk();
    await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "helper", message: "hello" })}` });
    const child = await poll("the subagent", async () => { const x = (await c.get(`/api/sessions/${parent}/state`)).j; return !x.busy && (x.subagents ?? []).find((y: any) => y.name === "helper")?.id; }, { ms: 15_000 });
    expect((await c.get(`/api/sessions/${child}/push`)).j).toEqual({ ok: true, enabled: true, refused: "push_subagent" });
    expect(await act(child, { action: "preview" })).toMatchObject({ status: 409, j: { code: "push_subagent" } });
    const busy = await mk();
    await c.post(`/api/sessions/${busy}/messages`, { text: "STUB_BASH:sleep 30" });
    await poll("the session working", async () => (await c.get(`/api/sessions/${busy}/state`)).j.busy, { ms: 10_000 });
    expect(await act(busy, { action: "preview" })).toMatchObject({ status: 409, j: { code: "push_busy" } });
    await c.post(`/api/sessions/${busy}/abort`, {});
  }, 60_000);

  test("a removed project's mirrors and record go; the start sweep (none when the project list cannot be read)", async () => {
    // a second project (another clone) whose mirror is made by a ready preview
    const other = join(tmp, "other");
    gitIn(tmp, ["clone", "-q", remote.path("acme/api"), other]);
    gitIn(other, ["remote", "set-url", "origin", "https://github.com/acme/api.git"]);
    gitIn(other, ["checkout", "-qb", "feat2"]);
    writeFileSync(join(other, "x.txt"), "x\n");
    gitIn(other, ["add", "x.txt"]);
    gitIn(other, ["commit", "-qm", "x"]);
    const made = (await c.post("/api/projects", { path: other })).j;
    const q = String(made.project?.id ?? made.id);
    const sid = String((await c.post("/api/sessions", { projectId: q })).j.id);
    const t = (await act(sid, { action: "preview" })).j.preview;
    expect((await act(sid, { action: "preview", token: t.token, retype: "acme/api" })).j.preview.stage).toBe("ready");
    expect(existsSync(join(home, "data", "push", q, "acme__api.git"))).toBe(true);
    expect((await c.post(`/api/projects/${q}/remove`, { sessions: "delete" })).status).toBe(200);
    expect(existsSync(join(home, "data", "push", q))).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(join(home, "data", "push.json"), "utf8")).projects)).toEqual([pid]);
    // the start sweep: an unknown project's mirrors and data/push/tmp go, the known project's recorded mirror stays
    await s.stop();
    const planted = join(home, "data", "push", "pzzzzzzzzzz", "acme__api.git");
    mkdirSync(planted, { recursive: true });
    writeFileSync(join(home, "data", "push", "tmp", "left.bundle"), "x");
    s = await startServer({ home, env: env() });
    c = client(s.base);
    expect([existsSync(planted), existsSync(join(home, "data", "push", "tmp", "left.bundle")), existsSync(join(home, "data", "push", pid, "acme__api.git"))]).toEqual([false, false, true]);
    // a project list that cannot be read: no mirror is removed (review P7)
    await s.stop();
    mkdirSync(planted, { recursive: true });
    const list = join(home, "data", "projects.json"), kept = readFileSync(list);
    writeFileSync(list, "{ not json");
    try {
      s = await startServer({ home, env: env() });
      expect(existsSync(planted)).toBe(true);
      await waitLog(s, "push: the project list could not be read: no mirror is removed");
      await s.stop();
    } finally { writeFileSync(list, kept); }
    s = await startServer({ home, env: env() });
    c = client(s.base);
    expect(existsSync(planted)).toBe(false);
  }, 90_000);
});
