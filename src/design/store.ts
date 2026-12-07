// A session's designs on the server (Stage 4.0a, D189; spec §5, §6): $PIAYN_HOME/data/design/<session id>/, made and
// written by the server alone (folders 700, files 600), removed with the session (src/features/design.ts).
//
//   designs.json              {v: 1, rev, designs: Design[]}: the list and every version's metadata (atomic: tmp + rename)
//   comments.json             {v: 1, seq, comments: DesignComment[]}
//   html/<name>/v<n>.html     an HTML design's version (a new version is a new file; none is ever rewritten)
//   archify/<name>/v<n>/      an Archify diagram's version: <name>.html, candidate.json | candidate.archify.md[, receipt.json]
//   check/<id>/v<n>/          a version's last self-check (Stage 4.0e): result.json, <w>x<h>.png (written here, by the server)
//   work/                     the only folder a check run will write (Stage 4.0e's check, 4.0f's edits); emptied at start
//
// No state in memory: the files are the truth (a restart reads the same list). Every change of a session runs in
// order (one promise chain per session). Writes: each folder on the way is made here and checked to be a real folder
// (lstat: a link planted in its place is refused, never followed); a version file is opened with O_EXCL after removing
// whatever is at its path (unlink removes a link, not its target); the index files by tmp + rename. Reads: readInside
// (O_NOFOLLOW, the opened file's own path inside the session's folder, a regular file). Nothing outside this folder is read or written here
// (the routes read the project's file or the Archify folder and pass the text in).
//
// Limits (src/design/limits.ts, spec §5 / Q3): a version's bytes (413 too_large), designs per session and the session's
// bytes (413 design_full), 100 versions per design (past it the oldest version without a comment is removed, counted
// in `pruned` for the version row's "earlier versions removed"), comments per design and their length.
// A version whose HTML is the same as the design's newest one (sha256) is not added (`added: false`): saving the same
// page again, or importing an Archify artifact that is already the newest version.
// A known secret in the page or the candidate is refused (422 secret_in_file): a page is served as it is (masking
// would break the HTML), so it must not hold one (spec §13 S7).
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, rmSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { sameOpened } from "../fs-ops.ts";
import { writeFileAtomic } from "../home.ts";
import { containsKnownSecret, maskAll, maskClip } from "../mask.ts";
import { scanHtml, type DesignIds } from "./ids.ts";
import {
  DESIGN_COMMENT_CHARS, DESIGN_COMMENTS, DESIGN_DATA, DESIGN_PER_SESSION, DESIGN_SESSION_BYTES, DESIGN_VERSION_BYTES, DESIGN_VERSIONS,
  designId, designNameOk, parseDesignId, type DesignSource,
} from "./limits.ts";
import { Refusal } from "../refusal.ts";
import { NUM_ID } from "../ids.ts";

export type VersionOrigin = "pi" | "edit" | "restore" | "import";
export type DesignVersion = {
  n: number; at: number; origin: VersionOrigin; from?: number; sha256: string; size: number; ids?: DesignIds;
  check?: { status: "pass" | "fail" | "skipped"; at: number };
};
export type Design = { id: string; source: DesignSource; name: string; title?: string; type?: string; createdAt: number; versions: DesignVersion[]; pruned?: number;
  /** The index's rev at its newest version (the list's order: newest change first, also within one millisecond). */
  touched?: number };
export type DesignIndex = { v: 1; rev: number; designs: Design[] };
export type CommentTarget = { kind: "pid" | "node" | "edge" | "block" | "selector"; id?: string; selector?: string; tag: string; text: string; at: { x: number; y: number } };
export type DesignComment = { id: string; design: string; version: number; target: CommentTarget; text: string; createdAt: number; updatedAt?: number; resolved: boolean; sentAt?: number };
type CommentFile = { v: 1; seq: number; comments: DesignComment[] };

/** An Archify version's candidate file name. */
export type CandidateFile = "candidate.json" | "candidate.archify.md";
export type AddVersion = {
  source: DesignSource; name: string; origin: VersionOrigin; from?: number; title?: string; type?: string;
  /** The page (an Archify version: its delivered <name>.html). */
  html: string;
  /** Archify only: the candidate it was made from. */
  candidate?: { file: CandidateFile; text: string };
  /** Archify only: the finalize receipt (a summary; Stage 4.0d's onDelivered). */
  receipt?: unknown;
  /** The version's check mark when it is known at save (Stage 4.0d: an Archify version's gates). */
  check?: { status: "pass" | "fail" | "skipped"; at: number };
};
export type VersionRead = { design: Design; version: DesignVersion; html: string; candidate?: { file: CandidateFile; text: string } };

/** A refused store call: the route answers {error, code, params?} with `status`. */
export class DesignError extends Refusal {
  constructor(status: number, code: string, message: string, params?: Record<string, unknown>) { super(code, status, message, params); }
}

export const sha256Of = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const bytesOf = (text: string) => Buffer.byteLength(text, "utf8");
const DIR_MODE = 0o700, FILE_MODE = 0o600;
const CANDIDATES: readonly CandidateFile[] = ["candidate.json", "candidate.archify.md"];

/**
 * A regular file's text when the file itself (not a link: O_NOFOLLOW) is inside `dir` and at most `max` bytes, read on
 * the host; undefined otherwise. Race-free against a folder a run can write (the session's Archify folder, the
 * design folder's work/): the file is opened first, then the opened file is checked to be the one `path` names now,
 * inside `dir`'s real path (src/fs-ops.ts sameOpened: dev / ino; Stage 10.5c, D514 — before, the fd's /proc path, which
 * macOS has not), and its type and size are read from the descriptor, so a link or a folder swapped in after a check
 * reaches nothing outside.
 */
export function readInside(dir: string, path: string, max: number): string | undefined {
  return readInsideBytes(dir, path, max)?.toString("utf8");
}
/** readInside's bytes (a check's screenshot, Stage 4.0e). */
export function readInsideBytes(dir: string, path: string, max: number): Buffer | undefined {
  let fd: number | undefined;
  try {
    const base = realpathSync(dir);
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max) return undefined;
    if (!sameOpened(fd, path, base)) return undefined;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < buf.length) { const n = readSync(fd, buf, off, buf.length - off, off); if (n <= 0) break; off += n; }
    return buf.subarray(0, off);
  } catch { return undefined; } finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
}

export type DesignStoreDeps = {
  /** $PIAYN_HOME/data. */
  dataDir: string;
  log?: (...a: unknown[]) => void;
  /** After any change of a session's designs or comments (src/features/design.ts: refreshState(cid, "design")). */
  changed?: (cid: string) => void;
  /** Smaller limits (tests only; src/design/limits.ts otherwise). */
  limits?: Partial<{ versionBytes: number; versions: number; perSession: number; sessionBytes: number; comments: number }>;
};

export function designStore(deps: DesignStoreDeps) {
  const top = join(deps.dataDir, DESIGN_DATA);
  const log = deps.log ?? (() => {});
  const L = { versionBytes: DESIGN_VERSION_BYTES, versions: DESIGN_VERSIONS, perSession: DESIGN_PER_SESSION, sessionBytes: DESIGN_SESSION_BYTES, comments: DESIGN_COMMENTS, ...deps.limits };
  const cidOk = (cid: unknown) => NUM_ID.test(String(cid));
  const folderOf = (cid: string) => join(top, String(Number(cid)));
  const chains = new Map<string, Promise<unknown>>();
  /** Runs `f` after every earlier change of the session (one at a time per session). */
  const locked = <T>(cid: string, f: () => Promise<T> | T): Promise<T> => {
    const key = String(Number(cid));
    const prev = chains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(f);
    const tail = next.catch(() => {});
    chains.set(key, tail);
    void tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
    return next;
  };

  /** Makes `dir` (and the parents from `top` on), each a real folder (700); throws on a link or a file in the way. */
  const ensureDir = (dir: string) => {
    if (!dir.startsWith(`${top}/`) && dir !== top) throw new Error("outside the design folder");
    mkdirSync(deps.dataDir, { recursive: true, mode: DIR_MODE });
    let at = deps.dataDir;
    for (const part of dir.slice(deps.dataDir.length + 1).split("/")) {
      at = join(at, part);
      try { mkdirSync(at, { mode: DIR_MODE }); } catch (e: any) { if (e?.code !== "EEXIST") throw e; }
      const st = lstatSync(at);
      if (!st.isDirectory() || st.isSymbolicLink()) throw new DesignError(500, "design_folder", `not a folder: ${at}`);
    }
  };
  /** A new file with exactly `text` (600), whatever was at the path removed first (a link: only the link). */
  const writeNew = (path: string, text: string | Uint8Array) => {
    try { lstatSync(path); unlinkSync(path); } catch {}
    const fd = openSync(path, "wx", FILE_MODE);
    try { const b = typeof text === "string" ? Buffer.from(text, "utf8") : Buffer.from(text); let off = 0; while (off < b.length) off += writeSync(fd, b, off, b.length - off); } finally { closeSync(fd); }
  };
  /** A regular file's text inside the session's folder (readInside), at most `max` bytes; undefined otherwise. */
  const readIn = (cid: string, path: string, max: number): string | undefined => {
    for (const d of [top, folderOf(cid)]) { try { const st = lstatSync(d); if (!st.isDirectory() || st.isSymbolicLink()) return undefined; } catch { return undefined; } }
    return readInside(folderOf(cid), path, max);
  };

  const indexPath = (cid: string) => join(folderOf(cid), "designs.json");
  const commentsPath = (cid: string) => join(folderOf(cid), "comments.json");
  const readIndex = (cid: string): DesignIndex => {
    const t = readIn(cid, indexPath(cid), 64 * 1024 * 1024);
    if (t === undefined) return { v: 1, rev: 0, designs: [] };
    try {
      const j = JSON.parse(t);
      if (j?.v === 1 && Array.isArray(j.designs)) return { v: 1, rev: Number.isSafeInteger(j.rev) ? j.rev : 0, designs: j.designs };
    } catch {}
    log(`design index of session ${cid} unreadable: starting empty`);
    return { v: 1, rev: 0, designs: [] };
  };
  const readComments = (cid: string): CommentFile => {
    const t = readIn(cid, commentsPath(cid), 64 * 1024 * 1024);
    if (t === undefined) return { v: 1, seq: 0, comments: [] };
    try {
      const j = JSON.parse(t);
      if (j?.v === 1 && Array.isArray(j.comments)) return { v: 1, seq: Number.isSafeInteger(j.seq) ? j.seq : 0, comments: j.comments };
    } catch {}
    return { v: 1, seq: 0, comments: [] };
  };
  const writeIndex = (cid: string, idx: DesignIndex) => { ensureDir(folderOf(cid)); idx.rev++; writeFileAtomic(indexPath(cid), JSON.stringify(idx), FILE_MODE); };
  const writeComments = (cid: string, c: CommentFile) => {
    ensureDir(folderOf(cid));
    writeFileAtomic(commentsPath(cid), JSON.stringify(c), FILE_MODE);
    // (the comments' rev is the index's: a tab reads both again)
    const idx = readIndex(cid);
    writeIndex(cid, idx);
  };
  const changed = (cid: string) => { try { deps.changed?.(String(Number(cid))); } catch {} };

  const versionDir = (cid: string, d: { source: DesignSource; name: string }) => join(folderOf(cid), d.source === "html" ? "html" : "archify", d.name);
  const versionPaths = (cid: string, d: { source: DesignSource; name: string }, n: number) => d.source === "html"
    ? { html: join(versionDir(cid, d), `v${n}.html`) }
    : { dir: join(versionDir(cid, d), `v${n}`), html: join(versionDir(cid, d), `v${n}`, `${d.name}.html`) };
  const removeVersionFiles = (cid: string, d: Design, n: number) => {
    const p = versionPaths(cid, d, n);
    try { rmSync("dir" in p ? p.dir! : p.html, { recursive: true, force: true }); } catch (e: any) { log(`design ${d.id} v${n} of session ${cid}: ${maskAll(String(e?.message ?? e))}`); }
    try { rmSync(join(folderOf(cid), "check", d.id, `v${n}`), { recursive: true, force: true }); } catch {}
  };
  const sessionBytes = (idx: DesignIndex) => idx.designs.reduce((s, d) => s + d.versions.reduce((t, v) => t + (Number(v.size) || 0), 0), 0);

  const store = {
    /** The session's folder (whether or not it exists). */
    folderOf,
    /** Every design of the session (newest change first). */
    async list(cid: string): Promise<Design[]> {
      if (!cidOk(cid)) return [];
      const d = readIndex(cid).designs.slice();
      const last = (x: Design) => x.versions.at(-1)?.at ?? x.createdAt;
      return d.sort((a, b) => last(b) - last(a) || (b.touched ?? 0) - (a.touched ?? 0));
    },
    /** The session's change counter (the state's design.rev) and design count. */
    async summary(cid: string): Promise<{ count: number; rev: number }> {
      if (!cidOk(cid)) return { count: 0, rev: 0 };
      const idx = readIndex(cid);
      return { count: idx.designs.length, rev: idx.rev };
    },
    async get(cid: string, id: string): Promise<Design | undefined> {
      if (!cidOk(cid) || !parseDesignId(id)) return undefined;
      return readIndex(cid).designs.find((d) => d.id === id);
    },
    /**
     * A new version of the design `source`/`name` (made when absent). Returns the design, the version (the newest one
     * when the page is the same as it: added false). Throws DesignError (400 bad_design_name, 413 too_large /
     * design_full, 422 secret_in_file).
     */
    addVersion(cid: string, a: AddVersion): Promise<{ design: Design; version: DesignVersion; added: boolean }> {
      if (!cidOk(cid)) return Promise.reject(new DesignError(404, "no_such_design", "no such session"));
      if (!designNameOk(a.name) || (a.source !== "html" && a.source !== "archify")) return Promise.reject(new DesignError(400, "bad_design_name", "a design name is lower-case letters, digits, . _ - (at most 100)"));
      if (typeof a.html !== "string") return Promise.reject(new DesignError(400, "bad_design", "no page"));
      if (a.source === "html" && a.candidate) return Promise.reject(new DesignError(400, "bad_design", "an HTML design has no candidate"));
      if (a.candidate && !CANDIDATES.includes(a.candidate.file)) return Promise.reject(new DesignError(400, "bad_design", "bad candidate file"));
      const receipt = a.receipt === undefined ? undefined : JSON.stringify(a.receipt);
      const size = bytesOf(a.html) + (a.candidate ? bytesOf(a.candidate.text) : 0) + (receipt ? bytesOf(receipt) : 0);
      if (size > L.versionBytes) return Promise.reject(new DesignError(413, "too_large", `a version is at most ${L.versionBytes} bytes`, { max: L.versionBytes }));
      if (containsKnownSecret(a.html) || (a.candidate && containsKnownSecret(a.candidate.text)) || (receipt && containsKnownSecret(receipt))) {
        return Promise.reject(new DesignError(422, "secret_in_file", "the page holds a known secret"));
      }
      const sha = sha256Of(a.html);
      return locked(cid, () => {
        const idx = readIndex(cid);
        const id = designId(a.source, a.name);
        let d = idx.designs.find((x) => x.id === id);
        const newest = d?.versions.at(-1);
        if (d && newest && newest.sha256 === sha) return { design: d, version: newest, added: false };
        if (!d && idx.designs.length >= L.perSession) throw new DesignError(413, "design_full", `at most ${L.perSession} designs per session`, { max: L.perSession });
        if (sessionBytes(idx) + size > L.sessionBytes) throw new DesignError(413, "design_full", `a session's designs are at most ${L.sessionBytes} bytes`, { max: L.sessionBytes });
        const now = Date.now();
        if (!d) {
          d = { id, source: a.source, name: a.name, createdAt: now, versions: [] };
          idx.designs.push(d);
        }
        if (typeof a.title === "string" && a.title.trim()) d.title = maskClip(a.title.trim(), 200);
        if (typeof a.type === "string" && /^[a-z][a-z0-9-]{0,30}$/.test(a.type)) d.type = a.type;
        const n = Math.max(0, ...d.versions.map((v) => v.n)) + 1;
        const scan = scanHtml(a.html);
        const p = versionPaths(cid, d, n);
        ensureDir(versionDir(cid, d));
        if ("dir" in p) ensureDir(p.dir!);
        writeNew(p.html, a.html);
        if ("dir" in p && a.candidate) writeNew(join(p.dir!, a.candidate.file), a.candidate.text);
        if ("dir" in p && receipt) writeNew(join(p.dir!, "receipt.json"), receipt);
        const version: DesignVersion = {
          n, at: now, origin: a.origin, ...(Number.isSafeInteger(a.from) ? { from: a.from } : {}), sha256: sha, size, ids: scan.ids,
          ...(a.check && ["pass", "fail", "skipped"].includes(a.check.status) && Number.isFinite(a.check.at) ? { check: { status: a.check.status, at: a.check.at } } : {}),
        };
        d.versions.push(version);
        d.touched = idx.rev + 1; // (writeIndex below makes it the index's rev)
        // past the cap: the oldest versions without a comment go (never the new one)
        if (d.versions.length > L.versions) {
          const commented = new Set(readComments(cid).comments.filter((c) => c.design === id).map((c) => c.version));
          while (d.versions.length > L.versions) {
            const old = d.versions.find((v) => v.n !== n && !commented.has(v.n));
            if (!old) break;
            d.versions = d.versions.filter((v) => v !== old);
            removeVersionFiles(cid, d, old.n);
            d.pruned = (d.pruned ?? 0) + 1;
          }
        }
        writeIndex(cid, idx);
        log(`design ${id} v${n} of session ${cid} saved (${a.origin}, ${size} bytes)`);
        changed(cid);
        return { design: d, version, added: true };
      });
    },
    /** (Stage 10.5h) The session's state loaded again for its open streams (src/design/check.ts: a check offered or ended). */
    touch(cid: string): void { if (cidOk(cid)) changed(cid); },
    /** A version's page (and an Archify version's candidate); undefined when it is not there. */
    async readVersion(cid: string, id: string, n: number): Promise<VersionRead | undefined> {
      if (!cidOk(cid) || !Number.isSafeInteger(n)) return undefined;
      const d = readIndex(cid).designs.find((x) => x.id === id);
      const version = d?.versions.find((v) => v.n === n);
      if (!d || !version) return undefined;
      const p = versionPaths(cid, d, n);
      const html = readIn(cid, p.html, L.versionBytes);
      if (html === undefined) return undefined;
      if (!("dir" in p)) return { design: d, version, html };
      for (const file of CANDIDATES) {
        const text = readIn(cid, join(p.dir!, file), L.versionBytes);
        if (text !== undefined) return { design: d, version, html, candidate: { file, text } };
      }
      return { design: d, version, html };
    },
    /**
     * A fresh run folder for a check (Stage 4.0e, src/design/check.ts): work/run emptied and made again (each folder a
     * real one), the page written there as page.html. The only folder of the session a check run writes is work/.
     */
    startRun(cid: string, page: string): { work: string; dir: string; page: string } {
      if (!cidOk(cid)) throw new DesignError(404, "no_such_design", "no such session");
      const work = join(folderOf(cid), "work"), dir = join(work, "run");
      ensureDir(work);
      rmSync(dir, { recursive: true, force: true });
      ensureDir(dir);
      writeNew(join(dir, "page.html"), page);
      return { work, dir, page: join(dir, "page.html") };
    },
    /** Empties work/ after a check (rm never follows a link inside). */
    endRun(cid: string): void {
      if (!cidOk(cid)) return;
      try { rmSync(join(folderOf(cid), "work", "run"), { recursive: true, force: true }); } catch {}
    },
    /**
     * A version's check result (Stage 4.0e): check/<id>/v<n>/result.json and its screenshots (the files of an earlier
     * check of that version replaced), and the version's `check` ({status, at}) in the index. undefined when the
     * version is gone.
     */
    saveCheck(cid: string, id: string, n: number, result: { status: "pass" | "fail" | "skipped" } & Record<string, unknown>, shots: { name: string; bytes: Uint8Array }[]): Promise<DesignVersion | undefined> {
      if (!cidOk(cid) || !parseDesignId(id)) return Promise.resolve(undefined);
      return locked(cid, () => {
        const idx = readIndex(cid);
        const d = idx.designs.find((x) => x.id === id);
        const v = d?.versions.find((x) => x.n === n);
        if (!d || !v) return undefined;
        const dir = join(folderOf(cid), "check", d.id, `v${n}`);
        rmSync(dir, { recursive: true, force: true });
        ensureDir(dir);
        for (const s of shots) if (/^\d{2,4}x\d{2,4}\.png$/.test(s.name)) writeNew(join(dir, s.name), s.bytes);
        const at = Date.now();
        writeNew(join(dir, "result.json"), JSON.stringify({ ...result, at }));
        v.check = { status: result.status, at };
        writeIndex(cid, idx);
        log(`design ${id} v${n} of session ${cid} checked: ${result.status}`);
        changed(cid);
        return v;
      });
    },
    /** A version's last check result (result.json), or undefined. */
    async readCheck(cid: string, id: string, n: number): Promise<Record<string, unknown> | undefined> {
      if (!cidOk(cid) || !parseDesignId(id) || !Number.isSafeInteger(n)) return undefined;
      const t = readIn(cid, join(folderOf(cid), "check", id, `v${n}`, "result.json"), 1024 * 1024);
      if (t === undefined) return undefined;
      try { const j = JSON.parse(t); return j && typeof j === "object" && !Array.isArray(j) ? j : undefined; } catch { return undefined; }
    },
    /** A screenshot of a version's last check (<w>x<h>.png), or undefined. */
    async readShot(cid: string, id: string, n: number, name: string): Promise<Buffer | undefined> {
      if (!cidOk(cid) || !parseDesignId(id) || !Number.isSafeInteger(n) || !/^\d{2,4}x\d{2,4}\.png$/.test(name)) return undefined;
      for (const d of [top, folderOf(cid)]) { try { const st = lstatSync(d); if (!st.isDirectory() || st.isSymbolicLink()) return undefined; } catch { return undefined; } }
      return readInsideBytes(folderOf(cid), join(folderOf(cid), "check", id, `v${n}`, name), 16 * 1024 * 1024);
    },
    /** Removes a design: its versions, their check results and its comments. */
    remove(cid: string, id: string): Promise<boolean> {
      if (!cidOk(cid)) return Promise.resolve(false);
      return locked(cid, () => {
        const idx = readIndex(cid);
        const d = idx.designs.find((x) => x.id === id);
        if (!d) return false;
        idx.designs = idx.designs.filter((x) => x !== d);
        try { rmSync(versionDir(cid, d), { recursive: true, force: true }); rmSync(join(folderOf(cid), "check", d.id), { recursive: true, force: true }); } catch (e: any) { log(`design ${id} of session ${cid}: ${maskAll(String(e?.message ?? e))}`); }
        const c = readComments(cid);
        if (c.comments.some((x) => x.design === id)) { c.comments = c.comments.filter((x) => x.design !== id); writeFileAtomic(commentsPath(cid), JSON.stringify(c), FILE_MODE); }
        writeIndex(cid, idx);
        log(`design ${id} of session ${cid} removed`);
        changed(cid);
        return true;
      });
    },
    /** The session's comments (of one design, when given). */
    async comments(cid: string, design?: string): Promise<DesignComment[]> {
      if (!cidOk(cid)) return [];
      const all = readComments(cid).comments;
      return design === undefined ? all : all.filter((c) => c.design === design);
    },
    /**
     * A new comment on a version of a design. `target` must already be checked (Stage 4.0c: src/design/target.ts
     * checkTarget). Throws DesignError (404 no_such_design, 400 bad_comment, 413 design_full).
     */
    addComment(cid: string, c: { design: string; version: number; target: CommentTarget; text: string }): Promise<DesignComment> {
      if (!cidOk(cid)) return Promise.reject(new DesignError(404, "no_such_design", "no such session"));
      const text = typeof c.text === "string" ? c.text.trim() : "";
      if (!text || text.length > DESIGN_COMMENT_CHARS) return Promise.reject(new DesignError(400, "bad_comment", `a comment is 1–${DESIGN_COMMENT_CHARS} characters`, { max: DESIGN_COMMENT_CHARS }));
      return locked(cid, () => {
        const d = readIndex(cid).designs.find((x) => x.id === c.design);
        if (!d || !d.versions.some((v) => v.n === c.version)) throw new DesignError(404, "no_such_design", "no such design or version");
        const f = readComments(cid);
        if (f.comments.filter((x) => x.design === c.design).length >= L.comments) throw new DesignError(413, "design_full", `at most ${L.comments} comments per design`, { max: L.comments });
        f.seq++;
        const out: DesignComment = { id: String(f.seq), design: c.design, version: c.version, target: c.target, text: maskAll(text), createdAt: Date.now(), resolved: false };
        f.comments.push(out);
        writeComments(cid, f);
        changed(cid);
        return out;
      });
    },
    /** Changes a comment's text, resolved mark or sent time; undefined when there is no such comment. */
    patchComment(cid: string, id: string, p: { text?: string; resolved?: boolean; sent?: boolean }): Promise<DesignComment | undefined> {
      if (!cidOk(cid)) return Promise.resolve(undefined);
      if (p.text !== undefined && (typeof p.text !== "string" || !p.text.trim() || p.text.trim().length > DESIGN_COMMENT_CHARS)) return Promise.reject(new DesignError(400, "bad_comment", `a comment is 1–${DESIGN_COMMENT_CHARS} characters`, { max: DESIGN_COMMENT_CHARS }));
      return locked(cid, () => {
        const f = readComments(cid);
        const c = f.comments.find((x) => x.id === id);
        if (!c) return undefined;
        if (p.text !== undefined) c.text = maskAll(p.text.trim());
        if (typeof p.resolved === "boolean") c.resolved = p.resolved;
        if (p.sent === true) c.sentAt = Date.now();
        c.updatedAt = Date.now();
        writeComments(cid, f);
        changed(cid);
        return c;
      });
    },
    deleteComment(cid: string, id: string): Promise<boolean> {
      if (!cidOk(cid)) return Promise.resolve(false);
      return locked(cid, () => {
        const f = readComments(cid);
        const n = f.comments.length;
        f.comments = f.comments.filter((x) => x.id !== id);
        if (f.comments.length === n) return false;
        writeComments(cid, f);
        changed(cid);
        return true;
      });
    },
    /** Removes the session's whole folder (its session was deleted; rmSync never follows a link inside). */
    removeSession(cid: string): Promise<void> {
      if (!cidOk(cid)) return Promise.resolve();
      return locked(cid, () => {
        const dir = folderOf(cid);
        if (existsSync(dir)) { rmSync(dir, { recursive: true, force: true }); log(`design folder of session ${cid} removed (session deleted)`); }
      });
    },
    /** At start: every session's work/ emptied (a run's leftovers; nothing else is touched). */
    sweep(): void {
      let names: string[] = [];
      try { names = readdirSync(top); } catch { return; }
      for (const n of names) {
        if (!/^\d+$/.test(n)) continue;
        try { rmSync(join(top, n, "work"), { recursive: true, force: true }); } catch {}
      }
    },
    /**
     * The sessions with a design index (Stage 4.5b, D209: the list of every design, src/features/all-designs.ts): each
     * one's id, a stamp that changes with every write of its designs.json (written by tmp + rename, and rewritten after
     * every change of the designs or comments: a new inode, size and times) and that write's time; the newest write
     * first. Only lstat: no file is read here (a caller reads a changed one with list and comments).
     */
    sessions(): { cid: string; stamp: string; at: number }[] {
      let names: string[] = [];
      try { const st = lstatSync(top); if (!st.isDirectory() || st.isSymbolicLink()) return []; names = readdirSync(top); } catch { return []; }
      const out: { cid: string; stamp: string; at: number }[] = [];
      for (const n of names) {
        if (!/^[1-9]\d{0,14}$/.test(n)) continue;
        try {
          const d = lstatSync(join(top, n));
          if (!d.isDirectory() || d.isSymbolicLink()) continue;
          const st = lstatSync(indexPath(n));
          if (!st.isFile()) continue; // (lstat: a link is not a file)
          out.push({ cid: n, stamp: `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`, at: st.mtimeMs });
        } catch {}
      }
      return out.sort((a, b) => b.at - a.at || Number(b.cid) - Number(a.cid));
    },
  };
  return store;
}
export type DesignStore = ReturnType<typeof designStore>;
