// The Recent view's state zones (Stage 4.1e, D193 as the Priority view; Stage 10.0a, D468, Q9: its tab gone, the zones
// over Recent's day groups, mock d1; lib priority; adapted from pi-pocket (MIT) 0.27.0 web/sessions.js Priority mode):
// Needs you (a question first, then a failed run, failed subagents, a stall: the row's second line says which), Working,
// Ready to read (Mark all read: every finished run in it seen, one marked unread by hand read again). An asking row's
// Answer unfolds its cards right under it (GET /api/sessions/:id/ask; web/features/ask AskCards, the dock's picks). The
// Recent tab counts what needs the person (every view: SideView in List.tsx). The open session keeps the zone it had
// when it was opened unless it then needs the person. Every row and head stays a flat child of #sessions. Failed runs,
// failed subagents and stalls are said by every view's row's second line (List.tsx lineOf; was a mark, slot 17).
import { createElement, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { syncRowStates } from "./marks.ts";
import { pageList } from "../../core/list.ts";
import { useT, t } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { AskCards } from "../ask/Dock.tsx";
import { askSent } from "../ask/store.ts";
import { priorityCount, priorityGroup, priorityNeed, priorityStalled } from "../../lib/priority.ts";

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
  setTimeout(() => { if (prio.getState().open.has(id) && stores().list.getState().view === "recent") void prioLoad(id); }, 800);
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
  if (moved) syncRowStates();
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
  const now = JSON.stringify(known.filter((s) => typeof s.failed === "string" || (Array.isArray(s.failedAgents) && s.failedAgents.length) || priorityStalled(s)).map((s) => [s.id, s.failed, s.failedAgents, s.stalled, s.stalledAgents]));
  if (now !== marks) { marks = now; pageList().touch(); }
}
/** A session opened (hook sessionOpen 167): it keeps the group it had (not Needs you). */
export function prioOpened(id: string): void {
  hold = last[id] && last[id] !== "needs" ? { [id]: last[id]! } : {};
}
/** The view tab's count: what needs the person (every view). */
export function prioCount(l: { seen: any; since: any; marked: any }): number {
  return priorityCount((pageList().knownSessions() as any[]).filter((s) => !s.archived), l.seen, l.since, l.marked);
}

/** An asking row's cards (web/features/ask: the same card as above the composer, its draft shared). */
function AskBox({ sid, cards }: { sid: string; cards: any[] }): ReactNode {
  return <div className="prio-ask" data-for={sid}><AskCards sid={sid} cards={cards} /></div>;
}

/** An asking row's Answer under it (Stage 10.0a: what it asks is the row's second line) and its cards when unfolded. */
function Need({ s }: { s: any }): ReactNode {
  const t = useT();
  const open = useStore(prio, (p) => p.open.has(s.id)), c = useStore(prio, (p) => p.cards[s.id]);
  const cards: any[] = c && c.cards ? c.cards : [];
  const sub = <div className="prio-sub" data-for={s.id} data-need="ask">
    <button className="btn btn-outline btn-sm prio-answer" type="button" aria-expanded={open} onClick={() => toggle(s.id)}>{t(open ? "priority.hide" : "priority.answer")}</button>
  </div>;
  if (!open) return sub;
  if (!c || (cards.length && cards.every((card) => askSent.has(`${s.id}\u0000${card.id}`)))) queueMicrotask(() => later(s.id));
  return <>
    {sub}
    {cards.length ? <AskBox sid={s.id} cards={cards} /> : <div className="prio-ask" data-for={s.id}><p className="s-empty">{t(c && c.failed ? "priority.loadFailed" : "priority.loading")}</p></div>}
  </>;
}

type Entry = { s: any };
/**
 * (Stage 10.0a, D468, Q9: mock d1) The Recent view's state zones over its day groups: Needs you, Working, Ready to read
 * (each a head with its count; Ready to read with Mark all read), then `rest` draws the quiet rows. `blocks`: the rows
 * as the session tree draws them, a lead with its members in one block; a block goes to its most pressing zone (a member
 * asking takes its lead's block to Needs you), the open session's block keeps the zone it had (unless it needs the
 * person). Needs you: by what it needs (a question first), then newest; Ready to read by when the run ended.
 */
export function stateZones<E extends Entry>(blocks: E[][], l: { seen: any; since: any; marked: any }, sid: string | null, row: (e: E) => ReactNode, rest: (es: E[]) => ReactNode[]): ReactNode[] {
  const by: Record<string, E[][]> = { needs: [], working: [], ready: [], quiet: [] };
  last = {};
  for (const b of blocks) {
    const root = b[0]!.s;
    let z = b.some((e) => priorityGroup(e.s, l.seen, l.since, l.marked) === "needs") ? "needs" : priorityGroup(root, l.seen, l.since, l.marked);
    const kept = sid && hold[sid] && b.some((e) => e.s.id === sid) ? hold[sid] : "";
    if (z !== "needs" && kept && kept !== "needs" && kept in by) z = kept;
    by[z]!.push(b);
    last[root.id] = z;
    for (const e of b) last[e.s.id] = z;
  }
  const rank = (b: E[]) => Math.min(...b.map((e) => NEED_RANK[priorityNeed(e.s)] ?? 4));
  by.needs!.sort((a, b) => rank(a) - rank(b) || (b[0]!.s.updatedAt || 0) - (a[0]!.s.updatedAt || 0));
  by.ready!.sort((a, b) => (b[0]!.s.endedAt || 0) - (a[0]!.s.endedAt || 0));
  const out: ReactNode[] = [];
  for (const z of ["needs", "working", "ready"]) {
    const bs = by[z]!;
    if (!bs.length) continue;
    const es = bs.flat();
    out.push(<div key={`pg:${z}`} className="group prio-group" data-group={z}>
      <span>{t(`priority.${z}`)}</span><span className="prio-n">{es.length}</span>
      {z === "ready" ? <button className="link-btn prio-read" type="button" onClick={() => markAll(es.map((e) => e.s))}>{t("priority.markAll")}</button> : null}
    </div>);
    for (const e of es) {
      out.push(row(e));
      if (z === "needs" && priorityNeed(e.s) === "ask") out.push(createElement(Need, { key: `need:${e.s.id}`, s: e.s }));
    }
  }
  out.push(...rest(by.quiet!.flat()));
  return out;
}
const NEED_RANK: Record<string, number> = { ask: 0, failed: 1, agents: 2, stalled: 3 };

/** Test only. */
export function resetPrio(): void { hold = {}; last = {}; gen = 0; marks = ""; prio.setState({ open: new Set(), cards: {} }); }
