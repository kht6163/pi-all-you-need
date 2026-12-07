// A new worktree's setup command (Stage 10.3b, D487; design .wt/notes/10.3/design/03-security.md §2, the owner's answer
// 2): only the command in the project's settings runs (never a request's text, never the repository's conductor.json /
// .cursor/worktrees.json), in the new worktree as "!" would, before the first message (which waits for it); its outcome
// is a command entry (origin setup); a failure or a stop keeps the session; a delete stops it; event: worktree's step and
// /state's worktreeStep. Run: bun test tests/worktree-setup.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-wtsetup-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const g = hostGitFor(testHome, { trim: true });
const P = join(tmp, "proj"), MARK = join(tmp, "marks");
const wtPath = (id: string) => join(P, ".piayn", "worktrees", id);
let s: Srv, c: Client, pid = "";
const setup = async (v: unknown) => expect((await c.post(`/api/projects/${pid}/worktree`, { setup: v })).status).toBe(200);
const settled = (id: string, what: (st: any) => any) => pollState(c, id, (st) => !st.busy && !st.worktreePending && what(st) && st, { ms: 20_000, every: 50, what: "the session settled" });

beforeAll(async () => {
  mkdirSync(P, { recursive: true });
  mkdirSync(MARK, { recursive: true });
  g(P, ["init", "-q"]);
  writeFileSync(join(P, "a.txt"), "one\n");
  // the repository's own setup files (other tools'): never run
  mkdirSync(join(P, ".cursor"), { recursive: true });
  writeFileSync(join(P, ".cursor", "worktrees.json"), JSON.stringify({ "setup-worktree": [`touch ${join(MARK, "cursor")}`] }));
  writeFileSync(join(P, "conductor.json"), JSON.stringify({ scripts: { setup: `touch ${join(MARK, "conductor")}` } }));
  g(P, ["add", "-A"]);
  g(P, ["commit", "-q", "-m", "init"]);
  s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
  c = client(s.base);
  pid = (await c.post("/api/projects", { path: P })).j.id;
}, 60_000);
afterAll(async () => { await s?.stop(); });

describe("a new worktree's setup command (Stage 10.3b, D487)", () => {
  test("none set: nothing runs (not the repository's files either); a request's text or setup: true without one is refused", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect([r.status, r.j.setup]).toEqual([201, undefined]);
    expect([existsSync(join(MARK, "cursor")), existsSync(join(MARK, "conductor"))]).toEqual([false, false]);
    for (const [body, reason] of [[{ setup: "echo hi" }, "bad_setup"], [{ setup: true }, "no_setup"], [{ setup: { command: "x" } }, "bad_setup"]] as const) {
      const b = await c.post("/api/sessions", { projectId: pid, worktree: true, ...body });
      expect([body, b.status, b.j.code, b.j.params]).toEqual([body, 400, "bad_worktree", { reason }]);
    }
  }, 30_000);

  test("runs in the new worktree before the first message, which waits for it; its entry; the step on /state and the event", async () => {
    await setup({ command: 'sleep 1; pwd > setup-ran.txt; echo "set up"' });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    expect([r.status, r.j.worktreePending]).toEqual([201, true]);
    const id = r.j.id;
    const st0 = await pollState(c, id, (st) => st.worktreeStep === "setup" && st, { ms: 10_000, every: 20, what: "the setup step" });
    expect(st0.shell?.running?.command).toContain("setup-ran.txt");
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "hello" })).status).toBe(202);
    const st = await settled(id, (x) => x.items?.some((i: any) => i.type === "assistant"));
    expect(readFileSync(join(wtPath(id), "setup-ran.txt"), "utf8").trim()).toBe(wtPath(id));
    const kinds = st.items.map((i: any) => i.type);
    const sh = st.items.find((i: any) => i.type === "shell");
    expect(sh).toMatchObject({ status: "done", code: 0, origin: "setup", context: true });
    expect(sh.output).toContain("set up");
    expect(kinds.indexOf("shell")).toBeLessThan(kinds.indexOf("user"));
    expect(st.worktreeStep).toBeUndefined();
  }, 30_000);

  test("a failure keeps the session (the answer's setup); setup: false skips it", async () => {
    await setup({ command: "echo nope; exit 3" });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect([r.status, r.j.setup]).toEqual([201, { status: "done", code: 3 }]);
    const st = await settled(r.j.id, (x) => x.items?.some((i: any) => i.type === "shell"));
    expect(st.worktree.branch).toBe(`piayn/${r.j.id}`);
    const off = await c.post("/api/sessions", { projectId: pid, worktree: true, setup: false });
    expect([off.status, off.j.setup]).toEqual([201, undefined]);
  }, 30_000);

  test("stopped by /shell/stop; a delete stops it first", async () => {
    await setup({ command: "sleep 30" });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    await pollState(c, r.j.id, (st) => st.shell?.running && st, { ms: 10_000, every: 20, what: "the setup command running" });
    expect((await c.post(`/api/sessions/${r.j.id}/shell/stop`, {})).j.stopped).toBe(true);
    const st = await settled(r.j.id, (x) => x.items?.some((i: any) => i.type === "shell"));
    expect(st.items.find((i: any) => i.type === "shell")).toMatchObject({ status: "stopped", origin: "setup" });
    const d = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    await pollState(c, d.j.id, (st) => st.shell?.running && st, { ms: 10_000, every: 20, what: "the setup command running" });
    const t0 = Date.now();
    expect((await c.post(`/api/sessions/${d.j.id}/delete`, {})).status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(10_000);
    await setup(null);
  }, 40_000);
});
