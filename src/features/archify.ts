/**
 * The session's Archify folder (Stage 3.8p, D156: artifacts must not outlive their session; Stage 3.9m, D175: on the
 * server, not in the project): Archify (src/archify.ts, the built-in skill) keeps each session's diagrams in
 * $PIAYN_HOME/data/archify/<session id>/, and the folder goes when the session is deleted, so no orphan files are left
 * and nothing lands in the project folder (a local project's or an SSH host's alike: the user's decision 2026-10-26,
 * "a session's things are stored and drawn on the server's PC").
 *
 *  - `jail(conversationId)` (agent.ts AgentOptions.archifyJail, used by the archify tool, src/archify-tool.ts, and design
 *    mode's restore and label edits) makes the folder (700, on the host: every parent is the server's own) and answers
 *    it with two things (Stage 6.3g, D349: on the host; until then a sandbox of its own, a ProjectRunners entry whose
 *    only read-write folder was this one, no network):
 *    - `write(name, file, text)`: a request's candidate, written by the server (writeRequestFile: the request's folder
 *      never through a link, the file made O_CREAT|O_EXCL|O_NOFOLLOW under a new name and renamed over the old one, so
 *      a link left there is replaced, never followed);
 *    - `archify(args)`: Archify's CLI (its package's bin/archify.mjs, from its host folder) with the server's bun, in the
 *      folder, through src/host-launch.ts hostRun (its own process group, killed on its time limit, an abort and when
 *      it ends; the lifeline ends it with the server, Stage 10.5e), with archifyRunEnv as its whole environment: HOME
 *      homes/archify-<id>, a TMPDIR of its own for each run (piayn-host-archify-XXXXXX in the system's temporary
 *      folder, 700; removed after), the update check off, no browser (Stage 10.5h, D521: ARCHIFY_CHROME "", the
 *      geometry checks only). A repository
 *      the call names (--repo-root) is read where it is (Archify's own code reads it).
 *  - `viewTarget(conversationId, path)`: the viewer's target (src/view.ts) for an absolute path inside the session's
 *    folder (the card's Preview, a Markdown link to the artifact): the server's file helpers read it (Stage 6.4b,
 *    D351: ProjectRunners.fs, on this computer; until then the bwrap helpers of an entry `archify-<session id>`),
 *    confined to the folder by realpath; undefined for any other path (the project's viewer as before).
 *  - a deleted session's folder is removed (rm on the host: rmSync never follows a link inside), with its HOME;
 *    archiving keeps it. The folders Stage 3.8p made inside projects (<root>/.piayn/archify/<id>) are still removed
 *    with their session (`rm -rf` in that project's folder, its run()). The
 *    session's uploads are kept on purpose (agent.ts): those are the user's files, these are Archify's working copies.
 */
import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { onSessionDeleted } from "../agent.ts";
import { archifyReal, archifyRunEnv } from "../archify.ts";
import { NO_ENV_FILE } from "../bun-env.ts";
import { hostRun, type HostRunResult } from "../host-launch.ts";
import { maskAll, maskClip } from "../mask.ts";
import { localLocate, run as projectRun, type ProjectRunners } from "../project-runner.ts";
import type { ProjectStore } from "../projects.ts";
import type { ViewTarget } from "../view.ts";
import type { Log } from "./route.ts";

/** The parent of every session's folder, relative to $PIAYN_HOME/data. */
export const ARCHIFY_DATA = "archify";
/** The folder Stage 3.8p made per session inside a project (removed with its session; nothing makes it any more). */
export const LEGACY_FOLDERS = join(".piayn", "archify");
/** The homes/ folder of a session's Archify runs (a project id never has a "-"). */
export const archifyHomeId = (conversationId: string) => `archify-${Number(conversationId)}`;

/** An Archify run's limits (src/archify-tool.ts runFinalize). */
export type ArchifyRunOptions = { timeoutMs?: number; maxBytes?: number; signal?: AbortSignal };
/** A session's folder, its candidates' writer and Archify's CLI there (src/archify-tool.ts). */
export type ArchifyJail = {
  dir: string;
  /** Request `name`'s file `file` (writeRequestFile); undefined, or what went wrong (an error code, never a path). */
  write: (name: string, file: string, text: string) => Promise<string | undefined>;
  /** bin/archify.mjs `args` in the folder, on the host (see the head of this file). Rejects when it cannot start. */
  archify: (args: readonly string[], o?: ArchifyRunOptions) => Promise<HostRunResult>;
};

/** Whether `path`'s real path is inside `root`'s (both resolved; false when either is gone). */
const insideReal = (path: string, root: string) => {
  try { const p = realpathSync(path), r = realpathSync(root); return p.startsWith(r.endsWith(sep) ? r : r + sep); } catch { return false; }
};

/** A request's folder name (src/archify-tool.ts NAME) and the files written in it. */
const REQUEST = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const REQUEST_FILES = new Set(["candidate.json", "candidate.archify.md"]);
/**
 * Writes `text` as `<dir>/<name>/<file>` on the host (Stage 6.3g): `dir` and the request's folder (made 700 when
 * missing) must be folders, not links; the bytes go to a new file of a random name there (O_CREAT|O_EXCL|O_NOFOLLOW,
 * 600), renamed over `file` (a link or a file there is replaced, never followed). undefined, or a short reason.
 */
export function writeRequestFile(dir: string, name: string, file: string, text: string): string | undefined {
  if (!REQUEST.test(name) || name.includes("..") || !REQUEST_FILES.has(file)) return "not a request's file";
  const folder = join(dir, name), tmp = join(folder, `.${file}.${randomBytes(6).toString("hex")}`);
  const isFolder = (p: string) => { try { const st = lstatSync(p); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };
  let fd: number | undefined;
  try {
    if (!isFolder(dir)) return "the session's folder is not a folder";
    try { mkdirSync(folder, { mode: 0o700 }); } catch (e: any) { if (e?.code !== "EEXIST") throw e; }
    if (!isFolder(folder)) return "the request's folder is not a folder";
    fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const buf = Buffer.from(text, "utf8");
    for (let off = 0; off < buf.length;) off += writeSync(fd, buf, off, buf.length - off);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, join(folder, file));
    return undefined;
  } catch (e: any) {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
    rmSync(tmp, { force: true });
    return `could not write (${typeof e?.code === "string" && /^E[A-Z]+$/.test(e.code) ? e.code : "error"})`;
  }
}

export function archifyFolders(deps: { dataDir: string; homesDir: string; transpilerCache: string; pgids: string; projects: ProjectStore; runners: ProjectRunners; log: Log }) {
  const top = join(deps.dataDir, ARCHIFY_DATA);
  const folderOf = (conversationId: string) => join(top, String(Number(conversationId)));

  onSessionDeleted(async (cid) => {
    const id = archifyHomeId(cid), dir = folderOf(cid);
    try {
      if (existsSync(dir)) { rmSync(dir, { recursive: true, force: true }); deps.log(`archify folder of session ${cid} removed (session deleted)`); }
      rmSync(join(deps.homesDir, id), { recursive: true, force: true });
      // (Stage 10.5n) the design check's HOME of a version before 10.5h (it ran on the server then; nothing makes it
      // now): an upgraded $PIAYN_HOME still has one for each session checked before, removed with it as it was
      rmSync(join(deps.homesDir, `design-${Number(cid)}`), { recursive: true, force: true });
    } catch (e: any) { deps.log(`archify folder of session ${cid}: ${maskAll(String(e?.message ?? e))}`); }
    // Stage 3.8p's folders inside the projects
    for (const p of deps.projects.list()) {
      const old = join(p.path, LEGACY_FOLDERS, String(Number(cid)));
      try { lstatSync(old); } catch { continue; } // (only whether to run the removal; rm runs in the project's folder)
      // (Stage 6.4i, D351) only a folder inside the project by real path: a .piayn link a cloned repository holds would
      // turn rm toward another folder of this computer (in the sandbox it pointed nowhere the rm could reach)
      if (!insideReal(old, p.path)) { deps.log(`archify folder of session ${cid} in a project: left (not inside the project by its real path)`); continue; }
      try {
        const r = await projectRun(deps.runners.get(p), ["rm", "-rf", "--", old], { timeoutMs: 60_000 });
        if (r.code !== 0) deps.log(`archify folder of session ${cid} in a project: rm failed: ${maskClip(r.stderr, 300)}`);
      } catch (e: any) { deps.log(`archify folder of session ${cid} in a project: ${maskAll(String(e?.message ?? e))}`); }
    }
  }, { final: true }); // (Stage 9.5g1) once the deleted session is finished, not while it is in the trash

  /** Archify's CLI for a session (see the head of this file). */
  const archify = async (conversationId: string, dir: string, args: readonly string[], o: ArchifyRunOptions): Promise<HostRunResult> => {
    const pkg = archifyReal();
    if (!pkg) throw new Error("Archify's package is not there");
    const home = join(deps.homesDir, archifyHomeId(conversationId));
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const tmp = mkdtempSync(join(tmpdir(), "piayn-host-archify-"));
    try {
      return await hostRun({
        // (Stage 7.4g, D386: no .env of the session's folder, which could fill ARCHIFY_CHROME)
        argv: [process.execPath, NO_ENV_FILE, join(pkg, "bin", "archify.mjs"), ...args], env: archifyRunEnv(home, tmp, deps.transpilerCache), cwd: dir,
        pgids: deps.pgids, tag: "archify", timeoutMs: o.timeoutMs ?? 60_000, maxBytes: o.maxBytes ?? 1024 * 1024, ...(o.signal ? { signal: o.signal } : {}),
      });
    } finally { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
  };

  return {
    folderOf,
    async jail(conversationId: string): Promise<ArchifyJail | undefined> {
      if (!/^\d+$/.test(String(conversationId))) return undefined;
      const dir = folderOf(conversationId);
      try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e: any) { deps.log(`archify folder of session ${conversationId}: ${maskAll(String(e?.message ?? e))}`); return undefined; }
      return {
        dir,
        write: async (name, file, text) => writeRequestFile(dir, name, file, text),
        archify: (args, o = {}) => archify(conversationId, dir, args, o),
      };
    },
    viewTarget(conversationId: string, path: unknown): ViewTarget | undefined {
      if (!/^\d+$/.test(String(conversationId)) || typeof path !== "string" || !isAbsolute(path) || path.includes("\0")) return undefined;
      const dir = folderOf(conversationId), rel = relative(dir, resolve(path));
      if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
      return { runner: { fs: deps.runners.fs, locate: (o) => localLocate(dir, o) }, root: dir };
    },
  };
}
