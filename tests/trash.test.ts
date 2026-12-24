// The trash (Stage 9.5g1, D449; design .wt/notes/9.5/design-purge.md §9): a deleted session stays restorable for
// TRASH_DAYS with its worktree folder and uploads; "delete for good" (or its time up) finishes it — worktree folder
// gone (its branch too when it has no commit of its own, Stage 11.9t), uploads gone unless a fork that may still be read has them in its chain; a delete cut short
// (the server killed in the middle, PIAYN_DELETE_HALT) goes on at the next start (#34).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { DeletedDoc, dueOf, finished, mayLeave, restorable, stepEnded, TRASH_MS, trashState, type Deleted } from "../src/deleted-doc.ts";
import { registerDeleted } from "../src/features/deleted.ts";
import { namedTrashed, refuseOthersIn } from "../src/live-folders.ts";
import { PLAN_FILE, readPlan } from "../src/purge.ts";
import { WorktreeError } from "../src/worktrees.ts";
import { SessionMeta } from "../src/session-base.ts";
import { tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { storedMeta } from "./helpers/stored-doc.ts";

const tmp = tmpHome("piayn-trash-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const hostGit = hostGitFor(testHome);
const SERVER_ENV = { HOME: testHome };
const tmpDir = (n: string) => { const d = join(tmp, n); mkdirSync(d); return d; };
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
    const done: Deleted = { ...begun, wt: "done", mw: "done", up: "kept" };
    expect([dueOf({ 7: done }, 2_000), finished(done), finished({ ...done, up: { left: "not plain" } })]).toEqual([[], true, true]);
    // (Stage 12.9b) the made worktrees' step as the worktree's: ended counts, a left one to try again does not; (Stage
    // 12.9f, D663) a kept worktree (one it made, its own) does not either: its rows and records stay, due again
    expect([finished({ ...done, mw: "kept" }), finished({ ...done, mw: { left: "x", tries: 3 } }), finished({ ...done, mw: { left: "x", tries: 1 } })]).toEqual([false, true, false]);
    expect([finished({ ...done, wt: "kept" }), dueOf({ 8: { ...done, mw: "kept" } }, 2_000)]).toEqual([false, ["8"]]);
    // (Stage 13.2b) a step not written (it waited) is not ended: its rows and records stay, due again
    expect([finished({ ...done, mw: undefined }), finished({ ...done, wt: undefined }), finished({ ...done, wt: undefined, worktree: { path: "/w", branch: "b" } })]).toEqual([false, true, false]);
    // (Stage 13.2a) one kept beside one that failed: looked at again whatever its tries; what may have stayed on the disk
    expect([stepEnded({ left: "x", tries: 9, kept: true }), finished({ ...done, mw: { left: "x", tries: 9, kept: true } })]).toEqual([false, false]);
    expect([mayLeave({ ...done, up: "done" }), mayLeave(done), mayLeave({ ...done, up: "done", mw: { left: "x", tries: 3 } })]).toEqual([false, true, true]);
    expect(trashState({ ...it, old: true }, 1_000)).toBe("purging");
  });

  // (Stage 13.2v) a lead's members and children never hold the folders of the lead they go with
  test("restorable while others are finished: in the trash, neither it nor any it was deleted with or belongs to among them", () => {
    const it: Deleted = { at: 1_000, spend: { t: "x" } }, now = 2_000;
    const items = { 1: it, 2: { ...it, by: "1", link: "1" }, 3: { ...it, by: "2" }, 4: { ...it, link: "1" }, 5: it, 6: { ...it, link: "9" }, 7: { ...it, final: 1_500 }, 8: { ...it, link: "7" } };
    const of = (...going: string[]) => Object.keys(items).filter((id) => restorable(items, id, new Set(going), now));
    expect([of(), of("1"), of("5")]).toEqual([["1", "2", "3", "4", "5", "6"], ["5", "6"], ["1", "2", "3", "4", "6"]]);
    // (Stage 13.3a) named as the trash lists them: one deleted with another is under that one; a session's own subagents (hidden) are its work
    const P = { lookupFor: () => ({ name: "", path: "/x/proj" }) } as any, T = { ...items, 5: { ...it, spend: { t: "s", parent: "20" } } };
    expect([namedTrashed(T, P, ["3", "2"]), namedTrashed(T, P, ["5", "4"], "20"), namedTrashed(T, P, ["5"], "20")]).toEqual([{ count: 1, title: "x", project: "proj", more: 0 }, { count: 1, title: "x", project: "proj", more: 0 }, undefined]);
    // (the lead's time up a moment before its members')
    expect([restorable({ ...items, 1: { ...it, at: 0 } }, "2", new Set(), TRASH_MS), restorable({}, "1", new Set(), now)]).toEqual([false, false]);
  });
});

// (Stage 13.3a) deleted at the scan, restored before the trash was read (no item any more): a session there, not nobody
test("a session restored while a folder's sessions are looked at still counts as one that works there", async () => {
  let reads = 0, back: (() => object) = () => live;
  const live = { createdAt: 1, title: "Back again", projectId: "p" };
  const harness = {
    commit: async (fn: (t: unknown) => unknown) => fn({ scanConversations: async () => ({ items: [{ id: 7 }] }) }),
    snapshot: async (D: unknown) => (D === DeletedDoc ? { items: {} } : reads++ ? back() : { ...live, deletedAt: 5 }),
    conversation: async () => ({ agent: async () => ({ cwd: "/w/7" }) }),
  };
  const P = { id: "p", name: "", path: "/w/7" }, projects = { resolveFor: () => P, lookupFor: () => P } as any;
  const ask = async () => {
    reads = 0;
    const e: any = await refuseOthersIn(WorktreeError, { harness, projectOf: (m: any) => m.projectId } as any, projects, "/w/7", "1", { trash: true }).then(() => undefined, (x) => x);
    return [e?.code, e?.params];
  };
  expect(await ask()).toEqual(["sessions_in_folder", { count: 1, title: "Back again", project: "7", archived: 0, more: 0 }]);
  // still deleted, never given an item (an older piayn's, a backfill that could not read it): in no list, nobody can delete
  // it, so it holds nothing; not read again: not known
  back = () => ({ ...live, deletedAt: 5 });
  expect(await ask()).toEqual([undefined, undefined]);
  back = () => { throw new Error("no read"); };
  expect(await ask()).toEqual(["sessions_unread", undefined]);
});

describe("finishing many (src/features/deleted.ts)", () => {
  /**
   * registerDeleted over a harness in memory: `trash` sessions in the trash (forkOf: id -> its source), `live` ones; the
   * whole conversation scans (forkReaders' walks) counted; `parentOf`: pi-durable's own fork parents (record.parent).
   */
  function fake(trash: number[], live: number[], forkOf: Record<number, number> = {}, parentOf: Record<number, number> = {}) {
    const now = Date.now(), items: Record<string, Deleted> = {}, metas = new Map<string, any>();
    for (const id of trash) { items[id] = { at: now, spend: { t: "x" }, stop: now, ...(forkOf[id] ? { forkedFrom: String(forkOf[id]) } : {}) }; metas.set(String(id), { createdAt: 1, deletedAt: now }); }
    for (const id of live) metas.set(String(id), { createdAt: 1, ...(forkOf[id] ? { forkedFrom: { sessionId: String(forkOf[id]), entryId: 1 } } : {}) });
    let scans = 0, close: (() => void) | undefined;
    const broken = new Set<string>(); // (Stage 13.2b) the metas a read of which throws
    const tx = {
      doc: async (D: unknown) => { if (D === DeletedDoc) return { items }; throw new Error("no such doc"); },
      scanConversations: async (_o: unknown, _n: number, cursor: unknown) => { if (cursor === undefined) scans++; return { items: [...metas.keys()].map((id) => ({ id: Number(id), ...(parentOf[Number(id)] ? { parent: { conversationId: parentOf[Number(id)], at: 1 } } : {}) })) }; },
    };
    const harness = {
      snapshot: async (D: unknown, id?: unknown) => (D === DeletedDoc ? structuredClone({ items }) : D === SessionMeta ? (() => { if (broken.has(String(id))) throw new Error("no read"); return structuredClone(metas.get(String(id))); })() : undefined),
      commit: async (fn: (t: typeof tx) => unknown) => fn(tx),
      subscribeClose: (fn: () => void) => { close = fn; },
    };
    const dataDir = join(tmp, `finish-${trash.length}-${live.length}`);
    mkdirSync(dataDir, { recursive: true });
    const t = registerDeleted({
      route: () => {}, json: (() => {}) as any, log: () => {}, agent: { harness } as any,
      projects: { resolveFor: () => ({ id: "p", path: join(tmp, "no-project") }), get: () => undefined, list: () => [{ id: "p", path: join(tmp, "no-project") }] } as any, backends: {} as any,
      quietBackend: () => undefined, uploadsOf: () => ({ removeSession: async () => "done" }) as any,
      notify: () => {}, revive: () => {}, dataDir, dbPath: join(dataDir, "none.sqlite"),
    });
    return { t, items, broken, add: (id: number) => { metas.set(String(id), { createdAt: 1, ...(items[id] ? { deletedAt: now } : {}) }); if (items[id]) broken.add(String(id)); }, scans: () => scans, close: () => close?.() };
  }

  // (Stage 13.2b) before: a meta not read was read as no session, and the live fork's shown uploads and folder went
  test("a session's meta not read: the uploads it may show and its temporary folder stay; read again, looked at again", async () => {
    const f = fake([1, 2], [21], { 21: 1 }), root = join(tmp, "no-project"), dir = (id: string) => join(root, ".piayn", "tmp", id);
    const old = new Date(Date.now() - 3 * 24 * 3600_000);
    for (const id of ["21", "99"]) { mkdirSync(dir(id), { recursive: true }); utimesSync(dir(id), old, old); }
    try {
      f.broken.add("21");
      await f.t.purgeNow();
      expect([f.items[1]!.up, f.items[2]!.up, finished(f.items[1]!)]).toEqual([undefined, undefined, false]);
      await f.t.resume();
      expect([existsSync(dir("21")), existsSync(dir("99"))]).toEqual([true, false]); // (99: no such session)
      f.broken.clear();
      await f.t.finishDue();
      expect([f.items[1]!.up, f.items[2]!.up]).toEqual(["kept", "done"]);
    } finally { f.close(); rmSync(root, { recursive: true, force: true }); }
  });

  // (Stage 13.3b) before: one session not read held every project's uploads and rows, for as long as it was not
  test("a session's meta not read holds only what it may read: its fork chain by pi-durable's record or its trash item, else every older session's", async () => {
    // 31 (live, not read) is a fork of 12, itself (deleted for good, not read) one of 11; later in the trash, not read: 32, a fork of 13, and 33, none
    const f = fake([10, 11, 12, 13, 34], [31, 35], { 12: 11, 31: 12 }, { 12: 11, 31: 12 }), now = Date.now(), plan = () => Object.keys(readPlan(join(tmp, "finish-5-2", PLAN_FILE))?.sessions ?? {});
    try {
      for (const id of [31, 12]) f.broken.add(String(id));
      await f.t.purgeNow();
      const up = () => [10, 11, 12, 13, 34].map((id) => f.items[id]!.up);
      expect([up(), plan()]).toEqual([["done", "kept", "kept", "done", "done"], ["10", "13", "34"]]);
      // one in the trash not read: its item knows its source
      Object.assign(f.items, { 32: { at: now, spend: { t: "x" }, stop: now, forkedFrom: "13" }, 33: { at: now, spend: { t: "x" }, stop: now } });
      f.add(32);
      f.add(33);
      f.items[13]!.up = f.items[10]!.up = "kept";
      await f.t.finishDue();
      expect([up(), plan()]).toEqual([["done", "kept", "kept", "kept", "done"], ["10", "34"]]);
      // no record of a source at all (it may be a resend of any older session's first message): the older ones wait, the newer go
      f.broken.add("20");
      f.add(20);
      for (const id of [10, 34]) delete f.items[id]!.up;
      await f.t.finishDue();
      expect([up(), plan()]).toEqual([[undefined, "kept", "kept", "kept", "done"], ["34"]]);
      f.broken.clear();
      await f.t.finishDue();
      expect([up(), plan()]).toEqual([["done", "kept", "kept", "kept", "done"], ["10", "34"]]);
    } finally { f.close(); }
  });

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
  const CODE = join(tmp, "code"), R = join(CODE, "repo");
  let s: Srv, c: Client, pid = "", b = "", a = "", f = "", lead = "";
  /** A session at work in `dir` that no project in the list is the folder of: a team member, its lead's project CODE around it. */
  const worker = async (dir: string, name: string) => {
    if (!lead) {
      expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
      lead = String((await c.post("/api/sessions", { projectId: (await c.post("/api/projects", { path: CODE })).j.id })).j.id);
    }
    const [t] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "start", name, message: "hi", cwd: relative(CODE, dir) })}`);
    const id = /\(session (\d+)\)/.exec(String(t.output))?.[1] ?? "";
    expect([String(t.output).slice(0, 300), id !== ""]).toEqual([expect.any(String), true]);
    await idleState(c, id);
    return id;
  };
  const forGood = async (id: string) => { for (const x of [`sessions/${id}/delete`, `trash/${id}/purge`]) expect((await c.post(`/api/${x}`, {})).status).toBe(200); };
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
  // (Stage 12.9e) the reads of liveFolders this file's lines fail while it is there (src/features/deleted.ts failingReads)
  const READ_FAIL = join(tmp, "live-read-fail");
  afterAll(async () => { await s?.stop(); });

  // (Stage 12.9d) the repository, the server, its project and a worktree session with an upload, before any test: each
  // test that needs only these runs alone (-t); the delete → restore → for good tests of `b` stay in their order
  beforeAll(async () => {
    mkdirSync(R, { recursive: true });
    hostGit(R, ["init", "-q"]);
    writeFileSync(join(R, "a.txt"), "one\n");
    hostGit(R, ["add", "-A"]);
    hostGit(R, ["commit", "-q", "-m", "init"]);
    await start({ PIAYN_LIVE_READ_FAIL: READ_FAIL });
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
    expect(it.worktree).toEqual({}); // (Stage 13.2k: it has one)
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
    expect([r.status, r.j]).toEqual([200, { ok: true, purged: [b] }]);
    expect([existsSync(wtPath(b)), existsSync(upPath(b)), (await item(b)).worktree]).toEqual([false, false, undefined]);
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

  // (Stage 12.9b, D662; user decisions Q1, P1) the worktrees a session's bash made (src/worktree-track.ts records them on
  // its meta) go at its finish as its own worktree does: forced (uncommitted changes too), the branch its command made
  // with them when it holds no commit of its own; one it only checked out stays; one that is not the recorded one any
  // more (made again: another fingerprint; git's record gone: a plain folder there now) is left alone. A restore before
  // the finish finds them all as they were.
  test("the worktrees its bash made go at its finish (forced, made branches with no commit of their own); others stay; a restore keeps all; none while a session is not read (fail closed)", async () => {
    const W = (n: string) => join(R, ".wt-made", n);
    hostGit(R, ["branch", "old"], { GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z" }); // (one the agent only checks out: never its to delete; made long before its window)
    const m = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const run = async (cmd: string) => { expect((await c.post(`/api/sessions/${m}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, m); };
    await run("git status"); // (the repository's first look: a baseline)
    await run(`git worktree add -q -b made/clean ${W("clean")}`);
    await run(`git worktree add -q -b made/work ${W("work")} && git -C ${W("work")} -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m mine`);
    await run(`git worktree add -q ${W("old")} old`);
    await run(`git worktree add -q -b made/again ${W("again")}`);
    await run(`git worktree add -q -b made/gone ${W("gone")}`);
    // (Stage 12.9d) one made through a symlinked folder, where a session it has no link with is opened later
    symlinkSync(join(R, ".wt-made"), join(R, ".wt-link"));
    await run(`git worktree add -q -b made/used ${join(R, ".wt-link", "used")}`);
    for (const n of ["clean", "work", "old", "again", "gone", "used"]) await waitLog(s, `session ${m} made worktree ${n}`);
    writeFileSync(join(W("clean"), "a.txt"), "changed\n");
    writeFileSync(join(W("clean"), "new.txt"), "not committed\n");
    // a restore before the finish: nothing went
    expect((await c.post(`/api/sessions/${m}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${m}/restore`, {})).status).toBe(200);
    expect(["clean", "work", "old", "again", "gone"].map((n) => existsSync(W(n)))).toEqual([true, true, true, true, true]);
    expect(branches().split("\n")).toEqual(expect.arrayContaining(["made/clean", "made/work", "old", "made/again", "made/gone"]));
    // not the recorded ones any more: made again elsewhere's way (another commit), git's record gone (a plain folder)
    hostGit(R, ["worktree", "remove", "--force", W("again")]);
    const other = hostGit(R, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "other"]).trim();
    hostGit(R, ["worktree", "add", "-q", "--detach", W("again"), other]);
    hostGit(R, ["worktree", "remove", W("gone")]);
    mkdirSync(W("gone"));
    writeFileSync(join(W("gone"), "keep.txt"), "someone's\n");
    // (Stage 12.9d) a session no link ties to m works in `used`: a person added that folder as a project and opened one.
    // (Stage 13.3a, D674) That folder is the person's now: the finish lets go of it for good (before: only kept while that
    // session was there, then removed — in the very request that deletes the project, whose window says its folder stays)
    const up = await c.post("/api/projects", { path: W("used") });
    expect(up.status).toBe(201);
    const upid = up.j.project?.id ?? up.j.id;
    const us = await c.post("/api/sessions", { projectId: upid });
    expect(us.status).toBe(201);
    const u = String(us.j.id);
    // (Stage 12.9e) fail closed: while a session's meta, its agent (cwd) or the scan of them all cannot be read, none of
    // the worktrees m made goes (any session may work in one); another session finished with it goes on (its uploads).
    // Read again (the file gone), the next finish's look again leaves `used` and removes the others.
    const x = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await upload(x);
    expect((await c.post(`/api/sessions/${m}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/sessions/${x}/delete`, {})).status).toBe(200);
    const mine = ["clean", "work", "old", "used"];
    const rounds = [[`meta ${u}`, `session ${u}'s meta not read (no meta read (PIAYN_LIVE_READ_FAIL))`], [`agent ${u}`, `session ${u}'s agent not read (no agent read (PIAYN_LIVE_READ_FAIL))`], ["scan", "the sessions not scanned (no scan read (PIAYN_LIVE_READ_FAIL))"]] as const;
    for (const [line, why] of rounds) {
      writeFileSync(READ_FAIL, `${line}\n`);
      const all = await c.post("/api/trash/purge", {}); // (the first: m and x; then none: the look again alone)
      expect(all.status).toBe(200);
      expect((await item(m)).worktree).toEqual({ left: ["unread"] }); // (Stage 13.2k: the trash says why)
      if (line.startsWith("meta")) expect(all.j.left).toEqual(["unread"]);
      if (line.startsWith("meta")) expect(all.j.purged).toEqual(expect.arrayContaining([m, x]));
      await waitLog(s, `session ${m}: the worktrees it made wait, none removed: ${why}; looked at again at the next finish`);
      expect(mine.map((n) => existsSync(W(n)))).toEqual([true, true, true, true]);
    }
    await waitLog(s, `session ${x}: removed its uploads`);
    expect(existsSync(upPath(x))).toBe(false);
    rmSync(READ_FAIL);
    expect((await c.post("/api/trash/purge", {})).status).toBe(200);
    expect(existsSync(W("used"))).toBe(true);
    await waitLog(s, `session ${m}: the worktree ${W("used")} it made left where it is: a project's folder`);
    expect((await item(m)).worktree).toEqual({ left: ["project"] });
    expect(["clean", "work", "old"].map((n) => existsSync(W(n)))).toEqual([false, false, false]);
    expect([existsSync(W("again")), existsSync(join(W("gone"), "keep.txt"))]).toEqual([true, true]);
    const left = branches().split("\n");
    expect(["made/clean", "made/work", "old", "made/again", "made/gone"].map((x) => left.includes(x))).toEqual([false, true, true, true, true]);
    await waitLog(s, `session ${m}: removed the worktree`);
    await waitLog(s, "(branch made/clean deleted: its commits are all in other branches)");
    await waitLog(s, "(branch made/work kept: 1 commit(s) only there)");
    await waitLog(s, "it made left alone: another worktree is there now");
    await waitLog(s, "it made left alone: git has no such worktree any more");
    // its project deleted with its session: the folder stays, as that window says
    writeFileSync(join(W("used"), "mine.txt"), "not committed\n");
    expect((await c.post(`/api/projects/${upid}/remove`, { sessions: "delete" })).status).toBe(200);
    expect((await c.post("/api/trash/purge", {})).status).toBe(200);
    expect(existsSync(join(W("used"), "mine.txt"))).toBe(true);
    for (const n of ["again", "used"]) hostGit(R, ["worktree", "remove", "--force", W(n)]);
  }, 90000);

  // (Stage 12.9f, D663) its own piayn worktree stays while any session works in it — one of another project with no link
  // to it (a member of a lead in the folder around it), as a worktree it made does (before: its linked sessions only) — and
  // while a worktree it made inside it stays (kept or waiting), so that one is not taken with it; both wait while a
  // session, or its own meta, cannot be read (fail closed). Kept, it is not finished: its rows and its meta's records stay
  // over a restart (before: purged at the next start, the record lost). Those sessions gone, the next look again removes.
  test("its own worktree stays while a session works in it (any, linked or not) or one it made inside it stays; waits while a read fails; kept keeps its records over a restart", async () => {
    const k = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id);
    const outer = wtPath(k), inner = join(outer, "in");
    const run = async (cmd: string) => { expect((await c.post(`/api/sessions/${k}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, k); };
    await run("git status"); // (the repository's first look: a baseline)
    await run(`git worktree add -q -b made/in-${k} ${inner}`);
    await waitLog(s, `session ${k} made worktree in`);
    const U = await worker(outer, `outer-${k}`), V = await worker(inner, `inner-${k}`);
    const both = () => [existsSync(outer), existsSync(inner)];
    const purge = async () => expect((await c.post("/api/trash/purge", {})).status).toBe(200);
    expect((await c.post(`/api/sessions/${k}/delete`, {})).status).toBe(200);
    await purge();
    await waitLog(s, `session ${k}: the worktree ${realpathSync(inner)} it made kept: 1 session(s) still work in it`);
    await waitLog(s, new RegExp(`session ${k}: its worktree \\S+ kept: a worktree it made inside it is kept`));
    expect(both()).toEqual([true, true]);
    expect((await item(k)).worktree).toEqual({ left: ["in_use"] });
    // a restart: its rows and its record stay (not in the start's purge), looked at again
    await s.stop();
    await start({ PIAYN_LIVE_READ_FAIL: READ_FAIL });
    expect(await item(k)).toMatchObject({ state: "purging" });
    expect(storedMeta(home, k)?.madeWorktrees?.map((x: any) => [x.path, x.gone])).toEqual([[realpathSync(inner), undefined]]);
    expect(both()).toEqual([true, true]);
    // its own meta not read: the worktrees it made wait (not "done": the record would go), its own waits with them
    writeFileSync(READ_FAIL, `own ${k}\n`);
    await purge();
    await waitLog(s, `session ${k}: the worktrees it made wait: its meta not read (no own read (PIAYN_LIVE_READ_FAIL)); looked at again at the next finish`);
    await waitLog(s, new RegExp(`session ${k}: its worktree \\S+ waits: a worktree it made inside it waits`));
    expect(both()).toEqual([true, true]);
    // V gone: the inner one goes; U (another project, no link) still works in its own: it stays
    rmSync(READ_FAIL);
    await forGood(V);
    await poll("the inner worktree gone", () => !existsSync(inner), { ms: 15_000 });
    await purge();
    expect(both()).toEqual([true, false]);
    expect(storedMeta(home, k)?.madeWorktrees?.map((x: any) => typeof x.gone)).toEqual(["number"]);
    // U not read: its own waits
    writeFileSync(READ_FAIL, `agent ${U}\n`);
    await purge();
    await waitLog(s, new RegExp(`session ${k}: its worktree \\S+ waits, not removed: session ${U}'s agent not read`));
    expect(existsSync(outer)).toBe(true);
    rmSync(READ_FAIL);
    // U gone: the look again removes it and its empty branch
    await forGood(U);
    await poll("its own worktree gone", () => !existsSync(outer), { ms: 15_000 });
    expect(branches().split("\n").filter((x) => x.endsWith(`/${k}`) || x.endsWith(`-${k}`))).toEqual([]);
  }, 90000);

  // (Stage 12.9g, D663) a worktree it made inside its own whose removal failed (tried again) keeps its own waiting:
  // before, its own went on to its removal the same time — removeWorktree's look at what is inside (Stage 11.9p)
  // refused it (the inner one's changes) and that ended its step (left for the cleanup sheet), so when the inner one
  // went later its own stayed for good (with a clean inner one: taken along by its own). Its removal working, both go.
  test("its own worktree waits while one it made inside it was not removed; both go when it can be", async () => {
    const k = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id);
    const outer = wtPath(k), inner = join(outer, "in");
    const run = async (cmd: string) => { expect((await c.post(`/api/sessions/${k}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, k); };
    await run("git status"); // (the repository's first look: a baseline)
    await run(`git worktree add -q -b made/in-${k} ${inner}`);
    await waitLog(s, `session ${k} made worktree in`);
    writeFileSync(join(inner, "new.txt"), "not committed\n");
    writeFileSync(READ_FAIL, `remove ${k}\n`);
    expect((await c.post(`/api/sessions/${k}/delete`, {})).status).toBe(200);
    const kept = await c.post("/api/trash/purge", {});
    // (Stage 13.2k) why, in the server's own word: not git's text, not the folder
    expect([kept.status, kept.j.left, (await item(k)).worktree]).toEqual([200, ["failed"], { left: ["failed"] }]);
    expect(JSON.stringify([kept.j, await item(k)])).not.toMatch(/PIAYN_LIVE_READ_FAIL|worktrees\//);
    await waitLog(s, new RegExp(`session ${k}: the worktree \\S+ it made was not removed: no remove read`));
    await waitLog(s, new RegExp(`session ${k}: its worktree \\S+ waits: a worktree it made inside it was not removed`));
    expect([existsSync(join(outer, "a.txt")), existsSync(join(inner, "new.txt")), (await item(k))?.state]).toEqual([true, true, "purging"]);
    rmSync(READ_FAIL);
    expect((await c.post("/api/trash/purge", {})).status).toBe(200);
    await poll("both gone", () => !existsSync(inner) && !existsSync(outer), { ms: 15_000 });
  }, 60000);

  // (Stage 13.2v) before: a session in the trash was no worker, so the folder it worked in went with its changes while the
  // trash still offered to restore it. Its own worktree and one it made; all in the trash emptied at once: nothing held
  test("the folders of a session finished stay while one in the trash that worked there can be restored; gone when that one is", async () => {
    const a = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id), own = wtPath(a), made = join(CODE, "worked-in");
    for (const cmd of ["git status", `git worktree add -q -b made/worked ${made}`]) { expect((await c.post(`/api/sessions/${a}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, a); }
    await waitLog(s, `session ${a} made worktree worked-in`);
    const open = async (dir: string) => { const id = await worker(dir, `in-${dir.split("/").pop()}`); writeFileSync(join(dir, "new.txt"), "not committed\n"); return id; };
    const m = await open(made), o = await open(own);
    const there = () => [made, own].map((x) => existsSync(join(x, "new.txt")));
    const gone = async (id: string) => { for (const x of ["sessions", "trash"]) expect((await c.post(`/api/${x}/${id}/${x === "trash" ? "purge" : "delete"}`, {})).status).toBe(200); };
    for (const id of [m, o]) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    await gone(a);
    expect((await item(a)).worktree).toEqual({ left: ["in_use"] }); // (the trash says why: Stage 13.2k)
    expect([there(), (await item(m)).restorable, (await item(o)).restorable]).toEqual([[true, true], true, true]);
    // restored: it works there as before
    expect((await c.post(`/api/trash/${m}/restore`, {})).status).toBe(200);
    expect((await c.post(`/api/sessions/${m}/messages`, { text: "STUB_BASH:cat new.txt > read.txt" })).status).toBe(202);
    await idleState(c, m);
    expect(existsSync(join(made, "read.txt"))).toBe(true);
    await gone(m);
    expect(there()).toEqual([false, true]);
    expect((await c.post(`/api/trash/${o}/purge`, {})).status).toBe(200);
    expect([there(), existsSync(own)]).toEqual([[false, false], false]);

    // all of them in the trash, emptied: at once
    const b2 = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id), w = await open(wtPath(b2));
    for (const id of [b2, w]) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.post("/api/trash/purge", {})).status).toBe(200);
    expect(existsSync(wtPath(b2))).toBe(false);
  }, 60000);

  // (Stage 13.2b) one it made inside another it made, both changed: the inner goes first (before: the outer was refused for
  // it and stayed). Its meta not read when it was finished: not over — after a restart its worktrees are still its (before:
  // its rows and records went at that start, the folders stayed)
  test("the worktrees it made go the deepest first; waiting for a read, they are looked at again after a restart", async () => {
    const m = String((await c.post("/api/sessions", { projectId: pid })).j.id), outer = join(tmp, "nest-out"), inner = join(outer, "nest-in"), hand = join(tmp, "by-hand");
    for (const cmd of ["git status", `git worktree add -q -b made/nest-out ${outer}`, `git worktree add -q -b made/nest-in ${inner}`]) { expect((await c.post(`/api/sessions/${m}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, m); }
    for (const n of ["nest-out", "nest-in"]) await waitLog(s, `session ${m} made worktree ${n}`);
    hostGit(R, ["worktree", "add", "-q", "-b", "by-hand", hand]);
    for (const d of [outer, inner, hand]) writeFileSync(join(d, "new.txt"), "not committed\n");
    writeFileSync(READ_FAIL, `own ${m}\n`);
    expect((await c.post(`/api/sessions/${m}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${m}/purge`, {})).status).toBe(200);
    expect([existsSync(outer), existsSync(inner)]).toEqual([true, true]);
    await s.stop();
    rmSync(READ_FAIL);
    await start({ PIAYN_LIVE_READ_FAIL: READ_FAIL });
    await poll("both gone", () => !existsSync(inner) && !existsSync(outer), { ms: 15_000 });
    expect(existsSync(join(hand, "new.txt"))).toBe(true); // (not recorded: not its)
    hostGit(R, ["worktree", "remove", "--force", hand]);
  }, 60000);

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

  // (Stage 13.1e, D672) and those of it in the trash go with it (before: their restore was refused for good, their
  // worktrees and uploads left on disk), counted in what the confirmation reads and in its check
  test("a project deleted with its sessions skips the trash, and takes its sessions in the trash along: worktree folders (made ones too) and uploads go at once; another project's trash stays", async () => {
    expect((await c.post("/api/trash/purge", {})).status).toBe(200); // (what the tests before left there)
    const g = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id);
    await upload(g);
    const t = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id), made = join(tmp, "made-by-t");
    await upload(t);
    for (const cmd of ["git status", `git worktree add -q -b made/t ${made}`]) { expect((await c.post(`/api/sessions/${t}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, t); }
    await waitLog(s, `session ${t} made worktree made-by-t`);
    writeFileSync(join(made, "new.txt"), "not committed\n");
    const other = String((await c.post("/api/projects", { path: tmpDir("other") })).j.id), o = String((await c.post("/api/sessions", { projectId: other })).j.id);
    const counts = async (p: string) => (await c.get("/api/projects?counts=1")).j.projects.find((x: any) => x.id === p).sessions;
    const { active, archived, ...none } = await counts(pid);
    expect(none).toEqual({}); // (no trash key: none there)
    const look = async () => (await c.get(`/api/cleanup/worktrees?project=${pid}`)).j;
    const before = await look();
    expect(before).toMatchObject({ worktrees: 3, changes: 3, made: 1, unknown: 0 }); // (new.txt; an earlier test's keep.txt, carried into g and t)
    for (const id of [t, o]) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect([await counts(pid), await counts(other)]).toEqual([{ active: active - 1, archived, trash: 1 }, { active: 0, archived: 0, trash: 1 }]);
    expect(await look()).toEqual(before); // (in the trash: lost with the project all the same)
    // counted before the delete to the trash: refused, nothing deleted
    const no = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete", expect: { active: active - 1, archived, trash: 0 } });
    expect([no.status, no.j.code, no.j.params]).toEqual([409, "project_changed", { active: active - 1, archived, trash: 1 }]);
    expect([existsSync(wtPath(g)), existsSync(wtPath(t)), (await item(t)).restorable]).toEqual([true, true, true]);
    expect((await c.post(`/api/projects/${pid}/remove`, { sessions: "delete", expect: { active: 0, archived, trash: -1 } })).j.code).toBe("bad_remove_mode");
    // (Stage 13.1r) no `trash` in it (a page of before it), some there: refused the same way, not deleted unsaid
    const old = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete", expect: { active: active - 1, archived } });
    expect([old.status, old.j.code, existsSync(wtPath(g)), (await item(t)).restorable]).toEqual([409, "project_changed", true, true]);
    // without `sessions`: still refused while it has live ones, its trash as it was
    expect([(await c.post(`/api/projects/${pid}/remove`, {})).j.code, (await item(t)).restorable]).toEqual(["project_in_use", true]);
    const del = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete", expect: { active: active - 1, archived, trash: 1 } });
    expect([del.status, del.j.deleted.includes(g), del.j.deleted.includes(t)]).toEqual([200, true, false]);
    for (const id of [g, t]) {
      expect([existsSync(wtPath(id)), existsSync(upPath(id))]).toEqual([false, false]);
      expect(await item(id)).toMatchObject({ state: "purging", restorable: false });
    }
    expect(existsSync(made)).toBe(false);
    // the other project's stays restorable; that project has only it: the same way, without `sessions` too
    expect(await item(o)).toMatchObject({ state: "trash", restorable: true });
    expect((await c.post(`/api/projects/${other}/remove`, {})).j).toEqual({ ok: true, deleted: [] });
    expect(await item(o)).toMatchObject({ state: "purging", restorable: false });
  }, 60000);

  // (Stage 13.1r, D672) what the finishing left is looked at before the project goes (before: a finishing that threw or
  // was to be tried again was not seen, the project went and nothing went on from there)
  test("a project stays while the finishing of its deleted sessions threw, failed or waits; asked again it goes on; never for good", async () => {
    const make = async (name: string) => {
      const dir = tmpDir(name);
      hostGit(dir, ["init", "-q"]);
      hostGit(dir, ["commit", "-q", "--allow-empty", "-m", "init"]);
      return { dir, id: String((await c.post("/api/projects", { path: dir })).j.id) };
    };
    const inList = async (id: string) => (await c.get("/api/projects")).j.projects.some((x: any) => x.id === id);
    const fails = (line: string) => writeFileSync(READ_FAIL, `${line}\n`);
    const remove = (id: string, expectN?: object) => c.post(`/api/projects/${id}/remove`, { sessions: "delete", ...(expectN ? { expect: expectN } : {}) });
    await s.stop();
    await start({ PIAYN_LIVE_READ_FAIL: READ_FAIL });
    try {
      // it throws: the project stays, its session in the trash restorable; then deleted, `trash` not needed when none is there
      const A = await make("fail-throw");
      const t = String((await c.post("/api/sessions", { projectId: A.id, worktree: true })).j.id), folder = join(A.dir, ".piayn", "worktrees", t);
      expect((await c.post(`/api/sessions/${t}/delete`, {})).status).toBe(200);
      fails(`finish ${t}`);
      let r = await remove(A.id, { active: 0, archived: 0, trash: 1 });
      expect([r.status, r.j.code, r.j.params]).toEqual([500, "project_delete_failed", { deleted: 0, total: 1 }]);
      await waitLog(s, `project ${A.id}: finishing its deleted sessions failed: no finish read`);
      expect([await inList(A.id), existsSync(folder), (await item(t)).restorable]).toEqual([true, true, true]);
      rmSync(READ_FAIL);
      expect((await c.post(`/api/trash/${t}/restore`, {})).status).toBe(200);
      r = await remove(A.id, { active: 1, archived: 0 });
      expect([r.status, r.j.deleted, existsSync(folder), await inList(A.id)]).toEqual([200, [t], false, false]);

      // a worktree its bash made not removed: the project stays; working again, asked again: gone
      const madeBy = async (P: { dir: string; id: string }, name: string) => {
        const id = String((await c.post("/api/sessions", { projectId: P.id })).j.id), path = join(tmp, name);
        for (const cmd of ["git status", `git worktree add -q -b made/${name} ${path}`]) { expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, id); }
        await waitLog(s, `session ${id} made worktree ${name}`);
        return { id, path };
      };
      const B = await make("fail-once"), b1 = await madeBy(B, "made-once");
      writeFileSync(join(b1.path, "new.txt"), "not committed\n");
      fails(`remove ${b1.id}`);
      r = await remove(B.id);
      expect([r.status, r.j.code, await inList(B.id), existsSync(b1.path)]).toEqual([500, "project_delete_failed", true, true]);
      // (Stage 13.2a) what the next delete goes on with is said: one session not finished, its worktree's change
      const now = async (id: string) => (await c.get("/api/projects?counts=1")).j.projects.find((x: any) => x.id === id).sessions;
      expect([await now(B.id), (await c.get(`/api/cleanup/worktrees?project=${B.id}`)).j]).toEqual([{ active: 0, archived: 0, left: 1 }, { worktrees: 1, changes: 1, env: 0, unknown: 0, made: 1 }]);
      r = await remove(B.id, { active: 1, archived: 0 });
      expect([r.status, r.j.params]).toEqual([409, { active: 0, archived: 0, trash: 0, left: 1 }]);
      rmSync(READ_FAIL);
      expect([(await remove(B.id)).j, existsSync(b1.path), await inList(B.id)]).toEqual([{ ok: true, deleted: [] }, false, false]);

      // (Stage 13.2a) one of the two it made fails, another project's session works in the other: the failure is seen
      // (before: only "kept", the project went at once and the failed one stayed); then only the kept one stays, said
      const K = await make("fail-kept"), k1 = await madeBy(K, "made-failed"), used = join(tmp, "made-used");
      expect((await c.post(`/api/sessions/${k1.id}/messages`, { text: `STUB_BASH:git worktree add -q -b made/used2 ${used}` })).status).toBe(202);
      await idleState(c, k1.id);
      await waitLog(s, `session ${k1.id} made worktree made-used`);
      const ownId = String((await c.post("/api/sessions", { projectId: K.id, worktree: true })).j.id), own = join(K.dir, ".piayn", "worktrees", ownId);
      const openIn = async (dir: string) => {
        const p = String((await c.post("/api/projects", { path: dir })).j.id), u = await c.post("/api/sessions", { projectId: p });
        expect(u.status).toBe(201);
        writeFileSync(join(dir, "mine.txt"), "not committed\n");
        return { p, u: String(u.j.id) };
      };
      const mine = (dir: string) => existsSync(join(dir, "mine.txt")), why = async (id: string) => (await item(id)).worktree?.left;
      const X = await openIn(used), Y = await openIn(own);
      fails(`remove ${k1.id}`);
      expect([(await remove(K.id)).status, existsSync(k1.path), existsSync(used)]).toEqual([500, true, true]);
      rmSync(READ_FAIL);
      expect([(await remove(K.id)).j, existsSync(k1.path), existsSync(used), existsSync(own)]).toEqual([{ ok: true, deleted: [], left: 2 }, false, true, true]);
      // (Stage 13.3a, D674) both are folders of projects in the list: the person's, let go of for good. The session there
      // deleted for good, its project staying; the project deleted with its session (its window: its folder stays)
      expect([await why(k1.id), await why(ownId)]).toEqual([["project"], ["project"]]);
      await forGood(X.u);
      expect((await remove(Y.p)).j).toMatchObject({ ok: true, deleted: [Y.u] });
      expect((await remove(X.p)).status).toBe(200);
      await s.stop();
      await start({ PIAYN_LIVE_READ_FAIL: READ_FAIL });
      expect([(await c.post("/api/trash/purge", {})).status, mine(used), mine(own)]).toEqual([200, true, true]);

      // a project there deleted before the finish came to the folder (its session in the trash, or waiting for a read):
      // it stays all the same; one deleted while the session was live: its own delete says what goes, and it goes
      const L = await make("later"), at = (id: string) => join(L.dir, ".piayn", "worktrees", id);
      const wts: string[] = [];
      for (let i = 0; i < 3; i++) { const o = await c.post("/api/sessions", { projectId: L.id, worktree: true }); expect(o.status).toBe(201); wts.push(String(o.j.id)); }
      const [inTrash, unread, live] = wts as [string, string, string];
      for (const id of [inTrash, unread]) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
      fails(`own ${unread}`);
      expect((await c.post(`/api/trash/${unread}/purge`, {})).j.left).toEqual(["unread"]);
      for (const id of wts) { const o = await openIn(at(id)); expect([(await remove(o.p)).status, mine(at(id))]).toEqual([200, true]); }
      rmSync(READ_FAIL);
      expect((await c.post(`/api/trash/${inTrash}/purge`, {})).j).toEqual({ ok: true, purged: [inTrash], left: ["project"] });
      expect([await why(unread), mine(at(inTrash)), mine(at(unread))]).toEqual([["project"], true, true]);
      await forGood(live);
      expect(existsSync(at(live))).toBe(false);

      // (Stage 13.2b) a session's worktree holding one another session of the project made there, both changed: the made one
      // goes first, then the folder (before: the folder was refused for the changes in it and stayed for good). One nobody
      // made there, changed: it and the folder around it stay, and the answer says something may have stayed
      const N2 = await make("inside"), maker = String((await c.post("/api/sessions", { projectId: N2.id })).j.id); // (made first: finished last)
      const outs: string[] = [];
      for (let i = 0; i < 2; i++) { const o = await c.post("/api/sessions", { projectId: N2.id, worktree: true }); expect(o.status).toBe(201); outs.push(join(N2.dir, ".piayn", "worktrees", String(o.j.id))); }
      for (const cmd of ["git status", `git worktree add -q -b made/inside ${join(outs[0]!, "in")}`]) { expect((await c.post(`/api/sessions/${maker}/messages`, { text: `STUB_BASH:${cmd}` })).status).toBe(202); await idleState(c, maker); }
      await waitLog(s, `session ${maker} made worktree in`);
      hostGit(N2.dir, ["worktree", "add", "-q", "-b", "hand", join(outs[1]!, "hand")]);
      for (const d of [outs[0]!, join(outs[0]!, "in"), outs[1]!, join(outs[1]!, "hand")]) writeFileSync(join(d, "new.txt"), "not committed\n");
      expect((await c.get(`/api/cleanup/worktrees?project=${N2.id}`)).j).toMatchObject({ worktrees: 3, made: 1, nested: true });
      r = await remove(N2.id);
      expect([r.status, r.j.left, existsSync(outs[0]!), existsSync(join(outs[1]!, "new.txt")), existsSync(join(outs[1]!, "hand", "new.txt"))]).toEqual([200, 1, false, true, true]);

      // (Stage 13.2v) its git record there, not read: not "gone" — said, the project stays; read again: removed (before:
      // the record marked gone, "deleted", the folder left)
      const G = await make("fail-record"), g1 = await madeBy(G, "made-record"), rec = join(G.dir, ".git", "worktrees", "made-record", "gitdir");
      renameSync(rec, `${rec}.was`);
      mkdirSync(rec); // (EISDIR)
      expect((await c.get(`/api/cleanup/worktrees?project=${G.id}`)).j).toMatchObject({ worktrees: 1, unknown: 1, made: 1 });
      expect([(await remove(G.id)).status, existsSync(g1.path), await inList(G.id)]).toEqual([500, true, true]);
      expect(storedMeta(home, g1.id)?.madeWorktrees?.map((x: any) => x.gone)).toEqual([undefined]);
      rmSync(rec, { recursive: true });
      renameSync(`${rec}.was`, rec);
      expect([(await remove(G.id)).j, existsSync(g1.path)]).toEqual([{ ok: true, deleted: [] }, false]);

      // (Stage 13.3b) its folder not there for a while: nothing ends (before: given up, "its project is gone", never looked
      // at again), the trash says why; there again, it goes on. The project's own delete does not wait for it
      const M = await make("moved"), away = () => renameSync(M.dir, `${M.dir}.was`), back = () => renameSync(`${M.dir}.was`, M.dir);
      const m1 = await madeBy(M, "made-moved"), m2 = String((await c.post("/api/sessions", { projectId: M.id, worktree: true })).j.id), folder2 = join(M.dir, ".piayn", "worktrees", m2);
      await upload(m2);
      const m3 = String((await c.post("/api/sessions", { projectId: M.id })).j.id);
      for (const id of [m1.id, m2, m3]) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
      away();
      expect((await c.post("/api/trash/purge", {})).j).toMatchObject({ ok: true, left: ["no_project"] });
      // (one without a worktree does not wait: its rows go at the next start)
      expect([m1.id, m2, m3].map((id) => id in readPlan(join(home, "data", PLAN_FILE))!.sessions)).toEqual([false, false, true]);
      expect([(await item(m1.id)).worktree, (await item(m2)).worktree]).toEqual([{ left: ["no_project"] }, { left: ["no_project"] }]);
      back();
      expect([existsSync(m1.path), existsSync(folder2)]).toEqual([true, true]);
      for (const id of [m1.id, m2]) expect((await c.post(`/api/trash/${id}/purge`, {})).j).toEqual({ ok: true, purged: [id] });
      expect([existsSync(m1.path), existsSync(folder2), existsSync(join(M.dir, ".piayn", "uploads", m2))]).toEqual([false, false, false]);
      expect((await c.post("/api/sessions", { projectId: M.id, worktree: true })).status).toBe(201);
      away();
      expect([(await remove(M.id)).j, await inList(M.id)]).toEqual([{ ok: true, deleted: [expect.any(String)], left: 2 }, false]); // (m3's uploads, if any)

      // never removed: given up at its third try; waiting for a read that never works: the fifth ask
      for (const [what, name, asks] of [["remove", "made-never", 3], ["own", "made-unread", 5]] as const) {
        const N = await make(`fail-${name}`), m = await madeBy(N, name), got: number[] = [];
        fails(`${what} ${m.id}`);
        let last: any;
        for (let i = 0; i < 8 && got.at(-1) !== 200; i++) { last = await remove(N.id); got.push(last.status); }
        expect(last.j.left).toBe(1); // (Stage 13.2a)
        expect([what, got, existsSync(m.path), await inList(N.id)]).toEqual([what, [...Array(asks - 1).fill(500), 200], true, false]);
        rmSync(READ_FAIL);
      }
    } finally { rmSync(READ_FAIL, { force: true }); }
  }, 90000);
});
