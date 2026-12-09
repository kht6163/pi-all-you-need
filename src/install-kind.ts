// (Stage 10.9s, D550) How this piayn was installed, from the files around its folder (no git, no network; < 1 ms):
// - checkout: the folder has a .git (a clone, a worktree's .git file; `bun link` too: its global
//   node_modules/pi-all-you-need is a link to the checkout and the folder given is resolved first);
// - package: <G>/node_modules/pi-all-you-need, G's package.json naming it (bun's global install: G =
//   $BUN_INSTALL/install/global, `managed`; a project's `bun add pi-all-you-need` or a BUN_INSTALL_GLOBAL_DIR elsewhere:
//   not managed). (Stage 11.0a, D554) <G>/node_modules/piayn, the package's name until npm refused it, is `legacy`: a
//   `bun install -g github:…` of v2026.12.9-4 or the main of then. `via` from that spec:
//   npm (a version, range or dist-tag), github (bun's GitHub tarball install: the whole repository, its bun.lock along —
//   the commit is the one G's bun.lock pins), file (a path, file: or a .tgz) or other;
// - tree: neither (an unpacked release archive).
// What it decides (the design's 3.1): the commit shown (a checkout's only: a package inside a dotfiles repository showed
// that repository's), the dependency check at a start (src/deps.ts: a checkout's against its bun.lock with bun install,
// else piayn's direct packages by node's lookup and never an install: a global node_modules is bun's and the owner's),
// a service's working folder (src/service.ts: a reinstall replaces the package's folder), where the language servers
// are (findPackage). A leaf module: node: built-ins only (bin/piayn.ts and src/deps.ts load it before anything else).
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * (Stage 11.0a, D554) The package's name on npm and in a global node_modules; the command (bin) stays `piayn`. npm
 * refused "piayn" ("Package name too similar to existing package pify").
 */
export const PACKAGE_NAME = "pi-all-you-need";
/** The package's name before (a GitHub install of v2026.12.9-4 or the main of then): [Update] refuses it by hand. */
export const LEGACY_PACKAGE_NAME = "piayn";

export type InstallVia = "npm" | "github" | "file" | "other";
export type InstallKind =
  | { kind: "checkout"; root: string }
  | {
    kind: "package"; root: string; via: InstallVia;
    /** G's package.json's spec of piayn ("" when it names none). */
    spec: string;
    /** G: the folder whose node_modules holds piayn. */
    globalDir: string;
    /** bun's global install (G is <bunInstall>/install/global and names piayn): the app may update it. */
    managed: boolean;
    /** BUN_INSTALL that made it (managed only). */
    bunInstall?: string;
    /** (via github) the short commit G's bun.lock pins. */
    commit?: string;
    /**
     * Installed under LEGACY_PACKAGE_NAME (node_modules/piayn): a reinstall under PACKAGE_NAME would leave both, one
     * bin `piayn` between them — [Update] refuses and names `bun remove -g piayn` first.
     */
    legacy?: true;
  }
  | { kind: "tree"; root: string };

/** The kinds as GET /api/version names them: checkout, npm, github, package (a file or other spec), tree. */
export type InstallName = "checkout" | "npm" | "github" | "package" | "tree";

function readJson(file: string): any {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
}
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };

/** Where a spec in a package.json comes from (bun's: a git host's shorthand is GitHub's). */
export function specVia(spec: string): InstallVia {
  const s = spec.trim();
  if (/^(github:|git\+https:\/\/github\.com\/|https:\/\/github\.com\/|git\+ssh:\/\/git@github\.com[/:]|git@github\.com:|git:\/\/github\.com\/)/i.test(s)) return "github";
  if (/^[\w.-]+\/[\w.-]+(#.*)?$/.test(s) && !s.startsWith(".")) return "github";
  if (/^(file:|git\+file:|link:|\/|\.\.?\/|~\/)/.test(s) || /\.t(ar\.)?gz$/i.test(s)) return "file";
  if (/^npm:/.test(s) || s === "*" || s === "" || /^[~^<>=v\d\s|.xX*-]/.test(s) || /^[A-Za-z][\w.-]*$/.test(s)) return s ? "npm" : "other";
  return "other";
}

/**
 * The commit G's bun.lock pins for the package `name` (`<name>@<spec>#<hex>`: bun 1.4.3's `github:` install writes GitHub's short
 * commit, the tarball folder's <owner>-<name>-<7 hex>; a git URL's install the full one), short; undefined when none.
 */
function lockedCommit(G: string, name: string): string | undefined {
  let text = "";
  try { text = readFileSync(join(G, "bun.lock"), "utf8"); } catch { return undefined; }
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`"${esc}"\\s*:\\s*\\[\\s*"${esc}@[^"#]*#([0-9a-f]{7,40})"`).exec(text);
  return m ? m[1]!.slice(0, 7) : undefined;
}

/** How the piayn in `root` (bin/piayn.ts's parent) was installed (see the head of this file). Never throws. */
export function installKind(root: string): InstallKind {
  const r = real(root);
  if (existsSync(join(r, ".git"))) return { kind: "checkout", root: r };
  const name = basename(r);
  if (basename(dirname(r)) === "node_modules" && name && !name.startsWith(".")) {
    const G = dirname(dirname(r));
    if (real(join(G, "node_modules", name)) === r) {
      const deps = readJson(join(G, "package.json"))?.dependencies;
      const spec = deps && typeof deps === "object" && typeof deps[name] === "string" ? String(deps[name]) : "";
      const via = spec ? specVia(spec) : "other";
      const g = /^(.*)[/\\]install[/\\]global$/.exec(G);
      const managed = !!(g && spec);
      const commit = via === "github" ? lockedCommit(G, name) : undefined;
      return { kind: "package", root: r, via, spec, globalDir: G, managed, ...(managed ? { bunInstall: g![1]! } : {}), ...(commit ? { commit } : {}), ...(name === LEGACY_PACKAGE_NAME ? { legacy: true as const } : {}) };
    }
  }
  return { kind: "tree", root: r };
}

/** The kind as GET /api/version and `piayn --version` name it. */
export function installName(k: InstallKind): InstallName {
  if (k.kind !== "package") return k.kind;
  return k.via === "npm" || k.via === "github" ? k.via : "package";
}

/** Where package `name` is installed for code in `from` (node's lookup: from's node_modules, then each parent's). */
export function findPackage(name: string, from: string): string | undefined {
  for (let d = from; ; d = dirname(d)) {
    const p = join(d, "node_modules", name);
    if (existsSync(join(p, "package.json"))) return p;
    if (dirname(d) === d) return undefined;
  }
}

/** The oldest Bun piayn runs on at all (node:sqlite and the like): below it serve stops before the server's modules. */
export const BUN_FLOOR = "1.4.0";
/**
 * Bun's version against package.json's engines.bun (bun does not hold an install to it): `stop` below BUN_FLOOR, `warn`
 * below engines (a version piayn was not tested with), nothing else.
 */
export function bunVersionProblem(version: string, engines: string | undefined): { stop?: string; warn?: string } {
  const want = engines?.trim() || `>=${BUN_FLOOR}`;
  const min = /^>=\s*(\d+\.\d+\.\d+)$/.exec(want)?.[1] ?? BUN_FLOOR;
  const sv = (globalThis as any).Bun?.semver;
  const ok = (v: string, range: string) => { try { return sv ? !!sv.satisfies(v, range) : true; } catch { return true; } };
  if (!ok(version, `>=${BUN_FLOOR}`)) return { stop: `piayn needs Bun ${min} or later (this is ${version}): run \`bun upgrade\`` };
  if (!ok(version, want)) return { warn: `piayn is tested with Bun ${want.replace(/^>=\s*/, "")} or later (this is ${version}); run \`bun upgrade\` if something fails` };
  return {};
}
