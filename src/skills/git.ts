/**
 * The host git of skill installs (Stage 11.1c, D560; design 11.1 §5). It runs only in bare repositories the server made,
 * one per source URL: $PIAYN_HOME/data/skills/git/<sha256(url)[:16]>.git — never in a project, never with a work tree.
 * The argv are fixed (skillGitArgs below; the tests pin each): init --bare, ls-remote, fetch --depth 1, rev-parse,
 * ls-tree, cat-file --batch, update-ref of refs/piayn/* only.
 * - Before the subcommand: GIT_SAFE_ARGS (no hooks, no fsmonitor, no pager or colour), --git-dir=<the bare repository>;
 *   for the network ones src/update-apply.ts fetchConfig (https only — http for a stub's loopback —, ext / fd / file
 *   refused, credential helpers emptied, no extra header, cookie or redirect, URL-specific keys of the URL too, objects
 *   checked, no automatic gc or maintenance, a stalled transfer ends itself), http.proxy emptied, and the checked
 *   address pinned (http.curloptResolve, src/skills/source.ts).
 * - The environment: src/update-apply.ts updateGitEnv (made: no global or system config, LANG=C, no prompt or askpass,
 *   PIAYN_RUN=<the server's nonce>) without its proxy variables (the address checked is the one connected to); (Stage
 *   11.1j, SR16 F4) HOME piayn's own empty folder $PIAYN_HOME/data/skills/git-home (700): libcurl reads $HOME/.netrc
 *   and would send its credentials to a host that asks (no credentials: public repositories only).
 * - Each git: its own process group, SIGKILLed whole at its time limit (ls-remote 20 s, fetch 120 s, the rest 20 s),
 *   the pipes given PIPE_GRACE_MS after it ended; stdin closed (cat-file: the list it reads); stdout capped (64 KiB;
 *   ls-tree 1 MiB; cat-file what ls-tree said the blobs weigh); a fetch's repository folder measured every second and
 *   the group killed past 200 MiB (and measured once more after it: skill_too_large).
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { GIT_SAFE_ARGS } from "../git-safe.ts";
import { groupOrphaned } from "../reap.ts";
import { PIPE_GRACE_MS } from "../stream-read.ts";
import { fetchConfig, gitHomeDir, updateGitEnv } from "../update-apply.ts";
import { skillError } from "./job.ts";
import { COMMIT_RE, resolvePin, type GitSource } from "./source.ts";

export const SKILL_GIT_LIMITS = {
  lsRemoteMs: 20_000,
  fetchMs: 120_000,
  gitMs: 20_000,
  /** A fetch's repository folder at most (bytes). */
  repoMax: 200 * 1024 * 1024,
  /** How often the folder is measured during a fetch. */
  watchMs: 1_000,
  outMax: 64 * 1024,
  treeMax: 1024 * 1024,
};
export type SkillGitLimits = typeof SKILL_GIT_LIMITS;

/** The bare repository of a source URL. */
export const bareDirOf = (dataDir: string, url: string): string => join(dataDir, "skills", "git", `${createHash("sha256").update(url).digest("hex").slice(0, 16)}.git`);

/** The ref a fetch writes (one job at a time: one name). */
export const FETCH_REF = "refs/piayn/fetch";
/** The ref that keeps an installed (or previewed) commit's objects. */
export const keepRef = (commit: string): string => `refs/piayn/keep/${commit}`;

type Env = Readonly<Record<string, string | undefined>>;
const PROXY_VARS = ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "ALL_PROXY", "all_proxy"];
/** The skill git's HOME (Stage 11.1j). */
export const gitHomeOf = (dataDir: string): string => join(dataDir, "skills", "git-home");
/** The environment of every skill git (see the head of this file); `home`: gitHomeOf. */
export function skillGitEnv(env: Env, nonce: string | undefined, home: string): Record<string, string> {
  const out = updateGitEnv(env, nonce, home);
  for (const k of PROXY_VARS) delete out[k];
  return out;
}

/** The argv after the git program (pinned by tests/skills-git.test.ts). `want`: "HEAD", refs/heads/<b>, refs/tags/<t> or a commit id. */
export const skillGitArgs = {
  init: (dir: string) => [...GIT_SAFE_ARGS, "init", "--bare", "--quiet", "--end-of-options", dir],
  net: (dir: string, src: GitSource, pin: string | undefined) => [
    ...GIT_SAFE_ARGS, `--git-dir=${dir}`, ...fetchConfig({ git: src.url, loopback: src.loopback }), "-c", "http.proxy=", ...(pin ? ["-c", `http.curloptResolve=${resolvePin(src, pin)}`] : []),
  ],
  lsRemote: (dir: string, src: GitSource, pin: string | undefined, patterns: string[]) => [...skillGitArgs.net(dir, src, pin), "ls-remote", "--end-of-options", src.url, ...patterns],
  fetch: (dir: string, src: GitSource, pin: string | undefined, want: string) => [
    ...skillGitArgs.net(dir, src, pin), "fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "--no-progress",
    "--upload-pack=git-upload-pack", "--end-of-options", src.url, `+${want}:${FETCH_REF}`,
  ],
  revParse: (dir: string, ref: string) => [...GIT_SAFE_ARGS, `--git-dir=${dir}`, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`],
  lsTree: (dir: string, commit: string) => [...GIT_SAFE_ARGS, `--git-dir=${dir}`, "ls-tree", "-r", "-z", "--full-tree", "--long", commit],
  catFile: (dir: string) => [...GIT_SAFE_ARGS, `--git-dir=${dir}`, "cat-file", "--batch"],
  keep: (dir: string, commit: string) => [...GIT_SAFE_ARGS, `--git-dir=${dir}`, "update-ref", "--no-deref", keepRef(commit), commit],
  drop: (dir: string, ref: string) => [...GIT_SAFE_ARGS, `--git-dir=${dir}`, "update-ref", "--no-deref", "-d", ref],
  hasCommit: (dir: string, commit: string) => [...GIT_SAFE_ARGS, `--git-dir=${dir}`, "cat-file", "-e", `${commit}^{commit}`],
};
const WANT_RE = /^(?:HEAD|refs\/(?:heads|tags)\/[A-Za-z0-9._/-]{1,200}|[0-9a-f]{40}|[0-9a-f]{64})$/;

export type GitRun = { code: number; out: Buffer; err: string; timedOut?: boolean; over?: boolean; tooLarge?: boolean };

/** A pipe's first `max` bytes until its end or `cut` (over: more came; the read is cancelled). */
async function readPipe(stream: ReadableStream<Uint8Array>, max: number, cut: Promise<unknown>): Promise<{ buf: Buffer; over: boolean }> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  const stop = cut.then(() => "cut" as const);
  try {
    for (;;) {
      const got = await Promise.race([reader.read(), stop]);
      if (got === "cut") { await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      n += got.value.byteLength;
      if (n > max) { await reader.cancel().catch(() => {}); return { buf: Buffer.alloc(0), over: true }; }
      chunks.push(got.value);
    }
  } catch {}
  return { buf: Buffer.concat(chunks), over: false };
}

/** A folder's size: every entry's lstat size (links not followed), stopping once over `stop`. */
export function folderBytes(dir: string, stop = Infinity): number {
  let n = 0;
  const walk = (d: string) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const name of names) {
      if (n > stop) return;
      const p = join(d, name);
      try { const st = lstatSync(p); n += st.size; if (st.isDirectory()) walk(p); } catch {}
    }
  };
  walk(dir);
  return n;
}

export type SkillGitOptions = {
  /** $PIAYN_HOME/data */
  dataDir: string;
  env: Env;
  /** The server's run nonce (PIAYN_RUN). */
  nonce?: string;
  log?: (line: string) => void;
  limits?: Partial<SkillGitLimits>;
  /** Tests: each git's pid (its group's id) as it starts. */
  onSpawn?: (pid: number, args: string[]) => void;
};

export function createSkillGit(o: SkillGitOptions) {
  const L = { ...SKILL_GIT_LIMITS, ...o.limits };
  const home = gitHomeOf(o.dataDir);
  const env = skillGitEnv(o.env, o.nonce, home);
  const gitBin = (): string | undefined => { try { return Bun.which("git", { PATH: env.PATH!, cwd: "/" }) ?? undefined; } catch { return undefined; } };

  /** One git (see the head of this file); `watch`: the folder measured while it runs. */
  async function run(args: string[], ms: number, max: number, opts: { stdin?: Buffer; watch?: string } = {}): Promise<GitRun> {
    const bin = gitBin();
    if (!bin) throw skillError("skills_no_git", 409, "git was not found");
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      gitHomeDir(home);
      proc = Bun.spawn([bin, ...args], { cwd: "/", env, stdin: opts.stdin ?? "ignore", stdout: "pipe", stderr: "pipe", detached: true });
    } catch (e: any) { return { code: 127, out: Buffer.alloc(0), err: String(e?.message ?? e) }; }
    const pid = proc.pid;
    try { o.onSpawn?.(pid, args); } catch {}
    let timedOut = false, tooLarge = false;
    const kill = () => { try { process.kill(-pid, "SIGKILL"); } catch {} try { proc.kill("SIGKILL"); } catch {} };
    const t = setTimeout(() => { timedOut = true; kill(); }, ms);
    const w = opts.watch ? setInterval(() => { if (!tooLarge && folderBytes(opts.watch!, L.repoMax) > L.repoMax) { tooLarge = true; kill(); } }, L.watchMs) : undefined;
    const exited = proc.exited.then(() => {});
    const cut = exited.then(() => Bun.sleep(PIPE_GRACE_MS));
    const reads = Promise.all([readPipe(proc.stdout as ReadableStream<Uint8Array>, max, cut), readPipe(proc.stderr as ReadableStream<Uint8Array>, L.outMax, cut)]);
    await exited;
    clearTimeout(t);
    if (w) clearInterval(w);
    if (groupOrphaned(pid)) { try { process.kill(-pid, "SIGKILL"); } catch {} }
    const [out, err] = await reads;
    if (opts.watch && !tooLarge && folderBytes(opts.watch, L.repoMax) > L.repoMax) tooLarge = true;
    return { code: proc.exitCode ?? 128, out: out.over ? Buffer.alloc(0) : out.buf, err: err.over ? "" : err.buf.toString("utf8"), ...(timedOut ? { timedOut } : {}), ...(out.over ? { over: true } : {}), ...(tooLarge ? { tooLarge } : {}) };
  }
  /** git's last line of stderr, URLs hidden (for the log only). */
  const line = (r: GitRun) => ((r.err.split("\n").map((x) => x.trim()).filter(Boolean).at(-1)) ?? `exit ${r.code}`).replace(/[A-Za-z][A-Za-z0-9+.-]*::?\/{0,2}\S+/g, "<url>").slice(0, 200);
  const failed = (what: string, r: GitRun) => {
    o.log?.(`skills: git ${what} failed (${r.timedOut ? "time limit" : r.tooLarge ? "size limit" : `exit ${r.code}`}): ${line(r)}`);
    if (r.tooLarge) return skillError("skill_too_large", 413, "the repository is larger than skills take", { what: "repository" });
    if (r.timedOut) return skillError("skill_git_failed", 504, `git ${what} took too long`, { step: what, timeout: true });
    if (r.over) return skillError("skill_too_large", 413, `git ${what} answered more than skills take`, { what: "list" });
    return skillError("skill_git_failed", 502, `git ${what} failed`, { step: what });
  };

  /** The source's bare repository, made when missing — and again when it is past repoMax already (AU2 #7: no gc runs). */
  async function repo(url: string): Promise<string> {
    const dir = bareDirOf(o.dataDir, url);
    let made = false;
    try { made = lstatSync(join(dir, "HEAD")).isFile(); } catch {}
    if (made && folderBytes(dir, L.repoMax) <= L.repoMax) return dir;
    if (made) { o.log?.("skills: a source's bare repository is past the size limit: made again"); rmSync(dir, { recursive: true, force: true }); }
    mkdirSync(join(o.dataDir, "skills", "git"), { recursive: true, mode: 0o700 });
    const r = await run(skillGitArgs.init(dir), L.gitMs, L.outMax);
    if (r.code !== 0) throw failed("init", r);
    return dir;
  }

  /**
   * What the source's ref is on the remote (ls-remote; a commit id is not asked): {want, kind, sha?}. No such branch or
   * tag: 404 skill_ref_missing.
   */
  async function resolve(dir: string, src: GitSource, pin: string | undefined): Promise<{ want: string; kind: "head" | "branch" | "tag" | "commit"; sha?: string }> {
    const ref = src.ref;
    if (ref && COMMIT_RE.test(ref)) return { want: ref, kind: "commit", sha: ref };
    const patterns = ref ? [`refs/heads/${ref}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`] : ["HEAD"];
    const r = await run(skillGitArgs.lsRemote(dir, src, pin, patterns), L.lsRemoteMs, L.outMax);
    if (r.code !== 0 || r.timedOut || r.over) throw failed("ls-remote", r);
    const refs = new Map<string, string>();
    for (const l of r.out.toString("utf8").split("\n")) { const m = /^([0-9a-f]{40}|[0-9a-f]{64})\t(\S+)$/.exec(l); if (m) refs.set(m[2]!, m[1]!); }
    if (!ref) { const sha = refs.get("HEAD"); if (!sha) throw skillError("skill_ref_missing", 404, "the repository has no HEAD"); return { want: "HEAD", kind: "head", sha }; }
    const b = refs.get(`refs/heads/${ref}`);
    if (b) return { want: `refs/heads/${ref}`, kind: "branch", sha: b };
    const t = refs.get(`refs/tags/${ref}^{}`) ?? refs.get(`refs/tags/${ref}`);
    if (t) return { want: `refs/tags/${ref}`, kind: "tag", sha: t };
    throw skillError("skill_ref_missing", 404, "no such branch or tag in the repository", { ref });
  }

  /** Fetches `want` (depth 1) into FETCH_REF; the commit it names, kept under refs/piayn/keep/<commit>. */
  async function fetchCommit(dir: string, src: GitSource, pin: string | undefined, want: string): Promise<string> {
    if (!WANT_RE.test(want)) throw new Error("not a ref to fetch");
    const r = await run(skillGitArgs.fetch(dir, src, pin, want), L.fetchMs, L.outMax, { watch: dir });
    if (r.code !== 0 || r.timedOut || r.tooLarge) throw failed("fetch", r);
    const c = await revParse(dir, FETCH_REF);
    if (!c) throw skillError("skill_git_failed", 502, "the fetched ref names no commit", { step: "fetch" });
    await keep(dir, c);
    return c;
  }
  async function revParse(dir: string, ref: string): Promise<string | undefined> {
    const r = await run(skillGitArgs.revParse(dir, ref), L.gitMs, L.outMax);
    const s = r.out.toString("utf8").trim();
    return r.code === 0 && COMMIT_RE.test(s) ? s : undefined;
  }
  async function keep(dir: string, commit: string): Promise<void> {
    if (!COMMIT_RE.test(commit)) throw new Error("not a commit id");
    const r = await run(skillGitArgs.keep(dir, commit), L.gitMs, L.outMax);
    if (r.code !== 0) throw failed("update-ref", r);
  }
  async function drop(dir: string, commit: string): Promise<void> {
    if (!COMMIT_RE.test(commit)) return;
    await run(skillGitArgs.drop(dir, keepRef(commit)), L.gitMs, L.outMax);
  }
  /** The commit's objects are in the bare repository (no network). */
  async function hasCommit(dir: string, commit: string): Promise<boolean> {
    if (!COMMIT_RE.test(commit)) return false;
    try { if (!lstatSync(join(dir, "HEAD")).isFile()) return false; } catch { return false; }
    return (await run(skillGitArgs.hasCommit(dir, commit), L.gitMs, L.outMax)).code === 0;
  }
  async function lsTree(dir: string, commit: string): Promise<Buffer> {
    if (!COMMIT_RE.test(commit)) throw new Error("not a commit id");
    const r = await run(skillGitArgs.lsTree(dir, commit), L.gitMs, L.treeMax);
    if (r.code !== 0 || r.timedOut || r.over) throw failed("ls-tree", r);
    return r.out;
  }
  /** The blobs' contents (cat-file --batch); `bytes`: what ls-tree said they weigh together. */
  async function blobs(dir: string, ids: string[], bytes: number): Promise<Map<string, Buffer>> {
    const out = new Map<string, Buffer>();
    const want = [...new Set(ids)];
    if (!want.length) return out;
    if (want.some((id) => !COMMIT_RE.test(id))) throw new Error("not an object id");
    const r = await run(skillGitArgs.catFile(dir), L.gitMs, bytes + want.length * 100 + 1024, { stdin: Buffer.from(want.map((id) => `${id}\n`).join("")) });
    if (r.code !== 0 || r.timedOut || r.over) throw failed("cat-file", r);
    const b = r.out;
    let i = 0;
    while (i < b.length) {
      const nl = b.indexOf(10, i);
      if (nl < 0) break;
      const head = b.subarray(i, nl).toString("latin1");
      const m = /^([0-9a-f]{40}|[0-9a-f]{64}) blob (\d+)$/.exec(head);
      if (!m) throw skillError("skill_git_failed", 502, "git cat-file answered something else than blobs", { step: "cat-file" });
      const size = Number(m[2]);
      out.set(m[1]!, b.subarray(nl + 1, nl + 1 + size));
      i = nl + 1 + size + 1;
    }
    for (const id of want) if (!out.has(id)) throw skillError("skill_git_failed", 502, "a file's content is missing", { step: "cat-file" });
    return out;
  }

  return { repo, resolve, fetchCommit, revParse, hasCommit, lsTree, blobs, keep, drop, run, env, limits: L };
}
export type SkillGit = ReturnType<typeof createSkillGit>;
