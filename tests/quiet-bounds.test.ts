// (Stage 10.5c, D514; plan-A §3) What macOS got wrong without an error (MX, wave 10.4), pinned so that it fails on
// Linux too: a project's AGENTS.md never read (the fd's /proc path), a worktree's new files never carried and Changes'
// new files without counts (GNU `stat -c`), an edit written through a linked folder (/tmp on macOS) left out of piOnly.
// sameOpened (src/fs-ops.ts) is the one check that replaces /proc/self/fd; tests/fixtures/bsd-bin/stat (BSD's stat:
// -f %z only, GNU -c refused) first on the project's PATH stands for macOS's userland. The files this stage changed
// carry neither /proc nor `stat -c` (the file-level lint of plan-A §3; tests/platform-lint.test.ts covers src/ later).
// Run:
//   bun test tests/quiet-bounds.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changesIn } from "../src/changes.ts";
import { readCapped } from "../src/context-files.ts";
import { readInsideBytes } from "../src/design/store.ts";
import { sameOpened } from "../src/fs-ops.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { HOST_PATH, hostToolEnv } from "../src/host-shell.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import { checkWorktreeSupport, createWorktree } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";

cleanEnv();
const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-quiet-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const hostGit = hostGitFor(fakeHome);

describe("the changed files carry no /proc and no GNU stat (plan-A §3)", () => {
  for (const f of ["src/context-files.ts", "src/fs-ops.ts", "src/design/store.ts", "src/changes.ts", "src/worktrees.ts"]) {
    test(f, () => {
      const text = readFileSync(join(ROOT, f), "utf8");
      // a comment may say what it replaced ("the fd's /proc path"): the code's string forms only
      expect(text.match(/[`"']\/proc\/|\/proc\/self|\/proc\/\$\{|stat -c/g) ?? []).toEqual([]);
    });
  }
});

describe("sameOpened: the opened file is the one the path names, inside the folder", () => {
  const T = join(tmp, "same");
  const root = join(T, "root"), out = join(T, "out");
  mkdirSync(join(root, "sub"), { recursive: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(root, "sub", "a.txt"), "inside\n");
  writeFileSync(join(out, "a.txt"), "outside\n");
  const fds: number[] = [];
  const open = (p: string) => { const fd = openSync(p, "r"); fds.push(fd); return fd; };
  afterAll(() => { for (const fd of fds) try { closeSync(fd); } catch {} });

  test("a plain file inside: true; the same file asked against another folder, or a sibling sharing the prefix: false", () => {
    const fd = open(join(root, "sub", "a.txt"));
    expect(sameOpened(fd, join(root, "sub", "a.txt"), root)).toBe(true);
    expect(sameOpened(fd, join(root, "sub", "a.txt"), join(root, "sub"))).toBe(true);
    expect(sameOpened(fd, join(root, "sub", "a.txt"), out)).toBe(false);
    mkdirSync(`${root}x`, { recursive: true });
    expect(sameOpened(fd, join(root, "sub", "a.txt"), `${root}x`)).toBe(false);
  });
  test("a parent folder swapped for a link outside after the open: false", () => {
    mkdirSync(join(root, "swap"));
    writeFileSync(join(root, "swap", "a.txt"), "inside\n");
    const fd = open(join(root, "swap", "a.txt"));
    renameSync(join(root, "swap"), join(T, "swapped-away"));
    symlinkSync(out, join(root, "swap"));
    expect(sameOpened(fd, join(root, "swap", "a.txt"), root)).toBe(false);
  });
  test("opened through a linked folder, the file outside: false", () => {
    symlinkSync(out, join(root, "ln"));
    expect(sameOpened(open(join(root, "ln", "a.txt")), join(root, "ln", "a.txt"), root)).toBe(false);
  });
  test("the name given another file after the open: false", () => {
    writeFileSync(join(root, "b.txt"), "first\n");
    const fd = open(join(root, "b.txt"));
    renameSync(join(root, "b.txt"), join(root, "b-old.txt"));
    writeFileSync(join(root, "b.txt"), "second\n");
    expect(sameOpened(fd, join(root, "b.txt"), root)).toBe(false);
  });
  test("a made file (O_EXCL) with a second name: false when `made`, true otherwise", () => {
    writeFileSync(join(root, "c.txt"), "made\n");
    const fd = open(join(root, "c.txt"));
    expect(sameOpened(fd, join(root, "c.txt"), root, true)).toBe(true);
    linkSync(join(root, "c.txt"), join(out, "c-hard.txt"));
    expect(sameOpened(fd, join(root, "c.txt"), root, true)).toBe(false);
    expect(sameOpened(fd, join(root, "c.txt"), root)).toBe(true);
  });
});

describe("a context file and a design file read on their descriptor (no /proc/self/fd)", () => {
  const T = join(tmp, "ctx");
  const root = join(T, "proj"), out = join(T, "elsewhere");
  mkdirSync(root, { recursive: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(root, "AGENTS.md"), "project rules\n");
  writeFileSync(join(out, "AGENTS.md"), "not the project's\n");
  symlinkSync(out, join(root, "linked"));
  const rootReal = realpathSync(root);

  test("readCapped: the project's AGENTS.md is read; one reached through a linked folder outside is not", () => {
    expect(readCapped(join(rootReal, "AGENTS.md"), rootReal, 1000)?.text).toBe("project rules\n");
    expect(readCapped(join(rootReal, "linked", "AGENTS.md"), rootReal, 1000)).toBeUndefined();
  });
  test("readInsideBytes: a file inside the folder; through a linked folder outside: undefined", () => {
    expect(readInsideBytes(root, join(root, "AGENTS.md"), 1000)?.toString()).toBe("project rules\n");
    expect(readInsideBytes(root, join(root, "linked", "AGENTS.md"), 1000)).toBeUndefined();
  });
});

describe("with BSD stat first on the project's PATH (tests/fixtures/bsd-bin)", async () => {
  const runDir = join(tmp, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  const hostHome = join(tmp, "host-home");
  mkdirSync(hostHome, { recursive: true, mode: 0o700 });
  const bsd = join(ROOT, "tests", "fixtures", "bsd-bin");
  const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, hostHome, hostEnv: (h) => ({ ...hostToolEnv(h, {}), PATH: `${bsd}:${HOST_PATH}` }) });
  afterAll(() => runners.stop());

  /** A repository: a.txt committed, then new.txt and sub/deep.txt new (untracked). */
  function repo(dir: string): string {
    mkdirSync(join(dir, "sub"), { recursive: true });
    hostGit(dir, ["init", "-q"]);
    writeFileSync(join(dir, "a.txt"), "one\n");
    hostGit(dir, ["add", "-A"]);
    hostGit(dir, ["commit", "-q", "-m", "first"]);
    writeFileSync(join(dir, "new.txt"), "n1\nn2\nn3\n");
    writeFileSync(join(dir, "sub", "deep.txt"), "d\n");
    return realpathSync(dir);
  }

  test("the stand-in is what the project's commands get: GNU -c refused, -f %z answers", async () => {
    const root = repo(join(tmp, "probe"));
    const r = await runners.get({ id: "pquietprobe", path: root }).run(["/bin/sh", "-c", 'stat -c %s new.txt; echo "c=$?"; stat -f %z new.txt']);
    expect(r.stdout).toBe("c=1\n9\n");
  });

  test("Changes: a new file has its line counts", async () => {
    const root = repo(join(tmp, "changes"));
    const c = await changesIn({ runner: runners.get({ id: "pquietchanges", path: root }), root }, []);
    const byPath = Object.fromEntries(c.files.map((f) => [f.path, f]));
    expect([byPath["new.txt"]?.status, byPath["new.txt"]?.added, byPath["new.txt"]?.removed]).toEqual(["??", 3, 0]);
    expect(byPath["sub/deep.txt"]?.added).toBe(1);
  });

  test("Changes: an edit written through a link to the project's folder (/tmp on macOS) is the agent's", async () => {
    const root = repo(join(tmp, "linked-proj"));
    symlinkSync(root, join(tmp, "link-to-proj"));
    const edits = [{ path: join(tmp, "link-to-proj", "a.txt"), entryId: 7 }, { path: join(tmp, "link-to-proj", "new.txt"), entryId: 8 }, { path: join(tmp, "link-to-proj", "missing", "x"), entryId: 9 }];
    const c = await changesIn({ runner: runners.get({ id: "pquietlinked", path: root }), root }, edits);
    expect(c.piOnly).toEqual([{ path: "a.txt", entryId: 7 }]);
    expect(c.files.find((f) => f.path === "new.txt")?.byPi).toBe(true);
  });

  test("a new worktree carries the source's new files", async () => {
    const root = repo(join(tmp, "wt"));
    const b = runners.get({ id: "pquietwt", path: root });
    const made = await createWorktree(b, root, "5", root, { checked: await checkWorktreeSupport(b, root) });
    expect([readFileSync(join(made.worktree.path, "new.txt"), "utf8"), readFileSync(join(made.worktree.path, "sub", "deep.txt"), "utf8")]).toEqual(["n1\nn2\nn3\n", "d\n"]);
    expect(made.skipped).toEqual([]);
    expect(existsSync(join(made.worktree.path, "a.txt"))).toBe(true);
  }, 30_000);
});
