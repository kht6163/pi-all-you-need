/**
 * The session's Archify folder (Stage 3.8p, D156: artifacts must not outlive their session; Stage 3.9m, D175: on the
 * server, not in the project): Archify (src/archify.ts, the built-in skill) keeps each session's diagrams in
 * $PIAYN_HOME/data/archify/<session id>/, and the folder goes when the session is deleted, so no orphan files are left
 * and nothing lands in the project folder (a local project's or an SSH host's alike: the user's decision 2026-10-26,
 * "a session's things are stored and drawn on the server's PC").
 *
 *  - `jail(conversationId)` (agent.ts AgentOptions.archifyJail, used by the archify tool, src/archify-tool.ts) makes the
 *    folder (700, on the host: every parent is the server's own) and answers it with a run() in a sandbox of its own: a
 *    ProjectSandboxes entry `archify-<session id>` whose only read-write folder is this one (its scratch HOME is
 *    homes/archify-<id>), no network; the project's sandbox never sees the folder and this one never sees the project
 *    (only a repository the call names, bound read-only for Archify's evidence check: RunOptions.readOnly).
 *  - `viewTarget(conversationId, path)`: the viewer's target (src/view.ts) for an absolute path inside the session's
 *    folder (the card's Preview, a Markdown link to the artifact): that sandbox's helpers read it, confined to the
 *    folder by realpath; undefined for any other path (the project's viewer as before).
 *  - a deleted session's folder is removed (its sandbox released first, then rm on the host: rmSync never follows a
 *    link inside), with its scratch HOME; archiving keeps it. The folders Stage 3.8p made inside projects
 *    (<root>/.piayn/archify/<id>) are still removed with their session (`rm -rf` in that project's sandbox). The
 *    session's uploads are kept on purpose (agent.ts): those are the user's files, these are Archify's working copies.
 */
import { existsSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { onSessionDeleted } from "../agent.ts";
import { maskAll, maskClip } from "../mask.ts";
import { run as sandboxRun, type ProjectSandbox, type ProjectSandboxes, type RunOptions, type RunResult } from "../project-sandbox.ts";
import type { ProjectStore } from "../projects.ts";
import type { ViewTarget } from "../view.ts";
import type { Log } from "./route.ts";

/** The parent of every session's folder, relative to $PIAYN_HOME/data. */
export const ARCHIFY_DATA = "archify";
/** The folder Stage 3.8p made per session inside a project (removed with its session; nothing makes it any more). */
export const LEGACY_FOLDERS = join(".piayn", "archify");
/** The sandbox id of a session's folder (a project id never has a "-"). */
export const archifySandboxId = (conversationId: string) => `archify-${Number(conversationId)}`;

/** A session's folder and the run() of its own sandbox (src/archify-tool.ts). */
export type ArchifyJail = { dir: string; run: (argv: readonly string[], o?: Omit<RunOptions, "cwd" | "net" | "stdoutTo">) => Promise<RunResult> };

export function archifyFolders(deps: { dataDir: string; homesDir: string; projects: ProjectStore; sandboxes: ProjectSandboxes; log: Log }) {
  const top = join(deps.dataDir, ARCHIFY_DATA);
  const folderOf = (conversationId: string) => join(top, String(Number(conversationId)));
  const sandboxOf = (conversationId: string): ProjectSandbox => deps.sandboxes.get({ id: archifySandboxId(conversationId), path: folderOf(conversationId) });

  onSessionDeleted(async (cid) => {
    const id = archifySandboxId(cid), dir = folderOf(cid);
    deps.sandboxes.release(id);
    try {
      if (existsSync(dir)) { rmSync(dir, { recursive: true, force: true }); deps.log(`archify folder of session ${cid} removed (session deleted)`); }
      rmSync(join(deps.homesDir, id), { recursive: true, force: true });
    } catch (e: any) { deps.log(`archify folder of session ${cid}: ${maskAll(String(e?.message ?? e))}`); }
    // Stage 3.8p's folders inside the projects
    for (const p of deps.projects.list()) {
      const old = join(p.path, LEGACY_FOLDERS, String(Number(cid)));
      try { lstatSync(old); } catch { continue; } // (only whether to start a sandbox; the removal itself runs inside it)
      try {
        const r = await sandboxRun(deps.sandboxes.get(p), ["rm", "-rf", "--", old], { timeoutMs: 60_000 });
        if (r.code !== 0) deps.log(`archify folder of session ${cid} in a project: rm failed: ${maskClip(r.stderr, 300)}`);
      } catch (e: any) { deps.log(`archify folder of session ${cid} in a project: ${maskAll(String(e?.message ?? e))}`); }
    }
  });

  return {
    folderOf,
    async jail(conversationId: string): Promise<ArchifyJail | undefined> {
      if (!/^\d+$/.test(String(conversationId))) return undefined;
      const dir = folderOf(conversationId);
      try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e: any) { deps.log(`archify folder of session ${conversationId}: ${maskAll(String(e?.message ?? e))}`); return undefined; }
      return { dir, run: (argv, o = {}) => sandboxRun(sandboxOf(conversationId), argv, { ...o, cwd: dir }) };
    },
    viewTarget(conversationId: string, path: unknown): ViewTarget | undefined {
      if (!/^\d+$/.test(String(conversationId)) || typeof path !== "string" || !isAbsolute(path) || path.includes("\0")) return undefined;
      const dir = folderOf(conversationId), rel = relative(dir, resolve(path));
      if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
      return { sb: sandboxOf(conversationId), root: dir };
    },
  };
}
