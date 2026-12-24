// File and image attachments from the Web UI. Two phases:
// 1. POST /api/sessions/:id/uploads {name, data(base64)} writes the file INTO THE SESSION'S PROJECT at once
//    (.piayn/uploads/<session id>/<slug name>, so no top-level uploads/ lands in the user's repository; the old default
//    project used uploads/<session id>/, still read for the project that took its sessions over: `legacyPrefix`) and answers with a reference (path relative to the project).
//    JSON keeps the global 415 rule (an HTML form cannot send it), XHR gives per-file progress, and a send that fails
//    later needs no re-upload.
// 2. POST /messages {text, attachments:[{name, display}]} references those files: forMessage re-checks them, tells the
//    agent their paths in a note, and (for a model that declares image input) adds the images as ImageContent parts.
// One Uploads per project (server.ts). Every operation goes through the server's file helpers (Stage 6.4b: one pool on
// this computer: createDir, listDir, fileInfo, readBinaryFile, createNewFile), after the realpath/lstat confinement below.
// Stage 4.6b (D213): an image upload is made ready for the model at once (prepareAhead, src/model-images.ts), and a
// send makes the images it still needs side by side; GET /uploads?names= (present) says which stored files are still there.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_IMAGE_LIMITS, type ImageLimits, type ImageProcessor, type PreparedImage } from "@earendil-works/pi-durable/tools";
import { checkSecrets, containsKnownSecret, longestKnownSecret, maskAll } from "./mask.ts";
import { fileStamp, ModelImages, type PrepSource } from "./model-images.ts";
import { workspaceConfiner } from "./confined-env.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import { Refusal, refuse } from "./refusal.ts";
import { MAX_UPLOAD_BODY } from "./early-listen.ts";

/** == fs-helper MAX_FILE_BYTES (the read/edit cap): the agent's read tool can read every upload. */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export { MAX_UPLOAD_BODY }; // (Stage 11.9l: src/early-listen.ts's, which listens before the packages are checked)
export const MAX_ATTACHMENTS = 10; // per message
export const MAX_MODEL_IMAGES = 4; // image parts per message (lower if the model's inputLimits say so)
// Base64 cap of one image sent to the model: images are stored in SQLite with the message entry (and in the pi.inbox
// doc while a steer waits) and re-sent every turn, so this bounds growth well below pi-durable's 4.5 MiB default.
export const MODEL_IMAGE_MAX_B64 = 2 * 1024 * 1024;
export const UPLOADS_PER_SESSION = 200;
export const UPLOAD_CONCURRENCY = 2; // uploads in flight server-wide (each holds up to ~24 MB of body + bytes)
/** Entry kind of a user message with attachments (pi-durable refuses kinds starting with "pi."; submissions.js). */
export const ATTACH_ENTRY_KIND = "piayn.user";
/** Stored names: an ASCII slug, safe in URLs and shell commands (no percent-decoding, no quoting surprises). Linear. */
export const STORED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const IMAGE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" } as const;
export type ImageMime = keyof typeof IMAGE_EXT;
export const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

const at = (b: Uint8Array, i: number, s: string) => { for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; };
/**
 * The image type from the magic number, O(1): only the first 16 bytes are looked at (no chunk walk; APNG counts as
 * PNG). pi-durable's own detector (tools/image.js) is not exported, so piayn has this one. Never SVG (script).
 */
export function sniffImage(b: Uint8Array): ImageMime | undefined {
  if (!(b instanceof Uint8Array)) return undefined;
  // JPEG: FF D8 FF, but not FF D8 FF F7 (JPEG-LS, which providers do not take; as pi-durable)
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[3] !== 0xf7) return "image/jpeg";
  // PNG: signature, then the first chunk must be a 13-byte IHDR
  if (b.length >= 16 && at(b, 0, "\x89PNG\r\n\x1a\n") && b[8] === 0 && b[9] === 0 && b[10] === 0 && b[11] === 13 && at(b, 12, "IHDR")) return "image/png";
  if (b.length >= 6 && (at(b, 0, "GIF87a") || at(b, 0, "GIF89a"))) return "image/gif";
  if (b.length >= 12 && at(b, 0, "RIFF") && at(b, 8, "WEBP")) return "image/webp";
  return undefined;
}

const SLUG_RUN = /[^A-Za-z0-9._-]+/g;
const isTrim = (c: string) => c === "." || c === "_" || c === "-";
// index loops, not /[._-]+$/ (a regex anchored at the end retries from every start: quadratic on "._-" runs)
function trimEdges(s: string): string {
  let a = 0, b = s.length;
  while (a < b && isTrim(s[a]!)) a++;
  while (b > a && isTrim(s[b - 1]!)) b--;
  return s.slice(a, b);
}
const baseOf = (s: string) => s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1);
/** "name.ext" -> ["name", "ext"] when ext is 1-10 ASCII letters/digits after a dot that is not the first character. */
function splitExt(base: string): [string, string] {
  const i = base.lastIndexOf(".");
  if (i > 0 && base.length - i - 1 >= 1 && base.length - i - 1 <= 10 && /^[A-Za-z0-9]+$/.test(base.slice(i + 1))) return [base.slice(0, i), base.slice(i + 1).toLowerCase()];
  return [base, ""];
}
/**
 * The stored name: basename only (no directories, no ".."), every run of other characters one "_", no leading or
 * trailing dot/underscore/dash (no hidden files, no "-rf" option look-alikes), stem at most 80 characters, "file" when
 * nothing is left. forcedExt replaces the extension (an image is stored with the extension its bytes say). Always
 * matches STORED_NAME.
 */
export function slugName(original: string, forcedExt?: string, stemMax = 80): string {
  const [stem0, ext0] = splitExt(baseOf(String(original ?? "")));
  let stem = trimEdges(stem0.replace(SLUG_RUN, "_"));
  stem = trimEdges(stem.slice(0, stemMax)) || "file";
  const ext = forcedExt ?? ext0;
  return ext ? `${stem}.${ext}` : stem;
}
/** The i-th candidate for a slug: 1 is the slug itself, then "stem-2.ext", "stem-3.ext", ... */
export function candidateName(slug: string, i: number): string {
  if (i === 1) return slug;
  const [stem, ext] = splitExt(slug);
  return `${stem}-${i}${ext ? `.${ext}` : ""}`;
}
/** The original name for display (bubbles, the model note): basename, no control/format characters (bidi overrides). */
export function displayName(original: string, fallback: string, max = 200): string {
  // whitespace (tabs, newlines) becomes one space first; then other control and format characters go
  const s = baseOf(String(original ?? "")).replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  return Array.from(s).slice(0, max).join("") || fallback;
}
/** No NUL byte and valid UTF-8. */
export function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true; } catch { return false; }
}
/** A name that holds a known secret, or that display masking would change (it looks like a key). */
export const unsafeName = (s: string) => containsKnownSecret(s) || maskAll(s) !== s;
/**
 * (Stage 6.2k, D345) A name judged before its cut and its cleaning too: the stored name's stem is cut at 80 characters
 * and its other characters become "_", the shown one is cut at 200: a known value (or a key pattern) across the cut, or
 * a known value holding a character the cleaning changes, left its start in a name that then passed. The uncut form is
 * judged as far as a value across the cut can reach (the longest known value, at least 4096 characters, counted after
 * the cleaning), the original's basename for known values only (its patterns: "Basic Accounting.xlsx" is a name).
 */
const unsafeBefore = (original: string, cut: (reach: number) => string, at: number): boolean =>
  unsafeName(cut(at + Math.max(4096, longestKnownSecret()))) || containsKnownSecret(baseOf(String(original ?? "")));
/**
 * The stored name for an upload. The slug keeps every [A-Za-z0-9._-] character, so the slug of a secret-shaped name
 * is usually the secret itself: such a slug is replaced by a neutral "file.<ext>" ("file" when even the extension is
 * unsafe). piayn never writes a known secret into the workspace, and that covers file NAMES too (the agent could read
 * a name back through `ls | rev` past exact-match execution masking). Stored names and thumbnail URLs then never need
 * masking (summarize's maskDeep would otherwise turn the name into "[REDACTED].txt" and break the thumbnail URL).
 */
export function safeSlug(original: string, forcedExt?: string): string {
  const slug = slugName(original, forcedExt);
  if (!unsafeName(slug) && !unsafeBefore(original, (n) => slugName(original, forcedExt, n), 80)) return slug;
  const [, ext] = splitExt(slug);
  return ext && !unsafeName(`file.${ext}`) ? `file.${ext}` : "file";
}
// A display name is shown and sent to the model: an unsafe one is replaced by the (safe) stored name.
const safeDisplay = (raw: string, slug: string) => {
  const d = displayName(raw, slug);
  return unsafeName(d) || unsafeBefore(raw, (n) => displayName(raw, slug, n), 200) ? slug : d;
};

export class UploadError extends Refusal {
  static override mask = "none" as const;
}
export type AttachmentRef = { name: string; display: string; path: string; size: number; mime: string; image: boolean; sent: boolean; token?: string };
/**
 * (Stage 12.4p, D639) An attachment's token in the message text ("[Image#1]", "[File#2]": the composer puts it where
 * the file was attached); anything else is dropped (attToken). The note's line for the file starts with it, so the model
 * can tell which file the text means.
 */
export const ATT_TOKEN = /^\[(?:Image|File)#[1-9]\d{0,2}\]$/;
export const attToken = (v: unknown): { token?: string } => (typeof v === "string" && ATT_TOKEN.test(v) ? { token: v } : {});
export type ImageContent = { type: "image"; data: string; mimeType: string };
export type ModelImageInput = { vision: boolean; limits: ImageLimits; maxImages: number };
type FsCall = { call(m: string, a: unknown[]): Promise<any> };
export const b64Bytes = (v: any) => (v && typeof v.__b64 === "string" ? new Uint8Array(Buffer.from(v.__b64, "base64")) : v instanceof Uint8Array ? v : undefined);

export type UploadsOptions = {
  /** The project's file helper pool and its root. */
  fs: FsCall; workspace: string; log?: (l: string) => void;
  /** Where uploads go inside the root: ".piayn/uploads" for every project ("uploads" when absent: tests). */
  prefix?: string;
  /**
   * A second place stored files are READ from (thumbnails, attaching an earlier upload): "uploads" for the project that
   * took over the old default project's sessions (legacy.ts), whose uploads were stored there. Nothing is written there.
   */
  legacyPrefix?: string;
  /** The shared image processor (lazily started worker, openAgent's serverImages: pi-images, Photon as its fallback). */
  images: () => Promise<ImageProcessor>;
  /**
   * The server's preparations and prepared images (Stage 4.6b, openAgent's agent.modelImages, shared by every Uploads).
   * Default: this Uploads' own, on `images` (tests).
   */
  prep?: ModelImages;
  /** Files per session directory (tests lower it). */
  perSession?: number;
  /**
   * PiP's own uploads (Stage 3.5f, D118; src/features/pip.ts). `imagesOnly`: save() refuses bytes that are not a
   * png/jpeg/gif/webp (415 pip_images_only, before the secret scan) and forMessage() a name without an image extension
   * (400 pip_images_only). `noPaths`: the note names the files without a path (PiP has no folder and no tool to read
   * one). `maxAttachments`: per message (default MAX_ATTACHMENTS). `keep`: before a save, the oldest files of the
   * session's directory are removed until fewer than this many are left (no dead end at `perSession`).
   */
  imagesOnly?: boolean; noPaths?: boolean; maxAttachments?: number; keep?: number;
  /**
   * The root's checks (Stage 3.9b2): the root's real path and the confiner of paths in it, and whether a path exists
   * (followed). Default: the host's (workspaceConfiner(workspace), existsSync) — a local project's; a project whose
   * folder is elsewhere (an SSH host, 3.9e) gives its backend's.
   */
  confiner?: { rootReal: string; safe: (p: string) => Promise<string> };
  exists?: (abs: string) => Promise<boolean>;
  /** The root's path flavor (Stage 3.9e2, src/path-flavor.ts: an SSH remote project on Windows has Windows paths); default posix. */
  path?: PathFlavor;
};

/**
 * (Stage 13.3g) A stored file that is not there: the path check refused it (a link, another place), or no plain file has
 * that name. Any other failure (no permission, an I/O error, a file helper or an SSH host away) is one of reading.
 */
const notThere = (e: any): boolean => /^(path outside|invalid path)/.test(String(e?.message)) || /^(ENOENT|ENOTDIR|ELOOP|not_found|not_directory|is_directory|invalid|file_too_large)$/.test(String(e?.code));

export class Uploads {
  private conf: { rootReal: string; safe: (p: string) => Promise<string> };
  private chains = new Map<string, Promise<unknown>>();
  readonly prefix: string;
  /** The root's path flavor: posix (node:path's join, === as always) unless the backend says otherwise. */
  private join: (...p: string[]) => string;
  private same: (a: string, b: string) => boolean;
  private prep: ModelImages;
  constructor(private o: UploadsOptions) {
    this.conf = o.confiner ?? workspaceConfiner(o.workspace);
    this.prep = o.prep ?? new ModelImages({ processor: o.images });
    const P = o.path ?? POSIX_PATHS;
    this.join = P === POSIX_PATHS ? join : (...p) => P.join(...p);
    this.same = P === POSIX_PATHS ? (a, b) => a === b : (a, b) => P.same(a, b);
    this.prefix = o.prefix ?? "uploads";
    for (const x of [this.prefix, ...(o.legacyPrefix !== undefined ? [o.legacyPrefix] : [])]) {
      if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(x) || x.split("/").some((c) => c === "." || c === "..")) throw new Error(`bad uploads prefix ${x}`);
    }
  }

  // Saves of one session run one after another: the per-session count and the name choice cannot race each other.
  private serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.chains.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
    const tail = run.catch(() => {});
    this.chains.set(id, tail);
    tail.then(() => { if (this.chains.get(id) === tail) this.chains.delete(id); });
    return run;
  }

  /**
   * The session's directory, refused unless it is exactly <root>/<prefix>/<id> after realpath: a symlink the agent
   * planted at any component (.piayn, uploads, uploads/<id>) is never followed. (The helper then creates inside it; a
   * swap after this check is followed: the helper runs on this computer since Stage 6.4b, D351.)
   */
  private async dir(id: string): Promise<string> {
    const want = this.join(this.conf.rootReal, this.prefix, id);
    let abs: string;
    try { abs = await this.conf.safe(`${this.prefix}/${id}`); } catch { throw refuse(UploadError, "not_plain", "uploads directory is not a plain directory", { status: 409 }); }
    if (!this.same(abs, want)) throw refuse(UploadError, "not_plain", "uploads directory is not a plain directory", { status: 409 });
    return abs;
  }
  private saidUnread = "";
  /** (Stage 13.3m) A read that failed (notThere): the answer names no path; why goes to the log, once while it stays the same (a tab asks again at each state). */
  private unread(e: any): UploadError {
    const why = maskAll(String(e?.message ?? "unknown"));
    if (why !== this.saidUnread) this.o.log?.(`stored file not read: ${why}`);
    this.saidUnread = why;
    return refuse(UploadError, "fs", "the file could not be read", { status: 500 });
  }
  /**
   * The stored file's absolute path, or undefined unless it is exactly <prefix>/<id>/<name> (no symlink anywhere).
   * `strict` (Stage 13.3g, the GET routes): a place that could not be looked at throws; else it counts as none.
   */
  private async file(id: string, name: string, strict = false): Promise<string | undefined> {
    if (!/^\d+$/.test(id) || !STORED_NAME.test(name)) return undefined;
    // the project's own place first; the legacy place only for a file that exists there and not in the own place
    let first: string | undefined;
    for (const prefix of [this.prefix, ...(this.o.legacyPrefix !== undefined ? [this.o.legacyPrefix] : [])]) {
      const want = this.join(this.conf.rootReal, prefix, id, name);
      let ok = false;
      try { ok = this.same(await this.conf.safe(`${prefix}/${id}/${name}`), want); } catch (e) { if (strict && !notThere(e)) throw this.unread(e); }
      if (!ok) continue;
      if (await this.exists(want)) return want;
      first ??= want;
    }
    return first;
  }
  /** A file (or anything) named <legacyPrefix>/<id>/<name> exists: the name is taken (save() never shadows an old upload). */
  private async inLegacy(id: string, name: string): Promise<boolean> {
    const lp = this.o.legacyPrefix;
    if (lp === undefined) return false;
    const want = this.join(this.conf.rootReal, lp, id, name);
    let abs: string | undefined;
    try { abs = await this.conf.safe(`${lp}/${id}/${name}`); } catch { return this.exists(want); } // a symlink there: still taken
    return abs !== want || this.exists(want);
  }
  private exists(abs: string): Promise<boolean> { return this.o.exists ? this.o.exists(abs) : Promise.resolve(existsSync(abs)); }
  private async readBytes(abs: string): Promise<Uint8Array | undefined> {
    const r = await this.o.fs.call("readBinaryFile", [abs]); // the helper refuses FIFOs, devices and files over 10 MiB
    return r?.ok ? b64Bytes(r.value) : undefined;
  }

  /** Writes a new file (never overwrites); the reference without `sent`. Throws UploadError. */
  save(id: string, originalName: string, bytes: Uint8Array): Promise<Omit<AttachmentRef, "sent">> {
    return this.serial(id, async () => {
      if (bytes.length > UPLOAD_MAX_BYTES) throw refuse(UploadError, "too_large", "file too large (max 10 MiB)", { status: 413 });
      // (PiP, Stage 3.5f: not an image is refused before 10 MiB of it are scanned; an image is scanned as always)
      if (this.o.imagesOnly && !sniffImage(bytes)) throw refuse(UploadError, "pip_images_only", "PiP takes images only (png, jpeg, gif, webp)", { status: 415 });
      // Every file (images and binaries too) is checked as lossy UTF-8: ASCII bytes survive the decoding, so an ASCII
      // secret inside a binary is found. A known secret is REFUSED, not masked: masking would silently corrupt the file,
      // and piayn never writes a known secret into the workspace (write/edit calls holding one are refused, agent.ts).
      // One scan pass (checkSecrets): the bounded sha256 token scan runs synchronously on the event loop, so it must
      // not run twice over the same 10 MiB.
      const verdict = checkSecrets(Buffer.from(bytes).toString("utf8"));
      if (verdict === "unscannable") throw refuse(UploadError, "unscannable", "file cannot be fully scanned for secrets", { status: 400 });
      if (verdict === "secret") {
        this.o.log?.(`upload refused in session ${id}: contains a known secret (${bytes.length} bytes)`);
        throw refuse(UploadError, "secret", "file contains a secret value of this server", { status: 400 });
      }
      const mime = sniffImage(bytes);
      const slug = safeSlug(originalName, mime && IMAGE_EXT[mime]);
      const display = safeDisplay(originalName, slug);
      const absDir = await this.dir(id);
      const made = await this.o.fs.call("createDir", [absDir, { recursive: true }]);
      if (!made?.ok) throw refuse(UploadError, "fs", maskAll(`cannot create the uploads directory: ${made?.error?.message ?? "unknown"}`), { status: 500 });
      const list = await this.o.fs.call("listDir", [absDir]);
      let count = list?.ok && Array.isArray(list.value) ? list.value.length : 0;
      if (this.o.keep !== undefined && count >= this.o.keep) count = await this.rotate(absDir, list.value, count, this.o.keep);
      if (count >= (this.o.perSession ?? UPLOADS_PER_SESSION)) {
        throw refuse(UploadError, "too_many", `too many files in ${this.prefix}/${id} (max ${this.o.perSession ?? UPLOADS_PER_SESSION})`, { status: 409 });
      }
      for (let i = 1; i <= 50; i++) {
        const name = candidateName(slug, i);
        if (unsafeName(name)) continue; // "stem-N" could complete a registered value ending in "-N"
        if (await this.inLegacy(id, name)) continue; // file() would still serve the old one under this name: keep names unique
        const r = await this.o.fs.call("createNewFile", [this.join(absDir, name), bytes]);
        if (r?.ok) {
          return { name, display, path: `${this.prefix}/${id}/${name}`, size: bytes.length, mime: mime ?? (isText(bytes) ? "text/plain" : "application/octet-stream"), image: !!mime };
        }
        if (r?.error?.code !== "already_exists") throw refuse(UploadError, "fs", maskAll(`cannot write the file: ${r?.error?.message ?? "unknown"}`), { status: 500 });
      }
      throw refuse(UploadError, "exists", "too many files with this name", { status: 409 });
    });
  }

  /**
   * `keep` (PiP, Stage 3.5f): the oldest entries that are not directories (mtime, then name) go through the helper
   * until fewer than `keep` are left; the count after. Runs in save()'s serial chain (no race with another save).
   */
  private async rotate(absDir: string, entries: any[], count: number, keep: number): Promise<number> {
    const old = entries.filter((e) => e && typeof e.name === "string" && STORED_NAME.test(e.name) && e.kind !== "directory")
      .sort((a, b) => (Number(a.mtimeMs) || 0) - (Number(b.mtimeMs) || 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of old) {
      if (count < keep) break;
      const r = await this.o.fs.call("remove", [this.join(absDir, e.name), { force: true }]);
      if (r?.ok) count--;
    }
    return count;
  }
  /** Removes the session's whole directory (PiP deleted, Stage 3.5f) through the helper; whether it went. */
  async removeAll(id: string): Promise<boolean> {
    if (!/^\d+$/.test(id)) return false;
    let abs: string;
    try { abs = await this.dir(id); } catch { return false; }
    const r = await this.o.fs.call("remove", [abs, { recursive: true, force: true }]);
    return !!r?.ok;
  }

  /**
   * (Stage 9.5g1, D449) A deleted session's uploads, once it is finished: its folder (and the legacy place's) goes
   * through the helper when it holds plain files only; one with anything else (a folder, a link: the agent or the user
   * put something there) stays whole -> `{left}`. "done" also when there is none.
   */
  async removeSession(id: string): Promise<"done" | { left: string }> {
    if (!/^\d+$/.test(id)) return { left: "bad id" };
    for (const prefix of [this.prefix, ...(this.o.legacyPrefix !== undefined ? [this.o.legacyPrefix] : [])]) {
      const want = this.join(this.conf.rootReal, prefix, id);
      let abs: string;
      try { abs = await this.conf.safe(`${prefix}/${id}`); } catch { return { left: `${prefix}/${id} is not a plain folder` }; }
      if (!this.same(abs, want)) return { left: `${prefix}/${id} is not a plain folder` };
      if (!(await this.exists(abs))) continue;
      const list = await this.o.fs.call("listDir", [abs]);
      if (!list?.ok || !Array.isArray(list.value)) return { left: `${prefix}/${id} could not be listed` };
      if (list.value.some((e: any) => e?.kind !== "file")) return { left: `${prefix}/${id} holds more than plain files` };
      const r = await this.o.fs.call("remove", [abs, { recursive: true, force: true }]);
      if (!r?.ok) return { left: maskAll(`${prefix}/${id}: ${r?.error?.message ?? "not removed"}`) };
    }
    return "done";
  }

  /** A stored image for a thumbnail, sniffed again on every request (the agent may have replaced the file). */
  async readImage(id: string, name: string): Promise<{ bytes: Uint8Array; mime: ImageMime } | undefined> {
    const abs = await this.file(id, name, true);
    if (!abs) return undefined;
    const r = await this.o.fs.call("readBinaryFile", [abs]);
    if (!r?.ok && !notThere(r?.error)) throw this.unread(r?.error);
    const bytes = r?.ok ? b64Bytes(r.value) : undefined;
    const mime = bytes && sniffImage(bytes);
    if (!bytes || !mime) return undefined;
    // the same known-secret check forMessage does on these bytes: anything that writes into uploads/<id>/ (the agent's
    // tools, a host-side script) could plant an image with a secret in it, and raw bytes are never masked on the way out
    if (containsKnownSecret(Buffer.from(bytes).toString("utf8"))) {
      this.o.log?.(`thumbnail refused in session ${id}: contains a known secret (${bytes.length} bytes)`);
      return undefined;
    }
    return { bytes, mime };
  }

  /**
   * Re-checks the attachments of a message and builds what the model gets: a note listing every path (English, it is
   * for the model) and up to maxImages image parts for a model with image input. Images are read again and sniffed
   * again (the agent may have rewritten the file), and checked for known secrets again (their base64 is not masked).
   * `absolute`: the note gives absolute paths (a session working in its worktree, where a path relative to the project
   * root would resolve elsewhere); the refs keep the root-relative path either way.
   */
  async forMessage(id: string, atts: { name: string; display?: string; token?: string }[], model: ModelImageInput, absolute = false): Promise<{ refs: AttachmentRef[]; images: ImageContent[]; note: string; skipped: number }> {
    if (!Array.isArray(atts)) throw refuse(UploadError, "bad_attachment", "attachments must be an array", { status: 400 });
    const most = this.o.maxAttachments ?? MAX_ATTACHMENTS;
    if (atts.length > most) throw refuse(UploadError, "too_many_attachments", `at most ${most} attachments per message`, { status: 400 });
    const seen = new Set<string>();
    for (const a of atts) {
      if (typeof a?.name !== "string" || !STORED_NAME.test(a.name) || seen.has(a.name)) throw refuse(UploadError, "bad_attachment", "invalid attachment", { status: 400 });
      // save() never stores such a name; a file created another way (the agent's tools) is not sent to the model by name
      if (unsafeName(a.name)) throw refuse(UploadError, "secret", "attachment name contains a secret value of this server", { status: 400 });
      if (this.o.imagesOnly && !IMAGE_EXTS.has(a.name.includes(".") ? a.name.slice(a.name.lastIndexOf(".") + 1).toLowerCase() : "")) throw refuse(UploadError, "pip_images_only", "PiP takes images only (png, jpeg, gif, webp)", { status: 400 });
      seen.add(a.name);
    }
    const refs: AttachmentRef[] = [], whys: string[] = [], abss: string[] = [];
    // the images that go to the model, in their order: the first maxImages hold their bytes; one after them is read
    // again only when one before it could not be made (memory: at most maxImages images held, not every attachment)
    const want: { i: number; abs: string; stamp: string; mime: ImageMime; bytes?: Uint8Array }[] = [];
    for (const a of atts) {
      const abs = await this.file(id, a.name);
      const info = abs && await this.o.fs.call("fileInfo", [abs]);
      if (!abs || !info?.ok || info.value?.kind !== "file") throw refuse(UploadError, "not_found", `attachment not found: ${a.name}`, { status: 400 });
      const display = safeDisplay(typeof a.display === "string" ? a.display : a.name, a.name);
      const path = abs.slice(this.conf.rootReal.length + (this.conf.rootReal.endsWith("/") || this.conf.rootReal.endsWith("\\") ? 0 : 1)); // <prefix>/<id>/<name>, either prefix
      const ref: AttachmentRef = { name: a.name, display, path, size: Number(info.value.size) || 0, mime: "", image: false, sent: false, ...attToken(a.token) };
      const ext = a.name.slice(a.name.lastIndexOf(".") + 1).toLowerCase();
      let why = "";
      if (a.name.includes(".") && IMAGE_EXTS.has(ext)) {
        const bytes = await this.readBytes(abs);
        const mime = bytes && sniffImage(bytes);
        if (!bytes || !mime) why = "no longer a valid image";
        else {
          if (containsKnownSecret(Buffer.from(bytes).toString("utf8"))) throw refuse(UploadError, "secret", `attachment contains a secret value of this server: ${a.name}`, { status: 400 });
          Object.assign(ref, { image: true, mime, size: bytes.length });
          if (!model.vision) why = "not shown: the current model does not take images";
          else want.push({ i: refs.length, abs, stamp: fileStamp(info.value), mime, ...(want.length < model.maxImages ? { bytes } : {}) });
        }
      }
      refs.push(ref); whys.push(why); abss.push(abs);
    }
    // Stage 4.6b: the images are made side by side (ModelImages: at most PREP_AT_ONCE server-wide, a send's ahead of
    // the uploads waiting), most already made at upload. One that cannot be made gives its place to the next image.
    const made = new Map<number, PreparedImage>();
    let next = 0;
    while (made.size < model.maxImages && next < want.length) {
      const batch = want.slice(next, next + model.maxImages - made.size);
      next += batch.length;
      const got = await Promise.all(batch.map(async (w) => {
        const src = w.bytes ? { bytes: w.bytes, mime: w.mime, stamp: w.stamp } : await this.readAgain(w.abs, refs[w.i]!.name);
        w.bytes = undefined;
        // a processor that cannot start (no wasm, no worker) or cannot decode degrades to "not shown", never a 500
        return src && this.prep.get({ session: id, path: w.abs, limits: model.limits }, src).catch(() => undefined);
      }));
      batch.forEach((w, k) => { if (got[k]) made.set(w.i, got[k]!); else whys[w.i] = "not shown: the image could not be prepared for the model"; });
    }
    for (const w of want.slice(next)) whys[w.i] = `not shown: at most ${model.maxImages} images per message`;
    const images: ImageContent[] = [], lines: string[] = [];
    let skipped = 0;
    refs.forEach((ref, i) => {
      const p = made.get(i);
      if (p) {
        images.push({ type: "image", data: p.data, mimeType: p.mimeType });
        ref.sent = true;
        whys[i] = `shown to you as an image in this message${p.resized ? `, resized from ${p.resized.from.width}x${p.resized.from.height} to ${p.resized.to.width}x${p.resized.to.height}` : ""}`;
      } else if (ref.image) skipped++;
      const why = whys[i], kind = ref.mime ? `${ref.mime}, ` : "";
      const orig = ref.display !== ref.name ? `; original name ${JSON.stringify(ref.display)}` : "";
      // (PiP: its name only, no path: PiP has no folder and nothing to read one with; Stage 12.4p: its token first)
      const tok = ref.token ? `${ref.token} ` : "";
      lines.push(this.o.noPaths ? `- ${tok}${JSON.stringify(ref.display)} (${kind}${ref.size} bytes${why ? `; ${why}` : ""})` : `- ${tok}${absolute ? abss[i] : ref.path} (${kind}${ref.size} bytes${orig}${why ? `; ${why}` : ""})`);
    });
    const head = this.o.noPaths ? "[Attached images: the owner attached these to this message]" : "[Attached files: the user saved these in the project folder]";
    return { refs, images, skipped, note: `${head}\n${lines.join("\n")}` };
  }
  /** An image of a message read again (one after the first maxImages, needed after all): sniffed and checked again. */
  private async readAgain(abs: string, name: string): Promise<PrepSource | undefined> {
    const info = await this.o.fs.call("fileInfo", [abs]);
    const bytes = info?.ok && info.value?.kind === "file" ? await this.readBytes(abs) : undefined;
    const mime = bytes && sniffImage(bytes);
    if (!bytes || !mime) return undefined;
    if (containsKnownSecret(Buffer.from(bytes).toString("utf8"))) throw refuse(UploadError, "secret", `attachment contains a secret value of this server: ${name}`, { status: 400 });
    return { bytes, mime, stamp: fileStamp(info.value) };
  }

  /**
   * Stage 4.6b (D213): an image just stored (`saved`, its bytes) is made ready for the model the session's next message
   * goes to (`model`, as forMessage will get it), in the background: the send then finds it made. Nothing for a model
   * without image input, a file that is no image, or one gone already. Never throws.
   */
  async prepareAhead(id: string, saved: { name: string; image: boolean }, bytes: Uint8Array, model: ModelImageInput): Promise<void> {
    if (!model.vision || model.maxImages < 1 || !saved.image) return;
    try {
      const mime = sniffImage(bytes);
      const abs = mime && await this.file(id, saved.name);
      if (!mime || !abs) return;
      const stampNow = async () => { const r = await this.o.fs.call("fileInfo", [abs]); return r?.ok && r.value?.kind === "file" ? fileStamp(r.value) : undefined; };
      const stamp = await stampNow();
      if (!stamp) return;
      // a turn that comes later reads the file again (its bytes are not held meanwhile); the send checks what it made
      const read = async (): Promise<PrepSource | undefined> => {
        const s = await stampNow();
        const b = s ? await this.readBytes(abs) : undefined;
        const m = b && sniffImage(b);
        return b && m ? { bytes: b, mime: m, stamp: s! } : undefined;
      };
      this.prep.ahead({ session: id, path: abs, limits: model.limits }, { bytes, mime, stamp }, read);
    } catch {}
  }

  /**
   * Stage 4.6b (D213): which of `names` (a composer's kept attachments, at most MAX_ATTACHMENTS) are still stored files
   * of the session's folder ({name, size}; a name not stored, not a plain file, or not a stored name: left out).
   * GET /api/sessions/:id/uploads?names=a.png,b.txt. Throws UploadError 400 bad_attachment for a bad list.
   */
  async present(id: string, names: string[]): Promise<{ name: string; size: number }[]> {
    if (!Array.isArray(names) || names.length > MAX_ATTACHMENTS) throw refuse(UploadError, "bad_attachment", `at most ${MAX_ATTACHMENTS} names`, { status: 400 });
    const out: { name: string; size: number }[] = [];
    for (const name of new Set(names)) {
      if (typeof name !== "string" || !STORED_NAME.test(name) || unsafeName(name)) continue;
      const abs = await this.file(id, name, true);
      const info = abs && await this.o.fs.call("fileInfo", [abs]);
      if (info && !info.ok && !notThere(info.error)) throw this.unread(info.error);
      if (info?.ok && info.value?.kind === "file") out.push({ name, size: Number(info.value.size) || 0 });
    }
    return out;
  }
}

/** Image limits for a model, as pi-durable's read tool picks them (tools/read.js), capped at MODEL_IMAGE_MAX_B64. */
export function imageLimitsOf(m: any): ModelImageInput {
  const r = m?.inputLimits?.images?.resize;
  const per = Number(m?.inputLimits?.images?.maxPerMessage);
  return {
    // read.js defaults vision to true for an unknown model; here false, so no base64 is stored for nothing
    vision: Array.isArray(m?.input) && m.input.includes("image"),
    limits: {
      maxWidth: r?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
      maxHeight: r?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
      maxBytes: Math.min(r?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes, MODEL_IMAGE_MAX_B64),
    },
    maxImages: Number.isFinite(per) && per >= 0 ? Math.min(MAX_MODEL_IMAGES, per) : MAX_MODEL_IMAGES,
  };
}
