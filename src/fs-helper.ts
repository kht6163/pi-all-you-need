// Runs INSIDE the bwrap sandbox (bundled to data/run/fs-helper.js at server start). Serves the file operations of
// read/write/edit over JSON lines on stdin/stdout. Because it runs in the sandbox's mount namespace, where only the
// project folder (plus read-only /usr and a few /etc files) exists, a symlink swapped in after the host's path check can
// never reach a host path outside the project: there is nothing there to reach (no TOCTOU window to the host fs).
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { constants, readdirSync } from "node:fs";
import { open, unlink } from "node:fs/promises";

// The server's umask (077) is inherited: files written in a project are normal 644 files, as the bash sandbox's
// (entry.sh umask 022). The default workspace itself stays 700.
process.umask(0o022);
const workspace = process.argv[2]!; // the project root
const env: any = new NodeExecutionEnv({ cwd: workspace });
const readers = new Map<number, any>();
let nextReader = 1;

const enc = (v: unknown): unknown => {
  if (v instanceof Uint8Array) return { __b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
};
const dec = (v: any): any => (v && typeof v === "object" && typeof v.__b64 === "string" ? new Uint8Array(Buffer.from(v.__b64, "base64")) : v);
const result = (r: any) => (r && typeof r === "object" && "ok" in r)
  ? (r.ok ? { ok: true, value: enc(r.value) } : { ok: false, error: { code: r.error?.code ?? "unknown", message: String(r.error?.message ?? r.error), path: r.error?.path } })
  : { ok: true, value: enc(r) };

const ALLOWED = new Set(["absolutePath", "canonicalPath", "exists", "fileInfo", "readTextFile", "readTextLines", "readBinaryFile",
  "writeFile", "appendFile", "truncateFile", "flushFile", "createDir", "remove", "renameFile", "listDir"]);

// One size cap for whole-file reads (edit reads the whole file, then diffs it in the server process; the read tool's
// window reads and images go through r.read). Checked with fstat on an O_NONBLOCK descriptor BEFORE any content is read.
export const MAX_FILE_BYTES = 10 * 1024 * 1024; // the single read/edit size cap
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

declare const PIAYN_TEST_BUILD: boolean;

async function call(m: string, a: any[]): Promise<unknown> {
  if (CONTENT_OPS.has(m) && typeof a[0] === "string") {
    const g = await guarded(m, a[0]);
    if (g !== undefined) return g;
  }
  // Test builds only (buildFsHelper(…, true)); the production bundle defines PIAYN_TEST_BUILD=false and drops this.
  if (typeof PIAYN_TEST_BUILD !== "undefined" && PIAYN_TEST_BUILD) {
    if (m === "__sleep") { await new Promise((r) => setTimeout(r, Number(a[0]) || 0)); return { ok: true, value: null }; }
    if (m === "__fds") return { ok: true, value: { fds: readdirSync("/proc/self/fd").length, readers: readers.size } };
  }
  if (m === "createNewFile") return createNew(a[0], dec(a[1]));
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

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let i: number;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line) continue;
    const { id, m, a } = JSON.parse(line);
    call(m, a ?? []).then(
      (r) => process.stdout.write(`${JSON.stringify({ id, r })}\n`),
      (e) => process.stdout.write(`${JSON.stringify({ id, r: { ok: false, error: { code: "unknown", message: String(e?.message ?? e) } } })}\n`),
    );
  }
});
process.stdin.on("end", () => process.exit(0));
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
