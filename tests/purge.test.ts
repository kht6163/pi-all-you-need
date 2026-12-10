// The rows of deleted sessions go at a start, before the Harness opens (Stage 9.5g2, D449; design
// .wt/notes/9.5/design-purge.md §1–§5, §9; after pi-pocket (MIT) #38 sqlite-purge.ts): src/purge.ts on a database made
// here (what stays: a remaining conversation's fork parent, work not ended, the counters and session documents; the pin;
// a restored older database; a failure inside the transaction; a crash; the backup and its expiry; compacting), then
// over HTTP (a session deleted for good, the server restarted: its rows counted gone, the fork's source kept, Spend's
// title kept).
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openNodeSqliteDatabase, openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { BACKUP_FILE, BACKUP_NOTE, FAILED_FILE, installedDurable, LAST_FILE, pinProblem, PLAN_FILE, PURGE_DURABLE, readLast, retryPurge, RUNNING_FILE, startupPurge } from "../src/purge.ts";
import { tmpHome } from "./helpers/env.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const tmp = tmpHome("piayn-purge-");
const DAY = 24 * 60 * 60 * 1000;
const TABLES = ["conversations", "entries", "tasks", "submissions", "documents", "document_revisions", "record_ids"] as const;

/** Rows per table, read-only (a server may be running). */
async function countRows(dbPath: string): Promise<Record<string, number>> {
  const db = await openNodeSqliteDatabase(dbPath, { mode: "read-only" });
  try {
    const out: Record<string, number> = {};
    for (const t of TABLES) out[t] = Number((await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))!.n);
    return out;
  } finally { await db.close(); }
}
async function sql<T extends object>(dbPath: string, q: string, ...p: any[]): Promise<T[]> {
  const db = await openNodeSqliteDatabase(dbPath, { mode: "read-only" });
  try { return await db.all<T>(q, ...p); } finally { await db.close(); }
}

/**
 * A database with: 10 (deleted: entries, a done task with its document, a done submission, a document with
 * revisions), 20 (deleted, the fork parent of the live 30), 40 (deleted, a running task), 50 (live), a session-scope
 * document 60. next_seq 100.
 */
async function makeDb(dir: string, big = 0): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "piayn.sqlite");
  const s: any = await openNodeSqliteStorage(path);
  await s.close?.();
  const db = await openNodeSqliteDatabase(path);
  const ids: [number, string][] = [];
  const conv = async (id: number, rec: object = {}) => { await db.run("INSERT INTO conversations VALUES (?, NULL, NULL, ?)", id, JSON.stringify({ id, ...rec })); ids.push([id, "conversation"]); };
  const entry = async (id: number, c: number, text = "x") => { await db.run("INSERT INTO entries VALUES (?, ?, NULL, 1, ?)", id, c, JSON.stringify({ text })); ids.push([id, "entry"]); };
  const task = async (id: number, c: number, status: string) => { await db.run("INSERT INTO tasks VALUES (?, ?, 'run', ?, 0, 0, '{}')", id, c, status); ids.push([id, "task"]); };
  const doc = async (id: number, scope: string, owner: number, revs: number) => {
    await db.run("INSERT INTO documents VALUES (?, '\"piayn.meta\"', 0, '[]', ?, ?, 1, NULL, '{}')", id, scope, owner);
    for (let i = 1; i <= revs; i++) await db.run("INSERT INTO document_revisions VALUES (?, ?, 'delta', 1, '{}')", id, i);
    ids.push([id, "document"]);
  };
  await conv(10); await entry(11, 10); await entry(12, 10, "y".repeat(big)); await task(13, 10, "terminal");
  await db.run("INSERT INTO submissions VALUES (14, 10, NULL, 'done', '{}')"); ids.push([14, "submission"]);
  await doc(15, "conversation", 10, 3); await doc(16, "task", 13, 1);
  for (let i = 0; i < (big ? 40 : 0); i++) await entry(1000 + i, 10, "z".repeat(big));
  await conv(20); await entry(21, 20);
  await conv(30, { parent: { conversationId: 20, at: 21 } }); await entry(31, 30);
  await conv(40); await task(41, 40, "running");
  await conv(50); await entry(51, 50);
  await doc(60, "session", 0, 2);
  for (const [id, t] of ids) await db.run("INSERT INTO record_ids VALUES (?, ?)", id, t);
  await db.run("UPDATE durable_metadata SET next_id = '2000', next_seq = 100");
  await db.close();
  return path;
}
const plan = (dir: string, sessions: Record<string, number[]>, nextSeq = 100) =>
  writeFileSync(join(dir, PLAN_FILE), JSON.stringify({ v: 1, at: Date.now(), nextSeq, sessions }));
const PLAN = { 10: [10], 20: [20], 40: [40] };

describe("src/purge.ts on a database made here", () => {
  const keep: Record<string, string | undefined> = {};
  const env = (vars: Record<string, string>) => { for (const [k, v] of Object.entries(vars)) { keep[k] ??= process.env[k]; process.env[k] = v; } };
  afterEach(() => { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; delete keep[k]; } });
  let n = 0;
  const fresh = async (big = 0) => { const dir = join(tmp, `u${++n}`); return { dir, db: await makeDb(dir, big) }; };
  const logs: string[] = [];
  const log = (l: string) => { logs.push(l); };

  test("the pin: the installed pi-durable and a new database are what the purge was written against", async () => {
    // (a pi-durable upgrade fails here first: look at the purge's SQL again, then raise PURGE_DURABLE)
    expect(installedDurable()).toBe(PURGE_DURABLE.version);
    const { db } = await fresh();
    const d = await openNodeSqliteDatabase(db, { mode: "read-only" });
    try {
      expect(await pinProblem(d)).toBeUndefined();
      expect(await d.get("SELECT version FROM durable_schema")).toEqual({ version: 3 }); // (Stage 9.6b) a new database: 1.8.0's (and 1.9.0's)
      expect(await pinProblem(d, "1.8.0")).toBe("pi-durable 1.8.0 (the purge knows 1.9.0)");
      const tables = (await d.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).map((r) => r.name);
      expect(tables).toEqual(["conversations", "document_revisions", "documents", "durable_metadata", "durable_schema", "entries", "record_ids", "submissions", "tasks"]);
    } finally { await d.close(); }
  });

  test("purged: the planned session with all its rows; kept: a live fork's parent, one with a running task; counters and session documents stay; a backup first", async () => {
    const { dir, db } = await fresh();
    const before = await countRows(db);
    plan(dir, PLAN);
    const last = await startupPurge({ dbPath: db, dataDir: dir, log });
    expect([last?.purged, [...(last?.kept ?? [])].sort(), last?.synced, last?.backup]).toEqual([["10"], ["20", "40"], false, true]);
    const after = await countRows(db);
    // 10's: the conversation, 2 entries, a task, a submission, 2 documents (4 revisions), 7 record ids
    expect(Object.fromEntries(TABLES.map((t) => [t, before[t]! - after[t]!]))).toEqual({ conversations: 1, entries: 2, tasks: 1, submissions: 1, documents: 2, document_revisions: 4, record_ids: 7 });
    expect(last!.rows).toBe(18);
    expect((await sql<{ id: number }>(db, "SELECT id FROM conversations ORDER BY id")).map((r) => r.id)).toEqual([20, 30, 40, 50]);
    expect(await sql(db, "SELECT next_id, next_seq FROM durable_metadata")).toEqual([expect.objectContaining({ next_id: "2000", next_seq: 100 })]);
    expect((await sql(db, "SELECT id FROM documents WHERE scope_kind = 'session'")).length).toBe(1);
    expect([existsSync(join(dir, PLAN_FILE)), existsSync(join(dir, RUNNING_FILE)), readLast(dir)?.purged]).toEqual([false, false, ["10"]]);
    // the backup holds the rows from before; its note says when
    expect((await countRows(join(dir, BACKUP_FILE))).conversations).toBe(5);
    expect(JSON.parse(readFileSync(join(dir, BACKUP_NOTE), "utf8")).at).toBeGreaterThan(0);
    expect(logs.some((l) => l.startsWith("purge: 1 session(s), 18 rows, 2 kept"))).toBe(true);
    // once the fork is gone and the task ended: the rest goes (no second backup)
    const w = await openNodeSqliteDatabase(db);
    await w.run("DELETE FROM conversations WHERE id = 30");
    await w.run("UPDATE tasks SET status = 'terminal' WHERE id = 41");
    await w.close();
    plan(dir, { 20: [20], 40: [40], 10: [10] });
    const again = await startupPurge({ dbPath: db, dataDir: dir, log });
    expect([again?.purged.sort(), again?.kept, again?.backup]).toEqual([["10", "20", "40"], [], undefined]);
    expect((await sql<{ id: number }>(db, "SELECT id FROM conversations")).map((r) => r.id)).toEqual([50]);
  });

  test("a pi-durable that does not match the pin: nothing purged, the plan waits (logged)", async () => {
    const { dir, db } = await fresh();
    const before = await countRows(db);
    plan(dir, PLAN);
    env({ PIAYN_STUB: "1", PIAYN_PURGE_DURABLE: "1.10.0" });
    const last = await startupPurge({ dbPath: db, dataDir: dir, log });
    expect(last).toMatchObject({ skipped: "version", purged: [], rows: 0 });
    expect(await countRows(db)).toEqual(before);
    expect([existsSync(join(dir, PLAN_FILE)), existsSync(join(dir, RUNNING_FILE)), existsSync(join(dir, BACKUP_FILE))]).toEqual([true, false, false]);
    expect(logs).toContain("purge skipped: pi-durable 1.10.0 (the purge knows 1.9.0); 3 session(s) wait");
  });

  test("schema 2 and 3 (Stage 9.6b, D452): a schema-2 database (pi-durable 1.7.0's) purged before the Harness migrates it; opened by 1.8.0 it is schema 3 (indexed strings plain), purged the same; schema 4 is not known", async () => {
    const dir = join(tmp, `u${++n}`);
    mkdirSync(dir, { recursive: true });
    const db = join(dir, "piayn.sqlite");
    copyFileSync(join(import.meta.dir, "fixtures", "old-tombstones.sqlite"), db); // (9.5g3: made by pi-durable 1.7.0)
    const one = async (q: string) => (await sql<any>(db, q))[0];
    expect([(await one("SELECT version FROM durable_schema")).version, (await one("SELECT kind FROM tasks LIMIT 1")).kind]).toEqual([2, '"pi.generation"']);
    plan(dir, { 3: [3] }, 1);
    expect(await startupPurge({ dbPath: db, dataDir: dir, log })).toMatchObject({ purged: ["3"], kept: [], backup: true });
    expect((await sql<{ id: number }>(db, "SELECT id FROM conversations ORDER BY id")).map((r) => r.id)).toEqual([15, 27, 39, 50]);
    expect((await one("SELECT version FROM durable_schema")).version).toBe(2); // the purge does not migrate
    // what the Harness does next at that start: 1.8.0's storage migrates it to 3 (not undone: 1.7.0 would refuse it)
    const s: any = await openNodeSqliteStorage(db);
    await s.close?.();
    expect((await one("SELECT version FROM durable_schema")).version).toBe(3);
    expect(await sql(db, "SELECT DISTINCT kind FROM tasks")).toEqual([{ kind: "pi.generation" }]);
    expect((await sql<{ r: string }>(db, "SELECT request_id AS r FROM submissions")).every((x) => x.r.startsWith("person:"))).toBe(true);
    expect((await sql<{ kind: string; k: string }>(db, "SELECT kind, key_value AS k FROM documents")).every((x) => !x.kind.startsWith('"') && x.k === "")).toBe(true);
    plan(dir, { 50: [50] }, 1);
    expect(await startupPurge({ dbPath: db, dataDir: dir, log })).toMatchObject({ purged: ["50"], kept: [] });
    expect((await sql<{ id: number }>(db, "SELECT id FROM conversations ORDER BY id")).map((r) => r.id)).toEqual([15, 27, 39]);
    const w = await openNodeSqliteDatabase(db);
    await w.run("UPDATE durable_schema SET version = 4");
    try { expect(await pinProblem(w)).toBe("schema 4 (the purge knows 2, 3)"); } finally { await w.close(); }
  });

  test("a database older than its plan (a restored backup): not purged, the plan dropped", async () => {
    const { dir, db } = await fresh();
    const before = await countRows(db);
    plan(dir, PLAN, 5000);
    expect(await startupPurge({ dbPath: db, dataDir: dir, log })).toMatchObject({ skipped: "older" });
    expect(await countRows(db)).toEqual(before);
    expect(existsSync(join(dir, PLAN_FILE))).toBe(false);
  });

  test("a failure inside the transaction leaves the database as it was; the start goes on", async () => {
    const { dir, db } = await fresh();
    writeFileSync(join(dir, BACKUP_NOTE), JSON.stringify({ v: 1, at: Date.now() })); // (no backup this time)
    const before = await countRows(db);
    plan(dir, PLAN);
    env({ PIAYN_STUB: "1", PIAYN_PURGE_FAIL_AT: "entries" });
    const last = await startupPurge({ dbPath: db, dataDir: dir, log });
    expect(last).toMatchObject({ error: "test failure at entries", purged: [], rows: 0 });
    expect(await countRows(db)).toEqual(before);
    expect([existsSync(join(dir, RUNNING_FILE)), existsSync(join(dir, FAILED_FILE))]).toEqual([false, false]);
  });

  test("a crash inside the transaction: the database as it was (integrity ok); the next start does not try again until asked", async () => {
    const { dir, db } = await fresh();
    writeFileSync(join(dir, BACKUP_NOTE), JSON.stringify({ v: 1, at: Date.now() }));
    const before = await countRows(db);
    plan(dir, PLAN);
    const script = join(dir, "crash.ts");
    writeFileSync(script, `import { startupPurge } from ${JSON.stringify(join(import.meta.dir, "../src/purge.ts"))};\nawait startupPurge({ dbPath: ${JSON.stringify(db)}, dataDir: ${JSON.stringify(dir)}, log: console.log });\n`);
    const p = Bun.spawn([process.execPath, script], { env: { ...process.env, PIAYN_STUB: "1", PIAYN_PURGE_FAIL_AT: "kill" }, stdout: "pipe", stderr: "pipe" });
    expect(await p.exited).not.toBe(0);
    expect(existsSync(join(dir, RUNNING_FILE))).toBe(true);
    expect(await sql(db, "PRAGMA integrity_check")).toEqual([expect.objectContaining({ integrity_check: "ok" })]);
    expect(await countRows(db)).toEqual(before);
    // the next start: marked failed, nothing purged; and the one after waits too
    expect(await startupPurge({ dbPath: db, dataDir: dir, log })).toBeUndefined();
    expect([existsSync(join(dir, RUNNING_FILE)), existsSync(join(dir, FAILED_FILE))]).toEqual([false, true]);
    plan(dir, PLAN);
    expect(await startupPurge({ dbPath: db, dataDir: dir, log })).toBeUndefined();
    expect(await countRows(db)).toEqual(before);
    // tried again (Settings > Clean up): it runs
    expect(retryPurge(dir)).toBe(true);
    expect((await startupPurge({ dbPath: db, dataDir: dir, log }))?.purged).toEqual(["10"]);
  });

  test("compacting: a purge that freed enough shrinks the file; without room it is skipped and the purge stays done", async () => {
    const { dir, db } = await fresh(100_000);
    writeFileSync(join(dir, BACKUP_NOTE), JSON.stringify({ v: 1, at: Date.now() }));
    const size0 = statSync(db).size;
    plan(dir, PLAN);
    const last = await startupPurge({ dbPath: db, dataDir: dir, log });
    expect(last).toMatchObject({ purged: ["10"], compacted: true });
    expect(last!.after).toBeLessThan(size0 / 4);
    expect(statSync(db).size).toBeLessThan(size0 / 4);
    // no room: not compacted, the rows still go
    const b = await fresh(100_000);
    writeFileSync(join(b.dir, BACKUP_NOTE), JSON.stringify({ v: 1, at: Date.now() }));
    plan(b.dir, PLAN);
    env({ PIAYN_STUB: "1", PIAYN_PURGE_DISK_FREE: "0" });
    const l2 = await startupPurge({ dbPath: b.db, dataDir: b.dir, log });
    expect(l2).toMatchObject({ purged: ["10"] });
    expect(l2!.compactSkipped).toMatch(/^not enough free disk/);
    expect(l2!.compacted).toBeUndefined();
    expect((await countRows(b.db)).conversations).toBe(4);
  });

  test("the backup goes after 7 days; nothing to do without a plan", async () => {
    const { dir, db } = await fresh();
    copyFileSync(db, join(dir, BACKUP_FILE));
    writeFileSync(join(dir, BACKUP_NOTE), JSON.stringify({ v: 1, at: Date.now() - 6 * DAY }));
    expect(await startupPurge({ dbPath: db, dataDir: dir, log })).toBeUndefined();
    expect(existsSync(join(dir, BACKUP_FILE))).toBe(true);
    expect(await startupPurge({ dbPath: db, dataDir: dir, log, now: Date.now() + 2 * DAY })).toBeUndefined();
    expect(existsSync(join(dir, BACKUP_FILE))).toBe(false);
    expect(existsSync(join(dir, LAST_FILE))).toBe(false);
  });
});

describe("over HTTP: deleted for good, restarted", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  const dbPath = join(home, "data", "piayn.sqlite");
  const data = join(home, "data");
  let s: Srv, c: Client, pid = "", a = "", f = "", b = "", live = "";
  const start = async (env: Record<string, string> = {}) => { s = await startServer({ home, env: { HOME: join(tmp, "fake-home"), ...env } }); c = client(s.base); };
  afterAll(async () => { await s?.stop(); });
  const idle = (id: string) => pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 15_000, every: 50, what: "the session settled" });
  const say = async (id: string, text: string, extra: object = {}) => { expect((await c.post(`/api/sessions/${id}/messages`, { text, ...extra })).status).toBe(202); return idle(id); };
  const upPath = (id: string) => join(P, ".piayn", "uploads", id);
  const convIds = async () => (await sql<{ id: number }>(dbPath, "SELECT id FROM conversations ORDER BY id")).map((r) => String(r.id));
  const rowsOf = async (id: string) => Number((await sql<{ n: number }>(dbPath, "SELECT (SELECT COUNT(*) FROM entries WHERE conversation_id = ?1) + (SELECT COUNT(*) FROM documents WHERE scope_kind = 'conversation' AND owner_id = ?1) AS n", Number(id)))[0]!.n);
  const spendRow = async (id: string) => (await c.get("/api/spend?days=0&by=session")).j.rows.find((r: any) => r.key === id);
  let before: Record<string, number>, size0 = 0;

  test("setup: A (an upload, a message with it), F = A's fork, B (a large message), a live one; Spend counts B", async () => {
    mkdirSync(P, { recursive: true });
    mkdirSync(join(tmp, "fake-home"), { recursive: true });
    await start();
    const p = await c.post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const mk = async () => String((await c.post("/api/sessions", { projectId: pid })).j.id);
    a = await mk();
    expect((await c.post(`/api/sessions/${a}/uploads`, { name: "shot.png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" })).status).toBe(201);
    const ast = await say(a, "look", { attachments: [{ name: "shot.png" }] });
    const r = await c.post(`/api/sessions/${a}/fork`, { entryId: ast.items.find((i: any) => i.type === "assistant").entryId });
    expect(r.status).toBe(201);
    f = String(r.j.id);
    b = await mk();
    expect((await c.post(`/api/sessions/${b}/rename`, { title: "the big one" })).status).toBe(200);
    for (const k of [1, 2, 3]) await say(b, `STUB_BIG:${`lorem ipsum ${k} `.repeat(12_000)}`);
    live = await mk();
    await poll("Spend counts B", async () => (await spendRow(b))?.title === "the big one", { ms: 10_000 });
  }, 60000);

  test("deleted and finished: the plan holds B only (A is the live fork's source)", async () => {
    for (const id of [a, b]) expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.post("/api/trash/purge", {})).status).toBe(200);
    await poll("the plan written", () => existsSync(join(data, PLAN_FILE)) && JSON.stringify(JSON.parse(readFileSync(join(data, PLAN_FILE), "utf8")).sessions) === JSON.stringify({ [b]: [Number(b)] }), { ms: 10_000 });
    expect(existsSync(upPath(a))).toBe(true);
    await s.stop();
    before = await countRows(dbPath);
    size0 = statSync(dbPath).size;
    expect(await rowsOf(b)).toBeGreaterThan(5);
  }, 30000);

  test("a pi-durable that does not match: the start goes on, nothing purged; a failure in the transaction: the same", async () => {
    await start({ PIAYN_PURGE_DURABLE: "9.9.9" });
    await waitLog(s, "purge skipped: pi-durable 9.9.9 (the purge knows 1.9.0); 1 session(s) wait");
    await s.stop();
    expect(await countRows(dbPath)).toEqual(before);
    await start({ PIAYN_PURGE_FAIL_AT: "entries" });
    await waitLog(s, "purge failed: test failure at entries; the database was left as it was");
    expect((await c.get("/api/sessions")).status).toBe(200);
    await s.stop();
    expect(await countRows(dbPath)).toEqual(before);
  }, 60000);

  test("the next start: B's rows gone, the file compacted and backed up; A's kept for its fork; Spend keeps B's title", async () => {
    await start({ PIAYN_PURGE_COMPACT_MIN: "0" });
    await waitLog(s, /purge: 1 session\(s\), \d+ rows, 0 kept .*compacted/);
    expect(await rowsOf(b)).toBe(0);
    expect(await convIds()).not.toContain(b);
    expect(await convIds()).toContain(a);
    const after = await countRows(dbPath);
    expect(after.conversations).toBe(before.conversations - 1);
    expect(after.entries).toBeLessThan(before.entries);
    expect(statSync(dbPath).size).toBeLessThan(size0);
    expect(existsSync(join(data, BACKUP_FILE))).toBe(true);
    // the trash took it in: B's item gone, A's still there; nothing waits
    expect(readLast(data)).toMatchObject({ purged: [b], synced: true });
    const items = (await c.get("/api/trash")).j.items.map((x: any) => x.id);
    expect([items.includes(b), items.includes(a)]).toEqual([false, true]);
    // Spend: B's row keeps its title and says deleted
    await poll("Spend loaded", async () => (await c.get("/api/spend?days=0&by=session")).j.loaded, { ms: 10_000 });
    expect(await spendRow(b)).toMatchObject({ title: "the big one", deleted: true, projectId: pid });
    // the fork shows its source's message and attachment; B is 404; a new session's id is past every old one
    const fst = await idle(f);
    expect(fst.items.some((i: any) => i.type === "user" && i.text === "look")).toBe(true);
    expect((await fetch(`${s.base}/api/sessions/${f}/uploads/shot.png?from=${a}`)).status).toBe(200);
    expect((await c.get(`/api/sessions/${b}/state`)).status).toBe(404);
    const n = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect(Number(n)).toBeGreaterThan(Math.max(Number(live), Number(b)));
  }, 60000);

  test("the fork deleted for good too: at the next start its rows and its source's go, the source's uploads already went", async () => {
    expect((await c.post(`/api/sessions/${f}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${f}/purge`, {})).status).toBe(200);
    await poll("the source's uploads gone", () => !existsSync(upPath(a)), { ms: 10_000 });
    await poll("the plan holds both", () => { try { return Object.keys(JSON.parse(readFileSync(join(data, PLAN_FILE), "utf8")).sessions).sort().join() === [a, f].sort().join(); } catch { return false; } }, { ms: 10_000 });
    await s.stop();
    await start();
    await waitLog(s, /purge: 2 session\(s\)/);
    const ids = await convIds();
    expect([ids.includes(a), ids.includes(f), ids.includes(live)]).toEqual([false, false, true]);
    expect(existsSync(join(data, PLAN_FILE))).toBe(false);
  }, 60000);

  test("the backup goes 7 days after the first purge", async () => {
    await s.stop();
    // (the note's time moved back: the start reads it with its own clock)
    const note = join(data, BACKUP_NOTE);
    writeFileSync(note, JSON.stringify({ v: 1, at: Date.now() - 8 * DAY }));
    utimesSync(note, new Date(), new Date());
    await start();
    await waitLog(s, "purge: removed the database's backup from before the first purge (7 days old)");
    expect(existsSync(join(data, BACKUP_FILE))).toBe(false);
  }, 30000);
});

/**
 * (Stage 9.5g3) A database the code of before the trash made (main 871d28db; how: .wt/notes/9.5/B3.md "fixture"):
 * project TEST_PROJECT; sessions 3 and 27 deleted 30 days back (the old server's clock moved), 39 = 27's fork and 15
 * live, 50 deleted ten years on. The first start of this code fills in an `old` item per tombstone (not restorable,
 * the 7 days from its deletedAt); those past their 7 days are finished and planned (27 kept: its fork reads it); the
 * next start purges 3's rows.
 */
describe("a database of before the trash (its tombstones filled in)", () => {
  const home = join(tmp, "old-home");
  const data = join(home, "data"), dbPath = join(data, "piayn.sqlite");
  let s: Srv, c: Client;
  const start = async () => { s = await startServer({ home, seedProject: true, env: { HOME: join(tmp, "fake-home") } }); c = client(s.base); };
  afterAll(async () => { await s?.stop(); });
  const convIds = async () => (await sql<{ id: number }>(dbPath, "SELECT id FROM conversations ORDER BY id")).map((r) => String(r.id));
  const trash = async () => (await c.get("/api/trash")).j.items as any[];

  test("the first start: an old item per tombstone, not restorable, 7 days from its deletedAt; those past them finished and planned", async () => {
    mkdirSync(data, { recursive: true });
    mkdirSync(join(tmp, "fake-home"), { recursive: true });
    copyFileSync(join(import.meta.dir, "fixtures", "old-tombstones.sqlite"), dbPath);
    expect(await convIds()).toEqual(["3", "15", "27", "39", "50"]);
    await start();
    await waitLog(s, "trash: 3 session(s) deleted before the trash added (their rows and uploads go)");
    const items = Object.fromEntries((await trash()).map((x) => [x.id, x]));
    expect(Object.keys(items).sort()).toEqual(["27", "3", "50"]);
    const now = Date.now();
    for (const id of ["3", "27", "50"]) {
      expect(items[id]).toMatchObject({ state: "purging", restorable: false, old: true, projectId: "ptestproj01" });
      expect(items[id].expiresAt - items[id].at).toBe(7 * DAY);
    }
    expect(items["3"].title).toBe("old A");
    expect([items["3"].at < now - 20 * DAY, items["27"].at < now - 20 * DAY, items["50"].at > now + 3000 * DAY]).toEqual([true, true, true]);
    const r = await c.post("/api/trash/3/restore", {});
    expect([r.status, r.j.code]).toEqual([409, "restore_too_late"]);
    // 3 and 27 are past their 7 days: finished; 27 stays for its live fork 39; 50 waits (its 7 days not up)
    await poll("the plan holds 3 only", () => { try { return JSON.stringify(JSON.parse(readFileSync(join(data, PLAN_FILE), "utf8")).sessions) === JSON.stringify({ 3: [3] }); } catch { return false; } }, { ms: 10_000 });
    await s.stop();
    // (Stage 9.6b, D452) the fixture was schema 2 (pi-durable 1.7.0); the server's Harness migrated it to 1.8.0's 3
    expect(await sql(dbPath, "SELECT version FROM durable_schema")).toEqual([{ version: 3 }]);
    expect(await sql(dbPath, "SELECT DISTINCT kind FROM tasks")).toEqual([{ kind: "pi.generation" }]);
  }, 60000);

  test("the next start purges 3's rows; 27 (its fork's source) and 50 (its 7 days not up) stay; the fork and the live session open", async () => {
    await start();
    await waitLog(s, /purge: 1 session\(s\), \d+ rows, 0 kept/);
    expect(await convIds()).toEqual(["15", "27", "39", "50"]);
    expect((await trash()).map((x) => x.id).sort()).toEqual(["27", "50"]);
    for (const id of ["15", "39"]) expect((await c.get(`/api/sessions/${id}/state`)).status).toBe(200);
    for (const id of ["3", "27", "50"]) expect((await c.get(`/api/sessions/${id}/state`)).status).toBe(404);
  }, 60000);

  test("Settings' database line: GET /api/trash/database; Compact asks for the next start (which compacts); Try again clears a failed purge", async () => {
    let d = (await c.get("/api/trash/database")).j;
    expect(d).toMatchObject({ ok: true, waiting: 0, failed: false, compactAsked: false, last: { purged: ["3"], synced: true }, backup: { kept: true }, autoMax: 1024 ** 3, backupDays: 7 });
    expect([d.db.fileBytes > 0, d.db.large, typeof d.db.freeBytes]).toEqual([true, false, "number"]);
    expect((await c.post("/api/trash/database/compact", {})).status).toBe(200);
    expect((await c.get("/api/trash/database")).j.compactAsked).toBe(true);
    expect((await c.post("/api/trash/database/retry", {})).j).toEqual({ ok: true, retried: false });
    expect([(await c.get("/api/trash/database/compact")).status, (await c.post("/api/trash/database/nope", {})).status, (await c.post("/api/trash/database", {})).status]).toEqual([405, 404, 405]);
    await s.stop();
    await start();
    await waitLog(s, /purge: 0 session\(s\), 0 rows, 0 kept .*compacted/);
    d = (await c.get("/api/trash/database")).j;
    expect([d.compactAsked, d.last.compacted]).toEqual([false, true]);
    writeFileSync(join(data, FAILED_FILE), "{}");
    expect((await c.get("/api/trash/database")).j.failed).toBe(true);
    expect((await c.post("/api/trash/database/retry", {})).j).toEqual({ ok: true, retried: true });
    expect((await c.get("/api/trash/database")).j.failed).toBe(false);
  }, 60000);
});
