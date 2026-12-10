// The session tree (Stage 3.6a, D125; React since Stage 8.5d): the sidebar nests a team's members right under their
// lead's row (one level). The order is lib sessionTreeRows (+ sessionTreeLines: the connector lines in a Projects view
// group, Stage 3.6g); a lead's row gets a fold button (first in the row, Row.tsx) and, folded, the number of members it
// hides (the sessionRow slot at 16, its old hook number). Folded leads are remembered in this browser (localStorage
// piayn.tree.collapsed); while searching nothing is folded (a lead's button shows expanded and is disabled). Opening a
// member unfolds its lead once (at the first drawing that lists the member), so a reload on #<member> shows it too.
// (Stage 11.3d, D570) By default the list leaves the members out (a lead's row has its team's state squares, web/
// features/sidebar/team.tsx); "Show members in the list" (this browser: piayn.tree.members "1") brings this tree back.
import { createStore } from "zustand/vanilla";
import { readTreeCollapsed, sessionTreeLines, sessionTreeRows, writeTreeCollapsed } from "../../lib/session-tree.ts";

const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

/** The folded leads (a new Set on each change: the list redraws). */
export const tree = createStore<{ collapsed: ReadonlySet<string>; members: boolean }>(() => ({ collapsed: new Set(), members: false }));
let loaded = false;
const MEMBERS = "piayn.tree.members";
const load = () => {
  if (loaded) return;
  loaded = true;
  let members = false;
  try { members = storage()?.getItem(MEMBERS) === "1"; } catch {}
  // (read at the list's first drawing, inside its render: the state in place, no listener told — nothing drew it yet)
  Object.assign(tree.getState(), { collapsed: readTreeCollapsed(storage()), members });
};
const collapsed = (): ReadonlySet<string> => { load(); return tree.getState().collapsed; };
/** (Stage 11.3d) Whether the list shows the team members (under their leads). */
export const membersShown = (): boolean => { load(); return tree.getState().members; };
/** (Stage 11.3d) "Show members in the list": on or off, remembered in this browser. */
export function setMembersShown(on: boolean): void {
  load();
  tree.setState({ members: on });
  try { const st = storage(); if (on) st?.setItem(MEMBERS, "1"); else st?.removeItem(MEMBERS); } catch {}
}
let pending: string | null = null; // a session just opened: its lead unfolds at the first drawing whose part holds its row

export type TreeEntry = { s: any; depth: number; kids: number; open: boolean; tree?: string; searching?: boolean; team?: any[]; hidden?: boolean };

function write(next: Set<string>): void {
  tree.setState({ collapsed: next });
  writeTreeCollapsed(storage(), next);
}

/** One list part's rows to draw, in order (the open member's lead unfolds first, once per open). */
export function treeRows(list: any[], ctx: { searching: boolean; grouped?: boolean }): TreeEntry[] {
  let folded = collapsed();
  if (pending && !membersShown()) pending = null; // (Stage 11.3d: no members listed, nothing to unfold — the lead's row says it holds the open member)
  if (pending) {
    const s = list.find((x) => x && x.id === pending);
    if (s) {
      pending = null;
      if (s.link && !s.link.ended && folded.has(s.link.sessionId)) {
        const next = new Set(folded);
        next.delete(s.link.sessionId);
        folded = next;
        queueMicrotask(() => write(next)); // (not during a render: the store's own write follows it)
      }
    }
  }
  const rows: TreeEntry[] = sessionTreeRows(list, { collapsed: folded, searching: ctx.searching, members: membersShown() });
  const out: TreeEntry[] = sessionTreeLines(rows, !!ctx.grouped);
  return ctx.searching ? out.map((e) => (e.kids ? { ...e, searching: true } : e)) : out;
}

/** Folds or unfolds a lead and remembers it. */
export function toggleLead(id: string): void {
  const next = new Set(collapsed());
  if (!next.delete(id)) next.add(id);
  write(next);
}

/** A session opened (hook sessionOpen 66): its lead unfolds at the next drawing that lists it. */
export function revealOpened(id: string, known: any[]): boolean {
  pending = id;
  const s = known.find((x) => x && x.id === id);
  return !!(s && s.link && collapsed().has(s.link.sessionId));
}

/** Test only: forget what was read. */
export function resetTree(): void { loaded = false; pending = null; tree.setState({ collapsed: new Set(), members: false }); }
