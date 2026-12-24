/**
 * Update apply of a bun global package (Stage 10.9o, D551; design .wt/notes/10.9/design-package.md §5): when piayn was
 * installed with `bun install -g pi-all-you-need` (npm) or `bun install -g github:<official>` (src/install-kind.ts: a managed
 * package), [Update] reinstalls it at the newest release with the server's bun — the same path, a new folder (bun's
 * normal way; the service unit's ExecStart stays) — then checks it as a restart would (src/deps.ts prepareRestart: the
 * direct packages found, the code on disk loads; nothing installed by piayn itself) and restarts, or installs the
 * version before again.
 *
 * Steps:
 * - preflight (packagePreflight, no network): the install is bun's global one (G = <BUN_INSTALL>/install/global names
 *   piayn: else update_unmanaged), under the package's name (Stage 11.0a, D554: node_modules/piayn, the name before,
 *   update_legacy_name — `bun remove -g piayn` first, by hand: two packages would share the bin), from npm or GitHub (a
 *   file or tarball: update_local_install), GitHub's being the
 *   repository releases come from (update_fork_install {repo}), G, its node_modules and <BUN_INSTALL>/bin writable
 *   (update_not_writable: never sudo). A refusal names what to run by hand (`params.commands`).
 * - verify, npm: GET <registry>/pi-all-you-need (fetchPackument: no credentials or cookies, no redirect, 20 s, 8 MiB; only that
 *   version's dist, repository and time kept): the version is published (update_not_published), its integrity a sha512
 *   and its dist.attestations.provenance there (update_no_provenance), and its manifest's repository the source's on
 *   github.com (update_wrong_repository {repo}; Stage 10.9zc, SR15 F1): npm takes a provenance from the CI of the
 *   repository the manifest names only, so this asks for a provenance made by the official repository's CI — a token
 *   used in another repository's CI (a stolen one) publishes a version that names that repository.
 * - verify, GitHub (Stage 10.9zc): the tag's commit from GitHub's API (GET <api>/git/ref/tags/<tag>, an annotated tag's
 *   object GET <api>/git/tags/<sha>; the update check's way, src/update.ts getGithubJson).
 * - install: installArgv `[<bun>, --no-env-file, add, --global, --ignore-scripts, --no-progress, --no-summary,
 *   --minimum-release-age=<N>, pi-all-you-need@<ver> | github:<repo>#v<ver>]` — N (gateSeconds) the seconds since that release was
 *   published less a minute (npm's time, GitHub's publishedAt): nothing published after the release is taken (bun 1.4.3
 *   takes whole seconds only, "3d" is ignored silently, and holds exact versions too — so N is always below piayn's own
 *   age); cwd $PIAYN_HOME/data/run/update (an empty folder of the server's: no package.json, bunfig, .env or .npmrc);
 *   a made environment (installPackageEnv: D454's list, BUN_INSTALL from where piayn is — a service's environment may
 *   lack the owner's —, git's global and system config off for a GitHub spec, no token or npm variable, the server's
 *   marker PIAYN_RUN); PACKAGE_INSTALL_MS; src/deps.ts runChild (its own process group, SIGTERM then SIGKILL to the
 *   group at the limit, the pipes not waited for after the exit; Stage 10.9w); output capped, masked.
 *   `last` says an install is under way (pending, update_installing) before bun runs (SR15 S2: the server may end in the
 *   middle), and the outcome once known.
 * - result: the same real path, package.json's version the release's (update_install_version {have, want}), G's
 *   manifest naming the spec given; npm: the integrity G's bun.lock records for piayn (the bytes bun installed) npm's
 *   (update_install_integrity {registry}: another registry's bytes, SR15 S1); GitHub: the short commit G's bun.lock
 *   records (bun takes it from the tarball's folder, <owner>-<name>-<commit>) the start of the tag's commit
 *   (update_tag_mismatch {fetched, listed}); recorded (pending until checked), then prepareRestart.
 * - roll back (a failed check, a wrong result, an install that failed after changing the folder): the same argv with
 *   the version before (npm: pi-all-you-need@<it>; GitHub: the commit G's bun.lock pinned) and that version's gate.
 * What bun 1.4.3 reads (SR15 O1, tried): ~/.npmrc and ~/.bunfig.toml (HOME is passed: registry, globalBinDir — the bin
 * link goes there, to the same G), G/.npmrc and G/bunfig.toml (G is `-g`'s project: registry); not the cwd's or its
 * parent's, not $XDG_CONFIG_HOME/.bunfig.toml (XDG_CONFIG_HOME is not passed: a registry set there is not used by
 * [Update], unlike a hand-run `bun install -g`). A registry there is the owner's (a mirror's time can make the release
 * gate refuse piayn itself: update_install, the folder as it was); its bytes must still be npm's. A `github:` spec is
 * not git: bun GETs https://api.github.com/repos/<o>/<n>/tarball/<ref> (to codeload.github.com), no token passed.
 * Tests: PIAYN_UPDATE_BUN and PIAYN_UPDATE_NPM (a loopback registry), taken with PIAYN_STUB=1 only — without both a stub
 * server applies nothing; a stub's GitHub install only from a loopback source (GITHUB_API_URL its origin).
 */
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkPackageDeps, detailOf, installEnv, runChild, type PrepareResult } from "./deps.ts";
import { LEGACY_PACKAGE_NAME, PACKAGE_NAME, type InstallKind } from "./install-kind.ts";
import { maskClip } from "./mask.ts";
import { RUN_MARK } from "./platform/proc.ts";
import { Refusal, refuse } from "./refusal.ts";
import type { RunMark } from "./run-mark.ts";
import { readResponseCapped } from "./stream-read.ts";
import { pkgVersion } from "./version.ts";
import type { UpdateLast, UpdateStep, UpdateUnfinished } from "./shared/update.ts";
import type { UpdateSource } from "./update.ts";

export { LEGACY_PACKAGE_NAME, PACKAGE_NAME };
/** PACKAGE_NAME in a RegExp. */
const NAME_RE = PACKAGE_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SPEC_RE = new RegExp(`^(${NAME_RE}@[\\w.-]+|github:[\\w.-]+\\/[\\w.-]+#[\\w.-]+)$`);
const LOCK_LINE_RE = new RegExp(`^[ \\t]*"${NAME_RE}"[ \\t]*:[ \\t]*(\\[.*\\])[ \\t]*,?[ \\t]*$`, "m");
const LOCK_COMMIT_RE = new RegExp(`^${NAME_RE}@[^#]*#([0-9a-f]{7,40})$`);
/** npm's registry: the packument GET (a stub's loopback fake: PIAYN_UPDATE_NPM). */
export const NPM_REGISTRY = "https://registry.npmjs.org";
export const PACKUMENT_TIMEOUT_MS = 20_000;
/** The whole packument grows with every release (each version's manifest). */
export const PACKUMENT_MAX_BYTES = 8 * 1024 * 1024;
/** One `bun add -g` (a first install of the dependencies can take minutes; an update is seconds). */
export const PACKAGE_INSTALL_MS = 600_000;
/** bun takes --minimum-release-age (in seconds) from this version. */
export const GATE_BUN = ">=1.4.3";
/**
 * What a supervisor that stays (tmux, a shell) runs: a change there needs the supervisor started again too. (Stage
 * 11.4m, AU2 #5) Every module bin/piayn.ts reaches without src/server.ts (tests/update-package.test.ts checks it).
 */
export const SUPERVISOR_PATHS = [
  "bin", "src/platform", "src/auth.ts", "src/bind.ts", "src/bun-env.ts", "src/cli-help.ts", "src/deps.ts", "src/early-listen.ts", "src/env-files.ts", "src/home.ts", "src/ids.ts",
  "src/install-kind.ts", "src/lifeline.ts", "src/lock.ts", "src/mask.ts", "src/models-config.ts", "src/page-basics.ts", "src/reap.ts", "src/refusal.ts", "src/search-path.ts", "src/serve-settings.ts",
  "src/service.ts", "src/service-cgroup.ts", "src/service-ctl.ts", "src/service-launchd.ts", "src/ssh/remote-tree.ts", "src/start-check.ts", "src/stub-env.ts", "src/supervise.ts", "src/version.ts",
] as const;

const VERSION = /^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{1,3})?$/;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
type Env = Readonly<Record<string, string | undefined>>;

/** A refusal of [Update] (src/features/update.ts answers it with its status and params). */
export class ApplyError extends Refusal {}
/** A package install's refusals: their sentences (null: none — the code is the message). */
const PACKAGE_ERRORS = {
  update_not_git: null,
  update_tag_mismatch: null,
  update_off: "this server does not update its install (PIAYN_UPDATE_BUN, PIAYN_UPDATE_NPM)",
  update_unmanaged: "piayn is installed outside bun's global folder: install the release by hand",
  update_local_install: "piayn was installed from a file: install the release by hand",
  update_legacy_name: "piayn is installed under the package's old name (piayn): remove it and install pi-all-you-need by hand",
  update_fork_install: "piayn was installed from another repository than the one releases come from",
  update_not_writable: "piayn's install folder is not writable by the server's user: install the release by hand (not with sudo)",
  update_not_published: "that release is not on npm yet; try again in a few minutes",
  update_no_provenance: "that release on npm has no provenance (piayn's releases are published by its CI): not installed",
  update_wrong_repository: "that release on npm was published from another repository than piayn's: not installed",
  update_install_integrity: "the registry bun installed from gave other bytes than npm's for that release: not kept",
  update_registry: "npm's registry could not be asked",
  update_install: "bun could not install the release",
  update_install_version: "the install is not the release asked for",
  update_none: "piayn is at that release already",
} as const;
type PackageErrorCode = keyof typeof PACKAGE_ERRORS;
/** The codes a record carries while it is under way (pending; here and in update-apply.ts), until its result replaces them. */
const PENDING_ERRORS = { update_installing: {}, update_unchecked: {} } as const;
/** A code's sentence (the code itself when the table has none). */
const sentence = (code: string): string => (PACKAGE_ERRORS as Record<string, string | null>)[code] ?? code;
const refused = (code: PackageErrorCode, params?: Record<string, unknown>, status = 409) => refuse(ApplyError, code, sentence(code), { status, params });

/** The spec `bun add -g` gets: npm's exact version, or the official repository's release tag. */
export function packageSpec(via: "npm" | "github", repo: string, version: string): string {
  if (!VERSION.test(version)) throw new Error("not a release version");
  if (via === "npm") return `${PACKAGE_NAME}@${version}`;
  if (!REPO.test(repo)) throw new Error("not a repository");
  return `github:${repo}#v${version}`;
}
/** What G's package.json names after `bun add -g <spec>` (npm: the version only). */
export function manifestSpecOf(spec: string): string {
  return spec.startsWith(`${PACKAGE_NAME}@`) ? spec.slice(PACKAGE_NAME.length + 1) : spec;
}
/** The release gate: whole seconds since `publishedAt` less a minute (bun 1.4.3 takes seconds only), never below 0. */
export function gateSeconds(publishedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - publishedAt) / 1000) - 60);
}
/** The install's argv (fixed): no gate when `gate` is undefined (an unknown release time, a bun without the option). */
export function installArgv(bun: string, spec: string, gate: number | undefined): string[] {
  if (gate !== undefined && (!Number.isSafeInteger(gate) || gate < 0)) throw new Error("the gate is whole seconds");
  if (!SPEC_RE.test(spec)) throw new Error("not a spec of piayn");
  return [bun, "--no-env-file", "add", "--global", "--ignore-scripts", "--no-progress", "--no-summary", ...(gate !== undefined ? [`--minimum-release-age=${gate}`] : []), spec];
}

/** Who installs: the bun and the registry asked first (a stub's loopback fake: its URL is given to bun too). */
export type PackageInstaller = { bun: string; registry: string; loopback: boolean };
/**
 * A real server: its own bun (process.execPath) and npm's registry — the variables are not read (as D371: the unit's
 * environment does not choose the program the server runs). A stub server (PIAYN_STUB=1): an absolute PIAYN_UPDATE_BUN
 * and a loopback http PIAYN_UPDATE_NPM, both, else none (off: a test server never runs bun on a real global folder).
 */
export function packageInstaller(env: Env, stub: boolean, execPath: string): { installer?: PackageInstaller; off?: string } {
  if (!stub) return { installer: { bun: execPath, registry: NPM_REGISTRY, loopback: false } };
  const bun = (env.PIAYN_UPDATE_BUN ?? "").trim(), npm = (env.PIAYN_UPDATE_NPM ?? "").trim();
  if (!bun || !npm) return { off: "a stub server installs only with PIAYN_UPDATE_BUN and PIAYN_UPDATE_NPM" };
  if (!bun.startsWith("/")) return { off: "PIAYN_UPDATE_BUN is not an absolute path" };
  let u: URL;
  try { u = new URL(npm); } catch { return { off: "PIAYN_UPDATE_NPM is not a URL" }; }
  if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname) || u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return { off: "PIAYN_UPDATE_NPM is not a loopback http URL" };
  return { installer: { bun, registry: u.origin, loopback: true } };
}

/**
 * The install's environment (made): src/deps.ts installEnv (HOME, USER, LANG, TMPDIR, the caches, proxies, CA files;
 * PATH's absolute entries; NO_COLOR), BUN_INSTALL where piayn is, git's global and system config off and no prompt (bun
 * 1.4.3 runs no git for a `github:` spec — it GETs GitHub's tarball —; kept should a bun do), the server's marker;
 * NPM_CONFIG_REGISTRY only for a stub's loopback registry, GITHUB_API_URL only for a stub's loopback GitHub. No token or
 * other npm / bun / GitHub variable.
 */
export function installPackageEnv(env: Env, bunInstall: string, o: { mark?: string; registry?: string; githubApi?: string } = {}): Record<string, string> {
  const out = installEnv(env);
  Object.assign(out, {
    BUN_INSTALL: bunInstall,
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never",
  });
  if (o.registry) out.NPM_CONFIG_REGISTRY = `${o.registry.replace(/\/+$/, "")}/`;
  if (o.githubApi) out.GITHUB_API_URL = o.githubApi.replace(/\/+$/, "");
  if (o.mark && /^[0-9a-f]{32}$/.test(o.mark)) out[RUN_MARK] = o.mark;
  return out;
}

export type Packument = { version: string; integrity: string; publishedAt: number; times: Record<string, number> };
const registryError = (reason: string, extra: Record<string, unknown> = {}) => refused("update_registry", { reason, ...extra }, 502);
/**
 * A manifest's repository (a string or {url}) as "github.com/<owner>/<name>" when it is one on github.com: git+, the
 * scheme, a user (ssh://git@, git@github.com:), github: shorthand, a trailing / and .git dropped, lower case. Anything
 * else: the same normalization of what it says (for the refusal's text), or "".
 */
export function repositoryOf(repository: unknown): string {
  const raw = typeof repository === "string" ? repository : repository && typeof repository === "object" && typeof (repository as any).url === "string" ? (repository as any).url as string : "";
  return raw.trim().toLowerCase()
    .replace(/^git\+/, "").replace(/^github:/, "github.com/").replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^[^@/]+@/, "")
    .replace(/^github\.com:/, "github.com/").replace(/\/+$/, "").replace(/\.git$/, "");
}

/**
 * GET <registry>/pi-all-you-need: `version`'s dist.integrity (sha512) and dist.attestations.provenance must be there and its
 * manifest's repository `repo` on github.com (SR15 F1), its time is kept (and the times of `also`); nothing else of the
 * answer. No credentials or cookies, redirects refused, timeoutMs, maxBytes. ApplyError update_not_published /
 * update_no_provenance / update_wrong_repository {repo} (409), update_registry {reason, status?} (502).
 */
export async function fetchPackument(registry: string, version: string, repo: string, o: { also?: string[]; fetch?: typeof fetch; timeoutMs?: number; maxBytes?: number; userAgent?: string; signal?: AbortSignal } = {}): Promise<Packument> {
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? PACKUMENT_TIMEOUT_MS), ...(o.signal ? [o.signal] : [])]);
  const timedOut = (e: any) => signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError";
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(`${registry.replace(/\/+$/, "")}/${PACKAGE_NAME}`, { redirect: "manual", signal, credentials: "omit", headers: { accept: "application/json", "user-agent": o.userAgent ?? "piayn" } });
  } catch (e) { throw registryError(timedOut(e) ? "timeout" : "unreachable"); }
  let doc: any;
  try {
    if (res.status >= 300 && res.status < 400) throw registryError("redirect");
    if (res.status === 404) throw refused("update_not_published", { version });
    if (res.status < 200 || res.status >= 300) throw registryError("http", { status: res.status });
    let text: string;
    try { text = await readResponseCapped(res, o.maxBytes ?? PACKUMENT_MAX_BYTES, () => registryError("too_large")); } catch (e) {
      if (e instanceof ApplyError) throw e;
      throw registryError(timedOut(e) ? "timeout" : "unreachable");
    }
    try { doc = JSON.parse(text); } catch { throw registryError("bad_answer"); }
  } finally {
    if (!res.bodyUsed) await res.body?.cancel().catch(() => {});
  }
  if (!doc || typeof doc !== "object" || doc.name !== PACKAGE_NAME || !doc.versions || typeof doc.versions !== "object") throw registryError("bad_answer");
  const v = Object.hasOwn(doc.versions, version) ? doc.versions[version] : undefined;
  if (!v || typeof v !== "object") throw refused("update_not_published", { version });
  const integrity = typeof v.dist?.integrity === "string" ? v.dist.integrity : "";
  const prov = v.dist?.attestations?.provenance;
  if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity) || !prov || typeof prov !== "object") throw refused("update_no_provenance", { version });
  const named = repositoryOf(v.repository);
  if (!REPO.test(repo) || named !== `github.com/${repo.toLowerCase()}`) throw refused("update_wrong_repository", { version, repo: maskClip(named || "-", 140) });
  const timeOf = (x: string) => { const t = typeof doc.time?.[x] === "string" ? Date.parse(doc.time[x]) : NaN; return Number.isFinite(t) ? t : undefined; };
  const publishedAt = timeOf(version);
  if (publishedAt === undefined) throw registryError("bad_answer");
  const times: Record<string, number> = { [version]: publishedAt };
  for (const a of o.also ?? []) { const t = Object.hasOwn(doc.versions, a) ? timeOf(a) : undefined; if (t !== undefined) times[a] = t; }
  return { version, integrity, publishedAt, times };
}

/** The repository a GitHub spec names ("owner/name"), or undefined. */
function specRepo(spec: string): string | undefined {
  const s = spec.trim();
  const m = /^github:([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:#|$)/i.exec(s)
    ?? /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[#/]|$)/i.exec(s)
    ?? /^([\w-][\w.-]*)\/([\w.-]+?)(?:\.git)?(?:#|$)/.exec(s);
  return m ? `${m[1]}/${m[2]}` : undefined;
}
const writable = (p: string) => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } };

export type PackagePreflight = { ok: true; via: "npm" | "github"; spec: string; bunInstall: string; globalDir: string } | { ok: false; code: string; params: Record<string, unknown> };
/** The checks before an install (no network; see the head of this file). `repo`: where releases come from. */
export function packagePreflight(k: InstallKind, tag: string, repo: string): PackagePreflight {
  const version = tag.replace(/^v/, "");
  const gh = k.kind === "package" && k.via === "github";
  const hand = (useGithub = gh) => [`bun install -g ${packageSpec(useGithub ? "github" : "npm", repo, version)}`];
  if (k.kind !== "package") return { ok: false, code: "update_not_git", params: {} };
  if (!k.managed || !k.bunInstall) return { ok: false, code: "update_unmanaged", params: { commands: hand() } };
  // (D554) the old name: `bun add -g` would put pi-all-you-need beside it, both linking the bin piayn
  if (k.legacy) return { ok: false, code: "update_legacy_name", params: { commands: [`bun remove -g ${LEGACY_PACKAGE_NAME}`, ...hand()] } };
  if (k.via !== "npm" && k.via !== "github") return { ok: false, code: "update_local_install", params: { commands: hand() } };
  if (k.via === "github") {
    const r = specRepo(k.spec);
    if (!r || r.toLowerCase() !== repo.toLowerCase()) return { ok: false, code: "update_fork_install", params: { repo: maskClip(r ?? k.spec, 140), commands: hand(true) } };
  }
  const bin = join(k.bunInstall, "bin");
  if (!writable(k.globalDir) || !writable(join(k.globalDir, "node_modules")) || !writable(existsSync(bin) ? bin : k.bunInstall)) return { ok: false, code: "update_not_writable", params: { commands: hand() } };
  return { ok: true, via: k.via, spec: packageSpec(k.via, repo, version), bunInstall: k.bunInstall, globalDir: k.globalDir };
}

/** sha256 of the bytes a staying supervisor runs (SUPERVISOR_PATHS; a folder: its files in name order). */
export function supervisorHash(root: string): string {
  const h = createHash("sha256");
  const add = (rel: string, depth = 0) => {
    const p = join(root, rel);
    let st;
    try { st = statSync(p); } catch { h.update(`${rel}\0-\0`); return; }
    if (st.isDirectory()) {
      if (depth > 3) return;
      for (const e of readdirSync(p).sort()) add(`${rel}/${e}`, depth + 1);
      return;
    }
    h.update(`${rel}\0`);
    try { h.update(readFileSync(p)); } catch { h.update("-"); }
    h.update("\0");
  };
  for (const p of SUPERVISOR_PATHS) add(p);
  return h.digest("hex");
}

/**
 * G's bun.lock entry for the package (one line: `"pi-all-you-need": ["pi-all-you-need@<spec>", …]`), or undefined.
 * bun 1.4.3: npm ["pi-all-you-need@<ver>", "<tarball URL, or \"\" for the default registry>", {…}, "<integrity>"];
 * GitHub ["pi-all-you-need@github:<o>/<n>#<short commit>", {…}, "<o>-<n>-<short commit>", "<integrity>"].
 */
export function lockEntry(G: string): unknown[] | undefined {
  let text = "";
  try { text = readFileSync(join(G, "bun.lock"), "utf8"); } catch { return undefined; }
  const m = LOCK_LINE_RE.exec(text);
  if (!m) return undefined;
  try { const a = JSON.parse(m[1]!.replace(/,\s*([\]}])/g, "$1")); return Array.isArray(a) && typeof a[0] === "string" ? a : undefined; } catch { return undefined; }
}
/** The commit G's bun.lock pins for piayn (a GitHub install's: bun 1.4.3 writes GitHub's short one), or undefined. */
function lockedCommit(G: string): string | undefined {
  const e = lockEntry(G);
  return e ? LOCK_COMMIT_RE.exec(e[0] as string)?.[1] : undefined;
}
/**
 * (Stage 13.3n) Whether piayn's folder is the one G's bun.lock names: bun writes the folder first, bun.lock and G's
 * manifest last. npm: the version; GitHub: the commit's folder name, which bun writes to the package's .bun-tag too.
 * undefined: not known (no bun.lock, another kind of spec).
 */
function wholeInstall(root: string): boolean | undefined {
  const e = lockEntry(join(root, "..", ".."));
  if (!e) return undefined;
  const at = (e[0] as string).slice(PACKAGE_NAME.length + 1);
  if (VERSION.test(at)) return at === pkgVersion(root);
  if (!LOCK_COMMIT_RE.test(e[0] as string)) return undefined;
  try { return readFileSync(join(root, ".bun-tag"), "utf8").trim() === e[2]; } catch { return false; }
}
/** The tag's commit as GitHub's API lists it (an annotated tag: its object's); ApplyError update_tag_mismatch else. */
async function tagCommit(getJson: (url: string) => Promise<unknown>, api: string, tag: string): Promise<string> {
  const ref: any = await getJson(`${api}/git/ref/tags/${encodeURIComponent(tag)}`);
  let obj: any = ref?.object;
  if (obj?.type === "tag" && typeof obj.sha === "string" && /^[0-9a-f]{40,64}$/.test(obj.sha)) obj = ((await getJson(`${api}/git/tags/${obj.sha}`)) as any)?.object;
  if (obj?.type !== "commit" || typeof obj.sha !== "string" || !/^[0-9a-f]{40,64}$/.test(obj.sha)) throw refused("update_tag_mismatch", { listed: null }, 502);
  return obj.sha;
}
const originOf = (url: unknown) => { try { return typeof url === "string" && url ? maskClip(new URL(url).origin, 200) : ""; } catch { return ""; } };
const manifestSpec = (G: string): string | undefined => {
  try { const v = JSON.parse(readFileSync(join(G, "package.json"), "utf8"))?.dependencies?.[PACKAGE_NAME]; return typeof v === "string" ? v : undefined; } catch { return undefined; }
};
const real = (p: string) => { try { return realpathSync(p); } catch { return ""; } };
const lastLine = (out: string, code: number) => maskClip(((out.split("\n").map((x) => x.trim()).filter(Boolean).at(-1)) ?? `exit ${code}`).replace(/[A-Za-z][A-Za-z0-9+.-]*::?\/{0,2}\S+/g, "<url>"), 200);

export type PackageRecord = { from: { version: string; spec: string }; to: { tag: string; spec: string }; ok: boolean; pending?: true; code?: string; rolledBack?: boolean; back?: string };
export type PackageApplyOptions = {
  root: string;
  /** installKind(root) (a package). */
  kind: InstallKind;
  tag: string;
  /** Where releases come from (the official repository, a fork's, a stub's loopback). */
  source: Pick<UpdateSource, "repo" | "api" | "loopback">;
  /** GitHub's API (src/update.ts getGithubJson): a GitHub install's tag commit. */
  getJson?: (url: string) => Promise<unknown>;
  installer: PackageInstaller;
  /** $PIAYN_HOME/data/run/update: the install's cwd (made empty, 700). */
  runDir: string;
  env: Env;
  /** The server's run marker (PIAYN_RUN; Stage 12.1k, D616: given as the install starts). */
  mark?: RunMark;
  log: (line: string) => void;
  /** When a release (its tag) was published, ms (the update book's list): a GitHub install's gate. */
  published?: (tag: string) => number | undefined;
  /** src/deps.ts prepareRestart of the root; onCheck: the start check begins. */
  prepare: (onCheck: () => void) => Promise<PrepareResult>;
  hooks: { step: (s: UpdateStep) => void; record: (r: PackageRecord) => void };
  now?: () => number;
  installMs?: number;
  fetch?: typeof fetch;
  /** The installer's bun version (whether it takes the gate); default this bun's. */
  bunVersion?: string;
};
export type PackageDone = { from: { version: string; spec: string }; to: { tag: string; spec: string }; installed: false; supervisorChanged: boolean; how: "package" };

/** One `bun add -g`: the result's exit and output (masked end), the argv logged. */
async function install(o: PackageApplyOptions, bunInstall: string, spec: string, gate: number | undefined) {
  const argv = installArgv(o.installer.bun, spec, gate);
  try { mkdirSync(o.runDir, { recursive: true, mode: 0o700 }); } catch {}
  o.log(`update: running ${["bun", ...argv.slice(1)].join(" ")} (BUN_INSTALL ${bunInstall})`);
  const env = installPackageEnv(o.env, bunInstall, { mark: o.mark?.give(), ...(o.installer.loopback ? { registry: o.installer.registry } : {}), ...(o.installer.loopback && o.source.loopback ? { githubApi: new URL(o.source.api).origin } : {}) });
  const r = await runChild(argv, { cwd: o.runDir, env, ms: o.installMs ?? PACKAGE_INSTALL_MS });
  o.log(`update: bun add finished in ${(r.ms / 1000).toFixed(1)} s (${r.timedOut ? "stopped at its time limit" : `exit ${r.code}`})`);
  return r;
}

/**
 * Back to the version before: the same argv with `prevSpec` (npm: pi-all-you-need@<it>; GitHub: the commit G's lock pinned) and
 * that version's gate; true when piayn's package.json says `fromVersion` again.
 */
export async function rollBackPackage(o: PackageApplyOptions, bunInstall: string, prevSpec: string | undefined, gate: number | undefined, fromVersion: string): Promise<boolean> {
  if (!prevSpec) { o.log("update: the version before is not known: not rolled back"); return false; }
  try {
    const r = await install(o, bunInstall, prevSpec, gate);
    const ok = r.code === 0 && !r.timedOut && pkgVersion(o.root) === fromVersion;
    o.log(ok ? `update: back at ${fromVersion}` : `update: the roll back to ${fromVersion} failed: ${lastLine(r.out, r.code)}`);
    return ok;
  } catch (e: any) { o.log(`update: the roll back failed: ${e?.message ?? e}`); return false; }
}

/**
 * (Stage 13.2f) What the last [Update] of a package left (src/shared/update.ts UpdateUnfinished), as the disk is now.
 * restartNeeded: another version than this server started with (one it started with does start).
 * (Stage 13.3e, 13.3n) A folder that is not the one G's bun.lock names (wholeInstall): bun was cut off among its files,
 * so it is not whole even when this server came up with it. `pending` (the server that made the update died, this one
 * started since): a whole folder is all there is to say, whoever installed it. settled(last): as src/update-apply.ts unfinished's.
 */
export function unfinishedPackage(root: string, last: UpdateLast, restartNeeded: boolean, settled?: (last: UpdateLast) => void): UpdateUnfinished | undefined {
  if (last.ok || (last.rolledBack !== false && !last.pending)) return undefined;
  const have = pkgVersion(root), was = last.from.version, whole = wholeInstall(root);
  // (another version than either: someone installed it since — unless that is what the install gave)
  // (Stage 13.3r) bun.lock not known: G's manifest, written last too, still names the other version
  const cut = whole === undefined ? !!last.pending && manifestSpec(join(root, "..", "..")) === (have === was ? manifestSpecOf(last.to.spec ?? "") : last.from.spec) : !whole;
  const bad = cut || (have === was || (last.pending && whole) ? !checkPackageDeps(root).ok
    : restartNeeded && (have === last.to.tag.slice(1) || have === "0.0.0" || last.code === "update_install_version"));
  if (!bad) {
    const { pending: _p, ...rest } = last;
    if (whole && (have === was || last.pending)) settled?.({ ...rest, ...(have === was ? { rolledBack: true } : {}) });
    return undefined;
  }
  const to = last.to.spec ?? "";
  // (a record from before Stage 13.2f names no `back`: the version before, from where the new one came)
  const back = last.back ?? (VERSION.test(was) ? to.startsWith("github:") ? `${to.replace(/#.*$/, "")}#v${was}` : `${PACKAGE_NAME}@${was}` : "");
  // (--force: bun 1.4.3 leaves a folder whose package.json has the version asked for as it is, files missing or not)
  return { what: "back", ...(SPEC_RE.test(back) ? { commands: [`bun install -g ${cut ? "--force " : ""}${back}`] } : {}) };
}

/** Whether this bun takes --minimum-release-age. */
const takesGate = (v: string) => { try { return Bun.semver.satisfies(v, GATE_BUN); } catch { return false; } };

/** Applies `tag` to a managed package install (see the head of this file). ApplyError on a refusal or a failure. */
export async function applyPackage(o: PackageApplyOptions): Promise<PackageDone> {
  const now = o.now ?? Date.now;
  const k = o.kind;
  if (k.kind !== "package") throw refused("update_not_git");
  const pre = packagePreflight(k, o.tag, o.source.repo);
  if (!pre.ok) throw refuse(ApplyError, pre.code, sentence(pre.code), { status: 409, params: pre.params });
  const version = o.tag.slice(1);
  const fromVersion = pkgVersion(o.root);
  if (fromVersion === version) throw refused("update_none");
  // (a stub's GitHub install from a loopback source only: bun would ask the real GitHub)
  if (pre.via === "github" && (!o.getJson || (o.installer.loopback && !o.source.loopback))) throw refused("update_off");
  const from = { version: fromVersion, spec: maskClip(k.spec, 200) };
  const to = { tag: o.tag, spec: pre.spec };
  // the version before, to go back to: npm's exact one, the commit a GitHub install's lock pinned
  const prevCommit = pre.via === "github" ? lockedCommit(pre.globalDir) : undefined;
  const prevSpec = pre.via === "npm" ? (VERSION.test(fromVersion) ? packageSpec("npm", o.source.repo, fromVersion) : undefined)
    : prevCommit ? `github:${o.source.repo}#${prevCommit}` : VERSION.test(fromVersion) ? packageSpec("github", o.source.repo, fromVersion) : undefined;
  const gates = takesGate(o.bunVersion ?? Bun.version);
  if (!gates) o.log(`update: this bun (${o.bunVersion ?? Bun.version}) has no --minimum-release-age: installed without the release gate`);
  // verify (npm): published, with provenance from the source's CI; the release times. (GitHub) the tag's commit.
  let publishedAt: number | undefined, prevAt: number | undefined, integrity: string | undefined, commit: string | undefined;
  o.hooks.step("verify");
  if (pre.via === "npm") {
    const p = await fetchPackument(o.installer.registry, version, o.source.repo, { also: [fromVersion], fetch: o.fetch, userAgent: `piayn/${fromVersion}` });
    publishedAt = p.publishedAt;
    prevAt = p.times[fromVersion];
    integrity = p.integrity;
  } else {
    commit = await tagCommit(o.getJson!, o.source.api, o.tag);
    publishedAt = o.published?.(o.tag);
    prevAt = o.published?.(`v${fromVersion}`);
    if (publishedAt === undefined) o.log(`update: no publication time for ${o.tag}: installed without the release gate`);
  }
  const gateOf = (t: number | undefined) => (gates && t !== undefined ? gateSeconds(t, now()) : undefined);
  const hash0 = supervisorHash(o.root);
  const back = () => rollBackPackage(o, pre.bunInstall, prevSpec, gateOf(prevAt), fromVersion);
  const handBack = prevSpec ? [`bun install -g ${prevSpec}`] : undefined;
  const record = (r: PackageRecord) => o.hooks.record({ ...r, ...(!r.ok && prevSpec ? { back: prevSpec } : {}) });
  // install: recorded as under way first (SR15 S2), then its outcome
  o.hooks.step("install");
  record({ from, to, ok: false, pending: true, code: "update_installing" });
  const failed = (code: PackageErrorCode, params: Record<string, unknown>, status: number, rolledBack?: boolean) => {
    record({ from, to, ok: false, code, ...(rolledBack !== undefined ? { rolledBack } : {}) });
    return refused(code, { ...params, ...(rolledBack !== undefined ? { rolledBack, ...(!rolledBack && handBack ? { commands: handBack } : {}) } : {}) }, status);
  };
  let r: Awaited<ReturnType<typeof install>>;
  try { r = await install(o, pre.bunInstall, pre.spec, gateOf(publishedAt)); } catch (e: any) {
    throw failed("update_install", { line: maskClip(String(e?.message ?? e), 200), detail: "" }, 500);
  }
  if (r.code !== 0 || r.timedOut) {
    // (bun refuses before it touches node_modules as a rule; when the folder changed after all, it goes back)
    const changed = pkgVersion(o.root) !== fromVersion;
    const rolledBack = changed ? await back() : undefined;
    throw failed("update_install", { line: lastLine(r.out, r.code), detail: detailOf(r.out), ...(r.timedOut ? { timeout: true } : {}) }, 500, rolledBack);
  }
  const have = pkgVersion(o.root), spec = manifestSpec(pre.globalDir);
  if (real(o.root) !== k.root || have !== version || spec !== manifestSpecOf(pre.spec)) {
    o.log(`update: after bun add piayn is ${have} (want ${version}), G names ${spec ?? "nothing"}${real(o.root) !== k.root ? ", at another path" : ""}`);
    throw failed("update_install_version", { have, want: version }, 502, await back());
  }
  // the bytes installed: npm's (the integrity bun recorded), GitHub's tag commit (the short one bun recorded)
  const entry = lockEntry(pre.globalDir);
  if (pre.via === "npm") {
    const got = entry && typeof entry[3] === "string" ? entry[3] : undefined;
    if (got !== integrity) {
      const registry = originOf(entry?.[1]) || "default";
      o.log(`update: bun installed ${version} from ${registry} with integrity ${maskClip(got ?? "none", 100)}, npm's is ${integrity}: not kept`);
      throw failed("update_install_integrity", { registry }, 502, await back());
    }
  } else {
    const fetched = entry ? LOCK_COMMIT_RE.exec(entry[0] as string)?.[1] : undefined;
    if (!fetched || !commit!.startsWith(fetched)) {
      o.log(`update: bun installed ${o.tag} as commit ${fetched ?? "unknown"}, GitHub lists ${commit}: not kept`);
      throw failed("update_tag_mismatch", { fetched: fetched ?? null, listed: commit }, 502, await back());
    }
  }
  record({ from, to, ok: false, pending: true, code: "update_unchecked" });
  o.log(`update: piayn's install went from ${fromVersion} to ${version} (${pre.spec})`);
  // the code on disk (D454's check: a package's direct dependencies, nothing installed; then the start check)
  o.hooks.step("deps");
  let ready: PrepareResult;
  try { ready = await o.prepare(() => o.hooks.step("check")); } catch (e: any) {
    ready = { ok: false, code: "restart_start", installed: false, error: `the check failed: ${e?.message ?? e}`, detail: "" };
  }
  if (!ready.ok) {
    const rolledBack = await back();
    record({ from, to, ok: false, code: "update_check_failed", rolledBack });
    o.log(`update: ${o.tag} not kept (${ready.code}: ${ready.error})${rolledBack ? `; back at ${fromVersion}` : "; NOT rolled back"}`);
    const deps = ready.code !== "restart_start";
    throw refuse(ApplyError, "update_check_failed", `the release does not ${deps ? "find its dependencies" : "start"}: ${ready.error}`, { status: 409, params: { stage: deps ? "deps" : "start", detail: ready.detail, rolledBack, installed: false, ...(!rolledBack && handBack ? { commands: handBack } : {}) } });
  }
  record({ from, to, ok: true });
  return { from, to, installed: false, supervisorChanged: supervisorHash(o.root) !== hash0, how: "package" };
}
