// A live session whose worktree folder was removed outside piayn (Stage 11.9p, D597; X4 (5), .wt/notes/11.8/X4.md): its
// tools ran in the project root instead (src/confined-env.ts cwdInside: "its tools fall back to the root instead of
// failing every call", an SSH host's helper the first existing folder of [cwd, worktree top, root]) — the agent's bash
// and edit changed the main checkout without a word. Now every tool of such a session ends with one sentence for the
// model (src/worktree-gone.ts worktreeGoneText: what is gone, that nothing runs in the root instead, what the user can
// do) and nothing runs: bash, read / edit, a background task, the person's "!" command (the same sentence on its card).
// A session without a worktree and a cwd outside the root work as before (tests/worktrees.test.ts). Over a local
// project and an SSH remote project (the fake ssh). The repro: the worktree folder removed, git worktree prune, its
// branch deleted (as on the SSH host where it was seen). Before 11.9p: bash's pwd was the root and its file landed there,
// the edit changed the root's a.txt. The banner and [Make it again] are wave 11.8's (W4). Run:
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
const GONE = /This session's worktree folder \S+ is gone \(removed outside piayn\)/;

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
