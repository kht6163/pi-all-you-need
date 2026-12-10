// The sidebar's team marks and a lead's delete confirmation (Stage 8.6j; was app.d/teams.js tmRowMark / tmIndex /
// tmMaybeLead / tmDeleteLines, Stage 3.4w, D113): a member's row (its `link`, src/agent.ts linkField) and a lead's (a
// row some listed member links to) get the users icon (slot "sessionRow" 12); what it means goes into the row link's
// tooltip, as the fork's and the worktree's do (the icon is aria-hidden). A lead whose members are in no list this tab
// holds shows no mark. A lead's delete confirmation says which members go with it (they work in its worktree) and
// which stay as sessions of their own (hook deleteConfirm 12, GET /team) — since Stage 11.2c (D567) a choice, on by
// default, deletes those too.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { t, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { iconHref } from "../../core/icons.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import { teamOf } from "../../lib/teams.ts";
import type { DeleteChoice } from "../menus/actions.ts";

type Row = { id: string; title?: unknown; link?: { kind?: string; sessionId: string; name?: string; ended?: boolean } };
/** A row's team link: none when its lead was deleted (`ended`, Stage 11.3d — the row once carried no link then). */
const teamLink = (s: Row) => (s.link && s.link.kind === "team" && !s.link.ended ? s.link : null);
const known = (): Row[] => ((page.knownSessions() as Row[] | undefined) ?? []);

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
    const l = teamLink(x);
    if (l) count.set(l.sessionId, (count.get(l.sessionId) || 0) + 1);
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
  const link = teamLink(s);
  const count = link ? 0 : teamIndex().get(s.id) || 0;
  let text = "";
  if (link) {
    // the lead's row as the lists hold it now (as the fork mark does): its current title
    const lead = known().find((x) => x && x.id === link.sessionId);
    text = t("team.rowMember", { name: link.name, lead: lead ? sessionTitle(lead.title) : `#${link.sessionId}` });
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
    const tm = teamOf(sess.state);
    return !!tm && tm.role === "lead" && tm.members.some((m: any) => m.status !== "deleted");
  }
  return teamIndex().has(s.id);
}
/**
 * GET /team -> two promises: who goes with the lead (its worktree's members: a line, or null), and (Stage 11.2c, D567)
 * the choice for the others (null: none): "delete them too", on by default (its delete body's `members`); its line under
 * it says how many at work it stops (on), or that they stay as sessions of their own (off).
 */
export function deleteLines(sid: string): [Promise<(() => [string, string]) | null>, Promise<DeleteChoice | null>] {
  const p = api(`/api/sessions/${encodeURIComponent(sid)}/team`).then((r: any) => {
    const ms: { name: string; inWorktree?: boolean; busy?: boolean }[] = r && r.role === "lead" && Array.isArray(r.members) ? r.members.filter((m: any) => m && typeof m.name === "string") : [];
    const gone = ms.filter((m) => m.inWorktree === true), stay = ms.filter((m) => m.inWorktree !== true);
    return { gone: gone.map((m) => m.name), stay: stay.map((m) => m.name), busyGone: gone.filter((m) => m.busy === true).length, busyStay: stay.filter((m) => m.busy === true).length };
  });
  const gone = p.then((r) => (r.gone.length ? () => ["cf-warn", t("team.deleteMembers", { count: r.gone.length, names: r.gone.join(", ") })] as [string, string] : null));
  const choice = p.then((r): DeleteChoice | null => {
    if (!r.stay.length) return null;
    const check: DeleteChoice["check"] = {
      label: () => t("team.deleteAlso", { count: r.stay.length, names: r.stay.join(", ") }),
      on: true,
      note: () => {
        if (!check.on) return ["cf-note", t("team.deleteOthers", { count: r.stay.length, names: r.stay.join(", ") })];
        const busy = r.busyGone + r.busyStay;
        return busy ? ["cf-warn", t("team.deleteBusy", { count: busy })] : null;
      },
    };
    return { check, field: "members" };
  });
  return [gone, choice];
}
/** The deleteConfirm hook (12): a lead's lines. */
export function deleteConfirm(s: Row, add: (p: unknown) => void): void {
  if (maybeLead(s)) for (const l of deleteLines(s.id)) add(l);
}

/** Test only: the count's cache. */
export function resetMarks(): void { leadsKey = null; leads = new Map(); }
