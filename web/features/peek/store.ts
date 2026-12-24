// The session preview's state and its opening, closing and stream (Stage 5.8s, D320; React since Stage 8.4a): the first
// chunk's part. Its stream is the vanilla aux registry's (App.auxStream "peek", opened with legacy openAux: at most two
// aux streams a tab — a third, beside PiP's and another, is refused with aux_full and the preview says so); the
// registry's callbacks (index.ts) write here. Opened over another sheet (a board) it is one layer more: the sheets that
// show stay, inert behind it, its box moves after them (it shows above), and #app stays inert when it closes while one of
// them still shows.
import { createStore } from "zustand/vanilla";
import { unsaved, unsavedAsk } from "../../core/chunk.ts";
import { OPEN_MODALS } from "../../core/host-modal.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { plainClick } from "../../lib/core-ui.ts"; // (Stage 10.9c: not lib/peek.ts, the preview's chunk's)
import { sendIdDrop } from "../../lib/send-id.ts";

type Aux = { id: string; close(): void };


export type PeekState = SheetState & {
  /** The session shown, its name from the link and its kind (the icon: "team", "workflow", "session", else a subagent's). */
  id: string;
  label: string;
  kind: string;
  /** (Stage 10.8e, SM) A spawn card's link's data-peek-agent (JSON of the agent definition: its head's line, Body.tsx), or "". */
  agent: string;
  /** The sheets made inert behind it. */
  under: Element[];
  h: Aux | null;
  /** Its stream's last state; "connecting" | "reconnecting" | "" (open); deleted (or not found). */
  last: any;
  conn: string;
  gone: boolean;
  sending: boolean;
  err: (() => string) | null;
  /** The box's words (kept per session in this page: drafts). */
  text: string;
  /** Asks the log to its end (a message sent). */
  bottom: number;
  /**
   * (Stage 12.4b, D633) Opened from a Work map card (its data-f key): the box at its foot is that card's feedback box
   * (web/features/agent-graph/PeekFeedback.tsx), not a message box; "" otherwise.
   */
  card: string;
};
const initial = (): PeekState => ({ ...sheetClosed(), id: "", label: "", kind: "", agent: "", under: [], h: null, last: null, conn: "", gone: false, sending: false, err: null, text: "", bottom: 0, card: "" });
export const peekStore = createStore<PeekState>(() => initial());
/** session id -> the box's unsent words (this page). */
export const drafts = new Map<string, string>();
/** (Stage 13.1q) A subagent's session -> the one it came from (deleted with it), for the drafts above. */
const parents = new Map<string, string>();
/** Session `id` deleted: its words go, its subagents' too (a reload does not wait for them). */
export function forgetDrafts(id: string): void {
  for (const k of [...drafts.keys()]) if (k === id || parents.get(k) === id) { drafts.delete(k); parents.delete(k); }
}
unsaved.add(() => [...drafts.values()].some((v) => v.trim())); // (Stage 13.1i) a closed preview's too
/**
 * (Stage 13.2m) The words of a session deleted elsewhere (another tab, with its team's lead) go: the server says so. Not
 * read from the lists: a subagent's, an archived one's or one past the list's cap is in none and still there. Any other
 * answer (none in 5 s, an error, a proxy's 404) keeps them.
 */
export async function forgetGone(): Promise<void> {
  await Promise.all([...drafts].filter(([, v]) => v.trim()).map(async ([id]) => {
    try {
      const r = await fetch(`/api/sessions/${id}/state`, { credentials: "same-origin", signal: AbortSignal.timeout(5000) });
      if (r.status === 404 && (await r.json()).error === "no such session") forgetDrafts(id);
    } catch { /* kept */ }
  }));
}
unsavedAsk.add(forgetGone);
const set = (p: Partial<PeekState>) => peekStore.setState(p);
const get = () => peekStore.getState();

/** The open preview's session, streamed from nothing. */
function start(): void {
  const s = get();
  let h: Aux | null = null, conn = "connecting", err: PeekState["err"] = null;
  try { h = page.openAux("peek", s.id); }
  catch (e) { const x = e as Error & { code?: string }; conn = ""; err = () => (x.code === "aux_full" ? t("pip.full") : t("peek.failed", { error: x.message })); }
  set({ h, conn, err });
}

/**
 * Opens the preview of session `id` (another one's while it shows: that one in its place). `label`: its name; `kind`:
 * the icon; `opener`: where the focus goes back to.
 */
export function peekOpen(id: unknown, o: { label?: string; kind?: string; agent?: string; opener?: Element | null; card?: string } = {}): void {
  const sid = String(id || "");
  if (!/^\d{1,15}$/.test(sid) || sid === page.currentSession()) return;
  const s = get(), label = String(o.label || ""), kind = String(o.kind || ""), agent = String(o.agent || ""), card = String(o.card || "");
  if (s.open) { if (s.id !== sid) peekSwitch(sid, label, kind, agent); return; }
  // over another sheet (a board): that one stays, inert behind this one; else what a sheet's opening closes closes
  const box = document.getElementById("peek");
  const under = [...document.querySelectorAll(OPEN_MODALS)].filter((b) => b !== box);
  const was = under.length ? document.activeElement : page.sheetOpener() ?? null;
  for (const b of under) (b as HTMLElement).inert = true;
  if (box) document.body.append(box); // (after every sheet: it shows above the one it opened over)
  const opener = o.opener || (was && was !== document.body ? was : null);
  set({ open: true, refocus: false, opener, under, id: sid, label, kind, agent, last: null, conn: "connecting", gone: false, sending: false, err: null, text: drafts.get(sid) || "", card });
  start();
}
/** Another session in the open preview (a link inside it): the stream, the box and the log are that one's. */
function peekSwitch(sid: string, label: string, kind: string, agent: string): void {
  const h = get().h;
  set({ h: null });
  h?.close();
  set({ id: sid, label, kind, agent, last: null, conn: "connecting", gone: false, sending: false, err: null, text: drafts.get(sid) || "", card: "" });
  start();
}
/** Closes it; refocus: the focus goes back to where it was opened from (the frame does it, after the sheets under it are live again). */
export function peekClose(refocus: boolean): void {
  const s = get();
  if (!s.open) return;
  const h = s.h;
  for (const b of s.under) (b as HTMLElement).inert = false;
  set({ open: false, refocus, h: null, last: null, err: null, conn: "", sending: false });
  h?.close();
}
/** #app stays inert after it closed while a sheet it opened over still shows. */
export const underShows = (): boolean => get().under.some((b) => !(b as HTMLElement).hidden);
/** Go to session: the preview and the sheets under it close (the route changes), then, once their Back has landed, the session opens. */
export function peekGo(id: string): void {
  const done: Promise<void> = page.backStack?.close("peek") ?? Promise.resolve();
  page.closeOverlays("hashchange");
  void done.then(() => { location.hash = `#${id}`; });
}

// ---- its stream (App.auxStream "peek": index.ts)
/** A whole state each time something changed (another handle's: not this one's now). */
export function onState(state: unknown, h: Aux): void {
  const s = get();
  if (!s.open || h !== s.h) return;
  set({ last: state });
}
/** The stream (re)opened ("") or went down ("reconnecting"). */
export function onConn(k: string): void { if (get().open) set({ conn: k }); }
/** Its stream ended for good: deleted (or not found: "gone"). */
export function onClosed(h: Aux, why: string): void {
  const s = get();
  if (!s.open || h !== s.h) return;
  if (why === "gone") forgetDrafts(s.id);
  set({ h: null, conn: "", ...(why === "gone" ? { gone: true } : {}) });
}

/** The box's words: kept for the session; edited words end a kept request id (Stage 4.9d). */
export function setText(v: string): void {
  const s = get();
  if (!s.open) return;
  drafts.set(s.id, v);
  const up = s.last?.subagentOf?.sessionId;
  if (up) parents.set(s.id, String(up));
  set({ text: v });
  let st: Storage | null = null;
  try { st = localStorage; } catch {}
  sendIdDrop?.(st, s.id);
}

/** A link's plain click opens the preview (any other click, a new tab: its href, the browser's). */
export function linkClick(e: MouseEvent): void {
  const a = (e.target as Element | null)?.closest?.("a[data-peek]") as HTMLElement | null;
  if (!a || e.defaultPrevented || !plainClick(e) || a.dataset.peek === page.currentSession()) return;
  e.preventDefault();
  peekOpen(a.dataset.peek, { label: a.dataset.peekName || "", kind: a.dataset.peekKind || "", agent: a.dataset.peekAgent || "", opener: a });
}

/** Test only: closed and nothing kept. */
export function resetPeek(): void {
  peekStore.setState(initial());
  drafts.clear();
}
