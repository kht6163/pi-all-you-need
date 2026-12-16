// The remote helper's fs mode (Stage 3.9d, D163; the wiki's SSH remote projects design §6.3, §6.4): the JSON line
// protocol of src/fs-helper.ts ({"ready": true}, {id, m, a, c?} -> {id, r}, bytes as {"__b64"}) over src/fs-ops.ts, so
// HelperPool drives it like the local helper, plus what a remote host needs because there is no mount namespace there:
// - the start line {root, nonce}: the root must be its own real path and a folder ({"ready": false, "reason":
//   "project_missing" | "project_replaced"} otherwise; the server caches it as the project's state, §5.5);
// - every path argument confined to the root inside the helper (src/ssh/confine.ts, the port of confined-env.ts
//   confinePath), relative ones against the first existing folder of the request's `c`;
// - the batch methods that save round trips over SSH (scanContext, readCapped, scanCommands, walk, kind, head,
//   repoAbove, confine), each the walk its local counterpart does (named at each); worktreeAdd and worktreeCheck (Stage
//   6.8d, 6.8e: a session's worktree and its repository's check, each in one call, the git steps run as the run mode
//   runs a command) come from src/ssh/remote-worktree.ts;
// - {"m": "ping"} lines keep it alive; it exits after SSH_LIMITS.helperIdleMs without input, at its stdin's end, on
//   SIGTERM / SIGHUP (each after its worktree steps' end, Stage 6.8d), or on a line over SSH_LIMITS.lineBytes. An
//   answer longer than that line cap is replaced by an error answer.
// Answers carry RAW file text: the server masks what it shows or puts in a prompt.
import { appendFileSync, closeSync, constants, existsSync, fchmodSync, fstatSync, futimesSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { COPY_MAX_BYTES, COPY_MAX_FILES, COPY_MODE_BITS, createFsOps, fileInfosWith, MAX_FILE_BYTES, notCopied, type CopyIntoAnswer } from "../fs-ops.ts";
import type { KeyOs } from "../platform/path-key.ts";
import { confineWith, folderOf, POSIX, WIN32, type ConfineFlavor, type ConfineIo } from "./confine.ts";

/** The path flavor of the OS the helper runs on (Windows: Stage 3.9d2, §6.9). */
export const hostFlavor = (platform: string = process.platform): ConfineFlavor => (platform === "win32" ? WIN32 : POSIX);
import { NONCE, syncLine } from "./frames.ts";
import { LineSplitter } from "../line-split.ts";
import { SSH_LIMITS } from "./types.ts";
import { hostTmp } from "../session-tmp.ts";
import { isSystemName, PROJECT_SYSTEM_DIR, readRaw, saveRaw, SYSTEM_FILE_MAX, type RawFile } from "../system-file-io.ts";
import type { HelperErrorCode } from "./helper-codes.ts";

declare const PIAYN_TEST_BUILD: boolean;
const testBuild = typeof PIAYN_TEST_BUILD !== "undefined" && PIAYN_TEST_BUILD;

const IO: ConfineIo & { stat(p: string): Promise<{ isDirectory(): boolean }> } = { realpath, lstat, stat };

/** The methods whose first argument is a path (confined-env.ts PATH_METHODS, the reader's open, an upload's create). */
const ONE_PATH = new Set(["absolutePath", "readTextFile", "readTextLines", "readBinaryFile", "writeFile", "appendFile", "truncateFile",
  "flushFile", "flushDir", "fileInfo", "listDir", "canonicalPath", "exists", "createDir", "remove", "openBinaryReader", "createNewFile"]);
const READER = new Set(["r.info", "r.read", "r.scanLines", "r.close"]);
const TEST_ONLY = new Set(["__sleep", "__fds"]);

/** What the start line's root is: ok, or the reason the helper refuses to start. */
export function rootState(root: unknown, flavor: ConfineFlavor = hostFlavor()): "ok" | "project_missing" | "project_replaced" {
  if (typeof root !== "string" || !flavor.path.isAbsolute(root) || root.includes("\0") || (flavor.name === "win32" && /^[\\/]{2}/.test(root))) return "project_missing";
  let real: string;
  try { real = realpathSync.native(root); } catch { return "project_missing"; }
  if (real !== root) return "project_replaced"; // a link swapped in, or a folder moved: not the project that was added
  try { return statSync(real).isDirectory() ? "ok" : "project_replaced"; } catch { return "project_missing"; }
}

const fail = (code: HelperErrorCode, message: string, path?: string) => ({ ok: false, error: { code, message, ...(path === undefined ? {} : { path }) } });
const denied = (p: unknown, e: any) => fail("permission_denied", String(e?.message ?? e), typeof p === "string" ? p : undefined);
const b64 = (u: Uint8Array) => ({ __b64: Buffer.from(u).toString("base64") });

/** What a batch method defined outside this file gets of the helper (src/ssh/remote-worktree.ts, Stage 6.8d). */
export type FsTools = {
  root: string; flavor: ConfineFlavor;
  dirIn(p: unknown): Promise<string>;
  kind(o: { path: string; follow?: boolean }): Promise<string>;
  repoAbove(): Promise<boolean>;
  appendExclude(): Promise<unknown>;
  copyNew(o: { from: string; into: string; files: string[]; max: number }): Promise<{ skipped: string[] }>;
  /** (Stage 10.3c) files of one checkout copied into another, never under a link or over a file there (copyInto) */
  copyInto(o: { from: string; into: string; files: string[]; max: number; maxFiles?: number }): Promise<CopyIntoAnswer>;
  /** (Stage 6.9a) a new file inside the root (never over anything: O_EXCL, no link followed), its folders made */
  newFile(path: string, text: string): Promise<void>;
  /** (Stage 6.9a) a small regular file inside the root (no link followed): its text, else undefined; removed (a link: itself) */
  smallFile(path: string, max: number): Promise<string | undefined>;
  removeFile(path: string): Promise<void>;
};
/** More batch methods, made from the helper's tools (src/ssh/remote-helper.ts gives the worktree's). */
export type MoreBatch = (t: FsTools) => Record<string, (o: any, c: unknown) => Promise<unknown>>;

/** One fs-mode helper over `root` (already checked by rootState); `more`: batch methods of other files. */
/** `keyOs`: whose path key the hiding rules compare names by (the host's; tests give another). */
export function createRemoteFs(root: string, flavor: ConfineFlavor = hostFlavor(), more?: MoreBatch, keyOs: KeyOs = process.platform) {
  const ops = createFsOps(new NodeExecutionEnv({ cwd: root }));
  const P = flavor.path;
  const confine = async (p: unknown, c: unknown) => confineWith(IO, flavor, root, await folderOf(IO, flavor, root, c), p as string, null);
  const insideRoot = (p: string) => flavor.inside(p, root);
  const insideRootOnly = insideRoot;

  async function call(m: string, a: any[], c: unknown): Promise<unknown> {
    if (ONE_PATH.has(m)) {
      let s: string;
      try { s = await confine(a[0], c); } catch (e) { return denied(a[0], e); }
      // Windows has no O_NOFOLLOW: an upload's new name is checked by lstat first (not atomic; Q1 accepts it, §6.9)
      if (m === "createNewFile" && flavor.name === "win32") { try { lstatSync(s); return fail("already_exists", `already exists: ${a[0]}`, s); } catch {} }
      return ops.call(m, [s, ...a.slice(1)]);
    }
    // (Stage 12.6k) each path confined as fileInfo's is (one outside the root: null, as one not there)
    if (m === "fileInfos") return fileInfosWith(a[0], async (p) => ops.call("fileInfo", [await confine(p, c)]));
    if (m === "renameFile") {
      let x: string, y: string;
      try { x = await confine(a[0], c); y = await confine(a[1], c); } catch (e) { return denied(`${a[0]} -> ${a[1]}`, e); }
      return ops.call(m, [x, y]);
    }
    if (READER.has(m) || (testBuild && TEST_ONLY.has(m))) return ops.call(m, a);
    const batch = BATCH[m];
    if (batch) {
      try { return { ok: true, value: await batch(a[0] ?? {}, c) } as const; }
      catch (e: any) { return e?.message?.startsWith("path outside") ? denied(a[0]?.path, e) : fail(fsCode(e), String(e?.message ?? e)); }
    }
    return fail("not_supported", `unsupported ${m}`);
  }

  /** The session folder of a batch call: its own cwd (when an existing folder inside the root), else the request's c. */
  const folder = (o: any, c: unknown) => folderOf(IO, flavor, root, [...(typeof o?.cwd === "string" ? [o.cwd] : []), ...(Array.isArray(c) ? c : [])]);

  const BATCH: Record<string, (o: any, c: unknown) => Promise<unknown>> = {
    /** The confined real path of a path (ProjectBackend.locate's safe(), one round trip). */
    confine: async (o, c) => confine(o?.path, c),
    /** lstat (or stat with follow) of an absolute path, inside the root or not (worktrees look at the root's .git): its kind only. */
    kind: async (o) => {
      const p = String(o?.path ?? "");
      // (Stage 10.8l, SR9 O4) rootState's rule: on Windows a UNC or device path (\\srv\share, \\?\) is never looked at
      if (!P.isAbsolute(p) || p.includes("\0") || (flavor.name === "win32" && /^[\\/]{2}/.test(p))) return "missing";
      try {
        const st = o?.follow ? statSync(p) : (await lstat(p));
        return st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : st.isFile() ? "file" : "other";
      } catch { return "missing"; }
    },
    /**
     * (Stage 10.8a) A helper's start check (rootState) of an absolute path, inside the root or not: a marked remote
     * project's look, answered by its host's own helper (src/ssh/remote.ts hostLook) instead of a helper of that
     * project started for it. Its answer is the three values a helper started at that path gives (ok, project_missing,
     * project_replaced) — nothing it reads; like kind above.
     */
    rootState: async (o) => rootState(o?.path, flavor),
    /** Whether a folder above the root has a .git (worktrees.ts repositoryAbove; existence only, review I10). */
    repoAbove: async () => {
      for (let d = P.dirname(root); ; d = P.dirname(d)) {
        if (existsSync(P.join(d, ".git"))) return true;
        if (P.dirname(d) === d) return false;
      }
    },
    /**
     * At most `max` bytes (<= MAX_FILE_BYTES) of a regular file inside the root, opened without following a final link
     * and without blocking, checked on the descriptor (context-files.ts readCapped, minus the masking: the server masks).
     */
    readCapped: async (o, c) => {
      const max = Math.floor(Number(o?.max));
      if (!(max >= 0 && max <= MAX_FILE_BYTES)) throw Object.assign(new Error("max out of range"), { code: "invalid" });
      // (Stage 11.1b, D558) home: a file of the account's ~/.agents/skills (scanCommands' home), confined to that
      // folder's real path instead of the root
      const homeIn = o?.home === true ? homeSkills()?.real : undefined;
      if (o?.home === true && homeIn === undefined) throw new Error(`path outside the project: ${o?.path}`);
      const insideRoot = homeIn === undefined ? insideRootOnly : (p: string) => flavor.inside(p, homeIn);
      const real = homeIn === undefined ? await confine(o?.path, c) : realIn(o?.path, homeIn);
      const fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const st = fstatSync(fd);
        if (!st.isFile()) throw Object.assign(new Error(`not a regular file: ${o?.path}`), { code: "invalid" });
        let viaFd: string | undefined;
        try { viaFd = realpathSync(`/proc/self/fd/${fd}`); } catch { /* no /proc (macOS): the confined path stands */ }
        if (viaFd !== undefined && !insideRoot(viaFd)) throw new Error(`path outside the project: ${o?.path}`);
        const want = Math.min(st.size, max);
        const buf = Buffer.alloc(want);
        let got = 0;
        while (got < want) { const n = readSync(fd, buf, got, want - got, got); if (n <= 0) break; got += n; }
        return { bytes: b64(buf.subarray(0, got)), size: st.size, mtimeMs: st.mtimeMs, truncated: st.size > max };
      } finally { closeSync(fd); }
    },
    /** context-files.ts find(): each folder's first context file from the root (or the worktree top) down to the cwd. */
    scanContext: async (o) => scanContext(String(o?.cwd ?? root), o?.top === undefined ? undefined : String(o.top), names(o?.names)),
    /** prompts.ts find()'s project half: the candidate files (the server reads and parses the changed ones). */
    scanCommands: async (o) => scanCommands(String(o?.cwd ?? root), o?.top === undefined ? undefined : String(o.top), o?.home === true),
    /** files.ts walkFiles: the files under the session folder, nearest folders first, bounded in files and time. */
    walk: async (o, c) => walk(await folder(o, c), clamp(o?.max, 1, 50_000, 20_000), clamp(o?.ms, 1, 10_000, 3_000)),
    /** branch.ts headOf: the session folder's HEAD text in one round trip (review I17), or null. */
    head: async (o, c) => ({ text: (await head(await folder(o, c))) ?? null }),
    // ---- what replaces the server's small bash scripts for a remote project (Stage 3.9d2, §7.7; Windows may have no bash)
    /** worktrees.ts copyNewFiles: the new files git listed (the server ran ls-files) copied from one checkout into another. */
    copyNew: async (o) => copyNew(o),
    /** (Stage 10.3c) worktrees.ts copyIgnoredFiles: the local helper's copyInto (src/fs-ops.ts), here for the host's flavor. */
    copyInto: async (o) => copyInto(o),
    /** worktrees.ts excludeDataFolder: "/.piayn/" once in <root>/.git/info/exclude. */
    appendExclude: async () => appendExclude(),
    /** (Stage 12.3g, D627) the sessions' temporary folders in this root (src/session-tmp.ts hostTmp: make, list, remove, prune). */
    tmp: async (o) => hostTmp(root, o ?? {}, appendExclude),
    /**
     * (Stage 12.5i, D647) The project's <root>/.piayn/SYSTEM.md or APPEND_SYSTEM.md as the web editor reads and saves it
     * (src/system-file-io.ts, the server's own code for a local project): {op: "read", name} -> what is there (its raw
     * bytes, at most SYSTEM_FILE_MAX + 1, and version); {op: "save", name, text, version} -> the checked save here on the
     * host (the folder a real one inside the root, made 755 when missing; the file a regular one or none, never a link
     * followed; written only when its version is still `version`; atomic; its mode kept, a new one 644) and what is
     * there afterwards, or {refused}. Raw bytes: the server masks and refuses a file or text that holds a secret.
     */
    systemFile: async (o) => {
      if (!isSystemName(o?.name)) throw Object.assign(new Error("not a system file name"), { code: "invalid" });
      const at = { dir: P.join(root, PROJECT_SYSTEM_DIR), root, name: o.name, dirMode: 0o755, fileMode: 0o644 };
      const wire = (f: RawFile | { refused: string; detail?: string }) => ("refused" in f ? f : f.state === "file" ? { state: "file", bytes: b64(f.raw), version: f.version } : f);
      if (o?.op === "read") return wire(readRaw(flavor, at));
      if (o?.op !== "save" || typeof o.text !== "string" || typeof o.version !== "string") throw Object.assign(new Error("bad systemFile call"), { code: "invalid" });
      if (Buffer.byteLength(o.text) > SYSTEM_FILE_MAX) throw Object.assign(new Error("text too large"), { code: "invalid" });
      return wire(saveRaw(flavor, at, o.text, o.version));
    },
    /** changes.ts countNew: the lines of new files (all added), binary ones (a NUL in the first 8000 bytes) without counts. */
    countNew: async (o, c) => countNew(await folder(o, c), o?.paths),
  };

  /** A relative path git gave ("/" separated): no absolute path, no ".." part, no NUL. */
  const relOk = (f: unknown): f is string => typeof f === "string" && f !== "" && !f.includes("\0") && !P.isAbsolute(f) && !f.split(/[\\/]/).includes("..");
  const dirIn = async (p: unknown) => {
    const real = await confine(p, undefined);
    if (!statSync(real).isDirectory()) throw Object.assign(new Error(`not a folder: ${p}`), { code: "ENOTDIR" });
    return real;
  };
  /** worktrees.ts copyNewFiles: copyInto's rules (Stage 10.3c), its answer the files left out for size. */
  async function copyNew(o: any) { return { skipped: (await copyInto({ ...o, maxFiles: 100_000 })).skipped.filter((s) => s.why === "size").map((s) => s.path) }; }
  /**
   * (Stage 10.3c, design 10.3 03 §3) Files of one checkout copied into another (a new worktree's ignored files, the
   * carry's new files), safe when the two trees differ (a base branch other than the source's HEAD may track a link
   * where the source has a folder): a source that is a regular file whose real path is inside `from`; the target's
   * folders walked one by one — a link or anything but a folder there: the file is not copied (its folders are never
   * followed), a missing one made alone (a recursive mkdir follows links); the file made new (O_EXCL, no link
   * followed; a file there stays: the base's tracked one wins) and checked on its descriptor to be inside `into`;
   * its mode and times kept (cp -p). `max`: the bytes copied at most (a file past them: skipped "size"), `maxFiles` the
   * files (`more`: some not looked at). The answer is src/fs-ops.ts copyIntoSync's (the local helper's copyInto, Stage
   * 10.3b), for either path flavor of the host.
   */
  async function copyInto(o: any): Promise<CopyIntoAnswer> {
    const from = await dirIn(o?.from), into = await dirIn(o?.into);
    const max = clamp(o?.max, 0, COPY_MAX_BYTES, COPY_MAX_BYTES), maxFiles = clamp(o?.maxFiles, 0, 100_000, COPY_MAX_FILES);
    const files: unknown[] = Array.isArray(o?.files) ? o.files.slice(0, 100_000) : [];
    const answer: CopyIntoAnswer = { copied: [], skipped: [], more: false };
    const skip = (path: string, why: CopyIntoAnswer["skipped"][number]["why"]) => { answer.skipped.push({ path, why }); };
    let total = 0;
    const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
    /** the target's folder for `parts`, each one a real folder (made when missing), else undefined */
    const folderFor = (parts: string[]): string | undefined => {
      let d = into;
      for (const part of parts) {
        d = P.join(d, part);
        let st: import("node:fs").Stats | undefined;
        try { st = lstatSync(d); } catch {}
        if (!st) {
          try { mkdirSync(d); } catch (e: any) { if (e?.code !== "EEXIST") return undefined; }
          try { st = lstatSync(d); } catch { return undefined; }
        }
        if (!st.isDirectory()) return undefined; // (a link, a file: never followed)
      }
      return d;
    };
    for (const f of files) {
      if (!relOk(f)) continue;
      const parts = f.split(/[\\/]/).filter(Boolean);
      // (Stage 10.5t, SR5 S5) by the host's path key, as the local copyInto (src/fs-ops.ts notCopied, D514): on a macOS or
      // Windows host `.GIT/config` is the repository's own and `.Piayn/` piayn's folder
      if (notCopied(parts.join("/"), keyOs)) continue;
      if (answer.copied.length >= maxFiles) { answer.more = true; break; }
      const at = P.join(from, f);
      let st: import("node:fs").Stats;
      try { st = lstatSync(at); } catch { skip(f, "not_file"); continue; }
      if (!st.isFile()) { skip(f, "not_file"); continue; } // regular files only: no links, no devices
      try { if (!flavor.inside(await confine(at, undefined), from)) { skip(f, "outside"); continue; } } catch { skip(f, "outside"); continue; }
      if (total + st.size > max) { skip(f, "size"); continue; }
      const dir = folderFor(parts.slice(0, -1));
      if (dir === undefined) { skip(f, "link"); continue; }
      const dst = P.join(dir, parts.at(-1)!);
      try { lstatSync(dst); skip(f, "exists"); continue; } catch { /* free */ }
      let out: number;
      try { out = openSync(dst, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, st.mode & COPY_MODE_BITS & 0o777); } catch { skip(f, "exists"); continue; }
      let ok = false, size = 0;
      try {
        let viaFd: string | undefined;
        try { viaFd = realpathSync(`/proc/self/fd/${out}`); } catch { /* no /proc (macOS): the walked folders stand */ }
        if (viaFd !== undefined && !flavor.inside(viaFd, into)) continue;
        const src = openSync(at, constants.O_RDONLY | NOFOLLOW | (constants.O_NONBLOCK ?? 0));
        try {
          if (!fstatSync(src).isFile()) continue;
          // (Stage 10.3s, SR3 S3) the source on its descriptor inside `from` too (a parent swapped for a link since confine)
          let srcFd: string | undefined;
          try { srcFd = realpathSync(`/proc/self/fd/${src}`); } catch { /* no /proc (macOS, Windows): confine above stands */ }
          if (srcFd !== undefined && !flavor.inside(srcFd, from)) continue;
          const buf = Buffer.alloc(64 * 1024);
          let pos = 0;
          for (;;) {
            const n = readSync(src, buf, 0, buf.length, pos);
            if (n <= 0) break;
            for (let w = 0; w < n;) w += writeSync(out, buf, w, n - w);
            pos += n;
            if (total + pos > max) throw Object.assign(new Error("grew"), { code: "GREW" });
          }
          size = pos;
        } finally { closeSync(src); }
        try { fchmodSync(out, st.mode & COPY_MODE_BITS); futimesSync(out, st.atimeMs / 1000, st.mtimeMs / 1000); } catch { /* cp -p keeps what it can */ }
        const dt = fstatSync(out);
        answer.copied.push({ path: f, size: dt.size, mtimeMs: dt.mtimeMs });
        ok = true;
      } catch (e: any) { skip(f, e?.code === "GREW" ? "size" : "failed"); } finally {
        closeSync(out);
        if (!ok) try { unlinkSync(dst); } catch {}
      }
      if (ok) total += size;
      else if (!answer.skipped.length || answer.skipped.at(-1)!.path !== f) skip(f, "outside");
    }
    return answer;
  }
  /**
   * A worktree make's claim (src/ssh/remote-worktree.ts, Stage 6.9a): a new file inside the root, its folders made;
   * EEXIST / ELOOP (a name taken) as such. A folder swapped for a link meanwhile: the file is checked on its descriptor
   * (as readCapped) and removed again when it landed outside the root.
   */
  async function newFile(p: string, text: string) {
    const real = await confine(p, undefined);
    mkdirSync(P.dirname(real), { recursive: true });
    const fd = openSync(real, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    try {
      let viaFd: string | undefined;
      try { viaFd = realpathSync(`/proc/self/fd/${fd}`); } catch { /* no /proc (macOS): the confined path stands */ }
      if (viaFd !== undefined && !insideRoot(viaFd)) { unlinkSync(viaFd); throw new Error(`path outside the project: ${p}`); }
      writeSync(fd, text);
    } finally { closeSync(fd); }
  }
  async function smallFile(p: string, max: number): Promise<string | undefined> {
    let real: string;
    try { real = await confine(p, undefined); } catch { return undefined; }
    let fd: number;
    try { fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return undefined; }
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > max) return undefined;
      const buf = Buffer.alloc(st.size);
      let got = 0;
      while (got < st.size) { const n = readSync(fd, buf, got, st.size - got, got); if (n <= 0) break; got += n; }
      return buf.subarray(0, got).toString("utf8");
    } finally { closeSync(fd); }
  }
  async function removeFile(p: string) {
    // (its folder confined; the name itself unlinked, never followed)
    const at = P.join(await dirIn(P.dirname(p)), P.basename(p));
    try { unlinkSync(at); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
  }
  async function appendExclude() {
    const file = await confine(P.join(root, ".git", "info", "exclude"), undefined);
    mkdirSync(P.dirname(file), { recursive: true });
    let text = "";
    try { text = readFileSync(file, "utf8"); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
    if (text.split(/\r?\n/).includes("/.piayn/")) return { changed: false };
    appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}/.piayn/\n`);
    return { changed: true };
  }
  async function countNew(cwd: string, paths: unknown) {
    const out: ({ path: string; added: number; removed: 0 } | { path: string; binary: true })[] = [];
    for (const f of Array.isArray(paths) ? paths.slice(0, 200) : []) {
      if (typeof f !== "string" || !f || f.includes("\0")) continue;
      try {
        const real = await confineWith(IO, flavor, root, cwd, f, null);
        const st = statSync(real);
        if (!st.isFile() || st.size > 2_000_000) continue;
        const buf = readFileSync(real);
        if (buf.subarray(0, 8000).includes(0)) { out.push({ path: f, binary: true }); continue; }
        let n = 0;
        for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++;
        if (buf.length && buf[buf.length - 1] !== 10) n++;
        out.push({ path: f, added: n, removed: 0 });
      } catch { /* gone or outside: no count, as the script skips it */ }
    }
    return out;
  }

  // ---- the batch walks ----------------------------------------------------------------------------------------
  const lexInside = (p: string, d: string) => flavor.inside(P.resolve(p), P.resolve(d));
  /** The folders from cwd up to `to`, `to` first (cwd outside: `to` alone). */
  function chain(cwd: string, to: string): string[] {
    let d = P.resolve(cwd);
    const r = P.resolve(to);
    if (!lexInside(d, r)) return [r];
    const out: string[] = [];
    for (;;) {
      out.unshift(d);
      if (d === r) return out;
      const up = P.dirname(d);
      if (up === d) return out;
      d = up;
    }
  }
  type Found = { path: string; real: string; size: number; mtimeMs: number };
  /** A regular file whose real path is inside the root (links followed only to there), or undefined. */
  function fileIn(path: string, maxSize = Infinity, within: (p: string) => boolean = insideRoot): Found | undefined {
    try {
      const st = statSync(path);
      if (!st.isFile() || st.size > maxSize) return undefined;
      const real = realpathSync(path);
      return within(real) ? { path, real, size: st.size, mtimeMs: st.mtimeMs } : undefined;
    } catch { return undefined; }
  }
  /**
   * (Stage 11.1b, D558) The account's ~/.agents/skills on this host (the helper's home: HOME, else the account's) and
   * its real path, when it is a folder; its skills are confined to that real path (links followed only to there).
   */
  function homeSkills(): { dir: string; real: string } | undefined {
    let h: string;
    try { h = homedir(); } catch { return undefined; }
    if (!h || !P.isAbsolute(h) || h.includes("\0")) return undefined;
    const dir = P.join(h, ".agents", "skills");
    try { const real = realpathSync(dir); return statSync(real).isDirectory() ? { dir, real } : undefined; } catch { return undefined; }
  }
  /** An absolute path's real path when it is inside `dir` (a real path), else an error ("path outside": denied). */
  function realIn(p: unknown, dir: string): string {
    const s = String(p ?? "");
    if (!P.isAbsolute(s) || s.includes("\0")) throw new Error(`path outside the project: ${s}`);
    const real = realpathSync(s);
    if (!flavor.inside(real, dir)) throw new Error(`path outside the project: ${s}`);
    return real;
  }
  function scanContext(cwd: string, top: string | undefined, list: string[]): Found[] {
    const r = root;
    const w = top !== undefined && lexInside(top, r) && P.resolve(top) !== r && lexInside(cwd, top) ? P.resolve(top) : undefined;
    const fileOf = (dir: string) => { for (const n of list) { const f = fileIn(P.join(dir, n)); if (f) return f; } return undefined; };
    const out: Found[] = [];
    const seen = new Set<string>();
    const add = (f: Found | undefined) => { if (f && !seen.has(f.real)) { seen.add(f.real); out.push(f); } };
    if (w !== undefined && !fileOf(w)) add(fileOf(r));
    for (const d of chain(cwd, w ?? r)) add(fileOf(d));
    return out;
  }
  const COMMAND_FILE_MAX = 64 * 1024, DIR_ENTRIES_MAX = 1000, SKILL_DEPTH = 4, CANDIDATES_MAX = 1000;
  const NAME_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;
  function entries(dir: string) {
    let list: string[];
    try { list = readdirSync(dir).sort().slice(0, DIR_ENTRIES_MAX); } catch { return []; }
    return list.flatMap((name) => {
      const path = P.join(dir, name);
      try { const st = statSync(path); return [{ name, path, file: st.isFile(), dir: st.isDirectory() }]; } catch { return []; }
    });
  }
  function scanCommands(cwd: string, top: string | undefined, home = false) {
    // prompts.ts folders(): nearest first, up to the root (or the worktree top holding the cwd)
    let to = root;
    if (top !== undefined && lexInside(top, root) && lexInside(cwd, top)) to = P.resolve(top);
    const dirs = lexInside(cwd, root) ? chain(cwd, to).reverse() : [root];
    const walkedRoot = dirs[dirs.length - 1] === root;
    const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
    const kind = (...sub: string[]) => {
      const l = dirs.map((d) => P.join(d, ...sub));
      if (!walkedRoot && !l.some(isDir)) l.push(P.join(root, ...sub));
      return l;
    };
    const prompts: Found[] = [];
    for (const d of kind(".pi", "prompts")) {
      for (const e of entries(d)) {
        if (prompts.length >= CANDIDATES_MAX) break;
        if (e.file && e.name.endsWith(".md") && NAME_RE.test(e.name.slice(0, -3))) { const f = fileIn(e.path, COMMAND_FILE_MAX); if (f) prompts.push(f); }
      }
    }
    const skillsIn = (skills: (Found & { top: boolean })[], within: (p: string) => boolean, dir: string, depth: number) => {
      if (depth > SKILL_DEPTH || skills.length >= CANDIDATES_MAX) return;
      let real: string;
      try { real = realpathSync(dir); } catch { return; }
      if (!within(real)) return;
      const list = entries(dir);
      const own = list.find((e) => e.name === "SKILL.md" && e.file);
      if (own) { const f = fileIn(own.path, COMMAND_FILE_MAX, within); if (f) skills.push({ ...f, top: false }); return; }
      for (const e of list) {
        if (skills.length >= CANDIDATES_MAX) return;
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        if (e.dir) skillsIn(skills, within, e.path, depth + 1);
        else if (e.file && depth === 0 && e.name.endsWith(".md")) { const f = fileIn(e.path, COMMAND_FILE_MAX, within); if (f) skills.push({ ...f, top: true }); }
      }
    };
    const skills: (Found & { top: boolean })[] = [];
    for (const d of kind(".pi", "skills")) skillsIn(skills, insideRoot, d, 0);
    for (const d of kind(".agents", "skills")) skillsIn(skills, insideRoot, d, 0);
    if (!home) return { prompts, skills };
    // (Stage 11.1b, D558) the account's ~/.agents/skills too, confined to its real path (readCapped's home)
    const hs = homeSkills(), homeFound: (Found & { top: boolean })[] = [];
    if (hs) skillsIn(homeFound, (p) => flavor.inside(p, hs.real), hs.dir, 0);
    return { prompts, skills, home: homeFound };
  }
  const SKIP = new Set(["node_modules", "__pycache__", "bower_components", "venv", "site-packages", "target", "dist-newstyle"]);
  function walk(cwd: string, max: number, ms: number) {
    const deadline = Date.now() + ms;
    const files: string[] = [];
    const queue = [""];
    for (let i = 0; i < queue.length; i++) {
      if (files.length >= max || Date.now() > deadline) return { files, truncated: true };
      const dir = queue[i]!;
      let ents: import("node:fs").Dirent[];
      try { ents = readdirSync(dir === "" ? cwd : P.join(cwd, dir), { withFileTypes: true }); } catch { continue; }
      const sorted = ents.filter((e) => e.name && !e.name.includes("/")).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const e of sorted) {
        const path = dir === "" ? e.name : `${dir}/${e.name}`;
        if (e.isDirectory()) { if (!e.name.startsWith(".") && !SKIP.has(e.name) && queue.length - i <= max) queue.push(path); }
        else if (files.length < max) files.push(path);
        else return { files, truncated: true };
      }
    }
    return { files, truncated: false };
  }
  const HEAD_MAX = 4096;
  async function readSmall(path: string): Promise<string | undefined> {
    let real: string;
    try { real = await confineWith(IO, flavor, root, root, path, null); } catch { return undefined; }
    try {
      const st = statSync(real);
      if (!st.isFile() || st.size > HEAD_MAX) return undefined;
      const fd = openSync(real, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const buf = Buffer.alloc(HEAD_MAX + 1);
        const n = readSync(fd, buf, 0, buf.length, 0);
        return n > HEAD_MAX ? undefined : buf.subarray(0, n).toString("utf8");
      } finally { closeSync(fd); }
    } catch { return undefined; }
  }
  async function head(folderReal: string): Promise<string | undefined> {
    const dotGit = P.join(folderReal, ".git");
    const direct = await readSmall(P.join(dotGit, "HEAD"));
    if (direct !== undefined) return direct;
    const pointer = await readSmall(dotGit);
    const m = pointer === undefined ? null : /^gitdir: (.+)$/m.exec(pointer);
    const gitDir = m?.[1]!.trim();
    if (!gitDir) return undefined;
    return readSmall(P.join(P.resolve(folderReal, gitDir), "HEAD"));
  }

  if (more) Object.assign(BATCH, more({ root, flavor, dirIn, kind: (o) => BATCH.kind!(o, undefined) as Promise<string>, repoAbove: () => BATCH.repoAbove!({}, undefined) as Promise<boolean>, appendExclude, copyNew, copyInto, newFile, smallFile, removeFile }));
  return { call, readers: () => ops.readers };
}

/** A node error as the env's FileError codes (pi-durable env FileErrorCode). */
export function fsCode(e: any): HelperErrorCode {
  switch (e?.code) {
    case "ENOENT": return "not_found";
    case "EACCES": case "EPERM": return "permission_denied";
    case "ENOTDIR": return "not_directory";
    case "EISDIR": return "is_directory";
    case "invalid": case "ELOOP": return "invalid";
    case "not_supported": return "not_supported"; // (a method this host cannot run: worktreeAdd on Windows)
    default: return "unknown";
  }
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const NAME = /^[A-Za-z0-9._-]{1,64}$/;
/** The context file names asked for (plain names only, at most 16; context-files.ts CONTEXT_FILE_NAMES). */
function names(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && NAME.test(x) && x !== "." && x !== "..").slice(0, 16);
}

/** The line reader of the fs mode: whole lines of at most `max` bytes (a longer one ends the helper). */
function lineReader(onLine: (line: string) => void, onEnd: () => void, max: number) {
  // (Stage 11.4r, AU3 #14: O(n) — a 10 MiB write's line was looked through from its start with each chunk)
  const split = new LineSplitter(max);
  process.stdin.on("data", (chunk: Uint8Array) => {
    let lines: string[];
    try { lines = split.push(chunk); } catch { process.exit(3); }
    for (const line of lines) onLine(line);
  });
  process.stdin.on("end", onEnd);
}

/**
 * The fs mode's process: the start line, the sync line, ready, then requests until stdin ends or the helper idles out.
 * `ending` (Stage 6.8d: the worktree's steps, remote-worktree.ts endSteps) runs before it exits then, and on SIGTERM
 * or SIGHUP; at most SSH_LIMITS.worktree.endMs and a second.
 */
export function fsMode(more?: MoreBatch, ending?: () => Promise<void>): void {
  let ops: ReturnType<typeof createRemoteFs> | undefined;
  let idleMs: number = SSH_LIMITS.helperIdleMs;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(idle);
    const bound = setTimeout(() => process.exit(0), SSH_LIMITS.worktree.endMs + 1000);
    (ending ? ending() : Promise.resolve()).catch(() => undefined).then(() => { clearTimeout(bound); process.exit(0); });
  };
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
  const touch = () => { clearTimeout(idle); if (!stopping) idle = setTimeout(stop, idleMs); };
  const write = (v: unknown) => {
    let line = JSON.stringify(v);
    if (line.length > SSH_LIMITS.lineBytes) line = JSON.stringify({ id: (v as any)?.id, r: fail("file_too_large", "the answer is over the helper's line limit") });
    process.stdout.write(`${line}\n`);
  };
  touch();
  lineReader((line) => {
    if (stopping) return;
    touch();
    if (!line) return;
    let msg: any;
    try { msg = JSON.parse(line); } catch { process.exit(3); }
    if (!ops) {
      // the start line: {root, nonce} (a test build may shorten the idle time)
      if (!msg || typeof msg.nonce !== "string" || !NONCE.test(msg.nonce)) process.exit(2);
      if (testBuild && Number.isFinite(msg.__idleMs)) { idleMs = Number(msg.__idleMs); touch(); }
      process.stdout.write(syncLine(msg.nonce));
      const state = rootState(msg.root);
      if (state !== "ok") { process.stdout.write(`${JSON.stringify({ ready: false, reason: state })}\n`, () => process.exit(0)); return; }
      ops = createRemoteFs(msg.root, hostFlavor(), more);
      write({ ready: true });
      return;
    }
    if (msg?.m === "ping" && msg.id === undefined) return; // keep-alive (HelperPool pingMs): no answer
    const { id, m, a, c } = msg ?? {};
    if (typeof m !== "string" || !Array.isArray(a ?? [])) { write({ id, r: fail("invalid", "bad request") }); return; }
    ops.call(m, a ?? [], c).then(
      (r) => write({ id, r }),
      (e) => write({ id, r: fail("unknown", String(e?.message ?? e)) }),
    );
  }, stop, SSH_LIMITS.lineBytes);
}
