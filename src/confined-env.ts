// The tools' env of a local project (Stage 6.3p, D348: moved out of src/sandbox.ts, gone since Stage 6.4e, D351): createConfinedEnv (pi-durable's env over src/host-exec-env.ts HostExecEnv as the tools get it:
// paths run in the helper pool, unconfined (every local project, 6.4a) or confined to the project root (tests); commands
// through the project's shell script), the host-side realpath confinement (confinePath, workspaceConfiner, cwdInside:
// the upload routes and src/project-runner.ts too) and the built-in folders' reads (the Archify package and, since
// Stage 6.3h, the design skill's folder: builtinPath, withBuiltinReads: an SSH remote project's env, src/ssh/env.ts).
import { realpathSync, statSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { err, ExecutionError, FileError, ok } from "@earendil-works/pi-durable/env";
import { ARCHIFY_MOUNT, archifyReal } from "./archify.ts";
import { DESIGN_SKILL_MOUNT, designSkillDir } from "./design/mounts.ts";
import type { HelperPool } from "./fs-pool.ts";
import { shellQuote as q, toolEnv } from "./host-shell.ts";
import { mapInto, POSIX_PATHS } from "./path-flavor.ts";
import { safeNamePart, HostExecEnv } from "./host-exec-env.ts";
import type { SessionTmp } from "./session-tmp.ts";
import { worktreeGoneText, worktreeRootOf } from "./worktree-gone.ts";

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/**
 * (Stage 12.6b, D650) What a file tool's "path outside the project: …" adds for the model (this env's and an SSH
 * project's, src/ssh/env.ts): the reach, and where a scratch file goes (the prompt's session_tmp line). The text of
 * confinePath itself stays as it is (the upload routes and the remote helper share it).
 */
export const OUTSIDE_HINT = " — read, write and edit reach only files under the project; give a path inside it (a scratch file: the folder the session_tmp section names)";
export const withOutsideHint = (message: string) => (message.startsWith("path outside the project:") && !message.endsWith(OUTSIDE_HINT) ? message + OUTSIDE_HINT : message);

/**
 * realpath-based confinement: resolves p against cwd and fails unless it stays inside root (symlinks followed).
 * "~" / "~/x" mean `tilde` (a layout whose HOME is its root: tests only); with tilde null they are refused (the
 * server's own paths: a command's cwd, the file list, uploads; until Stage 6.4 every project's tools too, whose HOME
 * was a scratch folder the file tools could not see).
 */
export async function confinePath(rootReal: string, cwd: string, p: string, tilde: string | null = rootReal): Promise<string> {
  if (typeof p !== "string" || p.includes("\0")) throw new Error("invalid path");
  const isTilde = /^~(?=$|\/)/.test(p);
  if (isTilde && tilde === null) throw new Error(`path outside the project: ${p} (use a path relative to the project)`);
  const abs = resolve(cwd, isTilde ? p.replace(/^~(?=$|\/)/, tilde!) : p);
  const tail: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      const real = await realpath(cur); // throws for a dangling symlink
      const full = tail.length ? join(real, ...tail.slice().reverse()) : real;
      if (!inside(full, rootReal)) throw new Error(`path outside the project: ${p}`);
      return full;
    } catch (e: any) {
      if (e?.message?.startsWith("path outside")) throw e;
      if (e?.code === "ENOENT") {
        try { if ((await lstat(cur)).isSymbolicLink()) throw new Error(`path outside the project: ${p} (dangling symlink)`); }
        catch (e2: any) { if (e2?.message?.startsWith("path outside")) throw e2; }
        const parent = dirname(cur);
        if (parent === cur) throw new Error(`path outside the project: ${p}`);
        tail.push(basename(cur));
        cur = parent;
        continue;
      }
      // (Stage 10.6g, D524) macOS's realpath opens the path: an entry the server may not read fails (EACCES) though it is
      // there. One that is no link goes on as a missing one would (its real path is its parent's and its name); a link,
      // or one whose folder cannot be searched, throws as before (src/ssh/confine.ts confineWith the same)
      if (e?.code === "EACCES" || e?.code === "EPERM") {
        let link = true;
        try { link = (await lstat(cur)).isSymbolicLink(); } catch { throw e; }
        const parent = dirname(cur);
        if (link || parent === cur) throw e;
        tail.push(basename(cur));
        cur = parent;
        continue;
      }
      throw e;
    }
  }
}

const decodeValue = (v: any): any => {
  if (v && typeof v === "object") {
    if (typeof v.__b64 === "string") return new Uint8Array(Buffer.from(v.__b64, "base64"));
    if (Array.isArray(v)) return v.map(decodeValue);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decodeValue(x)]));
  }
  return v;
};
const toResult = (r: any) => (r?.ok ? ok(decodeValue(r.value)) : err(new FileError(r?.error?.code ?? "unknown", r?.error?.message ?? "file helper error", r?.error?.path)));

/** Defense in depth: the confined path must be inside the project root (nothing inside it is hidden). */
function checkInside(full: string, rootReal: string, original: string): string {
  if (inside(full, rootReal)) return full;
  throw new Error(`path outside the project: ${original}`);
}

// (Stage 9.6b, D452) flushDir: pi-durable 1.8.0's FileSystem method; without it here the Proxy would hand the inner
// env's own method out (in the server, no path check, no helper)
const PATH_METHODS = ["absolutePath", "readTextFile", "readTextLines", "readBinaryFile", "writeFile", "appendFile", "truncateFile",
  "flushFile", "flushDir", "fileInfo", "listDir", "canonicalPath", "exists", "createDir", "remove"];

/**
 * Host-side path check shared by the tools' env and the upload routes (src/upload.ts): realpath confinement into the
 * project root. safe(p) returns the resolved absolute path or throws.
 */
export function workspaceConfiner(root: string, opts: { tilde?: boolean; cwd?: string } = {}) {
  const rootReal = realpathSync(root);
  const tilde = opts.tilde === false ? null : rootReal;
  // relative paths resolve against cwd (a folder inside the root: a session's worktree), else the root
  const base = opts.cwd ?? rootReal;
  return { rootReal, safe: async (p: string) => checkInside(await confinePath(rootReal, base, p, tilde), rootReal, p) };
}

/**
 * The real path of `cwd` when it is an existing folder inside the project root `rootReal`, else the root (a cwd outside
 * the root; a folder that is gone). (Stage 11.9p, D597) A session's worktree removed behind its back is not "gone"
 * here any more: its callers ask goneWorktree first (its tools fail instead of working in the root).
 */
export function cwdInside(rootReal: string, cwd: string | undefined): string {
  if (cwd === undefined) return rootReal;
  try {
    const real = realpathSync(cwd);
    return inside(real, rootReal) && statSync(real).isDirectory() ? real : rootReal;
  } catch { return rootReal; }
}

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
/**
 * (Stage 11.9p, D597) The top of the session worktree `cwd` is in (a folder <root>/.piayn/worktrees/<n>, by `cwd` as
 * the session has it or by real path), when that folder is not there: its tools must not run in the root instead.
 */
export function goneWorktree(root: string, cwd: string | undefined): string | undefined {
  if (cwd === undefined) return undefined;
  let top = worktreeRootOf(root, cwd);
  if (top === undefined) { try { top = worktreeRootOf(realpathSync(root), cwd); } catch { return undefined; } }
  return top !== undefined && !isDir(top) ? top : undefined;
}

/**
 * The ExecutionEnv handed to tools: file ops confined to the project root + executed by the file helpers (src/fs-pool.ts);
 * commands run via the project's shell script. `homePath`: the commands' HOME (default: the root; only a bare
 * agent in tests); with another HOME (a scratch home the file tools cannot see) "~" paths are refused. The env answers
 * `piaynHome` with it (the bash tool's environment).
 * `unconfined` (Stage 4.7c, D220: a host-mode project; Stage 6.4a, D351: every local project the server runs): the
 * file tools take any path the user can reach (relative ones against the session's folder, "~" the user's HOME =
 * homePath), the commands' folder may be outside the root too; the env answers `piaynHostMode` true. Without it (tests
 * only now) paths are confined to the root.
 * (Stage 11.9p, D597) `contextRoot` (the session's worktree) given but not there: every file and command method ends
 * with worktree-gone.ts worktreeGoneText (nothing runs, nothing in the root instead); the built-in folders' reads still
 * answer.
 */
export function createConfinedEnv(root: string, shellPath: string, opts: { fs?: HelperPool; spillDir?: string; homePath?: string; cwd?: string; contextRoot?: string; unconfined?: boolean; log?: (line: string) => void; tmp?: SessionTmp } = {}) {
  const rootReal0 = realpathSync(root);
  const homePath = opts.homePath ?? rootReal0;
  // the session's folder (Stage 2.3b: its worktree, inside the root); confinement stays the root
  const gone = opts.contextRoot !== undefined && !isDir(opts.contextRoot) ? opts.contextRoot : undefined;
  const cwdReal = gone ? (opts.cwd ?? gone) : cwdInside(rootReal0, opts.cwd);
  const confiner = workspaceConfiner(root, { tilde: homePath === rootReal0, cwd: cwdReal });
  const rootReal = confiner.rootReal;
  const safe = opts.unconfined ? hostPathOf(cwdReal, homePath) : confiner.safe;
  const nodeOpts = { cwd: cwdReal, shellPath, shellEnv: toolEnv(homePath) as any };
  // a real path under the root named under `root` (the same path unless the root's path has a symlink)
  const underRoot = mapInto(POSIX_PATHS, rootReal, root);
  const inner: any = new HostExecEnv(nodeOpts, opts.spillDir || undefined, opts.log);
  const denied = (path: string, e: any) => err(new FileError("permission_denied", withOutsideHint(String(e?.message ?? e)), path));
  const fs = opts.fs;
  return new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === "piaynHome") return homePath;
      if (prop === "piaynHostMode") return opts.unconfined === true;
      if (prop === "piaynTmp") return opts.tmp; // (Stage 12.1v, D624) the session's temporary folder: the bash tool's TMPDIR, the prompt's line
      if (prop === "piaynRoot") return rootReal; // the project folder (context-files.ts never reads above it)
      // where the context files' walk stops (a worktree's own top folder: its AGENTS.md, not the root's copy too; the
      // root's file is still read when the worktree top has none, context-files.ts find)
      // (only while the cwd is inside it: a worktree gone behind the session's back falls back to the root for both)
      if (prop === "piaynContextRoot") return opts.contextRoot !== undefined && inside(cwdReal, opts.contextRoot) ? opts.contextRoot : rootReal;
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const name = String(prop);
      const f = gone && GONE_METHODS.has(name) ? goneMethod(name, gone) : confined(target, name, value);
      return READ_METHODS.includes(name) ? builtinRead(target, value, f, cwdReal) : f;
    },
  });
  /** The method `name` of the inner env as the tools get it: paths confined to the project root, run by the helpers. */
  function confined(target: any, name: string, value: any) {
      if (PATH_METHODS.includes(name)) {
        return async (path: string, ...rest: unknown[]) => {
          let s: string;
          try { s = await safe(path); } catch (e) { return denied(path, e); }
          if (!fs) return value.call(target, s, ...rest);
          if (abortedNow(rest.at(-1))) return abortedFile(path);
          return toResult(await fs.call(name, [s, ...rest.slice(0, -1)]));
        };
      }
      if (name === "openBinaryReader") {
        return async (path: string, options: unknown, context: unknown) => {
          let s: string;
          try { s = await safe(path); } catch (e) { return denied(path, e); }
          if (!fs) return value.call(target, s, options, context);
          if (abortedNow(context)) return abortedFile(path);
          const r = await fs.openReader(s, options);
          if (!r.ok) return toResult(r);
          const { lease } = r;
          const h = lease.handle;
          // (Stage 10.4e) a call whose context is already aborted is not sent (pi-durable's env contract, as its reader)
          return ok({
            info: async (c?: unknown) => abortedNow(c) ? abortedFile(path) : toResult(await lease.call("r.info", [h])),
            read: async (offset: number, length: number, c?: unknown) => abortedNow(c) ? abortedFile(path) : toResult(await lease.call("r.read", [h, offset, length])),
            scanLines: async (o: unknown, c?: unknown) => abortedNow(c) ? abortedFile(path) : toResult(await lease.call("r.scanLines", [h, o])),
            close: async () => { await lease.close(); },
          });
        };
      }
      if (name === "renameFile") {
        return async (a: string, b: string, ...rest: unknown[]) => {
          let sa: string, sb: string;
          try { sa = await safe(a); sb = await safe(b); } catch (e) { return denied(`${a} -> ${b}`, e); }
          if (!fs) return value.call(target, sa, sb, ...rest);
          return toResult(await fs.call("renameFile", [sa, sb]));
        };
      }
      if (name === "openTextLineReader" || name === "openDirReader" || name === "watch") {
        return async () => err(new FileError("not_supported", `${name} is disabled in piayn`));
      }
      if (name === "joinPath") return value.bind(target);
      if (name === "createTempDir") {
        return (prefix: unknown, context: unknown) => safeNamePart(prefix) ? value.call(target, prefix, context) : err(new FileError("permission_denied", "invalid temp prefix"));
      }
      if (name === "createTempFile") {
        return (o: any, context: unknown) => safeNamePart(o?.prefix) && safeNamePart(o?.suffix) ? value.call(target, o, context) : err(new FileError("permission_denied", "invalid temp file name"));
      }
      if (name === "exec") {
        // argv form would bypass the shell (and thus the project's shell script): quote it into a shell command instead.
        // The shell starts at the root (cwd: rootReal below): a session working elsewhere (its worktree) gets a cd
        // first, to the env's cwd or a folder inside the root the caller asked for (else the env's cwd).
        return (command: string | readonly string[], options: any, context: any) => {
          let cmd = typeof command === "string" ? command : command.map(q).join(" ");
          let dir = cwdReal;
          if (typeof options?.cwd === "string") {
            try { const real = realpathSync(resolve(cwdReal, options.cwd)); if ((opts.unconfined || inside(real, rootReal)) && statSync(real).isDirectory()) dir = real; } catch {}
          }
          // (unconfined, Stage 4.7c; every local project since 6.4a: the folder as it is, inside the root or not)
          if (dir !== rootReal) cmd = `cd -- ${q(opts.unconfined ? dir : underRoot(dir))} || exit 1\n${cmd}`;
          return value.call(target, cmd, { ...(options ?? {}), cwd: rootReal }, context);
        };
      }
      return value.bind(target);
  }
}

/** (Stage 11.9p) The methods that touch the project's files or run something: a gone worktree's answer each. */
const GONE_METHODS = new Set([...PATH_METHODS, "openBinaryReader", "renameFile", "exec"]);
const goneMethod = (name: string, top: string) => async (path?: unknown) =>
  name === "exec" ? err(new ExecutionError("unknown", worktreeGoneText(top))) : err(new FileError("not_found", worktreeGoneText(top), typeof path === "string" ? path : undefined));

/**
 * (Stage 10.4e, D496: found by pi-durable's env conformance suite) Whether a call's context is already aborted: the file
 * helper's calls take no context, so they are not sent then and answer "aborted" as pi-durable's NodeExecutionEnv does.
 */
const abortedNow = (context: unknown) => (context as any)?.abortSignal?.aborted === true;
const abortedFile = (path: string) => err(new FileError("aborted", "aborted", path));

/**
 * A local project's path check (Stage 4.7c for a host-mode project; Stage 6.4a, D351, every local project's): none — the path as the user means it, absolute ("~" the user's HOME,
 * relative ones against `cwd`). Only a path that is not a string or holds NUL is refused.
 */
function hostPathOf(cwd: string, home: string): (p: string) => Promise<string> {
  return async (p: string) => {
    if (typeof p !== "string" || p.includes("\0")) throw new Error("invalid path");
    return resolve(cwd, /^~(?=$|\/)/.test(p) ? p.replace(/^~(?=$|\/)/, home) : p);
  };
}

/**
 * An SSH remote project's env (Stage 3.9m, src/ssh/env.ts) with read methods that also answer the built-in package
 * from this machine (builtinRead over a local NodeExecutionEnv): the skill's own files are piayn's, the project's on
 * its host. `cwd`: where a relative path resolves (the remote session's folder; "/" for a Windows host: only the
 * mount's absolute paths).
 */
export function withBuiltinReads<T extends Record<string, any>>(env: T, cwd: string): T {
  const local: any = new NodeExecutionEnv({ cwd: "/" } as any);
  for (const name of READ_METHODS) {
    const regular = env[name];
    if (typeof regular !== "function" || typeof local[name] !== "function") continue;
    (env as any)[name] = builtinRead(local, local[name], regular.bind(env), cwd);
  }
  return env;
}

/** The file tools' methods that only read: they may also read the built-in read-only folder (builtinRead). */
const READ_METHODS = ["absolutePath", "canonicalPath", "readTextFile", "readTextLines", "readBinaryFile", "fileInfo", "listDir", "exists", "openBinaryReader"];

/**
 * The built-in read-only folders and their host copies: the Archify package (src/archify.ts) and, since Stage 6.3h, the
 * design skill's folder (src/design/mounts.ts: its SKILL.md says "References are relative to" it, and a local or
 * an SSH project has nothing there; until Stage 6.4 a sandbox had it bound, but the file tools' confinement refused it).
 */
const builtinFolders = (): { mount: string; dir: string | undefined }[] => [{ mount: ARCHIFY_MOUNT, dir: archifyReal() }, { mount: DESIGN_SKILL_MOUNT, dir: designSkillDir() }];
/**
 * A path under a built-in folder's mount (absolute, or relative to `cwd`; normalized) as its host path, when it stays
 * inside the host copy by realpath (a missing one: by its normalized path, so the read reports it missing); undefined
 * for any other path or with no copy. `pkg`: the host copy, `mount`: where it is named.
 */
export function builtinPath(path: string, cwd: string): { host: string; pkg: string; mount: string } | undefined {
  const full = resolve(cwd, path);
  const f = builtinFolders().find((x) => inside(full, x.mount));
  if (!f?.dir) return undefined;
  const pkg = f.dir;
  const host = join(pkg, relative(f.mount, full));
  let real = host;
  try { real = realpathSync(host); } catch {}
  return inside(real, pkg) ? { host: real, pkg, mount: f.mount } : undefined;
}

/**
 * A read method that answers a path under a built-in folder's mount (builtinPath) from the host copy (piayn's own
 * read-only files: no file helper, no project confinement), host paths in the answer named under the mount;
 * any other path goes to `regular` (the confined method). Writes under the mount stay refused (outside the project).
 */
function builtinRead(target: any, value: any, regular: (...a: any[]) => any, cwd: string) {
  return async (path: unknown, ...rest: unknown[]) => {
    const b = typeof path === "string" ? builtinPath(path, cwd) : undefined;
    if (!b) return regular(path, ...rest);
    const named = (v: any): any => typeof v === "string" ? (inside(v, b.pkg) ? join(b.mount, relative(b.pkg, v)) : v)
      : Array.isArray(v) ? v.map(named) : v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, named(x)])) : v;
    const r = await value.call(target, b.host, ...rest);
    if (r && typeof r === "object" && "ok" in r) return r.ok ? ok(named(r.value)) : err(new FileError(r.error?.code ?? "unknown", String(r.error?.message ?? "").split(b.pkg).join(b.mount), path as string));
    return r;
  };
}
