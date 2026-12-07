/**
 * Where the docker CLI is (Stage 7.7e, D407 for an SSH host; Stage 10.5f, D518 for this computer too): the candidates
 * each OS puts it at, tried after `docker` by the PATH, and whether a realpath is docker's own program. A leaf (paths
 * only, nothing is run): src/mcp/config.ts resolveRuntime (this computer) and src/mcp/remote-env.ts (an SSH host's
 * `which`) share it.
 */
import { posix, win32 } from "node:path";
import { absoluteWin32Path } from "../search-path.ts";

/** Where each OS puts the docker CLI, after `docker` by the PATH (absolute). `login`: the environment whose HOME counts. */
export function dockerCandidates(os?: string, login: Readonly<Record<string, string | undefined>> = {}): string[] {
  // ((the review) never /snap/bin/docker: snapd itself, which picks the app by its argv[0] — run by its realpath it is not docker)
  if (os === "linux") return ["/usr/bin/docker", "/usr/local/bin/docker"];
  if (os === "darwin") {
    // Docker Desktop's link, Homebrew's (Apple silicon), Docker Desktop's own folder for a user install, its app bundle
    const home = login.HOME;
    return ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", ...(home && home.startsWith("/") ? [posix.join(home, ".docker", "bin", "docker")] : []), "/Applications/Docker.app/Contents/Resources/bin/docker"];
  }
  if (os === "windows") {
    const key = Object.keys(login).filter((k) => k.toUpperCase() === "PROGRAMFILES").sort()[0];
    const pf = key && absoluteWin32Path(login[key]!) ? login[key]! : "C:\\Program Files";
    return [win32.join(pf, "Docker", "Docker", "resources", "bin", "docker.exe")];
  }
  return [];
}
/**
 * (Stage 7.7e, the review) A docker CLI's realpath that is docker's own program: `docker` (`.exe`), a versioned name, or
 * Docker Desktop's `com.docker.cli` — not snapd (a snap's `docker` is a link to it) or another program a link names.
 */
export const dockerProgram = (p: string, win = false): boolean => /^(docker([-.][A-Za-z0-9._-]+)?|com\.docker\.cli)$/i.test((win ? win32 : posix).basename(p).replace(/\.exe$/i, ""));
