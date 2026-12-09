// (Stage 10.9o, D548) A GitHub stand-in for the update check: an in-process Bun.serve on 127.0.0.1 answering
//   GET /repos/<owner>/<name>/releases           -> `releases` (what the test set: an array, or anything else)
//   GET /repos/<owner>/<name>/git/ref/tags/<tag> -> {ref, object: {sha, type}} from `tagRefs` (404 when not set)
//   /git/<owner>/<name>.git/...                  -> (Stage 10.9o, D549, with `git`) that anonymous git-http-backend's
//                                                   <owner>/<name>.git (tests/helpers/git-remote.ts gitHttpRemote(root, null))
// A test server reaches it when PIAYN_UPDATE_SOURCE is set to its `source` (http://127.0.0.1:<port>/<owner>/<name>, taken on
// a stub server only — src/update.ts updateSource). `answer` may take a request first (a status, a redirect, a delay, a size bomb, rate
// limit headers). Every request is kept (`requests`: method, path with its query, user-agent, whether it carried an
// Authorization header or a cookie). Nothing reaches the network; the real GitHub API is never asked.

export type FakeRequest = { method: string; path: string; ua: string; auth: boolean; cookie: boolean };
export type FakeGithub = {
  port: number;
  /** http://127.0.0.1:<port> */
  origin: string;
  /** "owner/name" */
  repo: string;
  /** PIAYN_UPDATE_SOURCE's value for this fake: `http://127.0.0.1:<port>/<owner>/<name>`. */
  source: string;
  /** What GET .../releases answers (JSON). */
  releases: unknown;
  /** tag -> its ref's object (GET .../git/ref/tags/<tag>). */
  tagRefs: Map<string, { sha: string; type: "tag" | "commit" }>;
  /** Takes a request before the routes above (undefined: not taken). */
  answer?: (req: Request, url: URL) => Response | Promise<Response> | undefined;
  requests: FakeRequest[];
  /** The requests to .../releases so far. */
  releaseGets(): number;
  stop(): void;
};

/** A release as GitHub's list spells it (with the fields piayn drops: html_url, author, assets, target_commitish). */
export function ghRelease(tag: string, body = `notes of ${tag}`, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    url: `https://api.github.com/repos/x/y/releases/1`, html_url: `https://evil.example/${tag}`, id: 1, tag_name: tag, target_commitish: "main",
    name: `piayn ${tag.slice(1)}`, draft: false, prerelease: false, created_at: "2026-12-09T00:00:00Z", published_at: "2026-12-09T01:02:03Z",
    author: { login: "someone", id: 2 }, assets: [{ name: "x", browser_download_url: "https://evil.example/x" }], body, ...extra,
  };
}

/** `port`: a fixed one (an e2e module names it in the fragment server's env at load, before the fake starts); else any free one. */
export function fakeGithub(o: { repo?: string; releases?: unknown; git?: { base: string }; port?: number } = {}): FakeGithub {
  const repo = o.repo ?? "piayn-test/piayn";
  const requests: FakeRequest[] = [];
  const self = { releases: o.releases ?? [], tagRefs: new Map(), requests } as unknown as FakeGithub;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: o.port ?? 0,
    async fetch(req) {
      const url = new URL(req.url);
      requests.push({ method: req.method, path: url.pathname + url.search, ua: req.headers.get("user-agent") ?? "", auth: req.headers.has("authorization"), cookie: req.headers.has("cookie") });
      const taken = await self.answer?.(req, url);
      if (taken) return taken;
      if (o.git && url.pathname.startsWith(`/git/${repo}.git/`)) {
        // the smart-HTTP requests passed on as they came (the body may be gzip: its header goes along)
        const headers = new Headers();
        for (const k of ["content-type", "content-encoding", "git-protocol", "accept"]) { const v = req.headers.get(k); if (v) headers.set(k, v); }
        const body = req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(await req.arrayBuffer());
        const r = await fetch(`${o.git.base}${url.pathname.slice("/git/".length)}${url.search}`, { method: req.method, headers, body, redirect: "manual" });
        return new Response(await r.arrayBuffer(), { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "application/octet-stream", "cache-control": "no-cache" } });
      }
      if (req.method !== "GET") return new Response("no", { status: 405 });
      if (url.pathname === `/repos/${repo}/releases`) return Response.json(self.releases);
      const m = new RegExp(`^/repos/${repo.replace(/[.]/g, "\\.")}/git/ref/tags/(.+)$`).exec(url.pathname);
      if (m) {
        const tag = decodeURIComponent(m[1]!);
        const ref = self.tagRefs.get(tag);
        return ref ? Response.json({ ref: `refs/tags/${tag}`, node_id: "x", url: "https://evil.example/ref", object: { ...ref, url: "https://evil.example/obj" } }) : Response.json({ message: "Not Found" }, { status: 404 });
      }
      return Response.json({ message: "Not Found" }, { status: 404 });
    },
  });
  const port = server.port!;
  return Object.assign(self, {
    port, origin: `http://127.0.0.1:${port}`, repo, source: `http://127.0.0.1:${port}/${repo}`,
    releaseGets: () => requests.filter((r) => r.path.startsWith(`/repos/${repo}/releases`)).length,
    stop() { server.stop(true); },
  });
}
