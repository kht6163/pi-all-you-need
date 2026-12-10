// SYSTEM.md and APPEND_SYSTEM.md (Stage 11.1k, D564; the user's request of 2026-12-10, after pi's files of the same
// names, docs/configuration.md): the owner's own words for the system prompt. Where piayn looks, per name:
//   the project's <project root>/.piayn/<NAME>  (a worktree session: its project root's, src/worktrees.ts — the .piayn
//                                                folder is the root's; an SSH remote project: the host's, by its helper)
//   else $PIAYN_HOME/<NAME>                       (piayn's home; never ~/.pi: "~/.pi is not ours — only our home's")
// A project's file wins over the global one of the same name (not merged); SYSTEM.md and APPEND_SYSTEM.md are decided
// apart. SYSTEM.md replaces piayn's own instructions only (the preamble section, src/agent.ts): the tools, the
// project's AGENTS.md (project_context), skills, code mode, cwd and every other section stay. APPEND_SYSTEM.md is its own
// section (append_system), the last of piayn's: after cwd; only code mode's section (another extension) and the
// conversation's own instructions (pi-durable's, PiP's / a subagent's / the owner's per session) come after it.
// Read as context-files.ts reads AGENTS.md: a regular file whose real path stays inside its root (the project root / the
// home: a link out is not followed), opened without following a final link and checked on the fd (readCapped), at most
// SYSTEM_FILE_MAX bytes (the rest is cut with a note: the prompt keeps its size), secrets masked; cached on path, real
// path, mtime, size and the known-secret count, so the text is the same between turns and a change reaches the next one.
// A file whose text is empty (or only spaces) counts as absent. Its switch: "system-files" (Settings > Extensions, on).
import { realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { readCapped } from "./context-files.ts";
import { registerExtension } from "./features/extensions.ts";
import { knownSecretCount } from "./mask.ts";

/** The switch (Settings > Extensions): on by default; a file changes nothing until it exists. Off: piayn's own words. */
export const SYSTEM_FILES_EXTENSION = "system-files";
registerExtension(SYSTEM_FILES_EXTENSION, { order: 14, default: true });

export const SYSTEM_FILE_NAMES = { system: "SYSTEM.md", append: "APPEND_SYSTEM.md" } as const;
export type SystemKind = keyof typeof SYSTEM_FILE_NAMES;
export const SYSTEM_KINDS: readonly SystemKind[] = ["system", "append"];
/** Bytes kept of one file; the rest is cut with a note (as an AGENTS.md's per-file limit). */
export const SYSTEM_FILE_MAX = 64 * 1024;
/** The folder of a project's files, below its root (piayn's own folder there, as .piayn/worktrees). */
export const PROJECT_SYSTEM_DIR = ".piayn";

/** One file in use: where it is and its text (masked, cut at SYSTEM_FILE_MAX with a note when `truncated`). */
export type SystemFile = { scope: "project" | "global"; path: string; text: string; truncated: boolean };
export type SystemFiles = Partial<Record<SystemKind, SystemFile>>;

const inside = (p: string, rootReal: string) => p === rootReal || p.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep);
const kb = (n: number) => `${Math.floor(n / 1024)} KB`;

/** A file's text as the prompt gets it (trimmed; a cut one with its note), or undefined when it is empty. */
export function systemText(name: string, text: string, truncated: boolean): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  return truncated ? `${t}\n[... ${name} cut at ${kb(SYSTEM_FILE_MAX)}: the rest of the file is not in this prompt]` : t;
}

/** Per name, the project's file when there is one, else the global one (never merged). */
export const pickSystemFiles = (project: SystemFiles, global: SystemFiles): SystemFiles => {
  const out: SystemFiles = {};
  for (const k of SYSTEM_KINDS) { const f = project[k] ?? global[k]; if (f) out[k] = f; }
  return out;
};

/**
 * The files of one server: `home` is PIAYN_HOME (its SYSTEM.md / APPEND_SYSTEM.md). Undefined home: no global files.
 */
export function createSystemFiles(home: string | undefined) {
  const cache = new Map<string, { sig: string; file: SystemFile | undefined }>();
  /** The file `name` in `dir` (a regular file whose real path is inside `rootDir`'s), read and masked, or undefined. */
  const one = (dir: string, rootDir: string, kind: SystemKind, scope: SystemFile["scope"]): SystemFile | undefined => {
    const name = SYSTEM_FILE_NAMES[kind], path = join(dir, name);
    let rootReal: string, real: string, st: ReturnType<typeof statSync>;
    try {
      st = statSync(path);
      if (!st.isFile()) return undefined;
      rootReal = realpathSync(rootDir);
      real = realpathSync(path); // a link may point anywhere: only a file inside its root is read
    } catch { return undefined; }
    if (!inside(real, rootReal)) return undefined;
    const sig = JSON.stringify([real, st.mtimeMs, st.size, knownSecretCount()]);
    const hit = cache.get(path);
    if (hit && hit.sig === sig) return hit.file;
    let file: SystemFile | undefined;
    try {
      const r = readCapped(real, rootReal, SYSTEM_FILE_MAX);
      const text = r ? systemText(name, r.text, r.truncated) : undefined;
      file = text === undefined ? undefined : { scope, path, text, truncated: r!.truncated };
    } catch { file = undefined; } // vanished, unreadable or a link since the stat
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
    cache.set(path, { sig, file });
    return file;
  };
  const global = (): SystemFiles => {
    const out: SystemFiles = {};
    if (!home) return out;
    for (const k of SYSTEM_KINDS) { const f = one(home, home, k, "global"); if (f) out[k] = f; }
    return out;
  };
  const project = (root: string): SystemFiles => {
    const out: SystemFiles = {};
    for (const k of SYSTEM_KINDS) { const f = one(join(root, PROJECT_SYSTEM_DIR), root, k, "project"); if (f) out[k] = f; }
    return out;
  };
  return {
    /** $PIAYN_HOME's files (also an SSH remote project's sessions: the global ones are this server's). */
    global,
    /** The files a session of the local project at `root` uses (its root: a worktree session's project root, not the worktree). */
    forRoot: (root: string | undefined): SystemFiles => pickSystemFiles(root ? project(root) : {}, global()),
  };
}
export type SystemFilesSource = ReturnType<typeof createSystemFiles>;
