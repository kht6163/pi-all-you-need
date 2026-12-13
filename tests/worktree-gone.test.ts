// A live session whose worktree folder was removed outside piayn (Stage 11.9p, D597; X4 (5), .wt/notes/11.8/X4.md): its
// tools ran in the project root instead (src/confined-env.ts cwdInside: "its tools fall back to the root instead of
// failing every call", an SSH host's helper the first existing folder of [cwd, worktree top, root]) — the agent's bash
// and edit changed the main checkout without a word. Now every tool of such a session ends with one sentence for the
// model (src/worktree-gone.ts worktreeGoneText: what is gone, that nothing runs in the root instead, what the user can
// do) and nothing runs: bash, read / edit, a background task, the person's "!" command (the same sentence on its card).
// A session without a worktree and a cwd outside the root work as before (tests/worktrees.test.ts). Over a local
// project and an SSH remote project (the fake ssh). The repro: the worktree folder removed, git worktree prune, its
// branch deleted (as on the SSH host where it was seen). Before 11.9p: bash's pwd was the root and its file landed there,
// the edit changed the root's a.txt.
// (Stage 11.9w, D605) The session's state says so (worktreeGone: the folder, whether its branch is still there), and
// the banner's two ways on: POST /worktree {action: "remake"} (the same folder again on its branch, its commits there;
// no branch: a new one from the project's HEAD) and {action: "detach"} (the session in the project root). A goal's
// check meanwhile is not counted and does not ask the agent to go on (note goal_paused_gone). Run:
//   bun run t tests/worktree-gone.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, runTools, stateOf, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-gone-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const hostGit = hostGitFor(join(tmp, "fake-home"));
const home = join(tmp, "home");
let srv: Srv, c: Client, f: FakeSsh, hostId = "";
const GONE = /This session's worktree folder \S+ is gone \(deleted outside piayn\)\. Nothing runs until the user makes it again or continues without it from the session's banner/;

function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, "a.txt"), "root line\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  return realpathSync(dir);
}

beforeAll(async () => {
  f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.92\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
  srv = await startServer({ home, env: sshEnv(f), args: ["--code-mode", "off"] }); // (code mode off: the stub model calls background directly)
  c = client(srv.base);
  for (const id of ["ssh", "background"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
  const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
  const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
}, 60_000);
afterAll(async () => { await srv?.stop(); });

describe("a worktree session whose folder is gone", () => {
  for (const where of ["local", "ssh"] as const) {
    test(`${where}: bash, read and edit end with the sentence; nothing lands in or changes the project root`, async () => {
      const root = where === "local" ? repo(join(tmp, "local-proj")) : repo(join(f.remoteHome("192.0.2.92"), "proj"));
      const p = where === "local" ? await c.post("/api/projects", { path: root }) : await c.post("/api/projects", { host: hostId, path: root });
      expect(p.status).toBe(201);
      const made = await c.post("/api/sessions", { projectId: String(p.j.id), worktree: true });
      expect(made.status).toBe(201);
      const id = String(made.j.id), wt = join(root, ".piayn", "worktrees", id);
      const [before] = await runTools(c, id, "STUB_BASH:pwd");
      expect([before.status, before.output.trim()]).toEqual(["done", wt]);
      // removed outside piayn: the folder, git's record, the branch
      rmSync(wt, { recursive: true, force: true });
      hostGit(root, ["worktree", "prune"]);
      hostGit(root, ["branch", "-D", `piayn/${id}`]);
      const [b] = await runTools(c, id, `STUB_BASH:pwd; echo agent-was-here > marker-${TAG}.txt`);
      expect([b.status === "done", String(b.output)]).toEqual([false, expect.stringMatching(GONE)]);
      const [e] = await runTools(c, id, "STUB_READ_EDIT:a.txt");
      expect([e.status === "done", String(e.output)]).toEqual([false, expect.stringMatching(GONE)]);
      expect([existsSync(join(root, `marker-${TAG}.txt`)), readFileSync(join(root, "a.txt"), "utf8"), existsSync(wt)]).toEqual([false, "root line\n", false]);
      // the person's "!" command: its card says the same
      expect((await c.post(`/api/sessions/${id}/shell`, { command: `pwd > bang-${TAG}.txt` })).status).toBe(202);
      const card = await poll("the command's card", async () => { const st = await stateOf(c, id); return !st.shell && (st.items ?? []).find((i: any) => i.type === "shell"); }, { ms: 20_000 });
      expect([card.status, String(card.error ?? card.output), existsSync(join(root, `bang-${TAG}.txt`))]).toEqual(["failed", expect.stringMatching(GONE), false]);
      if (where === "ssh") return; // (no background tasks on an SSH host)
      // a background task does not start
      const [bg] = await runTools(c, id, `STUB_TOOL:background ${JSON.stringify({ action: "start", command: `pwd > bg-${TAG}.txt` })}`);
      expect(String(bg.output)).toMatch(GONE);
      expect([existsSync(join(root, `bang-${TAG}.txt`)), existsSync(join(root, `bg-${TAG}.txt`))]).toEqual([false, false]);
    }, 60_000);
  }
});

describe("the gone folder's state and the banner's ways on (Stage 11.9w, D605)", () => {
  const notes = async (id: string) => ((await stateOf(c, id)).items ?? []).filter((i: any) => i.type === "note").map((i: any) => i.code);
  for (const where of ["local", "ssh"] as const) {
    test(`${where}: state worktree.gone; remake on its branch keeps its commit, without a branch a new one; detach goes to the root; a present folder is refused`, async () => {
      const root = where === "local" ? repo(join(tmp, "local-two")) : repo(join(f.remoteHome("192.0.2.92"), "two"));
      const p = where === "local" ? await c.post("/api/projects", { path: root }) : await c.post("/api/projects", { host: hostId, path: root });
      expect(p.status).toBe(201);
      const mk = async () => { const m = await c.post("/api/sessions", { projectId: String(p.j.id), worktree: true }); expect(m.status).toBe(201); const id = String(m.j.id); return { id, wt: join(root, ".piayn", "worktrees", id) }; };
      // 1. a commit only its branch has, then the folder removed outside piayn (git's record left: prunable)
      const a = await mk();
      hostGit(a.wt, ["commit", "-q", "--allow-empty", "-m", "only here"]);
      expect((await stateOf(c, a.id)).worktreeGone).toBeUndefined();
      expect((await c.post(`/api/sessions/${a.id}/worktree`, { action: "remake" })).j.code).toBe("worktree_not_gone"); // (its folder is there)
      rmSync(a.wt, { recursive: true, force: true });
      const st = await stateOf(c, a.id);
      expect([st.worktree, st.worktreeGone]).toEqual([{ branch: `piayn/${a.id}` }, { path: `.piayn/worktrees/${a.id}`, branch: `piayn/${a.id}`, left: "kept", unique: 1 }]);
      expect((await c.post(`/api/sessions/${a.id}/worktree`, { action: "nope" })).j).toMatchObject({ code: "bad_worktree", params: { reason: "bad_action" } });
      const r = await c.post(`/api/sessions/${a.id}/worktree`, { action: "remake" });
      expect([r.status, r.j.branch, r.j.fresh]).toEqual([200, `piayn/${a.id}`, false]);
      expect([existsSync(a.wt), hostGit(a.wt, ["log", "-1", "--format=%s"]).trim(), hostGit(a.wt, ["rev-parse", "--abbrev-ref", "HEAD"]).trim()]).toEqual([true, "only here", `piayn/${a.id}`]);
      expect((await stateOf(c, a.id)).worktreeGone).toBeUndefined();
      expect(await notes(a.id)).toContain("worktree_remade");
      const [ok] = await runTools(c, a.id, "STUB_BASH:pwd");
      expect([ok.status, ok.output.trim()]).toEqual(["done", a.wt]);
      // 2. the folder, git's record and the branch gone: a new worktree from the project's HEAD, its new branch
      const b = await mk();
      rmSync(b.wt, { recursive: true, force: true });
      hostGit(root, ["worktree", "prune"]);
      hostGit(root, ["branch", "-D", `piayn/${b.id}`]);
      expect((await stateOf(c, b.id)).worktreeGone).toEqual({ path: `.piayn/worktrees/${b.id}`, branch: `piayn/${b.id}`, left: "missing" });
      const r2 = await c.post(`/api/sessions/${b.id}/worktree`, { action: "remake" });
      expect([r2.status, r2.j.fresh, r2.j.branch]).toEqual([200, true, `piayn/${b.id}`]);
      expect([existsSync(b.wt), hostGit(b.wt, ["rev-parse", "--abbrev-ref", "HEAD"]).trim(), readFileSync(join(b.wt, "a.txt"), "utf8")]).toEqual([true, `piayn/${b.id}`, "root line\n"]);
      expect(await notes(b.id)).toContain("worktree_remade_new");
      expect([(await stateOf(c, b.id)).worktree, (await stateOf(c, b.id)).worktreeGone]).toEqual([{ branch: `piayn/${b.id}` }, undefined]);
      // 3. continue without it: the session in the project root, the branch with no commit of its own deleted
      const d = await mk();
      rmSync(d.wt, { recursive: true, force: true });
      const r3 = await c.post(`/api/sessions/${d.id}/worktree`, { action: "detach" });
      expect([r3.status, r3.j.branchGone]).toEqual([200, true]);
      expect([(await stateOf(c, d.id)).worktree, (await stateOf(c, d.id)).worktreeGone]).toEqual([undefined, undefined]);
      const [pwd] = await runTools(c, d.id, "STUB_BASH:pwd");
      expect([pwd.status, pwd.output.trim()]).toEqual(["done", root]);
      expect(await notes(d.id)).toContain("worktree_removed_gone");
    }, 90_000);
  }

  test("a goal's check in a gone folder is not counted and does not ask the agent to go on; after remake it checks again", async () => {
    const root = repo(join(tmp, "goal-proj"));
    const p = await c.post("/api/projects", { path: root });
    const m = await c.post("/api/sessions", { projectId: String(p.j.id), worktree: true });
    const id = String(m.j.id), wt = join(root, ".piayn", "worktrees", id);
    expect((await c.post(`/api/sessions/${id}/goal`, { command: "false" })).status).toBe(200);
    rmSync(wt, { recursive: true, force: true });
    const answers = async () => ((await stateOf(c, id)).items ?? []).filter((i: any) => i.type === "assistant").length;
    const before = await answers();
    await c.post(`/api/sessions/${id}/messages`, { text: "hello" });
    const st = await poll("the paused note", async () => { const s = await stateOf(c, id); return !s.busy && (s.items ?? []).some((i: any) => i.code === "goal_paused_gone") && s; }, { ms: 20_000 });
    expect([st.goal?.command, st.goal?.tries ?? 0, await answers() - before]).toEqual(["false", 0, 1]); // (one answer: no continue)
    expect((await c.post(`/api/sessions/${id}/worktree`, { action: "remake" })).status).toBe(200);
    await c.post(`/api/sessions/${id}/messages`, { text: "again" });
    await poll("a counted check", async () => { const s = await stateOf(c, id); return (s.goal?.tries ?? 0) >= 1 || s.goalEnd; }, { ms: 30_000 });
  }, 60_000);
});
