/**
 * The npx skills CLI's own lock, read only (Stage 11.1d, D562): `<npx-home>/.agents/.skill-lock.json` (the runner gives
 * the CLI no XDG_STATE_HOME, so skills 1.10.1 getSkillLockPath puts it there). The CLI writes it; piayn reads which
 * installed skills are the CLI's and at what commit. The file: opened without following a link (O_NOFOLLOW; a link
 * there is refused — the CLI writes through realpath), a regular file of at most NPX_LOCK_MAX bytes, JSON
 * {version: 3, skills: {<name>: entry}}. Each entry is kept only when its name is a skill name and its fields have their
 * types and bounds (source, sourceType, sourceUrl strings; commit 40 hex; ref, skillPath, hash, dates bounded text
 * without control characters); the others are dropped by name. Nothing here follows the lock's paths.
 */
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

export const NPX_LOCK_MAX = 1 << 20;

export type NpxLockEntry = {
  source: string; sourceType: string; sourceUrl: string;
  ref?: string; commit?: string; skillPath?: string; skillFolderHash?: string; pluginName?: string; installMode?: string;
  installedAt?: string; updatedAt?: string;
};
export type NpxLock = { skills: Record<string, NpxLockEntry> };
export type NpxLockRead = { ok: true; lock: NpxLock; dropped: string[] } | { ok: false; why: "link" | "not_file" | "too_large" | "not_json" | "shape" | "version" | "unreadable" };

const NAME = /^[A-Za-z0-9_][\w.-]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !CONTROL.test(v);
const optText = (v: unknown, max: number) => v === undefined || v === null || text(v, max);

export const npxLockPath = (npxHome: string): string => join(npxHome, ".agents", ".skill-lock.json");

/** One entry with only the known fields, or undefined when one does not check out. */
function entryOf(e: unknown): NpxLockEntry | undefined {
  if (!e || typeof e !== "object" || Array.isArray(e)) return undefined;
  const o = e as Record<string, unknown>;
  if (!text(o.source, 512) || !text(o.sourceType, 32) || !text(o.sourceUrl, 2048)) return undefined;
  if (o.commit !== undefined && o.commit !== null && !(typeof o.commit === "string" && /^[0-9a-f]{40}$/.test(o.commit))) return undefined;
  for (const [k, max] of [["ref", 256], ["skillPath", 1024], ["skillFolderHash", 128], ["pluginName", 128], ["installMode", 32], ["installedAt", 40], ["updatedAt", 40]] as const) if (!optText(o[k], max)) return undefined;
  const out: NpxLockEntry = { source: o.source, sourceType: o.sourceType, sourceUrl: o.sourceUrl };
  for (const k of ["ref", "commit", "skillPath", "skillFolderHash", "pluginName", "installMode", "installedAt", "updatedAt"] as const) if (typeof o[k] === "string") out[k] = o[k] as string;
  return out;
}

/** The CLI's lock under npxHome: missing is an empty lock. */
export function readNpxLock(npxHome: string): NpxLockRead {
  let fd: number;
  try { fd = openSync(npxLockPath(npxHome), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e: any) {
    if (e?.code === "ENOENT") return { ok: true, lock: { skills: Object.create(null) }, dropped: [] };
    return { ok: false, why: e?.code === "ELOOP" ? "link" : "unreadable" };
  }
  let body: string;
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, why: "not_file" };
    if (st.size > NPX_LOCK_MAX) return { ok: false, why: "too_large" };
    const buf = Buffer.alloc(st.size + 1);
    let got = 0;
    for (let r; got < buf.length && (r = readSync(fd, buf, got, buf.length - got, null)) > 0;) got += r;
    if (got > NPX_LOCK_MAX) return { ok: false, why: "too_large" };
    body = buf.subarray(0, got).toString("utf8");
  } catch { return { ok: false, why: "unreadable" }; } finally { closeSync(fd); }
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return { ok: false, why: "not_json" }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, why: "shape" };
  const { version, skills } = raw as Record<string, unknown>;
  if (version !== 3) return { ok: false, why: "version" };
  if (!skills || typeof skills !== "object" || Array.isArray(skills)) return { ok: false, why: "shape" };
  const kept: Record<string, NpxLockEntry> = Object.create(null);
  const dropped: string[] = [];
  for (const name of Object.keys(skills)) {
    const e = NAME.test(name) && !RESERVED.has(name) ? entryOf((skills as Record<string, unknown>)[name]) : undefined;
    if (e) kept[name] = e;
    else dropped.push(name.slice(0, 80));
  }
  return { ok: true, lock: { skills: kept }, dropped };
}
