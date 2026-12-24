// What deleting a session would lose with its worktree (Stage 6.0k, D333; after pi-pocket (MIT) 6e1ba440 · a602728b):
// src/worktree-loss.ts (isEnvFile, the git looks through the project's backend: a fake one records them, and an SSH
// one's are the same commands), GET /api/sessions/:id/worktree (one session's) and GET /api/cleanup/worktrees?project=
// (a project's, added up) over a real repository on this computer. Before 6.0k the GET answered 405 and the totals route was
// not there. Run:
//   bun test tests/worktree-loss.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addLosses, ENV_LIST_MAX, ENV_PATHS_SHOWN, isEnvFile, LOSS_MAX_BYTES, lossesWithin, statusEntries, worktreeLoss, type WorktreeLoss } from "../src/worktree-loss.ts";
import type { RunOptions, RunResult } from "../src/project-runner.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-wtloss-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hostGit = hostGitFor(testHome);
const hasGit = !!Bun.which("git");

describe("isEnvFile, statusEntries, addLosses (pure)", () => {
  test("env file names: .env, .env.<x> but the templates, <x>.env; case does not matter", () => {
    const yes = [".env", ".ENV", ".env.local", ".env.production", "prod.env", "A.Env", ".env.example.local"];
    const no = [".env.example", ".env.sample", ".ENV.Template", ".env.dist", ".env.defaults", "env", ".envrc", "x.env.bak", ".env-local", "envy"];
    expect(yes.filter((n) => !isEnvFile(n))).toEqual([]);
    expect(no.filter((n) => isEnvFile(n))).toEqual([]);
  });
  test("statusEntries: one per entry, a rename's old path not counted, a cut field at the end not counted", () => {
    expect(statusEntries("")).toBe(0);
    expect(statusEntries(" M a.txt\0?? new.txt\0")).toBe(2);
    expect(statusEntries("R  new.txt\0old.txt\0 D gone.txt\0")).toBe(2);
    expect(statusEntries("C  copy.txt\0orig.txt\0")).toBe(1);
    expect(statusEntries(" M a.txt\0?? new.t")).toBe(1); // (cut by maxBytes)
  });
  test("addLosses: what is not known counts in unknown; more carries over", () => {
    const l: (WorktreeLoss | undefined)[] = [
      { changes: { count: 2 }, env: { count: 1, paths: [".env"] } },
      { changes: { count: 5, more: true }, env: null },
      undefined,
      { gone: true, changes: { count: 0 }, env: { count: 0, paths: [] } },
    ];
    expect(addLosses(l)).toEqual({ worktrees: 4, changes: 7, changesMore: true, env: 1, unknown: 2 });
    expect(addLosses([])).toEqual({ worktrees: 0, changes: 0, env: 0, unknown: 0 });
  });
  test("lossesWithin: at most `parallel` at once, none started after the budget (undefined), a failure undefined", async () => {
    let now = 0, most = 0;
    const job = (ms: number, fail = false) => async (): Promise<WorktreeLoss> => {
      now++; most = Math.max(most, now);
      await Bun.sleep(ms);
      now--;
      if (fail) throw new Error("down");
      return { changes: { count: ms }, env: { count: 0, paths: [] } };
    };
    const r = await lossesWithin([job(5), job(5, true), job(5), job(5)], { budgetMs: 10_000, parallel: 2 });
    expect([most, r.map((x) => x?.changes?.count)]).toEqual([2, [5, undefined, 5, 5]]);
    const late = await lossesWithin([job(60), job(1), job(1)], { budgetMs: 30, parallel: 1 });
    expect(late.map((x) => x?.changes?.count)).toEqual([60, undefined, undefined]);
  });
});

describe("worktreeLoss through a backend (no file of the worktree read by the server)", () => {
  type Call = { argv: readonly string[]; opts: RunOptions };
  const fake = (kind: "local" | "ssh", answer: (argv: readonly string[]) => Partial<RunResult>, at: "dir" | "missing" | "file" = "dir") => {
    const calls: Call[] = [];
    const b = {
      kind,
      pathKind: async () => at,
      run: async (argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> => { calls.push({ argv, opts }); return { code: 0, stdout: "", stderr: "", truncated: false, timedOut: false, ...answer(argv) }; },
    };
    return { b, calls };
  };
  const isLs = (argv: readonly string[]) => argv.includes("ls-files");
  test("two git commands in the worktree, local and on an SSH host alike: status, and the ignored env files outside node_modules", async () => {
    for (const kind of ["local", "ssh"] as const) {
      const { b, calls } = fake(kind, (argv) => ({ stdout: isLs(argv) ? ".env\0.env.example\0secret/prod.env\0a/b/x.ENV\0c/d.env\0" : " M a.txt\0?? n.txt\0R  b\0a\0" }));
      const l = await worktreeLoss(b, "/p/.piayn/worktrees/7");
      expect(l).toEqual({ changes: { count: 3 }, env: { count: 4, paths: [".env", "secret/prod.env", "a/b/x.ENV"] } });
      expect(ENV_PATHS_SHOWN).toBe(3);
      expect(calls.length).toBe(2);
      const st = calls.find((c) => !isLs(c.argv))!, ls = calls.find((c) => isLs(c.argv))!;
      expect([st.opts.cwd, ls.opts.cwd]).toEqual(["/p/.piayn/worktrees/7", "/p/.piayn/worktrees/7"]);
      expect(st.argv.slice(st.argv.indexOf("status"))).toEqual(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
      expect(ls.argv.slice(ls.argv.indexOf("ls-files"))).toEqual(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ":(glob,icase)**/.env", ":(glob,icase)**/.env.*", ":(glob,icase)**/*.env", ":(exclude,glob)**/node_modules/**"]);
      expect([st.argv[0], ls.argv[0], ls.opts.env?.GIT_LITERAL_PATHSPECS, st.opts.env?.GIT_LITERAL_PATHSPECS, st.opts.maxBytes, ls.opts.env?.GIT_OPTIONAL_LOCKS]).toEqual(["git", "git", "0", "1", LOSS_MAX_BYTES, "0"]);
    }
  });
  test("what cannot be looked at all is not known (null), never none: a failed, slow, cut or too long list; a folder gone is nothing", async () => {
    const env = (r: Partial<RunResult>) => (argv: readonly string[]) => (isLs(argv) ? r : { stdout: " M a\0" });
    const many = Array.from({ length: ENV_LIST_MAX + 1 }, (_, i) => `d${i}/.env`).join("\0") + "\0";
    for (const r of [{ code: 128 }, { timedOut: true, code: null }, { truncated: true, stdout: ".env\0" }, { stdout: many }]) {
      expect((await worktreeLoss(fake("local", env(r)).b, "/w")).env).toBeNull();
    }
    expect((await worktreeLoss(fake("local", (argv) => (isLs(argv) ? {} : { code: 1 })).b, "/w")).changes).toBeNull();
    expect((await worktreeLoss(fake("local", (argv) => (isLs(argv) ? {} : { stdout: " M a\0?? b", truncated: true })).b, "/w")).changes).toEqual({ count: 1, more: true });
    const thrown = { kind: "local" as const, pathKind: async () => "dir" as const, run: async () => { throw new Error("project_unavailable"); } };
    expect(await worktreeLoss(thrown, "/w")).toEqual({ changes: null, env: null });
    const gone = fake("local", () => ({}), "missing");
    expect([await worktreeLoss(gone.b, "/w"), gone.calls.length]).toEqual([{ gone: true, changes: { count: 0 }, env: { count: 0, paths: [] } }, 0]);
    expect(await worktreeLoss(fake("local", () => ({}), "file").b, "/w")).toEqual({ changes: null, env: null });
  });
  test("the looks are the backend's only: src/worktree-loss.ts and src/features/cleanup.ts read no file themselves", () => {
    for (const f of ["src/worktree-loss.ts", "src/features/cleanup.ts"]) expect([f, /from "node:fs|from "fs|Bun\.file|readdir|opendir/.test(readFileSync(join(ROOT, f), "utf8"))]).toEqual([f, false]);
  });
});

describe.skipIf(!hasGit)("GET /api/sessions/:id/worktree and /api/cleanup/worktrees over HTTP (a local project's repository)", () => {
  const P = join(tmp, "repo");
  let s: Srv, c: Client, pid = "", dirty = "", clean = "", plain = "";
  const wt = (id: string) => join(P, ".piayn", "worktrees", id);
  afterAll(async () => { await s?.stop(); });
  test("setup: a repository whose .gitignore ignores env files, a folder and node_modules; two worktree sessions and a plain one", async () => {
    mkdirSync(P, { recursive: true });
    hostGit(P, ["init", "-q"]);
    writeFileSync(join(P, "a.txt"), "one\n");
    writeFileSync(join(P, ".gitignore"), ".env*\n*.env\nsecret/\nnode_modules/\n");
    hostGit(P, ["add", "-A"]);
    hostGit(P, ["commit", "-q", "-m", "init"]);
    s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
    c = client(s.base);
    const r = await c.post("/api/projects", { path: P });
    pid = r.j.project?.id ?? r.j.id;
    for (const set of [(x: string) => { dirty = x; }, (x: string) => { clean = x; }]) {
      const n = await c.post("/api/sessions", { projectId: pid, worktree: true });
      expect(n.status).toBe(201);
      set(String(n.j.id));
    }
    plain = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    // the dirty one: a changed file, a new one, env files (one in an ignored folder, one in node_modules, a template)
    const w = wt(dirty);
    writeFileSync(join(w, "a.txt"), "one\ntwo\n");
    writeFileSync(join(w, "new.txt"), "new\n");
    writeFileSync(join(w, ".env"), "KEY=1\n");
    writeFileSync(join(w, ".env.example"), "KEY=\n");
    mkdirSync(join(w, "secret", "deep"), { recursive: true });
    writeFileSync(join(w, "secret", "deep", "prod.env"), "KEY=2\n");
    mkdirSync(join(w, "node_modules", "p"), { recursive: true });
    writeFileSync(join(w, "node_modules", "p", ".env"), "KEY=3\n");
  }, 60000);

  test("a session's: its uncommitted changes and the env files git ignores (not node_modules', not a template)", async () => {
    let r = await c.get(`/api/sessions/${dirty}/worktree`);
    expect([r.status, r.j]).toEqual([200, { branch: `piayn/${dirty}`, loss: { changes: { count: 2 }, env: { count: 2, paths: [".env", "secret/deep/prod.env"] }, nested: { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 } } }]);
    r = await c.get(`/api/sessions/${clean}/worktree`);
    expect([r.status, r.j]).toEqual([200, { branch: `piayn/${clean}`, loss: { changes: { count: 0 }, env: { count: 0, paths: [] }, nested: { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 } } }]);
    r = await c.get(`/api/sessions/${plain}/worktree`);
    expect([r.status, r.j.code]).toEqual([404, "no_worktree"]);
    // nothing changed by looking: the worktree is as it was
    expect(hostGit(wt(dirty), ["status", "--porcelain"]).split("\n").filter(Boolean).sort()).toEqual([" M a.txt", "?? new.txt"]);
  }, 30000);

  test("a project's, added up; a folder already gone loses nothing; an unknown project 404", async () => {
    let r = await c.get(`/api/cleanup/worktrees?project=${pid}`);
    expect([r.status, r.j]).toEqual([200, { worktrees: 2, changes: 2, env: 2, unknown: 0 }]);
    for (const q of ["project=nope", "project=p999999", ""]) expect([q, (await c.get(`/api/cleanup/worktrees?${q}`)).status]).toEqual([q, 404]);
    expect((await c.post(`/api/cleanup/worktrees?project=${pid}`, {})).status).toBe(405);
    // (Stage 13.2a) another worktree inside one: said, it may keep that folder
    hostGit(P, ["worktree", "add", "-q", "--detach", join(wt(clean), "in")]);
    expect((await c.get(`/api/cleanup/worktrees?project=${pid}`)).j.nested).toBe(true);
    hostGit(P, ["worktree", "remove", "--force", join(wt(clean), "in")]);
    hostGit(P, ["worktree", "remove", "--force", wt(clean)]); // (behind the server's back)
    r = await c.get(`/api/sessions/${clean}/worktree`);
    expect(r.j.loss).toEqual({ gone: true, changes: { count: 0 }, env: { count: 0, paths: [] }, nested: { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 } }); // (nested: Stage 11.9p, D596)
    r = await c.get(`/api/cleanup/worktrees?project=${pid}`);
    expect(r.j).toEqual({ worktrees: 2, changes: 2, env: 2, unknown: 0 });
  }, 30000);
  // (a worktree with changes is deleted as any other, its branch kept, the folder once deleted for good, then 404:
  // tests/worktrees.test.ts "deleting a session removes its worktree once deleted for good …", a changed worktree)
});
