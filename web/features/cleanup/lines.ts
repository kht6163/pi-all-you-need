// What a delete loses with a worktree (Stage 6.0k, D333; React side since Stage 8.2j). A session in its own git worktree
// loses the folder when it is deleted (src/worktrees.ts removeWorktree, forced): its uncommitted changes and the files
// git ignores, env files among them, go with it. The delete confirmation says so before Delete (hook deleteConfirm 6:
// GET /api/sessions/:id/worktree), and a project delete's says it for all its sessions (settings-projects.js
// deleteProject, through bridgeCall: GET /api/cleanup/worktrees?project=). Delete still deletes (the user's decision):
// the lines warn, they do not refuse. A confirmation waits CLEANUP_WAIT_MS for the answer, then opens with a "checking"
// line that the answer redraws (app.js renderConfirm); a look that failed or a part that could not be checked says so.
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { cleanupSessionLines, cleanupTotalLines, type Line } from "./plan.ts";
import { DELETE_LINES } from "./store.ts";
import { renderConfirm } from "../frame/confirm.ts";

/** How long a confirmation waits for the worktree's answer before it opens (deleteConfirm's own limit is 1.5 s). */
export const CLEANUP_WAIT_MS = 1200;

/** A look: `r` is undefined until it answers, then its body (false: the error `absent`; null: another failure). */
export type Look = { r: unknown; done: Promise<void> };

/** GET `path` for a confirmation; the open confirmation is drawn again when it answers. */
export function cleanupAsk(path: string, absent?: string): Look {
  const me = { r: undefined } as Look;
  me.done = api(path).then(
    (r) => { me.r = r; },
    (err: unknown) => { me.r = absent && (err as { code?: string })?.code === absent ? false : null; },
  ).then(() => { renderConfirm(); });
  return me;
}
/** The look's answer, or CLEANUP_WAIT_MS, whichever comes first. */
export const cleanupSoon = (me: Look): Promise<unknown> => Promise.race([me.done, new Promise((r) => setTimeout(r, CLEANUP_WAIT_MS))]);
const line = ([cls, key, params]: Line): [string, string] => [cls, t(key, params)];

/**
 * hook deleteConfirm: a session in its own worktree gets DELETE_LINES line slots (what goes with the folder, the
 * worktrees inside it), each a line or none.
 */
export function cleanupDeleteLines(s: { id: string; worktree?: { branch?: string } } | null, add: (p: Promise<() => [string, string] | null>) => void): void {
  if (!(s && s.worktree && s.worktree.branch)) return;
  const me = cleanupAsk(`/api/sessions/${encodeURIComponent(s.id)}/worktree`, "no_worktree"), soon = cleanupSoon(me);
  for (let i = 0; i < DELETE_LINES; i++) add(soon.then(() => () => { const l = cleanupSessionLines(me.r)[i]; return l ? line(l) : null; }));
}
/**
 * (Stage 12.9c, D662) hook deleteConfirm 39: how many worktrees go with the session at its trash's end (GET
 * /api/cleanup/session-worktrees: its own, the ones its commands made, its subagents' and workflow nodes'; its team
 * members' only for the ones GET /team says work in its worktree, inWorktree: the delete's own test) — removed forced,
 * uncommitted changes too (the user's decision Q1, 2026-12-21). One warning line, with the agents' made ones apart;
 * none when there is none or the look failed.
 */
export async function cleanupMadeLine(id: string): Promise<(() => [string, string]) | null> {
  const n = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);
  try {
    const r = (await api(`/api/cleanup/session-worktrees?id=${encodeURIComponent(id)}`)) as { own?: unknown; made?: unknown; children?: { own?: unknown; made?: unknown }; members?: { id?: unknown; own?: unknown; made?: unknown }[] };
    let count = n(r?.own) + n(r?.made) + n(r?.children?.own) + n(r?.children?.made), made = n(r?.made) + n(r?.children?.made);
    const members = Array.isArray(r?.members) ? r.members.filter((m) => m && n(m.own) + n(m.made) > 0) : [];
    if (members.length) {
      const team = (await api(`/api/sessions/${encodeURIComponent(id)}/team`).catch(() => null)) as { members?: { id?: unknown; inWorktree?: unknown }[] } | null;
      const going = new Set((Array.isArray(team?.members) ? team.members : []).filter((m) => m && m.inWorktree === true).map((m) => String(m.id)));
      for (const m of members) if (going.has(String(m.id))) { count += n(m.own) + n(m.made); made += n(m.made); }
    }
    if (!count) return null;
    return () => ["cf-warn", made ? t("cleanup.deleteWorktreesMade", { count, made }) : t("cleanup.deleteWorktrees", { count })];
  } catch { return null; }
}
/** A project delete's look (deleteProject): every session's worktree, added up. */
export const cleanupProjectAsk = (pid: string): Look => cleanupAsk(`/api/cleanup/worktrees?project=${encodeURIComponent(pid)}`);
/** (Stage 13.2v) Whether it said the project's SSH host is not connected (cleanup.totalOffline: the uploads stay there). */
export const cleanupProjectOffline = (me: Look): boolean => (me.r as { offline?: unknown } | null | undefined)?.offline === true;
/** Its lines, drawn again when the answer comes. */
export const cleanupProjectLines = (me: Look): [string, string][] => cleanupTotalLines(me.r).map(line);
