// The project backend seam (Stage 3.9b2, D164; the wiki's SSH remote projects design §7.1): src/backend.ts. A local
// project's backend is its ProjectRunner (kind local, run() on this computer, the host's realpath checks of its root:
// locate / pathKind / repoAbove — what the server did before), and the modules that work on a project's files
// (worktrees, viewer, Files tile, @ files, changes, branches, uploads) go through the backend only: driven by a fake
// backend whose root does not exist on this machine, they still answer from what the backend says — the line an SSH
// remote project (3.9e) takes. A source check keeps host file-system calls out of those modules.
// Run: bun test tests/backend.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BackendError, Backends, type Located, type PathKind, type ProjectBackend } from "../src/backend.ts";
import { gitMayHaveDied } from "../src/features/changes.ts";
import { listFiles } from "../src/files.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { localLocate, localPathKind, localRepoAbove, ProjectRunners, type RunOptions, type RunResult } from "../src/project-runner.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { listTree } from "../src/tree.ts";
import { Uploads } from "../src/upload.ts";
import { viewFile } from "../src/view.ts";
import { checkWorktreeSupport, createWorktree, WorktreeError } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fileNode, namesIn } from "./helpers/fn-ast.ts";
import { runtimeImports } from "./helpers/ts-calls.ts";

cleanEnv();
const tmp = tmpHome("piayn-backend-");

describe("the local backend's host checks (localLocate, localPathKind, localRepoAbove)", () => {
  const P = join(tmp, "proj");
  mkdirSync(join(P, "sub", "deep"), { recursive: true });
  writeFileSync(join(P, "a.txt"), "a");
  symlinkSync(join(P, "a.txt"), join(P, "to-a"));
  symlinkSync(tmp, join(P, "out"));
  symlinkSync(join(P, "sub"), join(P, "to-sub"));

  test("locate: the root's real path, the session folder (a missing one falls back to the root), a confiner that keeps to the root", async () => {
    const l = await localLocate(P, { cwd: join(P, "sub") });
    expect([l.rootReal, l.cwdReal]).toEqual([P, join(P, "sub")]);
    expect(await l.safe("deep")).toBe(join(P, "sub", "deep"));
    expect(await l.safe("../a.txt")).toBe(join(P, "a.txt"));
    await expect(l.safe("../out/x")).rejects.toThrow(/path outside the project/);
    await expect(l.safe("/etc/passwd")).rejects.toThrow(/path outside the project/);
    expect((await localLocate(P, { cwd: join(P, "gone") })).cwdReal).toBe(P);
    expect((await localLocate(P, { cwd: tmp })).cwdReal).toBe(P); // a folder outside the root is not the session's
    await expect((await localLocate(P, { tilde: false })).safe("~/x")).rejects.toThrow(/path outside the project/);
    expect(await (await localLocate(P)).safe("~/a.txt")).toBe(join(P, "a.txt")); // the bare layout's "~" is the root (uploads' default)
    const gone = await localLocate(join(tmp, "nowhere")).catch((e) => e);
    // (Stage 11.8v, D590) told by its class: no code, no status — the routes' catches take it as a failure of the request
    // (500 git_failed or goneMeanwhile's answer, gitMayHaveDied), not as a refusal (codedError), as before
    expect([gone instanceof BackendError, gone.message, "code" in gone, gone.status, gitMayHaveDied(gone)]).toEqual([true, "the project folder is gone", false, undefined, true]);
  });

  test("pathKind (lstat; follow: stat) and repoAbove", async () => {
    const k = (p: string, follow = false) => localPathKind(join(P, p), { follow });
    expect([await k("a.txt"), await k("sub"), await k("to-a"), await k("to-sub"), await k("nope")]).toEqual<PathKind[]>(["file", "dir", "link", "link", "missing"]);
    expect([await k("to-a", true), await k("to-sub", true)]).toEqual<PathKind[]>(["file", "dir"]);
    Bun.spawnSync(["mkfifo", join(P, "fifo")]);
    expect(await k("fifo")).toBe("other");
    expect(await localRepoAbove(join(P, "sub", "deep"))).toBe(false);
    mkdirSync(join(P, ".git"));
    expect(await localRepoAbove(join(P, "sub", "deep"))).toBe(true);
  });
});

describe("a local project's runner is its backend", async () => {
  const runDir = join(tmp, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  const hostHome = join(tmp, "host-home"); // (Stage 7.1l) the commands' HOME: not the real one
  mkdirSync(hostHome, { recursive: true, mode: 0o700 });
  const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, hostHome, hostEnv: (h) => hostToolEnv(h, {}) });
  afterAll(() => runners.stop());
  const P = join(tmp, "runner-proj");
  mkdirSync(P, { recursive: true });
  const proj = { id: "pbackendaaa", path: P };

  test("Backends.get gives the runner itself: kind local, node:local, run() in its folder, the helper pool", async () => {
    const b = new Backends(runners).get(proj);
    expect(b).toBe(runners.get(proj));
    expect([b.kind, b.envId, b.root]).toEqual(["local", "node:local", P]);
    expect((await b.run(["pwd"])).stdout).toBe(`${P}\n`);
    expect(await b.fs.call("writeFile", [join(P, "w.txt"), "via the helper"])).toMatchObject({ ok: true });
    expect(readFileSync(join(P, "w.txt"), "utf8")).toBe("via the helper");
    expect((await b.locate()).rootReal).toBe(P);
  }, 30000);
});

// ---- the modules through a fake backend (a root that does not exist on this machine) ---------------------------------

const FAKE_ROOT = "/nonexistent/piayn-backend-remote/proj";
type Call = { m: string; a: unknown[] };
/** A backend that answers from tables: the modules must never look at the host for FAKE_ROOT. */
function fakeBackend(o: { files?: Record<string, string>; dirs?: string[]; kinds?: Record<string, PathKind>; run?: (argv: readonly string[], opts?: RunOptions) => RunResult } = {}) {
  const calls: Call[] = [];
  const runs: { argv: readonly string[]; opts?: RunOptions }[] = [];
  const files = o.files ?? {}, dirs = new Set([FAKE_ROOT, ...(o.dirs ?? [])]);
  const inside = (p: string) => p === FAKE_ROOT || p.startsWith(`${FAKE_ROOT}/`);
  const b: ProjectBackend = {
    kind: "ssh", envId: "ssh:htestaaaaaa", root: FAKE_ROOT,
    fs: {
      call: async (m: string, a: unknown[]) => {
        calls.push({ m, a });
        const p = String(a[0]);
        if (m === "fileInfo") return p in files ? { ok: true, value: { kind: "file", size: files[p]!.length } } : dirs.has(p) ? { ok: true, value: { kind: "directory", size: 0 } } : { ok: false, error: { code: "not_found" } };
        if (m === "listDir") return { ok: true, value: [...Object.keys(files), ...dirs].filter((x) => x !== p && x.startsWith(`${p}/`) && !x.slice(p.length + 1).includes("/")).map((x) => ({ name: x.slice(p.length + 1), kind: dirs.has(x) ? "directory" : "file" })) };
        if (m === "readBinaryFile") return p in files ? { ok: true, value: { __b64: Buffer.from(files[p]!).toString("base64") } } : { ok: false, error: { code: "not_found" } };
        if (m === "createDir" || m === "createNewFile") return { ok: true, value: null };
        return { ok: false, error: { code: "not_supported" } };
      },
      openReader: async () => ({ ok: false, error: { code: "not_supported" } }),
    } as any,
    run: async (argv, opts) => { runs.push({ argv, opts }); return o.run?.(argv, opts) ?? { code: 1, stdout: "", stderr: "fake: no git here", truncated: false, timedOut: false }; },
    locate: async (lo = {}): Promise<Located> => ({
      rootReal: FAKE_ROOT, cwdReal: lo.cwd && dirs.has(lo.cwd) ? lo.cwd : FAKE_ROOT,
      safe: async (p: string) => {
        if (lo.tilde === false && p.startsWith("~")) throw new Error(`path outside the project: ${p}`);
        const abs = p.startsWith("/") ? p : join(lo.cwd && dirs.has(lo.cwd) ? lo.cwd : FAKE_ROOT, p);
        if (!inside(abs)) throw new Error(`path outside the project: ${p}`);
        return abs;
      },
    }),
    pathKind: async (p) => o.kinds?.[p] ?? (p in files ? "file" : dirs.has(p) ? "dir" : "missing"),
    repoAbove: async () => false,
    realpath: async (p) => (inside(p) ? p : undefined),
  };
  return { b, calls, runs };
}

describe("the modules go through the backend only (a fake one whose root is not on this machine)", () => {
  test("the viewer and the Files tile read what the backend's helper says, confined by its locate", async () => {
    const { b, calls } = fakeBackend({ files: { [`${FAKE_ROOT}/README.md`]: "# remote\n", [`${FAKE_ROOT}/src/a.ts`]: "x" }, dirs: [`${FAKE_ROOT}/src`] });
    const v = await viewFile({ runner: b, root: FAKE_ROOT }, "README.md");
    expect(v).toMatchObject({ kind: "text", path: `${FAKE_ROOT}/README.md`, display: "README.md", text: "# remote\n" });
    const d = await viewFile({ runner: b, root: FAKE_ROOT }, "src");
    expect(d).toMatchObject({ kind: "dir", entries: [{ name: "a.ts", dir: false }], parent: FAKE_ROOT });
    await expect(viewFile({ runner: b, root: FAKE_ROOT }, "/etc/passwd")).rejects.toMatchObject({ status: 403, code: "outside_project" });
    await expect(viewFile({ runner: b, root: FAKE_ROOT }, "~/x")).rejects.toMatchObject({ status: 403 });
    const t = await listTree({ runner: b, root: FAKE_ROOT }, "");
    expect(t.entries.map((e: any) => e.name).sort()).toEqual(["README.md", "src"]);
    expect(calls.every((c) => String(c.a[0]).startsWith(FAKE_ROOT))).toBe(true);
  });

  test("@ files: git through the backend's run, else the helper walk", async () => {
    const { b, runs } = fakeBackend({ files: { [`${FAKE_ROOT}/x.txt`]: "x" }, run: (argv) => ({ code: argv.includes("ls-files") ? 0 : 1, stdout: argv.includes("ls-files") ? "x.txt\0y/z.ts\0" : "", stderr: "", truncated: false, timedOut: false }) });
    const l = await listFiles({ runner: b, root: FAKE_ROOT });
    expect([l.source, l.files]).toEqual(["git", ["x.txt", "y/z.ts"]]);
    expect(runs[0]!.argv[0]).toBe("git");
    const w = await listFiles({ runner: fakeBackend({ files: { [`${FAKE_ROOT}/only.txt`]: "o" } }).b, root: FAKE_ROOT });
    expect([w.source, w.files]).toEqual(["walk", ["only.txt"]]);
  });

  test("worktrees: the .git check by pathKind, the top-level check by repoAbove, the folder by pathKind", async () => {
    const link = fakeBackend({ kinds: { [`${FAKE_ROOT}/.git`]: "link" } });
    await expect(checkWorktreeSupport(link.b, FAKE_ROOT)).rejects.toMatchObject({ code: "worktree_unavailable", params: { reason: "not_main" } });
    // (Stage 6.8c) git's one rev-parse runs beside the .git check; refused by the check before git's answer is read
    expect(link.runs.map((r) => r.argv.slice(-6).join(" "))).toEqual(["rev-parse --show-toplevel --git-common-dir --verify --quiet HEAD"]);
    const none = fakeBackend();
    const e = await checkWorktreeSupport(none.b, FAKE_ROOT).catch((x) => x);
    expect([e instanceof WorktreeError, e.params]).toEqual([true, { reason: "not_git" }]);
    const above = fakeBackend();
    above.b.repoAbove = async () => true;
    expect((await checkWorktreeSupport(above.b, FAKE_ROOT).catch((x) => x)).params).toEqual({ reason: "not_toplevel" });
    // a repository the fake's git answers for: the worktree add goes to the first folder the backend says is free
    const taken = `${FAKE_ROOT}/.piayn/worktrees/42`;
    const git = fakeBackend({
      dirs: [`${FAKE_ROOT}/.git`, taken],
      run: (argv) => {
        const a = argv.join(" ");
        const ok = (stdout = "") => ({ code: 0, stdout, stderr: "", truncated: false, timedOut: false });
        // (Stage 6.8c) one rev-parse: the top level, the common git folder, HEAD
        if (a.includes("--show-toplevel")) return ok(`${FAKE_ROOT}\n${FAKE_ROOT}/.git\n${"a".repeat(40)}\n`);
        if (a.includes("show-ref")) return { ...ok(), code: 1 };
        return ok();
      },
    });
    const made = await createWorktree(git.b, FAKE_ROOT, "42");
    expect(made.worktree).toEqual({ path: `${FAKE_ROOT}/.piayn/worktrees/42-2`, branch: "piayn/42", source: FAKE_ROOT });
    expect(git.runs.some((r) => r.argv.join(" ").includes(`worktree add -q -b piayn/42 ${FAKE_ROOT}/.piayn/worktrees/42-2 HEAD`))).toBe(true);
  });

  test("(Stage 6.8d) a backend's worktreeAdd: one call after the check; its failed steps as the steps one by one throw them; another worktree refused; none: the steps one by one", async () => {
    const checked = { root: FAKE_ROOT, top: FAKE_ROOT, stats: { checksMs: 0, addMs: 0, carryMs: 0, commands: 0, fileCalls: 0, calls: [] } };
    const steps = [{ what: "git worktree add", ms: 4 }];
    const r = (stderr: string, o: Partial<RunResult> = {}): RunResult => ({ code: 1, stdout: "", stderr, truncated: false, timedOut: false, ...o });
    const sent: unknown[] = [];
    const via = (answer: unknown) => {
      const f = fakeBackend();
      f.b.batch = { appendExclude: async () => {}, copyNew: async () => ({ skipped: [] }), countNew: async () => [], worktreeAdd: async (o) => { sent.push(o); return answer as any; } };
      return f;
    };
    const made = via({ made: { path: `${FAKE_ROOT}/.piayn/worktrees/42-2`, branch: "piayn/42-3", skipped: ["big.bin"], source: FAKE_ROOT }, steps, carryMs: 7 });
    const m = await createWorktree(made.b, FAKE_ROOT, "42", FAKE_ROOT, { checked });
    expect([m.worktree, m.skipped, m.stats.calls.map((c) => c.what), m.stats.fileCalls, m.stats.host, made.runs.length]).toEqual([
      { path: `${FAKE_ROOT}/.piayn/worktrees/42-2`, branch: "piayn/42-3", source: FAKE_ROOT }, ["big.bin"], ["worktreeAdd"], 1, steps, 0]);
    expect(sent).toEqual([{ source: FAKE_ROOT, sessionId: "42", max: 50 * 1024 * 1024 }]);
    const err = (answer: unknown) => createWorktree(via({ steps, carryMs: 0, ...(answer as object) }).b, FAKE_ROOT, "42", FAKE_ROOT, { checked }).then(() => "made", (e) => e);
    const refusal = new Error("the project folder cannot be used (project_missing)");
    const out = await Promise.all([
      err({ failed: "exclude", message: "EACCES: permission denied" }),
      err({ failed: "add", r: r("fatal: a.txt: smudge filter x failed", { code: 128 }) }),
      err({ failed: "stash", r: r("fatal: cannot save") }),
      err({ failed: "stash", error: refusal }),
      err({ failed: "apply", r: r("error: conflict") }),
      err({ failed: "list", r: r("", { code: 0, truncated: true }) }),
      err({ failed: "copy", message: "ENOSPC: no space left" }),
    ]);
    expect(out.map((e) => [e?.constructor?.name, e?.status, e?.code, e?.message])).toEqual([
      ["WorktreeError", 500, "worktree_failed", "EACCES: permission denied"],
      ["WorktreeError", 500, "worktree_failed", "git worktree add failed: fatal: a.txt: smudge filter x failed"],
      ["WorktreeError", 500, "worktree_failed", "git stash create failed: fatal: cannot save"],
      ["WorktreeError", 500, "worktree_failed", "the project folder cannot be used (project_missing)"],
      ["WorktreeError", 500, "worktree_failed", "git stash apply failed: error: conflict"],
      ["WorktreeError", 500, "worktree_failed", "could not list the new files: exit 0"],
      ["WorktreeError", 500, "worktree_failed", "ENOSPC: no space left"],
    ]);
    // a refusal before git worktree add, or of it, is the error run() would have thrown, as it is
    expect(await Promise.all([err({ failed: "branch", error: refusal }), err({ failed: "add", error: refusal }), err({ failed: "folder", message: "no free worktree folder" })]))
      .toEqual([refusal, refusal, new Error("no free worktree folder")]);
    // a worktree other than one the steps pick is not taken
    for (const [path, branch] of [["/elsewhere/42", "piayn/42"], [`${FAKE_ROOT}/.piayn/worktrees/43`, "piayn/42"], [`${FAKE_ROOT}/.piayn/worktrees/42/x`, "piayn/42"], [`${FAKE_ROOT}/.piayn/worktrees/42-1`, "piayn/42"], [`${FAKE_ROOT}/.piayn/worktrees/42`, "main"], [`${FAKE_ROOT}/.piayn/worktrees/42`, "piayn/42-100"]]) {
      expect([path, branch, (await err({ made: { path, branch, skipped: [], source: FAKE_ROOT } }))?.message]).toEqual([path, branch, "the host's helper answered another worktree than the one asked for"]);
    }
    expect((await err({ made: { path: `${FAKE_ROOT}/.piayn/worktrees/42`, branch: "piayn/42", skipped: [], source: `${FAKE_ROOT}/sub` } }))?.message).toBe("the host's helper answered another source than the one asked for");
    // (Stage 6.8e) a fork: its folder sent, git's top level there the source; none there: 400 not_git as before
    sent.length = 0;
    const fork = via({ made: { path: `${FAKE_ROOT}/.piayn/worktrees/43`, branch: "piayn/43", skipped: [], source: `${FAKE_ROOT}/.piayn/worktrees/42` }, steps, carryMs: 1 });
    expect((await createWorktree(fork.b, FAKE_ROOT, "43", `${FAKE_ROOT}/.piayn/worktrees/42/src`, { checked })).worktree.source).toBe(`${FAKE_ROOT}/.piayn/worktrees/42`);
    expect(sent).toEqual([{ from: `${FAKE_ROOT}/.piayn/worktrees/42/src`, sessionId: "43", max: 50 * 1024 * 1024 }]);
    const notGit = await createWorktree(via({ failed: "source", r: r("fatal: not a git repository", { code: 128 }), steps, carryMs: 0 }).b, FAKE_ROOT, "43", `${FAKE_ROOT}/x`, { checked }).catch((e) => e);
    expect([notGit.status, notGit.code, notGit.params]).toEqual([400, "worktree_unavailable", { reason: "not_git" }]);
    expect(await createWorktree(via({ failed: "source", error: refusal, steps, carryMs: 0 }).b, FAKE_ROOT, "43", `${FAKE_ROOT}/x`, { checked }).catch((e) => e)).toBe(refusal);
    // none (a host that cannot: not_supported): the steps one by one through run()
    const none = via(undefined);
    none.b.run = async (argv) => { const a = argv.join(" "); return { code: a.includes("show-ref") ? 1 : 0, stdout: "", stderr: "", truncated: false, timedOut: false }; };
    const n = await createWorktree(none.b, FAKE_ROOT, "42", FAKE_ROOT, { checked });
    expect([n.worktree.path, n.stats.calls.map((c) => c.what).filter((w) => w.startsWith("git worktree"))]).toEqual([`${FAKE_ROOT}/.piayn/worktrees/42`, ["git worktree prune", "git worktree add"]]);
  });

  test("(Stage 6.8e) a backend's worktreeCheck: one call, the same reasons as the calls one by one; none: the calls one by one", async () => {
    const ok = (stdout: string, code = 0): RunResult => ({ code, stdout, stderr: "", truncated: false, timedOut: false });
    const HEAD = "a".repeat(40);
    const refusal = new Error("not a folder in the project: /x");
    const check = (answer: unknown) => {
      const f = fakeBackend();
      f.b.batch = { appendExclude: async () => {}, copyNew: async () => ({ skipped: [] }), countNew: async () => [], worktreeCheck: async () => answer as any };
      return checkWorktreeSupport(f.b, FAKE_ROOT).then((c) => [c.top, c.stats.calls.map((x) => x.what), f.runs.length], (e) => e?.params?.reason ?? e);
    };
    expect(await Promise.all([
      check({ dotGit: "dir", above: false, r: ok(`${FAKE_ROOT}\n${FAKE_ROOT}/.git\n${HEAD}\n`) }),
      check({ dotGit: "link", above: false, r: ok(`${FAKE_ROOT}\n${FAKE_ROOT}/.git\n${HEAD}\n`) }),
      check({ dotGit: "missing", above: false, r: ok("", 128) }),
      check({ dotGit: "missing", above: true, r: ok("", 128) }),
      check({ dotGit: "dir", above: false, r: ok(`${FAKE_ROOT}/x\n${FAKE_ROOT}/.git\n${HEAD}\n`) }),
      check({ dotGit: "dir", above: false, r: ok(`${FAKE_ROOT}\n/elsewhere/.git\n${HEAD}\n`) }),
      check({ dotGit: "dir", above: false, r: ok(`${FAKE_ROOT}\n${FAKE_ROOT}/.git\n`, 1) }),
      check({ dotGit: "dir", above: false, error: refusal }),
    ])).toEqual([[FAKE_ROOT, ["worktreeCheck"], 0], "not_main", "not_git", "not_toplevel", "not_toplevel", "not_main", "no_commits", refusal]);
    // none (a host that cannot): the .git's pathKind and git's rev-parse through run()
    const none = fakeBackend({ dirs: [`${FAKE_ROOT}/.git`], run: () => ok(`${FAKE_ROOT}\n${FAKE_ROOT}/.git\n${HEAD}\n`) });
    none.b.batch = { appendExclude: async () => {}, copyNew: async () => ({ skipped: [] }), countNew: async () => [], worktreeCheck: async () => undefined };
    expect((await checkWorktreeSupport(none.b, FAKE_ROOT)).stats.calls.map((x) => x.what).sort()).toEqual(["git rev-parse --show-toplevel --git-common-dir --verify --quiet HEAD", "pathKind", "worktreeCheck"]);
  });

  test("uploads take the backend's confiner and existence check (the host's only by default)", async () => {
    const { b, calls } = fakeBackend({ dirs: [`${FAKE_ROOT}/.piayn`, `${FAKE_ROOT}/.piayn/uploads`] });
    const l = await b.locate();
    const up = new Uploads({ fs: b.fs, workspace: FAKE_ROOT, prefix: ".piayn/uploads", images: async () => { throw new Error("no images"); }, confiner: l, exists: async (p) => (await b.pathKind(p, { follow: true })) !== "missing" });
    const ref = await up.save("7", "notes.txt", new TextEncoder().encode("hello"));
    expect(ref).toMatchObject({ path: ".piayn/uploads/7/notes.txt", size: 5, image: false });
    expect(calls.find((c) => c.m === "createNewFile")!.a[0]).toBe(`${FAKE_ROOT}/.piayn/uploads/7/notes.txt`);
  });

  test("no host file-system call left in the modules that work on a project's files (they take a ProjectBackend)", () => {
    for (const f of ["worktrees", "view", "tree", "files", "changes", "branches", "branch"]) {
      // (Stage 11.7b, D585: its imports and names as the parser reads them; comments are not code)
      const file = `src/${f}.ts`, used = namesIn(fileNode(file));
      expect([f, runtimeImports(file).some((m) => /^node:fs(?:\/promises)?$/.test(m)), ["workspaceConfiner", "cwdInside", "confinePath"].some((n) => used.has(n)), used.has("ProjectRunner")]).toEqual([f, false, false, false]);
    }
  });
});
