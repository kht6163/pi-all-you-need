// The header's git branch (Stage 2.5b, src/branch.ts): parseHead / parseGitDir / headOf / HeadCache (unit, a fake file
// helper over the host's files), PiaynLib.branchPill (the pill's text and title in each language), and over HTTP:
// /state and the SSE state carry `branch` (and `detached`) for a session whose folder has its own .git (a folder, or a
// worktree's .git file), none outside git, none for a worktree that lost its .git file; a checkout the agent runs shows
// up in the SSE state without a reload. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp
// PIAYN_HOME and HOME. Run:
//   bun test tests/branch.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchField, HEAD_FRESH_MS, HEAD_WAIT_MS, HeadCache, headOf, headWithin, parseGitDir, parseHead, sameHead } from "../src/branch.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-branch-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const SECRET = "branch-http-stub-secret-0123456789abcdef";
/** Host git for the test's own setup (the server reads HEAD through its sandbox). */
const hostGit = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
/** The helper's readTextFile over the host's files (the server's goes through the sandbox). */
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

describe("PiaynLib.branchPill and the header wiring", () => {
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
  test("app.js / index.html / css: one pill for every session, fed by the state", () => {
    const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
    expect(app).toContain("syncWorktreePill(entry, current ? lastState : null)");
    expect(app).toContain("window.PiaynLib.branchPill(state, wt)");
    expect(app).toContain('pill.classList.toggle("detached"');
    // /state and the hub's first state wait for the head at most HEAD_WAIT_MS (src/branch.ts headWithin)
    const server = readFileSync(join(ROOT, "src/server.ts"), "utf8");
    expect(server).toContain("await headWithin(headFor(conv))");
    expect(server).toContain("await headWithin(firstHead)");
    expect(server).not.toMatch(/branchField\(await headFor/);
    expect(readFileSync(join(ROOT, "public/index.html"), "utf8")).toMatch(/<span id="wt-pill" class="pill wt-pill" hidden>/);
    expect(readFileSync(join(ROOT, "public/app.css"), "utf8")).toContain(".wt-pill.detached .wt-branch{");
    for (const l of I18N_LOCALES) {
      const src = readFileSync(join(ROOT, `public/i18n/${l}.js`), "utf8");
      for (const k of ["worktree.branchTitle", "worktree.detachedTitle"]) expect(src).toContain(`"${k}"`);
    }
  });
});

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: SECRET })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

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
  /** /state until `ok` holds for it (the head is kept HEAD_FRESH_MS). */
  const stateUntil = async (id: string, ok: (st: any) => boolean) => {
    let st: any = {};
    for (const until = Date.now() + HEAD_FRESH_MS * 3; Date.now() < until; await Bun.sleep(100)) { st = (await get(`/api/sessions/${id}/state`)).j; if (ok(st)) break; }
    return st;
  };
  /** The SSE states of a session, each passed to `each`, until the signal aborts. */
  const states = (id: string, signal: AbortSignal, each: (x: any) => void) => (async () => {
    const r = await fetch(`${s.base}/api/sessions/${id}/events`, { signal });
    const reader = (r.body as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) { if (/^event: /m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) each(JSON.parse(m[1])); } // (named events: not states)
      }
    } catch {}
  })();

  test("start", async () => { s = await startServer(home); }, 40000);

  test("outside git: no branch", async () => {
    const P = join(tmp, "plain");
    mkdirSync(P, { recursive: true });
    const { id } = await session(P);
    const st = (await get(`/api/sessions/${id}/state`)).j;
    expect(Array.isArray(st.items)).toBe(true);
    expect("branch" in st).toBe(false);
  }, 30000);

  test.skipIf(!hasGit)("a repository: its branch, a host checkout, a detached commit; a worktree session; a lost .git file", async () => {
    const G = join(tmp, "repo");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "a\n");
    hostGit(G, "init", "-q"); hostGit(G, "add", "-A"); hostGit(G, "commit", "-qm", "init");
    const { id } = await session(G);
    expect((await get(`/api/sessions/${id}/state`)).j).toMatchObject({ branch: "main" });
    expect("detached" in (await get(`/api/sessions/${id}/state`)).j).toBe(false);
    hostGit(G, "checkout", "-qb", "feature/x");
    expect((await stateUntil(id, (st) => st.branch === "feature/x")).branch).toBe("feature/x");
    const sha = hostGit(G, "rev-parse", "HEAD").trim();
    hostGit(G, "checkout", "-q", "--detach");
    expect(await stateUntil(id, (st) => st.detached)).toMatchObject({ branch: sha.slice(0, 7), detached: true });
    hostGit(G, "checkout", "-q", "main");
    // a branch name holding a known secret: masked (the pill shows repository text)
    hostGit(G, "checkout", "-qb", `x-${SECRET}`);
    const masked = await stateUntil(id, (st) => typeof st.branch === "string" && st.branch.startsWith("x-"));
    expect(masked.branch).toContain("[REDACTED]");
    expect(JSON.stringify(masked)).not.toContain(SECRET);
    hostGit(G, "checkout", "-q", "main");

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
    hostGit(G, "init", "-q"); hostGit(G, "add", "-A"); hostGit(G, "commit", "-qm", "init");
    const { id } = await session(G);
    const seen: any[] = [];
    const ac = new AbortController();
    void states(id, ac.signal, (x) => seen.push(x));
    try {
      for (let i = 0; i < 100 && !seen.length; i++) await Bun.sleep(20);
      expect(seen[0]).toMatchObject({ branch: "main" });
      const r = await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:git checkout -q -b from-agent" }) });
      expect(r.status).toBe(202);
      for (const until = Date.now() + 20000; Date.now() < until && seen.at(-1)?.branch !== "from-agent"; ) await Bun.sleep(50);
      expect(seen.at(-1)?.branch).toBe("from-agent");
      expect(hostGit(G, "branch", "--show-current").trim()).toBe("from-agent");
    } finally { ac.abort(); }
  }, 60000);

  test("stop", async () => { await s.stop(); });
});
