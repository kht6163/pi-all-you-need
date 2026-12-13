// The trash (Stage 9.5g1, D449; design .wt/notes/9.5/design-purge.md §9): a deleted session stays restorable for
// TRASH_DAYS with its worktree folder and uploads; "delete for good" (or its time up) finishes it — worktree folder
// gone (its branch too when it has no commit of its own, Stage 11.9t), uploads gone unless a fork that may still be read has them in its chain; a delete cut short
// (the server killed in the middle, PIAYN_DELETE_HALT) goes on at the next start (#34).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DeletedDoc, dueOf, finished, TRASH_MS, trashState, type Deleted } from "../src/deleted-doc.ts";
import { registerDeleted } from "../src/features/deleted.ts";
import { SessionMeta } from "../src/session-base.ts";
import { tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const tmp = tmpHome("piayn-trash-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const hostGit = hostGitFor(testHome);
const SERVER_ENV = { HOME: testHome };
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const idleState = (c: Client, id: string): Promise<any> =>
  pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 15_000, every: 50, what: "the session settled" });

describe("the trash's clock (deleted-doc.ts)", () => {
  test("in the trash until at + 7 days; then due; begun and not done: due; finished: not", () => {
    const it: Deleted = { at: 1_000, spend: { t: "x" } };
    expect([trashState(it, 1_000 + TRASH_MS - 1), trashState(it, 1_000 + TRASH_MS)]).toEqual(["trash", "purging"]);
    expect([dueOf({ 5: it }, 1_000 + TRASH_MS - 1), dueOf({ 5: it }, 1_000 + TRASH_MS)]).toEqual([[], ["5"]]);
    const begun: Deleted = { ...it, final: 2_000, hooks: 2_000, wt: { left: "x", tries: 1 } };
    expect([trashState(begun, 2_000), dueOf({ 6: begun }, 2_000), finished(begun)]).toEqual(["purging", ["6"], false]);
    const done: Deleted = { ...begun, wt: "done", up: "kept" };
    expect([dueOf({ 7: done }, 2_000), finished(done), finished({ ...done, up: { left: "not plain" } })]).toEqual([[], true, true]);
    expect(trashState({ ...it, old: true }, 1_000)).toBe("purging");
  });
});

describe("finishing many (src/features/deleted.ts)", () => {
  /**
   * registerDeleted over a harness in memory: `trash` sessions in the trash (forkOf: id -> its source), `live` ones; the
   * whole conversation scans (forkReaders' walks) counted.
   */
  function fake(trash: number[], live: number[], forkOf: Record<number, number> = {}) {
    const now = Date.now(), items: Record<string, Deleted> = {}, metas = new Map<string, any>();
    for (const id of trash) { items[id] = { at: now, spend: { t: "x" }, stop: now, ...(forkOf[id] ? { forkedFrom: String(forkOf[id]) } : {}) }; metas.set(String(id), { createdAt: 1, deletedAt: now }); }
    for (const id of live) metas.set(String(id), { createdAt: 1, ...(forkOf[id] ? { forkedFrom: { sessionId: String(forkOf[id]), entryId: 1 } } : {}) });
    let scans = 0, close: (() => void) | undefined;
    const tx = {
      doc: async (D: unknown) => { if (D === DeletedDoc) return { items }; throw new Error("no such doc"); },
      scanConversations: async (_o: unknown, _n: number, cursor: unknown) => { if (cursor === undefined) scans++; return { items: [...metas.keys()].map((id) => ({ id: Number(id) })) }; },
    };
    const harness = {
      snapshot: async (D: unknown, id?: unknown) => (D === DeletedDoc ? structuredClone({ items }) : D === SessionMeta ? structuredClone(metas.get(String(id))) : undefined),
      commit: async (fn: (t: typeof tx) => unknown) => fn(tx),
      subscribeClose: (fn: () => void) => { close = fn; },
    };
    const dataDir = join(tmp, `finish-${trash.length}-${live.length}`);
    mkdirSync(dataDir, { recursive: true });
    const t = registerDeleted({
      route: () => {}, json: (() => {}) as any, log: () => {}, agent: { harness } as any,
      projects: { resolveFor: () => ({ id: "p", path: join(tmp, "no-project") }), get: () => undefined } as any, backends: {} as any,
      quietBackend: () => undefined, uploadsOf: () => ({ removeSession: async () => "done" }) as any,
      notify: () => {}, revive: () => {}, dataDir, dbPath: join(dataDir, "none.sqlite"),
    });
    return { t, items, scans: () => scans, close: () => close?.() };
  }

  test("emptying the trash scans the conversations twice, not once a session (Stage 11.4m, AU2 #3); a source the batch's own fork read goes too", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    // 21 (live) is a fork of 1; 3 (in the trash, finished after 2) is a fork of 2
    const f = fake(ids, [21], { 21: 1, 3: 2 });
    try {
      expect((await f.t.purgeNow()).length).toBe(20);
      expect(f.scans()).toBeLessThanOrEqual(2); // (before: 21, one a session and the plan's)
      expect([f.items[1]!.up, f.items[2]!.up, f.items[3]!.up]).toEqual(["kept", "done", "done"]); // (before: 2 stayed kept)
    } finally { f.close(); }
  });

  test("settleDeleted: a project's sessions deleted without the trash are finished in one go (Stage 11.4m, AU2 #3)", async () => {
    const { settleDeleted } = await import("../src/session-meta.ts") as any;
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    const f = fake(ids, []);
    try {
      for (const id of ids) f.items[id]!.final = Date.now();
      await settleDeleted(ids.map(String));
      expect(f.scans()).toBeLessThanOrEqual(2);
      expect(ids.every((id) => f.items[id]!.up === "done" && f.items[id]!.hooks !== undefined)).toBe(true);
    } finally { f.close(); }
  });
});

describe.skipIf(!hasGit)("the trash over HTTP", () => {
  const home = join(tmp, "home");
  const R = join(tmp, "repo");
  let s: Srv, c: Client, pid = "", b = "", a = "", f = "";
  const wtPath = (id: string) => join(R, ".piayn", "worktrees", id);
  const upPath = (id: string) => join(R, ".piayn", "uploads", id);
  const branches = () => hostGit(R, ["branch", "--list", "--format=%(refname:short)"]);
  const trash = async () => (await c.get("/api/trash")).j;
  const item = async (id: string) => (await trash()).items.find((x: any) => x.id === id);
  const upload = async (id: string, name = "shot.png") => {
    const r = await c.post(`/api/sessions/${id}/uploads`, { name, data: PNG });
    expect([r.status, r.j.name]).toEqual([201, name]);
  };
  const start = async (env: Record<string, string> = {}) => { s = await startServer({ home, env: { ...SERVER_ENV, ...env } }); c = client(s.base); };
  afterAll(async () => { await s?.stop(); });

  test("setup: a repository, a worktree session with an upload", async () => {
    mkdirSync(R, { recursive: true });
    hostGit(R, ["init", "-q"]);
    writeFileSync(join(R, "a.txt"), "one\n");
    hostGit(R, ["add", "-A"]);
    hostGit(R, ["commit", "-q", "-m", "init"]);
    await start();
    const p = await c.post("/api/projects", { path: R });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    b = String(r.j.id);
    await upload(b);
    expect([existsSync(wtPath(b)), existsSync(upPath(b))]).toEqual([true, true]);
  }, 60000);

  test("a delete puts it in the trash: hidden, its worktree folder and uploads stay, listed for 7 days", async () => {
    expect((await c.post(`/api/sessions/${b}/delete`, {})).status).toBe(200);
    expect((await c.get(`/api/sessions/${b}/state`)).status).toBe(404);
    expect((await c.get("/api/sessions")).j.sessions.map((x: any) => x.id)).not.toContain(b);
    expect([existsSync(wtPath(b)), existsSync(upPath(b))]).toEqual([true, true]);
    const t = await trash();
    expect(t.days).toBe(7);
    const it = t.items.find((x: any) => x.id === b);
    expect(it).toMatchObject({ id: b, projectId: pid, state: "trash", restorable: true });
    expect(it.expiresAt - it.at).toBe(7 * 24 * 3600 * 1000);
  }, 30000);

  test("restore: back in the list with its worktree and uploads; out of the trash; refusals", async () => {
    const r = await c.post(`/api/trash/${b}/restore`, {});
    expect([r.status, r.j.restored]).toEqual([200, [b]]);
    expect((await c.get(`/api/sessions/${b}/state`)).status).toBe(200);
    expect((await c.get("/api/sessions")).j.sessions.map((x: any) => x.id)).toContain(b);
    expect(await item(b)).toBeUndefined();
    expect([existsSync(wtPath(b)), existsSync(upPath(b))]).toEqual([true, true]);
    // it works again (its worktree)
    const st = await (async () => { expect((await c.post(`/api/sessions/${b}/messages`, { text: "STUB_CWD" })).status).toBe(202); return idleState(c, b); })();
    expect(st.items.filter((i: any) => i.type === "assistant").at(-1).text).toContain(wtPath(b));
    // not in the trash: 404; a GET of an action, a bad id: 405 / 404
    const again = await c.post(`/api/trash/${b}/restore`, {});
    expect([again.status, again.j.code]).toEqual([404, "not_in_trash"]);
    expect((await c.post(`/api/trash/999999/purge`, {})).status).toBe(404);
    expect((await c.get(`/api/trash/${b}/restore`)).status).toBe(405);
  }, 30000);

  test("deleted again, then for good: the worktree folder (and its empty branch) and uploads go; no restore after", async () => {
    expect((await c.post(`/api/sessions/${b}/delete`, {})).status).toBe(200);
    expect(existsSync(wtPath(b))).toBe(true);
    const r = await c.post(`/api/trash/${b}/purge`, {});
    expect([r.status, r.j.purged]).toEqual([200, [b]]);
    expect([existsSync(wtPath(b)), existsSync(upPath(b))]).toEqual([false, false]);
    expect(branches()).not.toContain(`piayn/${b}`); // (Stage 11.9t, D601: no commit of its own, it went with the folder)
    expect(await item(b)).toMatchObject({ state: "purging", restorable: false });
    const late = await c.post(`/api/trash/${b}/restore`, {});
    expect([late.status, late.j.code]).toEqual([409, "restore_too_late"]);
    await waitLog(s, `session ${b}: removed its worktree (branch piayn/${b} deleted: its commits are all in other branches)`);
    await waitLog(s, `session ${b}: removed its uploads`);
  }, 60000);

  test("uploads a fork reads stay while the fork may be read (live or in the trash); they go with it", async () => {
    a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await upload(a);
    expect((await c.post(`/api/sessions/${a}/messages`, { text: "look", attachments: [{ name: "shot.png" }] })).status).toBe(202);
    const ast = await idleState(c, a);
    const r = await c.post(`/api/sessions/${a}/fork`, { entryId: ast.items.find((i: any) => i.type === "assistant").entryId });
    expect(r.status).toBe(201);
    f = String(r.j.id);
    // the source for good: its uploads stay for the fork, still served from it
    expect((await c.post(`/api/sessions/${a}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${a}/purge`, {})).status).toBe(200);
    expect(existsSync(upPath(a))).toBe(true);
    await waitLog(s, `session ${a}: its uploads kept: a fork still reads them`);
    expect((await fetch(`${s.base}/api/sessions/${f}/uploads/shot.png?from=${a}`)).status).toBe(200);
    // the fork in the trash (it may come back): still kept
    expect((await c.post(`/api/sessions/${f}/delete`, {})).status).toBe(200);
    expect((await c.post("/api/trash/purge-not", {})).status).toBe(404);
    expect(existsSync(upPath(a))).toBe(true);
    // the fork for good (every session in the trash): the source's uploads go too
    const all = await c.post("/api/trash/purge", {});
    expect([all.status, all.j.purged]).toEqual([200, [f]]);
    await poll("the source's uploads gone", () => !existsSync(upPath(a)), { ms: 10_000 });
    expect(await item(a)).toMatchObject({ state: "purging" });
  }, 60000);

  test("a folder with more than plain files stays whole (logged)", async () => {
    const x = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await upload(x);
    mkdirSync(join(upPath(x), "sub"));
    expect((await c.post(`/api/sessions/${x}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${x}/purge`, {})).status).toBe(200);
    expect(existsSync(join(upPath(x), "shot.png"))).toBe(true);
    await waitLog(s, `session ${x}: its uploads left: .piayn/uploads/${x} holds more than plain files`);
  }, 30000);

  test("a restart keeps the trash; a delete cut short after its tombstone goes on, and it can be restored", async () => {
    const d = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await s.stop();
    await start({ PIAYN_DELETE_HALT: "after-tombstone" });
    await c.post(`/api/sessions/${d}/delete`, {}).catch(() => undefined); // (the server dies inside it)
    await s.stop();
    await start();
    expect((await c.get(`/api/sessions/${d}/state`)).status).toBe(404);
    await waitLog(s, `session ${d}: its delete was cut short; it goes on`);
    await poll("its delete marked stopped", async () => (await item(d))?.restorable === true, { ms: 10_000 });
    expect(await item(b)).toBeUndefined(); // (an earlier one finished: its rows went at a start, Stage 9.5g2)
    const r = await c.post(`/api/trash/${d}/restore`, {});
    expect([r.status, r.j.restored]).toEqual([200, [d]]);
    expect((await c.get(`/api/sessions/${d}/state`)).status).toBe(200);
  }, 90000);

  test("finishing cut short (after its final hooks) goes on at the next start: worktree folder and uploads go", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    const e = String(r.j.id);
    await upload(e);
    expect((await c.post(`/api/sessions/${e}/delete`, {})).status).toBe(200);
    await s.stop();
    await start({ PIAYN_DELETE_HALT: "after-hooks" });
    await c.post(`/api/trash/${e}/purge`, {}).catch(() => undefined); // (the server dies inside it)
    await s.stop();
    expect([existsSync(wtPath(e)), existsSync(upPath(e))]).toEqual([true, true]);
    await start();
    await poll("the worktree folder and uploads gone", () => !existsSync(wtPath(e)) && !existsSync(upPath(e)), { ms: 15_000 });
    expect(await item(e)).toMatchObject({ state: "purging", restorable: false });
    expect(branches()).not.toContain(`piayn/${e}`); // (Stage 11.9t, D601)
  }, 90000);

  test("a project deleted with its sessions skips the trash: their worktree folders and uploads go at once", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    const g = String(r.j.id);
    await upload(g);
    const del = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete" });
    expect(del.status).toBe(200);
    expect([existsSync(wtPath(g)), existsSync(upPath(g))]).toEqual([false, false]);
    expect(await item(g)).toMatchObject({ state: "purging", restorable: false });
  }, 60000);
});
