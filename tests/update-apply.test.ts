// Update apply (Stage 10.9o, D549): src/update-apply.ts (the checks of the checkout, the one tag's fetch from the fixed
// URL, its id against GitHub's, the fast-forward or detached move, the roll back when the check fails) and POST
// /api/update/apply. Offline: an "official" bare repository behind an anonymous loopback git-http-backend, served with
// the REST answers by tests/helpers/fake-github.ts; the checkouts are temporary clones. A test server moves only the
// checkout PIAYN_UPDATE_ROOT names (stub only), never the worktree it runs from.
// Run: bun run t tests/update-apply.test.ts
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRestartGate, registerAboutRoutes } from "../src/features/about.ts";
import { createUpdater, fetchArgs, fetchConfig, updateGitEnv, type UpdaterOptions } from "../src/update-apply.ts";
import { getGithubJson, updateSource } from "../src/update.ts";
import { RunMark } from "../src/run-mark.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { fakeGithub, ghRelease, type FakeGithub } from "./helpers/fake-github.ts";
import { copyRepo, GIT_PATH, gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { spawnServe, startServer, type Srv } from "./helpers/server.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE = randomBytes(16).toString("hex");

cleanEnv();
const tmp = tmpHome("piayn-update-apply-");
const REPO = "piayn-test/piayn";
const have = !!HTTP_BACKEND;
let remote: GitHttpRemote, gh: FakeGithub, bare: string, template: string;
const tagObj: Record<string, string> = {}, commitOf: Record<string, string> = {};
const put = (dir: string, f: string, text: string) => { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), text); };

beforeAll(() => {
  if (!have) return;
  remote = gitHttpRemote(join(tmp, "remote"), null);
  gh = fakeGithub({ repo: REPO, git: remote, releases: [ghRelease("v2026.1.2")] });
  bare = remote.repo(REPO);
  const work = join(tmp, "work");
  mkdirSync(work);
  gitIn(work, ["init", "-q", "-b", "main"]);
  // (Stage 10.9u) a release's start check is asked of the server's home (--home), as a restart's
  const release = (version: string, check = "process.exit(process.argv.includes(\"--home\") ? 0 : 9);\n", pkgVersion = version) => {
    put(work, "package.json", JSON.stringify({ name: "piayn-test", version: pkgVersion }));
    put(work, "src/start-check.ts", check);
    put(work, "notes.txt", `release ${version}\n`);
    // (Stage 13.2q) a file no release changes, one each release has alone
    put(work, "keep.txt", "keep\n");
    rmSync(join(work, "only"), { recursive: true, force: true });
    put(work, `only/${version}.txt`, "x\n");
    gitIn(work, ["add", "-A"]);
    gitIn(work, ["commit", "-q", "-m", `release ${version}`]);
    gitIn(work, ["tag", "-a", `v${version}`, "-m", `notes of ${version}`]);
  };
  release("2026.1.1");
  gitIn(work, ["branch", "old"]);
  release("2026.1.2");
  // does not start (and, asked by a test, leaves git's lock: the roll back fails too)
  release("2026.1.3", "const f = require(\"node:fs\");\nif (f.existsSync(\".git/test-lock\")) f.writeFileSync(\".git/index.lock\", \"\");\nprocess.exit(3);\n");
  gitIn(work, ["checkout", "-q", "-b", "odd", "v2026.1.1"]);
  release("2026.1.4", "process.exit(0);\n", "2026.1.9"); // package.json says another version
  // (Stage 13.3n) the first files git writes for it are new ones
  gitIn(work, ["checkout", "-q", "-b", "adds", "v2026.1.1"]);
  put(work, ".new/a.txt", "a\n");
  put(work, ".new/b.txt", "b\n");
  put(work, "package.json", JSON.stringify({ name: "piayn-test", version: "2026.1.5" }));
  gitIn(work, ["add", "-A"]);
  gitIn(work, ["commit", "-q", "-m", "release 2026.1.5"]);
  gitIn(work, ["tag", "-a", "v2026.1.5", "-m", "notes of 2026.1.5"]);
  gitIn(work, ["checkout", "-q", "main"]);
  gitIn(work, ["push", "-q", bare, "main", "old", "odd", "adds", "--tags"]);
  for (const v of ["2026.1.1", "2026.1.2", "2026.1.3", "2026.1.4", "2026.1.5"]) {
    tagObj[v] = gitIn(bare, ["rev-parse", `refs/tags/v${v}`]).trim();
    commitOf[v] = gitIn(bare, ["rev-parse", `refs/tags/v${v}^{commit}`]).trim();
    gh.tagRefs.set(`v${v}`, { sha: tagObj[v]!, type: "tag" });
  }
  // the checkout as a README user has it: main at v2026.1.1, its tag, origin's main
  template = join(tmp, "template");
  gitIn(tmp, ["clone", "-q", "--single-branch", "--branch", "old", "--no-tags", bare, template]);
  gitIn(template, ["branch", "-q", "-m", "old", "main"]);
  gitIn(template, ["fetch", "-q", "--no-tags", "--no-write-fetch-head", bare, "refs/tags/v2026.1.1:refs/tags/v2026.1.1"]);
  if (gitIn(template, ["tag", "--list"]).trim() !== "v2026.1.1") throw new Error(`the template's tags: ${gitIn(template, ["tag", "--list"])}`);
});
afterAll(() => { gh?.stop(); remote?.stop(); });

let n = 0;
const checkout = () => copyRepo(template, join(tmp, `co-${++n}`));
const head = (dir: string) => gitIn(dir, ["rev-parse", "HEAD"]).trim();
const source = () => updateSource(gh.source, true).source!;
type Rec = { steps: string[]; records: any[] };
function updater(root: string, o: Partial<UpdaterOptions> = {}) {
  const lines: string[] = [];
  const u = createUpdater({
    root, source: source(), env: { PATH: GIT_PATH, HOME: join(tmp, "home") }, gitHome: join(tmp, "update-home"), log: (l) => lines.push(l),
    getJson: (url) => getGithubJson(url), prepare: async (onCheck) => { onCheck(); return { ok: true, installed: false }; },
    ensureDeps: async () => ({ ok: true, installed: false, check: { ok: true, checked: 0 } }), ...o,
  });
  const rec: Rec = { steps: [], records: [] };
  const apply = (tag: string) => u.apply(tag, { step: (s) => rec.steps.push(s), record: (r) => { if (r) rec.records.push(r); else rec.records.length = 0; } });
  return { u, rec, apply, lines };
}
const refusal = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return { code: e.code, status: e.status, params: e.params }; } };

describe.skipIf(!have)("the git it runs", () => {
  test("the fetch's argv and environment: one tag, https only (http for a stub's loopback), no helper or header, no global config", () => {
    const s = updateSource("me/fork", false).source!;
    const a = fetchArgs(s, "v2026.1.2");
    expect(a.slice(-3)).toEqual(["--upload-pack=git-upload-pack", "https://github.com/me/fork.git", "refs/tags/v2026.1.2:refs/tags/v2026.1.2"]);
    for (const c of ["protocol.allow=never", "protocol.https.allow=always", "protocol.ext.allow=never", "protocol.fd.allow=never", "protocol.file.allow=never", "credential.helper=", "http.extraHeader=", "http.followRedirects=false", "http.sslVerify=true", "transfer.fsckObjects=true"]) expect(a).toContain(c);
    expect(a).not.toContain("protocol.http.allow=always");
    expect(fetchArgs(source(), "v2026.1.2")).toContain("protocol.http.allow=always");
    for (const f of ["--no-tags", "--no-write-fetch-head", "--upload-pack=git-upload-pack", "--no-recurse-submodules", "gc.auto=0", "maintenance.auto=false"]) expect(a).toContain(f);
    expect(a.some((x) => x.startsWith("+"))).toBe(false);
    expect(() => fetchArgs(s, "main")).toThrow();
    // (Stage 11.1j, SR16 F4) HOME: piayn's own empty folder (libcurl reads $HOME/.netrc), never the server's
    const env = updateGitEnv({ PATH: ":.:bin:/usr/bin", HOME: "/h", GIT_DIR: "/x", GIT_SSH_COMMAND: "evil", GIT_ALLOW_PROTOCOL: "ext", LANG: "ko_KR.UTF-8", HTTPS_PROXY: "http://p:1" }, undefined, "/p/data/run/update-home");
    expect(env).toEqual({
      PATH: "/usr/bin", HOME: "/p/data/run/update-home", HTTPS_PROXY: "http://p:1", LANG: "C", LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never",
    });
  });

  test("(Stage 10.9w, SR13 S1) keys limited to the fixed URL beat the checkout's own for that URL: no header, no cookies, no redirect, TLS checked, objects checked; a stalled transfer ends (lowSpeed)", () => {
    const s = updateSource("me/fork", false).source!;
    const a = fetchConfig(s);
    const u = "https://github.com/me/fork.git";
    for (const c of [`http.${u}.extraHeader=`, `http.${u}.followRedirects=false`, `http.${u}.sslVerify=true`, `http.${u}.cookieFile=`, "http.cookieFile=", "fetch.fsckObjects=true", "http.lowSpeedLimit=1000", "http.lowSpeedTime=60"]) expect([c, a.includes(c)]).toEqual([c, true]);
    expect(() => fetchConfig({ ...s, git: "https://github.com/a=b/c.git" })).toThrow();
    expect(() => fetchConfig({ ...s, git: "https://github.com/a b/c.git" })).toThrow();
    // the checkout's config for that URL, as git reads it under the fetch's -c
    const dir = checkout();
    const url = source().git;
    gitIn(dir, ["config", `http.${url}.extraHeader`, "Authorization: Basic eDp5"]);
    gitIn(dir, ["config", `http.${url}.followRedirects`, "true"]);
    gitIn(dir, ["config", `http.${url}.sslVerify`, "false"]);
    gitIn(dir, ["config", `http.${url}.cookieFile`, join(tmp, "cookies.txt")]);
    gitIn(dir, ["config", "http.cookieFile", join(tmp, "cookies.txt")]);
    gitIn(dir, ["config", "fetch.fsckObjects", "false"]);
    const env = updateGitEnv({ PATH: GIT_PATH, HOME: join(tmp, "home") }, undefined, join(tmp, "home"));
    const read = (args: string[]) => { const r = Bun.spawnSync([Bun.which("git", { PATH: GIT_PATH })!, ...fetchConfig(source()), "config", ...args], { cwd: dir, env, stdout: "pipe", stderr: "pipe" }); return r.stdout.toString().trim(); };
    expect(["extraHeader", "followRedirects", "sslVerify", "cookieFile"].map((k) => [k, read(["--get-urlmatch", `http.${k}`, url])])).toEqual([["extraHeader", ""], ["followRedirects", "false"], ["sslVerify", "true"], ["cookieFile", ""]]);
    expect(read(["fetch.fsckObjects"])).toBe("true");
  });

  test("(Stage 11.1j, SR16 F4) the update git's HOME is piayn's own empty folder (700): a ~/.netrc's credentials are never sent", async () => {
    const locked = gitHttpRemote(join(tmp, "remote-netrc"), "netrc-secret");
    try {
      locked.repo("o/n");
      const fakeHome = join(tmp, "netrc-home");
      mkdirSync(fakeHome, { recursive: true });
      writeFileSync(join(fakeHome, ".netrc"), "machine 127.0.0.1 login x-access-token password netrc-secret\n", { mode: 0o600 });
      const { u } = updater(checkout(), { env: { PATH: GIT_PATH, HOME: fakeHome }, gitHome: join(tmp, "update-home-n") });
      const r = await u.git(["-c", "protocol.http.allow=always", "-c", "credential.helper=", "ls-remote", "--end-of-options", `${locked.base}o/n.git`]);
      expect(r.code).not.toBe(0);
      expect(locked.requests.length).toBeGreaterThan(0);
      expect(locked.requests.filter((x) => x.auth !== "")).toEqual([]);
      expect([statSync(join(tmp, "update-home-n")).mode & 0o777, readdirSync(join(tmp, "update-home-n"))]).toEqual([0o700, []]);
    } finally { locked.stop(); }
  });

  test("(Stage 10.9w, SR13 F1) the server's marker in the update git's environment: the lifeline ends it and what it started when the server dies", async () => {
    const mark = new RunMark(undefined, NONCE);
    const { u } = updater(checkout(), { mark });
    expect(mark.given).toBe(false); // (Stage 12.1k, D616: given as a git starts, so the stop knows to sweep it)
    const r = await u.git(["-c", "alias.envdump=!env", "envdump"]);
    expect(r.out.split("\n")).toContain(`PIAYN_RUN=${NONCE}`);
    expect(mark.sweeps()).toEqual([NONCE]);
  });
});

describe.skipIf(!have)("apply", () => {
  test("main fast-forwarded to the tag; origin's ref untouched; the steps; the checkout's hooks, fsmonitor, helper and uploadpack never run", async () => {
    const dir = checkout();
    const marker = join(tmp, "markers");
    mkdirSync(marker, { recursive: true });
    const prog = (name: string) => { const p = join(tmp, `prog-${name}`); writeFileSync(p, `#!/bin/sh\necho ran > ${join(marker, name)}\n`); chmodSync(p, 0o755); return p; };
    const hooks = join(dir, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    for (const h of ["post-merge", "post-checkout", "reference-transaction", "pre-auto-gc"]) { writeFileSync(join(hooks, h), `#!/bin/sh\necho ran > ${join(marker, h)}\n`); chmodSync(join(hooks, h), 0o755); }
    gitIn(dir, ["config", "core.fsmonitor", prog("fsmonitor")]);
    gitIn(dir, ["config", "credential.helper", prog("credential")]);
    gitIn(dir, ["config", "remote.origin.uploadpack", prog("uploadpack")]);
    gitIn(dir, ["config", "http.extraHeader", "Authorization: Basic eDp5"]);
    const originRef = gitIn(dir, ["rev-parse", "refs/remotes/origin/old"]).trim();
    const fetchHead = (d: string) => (existsSync(join(d, ".git", "FETCH_HEAD")) ? readFileSync(join(d, ".git", "FETCH_HEAD"), "utf8") : "");
    const fetchHeadBefore = fetchHead(dir);
    const { rec, apply } = updater(dir);
    const g0 = gh.requests.length;
    const done = await apply("v2026.1.2");
    expect(done).toMatchObject({ from: { sha: commitOf["2026.1.1"], version: "2026.1.1", branch: "main" }, to: { sha: commitOf["2026.1.2"], tag: "v2026.1.2" }, installed: false, how: "branch", supervisorChanged: false });
    expect([head(dir), gitIn(dir, ["symbolic-ref", "HEAD"]).trim(), gitIn(dir, ["rev-parse", "refs/remotes/origin/old"]).trim()]).toEqual([commitOf["2026.1.2"], "refs/heads/main", originRef]);
    expect(gitIn(dir, ["rev-parse", "refs/tags/v2026.1.2"]).trim()).toBe(tagObj["2026.1.2"]);
    expect(gitIn(dir, ["tag", "--list"]).trim().split("\n")).toEqual(["v2026.1.1", "v2026.1.2"]); // --no-tags: only that one
    expect(rec.steps).toEqual(["fetch", "verify", "move", "deps", "check"]);
    // (Stage 10.9w, SR13 O1) written before the check as not checked yet, then the result
    expect(rec.records).toEqual([{ from: done.from, to: done.to, ok: false, pending: true, code: "update_unchecked" }, { from: done.from, to: done.to, ok: true }]);
    expect(fetchHead(dir)).toBe(fetchHeadBefore); // --no-write-fetch-head
    expect(existsSync(marker) ? require("node:fs").readdirSync(marker) : []).toEqual([]);
    const sent = gh.requests.slice(g0);
    expect(sent.some((r) => r.path === `/repos/${REPO}/git/ref/tags/v2026.1.2`)).toBe(true);
    expect(sent.filter((r) => r.path.startsWith("/git/")).every((r) => !r.auth && !r.cookie)).toBe(true);
    expect(sent.filter((r) => r.path.startsWith("/git/")).length).toBeGreaterThan(0);
  });

  test("(Stage 10.9w, SR13 S1) the checkout's header and cookies for exactly that URL are not sent", async () => {
    const dir = checkout();
    const url = source().git;
    const jar = join(tmp, `jar-${n}.txt`);
    writeFileSync(jar, `127.0.0.1\tFALSE\t/\tFALSE\t0\tsid\tsekret\n`);
    gitIn(dir, ["config", `http.${url}.extraHeader`, "Authorization: Basic eDp5"]);
    gitIn(dir, ["config", `http.${url}.cookieFile`, jar]);
    gitIn(dir, ["config", "http.cookieFile", jar]);
    const g0 = gh.requests.length;
    await updater(dir).apply("v2026.1.2");
    const sent = gh.requests.slice(g0).filter((r) => r.path.startsWith("/git/"));
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.map((r) => [r.auth, r.cookie])).toEqual(sent.map(() => [false, false]));
  });

  test("detached at a release: detached at the new one", async () => {
    const dir = checkout();
    gitIn(dir, ["checkout", "-q", "--detach", "v2026.1.1"]);
    const { apply } = updater(dir);
    expect((await apply("v2026.1.2")).how).toBe("detached");
    expect(head(dir)).toBe(commitOf["2026.1.2"]);
    expect(() => gitIn(dir, ["symbolic-ref", "-q", "HEAD"])).toThrow();
  });

  // (Stage 12.5f) one test() per case, here and below: a case is a checkout and an apply — about 16 processes from this
  // file and the git server's (0.6–1 s on a loaded macOS runner). Nine or six of them in one test() reached the 5 s
  // timeout there (CI run 49492630446), and the body went on after it against the git bun had killed.
  const before: Array<[string, (d: string) => string, string, Record<string, unknown>?]> = [
      ["branch", (d) => { gitIn(d, ["switch", "-q", "-c", "feature"]); return d; }, "update_branch", { branch: "feature" }],
      ["dirty", (d) => { writeFileSync(join(d, "notes.txt"), "changed\n"); return d; }, "update_dirty", { count: 1, files: ["notes.txt"] }],
      ["merge", (d) => { writeFileSync(join(d, ".git", "MERGE_HEAD"), `${commitOf["2026.1.1"]}\n`); return d; }, "update_busy_repo"],
      // (Stage 10.9w, SR13 O5) a revert, a sequence of picks or reverts, a bisect
      ["revert", (d) => { writeFileSync(join(d, ".git", "REVERT_HEAD"), `${commitOf["2026.1.1"]}\n`); return d; }, "update_busy_repo"],
      ["sequencer", (d) => { mkdirSync(join(d, ".git", "sequencer")); writeFileSync(join(d, ".git", "sequencer", "todo"), ""); return d; }, "update_busy_repo"],
      ["bisect", (d) => { writeFileSync(join(d, ".git", "BISECT_LOG"), "git bisect start\n"); return d; }, "update_busy_repo"],
      ["detached", (d) => { gitIn(d, ["commit", "-q", "--allow-empty", "-m", "mine"]); gitIn(d, ["checkout", "-q", "--detach"]); return d; }, "update_detached"],
      ["tarball", () => { const d = join(tmp, `tar-${++n}`); put(d, "package.json", "{}"); return d; }, "update_not_git"],
      ["tarball in a repository", () => { const outer = join(tmp, `outer-${++n}`); mkdirSync(outer); gitIn(outer, ["init", "-q"]); const d = join(outer, "piayn"); put(d, "package.json", "{}"); return d; }, "update_not_git"],
  ];
  test.each(before)("refused before anything moves (%s): another branch, changed files, a merge under way, a detached commit that is no release, not a checkout of its own; with what to run by hand", async (...row) => {
    const [name, make, code, params] = row; // (a 4th parameter of the callback is bun's done() for the 3-item rows)
    const dir = make(checkout());
    const was = existsSync(join(dir, ".git")) ? head(dir) : "";
    const { apply, rec } = updater(dir);
    const r: any = await refusal(apply("v2026.1.2"));
    expect([name, r.code, r.status]).toEqual([name, code, 409]);
    if (params) expect(r.params).toMatchObject(params);
    if (code !== "update_not_git") expect(r.params.commands).toContain("git merge --ff-only v2026.1.2");
    if (code === "update_branch") expect(r.params.commands[0]).toBe("git checkout main");
    expect(rec.steps).toEqual([]);
    if (was) expect(head(dir)).toBe(was);
  });

  test("refused after the fetch: local commits (not a fast-forward)", async () => {
    const dir = checkout();
    gitIn(dir, ["commit", "-q", "--allow-empty", "-m", "mine"]);
    const was = head(dir);
    expect(await refusal(updater(dir).apply("v2026.1.2"))).toMatchObject({ code: "update_not_ff", status: 409, params: { shallow: false } });
    expect(head(dir)).toBe(was);
  });

  test("refused after the fetch: already there", async () => {
    const dir = checkout();
    await updater(dir).apply("v2026.1.2");
    expect(await refusal(updater(dir).apply("v2026.1.2"))).toMatchObject({ code: "update_none", status: 409 });
  });

  test("refused after the fetch: GitHub's id of the tag differs", async () => {
    const dir = checkout();
    const was = head(dir);
    // GitHub's answer for this updater only (a shared gh.tagRefs changed here would be every test's while this one runs)
    const getJson = (url: string) => (url.endsWith("/git/ref/tags/v2026.1.2") ? Promise.resolve({ ref: "refs/tags/v2026.1.2", object: { sha: "0".repeat(40), type: "tag" } }) : getGithubJson(url));
    const r: any = await refusal(updater(dir, { getJson }).apply("v2026.1.2"));
    expect(r).toMatchObject({ code: "update_tag_mismatch", status: 502, params: { fetched: tagObj["2026.1.2"], listed: "0".repeat(40) } });
    expect(head(dir)).toBe(was);
  });

  test("refused after the fetch: a local tag of that name", async () => {
    const dir = checkout();
    gitIn(dir, ["tag", "v2026.1.2"]); // a local tag of that name, on another object
    expect(await refusal(updater(dir).apply("v2026.1.2"))).toMatchObject({ code: "update_tag_mismatch", status: 502, params: { local: true } });
    expect(gitIn(dir, ["rev-parse", "v2026.1.2"]).trim()).toBe(commitOf["2026.1.1"]); // not overwritten
  });

  test("refused after the fetch: another version inside", async () => {
    const dir = checkout();
    expect(await refusal(updater(dir).apply("v2026.1.4"))).toMatchObject({ code: "update_tag_mismatch", params: { version: "2026.1.9" } });
    expect(head(dir)).toBe(commitOf["2026.1.1"]);
  });

  test("a redirecting git server: update_fetch, nothing moved", async () => {
    const dir = checkout();
    // a git server of this test's own (gh.answer would redirect every test's fetch while this one runs)
    const asked: string[] = [];
    const redirect = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => { asked.push(new URL(req.url).pathname); return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/x" } }); } });
    try {
      const s = updateSource(`http://127.0.0.1:${redirect.port}/${REPO}`, true).source!;
      expect(await refusal(updater(dir, { source: s }).apply("v2026.1.2"))).toMatchObject({ code: "update_fetch", status: 502 });
    } finally { await redirect.stop(true); }
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((p) => p.startsWith(`/git/${REPO}.git/`))).toBe(true); // the fetch asked the git side, which redirected
    expect(head(dir)).toBe(commitOf["2026.1.1"]);
  });

  test("the checkout's url.insteadOf to elsewhere: update_fetch, nothing moved", async () => {
    const dir = checkout();
    gitIn(dir, ["config", "url.http://127.0.0.1:1/.insteadOf", source().git]);
    const r: any = await refusal(updater(dir).apply("v2026.1.2"));
    expect(r).toMatchObject({ code: "update_fetch", status: 502 });
    expect(r.params.line).not.toContain("http://"); // URLs left out of the line
    expect(head(dir)).toBe(commitOf["2026.1.1"]);
  });

  test("the check fails: back to the commit before, the dependencies again after an install; the record says so", async () => {
    const dir = checkout();
    let ensured = 0;
    const { apply, rec } = updater(dir, {
      prepare: async () => ({ ok: false, code: "restart_start", installed: true, error: "does not load", detail: "boom" }),
      ensureDeps: async () => { ensured++; return { ok: true, installed: true, check: { ok: true, checked: 0 } }; },
    });
    const r: any = await refusal(apply("v2026.1.2"));
    expect(r).toMatchObject({ code: "update_check_failed", status: 409, params: { stage: "start", detail: "boom", rolledBack: true, installed: true } });
    expect([head(dir), gitIn(dir, ["symbolic-ref", "HEAD"]).trim(), ensured]).toEqual([commitOf["2026.1.1"], "refs/heads/main", 1]);
    expect(rec.records.map((x) => [x.ok, x.code, x.rolledBack, x.pending])).toEqual([[false, "update_unchecked", undefined, true], [false, "update_check_failed", true, undefined]]);
    expect(gitIn(dir, ["status", "--porcelain"]).trim()).toBe("");
  });

  // (Stage 13.2f) the shown commands are run as they are (the git ones: no real install here)
  const status = (rec: Rec) => ({ restartNeeded: true, last: { at: 1, ...rec.records.at(-1) } });
  test.each([["main", "git reset --keep"], ["detached", "git checkout --detach"]])("the check and the roll back fail (%s): rolledBack false; what to run by hand goes back; a HEAD someone moved gets none", async (how, cmd) => {
    const dir = checkout(), from = commitOf["2026.1.1"]!, lock = join(dir, ".git", "index.lock");
    if (how === "detached") gitIn(dir, ["checkout", "-q", "--detach", "v2026.1.1"]);
    const failing = (then: () => void) => updater(dir, { prepare: async () => { then(); return { ok: false, code: "restart_start", installed: true, error: "does not load", detail: "" }; } });
    const a = failing(() => writeFileSync(lock, "")); // (another git at work: the roll back's git refuses)
    expect(await refusal(a.apply("v2026.1.2"))).toMatchObject({ code: "update_check_failed", params: { rolledBack: false } });
    expect([head(dir), a.rec.records.at(-1).rolledBack]).toEqual([commitOf["2026.1.2"]!, false]);
    rmSync(lock);
    const left = await a.u.unfinished(status(a.rec));
    expect(left).toEqual({ what: "back", commands: [`${cmd} ${from}`, "bun install --frozen-lockfile"] });
    // started with that version: it does start; an update under way: its step instead
    expect(await a.u.unfinished({ ...status(a.rec), restartNeeded: false })).toBeUndefined();
    expect(await a.u.unfinished({ ...status(a.rec), applying: { step: "deps", since: 1 } })).toBeUndefined();
    // on another branch at that commit: `git reset` would move it
    gitIn(dir, ["checkout", "-q", "-b", "mine"]);
    expect(await a.u.unfinished(status(a.rec))).toEqual({ what: "back" });
    gitIn(dir, ["checkout", "-q", ...(how === "main" ? ["main"] : ["--detach", "v2026.1.2"])]);
    gitIn(dir, left!.commands![0]!.split(" ").slice(1));
    expect([head(dir), gitIn(dir, ["status", "--porcelain"]).trim(), await a.u.unfinished(status(a.rec))]).toEqual([from, "", undefined]);
    // someone commits while the check runs: left alone
    const b = failing(() => gitIn(dir, ["commit", "-q", "--allow-empty", "-m", "mine"]));
    expect(await refusal(b.apply("v2026.1.2"))).toMatchObject({ params: { rolledBack: false } });
    expect([gitIn(dir, ["rev-parse", "HEAD^"]).trim(), await b.u.unfinished(status(b.rec))]).toEqual([commitOf["2026.1.2"]!, { what: "back" }]); // (Stage 13.2q: said, no command)
    // the server started from there since: it does start
    expect(await b.u.unfinished({ ...status(b.rec), restartNeeded: false })).toBeUndefined();
  });

  // (Stage 13.2q) a git that stops among the files (here a folder it cannot write, after package.json): the commands are
  // run as shown, and what the person changed is in the folder or the stash
  const version = (dir: string) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  const START = "src/start-check.ts";
  const goBack = async (dir: string, u: ReturnType<typeof updater>["u"], rec: Rec, git: string[]) => {
    const from = commitOf["2026.1.1"]!, install = "bun install --frozen-lockfile";
    // (whatever package.json says now: the old version again, or the new one)
    for (const restartNeeded of [false, true]) expect(await u.unfinished({ ...status(rec), restartNeeded })).toEqual({ what: "back", commands: [...git, install] });
    for (const c of git) gitIn(dir, c.split(" ").slice(1));
    expect([head(dir), version(dir), readFileSync(join(dir, START), "utf8"), readdirSync(join(dir, "only")), gitIn(dir, ["status", "--porcelain", "--untracked-files=no"])]).toEqual([from, "2026.1.1", gitIn(dir, ["show", `${from}:${START}`]), ["2026.1.1.txt"], ""]);
    // (Stage 13.3e) seen as it was before: the person's own change to a file of the release is not that failure again
    const seen: any[] = [];
    expect(await u.unfinished({ ...status(rec), restartNeeded: false }, (l) => seen.push(l))).toBeUndefined();
    expect(seen).toEqual([expect.objectContaining({ ok: false, rolledBack: true })]);
    writeFileSync(join(dir, "notes.txt"), "mine\n");
    expect(await u.unfinished({ restartNeeded: false, last: seen[0] })).toBeUndefined();
    gitIn(dir, ["checkout", "-q", "--", "notes.txt"]);
  };
  const mine = (dir: string) => existsSync(join(dir, "mine.txt")) ? readFileSync(join(dir, "mine.txt"), "utf8") : gitIn(dir, ["show", "stash@{0}^3:mine.txt"]);
  const at = (how: string) => { const dir = checkout(); if (how === "detached") gitIn(dir, ["checkout", "-q", "--detach", "v2026.1.1"]); return dir; };

  test("(Stage 13.2q) the roll back stops among the files: package.json is the old one, HEAD the new; not \"restart\", and the commands go back with the person's changes in the stash", async () => {
    const dir = at("main"), src = join(dir, "src");
    const { u, apply, rec } = updater(dir, { prepare: async () => {
      writeFileSync(join(dir, "keep.txt"), "my change\n"); put(dir, "mine.txt", "my file\n");
      chmodSync(src, 0o555);
      return { ok: false, code: "restart_start", installed: false, error: "does not load", detail: "" };
    } });
    try { expect(await refusal(apply("v2026.1.3"))).toMatchObject({ code: "update_check_failed", params: { rolledBack: false } }); } finally { chmodSync(src, 0o755); }
    expect([head(dir), version(dir)]).toEqual([commitOf["2026.1.3"]!, "2026.1.1"]);
    await goBack(dir, u, rec, ["git stash -u", `git reset --keep ${commitOf["2026.1.1"]}`]);
    expect([mine(dir), gitIn(dir, ["show", "stash@{0}:keep.txt"])]).toEqual(["my file\n", "my change\n"]);
  });

  test("(Stage 13.2q) the move stops among the files: update_move recorded as not rolled back, the commands go back; the release can be taken again", async () => {
    const dir = at("main"), src = join(dir, "src");
    put(dir, "mine.txt", "my file\n");
    const { u, apply, rec } = updater(dir);
    chmodSync(src, 0o555);
    try { expect(await refusal(apply("v2026.1.3"))).toMatchObject({ code: "update_move", status: 500, params: { rolledBack: false } }); } finally { chmodSync(src, 0o755); }
    expect([head(dir), version(dir), rec.records.map((r) => [r.code, r.rolledBack])]).toEqual([commitOf["2026.1.1"]!, "2026.1.3", [["update_unchecked", undefined], ["update_move", false]]]);
    await goBack(dir, u, rec, ["git stash -u"]);
    expect(mine(dir)).toBe("my file\n");
    await apply("v2026.1.2");
    expect([head(dir), await u.unfinished(status(rec))]).toEqual([commitOf["2026.1.2"]!, undefined]);
  });

  test("(Stage 13.3n) the move stops after new files only: recorded and said, the files go to the stash; a file of the person's at such a path is refused by git before anything moves, and not said", async () => {
    const dir = at("main");
    // git ends at the second of the release's new files
    put(dir, ".git/info/attributes", ".new/b.txt filter=stop\n");
    for (const [k, v] of [["clean", "cat"], ["smudge", "false"], ["required", "true"]]) gitIn(dir, ["config", `filter.stop.${k}`, v!]);
    const { u, apply, rec } = updater(dir);
    expect(await refusal(apply("v2026.1.5"))).toMatchObject({ code: "update_move", params: { rolledBack: false } });
    expect([head(dir), gitIn(dir, ["status", "--porcelain", "-uall"])]).toEqual([commitOf["2026.1.1"]!, "?? .new/a.txt\n"]);
    await goBack(dir, u, rec, ["git stash -u"]);
    put(dir, ".new/a.txt", "mine\n");
    const mineThere = updater(dir);
    expect(((await refusal(mineThere.apply("v2026.1.5"))) as any).params.rolledBack).toBeUndefined();
    expect([mineThere.rec.records, readFileSync(join(dir, ".new", "a.txt"), "utf8")]).toEqual([[], "mine\n"]);
  });

  test("(Stage 13.2q) the move at its time limit: git takes its index.lock away, so the commands work", async () => {
    const dir = at("main"), slow = join(dir, ".git", "slow");
    // a filter that hangs on the file after package.json
    put(dir, ".git/info/attributes", `${START} filter=slow\n`);
    gitIn(dir, ["config", "filter.slow.smudge", `cat; test ! -e "${slow}" || sleep 60`]);
    writeFileSync(slow, "");
    const { u, apply, rec } = updater(dir, { moveMs: 2500 });
    expect(await refusal(apply("v2026.1.3"))).toMatchObject({ code: "update_move", params: { rolledBack: false } });
    rmSync(slow);
    expect([version(dir), existsSync(join(dir, ".git", "index.lock"))]).toEqual(["2026.1.3", false]);
    await goBack(dir, u, rec, ["git stash -u"]);
  }, 20_000);

  test.each(["main", "detached"])("(Stage 13.2q) the move fails with HEAD at the release (%s): undone and recorded as after a failed check; one that changed nothing is only refused", async (how) => {
    const bin = join(tmp, `late-git-${how}`), real = Bun.which("git", { PATH: GIT_PATH })!;
    // the real git, whose move ends with exit 1 (`done`: after it, else before)
    put(bin, "git", `#!/bin/sh\ncase " $* " in *" merge --ff-only "*|*" checkout --quiet --detach ${commitOf["2026.1.2"]} "*) [ -e "${bin}/done" ] && "${real}" "$@"; exit 1;; esac\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const dir = at(how);
    let ensured = 0;
    const o = { env: { PATH: `${bin}:${GIT_PATH}`, HOME: join(tmp, "home") }, ensureDeps: async () => { ensured++; return { ok: true as const, installed: false, check: { ok: true as const, checked: 0 } }; } };
    const none = updater(dir, o);
    expect(((await refusal(none.apply("v2026.1.2"))) as any).params.rolledBack).toBeUndefined();
    expect([head(dir), none.rec.records]).toEqual([commitOf["2026.1.1"]!, []]);
    writeFileSync(join(bin, "done"), "");
    const { u, apply, rec } = updater(dir, o);
    expect(await refusal(apply("v2026.1.2"))).toMatchObject({ code: "update_move", params: { rolledBack: true } });
    expect([head(dir), version(dir), ensured, rec.records.map((r) => [r.code, r.rolledBack]), await u.unfinished(status(rec))]).toEqual([commitOf["2026.1.1"]!, "2026.1.1", 1, [["update_unchecked", undefined], ["update_move", true]], undefined]);
  });

  test("(Stage 13.3e) the server died while it rolled back, package.json still the new one: said though this server started with it; a clean one is not, nor a later change of the person's", async () => {
    const dir = at("main"), from = commitOf["2026.1.1"]!;
    const { u, apply, rec } = updater(dir);
    await apply("v2026.1.2");
    const st = { restartNeeded: false, last: { at: 1, ...rec.records[0] } };
    expect(st.last).toMatchObject({ pending: true, code: "update_unchecked" });
    writeFileSync(join(dir, "notes.txt"), "release 2026.1.1\n"); // (git writes notes.txt before package.json)
    expect(await u.unfinished(st)).toEqual({ what: "back", commands: ["git stash", `git reset --keep ${from}`, "bun install --frozen-lockfile"] });
    gitIn(dir, ["checkout", "-q", "--", "notes.txt"]);
    put(dir, "only/2026.1.1.txt", "x\n"); // (Stage 13.3n) a file only the version before has, written already
    expect(await u.unfinished(st)).toEqual({ what: "back", commands: ["git stash -u", `git reset --keep ${from}`, "bun install --frozen-lockfile"] });
    rmSync(join(dir, "only/2026.1.1.txt"));
    put(dir, "mine.txt", "my file\n");
    const seen: any[] = [];
    expect(await u.unfinished(st, (l) => seen.push(l))).toBeUndefined();
    expect(seen).toEqual([{ at: 1, ok: false, code: "update_unchecked", from: st.last.from, to: st.last.to }]);
    writeFileSync(join(dir, "notes.txt"), "mine\n");
    expect(await u.unfinished({ ...st, last: seen[0] })).toBeUndefined();
  });

  test("rolled back, the old dependencies not (ensureDeps fails or throws): depsRestored false in the record and the answer; `bun install` by hand until they are there", async () => {
    for (const ensureDeps of [async () => ({ ok: false as const, installed: true, error: "offline", detail: "" }), async () => { throw new Error("boom"); }]) {
      const dir = checkout();
      const { u, apply, rec } = updater(dir, { ensureDeps, prepare: async () => ({ ok: false, code: "restart_start", installed: true, error: "does not load", detail: "" }) });
      expect(await refusal(apply("v2026.1.2"))).toMatchObject({ code: "update_check_failed", params: { rolledBack: true, depsRestored: false } });
      expect([head(dir), rec.records.at(-1)]).toEqual([commitOf["2026.1.1"]!, expect.objectContaining({ rolledBack: true, depsRestored: false })]);
      put(dir, "bun.lock", JSON.stringify({ lockfileVersion: 1, workspaces: { "": {} }, packages: { a: ["a@1.0.0", "", {}, ""] } }));
      const st = { ...status(rec), restartNeeded: false };
      expect(await u.unfinished(st)).toEqual({ what: "deps", commands: ["bun install --frozen-lockfile"] });
      put(dir, "node_modules/a/package.json", JSON.stringify({ name: "a", version: "1.0.0" }));
      expect(await u.unfinished(st)).toBeUndefined();
      // (Stage 13.2q) moved on by hand since: another commit's packages are not this update's
      rmSync(join(dir, "node_modules"), { recursive: true });
      gitIn(dir, ["merge", "-q", "--ff-only", "v2026.1.2"]);
      expect(await u.unfinished(st)).toBeUndefined();
    }
  });
});

describe.skipIf(!have)("(Stage 10.9w) SR13: a stalled fetch, a long status, the restart's gate", () => {
  const left = (port: number) => {
    const r = Bun.spawnSync(["ps", "-A", "-o", "pid=,args="], { stdout: "pipe" });
    return r.stdout.toString().split("\n").filter((l) => l.includes(`127.0.0.1:${port}/`) && !l.includes("ps -A"));
  };

  test("F1: GitHub's git side never answers: update_fetch {timeout} within the limit and a grace, nothing moved, no git or helper left", async () => {
    const dir = checkout();
    const hung: Array<() => void> = [];
    gh.answer = (_req, url) => (url.pathname.startsWith("/git/") ? new Promise<Response>((r) => { hung.push(() => r(new Response(null, { status: 500 }))); }) : undefined);
    const t0 = Date.now();
    try {
      const r: any = await Promise.race([refusal(updater(dir, { fetchMs: 1500 }).apply("v2026.1.2")), Bun.sleep(12_000).then(() => "still waiting after 12 s")]);
      expect(r).toMatchObject({ code: "update_fetch", status: 502, params: { timeout: true } });
      expect(Date.now() - t0).toBeLessThan(8000);
      expect(hung.length).toBeGreaterThan(0); // it was the git side that stalled
      expect(head(dir)).toBe(commitOf["2026.1.1"]);
      expect(left(gh.port)).toEqual([]);
    } finally {
      gh.answer = undefined;
      for (const h of hung) h();
      for (const l of left(gh.port)) { try { process.kill(Number(l.trim().split(/\s+/)[0]), "SIGKILL"); } catch {} }
    }
  }, 30_000);

  test("S2: more changed files than the status output holds: update_dirty {count: \"many\"}, every time", async () => {
    const dir = checkout();
    const long = "d".repeat(60);
    for (let i = 0; i < 1000; i++) put(dir, `${long}/${"f".repeat(30)}-${i}.txt`, "a\n");
    gitIn(dir, ["add", "-A"]);
    gitIn(dir, ["commit", "-q", "-m", "many"]);
    for (let i = 0; i < 1000; i++) writeFileSync(join(dir, long, `${"f".repeat(30)}-${i}.txt`), "b\n");
    const { u } = updater(dir);
    const got: unknown[] = [];
    for (let i = 0; i < 5; i++) { const p: any = await u.preflight("v2026.1.2"); got.push(p.ok ? "ok" : `${p.code}:${p.params.count}`); }
    expect(got).toEqual(Array(5).fill("update_dirty:many"));
  }, 30_000);

  test("S3: a restart whose check passed keeps the gate until the process ends (an update in its last 100 ms: 409); one that failed lets it go", async () => {
    const routes = new Map<string, (c: any) => Promise<Response>>();
    const gate = createRestartGate();
    let restarts = 0;
    let ready: any = { ok: true, installed: false };
    registerAboutRoutes({
      route: ((path: string, _o: unknown, h: any) => { routes.set(path, h); }) as any, json: (s: number, b: unknown) => Response.json(b, { status: s }), log: () => {},
      supervised: true, service: false, restart: () => { restarts++; }, prepareRestart: async () => ready, gate,
    } as any);
    const post = () => routes.get("/api/restart")!({ req: new Request("http://127.0.0.1/api/restart", { method: "POST" }) });
    expect((await post()).status).toBe(200);
    expect([gate.busy(), gate.take("update")]).toEqual(["restart", false]);
    for (let i = 0; i < 50 && !restarts; i++) await Bun.sleep(10);
    expect(restarts).toBe(1);
    const failing = createRestartGate();
    routes.clear();
    ready = { ok: false, code: "restart_start", installed: false, error: "no", detail: "" };
    registerAboutRoutes({ route: ((path: string, _o: unknown, h: any) => { routes.set(path, h); }) as any, json: (s: number, b: unknown) => Response.json(b, { status: s }), log: () => {}, supervised: true, service: false, restart: () => { restarts++; }, prepareRestart: async () => ready, gate: failing } as any);
    expect((await post()).status).toBe(409);
    expect(failing.busy()).toBeUndefined();
  });
});

describe.skipIf(!have)("HTTP: POST /api/update/apply", () => {
  let ok: Srv, bad: Srv, none: Srv, gh2: FakeGithub;
  let okDir: string, badDir: string;
  const rootHead = () => gitIn(ROOT, ["rev-parse", "HEAD"]).trim();
  let rootBefore = "";
  beforeAll(async () => {
    rootBefore = rootHead();
    okDir = checkout();
    badDir = checkout();
    gh2 = fakeGithub({ repo: REPO, git: remote, releases: [ghRelease("v2026.1.3"), ghRelease("v2026.1.2")] });
    for (const [t, s] of Object.entries(tagObj)) gh2.tagRefs.set(`v${t}`, { sha: s, type: "tag" });
    [ok, bad, none] = await Promise.all([
      startServer({ home: join(tmp, "h-ok"), env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh.port}/piayn-test/piayn`, PIAYN_UPDATE_ROOT: okDir } }),
      startServer({ home: join(tmp, "h-bad"), env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh2.port}/piayn-test/piayn`, PIAYN_UPDATE_ROOT: badDir } }),
      startServer({ home: join(tmp, "h-none"), env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh2.port}/piayn-test/piayn` } }),
    ]);
  }, 60_000);
  // (Stage 11.9f) the servers' stops awaited before tmpHome removes their homes (tests/update.test.ts)
  afterAll(async () => { await Promise.all([ok?.stop(), bad?.stop(), none?.stop()]); gh2?.stop(); });

  test("not supervised: moved and checked, restart by hand; the status says restartNeeded; a stale tag 409", async () => {
    const c = client(ok.base);
    expect((await c.post("/api/update/check", {})).status).toBe(200);
    const g = await c.get("/api/update");
    expect(g.j).toMatchObject({ available: true, disk: { version: "2026.1.1" }, latest: { tag: "v2026.1.2" }, apply: { ok: true, how: "branch" }, supervised: false });
    expect(await c.post("/api/update/apply", { tag: "v2026.1.1" })).toMatchObject({ status: 409, j: { code: "update_stale", params: { latest: "v2026.1.2" } } });
    expect(await c.post("/api/update/apply", { tag: 7 })).toMatchObject({ status: 400, j: { code: "update_bad_body" } });
    // (Stage 13.3e) a move git refuses, nothing changed: no record of it
    const lock = join(okDir, ".git", "index.lock"), kept = () => JSON.parse(readFileSync(join(tmp, "h-ok", "data", "update.json"), "utf8")).last;
    writeFileSync(lock, "");
    expect(await c.post("/api/update/apply", { tag: "v2026.1.2" })).toMatchObject({ status: 500, j: { code: "update_move" } });
    const same = (await c.get("/api/update")).j;
    expect([same.last, same.unfinished, kept(), head(okDir), existsSync(lock)]).toEqual([undefined, undefined, undefined, commitOf["2026.1.1"], true]);
    rmSync(lock);
    const r = await c.post("/api/update/apply", { tag: "v2026.1.2" });
    expect([r.status, r.j]).toEqual([200, { ok: true, from: { sha: commitOf["2026.1.1"], version: "2026.1.1", branch: "main" }, to: { sha: commitOf["2026.1.2"], tag: "v2026.1.2" }, installed: false, restart: "manual" }]);
    expect(head(okDir)).toBe(commitOf["2026.1.2"]);
    const after = (await c.get("/api/update")).j;
    expect(after).toMatchObject({ available: false, restartNeeded: true, disk: { version: "2026.1.2" }, last: { ok: true, to: { tag: "v2026.1.2" }, restart: "manual" } });
    expect(after.applying).toBeUndefined();
    expect(kept().to.sha).toBe(commitOf["2026.1.2"]);
    expect(await c.post("/api/update/apply", { tag: "v2026.1.2" })).toMatchObject({ status: 409, j: { code: "update_none" } });
  });

  test("a release that does not start: rolled back (the real start check), 409 update_check_failed; two at once: one 409 update_busy", async () => {
    const c = client(bad.base);
    expect((await c.post("/api/update/check", {})).status).toBe(200);
    const [a, b] = await Promise.all([c.post("/api/update/apply", { tag: "v2026.1.3" }), c.post("/api/update/apply", { tag: "v2026.1.3" })]);
    const codes = [a.j.code, b.j.code].sort();
    expect(codes).toEqual(["update_busy", "update_check_failed"]);
    const failed = a.j.code === "update_check_failed" ? a : b;
    expect([failed.status, failed.j.params.stage, failed.j.params.rolledBack]).toEqual([409, "start", true]);
    expect([head(badDir), gitIn(badDir, ["symbolic-ref", "HEAD"]).trim()]).toEqual([commitOf["2026.1.1"], "refs/heads/main"]);
    const st = (await c.get("/api/update")).j;
    expect([st.available, st.restartNeeded, st.last]).toEqual([true, false, expect.objectContaining({ ok: false, code: "update_check_failed", rolledBack: true })]);
    expect(st.unfinished).toBeUndefined();
    // (Stage 13.2f) the roll back fails too: the status says what to run, the switch's answer as well
    writeFileSync(join(badDir, ".git", "test-lock"), "");
    expect(await c.post("/api/update/apply", { tag: "v2026.1.3" })).toMatchObject({ status: 409, j: { code: "update_check_failed", params: { rolledBack: false } } });
    const unfinished = { what: "back", commands: [`git reset --keep ${commitOf["2026.1.1"]}`, "bun install --frozen-lockfile"] };
    expect((await c.get("/api/update")).j).toMatchObject({ restartNeeded: true, last: { rolledBack: false }, unfinished: { ...unfinished, lock: ".git/index.lock" } });
    expect((await c.post("/api/update", { auto: true })).j.status).toMatchObject({ unfinished });
  });

  test("(Stage 13.3e) the server and its git are killed while git writes the files: the next start says so, and the lock file git left, which stays; put right by hand, it is not said again", async () => {
    const dir = checkout(), home = join(tmp, "h-dies"), slow = join(dir, ".git", "slow"), lock = join(dir, ".git", "index.lock");
    // a filter that hangs on the file after package.json, and names its git
    put(dir, ".git/info/attributes", "src/start-check.ts filter=slow\n");
    gitIn(dir, ["config", "filter.slow.smudge", `cat; test ! -e "${slow}" || { echo $PPID > "${slow}"; sleep 60; }`]);
    writeFileSync(slow, "");
    const start = () => startServer({ home, env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh2.port}/piayn-test/piayn`, PIAYN_UPDATE_ROOT: dir } });
    let s = await start();
    try {
      let c = client(s.base);
      expect((await c.post("/api/update/check", {})).status).toBe(200);
      const cut = c.post("/api/update/apply", { tag: "v2026.1.3" }).catch(() => {});
      const git = await poll("git at the file after package.json", () => Number(readFileSync(slow, "utf8")));
      process.kill(s.pid, "SIGKILL");
      try { process.kill(-git, "SIGKILL"); } catch {} // (or the lifeline was first)
      await cut;
      await s.stop();
      rmSync(slow);
      s = await start();
      c = client(s.base);
      const get = async () => (await c.get("/api/update")).j;
      const commands = ["git stash -u", "bun install --frozen-lockfile"];
      const st = await get();
      expect([head(dir), st.disk.version, st.restartNeeded, st.last?.pending, st.unfinished]).toEqual([commitOf["2026.1.1"], "2026.1.3", false, true, { what: "back", lock: ".git/index.lock", commands }]);
      expect(existsSync(lock)).toBe(true);
      expect(() => gitIn(dir, ["stash", "-u"])).toThrow("index.lock");
      rmSync(lock); // (by hand, as the page says)
      expect((await get()).unfinished).toEqual({ what: "back", commands });
      // (Stage 13.3n) another way than the card's leaves the release's new file: still said, and nothing written down
      gitIn(dir, ["reset", "-q", "--hard"]);
      expect(gitIn(dir, ["status", "--porcelain", "-uall"])).toBe("?? only/2026.1.3.txt\n");
      const still = await get();
      expect([still.unfinished, still.last.pending]).toEqual([{ what: "back", commands }, true]);
      gitIn(dir, ["stash", "-u"]);
      expect(gitIn(dir, ["status", "--porcelain"])).toBe("");
      put(dir, "mine.txt", "my file\n"); // (one no release has: not counted)
      // seen as it was before at the next start already (no page asked): then a change of the person's is not that failure
      await s.stop();
      s = await start();
      c = client(s.base);
      const kept = () => JSON.parse(readFileSync(join(home, "data", "update.json"), "utf8")).last;
      await poll("the record settled", () => !kept().pending);
      expect(kept()).toEqual({ at: st.last.at, ok: false, code: "update_unchecked", rolledBack: true, from: st.last.from, to: st.last.to, restart: "manual" });
      writeFileSync(join(dir, "notes.txt"), "mine\n");
      expect((await get()).unfinished).toBeUndefined();
    } finally { await s.stop(); }
  }, 60_000);

  test("a stub server without PIAYN_UPDATE_ROOT: 409 update_off, and the worktree the tests run from is where it was", async () => {
    const c = client(none.base);
    expect((await c.post("/api/update/check", {})).status).toBe(200);
    const g = (await c.get("/api/update")).j;
    expect([g.disk, g.available]).toEqual([undefined, false]); // the running version (this worktree's) is newer than these
    expect(await c.post("/api/update/apply", { tag: "v2026.1.3" })).toMatchObject({ status: 409, j: { code: "update_off" } });
    expect(rootHead()).toBe(rootBefore);
  });
});

// (Stage 10.9o U3) the supervised path: serve's default (D547) is a supervisor with the server as its child — [Update]
// answers restart "auto", the server exits 75 after the answer and the supervisor starts a new one (another boot id),
// which reads the moved checkout. Once (a real supervised server: seconds).
describe.skipIf(!have)("HTTP: [Update] under serve's supervisor", () => {
  test("restart auto: a new server (another boot id) answers; the checkout at the tag, its version on disk, nothing to restart for; applied once", async () => {
    const dir = checkout();
    const fakeHome = join(tmp, "sv-fake-home");
    mkdirSync(fakeHome, { recursive: true });
    const s = await spawnServe({ home: join(tmp, "h-sv"), supervise: "default", env: { HOME: fakeHome, PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh.port}/piayn-test/piayn`, PIAYN_UPDATE_ROOT: dir } });
    try {
      const c = client(s.base);
      const before = (await c.get("/api/me")).j;
      expect([before.supervised, typeof before.boot]).toEqual([true, "string"]);
      expect((await c.post("/api/update/check", {})).status).toBe(200);
      expect((await c.get("/api/update")).j).toMatchObject({ available: true, supervised: true, disk: { version: "2026.1.1" }, apply: { ok: true, how: "branch" } });
      const r = await c.post("/api/update/apply", { tag: "v2026.1.2" });
      expect([r.status, r.j.restart, r.j.to?.tag, r.j.installed]).toEqual([200, "auto", "v2026.1.2", false]);
      let next: any;
      await poll("a new server", async () => {
        try { const m = await (await fetch(`${s.base}/api/me`)).json() as any; if (m?.boot && m.boot !== before.boot) next = m; } catch {}
        return !!next;
      }, { ms: 30_000, every: 100 });
      expect(next.supervised).toBe(true);
      const st = (await c.get("/api/update")).j;
      expect([head(dir), gitIn(dir, ["symbolic-ref", "HEAD"]).trim(), st.disk, st.restartNeeded, st.available, st.last?.ok, st.last?.restart]).toEqual([commitOf["2026.1.2"], "refs/heads/main", { version: "2026.1.2" }, false, false, true, "auto"]);
      expect(s.out().match(/update: v2026\.1\.2 applied/g)?.length).toBe(1);
      expect(s.out().match(/piayn listening on /g)?.length).toBe(2);
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
  }, 90_000);
});
