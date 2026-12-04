// The Priority view of the session list (Stage 4.1e, D193; lib priority; adapted from pi-pocket (MIT) 0.27.0
// web/sessions.js Priority mode; React since Stage 8.5d): the active list in four groups, Needs you (an Ask card waiting
// first, then a failed run, then failed subagents, then a stalled one: the line under the row says which), Ready to read
// (with Mark all read: every finished run in it seen, and one marked unread by hand read again), Working and Quiet. An
// asking row's Answer unfolds its cards right under it (GET /api/sessions/:id/ask; app.d/ask.js askCardNode, the same
// picks as the dock's, in a DOM island), so the person answers without opening the session. The view's tab counts what
// needs the person (in every view: SideView in List.tsx). The open session keeps the group it had when it was opened
// (reading it does not move it under the finger) unless it then needs the person. Every row and group stays a flat child
// of #sessions (session-tree rule). Failed runs and subagents also get a mark in every view's row (sessionRow slot 17).
import { createElement, useLayoutEffect, useRef, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { pageList } from "../../core/list.ts";
import { useT, t } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";

const L = () => pageLib();
const V = () => legacy() as any;
type Cards = { cards?: any[]; at?: number; loading?: number; failed?: boolean };

/** Asking rows whose cards are unfolded, and each one's cards (GET /ask) or { loading: gen }. */
export const prio = createStore<{ open: ReadonlySet<string>; cards: Readonly<Record<string, Cards>> }>(() => ({ open: new Set(), cards: {} }));
let hold: Record<string, string> = {}; // the open session -> the group it had when opened
let last: Record<string, string> = {}; // id -> its group in the last drawing
let gen = 0, marks = "";

const setCards = (id: string, c: Cards | undefined) => {
  const cards = { ...prio.getState().cards };
  if (c) cards[id] = c; else delete cards[id];
  prio.setState({ cards });
};

/** An asking row's cards (GET /ask): only the newest request's answer is kept. */
export async function prioLoad(id: string): Promise<void> {
  const g = ++gen, was = prio.getState().cards[id];
  setCards(id, { ...(was && was.cards ? { cards: was.cards } : {}), loading: g });
  let cards: any[] | null = null, failed = false;
  try { const r = (await api(`/api/sessions/${encodeURIComponent(id)}/ask`)) as { asks?: unknown }; cards = Array.isArray(r.asks) ? r.asks : []; } catch { failed = true; }
  const now = prio.getState().cards[id];
  if (!now || now.loading !== g) return; // a newer request took the slot
  setCards(id, failed ? { failed: true } : { cards: cards!, at: Date.now() });
}
/** Look again soon: the card was answered (a next call may ask in the same session) or not loaded yet. */
function later(id: string): void {
  const c = prio.getState().cards[id];
  if (c && c.loading) return;
  setTimeout(() => { if (prio.getState().open.has(id) && stores().list.getState().view === "priority") void prioLoad(id); }, 800);
}
function toggle(id: string): void {
  const open = new Set(prio.getState().open);
  if (open.delete(id)) prio.setState({ open });
  else { open.add(id); prio.setState({ open }); void prioLoad(id); }
}
/** Mark all read: every finished run in Ready to read is seen. */
function markAll(rows: any[]): void {
  const list = pageList();
  let moved = false;
  for (const r of rows) {
    if (typeof r.endedAt === "number") moved = list.markSeen(r.id, r.endedAt) || moved;
    if (list.markUnread(r.id, false)) moved = true; // (Stage 4.1f) one marked unread by hand too
  }
  if (moved) V().syncRowStates?.();
}

/** (Stage 5.0j) A `sessions` event's stalled sessions {id: since} and parents' stalled subagents {id: [names]} onto the rows (every event names them all). */
function applyStalled(ev: any): void {
  const own = ev && ev.stalled && typeof ev.stalled === "object" ? ev.stalled : {}, kids = ev && ev.stalledAgents && typeof ev.stalledAgents === "object" ? ev.stalledAgents : {};
  for (const r of pageList().knownSessions() as any[]) {
    const at = Object.hasOwn(own, r.id) && typeof own[r.id] === "number" ? own[r.id] : undefined;
    if (at !== undefined) r.stalled = at; else delete r.stalled;
    const names = Object.hasOwn(kids, r.id) && Array.isArray(kids[r.id]) ? kids[r.id].filter((n: unknown) => typeof n === "string") : [];
    if (names.length) r.stalledAgents = names; else delete r.stalledAgents;
  }
}
/** A `sessions` event (SSE 157, after onActivity 10 patched the rows): stalled marks, unfolded asking rows look at their cards again. */
export function prioOnActivity(e: { data: unknown }): void {
  try { applyStalled(JSON.parse(String(e.data))); } catch {}
  const known = pageList().knownSessions() as any[];
  const asking = new Set(known.filter((s) => s.asking).map((s) => s.id));
  const { open, cards } = prio.getState();
  const nextOpen = new Set([...open].filter((id) => asking.has(id)));
  const nextCards: Record<string, Cards> = {};
  for (const [id, c] of Object.entries(cards)) if (asking.has(id) && nextOpen.has(id)) nextCards[id] = c;
  prio.setState({ open: nextOpen, cards: nextCards });
  for (const id of nextOpen) void prioLoad(id);
  // (Stage 4.7l) a failed run's mark comes and goes in every view's row, not only with the next drawing of the list
  const now = JSON.stringify(known.filter((s) => typeof s.failed === "string" || (Array.isArray(s.failedAgents) && s.failedAgents.length) || L().priorityStalled(s)).map((s) => [s.id, s.failed, s.failedAgents, s.stalled, s.stalledAgents]));
  if (now !== marks) { marks = now; pageList().touch(); }
}
/** A session opened (hook sessionOpen 167): it keeps the group it had (not Needs you). */
export function prioOpened(id: string): void {
  hold = last[id] && last[id] !== "needs" ? { [id]: last[id]! } : {};
}
/** The view tab's count: what needs the person (every view). */
export function prioCount(l: { seen: any; since: any; marked: any }): number {
  return L().priorityCount((pageList().knownSessions() as any[]).filter((s) => !s.archived), l.seen, l.since, l.marked);
}

/** An asking row's cards: app.d/ask.js's nodes, made again when the cards change (not while the person types in one). */
function AskBox({ sid, cards }: { sid: string; cards: any[] }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || (box.childElementCount && box.contains(document.activeElement))) return;
    const make = V().askCardNode as ((sid: string, card: unknown) => Node) | undefined;
    box.replaceChildren(...(make ? cards.map((c) => make(sid, c)) : []));
  }, [sid, cards]);
  return <div ref={ref} className="prio-ask" data-for={sid} />;
}

/** A Needs-you row's line under it (and, for an asking one, its cards when unfolded). */
function Need({ s }: { s: any }): ReactNode {
  const t = useT();
  const open = useStore(prio, (p) => p.open.has(s.id)), c = useStore(prio, (p) => p.cards[s.id]);
  const need = L().priorityNeed(s), cards: any[] = c && c.cards ? c.cards : [];
  let body: ReactNode = null;
  if (need === "ask") {
    body = <>
      <Icon name="message" />
      <span className="prio-why">{cards.length ? L().askSummary(cards[0]) : t("ask.row")}</span>
      <button className="btn btn-outline btn-sm prio-answer" type="button" aria-expanded={open} onClick={() => toggle(s.id)}>{t(open ? "priority.hide" : "priority.answer")}</button>
    </>;
  } else if (need === "failed") body = <><Icon name="triangle-alert" /><span className="prio-why">{t("priority.failed", { why: s.failed })}</span></>;
  else if (need === "agents") body = <><Icon name="triangle-alert" /><span className="prio-why">{t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length })}</span></>;
  else if (need === "stalled") body = <><Icon name="triangle-alert" /><span className="prio-why">{L().priorityStalledText(s)}</span></>;
  const sub = <div className="prio-sub" data-for={s.id} data-need={need}>{body}</div>;
  if (need !== "ask" || !open) return sub;
  const sent = V().askSent as Set<string> | undefined;
  if (!c || (cards.length && cards.every((card) => sent && sent.has(`${s.id}\u0000${card.id}`)))) queueMicrotask(() => later(s.id));
  return <>
    {sub}
    {cards.length ? <AskBox sid={s.id} cards={cards} /> : <div className="prio-ask" data-for={s.id}><p className="s-empty">{t(c && c.failed ? "priority.loadFailed" : "priority.loading")}</p></div>}
  </>;
}

/** The view's nodes: the groups (head, rows, Needs-you lines) or its empty line. `row(s)` draws one row. */
export function priorityNodes(rows: any[], l: { seen: any; since: any; marked: any }, sid: string | null, row: (s: any) => ReactNode): ReactNode[] {
  const groups: { group: string; rows: any[] }[] = L().priorityGroups(rows, l.seen, l.since, sid && hold[sid] ? { [sid]: hold[sid] } : {}, l.marked);
  const out: ReactNode[] = [];
  last = {};
  for (const { group, rows: rs } of groups) {
    out.push(<div key={`pg:${group}`} className="group prio-group" data-group={group}>
      <span>{t(`priority.${group}`)}</span><span className="prio-n">{rs.length}</span>
      {group === "ready" ? <button className="link-btn prio-read" type="button" onClick={() => markAll(rs)}>{t("priority.markAll")}</button> : null}
    </div>);
    for (const s of rs) {
      last[s.id] = group;
      out.push(row(s));
      if (group === "needs") out.push(createElement(Need, { key: `need:${s.id}`, s }));
    }
  }
  if (!out.length) out.push(<p key="pe" className="s-empty">{t("priority.empty")}</p>);
  return out;
}

/** A failed run or failed subagents: a mark in the row, in every view (sessionRow slot 17); (Stage 5.0j) so is the stall watch's word. */
export function PrioMark({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const s = args[0] as any;
  const failed = typeof s.failed === "string" || (Array.isArray(s.failedAgents) && s.failedAgents.length);
  if (!failed && !L().priorityStalled(s)) return null;
  const l = typeof s.failed === "string" ? t("priority.failed", { why: s.failed }) : failed ? t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length }) : L().priorityStalledText(s);
  return <svg className={failed ? "i s-failed" : "i s-failed s-stalled"} aria-hidden="true" role="img" aria-label={l}><use href="#i-triangle-alert" /></svg>;
}

/** Test only. */
export function resetPrio(): void { hold = {}; last = {}; gen = 0; marks = ""; prio.setState({ open: new Set(), cards: {} }); }
