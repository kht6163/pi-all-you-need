/**
 * PR comment in the server (Stage 3.5b, D115; src/pr-comment.ts, src/github-write.ts): the session verb the owner's
 * card uses, the session state field, the first-time repositories (data/pr-comment.json) and their cleanup. Registered by
 * registerPrCommentRoutes with src/server.ts sessionRoute / registerState; the gh runners (githubRunners: the server's
 * read runner, PR watch's, and its one write runner) come into openAgent through the `prComment` option.
 *
 * - GET /api/sessions/<id>/pr-comment -> 200 {ok, enabled, proposals: [{id, nonce, repo, private, number, url, title,
 *   body, hash, warnings {links, mentions}, counts {links, mentions}, auto?, status, createdAt, decidedAt?, commentUrl?,
 *   error?, masked, firstRepo}]} (oldest first; masked: the body holds something the display mask changes now, so it is
 *   shown masked and cannot be posted; firstRepo: nothing was posted to that repository from this project's sessions
 *   yet, user decision 3 (A)). Never the call's key, the process id or the repository's id.
 * - POST /api/sessions/<id>/pr-comment {action: "post", id, expect} (expect: the proposal's hash, 64 hex, REQUIRED) |
 *   {action: "reject", id} (1 KB) -> 200 {ok, proposal, proposals}. Refusals {error, code, params?}: 400 bad_pr_comment,
 *   404 prc_no_such, 409 prc_off / prc_busy / prc_decided / prc_changed / prc_subagent / prc_moved {what} / prc_not_open
 *   {state} / project_unavailable / gh_unsafe_project {project} / gh_unsafe_config / gh_changed, 403 prc_no_access, 422
 *   the body's refusals (src/github-write.ts checkCommentBody: prc_secret, prc_hidden {cp}, …), 429 prc_gh_busy
 *   {retryAfter}, 503 prc_gh_missing / prc_gh_signed_out, 502 prc_gh_failed / prc_gh_refused / prc_unknown. Messages are
 *   English and fixed; gh's own words are in the server log only (masked), the body never (S3: the peer address is).
 * - Allowed in both auth modes (user decision 1 (A)): with --auth off anyone who can reach the server can approve; the
 *   switch's description says so and every decision is logged with the peer's address.
 * - The remotes: src/features/pr-watch.ts sessionRemotes (the sandboxed git in the session's folder).
 * Nothing here imports src/server.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sessionProject, SessionGone, type Agent } from "../agent.ts";
import { writeFileAtomic } from "../home.ts";
import { maskAll, maskDeep } from "../mask.ts";
import { PR_COMMENT_EXTENSION, PrCommentRefused, statusOf, type PrCommentProposal } from "../pr-comment.ts";
import { PROJECT_ID, type ProjectStore } from "../projects.ts";
import type { BranchFolder } from "./branches.ts";
import type { ExtensionSettings } from "./extensions.ts";
import { sessionRemotes } from "./pr-watch.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

/** Repositories remembered per project (the newest). */
export const PRC_REPOS_KEPT = 50;
type RepoSeen = { id: number; name: string; at: number };
type RepoFile = { v: 1; projects: Record<string, { repos: RepoSeen[] }> };

/**
 * data/pr-comment.json (600): the repositories a comment was posted to from each project's sessions (by repository id),
 * so a proposal for another one says "first time" (user decision 3 (A)). Only the owner's posts add to it (never an
 * agent's remote or PR watch). Unreadable or malformed: every repository is a first one (fail closed).
 */
export function createRepoMemory(file: string) {
  const read = (): RepoFile | undefined => {
    if (!existsSync(file)) return { v: 1, projects: {} };
    try {
      const j = JSON.parse(readFileSync(file, "utf8"));
      return j && j.v === 1 && j.projects && typeof j.projects === "object" && !Array.isArray(j.projects) ? j as RepoFile : undefined;
    } catch { return undefined; }
  };
  const reposOf = (f: RepoFile | undefined, pid: string): RepoSeen[] => {
    const r = f && Object.prototype.hasOwnProperty.call(f.projects, pid) ? f.projects[pid]?.repos : undefined;
    return Array.isArray(r) ? r.filter((x) => x && Number.isSafeInteger(x.id)) : [];
  };
  return {
    /** Whether repository `id` was posted to from project `pid`'s sessions. */
    known: (pid: string, id: number): boolean => PROJECT_ID.test(pid) && reposOf(read(), pid).some((x) => x.id === id),
    /** A post to repository {id, name} from project `pid` (a malformed file starts again). */
    add: (pid: string, repo: { id: number; name: string }, at = Date.now()): void => {
      if (!PROJECT_ID.test(pid)) return;
      const f = read() ?? { v: 1, projects: {} };
      const repos = [{ id: repo.id, name: repo.name, at }, ...reposOf(f, pid).filter((x) => x.id !== repo.id)].slice(0, PRC_REPOS_KEPT);
      f.projects[pid] = { repos };
      writeFileAtomic(file, `${JSON.stringify(f)}\n`);
    },
    /** A removed project's entry goes. */
    removeProject: (pid: string): boolean => {
      const f = read();
      if (!f || !Object.prototype.hasOwnProperty.call(f.projects, pid)) return false;
      delete f.projects[pid];
      writeFileAtomic(file, `${JSON.stringify(f)}\n`);
      return true;
    },
  };
}

export type PrCommentRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** The switches (Settings > Extensions): GET answers whether "pr-comment" is on. */
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** src/server.ts folderOf: the session's project sandbox and folder (its worktree, else the root). */
  folderOf: (conv: any) => Promise<BranchFolder>;
  projects: Pick<ProjectStore, "onRemoved">;
  /** $PIAYN_HOME/data (data/pr-comment.json). */
  dataDir: string;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

/** A proposal as the page gets it (no key, process or repository id; masked by the caller). */
export function proposalView(p: PrCommentProposal, firstRepo: boolean) {
  const masked = maskAll(p.body) !== p.body;
  return {
    id: p.id, nonce: p.nonce, repo: p.repo, private: p.private === true, number: p.number, url: p.url, title: p.title, body: p.body, hash: p.hash,
    warnings: p.warnings, counts: p.counts, ...(p.auto ? { auto: p.auto } : {}), status: statusOf(p), createdAt: p.createdAt,
    ...(p.decidedAt !== undefined ? { decidedAt: p.decidedAt } : {}), ...(p.commentUrl ? { commentUrl: p.commentUrl } : {}),
    ...(p.error ? { error: p.error, ...(p.errorParams && typeof p.errorParams === "object" ? { errorParams: p.errorParams } : {}) } : statusOf(p) === "unknown" ? { error: "prc_unknown" } : {}), masked, firstRepo,
  };
}

export function registerPrCommentRoutes({ sessionRoute, json, log, agent, extensions, folderOf, projects, dataDir, registerState, refreshState }: PrCommentRouteDeps): void {
  const pc = agent.prComment;
  if (!pc) return;
  // /state and the SSE state (order 78, hub): {prComments: {pending, rev}} while the session has proposals (none: the key
  // is absent); rev changes with every change, so the card fetches the proposals again
  registerState("prComments", { order: 78, hub: true, load: (conv) => pc.field(String(conv.id)) });
  const pushed = (cid: string) => { void refreshState(String(Number(cid)), "prComments").catch(() => {}); };
  pc.attach({ remotes: sessionRemotes(agent, folderOf), onChange: pushed });

  const repos = createRepoMemory(join(dataDir, "pr-comment.json"));
  // a removed project's repositories go with it
  projects.onRemoved((pid) => { try { if (repos.removeProject(pid)) log(`project ${pid}: its PR comment repositories were forgotten`); } catch {} });
  const enabled = () => extensions.isEnabled(PR_COMMENT_EXTENSION);
  const answer = async (conv: any, extra: Record<string, unknown> = {}) => {
    const pid = await sessionProject(agent, conv).catch(() => "");
    const ps = await pc.list(String(conv.id));
    return maskDeep({ ok: true, enabled: enabled(), ...extra, proposals: ps.map((p) => proposalView(p, !repos.known(pid, p.repoId))) });
  };

  // PR comment (Stage 3.5b): see the header.
  sessionRoute("pr-comment", {}, async ({ req, srv, len, smallJson, conv, id, gone }) => {
    if (req.method === "GET") return json(200, await answer(conv));
    if (req.method !== "POST") return undefined;
    if (len > 1024) return json(413, { error: "request too large" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const bad = () => json(400, { error: 'send {action: "post", id, expect} (expect: the proposal\'s hash) or {action: "reject", id}', code: "bad_pr_comment" });
    if (!body || typeof body !== "object" || Array.isArray(body) || !Number.isSafeInteger(body.id) || body.id < 1) return bad();
    if (body.action === "post" && !(typeof body.expect === "string" && /^[0-9a-f]{64}$/.test(body.expect))) return bad();
    if (body.action !== "post" && body.action !== "reject") return bad();
    const peer = srv.requestIP(req)?.address ?? "?";
    try {
      if (body.action === "reject") {
        const p = await pc.reject(conv, { id: body.id, peer });
        return json(200, await answer(conv, { proposal: proposalView(p, false) }));
      }
      const p = await pc.post(conv, { id: body.id, expect: body.expect, peer });
      // (the owner posted there: this project's sessions know that repository from now on)
      const pid = await sessionProject(agent, conv).catch(() => "");
      try { repos.add(pid, { id: p.repoId, name: p.repo }); } catch (e) { log(`session ${id}: data/pr-comment.json could not be written: ${maskAll(String((e as any)?.message ?? e)).slice(0, 200)}`); }
      return json(200, await answer(conv, { proposal: proposalView(p, false) }));
    } catch (e) {
      if (e instanceof SessionGone || (e instanceof PrCommentRefused && e.code === "prc_gone")) return gone();
      if (!(e instanceof PrCommentRefused)) throw e;
      return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: maskDeep(e.params) } : {}) });
    }
  });
}
