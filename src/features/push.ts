/**
 * Push in the server (Stage 3.5e, D116; src/push.ts and src/git-host.ts are the flow and the host git, Stage 3.5d;
 * design push.md §5): the switch, the session verb the owner's dialog uses, the host git made once, the start sweep and
 * a removed project's cleanup. Registered by registerPushRoutes with src/server.ts sessionRoute; the gh checks and the
 * read runner are the server's one set (src/features/pr-watch.ts githubRunners: one budget and one guard with PR watch
 * and PR comment).
 *
 * - GET /api/sessions/<id>/push -> 200 {ok, enabled, refused?: "push_subagent"} (the dialog's first look: no git, no gh;
 *   the remotes come with a preview's answer).
 * - POST /api/sessions/<id>/push {action: "preview", remote?} | {action: "preview", token, retype} (a first or changed
 *   target typed again) | {action: "push", token, sha, acks?, retype?} | {action: "cancel", token} (2 KB) -> 200 the
 *   answer of src/push.ts request (preview: {preview: {stage: "target" | "ready", token, …}}; push: {ok, pushed: {repo,
 *   branch, sha, newBranch, compareUrl}}; cancel: {ok, cancelled}). A preview and a push may take minutes (the first
 *   fetch of a large repository): their requests have no idle timeout (srv.timeout(req, 0), review B3), and the
 *   request's signal is the flow's: a dropped connection (the dialog's Cancel aborts its fetch) kills the host git's
 *   group and the jail at once. The peer's address goes into the push's log line (user decision 2).
 * - Refusals {error, code, params?}: src/push.ts / src/git-host.ts PushError (push_*, gh_unsafe_project {project},
 *   gh_unsafe_config, gh_changed, project_unavailable), English and fixed; nothing git or gh said (the server log has it,
 *   masked, one line). Anything else is logged (masked) and answered 502 push_failed.
 * - The switch "push" (order 37, off by default: user decision 1 A): its description warns that with --auth off anyone
 *   who can reach the server can push under the owner's GitHub account (user decision 2).
 * - PIAYN_PUSH_REMOTE (tests only): `http://127.0.0.1:<port>/` replaces GitHub (src/git-host.ts gitRemote: the URL, the
 *   protocol and the credential helper's scope together); said in the log at start. Any other value: push runs no git
 *   at all (push_git_missing) and the log says why. Never a `file:` remote (it would run the receiver's hooks here).
 * Nothing here imports src/server.ts.
 */
import { context, getSession, sessionOccupied, SessionGone, SessionMeta, type Agent } from "../agent.ts";
import { createGitHost, gitRemote, PushError, type GitRemote } from "../git-host.ts";
import type { Gh, GhChecks } from "../github.ts";
import { maskAll, maskDeep } from "../mask.ts";
import { createPush, type Push } from "../push.ts";
import type { ProjectStore } from "../projects.ts";
import { SshError } from "../ssh/errors.ts";
import type { BranchFolder } from "./branches.ts";
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";

/** The switch (Settings > Extensions; off by default, user decision 1 A). */
export const PUSH_EXTENSION = "push";
registerExtension(PUSH_EXTENSION, { order: 37, default: false });

/** The most a POST body may be. */
const BODY_MAX = 2048;

export type PushRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** The switches (Settings > Extensions): push runs only while "push" is on. */
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** src/server.ts folderOf: the session's project sandbox and folder (its worktree, else the root; PiP's: project_unavailable). */
  folderOf: (conv: any) => Promise<BranchFolder>;
  projects: Pick<ProjectStore, "onRemoved" | "knownIds" | "list"> & { readonly unreadable: boolean };
  /** The server's gh (githubRunners): its checks (the guard, gh's pin and config) and its read runner. */
  gh: { checks: GhChecks; gh: Gh };
  /** $PIAYN_HOME, its data folder and its run folder. */
  paths: { root: string; data: string; run: string };
  /** The server's environment (default process.env): PIAYN_PUSH_REMOTE. */
  env?: Record<string, string | undefined>;
};

/** The remote PIAYN_PUSH_REMOTE names (undefined: GitHub), or the reason it is refused. */
function remoteFrom(value: string | undefined): { remote: GitRemote } | { refused: string } {
  try { return { remote: gitRemote(value) }; } catch (e) { return { refused: (e as Error).message }; }
}

export function registerPushRoutes({ sessionRoute, json, log, agent, extensions, folderOf, projects, gh, paths, env = process.env }: PushRouteDeps): Push {
  const r = remoteFrom(env.PIAYN_PUSH_REMOTE);
  if ("refused" in r) log(`push: PIAYN_PUSH_REMOTE refused (${maskAll(r.refused)}): push runs no git`);
  else if (env.PIAYN_PUSH_REMOTE) log(`push: pushes go to ${r.remote.base} (tests only: PIAYN_PUSH_REMOTE) instead of GitHub`);
  const gitHost = createGitHost({
    home: paths.root, dataDir: paths.data, runDir: paths.run, projects: () => projects.list(), checks: gh.checks, env, log,
    ...("refused" in r ? { git: null } : { remote: r.remote }),
  });
  const conversation = async (sid: string) => {
    const conv = await getSession(agent, sid);
    if (!conv) throw new SessionGone();
    return conv;
  };
  const push = createPush({
    enabled: () => extensions.isEnabled(PUSH_EXTENSION),
    gitHost,
    gh: gh.gh,
    dataDir: paths.data,
    log,
    session: async (sid) => {
      const conv = await conversation(sid);
      const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context);
      return { sub: !!meta?.parent, occupied: () => sessionOccupied(conv), conv };
    },
    folderOf: async (sid) => {
      const f = await folderOf(await conversation(sid));
      // an SSH remote project (Stage 3.9e, §8, Q6): push is off (its bundle would be written by the host's run)
      if (f.sb.remote) throw new SshError("remote_unsupported", "push is not available for a project on an SSH host", { feature: "push" });
      return { pid: f.pid, sb: f.sb, cwd: f.cwd };
    },
  });
  // at start: data/push/tmp and data/push/home emptied, mirrors of projects that are gone removed (never when the
  // project list could not be read: src/push.ts sweep); a removed project's mirrors and record go with it
  try { push.sweep(new Set(projects.knownIds()), projects.unreadable); } catch (e) { log(`push: the start sweep failed: ${maskAll(String((e as Error)?.message ?? e)).slice(0, 200)}`); }
  projects.onRemoved((pid) => { try { push.projectRemoved(pid); } catch {} });

  const refusal = (e: PushError) => json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: maskDeep(e.params) } : {}) });

  // Push (Stage 3.5e): see the header.
  sessionRoute("push", {}, async ({ req, srv, len, smallJson, conv, id, gone }) => {
    const cid = String(conv.id);
    if (req.method === "GET") {
      const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
      return json(200, { ok: true, enabled: extensions.isEnabled(PUSH_EXTENSION), ...(meta?.parent ? { refused: "push_subagent" } : {}) });
    }
    if (req.method !== "POST") return undefined;
    if (len > BODY_MAX) return json(413, { error: "request too large" });
    const { body, error } = await smallJson(BODY_MAX);
    if (error) return error;
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "bad push request", code: "bad_push" });
    // a preview's first fetch or a push may take minutes: no idle timeout; a dropped request stops what it runs (B3)
    if (body.action === "preview" || body.action === "push") srv.timeout(req, 0);
    const peer = srv.requestIP(req)?.address ?? "?";
    try {
      return json(200, maskDeep(await push.request(cid, body, { signal: req.signal, peer })));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      if (e instanceof PushError) return refusal(e);
      if (e instanceof SshError) return json(e.status, maskDeep(e.body()));
      if (req.signal.aborted) return json(409, { error: "cancelled", code: "push_expired" }); // (nobody reads it)
      log(`session ${id}: push failed: ${maskAll(String((e as any)?.message ?? e)).slice(0, 200)}`);
      return json(502, { error: "push failed (see the server log)", code: "push_failed" });
    }
  });
  return push;
}
