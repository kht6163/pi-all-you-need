/**
 * piayn's skill lock (Stage 11.1c, D560-D561; design 11.1 §6): $PIAYN_HOME/data/skill-lock.json (600), the skills piayn's
 * git installed into $PIAYN_HOME/skills — where each came from (URL, ref, its folder in the repository), the commit and
 * the files' hashes it wrote, the commits before (history, newest first, at most 5: what a roll back can go to), the
 * last check's finding. Written whole (a temporary file, then rename). A file that does not parse is kept aside
 * (skill-lock.json.bad) and read as empty: the skills stay, shown as local. The npx skills CLI's own lock is not this
 * (Stage 11.1d).
 */
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FileHashes } from "./hash.ts";

export const LOCK_MAX = 4 * 1024 * 1024;
export const HISTORY_MAX = 5;

export type LockedSkill = {
  name: string;
  url: string;
  ref?: string;
  refKind: "head" | "branch" | "tag" | "commit";
  /** Its folder in the repository ("" the root). */
  path: string;
  commit: string;
  hash: string;
  files: FileHashes;
  installedAt: number;
  updatedAt: number;
  history: { commit: string; at: number }[];
  check?: { commit?: string; newerTag?: string; at: number; error?: string };
};
export type SkillLock = { version: 1; autoCheck?: boolean; lastCheck?: number; skills: Record<string, LockedSkill> };

const NAME_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const okEntry = (k: string, e: any): e is LockedSkill => !!e && typeof e === "object" && e.name === k && NAME_RE.test(k) && typeof e.url === "string" && COMMIT_RE.test(e.commit)
  && typeof e.hash === "string" && !!e.files && typeof e.files === "object" && Array.isArray(e.history) && typeof e.path === "string";

export function createSkillLock(dataDir: string, log: (l: string) => void = () => {}) {
  const file = join(dataDir, "skill-lock.json");
  function read(): SkillLock {
    if (!existsSync(file)) return { version: 1, skills: {} };
    try {
      if (statSync(file).size > LOCK_MAX) throw new Error("too large");
      const j = JSON.parse(readFileSync(file, "utf8"));
      if (!j || j.version !== 1 || !j.skills || typeof j.skills !== "object") throw new Error("not a skill lock");
      const skills: Record<string, LockedSkill> = {};
      for (const [k, e] of Object.entries(j.skills)) if (okEntry(k, e)) skills[k] = { ...e, history: e.history.filter((h: any) => h && COMMIT_RE.test(h.commit)).slice(0, HISTORY_MAX) };
      return { version: 1, ...(j.autoCheck === true ? { autoCheck: true } : {}), ...(typeof j.lastCheck === "number" ? { lastCheck: j.lastCheck } : {}), skills };
    } catch (e: any) {
      log(`skills: data/skill-lock.json could not be read (${e?.message ?? e}); kept as skill-lock.json.bad`);
      try { renameSync(file, `${file}.bad`); } catch {}
      return { version: 1, skills: {} };
    }
  }
  function write(l: SkillLock): void {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(l, null, 1)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
  }
  /** Changes the lock with `fn` (read, changed, written). */
  function change<T>(fn: (l: SkillLock) => T): T {
    const l = read();
    const r = fn(l);
    write(l);
    return r;
  }
  return { file, read, write, change };
}
export type SkillLockStore = ReturnType<typeof createSkillLock>;
