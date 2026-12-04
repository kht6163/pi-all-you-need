// The sidebar's team marks and a lead's delete confirmation (Stage 8.6j; was app.d/teams.js tmRowMark / tmIndex /
// tmMaybeLead / tmDeleteLines, Stage 3.4w, D113): a member's row (its `link`, src/agent.ts linkField) and a lead's (a
// row some listed member links to) get the users icon (slot "sessionRow" 12); what it means goes into the row link's
// tooltip, as the fork's and the worktree's do (the icon is aria-hidden). A lead whose members are in no list this tab
// holds shows no mark. A lead's delete confirmation says which members go with it (they work in its worktree) and
// which stay as sessions of their own (hook deleteConfirm 12, GET /team).
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { pageLib } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { iconHref } from "../../core/icons.ts";

type Row = { id: string; title?: unknown; link?: { kind?: string; sessionId: string; name?: string } };
const known = (): Row[] => ((page.knownSessions() as Row[] | undefined) ?? []);
const lib = () => pageLib() as { sessionTitle: (raw: unknown) => string; teamOf: (state: unknown) => { role: string; members: { status: string }[] } | null };

let leadsKey: unknown[] | null = null; // the lists the count was built from (the active and archived lists, the projects' rows)
let leads = new Map<string, number>(); // lead id -> its listed members
/**
 * How many listed members each lead has: counted again when a list is replaced (rows come and go only that way). Only
 * the count is kept: a rename or a worktree removal swaps a row inside the same array, so a row is looked up fresh.
 */
export function teamIndex(): Map<string, number> {
  const l = pageStores().list.getState();
  const key: unknown[] = [l.sessions, l.archived, ...Object.values(l.projLists).map((e) => (e as { rows: unknown }).rows)];
  if (leadsKey && key.length === leadsKey.length && key.every((x, i) => x === leadsKey![i])) return leads;
  leadsKey = key;
  const count = new Map<string, number>(), seen = new Set<string>();
  for (const x of known()) {
    if (!x || seen.has(x.id)) continue;
    seen.add(x.id);
    if (x.link && x.link.kind === "team") count.set(x.link.sessionId, (count.get(x.link.sessionId) || 0) + 1);
  }
  leads = count;
  return leads;
}

/** A row's mark (args [row]): a member's (its lead's title, or #id when unlisted) or a lead's (its listed members). */
export function TeamMark({ args }: { args: unknown[] }): ReactNode {
  useT();
  useStore(pageStores().list, (s) => s); // (the lists: a lead's title, its members)
  const s = args[0] as Row;
  const ref = useRef<SVGSVGElement>(null);
  const link = s.link && s.link.kind === "team" ? s.link : null;
  const count = link ? 0 : teamIndex().get(s.id) || 0;
  let text = "";
  if (link) {
    // the lead's row as the lists hold it now (as the fork mark does): its current title
    const lead = known().find((x) => x && x.id === link.sessionId);
    text = t("team.rowMember", { name: link.name, lead: lead ? lib().sessionTitle(lead.title) : `#${link.sessionId}` });
  } else if (count) text = t("team.rowLead", { count });
  // the row's link: its tooltip says what the mark means (after the row's own title)
  useLayoutEffect(() => {
    const a = ref.current?.closest("a");
    if (a && text && !a.title.endsWith(` · ${text}`)) a.title += ` · ${text}`;
  });
  if (!text) return null;
  return <svg ref={ref} className={link ? "i s-team" : "i s-team lead"} aria-hidden="true"><use href={iconHref("users")} /></svg>;
}

/** Whether `s` may lead a team: the open session's state says so, else a listed member links to it (no fetch otherwise). */
export function maybeLead(s: Row): boolean {
  const sess = pageStores().session.getState();
  if (s.id === sess.sid && sess.state) {
    const tm = lib().teamOf(sess.state);
    return !!tm && tm.role === "lead" && tm.members.some((m) => m.status !== "deleted");
  }
  return teamIndex().has(s.id);
}
/** GET /team -> two promises of a line each (or null): who goes with the lead, who stays. */
export function deleteLines(sid: string): Promise<(() => [string, string]) | null>[] {
  const p = api(`/api/sessions/${encodeURIComponent(sid)}/team`).then((r: any) => {
    const ms: { name: string; inWorktree?: boolean }[] = r && r.role === "lead" && Array.isArray(r.members) ? r.members.filter((m: any) => m && typeof m.name === "string") : [];
    return { gone: ms.filter((m) => m.inWorktree === true).map((m) => m.name), stay: ms.filter((m) => m.inWorktree !== true).map((m) => m.name) };
  });
  const line = (which: "gone" | "stay", cls: string, key: string) => p.then((r) => (r[which].length ? () => [cls, t(key, { count: r[which].length, names: r[which].join(", ") })] as [string, string] : null));
  return [line("gone", "cf-warn", "team.deleteMembers"), line("stay", "cf-note", "team.deleteOthers")];
}
/** The deleteConfirm hook (12): a lead's lines. */
export function deleteConfirm(s: Row, add: (p: unknown) => void): void {
  if (maybeLead(s)) for (const l of deleteLines(s.id)) add(l);
}

/** Test only: the count's cache. */
export function resetMarks(): void { leadsKey = null; leads = new Map(); }
