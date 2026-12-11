// The path strings of a project's folder as the server handles them (Stage 3.9e2, D165; the wiki's SSH remote projects
// design §7.8): this server runs on Linux and every local project's paths are posix — node:path as it always was — but
// an SSH remote project on a Windows host has Windows paths (C:\Users\u\proj), which posix code would read as relative
// names and join the wrong way. A backend says its flavor (ProjectBackend.path; none: posix); the server code that
// splits or joins a project's paths takes it from there. win32 compares without case (Windows' file names), the way
// the host's helper confines (src/ssh/confine.ts WIN32). Paths sent to the browser as "relative to the session's
// folder" keep "/" between their parts on every flavor (rel()).
import { posix, win32 } from "node:path";
type PlatformPath = typeof posix;

export type PathFlavor = {
  readonly flavor: "posix" | "win32";
  readonly sep: string;
  join(...p: string[]): string;
  dirname(p: string): string;
  basename(p: string): string;
  relative(from: string, to: string): string;
  resolve(...p: string[]): string;
  isAbsolute(p: string): boolean;
  /** p is d or below it */
  within(p: string, d: string): boolean;
  /** the same path (win32: normalized, without case) */
  same(a: string, b: string): boolean;
  /** a relative path with "/" between its parts (the browser's form) */
  rel(from: string, to: string): string;
};

const make = (P: PlatformPath, flavor: "posix" | "win32"): PathFlavor => {
  const fold = (s: string) => (flavor === "win32" ? P.normalize(s).toLowerCase() : s);
  return {
    flavor, sep: P.sep,
    join: (...p) => P.join(...p), dirname: (p) => P.dirname(p), basename: (p) => P.basename(p), relative: (a, b) => P.relative(a, b),
    resolve: (...p) => P.resolve(...p), isAbsolute: (p) => P.isAbsolute(p),
    // posix: src/fs-browse.ts within's rule, byte for byte (p === d or below d + "/")
    within: flavor === "posix"
      ? (p, d) => p === d || p.startsWith(d.endsWith("/") ? d : `${d}/`)
      : (p, d) => { const a = fold(p), b = fold(d).replace(/\\+$/, ""); return a === b || a.startsWith(`${b}\\`); },
    same: (a, b) => fold(a) === fold(b),
    rel: (a, b) => (flavor === "win32" ? P.relative(a, b).split("\\").join("/") : P.relative(a, b)),
  };
};
export const POSIX_PATHS: PathFlavor = make(posix, "posix");
export const WIN32_PATHS: PathFlavor = make(win32, "win32");
export const pathsOf = (flavor: "posix" | "win32" | undefined): PathFlavor => (flavor === "win32" ? WIN32_PATHS : POSIX_PATHS);
/**
 * A realpath under `rootReal` mapped onto `root`, the root as the backend spells it (Stage 5.5m: files, tree, view,
 * the agent's sandbox env, a sandboxed run's cwd had it as copies): the root itself for the root, else root + the
 * relative part (the same path unless the root's path has a symlink).
 */
export const mapInto = (P: PathFlavor, rootReal: string, root: string) => (real: string): string => { const rel = P.relative(rootReal, real); return rel ? P.join(root, rel) : root; };
