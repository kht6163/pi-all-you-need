// A GitHub stand-in for push's tests (Stage 3.5d, D116; design push.md §8.2): git's own smart-HTTP server
// (git-http-backend, a CGI program) behind an in-process Bun.serve on 127.0.0.1, serving bare repositories under a test
// folder at http://127.0.0.1:<port>/<owner>/<name>.git. The host git under test never opens those repositories (the
// backend is this test process's child), and nothing reaches the network. Every request must carry
// `Authorization: Basic base64("x-access-token:<token>")` (the token tests/fixtures/fake-gh's `auth git-credential get`
// answers): anything else is a 401 asking for Basic, so the credential helper is the only way in. What each request
// carried is kept (`requests`): its method, path and Authorization header.
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

/** git's helpers folder (`git --exec-path`) and its smart-HTTP CGI program there (undefined: none on this machine). */
export const GIT_EXEC_PATH = (() => { try { return spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim(); } catch { return ""; } })();
export const HTTP_BACKEND = GIT_EXEC_PATH && existsSync(join(GIT_EXEC_PATH, "git-http-backend")) ? join(GIT_EXEC_PATH, "git-http-backend") : undefined;
/**
 * (Stage 10.6ax) The PATH of a test's own git: git's exec path first, then /usr/bin:/bin. On macOS /usr/bin/git is the
 * Command Line Tools' xcrun shim (it finds git again on each run: 70-180 ms a git on CI, Stage 10.6ap); git's own
 * program in its exec path is the same git without it. (git puts that folder first in its children's PATH anyway: hooks
 * and filters see no difference.) On Linux the exec path's git is /usr/bin/git's twin.
 */
export const GIT_PATH = GIT_EXEC_PATH && isAbsolute(GIT_EXEC_PATH) && existsSync(join(GIT_EXEC_PATH, "git")) ? `${GIT_EXEC_PATH}:/usr/bin:/bin` : "/usr/bin:/bin";
/** The git gitIn runs: GIT_PATH's first (the exec path's program, else PATH's). */
export const GIT_BIN = GIT_PATH === "/usr/bin:/bin" ? "git" : join(GIT_EXEC_PATH, "git");
/**
 * (Stage 10.6ax) A template repository's own git takes these first: no automatic maintenance after its commit or fetch
 * (git 2.4x on macOS runs `git maintenance run --auto` detached: its objects/maintenance.lock came and went while the
 * template was copied, ENOENT, CI run 48073363314). Only on the command line: the template's config, and its copies',
 * stay git init's.
 */
export const NO_AUTO_GC = ["-c", "gc.auto=0", "-c", "maintenance.auto=false"] as const;
/** `path` with git's exec path first (a test's hostGitFor gets it as its PATH; tests/helpers/git.ts is the process's). */
export const withGitPath = (path = process.env.PATH ?? "/usr/bin:/bin") => (GIT_PATH === "/usr/bin:/bin" ? path : `${GIT_EXEC_PATH}:${path}`);

/**
 * (Stage 10.6ax) A copy of a test's template repository (a work tree or a bare one, made once in the file with its own
 * git): no git runs — the files are copied (their times are new: git's next look rehashes what it lists, as after any
 * checkout). For the many repositories a file makes with the same first commit.
 */
export function copyRepo(template: string, to: string): string {
  cpSync(template, to, { recursive: true, force: true, errorOnExist: false, verbatimSymlinks: true });
  return to;
}

/**
 * (Stage 10.6ax) A bare repository's branch `b`: its loose ref (receive-pack and a push write one), else `git rev-parse
 * --verify --quiet refs/heads/<b>` ("" when there is no such branch).
 */
export function branchOf(gitDir: string, b: string): string {
  try { const id = readFileSync(join(gitDir, "refs", "heads", b), "utf8").trim(); if (/^[0-9a-f]{40}$/.test(id)) return id; } catch {}
  try { return gitIn(gitDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]).trim(); } catch { return ""; }
}

/** (Stage 10.6ax) `git remote add <name> <url>`'s lines, written into the repository's config (no git run). */
export function addRemote(dir: string, name: string, url: string): void {
  appendFileSync(join(dir, ".git", "config"), `[remote "${name}"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/${name}/*\n`);
}

/**
 * (Stage 10.6ax) The commit id HEAD's branch names, read from its loose ref (a commit just made writes it) — `git
 * rev-parse HEAD` without a git run; any other shape (a detached HEAD, a packed ref, a worktree's .git file) asks git.
 */
export function headOf(dir: string, ask: (dir: string) => string = (d) => gitIn(d, ["rev-parse", "HEAD"]).trim()): string {
  try {
    const head = readFileSync(join(dir, ".git", "HEAD"), "utf8");
    const m = /^ref: (refs\/heads\/[^\s]+)\n$/.exec(head);
    if (m) {
      const id = readFileSync(join(dir, ".git", m[1]!), "utf8").trim();
      if (/^[0-9a-f]{40}$/.test(id)) return id;
    }
  } catch {}
  return ask(dir);
}

/** The password fake-gh answers by default. */
export const FAKE_GH_TOKEN = "piayn-fake-token";

export type GitHttpRemote = {
  port: number;
  /** http://127.0.0.1:<port>/ (what push's remote override takes). */
  base: string;
  /** The bare repository folder for `o/n` (made by `repo`). */
  path(repo: string): string;
  /** A new bare repository `o/n` (default branch main), its folder. */
  repo(repo: string): string;
  /** Every request: method, path, Authorization header (or ""). */
  requests: { method: string; path: string; auth: string }[];
  /** Delays every request this long (ms) before answering (an abort test). */
  delayMs: number;
  stop(): void;
};

const run = (args: string[], cwd?: string) => {
  const r = spawnSync(GIT_BIN, args, { cwd, encoding: "utf8", env: { PATH: GIT_PATH, HOME: cwd ?? "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

/**
 * Starts the remote (port chosen by the system, or `at`: Stage 3.5e, an e2e module's port fixed at its load for the
 * fragment server's PIAYN_PUSH_REMOTE). `token`: the password it takes (default FAKE_GH_TOKEN); null (Stage 10.9o: the
 * update's fake GitHub, a public repository): anonymous reads, no Authorization asked for (a request that carries one
 * is still recorded).
 */
export function gitHttpRemote(root: string, token: string | null = FAKE_GH_TOKEN, at = 0): GitHttpRemote {
  if (!HTTP_BACKEND) throw new Error("git-http-backend is not installed");
  mkdirSync(root, { recursive: true });
  const want = token === null ? null : `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  const requests: GitHttpRemote["requests"] = [];
  const self: Partial<GitHttpRemote> = { delayMs: 0 };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: at,
    async fetch(req) {
      const url = new URL(req.url);
      const auth = req.headers.get("authorization") ?? "";
      requests.push({ method: req.method, path: url.pathname, auth });
      if (self.delayMs) await Bun.sleep(self.delayMs);
      if (want !== null && auth !== want) return new Response("no\n", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="piayn-test"' } });
      const body = new Uint8Array(await req.arrayBuffer());
      const p = Bun.spawn([HTTP_BACKEND!], {
        cwd: root,
        env: {
          PATH: GIT_PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: decodeURIComponent(url.pathname), QUERY_STRING: url.search.slice(1),
          REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers.get("content-type") ?? "", CONTENT_LENGTH: String(body.byteLength),
          ...(req.headers.get("content-encoding") ? { HTTP_CONTENT_ENCODING: req.headers.get("content-encoding")! } : {}),
          ...(req.headers.get("git-protocol") ? { GIT_PROTOCOL: req.headers.get("git-protocol")! } : {}),
          REMOTE_USER: "x-access-token", REMOTE_ADDR: "127.0.0.1", SERVER_PROTOCOL: "HTTP/1.1",
        },
        stdin: body, stdout: "pipe", stderr: "ignore",
      });
      const out = Buffer.from(await new Response(p.stdout).arrayBuffer());
      await p.exited;
      // CGI: header lines, a blank line, the body
      let end = out.indexOf("\r\n\r\n"), skip = 4;
      if (end < 0) { end = out.indexOf("\n\n"); skip = 2; }
      if (end < 0) return new Response("bad cgi answer", { status: 500 });
      const headers = new Headers();
      let status = 200;
      for (const line of out.subarray(0, end).toString("latin1").split(/\r?\n/)) {
        const i = line.indexOf(":");
        if (i <= 0) continue;
        const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
        if (/^status$/i.test(k)) status = Number(v.split(" ")[0]) || 200; else headers.append(k, v);
      }
      return new Response(out.subarray(end + skip), { status, headers });
    },
  });
  const port = server.port!;
  const path = (repo: string) => join(root, `${repo}.git`);
  return Object.assign(self, {
    port, base: `http://127.0.0.1:${port}/`, path, requests,
    repo(repo: string) {
      const dir = path(repo);
      mkdirSync(dir, { recursive: true });
      run(["init", "--bare", "--quiet", "-b", "main", dir], root);
      return dir;
    },
    stop() { server.stop(true); },
  }) as GitHttpRemote;
}

/** A plain git in a work tree (tests' own setup: the system git, no global or system config, fixed identity). */
export function gitIn(cwd: string, args: string[], env: Record<string, string> = {}): string {
  const r = spawnSync(GIT_BIN, args, {
    cwd, encoding: "utf8",
    env: { PATH: GIT_PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "A U Thor", GIT_AUTHOR_EMAIL: "author@example.com",
      GIT_COMMITTER_NAME: "C O Mitter", GIT_COMMITTER_EMAIL: "committer@example.com", GIT_AUTHOR_DATE: "1700000000 +0000", GIT_COMMITTER_DATE: "1700000000 +0000", ...env },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} (in ${cwd}): ${r.stderr}`);
  return r.stdout;
}

/**
 * (Stage 11.1c, D560) A skill repository on the remote (anonymous reads: gitHttpRemote(root, null)): `files` committed on
 * `branch` (default main) of the bare repository `repo`, from a work tree beside it (<repo>.work); each value a file's
 * text, {text, exec} (mode 100755), {link} (a symbolic link), {submodule: <commit id>} (a gitlink, no .gitmodules) or
 * null (removed). Returns the new commit's id; `tag` also tags it (pushed).
 */
export type SkillRepoFile = string | null | { text: string | Uint8Array; exec?: boolean } | { link: string } | { submodule: string };
export function commitSkillRepo(remote: GitHttpRemote, repo: string, files: Record<string, SkillRepoFile>, o: { branch?: string; tag?: string; message?: string } = {}): string {
  const bare = remote.path(repo);
  if (!existsSync(join(bare, "HEAD"))) remote.repo(repo);
  const work = bare.replace(/\.git$/, ".work");
  if (!existsSync(join(work, ".git"))) { mkdirSync(work, { recursive: true }); gitIn(work, ["init", "--quiet", "-b", o.branch ?? "main"]); }
  else gitIn(work, ["checkout", "--quiet", "-B", o.branch ?? "main"]);
  const links: [string, string][] = [];
  for (const [p, v] of Object.entries(files)) {
    const f = join(work, p);
    if (v === null) { gitIn(work, ["rm", "-r", "--quiet", "--cached", "--ignore-unmatch", "--", p]); rmSync(f, { recursive: true, force: true }); continue; }
    if (typeof v === "object" && "submodule" in v) { links.push([p, v.submodule]); continue; }
    mkdirSync(dirname(f), { recursive: true });
    rmSync(f, { force: true });
    if (typeof v === "object" && "link" in v) symlinkSync(v.link, f);
    else { writeFileSync(f, typeof v === "string" ? v : v.text); chmodSync(f, typeof v === "object" && v.exec ? 0o755 : 0o644); }
  }
  gitIn(work, ["add", "-A"]);
  for (const [p, id] of links) gitIn(work, ["update-index", "--add", "--cacheinfo", `160000,${id},${p}`]);
  gitIn(work, ["-c", "commit.gpgsign=false", ...NO_AUTO_GC, "commit", "--quiet", "--allow-empty", "-m", o.message ?? "skills"]);
  const id = gitIn(work, ["rev-parse", "HEAD"]).trim();
  gitIn(work, [...NO_AUTO_GC, "push", "--quiet", "--force", bare, `HEAD:refs/heads/${o.branch ?? "main"}`]);
  if (o.tag) { gitIn(work, ["tag", "-f", o.tag, id]); gitIn(work, [...NO_AUTO_GC, "push", "--quiet", "--force", bare, `refs/tags/${o.tag}`]); }
  return id;
}
