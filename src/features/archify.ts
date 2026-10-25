/**
 * The session's Archify folder (Stage 3.8p, D156, user decision: artifacts must not outlive their session): Archify
 * (src/archify.ts, the built-in skill) keeps each session's diagrams in <project root>/.piayn/archify/<session id>/, and
 * the folder goes when the session is deleted, so no orphan files are left.
 *
 *  - `ensure(conversationId, root)` (agent.ts AgentOptions.archifyFolder, used by the archify tool, src/archify-tool.ts:
 *    Stage 3.8r, D158 — the tool alone knows the path; no prompt section names it, so the system prompt stays the same
 *    for every session of a project) makes the folder in the project's sandbox (mkdir; never on the host: the agent
 *    may have made a link of .piayn) together with .piayn/archify/.gitignore holding "*" (git status lists none of it,
 *    in a repository with or without .piayn excluded), and answers its path; once per session and root (a folder
 *    removed by hand is made again only after a restart, or by the tool's own writes). undefined when the root is no
 *    project's.
 *  - a deleted session's folder is removed in every project that has one (`rm -rf` in that project's sandbox: a link
 *    planted inside points nowhere outside it); archiving keeps it. The session's uploads are kept on purpose (agent.ts):
 *    those are the user's files, these are Archify's working copies.
 * The folder is inside the project root, so the file tools, the sandbox and the viewer (and its HTML preview) reach it
 * as they are: no new mount, no new confinement rule.
 */
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { onSessionDeleted } from "../agent.ts";
import { maskAll } from "../mask.ts";
import { run as sandboxRun, type ProjectSandboxes } from "../project-sandbox.ts";
import type { ProjectStore } from "../projects.ts";
import type { Log } from "./route.ts";

/** The parent of every session's folder, relative to the project root. */
export const ARCHIFY_FOLDERS = join(".piayn", "archify");
/** A session's folder in the project at `root`. */
export const archifyFolderOf = (root: string, conversationId: string) => join(root, ARCHIFY_FOLDERS, String(Number(conversationId)));

const realOf = (p: string) => { try { return realpathSync(p); } catch { return undefined; } };

export function archifyFolders(deps: { projects: ProjectStore; sandboxes: ProjectSandboxes; log: Log }) {
  const made = new Set<string>();
  const projectAt = (root: string) => { const r = realOf(root); return r ? deps.projects.list().find((p) => realOf(p.path) === r) : undefined; };

  onSessionDeleted(async (cid) => {
    for (const p of deps.projects.list()) {
      const dir = archifyFolderOf(p.path, cid);
      try { lstatSync(dir); } catch { continue; } // (only whether to start a sandbox; the removal itself runs inside it)
      try {
        const r = await sandboxRun(deps.sandboxes.get(p), ["rm", "-rf", "--", dir], { timeoutMs: 60_000 });
        if (r.code !== 0) deps.log(`archify folder of session ${cid}: rm failed: ${maskAll(r.stderr.slice(0, 300))}`);
        else deps.log(`archify folder of session ${cid} removed (session deleted)`);
      } catch (e: any) { deps.log(`archify folder of session ${cid}: ${maskAll(String(e?.message ?? e))}`); }
      for (const k of made) if (k.endsWith(`\0${Number(cid)}`)) made.delete(k);
    }
  });

  return {
    async ensure(conversationId: string, root: string): Promise<string | undefined> {
      if (!/^\d+$/.test(String(conversationId))) return undefined;
      const p = projectAt(root);
      if (!p) return undefined;
      const dir = archifyFolderOf(p.path, conversationId), key = `${p.path}\0${Number(conversationId)}`;
      if (made.has(key)) return dir;
      const script = 'd=$1; mkdir -p -- "$d" || exit 1; g=${d%/*}/.gitignore; [ -e "$g" ] || [ -L "$g" ] || printf "*\\n" > "$g"';
      try {
        const r = await sandboxRun(deps.sandboxes.get(p), ["/bin/bash", "-c", script, "piayn-archify", dir], { timeoutMs: 30_000 });
        if (r.code !== 0) { deps.log(`archify folder of session ${conversationId}: ${maskAll(r.stderr.slice(0, 300))}`); return undefined; }
      } catch (e: any) { deps.log(`archify folder of session ${conversationId}: ${maskAll(String(e?.message ?? e))}`); return undefined; }
      made.add(key);
      return dir;
    },
  };
}
