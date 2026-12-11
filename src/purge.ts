/**
 * The rows of deleted sessions, removed at a start (Stage 9.5g2, D449; design .wt/notes/9.5/design-purge.md §1–§5, §9;
 * after pi-pocket (MIT) #38, src/server/sqlite-purge.ts: cb35f499, c7fccff1, 7e347bda, b7ef387a, 8aaa78a1).
 *
 * pi-durable keeps conversations and documents in memory while its Harness is open and has no way to remove a
 * conversation, so its rows are never deleted behind an open Harness (pi-pocket b7ef387a undid a purge that ran then).
 * Instead, while the server runs, the trash (src/features/deleted.ts writePlan) writes `data/purge-plan.json`: the
 * deleted sessions whose finishing ended (final hooks, worktree folder, uploads) and that no live or trashed session
 * reads through its fork chain. At the next start, after the home's lock and BEFORE openAgent opens the Harness,
 * startupPurge deletes their rows in one transaction, then (when it pays and the disk has room) VACUUMs the file, and
 * writes `data/purge-last.json`, which the trash reads once the Harness is open (syncPurged: the items go, Spend keeps
 * their titles).
 *
 * What it keeps (checked again here, in SQL, whatever the plan says):
 * - `durable_metadata` (next_id, next_seq: ids are never reused), `durable_schema`, every session-scope document
 *   (piayn.spend, piayn.deleted);
 * - a conversation a remaining one points at as its fork parent (record.parent.conversationId) or owner
 *   (owner_conversation_id), all the way up;
 * - a conversation with a task that is not terminal or a submission queued or placed (it goes at a later start).
 *
 * Safety:
 * - pin: the installed pi-durable's version, durable_schema.version and the seven tables' columns must be what this
 *   code was written against (PURGE_DURABLE); else nothing is done and the plan waits (logged).
 * - a database older than the plan (next_seq behind it: a backup restored) is not purged from it.
 * - the first purge ever makes one backup (`VACUUM INTO data/piayn.sqlite.before-purge`), removed 7 days later.
 * - one transaction (BEGIN IMMEDIATE, WAL): a failure or a crash in it leaves the database as it was.
 * - it never stops the start (a failure is logged and the server goes on: a supervisor or systemd would restart a
 *   server that dies before it is ready, in a loop). The plan is renamed `purge-running.json` before any work; one
 *   found at a start means the last try took the process down: it becomes `purge-failed.json`, and no purge runs
 *   until it is retried (retryPurge, Settings > Clean up, Stage 9.5g3).
 */
import { existsSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openNodeSqliteDatabase, type NodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { errLine } from "./mask.ts";
import { stubEnv } from "./stub-env.ts";

/**
 * What the purge's SQL was written against. A pi-durable upgrade that changes any of it skips the purge (logged) until
 * this code is looked at again: tests/purge.test.ts "the pin" fails first. When raising it, check the new tables and
 * columns, what a record holds that points at another conversation (parent, owner), and the task and submission states.
 * (Stage 9.6b, D452) 1.8.0's schema 3 only stores tasks.kind, submissions.request_id and documents' kind and key_value as
 * plain text instead of JSON string literals; the purge reads none of them, so its SQL is the same on 2 and 3. Both are
 * known: the purge runs before the Harness opens (and migrates) the database, so the first start after the upgrade
 * still sees schema 2 (tests/purge.test.ts "schema 2 and 3"). (Stage 11.0e, D555) 1.9.0: storage/sqlite is byte for byte
 * 1.8.0's (schema 3, the same tables and columns), so the purge's SQL is unchanged.
 */
export const PURGE_DURABLE = {
  version: "1.9.0",
  schemas: [2, 3] as readonly number[],
  tables: {
    conversations: ["id", "owner_conversation_id", "owner_task_id", "record"],
    entries: ["id", "conversation_id", "head", "commit_seq", "record"],
    tasks: ["id", "conversation_id", "kind", "status", "abort_requested", "background", "record"],
    submissions: ["id", "conversation_id", "request_id", "status", "record"],
    documents: ["id", "kind", "family", "key_value", "scope_kind", "owner_id", "created_at", "retired_at", "record"],
    document_revisions: ["document_id", "seq", "kind", "version", "content"],
    record_ids: ["id", "record_type"],
  } as Record<string, string[]>,
} as const;

export const PLAN_FILE = "purge-plan.json";
export const RUNNING_FILE = "purge-running.json";
export const FAILED_FILE = "purge-failed.json";
export const LAST_FILE = "purge-last.json";
export const COMPACT_FILE = "compact-request.json";
export const BACKUP_FILE = "piayn.sqlite.before-purge";
export const BACKUP_NOTE = "purge-backup.json";
/** The first purge's backup is kept this long. */
export const BACKUP_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const MiB = 1024 * 1024;
/** A database above this is compacted only when asked (Settings > Clean up, Stage 9.5g3), never by itself. */
export const AUTO_COMPACT_MAX = 1024 * MiB;
/** A purge compacts by itself when at least this much is free in the file, or COMPACT_SHARE of it. */
export const AUTO_COMPACT_FREE = 64 * MiB;
export const COMPACT_SHARE = 0.25;
/** Ids per json_each(?) batch. */
const CHUNK = 5_000;

export type PurgePlan = { v: 1; at: number; nextSeq: number; sessions: Record<string, number[]> };
export type PurgeLast = {
  v: 1; at: number; ms: number;
  /** sessions whose rows are gone (now, or were already) */
  purged: string[];
  /** sessions kept (a remaining conversation's fork parent or owner, or work not ended) */
  kept: string[];
  rows: number;
  /** bytes on disk (file + WAL + SHM) before and after */
  before: number; after: number;
  compacted?: true;
  /** why it was not compacted when it was asked or would have paid */
  compactSkipped?: string;
  backup?: true;
  /** nothing purged: the pin did not match, the database is older than the plan, or the backup could not be made */
  skipped?: "version" | "older" | "backup";
  error?: string;
  /** the trash took it in (src/features/deleted.ts syncPurged) */
  synced: boolean;
};

function size(path: string): number { try { return statSync(path).size; } catch { return 0; } }
/** The database's bytes on disk: the file, its WAL and SHM. */
export const diskBytes = (dbPath: string): number => size(dbPath) + size(`${dbPath}-wal`) + size(`${dbPath}-shm`);
/** Free bytes for this user on the file system holding `path` (undefined: unknown). */
export function freeDiskBytes(path: string): number | undefined {
  // (tests: PIAYN_PURGE_DISK_FREE with PIAYN_STUB)
  if (process.env.PIAYN_STUB && process.env.PIAYN_PURGE_DISK_FREE !== undefined) return Number(process.env.PIAYN_PURGE_DISK_FREE);
  try { const s = statfsSync(path); return Number(s.bavail) * Number(s.bsize); } catch { return undefined; }
}
/** About what a VACUUM needs free next to the database (WAL mode: the compacted copy goes through the WAL), pi-pocket's estimate. */
export const compactNeeds = (fileBytes: number, freeBytes: number): number => Math.ceil(Math.max(0, fileBytes - freeBytes) * 1.35) + 32 * MiB;
const mb = (n: number) => (n >= 1024 * MiB ? `${(n / 1024 / MiB).toFixed(1)} GB` : `${Math.max(n > 0 ? 1 : 0, Math.round(n / MiB))} MB`);

function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}
function readJson(file: string): any {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
}
const ID = /^[1-9]\d{0,15}$/;

/** A plan as written (bad entries dropped); undefined when there is none or it does not parse. */
export function readPlan(file: string): PurgePlan | undefined {
  const p = readJson(file);
  if (!p || p.v !== 1 || typeof p.at !== "number" || typeof p.nextSeq !== "number" || !p.sessions || typeof p.sessions !== "object") return undefined;
  const sessions: Record<string, number[]> = {};
  for (const [k, ids] of Object.entries(p.sessions)) {
    if (!ID.test(k) || !Array.isArray(ids)) continue;
    const clean = ids.filter((n): n is number => Number.isSafeInteger(n) && n > 0);
    if (clean.length) sessions[k] = clean;
  }
  return { v: 1, at: p.at, nextSeq: p.nextSeq, sessions };
}
/** Writes the plan (600), or removes it when no session waits. */
export function writePlan(dataDir: string, sessions: Record<string, number[]>, nextSeq: number, now = Date.now()): void {
  const file = join(dataDir, PLAN_FILE);
  if (!Object.keys(sessions).length) { rmSync(file, { force: true }); return; }
  writeJson(file, { v: 1, at: now, nextSeq, sessions } satisfies PurgePlan);
}
export const readLast = (dataDir: string): PurgeLast | undefined => { const l = readJson(join(dataDir, LAST_FILE)); return l?.v === 1 && Array.isArray(l.purged) ? l : undefined; };
export const writeLast = (dataDir: string, last: PurgeLast): void => writeJson(join(dataDir, LAST_FILE), last);

/** pi-durable's commit counter: it only moves on, so a database behind a plan's is an older copy (0: no table). */
async function nextSeqOf(db: NodeSqliteDatabase): Promise<number> {
  const t = await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'durable_metadata'");
  if (!t) return 0;
  const r = await db.get<{ s?: number | bigint }>("SELECT next_seq AS s FROM durable_metadata");
  return Number(r?.s ?? 0);
}
/** The database's next_seq now (a read-only look; the server's Harness may be writing it). 0 when it cannot be read. */
export async function currentNextSeq(dbPath: string): Promise<number> {
  if (!existsSync(dbPath)) return 0;
  const db = await openNodeSqliteDatabase(dbPath, { mode: "read-only" });
  try { return await nextSeqOf(db); } catch { return 0; } finally { await db.close().catch(() => {}); }
}

/** The installed pi-durable's version (tests: PIAYN_PURGE_DURABLE with PIAYN_STUB). */
export function installedDurable(): string {
  if (process.env.PIAYN_STUB && process.env.PIAYN_PURGE_DURABLE) return process.env.PIAYN_PURGE_DURABLE;
  try {
    const main = createRequire(import.meta.url).resolve("@earendil-works/pi-durable");
    for (let d = dirname(main), i = 0; i < 6; i++, d = dirname(d)) {
      const pj = readJson(join(d, "package.json"));
      if (pj?.name === "@earendil-works/pi-durable") return String(pj.version);
    }
  } catch {}
  return "unknown";
}
/** What does not match the pin (undefined: all of it does). */
export async function pinProblem(db: NodeSqliteDatabase, version = installedDurable()): Promise<string | undefined> {
  if (version !== PURGE_DURABLE.version) return `pi-durable ${version} (the purge knows ${PURGE_DURABLE.version})`;
  const s = await db.get<{ version?: number }>("SELECT version FROM durable_schema").catch(() => undefined);
  if (!PURGE_DURABLE.schemas.includes(Number(s?.version))) return `schema ${s?.version ?? "none"} (the purge knows ${PURGE_DURABLE.schemas.join(", ")})`;
  for (const [table, want] of Object.entries(PURGE_DURABLE.tables)) {
    const cols = (await db.all<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);
    if (cols.join(",") !== want.join(",")) return `table ${table}: ${cols.join(",") || "missing"} (the purge knows ${want.join(",")})`;
  }
  return undefined;
}

export type RowsResult = { purged: string[]; kept: string[]; conversations: number[]; rows: number };

/** A test server's failure inside the purge's transaction (PIAYN_PURGE_FAIL_AT=entries|kill, read only with PIAYN_STUB). */
function failAt(point: string): void {
  const at = stubEnv("PIAYN_PURGE_FAIL_AT");
  if (at === "kill" && point === "entries") process.kill(process.pid, "SIGKILL");
  if (at === point) throw new Error(`test failure at ${point}`);
}

/**
 * Deletes the planned sessions' rows (`groups`: session id -> its conversation ids) in one transaction: what a
 * remaining conversation reads (fork parent, owner, all the way up) and what still has work stays (`kept`). After
 * pi-pocket's purgeConversationsFromSqlite (MIT).
 */
export async function purgeRows(db: NodeSqliteDatabase, groups: Record<string, number[]>): Promise<RowsResult> {
  const keys = Object.keys(groups);
  if (!keys.length) return { purged: [], kept: [], conversations: [], rows: 0 };
  return db.transaction(async (tx) => {
    const convs = await tx.all<{ id: number; owner: number | null; parent: number | null }>(
      "SELECT id, owner_conversation_id AS owner, json_extract(record, '$.parent.conversationId') AS parent FROM conversations");
    const info = new Map<number, { owner: number | null; parent: number | null }>();
    const owned = new Map<number, number[]>();
    for (const r of convs) {
      const id = Number(r.id), owner = r.owner === null ? null : Number(r.owner), parent = r.parent === null ? null : Number(r.parent);
      info.set(id, { owner, parent });
      if (owner !== null) (owned.get(owner) ?? (owned.set(owner, []), owned.get(owner)!)).push(id);
    }
    // each group with the conversations it owns (pi-durable may make them; piayn's are ownerless today)
    const groupsOf = new Map<string, Set<number>>();
    const absent: string[] = [];
    for (const k of keys) {
      const set = new Set<number>(), todo = groups[k]!.filter((id) => info.has(id));
      while (todo.length) { const c = todo.pop()!; if (set.has(c)) continue; set.add(c); for (const o of owned.get(c) ?? []) todo.push(o); }
      if (set.size) groupsOf.set(k, set); else absent.push(k);
    }
    const all = [...new Set([...groupsOf.values()].flatMap((s) => [...s]))];
    const busy = new Set<number>();
    for (let i = 0; i < all.length; i += CHUNK) {
      const j = JSON.stringify(all.slice(i, i + CHUNK));
      for (const r of await tx.all<{ id: number }>("SELECT DISTINCT conversation_id AS id FROM tasks WHERE status != 'terminal' AND conversation_id IN (SELECT value FROM json_each(?))", j)) busy.add(Number(r.id));
      for (const r of await tx.all<{ id: number }>("SELECT DISTINCT conversation_id AS id FROM submissions WHERE status IN ('queued', 'placed') AND conversation_id IN (SELECT value FROM json_each(?))", j)) busy.add(Number(r.id));
    }
    const going = new Set<string>(), kept = new Set<string>();
    for (const [k, set] of groupsOf) ([...set].some((id) => busy.has(id)) ? kept : going).add(k);
    // until nothing changes: what a remaining conversation reaches through parent or owner stays
    for (let changed = true; changed;) {
      changed = false;
      const candidates = new Set<number>();
      for (const k of going) for (const id of groupsOf.get(k)!) candidates.add(id);
      const keep = new Set<number>(), walk: number[] = [];
      for (const id of info.keys()) if (!candidates.has(id)) { keep.add(id); walk.push(id); }
      while (walk.length) {
        const x = info.get(walk.pop()!);
        for (const up of [x?.parent ?? null, x?.owner ?? null]) if (up !== null && !keep.has(up)) { keep.add(up); walk.push(up); }
      }
      for (const k of [...going]) if ([...groupsOf.get(k)!].some((id) => keep.has(id))) { going.delete(k); kept.add(k); changed = true; }
    }
    const ids = [...new Set([...going].flatMap((k) => [...groupsOf.get(k)!]))];
    if (!ids.length) return { purged: absent, kept: [...kept], conversations: [], rows: 0 };
    const idsOf = async (sql: string, of: number[]): Promise<number[]> => {
      const out: number[] = [];
      for (let i = 0; i < of.length; i += CHUNK) for (const r of await tx.all<{ id: number }>(sql, JSON.stringify(of.slice(i, i + CHUNK)))) out.push(Number(r.id));
      return out;
    };
    const del = async (sql: string, of: number[]): Promise<number> => {
      let n = 0;
      for (let i = 0; i < of.length; i += CHUNK) n += await tx.runCounted(sql, JSON.stringify(of.slice(i, i + CHUNK)));
      return n;
    };
    const tasks = await idsOf("SELECT id FROM tasks WHERE conversation_id IN (SELECT value FROM json_each(?))", ids);
    const entries = await idsOf("SELECT id FROM entries WHERE conversation_id IN (SELECT value FROM json_each(?))", ids);
    const subs = await idsOf("SELECT id FROM submissions WHERE conversation_id IN (SELECT value FROM json_each(?))", ids);
    const docs = [...new Set([
      ...await idsOf("SELECT id FROM documents WHERE scope_kind = 'conversation' AND owner_id IN (SELECT value FROM json_each(?))", ids),
      ...(tasks.length ? await idsOf("SELECT id FROM documents WHERE scope_kind = 'task' AND owner_id IN (SELECT value FROM json_each(?))", tasks) : []),
    ])];
    let rows = 0;
    rows += await del("DELETE FROM document_revisions WHERE document_id IN (SELECT value FROM json_each(?))", docs);
    rows += await del("DELETE FROM documents WHERE id IN (SELECT value FROM json_each(?))", docs);
    failAt("entries");
    rows += await del("DELETE FROM entries WHERE conversation_id IN (SELECT value FROM json_each(?))", ids);
    rows += await del("DELETE FROM submissions WHERE conversation_id IN (SELECT value FROM json_each(?))", ids);
    rows += await del("DELETE FROM tasks WHERE conversation_id IN (SELECT value FROM json_each(?))", ids);
    rows += await del("DELETE FROM conversations WHERE id IN (SELECT value FROM json_each(?))", ids);
    rows += await del("DELETE FROM record_ids WHERE id IN (SELECT value FROM json_each(?))", [...new Set([...ids, ...tasks, ...entries, ...subs, ...docs])]);
    return { purged: [...absent, ...going], kept: [...kept], conversations: ids, rows };
  });
}

/** The file's size, its free pages and what the disk has free (a read-only look: the server may be running). */
export type DbStats = { fileBytes: number; freeBytes: number; availableBytes?: number; needBytes: number; large: boolean };
async function statsOf(db: NodeSqliteDatabase, dbPath: string): Promise<DbStats> {
  const ps = Number((await db.get<{ page_size?: number }>("PRAGMA page_size"))?.page_size ?? 0);
  const fl = Number((await db.get<{ freelist_count?: number }>("PRAGMA freelist_count"))?.freelist_count ?? 0);
  const fileBytes = diskBytes(dbPath), freeBytes = ps * fl;
  const availableBytes = freeDiskBytes(dirname(dbPath));
  return { fileBytes, freeBytes, ...(availableBytes !== undefined ? { availableBytes } : {}), needBytes: compactNeeds(fileBytes, freeBytes), large: fileBytes > AUTO_COMPACT_MAX };
}
/** (Settings > Clean up, Stage 9.5g3) The database's size and free pages now. Undefined without a database. */
export async function databaseStats(dbPath: string): Promise<DbStats | undefined> {
  if (!existsSync(dbPath)) return undefined;
  const db = await openNodeSqliteDatabase(dbPath, { mode: "read-only" });
  try { return await statsOf(db, dbPath); } finally { await db.close().catch(() => {}); }
}
/** Why a VACUUM should not run now (not enough room by the database or in the temp folder), or undefined. */
function compactRoom(s: DbStats): string | undefined {
  if (s.availableBytes !== undefined && s.availableBytes < s.needBytes) return `not enough free disk (about ${mb(s.needBytes)} needed, ${mb(s.availableBytes)} free)`;
  const tmp = freeDiskBytes(tmpdir()), tmpNeed = Math.max(0, s.fileBytes - s.freeBytes) + 32 * MiB;
  if (tmp !== undefined && tmp < tmpNeed) return `not enough free space in ${tmpdir()} (about ${mb(tmpNeed)} needed, ${mb(tmp)} free)`;
  return undefined;
}
/** (Settings > Clean up, Stage 9.5g3) Asks for a VACUUM at the next start, whatever the size (the server restarts for it). */
export function requestCompact(dataDir: string, now = Date.now()): void { writeJson(join(dataDir, COMPACT_FILE), { v: 1, at: now }); }
/** (Settings > Clean up, Stage 9.5g3) A purge that took the server down is tried again at the next start. */
export function retryPurge(dataDir: string): boolean { const f = join(dataDir, FAILED_FILE); if (!existsSync(f)) return false; rmSync(f, { force: true }); return true; }
/** (Settings > Clean up, Stage 9.5g3) What waits and what the last purge did. */
export function purgeStatus(dataDir: string) {
  const plan = readPlan(join(dataDir, PLAN_FILE));
  const note = readJson(join(dataDir, BACKUP_NOTE));
  return {
    waiting: plan ? Object.keys(plan.sessions).length : 0,
    failed: existsSync(join(dataDir, FAILED_FILE)),
    compactAsked: existsSync(join(dataDir, COMPACT_FILE)),
    ...(readLast(dataDir) ? { last: readLast(dataDir) } : {}),
    ...(typeof note?.at === "number" ? { backup: { at: note.at, kept: existsSync(join(dataDir, BACKUP_FILE)) } } : {}),
  };
}

/** The first purge's backup, removed once BACKUP_DAYS passed. */
function expireBackup(dataDir: string, now: number, log: (l: string) => void): void {
  const note = readJson(join(dataDir, BACKUP_NOTE)), file = join(dataDir, BACKUP_FILE);
  if (typeof note?.at === "number" && now >= note.at + BACKUP_DAYS * DAY && existsSync(file)) {
    rmSync(file, { force: true });
    log(`purge: removed the database's backup from before the first purge (${BACKUP_DAYS} days old)`);
  }
}

export type StartupPurgeOptions = { dbPath: string; dataDir: string; log: (line: string) => void; now?: number };

/**
 * At a start, before the Harness opens: the plan's rows go (and the file is compacted when it pays or was asked).
 * Never throws; undefined when there was nothing to do.
 */
export async function startupPurge(o: StartupPurgeOptions): Promise<PurgeLast | undefined> {
  const { dbPath, dataDir, log } = o;
  const now = o.now ?? Date.now();
  const planFile = join(dataDir, PLAN_FILE), running = join(dataDir, RUNNING_FILE), failed = join(dataDir, FAILED_FILE), askFile = join(dataDir, COMPACT_FILE);
  try { expireBackup(dataDir, now, log); } catch {}
  if (existsSync(running)) {
    try { renameSync(running, failed); } catch {}
    log("purge failed: the last try stopped the server before it ended; the database was left as it was (rows wait until it is tried again in Settings > Clean up)");
    return undefined;
  }
  if (existsSync(failed)) { log("purge waits: the last try stopped the server (Settings > Clean up tries it again)"); return undefined; }
  const asked = existsSync(askFile);
  if (!existsSync(planFile) && !asked) return undefined;
  const plan = readPlan(planFile);
  if (!existsSync(dbPath)) { rmSync(planFile, { force: true }); rmSync(askFile, { force: true }); return undefined; }
  const t0 = performance.now();
  // (marked before any work: a crash in it leaves this name, and the next start does not try again by itself)
  try { writeJson(running, plan ?? { v: 1, at: now, nextSeq: 0, sessions: {} }); rmSync(planFile, { force: true }); rmSync(askFile, { force: true }); } catch (e) {
    log(`purge skipped: ${errLine(e)}`);
    return undefined;
  }
  const before = diskBytes(dbPath);
  const last: PurgeLast = { v: 1, at: now, ms: 0, purged: [], kept: [], rows: 0, before, after: before, synced: true };
  const waitAgain = () => { if (plan) { try { renameSync(running, planFile); } catch {} } else rmSync(running, { force: true }); };
  let db: NodeSqliteDatabase | undefined;
  try {
    db = await openNodeSqliteDatabase(dbPath);
    const groups = plan?.sessions ?? {};
    const n = Object.keys(groups).length;
    if (n) {
      const pin = await pinProblem(db);
      if (pin) {
        waitAgain();
        log(`purge skipped: ${pin}; ${n} session(s) wait`);
        return done({ ...last, skipped: "version" });
      }
      if ((await nextSeqOf(db)) < plan!.nextSeq) {
        rmSync(running, { force: true });
        log("purge skipped: the database is older than its plan (restored from a backup?); the plan is made again");
        return done({ ...last, skipped: "older" });
      }
      // the first purge ever: one backup first (when the disk has room for it)
      if (!existsSync(join(dataDir, BACKUP_NOTE))) {
        const s = await statsOf(db, dbPath);
        const need = s.fileBytes + 32 * MiB;
        if (s.availableBytes !== undefined && s.availableBytes < need) {
          waitAgain();
          log(`purge skipped: not enough free disk for the backup before the first purge (about ${mb(need)} needed, ${mb(s.availableBytes)} free); ${n} session(s) wait`);
          return done({ ...last, skipped: "backup" });
        }
        const file = join(dataDir, BACKUP_FILE);
        rmSync(file, { force: true });
        await db.run("VACUUM INTO ?", file);
        writeJson(join(dataDir, BACKUP_NOTE), { v: 1, at: now });
        last.backup = true;
        log(`purge: the database was backed up to data/${BACKUP_FILE} first (kept ${BACKUP_DAYS} days)`);
      }
      const r = await purgeRows(db, groups);
      Object.assign(last, { purged: r.purged, kept: r.kept, rows: r.rows, synced: !r.purged.length && !r.kept.length });
      if (r.rows) await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    }
    // compacting: asked, or this purge freed enough of a database small enough
    const s = await statsOf(db, dbPath);
    const min = process.env.PIAYN_STUB && process.env.PIAYN_PURGE_COMPACT_MIN !== undefined ? Number(process.env.PIAYN_PURGE_COMPACT_MIN) : AUTO_COMPACT_FREE;
    const pays = last.rows > 0 && !s.large && s.freeBytes > 0 && (s.freeBytes >= min || s.freeBytes >= s.fileBytes * COMPACT_SHARE);
    if (asked || pays) {
      const room = compactRoom(s);
      if (room) { last.compactSkipped = room; log(`purge: not compacted: ${room}; the free space is used again by itself`); }
      else {
        // (its own failure, SQLITE_FULL say, leaves the file as it was and the purge done)
        try {
          await db.exec("VACUUM");
          await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          last.compacted = true;
        } catch (e) {
          last.compactSkipped = errLine(e, 300);
          log(`purge: not compacted: ${last.compactSkipped}`);
        }
      }
    }
    rmSync(running, { force: true });
  } catch (e) {
    rmSync(running, { force: true });
    last.error = errLine(e, 300);
    log(`purge failed: ${last.error}; the database was left as it was`);
  } finally {
    await db?.close().catch(() => {});
  }
  return done(last);

  function done(l: PurgeLast): PurgeLast {
    l.after = diskBytes(dbPath);
    l.ms = Math.round(performance.now() - t0);
    try { writeLast(dataDir, l); } catch {}
    if (!l.skipped && !l.error && (l.purged.length || l.kept.length || l.compacted)) {
      log(`purge: ${l.purged.length} session(s), ${l.rows} rows, ${l.kept.length} kept (fork or busy), ${mb(l.before)} -> ${mb(l.after)}${l.compacted ? ", compacted" : ""} (in ${(l.ms / 1000).toFixed(1)} s)`);
    }
    return l;
  }
}
