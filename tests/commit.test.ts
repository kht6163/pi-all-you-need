// Making a commit from the Changes view (Stage 9.9e, D474-D476; src/commit.ts): the server's own git plumbing on a
// local project's runner in temp repositories — only the checked paths go in (a temporary index: other changes and what
// the owner staged elsewhere stay), every status kind, a first commit, a worktree's branch, nothing the repository names
// is started (hook, fsmonitor, reference-transaction, gpg.program: marker files), the refusals (signing, a filter, a
// secret, a merge, a detached HEAD, index.lock, nothing to commit, a path not listed), the preview's tree / HEAD
// compare-and-set, the ref's compare-and-set, the soft undo and its refusals, the message / author checks, the notes.
// Run: bun test tests/commit.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkAuthor, checkMessage, commitInfo, commitNoteText, makeCommit, previewCommit, undoCommit, undoNoteText, type CommitTarget } from "../src/commit.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { setMasking } from "../src/mask.ts";
import { WIN32_PATHS } from "../src/path-flavor.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { copyRepo, NO_AUTO_GC, withGitPath } from "./helpers/git-remote.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-commit-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const ownGit = hostGitFor(fakeHome, { trim: true });
/** (Stage 10.6ax) The test's git with git's own program first in PATH (macOS: not /usr/bin/git, the xcrun shim). */
const hostGit = (cwd: string, args: string[], env: Record<string, string> = {}) => ownGit(cwd, args, { PATH: withGitPath(), ...env });
const runDir = join(tmp, "run");
mkdirSync(join(runDir, "pgids"), { recursive: true });
const helperJs = join(runDir, "fs-helper.js");
await buildFsHelper(helperJs, true);
const hostHome = join(tmp, "host-home");
mkdirSync(hostHome, { recursive: true, mode: 0o700 });
// (Stage 10.6ax) the project's commands with git's own program first in PATH (macOS: HOST_PATH's git is the xcrun shim
// unless Homebrew's comes first; the same git otherwise)
const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, hostHome, hostEnv: (h) => { const e = hostToolEnv(h, {}); return { ...e, PATH: withGitPath(e.PATH) }; } });
afterAll(() => runners.stop());

const ME = { name: "Commit Tester", email: "ct@example.com" };
let n = 0;
/**
 * A repository with a first commit (a.txt b.txt c.txt gone.txt old.txt, an identity in its config). (Stage 10.6ax) A
 * copy of the one made first for its kind (identity, commit): five git runs a repository before, none now; the
 * repositories of a kind share that first commit, and no test compares ids across repositories.
 */
const templates = new Map<string, string>();
function repo(name: string, o: { identity?: boolean; commit?: boolean } = {}): string {
  const kind = `${o.identity !== false ? "id" : "noid"}-${o.commit !== false ? "commit" : "none"}`;
  let made = templates.get(kind);
  if (!made) {
    made = join(tmp, "templates", kind);
    mkdirSync(made, { recursive: true });
    hostGit(made, ["init", "-q"]);
    if (o.identity !== false) { hostGit(made, ["config", "user.name", ME.name]); hostGit(made, ["config", "user.email", ME.email]); }
    for (const f of ["a.txt", "b.txt", "c.txt", "gone.txt", "old.txt"]) writeFileSync(join(made, f), `${f}\n`);
    if (o.commit !== false) { hostGit(made, ["add", "-A"]); hostGit(made, [...NO_AUTO_GC, "commit", "-qm", "first"]); }
    templates.set(kind, made);
  }
  return realpathSync(copyRepo(made, join(tmp, name)));
}
// the system config the commit reads (GIT_CONFIG_SYSTEM): a file of the test's, never /etc/gitconfig
const sysEmpty = join(tmp, "system-empty.gitconfig");
writeFileSync(sysEmpty, "");
const target = (root: string, more: Partial<CommitTarget> = {}): CommitTarget => ({ runner: runners.get({ id: `pcommit${String(++n).padStart(4, "0")}`, path: root }), root, globalFiles: [], systemFile: sysEmpty, ...more });
const refusal = (p: Promise<unknown>) => p.then((x) => ({ ok: x }), (e: any) => ({ status: e.status, code: e.code, ...(e.params ? { params: e.params } : {}) }));
/** preview then commit with the preview's tree and head. */
async function commitPaths(t: CommitTarget, paths: { path: string; from?: string }[], message = "a subject\n\nthe body", more: Record<string, unknown> = {}) {
  const p = await previewCommit(t, { paths });
  return makeCommit(t, { paths, message, head: p.head, tree: p.tree, ...more });
}
const show = (dir: string, rev = "HEAD") => hostGit(dir, ["show", "--no-renames", "--name-status", "--format=%s|%an <%ae>|%cn|%P", rev]).split("\n").filter(Boolean);

describe("a commit of the checked paths", () => {
  test("only the checked paths: another change and what the owner staged elsewhere stay; the index of the paths matches HEAD", async () => {
    const R = repo("only");
    writeFileSync(join(R, "a.txt"), "a changed\n");
    writeFileSync(join(R, "b.txt"), "b staged\n");
    hostGit(R, ["add", "b.txt"]);
    writeFileSync(join(R, "b.txt"), "b staged\nb more\n"); // staged and changed again (as git add -p leaves it)
    writeFileSync(join(R, "c.txt"), "c changed\n");
    const t = target(R);
    const head0 = hostGit(R, ["rev-parse", "HEAD"]);
    const pv = await previewCommit(t, { paths: [{ path: "a.txt" }] });
    expect(pv).toMatchObject({ head: head0, branch: "main", files: [{ path: "a.txt", status: "M" }], stats: { files: 1, added: 1, removed: 1 }, warnings: [], identity: { ...ME, from: "repo" }, hooks: [] });
    const made = await makeCommit(t, { paths: [{ path: "a.txt" }], message: "\nchange a  \r\n\r\nwhy\r\n\r\n", head: pv.head, tree: pv.tree });
    expect(made).toMatchObject({ branch: "main", ref: "refs/heads/main", parent: head0, subject: "change a", files: 1, paths: ["a.txt"] });
    expect(made.indexStale).toBeUndefined();
    expect(made.sha).toBe(hostGit(R, ["rev-parse", "HEAD"]));
    expect(show(R)).toEqual([`change a|${ME.name} <${ME.email}>|${ME.name}|${head0}`, "M\ta.txt"]);
    expect(hostGit(R, ["log", "-1", "--format=%B"])).toBe("change a\n\nwhy");
    // the worktree and the rest of the index as they were
    expect(hostGit(R, ["status", "--porcelain=v1"]).split("\n").sort()).toEqual(["MM b.txt", " M c.txt"].sort());
    expect(hostGit(R, ["diff", "--cached", "--name-only"])).toBe("b.txt");
    expect(hostGit(R, ["show", ":b.txt"])).toBe("b staged");
    expect(readFileSync(join(R, "a.txt"), "utf8")).toBe("a changed\n");
    // no temporary index left in the git folder
    expect(readdirSync(join(R, ".git")).filter((f) => f.startsWith("piayn-commit-"))).toEqual([]);
  }, 30_000);

  test("every kind in one commit: modified, deleted, new, renamed in the index, binary; a first commit; a worktree's branch", async () => {
    const R = repo("kinds");
    writeFileSync(join(R, "a.txt"), "a2\n");
    rmSync(join(R, "gone.txt"));
    writeFileSync(join(R, "new.txt"), "new\n");
    hostGit(R, ["mv", "old.txt", "renamed.txt"]);
    writeFileSync(join(R, "img.bin"), Buffer.from([0, 1, 2, 255, 0, 7]));
    const t = target(R);
    const paths = [{ path: "a.txt" }, { path: "gone.txt" }, { path: "new.txt" }, { path: "renamed.txt", from: "old.txt" }, { path: "img.bin" }];
    const pv = await previewCommit(t, { paths });
    expect(pv.files.map((f) => [f.path, f.status])).toEqual([["a.txt", "M"], ["gone.txt", "D"], ["new.txt", "??"], ["renamed.txt", "R"], ["img.bin", "??"]]);
    await commitPaths(t, paths, "kinds");
    expect(show(R).slice(1).sort()).toEqual(["A\timg.bin", "A\tnew.txt", "A\trenamed.txt", "D\tgone.txt", "D\told.txt", "M\ta.txt"]);
    expect(hostGit(R, ["status", "--porcelain=v1"])).toBe("");
    // a rename asked without its old path is not the listed change
    hostGit(R, ["mv", "b.txt", "b2.txt"]);
    expect(await refusal(previewCommit(t, { paths: [{ path: "b2.txt" }] }))).toEqual({ status: 404, code: "no_such_change", params: { path: "b2.txt" } });
    expect(await refusal(previewCommit(t, { paths: [{ path: "c.txt" }] }))).toMatchObject({ status: 404, code: "no_such_change" });

    const F = repo("first", { commit: false });
    const tf = target(F);
    expect(await commitInfo(tf, { worktree: false })).toMatchObject({ git: true, branch: "main", hooks: [], signing: false });
    const first = await commitPaths(tf, [{ path: "a.txt" }, { path: "b.txt" }], "first");
    expect(first.parent).toBe("");
    expect(show(F)).toEqual([`first|${ME.name} <${ME.email}>|${ME.name}|`, "A\ta.txt", "A\tb.txt"]);
    expect(hostGit(F, ["status", "--porcelain=v1"]).split("\n").sort()).toEqual(["?? c.txt", "?? gone.txt", "?? old.txt"]);

    const W = repo("wt");
    const wt = join(W, ".piayn/worktrees/4");
    hostGit(W, ["worktree", "add", "-q", "-b", "piayn/4", wt]);
    writeFileSync(join(wt, "a.txt"), "in the worktree\n");
    const tw = target(W, { cwd: realpathSync(wt) });
    expect(await commitInfo(tw, { worktree: true })).toMatchObject({ git: true, branch: "piayn/4", base: "main" });
    const main0 = hostGit(W, ["rev-parse", "main"]);
    const w = await commitPaths(tw, [{ path: "a.txt" }], "on the worktree");
    expect([w.branch, hostGit(W, ["rev-parse", "piayn/4"]), hostGit(W, ["rev-parse", "main"])]).toEqual(["piayn/4", w.sha, main0]);
    expect(readdirSync(join(W, ".git/worktrees/4")).filter((f) => f.startsWith("piayn-commit-"))).toEqual([]);
  }, 30_000);

  test("nothing the repository names runs: hooks, fsmonitor, reference-transaction, gpg.program (markers); hooks are reported; commit.gpgSign is refused", async () => {
    const R = repo("markers");
    const marks = join(tmp, "marks");
    mkdirSync(marks, { recursive: true });
    const prog = (name: string) => { const p = join(R, ".git", `${name}.sh`); writeFileSync(p, `#!/bin/sh\ntouch '${join(marks, name)}'\ncat >/dev/null 2>&1\nexit 0\n`); chmodSync(p, 0o755); return p; };
    for (const h of ["pre-commit", "commit-msg", "post-commit", "prepare-commit-msg", "reference-transaction"]) { writeFileSync(join(R, ".git/hooks", h), `#!/bin/sh\ntouch '${join(marks, h)}'\n`); chmodSync(join(R, ".git/hooks", h), 0o755); }
    writeFileSync(join(R, ".pre-commit-config.yaml"), "repos: []\n");
    hostGit(R, ["add", ".pre-commit-config.yaml"]); hostGit(R, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "cfg"]);
    writeFileSync(join(R, "a.txt"), "a2\n");
    // (set after the test's own git: its status would start the fsmonitor program)
    hostGit(R, ["config", "core.fsmonitor", prog("fsmonitor")]);
    hostGit(R, ["config", "gpg.program", prog("gpg")]);
    hostGit(R, ["config", "gpg.ssh.program", prog("gpgssh")]);
    const t = target(R);
    const info = await commitInfo(t, { worktree: false });
    expect(info).toMatchObject({ git: true, branch: "main", signing: false, identity: { ...ME, from: "repo" } });
    expect(info.hooks.sort()).toEqual([".pre-commit-config.yaml", "commit-msg", "post-commit", "pre-commit", "prepare-commit-msg"]);
    const made = await commitPaths(t, [{ path: "a.txt" }], "no hooks");
    expect(made.sha).toBe(hostGit(R, ["rev-parse", "HEAD"]));
    // an undo too (update-ref again)
    expect(await undoCommit(t, { sha: made.sha, parent: made.parent, ref: made.ref, at: 1 }, made.sha, [])).toEqual({ sha: made.sha, branch: "main", parent: made.parent });
    expect(readdirSync(marks)).toEqual([]);
    // signing asked by the repository: refused (never signed, never made without)
    hostGit(R, ["config", "commit.gpgSign", "true"]);
    expect((await commitInfo(t, { worktree: false })).signing).toBe(true);
    expect(await refusal(previewCommit(t, { paths: [{ path: "a.txt" }] }))).toEqual({ status: 409, code: "commit_needs_signing" });
    hostGit(R, ["config", "--unset", "commit.gpgSign"]);
    // ... or by the owner's global file (a local project)
    const g = join(tmp, "global.gitconfig");
    writeFileSync(g, "[commit]\n\tgpgsign = yes\n[user]\n\tname = Global Name\n");
    expect(await commitInfo(target(R, { globalFiles: [g] }), { worktree: false })).toMatchObject({ signing: true, identity: { ...ME, from: "repo" } });
    expect(readdirSync(marks)).toEqual([]);
  }, 30_000);

  test("refusals: a filter (LFS), a known secret / a token shape, a secret-like warning to acknowledge, a nested repository, bad requests", async () => {
    maskingOn();
    const R = repo("refuse");
    writeFileSync(join(R, ".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n");
    hostGit(R, ["add", ".gitattributes"]); hostGit(R, ["commit", "-qm", "attrs"]);
    writeFileSync(join(R, "big.bin"), "x");
    const t = target(R);
    expect(await refusal(previewCommit(t, { paths: [{ path: "big.bin" }] }))).toEqual({ status: 409, code: "commit_refused", params: { reason: "filter", path: "big.bin" } });
    const token = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;
    writeFileSync(join(R, "cfg.txt"), `token = ${token}\n`);
    expect(await refusal(previewCommit(t, { paths: [{ path: "cfg.txt" }] }))).toEqual({ status: 409, code: "commit_secret", params: { paths: ["cfg.txt"] } });
    writeFileSync(join(R, "cfg.txt"), "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCD\n");
    const pv = await previewCommit(t, { paths: [{ path: "cfg.txt" }] });
    expect(pv.warnings).toEqual([{ kind: "secret_like", path: "cfg.txt" }]);
    expect(await refusal(makeCommit(t, { paths: [{ path: "cfg.txt" }], message: "m", head: pv.head, tree: pv.tree }))).toEqual({ status: 409, code: "commit_unacked", params: { kinds: ["secret_like"] } });
    expect((await makeCommit(t, { paths: [{ path: "cfg.txt" }], message: "m", head: pv.head, tree: pv.tree, acks: ["secret_like"] })).files).toBe(1);
    // a nested repository is a folder
    mkdirSync(join(R, "inner"));
    hostGit(join(R, "inner"), ["init", "-q"]);
    expect(await refusal(previewCommit(t, { paths: [{ path: "inner/" }] }))).toEqual({ status: 409, code: "commit_refused", params: { reason: "folder", path: "inner/" } });
    // bad requests
    for (const body of [{}, { paths: [] }, { paths: "a.txt" }, { paths: [{ path: "" }] }, { paths: [{ path: "a.txt" }, { path: "a.txt" }] }, { paths: [{ path: "a\0b" }] }]) {
      expect([body, (await refusal(previewCommit(t, body))).status]).toEqual([body, 400]);
    }
  }, 30_000);

  test("(13.0i) masking off: a change over the scan's 32 MiB is previewed and committed, nothing read for secrets; on, it is refused as before", async () => {
    const R = repo("large"), t = target(R), paths = [{ path: "large.txt" }];
    writeFileSync(join(R, "large.txt"), Buffer.alloc(33 * 1024 * 1024, "0123456789abcde\n"));
    const pv = await previewCommit(t, { paths });
    expect([pv.warnings, pv.stats]).toEqual([[], { files: 1, added: 33 * 65536, removed: 0 }]);
    maskingOn();
    expect(await refusal(previewCommit(t, { paths }))).toMatchObject({ status: 413, code: "commit_too_large" });
    setMasking(false);
    expect((await makeCommit(t, { paths, message: "m", head: pv.head, tree: pv.tree })).files).toBe(1);
  }, 60_000);

  test("states: a merge in progress (and its conflict), a detached HEAD, index.lock, nothing to commit; not a repository", async () => {
    const R = repo("states");
    hostGit(R, ["checkout", "-q", "-b", "other"]); writeFileSync(join(R, "a.txt"), "other\n"); hostGit(R, ["commit", "-qam", "o"]);
    hostGit(R, ["checkout", "-q", "main"]); writeFileSync(join(R, "a.txt"), "main\n"); hostGit(R, ["commit", "-qam", "m"]);
    try { hostGit(R, ["merge", "-q", "other"]); } catch {}
    const t = target(R);
    expect(await commitInfo(t, { worktree: false })).toMatchObject({ unavailable: "in_progress" });
    expect(await refusal(previewCommit(t, { paths: [{ path: "a.txt" }] }))).toEqual({ status: 409, code: "commit_unavailable", params: { reason: "in_progress" } });
    hostGit(R, ["merge", "--abort"]);
    hostGit(R, ["checkout", "-q", "--detach"]);
    writeFileSync(join(R, "b.txt"), "b2\n");
    expect(await refusal(previewCommit(t, { paths: [{ path: "b.txt" }] }))).toEqual({ status: 409, code: "commit_unavailable", params: { reason: "detached" } });
    hostGit(R, ["checkout", "-q", "main"]);
    writeFileSync(join(R, ".git/index.lock"), "");
    expect(await refusal(previewCommit(t, { paths: [{ path: "b.txt" }] }))).toEqual({ status: 409, code: "index_locked" });
    rmSync(join(R, ".git/index.lock"));
    // staged, then the file put back: listed (MM), but its tree is HEAD's
    hostGit(R, ["add", "b.txt"]); writeFileSync(join(R, "b.txt"), "b.txt\n");
    expect(await refusal(previewCommit(t, { paths: [{ path: "b.txt" }] }))).toEqual({ status: 409, code: "commit_empty" });
    const P = join(tmp, "plain");
    mkdirSync(P, { recursive: true });
    expect(await commitInfo(target(P), { worktree: false })).toEqual({ git: false, hooks: [], signing: false, unavailable: "not_git" });
    expect(await refusal(previewCommit(target(P), { paths: [{ path: "x" }] }))).toEqual({ status: 409, code: "commit_unavailable", params: { reason: "not_git" } });
  }, 30_000);

  test("the preview's tree and HEAD, then the ref's compare-and-set; identity from the repository, a global file or the request", async () => {
    const R = repo("cas");
    writeFileSync(join(R, "a.txt"), "a2\n");
    const t = target(R);
    const pv = await previewCommit(t, { paths: [{ path: "a.txt" }] });
    writeFileSync(join(R, "a.txt"), "a3\n"); // changed after the preview
    expect(await refusal(makeCommit(t, { paths: [{ path: "a.txt" }], message: "m", head: pv.head, tree: pv.tree }))).toEqual({ status: 409, code: "commit_changed" });
    const pv2 = await previewCommit(t, { paths: [{ path: "a.txt" }] });
    hostGit(R, ["commit", "-qm", "meanwhile", "--allow-empty"]); // HEAD moved after the preview
    expect(await refusal(makeCommit(t, { paths: [{ path: "a.txt" }], message: "m", head: pv2.head, tree: pv2.tree }))).toEqual({ status: 409, code: "commit_changed" });
    const pv3 = await previewCommit(t, { paths: [{ path: "a.txt" }] });
    // between the check and update-ref (the race): head_moved, the branch where the other commit put it
    let other = "";
    const r = await refusal(makeCommit(t, { paths: [{ path: "a.txt" }], message: "m", head: pv3.head, tree: pv3.tree }, { beforeRef: async () => { hostGit(R, ["commit", "-qm", "raced", "--allow-empty"]); other = hostGit(R, ["rev-parse", "HEAD"]); } }));
    expect(r).toEqual({ status: 409, code: "head_moved" });
    expect(hostGit(R, ["rev-parse", "HEAD"])).toBe(other);

    const N = repo("noid", { identity: false });
    writeFileSync(join(N, "a.txt"), "a2\n");
    const tn = target(N);
    expect((await commitInfo(tn, { worktree: false })).identity).toBeUndefined();
    const pn = await previewCommit(tn, { paths: [{ path: "a.txt" }] });
    expect(pn.identity).toBeUndefined();
    expect(await refusal(makeCommit(tn, { paths: [{ path: "a.txt" }], message: "m", head: pn.head, tree: pn.tree }))).toEqual({ status: 409, code: "commit_no_identity" });
    expect(await refusal(makeCommit(tn, { paths: [{ path: "a.txt" }], message: "m", head: pn.head, tree: pn.tree, author: { name: "x", email: "no-at" } }))).toMatchObject({ status: 400, code: "commit_bad_author" });
    await makeCommit(tn, { paths: [{ path: "a.txt" }], message: "m", head: pn.head, tree: pn.tree, author: { name: "Typed Name", email: "typed@example.com" } });
    expect(show(N)[0]).toContain("|Typed Name <typed@example.com>|Typed Name|");
    const g = join(tmp, "id.gitconfig");
    writeFileSync(g, "[user]\n\tname = Global Name\n\temail = global@example.com\n");
    expect((await commitInfo(target(N, { globalFiles: [join(tmp, "missing"), g] }), { worktree: false })).identity).toEqual({ name: "Global Name", email: "global@example.com", from: "global" });
  }, 30_000);

  test("undo: the last commit soft (its changes staged again); refused when HEAD moved on, when pushed, when a remote ref holds it", async () => {
    const R = repo("undo");
    writeFileSync(join(R, "a.txt"), "a2\n");
    const t = target(R);
    const head0 = hostGit(R, ["rev-parse", "HEAD"]);
    const m = await commitPaths(t, [{ path: "a.txt" }], "to undo");
    const last = { sha: m.sha, parent: m.parent, ref: m.ref, at: 1 };
    expect(await refusal(undoCommit(t, last, m.sha, [m.sha]))).toEqual({ status: 409, code: "commit_pushed" });
    expect(await refusal(undoCommit(t, last, "f".repeat(40), []))).toEqual({ status: 409, code: "commit_undo_gone" });
    expect(await refusal(undoCommit(t, undefined, m.sha, []))).toEqual({ status: 409, code: "commit_undo_gone" });
    hostGit(R, ["update-ref", "refs/remotes/origin/main", m.sha]);
    expect(await refusal(undoCommit(t, last, m.sha, []))).toEqual({ status: 409, code: "commit_pushed" });
    hostGit(R, ["update-ref", "-d", "refs/remotes/origin/main"]);
    expect(await undoCommit(t, last, m.sha, [head0])).toEqual({ sha: m.sha, branch: "main", parent: head0 });
    expect(hostGit(R, ["rev-parse", "HEAD"])).toBe(head0);
    expect(hostGit(R, ["status", "--porcelain=v1"])).toBe("M  a.txt");
    // HEAD moved on since: gone
    const m2 = await commitPaths(t, [{ path: "a.txt" }], "again");
    hostGit(R, ["commit", "-qm", "later", "--allow-empty"]);
    expect(await refusal(undoCommit(t, { sha: m2.sha, parent: m2.parent, ref: m2.ref, at: 1 }, m2.sha, []))).toEqual({ status: 409, code: "commit_undo_gone" });
    // a first commit undone: the branch goes
    const F = repo("undo-first", { commit: false });
    const tf = target(F);
    const f = await commitPaths(tf, [{ path: "a.txt" }], "root");
    expect(await undoCommit(tf, { sha: f.sha, parent: "", ref: f.ref, at: 1 }, f.sha, [])).toEqual({ sha: f.sha, branch: "main", parent: "" });
    expect(existsSync(join(F, ".git/refs/heads/main"))).toBe(false);
    expect(hostGit(F, ["status", "--porcelain=v1"]).split("\n")).toContain("A  a.txt");
  }, 30_000);
});

describe("the security review's fixes (SR1, Stage 9.9e-fix)", () => {
  test("F1: the global file read in the repository (includeIf hasconfig: signing and the author), the system file's signing", async () => {
    const R = repo("f1", { identity: false });
    hostGit(R, ["remote", "add", "origin", "https://github.com/corp/app.git"]);
    writeFileSync(join(R, "a.txt"), "a2\n");
    const corp = join(tmp, "f1-corp.gitconfig"), g = join(tmp, "f1-global.gitconfig");
    writeFileSync(corp, "[user]\n\temail = me@corp.example\n[commit]\n\tgpgSign = true\n");
    writeFileSync(g, `[user]\n\tname = Personal Name\n\temail = me@personal.example\n[includeIf "hasconfig:remote.*.url:https://github.com/corp/**"]\n\tpath = ${corp}\n`);
    const t = target(R, { globalFiles: [g] });
    expect(await commitInfo(t, { worktree: false })).toMatchObject({ signing: true, identity: { name: "Personal Name", email: "me@corp.example", from: "global" } });
    expect(await refusal(previewCommit(t, { paths: [{ path: "a.txt" }] }))).toEqual({ status: 409, code: "commit_needs_signing" });
    // the include's condition not met: the personal identity, no signing
    hostGit(R, ["remote", "set-url", "origin", "https://github.com/me/app.git"]);
    expect(await commitInfo(t, { worktree: false })).toMatchObject({ signing: false, identity: { name: "Personal Name", email: "me@personal.example", from: "global" } });
    // the system file's commit.gpgSign (a managed computer's policy)
    const sys = join(tmp, "f1-system.gitconfig");
    writeFileSync(sys, "[commit]\n\tgpgsign = true\n");
    const ts = target(R, { globalFiles: [g], systemFile: sys });
    expect((await commitInfo(ts, { worktree: false })).signing).toBe(true);
    expect(await refusal(previewCommit(ts, { paths: [{ path: "a.txt" }] }))).toEqual({ status: 409, code: "commit_needs_signing" });
    // the global file wins over the system one, the repository over both
    writeFileSync(g, "[user]\n\tname = Personal Name\n\temail = me@personal.example\n[commit]\n\tgpgsign = false\n");
    expect((await commitInfo(ts, { worktree: false })).signing).toBe(false);
    hostGit(R, ["config", "commit.gpgSign", "true"]);
    expect((await commitInfo(ts, { worktree: false })).signing).toBe(true);
  }, 30_000);

  test("F2: the author key by key (the repository's email with the global name; author.* over user.*)", async () => {
    const R = repo("f2", { identity: false });
    hostGit(R, ["config", "user.email", "work@corp.example"]);
    writeFileSync(join(R, "a.txt"), "a2\n");
    const g = join(tmp, "f2-global.gitconfig");
    writeFileSync(g, "[user]\n\tname = Global Name\n\temail = me@personal.example\n");
    const t = target(R, { globalFiles: [g] });
    expect((await commitInfo(t, { worktree: false })).identity).toEqual({ name: "Global Name", email: "work@corp.example", from: "repo" });
    await commitPaths(t, [{ path: "a.txt" }], "keyed");
    expect(show(R)[0]).toContain("|Global Name <work@corp.example>|Global Name|");
    writeFileSync(g, "[author]\n\tname = Author Name\n[user]\n\tname = Global Name\n");
    hostGit(R, ["config", "user.name", "Repo Name"]);
    expect((await commitInfo(t, { worktree: false })).identity).toEqual({ name: "Author Name", email: "work@corp.example", from: "repo" });
  }, 30_000);

  test("F3: a checked path that is now a folder does not take the files under it (refused before add, and after write-tree)", async () => {
    const R = repo("f3");
    rmSync(join(R, "a.txt"));
    mkdirSync(join(R, "a.txt"));
    writeFileSync(join(R, "a.txt/inner.txt"), "inner\n");
    const t = target(R);
    expect(await refusal(previewCommit(t, { paths: [{ path: "a.txt" }] }))).toEqual({ status: 409, code: "commit_refused", params: { reason: "folder", path: "a.txt/inner.txt" } });
    // a file the list leaves out (piayn's own .piayn/): only the temporary index's paths show it
    writeFileSync(join(R, ".piayn"), "x\n");
    hostGit(R, ["add", ".piayn"]); hostGit(R, ["commit", "-qm", "dot"]);
    rmSync(join(R, ".piayn"));
    mkdirSync(join(R, ".piayn"));
    writeFileSync(join(R, ".piayn/under.txt"), "under\n");
    expect(await refusal(previewCommit(t, { paths: [{ path: ".piayn" }] }))).toEqual({ status: 409, code: "commit_refused", params: { reason: "folder", path: ".piayn/under.txt" } });
    expect(hostGit(R, ["diff", "--cached", "--name-only"])).toBe("");
    // both checked: the file goes, the folder's file comes
    const c = await commitPaths(t, [{ path: "a.txt" }, { path: "a.txt/inner.txt" }], "to a folder");
    expect(c.files).toBe(2);
    expect(show(R).slice(1).sort()).toEqual(["A\ta.txt/inner.txt", "D\ta.txt"]);
  }, 30_000);

  test("S2, S3, S5: hooks of a global core.hooksPath; a partly staged file is a warning to acknowledge; old temporary index locks go", async () => {
    const R = repo("s2");
    const hooks = join(hostHome, "ghooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(hooks, "pre-commit"), 0o755);
    const g = join(tmp, "s2-global.gitconfig");
    writeFileSync(g, "[core]\n\thooksPath = ~/ghooks\n");
    expect((await commitInfo(target(R, { globalFiles: [g] }), { worktree: false })).hooks).toEqual(["pre-commit"]);
    writeFileSync(g, `[core]\n\thooksPath = ${hooks}\n`);
    expect((await commitInfo(target(R, { globalFiles: [g] }), { worktree: false })).hooks).toEqual(["pre-commit"]);
    // S3: b.txt staged, then changed again (MM)
    writeFileSync(join(R, "b.txt"), "b staged\n");
    hostGit(R, ["add", "b.txt"]);
    writeFileSync(join(R, "b.txt"), "b later\n");
    const t = target(R);
    const pv = await previewCommit(t, { paths: [{ path: "b.txt" }] });
    expect(pv.warnings).toEqual([{ kind: "partly_staged", path: "b.txt" }]);
    expect(await refusal(makeCommit(t, { paths: [{ path: "b.txt" }], message: "m", head: pv.head, tree: pv.tree }))).toEqual({ status: 409, code: "commit_unacked", params: { kinds: ["partly_staged"] } });
    // S5: a lock a stopped git left by an old temporary index goes; a new one stays
    const old = join(R, ".git/piayn-commit-0123456789abcdef.index.lock"), fresh = join(R, ".git/piayn-commit-fedcba9876543210.index.lock");
    writeFileSync(old, ""); writeFileSync(fresh, "");
    const hours = (Date.now() - 2 * 3600_000) / 1000;
    utimesSync(old, hours, hours);
    expect((await makeCommit(t, { paths: [{ path: "b.txt" }], message: "m", head: pv.head, tree: pv.tree, acks: ["partly_staged"] })).files).toBe(1);
    expect([existsSync(old), existsSync(fresh)]).toEqual([false, true]);
  }, 30_000);

  test("O2, S4: the undo refused when HEAD is another branch now, or the parent is not an id", async () => {
    const R = repo("o2");
    writeFileSync(join(R, "a.txt"), "a2\n");
    const t = target(R);
    const m = await commitPaths(t, [{ path: "a.txt" }], "to undo");
    const last = { sha: m.sha, parent: m.parent, ref: m.ref, at: 1 };
    hostGit(R, ["checkout", "-q", "-b", "other"]);
    expect(await refusal(undoCommit(t, last, m.sha, []))).toEqual({ status: 409, code: "commit_undo_gone" });
    expect(hostGit(R, ["rev-parse", "main"])).toBe(m.sha);
    hostGit(R, ["checkout", "-q", "main"]);
    expect(await refusal(undoCommit(t, { ...last, parent: "--bad" }, m.sha, []))).toEqual({ status: 409, code: "commit_undo_gone" });
    expect((await undoCommit(t, last, m.sha, [])).parent).toBe(m.parent);
  }, 30_000);

  test("O3: a Windows SSH host: unavailable (GET), 409 commit_unavailable windows (POST), nothing run", async () => {
    let ran = 0;
    const runner = { kind: "ssh", envId: "ssh:w", root: "C:\\p", path: WIN32_PATHS, run: async () => { ran++; return { code: 1, stdout: "", stderr: "no /bin/sh", truncated: false, timedOut: false }; } } as any;
    const t: CommitTarget = { runner, root: "C:\\p", systemFile: sysEmpty };
    expect(await refusal(commitInfo(t, { worktree: false }))).toEqual({ ok: { git: false, hooks: [], signing: false, unavailable: "windows" } });
    expect(await refusal(previewCommit(t, { paths: [{ path: "a.txt" }] }))).toEqual({ status: 409, code: "commit_unavailable", params: { reason: "windows" } });
    expect(ran).toBe(0);
  });
});

describe("the message, the author, the notes (unit)", () => {
  test("checkMessage: line ends, trailing blanks, empty, too long, control characters, a secret", () => {
    maskingOn();
    expect(checkMessage("\n\nSubject  \r\n\r\nbody line \t\n\n\n")).toEqual({ message: "Subject\n\nbody line\n", subject: "Subject" });
    const code = (m: unknown) => { try { checkMessage(m); return "ok"; } catch (e: any) { return `${e.status} ${e.code}`; } };
    expect(code("")).toBe("400 commit_message_empty");
    expect(code(" \n \n")).toBe("400 commit_message_empty");
    expect(code(5)).toBe("400 commit_message_empty");
    expect(code("x".repeat(16 * 1024 + 1))).toBe("400 commit_message_too_long");
    expect(code("x\n".repeat(501))).toBe("400 commit_message_too_long");
    expect(code("a\u0007b")).toBe("400 commit_message_bad");
    expect(code("a\rb")).toBe("400 commit_message_bad");
    expect(code("a\tb")).toBe("ok");
    expect(code(`token ghp_${"A1b2C3d4E5".repeat(3)}abcdef`)).toBe("400 commit_message_secret");
  });
  test("checkAuthor: name and email shapes", () => {
    expect(checkAuthor({ name: " Ann ", email: "a@b.c" })).toEqual({ name: "Ann", email: "a@b.c" });
    for (const a of [null, {}, { name: "", email: "a@b.c" }, { name: "A", email: "ab" }, { name: "A<", email: "a@b.c" }, { name: "A", email: "a@@b" }, { name: "A\nB", email: "a@b.c" }, { name: "x".repeat(201), email: "a@b.c" }, { name: "A", email: `${"x".repeat(251)}@b.c` }]) {
      expect([a, checkAuthor(a)]).toEqual([a, undefined]);
    }
  });
  test("the agent's notes", () => {
    const paths = Array.from({ length: 22 }, (_, i) => `f${i}.txt`);
    expect(commitNoteText({ branch: "main", sha: "0123456789abcdef0123456789abcdef01234567", subject: "Fix it", paths })).toBe(`[note] The user committed 22 files on main from the Changes view as 0123456 "Fix it": ${paths.slice(0, 20).join(", ")} and 2 more. HEAD moved; those files have no uncommitted changes now.`);
    expect(commitNoteText({ branch: "b", sha: "89abcdef0123456789abcdef0123456789abcdef", subject: "s", paths: ["one.txt"] })).toBe('[note] The user committed 1 file on b from the Changes view as 89abcde "s": one.txt. HEAD moved; those files have no uncommitted changes now.');
    expect(undoNoteText({ branch: "main", sha: "0123456789abcdef0123456789abcdef01234567", parent: "89abcdef0123456789abcdef0123456789abcdef" })).toBe("[note] The user undid commit 0123456 on main: HEAD is back at 89abcde; its changes are uncommitted (staged) again.");
    expect(undoNoteText({ branch: "main", sha: "0123456789abcdef0123456789abcdef01234567", parent: "" })).toBe("[note] The user undid commit 0123456 on main: the branch has no commit now; its changes are uncommitted (staged) again.");
  });
});
