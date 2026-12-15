/**
 * A project's worktree settings and branches (Stage 10.3a, D484, D485; design .wt/notes/10.3/design/02-settings-api.md
 * §2). /api/projects is src/features/projects.ts's tree route: it hands these paths here first (its `worktree` dep).
 * - GET /api/projects/:id/worktree -> {settings (defaults filled), support {ok} | {ok: false, reason}, head?,
 *   defaultBranch?, remotes, include (.worktreeinclude there), copyPreview}. Local git only. copyPreview (Stage 10.4a,
 *   D490): src/worktrees.ts previewCopy under the project's copy rule (custom: its patterns; off or auto: auto, what
 *   the sheet's copy box turns on), null when it cannot tell in time (or the project cannot have a worktree).
 *   (Stage 10.4v, SR4 S5) Through copyPreviews: overlapping GETs of a project and rule share one, an answer is kept
 *   10 s, one past its time has its git ended.
 * - POST /api/projects/:id/worktree {partial settings; null = the default} -> {settings}; 400 bad_worktree_settings
 *   {field}. The log names the fields changed and the peer, never the setup command's text (its length).
 * - GET /api/projects/:id/branches?q= -> {head?, local, remote, more}: local refs only (D89), names masked; one whose
 *   name the mask changed is `masked: true` (it cannot be picked).
 * - (Stage 11.1n, D572) POST /api/projects/:id/branches/fetch -> {ok, remotes, skipped?}: the base picker's Fetch,
 *   src/branches.ts fetchFolder in the project's root (one at a time per repository, shared with the session picker's).
 * Else never the network (the other fetch is the owner's, when a worktree is made). Behind every /api check.
 */
import type { ProjectBackend } from "../backend.ts";
import { BranchError, fetchFolder, projectBranches } from "../branches.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import { maskAll, maskDeep } from "../mask.ts";
import { PROJECT_ID, type Project, type ProjectStore } from "../projects.ts";
import { git } from "../project-runner.ts";
import { checkWorktreeSupport, copyPreviews, WorktreeError } from "../worktrees.ts";
import { envOf, fullWorktreeSettings, REMOTE_NAME, settingsChangeText, type WorktreeSettings } from "../worktree-settings.ts";
import type { WorktreeCapable } from "../worktree-capable.ts";
import type { Json, Log, RouteContext } from "./route.ts";

export type WorktreeSettingsDeps = { json: Json; log: Log; projects: ProjectStore; backends: { get(p: Project): ProjectBackend }; capable?: WorktreeCapable };

/** (Stage 12.4m, D638) The settings answered: env as the web is told (envOf: never picked, ask where a worktree can be made). */
const answered = (s: WorktreeSettings | undefined, capable: boolean | undefined) => maskDeep({ ...fullWorktreeSettings(s), env: envOf(s, capable) });

/** The handler projects' tree route calls first: an answer for these paths, else undefined. */
export function worktreeSettingsRoutes({ json, log, projects, backends, capable }: WorktreeSettingsDeps): (c: RouteContext) => Promise<Response | undefined> {
  const short = async (b: ProjectBackend, root: string, args: string[]) => { const r = await git(b, root, args); return r.code === 0 ? r.stdout.trim() : ""; };
  const previews = copyPreviews();
  return async ({ req, url, smallJson, peer }) => {
    const m = /^\/api\/projects\/([^/]+)\/(worktree|branches|branches\/fetch)$/.exec(url.pathname);
    if (!m) return undefined;
    if (!PROJECT_ID.test(m[1])) return json(...refusalReply(refuse(Refusal, "no_such_project", "no such project", { status: 404 }), "none"));
    const id = m[1], method = req.method;
    if (m[2] === "branches/fetch") {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const p = projects.resolveChecked(id);
      try {
        const r = await fetchFolder(`${p.id}\0${p.path}`, backends.get(p) as any, p.path);
        log(`project ${id}: fetched ${r.remotes.length} remote(s) from ${peer ?? "?"}${r.skipped ? ` (${r.skipped} more left out)` : ""}`);
        return json(200, { ok: true, remotes: r.remotes.map((x) => maskAll(x)), ...(r.skipped ? { skipped: r.skipped } : {}) });
      } catch (e) {
        if (e instanceof BranchError) { log(`project ${id}: fetch refused: ${e.code}`); return json(...refusalReply(e, "all")); }
        throw e;
      }
    }
    if (m[2] === "branches") {
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const p = projects.resolveChecked(id);
      const q = (url.searchParams.get("q") ?? "").slice(0, 200);
      const r = await projectBranches(backends.get(p) as any, p.path, q);
      const name = (n: string) => { const s = maskAll(n); return s === n ? { name: n } : { name: s, masked: true }; };
      return json(200, maskDeep({ ...(r.head ? { head: r.head } : {}), local: r.local.map((b) => ({ ...b, ...name(b.name) })), remote: r.remote.map((b) => ({ ...b, ...name(b.name) })), more: r.more }));
    }
    if (method === "POST") {
      const { body, error } = await smallJson(8192);
      if (error) return error;
      const p = projects.setWorktree(id, body);
      const patch = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
      log(`project ${id}: worktree settings changed (${settingsChangeText(patch)}) from ${peer ?? "?"}`);
      return json(200, { settings: answered(p.worktree, projects.capable.get(p.id)) });
    }
    if (method !== "GET") return json(405, { error: "method not allowed" });
    const p = projects.resolveChecked(id);
    const b = backends.get(p);
    try { await checkWorktreeSupport(b, p.path); } catch (e) {
      if (e instanceof WorktreeError && e.code === "worktree_unavailable") {
        capable?.note(p.id, false);
        return json(200, { settings: answered(p.worktree, false), support: { ok: false, reason: e.params?.reason }, remotes: [], include: false, copyPreview: null });
      }
      throw e;
    }
    capable?.note(p.id, true);
    const settings = answered(p.worktree, true);
    const copy = fullWorktreeSettings(p.worktree).copy;
    const [branch, sha, remoteList, kind, copyPreview] = await Promise.all([
      short(b, p.path, ["symbolic-ref", "-q", "--short", "HEAD"]),
      short(b, p.path, ["rev-parse", "--verify", "--quiet", "HEAD"]),
      short(b, p.path, ["remote"]),
      b.pathKind((b.path?.join ?? ((...x: string[]) => x.join("/")))(p.path, ".worktreeinclude")),
      previews(p.id, b, p.path, copy.use === "custom" ? { use: "custom", patterns: copy.patterns } : { use: "auto", patterns: [] }).catch(() => undefined),
    ]);
    const remotes = remoteList.split("\n").map((x) => x.trim()).filter((x) => REMOTE_NAME.test(x));
    const headOf = async (r: string) => (await short(b, p.path, ["symbolic-ref", "-q", `refs/remotes/${r}/HEAD`])).replace(/^refs\/remotes\//, "");
    const defaultBranch = (remotes.includes("origin") ? await headOf("origin") : "") || (remotes.length === 1 ? await headOf(remotes[0]!) : "");
    const head = branch ? { branch } : sha ? { detached: sha.slice(0, 7) } : undefined;
    return json(200, maskDeep({ settings, support: { ok: true }, ...(head ? { head } : {}), ...(defaultBranch ? { defaultBranch } : {}), remotes, include: kind === "file", copyPreview: copyPreview ?? null }));
  };
}
