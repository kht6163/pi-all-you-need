// (Stage 12.9a, D662) src/worktree-track.ts: the pure parts (reflog lines, the owner's choice, piayn's own folders, the
// records' cap) and the tracker over a real git repository (git 2.x) with a fake place: a window that makes a worktree
// records it on its session (path, admin, fingerprint, branch, the branch it made), a baseline's and an entered one's
// are no one's, piayn's own are left out, one made and removed in one window is never seen, two sessions at once
// decide by the command's words or record nothing, a removal marks the record gone, an SSH host's project is looked at
// only by windows that name worktrees and at a run's end.
// Run: bun run t tests/unit-worktree-track.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createdSince, gitdirFolder, localCommonDir, headBranch, lookRecorded, markOf, MADE_WORKTREES_MAX, ownerOf, piaynOwn, recordedPaths, reflogHead, saysWorktree, withMade, WorktreeTrack, type MadeWorktree, type TrackPlace } from "../src/worktree-track.ts";
import { tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";

const tmp = tmpHome("piayn-wtt-");
const hostGit = hostGitFor(tmp, { trim: true });

const SHA = "a".repeat(40), ZERO = "0".repeat(40);
describe("the pure parts", () => {
  test("reflog lines, the fingerprint, HEAD's branch, a branch made since a time", () => {
    const made = `${ZERO} ${SHA} t <t@example.com> 1766300000 +0900\tbranch: Created from main\n${SHA} ${"b".repeat(40)} t <t@example.com> 1766300100 +0900\tcommit: x\n`;
    expect(reflogHead(made)).toEqual({ sha: SHA, sec: 1766300000, msg: "branch: Created from main" });
    expect(reflogHead("nonsense")).toBeUndefined();
    expect(markOf(made, 5)).toBe(`${SHA} 1766300000`);
    expect(markOf(undefined, 5)).toBe("seen 5");
    expect([headBranch("ref: refs/heads/feat/x\n"), headBranch(`${SHA}\n`), headBranch(undefined)]).toEqual(["feat/x", undefined, undefined]);
    expect([createdSince(made, 1766299999_000), createdSince(made, 1766300000_900), createdSince(made, 1766300001_000)]).toEqual([true, true, false]);
    expect(createdSince(`${ZERO} ${SHA} t <t@example.com> 1766300000 +0900\tclone: from x\n`, 0)).toBe(false);
    expect([gitdirFolder("/r/.wt/x/.git\n"), gitdirFolder("relative/.git"), gitdirFolder(undefined)]).toEqual(["/r/.wt/x", undefined, undefined]);
  });
  test("piayn's own worktrees, the words that break a tie, the owner", () => {
    expect([piaynOwn("/r/.piayn/worktrees/12"), piaynOwn("/r/.wt/x"), piaynOwn("/r/.piayn/worktrees"), piaynOwn("/r/x/worktrees/1")]).toEqual([true, false, false, false]);
    expect([saysWorktree("git worktree add -b x ../x"), saysWorktree("cat worktree.md"), saysWorktree("bash new-track.sh"), saysWorktree("git worktree move a b")]).toEqual([true, false, false, true]);
    const w = (sid: string, says = false) => ({ sid, says, at: 0 });
    expect(ownerOf([w("1"), w("1")])).toBe("1");
    expect(ownerOf([w("1"), w("2")])).toBeUndefined();
    expect(ownerOf([w("1"), w("2", true)])).toBe("2");
    expect(ownerOf([w("1", true), w("2", true)])).toBeUndefined();
    expect(ownerOf([])).toBeUndefined();
  });
  test("the records: one per admin and fingerprint, at most MADE_WORKTREES_MAX, the gone ones dropped first", () => {
    const it = (n: number, gone?: number): MadeWorktree => ({ path: `/p/${n}`, common: "/c", admin: `a${n}`, at: n, mark: `m${n}`, how: "bash", ...(gone ? { gone } : {}) });
    let list: MadeWorktree[] = [it(0), it(1, 9)];
    for (let n = 2; n < MADE_WORKTREES_MAX + 1; n++) list = withMade(list, it(n));
    expect(list.length).toBe(MADE_WORKTREES_MAX);
    expect(list.some((x) => x.admin === "a1")).toBe(false); // (the gone one went first)
    expect(list[0]!.admin).toBe("a0");
    expect(withMade(list, it(5)).filter((x) => x.admin === "a5").length).toBe(1);
  });
});

/** A repository with one commit; its common dir's real path. */
function repo(name: string): { root: string; common: string; git: (...a: string[]) => string } {
  const root = join(tmp, name);
  mkdirSync(root, { recursive: true });
  const git = (...a: string[]) => hostGit(root, a);
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "init");
  return { root: realpathSync(root), common: realpathSync(join(root, ".git")), git };
}
/** A backend that runs git here; `remote`: an SSH host's, its file helper reading this computer's files. */
function place(root: string, remote = false): TrackPlace & { looks: number } {
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as Record<string, string>;
  const p: any = {
    root, remote, looks: 0,
    backend: {
      kind: remote ? "ssh" : "local",
      run: async (argv: readonly string[], o: any) => {
        const r = Bun.spawnSync([...argv], { cwd: o?.cwd ?? root, env: { ...own, HOME: tmp, ...(o?.env ?? {}) } });
        return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString(), truncated: false, timedOut: false };
      },
      fs: { call: async (m: string, [path]: [string]) => {
        if (m === "listDir") { p.looks++; try { return { ok: true, value: readdirSync(path).map((name) => ({ name })) }; } catch { return { ok: false, error: { code: "not_found" } }; } }
        try { return { ok: true, value: readFileSync(path, "utf8") }; } catch { return { ok: false, error: { code: "not_found" } }; }
      } },
    },
  };
  return p;
}
/** A tracker over `places` (session id -> place) whose writes apply to an in-memory meta per session. */
function tracker(places: Record<string, TrackPlace>) {
  const meta: Record<string, MadeWorktree[]> = {};
  const logs: string[] = [];
  let pending: Promise<void> = Promise.resolve();
  const t = new WorktreeTrack({
    place: async (sid) => places[sid],
    write: (sid, change) => { pending = pending.then(() => { const next = change(structuredClone(meta[sid] ?? [])); if (next) meta[sid] = next; }); },
    log: (l) => logs.push(l),
  });
  /** One command of session `sid` in its own window, as a hook runs it. */
  const run = async (sid: string, command: string, body: () => void, how: "bash" | "background" | "shell" = "bash") => {
    const key = `${sid}:${Math.random()}`;
    await t.open(key, sid, how, command);
    body();
    await t.close(key);
    await pending;
  };
  return { t, meta, logs, run, settled: () => pending };
}

describe("the tracker over a git repository", () => {
  test("a window's `git worktree add -b`: recorded on its session with path, admin, fingerprint, branch and the branch it made", async () => {
    const r = repo("r1");
    const { meta, run } = tracker({ "1": place(r.root), "2": place(r.root) });
    await run("1", "ls", () => {}); // (the first look: a baseline)
    const path = join(tmp, "r1-x");
    await run("1", `git worktree add -b feat/x ${path}`, () => r.git("worktree", "add", "-q", "-b", "feat/x", path));
    const logsHead = readFileSync(join(r.common, "worktrees", "r1-x", "logs", "HEAD"), "utf8");
    expect(meta["1"]).toEqual([{ path: realpathSync(path), common: r.common, admin: "r1-x", at: expect.any(Number), mark: markOf(logsHead, 0), branch: "feat/x", made: "feat/x", how: "bash" }]);
    // the common dir read from the files (no git run): the root, a folder below it, the linked worktree; none outside
    mkdirSync(join(r.root, "sub"), { recursive: true });
    expect([localCommonDir(r.root), localCommonDir(join(r.root, "sub")), localCommonDir(path)]).toEqual([r.common, r.common, r.common]);
    expect(localCommonDir("/")).toBeUndefined();
    // an existing branch checked out: its branch, not made (made before the window: its reflog's time an earlier second)
    hostGit(r.root, ["branch", "old"], { GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z" });
    const p2 = join(tmp, "r1-y");
    await run("1", `git worktree add ${p2} old`, () => r.git("worktree", "add", "-q", p2, "old"), "shell");
    expect(meta["1"]!.at(-1)).toMatchObject({ admin: "r1-y", branch: "old", how: "shell" });
    expect(meta["1"]!.at(-1)!.made).toBeUndefined();
    // removed later (by anyone): its record is marked gone
    await run("2", "rm", () => r.git("worktree", "remove", path));
    expect(meta["1"]!.find((x) => x.admin === "r1-x")!.gone).toEqual(expect.any(Number));
    expect(meta["2"]).toBeUndefined();
  });

  test("not recorded: one there before the first look (entered later), piayn's own, one made and removed in one window", async () => {
    const r = repo("r2");
    const before = join(tmp, "r2-before");
    r.git("worktree", "add", "-q", "-b", "b0", before);
    const { meta, run } = tracker({ "1": place(r.root) });
    await run("1", "ls", () => {});
    await run("1", `cd ${before} && git status`, () => r.git("-C", before, "status"));
    await run("1", "git worktree add (piayn's)", () => r.git("worktree", "add", "-q", "-b", "piayn/1", join(r.root, ".piayn", "worktrees", "1")));
    await run("1", "git worktree add and remove", () => { const p = join(tmp, "r2-brief"); r.git("worktree", "add", "-q", "-b", "brief", p); r.git("worktree", "remove", p); });
    expect(meta["1"]).toBeUndefined();
  });

  test("two sessions' windows at once: the one whose command says worktree add; when neither does, nobody", async () => {
    const r = repo("r3");
    const { t, meta, logs, settled } = tracker({ "1": place(r.root), "2": place(r.root) });
    await t.open("a0", "1", "bash", "ls"); await t.close("a0"); // (baseline)
    await t.open("a", "1", "bash", "bun test");
    await t.open("b", "2", "bash", "git worktree add -b two ../r3-two");
    r.git("worktree", "add", "-q", "-b", "two", join(tmp, "r3-two"));
    await t.close("b"); await t.close("a");
    await t.open("c", "1", "bash", "bun test");
    await t.open("d", "2", "background", "bash new-track.sh");
    r.git("worktree", "add", "-q", "-b", "three", join(tmp, "r3-three"));
    await t.close("d"); await t.close("c");
    await settled();
    expect(meta["2"]?.map((x) => x.admin)).toEqual(["r3-two"]);
    expect(meta["1"]).toBeUndefined();
    expect(logs.some((l) => l.includes("worktree r3-three made while 2 sessions ran commands: no single owner, not recorded"))).toBe(true);
  });

  test("an SSH host's project: looked at only by windows naming worktrees and at the run's end (settle)", async () => {
    const r = repo("r4");
    const pl = place(r.root, true);
    const { t, meta, run, settled } = tracker({ "1": pl });
    await run("1", "git worktree list", () => {}); // (baseline: one look)
    const looks = pl.looks;
    await run("1", "bun test", () => {});
    expect(pl.looks).toBe(looks); // (no look for a command that does not name worktrees)
    await run("1", "bash new-track.sh", () => r.git("worktree", "add", "-q", "-b", "s1", join(tmp, "r4-s1")));
    expect(meta["1"]).toBeUndefined();
    await t.settle("1");
    await settled();
    expect(meta["1"]?.map((x) => [x.admin, x.made])).toEqual([["r4-s1", "s1"]]);
    await run("1", "git worktree add -b s2 ../r4-s2", () => r.git("worktree", "add", "-q", "-b", "s2", join(tmp, "r4-s2")));
    expect(meta["1"]?.map((x) => x.admin)).toEqual(["r4-s1", "r4-s2"]);
  });

  // (Stage 13.2v) before: a read that failed was "admin_gone" (or "other")
  test("lookRecorded: there, gone, another one; a file not read is neither (this computer's, an SSH host's)", async () => {
    const r = repo("r5"), pl = place(r.root, true), { meta, run } = tracker({ "1": place(r.root) });
    await run("1", "ls", () => {});
    await run("1", "git worktree add", () => r.git("worktree", "add", "-q", "-b", "x5", join(tmp, "r5-x")));
    const rec = meta["1"]![0]!, b = pl.backend, there = { path: rec.path };
    const failing = (file: string, how: () => unknown) => ({ ...b, fs: { call: async (m: string, a: [string]) => (a[0].endsWith(file) ? how() : (b.fs as any).call(m, a)) } }) as any;
    const lost = () => { throw new Error("connection lost"); }, code = (c: string) => () => ({ ok: false, error: { code: c, message: c } });
    expect([await lookRecorded(b, false, rec), await lookRecorded(b, true, rec), await lookRecorded(b, true, { ...rec, mark: "0 1" }), await lookRecorded(b, true, { ...rec, admin: "none" }), await lookRecorded(b, false, { ...rec, admin: "none" })])
      .toEqual([there, there, { not: "other" }, { not: "admin_gone" }, { not: "admin_gone" }]);
    expect([await lookRecorded(failing("gitdir", lost), true, rec), await lookRecorded(failing("logs/HEAD", lost), true, rec), await lookRecorded(failing("gitdir", code("permission_denied")), true, rec), await lookRecorded(failing("gitdir", code("not_directory")), true, rec)])
      .toEqual([{ unread: "connection lost" }, { unread: "connection lost" }, { unread: "permission_denied" }, { not: "admin_gone" }]);
    await expect(recordedPaths(failing("gitdir", lost), true, { madeWorktrees: [rec] })).rejects.toThrow("not read");
  });

  test("not a repository, no project: nothing, no throw", async () => {
    const dir = join(tmp, "plain");
    mkdirSync(dir, { recursive: true });
    const { meta, run, logs } = tracker({ "1": place(realpathSync(dir)) });
    await run("1", "git worktree add x", () => {});
    await run("9", "git worktree add x", () => {});
    expect(meta).toEqual({});
    expect(logs).toEqual([]);
  });
});
