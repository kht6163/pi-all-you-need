// The header's git branch (Stage 2.5b, src/branch.ts): parseHead / parseGitDir / headOf / HeadCache (unit, a fake file
// helper over the host's files), web/lib branchPill (the pill's text and title in each language), and over HTTP:
// /state and the SSE state carry `branch` (and `detached`) for a session whose folder has its own .git (a folder, or a
// worktree's .git file), none outside git, none for a worktree that lost its .git file; a checkout the agent runs shows
// up in the SSE state without a reload. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp
// PIAYN_HOME and HOME. Run:
//   bun test tests/branch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchField, HEAD_FRESH_MS, HEAD_WAIT_MS, HeadCache, headFreshMs, headOf, headWithin, parseGitDir, parseHead, sameHead } from "../src/branch.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { pollState, sseState } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { loadLib, missingKeys, withLocale } from "./helpers/source.ts";
import { callCount, names as codeNames } from "./helpers/ast-names.ts";
import { maskingOn } from "./helpers/masking.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

cleanEnv();

const tmp = tmpHome("piayn-branch-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const SECRET = "branch-http-stub-secret-0123456789abcdef";
/** Host git for the test's own setup (the server reads HEAD through its file helpers). */
const hostGit = hostGitFor(testHome);
/** The helper's readTextFile over the host's files (the server's goes through src/fs-pool.ts). */
// the helper's fileInfo (lstat), canonicalPath (realpath) and readTextFile over the host's files; calls are counted
const hostCalls: string[] = [];
const hostFs = { call: async (m: string, a: unknown[]) => {
  hostCalls.push(m);
  const p = String(a[0]);
  try {
    if (m === "fileInfo") { const st = lstatSync(p); return { ok: true, value: { kind: st.isSymbolicLink() ? "symlink" : st.isDirectory() ? "directory" : "file", size: st.size } }; }
    if (m === "canonicalPath") return { ok: true, value: realpathSync(p) };
    if (m === "readTextFile") return { ok: true, value: readFileSync(p, "utf8") };
    return { ok: false, error: { code: "invalid" } };
  } catch (e: any) { return { ok: false, error: { code: e?.code ?? "unknown" } }; }
} };

describe("parseHead, parseGitDir, headOf, HeadCache (unit)", () => {
  const SHA1 = "0123456789abcdef0123456789abcdef01234567", SHA256 = "a".repeat(64);
  test("parseHead: a branch (slashes, unborn), a detached commit (sha-1, sha-256), anything else none", () => {
    expect(parseHead("ref: refs/heads/main\n")).toEqual({ branch: "main" });
    expect(parseHead("ref: refs/heads/feature/x-1")).toEqual({ branch: "feature/x-1" });
    expect(parseHead(`${SHA1}\n`)).toEqual({ detached: "0123456" });
    expect(parseHead(SHA256)).toEqual({ detached: "aaaaaaa" });
    for (const bad of ["", "ref: refs/remotes/origin/main", "ref: refs/heads/", SHA1.slice(0, 39), SHA1.toUpperCase(), "a".repeat(50), "garbage"]) expect(parseHead(bad)).toBeUndefined();
  });
  test("parseGitDir: the pointer of a .git file", () => {
    expect(parseGitDir("gitdir: /r/.git/worktrees/7\n")).toBe("/r/.git/worktrees/7");
    expect(parseGitDir("gitdir: ../.git/worktrees/x  \n")).toBe("../.git/worktrees/x");
    expect(parseGitDir("gitdir: ")).toBeUndefined();
    expect(parseGitDir("nothing")).toBeUndefined();
  });
  test("headOf: a .git folder, a .git file (absolute and relative), none, a broken pointer; only the folder's own .git", async () => {
    const R = join(tmp, "unit-repo");
    mkdirSync(join(R, ".git/worktrees/w"), { recursive: true });
    writeFileSync(join(R, ".git/HEAD"), "ref: refs/heads/dev\n");
    expect(await headOf({ fs: hostFs, root: R })).toEqual({ branch: "dev" });
    // a subfolder inside the repository is not one (no walk up, as changes.ts)
    mkdirSync(join(R, "sub"), { recursive: true });
    expect(await headOf({ fs: hostFs, root: R, cwd: join(R, "sub") })).toBeUndefined();
    const W = join(R, "wt");
    mkdirSync(W, { recursive: true });
    writeFileSync(join(R, ".git/worktrees/w/HEAD"), `${SHA1}\n`);
    writeFileSync(join(W, ".git"), `gitdir: ${join(R, ".git/worktrees/w")}\n`);
    expect(await headOf({ fs: hostFs, root: R, cwd: W })).toEqual({ detached: "0123456" });
    writeFileSync(join(W, ".git"), "gitdir: ../.git/worktrees/w\n");
    expect(await headOf({ fs: hostFs, root: R, cwd: W })).toEqual({ detached: "0123456" });
    writeFileSync(join(W, ".git"), "gitdir: ../nowhere\n");
    expect(await headOf({ fs: hostFs, root: R, cwd: W })).toBeUndefined();
    expect(await headOf({ fs: hostFs, root: join(tmp, "no-such-folder") })).toBeUndefined();
    // a helper that throws or answers oddly: none, never a throw
    expect(await headOf({ fs: { call: async () => { throw new Error("x"); } }, root: R })).toBeUndefined();
    expect(await headOf({ fs: { call: async () => ({ ok: true, value: "x".repeat(5000) }) }, root: R })).toBeUndefined();
  });
  test("headOf: a big .git file or HEAD is sized and never read; a linked HEAD is followed", async () => {
    const B = join(tmp, "unit-big");
    mkdirSync(B, { recursive: true });
    writeFileSync(join(B, ".git"), `gitdir: ${join(B, "x")}\n${"#".repeat(5000)}`);
    hostCalls.length = 0;
    expect(await headOf({ fs: hostFs, root: B })).toBeUndefined();
    expect(hostCalls).not.toContain("readTextFile");
    const L = join(tmp, "unit-link");
    mkdirSync(join(L, ".git"), { recursive: true });
    writeFileSync(join(tmp, "head-target"), "ref: refs/heads/linked\n");
    symlinkSync(join(tmp, "head-target"), join(L, ".git/HEAD"));
    expect(await headOf({ fs: hostFs, root: L })).toEqual({ branch: "linked" });
    writeFileSync(join(tmp, "head-target"), "#".repeat(5000));
    hostCalls.length = 0;
    expect(await headOf({ fs: hostFs, root: L })).toBeUndefined();
    expect(hostCalls).not.toContain("readTextFile");
  });
  test("HeadCache: reused while fresh, read again after, one read at a time, a failure is none", async () => {
    let now = 1000, reads = 0, next: any = { branch: "a" };
    const c = new HeadCache(() => now, async () => { reads++; await Bun.sleep(5); return next; });
    const o = { fs: hostFs, root: "/x" };
    const [a, b] = await Promise.all([c.get("k", o), c.get("k", o)]);
    expect([a, b, reads]).toEqual([{ branch: "a" }, { branch: "a" }, 1]);
    next = { branch: "b" };
    now += HEAD_FRESH_MS - 1;
    expect(await c.get("k", o)).toEqual({ branch: "a" });
    now += 2;
    expect(await c.get("k", o)).toEqual({ branch: "b" });
    expect(await c.get("other", o)).toEqual({ branch: "b" });
    expect(reads).toBe(3);
    const bad = new HeadCache(() => now, async () => { throw new Error("boom"); });
    expect(await bad.get("k", o)).toBeUndefined();
  });
  test("HeadCache: a slow read stays shared past HEAD_FRESH_MS (no pile of reads), fresh from when it finished", async () => {
    let now = 0, reads = 0, release!: () => void;
    const c = new HeadCache(() => now, async () => { reads++; await new Promise<void>((ok) => { release = ok; }); return { branch: "slow" }; });
    const o = { fs: hostFs, root: "/x" };
    const asks = [c.get("k", o)];
    for (let i = 0; i < 5; i++) { now += HEAD_FRESH_MS * 3; asks.push(c.get("k", o)); }
    expect(reads).toBe(1);
    release();
    expect(await Promise.all(asks)).toEqual(Array(6).fill({ branch: "slow" }));
    now += HEAD_FRESH_MS - 1;
    expect(await c.get("k", o)).toEqual({ branch: "slow" });
    expect(reads).toBe(1);
  });
  test("(Stage 7.8d, D409) a stub server's head freshness: PIAYN_HEAD_FRESH_MS only for a stub server; HeadCache takes it", async () => {
    expect(headFreshMs(false, { PIAYN_HEAD_FRESH_MS: "300" })).toBe(HEAD_FRESH_MS); // a real server never reads it
    expect(headFreshMs(true, { PIAYN_HEAD_FRESH_MS: "300" })).toBe(300);
    for (const v of [undefined, "0", "-1", "2.5", "x"]) expect(headFreshMs(true, { PIAYN_HEAD_FRESH_MS: v })).toBe(HEAD_FRESH_MS);
    let now = 0, reads = 0;
    const c = new HeadCache(() => now, async () => { reads++; return { branch: "a" }; }, 300);
    const o = { fs: hostFs, root: "/x" };
    await c.get("k", o);
    now += 299;
    await c.get("k", o);
    now += 2;
    await c.get("k", o);
    expect(reads).toBe(2);
  });
  test("headWithin: the head when it comes in time, else not known", async () => {
    expect(await headWithin(Promise.resolve({ branch: "a" }))).toEqual({ head: { branch: "a" }, known: true });
    expect(await headWithin(Promise.resolve(undefined))).toEqual({ head: undefined, known: true });
    const t0 = Date.now();
    expect(await headWithin(new Promise(() => {}), 30)).toEqual({ known: false });
    expect(Date.now() - t0).toBeLessThan(HEAD_WAIT_MS);
  });
  test("sameHead, branchField", () => {
    expect(sameHead(undefined, undefined)).toBe(true);
    expect(sameHead({ branch: "a" }, { branch: "a" })).toBe(true);
    expect(sameHead({ branch: "a" }, { branch: "b" })).toBe(false);
    expect(sameHead({ branch: "0123456" }, { detached: "0123456" })).toBe(false);
    expect(sameHead({ branch: "a" }, undefined)).toBe(false);
    expect(branchField(undefined)).toEqual({});
    expect(branchField({ branch: "main" })).toEqual({ branch: "main" });
    expect(branchField({ detached: "0123456" })).toEqual({ branch: "0123456", detached: true });
    expect(branchField({ branch: "main" }, false)).toEqual({ branchPending: true });
  });
});

describe("web/lib branchPill and the header wiring", () => {
  test("live head first, else the worktree's branch; titles in each language", () => {
    expect(UI.branchPill(null, null)).toBeNull();
    expect(UI.branchPill({ items: [] }, undefined)).toBeNull();
    withLocale("en", () => {
      expect(UI.branchPill({ branch: "main" }, null)).toEqual({ text: "main", title: "Git branch main", detached: false });
      expect(UI.branchPill({ branch: "0123456", detached: true }, null)).toEqual({ text: "0123456", title: "Detached HEAD · commit 0123456 (no branch)", detached: true });
      // a worktree session: its branch before the first state, the live one after (a checkout in the worktree), same wording
      expect(UI.branchPill(null, { branch: "piayn/7" })).toEqual({ text: "piayn/7", title: "Works in its own git worktree · branch piayn/7", detached: false });
      expect(UI.branchPill({ branch: "other" }, { branch: "piayn/7" }).text).toBe("other");
      expect(UI.branchPill({ branch: "other" }, { branch: "piayn/7" }).title).toContain("worktree");
      // the head known to be none (a worktree that lost its .git): no pill, not the stale worktree branch
      expect(UI.branchPill({ items: [] }, { branch: "piayn/7" })).toBeNull();
      // the server's read still under way: the worktree's branch meanwhile
      expect(UI.branchPill({ items: [], branchPending: true }, { branch: "piayn/7" })?.text).toBe("piayn/7");
      expect(UI.branchPill({ items: [], branchPending: true }, null)).toBeNull();
    });
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const p of [UI.branchPill({ branch: "main" }, null), UI.branchPill({ branch: "abcdef0", detached: true }, null)]) {
        expect(p.title).not.toMatch(/worktree\.|\{/);
        expect(p.title).toContain(p.text);
      }
    });
  });
  test("one pill for every session, fed by the state; the server waits for the head a bounded time", () => {
    // (Stage 8.7j) the pill's data: web/core/topbar.ts (from syncHeader: list refreshes and states), drawn by
    // web/features/topbar. (Stage 11.7g, D585: run instead of read) syncHeader hands the state on: tests/web-page-sessions.test.ts
    // "syncBusy and setView: …"; the pill from the state and the worktree's branch (branchPill), detached, preparing,
    // hidden with none open: tests/web-topbar.test.tsx "an open session: its title (row, own title, state), the tooltip,
    // archived, the branch pill and preparing"; the detached pill's italic: "the branch pill's look" there
    // /state and the hub's first state wait for the head at most HEAD_WAIT_MS (src/branch.ts headWithin): a head read that
    // does not finish cannot be made over HTTP (the read is the server's file helper's; a FIFO is not a file to it), so
    // read by the parser: both go through headWithin, and no branch field waits for a bare head read
    const files = ["src/server.ts", "src/session-hub.ts"];
    expect(files.map((f) => [f, callCount([f], "headWithin") >= 1])).toEqual(files.map((f) => [f, true]));
    expect(codeNames(files).callTexts.filter((c) => /^branchField\(await/.test(c))).toEqual([]);
    expect(missingKeys(["worktree.branchTitle", "worktree.detachedTitle"])).toEqual([]); // (every language: the loop above, and tests/unit-ui-lib.test.ts parity)
  });
});

// (Stage 7.8d, D409) a head is kept 300 ms here, not HEAD_FRESH_MS (a stub server's PIAYN_HEAD_FRESH_MS)
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET, PIAYN_HEAD_FRESH_MS: "300" };

describe("branch in /state and the SSE state", () => {
  const home = join(tmp, "home1");
  let s: Srv;
  const J = () => ({ "content-type": "application/json", origin: s.base });
  const get = async (path: string) => { const r = await fetch(`${s.base}${path}`); return { status: r.status, j: await r.json() as any }; };
  const pids = new Map<string, string>();
  const session = async (path: string, worktree = false) => {
    if (!pids.has(path)) { const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J(), body: JSON.stringify({ path }) })).json() as any; pids.set(path, p.project?.id ?? p.id); }
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J(), body: JSON.stringify({ projectId: pids.get(path), ...(worktree ? { worktree: true } : {}) }) })).json() as any;
    expect(String(r.id)).toMatch(/^\d+$/);
    return { id: String(r.id), worktree: r.worktree };
  };
  /** /state until `ok` holds for it (the head is kept 300 ms here; the bound is the real HEAD_FRESH_MS's). */
  const stateUntil = (id: string, ok: (st: any) => boolean) => pollState({ get }, id, (st) => ok(st) && st, { ms: HEAD_FRESH_MS * 3, every: 100 });

  beforeAll(async () => { s = await startServer({ home, env: SERVER_ENV }); }, 40000);

  test("outside git: no branch", async () => {
    const P = join(tmp, "plain");
    mkdirSync(P, { recursive: true });
    const { id } = await session(P);
    const st = (await get(`/api/sessions/${id}/state`)).j;
    expect(Array.isArray(st.items)).toBe(true);
    expect("branch" in st).toBe(false);
  }, 30000);

  test.skipIf(!hasGit)("a repository: its branch, a host checkout, a detached commit; a worktree session; a lost .git file", async () => {
    await maskingOn(s);
    const G = join(tmp, "repo");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "a\n");
    hostGit(G, ["init", "-q"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    const { id } = await session(G);
    // the first state may come before the head read (branchPending, HEAD_WAIT_MS; seen under load in wave 5.8): wait for it
    expect("detached" in await stateUntil(id, (st) => st.branch === "main")).toBe(false);
    hostGit(G, ["checkout", "-qb", "feature/x"]);
    expect((await stateUntil(id, (st) => st.branch === "feature/x")).branch).toBe("feature/x");
    const sha = hostGit(G, ["rev-parse", "HEAD"]).trim();
    hostGit(G, ["checkout", "-q", "--detach"]);
    expect(await stateUntil(id, (st) => st.detached)).toMatchObject({ branch: sha.slice(0, 7), detached: true });
    hostGit(G, ["checkout", "-q", "main"]);
    // a branch name holding a known secret: masked (the pill shows repository text)
    hostGit(G, ["checkout", "-qb", `x-${SECRET}`]);
    const masked = await stateUntil(id, (st) => typeof st.branch === "string" && st.branch.startsWith("x-"));
    expect(masked.branch).toContain("[REDACTED]");
    expect(JSON.stringify(masked)).not.toContain(SECRET);
    hostGit(G, ["checkout", "-q", "main"]);

    const w = await session(G, true);
    expect(w.worktree?.branch).toBe(`piayn/${w.id}`);
    expect((await get(`/api/sessions/${w.id}/state`)).j).toMatchObject({ branch: `piayn/${w.id}`, worktree: { branch: `piayn/${w.id}` } });
    rmSync(join(G, ".piayn/worktrees", w.id, ".git"));
    const lost = await stateUntil(w.id, (st) => !("branch" in st));
    expect("branch" in lost).toBe(false);
    expect(lost.worktree).toEqual({ branch: `piayn/${w.id}` });
  }, 90000);

  test.skipIf(!hasGit)("SSE: the first state carries the branch; a checkout the agent runs is pushed without a reload", async () => {
    const G = join(tmp, "repo2");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "a\n");
    hostGit(G, ["init", "-q"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    const { id } = await session(G);
    const sse = await sseState(s.base, id), seen = sse.states;
    try {
      expect(seen[0]).toMatchObject({ branch: "main" });
      const r = await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:git checkout -q -b from-agent" }) });
      expect(r.status).toBe(202);
      await sse.until((st) => st.branch === "from-agent", 20_000);
      expect(seen.at(-1)?.branch).toBe("from-agent");
      expect(hostGit(G, ["branch", "--show-current"]).trim()).toBe("from-agent");
    } finally { sse.close(); }
  }, 60000);

  afterAll(async () => { await s?.stop(); });
});
