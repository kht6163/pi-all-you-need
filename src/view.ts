// The file viewer (Stage 2.4a; adapted from pi-pocket (MIT) src/server/files.ts viewFile): what a session's file or
// folder looks like in the browser. GET /api/sessions/:id/view?path= answers with one FileView, GET
// /api/sessions/:id/raw?path= serves an image's bytes (png/jpeg/gif/webp only, sniffed; never SVG), GET
// /api/sessions/:id/html?path= an HTML file for the viewer's sandboxed preview (Stage 3.8o, HTML_PREVIEW_HEADERS).
// A relative path resolves against the session's folder (its worktree when it has one, Stage 2.3b, else the project
// root); every path, relative or absolute, is confined to the PROJECT ROOT by realpath (symlinks followed), the same
// check the file tools make (workspaceConfiner). The reads themselves go through the project's file helper (fileInfo,
// listDir, readBinaryFile; Stage 6.4b, D351: on this computer, so a symlink swapped in after the check is followed, as
// the agent's own tools could read the target anyway, D348).
// No path is refused for its name (no deny rules); the text shown is display-masked (maskAll, and the route maskDeeps
// the whole answer); image bytes, which are never masked, are refused when they hold a known secret. A folder entry
// whose name holds a known secret is listed masked and marked `masked` (its path cannot be sent back: not openable).
import type { ProjectBackend } from "./backend.ts";
import { mapInto, POSIX_PATHS } from "./path-flavor.ts";
import { containsKnownSecret, maskAll } from "./mask.ts";
import { b64Bytes, IMAGE_EXTS, isText, sniffImage, UPLOAD_MAX_BYTES, type ImageMime } from "./upload.ts";
import { Refusal, refuse } from "./refusal.ts";

/** The most of a file the viewer shows as text; a bigger one is `too_large` (bash can show parts of it). */
export const VIEW_BYTES = 512 * 1024;
/** Entries of a folder listed (the rest: truncated). */
export const VIEW_ENTRIES = 1000;
/** Longest `path` parameter taken. */
export const VIEW_PATH_MAX = 4096;
/** Images served by the raw route: the helper's whole-file read cap (fs-helper MAX_FILE_BYTES). */
export const RAW_MAX_BYTES = UPLOAD_MAX_BYTES;
/** Pages the html route serves for the viewer's preview (Stage 3.8o: an Archify diagram is about 0.8 MB), up to RAW_MAX_BYTES. */
export const HTML_EXTS = new Set(["html", "htm"]);
/**
 * The html route's headers (Stage 3.8o, D155): the page runs as a sandboxed document with an opaque origin (CSP
 * sandbox without allow-same-origin: no cookies, storage or same-origin reads of the app), scripts and downloads only
 * (no popups, forms or top navigation), nothing fetched from anywhere (connect-src and every other source 'none';
 * inline and data:/blob: only), framed only by the app itself.
 */
export const HTML_PREVIEW_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy": "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
};

/**
 * `path`: the absolute path (the project root's own path + the part inside it), which the viewer
 * sends back to open an entry or the parent folder (a relative one would resolve against the worktree again);
 * `display`: relative to the session's folder ("." for it; "../.." up from a worktree to the root's files), as the
 * agent's tools name it.
 * `lang`: the file's extension (lower case, "" without one): the browser picks the highlighter.
 * `preview`: an HTML file the html route serves (HTML_EXTS, at most RAW_MAX_BYTES; Stage 3.8o), also when too large to show as text.
 * `download` (Stage 5.0p, D269): a regular file of at most DOWNLOAD_MAX_BYTES the download route serves as its bytes.
 */
export type FileEntry = { name: string; dir: boolean; link: boolean; masked?: true };
export type FileView =
  | { kind: "text"; path: string; display: string; size: number; lang: string; text: string; preview?: true; download?: true }
  | { kind: "image" | "binary" | "too_large"; path: string; display: string; size: number; lang: string; preview?: true; download?: true }
  | { kind: "dir"; path: string; display: string; size: number; lang: string; entries: FileEntry[]; truncated: boolean; parent: string | null };

export class ViewError extends Refusal {
  static override mask = "none" as const;
}
/**
 * runner: the project's backend (its helper pool and its root's checks, src/backend.ts); root: the project's path; cwd:
 * the session's folder (its worktree), if not the root.
 */
export type ViewTarget = { runner: Pick<ProjectBackend, "fs" | "locate"> & Partial<Pick<ProjectBackend, "path" | "pathKind">>; root: string; cwd?: string };

const extOf = (p: string) => { const b = p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1), i = b.lastIndexOf("."); return i > 0 ? b.slice(i + 1).toLowerCase() : ""; };

/** The real path of `path` for this session, confined to the project root. Throws ViewError (400 / 403 / 404). */
async function locate(o: ViewTarget, path: unknown): Promise<{ real: string; rootReal: string; cwdReal: string; shown: (real: string) => string }> {
  if (typeof path !== "string" || path.length > VIEW_PATH_MAX || path.includes("\0")) throw refuse(ViewError, "bad_path", "invalid path", { status: 400 });
  const { real, rootReal, cwdReal } = await confinedPath(o.runner, o.cwd, path, (why) =>
    why === "gone" ? refuse(ViewError, "no_such_file", "the project folder is gone", { status: 404 })
    : why === "outside" ? refuse(ViewError, "outside_project", "path outside the project", { status: 403 })
    : why === "denied" ? refuse(ViewError, "folder_no_access", "the server cannot read this folder", { status: 403 })
    : refuse(ViewError, "no_such_file", "no such file or folder", { status: 404 }));
  // the root as stored (the same as the real one unless that path has a symlink)
  // (the project's path flavor: an SSH remote project on Windows has Windows paths, Stage 3.9e2)
  return { real, rootReal, cwdReal, shown: mapInto(o.runner.path ?? POSIX_PATHS, rootReal, o.root) };
}
/**
 * `path` in the session's folder `cwd` (none: the root), confined to the project root by the backend's locate and safe
 * ("~" refused: a project's HOME is a scratch folder the file tools cannot see either; "" is the folder itself), with
 * its root's and the folder's realpaths. `refuse` makes the error of a root that is gone, a path outside the root, a
 * path that cannot be resolved (view and tree: their own codes and words; Stage 5.5m), a folder on its way the server
 * may not read ("denied", Stage 10.6g).
 * (Stage 10.6g, D524) A real path the server may not work out (EACCES / EPERM): on macOS bun's realpath opens the path
 * itself, so a folder or file the server may not read failed here as "missing" (a 404; Linux's realpath does not open
 * it and fails only below an unreadable folder). Its parent's real path and its name, when the name is no link (lstat:
 * its real path is itself), go on as on Linux (the read's permission_denied: 403 folder_no_access / file_no_access);
 * when the parent cannot be worked out either, or the entry is a link (whose target cannot be known), "denied". The
 * same for an SSH project on a Mac (its helper's confine: permission_denied; the parent and the lstat on the host).
 */
export async function confinedPath(runner: Pick<ProjectBackend, "locate"> & Partial<Pick<ProjectBackend, "path" | "pathKind">>, cwd: string | undefined, path: string, refuse: (why: "gone" | "outside" | "missing" | "denied") => Error): Promise<{ real: string; rootReal: string; cwdReal: string }> {
  let rootReal: string, cwdReal: string, safe: (p: string) => Promise<string>;
  try { ({ rootReal, cwdReal, safe } = await runner.locate({ cwd, tilde: false })); } catch { throw refuse("gone"); }
  const outside = (e: any) => String(e?.message ?? "").startsWith("path outside");
  // (an SSH project's confine runs in the host's helper: its EACCES / EPERM comes back as the helper's permission_denied)
  const denied = (e: any) => e?.code === "EACCES" || e?.code === "EPERM" || e?.code === "permission_denied";
  let real: string;
  try { real = await safe(path === "" ? "." : path); } catch (e: any) {
    if (outside(e)) throw refuse("outside");
    if (!denied(e)) throw refuse("missing");
    // (POSIX paths only: a Windows SSH project's answer stays "denied")
    const name = POSIX_PATHS.basename(path), parent = POSIX_PATHS.dirname(path);
    if ((runner.path && runner.path !== POSIX_PATHS) || !runner.pathKind || !name || name === "." || name === ".." || path.endsWith("/..")) throw refuse("denied");
    // (Stage 10.6m, SR6 O2) the confiner works the real path out before it looks where it is, so a path outside the
    // project below a folder the server may not read (Linux: /root/a/b) failed as "denied" twice; said "outside" when its
    // words alone leave the root ("denied" says nothing more: both 403, nothing was read)
    const wordsOut = () => { const p = POSIX_PATHS.resolve(cwdReal, path); return p !== rootReal && !p.startsWith(rootReal === "/" ? "/" : `${rootReal}/`); };
    let parentReal: string;
    try { parentReal = await safe(parent); } catch (e2: any) { throw refuse(outside(e2) ? "outside" : denied(e2) ? (wordsOut() ? "outside" : "denied") : "missing"); }
    const at = parentReal === "/" ? `/${name}` : `${parentReal}/${name}`;
    const kind = await runner.pathKind(at).catch(() => "missing" as const);
    if (kind === "link" || kind === "missing") throw refuse("denied");
    real = at;
  }
  return { real, rootReal, cwdReal };
}
async function info(o: ViewTarget, real: string): Promise<{ kind: string; size: number } | undefined> {
  const r = await o.runner.fs.call("fileInfo", [real]);
  if (r?.ok) return { kind: String(r.value?.kind ?? ""), size: Number(r.value?.size) || 0 };
  if (r?.error?.code === "invalid") return { kind: "other", size: 0 }; // a FIFO, socket or device: never opened
  return undefined;
}
/**
 * The file's bytes through the helper (it refuses FIFOs and devices, checked on its descriptor), undefined when it
 * cannot be read; a file the server may not read (the helper's permission_denied: EACCES / EPERM, locally, in host mode
 * and on an SSH host alike) is ViewError 403 file_no_access, for the viewer, the raw and html routes and design's open
 * (Stage 4.7r / 4.7w, D230 / D233).
 */
async function readBytes(o: ViewTarget, real: string): Promise<Uint8Array | undefined> {
  const r = await o.runner.fs.call("readBinaryFile", [real]);
  if (r?.error?.code === "permission_denied") throw refuse(ViewError, "file_no_access", "the server cannot read this file", { status: 403 });
  return r?.ok ? b64Bytes(r.value) : undefined;
}

/** What the viewer shows of `path` (see FileView). Raw text: the route masks the whole answer. */
export async function viewFile(o: ViewTarget, path: unknown): Promise<FileView> {
  const { real, rootReal, cwdReal, shown } = await locate(o, path);
  const P = o.runner.path ?? POSIX_PATHS;
  const display = P.rel(cwdReal, real) || ".";
  const st = await info(o, real);
  if (!st) throw refuse(ViewError, "no_such_file", "no such file or folder", { status: 404 });
  const base = { path: shown(real), display, size: st.size, lang: extOf(real) };
  if (st.kind === "directory") {
    const r = await o.runner.fs.call("listDir", [real]);
    // a folder the server may not read: 403 folder_no_access, not "no such folder" (Stage 4.7r, D230; after pi-pocket (MIT) cd013d55)
    if (r?.error?.code === "permission_denied") throw refuse(ViewError, "folder_no_access", "the server cannot read this folder", { status: 403 });
    if (!r?.ok || !Array.isArray(r.value)) throw refuse(ViewError, "no_such_file", "cannot list the folder", { status: 404 });
    const all: FileEntry[] = r.value.map((e: any) => ({ name: String(e?.name ?? ""), dir: e?.kind === "directory", link: e?.kind === "symlink" })).filter((e: FileEntry) => e.name && e.name !== "." && e.name !== "..");
    all.sort((a, b) => Number(b.dir) - Number(a.dir) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // masked here, not only by the route's maskDeep: the browser must know the name it got is not the real one
    for (const e of all) { const m = maskAll(e.name); if (m !== e.name) { e.name = m; e.masked = true; } }
    // the parent while it is still inside the project root (null at the root)
    const parent = real === rootReal ? null : shown(P === POSIX_PATHS ? real.slice(0, real.lastIndexOf("/")) || "/" : P.dirname(real));
    return { ...base, kind: "dir", size: all.length, lang: "", entries: all.slice(0, VIEW_ENTRIES), truncated: all.length > VIEW_ENTRIES, parent };
  }
  if (st.kind !== "file") return { ...base, kind: "binary" };
  // (Stage 5.0p, D269) a regular file the download route serves: its bytes as they are, any kind, also one too large to show
  const dl = st.size <= DOWNLOAD_MAX_BYTES ? { download: true as const } : {};
  // an image by its name; the raw route sniffs the bytes on every request (a .png that is not one shows as broken)
  if (IMAGE_EXTS.has(base.lang)) return { ...base, ...dl, kind: st.size > RAW_MAX_BYTES ? "too_large" : "image" };
  const preview = HTML_EXTS.has(base.lang) && st.size <= RAW_MAX_BYTES ? { preview: true as const } : {};
  if (st.size > VIEW_BYTES) return { ...base, ...preview, ...dl, kind: "too_large" };
  const bytes = await readBytes(o, real);
  if (!bytes) throw refuse(ViewError, "no_such_file", "cannot read the file", { status: 404 });
  if (bytes.length > VIEW_BYTES) return { ...base, ...preview, ...dl, size: bytes.length, kind: "too_large" }; // grew since fileInfo
  if (!isText(bytes)) return { ...base, ...dl, size: bytes.length, kind: "binary" };
  return { ...base, ...preview, ...dl, size: bytes.length, kind: "text", text: maskAll(new TextDecoder().decode(bytes)) };
}

/**
 * An HTML file's text for the html route (Stage 3.8o): an .html / .htm regular file of at most RAW_MAX_BYTES that is
 * text, display-masked like the viewer's text (served with HTML_PREVIEW_HEADERS); undefined for anything else; one the
 * server may not read: ViewError 403 file_no_access (Stage 4.7w, D233).
 */
export async function rawHtml(o: ViewTarget, path: unknown): Promise<string | undefined> {
  const text = await htmlFileText(o, path);
  return text === undefined ? undefined : maskAll(text);
}

/**
 * rawHtml's file text as it is, not masked (Stage 4.0a: design mode's POST open copies a project's HTML file into a
 * design version; it refuses a known secret instead, src/design/store.ts). Same checks: confined to the project root
 * by realpath, read through the project's helper, an .html / .htm regular text file of at most RAW_MAX_BYTES; 403
 * file_no_access when the server may not read it.
 */
export async function htmlFileText(o: ViewTarget, path: unknown): Promise<string | undefined> {
  const { real } = await locate(o, path);
  if (!HTML_EXTS.has(extOf(real))) return undefined;
  const st = await info(o, real);
  if (!st || st.kind !== "file" || st.size > RAW_MAX_BYTES) return undefined;
  const bytes = await readBytes(o, real);
  if (!bytes || bytes.length > RAW_MAX_BYTES || !isText(bytes)) return undefined;
  return new TextDecoder().decode(bytes);
}

/** The largest file the download route serves (Stage 5.0p, D269; plan 6 #14). */
export const DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024;
/** Downloads at once per project (Stage 5.0p; plan 6 #14): each holds one of the project's file helpers until it ends. */
export const DOWNLOADS_PER_PROJECT = 2;
/** How much one read of a download takes from the project's file helper (its own cap per read is 10 MiB). */
export const DOWNLOAD_CHUNK = 1024 * 1024;
/** A download: the file's name (its last path part, not masked: the route masks it for the header), its size, and its bytes (absent for a check). */
export type Download = { name: string; size: number; body?: ReadableStream<Uint8Array> };

/**
 * (Stage 5.0p, D269; after pi-pocket (MIT) c94cbcf4, a698f7bb) A session's file as its bytes for the download route:
 * confined to the project root as the viewer is (locate: 400 bad_path, 403 outside_project, 404 no_such_file), read
 * through the project's backend (`runner.fs.openReader`: src/fs-pool.ts's helpers or an SSH host's alike) on
 * a reader opened without following a final link. Anything but a regular file (a folder, a FIFO, a device): 404
 * not_a_file; over DOWNLOAD_MAX_BYTES: 413 download_too_large; one the server may not read: 403 file_no_access. Never
 * masked (a person's own file, as opening the session's folder would give it). The size is the opened file's: exactly
 * that many bytes go out (a file that grows sends its first `size` bytes; one that shrinks ends the stream with an
 * error), DOWNLOAD_CHUNK at a time as the client takes them; the reader is closed at the end, on an error and when the
 * client goes. `check`: the checks and the open only (the reader closed at once, no body).
 */
export async function openDownload(o: ViewTarget, path: unknown, check = false): Promise<Download> {
  const { real } = await locate(o, path);
  const name = real.slice(Math.max(real.lastIndexOf("/"), real.lastIndexOf("\\")) + 1) || "download";
  const st = await info(o, real);
  if (!st) throw refuse(ViewError, "no_such_file", "no such file", { status: 404 });
  if (st.kind !== "file") throw refuse(ViewError, "not_a_file", "only a regular file can be downloaded", { status: 404 });
  if (st.size > DOWNLOAD_MAX_BYTES) throw refuse(ViewError, "download_too_large", `files of up to ${DOWNLOAD_MAX_BYTES / 1024 / 1024} MiB can be downloaded`, { status: 413 });
  const r = await o.runner.fs.openReader(real, { noFollow: true });
  if (!r?.ok) {
    const code = r?.error?.code;
    if (code === "permission_denied") throw refuse(ViewError, "file_no_access", "the server cannot read this file", { status: 403 });
    if (code === "invalid" || code === "is_directory") throw refuse(ViewError, "not_a_file", "only a regular file can be downloaded", { status: 404 });
    throw refuse(ViewError, "no_such_file", "cannot read the file", { status: 404 });
  }
  const lease = r.lease;
  let closed = false;
  const done = async () => { if (closed) return; closed = true; await lease.close().catch(() => {}); };
  try {
    const i = await lease.call("r.info", [lease.handle]);
    if (!i?.ok) throw refuse(ViewError, "no_such_file", "cannot read the file", { status: 404 });
    if (i.value?.kind !== undefined && i.value.kind !== "file") throw refuse(ViewError, "not_a_file", "only a regular file can be downloaded", { status: 404 });
    const size = Number(i.value?.size);
    if (!Number.isSafeInteger(size) || size < 0) throw refuse(ViewError, "no_such_file", "cannot read the file", { status: 404 });
    if (size > DOWNLOAD_MAX_BYTES) throw refuse(ViewError, "download_too_large", `files of up to ${DOWNLOAD_MAX_BYTES / 1024 / 1024} MiB can be downloaded`, { status: 413 });
    if (check) { await done(); return { name, size }; }
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        try {
          if (offset >= size) { await done(); c.close(); return; }
          const want = Math.min(DOWNLOAD_CHUNK, size - offset);
          const got = await lease.call("r.read", [lease.handle, offset, want]);
          const bytes = got?.ok ? b64Bytes(got.value) : undefined;
          if (got?.error?.code === "permission_denied") throw new Error("the server cannot read this file");
          // a file that got shorter than it was when opened: the stream ends with an error (never a short file shown as whole)
          if (!bytes || bytes.length === 0) throw new Error("the file got shorter while it was downloaded");
          const part = bytes.length > want ? bytes.subarray(0, want) : bytes;
          offset += part.length;
          c.enqueue(part);
          if (offset >= size) { await done(); c.close(); }
        } catch (e) { await done(); c.error(e); }
      },
      async cancel() { await done(); },
    }, { highWaterMark: 0 });
    return { name, size, body };
  } catch (e) { await done(); throw e; }
}

/**
 * An image's bytes for the raw route: png/jpeg/gif/webp by their magic number, never SVG; no known secret inside.
 * One the server may not read: ViewError 403 file_no_access (Stage 4.7w, D233).
 */
export async function rawImage(o: ViewTarget, path: unknown, log?: (l: string) => void): Promise<{ bytes: Uint8Array; mime: ImageMime } | undefined> {
  const { real } = await locate(o, path);
  const st = await info(o, real);
  if (!st || st.kind !== "file" || st.size > RAW_MAX_BYTES) return undefined;
  const bytes = await readBytes(o, real);
  const mime = bytes && sniffImage(bytes);
  if (!bytes || !mime) return undefined;
  if (containsKnownSecret(Buffer.from(bytes).toString("utf8"))) {
    log?.(`viewer image refused: contains a known secret (${bytes.length} bytes)`);
    return undefined;
  }
  return { bytes, mime };
}
