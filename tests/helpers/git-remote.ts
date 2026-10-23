// A GitHub stand-in for push's tests (Stage 3.5d, D116; design push.md §8.2): git's own smart-HTTP server
// (git-http-backend, a CGI program) behind an in-process Bun.serve on 127.0.0.1, serving bare repositories under a test
// folder at http://127.0.0.1:<port>/<owner>/<name>.git. The host git under test never opens those repositories (the
// backend is this test process's child), and nothing reaches the network. Every request must carry
// `Authorization: Basic base64("x-access-token:<token>")` (the token tests/fixtures/fake-gh's `auth git-credential get`
// answers): anything else is a 401 asking for Basic, so the credential helper is the only way in. What each request
// carried is kept (`requests`): its method, path and Authorization header.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** git's helpers folder (`git --exec-path`) and its smart-HTTP CGI program there (undefined: none on this machine). */
export const GIT_EXEC_PATH = (() => { try { return spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim(); } catch { return ""; } })();
export const HTTP_BACKEND = GIT_EXEC_PATH && existsSync(join(GIT_EXEC_PATH, "git-http-backend")) ? join(GIT_EXEC_PATH, "git-http-backend") : undefined;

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
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: cwd ?? "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

/**
 * Starts the remote (port chosen by the system, or `at`: Stage 3.5e, an e2e module's port fixed at its load for the
 * fragment server's PIAYN_PUSH_REMOTE). `token`: the password it takes (default FAKE_GH_TOKEN).
 */
export function gitHttpRemote(root: string, token = FAKE_GH_TOKEN, at = 0): GitHttpRemote {
  if (!HTTP_BACKEND) throw new Error("git-http-backend is not installed");
  mkdirSync(root, { recursive: true });
  const want = `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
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
      if (auth !== want) return new Response("no\n", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="piayn-test"' } });
      const body = new Uint8Array(await req.arrayBuffer());
      const p = Bun.spawn([HTTP_BACKEND!], {
        cwd: root,
        env: {
          PATH: "/usr/bin:/bin", HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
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
  const r = spawnSync("git", args, {
    cwd, encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "A U Thor", GIT_AUTHOR_EMAIL: "author@example.com",
      GIT_COMMITTER_NAME: "C O Mitter", GIT_COMMITTER_EMAIL: "committer@example.com", GIT_AUTHOR_DATE: "1700000000 +0000", GIT_COMMITTER_DATE: "1700000000 +0000", ...env },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} (in ${cwd}): ${r.stderr}`);
  return r.stdout;
}
