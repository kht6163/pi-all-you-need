// a session's folder (its worktree, the branch) and the notes of what changed there (Stage 9.0e, D440)
import { statSync } from "node:fs";
import { join } from "node:path";
import { callPath, CODEMODE_TOOL_NAME } from "./codemode.ts";
import { maskAllClipped, maskExec } from "./mask.ts";
import type { PathFlavor } from "./path-flavor.ts";
import { within } from "./projects.ts";
import { hostOs } from "./platform/index.ts";
import { withinKey } from "./platform/path-key.ts";
import { type ChildRecord, SubagentsDoc } from "./subagents.ts";
import { TeamDoc, type TeamMember } from "./teams.ts";
import { SHELL_ENTRY_KIND, type ShellData, shellMessage } from "./shell.ts";
import { NUM_ID } from "./ids.ts";
import { allEntries, context, getSession, SessionGone, SessionMeta, type SessionWorktree } from "./session-base.ts";
import { BRANCH_ENTRY_KIND, REVERT_ENTRY_KIND, WORKTREE_ENTRY_KIND } from "./transcript.ts";
import type { Agent } from "./agent.ts";

/** The session's worktree (meta.worktree), if it has one. */
export async function sessionWorktree(agent: Agent, conv: any): Promise<SessionWorktree | undefined> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  const w = meta?.worktree;
  if (w && typeof w.path === "string" && typeof w.branch === "string") return { path: w.path, branch: w.branch, source: String(w.source ?? ""), ...(typeof w.made === "string" ? { made: w.made } : {}), ...(Array.isArray(w.copied) ? { copied: w.copied } : {}) };
  // a linked session (a subagent, Stage 3.2h, or a team member, links.ts: one level, neither has linked sessions of its
  // own) working in its parent's worktree: that one, marked shared (its delete, Remove worktree and the like never act
  // on it: the parent owns it); only while the linked session's folder is that worktree or one inside it (a team member
  // started in a cwd, Stage 3.8f)
  const p = meta?.parent;
  if (!p || typeof p.sessionId !== "string" || !NUM_ID.test(p.sessionId)) return undefined;
  const pw: any = (await agent.harness.snapshot(SessionMeta, Number(p.sessionId) as any, context).catch(() => undefined) as any)?.worktree;
  if (!pw || typeof pw.path !== "string" || typeof pw.branch !== "string") return undefined;
  const cwd = (await conv.agent(context).catch(() => undefined))?.cwd;
  return typeof cwd === "string" && within(cwd, pw.path) ? { path: pw.path, branch: pw.branch, source: String(pw.source ?? ""), shared: true, owner: String(Number(p.sessionId)) } : undefined;
}
/**
 * The live linked sessions of session `ownerId` whose folder is `path` (its worktree, which they share; Stage 3.2h,
 * named for every link kind in 3.3f): its subagents by spawn order, then its team's members by start order (Stage 3.3g),
 * not deleted. Its own delete, Remove worktree and a branch switch there act on them too. One level: neither has linked
 * sessions of its own.
 */
export async function worktreeSharers(agent: Agent, ownerId: string, path: string): Promise<any[]> {
  const doc: any = await agent.harness.snapshot(SubagentsDoc, Number(ownerId) as any, context).catch(() => undefined);
  const team: any = await agent.harness.snapshot(TeamDoc, Number(ownerId) as any, context).catch(() => undefined);
  const by = (a: { at: number }, b: { at: number }) => a.at - b.at;
  const recs = [
    ...Object.values((doc?.agents ?? {}) as Record<string, ChildRecord>).map((r) => ({ sessionId: r.sessionId, deletedAt: r.deletedAt, at: r.spawnedAt ?? 0 })).sort(by),
    ...Object.values((team?.members ?? {}) as Record<string, TeamMember>).map((r) => ({ sessionId: r.sessionId, deletedAt: r.deletedAt, at: r.startedAt ?? 0 })).sort(by),
  ];
  const out: any[] = [];
  for (const r of recs) {
    if (r.deletedAt) continue;
    const c = await getSession(agent, String(r.sessionId));
    const cwd = c ? (await c.agent(context).catch(() => undefined))?.cwd : undefined;
    if (typeof cwd === "string" && within(cwd, path)) out.push(c);
  }
  return out;
}
/**
 * The folder the browser's file features use for a session (Stage 3.8f, D149): its worktree's path (its own or the one
 * it shares), or undefined for the project root `root`, unless its own folder is an existing folder below that one (a
 * team member started in a cwd, src/teams.ts memberFolder), which it is then. The "!" commands, the @-mention list, the
 * viewer's relative paths, the templates and skills and the export's folder follow it; the Files tree, Changes and the
 * branch stay on the checkout (git's unit; their paths are absolute or the checkout's). `remote`: the project is on an SSH host.
 */
export async function sessionFolder(agent: Agent, conv: any, root: string, remote: boolean | PathFlavor = false): Promise<string | undefined> {
  const wt = (await sessionWorktree(agent, conv))?.path;
  const own = (await conv.agent(context).catch(() => undefined))?.cwd;
  const top = wt ?? root;
  // (an SSH remote project's path flavor: Windows paths on a Windows host, Stage 3.9e2; a local project's: posix as always)
  const P = typeof remote === "object" && remote.flavor === "win32" ? remote : undefined;
  const inside = P ? (p: string, d: string) => P.within(p, d) : within, joined = P ? P.join(root, ".piayn") : join(root, ".piayn");
  // (Stage 10.5c, D514) a cwd in piayn's own folder is refused by the path key here (<root>/.PIAYN on macOS); a
  // remote project's by its flavor's rule, as before
  const ownDir = remote ? inside : (p: string, d: string) => withinKey(hostOs(), p, d);
  if (typeof own !== "string" || own === top || !inside(own, top) || (!wt && ownDir(own, joined))) return wt;
  // an SSH remote project (Stage 3.9e1): the folder is on its host, never this machine's of the same path; a gone one
  // falls back there (the helper takes the first existing folder of [cwd, worktree top, root], §6.4)
  if (remote) return own;
  try { return statSync(own).isDirectory() ? own : wt; } catch { return wt; }
}
/**
 * A new session moves into its worktree: the conversation's cwd becomes its path, meta.worktree is stored and the note
 * says so (`skipped`: new files left out for size). SessionGone when the session was deleted meanwhile. The caller holds
 * the session lock from the session's creation on (POST /api/sessions), so no message can start a run in the root first.
 */
export async function attachWorktree(conv: any, wt: SessionWorktree, skipped = 0): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    // (Stage 10.3b, D486) the ignored files the make copied, as it left them (src/worktree-loss.ts: not lost while so)
    // (Stage 11.9t, D601) made: the branch piayn made (its removal may delete it; another the worktree is switched to, never)
    m.worktree = { path: wt.path, branch: wt.branch, source: wt.source, made: wt.made ?? wt.branch, ...(wt.copied?.length ? { copied: wt.copied.slice(0, 1000) } : {}) };
    delete m.worktreePending; // (Stage 6.8j) made
    delete m.worktreeClaim; // (Stage 6.9a) its claim only names what the session has now
  }, context);
  await conv.configure({ cwd: wt.path }, context);
  await conv.submit({ type: "write", entry: { kind: WORKTREE_ENTRY_KIND, data: { event: "created", branch: wt.branch, ...(skipped ? { skipped } : {}), at: Date.now() } } }, context);
}
/**
 * (Stage 11.9w, D605) A session's worktree whose folder was deleted outside piayn, made again (src/features/worktree.ts
 * remakeSessionWorktree, under the session lock): meta.worktree is `wt` now (`fresh`: a new worktree on a new branch
 * piayn made, its old branch gone too — else the same folder on its branch, `made` as it was), its claim (if any) goes,
 * the cwd is its folder, and a note with a model message says it was made again and the folder's uncommitted work is
 * lost. SessionGone when the session was deleted meanwhile.
 */
export async function reattachWorktree(conv: any, wt: SessionWorktree, o: { fresh: boolean; was: string }): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const made = o.fresh ? wt.branch : m.worktree?.made;
    m.worktree = { path: wt.path, branch: wt.branch, source: wt.source, ...(typeof made === "string" ? { made } : {}), ...(wt.copied?.length ? { copied: wt.copied.slice(0, 1000) } : {}) };
    delete m.worktreeClaim;
  }, context);
  await conv.configure({ cwd: wt.path }, context);
  const path = maskExec(wt.path), b = maskExec(wt.branch), was = maskExec(o.was);
  const text = o.fresh
    ? `[note] The worktree folder was gone and its branch ${was} too; the user made a new worktree at ${path} on branch ${b} from the project's HEAD. Uncommitted work that was in the folder is lost: check the state before you go on.`
    : `[note] The worktree folder was gone; the user made it again at ${path} from branch ${b} (its last commit). Uncommitted work that was in the folder is lost: check the state before you go on.`;
  const at = Date.now();
  await conv.submit({ type: "write", entry: { kind: WORKTREE_ENTRY_KIND, data: { event: "remade", branch: wt.branch, ...(o.fresh ? { fresh: true, was: o.was } : {}), at }, model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] } }, context);
}
/**
 * (Stage 6.9a, D368) What the worktree make with this claim left is gone (src/worktrees.ts dropClaim): meta.worktreeClaim
 * goes, deleted session or not (nothing is dropped again). Nothing when it holds another claim (or none).
 */
export async function clearWorktreeClaim(conv: any, claim: string): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (m.worktreeClaim === claim) delete m.worktreeClaim;
  }, context);
}
/**
 * (Stage 12.0g, D615) A retried workflow node's earlier session hands its own worktree on (src/server.ts nodeWorktrees
 * take; the new session attaches it): no longer its (its delete leaves the folder), its cwd the project root `root`.
 * The caller holds its lock and checked it is idle. The worktree it had, or undefined (none of its own).
 */
export async function handOverWorktree(conv: any, root: string): Promise<SessionWorktree | undefined> {
  let wt: SessionWorktree | undefined;
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt || !m.worktree || m.worktree.shared) return;
    wt = { ...m.worktree };
    delete m.worktree;
  }, context);
  if (wt) await conv.configure({ cwd: root }, context);
  return wt;
}
/** (Stage 11.9w, D605) A worktree make's claim in the meta before git makes anything (a remake's new worktree; Stage 6.9a, D368). */
export async function setWorktreeClaim(conv: any, claim: string): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    m.worktreeClaim = claim;
  }, context);
}
/**
 * The session's worktree is on another branch now (Stage 3.1e, the branch picker switched it): meta.worktree.branch
 * follows, so its list row, the Remove worktree confirmation, answer, log line and note name the branch that keeps its
 * work. The caller holds the session lock. Nothing when the session has no worktree (any more).
 */
export async function setWorktreeBranch(conv: any, branch: string, o: { made?: true } = {}): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    // (Stage 11.9t, D601) `made`: piayn's own rename of the branch it made (nameBranch) — `made` follows; a switch does not
    if (m.createdAt && !m.deletedAt && m.worktree && typeof m.worktree === "object") m.worktree = { ...m.worktree, branch, ...(o.made ? { made: branch } : {}) };
  }, context);
}
/**
 * After its worktree folder was removed: the session's cwd goes back to the project root `root`, meta.worktree goes and
 * the note says the branch stays. The caller holds the session lock (withSessionLock) and checked it is not working.
 */
export async function detachWorktree(conv: any, root: string, wt: SessionWorktree, o: { branchGone?: boolean; nested?: number } = {}): Promise<void> {
  await conv.configure({ cwd: root }, context);
  await conv.commit(async (tx: any) => { const m = await tx.doc(SessionMeta, conv.id); if (m.createdAt) delete m.worktree; }, context);
  // (Stage 11.9t, D601) branchGone: its branch went with it (no commit of its own); nested: the worktrees removed inside it
  await conv.submit({ type: "write", entry: { kind: WORKTREE_ENTRY_KIND, data: { event: "removed", branch: wt.branch, ...(o.branchGone ? { branchGone: true } : {}), ...(o.nested ? { nested: o.nested } : {}), at: Date.now() } } }, context);
}

// ---- Changes (Stage 2.5a, src/changes.ts): the files the agent edited, and the note of a revert.
const EDIT_TOOLS = new Set(["write", "edit"]);
/**
 * The files the agent wrote or edited in the session (adapted from pi-pocket (MIT) changes.ts piEdits): its own write /
 * edit calls whose result is not an error, and the ones its codemode scripts made (the script result's details.calls,
 * status "ok"), oldest first, each with the entry of the answer that made the call. Paths as the tools got them
 * (relative to the session's folder, or absolute): changes.ts resolves them. A call without a result yet is left out.
 * (Stage 11.4o) `seen`: what an earlier call read (its returned EditsSeen): only the entries after it are read (a run
 * end's recount of a long session read its whole history each time). Entries are only ever added, with rising ids.
 */
export async function sessionEdits(conv: any, seen?: EditsSeen): Promise<EditsSeen> {
  // only write / edit / codemode calls are kept (a write's path, not its content)
  const calls = new Map(seen?.calls);
  const out = [...(seen?.out ?? [])];
  let lastId = seen?.lastId ?? 0;
  for (const entry of await allEntries(conv, seen ? seen.lastId + 1 : undefined)) {
    const message = entry.model?.[0], id = Number(entry.id);
    if (id > lastId) lastId = id;
    if (entry.kind === "pi.assistant" && message) {
      for (const p of message.content ?? []) {
        if (p?.type !== "toolCall" || typeof p.id !== "string") continue;
        const name = String(p.name ?? "");
        if (EDIT_TOOLS.has(name)) calls.set(p.id, { name, path: callPath(name, p.arguments)?.path, entryId: id });
        else if (name === CODEMODE_TOOL_NAME) calls.set(p.id, { name, entryId: id });
        else calls.delete(p.id); // (an id used again by another tool: as the last call with it)
      }
    } else if (entry.kind === "pi.tool-result" && message && !message.isError) {
      const call = calls.get(message.toolCallId);
      if (!call) continue;
      if (EDIT_TOOLS.has(call.name)) { if (call.path) out.push({ path: call.path, entryId: call.entryId }); }
      else if (call.name === CODEMODE_TOOL_NAME) {
        for (const c of Array.isArray(message.details?.calls) ? message.details.calls : []) {
          const name = String(c?.name ?? "");
          if (!EDIT_TOOLS.has(name) || c?.status !== "ok") continue;
          const p = callPath(name, c.args)?.path;
          if (p) out.push({ path: p, entryId: call.entryId });
        }
      }
    }
  }
  return { lastId, calls, out };
}
/** sessionEdits' result: the edits (`out`), and what the next call goes on from. */
export type EditsSeen = { readonly lastId: number; readonly calls: ReadonlyMap<string, { name: string; path?: string; entryId: number }>; readonly out: readonly { path: string; entryId: number }[] };
export async function noteRevert(conv: any, path: string, kind: "restored" | "deleted"): Promise<void> {
  const shown = maskExec(path);
  const text = kind === "deleted"
    ? `[note] The user reverted ${shown} from the Changes view: the file was new since the last commit and is deleted now.`
    : `[note] The user reverted ${shown} from the Changes view: its uncommitted changes are undone, it is as the last commit has it now.`;
  const at = Date.now();
  await conv.submit({ type: "write", entry: { kind: REVERT_ENTRY_KIND, data: { path, kind, at }, model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] } }, context);
}
// ---- Branch switching (Stage 3.1e, src/branches.ts): the note of a switch, which the agent reads at its next request.
export async function noteBranch(conv: any, o: { from: string; to: string; created: boolean; by?: string }): Promise<void> {
  const from = maskExec(o.from || "(unknown)"), to = maskExec(o.to);
  const text = o.by !== undefined
    ? `[note] Session ${o.by} switched this folder (shared with this session) from ${from} to the git branch ${to}. The files here are now those of ${to}: re-read what you rely on before you change anything.`
    : o.created
      ? `[note] The user made the git branch ${to} from ${from} and switched this session's folder to it. The files did not change; new commits go to ${to}.`
      : `[note] The user switched this session's folder from ${from} to the git branch ${to}. The files here are now those of ${to}: re-read what you rely on before you change anything.`;
  const at = Date.now();
  const data = { from: o.from, to: o.to, created: o.created, ...(o.by !== undefined ? { by: o.by } : {}), at };
  await conv.submit({ type: "write", entry: { kind: BRANCH_ENTRY_KIND, data, model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] } }, context);
}
/** Records a command's outcome (src/features/shell.ts): a write entry, with the agent's message when `context`;
 * `requestId` (Stage 5.0v: "shell:<the request's id>") lets a retry after a restart find it (submissionByRequest). */
export async function noteShell(conv: any, d: ShellData, timeoutMs?: number, requestId?: string): Promise<void> {
  const model = d.context ? { model: [{ role: "user", content: [{ type: "text", text: shellMessage(d, timeoutMs) }], timestamp: d.at }] } : {};
  await conv.submit({ type: "write", entry: { kind: SHELL_ENTRY_KIND, data: d, ...model }, ...(requestId !== undefined ? { requestId } : {}) }, context);
}
/**
 * (Stage 10.3f) meta.setupPending: set as a new worktree's setup command starts (`command` display-masked), removed
 * (undefined) once its entry is written. Nothing for a deleted session.
 */
export async function setSetupPending(conv: any, command: string | undefined): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) return;
    if (command === undefined) delete m.setupPending;
    else m.setupPending = { command, at: Date.now() };
  }, context);
}
/**
 * (Stage 10.3f) At a server's start: the setup command the previous run was running when it stopped (meta.setupPending)
 * gets its entry (killed, "the server stopped before it finished": the agent's message says so) and the mark goes, in
 * that order (a stop in between writes it again, never none). The session stays.
 */
export async function noteSetupCut(conv: any, sp: { command: string; at: number }): Promise<void> {
  await noteShell(conv, { command: sp.command, context: true, status: "killed", code: null, ms: Math.max(0, Date.now() - sp.at), output: "", error: "the server stopped before it finished", at: sp.at || Date.now(), origin: "setup" });
  await setSetupPending(conv, undefined);
}
/**
 * The whole stored output of one command entry (GET /api/sessions/:id/shell/<entryId>), display-masked; undefined for
 * an id that is not one of this conversation's command entries.
 */
export async function shellEntryOutput(conv: any, entryId: number): Promise<{ entryId: number; text: string; truncated: boolean } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  if (!entry || Number(entry.id) !== entryId || entry.kind !== SHELL_ENTRY_KIND || typeof entry.data?.output !== "string") return undefined;
  const { text, truncated } = maskAllClipped(entry.data.output);
  return { entryId, text, truncated: truncated || entry.data.truncated === true };
}
