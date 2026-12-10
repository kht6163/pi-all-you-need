/**
 * A skill folder's hash (Stage 11.1c, D560-D561): what an install wrote, so an update can tell whether the owner (or the
 * agent) changed the folder since (409 skill_modified {files}). Each file: sha256 of its bytes and whether it is
 * executable; a link: "l" and its target; the folder's hash: sha256 of the sorted "<path>\0<kind>\0<hash>\n" lines.
 * Reading the folder: links not followed, at most SKILL_LIMITS.files + 100 entries and 5 MiB a file read (more: the
 * file's hash is "big" — it differs from any written one).
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { SKILL_LIMITS } from "./extract.ts";

export type FileHashes = Record<string, string>;
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** Each file's "<f|x>:<sha256>" (written files). */
export function hashFiles(files: { rel: string; exec: boolean; data: Uint8Array }[]): FileHashes {
  const out: FileHashes = {};
  for (const f of files) out[f.rel] = `${f.exec ? "x" : "f"}:${sha(f.data)}`;
  return out;
}

/** The folder's whole hash from its files' hashes. */
export function folderHash(files: FileHashes): string {
  return sha(Object.keys(files).sort().map((k) => `${k}\0${files[k]}\n`).join(""));
}

/** The files' hashes of the folder on disk (undefined: no such folder). */
export function hashFolder(dir: string): FileHashes | undefined {
  try { if (!lstatSync(dir).isDirectory()) return undefined; } catch { return undefined; }
  const out: FileHashes = {};
  let n = 0;
  const walk = (d: string, rel: string) => {
    let names: string[];
    try { names = readdirSync(d).sort(); } catch { return; }
    for (const name of names) {
      if (++n > SKILL_LIMITS.files + 100) return;
      const p = join(d, name), r = rel ? `${rel}/${name}` : name;
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p, r);
      else if (st.isSymbolicLink()) { try { out[r] = `l:${sha(readlinkSync(p))}`; } catch { out[r] = "l:?"; } }
      else if (st.isFile()) {
        const kind = st.mode & 0o111 ? "x" : "f";
        if (st.size > SKILL_LIMITS.file) { out[r] = `${kind}:big`; continue; }
        try { out[r] = `${kind}:${sha(readFileSync(p))}`; } catch { out[r] = `${kind}:?`; }
      } else out[r] = "o:";
    }
  };
  walk(dir, "");
  return out;
}

/** The paths that differ (changed, added, removed), sorted; at most `max`. */
export function changedFiles(was: FileHashes, now: FileHashes, max = 20): string[] {
  const keys = new Set([...Object.keys(was), ...Object.keys(now)]);
  return [...keys].filter((k) => was[k] !== now[k]).sort().slice(0, max);
}
