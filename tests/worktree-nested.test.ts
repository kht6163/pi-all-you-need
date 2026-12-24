// Worktrees inside a session's worktree (Stage 11.9p, D596; the design .wt/notes/11.8/design-worktree-life.md §4.3, its
// smallest part): an agent may make git worktrees of the project's repository inside its session's worktree (`git
// worktree add .worktrees/x`). Removing the outer one was `git worktree remove --force --force` + prune: the folder went
// whole, the inner worktrees' uncommitted changes, new files and ignored env files with it, without a word (X4 (1), and
// the delete confirmation's loss said 0). Now src/worktree-life.ts removeChecked looks first (git worktree list
// --porcelain): every worktree inside, any depth; one with changes (worktreeLoss: uncommitted changes, ignored env
// files, a part not known), locked or not looked at refuses the whole removal (WorktreeError nested_worktrees: nothing
// is removed); else the inner ones go deepest first with a plain `git worktree remove` (no force; each looked at again
// right before: a plain remove takes the ignored worktrees inside it too, X4 (2) edge c), then the outer one as before.
// Their branches go when none of their commits is their own (Stage 11.9t, D601: tests/worktree-life.test.ts). Over:
// - src/worktrees.ts removeWorktree on this computer (a real repository, testHostRunner): clean at depth 1 and 2, an
//   ignored node_modules only; a tracked change, an ignored .env, a locked one, a dirty one at depth 2 under a clean one;
// - the routes: GET /api/sessions/:id/worktree's loss.nested, DELETE's 409 nested_worktrees (nothing changed), the
//   trash's finish keeping the folder (and its log line); the same over an SSH remote project (the fake ssh).
// Before 11.9p: the four refusals removed everything, the 409 was a 200, the trash removed the folder. Run:
//   bun run t tests/worktree-nested.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { removeWorktree, WorktreeError } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { testHostRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-nested-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const hostGit = hostGitFor(join(tmp, "fake-home"));
const host = await testHostRunner(join(tmp, "runner"));

/** A repository at `dir`: a.txt committed, `.worktrees/` and node_modules ignored. */
function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, ".gitignore"), ".worktrees/\nnode_modules/\n.env\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  return realpathSync(dir);
}
/** The session-like outer worktree <root>/.piayn/worktrees/<n> and worktrees inside it (paths relative to the outer). */
function outerWith(root: string, n: string, inner: string[]): { outer: string; at: (rel: string) => string } {
  const outer = join(root, ".piayn", "worktrees", n);
  hostGit(root, ["worktree", "add", "-q", "-b", `piayn/${n}`, outer, "HEAD"]);
  for (const rel of inner) hostGit(root, ["worktree", "add", "-q", "-b", `feat/${n}-${rel.replace(/\W/g, "-")}`, join(outer, rel), "HEAD"]);
  return { outer, at: (rel) => join(outer, rel) };
}
const listed = (root: string) => hostGit(root, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
const branches = (root: string) => hostGit(root, ["branch", "--format=%(refname:short)"]).split("\n").filter(Boolean).sort();
/** What removeWorktree threw: the refusal's code and params, or "removed". */
async function removed(root: string, outer: string): Promise<unknown> {
  try { await removeWorktree(host.runner, root, { path: outer }); return "removed"; } catch (e: any) {
    return e instanceof WorktreeError ? { code: e.code, status: e.status, params: e.params } : `threw: ${e?.message ?? e}`;
  }
}

describe("removeWorktree with worktrees inside (this computer)", () => {
  let n = 0;
  const fresh = () => repo(join(host.ws, `r${++n}`));

  test("clean ones at depth 1 and 2 and one with an ignored node_modules only: all removed, deepest first; their branches without commits of their own go (11.9t, D601)", async () => {
    const root = fresh();
    const { outer, at } = outerWith(root, "100", [".worktrees/a", ".worktrees/b"]);
    hostGit(at(".worktrees/a"), ["worktree", "add", "-q", "-b", "feat/deep", join(at(".worktrees/a"), ".worktrees/deep"), "HEAD"]);
    mkdirSync(join(at(".worktrees/b"), "node_modules", "x"), { recursive: true });
    writeFileSync(join(at(".worktrees/b"), "node_modules", "x", "i.js"), "1\n");
    expect(await removed(root, outer)).toBe("removed");
    expect([existsSync(outer), listed(root)]).toEqual([false, [root]]);
    expect(branches(root)).toEqual(["main", "piayn/100"]); // (piayn/100: no `made` given, not looked at)
  });

  test("one with a tracked change: refused, nothing removed (the outer folder, the inner file, every record)", async () => {
    const root = fresh();
    const { outer, at } = outerWith(root, "101", [".worktrees/clean", ".worktrees/dirty"]);
    writeFileSync(join(at(".worktrees/dirty"), "a.txt"), "changed\n");
    writeFileSync(join(at(".worktrees/dirty"), "new.txt"), "new\n");
    expect(await removed(root, outer)).toEqual({ code: "nested_worktrees", status: 409, params: { count: 2, changes: 2, env: 0, unknown: 0, locked: 0 } });
    expect([readFileSync(join(at(".worktrees/dirty"), "a.txt"), "utf8"), existsSync(join(at(".worktrees/clean"), "a.txt")), listed(root).length]).toEqual(["changed\n", true, 4]);
  });

  test("one with an ignored .env only: refused", async () => {
    const root = fresh();
    const { outer, at } = outerWith(root, "102", [".worktrees/env"]);
    writeFileSync(join(at(".worktrees/env"), ".env"), "KEY=v\n");
    expect(await removed(root, outer)).toEqual({ code: "nested_worktrees", status: 409, params: { count: 1, changes: 0, env: 1, unknown: 0, locked: 0 } });
    expect([readFileSync(join(at(".worktrees/env"), ".env"), "utf8"), existsSync(outer)]).toEqual(["KEY=v\n", true]);
  });

  test("a locked one (clean): refused", async () => {
    const root = fresh();
    const { outer, at } = outerWith(root, "103", [".worktrees/held"]);
    hostGit(root, ["worktree", "lock", "--reason", "portable", at(".worktrees/held")]);
    expect(await removed(root, outer)).toEqual({ code: "nested_worktrees", status: 409, params: { count: 1, changes: 0, env: 0, unknown: 0, locked: 1 } });
    expect([existsSync(join(at(".worktrees/held"), "a.txt")), listed(root).length]).toEqual([true, 3]);
  });

  test("a dirty one at depth 2 under a clean one: refused, the clean one stays too (a plain remove of it would take the dirty one)", async () => {
    const root = fresh();
    const { outer, at } = outerWith(root, "104", [".worktrees/a"]);
    const deep = join(at(".worktrees/a"), ".worktrees/deep");
    hostGit(at(".worktrees/a"), ["worktree", "add", "-q", "-b", "feat/deep2", deep, "HEAD"]);
    writeFileSync(join(deep, "a.txt"), "deep change\n");
    expect(await removed(root, outer)).toEqual({ code: "nested_worktrees", status: 409, params: { count: 2, changes: 1, env: 0, unknown: 0, locked: 0 } });
    expect([readFileSync(join(deep, "a.txt"), "utf8"), existsSync(at(".worktrees/a")), listed(root).length]).toEqual(["deep change\n", true, 4]);
  });
});

describe("the routes, a local project and an SSH remote project (the fake ssh)", () => {
  const home = join(tmp, "home");
  let srv: Srv, c: Client, f: FakeSsh, hostId = "";
  beforeAll(async () => {
    f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.91\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
    srv = await startServer({ home, env: sshEnv(f) });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
    const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
    expect(add.status).toBe(201);
    hostId = add.j.id;
    await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
  }, 60_000);
  afterAll(async () => { await srv?.stop(); });

  /** A worktree session of project `pid` and a dirty worktree inside its worktree. */
  async function session(pid: string, root: string) {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    const id = String(r.j.id), outer = join(root, ".piayn", "worktrees", id), inner = join(outer, ".worktrees", "x");
    hostGit(outer, ["worktree", "add", "-q", "-b", `feat/x-${id}`, inner, "HEAD"]);
    writeFileSync(join(inner, "a.txt"), "inner change\n");
    return { id, outer, inner };
  }

  // (Stage 12.9b, D662) a worktree its own bash made inside its session's worktree (recorded on its meta,
  // src/worktree-track.ts) goes first at its finish, forced (its uncommitted change too, user decision Q1), its empty
  // made branch with it; then the session's own one, which has nothing inside it any more (before: refused, both kept)
  // (Stage 13.1n) and what GET said before the delete is what happened: the ones it made apart (nested.made); with one it
  // did not make that has changes, the made ones go and its own folder stays; a made one holding such a one stays too
  test("local: a worktree its bash made inside its own worktree goes first at its finish (forced), then its own; one it did not make keeps it; GET says which", async () => {
    const root = repo(join(tmp, "local-made"));
    const p = await c.post("/api/projects", { path: root });
    expect(p.status).toBe(201);
    /** A worktree session whose bash made `names` inside its worktree, a change in each. */
    const withMade = async (...names: string[]) => {
      const r = await c.post("/api/sessions", { projectId: String(p.j.id), worktree: true });
      const id = String(r.j.id), outer = join(root, ".piayn", "worktrees", id), at = (n: string) => join(outer, ".worktrees", n);
      const bash = async (cmd: string) => {
        expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202);
        await pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 15_000 });
      };
      await bash("git status"); // (the repository's first look: a baseline)
      for (const n of names) {
        await bash(`git worktree add -q -b made/${n}-${id} ${at(n)}`);
        await waitLog(srv, `session ${id} made worktree ${n}`);
        writeFileSync(join(at(n), "a.txt"), "inner change\n");
      }
      return { id, outer, at };
    };
    const nested = async (id: string) => (await c.get(`/api/sessions/${id}/worktree`)).j.loss.nested;
    const NONE = { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 };
    const { id, outer } = await withMade("in");
    expect(await nested(id)).toEqual({ ...NONE, made: { ...NONE, count: 1, changes: 1 } });
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${id}/purge`, {})).status).toBe(200);
    await poll("both worktrees gone", () => !existsSync(outer), { ms: 20_000 });
    expect([listed(root), branches(root).includes(`made/in-${id}`)]).toEqual([[root], false]);
    // with others: `go` goes; `hold` stays for the one inside it nobody recorded, and so does the session's own
    const s = await withMade("go", "hold");
    hostGit(root, ["worktree", "add", "-q", "-b", `hand-${s.id}`, join(s.at("hold"), ".worktrees", "hand"), "HEAD"]);
    const hand = join(s.at("hold"), ".worktrees", "hand", "a.txt");
    writeFileSync(hand, "by hand\n");
    expect(await nested(s.id)).toEqual({ ...NONE, count: 1, changes: 1, made: { ...NONE, count: 2, changes: 2 } });
    expect((await c.post(`/api/sessions/${s.id}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${s.id}/purge`, {})).j).toEqual({ ok: true, purged: [s.id], left: ["nested"] }); // (Stage 13.2k)
    await waitLog(srv, new RegExp(`session ${s.id}: its worktree \\S+ (waits|was not removed)`));
    expect([existsSync(s.at("go")), existsSync(s.at("hold")), readFileSync(hand, "utf8"), existsSync(join(s.outer, "a.txt"))]).toEqual([false, true, "by hand\n", true]);
    expect((await c.post("/api/trash/purge", {})).status).toBe(200); // (looked at again: the same)
    expect([existsSync(s.at("hold")), existsSync(hand), existsSync(join(s.outer, "a.txt"))]).toEqual([true, true, true]);
  }, 90_000);

  for (const where of ["local", "ssh"] as const) {
    test(`${where}: GET says what is inside, DELETE refuses (409 nested_worktrees, nothing changed), clean it is removed; the trash keeps a dirty one`, async () => {
      const root = where === "local" ? repo(join(tmp, "local-proj")) : repo(join(f.remoteHome("192.0.2.91"), "proj"));
      const p = where === "local" ? await c.post("/api/projects", { path: root }) : await c.post("/api/projects", { host: hostId, path: root });
      expect(p.status).toBe(201);
      const pid = String(p.j.id);
      const s = await session(pid, root);
      const look = await c.get(`/api/sessions/${s.id}/worktree`);
      expect([look.status, look.j.loss.nested]).toEqual([200, { count: 1, changes: 1, env: 0, unknown: 0, locked: 0 }]);
      const del = await c.del(`/api/sessions/${s.id}/worktree`);
      expect([del.status, del.j.code, del.j.params]).toEqual([409, "nested_worktrees", { count: 1, changes: 1, env: 0, unknown: 0, locked: 0 }]);
      expect([readFileSync(join(s.inner, "a.txt"), "utf8"), (await c.get(`/api/sessions/${s.id}/state`)).j.worktree?.branch]).toEqual(["inner change\n", `piayn/${s.id}`]);
      // committed there: clean; the inner one goes, then the outer one (the inner branch stays)
      hostGit(s.inner, ["commit", "-qam", "inner"]);
      expect((await c.get(`/api/sessions/${s.id}/worktree`)).j.loss.nested).toEqual({ count: 1, changes: 0, env: 0, unknown: 0, locked: 0 });
      const ok = await c.del(`/api/sessions/${s.id}/worktree`);
      expect(ok.status).toBe(200);
      expect([existsSync(s.outer), listed(root), branches(root).includes(`feat/x-${s.id}`)]).toEqual([false, [root], true]);
      // a deleted session's worktree with a dirty one inside: its finish keeps the folder and says why
      const t = await session(pid, root);
      expect((await c.post(`/api/sessions/${t.id}/delete`, {})).status).toBe(200);
      expect((await c.post(`/api/trash/${t.id}/purge`, {})).status).toBe(200);
      // (Stage 11.9z, D604) not tried again: left for the cleanup sheet, where the person sees the loss (its tries are done)
      await waitLog(srv, new RegExp(`session ${t.id}: its worktree \\S+ was not removed: nothing removed: the worktree inside it has uncommitted changes.*; left for the cleanup sheet`), 20_000);
      expect([readFileSync(join(t.inner, "a.txt"), "utf8"), existsSync(t.outer)]).toEqual(["inner change\n", true]);
    }, 60_000);
  }
});
