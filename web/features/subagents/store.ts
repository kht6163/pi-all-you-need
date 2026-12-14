// The open session's linked sessions (Stage 3.2h; teams 3.3g, D97; the area 5.8v, D321; React since Stage 8.4c): its
// children (state.subagents) and its team (state.team, kind "team"), their progress (state.linkedProgress, 5.2c), the
// child's own parent line (state.subagentOf / a member's lead), a phone's sheet of the overview's Agents group
// (Stage 10.0d, D471) and (Stage 10.4m, D502: back, D471 in part undone) the third column #lp and its fold (this
// browser's: localStorage piayn.linkedPanel "closed" / "open"; with no choice folded below 1200 px), which also lists
// the open session's running commands: the agent's background tasks (web/features/background's store) and a "!cmd"
// (state.shell.running).
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { asideOpen, asideRefresh, openAside } from "../aside/aside.ts";
import { bg, pillCount } from "../background/store.ts";
import { liveShown } from "../transcript/shown.ts";
import { linkedProgressOf, subagentCounts, subagentGroupCounts, subagentGroupText, subagentList, subagentParent, subagentRunFold } from "../../lib/subagents.ts";
import { teamMembers, teamOf, teamParent } from "../../lib/teams.ts";


/** A linked session of the open one (lib subagentList / teamMembers). */
export type Child = { name: string; id: string; status: string; kind?: string; asked?: string; error?: string; model?: { provider: string; modelId: string }; toolset?: string; /** (Stage 12.3d) when it last answered (state.subagents answeredAt; a member: none) */ endedAt?: number };
export type SaState = {
  children: Child[];
  /** Their progress by session id. */
  progress: Record<string, any>;
  /** The open child's parent line (lib subagentParent / teamParent), null when it is none. */
  parent: any;
  /** The open lead's relay count ({sent, max, paused}), or null. */
  relay: { sent: number; max: number; paused?: boolean } | null;
  /** (Stage 10.4m) The open session's running "!cmd" (state.shell.running), or null. */
  shell: { command: string; at?: number; id?: string; context?: boolean } | null;
  /** Counts the fold's changes (the fold itself is read from the storage and the screen's width). */
  fold: number;
  /** The chat's cards' groups by their row's key (saSyncCards: a new object, so every card draws again; a state's: only when they changed, Stage 12.1l). */
  runs: Record<string, { run: SaRun | null; fold: boolean }>;
};
export const saStore = createStore<SaState>(() => ({ children: [], progress: {}, parent: null, relay: null, shell: null, fold: 0, runs: {} }));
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
const cur = (): string => stores().session.getState().sid || "";
/** The open session has a live linked session. */
export const hasSubagents = (): boolean => !!cur() && !!subagentCounts(get().children);

let tabShown = false;
/** The Agents tab is in the panel's row while the open session has a live linked session; with none left (a state, not
 *  the gap while another session opens) an open Agents tab gives way to the overview. */
function syncAgentsTab(fromState: boolean): void {
  const has = hasSubagents();
  if (fromState && !has && asideOpen() === "agents") openAside("overview");
  if (has !== tabShown) { tabShown = has; asideRefresh(); }
}

const mobile = () => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;
/** (Stage 10.4m) How many commands run in the open session: its background tasks (web/features/background) and its "!cmd". */
export const lpCmdCount = (): number => (cur() ? pillCount(bg.getState(), cur()) + (get().shell ? 1 : 0) : 0);
/** (Stage 10.4m) The column has something: a live linked session or a running command. */
export const lpHas = (): boolean => hasSubagents() || lpCmdCount() > 0;

export const LP_KEY = "piayn.linkedPanel";
/** A screen wide enough for the panel beside the sidebar and a chat whose header stays one row (else it starts folded). */
export const lpRoomy = typeof matchMedia === "function" ? matchMedia("(min-width: 1200px)") : ({ matches: true, addEventListener() {} } as unknown as MediaQueryList);
/** Whether the panel is folded to its rail: this browser's choice, else folded below 1200 px. */
export function saFolded(): boolean {
  let v: string | null = null;
  try { v = localStorage.getItem(LP_KEY); } catch {}
  return v === "closed" || (v !== "open" && !lpRoomy.matches);
}
/** #app's column for the panel: open, closed (its rail), none (nothing to list: a phone's sheet closes too). */
export function saSyncArea(): void {
  const app = typeof document === "undefined" ? null : document.getElementById("app");
  if (!lpHas()) { if (app) delete app.dataset.lp; saSheetClose(false); return; }
  if (app) app.dataset.lp = saFolded() ? "closed" : "open";
}

/** The first row's link (else `or`) takes the focus. */
const focusFirst = (or: string) => ((document.querySelector("#sa-rows a[href]") || document.getElementById(or)) as HTMLElement | null)?.focus();
/** The first row's link takes the focus once the Agents tab (a lazy tab, Stage 12.3d) has drawn it (a few frames
 *  at most) — unless the focus moved meanwhile out of the panel (a click elsewhere, a menu): then it stays there (the
 *  panel itself puts it on its tab when it opens). */
function focusDrawn(was: Element | null = document.activeElement, tries = 120): void {
  const now = document.activeElement;
  if (now !== was && !(now && now.closest("#aside"))) return;
  const a = document.querySelector<HTMLElement>("#sa-tab #sa-rows a[href]");
  a?.focus();
  if (a && document.activeElement === a) return; // (Stage 10.0x) took it: a row in a hidden panel cannot, the next frame tries again
  if (tries > 0 && asideOpen() === "agents") requestAnimationFrame(() => focusDrawn(was, tries - 1));
}
/** The entries' "Subagents": the right panel's Agents tab (Stage 12.3d, D626; was the overview's group), its first row
 *  focused; a phone's sheet. */
export function openSubagents(): void {
  if (!hasSubagents()) return;
  if (mobile()) { saSheetOpen(); return; }
  openAside("agents");
  focusDrawn();
}
/** A phone's sheet: the area's body in it while it shows. */
export function saSheetOpen(): void {
  if (sheetStore.getState().open || !lpHas()) return;
  flushSync(() => { openSheet(sheetStore); });
  focusFirst("sa-close");
}
/** Closes it, its body back in the panel; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
export function saSheetClose(refocus = false): void {
  if (!sheetStore.getState().open) return;
  flushSync(() => closeSheet(sheetStore, refocus));
}

/**
 * (Stage 12.1l) The store takes `patch` (drawn before it returns) unless it changes nothing: its JSON is that of the last
 * patch of this `part` and the store still holds those values (the JSON of what it has now — nothing set or changed them
 * meanwhile: saClear, setSaChildren, a step's child changed in place). JSON, not references: the patch's values are
 * new objects on each state, and the state's own (shell, relay) may be changed in place. A state that changed nothing
 * here (most of a stream's) draws nothing and tells no subscriber.
 */
const lastSet = new Map<string, string>();
function setChanged(part: string, patch: Partial<SaState>, always = false): void {
  const json = JSON.stringify(patch);
  if (!always && lastSet.get(part) === json) {
    const s = get(), now: Partial<Record<keyof SaState, unknown>> = {};
    for (const k of Object.keys(patch) as (keyof SaState)[]) now[k] = s[k];
    if (JSON.stringify(now) === json) return;
  }
  flushSync(() => saStore.setState(patch));
  lastSet.set(part, json);
}

/** The open session's state: its children (cards, the area) and, for a child, its parent's line. Drawn before it returns. */
export function syncSubagents(state: unknown): void {
  const on = !!cur();
  const raw = on && state && Array.isArray((state as { subagents?: unknown }).subagents) ? (state as { subagents: any[] }).subagents : [];
  const ended = new Map<string, number>(raw.filter((s) => s && Number.isSafeInteger(s.answeredAt) && s.answeredAt > 0).map((s) => [String(s.id), s.answeredAt]));
  const children: Child[] = on ? [...subagentList(state).map((c: Child) => (ended.has(c.id) ? { ...c, endedAt: ended.get(c.id) } : c)), ...teamMembers(state)] : [];
  const progress = on ? linkedProgressOf(state) : {};
  const tm = on && state ? teamOf(state) : null;
  const run = on && state ? (state as { shell?: { running?: SaState["shell"] } }).shell?.running : null;
  const shell = run && typeof run.command === "string" ? run : null;
  setChanged("linked", { children, progress, shell, relay: tm && tm.role === "lead" ? tm.relay : null });
  syncCards(on ? state : null, false);
  saSyncArea();
  saSyncParent(state);
  syncAgentsTab(true);
}
/** A session opened or closed: none yet. */
export function saClear(): void {
  shownState = null;
  flushSync(() => saStore.setState({ children: [], progress: {}, relay: null, shell: null, runs: {} }));
  saSyncArea();
  saSyncParent(null);
  syncAgentsTab(false);
}
/** (window.__piayn) The children as they are; set: as given (a step's made-up ones). */
export const saChildren = (): Child[] => get().children;
export function setSaChildren(v: Child[]): void { flushSync(() => saStore.setState({ children: v })); syncAgentsTab(false); }

let saOwn = ""; // the child's own title the header took last ("<id>\n<title>"): a cached state never undoes a rename
/**
 * A child's line under the header: whose subagent it is (a member's lead and the other members), a link to it. Its own
 * title goes to the header once per title (children are in no list, so it would show its first message).
 */
export function saSyncParent(state: unknown): void {
  const id = cur();
  const p: any = id ? subagentParent(state) || teamParent(state) : null;
  if (!p) saOwn = "";
  else {
    const own = `${id}\n${p.ownTitle}`;
    if (p.ownTitle && saOwn !== own && !((page.knownSessions() ?? []) as { id: string }[]).some((s) => s && s.id === id)) {
      saOwn = own;
      page.setOwnTitle(id, p.ownTitle);
    }
  }
  setChanged("parent", { parent: p });
}

// ---- the chat's cards (items "subagent" and "team-member"): log row views (Cards.tsx SaCardRow, Stage 8.6l)
type CardNode = HTMLElement & { __saRun?: SaRun | null };
export type SaRun = { key: string; text: string; fold: number; open: boolean };
/** A card as a group sees it: its child's session and kind. */
type CardRef = { sid: string; kind: string };
/** A card's place in its group: the group's head (its first card's), and whether it is folded. */
type CardRun = { run: SaRun | null; fold: boolean };
/** The card's linked session, or null (kinds do not mix). */
export function saOf(n: { sid: string; kind: string }, children: Child[] = get().children): Child | null {
  const team = n.kind === "team";
  return children.find((x) => x.id === n.sid && saTeam(x) === team) || null;
}
/**
 * (Stage 5.2c) The cards one right after another (a turn's spawns): a group of two or more gets its counts in its first
 * card's head (`__saRun`), and one longer than the fold folds its finished cards (data-fold) until opened (saUnfolded).
 */
function groupRuns(g: CardRef[]): CardRun[] {
  const items = g.map((c) => { const s = saOf(c); return { id: c.sid, status: s ? s.status : "" }; });
  const fold = new Set(subagentRunFold(items));
  const key = g[0]!.sid, open = saUnfolded.has(key);
  return g.map((c, i) => ({
    run: g.length > 1 && i === 0 ? { key, text: subagentGroupText(subagentGroupCounts(items.filter((x) => x.status))), fold: fold.size, open } : null,
    fold: fold.has(c.sid) && !open,
  }));
}
/** (window.__piayn) The same on card nodes one after another (their previous sibling): `__saRun` and data-fold on each. */
export function saGroupCards(cards: CardNode[]): void {
  const groups: CardNode[][] = [];
  for (const n of cards) {
    const prev = n.previousElementSibling;
    if (prev && prev.classList.contains("sa-card") && groups.length && groups[groups.length - 1]!.at(-1) === prev) groups[groups.length - 1]!.push(n);
    else groups.push([n]);
  }
  for (const g of groups) {
    const runs = groupRuns(g.map((n) => ({ sid: n.dataset.sid!, kind: n.dataset.kind! })));
    g.forEach((n, i) => {
      n.__saRun = runs[i]!.run;
      if (runs[i]!.fold) n.dataset.fold = "1"; else delete n.dataset.fold;
    });
  }
}
/**
 * (Stage 8.8g3) The groups by the log's rows in order (transcript liveShown: the rows #col draws, before or without
 * their nodes — a card's view comes in a lazy chunk), by row key: a spawn card's rows one right after another are a
 * group. The loaded earlier rows (#hist) are not grouped, as before.
 */
export function saRunsOf(state: unknown): SaState["runs"] {
  const shown = liveShown(state);
  const runs: SaState["runs"] = {};
  let g: (CardRef & { key: string })[] = [];
  const flush = () => { if (g.length) groupRuns(g).forEach((r, i) => { runs[g[i]!.key] = r; }); g = []; };
  shown.items.forEach((it, i) => {
    if (it && (it.type === "subagent" || it.type === "team-member") && !it.queued) g.push({ key: shown.keys[i]!, sid: String(it.sessionId), kind: it.type === "team-member" ? "team" : "subagent" });
    else flush();
  });
  flush();
  return runs;
}
let shownState: unknown = null; // the open session's last state (its items: the cards' groups)
/**
 * The chat's cards: grouped by the log's rows (saRunsOf `state`, else the last one), each drawn again before it returns
 * (its status follows the children, also when a child changed in place; its group's head from `runs`).
 */
export function saSyncCards(state: unknown = shownState): void { syncCards(state, true); }
/** (Stage 12.1l) The same; from a state (`always` false): only when a group changed (a card's status follows the
 *  children and their progress, which it reads from the store itself — they are new objects when they changed). */
function syncCards(state: unknown, always: boolean): void {
  shownState = state;
  setChanged("runs", { runs: saRunsOf(state) }, always);
}
/** A group's fold opened or closed again. */
export function saToggleRun(key: string): void {
  if (!saUnfolded.delete(key)) saUnfolded.add(key);
  saSyncCards();
}
