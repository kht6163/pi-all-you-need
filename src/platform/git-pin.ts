// (Stage 10.5e c2, D520) Which git push's host steps may run on macOS (src/git-host.ts gitHostPath). On Linux push
// pins a git under /usr (root's: a git in a folder of the user's, ~/.local/bin say, is one any agent could have put
// there before the server started, and push runs it with gh's credential helper — D349). The macOS meaning of that:
// - /usr/bin/git is never pinned: it is xcrun's shim — at each run it reads DEVELOPER_DIR, /var/db/xcode_select_link
//   and its cache under $TMPDIR, and without the Command Line Tools it opens an install dialog. The real git is the
//   Command Line Tools' or Xcode's (Apple Git, 2.39 or newer: past GIT_MIN_VERSION 2.38);
// - homebrew's git (/opt/homebrew, /usr/local: the user's) is refused, as Linux refuses ~/.local/bin's;
// - the file and every folder up to / must be root's with no group or other write (rootChain): /Applications is
//   usually writable by the admin group, so Xcode's git counts only on a Mac where it is not — the CLT's is the usual one.
// Candidates in order: where /var/db/xcode_select_link points (read as a link, never run), then the CLT's, then
// Xcode's. PIAYN_GIT names one under the same rule. Nothing here runs a program. Node built-ins only.
import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Os } from "./index.ts";

/** What rootChain and the candidates read of a path (node:fs's lstat, readlink and realpath; tests: a pretend Mac). */
export type PinStat = { uid: number; mode: number; isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean };
export type PinFs = { lstat(p: string): PinStat; readlink(p: string): string; realpath(p: string): string };
export const nodePinFs: PinFs = { lstat: (p) => lstatSync(p), readlink: (p) => readlinkSync(p, "utf8"), realpath: (p) => realpathSync(p) };

/** xcode-select's choice of developer folder (a link). */
export const XCODE_SELECT_LINK = "/var/db/xcode_select_link";
/** The Command Line Tools' and Xcode's developer folders. */
export const DARWIN_DEVELOPER_DIRS = ["/Library/Developer/CommandLineTools", "/Applications/Xcode.app/Contents/Developer"] as const;
/** A pinned path: plain ASCII (git's path goes into argv and logs). */
const SAFE_PATH = /^\/[A-Za-z0-9._+/-]+$/;

/** The gits to try on `os`, in order (none on Linux: there git is found on PATH, under /usr). */
export function gitPinCandidates(os: Os | undefined, fs: PinFs = nodePinFs): string[] {
  if (os !== "darwin") return [];
  const dirs: string[] = [];
  try {
    const to = fs.readlink(XCODE_SELECT_LINK);
    if (to.startsWith("/") && !/[\0\n]/.test(to)) dirs.push(to.replace(/\/+$/, ""));
  } catch {}
  for (const d of DARWIN_DEVELOPER_DIRS) if (!dirs.includes(d)) dirs.push(d);
  return dirs.map((d) => join(d, "usr", "bin", "git"));
}

/**
 * Why `path` (absolute, links already resolved) is not root's alone, or undefined when it is: the file executable, it
 * and every folder up to / root's (uid 0), none a link, none writable by its group or others.
 */
export function rootChain(path: string, fs: PinFs = nodePinFs): string | undefined {
  if (!path.startsWith("/") || path.split("/").some((p) => p === "." || p === "..")) return "not an absolute path";
  let p = path;
  for (let leaf = true; ; leaf = false) {
    let st: PinStat;
    try { st = fs.lstat(p); } catch { return `${p} cannot be read`; }
    if (st.isSymbolicLink()) return `${p} is a link`;
    if (leaf ? !st.isFile() || !(st.mode & 0o111) : !st.isDirectory()) return `${p} is not ${leaf ? "an executable file" : "a folder"}`;
    if (st.uid !== 0) return `${p} is not root's`;
    if (st.mode & 0o022) return `${p} is writable by others`;
    if (p === "/") return undefined;
    p = p.slice(0, p.lastIndexOf("/")) || "/";
  }
}

/**
 * macOS's git for push: PIAYN_GIT (`over`, when set) or the first candidate whose real file passes rootChain and is
 * not under /usr/bin (xcrun's shims). undefined: none (push answers push_git_missing).
 */
export function darwinGitPin(over: string | undefined, fs: PinFs = nodePinFs): { path: string; real: string } | undefined {
  const tries = over !== undefined && over !== "" ? (over.startsWith("/") ? [over] : []) : gitPinCandidates("darwin", fs);
  for (const path of tries) {
    let real: string;
    try { real = fs.realpath(path); } catch { continue; }
    if (real.startsWith("/usr/bin/") || !SAFE_PATH.test(real) || rootChain(real, fs)) continue;
    return { path, real };
  }
  return undefined;
}
