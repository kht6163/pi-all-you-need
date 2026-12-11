/**
 * PR create in the server (Stage 9.9f, D477-D478; the flow is src/pr-create.ts): the session verb the Changes view's
 * sheet uses, the first-time repositories (data/pr-create.json) and their cleanup. Registered by registerPrCreateRoutes
 * with src/server.ts sessionRoute; the gh runners are the server's one set (src/features/pr-watch.ts githubRunners: one
 * budget, one write runner with PR comment), the push record is push's (src/push.ts Push.pushed).
 *
 * - GET /api/sessions/<id>/pr -> 200 {ok, enabled} while the switch "pr-create" is off; on: {ok, enabled, branch?, head?,
 *   pushed?: {repo, sha, at}, ahead, unavailable?: subagent | remote | detached | not_git} (the folder's git only: no gh).
 * - POST {action: "preview", title?, body?, draft?} -> 200 {existing: {number, url}} (an open PR of that head is there:
 *   nothing to make) | {preview: {token, hash, repo, private, base, head, sha, pushedAt, title, body, draft, warnings
 *   {links}, firstRepo, watchable}}.
 * - POST {action: "create", token, expect} -> 200 {ok, pr: {number, url, draft, headSha}, headMoved?} | {existing}.
 * - Refusals {error, code, params?} (src/pr-create.ts): 400 bad_pr; 403 pr_no_access; 404 pr_no_remote; 409 pr_off /
 *   pr_subagent / pr_remote_unsupported / pr_detached / pr_not_git / pr_not_pushed / pr_push_first {sha7} / pr_host
 *   {host} / pr_moved {what} / pr_default_branch {branch} / pr_archived / pr_expired / pr_changed / pr_refused /
 *   gh_unsafe_config / gh_changed / project_unavailable (PiP); 422 pr_title_* / pr_body_* (PR comment's params); 429
 *   pr_busy / pr_gh_busy {retryAfter}; 503 pr_gh_missing / pr_gh_signed_out; 502 pr_gh_failed / pr_unknown
 *   {compareUrl}. English and fixed; gh's own words only in the server log (masked), the title and body never.
 * - Both auth modes (as push and PR comment): with --auth off anyone who can reach the server can create a pull request
 *   under the owner's GitHub account; the switch's description says so and each create is logged with the peer.
 * The answers are maskDeep'd. Nothing here imports src/server.ts.
 */
import { join } from "node:path";
import { context, getSession, SessionGone, SessionMeta, type Agent } from "../agent.ts";
import type { Gh } from "../github.ts";
import type { GhWrite } from "../github-write.ts";
import { errLine, maskDeep } from "../mask.ts";
import { createPrCreate, notePrCreate, PR_CREATE_BODY_MAX, PR_CREATE_EXTENSION, PrCreateRefused } from "../pr-create.ts";
import { PR_WATCH_EXTENSION } from "../pr-watch.ts";
import { git } from "../project-runner.ts";
import type { ProjectStore } from "../projects.ts";
import type { Push } from "../push.ts";
import { isJsonObject, Refusal, refusalReply, refuse } from "../refusal.ts";
import { SshError } from "../ssh/errors.ts";
import type { BranchFolder } from "./branches.ts";
import type { ExtensionSettings } from "./extensions.ts";
import { createRepoMemory } from "./pr-comment.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

export type PrCreateRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** src/server.ts folderOf (PiP's: project_unavailable). */
  folderOf: (conv: any) => Promise<BranchFolder>;
  projects: Pick<ProjectStore, "onRemoved">;
  /** $PIAYN_HOME/data (data/pr-create.json). */
  dataDir: string;
  /** The server's gh runners (githubRunners). */
  gh: { gh: Gh; ghWrite: GhWrite };
  /** Push (registerPushRoutes' answer): what piayn pushed. */
  push: Pick<Push, "pushed">;
};

export function registerPrCreateRoutes({ sessionRoute, json, log, agent, codedError, extensions, folderOf, projects, dataDir, gh, push }: PrCreateRouteDeps): void {
  const repos = createRepoMemory(join(dataDir, "pr-create.json"));
  projects.onRemoved((pid) => { try { if (repos.removeProject(pid)) log(`project ${pid}: its pull request repositories were forgotten`); } catch {} });
  const pc = createPrCreate({
    enabled: () => extensions.isEnabled(PR_CREATE_EXTENSION),
    watchable: () => extensions.isEnabled(PR_WATCH_EXTENSION),
    gh: gh.gh, ghWrite: gh.ghWrite,
    pushed: (pid, branch) => push.pushed(pid, branch),
    repos,
    log,
    session: async (sid) => {
      const conv = await getSession(agent, sid);
      if (!conv) throw new SessionGone();
      const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
      if (!meta?.createdAt || meta.deletedAt) throw new SessionGone();
      const sub = !!meta.parent;
      // (a subagent's folder is its parent's: not read; PiP's folderOf throws project_unavailable)
      const f = sub ? undefined : await folderOf(conv);
      return {
        pid: f?.pid ?? "", sub, remote: !!f?.runner.remote, title: typeof meta.title === "string" ? meta.title : "",
        git: async (args) => {
          if (!f) return { code: 1, stdout: "" };
          const r = await git(f.runner, f.cwd, args, { env: { GIT_NO_LAZY_FETCH: "1" }, net: false, timeoutMs: 10_000, maxBytes: 4096 });
          return { code: r.code, stdout: r.stdout };
        },
        note: (d) => notePrCreate(conv, d),
      };
    },
  });

  // PR create (Stage 9.9f): see the header.
  sessionRoute("pr", {}, async ({ req, srv, len, smallJson, conv, id, gone }) => {
    if (req.method !== "GET" && req.method !== "POST") return undefined;
    const cid = String(conv.id);
    try {
      if (req.method === "GET") return json(200, maskDeep(await pc.info(cid)));
      if (len > PR_CREATE_BODY_MAX) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(PR_CREATE_BODY_MAX);
      if (error) return error;
      if (!isJsonObject(body) || (body.action !== "preview" && body.action !== "create")) return json(...refusalReply(refuse(Refusal, "bad_pr", "send {action: \"preview\", title?, body?, draft?} or {action: \"create\", token, expect}", { status: 400 }), "none"));
      const peer = srv.requestIP(req)?.address ?? "?";
      return json(200, maskDeep(body.action === "preview" ? await pc.preview(cid, body) : await pc.create(cid, body, { peer })));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      if (e instanceof PrCreateRefused) return json(...refusalReply(e, "all"));
      if (e instanceof SshError) return json(e.status, maskDeep(e.body()));
      if ((e as any)?.status !== undefined) return codedError(e);
      log(`session ${id}: pull request failed: ${errLine(e)}`);
      return json(...refusalReply(refuse(Refusal, "pr_gh_failed", "the pull request failed (see the server log)", { status: 502 }), "none"));
    }
  });
}
