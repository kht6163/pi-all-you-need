/**
 * Which SYSTEM.md and APPEND_SYSTEM.md are in use (Stage 11.1l; D564's files, src/system-files.ts). Settings > General
 * (the global ones) and Settings > Projects (each project's) show them read-only.
 *
 * - GET /api/system-files[?project=<id>] -> 200 {enabled, project?, system: {scope, path, truncated} | null, append: …}
 *   (src/shared/system-files.ts): per name the project's <root>/.piayn/ file (an SSH project's: its host's, read by its
 *   helper as the prompt reads it) else $PIAYN_HOME's; without a project the global ones. Where and whether cut only,
 *   never the text. The switch off: enabled false, both null. Masked.
 * 404 no_such_project (also a value that is not a project id), 405 for other methods.
 */
import { maskDeep } from "../mask.ts";
import { PROJECT_ID, type Project } from "../projects.ts";
import { refuse, Refusal, refusalReply } from "../refusal.ts";
import type { SystemFileRow, SystemFilesAnswer } from "../shared/system-files.ts";
import { pickSystemFiles, SYSTEM_KINDS, type SystemFile, type SystemFiles, type SystemFilesSource } from "../system-files.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export type SystemFileRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  projects: { get(id: string): Project | undefined };
  files: SystemFilesSource;
  /** whether the switch "system-files" is on */
  enabled: () => boolean;
  /** an SSH project's own files on its host (src/ssh/remote-files.ts system), or undefined when there is no SSH side */
  remote: (p: Project) => Promise<SystemFiles> | undefined;
};

const row = (f: SystemFile | undefined): SystemFileRow | null => (f ? { scope: f.scope, path: f.path, truncated: f.truncated } : null);

/** The answer for `p` (undefined: the global ones). */
export async function systemFilesAnswer(p: Project | undefined, d: Pick<SystemFileRouteDeps, "files" | "enabled" | "remote" | "log">): Promise<SystemFilesAnswer> {
  const at = p ? { project: p.id } : {};
  if (!d.enabled()) return { enabled: false, ...at, system: null, append: null };
  let use: SystemFiles;
  if (!p) use = d.files.forRoot(undefined);
  else if (p.host) {
    let own: SystemFiles = {};
    try { own = (await d.remote(p)) ?? {}; } catch (e: any) { d.log(`system files of ${p.id}: ${String(e?.message ?? e)}`); }
    use = pickSystemFiles(own, d.files.global());
  } else use = d.files.forRoot(p.path);
  const out: SystemFilesAnswer = { enabled: true, ...at, system: null, append: null };
  for (const k of SYSTEM_KINDS) out[k] = row(use[k]);
  return out;
}

export function registerSystemFileRoutes(d: SystemFileRouteDeps): void {
  const { route, json, projects } = d;
  route("/api/system-files", {}, async ({ req, url }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    const v = url.searchParams.get("project");
    let p: Project | undefined;
    if (v) {
      p = PROJECT_ID.test(v) ? projects.get(v) : undefined;
      if (!p) return json(...refusalReply(refuse(Refusal, "no_such_project", "no such project", { status: 404 }), "none"));
    }
    return json(200, maskDeep(await systemFilesAnswer(p, d)));
  });
}
