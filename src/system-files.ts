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
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join, sep } from "node:path";
import { readCapped } from "./context-files.ts";
import { registerExtension } from "./features/extensions.ts";
import { knownSecretCount, maskAll } from "./mask.ts";
import { refuse, Refusal } from "./refusal.ts";
import type { EditableSystemFile } from "./shared/system-files.ts";

export type { EditableSystemFile };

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
// Settings > General edits $PIAYN_HOME's two files, a local project's row in Settings > Projects its own <root>/.piayn/
// ones (an SSH project's: not here). The same bounds as reading, stricter where a write could land elsewhere: the root's
// real path; <root>/.piayn a real folder (not a link; made when missing), its real path inside the root; the file a
// regular one or none (a link, a folder, a fifo there: refused, never followed — rename replaces the name, not a link's
// target). Written atomically (a new file beside it, O_EXCL | O_NOFOLLOW, then rename), the old file's mode kept, a new
// one's given (600 in the home, as its other files; 644 in a project). Empty text (only spaces) removes the file: an
// empty file is no file. The editor is sent the masked text and a version (the raw bytes' hash): a file the masking
// changes (it holds a secret value) is not editable here — saving its masked text would write the masks over the real
// values; a text that holds one is refused too (the prompt would mask it). A version other than the file's now: 409.

/** Why a save was refused (src/refusal.ts; codes system_file_*, texts err.system_file_* in public/i18n/). */
export class SystemFileRefused extends Refusal { static override status = 409; }


const versionOf = (raw: Buffer) => createHash("sha256").update(raw).digest("hex").slice(0, 16);
const notRegular = (what: string) => refuse(SystemFileRefused, "system_file_not_regular", `${what} is not a regular file or folder inside its root`);

/**
 * The file `kind` of `dir` (a folder that is `rootDir` itself or one below it), its real folder checked: `create`
 * makes a missing folder. Returns the file's path (in the real folder) and its lstat (undefined: none).
 */
function placeOf(dir: string, rootDir: string, kind: SystemKind, create: boolean, home: boolean): { path: string; st: ReturnType<typeof lstatSync> | undefined } | undefined {
  let rootReal: string;
  try { rootReal = realpathSync(rootDir); } catch { throw notRegular("the root"); }
  if (dir !== rootDir) {
    let dst: ReturnType<typeof lstatSync> | undefined;
    try { dst = lstatSync(dir); } catch { dst = undefined; }
    if (!dst) {
      if (!create) return undefined;
      try { mkdirSync(dir, { mode: home ? 0o700 : 0o755 }); } catch (e: any) { if (e?.code !== "EEXIST") throw refuse(SystemFileRefused, "system_file_io", "the folder could not be made", { status: 500 }); }
      dst = lstatSync(dir);
    }
    if (!dst.isDirectory()) throw notRegular(dir);
  }
  let dirReal: string;
  try { dirReal = realpathSync(dir); } catch { throw notRegular(dir); }
  if (!inside(dirReal, rootReal)) throw notRegular(dir);
  const path = join(dirReal, SYSTEM_FILE_NAMES[kind]);
  let st: ReturnType<typeof lstatSync> | undefined;
  try { st = lstatSync(path); } catch { st = undefined; }
  return { path, st };
}

/** A regular file's raw bytes (at most SYSTEM_FILE_MAX + 1 of them), opened without following a link. */
function rawOf(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw notRegular(path);
    const buf = Buffer.alloc(SYSTEM_FILE_MAX + 1);
    let got = 0;
    while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, got); if (n <= 0) break; got += n; }
    return buf.subarray(0, got);
  } finally { closeSync(fd); }
}

/** One file as the editor gets it. */
export function readEditable(dir: string, rootDir: string, kind: SystemKind, scope: SystemFile["scope"], home: boolean): EditableSystemFile {
  const shown = join(dir, SYSTEM_FILE_NAMES[kind]);
  const base = { kind, scope, path: shown };
  let place: ReturnType<typeof placeOf>;
  try { place = placeOf(dir, rootDir, kind, false, home); } catch { return { ...base, exists: false, text: "", version: "", locked: "not_regular" }; }
  if (!place?.st) return { ...base, exists: false, text: "", version: "" };
  if (!place.st.isFile()) return { ...base, exists: true, text: "", version: "", locked: "not_regular" };
  let raw: Buffer;
  try { raw = rawOf(place.path); } catch { return { ...base, exists: true, text: "", version: "", locked: "not_regular" }; }
  const version = versionOf(raw);
  if (raw.length > SYSTEM_FILE_MAX) return { ...base, exists: true, text: "", version, locked: "too_large" };
  const text = raw.toString("utf8").replace(/^\uFEFF/, "");
  const masked = maskAll(text);
  return masked === text ? { ...base, exists: true, text, version } : { ...base, exists: true, text: masked, version, locked: "secret" };
}

/**
 * Saves `text` as the file `kind` of `dir` when its version is still `version` ("" = none there): empty text removes
 * it. Returns what the editor gets of it afterwards. Throws SystemFileRefused.
 */
export function writeEditable(dir: string, rootDir: string, kind: SystemKind, scope: SystemFile["scope"], home: boolean, text: string, version: string): EditableSystemFile {
  const blank = !text.trim();
  if (Buffer.byteLength(text) > SYSTEM_FILE_MAX) throw refuse(SystemFileRefused, "system_file_too_large", `the text is over ${kb(SYSTEM_FILE_MAX)}`, { status: 413, params: { max: SYSTEM_FILE_MAX } });
  if (!blank && maskAll(text) !== text) throw refuse(SystemFileRefused, "system_file_secret_text", "the text holds a secret value", { status: 400 });
  const place = placeOf(dir, rootDir, kind, !blank, home);
  const st = place?.st;
  if (st && !st.isFile()) throw notRegular(SYSTEM_FILE_NAMES[kind]);
  let raw: Buffer | undefined;
  if (st) { try { raw = rawOf(place!.path); } catch { throw notRegular(SYSTEM_FILE_NAMES[kind]); } }
  if ((raw ? versionOf(raw) : "") !== version) throw refuse(SystemFileRefused, "system_file_changed", "the file changed since it was opened", { status: 409 });
  if (raw && raw.length <= SYSTEM_FILE_MAX && maskAll(raw.toString("utf8")) !== raw.toString("utf8")) throw refuse(SystemFileRefused, "system_file_secret", "the file holds a secret value: edit it on disk", { status: 409 });
  if (raw && raw.length > SYSTEM_FILE_MAX) throw refuse(SystemFileRefused, "system_file_too_large", `the file is over ${kb(SYSTEM_FILE_MAX)}`, { status: 413, params: { max: SYSTEM_FILE_MAX } });
  if (blank) {
    if (st) { try { unlinkSync(place!.path); } catch (e: any) { if (e?.code !== "ENOENT") throw refuse(SystemFileRefused, "system_file_io", "the file could not be removed", { status: 500 }); } }
  } else {
    const path = place!.path, tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    const mode = st ? Number(st.mode) & 0o777 : home ? 0o600 : 0o644;
    let fd: number | undefined;
    try {
      fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
      if (st) fchmodSync(fd, mode); // the old file's mode exactly (umask left as it is: D571)
      const buf = Buffer.from(text);
      let off = 0;
      while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
      renameSync(tmp, path);
    } catch (e) {
      if (fd !== undefined) try { closeSync(fd); } catch {}
      try { unlinkSync(tmp); } catch {}
      throw refuse(SystemFileRefused, "system_file_io", `the file could not be written: ${String((e as any)?.code ?? "failed")}`, { status: 500 });
    }
  }
  return readEditable(dir, rootDir, kind, scope, home);
}
