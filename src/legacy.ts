// The old default project (기본 프로젝트, $PIAYN_HOME/workspace) is gone (Stage 2.1i): every session is created in a
// project the user added. Sessions of the old default project store no projectId (or "default"). At startup, before
// the server answers and before any tool environment is built (AgentOptions.ready), migrateLegacyDefault gives them a
// normal project:
// - A project already marked `legacy:"default"` in projects.json: nothing to do (no scan; a second start is a no-op).
// - Else one scan of every conversation (like countByProject) counts the non-deleted sessions of the old default
//   project, active and archived. None: no project is created or written; (Stage 5.3f) the newest conversation looked
//   at is recorded in data/legacy-scan.json (LEGACY_SCAN_FILE, {v:1, noneThrough:<id>}), and the next start's scan stops
//   at it: only conversations made since are looked at (ids only grow; one an older binary made later is still found).
//   Before it, every start of a server without such sessions read every conversation's meta again before it answered
//   (6000 of them: about 130 ms more to listen). A mark that cannot be read counts as none (a full scan); one that
//   cannot be written is logged.
// - Else ProjectStore.adoptLegacy(folder): ONE atomic write of projects.json that adds the folder as a normal project
//   marked legacy (or marks the existing project with that realpath). The sessions themselves are NOT rewritten: the
//   mark is the mapping (agent.ts projectOf: no projectId / "default" -> the legacy project). A crash before the write
//   leaves everything as it was (the next start migrates); after it, the migration is done.
// - The folder: the folder the newest such session recorded as its cwd (where the old default project was: PIAYN_WORKSPACE
//   when it was set, else $PIAYN_HOME/workspace) when that is an absolute path and still a directory. It wins over an
//   existing $PIAYN_HOME/workspace: older `init` / `token` / `import-pi-auth` runs without PIAYN_WORKSPACE created that
//   folder empty even when `serve` used another one. Else (a moved home: the recorded folder is gone)
//   $PIAYN_HOME/workspace, even when it does not exist (the project is then listed unavailable, project_missing, and
//   its sessions still show up). Only the newest session's cwd is used (one snapshot); older sessions of the same old
//   default project recorded the same folder unless PIAYN_WORKSPACE was changed in between.
// - projects.json unreadable: skipped (logged); nothing is written over that file. The sessions then belong to no
//   project (listed in a stand-in group, tools refused) until it is fixed and the server restarts.
// After the migration the project is an ordinary one: rename, recolor, delete (with its sessions; the mark goes with
// the entry, so sessions an older binary creates later are migrated again on the next start).
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { writeFileAtomic } from "./home.ts";
import { AgentDoc } from "@earendil-works/pi-durable";
import { context, isLegacySession, SessionMeta, type Agent } from "./agent.ts";
import type { ProjectStore } from "./projects.ts";

export type LegacyMigration = {
  /** The legacy project's id (absent: there is none). */
  id?: string;
  /** A project was added (false: an existing one was marked, or it was already done). */
  created: boolean;
  /** "done": already migrated earlier (no scan); "none": no session of the old default project; "unreadable". */
  skipped?: "done" | "none" | "unreadable" | "failed";
  folder?: string;
  /** Sessions of the old default project found by the scan. */
  sessions: { active: number; archived: number };
  /** (Stage 5.3f) Session metas the scan read (0: no scan, or nothing new since the recorded one). */
  scanned?: number;
};

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** (Stage 5.3f) The file in the data folder recording how far a scan found none (see the header). */
export const LEGACY_SCAN_FILE = "legacy-scan.json";
/** The recorded conversation id (0: none, or a file that is not one). */
function readMark(file: string): number {
  try { const n = JSON.parse(readFileSync(file, "utf8"))?.noneThrough; return Number.isSafeInteger(n) && n > 0 ? n : 0; } catch { return 0; }
}

/**
 * See the header. `folder`: $PIAYN_HOME/workspace (home.ts paths.legacyWorkspace). `mark`: the LEGACY_SCAN_FILE path
 * (the server's; without it every start scans every conversation). Never throws.
 */
export async function migrateLegacyDefault(agent: Agent, projects: ProjectStore, o: { folder: string; log?: (l: string) => void; mark?: string }): Promise<LegacyMigration> {
  const sessions = { active: 0, archived: 0 };
  const done = projects.legacyId;
  if (done) return { id: done, created: false, skipped: "done", sessions };
  const through = o.mark ? readMark(o.mark) : 0;
  let newest: { id: unknown; at: number } | undefined;
  let top = 0, scanned = 0;
  try {
    let cursor: any;
    scan: for (;;) {
      const c0 = cursor;
      const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200, c0), context);
      for (const c of page.items as any[]) {
        const n = Number(c.id);
        if (n <= through) break scan; // newest first: the rest was looked at by an earlier start
        if (n > top) top = n;
        if (c.owner) continue; // subagent conversations are not sessions
        scanned++;
        const meta: any = await agent.harness.snapshot(SessionMeta, c.id, context);
        if (!meta?.createdAt || meta.deletedAt || !isLegacySession(meta)) continue;
        if (meta.archivedAt) sessions.archived++; else sessions.active++;
        const at = Number(meta.updatedAt) || 0;
        if (!newest || at > newest.at) newest = { id: c.id, at };
      }
      if (!page.next) break;
      cursor = page.next;
    }
  } catch (e: any) {
    o.log?.(`legacy default project: could not scan the sessions (${String(e?.message ?? e)}); not migrated this time`);
    return { created: false, skipped: "failed", sessions };
  }
  if (!newest) {
    if (o.mark && top > through) {
      try { writeFileAtomic(o.mark, `${JSON.stringify({ v: 1, noneThrough: top })}\n`); }
      catch (e: any) { o.log?.(`legacy default project: could not record the scan (${String(e?.message ?? e)}); the next start scans again`); }
    }
    return { created: false, skipped: "none", sessions, scanned };
  }
  if (projects.unreadable) {
    o.log?.(`legacy default project: ${sessions.active + sessions.archived} session(s) belong to it, but projects.json cannot be read; not migrated (they belong to no project until it is fixed)`);
    return { created: false, skipped: "unreadable", sessions };
  }
  let folder = o.folder;
  let cwd: unknown;
  try { cwd = ((await agent.harness.snapshot(AgentDoc as any, newest.id as any, context)) as any)?.cwd; } catch {}
  if (typeof cwd === "string" && isAbsolute(cwd) && isDir(cwd)) folder = cwd;
  try {
    const r = await projects.adoptLegacy(folder);
    const p = projects.get(r.id);
    o.log?.(`legacy default project: ${sessions.active} active and ${sessions.archived} archived session(s) now belong to project ${r.id} (${p?.path ?? folder}${r.created ? ", added" : ", already a project"})`);
    return { id: r.id, created: r.created, folder: p?.path ?? folder, sessions };
  } catch (e: any) {
    o.log?.(`legacy default project: could not record the project (${String(e?.message ?? e)}); not migrated this time`);
    return { created: false, skipped: "failed", sessions };
  }
}
