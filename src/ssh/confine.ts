// The remote helper's root confinement (Stage 3.9d, D163; the wiki's SSH remote projects design §6.4): src/sandbox.ts
// confinePath ported as it is — the realpath walk up to the first existing ancestor, a dangling link on the way
// refused, the result inside the root — over an injected file system and path flavor, so it bundles into the helper
// (node built-ins only) and runs against fake file systems in tests. tests/unit-confine.test.ts runs ONE table against
// both implementations and expects the same answers.
//
// On a remote host this is a guard against mistakes, not a boundary: there is no mount namespace, and the account's
// bash (Q1: no sandbox remotely) reaches every file anyway; a link swapped between the check and the operation is the
// TOCTOU the local helper's bwrap closes and the remote one cannot.
import { posix, type PlatformPath } from "node:path";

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
  const isTilde = /^~(?=$|\/)/.test(p);
  if (isTilde && tilde === null) throw outside(p, " (use a path relative to the project)");
  const abs = path.resolve(cwd, isTilde ? p.replace(/^~(?=$|\/)/, tilde!) : p);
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
      throw e;
    }
  }
}

/**
 * The folder relative paths of one request start from (§6.4): the first candidate of `c` that is an existing folder
 * inside the root by real path (the session's folder, its context root, the root: cwdInside and envFor's fallback to a
 * team member's folder, in one place), else the root.
 */
export async function folderOf(io: ConfineIo & { stat(p: string): Promise<{ isDirectory(): boolean }> }, flavor: ConfineFlavor, rootReal: string, c: unknown): Promise<string> {
  if (!Array.isArray(c)) return rootReal;
  for (const cand of c.slice(0, 8)) {
    if (typeof cand !== "string" || cand === "" || cand.includes("\0")) continue;
    try {
      const real = await io.realpath(flavor.path.resolve(rootReal, cand));
      if (flavor.inside(real, rootReal) && (await io.stat(real)).isDirectory()) return real;
    } catch { /* gone: the next one */ }
  }
  return rootReal;
}
