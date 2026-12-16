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
import { knownSecretCount, maskAll } from "./mask.ts";
import { refuse, Refusal } from "./refusal.ts";
import type { EditableSystemFile } from "./shared/system-files.ts";
import { PROJECT_SYSTEM_DIR, readRaw, saveRaw, SYSTEM_FILE_MAX, SYSTEM_FILE_NAMES, type FilePlace, type RawFile, type SaveRefused, type SystemKind } from "./system-file-io.ts";

export { PROJECT_SYSTEM_DIR, SYSTEM_FILE_MAX, SYSTEM_FILE_NAMES, type SystemKind };

export type { EditableSystemFile };

/** The switch (Settings > Extensions): on by default; a file changes nothing until it exists. Off: piayn's own words. */
export const SYSTEM_FILES_EXTENSION = "system-files";
registerExtension(SYSTEM_FILES_EXTENSION, { order: 14, default: true });

export const SYSTEM_KINDS: readonly SystemKind[] = ["system", "append"];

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
    /** PIAYN_HOME (the global files' folder and root; undefined: none) */
    home,
    /** $PIAYN_HOME's files (also an SSH remote project's sessions: the global ones are this server's). */
    global,
    /** The files a session of the local project at `root` uses (its root: a worktree session's project root, not the worktree). */
    forRoot: (root: string | undefined): SystemFiles => pickSystemFiles(root ? project(root) : {}, global()),
  };
}
export type SystemFilesSource = ReturnType<typeof createSystemFiles>;

// ---- editing from the web (Stage 12.5h, D646; the owner's request of 2026-12-15) ---------------------------------
// Settings > General edits $PIAYN_HOME's two files, a project's row in Settings > Projects its own <root>/.piayn/ ones —
// (Stage 12.5i, D647) an SSH project's on its host, through its helper (src/ssh/remote-fs.ts systemFile). The raw side
// (where a file may be, its bytes and version, the checked atomic save: src/system-file-io.ts) runs on the machine of
// the file; the masking here. The editor is sent the masked text and a version (the raw bytes' hash): a file the masking
// changes (it holds a secret value) is not editable here — saving its masked text would write the masks over the real
// values; a text that holds one is refused too (the prompt would mask it). A version other than the file's now: 409 —
// checked here and again where the file is, right before its write (so the file whose bytes were checked is the one
// replaced).

/** Why a save was refused (src/refusal.ts; codes system_file_*, texts err.system_file_* in public/i18n/). */
export class SystemFileRefused extends Refusal { static override status = 409; }

/** One file's raw side: this server's disk (localSystemFile) or an SSH host's helper (src/ssh/remote.ts systemFile). */
export type SystemFileIo = { read(): Promise<RawFile>; save(text: string, version: string): Promise<RawFile | SaveRefused> };
type Base = Pick<EditableSystemFile, "kind" | "scope" | "path">;

const LOCAL_FLAVOR = { path: { join }, inside };
/** The file `kind` of `dir` (the root itself or <root>/.piayn) on this server; `home`: $PIAYN_HOME's (600 / 700). */
export function localSystemFile(dir: string, rootDir: string, kind: SystemKind, home: boolean): SystemFileIo {
  const at: FilePlace = { dir, root: rootDir, name: SYSTEM_FILE_NAMES[kind], dirMode: home ? 0o700 : 0o755, fileMode: home ? 0o600 : 0o644 };
  return { read: async () => readRaw(LOCAL_FLAVOR, at), save: async (text, version) => saveRaw(LOCAL_FLAVOR, at, text, version) };
}

const notRegular = (what: string) => refuse(SystemFileRefused, "system_file_not_regular", `${what} is not a regular file or folder inside its root`);

/** What the editor gets of a raw file. */
export function editableOf(base: Base, f: RawFile): EditableSystemFile {
  if (f.state === "none") return { ...base, exists: false, text: "", version: "" };
  if (f.state === "not_regular") return { ...base, exists: true, text: "", version: "", locked: "not_regular" };
  if (f.raw.length > SYSTEM_FILE_MAX) return { ...base, exists: true, text: "", version: f.version, locked: "too_large" };
  const text = f.raw.toString("utf8").replace(/^\uFEFF/, "");
  const masked = maskAll(text);
  return masked === text ? { ...base, exists: true, text, version: f.version } : { ...base, exists: true, text: masked, version: f.version, locked: "secret" };
}

/** One file as the editor gets it. */
export async function readEditable(base: Base, io: SystemFileIo): Promise<EditableSystemFile> { return editableOf(base, await io.read()); }

/**
 * Saves `text` as the file when its version is still `version` ("" = none there): blank text removes it. Returns what
 * the editor gets of it afterwards. Throws SystemFileRefused.
 */
export async function writeEditable(base: Base, io: SystemFileIo, text: string, version: string): Promise<EditableSystemFile> {
  const name = SYSTEM_FILE_NAMES[base.kind];
  const blank = !text.trim();
  if (Buffer.byteLength(text) > SYSTEM_FILE_MAX) throw refuse(SystemFileRefused, "system_file_too_large", `the text is over ${kb(SYSTEM_FILE_MAX)}`, { status: 413, params: { max: SYSTEM_FILE_MAX } });
  if (!blank && maskAll(text) !== text) throw refuse(SystemFileRefused, "system_file_secret_text", "the text holds a secret value", { status: 400 });
  const now = await io.read();
  if (now.state === "not_regular") throw notRegular(name);
  if ((now.state === "file" ? now.version : "") !== version) throw refuse(SystemFileRefused, "system_file_changed", "the file changed since it was opened", { status: 409 });
  if (now.state === "file") {
    const s = now.raw.toString("utf8");
    if (now.raw.length <= SYSTEM_FILE_MAX && maskAll(s) !== s) throw refuse(SystemFileRefused, "system_file_secret", "the file holds a secret value: edit it on disk", { status: 409 });
    if (now.raw.length > SYSTEM_FILE_MAX) throw refuse(SystemFileRefused, "system_file_too_large", `the file is over ${kb(SYSTEM_FILE_MAX)}`, { status: 413, params: { max: SYSTEM_FILE_MAX } });
  }
  const r = await io.save(text, version);
  if ("refused" in r) {
    if (r.refused === "changed") throw refuse(SystemFileRefused, "system_file_changed", "the file changed since it was opened", { status: 409 });
    if (r.refused === "not_regular") throw notRegular(name);
    throw refuse(SystemFileRefused, "system_file_io", `the file could not be ${blank ? "removed" : "written"}: ${r.detail ?? "failed"}`, { status: 500 });
  }
  return editableOf(base, r);
}
