/**
 * Update apply (Stage 10.9o, D549): [Update] in Settings > General > About moves THIS piayn checkout to the newest
 * release's tag — the server's only git in its own checkout. Never a project's; on a stub server only PIAYN_UPDATE_ROOT
 * (src/update.ts updateRoot), so a test server never moves the worktree it runs from.
 *
 * Steps (each git a fixed argv, UPDATE_GIT_ARGS below):
 * - preflight: a git checkout whose top level is the root (not a tarball unpacked inside another repository), no merge /
 *   rebase / cherry-pick under way, HEAD on `main` (how "branch") or detached at a release tag (how "detached"), no
 *   tracked file changed (untracked files are left alone: a merge that would overwrite one refuses by itself). A
 *   refusal names its reason and what to run by hand (`params.commands`).
 * - fetch: the one tag from the fixed URL (src/update.ts UpdateSource.git: https://github.com/<repo>.git, a stub's
 *   loopback http), refs/tags/<tag>:refs/tags/<tag> without "+" (a local tag of that name on another object is never
 *   overwritten: update_tag_mismatch), https only (http for a stub's loopback), no credential helper, no extra header,
 *   no redirect, ext / fd / file transports refused, objects checked, the repository's uploadpack replaced
 *   (--upload-pack: git takes the repository's first), no tags or submodules, no FETCH_HEAD, no maintenance; 120 s.
 * - verify: the tag's id against GitHub's API (GET <api>/git/ref/tags/<tag>: what the checkout's own .git/config —
 *   url.insteadOf, http.proxy — could have swapped is caught; an accident guard, not a boundary: whoever writes that
 *   config writes src/ as well), the tagged commit's package.json version = the tag's, HEAD an ancestor of it.
 * - move: `main` fast-forwarded (merge --ff-only), or a new detached checkout of the tag; the result written first
 *   (data/update.json `last`), then src/deps.ts prepareRestart (D454: bun install when bun.lock differs, the code on
 *   disk loads). It failing: back to the commit before (reset --keep / checkout --detach), the dependencies checked
 *   again; nothing on disk that would not start.
 * Every git: the server's git found in PATH's absolute entries, GIT_SAFE_ARGS (no fsmonitor, no hooks, no pager or
 * colour), a made environment (no global or system config: a public repository needs no credentials, and the owner's
 * url.insteadOf https -> ssh is not taken; LANG=C; no prompt, no askpass; none of the server's GIT_* variables), cwd the
 * root, stdin closed, output capped. Trust is a hand-run `git pull`'s: the tag is not signed (D549); the confirmation
 * is not a boundary (D348).
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { INSTALL_ENV_PASS, detailOf, type EnsureResult, type PrepareResult } from "./deps.ts";
import { GIT_SAFE_ARGS } from "./git-safe.ts";
import { maskClip } from "./mask.ts";
import { Refusal } from "./refusal.ts";
import { absolutePathEntries, FALLBACK_PATH } from "./search-path.ts";
import { readAllCapped } from "./stream-read.ts";
import { RELEASE_TAG, type UpdateSource } from "./update.ts";
import type { UpdateApply, UpdateStep } from "./shared/update.ts";

/** A read's time limit (rev-parse, status, cat-file, ...). */
export const UPDATE_GIT_MS = 10_000;
export const UPDATE_FETCH_MS = 120_000;
export const UPDATE_MOVE_MS = 60_000;
/** The most of a git's stdout kept (a status list, package.json). */
export const UPDATE_OUT_MAX = 64 * 1024;
/** The release's package.json read from the tag: at most this much. */
export const UPDATE_PKG_MAX = 64 * 1024;
/** What a supervisor that stays (tmux, a shell) runs: a change there needs the supervisor started again too. */
export const SUPERVISOR_PATHS = ["bin", "src/supervise.ts", "src/deps.ts", "src/lock.ts", "src/service.ts", "src/service-ctl.ts", "src/service-launchd.ts", "src/bun-env.ts", "src/search-path.ts", "src/mask.ts", "src/start-check.ts"] as const;

/** The fetch's options before its subcommand (the loopback fake of a stub adds protocol.http.allow). */
export function fetchConfig(loopback: boolean): string[] {
  return [
    "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", ...(loopback ? ["-c", "protocol.http.allow=always"] : []),
    "-c", "protocol.ext.allow=never", "-c", "protocol.fd.allow=never", "-c", "protocol.file.allow=never",
    "-c", "credential.helper=", "-c", "http.extraHeader=", "-c", "http.followRedirects=false", "-c", "http.sslVerify=true",
    "-c", "transfer.fsckObjects=true", "-c", "fetch.recurseSubmodules=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false",
  ];
}
/** The fetch of one tag (after GIT_SAFE_ARGS). */
export function fetchArgs(source: UpdateSource, tag: string): string[] {
  if (!RELEASE_TAG.test(tag)) throw new Error("not a release tag");
  // (not --quiet: a refusal's reason, "would clobber existing tag", is on stderr only then)
  return [...fetchConfig(source.loopback), "fetch", "--no-progress", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance",
    "--upload-pack=git-upload-pack", "--end-of-options", source.git, `refs/tags/${tag}:refs/tags/${tag}`];
}

type Env = Readonly<Record<string, string | undefined>>;
/** The update git's environment: made, not the server's (see the head of this file). */
export function updateGitEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of INSTALL_ENV_PASS) { const v = env[k]; if (v !== undefined && v !== "" && k !== "LANG" && k !== "LC_ALL" && k !== "LC_CTYPE") out[k] = v; }
  Object.assign(out, {
    PATH: absolutePathEntries(env.PATH).join(":") || FALLBACK_PATH, LANG: "C", LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1",
    GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never",
  });
  return out;
}

export class ApplyError extends Refusal {
  constructor(code: string, status: number, message: string, params?: Record<string, unknown>) { super(code, status, message, params); }
}
const MESSAGES: Record<string, string> = {
  update_no_git: "git was not found",
  update_not_git: "piayn's folder is not a git checkout of its own (an unpacked archive): download the release instead",
  update_busy_repo: "a merge, rebase or cherry-pick is under way in piayn's checkout",
  update_branch: "piayn's checkout is on another branch than main",
  update_detached: "piayn's checkout is detached at a commit that is not a release",
  update_dirty: "piayn's checkout has changed files",
  update_not_ff: "piayn's checkout has commits the release does not have",
  update_none: "piayn's checkout is at that release already",
  update_fetch: "the release could not be fetched",
  update_tag_mismatch: "the fetched release is not the one GitHub lists",
  update_move: "the checkout could not be moved to the release",
};
const refuse = (code: string, params?: Record<string, unknown>, status = 409) => new ApplyError(code, status, MESSAGES[code] ?? code, params);

/** What to run by hand in piayn's folder (no paths). */
export function handCommands(tag: string, o: { branch?: string; shallow?: boolean } = {}): string[] {
  return [
    ...(o.branch ? ["git switch main"] : []),
    "git status",
    ...(o.shallow ? ["git fetch --unshallow origin"] : []),
    `git fetch origin tag ${tag} --no-tags`,
    `git merge --ff-only ${tag}`,
  ];
}

export type Preflight = { ok: true; how: "branch" | "detached"; head: string; branch?: string; shallow: boolean } | { ok: false; code: string; params: Record<string, unknown> };

export type UpdaterOptions = {
  root: string;
  source: UpdateSource;
  env: Env;
  log?: (line: string) => void;
  /** GitHub's REST GET (src/update.ts getGithubJson with the book's limits). */
  getJson: (url: string) => Promise<unknown>;
  /** src/deps.ts prepareRestart of the root; onCheck: the start check begins (after the dependencies). */
  prepare: (onCheck: () => void) => Promise<PrepareResult>;
  /** After a roll back that followed an install: the old bun.lock's dependencies again (best effort). */
  ensureDeps: () => Promise<EnsureResult>;
  /** Tests: shorter limits. */
  gitMs?: number; fetchMs?: number; moveMs?: number;
};

export type GitResult = { code: number; out: string; err: string; timedOut?: boolean };
export type ApplyDone = { from: { sha: string; version: string; branch?: string }; to: { sha: string; tag: string }; installed: boolean; supervisorChanged: boolean; how: "branch" | "detached" };

export function createUpdater(o: UpdaterOptions) {
  const log = o.log ?? (() => {});
  const env = updateGitEnv(o.env);
  const gitBin = (): string | undefined => { try { return Bun.which("git", { PATH: env.PATH!, cwd: "/" }) ?? undefined; } catch { return undefined; } };

  /** One git in the root: GIT_SAFE_ARGS, the made environment, stdin closed, stdout capped; SIGKILL at `ms`. */
  async function git(args: string[], ms = o.gitMs ?? UPDATE_GIT_MS, max = UPDATE_OUT_MAX): Promise<GitResult> {
    const bin = gitBin();
    if (!bin) throw refuse("update_no_git", undefined, 409);
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn([bin, ...GIT_SAFE_ARGS, ...args], { cwd: o.root, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    } catch (e: any) { return { code: 127, out: "", err: String(e?.message ?? e) }; }
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; try { proc.kill("SIGKILL"); } catch {} }, ms);
    const [out, err] = await Promise.all([readAllCapped(proc.stdout as ReadableStream<Uint8Array>, max), readAllCapped(proc.stderr as ReadableStream<Uint8Array>, max), proc.exited]);
    clearTimeout(t);
    const text = (b: Buffer | "over" | "timeout") => (typeof b === "string" ? "" : b.toString("utf8"));
    return { code: proc.exitCode ?? 128, out: text(out), err: text(err), ...(timedOut ? { timedOut } : {}) };
  }
  const line = (r: GitResult) => maskClip(((`${r.err}\n${r.out}`.split("\n").map((x) => x.trim()).filter(Boolean).at(-1)) ?? `exit ${r.code}`).replace(/[A-Za-z][A-Za-z0-9+.-]*::?\/{0,2}\S+/g, "<url>"), 200);
  // (every ref given here is HEAD, refs/tags/<release tag> or a commit id: none starts with "-")
  const sha = async (ref: string) => { const r = await git(["rev-parse", "--verify", "--quiet", ref]); const s = r.out.trim(); return r.code === 0 && /^[0-9a-f]{40,64}$/.test(s) ? s : undefined; };

  async function preflight(tag: string): Promise<Preflight> {
    const no = (code: string, params: Record<string, unknown> = {}): Preflight => ({ ok: false, code, params: { ...params, commands: handCommands(tag, params as any) } });
    if (!gitBin()) return no("update_no_git");
    if (!existsSync(o.root)) return no("update_not_git");
    const top = await git(["rev-parse", "--show-toplevel"]);
    let same = false;
    try { same = top.code === 0 && realpathSync(top.out.trim()) === realpathSync(o.root); } catch {}
    if (!same) return { ok: false, code: "update_not_git", params: {} };
    const shallow = (await git(["rev-parse", "--is-shallow-repository"])).out.trim() === "true";
    const paths = await git(["rev-parse", "--git-path", "MERGE_HEAD", "--git-path", "rebase-merge", "--git-path", "rebase-apply", "--git-path", "CHERRY_PICK_HEAD"]);
    if (paths.code !== 0) return { ok: false, code: "update_not_git", params: {} };
    for (const p of paths.out.split("\n").map((x) => x.trim()).filter(Boolean)) if (existsSync(isAbsolute(p) ? p : resolve(o.root, p))) return no("update_busy_repo");
    const sym = await git(["symbolic-ref", "-q", "HEAD"]);
    let how: "branch" | "detached";
    let branch: string | undefined;
    if (sym.code === 0) {
      const ref = sym.out.trim();
      if (ref !== "refs/heads/main") return no("update_branch", { branch: maskClip(ref.replace(/^refs\/heads\//, ""), 100) });
      how = "branch"; branch = "main";
    } else {
      const tags = await git(["tag", "--points-at", "HEAD", "--list", "v*"]);
      if (!tags.out.split("\n").some((t) => RELEASE_TAG.test(t.trim()))) return no("update_detached");
      how = "detached";
    }
    const head = await sha("HEAD^{commit}");
    if (!head) return { ok: false, code: "update_not_git", params: {} };
    const st = await git(["status", "--porcelain=v1", "-z", "--untracked-files=no", "--ignore-submodules=all"]);
    if (st.code !== 0) return no("update_dirty", { count: 0, files: [] });
    // -z entries "XY path"; a rename or copy is followed by its old path as an entry of its own
    const changed: string[] = [];
    const parts = st.out.split("\0");
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i]!;
      if (e.length < 4) continue;
      changed.push(e.slice(3));
      if (e[0] === "R" || e[0] === "C") i++;
    }
    if (changed.length) return no("update_dirty", { count: changed.length, files: changed.slice(0, 5).map((f) => maskClip(f, 200)) });
    return { ok: true, how, head, ...(branch ? { branch } : {}), shallow };
  }

  /** The release's package.json version at commit `t` (undefined: none or unreadable). */
  async function versionAt(t: string): Promise<string | undefined> {
    const r = await git(["cat-file", "blob", `${t}:package.json`], o.gitMs ?? UPDATE_GIT_MS, UPDATE_PKG_MAX);
    if (r.code !== 0) return undefined;
    try { const v = JSON.parse(r.out)?.version; return typeof v === "string" ? v : undefined; } catch { return undefined; }
  }
  async function supervisorChanged(prev: string, t: string): Promise<boolean> {
    const r = await git(["diff", "--quiet", prev, t, "--", ...SUPERVISOR_PATHS]);
    return r.code !== 0;
  }

  /**
   * Moves the checkout to `tag` (see the head of this file). step(): each step as it starts; record(): the move's
   * result, written before the check runs. ApplyError on a refusal (409), a fetch or verify failure (502), a failed move
   * (500), a failed check (409 update_check_failed {stage, detail, rolledBack}).
   */
  async function apply(tag: string, hooks: { step: (s: UpdateStep) => void; record: (r: { from: ApplyDone["from"]; to: ApplyDone["to"]; ok: boolean; code?: string; rolledBack?: boolean }) => void }): Promise<ApplyDone> {
    if (!RELEASE_TAG.test(tag)) throw refuse("update_stale");
    const pre = await preflight(tag);
    if (!pre.ok) throw refuse(pre.code, pre.params);
    const fromVersion = (() => { try { return String(JSON.parse(readFileSync(join(o.root, "package.json"), "utf8")).version ?? ""); } catch { return ""; } })();
    const from = { sha: pre.head, version: fromVersion, ...(pre.branch ? { branch: pre.branch } : {}) };
    // fetch: the one tag
    hooks.step("fetch");
    const f = await git(fetchArgs(o.source, tag), o.fetchMs ?? UPDATE_FETCH_MS, UPDATE_OUT_MAX);
    if (f.code !== 0 || f.timedOut) {
      const text = `${f.err}\n${f.out}`;
      const clobber = /would clobber existing tag|\[rejected\]|already exists/i.test(text);
      log(`update: fetch of ${tag} failed (${f.timedOut ? "timeout" : `exit ${f.code}`}): ${line(f)}`);
      throw refuse(clobber ? "update_tag_mismatch" : "update_fetch", { line: line(f), detail: detailOf(text), ...(clobber ? { local: true } : {}) }, 502);
    }
    // verify: GitHub's id of the tag, the commit, its version, fast-forward
    hooks.step("verify");
    const ref: any = await o.getJson(`${o.source.api}/git/ref/tags/${encodeURIComponent(tag)}`);
    const apiSha = typeof ref?.object?.sha === "string" && /^[0-9a-f]{40,64}$/.test(ref.object.sha) ? ref.object.sha : undefined;
    const got = await sha(`refs/tags/${tag}`);
    if (!apiSha || !got || apiSha !== got) {
      log(`update: ${tag} fetched as ${got ?? "nothing"}, GitHub lists ${apiSha ?? "nothing"}: not used`);
      throw refuse("update_tag_mismatch", { fetched: got ?? null, listed: apiSha ?? null }, 502);
    }
    const t = await sha(`refs/tags/${tag}^{commit}`);
    if (!t) throw refuse("update_tag_mismatch", { fetched: got }, 502);
    const v = await versionAt(t);
    if (v !== tag.slice(1)) throw refuse("update_tag_mismatch", { version: v ?? null }, 502);
    if (t === pre.head) throw refuse("update_none");
    const anc = await git(["merge-base", "--is-ancestor", pre.head, t]);
    if (anc.code !== 0) throw refuse("update_not_ff", { shallow: pre.shallow, commands: handCommands(tag, { shallow: pre.shallow }) });
    // move
    hooks.step("move");
    const mv = pre.how === "branch"
      ? await git(["merge", "--ff-only", "--no-stat", "--quiet", t], o.moveMs ?? UPDATE_MOVE_MS)
      : await git(["checkout", "--quiet", "--detach", t, "--"], o.moveMs ?? UPDATE_MOVE_MS);
    if (mv.code !== 0 || (await sha("HEAD")) !== t) {
      log(`update: moving to ${tag} failed: ${line(mv)}`);
      throw refuse("update_move", { line: line(mv), detail: detailOf(`${mv.err}\n${mv.out}`) }, 500);
    }
    const to = { sha: t, tag };
    hooks.record({ from, to, ok: true });
    log(`update: piayn's checkout moved from ${from.sha.slice(0, 12)} to ${tag} (${t.slice(0, 12)})`);
    // the dependencies and the code on disk (D454)
    hooks.step("deps");
    let ready: PrepareResult;
    try { ready = await o.prepare(() => hooks.step("check")); } catch (e: any) {
      ready = { ok: false, code: "restart_start", installed: false, error: `the check failed: ${e?.message ?? e}`, detail: "" };
    }
    if (!ready.ok) {
      const rolledBack = await rollBack(pre.how, pre.head, t);
      if (rolledBack && ready.installed) {
        try { const d = await o.ensureDeps(); if (!d.ok) log(`update: after the roll back the dependencies still differ: ${d.error}`); } catch (e: any) { log(`update: after the roll back the dependency check failed: ${e?.message ?? e}`); }
      }
      hooks.record({ from, to, ok: false, code: "update_check_failed", rolledBack });
      log(`update: ${tag} not kept (${ready.code}: ${ready.error})${rolledBack ? "; back at the commit before" : "; NOT rolled back"}`);
      // (Stage 10.9u) restart_deps_wait: an install of that release's bun.lock failed less than a minute ago (retryInSec s)
      const deps = ready.code !== "restart_start";
      throw new ApplyError("update_check_failed", 409, `the release does not ${deps ? "get its dependencies" : "start"}: ${ready.error}`, { stage: deps ? "deps" : "start", detail: ready.detail, rolledBack, installed: ready.installed, ...(ready.retryInSec !== undefined ? { retryInSec: ready.retryInSec } : {}) });
    }
    return { from, to, installed: ready.installed, supervisorChanged: await supervisorChanged(pre.head, t).catch(() => false), how: pre.how };
  }

  /** Back to `prev`, only when HEAD is still `t` (a person may have moved it meanwhile). */
  async function rollBack(how: "branch" | "detached", prev: string, t: string): Promise<boolean> {
    if ((await sha("HEAD")) !== t) return false;
    const r = how === "branch"
      ? await git(["reset", "--quiet", "--keep", prev], o.moveMs ?? UPDATE_MOVE_MS)
      : await git(["checkout", "--quiet", "--detach", prev, "--"], o.moveMs ?? UPDATE_MOVE_MS);
    const ok = r.code === 0 && (await sha("HEAD")) === prev;
    if (!ok) log(`update: the roll back to ${prev.slice(0, 12)} failed: ${line(r)}`);
    return ok;
  }

  /** GET /api/update's `apply` (no network: the checks before the fetch). */
  async function check(tag: string): Promise<UpdateApply> {
    try {
      const p = await preflight(tag);
      return p.ok ? { ok: true, how: p.how } : { ok: false, code: p.code, params: p.params };
    } catch (e: any) {
      if (e instanceof ApplyError) return { ok: false, code: e.code, params: e.params ?? {} };
      return { ok: false, code: "update_not_git", params: {} };
    }
  }

  return { preflight, apply, check, git };
}
export type Updater = ReturnType<typeof createUpdater>;
