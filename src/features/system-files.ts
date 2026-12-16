/**
 * Which SYSTEM.md and APPEND_SYSTEM.md are in use (Stage 11.1l; D564's files, src/system-files.ts). Settings > General
 * (the global ones) and Settings > Projects (each project's) show them; (Stage 12.5h) and edit them.
 *
 * - GET /api/system-files[?project=<id>] -> 200 {enabled, project?, system: {scope, path, truncated} | null, append: …}
 *   (src/shared/system-files.ts): per name the project's <root>/.piayn/ file (an SSH project's: its host's, read by its
 *   helper as the prompt reads it) else $PIAYN_HOME's; without a project the global ones. Where and whether cut only,
 *   never the text. The switch off: enabled false, both null. Masked.
 * 404 no_such_project (also a value that is not a project id), 405 for other methods.
 * (Stage 12.5h, D646) Edited from the web:
 * - GET /api/system-files/file?kind=system|append[&project=<id>] -> 200 EditableSystemFile (src/system-files.ts
 *   readEditable): without a project $PIAYN_HOME's file, with one that project's own <root>/.piayn/ file (also while it
 *   uses the global one; Stage 12.5i, D647: an SSH project's on its host, its helper's systemFile); the masked text, its version, `locked` when it cannot be saved here (a secret in it, too large, not a regular
 *   file). Whether the switch is on does not matter (an edit is kept for when it is on).
 * - PUT the same, body {text, version} (at most 4 × SYSTEM_FILE_MAX + 4 KB) -> 200 the file as GET gives it afterwards;
 *   blank text removes the file. 409 system_file_changed (the version is not the file's now), system_file_secret,
 *   system_file_not_regular; 413 system_file_too_large; 400 system_file_secret_text, bad_system_file (a kind, text or
 *   version that is not one); 500 system_file_io (also an SSH project's helper failing otherwise); an SSH project's host
 *   not reached: its ssh_* refusal (SshError). A PUT passes fetch()'s checks for every write (Origin, JSON, size) as
 *   every other one. (Stage 12.5j) A save or removal sends `event: system-files` {project?, kind} on every stream
 *   (no text, no path): every tab's lines of it ask again, an open editor of it reads it again or says it changed.
 */
import { maskDeep } from "../mask.ts";
import { PROJECT_ID, type Project } from "../projects.ts";
import { isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";
import type { SystemFileRow, SystemFilesAnswer } from "../shared/system-files.ts";
import { join } from "node:path";
import { localSystemFile, pickSystemFiles, PROJECT_SYSTEM_DIR, readEditable, SYSTEM_FILE_MAX, SYSTEM_FILE_NAMES, SYSTEM_KINDS, SystemFileRefused, writeEditable, type SystemFile, type SystemFileIo, type SystemFiles, type SystemFilesSource, type SystemKind } from "../system-files.ts";
import { errLine } from "../mask.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export type SystemFileRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  projects: { get(id: string): Project | undefined };
  files: SystemFilesSource;
  /** whether the switch "system-files" is on */
  enabled: () => boolean;
  /** an SSH project's own files on its host (src/ssh/remote-files.ts system), or undefined when there is no SSH side */
  remote: (p: Project) => Promise<SystemFiles> | undefined;
  /** (Stage 12.5i, D647) an SSH project's file to edit on its host (src/ssh/remote.ts systemFile), or undefined when there is no SSH side */
  remoteFile?: (p: Project, kind: SystemKind) => (SystemFileIo & { path: string }) | undefined;
  /** (Stage 12.5j) an SSE event to every stream (server.ts streams' notify) */
  notify?: (data: string, event: string) => void;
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

/** An SSH project's file calls, a helper failure that is not the host's (not an ssh_* refusal) as system_file_io. */
const remoteIo = (io: SystemFileIo): SystemFileIo => {
  const io500 = (e: unknown): never => {
    if (e instanceof Refusal) throw e;
    throw refuse(SystemFileRefused, "system_file_io", `the host's helper: ${errLine(e, 200)}`, { status: 500 });
  };
  return { read: () => io.read().catch(io500), save: (t, v) => io.save(t, v).catch(io500) };
};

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
  // (Stage 12.5h, D646) one file's text to edit, and its save
  route("/api/system-files/file", {}, async ({ req, url, smallJson }) => {
    if (req.method !== "GET" && req.method !== "PUT") return json(405, { error: "method not allowed" });
    try {
      const kind = url.searchParams.get("kind");
      if (kind !== "system" && kind !== "append") throw refuse(SystemFileRefused, "bad_system_file", "kind is system or append", { status: 400 });
      const v = url.searchParams.get("project");
      const k: SystemKind = kind;
      let where: { io: SystemFileIo; base: { kind: SystemKind; scope: "project" | "global"; path: string }; label: string; project?: string };
      if (v) {
        const p = PROJECT_ID.test(v) ? projects.get(v) : undefined;
        if (!p) throw refuse(Refusal, "no_such_project", "no such project", { status: 404 });
        if (p.host) {
          // (Stage 12.5i, D647) on its host: the checks and the write there (its helper's systemFile)
          const io = d.remoteFile?.(p, k);
          if (!io) throw refuse(SystemFileRefused, "system_file_io", "no SSH side", { status: 500 });
          where = { io: remoteIo(io), base: { kind: k, scope: "project", path: io.path }, label: `project ${p.id}`, project: p.id };
        } else {
          const dir = join(p.path, PROJECT_SYSTEM_DIR);
          where = { io: localSystemFile(dir, p.path, k, false), base: { kind: k, scope: "project", path: join(dir, SYSTEM_FILE_NAMES[k]) }, label: `project ${p.id}`, project: p.id };
        }
      } else {
        const h = d.files.home;
        if (!h) throw refuse(SystemFileRefused, "system_file_not_regular", "no home folder", { status: 409 });
        where = { io: localSystemFile(h, h, k, true), base: { kind: k, scope: "global", path: join(h, SYSTEM_FILE_NAMES[k]) }, label: "global" };
      }
      if (req.method === "GET") return json(200, maskDeep(await readEditable(where.base, where.io)));
      const { body, error } = await smallJson(SYSTEM_FILE_MAX * 4 + 4096);
      if (error) return error;
      if (!isJsonObject(body) || typeof body.text !== "string" || typeof body.version !== "string" || body.version.length > 64) throw refuse(SystemFileRefused, "bad_system_file", "text and version are strings", { status: 400 });
      const out = await writeEditable(where.base, where.io, body.text, body.version);
      d.log(`${SYSTEM_FILE_NAMES[k]} ${out.exists ? "saved" : "removed"} (${where.label}) from the web`);
      // (Stage 12.5j) every tab's lines and open editor of it (web/features/system-files/state.ts)
      d.notify?.(JSON.stringify({ ...(where.project ? { project: where.project } : {}), kind: k }), "system-files");
      return json(200, maskDeep(out));
    } catch (e) {
      if (e instanceof Refusal) return json(...refusalReply(e, "none"));
      throw e;
    }
  });
}
