// The remote helper's root confinement (Stage 3.9d, D163; the wiki's SSH remote projects design §6.4): src/confined-env.ts
// confinePath ported as it is — the realpath walk up to the first existing ancestor, a dangling link on the way
// refused, the result inside the root — over an injected file system and path flavor, so it bundles into the helper
// (node built-ins only) and runs against fake file systems in tests. tests/unit-confine.test.ts runs ONE table against
// both implementations and expects the same answers.
//
// On a remote host this is a guard against mistakes, not a boundary: there is no mount namespace, and the account's
// bash (Q1: no sandbox remotely) reaches every file anyway; a link swapped between the check and the operation is the
// TOCTOU the local helper's bwrap closed (until Stage 6.4) and the remote one cannot.
import { posix, win32 } from "node:path";
type PlatformPath = typeof posix;

/** What confinement asks of the file system (node:fs/promises realpath and lstat). */
export type ConfineIo = {
  realpath(p: string): Promise<string>;
  lstat(p: string): Promise<{ isSymbolicLink(): boolean; isDirectory?(): boolean }>;
  stat?(p: string): Promise<{ isDirectory(): boolean }>;
};
/** How paths are compared on the host: posix byte for byte (Linux, macOS by realpath's answer). */
export type ConfineFlavor = { readonly name: "posix" | "win32"; readonly path: PlatformPath; inside(p: string, dir: string): boolean };

export const POSIX: ConfineFlavor = {
  name: "posix",
  path: posix,
  inside: (p, dir) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`),
};

/**
 * Windows (Stage 3.9d2, §6.9, §7.8): path.win32, compared without case (NTFS folds it; the realpath answer keeps the
 * stored case, so a request in another case confines to the same file). Refused before anything is resolved (win32Bad):
 * UNC shares (\\server\share) and device paths (\\.\, \\?\), an alternate data stream ("file:stream" — a colon
 * anywhere but after the drive letter), reserved device names (CON, NUL, COM1...) as any part, with or without an
 * extension, and a part ending in a dot or a blank (Windows drops them: "a.txt." is "a.txt").
 */
export const WIN32: ConfineFlavor = {
  name: "win32",
  path: win32,
  inside: (p, dir) => {
    const a = p.toLowerCase(), d = dir.toLowerCase();
    return a === d || a.startsWith(d.endsWith("\\") ? d : `${d}\\`);
  },
};
const RESERVED = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(\..*)?$/i;
/** Why a Windows path is refused before resolving it, or undefined. */
export function win32Bad(p: string): string | undefined {
  if (/^[\\/]{2}/.test(p)) return "a UNC or device path";
  const rest = /^[A-Za-z]:/.test(p) ? p.slice(2) : p;
  if (rest.includes(":")) return "an alternate data stream";
  if (/[<>"|?*\u0000-\u001f]/.test(rest)) return "a character Windows does not allow";
  for (const part of rest.split(/[\\/]/)) {
    if (part === "" || part === "." || part === "..") continue;
    if (RESERVED.test(part)) return "a reserved device name";
    if (/[. ]$/.test(part)) return "a name ending in a dot or a blank";
  }
  return undefined;
}

/** The error confinement throws for a path it refuses (its message is the local one, word for word). */
export const outside = (p: string, why = "") => new Error(`path outside the project: ${p}${why}`);
const isOutside = (e: any) => typeof e?.message === "string" && e.message.startsWith("path outside");

/**
 * `p` resolved against `cwd` and confined to `rootReal` by real path: the real path of its deepest existing ancestor
 * plus the rest, which must stay inside the root. "~" / "~/x" mean `tilde` (null: refused). Throws "invalid path"
 * (not a string, a NUL), "path outside the project: ..." (outside, a dangling link on the way) or the file system's
 * own error (ENOTDIR, EACCES, ELOOP...).
 */
export async function confineWith(io: ConfineIo, flavor: ConfineFlavor, rootReal: string, cwd: string, p: string, tilde: string | null = rootReal): Promise<string> {
  if (typeof p !== "string" || p.includes("\0")) throw new Error("invalid path");
  const { path } = flavor;
  const tildeRe = flavor.name === "win32" ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/;
  const isTilde = tildeRe.test(p);
  if (isTilde && tilde === null) throw outside(p, " (use a path relative to the project)");
  if (flavor.name === "win32") { const bad = win32Bad(p); if (bad) throw outside(p, ` (${bad})`); }
  const abs = path.resolve(cwd, isTilde ? p.replace(tildeRe, tilde!) : p);
  const tail: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      const real = await io.realpath(cur); // throws for a dangling symlink
      const full = tail.length ? path.join(real, ...tail.slice().reverse()) : real;
      if (!flavor.inside(full, rootReal)) throw outside(p);
      return full;
    } catch (e: any) {
      if (isOutside(e)) throw e;
      if (e?.code === "ENOENT") {
        try { if ((await io.lstat(cur)).isSymbolicLink()) throw outside(p, " (dangling symlink)"); }
        catch (e2: any) { if (isOutside(e2)) throw e2; }
        const parent = path.dirname(cur);
        if (parent === cur) throw outside(p);
        tail.push(path.basename(cur));
        cur = parent;
        continue;
      }
      // (Stage 10.6g, D524) a macOS host's realpath opens the path: an entry the account may not read fails here
      // (EACCES) though it is there. One that is no link (lstat: its real path is its parent's and its name) goes on as a
      // missing one would, so the read itself says permission_denied; a link, or one whose folder cannot be searched
      // (lstat fails too), throws as before
      if (e?.code === "EACCES" || e?.code === "EPERM") {
        let link = true;
        try { link = (await io.lstat(cur)).isSymbolicLink(); } catch { throw e; }
        const parent = path.dirname(cur);
        if (link || parent === cur) throw e;
        tail.push(path.basename(cur));
        cur = parent;
        continue;
      }
      throw e;
    }
  }
}

/**
 * The folder relative paths of one request start from (§6.4): the first candidate of `c` that is an existing folder
 * inside the root by real path (the session's folder, its context root, the root: cwdInside and envFor's fallback to a
 * team member's folder, in one place), else the root. (Stage 11.9p, D597) A list without the root (a session in its
 * worktree: [cwd, worktree top]) none of which is there throws instead: a session whose worktree is gone never works
 * in the root.
 */
export async function folderOf(io: ConfineIo & { stat(p: string): Promise<{ isDirectory(): boolean }> }, flavor: ConfineFlavor, rootReal: string, c: unknown): Promise<string> {
  if (!Array.isArray(c)) return rootReal;
  let rootListed = c.length === 0;
  for (const cand of c.slice(0, 8)) {
    if (typeof cand !== "string" || cand === "" || cand.includes("\0")) continue;
    const asked = flavor.path.resolve(rootReal, cand);
    if (asked === rootReal) rootListed = true;
    try {
      const real = await io.realpath(asked);
      if (real === rootReal) rootListed = true;
      if (flavor.inside(real, rootReal) && (await io.stat(real)).isDirectory()) return real;
    } catch { /* gone: the next one */ }
  }
  if (!rootListed) throw Object.assign(new Error(`not a folder in the project: ${String(c[0]).slice(0, 300)}`), { code: "ENOENT" });
  return rootReal;
}
