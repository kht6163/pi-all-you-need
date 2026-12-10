// (Stage 11.3d, D570) What a lead's team popover / sheet shows (team.tsx draws it in its frames; a lazy chunk with its
// rules): the lead's title and how many members, the members by state — failed, working, done (the board's words and
// squares: web/lib/priority.ts memberState), each group's head with its count — a row each: name, what it does (a
// failed one: why), its time (working: since when, each second; else when it last changed). A row opens the member as
// a list row does; ↑ ↓ Home End move among the rows. Below: "Show members in the list" (this browser; on: the session
// tree under the leads again, tree.ts) and "Open the Agents group" (the lead opened, the overview's Agents group —
// web/features/subagents openSubagents; a phone: its sheet).
import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useLayer } from "../../core/layers.ts";
import { useT } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { clockNow, useNow } from "../../core/tick.ts";
import { UiCheck } from "../../ui/controls.tsx";
import { menuKeys, placeUnder } from "../../ui/menu-keys.ts";
import { relTime, sessionTitle } from "../../lib/core-sessions.ts";
import { memberState, priorityStalledText } from "../../lib/priority.ts";
import { boardStateKey } from "../../lib/subagents-board.ts";
import { clockText } from "../topbar/Topbar.tsx";
import { hasSubagents, openSubagents, saStore } from "../subagents/store.ts";
import { setMembersShown, tree } from "./tree.ts";

const STATES = ["failed", "working", "done"] as const;

/** A working member's time since it began (the server's clock), each second. */
function Clock({ at }: { at: number }): ReactNode {
  const now = Math.max(useNow(), clockNow());
  return <span className="tp-time">{clockText(now - at)}</span>;
}

/** Opens the lead, then its overview's Agents group once its state named its members (a phone: the group's sheet). */
function agentsOf(lead: string, title: string): void {
  page.leaveSettings();
  page.openSession(lead, title);
  page.setDrawer(false);
  const go = () => stores().session.getState().sid === lead && hasSubagents() && (openSubagents(), true);
  if (go()) return;
  let stop = () => {};
  const t = setTimeout(() => stop(), 15_000);
  const un = saStore.subscribe(() => { if (go()) stop(); });
  stop = () => { clearTimeout(t); un(); };
}

export function TeamBody({ lead, close }: { lead: string; close: (refocus: boolean) => void }): ReactNode {
  const t = useT();
  const l = useStore(stores().list, (x) => x);
  const sid = useStore(stores().session, (x) => x.sid);
  const shown = useStore(tree, (x) => x.members);
  const now = useNow();
  const { head, groups, count } = useMemo(() => {
    const known = pageList().knownSessions() as any[], seen = new Set<string>();
    const ms: any[] = [];
    let head: any = null;
    for (const x of known) {
      if (!x || seen.has(x.id)) continue;
      if (x.id === lead) head = x;
      if (!(x.link && x.link.kind === "team" && x.link.sessionId === lead && !x.link.ended)) continue;
      seen.add(x.id);
      ms.push(x);
    }
    const by: Record<string, any[]> = { failed: [], working: [], done: [] };
    for (const m of ms) by[memberState(m, l.seen, l.since, l.marked)]!.push(m);
    for (const k of STATES) by[k]!.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return { head, groups: STATES.filter((k) => by[k]!.length).map((k) => [k, by[k]!] as const), count: ms.length };
  }, [l, lead]);
  const title = head ? sessionTitle(head.title) : `#${lead}`;
  const open = (m: any) => { close(false); page.leaveSettings(); page.openSession(m.id, sessionTitle(m.title)); page.setDrawer(false); };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".tp-row")];
    if (rows.length) menuKeys(e, rows, close);
  };
  const what = (k: string, m: any) => k === "failed" ? (typeof m.failed === "string" ? m.failed : t("priority.agents", { names: (m.failedAgents || []).join(", "), count: (m.failedAgents || []).length }))
    : priorityStalledText(m) || sessionTitle(m.title);
  return <div className="tp" onKeyDown={keys}>
    <div className="tp-head"><b id="team-title" className="tp-title">{title}</b><span className="tp-count">{t("tree.teamCount", { count })}</span></div>
    {count ? null : <p className="tp-none">{t("tree.noMembers")}</p>}
    {groups.map(([k, ms]) => <div key={k} className="tp-group" role="group" aria-label={`${t(boardStateKey(k))} ${ms.length}`}>
      <div className="tp-gh" aria-hidden="true"><span className="st-sq" data-state={k} />{k === "failed" ? <em className="st-fail">{t(boardStateKey(k))}</em> : t(boardStateKey(k))}<span className="prio-n">{String(ms.length)}</span></div>
      {ms.map((m) => <a key={m.id} className="tp-row" href={`#${m.id}`} data-id={m.id} data-state={k} aria-current={m.id === sid ? "page" : undefined}
        onClick={(e) => { e.preventDefault(); open(m); }}>
        <span className="tp-name">{String(m.link.name || "")}</span>
        <span className="tp-task">{what(k, m)}</span>
        {k === "working" && Number.isFinite(m.startedAt) ? <Clock at={m.startedAt} /> : <span className="tp-time">{relTime(m.updatedAt, now)}</span>}
      </a>)}
    </div>)}
    <div className="tp-foot">
      <UiCheck uiKey="tp-members" label={t("tree.showMembers")} checked={shown} onChange={(on) => setMembersShown(on)} />
      <button className="link-btn tp-agents" type="button" onClick={() => { close(false); agentsOf(lead, title); }}>{t("tree.inAgents")}</button>
    </div>
  </div>;
}

/**
 * The popover's inside (team.tsx draws it in #team-pop while it shows): its back-stack layer, its place beside the
 * sidebar (its top at the squares' row, above it when there is no room below, inside the window; the focus on its first
 * row), Esc (the focus back on the squares) and a click outside (not on the squares: they toggle it) close it.
 */
export function PopInside({ lead, opener, close }: { lead: string; opener: Element | null; close: (refocus: boolean) => void }): ReactNode {
  const at = useRef<HTMLSpanElement>(null);
  useLayer(true, "team-pop", () => close(false));
  useLayoutEffect(() => {
    const b = at.current?.closest<HTMLElement>("#team-pop");
    if (!b || !(opener instanceof HTMLElement)) return;
    const row = (opener.closest(".s-row") ?? opener).getBoundingClientRect(), side = document.getElementById("sidebar")?.getBoundingClientRect();
    const left = (side ? side.right : row.right) + 6;
    placeUnder(b, { left, right: left, top: row.bottom, bottom: row.top - 12 }, "left");
    b.querySelector<HTMLElement>(".tp-row, input, button")?.focus({ preventScroll: true });
  }, [lead, opener]);
  useEffect(() => {
    const b = at.current?.closest<HTMLElement>("#team-pop");
    const outside = (e: PointerEvent) => { const n = e.target as Node; if (!b?.contains(n) && !opener?.contains(n)) close(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(true); } };
    addEventListener("pointerdown", outside, true);
    b?.addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", outside, true); b?.removeEventListener("keydown", esc); };
  }, [opener]);
  return <><span ref={at} hidden /><TeamBody lead={lead} close={close} /></>;
}
