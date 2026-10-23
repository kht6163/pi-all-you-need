/**
 * PR watch in the server (Stage 3.3j, src/pr-watch.ts, src/github.ts; D100, D101): the host's gh runner, the session
 * folder's remotes, the session route, the state field and the deletes. Registered by registerPrWatchRoutes with
 * src/server.ts sessionRoute / registerState; the gh runner (githubRunners, the server's one, Stage 3.5a) and the
 * timings come into openAgent through prWatchOptions.
 *
 * Stage 3.4k (D108): a session watches several PRs (up to MAX_PER_SESSION at once); a watch's `id` is its task id.
 * - GET /api/sessions/<id>/watch -> 200 {enabled, maxSent, maxPerSession, prWatches?, prWatchRefused?} (maxSent: the
 *   messages a watch sends at most; maxPerSession: the watches a session runs at most; prWatchRefused "prw_subagent":
 *   the session works for another one and cannot watch). With a watch id after it: 405.
 * - POST /api/sessions/<id>/watch {pr?} (1 KB): `pr` empty (the PR of the folder's branch), a number (`12`, `#12`),
 *   `o/n#12`, `host/o/n#12` or the PR's address -> 201 {ok, id, prWatches} (200 when it watched that PR already: that
 *   watch's id); another PR is another watch. With a watch id after it: 405.
 * - DELETE /api/sessions/<id>/watch/<watch id> -> 200 {ok, stopped, prWatches?}: that watch, if it runs, is stopped (a
 *   note says so), an ended one is dismissed; an unknown id: {stopped: false}. DELETE /api/sessions/<id>/watch (no id):
 *   the session's only watch; none: {stopped: false}; several: 409 prw_which {numbers: "#7, #8"}.
 * Refusals {error, code, params?}: 409 prw_off / prw_subagent / prw_session_full {max} / prw_which {numbers} /
 * prw_ambiguous / prw_not_open
 * {state} / prw_too_many {max} / project_unavailable {reason: "project_removed"} (PiP's conversation, Stage 3.3l) /
 * gh_unsafe_project {project} (a registered project holds what gh depends on: no gh is run, Stage 3.4z) / gh_unsafe_config
 * (gh's config sets http_unix_socket) / gh_changed (gh's binary changed since the server started), 400 prw_bad_pr / prw_not_session_repo, 404 prw_no_remote / prw_no_pr, 403
 * prw_no_access / prw_host_signed_out {host} (Stage 3.4j), 503 prw_gh_missing / prw_gh_signed_out / prw_gh_busy / prw_unavailable, 502 prw_gh_failed. Messages
 * are English, fixed and masked; no gh output is in any answer (what gh said on a failure goes to the server log, one
 * masked line; a prw_gh_busy refusal is logged with the session id and its reason only, Stage 3.3n). Nothing a PR says
 * is logged (only ids, numbers and outcomes). The state's `note` (why a watch waits or
 * ended) may hold gh's last error line, masked.
 * - State (/state and the SSE state, order 86, hub; Stage 3.4k: key prWatches, was prWatch): {prWatches: [{id, key,
 *   repo, number, url, title, branch, status, by, sent, max, errors, next, createdAt, checks?, note?, unchecked?, ignored?,
 *   lastAt?, endedAt?, host?}, …]} (oldest first) while the session has a watch (watching or ended, until dismissed; at
 *   most 5 ended kept); pushed again whenever a task changes one. {prWatchRefused: "prw_subagent"} for a session that
 *   works for another one (meta.parent of any kind): the page offers no watch there.
 * - The remotes: `git remote get-url upstream|origin` and `git rev-parse --abbrev-ref HEAD` with the SANDBOXED git in
 *   the session's folder (its worktree, else the project root): the repository's config is the agent's to write, so it
 *   is never read by a host process. Only github.com remotes count, or remotes on a GitHub Enterprise host (src/github.ts
 *   parseRemote; Stage 3.4j, D107): the gh runner's gate refuses a host the server's gh has no stored login for (403
 *   prw_host_signed_out {host}).
 * - A deleted session's watches end (their tasks aborted; each task also sees the delete at its next look).
 * Nothing here imports src/server.ts.
 */
import { join } from "node:path";
import { context, getSession, onSessionDeleted, SessionGone, type Agent } from "../agent.ts";
import { createGhChecks, createGhRunner, ghPath, isBranch, parseRemote, refName } from "../github.ts";
import { createGhWriteRunner, type GhWrite } from "../github-write.ts";
import { maskAll } from "../mask.ts";
import { git } from "../project-sandbox.ts";
import { MAX_PER_SESSION, MAX_SENT, PR_WATCH_EXTENSION, PrWatchRefused, refusalOf, shortTiming, type PrWatchTiming, type SessionRemotes } from "../pr-watch.ts";
import type { BranchFolder } from "./branches.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import type { Gh, GhChecks, GuardedProject } from "../github.ts";

/**
 * The server's gh (Stage 3.5a, D115; src/server.ts makes them once): ONE set of checks (createGhChecks: the
 * unsafe-project guard, gh's pinned file, gh's config; refused while a registered project holds $PIAYN_HOME, gh's
 * config or the like, Stage 3.4z) and ONE read runner on it (600 calls an hour, two at a time, the Enterprise host gate)
 * for PR watch, PR comment (Stage 3.5b) and push (Stage 3.5d-e): a latch, a budget and a gate are the server's, never
 * one feature's. Stage 3.5b: and ONE write runner (src/github-write.ts: PR comment's posts, 20 an hour, one at a time). gh is found once now (PIAYN_GH or gh on the server's PATH) and runs in $PIAYN_HOME/data/run/gh.
 */
export function githubRunners(o: { runDir: string; log: Log; home: string; projects: () => readonly GuardedProject[] }): { checks: GhChecks; gh: Gh; ghWrite: GhWrite } {
  const base = { path: ghPath(), cwd: join(o.runDir, "gh"), home: o.home, projects: o.projects, log: (l: string) => o.log(l) };
  const checks = createGhChecks(base);
  // (Stage 3.5b: the one write runner, PR comment's, on the same checks and the same gh, folder and environment)
  return { checks, gh: createGhRunner({ ...base, checks }), ghWrite: createGhWriteRunner({ ...base, checks }) };
}

/**
 * openAgent's `prWatch` option (src/server.ts): the server's gh read runner (githubRunners) and, with PIAYN_PRWATCH_MS
 * (tests), every wait that long.
 */
export function prWatchOptions(o: { gh: Gh }): { gh: Gh; timing?: Partial<PrWatchTiming> } {
  const ms = Number(process.env.PIAYN_PRWATCH_MS);
  return { gh: o.gh, ...(ms > 0 ? { timing: shortTiming(ms) } : {}) };
}

/**
 * The session folder's GitHub remotes (github.com or an Enterprise host) and branch, read with the sandboxed git in the
 * session's folder (never a host git: the repository's config is the agent's to write). Stage 3.5a: out of
 * registerPrWatchRoutes, for PR comment's routes too (import it from the route side only: src/pr-comment.ts importing
 * this file would be a cycle through ../agent.ts).
 */
export function sessionRemotes(agent: Agent, folderOf: (conv: any) => Promise<BranchFolder>): (cid: string) => Promise<SessionRemotes> {
  return async (cid) => {
    const conv = await getSession(agent, cid);
    if (!conv) return { remotes: [] };
    const f = await folderOf(conv);
    const read = async (args: string[]) => {
      const r = await git(f.sb, f.cwd, args, { timeoutMs: 10_000, maxBytes: 4096 });
      return r.code === 0 ? (r.stdout.split("\n")[0] ?? "").trim() : "";
    };
    const out: SessionRemotes["remotes"] = [];
    for (const name of ["upstream", "origin"]) {
      const ref = parseRemote(await read(["remote", "get-url", name]));
      if (ref) out.push({ name, repo: ref.repo, ...(ref.host ? { host: ref.host } : {}) });
    }
    const branch = out.length ? await read(["rev-parse", "--abbrev-ref", "HEAD"]) : "";
    return { remotes: out, ...(isBranch(branch) && branch !== "HEAD" ? { branch } : {}) };
  };
}

export type PrWatchRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** The switches (Settings > Extensions): GET answers whether "pr-watch" is on. */
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** src/server.ts folderOf: the session's project sandbox and folder (its worktree, else the root). */
  folderOf: (conv: any) => Promise<BranchFolder>;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

export function registerPrWatchRoutes({ sessionRoute, json, log, agent, extensions, folderOf, registerState, refreshState }: PrWatchRouteDeps): void {
  const pw = agent.prWatch;
  if (!pw) return;
  registerState("prWatches", { order: 86, hub: true, load: (conv) => pw.view(String(conv.id)) });

  const remotes = sessionRemotes(agent, folderOf);
  pw.attach({ remotes, onChange: (cid) => { void refreshState(String(Number(cid)), "prWatches").catch(() => {}); } });

  // a deleted session's watches end (each task also finds the delete at its next look)
  onSessionDeleted(async (cid) => { void pw.stopAll(cid).catch(() => {}); });

  const refused = (e: unknown): Response => {
    if (e instanceof SessionGone) throw e;
    const r = refusalOf(e);
    if (!(e instanceof PrWatchRefused)) log(`PR watch: ${maskAll(String((e as any)?.message ?? e)).slice(0, 200)}`);
    return json(r.status, { error: maskAll(r.message), code: r.code, ...(r.params ? { params: r.params } : {}) });
  };
  const enabled = () => extensions.isEnabled(PR_WATCH_EXTENSION);

  // PR watch (Stage 3.3j; 3.4k: a watch's id after it, for DELETE): see the header.
  sessionRoute("watch", { sub: /^[1-9]\d{0,15}$/ }, async ({ req, len, smallJson, conv, id, sub, gone }) => {
    const cid = String(conv.id);
    const commit = (fn: (tx: any) => unknown) => conv.commit(fn, context);
    if (req.method === "GET" && sub === undefined) return json(200, { ok: true, enabled: enabled(), maxSent: MAX_SENT, maxPerSession: MAX_PER_SESSION, ...await pw.view(cid) });
    if (req.method === "POST" && sub === undefined) {
      if (len > 1024) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(1024);
      if (error) return error;
      if (body === null || typeof body !== "object" || Array.isArray(body) || (body.pr !== undefined && (typeof body.pr !== "string" || body.pr.length > 300))) {
        return json(400, { error: "send {pr?}: a PR's number, o/n#12 or its address", code: "prw_bad_pr" });
      }
      try {
        const r = await pw.start(cid, { pr: body.pr, by: "user" }, commit);
        return json(r.created ? 201 : 200, { ok: true, id: r.watch.taskId, ...await pw.view(cid) });
      } catch (e) {
        if (e instanceof PrWatchRefused && e.code === "prw_gone") return gone();
        return refused(e);
      }
    }
    if (req.method === "DELETE") {
      if (len > 1024) return json(413, { error: "request too large" });
      let r: Awaited<ReturnType<typeof pw.stop>>;
      try { r = await pw.stop(cid, sub === undefined ? {} : { id: Number(sub) }, commit); } catch (e) { return refused(e); }
      if (r.watch && !r.stopped) log(`session ${id}: PR watch ${refName(r.watch)}#${r.watch.number} dismissed`);
      return json(200, { ok: true, stopped: r.stopped, ...await pw.view(cid) });
    }
  });
}
