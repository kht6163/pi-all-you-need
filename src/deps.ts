// (Stage 9.7a, D454) Whether piayn's own dependencies are the ones its bun.lock pins, and the one `bun install` the
// server's side runs when they are not. After a release moved to new packages (v2026.12.6: Pi 1.8.0), a restart with
// the old node_modules died at once with a module the old packages lack (`@earendil-works/pi-durable/images/pi-images/
// node`), fourteen times in a row under systemd, until someone ran `bun install` by hand.
// - checkDeps: every package of bun.lock (the transitive ones too) against node_modules/<its path>/package.json's
//   version: about 6 ms for 257 packages. One limited to other platforms (os, cpu, libc) or only ever optional may be
//   missing. package.json against bun.lock's workspace: a difference there is not something a frozen install fixes.
// - ensureDeps: check, install when they differ (at most one at a time, a start does not try again for a while after a
//   failed install of the same bun.lock: DEPS_RETRY_MS; a person: DEPS_PERSON_RETRY_MS), check again; the reason,
//   worded for a person, when they still differ.
// - prepareRestart (Settings > General > Restart server, an update's check): that, then whether the code on disk loads
//   at all and the home's files let it start (src/start-check.ts in a child bun), so that a restart that could not come
//   up is not made.
// The install (D454, the owner's approved exception, 2026-12-06): fixed argv `<the server's bun> --no-env-file install
// --frozen-lockfile --no-progress`, cwd the piayn checkout (never a project), a made environment (installEnv), no
// stdin, DEPS_INSTALL_MS, output capped and masked. Tests: PIAYN_DEPS_INSTALL=off (every test server and CLI run), or a
// fake program's absolute path, taken with PIAYN_STUB=1 only.
// (Stage 10.9s, D550) All of the above is a checkout's (src/install-kind.ts). A bun global package (npm, GitHub) or an
// unpacked archive has its packages where bun put them (a global install hoists them beside piayn, in a node_modules
// that is bun's and the owner's, shared with other global packages; a GitHub install brings a bun.lock that nothing
// installed): checkPackageDeps only looks for package.json's dependencies by node's lookup and never installs anything.
// A leaf module: node: built-ins and leaf modules only (bin/piayn.ts runs it before the server's modules are imported:
// with the wrong packages those are what fails).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { noEnvFileArgs } from "./bun-env.ts";
import { findPackage, installKind, PACKAGE_NAME, type InstallKind } from "./install-kind.ts";
import { acquireLock, LockHeld } from "./lock.ts";
import { maskAll } from "./mask.ts";
import { absolutePathEntries, FALLBACK_PATH } from "./search-path.ts";

/** How long one install may take. */
export const DEPS_INSTALL_MS = 300_000;
/** How long the start-up check of the code on disk may take. */
export const START_CHECK_MS = 60_000;
/** The most output kept of a child (its end). */
export const DEPS_OUTPUT_MAX = 1 << 20;
/** The most of it shown (the end) in an answer or an error. */
export const DEPS_DETAIL_MAX = 4000;
/** A start does not install again this long after an install of the same bun.lock failed. */
export const DEPS_RETRY_MS = 600_000;
/**
 * (Stage 10.9u) Nor a person (the restart button, an update) this long: POST /api/restart asked again and again (a
 * tailnet peer with auth off can) ran one install after another, each up to DEPS_INSTALL_MS of registry traffic. A
 * minute: an install that fails (a registry that answers 503, a lock bun cannot fetch) fails in seconds, so the button
 * runs it at most once a minute, and a person who fixed the network waits no longer than that; a changed bun.lock (a
 * fixed one, an update's) is another lock and is installed at once.
 */
export const DEPS_PERSON_RETRY_MS = 60_000;
/** (Stage 10.9u) src/start-check.ts's exit when the home's files would stop a start (models.json, --auth token's token). */
export const START_REFUSED_CODE = 78;
/** The arguments after the program. */
export const INSTALL_ARGS = ["install", "--frozen-lockfile", "--no-progress"] as const;
/** The variables the install gets from the server's environment (PATH: its absolute entries). */
export const INSTALL_ENV_PASS = [
  "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "XDG_CACHE_HOME", "BUN_INSTALL", "BUN_INSTALL_CACHE_DIR",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR",
] as const;
const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;

export type DepsProblem = { name: string; have: string | null; want: string };
export type DepsCheck =
  | { ok: true; checked: number; skipped?: string }
  | { ok: false; kind: "modules"; problems: DepsProblem[]; checked: number }
  | { ok: false; kind: "manifest"; problems: string[] };

type Env = Readonly<Record<string, string | undefined>>;
type Log = (line: string) => void;

function readLock(root: string): any | undefined {
  const file = join(root, "bun.lock");
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, "utf8");
  const J = (Bun as any).JSONC;
  // bun.lock is JSON with trailing commas (JSONC)
  return J?.parse ? J.parse(text) : JSON.parse(text.replace(/,(\s*[}\]])/g, "$1"));
}
function readJson(file: string): any | undefined {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
}
/** bun.lock's key of a package (`a`, `a/b` for b installed under a, `@s/a/@s/b`) as its folder under root. */
export function lockKeyDir(root: string, key: string): string {
  const segs = key.split("/");
  const parts: string[] = [];
  for (let i = 0; i < segs.length; i++) parts.push(segs[i]!.startsWith("@") && i + 1 < segs.length ? `${segs[i]}/${segs[++i]}` : segs[i]!);
  return join(root, "node_modules", parts.join("/node_modules/"));
}

/** Whether node_modules under root holds what root's bun.lock pins (see the head of this file). Never throws. */
export function checkDeps(root: string): DepsCheck {
  let lock: any;
  try { lock = readLock(root); } catch (e: any) { return { ok: true, checked: 0, skipped: `bun.lock could not be read (${e?.message ?? e})` }; }
  if (!lock) return { ok: true, checked: 0, skipped: "no bun.lock" };
  const packages = lock.packages;
  if (!packages || typeof packages !== "object") return { ok: true, checked: 0, skipped: `bun.lock (lockfileVersion ${lock.lockfileVersion}) has no packages` };
  // package.json against bun.lock's workspace: a frozen install refuses such a lock
  const pkg = readJson(join(root, "package.json")) ?? {};
  const ws = lock.workspaces?.[""] ?? {};
  const manifest: string[] = [];
  for (const f of DEP_FIELDS) {
    const a = pkg[f] ?? {}, b = ws[f] ?? {};
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[name] !== b[name]) manifest.push(`${name} (package.json ${a[name] ?? "none"}, bun.lock ${b[name] ?? "none"})`);
    }
  }
  if (manifest.length) return { ok: false, kind: "manifest", problems: manifest };
  const optional = new Set<string>();
  for (const entry of Object.values<any>(packages)) for (const n of Object.keys(entry?.[2]?.optionalDependencies ?? {})) optional.add(n);
  const problems: DepsProblem[] = [];
  let checked = 0;
  for (const [key, entry] of Object.entries<any>(packages)) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
    const spec: string = entry[0];
    const at = spec.lastIndexOf("@");
    if (at <= 0) continue;
    const name = spec.slice(0, at), want = spec.slice(at + 1);
    const meta = entry[2] && typeof entry[2] === "object" ? entry[2] : {};
    const have = readJson(join(lockKeyDir(root, key), "package.json"));
    checked++;
    if (!have) {
      // another platform's (fsevents: darwin), or only ever optional: may be missing
      if (meta.os || meta.cpu || meta.libc || optional.has(name)) continue;
      problems.push({ name: key, have: null, want });
      continue;
    }
    // a version that is not one (a git, file or link source) is only looked for
    if (!/^\d+\.\d+\.\d+/.test(want)) continue;
    if (have.version !== want) problems.push({ name: key, have: typeof have.version === "string" ? have.version : null, want });
  }
  return problems.length ? { ok: false, kind: "modules", problems, checked } : { ok: true, checked };
}

/**
 * (Stage 10.9s, D550) A package install's (or an unpacked archive's) dependencies: each of package.json's dependencies
 * found by node's lookup from root, its version within the spec (exact in piayn's). No bun.lock, no install. Never throws.
 */
export function checkPackageDeps(root: string): DepsCheck {
  const deps = readJson(join(root, "package.json"))?.dependencies;
  if (!deps || typeof deps !== "object") return { ok: true, checked: 0, skipped: "package.json names no dependencies" };
  const problems: DepsProblem[] = [];
  let checked = 0;
  for (const [name, spec] of Object.entries<unknown>(deps)) {
    if (typeof spec !== "string") continue;
    checked++;
    const dir = findPackage(name, root);
    const have = dir ? readJson(join(dir, "package.json")) : undefined;
    if (!have) { problems.push({ name, have: null, want: spec }); continue; }
    const v = typeof have.version === "string" ? have.version : null;
    // a spec that is not a version or range (a git or file source) is only looked for
    if (!/^[~^<>=]*\s*\d/.test(spec)) continue;
    let fits = false;
    try { fits = !!v && Bun.semver.satisfies(v, spec); } catch {}
    if (!fits) problems.push({ name, have: v, want: spec });
  }
  return problems.length ? { ok: false, kind: "modules", problems, checked } : { ok: true, checked };
}

/** How a package install is named in a log line or a reason. */
const installWords = (k: InstallKind) => k.kind === "tree" ? "an unpacked piayn" : k.kind !== "package" ? "a checkout" : k.via === "npm" ? "an npm install" : k.via === "github" ? "a GitHub install" : "a package install";

/** The reason a person reads when a package install's packages are not there: what differs and how to install again. */
export function packageDepsError(k: InstallKind, c: DepsCheck): string {
  if (c.ok) return "";
  const v = readJson(join(k.root, "package.json"))?.version;
  const ver = typeof v === "string" && /^[\w.+-]+$/.test(v) ? v : "latest";
  let how: string;
  if (k.kind === "package" && k.via === "npm") how = `install piayn again: \`bun install -g ${PACKAGE_NAME}@${ver}\``;
  else if (k.kind === "package" && k.via === "github") how = `install piayn again: \`bun install -g ${ver === "latest" ? k.spec : `${k.spec.replace(/#.*$/, "")}#v${ver}`}\``;
  else if (k.kind === "package") how = `install piayn again the way it was installed (${k.spec || "its package"})`;
  else how = `run \`bun install --production\` in ${k.root}`;
  return `piayn's packages are incomplete or changed: ${depsLine(c)} — ${how}`;
}

/** A check's differences in one line: `a 1.7.0 → 1.8.0, b (not installed) → 0.1.1, … and N more`. */
export function depsLine(c: DepsCheck, max = 8): string {
  if (c.ok) return "";
  const all = c.kind === "manifest" ? c.problems : c.problems.map((p) => `${p.name} ${p.have ?? "(not installed)"} → ${p.want}`);
  return `${all.slice(0, max).join(", ")}${all.length > max ? `, and ${all.length - max} more` : ""}`;
}

/** The reason a person reads: what differs and what to run. */
export function depsError(root: string, c: DepsCheck): string {
  if (c.ok) return "";
  if (c.kind === "manifest") return `package.json and bun.lock disagree in ${root}: ${depsLine(c)} — run \`bun install\` there to update bun.lock`;
  return `dependencies differ from bun.lock: ${depsLine(c)} — run \`bun install --frozen-lockfile\` in ${root}`;
}

/** sha256 of bun.lock and package.json: which lock an install was for. */
export function lockHash(root: string): string {
  const h = createHash("sha256");
  for (const f of ["bun.lock", "package.json"]) { try { h.update(readFileSync(join(root, f))); } catch { h.update("-"); } h.update("\0"); }
  return h.digest("hex");
}

/** The install's environment: INSTALL_ENV_PASS from env, PATH's absolute entries, NO_COLOR. */
export function installEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of INSTALL_ENV_PASS) { const v = env[k]; if (v !== undefined && v !== "") out[k] = v; }
  out.PATH = absolutePathEntries(env.PATH).join(":") || FALLBACK_PATH;
  out.NO_COLOR = "1";
  return out;
}

/** The install's argv, or why none runs (PIAYN_DEPS_INSTALL: off, or a test's fake program with PIAYN_STUB=1). */
export function installCommand(env: Env, execPath: string): { argv: string[] } | { off: string } {
  const v = env.PIAYN_DEPS_INSTALL;
  if (v === "off") return { off: "PIAYN_DEPS_INSTALL=off" };
  if (v) {
    // (as D371: the unit's environment does not choose the program the server's side runs)
    if (env.PIAYN_STUB === "1" && isAbsolute(v)) return { argv: [v, ...INSTALL_ARGS] };
    return { off: "PIAYN_DEPS_INSTALL names a program, which only a test server (PIAYN_STUB=1) takes" };
  }
  return { argv: [execPath, ...noEnvFileArgs("bun", Bun.version, "posix"), ...INSTALL_ARGS] };
}

export type ChildResult = { code: number; out: string; ms: number; timedOut?: boolean };

/** How long the pipes may stay open after the child exited (src/stream-read.ts PIPE_GRACE_MS; this module is a leaf). */
const CHILD_PIPE_GRACE_MS = 1000;
/** (src/reap.ts groupOrphaned, here for the leaf) Group `pgid` has a process while none holds its leader's PID. */
function groupLeft(pgid: number): boolean {
  const probe = (t: number) => { try { process.kill(t, 0); return "ok"; } catch (e) { return (e as NodeJS.ErrnoException).code ?? "E"; } };
  const g = probe(-pgid);
  return (g === "ok" || g === "EPERM") && probe(pgid) === "ESRCH";
}

/**
 * Runs argv to its end: stdout and stderr together, the last DEPS_OUTPUT_MAX bytes kept; SIGTERM at ms, SIGKILL 2 s
 * later. (Stage 10.9w, SR13 O6) In its own process group, the signals sent to the group; the wait is for the child's
 * exit, then what it left in its group is killed and the pipes get CHILD_PIPE_GRACE_MS (something outside the group
 * holding them kept the read, and so the time limit, from ever ending).
 */
export async function runChild(argv: string[], o: { cwd: string; env: Record<string, string | undefined>; ms: number }): Promise<ChildResult> {
  const t0 = Date.now();
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(argv, { cwd: o.cwd, env: o.env, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  } catch (e: any) { return { code: 127, out: String(e?.message ?? e), ms: Date.now() - t0 }; }
  const pid = proc.pid;
  // (before the child is reaped the group is still ours)
  const signal = (sig: NodeJS.Signals) => { try { process.kill(-pid, sig); } catch {} try { proc.kill(sig); } catch {} };
  const chunks: string[] = [];
  let size = 0;
  const keep = (s: string) => {
    chunks.push(s);
    size += s.length;
    while (size > DEPS_OUTPUT_MAX && chunks.length > 1) size -= chunks.shift()!.length;
  };
  const exited = proc.exited.then(() => {});
  const cut = exited.then(() => Bun.sleep(CHILD_PIPE_GRACE_MS)).then(() => "cut" as const);
  const pump = async (s: ReadableStream<Uint8Array>) => {
    const d = new TextDecoder();
    const reader = s.getReader();
    try {
      for (;;) {
        const got = await Promise.race([reader.read(), cut]);
        if (got === "cut") { await reader.cancel().catch(() => {}); break; }
        if (got.done) break;
        keep(d.decode(got.value, { stream: true }));
      }
    } catch {}
  };
  let timedOut = false;
  let hard: ReturnType<typeof setTimeout> | undefined;
  const soft = setTimeout(() => {
    timedOut = true;
    signal("SIGTERM");
    hard = setTimeout(() => signal("SIGKILL"), 2000);
  }, o.ms);
  const pumps = Promise.all([pump(proc.stdout as ReadableStream<Uint8Array>), pump(proc.stderr as ReadableStream<Uint8Array>)]);
  await exited;
  clearTimeout(soft);
  if (hard) clearTimeout(hard);
  // (reaped: a member keeps the group id from being reused, so a group without its leader is still this one's)
  if (groupLeft(pid)) { try { process.kill(-pid, "SIGKILL"); } catch {} }
  await pumps;
  let out = chunks.join("");
  if (out.length > DEPS_OUTPUT_MAX) out = out.slice(-DEPS_OUTPUT_MAX);
  const code = proc.exitCode ?? 128;
  return { code, out, ms: Date.now() - t0, ...(timedOut ? { timedOut } : {}) };
}

/** The end of a child's output for a person: masked, at most DEPS_DETAIL_MAX characters. */
export function detailOf(out: string): string {
  const t = maskAll(out).trim();
  return t.length > DEPS_DETAIL_MAX ? `…${t.slice(-DEPS_DETAIL_MAX)}` : t;
}

/**
 * The last install: its bun.lock and package.json (lockHash), when, whether it worked. (Stage 10.9u) `failed`: the
 * failure before it, of another lock, kept when that one worked — an update whose install failed, rolled back (the old
 * lock installed again) and asked for again finds its failure still there.
 */
type Stamp = { lock: string; at: number; ok: boolean; failed?: { lock: string; at: number } };
const stampFile = (dataDir: string) => join(dataDir, "deps-install.json");
/** When an install of this lock failed last, as far as the stamp knows. */
function failedAt(s: Stamp | undefined, hash: string): number | undefined {
  if (!s || typeof s !== "object") return undefined;
  if (s.lock === hash && !s.ok && typeof s.at === "number") return s.at;
  if (s.failed?.lock === hash && typeof s.failed.at === "number") return s.failed.at;
  return undefined;
}

/** retryInSec (Stage 10.9u): a person's install not run, seconds until it may be. */
export type EnsureResult = { ok: true; installed: boolean; check: DepsCheck } | { ok: false; installed: boolean; error: string; detail: string; retryInSec?: number };
export type EnsureOptions = {
  /** $PIAYN_HOME/data: the install's lock and its last result. */
  dataDir: string;
  env: Env; execPath: string; log: Log;
  /** A person asked (the restart button, an update): an install that failed is tried again after DEPS_PERSON_RETRY_MS. */
  person?: boolean;
  /**
   * How long after a failed install of the same lock none runs (default DEPS_RETRY_MS, a person's DEPS_PERSON_RETRY_MS);
   * 0: an update's roll back (the old lock's packages again, which this process's own update just replaced). Tests:
   * DEPS_INSTALL_MS and the clock too.
   */
  installMs?: number; retryMs?: number; now?: () => number;
};

let running: Promise<EnsureResult> | undefined;

/** Check; install when they differ (see the head of this file); check again. One at a time in this process. */
export function ensureDeps(root: string, o: EnsureOptions): Promise<EnsureResult> {
  if (running) return running.then(() => ensureDeps(root, o));
  const p = ensure(root, o).finally(() => { if (running === p) running = undefined; });
  running = p;
  return p;
}

async function ensure(root: string, o: EnsureOptions): Promise<EnsureResult> {
  // (Stage 10.9s, D550) a package install or an unpacked archive: look, never install
  const k = installKind(root);
  if (k.kind !== "checkout") {
    const c = checkPackageDeps(root);
    if (c.ok) { o.log(c.skipped ? `dependencies not checked: ${c.skipped}` : `dependencies: ${c.checked} of piayn's own packages found (${installWords(k)}: piayn installs none itself)`); return { ok: true, installed: false, check: c }; }
    const error = packageDepsError(k, c);
    o.log(error);
    return { ok: false, installed: false, error, detail: "" };
  }
  const first = checkDeps(root);
  if (first.ok) { if (first.skipped) o.log(`dependencies not checked: ${first.skipped}`); return { ok: true, installed: false, check: first }; }
  const why = depsError(root, first);
  if (first.kind === "manifest") return { ok: false, installed: false, error: why, detail: "" };
  const cmd = installCommand(o.env, o.execPath);
  if ("off" in cmd) { o.log(`${why} (no install: ${cmd.off})`); return { ok: false, installed: false, error: why, detail: "" }; }
  const now = o.now ?? Date.now;
  const hash = lockHash(root);
  const last = readJson(stampFile(o.dataDir)) as Stamp | undefined;
  const retryMs = o.retryMs ?? (o.person ? DEPS_PERSON_RETRY_MS : DEPS_RETRY_MS);
  const failed = failedAt(last, hash);
  if (failed !== undefined && now() - failed < retryMs) {
    const when = new Date(failed).toISOString();
    if (o.person) {
      const retryInSec = Math.max(1, Math.ceil((retryMs - (now() - failed)) / 1000));
      const err = `${why} (an install for this bun.lock failed at ${when}; try again in ${retryInSec} s)`;
      o.log(err);
      return { ok: false, installed: false, error: err, detail: "", retryInSec };
    }
    const err = `${why} (an install for this bun.lock failed at ${when}; a start tries again after ${Math.round(retryMs / 60_000)} minutes)`;
    o.log(err);
    return { ok: false, installed: false, error: err, detail: "" };
  }
  try { mkdirSync(o.dataDir, { recursive: true, mode: 0o700 }); } catch {}
  let lock: { release: () => void };
  try { lock = acquireLock(join(o.dataDir, "deps-install.lock")); } catch (e: any) {
    if (!(e instanceof LockHeld)) return { ok: false, installed: false, error: `${why} (the install's lock: ${e?.message ?? e})`, detail: "" };
    return { ok: false, installed: false, error: `${why} (another piayn process is installing them now)`, detail: "" };
  }
  try {
    o.log(`dependencies differ from bun.lock (${first.problems.length}: ${depsLine(first, 5)}): running bun ${INSTALL_ARGS.join(" ")} in ${root}`);
    const r = await runChild(cmd.argv, { cwd: root, env: installEnv(o.env), ms: o.installMs ?? DEPS_INSTALL_MS });
    o.log(`bun install finished in ${(r.ms / 1000).toFixed(1)} s (${r.timedOut ? `stopped after ${((o.installMs ?? DEPS_INSTALL_MS) / 1000)} s` : `exit ${r.code}`})`);
    const after = checkDeps(root);
    const ok = r.code === 0 && !r.timedOut && after.ok;
    // (Stage 10.9u) the failure before, of another lock, stays (a success of this lock forgets this lock's)
    const before = last && typeof last === "object" ? (!last.ok ? { lock: last.lock, at: last.at } : last.failed) : undefined;
    const stamp: Stamp = { lock: hash, at: now(), ok, ...(before && before.lock !== hash ? { failed: before } : {}) };
    try { writeFileSync(stampFile(o.dataDir), `${JSON.stringify(stamp)}\n`, { mode: 0o600 }); } catch {}
    if (ok) return { ok: true, installed: true, check: after };
    const detail = detailOf(r.out);
    const how = r.timedOut ? `bun install did not finish within ${((o.installMs ?? DEPS_INSTALL_MS) / 1000)} s` : r.code !== 0 ? `bun install exited ${r.code}` : "bun install finished, but they still differ";
    const error = after.ok ? `${how}` : `${depsError(root, after)} (${how})`;
    o.log(error);
    return { ok: false, installed: true, error, detail };
  } finally { lock.release(); }
}

/** restart_deps_wait (Stage 10.9u): an install of this bun.lock failed less than DEPS_PERSON_RETRY_MS ago; retryInSec: seconds. */
/** Why a restart (or an update's check) is not made: the codes a PrepareResult carries (the routes refuse with them). */
const PREPARE_ERRORS = { restart_deps: {}, restart_deps_wait: {}, restart_start: {} } as const;
export type PrepareResult = { ok: true; installed: boolean } | { ok: false; code: keyof typeof PREPARE_ERRORS; installed: boolean; error: string; detail: string; retryInSec?: number };

/**
 * (Settings > General > Restart server) ensureDeps as a person's, then whether the code on disk loads: a child bun
 * (--no-env-file, the server's environment but PIAYN_SUPERVISED, cwd root) imports src/start-check.ts, which imports the
 * server's modules and exits 0. (Stage 10.9u) `start`: the server's home and auth mode — the check also asks what
 * bin/piayn.ts asks of them before a start (a broken models.json, --auth token without a login token), with the code
 * on disk's own functions, and exits START_REFUSED_CODE with the reason. When that fails nothing is restarted: the
 * server running now goes on.
 */
export async function prepareRestart(root: string, o: EnsureOptions & { checkMs?: number; onCheck?: () => void; start?: { home: string; auth: "off" | "token" } }): Promise<PrepareResult> {
  const d = await ensureDeps(root, { ...o, person: true });
  if (!d.ok) return { ok: false, code: d.retryInSec !== undefined ? "restart_deps_wait" : "restart_deps", installed: d.installed, error: d.error, detail: d.detail, ...(d.retryInSec !== undefined ? { retryInSec: d.retryInSec } : {}) };
  o.onCheck?.(); // (Stage 10.9o) an update's step: the dependencies are done, the code on disk is checked now
  const start = o.start ? ["--home", o.start.home, "--auth", o.start.auth] : [];
  const argv = [o.execPath, ...noEnvFileArgs("bun", Bun.version, "posix"), join(root, "src", "start-check.ts"), ...start];
  const r = await runChild(argv, { cwd: root, env: { ...o.env, PIAYN_SUPERVISED: "", PIAYN_SUPERVISED_UNIT: "" }, ms: o.checkMs ?? START_CHECK_MS });
  if (r.code === 0 && !r.timedOut) return { ok: true, installed: d.installed };
  const refused = r.code === START_REFUSED_CODE && !r.timedOut ? [...r.out.matchAll(/^piayn: (.+)$/gm)].at(-1)?.[1] : undefined;
  if (refused) {
    const error = `the new server would not start: ${maskAll(refused).trim()}${d.installed ? "; the dependencies were installed" : ""}; the running server goes on`;
    o.log(`restart not made: ${error}`);
    return { ok: false, code: "restart_start", installed: d.installed, error, detail: "" };
  }
  const how = r.timedOut ? `did not load within ${((o.checkMs ?? START_CHECK_MS) / 1000)} s` : `does not load (exit ${r.code})`;
  const error = `the server's code on disk ${how}${d.installed ? "; the dependencies were installed" : ""}; the running server goes on`;
  o.log(`restart not made: ${error}`);
  return { ok: false, code: "restart_start", installed: d.installed, error, detail: detailOf(r.out) };
}
