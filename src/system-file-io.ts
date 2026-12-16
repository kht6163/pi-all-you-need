// The raw file side of editing SYSTEM.md / APPEND_SYSTEM.md (Stage 12.5h, D646; Stage 12.5i, D647: moved out of
// src/system-files.ts so an SSH host's helper runs the same code, src/ssh/remote-fs.ts systemFile). Node built-ins only
// (bundled into the helper; never masks — the server masks): where a file may be, its raw bytes and their version, and
// the checked save. The bounds: the root's real path; the folder (`dir`, the root itself or one below it: <root>/.piayn)
// a real folder (not a link; made when missing when `create`), its real path inside the root; the file a regular one or
// none (a link, a folder, a fifo there: refused, never followed — rename replaces the name, not a link's target). A save
// reads the file again and writes only when its version is still the one given (the check and the write in one process,
// on the machine of the file: the server's for a local one, the host's for an SSH one); written atomically (a new file
// beside it, O_EXCL | O_NOFOLLOW, fsync, rename), the old file's mode kept, a new one's given (umask left as it is:
// D571). Blank text (only spaces) removes the file.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";

/** Bytes kept of one file (the prompt's cut, the editor's limit). */
export const SYSTEM_FILE_MAX = 64 * 1024;
export const SYSTEM_FILE_NAMES = { system: "SYSTEM.md", append: "APPEND_SYSTEM.md" } as const;
export type SystemKind = keyof typeof SYSTEM_FILE_NAMES;
/** The folder of a project's files, below its root (piayn's own folder there, as .piayn/worktrees). */
export const PROJECT_SYSTEM_DIR = ".piayn";

/** The path rules of the machine of the file (src/ssh/confine.ts ConfineFlavor's shape). */
export type FileFlavor = { readonly path: { join(...p: string[]): string }; inside(p: string, dir: string): boolean };
/** What is at a file's name: nothing, something that is not a regular file inside the root, or a file (at most SYSTEM_FILE_MAX + 1 bytes). */
export type RawFile = { state: "none" } | { state: "not_regular" } | { state: "file"; raw: Buffer; version: string };
/** Why a save did not happen: the place is not one, the version is not the file's now, the disk said no. */
export type SaveRefused = { refused: "not_regular" | "changed" | "io"; detail?: string };
/** Where the file is: its folder, its root, its name; `dirMode` / `fileMode`: a new folder's and a new file's mode. */
export type FilePlace = { dir: string; root: string; name: string; dirMode: number; fileMode: number };

const NOFOLLOW = constants.O_NOFOLLOW ?? 0; // (Windows has none: the lstat before stands)
const NONBLOCK = constants.O_NONBLOCK ?? 0;

/** The raw bytes' version: their sha256's first 16 hex digits. */
export const versionOf = (raw: Uint8Array) => createHash("sha256").update(raw).digest("hex").slice(0, 16);
/** A name the editor may write: one of the two. */
export const isSystemName = (n: unknown): n is string => n === SYSTEM_FILE_NAMES.system || n === SYSTEM_FILE_NAMES.append;

/** The file's path (in the real folder) and its lstat (undefined: none); undefined: no folder (and not `create`). */
function placeOf(F: FileFlavor, at: FilePlace, create: boolean): { path: string; st: ReturnType<typeof lstatSync> | undefined } | undefined | "not_regular" | "io" {
  let rootReal: string;
  try { rootReal = realpathSync(at.root); } catch { return "not_regular"; }
  if (at.dir !== at.root) {
    let dst: ReturnType<typeof lstatSync> | undefined;
    try { dst = lstatSync(at.dir); } catch { dst = undefined; }
    if (!dst) {
      if (!create) return undefined;
      try { mkdirSync(at.dir, { mode: at.dirMode }); } catch (e: any) { if (e?.code !== "EEXIST") return "io"; }
      try { dst = lstatSync(at.dir); } catch { return "io"; }
    }
    if (!dst.isDirectory()) return "not_regular";
  }
  let dirReal: string;
  try { dirReal = realpathSync(at.dir); } catch { return "not_regular"; }
  if (!F.inside(dirReal, rootReal)) return "not_regular";
  const path = F.path.join(dirReal, at.name);
  let st: ReturnType<typeof lstatSync> | undefined;
  try { st = lstatSync(path); } catch { st = undefined; }
  return { path, st };
}

/** A regular file's raw bytes (at most SYSTEM_FILE_MAX + 1), opened without following a link; undefined: not one. */
function rawOf(path: string): Buffer | undefined {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | NOFOLLOW | NONBLOCK); } catch { return undefined; }
  try {
    if (!fstatSync(fd).isFile()) return undefined;
    const buf = Buffer.alloc(SYSTEM_FILE_MAX + 1);
    let got = 0;
    while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, got); if (n <= 0) break; got += n; }
    return buf.subarray(0, got);
  } catch { return undefined; } finally { closeSync(fd); }
}

const rawAt = (p: { path: string; st: ReturnType<typeof lstatSync> | undefined }): RawFile => {
  if (!p.st) return { state: "none" };
  if (!p.st.isFile()) return { state: "not_regular" };
  const raw = rawOf(p.path);
  return raw ? { state: "file", raw, version: versionOf(raw) } : { state: "not_regular" };
};

/** What is at the file's name now (nothing made). */
export function readRaw(F: FileFlavor, at: FilePlace): RawFile {
  const p = placeOf(F, at, false);
  if (p === "not_regular" || p === "io") return { state: "not_regular" };
  return p ? rawAt(p) : { state: "none" };
}

/** Saves `text` (blank: removes the file) when the file's version is still `version` ("" = none there); what is there afterwards. */
export function saveRaw(F: FileFlavor, at: FilePlace, text: string, version: string): RawFile | SaveRefused {
  const blank = !text.trim();
  const p = placeOf(F, at, !blank);
  if (p === "not_regular" || p === "io") return { refused: p };
  if (!p) return version === "" ? { state: "none" } : { refused: "changed" }; // (blank, no folder: nothing there)
  const now = rawAt(p);
  if (now.state === "not_regular") return { refused: "not_regular" };
  if ((now.state === "file" ? now.version : "") !== version) return { refused: "changed" };
  if (blank) {
    if (now.state === "file") { try { unlinkSync(p.path); } catch (e: any) { if (e?.code !== "ENOENT") return { refused: "io", detail: String(e?.code ?? "failed") }; } }
    return { state: "none" };
  }
  const tmp = `${p.path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const mode = p.st ? Number(p.st.mode) & 0o777 : at.fileMode;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, mode);
    if (p.st) fchmodSync(fd, mode); // the old file's mode exactly (umask left as it is: D571)
    const buf = Buffer.from(text);
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    renameSync(tmp, p.path);
  } catch (e: any) {
    if (fd !== undefined) try { closeSync(fd); } catch {}
    try { unlinkSync(tmp); } catch {}
    return { refused: "io", detail: String(e?.code ?? "failed") };
  }
  return rawAt({ path: p.path, st: (() => { try { return lstatSync(p.path); } catch { return undefined; } })() });
}
