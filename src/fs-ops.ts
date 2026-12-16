// The file operations behind the read / write / edit tools and the server's file views (Stage 3.9b1, D164; moved out
// of src/fs-helper.ts without a change): one implementation for the local helper (fs-helper.ts, on this
// computer) and the SSH remote helper (3.9d, on the remote host), so both refuse the same things — a FIFO, socket or
// device opened as a file, a whole-file read over MAX_FILE_BYTES (checked on the descriptor that is read), an upload
// that would replace a name (O_EXCL | O_NOFOLLOW). Everything the process provides comes in as parameters (the
// execution env doing the operations); this module keeps no global state and imports only node built-ins and the
// background context, so it bundles for bun and node alike.
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { closeSync, constants, fchmodSync, fstatSync, futimesSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, unlinkSync, writeSync } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { hostOs } from "./platform/index.ts";
import { sameKey, type KeyOs } from "./platform/path-key.ts";

/** The single read/edit size cap (also the upload cap; src/view.ts and src/upload.ts keep theirs equal). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Bytes travel as {__b64} in the JSON line protocol. */
export const enc = (v: unknown): unknown => {
  if (v instanceof Uint8Array) return { __b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
};
export const dec = (v: any): any => (v && typeof v === "object" && typeof v.__b64 === "string" ? new Uint8Array(Buffer.from(v.__b64, "base64")) : v);
const result = (r: any) => (r && typeof r === "object" && "ok" in r)
  ? (r.ok ? { ok: true, value: enc(r.value) } : { ok: false, error: { code: r.error?.code ?? "unknown", message: String(r.error?.message ?? r.error), path: r.error?.path } })
  : { ok: true, value: enc(r) };

// (Stage 9.6b, D452) flushDir opens a folder, not a file's contents (pi-durable opens it O_DIRECTORY: no FIFO can block
// it), so it is not one of CONTENT_OPS below
const ALLOWED = new Set(["absolutePath", "canonicalPath", "exists", "fileInfo", "readTextFile", "readTextLines", "readBinaryFile",
  "writeFile", "appendFile", "truncateFile", "flushFile", "flushDir", "createDir", "remove", "renameFile", "listDir"]);

/** (Stage 11.8l, D590) The coded failures a file op answers ({ok: false, error: {code, message}}) besides a host's errno. */
export const FS_OP_ERRORS = { file_too_large: {}, not_supported: {} } as const;
const MIB = (n: number) => `${(n / 1048576).toFixed(n < 1048576 ? 2 : 1)} MiB`;
// The edit tool reports only the error code ("Could not edit file: x. Error code: file_too_large."), so the code itself
// says what happened; the message carries the details.
const tooLarge = (path: string, size: number, grew = false) => ({ ok: false, error: { code: "file_too_large",
  message: `file too large: ${path} is ${grew ? "now more than " + MIB(MAX_FILE_BYTES) + " (it grew while being read)" : MIB(size)}, over the ${MIB(MAX_FILE_BYTES)} limit for read/edit (use bash, e.g. head/tail/sed, for big files)`, path } });

// Operations that open the file's contents. A FIFO, device or socket would block (or worse) instead of behaving like a
// file, so they are refused. The check opens the path with O_NONBLOCK (a FIFO open never blocks) and fstat()s that
// descriptor; whole-file reads then read from that same descriptor, so nothing can be swapped in between.
const READ_WHOLE = new Set(["readTextFile", "readBinaryFile"]);
const CONTENT_OPS = new Set(["readTextFile", "readTextLines", "readBinaryFile", "writeFile", "appendFile", "truncateFile", "flushFile", "openBinaryReader"]);
const WRITE_OPS = new Set(["writeFile", "appendFile", "truncateFile", "flushFile"]);
const refuse = (kind: string, path: string) => ({ ok: false, error: { code: "invalid", message: `refusing to open ${kind}: ${path}`, path } });
const kindOf = (st: import("node:fs").Stats) => st.isFIFO() ? "a FIFO" : st.isSocket() ? "a socket" : st.isCharacterDevice() || st.isBlockDevice() ? "a device" : "not a regular file";

/** Returns a refusal, a whole-file read result, or undefined (let the env do the operation, e.g. to create a file). */
async function guarded(m: string, path: string): Promise<unknown | undefined> {
  const write = WRITE_OPS.has(m);
  let fh: import("node:fs/promises").FileHandle;
  try {
    fh = await open(path, (write ? constants.O_WRONLY : constants.O_RDONLY) | constants.O_NONBLOCK | constants.O_NOCTTY);
  } catch (e: any) {
    if (e?.code === "ENXIO") return refuse("a FIFO or socket", path); // write-open of a FIFO without a reader
    return undefined; // ENOENT (writes create it), EISDIR, EACCES...: the env reports it with its own error codes
  }
  try {
    const st = await fh.stat();
    if (st.isDirectory()) return undefined;
    if (!st.isFile()) return refuse(kindOf(st), path);
    if (!write && (READ_WHOLE.has(m) || m === "readTextLines") && st.size > MAX_FILE_BYTES) return tooLarge(path, st.size);
    if (READ_WHOLE.has(m)) {
      // Read at most MAX+1 bytes from the checked descriptor: a file that grew after fstat cannot make us read it all.
      const chunks: Buffer[] = [];
      let n = 0;
      while (n <= MAX_FILE_BYTES) {
        const b = Buffer.allocUnsafe(Math.min(1024 * 1024, MAX_FILE_BYTES + 1 - n));
        const { bytesRead } = await fh.read(b, 0, b.length, n);
        if (bytesRead === 0) break;
        chunks.push(b.subarray(0, bytesRead));
        n += bytesRead;
      }
      if (n > MAX_FILE_BYTES) return tooLarge(path, n, true);
      const buf = Buffer.concat(chunks, n);
      return m === "readTextFile" ? { ok: true, value: buf.toString("utf8") } : { ok: true, value: enc(new Uint8Array(buf)) };
    }
    return undefined;
  } finally {
    await fh.close().catch(() => {});
  }
}

// Uploads (src/upload.ts) create NEW files only: O_EXCL fails on any existing name (also a dangling symlink), and
// O_NOFOLLOW never writes through a link, so an upload can never replace a file the agent or an earlier upload put
// there. ELOOP (a symlink at the name) is reported as already_exists too: the caller then simply tries the next name.
async function createNew(path: unknown, bytes: unknown) {
  if (typeof path !== "string") return { ok: false, error: { code: "invalid", message: "path must be a string" } };
  if (!(bytes instanceof Uint8Array)) return { ok: false, error: { code: "invalid", message: "content must be bytes", path } };
  if (bytes.byteLength > MAX_FILE_BYTES) return tooLarge(path, bytes.byteLength);
  let fh: import("node:fs/promises").FileHandle | undefined;
  try {
    fh = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_NOCTTY, 0o666);
  } catch (e: any) {
    const code = e?.code === "EEXIST" || e?.code === "ELOOP" ? "already_exists" : e?.code === "ENOENT" ? "not_found" : "unknown";
    return { ok: false, error: { code, message: String(e?.message ?? e), path } };
  }
  try {
    await fh.writeFile(bytes);
    await fh.sync();
    return { ok: true, value: null };
  } catch (e: any) {
    // our own new file: remove the partial copy (e.g. disk full), so a retry starts clean
    await fh.close().catch(() => {});
    fh = undefined;
    await unlink(path).catch(() => {});
    return { ok: false, error: { code: "unknown", message: String(e?.message ?? e), path } };
  } finally {
    await fh?.close().catch(() => {});
  }
}

/**
 * copyInto's caps (design 03-security §3): files copied, bytes together. (Stage 11.4r, AU3 #11) The bytes are also what
 * a new worktree gets of the new (untracked) files, all together (src/worktrees.ts; an SSH host's helper caps the server's
 * `max` with it: src/ssh/remote-fs.ts, remote-worktree.ts) — a file that would go past it is left out.
 */
export const COPY_MAX_FILES = 1000;
export const COPY_MAX_BYTES = 50 * 1024 * 1024;
/**
 * (Stage 10.3s, SR3 S2) The mode bits a copy keeps: permissions and sticky, never setuid or setgid (the copy is the
 * server account's file: another account's setuid file would become one that runs as this account).
 */
export const COPY_MODE_BITS = 0o1777;
/**
 * (Stage 10.5c, D514) Is the file open on `fd` the one at `path`, inside the folder `root` (a real path)? The opened
 * file's (dev, ino) the same as the file `path` names now (lstat of its realpath: no link followed past it), and that
 * realpath `root` itself or inside it; `made` (a file this process just created with O_EXCL): no other name for it
 * either (nlink 1: a hard link made meanwhile from outside the folder is refused). Node's own calls only, the same on
 * Linux and macOS (fstat and lstat of the descriptor and the path). A file renamed or a folder swapped for a link between
 * the open and this check answers false; a file reached through a hard link both inside and outside answers true (no
 * path of a descriptor tells that apart).
 */
export function sameOpened(fd: number, path: string, root: string, made = false): boolean {
  try {
    const opened = fstatSync(fd, { bigint: true });
    const real = realpathSync(path);
    if (real !== root && !real.startsWith(root.endsWith("/") ? root : `${root}/`)) return false;
    const named = lstatSync(real, { bigint: true });
    if (named.dev !== opened.dev || named.ino !== opened.ino) return false;
    return !made || opened.nlink === 1n;
  } catch { return false; }
}

export type CopyIntoAnswer = { copied: { path: string; size: number; mtimeMs: number }[]; skipped: { path: string; why: "link" | "exists" | "size" | "not_file" | "outside" | "failed" }[]; more: boolean };

/**
 * A relative path copyIntoSync never copies: an empty, "." or ".." part, a ".git" part, under ".piayn/" — the names
 * compared by `os`'s path key (Stage 10.5c, D514: on macOS ".GIT/config" is the repository's own).
 */
export function notCopied(f: string, os: KeyOs = hostOs()): boolean {
  const parts = f.split("/");
  return parts.some((x) => x === "" || x === "." || x === ".." || sameKey(os, x, ".git")) || sameKey(os, parts[0]!, ".piayn");
}

/**
 * (Stage 10.3b, D486) Files of the checkout `from` (relative paths git listed there) copied into the new worktree `into`,
 * confined: the source a regular file (lstat: no link, device or folder) whose real path is inside `from`; each parent
 * folder of the target a real folder inside `into` (one that is a link, or not a folder, skips the file: a base
 * branch's tracked link `cfg -> /elsewhere` never leads the copy outside), made one at a time when missing (never
 * mkdir -p, which follows links); the file made new (O_EXCL | O_NOFOLLOW: one there, the base branch's tracked file or
 * a link, is never replaced) and checked on its descriptor (sameOpened, Stage 10.5c) to be inside `into`. Mode and times kept.
 * Paths with a ".git" part or under ".piayn/" are never copied. At most `maxFiles` copied (`more`: some were not
 * looked at), `max` bytes together (a file past it skipped "size").
 */
export function copyIntoSync(o: { from: unknown; into: unknown; files: unknown; max?: unknown; maxFiles?: unknown }): CopyIntoAnswer {
  const realDir = (p: unknown) => {
    if (typeof p !== "string" || !p.startsWith("/")) throw new Error("copyInto: a folder must be an absolute path");
    const r = realpathSync(p);
    if (!lstatSync(r).isDirectory()) throw new Error(`copyInto: not a folder: ${p}`);
    return r;
  };
  const from = realDir(o.from), into = realDir(o.into);
  const inside = (p: string, d: string) => p === d || p.startsWith(d.endsWith("/") ? d : `${d}/`);
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, d) : d);
  const max = num(o.max, COPY_MAX_BYTES), maxFiles = num(o.maxFiles, COPY_MAX_FILES);
  const out: CopyIntoAnswer = { copied: [], skipped: [], more: false };
  let total = 0;
  for (const f of Array.isArray(o.files) ? o.files : []) {
    if (typeof f !== "string" || !f || f.includes("\0") || f.startsWith("/")) continue;
    if (notCopied(f)) continue;
    const parts = f.split("/");
    if (out.copied.length >= maxFiles) { out.more = true; break; }
    const skip = (why: CopyIntoAnswer["skipped"][number]["why"]) => { out.skipped.push({ path: f, why }); };
    let src: number | undefined, dst: number | undefined, made = "";
    try {
      const at = `${from}/${f}`;
      const st = lstatSync(at);
      if (!st.isFile()) { skip("not_file"); continue; }
      if (!inside(realpathSync(at), from)) { skip("outside"); continue; }
      if (total + st.size > max) { skip("size"); continue; }
      // the target's folders, one by one from the worktree down: real folders only, none made through a link
      let dir = into, bad: "link" | "exists" | undefined;
      for (const part of parts.slice(0, -1)) {
        dir = `${dir}/${part}`;
        let d: import("node:fs").Stats | undefined;
        try { d = lstatSync(dir); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
        if (!d) { mkdirSync(dir); continue; }
        if (d.isSymbolicLink()) { bad = "link"; break; }
        if (!d.isDirectory()) { bad = "exists"; break; }
      }
      if (bad) { skip(bad); continue; }
      src = openSync(at, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK | constants.O_NOCTTY);
      const sst = fstatSync(src);
      if (!sst.isFile()) { skip("not_file"); continue; }
      // (Stage 10.3s, SR3 S3) the source checked on its descriptor too: a parent folder swapped for a link between the
      // realpath above and the open never copies a file from outside `from` (Stage 10.5c, D514: sameOpened's dev / ino)
      if (!sameOpened(src, at, from)) { skip("outside"); continue; }
      const target = `${dir}/${parts.at(-1)}`;
      try { dst = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_NOCTTY, sst.mode & COPY_MODE_BITS); }
      catch (e: any) { if (e?.code === "EEXIST" || e?.code === "ELOOP") { skip("exists"); continue; } throw e; }
      made = target;
      // the new file is the one at `target`, inside `into`, with no other name; else it goes, by `target` only while
      // that name is still this file (a parent swapped for a link: the file made outside), never a file swapped in there
      if (!sameOpened(dst, target, into, true)) {
        try {
          const a = fstatSync(dst, { bigint: true }), b = lstatSync(target, { bigint: true });
          if (a.dev === b.dev && a.ino === b.ino) unlinkSync(target);
        } catch { /* gone */ }
        made = ""; skip("outside"); continue;
      }
      const buf = Buffer.allocUnsafe(1024 * 1024);
      let size = 0;
      for (;;) {
        const n = readSync(src, buf, 0, buf.length, size);
        if (n <= 0) break;
        let w = 0;
        while (w < n) w += writeSync(dst, buf, w, n - w);
        size += n;
        if (total + size > max) throw Object.assign(new Error("grew"), { code: "GREW" });
      }
      try { fchmodSync(dst, sst.mode & COPY_MODE_BITS); } catch { /* as cp -p: what it can */ }
      futimesSync(dst, sst.atimeMs / 1000, sst.mtimeMs / 1000);
      const dt = fstatSync(dst);
      total += size;
      out.copied.push({ path: f, size: dt.size, mtimeMs: dt.mtimeMs });
      made = "";
    } catch (e: any) {
      if (made) { try { unlinkSync(made); } catch { /* gone */ } }
      skip(e?.code === "GREW" ? "size" : "failed");
    } finally {
      if (src !== undefined) closeSync(src);
      if (dst !== undefined) closeSync(dst);
    }
  }
  return out;
}

declare const PIAYN_TEST_BUILD: boolean;

export type FsOps = {
  /** One request of the helper protocol: {ok, value} | {ok: false, error: {code, message, path?}}, bytes as {__b64}. */
  call(m: string, a: any[]): Promise<unknown>;
  /** Open binary readers (a test build's __fds reports it). */
  readonly readers: number;
};

/**
 * The operations over `env` (a pi-durable NodeExecutionEnv rooted at the project): the guarded content operations,
 * createNewFile, the binary readers by handle. Test builds (PIAYN_TEST_BUILD=true) add __sleep and __fds.
 */
/**
 * (Stage 12.6k) fileInfos' cap: paths in one call (a caller with more splits them). Its answer stays far below the SSH
 * line cap (a fileInfo value is about 150 bytes).
 */
export const FILE_INFOS_MAX = 256;

/**
 * (Stage 12.6k) Several paths' fileInfo in one call (src/lsp/manager.ts: a language server's lockfiles at each use, one
 * round trip on an SSH host instead of one per path): `paths` an array of at most FILE_INFOS_MAX strings; the answer
 * each one's fileInfo value in order, null where fileInfo fails (none there, a path refused). `one`: a path's fileInfo
 * answer (the remote helper's confines the path first).
 */
export async function fileInfosWith(paths: unknown, one: (p: string) => Promise<any>): Promise<unknown> {
  if (!Array.isArray(paths) || paths.length > FILE_INFOS_MAX || !paths.every((p) => typeof p === "string")) {
    return { ok: false, error: { code: "invalid", message: `fileInfos takes an array of at most ${FILE_INFOS_MAX} paths` } };
  }
  const got = await Promise.all(paths.map((p: string) => one(p).catch(() => undefined)));
  return { ok: true, value: got.map((r: any) => (r?.ok ? r.value : null)) };
}

export function createFsOps(env: any): FsOps {
  const readers = new Map<number, any>();
  let nextReader = 1;
  async function call(m: string, a: any[]): Promise<unknown> {
    if (m === "fileInfos") return fileInfosWith(a[0], async (p) => result(await env.fileInfo(p, ctx)));
    if (CONTENT_OPS.has(m) && typeof a[0] === "string") {
      const g = await guarded(m, a[0]);
      if (g !== undefined) return g;
    }
    // Test builds only (buildFsHelper(…, true)); the production bundle defines PIAYN_TEST_BUILD=false and drops this.
    if (typeof PIAYN_TEST_BUILD !== "undefined" && PIAYN_TEST_BUILD) {
      if (m === "__sleep") { await new Promise((r) => setTimeout(r, Number(a[0]) || 0)); return { ok: true, value: null }; }
      if (m === "__fds") return { ok: true, value: { fds: readdirSync("/dev/fd").length, readers: readers.size } };
    }
    if (m === "createNewFile") return createNew(a[0], dec(a[1]));
    if (m === "copyInto") { try { return { ok: true, value: copyIntoSync(a[0] ?? {}) }; } catch (e: any) { return { ok: false, error: { code: "invalid", message: String(e?.message ?? e) } }; } }
    if (ALLOWED.has(m)) return result(await env[m](...a.map(dec), ctx));
    if (m === "openBinaryReader") {
      const r = await env.openBinaryReader(a[0], a[1], ctx);
      if (!r.ok) return result(r);
      const id = nextReader++;
      readers.set(id, r.value);
      return { ok: true, value: { handle: id } };
    }
    const reader = readers.get(a[0]);
    if (!reader) return { ok: false, error: { code: "invalid", message: "unknown reader" } };
    if (m === "r.info") return result(await reader.info(ctx));
    if (m === "r.read") {
      if (Number(a[2]) > MAX_FILE_BYTES) return { ok: false, error: { code: "file_too_large", message: `read of ${MIB(Number(a[2]))} refused: over the ${MIB(MAX_FILE_BYTES)} limit` } };
      return result(await reader.read(a[1], a[2], ctx));
    }
    if (m === "r.scanLines") return result(await reader.scanLines(a[1], ctx));
    if (m === "r.close") { readers.delete(a[0]); await reader.close(ctx); return { ok: true, value: null }; }
    return { ok: false, error: { code: "not_supported", message: `unsupported ${m}` } };
  }
  return { call, get readers() { return readers.size; } };
}
