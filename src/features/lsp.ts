/**
 * The projects' language servers on the server side (Stage 3.9p, D176; the wiki's LSP design page): the manager
 * (src/lsp/manager.ts), the tools' session target, Settings > LSP's routes and the lifecycle hooks.
 *
 *  - GET /api/lsp: every server (project, server, state, memory, folders, open documents, last error, stderr's end:
 *    masked) and whether the switch is on; POST /api/lsp {action: "restart" | "stop", key}: a person's restart or stop.
 *  - the tools' target: the call's session -> its project (resolveChecked: an unavailable project is refused), the
 *    project's backend and the session's folder (its worktree, else the root).
 *  - a deleted session leaves its worktree folder (onSessionDeleted); a removed project's servers stop
 *    (ProjectStore.onRemoved); the switch turned off stops every server (they start again on use when it is back on).
 */
import { getSession, onSessionDeleted, sessionProject, sessionWorktree, type Agent } from "../agent.ts";
import type { Backends } from "../backend.ts";
import { maskAll } from "../mask.ts";
import { LspManager, type LspTarget } from "../lsp/manager.ts";
import { LSP_EXTENSION, type LspToolDeps } from "../lsp/tool.ts";
import type { ProjectStore } from "../projects.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";

export function lspService(deps: { projects: ProjectStore; backends: Backends; extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">; log: Log; agent: () => Agent }) {
  const manager = new LspManager({ log: (l) => deps.log(l), enabled: () => deps.extensions.isEnabled(LSP_EXTENSION) });
  const target = async (conversationId: string): Promise<LspTarget | string> => {
    const agent = deps.agent();
    const conv = await getSession(agent, conversationId);
    if (!conv) return "the session is gone";
    const pid = await sessionProject(agent, conv);
    if (!pid) return "this session belongs to no project";
    let p;
    try { p = deps.projects.resolveChecked(pid); } catch (e: any) { return String(e?.message ?? e); }
    const wt = await sessionWorktree(agent, conv);
    const folder = wt && (wt.path === p.path || wt.path.startsWith(p.path + "/")) ? wt.path : p.path;
    return { project: { id: p.id, name: p.name, path: p.path, ...(p.host ? { host: p.host } : {}) }, backend: deps.backends.get(p), folder, session: String(conversationId) };
  };
  const tools: LspToolDeps = { manager, target };
  onSessionDeleted(async (id) => { manager.dropSession(String(id)); }, { after: true });
  deps.projects.onRemoved((id) => { void manager.release(id); });
  deps.extensions.onChange?.((v) => { if (v.id === LSP_EXTENSION && !deps.extensions.isEnabled(LSP_EXTENSION)) void manager.stopAll(); });
  return {
    manager, tools,
    close: () => Promise.race([manager.stopAll(), new Promise<void>((r) => setTimeout(r, 3000))]),
  };
}

export function registerLspRoutes({ route, json, log, manager, enabled }: { route: RouteFn; json: Json; log: Log; manager: LspManager; enabled: () => boolean }): void {
  route("/api/lsp", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, { enabled: enabled(), servers: await manager.list() });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const action = body?.action, key = body?.key;
    if ((action !== "restart" && action !== "stop") || typeof key !== "string") return json(...refusalReply(refuse(Refusal, "bad_request", "action is restart or stop, with a server's key", { status: 400 }), "none"));
    const inst = manager.get(key);
    if (!inst) return json(...refusalReply(refuse(Refusal, "no_such_server", "no such language server", { status: 404 }), "none"));
    log(`lsp: ${action} of ${inst.def.name} for project ${maskAll(inst.project.id)} (a person's request)`);
    // a stop waits for the server to go (a few seconds at most); a restart answers at once (a big project's start can
    // take minutes): the list shows it starting
    if (action === "stop") await inst.stop();
    else { void inst.restart(); await Bun.sleep(50); }
    return json(200, { server: (await manager.list()).find((s) => s.key === key) ?? null });
  });
}
