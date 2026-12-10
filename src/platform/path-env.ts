// The PATH of the commands a project runs on this computer, per OS (Stage 10.5b c2, D513; the wave 10.5 design, plan A
// §1.2 "PATH"): src/host-shell.ts HOST_PATH, which toolEnv and hostToolEnv give every local project's commands, the
// file helpers and the server's own git. Linux's base is the PATH it always had. macOS has no such fixed list: its shells
// build one with path_helper from /etc/paths and the files of /etc/paths.d (in name order), and Homebrew on Apple
// silicon lives in /opt/homebrew, which a login shell adds through ~/.zprofile — the commands here get it in front when
// it is there (an Intel Mac's Homebrew is /usr/local/bin, already in /etc/paths). Absolute entries only (a relative one
// would resolve in the project, src/search-path.ts), each once. Node built-ins only.
// (Stage 11.1q, D566) In front of either list: the absolute entries of the server's own PATH (the shell that started
// it; a service's unit records the installing shell's), so the tools the user reaches in a terminal (nvm's node,
// ~/.local/bin, ~/.bun/bin) answer by the same name — the agent is the owner already (D348: the real HOME, the host's
// network). An empty entry, ".", a relative one or one with a control character never goes in; a Windows PATH
// (";", drive letters) names nothing absolute here, so another OS keeps LINUX_PATH as before.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hostOs, type Os } from "./index.ts";

/** Linux's (and any OS but macOS'): the PATH the commands always had. */
export const LINUX_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/** macOS' when /etc/paths cannot be read or names nothing absolute: the system's own folders. */
const DARWIN_BASE = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] as const;
/** Homebrew's folders on Apple silicon, put first when they exist. */
const HOMEBREW = ["/opt/homebrew/bin", "/opt/homebrew/sbin"] as const;

/**
 * What hostPath reads (tests give their own): `server` the server's PATH (default process.env.PATH), on macOS `paths` /etc/paths' text (undefined: unreadable), `pathsD` the
 * files of /etc/paths.d as [name, text] (any order: read by name), `exists` whether a folder is there.
 */
export type PathSources = { server?: string; paths?: string; pathsD?: ReadonlyArray<readonly [string, string]>; exists?: (p: string) => boolean };

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("/"));
const read = (f: string): string | undefined => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };
function etcPaths(): PathSources {
  let names: string[] = [];
  try { names = readdirSync("/etc/paths.d"); } catch {}
  return { paths: read("/etc/paths"), pathsD: names.flatMap((n) => { const t = read(join("/etc/paths.d", n)); return t === undefined ? [] : [[n, t] as const]; }) };
}

/** An entry a command's PATH may carry: absolute, no control character, not absurdly long (host-shell.ts SAFE_VALUE). */
const SAFE_ENTRY = /^\/[^\0-\x1f\x7f]{0,4095}$/;

/**
 * The commands' PATH on `os` (default this computer's): the server's PATH's absolute entries, then (those not there
 * yet) Linux LINUX_PATH, macOS as above. `src` given: only what it names is read (no process.env, no /etc files).
 */
export function hostPath(os: Os | undefined = hostOs(), src?: PathSources): string {
  const s = src ?? { server: process.env.PATH, ...(os === "darwin" ? etcPaths() : {}) };
  const server = (s.server ?? "").split(":").filter((d) => SAFE_ENTRY.test(d));
  return [...new Set([...server, ...(os === "darwin" ? darwinPath(s) : LINUX_PATH.split(":"))])].join(":");
}

/** macOS' list without the server's: Homebrew's folders that exist, /etc/paths (or the system's), /etc/paths.d by name. */
function darwinPath(s: PathSources): string[] {
  const exists = s.exists ?? existsSync;
  let base = lines(s.paths ?? "");
  if (!base.length) base = [...DARWIN_BASE];
  const extra = [...(s.pathsD ?? [])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([, t]) => lines(t));
  return [...HOMEBREW.filter((d) => exists(d)), ...base, ...extra];
}
