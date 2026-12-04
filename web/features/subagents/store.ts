// The open session's linked sessions (Stage 3.2h; teams 3.3g, D97; the area 5.8v, D321; React since Stage 8.4c): its
// children (state.subagents) and its team (state.team, kind "team"), their progress (state.linkedProgress, 5.2c), the
// child's own parent line (state.subagentOf / a member's lead), the area's fold (this browser's: localStorage
// piayn.linkedPanel "closed" / "open"; with no choice folded below 1200 px) and a phone's sheet of it.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { legacy, pageLib } from "../../core/globals.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

const V = () => legacy() as any;
const L = () => pageLib();

/** A linked session of the open one (lib subagentList / teamMembers). */
export type Child = { name: string; id: string; status: string; kind?: string; asked?: string; error?: string; model?: { provider: string; modelId: string }; toolset?: string };
export type SaState = {
  children: Child[];
  /** Their progress by session id. */
  progress: Record<string, any>;
  /** The open child's parent line (lib subagentParent / teamParent), null when it is none. */
  parent: any;
  /** The open lead's relay count ({sent, max, paused}), or null. */
  relay: { sent: number; max: number; paused?: boolean } | null;
  /** Counts the fold's changes (the fold itself is read from the storage and the screen's width). */
  fold: number;
  /** The chat's cards' groups by their row's key (saSyncCards: a new object on each sync, so every card draws again). */
  runs: Record<string, { run: SaRun | null; fold: boolean }>;
};
export const saStore = createStore<SaState>(() => ({ children: [], progress: {}, parent: null, relay: null, fold: 0, runs: {} }));
const get = () => saStore.getState();
/** A phone's sheet of the area. */
export const sheetStore = createStore<SheetState>(() => sheetClosed());
/** The groups opened past their fold (their first card's session id), this tab. */
export const saUnfolded = new Set<string>();

/** Whether an item of the list is a team member's (else a subagent's). */
export const saTeam = (s: { kind?: string } | null | undefined): boolean => !!s && s.kind === "team";
/** The icon of a kind (a team: users since Stage 3.4w). */
export const saIcon = (team: boolean): string => (team ? "users" : "sparkle");
/** The list's (and its entries') name: subagents only, a team only, or both. */
export function saTitleKey(children: Child[] = get().children): string {
  const team = children.some(saTeam), sub = children.some((s) => !saTeam(s));
  return team && sub ? "team.listLinked" : team ? "team.list" : "sa.list";
}
const cur = (): string => V().currentSession?.() || "";
/** The open session has a live linked session. */
export const hasSubagents = (): boolean => !!cur() && !!L().subagentCounts(get().children);

const LP_KEY = "piayn.linkedPanel";
/** A screen wide enough for the panel beside the sidebar and a chat whose header stays one row (else it starts folded). */
export const lpRoomy = typeof matchMedia === "function" ? matchMedia("(min-width: 1200px)") : ({ matches: true, addEventListener() {} } as unknown as MediaQueryList);
const mobile = () => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;
/** Whether the panel is folded to its rail: this browser's choice, else folded below 1200 px. */
export function saFolded(): boolean {
  let v: string | null = null;
  try { v = localStorage.getItem(LP_KEY); } catch {}
  return v === "closed" || (v !== "open" && !lpRoomy.matches);
}
/** #app's column for the panel: open, closed (its rail), none. */
export function saSyncArea(): void {
  const app = document.getElementById("app");
  const n = cur() ? L().subagentCounts(get().children) : null;
  if (!n) { if (app) delete app.dataset.lp; saSheetClose(false); return; }
  if (app) app.dataset.lp = saFolded() ? "closed" : "open";
}
/** Folds the panel to its rail (or unfolds it), this browser's choice from now on; `by`: a person's (the focus stays on the button). */
export function saFold(folded: boolean, by: boolean): void {
  try { localStorage.setItem(LP_KEY, folded ? "closed" : "open"); } catch {}
  const app = document.getElementById("app");
  if (app && app.dataset.lp) app.dataset.lp = folded ? "closed" : "open";
  flushSync(() => saStore.setState((s) => ({ fold: s.fold + 1 })));
  if (by) document.getElementById("lp-fold")?.focus();
}
/** The first row's link (else `or`) takes the focus. */
const focusFirst = (or: string) => ((document.querySelector("#sa-rows a[href]") || document.getElementById(or)) as HTMLElement | null)?.focus();
/** The entries' "Subagents": the panel unfolded and its first row focused; a phone's sheet. */
export function openSubagents(): void {
  if (!hasSubagents()) return;
  if (mobile()) { saSheetOpen(); return; }
  if (saFolded()) saFold(false, false);
  focusFirst("lp-fold");
}
/** A phone's sheet: the area's body in it while it shows. */
export function saSheetOpen(): void {
  if (sheetStore.getState().open || !hasSubagents()) return;
  flushSync(() => { openSheet(sheetStore); });
  focusFirst("sa-close");
}
/** Closes it, its body back in the panel; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
export function saSheetClose(refocus = false): void {
  if (!sheetStore.getState().open) return;
  flushSync(() => closeSheet(sheetStore, refocus));
}

/** The open session's state: its children (cards, the area) and, for a child, its parent's line. Drawn before it returns. */
export function syncSubagents(state: unknown): void {
  const on = !!cur();
  const children: Child[] = on ? [...L().subagentList(state), ...L().teamMembers(state)] : [];
  const progress = on ? L().linkedProgressOf(state) : {};
  const tm = on && state ? L().teamOf(state) : null;
  flushSync(() => saStore.setState({ children, progress, relay: tm && tm.role === "lead" ? tm.relay : null }));
  saSyncCards();
  saSyncArea();
  saSyncParent(state);
}
/** A session opened or closed: none yet. */
export function saClear(): void {
  flushSync(() => saStore.setState({ children: [], progress: {}, relay: null, runs: {} }));
  saSyncArea();
  saSyncParent(null);
}
/** (window.__piayn) The children as they are; set: as given (a step's made-up ones). */
export const saChildren = (): Child[] => get().children;
export function setSaChildren(v: Child[]): void { flushSync(() => saStore.setState({ children: v })); }

let saOwn = ""; // the child's own title the header took last ("<id>\n<title>"): a cached state never undoes a rename
/**
 * A child's line under the header: whose subagent it is (a member's lead and the other members), a link to it. Its own
 * title goes to the header once per title (children are in no list, so it would show its first message).
 */
export function saSyncParent(state: unknown): void {
  const id = cur();
  const p = id ? L().subagentParent(state) || L().teamParent(state) : null;
  if (!p) saOwn = "";
  else {
    const own = `${id}\n${p.ownTitle}`;
    if (p.ownTitle && saOwn !== own && !((V().knownSessions?.() ?? []) as { id: string }[]).some((s) => s && s.id === id)) {
      saOwn = own;
      V().setOwnTitle?.(id, p.ownTitle);
    }
  }
  flushSync(() => saStore.setState({ parent: p }));
}

// ---- the chat's cards (items "subagent" and "team-member"): log row views (Cards.tsx SaCardRow, Stage 8.6l)
type CardNode = HTMLElement & { __saRun?: SaRun | null };
export type SaRun = { key: string; text: string; fold: number; open: boolean };
/** The card's linked session, or null (kinds do not mix). */
export function saOf(n: { sid: string; kind: string }, children: Child[] = get().children): Child | null {
  const team = n.kind === "team";
  return children.find((x) => x.id === n.sid && saTeam(x) === team) || null;
}
/**
 * (Stage 5.2c) The cards one right after another (a turn's spawns): a group of two or more gets its counts in its first
 * card's head (`__saRun`), and one longer than the fold folds its finished cards (data-fold) until opened (saUnfolded).
 */
export function saGroupCards(cards: CardNode[]): void {
  const groups: CardNode[][] = [];
  for (const n of cards) {
    const prev = n.previousElementSibling;
    if (prev && prev.classList.contains("sa-card") && groups.length && groups[groups.length - 1]!.at(-1) === prev) groups[groups.length - 1]!.push(n);
    else groups.push([n]);
  }
  for (const g of groups) {
    const items = g.map((n) => { const s = saOf({ sid: n.dataset.sid!, kind: n.dataset.kind! }); return { id: n.dataset.sid!, status: s ? s.status : "" }; });
    const fold = new Set(L().subagentRunFold(items));
    const key = g[0]!.dataset.sid!, open = saUnfolded.has(key);
    g.forEach((n, i) => {
      n.__saRun = g.length > 1 && i === 0 ? { key, text: L().subagentGroupText(L().subagentGroupCounts(items.filter((x) => x.status))), fold: fold.size, open } : null;
      if (fold.has(n.dataset.sid) && !open) n.dataset.fold = "1"; else delete n.dataset.fold;
    });
  }
}
/**
 * The chat's cards: grouped by where they are in the log (saGroupCards on the row nodes), each drawn again before it
 * returns (its status follows the children, also when a child changed in place; its group's head from `runs`).
 */
export function saSyncCards(): void {
  const col = document.getElementById("col");
  if (!col) return;
  const cards = [...col.querySelectorAll<CardNode>(".sa-card")];
  saGroupCards(cards);
  const runs: SaState["runs"] = {};
  for (const n of cards) if (n.dataset.key) runs[n.dataset.key] = { run: n.__saRun ?? null, fold: !!n.dataset.fold };
  flushSync(() => saStore.setState({ runs }));
}
/** A group's fold opened or closed again. */
export function saToggleRun(key: string): void {
  if (!saUnfolded.delete(key)) saUnfolded.add(key);
  saSyncCards();
}
