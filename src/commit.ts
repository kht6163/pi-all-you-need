/**
 * A commit from the Changes view (Stage 9.9e, D474-D476; design .wt/notes/9.8/design/06a §6.1): the server's own git in
 * the session's folder (project-runner.ts git(): GIT_SAFE_ARGS — no hooks, no fsmonitor, literal pathspecs — and
 * gitSafeEnv; GIT_CEILING_DIRECTORIES its parent, as src/changes.ts), local or an SSH host's, plumbing only:
 *   a temporary index (GIT_INDEX_FILE in the folder's git dir) <- read-tree HEAD (or --empty) <- add -A -- <checked paths>
 *   -> write-tree -> the scan (diff --cached -a: known secrets and token shapes refused, secret-like text a warning to
 *   acknowledge) -> commit-tree --no-gpg-sign -F - (the message on stdin, the author in the environment) -> update-ref
 *   refs/heads/<b> <new> <previewed head> (compare-and-set) -> the real index of those paths only: reset -q -- <paths>.
 * The checked paths are exactly entries git status lists (changes.ts statusList, the list's own command); a commit's
 * tree and HEAD must be the preview's (409 commit_changed). Nothing the repository names runs: hooks (core.hooksPath
 * /dev/null, and plumbing has none), gpg (--no-gpg-sign always; commit.gpgSign set is refused: commit_needs_signing),
 * gc; a path with a filter attribute (Git LFS) is refused (its clean filter is not this server's to run).
 * (Stage 9.9e-fix, the security review SR1) The temporary index holds no path but the checked ones (a checked file that
 * became a folder: 409 commit_refused folder); the author, signing and the hooks' folder come from the config git
 * would read in the folder (system, global with its includeIf, repository; key by key); a file staged and changed
 * again is a warning to acknowledge (partly_staged); an SSH host on Windows cannot commit (commit_unavailable windows).
 * The undo: the session's last piayn commit only (LastCommitDoc), soft (update-ref back to its parent, compare-and-set),
 * refused once pushed (data/push.json's shas, a refs/remotes ref holding it).
 * Output is RAW: the route masks (maskDeep). Imports neither src/server.ts nor src/agent.ts.
 */
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { defineDoc } from "@earendil-works/pi-durable";
import { ChangesError, conflicted, CHANGE_PATH_MAX, MAX_FILES, statusList, type ChangesTarget } from "./changes.ts";
import { GIT_REMOTE_ARGS, GIT_REMOTE_ENV } from "./git-safe.ts";
import { checkSecrets, maskExec, maskingOn, maskSecrets } from "./mask.ts";
import { git, GIT_SAFE_ARGS, gitSafeEnv, type RunResult } from "./project-runner.ts";
import { githubTokenIn } from "./push.ts";
import { Refusal, refuse } from "./refusal.ts";

/**
 * runner, root, cwd (a worktree): changes.ts's; globalFiles: a local project's owner's global git config files (read
 * only, each as git's global file in the folder: GIT_CONFIG_GLOBAL); systemFile: the system config git reads
 * (GIT_CONFIG_SYSTEM; none: git's own, /etc/gitconfig) — read for the author, signing and core.hooksPath only.
 */
export type CommitTarget = ChangesTarget & { globalFiles?: string[]; systemFile?: string };
export type Identity = { name: string; email: string; from: "repo" | "global" };
export type CommitInfo = { git: boolean; branch?: string; base?: string; head?: string; identity?: Identity; hooks: string[]; signing: boolean; unavailable?: string };
/** secret_like: text shaped like a secret; partly_staged: the file has staged changes and others after them (git add -p): the commit takes the folder's file, and the staged version is not kept. */
export type CommitWarning = { kind: "secret_like" | "partly_staged"; path: string };
export type CommitPreview = {
  head: string; branch: string; tree: string; files: { path: string; from?: string; status: string }[];
  stats: { files: number; added: number; removed: number }; warnings: CommitWarning[]; identity?: Identity; hooks: string[];
};
export type CommitMade = { sha: string; short: string; branch: string; ref: string; parent: string; subject: string; files: number; paths: string[]; indexStale?: true };
/** The session's last commit made here (the undo's): its ref, its parent ("" for a first commit). */
export type LastCommit = { sha: string; parent: string; ref: string; at: number };
export const LastCommitDoc = defineDoc<{ last?: LastCommit }>({
  kind: "piayn.last-commit", version: 1, scope: "conversation", history: "latest", checkpointWhen: () => false,
  fork: "initial", // a fork has no commit of its own to undo
  initial: () => ({}),
});
/** The transcript entry of a commit or an undo (src/transcript.ts's view; its model message tells the agent). */
export const COMMIT_ENTRY_KIND = "piayn.commit";

export class CommitError extends Refusal {}

/** The most a scan for secrets reads (the staged diff of the checked paths); more: 413 commit_too_large. No scan with the masking switch off. */
export const COMMIT_SCAN_MAX = 32 * 1024 * 1024;
export const COMMIT_BODY_MAX = 64 * 1024;
const MESSAGE_MAX = 16 * 1024, MESSAGE_LINES = 500;
const GIT_MS = 15_000, STEP_MS = 60_000;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HOOKS = ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit"];
const INPROGRESS = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"];

const ssh = (o: ChangesTarget) => o.runner.kind === "ssh";
/** An SSH host on Windows (its path flavor): no /bin/sh, find nor rm there (SR1 O3). */
const windows = (o: ChangesTarget) => ssh(o) && (o.runner as { path?: { flavor?: string } }).path?.flavor === "win32";
/** git options of every step on the temporary index: no split index (sharedindex.* files), no sparse index. */
const TEMP_INDEX_ARGS = ["-c", "core.splitIndex=false", "-c", "index.sparse=false"];
const folder = (o: ChangesTarget) => o.cwd ?? o.root;
const ceiling = (dir: string): Record<string, string> => { const up = dirname(dir); return up === dir ? {} : { GIT_CEILING_DIRECTORIES: up }; };
const gitIn = (o: ChangesTarget, args: readonly string[], x: { env?: Record<string, string>; stdin?: string; max?: number; ms?: number; at?: string } = {}): Promise<RunResult> =>
  git(o.runner, x.at ?? folder(o), args, { timeoutMs: x.ms ?? GIT_MS, maxBytes: x.max ?? 1024 * 1024, env: { ...ceiling(x.at ?? folder(o)), ...(x.env ?? {}) }, ...(x.stdin !== undefined ? { stdin: x.stdin } : {}) });
/** git's own words are in the message: the route logs it (masked) and answers a fixed text (SR1 S1). */
const failed = (what: string, r: RunResult) =>
  refuse(ChangesError, "git_failed", `git ${what} failed${r.timedOut ? " (timed out)" : `: ${r.stderr.trim().split("\n").pop() ?? ""}`}`, { status: 500 });
const step = async (o: ChangesTarget, what: string, args: readonly string[], x: Parameters<typeof gitIn>[2] = {}) => {
  const r = await gitIn(o, args, x);
  if (r.code !== 0) throw failed(what, r);
  return r.stdout;
};

/**
 * What the folder's git is in, in one script (one command: one channel on an SSH host): a repository, its git dir, the
 * branch (symbolic-ref), HEAD and its tree, a merge / cherry-pick / revert / rebase under way, index.lock, the hooks a
 * `git commit` would run and a pre-commit framework config. Fields NUL-separated. $1: the core.hooksPath git would use
 * (the config's: settings(), not the server's own -c core.hooksPath=/dev/null; "~/" is this account's HOME; empty:
 * <common dir>/hooks), then git's options.
 */
const LOOK = [
  'hp=$1; shift',
  'git "$@" rev-parse --is-inside-work-tree >/dev/null 2>&1 || { printf "not_git\\0\\0"; exit 0; }',
  'gd=$(git "$@" rev-parse --absolute-git-dir) || exit 3; printf "gitdir\\0%s\\0" "$gd"',
  'r=$(git "$@" symbolic-ref -q HEAD) && printf "ref\\0%s\\0" "$r"',
  'h=$(git "$@" rev-parse --verify -q HEAD) && { printf "head\\0%s\\0" "$h"; t=$(git "$@" rev-parse --verify -q "HEAD^{tree}") && printf "tree\\0%s\\0" "$t"; }',
  `for n in ${INPROGRESS.join(" ")}; do p=$(git "$@" rev-parse --git-path "$n") || exit 3; [ -e "$p" ] && printf "busy\\0%s\\0" "$n"; done`,
  'p=$(git "$@" rev-parse --git-path index.lock) || exit 3; [ -e "$p" ] && printf "locked\\0\\0"',
  'case $hp in "~/"*) hp="$HOME/${hp#"~/"}" ;; "") hp="$(git "$@" rev-parse --git-common-dir)/hooks" ;; esac',
  `for n in ${HOOKS.join(" ")}; do [ -f "$hp/$n" ] && [ -x "$hp/$n" ] && printf "hook\\0%s\\0" "$n"; done`,
  '[ -f .pre-commit-config.yaml ] && printf "hook\\0.pre-commit-config.yaml\\0"',
  "exit 0",
].join("\n");
type Look = { repo: boolean; gitdir: string; ref?: string; head: string; tree: string; busy: string[]; locked: boolean; hooks: string[] };
async function look(o: ChangesTarget, hooksPath = ""): Promise<Look> {
  const r = await o.runner.run(["/bin/sh", "-c", LOOK, "piayn-commit-look", hooksPath, ...(ssh(o) ? GIT_REMOTE_ARGS : []), ...GIT_SAFE_ARGS],
    { cwd: folder(o), env: { ...gitSafeEnv(o.runner), ...(ssh(o) ? GIT_REMOTE_ENV : {}), ...ceiling(folder(o)) }, timeoutMs: GIT_MS, maxBytes: 256 * 1024 });
  if (r.code !== 0 || r.truncated) throw failed("rev-parse", r);
  const f = r.stdout.split("\0");
  const out: Look = { repo: true, gitdir: "", head: "", tree: "", busy: [], locked: false, hooks: [] };
  for (let i = 0; i + 1 < f.length; i += 2) {
    const [k, v] = [f[i]!, f[i + 1]!];
    if (k === "not_git") out.repo = false;
    else if (k === "gitdir") out.gitdir = v;
    else if (k === "ref") out.ref = v;
    else if (k === "head" && OID.test(v)) out.head = v;
    else if (k === "tree" && OID.test(v)) out.tree = v;
    else if (k === "busy") out.busy.push(v);
    else if (k === "locked") out.locked = true;
    else if (k === "hook") out.hooks.push(v);
  }
  return out;
}
const branchOf = (ref: string | undefined) => (ref?.startsWith("refs/heads/") && ref.length > 11 ? ref.slice(11) : undefined);
const unavailableOf = (l: Look): string | undefined => (!l.repo ? "not_git" : !branchOf(l.ref) ? "detached" : l.busy.length ? "in_progress" : undefined);

// ---- the author, signing and the hooks' folder: the config git itself would read in the folder ----------------------
// (SR1 F1, F2, S2) Each file is read as git reads it, in the folder (git config --show-scope --includes there: an
// includeIf "hasconfig:remote.*.url:..." or "gitdir:" holds as for the owner's own git): the system file (git's, or
// systemFile: GIT_CONFIG_NOSYSTEM=0 for this read only), the global one (an SSH host: the account's; a local project:
// each of globalFiles as GIT_CONFIG_GLOBAL, the server's git otherwise reads none), the repository's (local, worktree).
// Key by key, the later scope wins (git's order); author.* before user.*. Reading config starts no program.
const CONFIG_KEYS = "^(user|author)\\.(name|email)$|^commit\\.gpgsign$|^core\\.hookspath$";
const truthy = (v: string) => { const s = v.trim().toLowerCase(); return s === "" || s === "true" || s === "yes" || s === "on" || (/^-?\d+$/.test(s) && Number(s) !== 0); };
type Row = { scope: string; key: string; value: string };
/** Each key's value and whether the repository's own config (local, worktree) gave it. */
type Conf = Map<string, { value: string; repo: boolean }>;
const kvRow = (scope: string, kv: string): Row => { const nl = kv.indexOf("\n"); return { scope, key: (nl < 0 ? kv : kv.slice(0, nl)).toLowerCase(), value: nl < 0 ? "" : kv.slice(nl + 1) }; };
const parseConfig = (out: string): Row[] => {
  const f = out.split("\0"), rows: Row[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) if (f[i + 1]) rows.push(kvRow(f[i]!, f[i + 1]!));
  return rows;
};
const READ_CONFIG = ["config", "-z", "--show-scope", "--includes", "--get-regexp", CONFIG_KEYS];
const SCOPES = ["system", "global", "local", "worktree"];
/**
 * The config's rows with their scopes. (Stage 11.6f) A git before 2.26 refuses --show-scope (exit 129): each scope
 * read on its own then (--worktree, git 2.20's, skipped where it is refused too).
 */
async function scopedConfig(o: CommitTarget, env: Record<string, string>): Promise<{ code: number | null; rows: Row[]; r: Awaited<ReturnType<typeof gitIn>> }> {
  const r = await gitIn(o, READ_CONFIG, { env, max: 64 * 1024 });
  if (r.code !== 129) return { code: r.code, rows: r.code === 0 ? parseConfig(r.stdout) : [], r };
  const rows: Row[] = [];
  for (const scope of SCOPES) {
    const s = await gitIn(o, ["config", "-z", `--${scope}`, "--includes", "--get-regexp", CONFIG_KEYS], { env, max: 64 * 1024 });
    if (s.code === 0) for (const kv of s.stdout.split("\0")) if (kv) rows.push(kvRow(scope, kv));
  }
  return { code: 0, rows, r };
}
async function readConfig(o: CommitTarget): Promise<Conf> {
  const system = { GIT_CONFIG_NOSYSTEM: "0", ...(o.systemFile ? { GIT_CONFIG_SYSTEM: o.systemFile } : {}) };
  const { code, rows, r } = await scopedConfig(o, system);
  if (code !== 0 && code !== 1) throw failed("config", r);
  const globals: Row[] = [];
  if (!ssh(o)) for (const file of o.globalFiles ?? []) {
    const g = await scopedConfig(o, { GIT_CONFIG_GLOBAL: file });
    if (g.code === 0) globals.push(...g.rows.filter((x) => x.scope === "global"));
  }
  const conf: Conf = new Map();
  const put = (xs: Row[]) => { for (const x of xs) conf.set(x.key, { value: x.value, repo: x.scope === "local" || x.scope === "worktree" }); };
  put(rows.filter((x) => x.scope === "system"));
  put(rows.filter((x) => x.scope === "global")); // an SSH host's account config (no GIT_CONFIG_GLOBAL there)
  put(globals);
  put(rows.filter((x) => x.scope === "local" || x.scope === "worktree"));
  return conf;
}
async function settings(o: CommitTarget): Promise<{ identity?: Identity; signing: boolean; hooksPath: string }> {
  const c = await readConfig(o);
  const name = c.get("author.name") ?? c.get("user.name"), email = c.get("author.email") ?? c.get("user.email");
  const a = checkAuthor({ name: name?.value, email: email?.value });
  const identity: Identity | undefined = a ? { ...a, from: name!.repo || email!.repo ? "repo" : "global" } : undefined;
  const sign = c.get("commit.gpgsign")?.value, hooks = c.get("core.hookspath")?.value ?? "";
  return { ...(identity ? { identity } : {}), signing: sign !== undefined && truthy(sign), hooksPath: /[\0\n]/.test(hooks) ? "" : hooks };
}

/** A name and an email git can write (1-200 / 3-254 characters, no <>, line breaks or NUL; one @), trimmed; else undefined. */
export function checkAuthor(a: unknown): { name: string; email: string } | undefined {
  if (!a || typeof a !== "object") return undefined;
  const { name, email } = a as any;
  if (typeof name !== "string" || typeof email !== "string") return undefined;
  const n = name.trim(), e = email.trim(), bad = /[<>\n\r\0]/;
  if (!n || n.length > 200 || e.length < 3 || e.length > 254 || bad.test(n) || bad.test(e) || e.split("@").length !== 2) return undefined;
  return { name: n, email: e };
}

/** The message as committed: LF line ends, no trailing blanks, no blank lines around it, one final newline. */
export function checkMessage(m: unknown): { message: string; subject: string } {
  if (typeof m !== "string") throw refuse(CommitError, "commit_message_empty", "the commit message is empty", { status: 400 });
  if (m.length > MESSAGE_MAX * 4 || new TextEncoder().encode(m).length > MESSAGE_MAX) throw refuse(CommitError, "commit_message_too_long", "the commit message is too long", { status: 400 });
  const lines = m.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/, ""));
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  if (!lines.length) throw refuse(CommitError, "commit_message_empty", "the commit message is empty", { status: 400 });
  if (lines.length > MESSAGE_LINES) throw refuse(CommitError, "commit_message_too_long", "the commit message is too long", { status: 400 });
  const message = `${lines.join("\n")}\n`;
  if (/[^\P{Cc}\t\n]/u.test(message)) throw refuse(CommitError, "commit_message_bad", "the commit message holds control characters", { status: 400 });
  if (checkSecrets(message) !== "ok" || githubTokenIn(message)) throw refuse(CommitError, "commit_message_secret", "the commit message holds a secret", { status: 400 });
  return { message, subject: lines[0]! };
}

/** The paths of a request: 1-MAX_FILES of {path, from?}, each a path without NUL, no path twice. */
function checkPaths(body: any): { path: string; from?: string }[] {
  const bad = () => refuse(CommitError, "bad_path", "invalid paths", { status: 400 });
  const ok = (p: unknown): p is string => typeof p === "string" && !!p && p.length <= CHANGE_PATH_MAX && !p.includes("\0");
  const list = body?.paths;
  if (!Array.isArray(list) || !list.length || list.length > MAX_FILES) throw bad();
  const seen = new Set<string>();
  return list.map((x: any) => {
    if (!x || typeof x !== "object" || !ok(x.path) || (x.from !== undefined && !ok(x.from)) || seen.has(x.path)) throw bad();
    seen.add(x.path);
    return { path: x.path, ...(x.from !== undefined ? { from: x.from } : {}) };
  });
}

/** GET /commit: the branch, HEAD, the base (a worktree's: the project root's branch; else the upstream), the author, the hooks, signing. */
export async function commitInfo(o: CommitTarget, x: { worktree: boolean }): Promise<CommitInfo> {
  if (windows(o)) return { git: false, hooks: [], signing: false, unavailable: "windows" };
  const { hooksPath, ...conf } = await settings(o);
  const l = await look(o, hooksPath);
  if (!l.repo) return { git: false, hooks: [], signing: false, unavailable: "not_git" };
  const branch = branchOf(l.ref), unavailable = unavailableOf(l);
  const base = x.worktree
    ? await gitIn(o, ["symbolic-ref", "-q", "--short", "HEAD"], { at: o.root, max: 4096 })
    : await gitIn(o, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], { max: 4096 });
  const b = base.code === 0 ? base.stdout.trim() : "";
  return { git: true, ...(branch ? { branch } : {}), ...(b && !b.includes("\n") ? { base: b } : {}), ...(l.head ? { head: l.head } : {}), ...conf, hooks: l.hooks, ...(unavailable ? { unavailable } : {}) };
}

const statusName = (code: string) => (code === "??" ? "??" : code.includes("R") || code.includes("C") ? "R" : code.includes("A") ? "A" : code.includes("D") ? "D" : "M");

/** A pattern-shaped secret (sk-..., a bearer header, a JWT, ...) in `text`, read in windows (src/push.ts secretLike). */
async function secretLike(text: string): Promise<boolean> {
  if (!maskingOn()) return false; // (Stage 13.0g) the checks follow the switch "secret-masking"
  const W = 1024 * 1024, OVER = 8192;
  for (let i = 0; i < text.length; i += W) {
    if (maskSecrets(text.slice(i, i + W + OVER)).count > 0) return true;
    if (i + W < text.length) await new Promise((r) => setImmediate(r));
  }
  return false;
}

/**
 * The checks and the tree of the checked paths (preview and commit alike): the folder's state, each path a listed change
 * (not a conflict, not a nested repository, no filter attribute), signing, then the temporary index -> its tree -> the
 * scan of what it adds -> its counts. The temporary index is removed before the answer (none is kept between requests).
 */
async function prepare(o: CommitTarget, body: any): Promise<CommitPreview & { ref: string; names: string[] }> {
  const paths = checkPaths(body);
  if (windows(o)) throw refuse(CommitError, "commit_unavailable", "a commit cannot be made here (windows)", { status: 409, params: { reason: "windows" } });
  const conf = await settings(o);
  const l = await look(o, conf.hooksPath);
  const why = unavailableOf(l);
  if (why) throw refuse(CommitError, "commit_unavailable", `a commit cannot be made here (${why})`, { status: 409, params: { reason: why } });
  if (l.locked) throw refuse(CommitError, "index_locked", "git's index is locked (index.lock): another git is running, or one ended without removing it", { status: 409 });
  const listed = await statusList(o);
  const warnings: CommitWarning[] = [];
  const files = paths.map((p) => {
    const c = listed.find((x) => x.path === p.path);
    if (!c || (c.from ?? null) !== (p.from ?? null)) throw refuse(CommitError, "no_such_change", "that file has no uncommitted changes", { status: 404, params: { path: p.path } });
    if (conflicted(c.code)) throw refuse(CommitError, "commit_refused", "a file with a merge conflict cannot be committed here", { status: 409, params: { reason: "conflict", path: p.path } });
    if (p.path.endsWith("/")) throw refuse(CommitError, "commit_refused", "a nested repository cannot be committed here", { status: 409, params: { reason: "folder", path: p.path } });
    // staged, then changed again (SR1 S3): the commit takes the folder's file and the index's version is not kept
    if (!" ?".includes(c.code[0]!) && c.code[1] !== " " && warnings.length < 20) warnings.push({ kind: "partly_staged", path: p.path });
    return { ...p, status: statusName(c.code) };
  });
  const names = files.flatMap((f) => (f.from !== undefined ? [f.from, f.path] : [f.path]));
  // (SR1 F3) a checked path is a literal pathspec, which also takes what is under it: a file that became a folder would
  // bring the folder's files (not shown, not checked for a filter). Another listed change under a checked path is
  // refused here; the temporary index's paths are checked again after write-tree (what the list leaves out: .piayn/ by
  // the project's path key, changes.ts withoutData — Stage 10.5s, `.Piayn/` on macOS).
  const checked = new Set(names);
  const outside = (p: string) => !checked.has(p) && names.some((n) => p.startsWith(`${n}/`));
  for (const c of listed) for (const p of [c.path, ...(c.from !== undefined ? [c.from] : [])]) {
    if (outside(p)) throw refuse(CommitError, "commit_refused", "a checked path is a folder now: check the files in it", { status: 409, params: { reason: "folder", path: p } });
  }
  const attrs = (await step(o, "check-attr", ["check-attr", "-z", "filter", "--", ...names], { max: 4 * 1024 * 1024 })).split("\0");
  for (let i = 0; i + 2 < attrs.length; i += 3) {
    if (attrs[i + 2] !== "unspecified" && attrs[i + 2] !== "unset") throw refuse(CommitError, "commit_refused", "a file with a filter (Git LFS?) cannot be committed here: commit it from a terminal", { status: 409, params: { reason: "filter", path: attrs[i]! } });
  }
  if (conf.signing) throw refuse(CommitError, "commit_needs_signing", "this repository signs its commits (commit.gpgSign): commit from a terminal", { status: 409 });
  // the temporary index, in the folder's git dir; one left by a server that stopped mid-request goes after an hour
  // (and its index.lock, a git stopped mid-step leaves)
  await o.runner.run(["find", l.gitdir, "-maxdepth", "1", "(", "-name", "piayn-commit-*.index", "-o", "-name", "piayn-commit-*.index.lock", ")", "-mmin", "+60", "-exec", "rm", "-f", "--", "{}", "+"], { cwd: folder(o), timeoutMs: GIT_MS }).catch(() => {});
  const index = `${l.gitdir}/piayn-commit-${randomBytes(8).toString("hex")}.index`;
  const env = { GIT_INDEX_FILE: index };
  const T = (args: string[]) => [...TEMP_INDEX_ARGS, ...args];
  try {
    await step(o, "read-tree", T(l.head ? ["read-tree", l.head] : ["read-tree", "--empty"]), { env, ms: STEP_MS });
    await step(o, "add", T(["add", "-A", "--", ...names]), { env, ms: STEP_MS });
    const tree = (await step(o, "write-tree", T(["write-tree"]), { env, ms: STEP_MS })).trim();
    if (!OID.test(tree)) throw refuse(ChangesError, "git_failed", "git write-tree failed: no tree", { status: 500 });
    if (tree === l.tree || (!l.head && tree === EMPTY_TREE[tree.length])) throw refuse(CommitError, "commit_empty", "nothing to commit: the files are as the last commit has them", { status: 409 });
    const flags = ["--no-renames", "--no-ext-diff", "--no-textconv", "--no-color"];
    const num = (await step(o, "diff", T(["diff", "--cached", "--numstat", "-z", ...flags]), { env, ms: STEP_MS, max: 8 * 1024 * 1024 })).split("\0").filter(Boolean);
    const counted = num.map((r) => r.split("\t").slice(2).join("\t"));
    const extra = counted.find((p) => !checked.has(p));
    if (extra !== undefined) throw refuse(CommitError, "commit_refused", "a checked path is a folder now: check the files in it", { status: 409, params: { reason: "folder", path: extra } });
    // (Stage 13.0i) the change's text is read for the secret checks only: with the switch "secret-masking" off none is
    // made, and its size refuses nothing
    const scan = !maskingOn() ? undefined : await gitIn(o, T(["diff", "--cached", "-a", "-U0", "--irreversible-delete", "--src-prefix=a/", "--dst-prefix=b/", ...flags]), { env, ms: STEP_MS, max: COMMIT_SCAN_MAX });
    if (scan?.truncated) throw refuse(CommitError, "commit_too_large", "the change is too large to check here: commit it from a terminal", { status: 413 });
    if (scan && scan.code !== 0) throw failed("diff", scan);
    const sections = (scan?.stdout ?? "").split(/^(?=diff --git )/m).filter((s) => s.startsWith("diff --git "));
    const stats = { files: num.length, added: 0, removed: 0 };
    for (const r of num) { const [a = "", d = ""] = r.split("\t"); if (/^\d+$/.test(a)) { stats.added += Number(a); stats.removed += Number(d); } }
    const secrets: string[] = [];
    for (let i = 0; i < sections.length; i++) {
      const path = sections.length === counted.length ? counted[i]! : "";
      const lines = sections[i]!.split("\n"), at = lines.findIndex((x) => x.startsWith("@@"));
      const text = at < 0 ? "" : lines.slice(at).filter((x) => x.startsWith("+")).map((x) => x.slice(1)).join("\n");
      const c = checkSecrets(text);
      if (c === "unscannable") throw refuse(CommitError, "commit_too_large", "the change could not be checked for secrets here: commit it from a terminal", { status: 413 });
      if (c === "secret" || githubTokenIn(text)) { if (secrets.length < 20) secrets.push(path); continue; }
      if (warnings.filter((w) => w.kind === "secret_like").length < 20 && await secretLike(text)) warnings.push({ kind: "secret_like", path });
    }
    if (secrets.length) throw refuse(CommitError, "commit_secret", "the change holds a secret: it was not committed", { status: 409, params: { paths: secrets } });
    const branch = branchOf(l.ref)!;
    return { head: l.head, branch, ref: l.ref!, tree, files, stats, warnings, ...(conf.identity ? { identity: conf.identity } : {}), hooks: l.hooks, names };
  } finally {
    await o.runner.run(["rm", "-f", "--", index, `${index}.lock`], { cwd: folder(o), timeoutMs: GIT_MS }).catch(() => {});
  }
}
/** The empty tree's id, by id length (SHA-1, SHA-256). */
const EMPTY_TREE: Record<number, string> = { 40: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", 64: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321" };

/** POST /commit {action: "preview", paths}. */
export async function previewCommit(o: CommitTarget, body: any): Promise<CommitPreview> {
  const { ref: _r, names: _n, ...p } = await prepare(o, body);
  return p;
}

/**
 * POST /commit {action: "commit", paths, message, head, tree, acks?, author?}: the preview's checks again, its tree and
 * HEAD the same, then the commit object and the branch's compare-and-set, then the real index of those paths.
 * `beforeRef`: tests only (the race between the check and update-ref).
 */
export async function makeCommit(o: CommitTarget, body: any, seam: { beforeRef?: () => Promise<void> } = {}): Promise<CommitMade> {
  const { message, subject } = checkMessage(body?.message);
  const typed = body?.author === undefined ? undefined : checkAuthor(body.author);
  if (body?.author !== undefined && !typed) throw refuse(CommitError, "commit_bad_author", "the author's name or email cannot be used", { status: 400 });
  if (typeof body?.head !== "string" || (body.head !== "" && !OID.test(body.head)) || typeof body?.tree !== "string" || !OID.test(body.tree)) throw refuse(CommitError, "bad_commit", "head and tree from the preview are needed", { status: 400 });
  const acks = Array.isArray(body?.acks) ? body.acks.filter((a: unknown) => typeof a === "string") : [];
  const p = await prepare(o, body);
  if (p.tree !== body.tree || p.head !== body.head) throw refuse(CommitError, "commit_changed", "the files or HEAD changed since the preview: look again", { status: 409 });
  const kinds = [...new Set(p.warnings.map((w) => w.kind))].filter((k) => !acks.includes(k));
  if (kinds.length) throw refuse(CommitError, "commit_unacked", "the preview's warnings were not acknowledged", { status: 409, params: { kinds } });
  const who = p.identity ?? typed;
  if (!who) throw refuse(CommitError, "commit_no_identity", "no author is set for this repository: give a name and an email", { status: 409 });
  const env = { GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email };
  const sha = (await step(o, "commit-tree", ["commit-tree", p.tree, ...(p.head ? ["-p", p.head] : []), "--no-gpg-sign", "-F", "-"], { env, stdin: message, ms: STEP_MS })).trim();
  if (!OID.test(sha)) throw refuse(ChangesError, "git_failed", "git commit-tree failed: no commit", { status: 500 });
  await seam.beforeRef?.();
  const moved = await gitIn(o, ["update-ref", "-m", "piayn: commit", p.ref, sha, p.head || "0".repeat(sha.length)]);
  if (moved.code !== 0) throw refuse(CommitError, "head_moved", "the branch moved while committing (another commit): nothing was committed", { status: 409 });
  // the real index: those paths as the new HEAD has them (what else is staged stays), unless HEAD is another branch now
  const now = await gitIn(o, ["symbolic-ref", "-q", "HEAD"], { max: 4096 });
  const reset = now.code === 0 && now.stdout.trim() === p.ref ? await gitIn(o, ["reset", "-q", "--", ...p.names], { ms: STEP_MS }) : undefined;
  return { sha, short: sha.slice(0, 7), branch: p.branch, ref: p.ref, parent: p.head, subject, files: p.files.length, paths: p.files.map((f) => f.path), ...(reset?.code === 0 ? {} : { indexStale: true as const }) };
}

/**
 * POST /commit {action: "undo", sha}: the session's last commit (`last`), still its branch's tip, not pushed (`pushed`:
 * the shas data/push.json has for the project; nor any refs/remotes ref holding it), moved back to its parent (soft:
 * the folder and the index stay, its changes are staged again).
 */
export async function undoCommit(o: CommitTarget, last: LastCommit | undefined, sha: unknown, pushed: readonly string[]): Promise<{ sha: string; branch: string; parent: string }> {
  const gone = () => refuse(CommitError, "commit_undo_gone", "that commit is not the branch's last one any more", { status: 409 });
  if (!last || typeof sha !== "string" || sha !== last.sha || !OID.test(sha) || !branchOf(last.ref) || (last.parent !== "" && !OID.test(last.parent))) throw gone();
  if (windows(o)) throw refuse(CommitError, "commit_unavailable", "a commit cannot be made here (windows)", { status: 409, params: { reason: "windows" } });
  const tip = await gitIn(o, ["rev-parse", "--verify", "-q", last.ref], { max: 4096 });
  if (tip.code !== 0 || tip.stdout.trim() !== sha) throw gone();
  // (SR1 O2) the folder on another branch now: the commit's changes would not be the index's again
  const now = await gitIn(o, ["symbolic-ref", "-q", "HEAD"], { max: 4096 });
  if (now.code !== 0 || now.stdout.trim() !== last.ref) throw gone();
  const isPushed = refuse(CommitError, "commit_pushed", "that commit was pushed: undo it with git", { status: 409 });
  if (pushed.includes(sha)) throw isPushed;
  for (const p of pushed.filter((x) => OID.test(x)).slice(0, 50)) if ((await gitIn(o, ["merge-base", "--is-ancestor", sha, p])).code === 0) throw isPushed;
  if ((await step(o, "for-each-ref", ["for-each-ref", "--count=1", "--contains", sha, "--format=%(refname)", "refs/remotes/"])).trim()) throw isPushed;
  const back = await gitIn(o, last.parent ? ["update-ref", "-m", "piayn: undo commit", last.ref, last.parent, sha] : ["update-ref", "-d", last.ref, sha]);
  if (back.code !== 0) throw gone();
  return { sha, branch: branchOf(last.ref)!, parent: last.parent };
}

// ---- the agent's notes (the transcript entry's model message) ----------------------------------------------------
export function commitNoteText(d: { branch: string; sha: string; subject: string; paths: readonly string[] }): string {
  const n = d.paths.length, list = d.paths.slice(0, 20).map(maskExec).join(", ");
  return `[note] The user committed ${n} file${n === 1 ? "" : "s"} on ${maskExec(d.branch)} from the Changes view as ${d.sha.slice(0, 7)} "${maskExec(d.subject)}": ${list}${n > 20 ? ` and ${n - 20} more` : ""}. HEAD moved; those files have no uncommitted changes now.`;
}
export function undoNoteText(d: { branch: string; sha: string; parent: string }): string {
  return `[note] The user undid commit ${d.sha.slice(0, 7)} on ${maskExec(d.branch)}: ${d.parent ? `HEAD is back at ${d.parent.slice(0, 7)}` : "the branch has no commit now"}; its changes are uncommitted (staged) again.`;
}
/**
 * A commit entry's data as its transcript note shows it (undefined: not a commit entry's data). Its codes are notes
 * (note.<code> on the page), declared on the entry view (src/transcript.ts `notes`), not errors.
 */
export function commitNote(d: any): { code: "commit_made" | "commit_undone"; params: Record<string, string | number>; text: string } | undefined {
  if (!d || typeof d.sha !== "string" || !OID.test(d.sha) || typeof d.branch !== "string" || !d.branch || d.branch.length > 255) return undefined;
  const sha7 = d.sha.slice(0, 7);
  if (d.event === "undo") return { code: "commit_undone", params: { sha7, branch: d.branch }, text: `Undid commit ${sha7} on ${d.branch}; its changes are staged again.` };
  if (d.event !== "commit" || !Number.isSafeInteger(d.files) || d.files < 1 || typeof d.subject !== "string") return undefined;
  const subject = [...d.subject].slice(0, 200).join("");
  return { code: "commit_made", params: { sha7, branch: d.branch, count: d.files, subject }, text: `Committed ${sha7} on ${d.branch} (${d.files} file${d.files === 1 ? "" : "s"}): ${subject}` };
}
