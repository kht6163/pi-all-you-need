// The branch pickers' Fetch (Stage 11.1n, D572): POST /api/sessions/:id/branches/fetch and POST
// /api/projects/:id/branches/fetch run `git fetch` of every remote of the folder (the server's fixed argv, as the
// worktree's fetchBranch: no prompt, --no-prune, --no-tags, --refmap= so only refs/remotes/<r>/* move), one at a time
// per repository; the session picker's "remote" group (remote-tracking branches with no local branch of their name,
// newest first, masked like the local ones) and POST {track: "<remote>/<branch>"}, which makes that local branch
// tracking it and switches to it (the switch's locks, refusals and notes). Unit: the argv, the failure words (no
// remote, auth, timeout), one fetch at a time. Over HTTP: a temporary bare repository as origin (no network).
// Run: bun run t tests/branch-fetch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchFolder } from "../src/branches.ts";
import { fetchAllArgv, fetchArgv } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, stateOf, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-brfetch-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const SECRET = "brfetch-stub-secret-0123456789abcdef";
const hostGit = hostGitFor(testHome, { trim: true });

/** A fake runner: `git remote` answers `remotes`, a fetch answers `fetch(argv)` (default ok); every argv kept. */
function fakeRunner(remotes: string, fetch: (argv: string[]) => Promise<any> | any = () => ({ code: 0, stdout: "", stderr: "", timedOut: false })) {
  const calls: { argv: string[]; opts: any }[] = [];
  const runner: any = {
    kind: "local",
    run: async (argv: string[], opts: any) => {
      calls.push({ argv, opts });
      if (argv.includes("fetch")) return fetch(argv);
      if (argv.includes("rev-parse")) return { code: 0, stdout: `${opts.cwd}\n`, stderr: "", timedOut: false };
      if (argv.includes("remote")) return { code: 0, stdout: remotes, stderr: "", timedOut: false };
      return { code: 1, stdout: "", stderr: "unexpected", timedOut: false };
    },
  };
  return { runner, calls };
}
const refusal = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return { code: e.code, status: e.status, params: e.params }; } };

describe("unit (Stage 11.1n, D572)", () => {
  test("the argv: fetchBranch's guards, every branch of one remote into refs/remotes/<r>/*, no refmap, no prune, no tags", () => {
    const a = fetchAllArgv("posix", "origin");
    expect(a.slice(0, 4)).toEqual(["env", "-u", "GIT_ALLOW_PROTOCOL", "git"]);
    for (const x of ["protocol.ext.allow=never", "protocol.fd.allow=never", "--no-prune", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "--upload-pack=git-upload-pack", "--refmap="]) expect(a).toContain(x);
    expect(a.slice(-3)).toEqual(["--end-of-options", "origin", "+refs/heads/*:refs/remotes/origin/*"]);
    expect(fetchAllArgv("win32", "o")[0]).toBe("git");
    expect(a.filter((x) => x === "--refmap=").length).toBe(1);
  });
  test("(Stage 11.1p) the new worktree's fetch of one branch: the same --refmap=, before its refspec", () => {
    const a = fetchArgv("posix", { remote: "origin", branch: "main" });
    expect(a.slice(-4)).toEqual(["--refmap=", "--end-of-options", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
  });
  test("every listed remote fetched in the folder with the network, no prompt; no remote, auth, timeout: their codes", async () => {
    const ok = fakeRunner("origin\nup\n-bad\n");
    expect(await fetchFolder("k1", ok.runner, "/r")).toMatchObject({ remotes: ["origin", "up"] });
    const fetches = ok.calls.filter((c) => c.argv.includes("fetch"));
    expect(fetches.map((c) => c.argv.at(-2))).toEqual(["origin", "up"]);
    expect(fetches[0]!.opts).toMatchObject({ cwd: "/r", net: true, userCommand: true });
    expect(fetches[0]!.opts.env).toMatchObject({ GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "never" });
    expect(fetches[0]!.opts.timeoutMs).toBeGreaterThan(0);
    expect(fetches[0]!.opts.maxBytes).toBeGreaterThan(0);
    expect(await refusal(fetchFolder("k1", fakeRunner("").runner, "/r"))).toMatchObject({ code: "fetch_no_remote", status: 409 });
    const auth = fakeRunner("origin\n", () => ({ code: 128, stdout: "", stderr: "fatal: Authentication failed for 'https://tok@example.com/o/n.git/'", timedOut: false }));
    const e = await refusal(fetchFolder("k1", auth.runner, "/r"));
    expect(e).toMatchObject({ code: "fetch_auth", params: { remote: "origin" } });
    expect(JSON.stringify(e)).not.toContain("tok@");
    expect(await refusal(fetchFolder("k1", fakeRunner("origin\n", () => ({ code: null, stdout: "", stderr: "", timedOut: true })).runner, "/r"))).toMatchObject({ code: "fetch_timeout" });
  });
  test("one fetch at a time per repository: a second one is refused (409 fetch_running), another repository's runs", async () => {
    let release!: () => void;
    const slow = fakeRunner("origin\n", () => new Promise((r) => { release = () => r({ code: 0, stdout: "", stderr: "", timedOut: false }); }));
    const first = fetchFolder("repo-a", slow.runner, "/a");
    await Bun.sleep(20);
    expect(await refusal(fetchFolder("repo-a", fakeRunner("origin\n").runner, "/a"))).toMatchObject({ code: "fetch_running", status: 409 });
    expect(await fetchFolder("repo-b", fakeRunner("origin\n").runner, "/b")).toMatchObject({ remotes: ["origin"] });
    release();
    await first;
    expect(await fetchFolder("repo-a", fakeRunner("origin\n").runner, "/a")).toMatchObject({ remotes: ["origin"] });
  });
});

describe.skipIf(!hasGit)("over HTTP: a bare origin (Stage 11.1n, D572)", () => {
  const R = join(tmp, "origin.git"), Wk = join(tmp, "work"), P = join(tmp, "proj"), Q = join(tmp, "noremote");
  let s: Srv, c: Client, pid = "", qid = "", A = "", WT = "", N = "";
  let n = 0;
  const push = (branch: string, base = "main") => {
    hostGit(Wk, ["switch", "-q", "-C", branch, `origin/${base}`]);
    writeFileSync(join(Wk, `f${++n}.txt`), `${n}\n`);
    hostGit(Wk, ["add", "-A"]);
    hostGit(Wk, ["commit", "-qm", `c${n} on ${branch}`]);
    hostGit(Wk, ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
    hostGit(Wk, ["fetch", "-q", "origin"]);
  };
  beforeAll(async () => {
    hostGit(tmp, ["init", "-q", "--bare", R]);
    hostGit(tmp, ["clone", "-q", R, Wk]);
    writeFileSync(join(Wk, "a.txt"), "one\n");
    hostGit(Wk, ["add", "-A"]);
    hostGit(Wk, ["commit", "-qm", "init"]);
    hostGit(Wk, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    hostGit(Wk, ["fetch", "-q", "origin"]);
    hostGit(tmp, ["clone", "-q", R, P]);
    // a fetch refspec that maps into refs/heads: the picker's fetch must not move local branches (--refmap=)
    hostGit(P, ["config", "--add", "remote.origin.fetch", "+refs/heads/*:refs/heads/mirror/*"]);
    mkdirSync(Q);
    hostGit(Q, ["init", "-q"]);
    writeFileSync(join(Q, "x"), "x\n");
    hostGit(Q, ["add", "-A"]);
    hostGit(Q, ["commit", "-qm", "q"]);
    s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome, PIAYN_STUB_SECRET: SECRET } });
    c = client(s.base);
    pid = (await c.post("/api/projects", { path: P })).j.id;
    qid = (await c.post("/api/projects", { path: Q })).j.id;
    const mk = async (projectId: string, worktree = false) => { const r = await c.post("/api/sessions", { projectId, ...(worktree ? { worktree: true } : {}) }); expect(r.status).toBe(201); return String(r.j.id); };
    A = await mk(pid); WT = await mk(pid, true); N = await mk(qid);
  }, 60_000);
  afterAll(async () => { await s?.stop(); });
  const branches = (id: string) => c.get(`/api/sessions/${id}/branches`);
  const fetchS = (id: string) => c.post(`/api/sessions/${id}/branches/fetch`, {});

  test("a new remote branch: not listed before the fetch; after it, in the remote group (newest first), a secret name masked; the upstream's behind follows; no local branch moved", async () => {
    await maskingOn(s);
    let r = await branches(A);
    expect(r.status).toBe(200);
    expect(r.j.remote).toEqual([]); // origin/main has its local main
    expect(r.j.upstream).toEqual({ name: "origin/main", ahead: 0, behind: 0 });
    push("feat/old");
    push("feat/new");
    push(`key-${SECRET}`);
    push("main");
    expect((await branches(A)).j.remote).toEqual([]);
    const f = await fetchS(A);
    expect([f.status, f.j]).toEqual([200, { ok: true, remotes: ["origin"] }]);
    r = await branches(A);
    const names = r.j.remote.map((b: any) => b.name);
    expect(names.filter((x: string) => !x.includes("key-"))).toEqual(["origin/feat/new", "origin/feat/old"]);
    expect(r.j.remote.find((b: any) => b.name === "origin/feat/new")).toMatchObject({ remote: "origin", branch: "feat/new", subject: expect.stringContaining("feat/new") });
    expect(r.j.remote.filter((b: any) => b.masked).length).toBe(1);
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
    expect(r.j.remoteMore).toBe(0);
    expect(r.j.upstream).toEqual({ name: "origin/main", ahead: 0, behind: 1 });
    expect(hostGit(P, ["for-each-ref", "--format=%(refname)", "refs/heads"]).split("\n")).toEqual(["refs/heads/main", `refs/heads/piayn/${WT}`]); // (no mirror/*)
    // the worktree session: the same repository's refs
    expect((await branches(WT)).j.remote.map((b: any) => b.name)).toContain("origin/feat/new");
  }, 30_000);

  test("picking a remote branch: the local branch tracking it, switched to; refusals (bad, unknown, existing, uncommitted, both fields)", async () => {
    const sw = (body: unknown) => c.post(`/api/sessions/${A}/branches`, body);
    for (const track of ["-x", "", 5, "origin", "nope/feat/new", "origin/a..b"]) {
      const r = await sw({ track });
      expect([track, r.status >= 400, ["bad_branch", "no_such_branch"].includes(r.j.code)]).toEqual([track, true, true]);
    }
    expect((await sw({ track: "origin/feat/new", name: "x" })).j.code).toBe("bad_branch");
    expect((await sw({ track: "origin/nothing" })).status).toBe(404);
    writeFileSync(join(P, "a.txt"), "dirty\n");
    const dirty = await sw({ track: "origin/feat/new" });
    expect([dirty.status, dirty.j.code]).toEqual([409, "uncommitted_changes"]);
    hostGit(P, ["checkout", "--", "a.txt"]);
    const r = await sw({ track: "origin/feat/new" });
    expect(r.j).toMatchObject({ ok: true, changed: true, created: true, from: "main", branch: "feat/new" });
    expect(hostGit(P, ["symbolic-ref", "--short", "HEAD"])).toBe("feat/new");
    expect(hostGit(P, ["rev-parse", "--abbrev-ref", "feat/new@{upstream}"])).toBe("origin/feat/new");
    const l = await branches(A);
    expect(l.j.remote.map((b: any) => b.name)).not.toContain("origin/feat/new");
    expect(l.j.upstream).toEqual({ name: "origin/feat/new", ahead: 0, behind: 0 });
    // the note says a switch (the files changed), not a branch made from HEAD
    const notes = (await stateOf(c, A)).items.filter((i: any) => i.type === "note" && String(i.code).startsWith("branch_")).map((i: any) => i.code);
    expect(notes).toEqual(["branch_switched"]);
    hostGit(P, ["branch", "feat/old", "origin/feat/old"]);
    expect((await sw({ track: "origin/feat/old" })).j.code).toBe("branch_exists");
    expect((await sw({ name: "main" })).j.changed).toBe(true);
  }, 30_000);

  test("no remote: 409 fetch_no_remote; a remote that fails: 502 fetch_failed {remote}; GET on the fetch path: 405", async () => {
    const none = await fetchS(N);
    expect([none.status, none.j.code]).toEqual([409, "fetch_no_remote"]);
    hostGit(Q, ["remote", "add", "gone", join(tmp, "no-such-repo.git")]);
    const bad = await fetchS(N);
    expect([bad.status, bad.j.code, bad.j.params?.remote]).toEqual([502, "fetch_failed", "gone"]);
    expect((await c.get(`/api/sessions/${A}/branches/fetch`)).status).toBe(405);
    expect((await c.post(`/api/sessions/${A}/branches/other`, {})).status).toBe(404);
  }, 30_000);

  test("the project's fetch (the worktree base picker): then GET …/branches lists the new remote branch", async () => {
    push("feat/proj");
    expect((await c.get(`/api/projects/${pid}/branches`)).j.remote.map((b: any) => b.name)).not.toContain("origin/feat/proj");
    const f = await c.post(`/api/projects/${pid}/branches/fetch`, {});
    expect([f.status, f.j]).toEqual([200, { ok: true, remotes: ["origin"] }]);
    expect((await c.get(`/api/projects/${pid}/branches`)).j.remote.map((b: any) => b.name)).toContain("origin/feat/proj");
    expect((await c.post(`/api/projects/${qid}/branches/fetch`, {})).j.code).toBe("fetch_failed");
    expect((await c.get(`/api/projects/${pid}/branches/fetch`)).status).toBe(405);
  }, 30_000);

  test("(Stage 11.1p) a new worktree's fetch first: origin/main moved, no local branch made or moved by the repository's refs/heads mapping", async () => {
    push("main");
    const tip = hostGit(Wk, ["rev-parse", "HEAD"]);
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: { ref: "refs/remotes/origin/main" }, fetch: true });
    expect(r.status).toBe(201);
    expect(r.j.fetched).toBeUndefined();
    expect(hostGit(P, ["rev-parse", "refs/remotes/origin/main"])).toBe(tip);
    expect(hostGit(P, ["for-each-ref", "--format=%(refname)", "refs/heads/mirror"])).toBe("");
  }, 30_000);
});
