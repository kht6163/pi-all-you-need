// The Changes view's state (Stage 2.5a, after pi-pocket (MIT) web/diff.js DiffReview; React since Stage 8.3e): GET
// /api/sessions/:id/changes lists the session folder's uncommitted changes and the files the agent edited (byPi;
// piOnly), a row opens its diff (GET /changes/diff) with Revert (#confirm first; POST /changes/revert); "π only" is
// remembered (piayn.changesFilter). The header button's badge counts the open session's changed files: asked when a
// session opens and when an idle state holds a tool call newer than the last idle state's (changeLooks: the count under
// way per session, asked once more after it when a run ended meanwhile; a deleted session's look asks nothing again).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { openViewer } from "../viewer/store.ts";

export type ChangeRow = { path: string; from?: string; status: string; added?: number; removed?: number; byPi?: boolean; noChange?: boolean; masked?: boolean; conflict?: boolean; entryId?: number };
export type ChangeList = { git: boolean; noCommits?: boolean; files: ChangeRow[]; more?: number; piOnly: ChangeRow[] };
export type Msg = { text: () => string; ok: boolean };
/** Where the focus goes after the next draw: the close button, the body, or a list row by path. */
export type Focus = { n: number; to: "close" | "body" | { row: string } };

export type ChangesState = {
  open: boolean;
  seq: number;
  sid: string;
  data: ChangeList | null;
  error: (() => string) | null;
  loading: boolean;
  filter: "all" | "pi";
  file: ChangeRow | null;
  diff: { diff: string; truncated?: boolean } | null;
  diffError: (() => string) | null;
  msg: Msg | null;
  reverting: boolean;
  opener: Element | null;
  focus: Focus;
  /** The badge: each session's count (the newest list seen), and the open session. */
  counts: Record<string, number>;
  current: string;
};

const FILTER_KEY = "piayn.changesFilter";
const storedFilter = (): "all" | "pi" => { try { return localStorage.getItem(FILTER_KEY) === "pi" ? "pi" : "all"; } catch { return "all"; } };

export const changes = createStore<ChangesState>(() => ({
  open: false, seq: 0, sid: "", data: null, error: null, loading: false, filter: storedFilter(), file: null, diff: null, diffError: null, msg: null,
  reverting: false, opener: null, focus: { n: 0, to: "close" }, counts: {}, current: "",
}));
/** sid -> the count request under way ({again}: asked again meanwhile: once more after it; {gone}: the session deleted). */
export const changeLooks = new Map<string, { again: boolean; gone: boolean }>();

type Lent = { currentSession?: () => string; closeOverlays?: (o: string) => void; confirmDanger?: (o: Record<string, unknown>) => Promise<boolean> };
const lent = () => legacy() as Lent;
const cur = () => lent().currentSession?.() ?? "";
const errText = (key: string, err: unknown) => { const e = err as ApiError; return () => t(key, { error: pageLib().requestErrorText(e.code, e.message, e.params) }); };
const focusNext = (to: Focus["to"]): Focus => ({ n: changes.getState().focus.n + 1, to });

function setCount(sid: string, n: number): void {
  changes.setState((s) => ({ counts: { ...s.counts, [sid]: n } }));
}

/** The badge's count again (quietly: a failure leaves it as it was); the open panel's own list when it shows the session. */
export function refreshChangeCount(sid: string): void {
  if (!sid) return;
  const s = changes.getState();
  if (s.open && s.sid === sid && !s.file) { void loadChanges(); return; }
  const under = changeLooks.get(sid);
  if (under) { under.again = true; return; } // a run that ended while the last look ran: its files may be newer
  const look = { again: false, gone: false };
  changeLooks.set(sid, look);
  api(pageLib().changesUrl(sid)).then((c) => { if (!look.gone) setCount(sid, pageLib().changeCount(c)); }, () => {}).finally(() => {
    if (changeLooks.get(sid) === look) changeLooks.delete(sid);
    if (look.again && !look.gone) refreshChangeCount(sid);
  });
}

/**
 * After a state of the open session: when it is idle and holds a tool call newer than the last idle state did, its
 * files may have changed: the badge (or the open list) is counted again. (Not on busy -> idle alone: a quick run's
 * states can all arrive idle.) seen: the newest entry of the last idle state; null right after a session opens. busy: a
 * busy state came since the last idle one (a session opened mid-run: its first idle state counts again).
 */
const after = { seen: null as number | null, busy: false };
export function syncChangesAfter(state: { busy?: boolean; items: { entryId?: unknown; type?: string }[] }): void {
  if (state.busy) { after.busy = true; return; }
  let top = 0, tool = 0;
  for (const it of state.items) if (typeof it.entryId === "number") { top = Math.max(top, it.entryId); if (it.type === "tool") tool = Math.max(tool, it.entryId); }
  if (after.seen !== null ? tool > after.seen : after.busy) refreshChangeCount(cur());
  after.seen = top;
  after.busy = false;
}

/** Another session opened: another session's panel closes; the badge is this one's changed files. */
export function changesSessionOpen(id: string): void {
  const s = changes.getState();
  if (s.open && s.sid !== id) closeChanges();
  after.seen = null;
  after.busy = false;
  changes.setState({ current: id });
  refreshChangeCount(id);
}
/** The open session closed (or deleted): its count goes, its panel closes. */
export function changesSessionClose(id: string): void {
  const s = changes.getState();
  const counts = { ...s.counts };
  delete counts[id];
  changes.setState({ counts, current: cur() });
  if (s.open && s.sid === id) closeChanges();
}
/** (Stage 4.8f, D242) a deleted session: its look under way asks nothing again (a 404) and counts nothing; its panel closes. */
export function changesSessionForget(id: string): void {
  const look = changeLooks.get(id);
  if (look) { look.gone = true; changeLooks.delete(id); }
  const s = changes.getState();
  if (id in s.counts) { const counts = { ...s.counts }; delete counts[id]; changes.setState({ counts }); }
  if (s.open && s.sid === id) closeChanges();
}

/** Opens the view on session `sid` (default: the open one). */
export function openChanges(sid?: string): void {
  const id = sid || cur();
  if (!id) return;
  lent().closeOverlays?.("open:overlay");
  const was = changes.getState(), a = document.activeElement;
  changes.setState({
    open: true, seq: was.seq + 1, sid: id, data: was.open && was.sid === id ? was.data : null, error: null, loading: false, filter: storedFilter(),
    file: null, diff: null, diffError: null, msg: null, reverting: false,
    opener: was.open ? was.opener : a && a !== document.body ? a : null, focus: focusNext("close"),
  });
  void loadChanges();
}

/** Closes it; the focus goes back to where it was opened from. */
export function closeChanges(): void {
  if (!changes.getState().open) return;
  changes.setState({ open: false, data: null, file: null, diff: null, msg: null });
}

export async function loadChanges(): Promise<void> {
  const s0 = changes.getState();
  if (!s0.open) return;
  const { seq, sid } = s0;
  const live = () => changes.getState().open && changes.getState().seq === seq;
  changes.setState({ loading: true });
  try {
    const c = (await api(pageLib().changesUrl(sid))) as ChangeList;
    setCount(sid, pageLib().changeCount(c));
    if (!live()) return;
    const s = changes.getState();
    // the open file: its row again (its counts may have moved); gone (reverted, committed): back to the list
    let file = s.file, diff = s.diff;
    if (file) {
      const f = file;
      const row = (pageLib().changeRows(c, false) as ChangeRow[]).find((r) => r.path === f.path && !!r.noChange === !!f.noChange);
      if (row) file = row; else { file = null; diff = null; }
    }
    changes.setState({ data: c, error: null, file, diff, loading: false });
  } catch (err) {
    if (!live()) return;
    if (loggedOut(err)) return; // the login form closed the panel
    changes.setState({ error: errText("changes.failed", err), loading: false });
  }
}

/** One file's diff: a row of the list (noChange rows open the file viewer instead). */
export async function openChangeFile(row: ChangeRow): Promise<void> {
  const s = changes.getState();
  if (!s.open || !row || row.masked) return;
  if (row.noChange) { if (s.sid === cur()) openViewer(row.path); return; }
  const seq = s.seq;
  changes.setState({ file: row, diff: null, diffError: null, msg: null, focus: focusNext("body") });
  const live = () => { const x = changes.getState(); return x.open && x.seq === seq && x.file === row; };
  try {
    const d = (await api(pageLib().changesUrl(s.sid, row.path))) as { diff: string; truncated?: boolean };
    if (!live()) return;
    changes.setState({ diff: d });
  } catch (err) {
    if (!live()) return;
    if (loggedOut(err)) return;
    changes.setState({ diffError: errText("changes.diffFailed", err) });
  }
}

export function backToChangeList(): void {
  const s = changes.getState();
  if (!s.open || !s.file) return;
  changes.setState({ file: null, diff: null, diffError: null, msg: null, focus: focusNext({ row: s.file.path }) });
}

export async function revertChange(): Promise<void> {
  const st = changes.getState(), f = st.file;
  if (!st.open || !f || f.noChange || f.masked) return;
  const fresh = f.status === "??" || f.status === "A";
  const ok = await lent().confirmDanger?.({
    title: () => t("changes.revertTitle", { path: f.path }),
    body: () => [["", t(fresh ? "changes.revertBodyNew" : "changes.revertBody")], ["cf-note", t("changes.revertNote")]],
    ok: () => t("changes.revertYes"),
    cancel: () => t("changes.revertCancel"),
  });
  const live = () => { const x = changes.getState(); return x.open && x.seq === st.seq; };
  if (!ok || !live() || changes.getState().file !== f) return;
  changes.setState({ reverting: true });
  try {
    const r = (await api(`/api/sessions/${encodeURIComponent(st.sid)}/changes/revert`, { method: "POST", body: JSON.stringify({ path: f.path }) })) as { kind?: string };
    if (!live()) return;
    changes.setState({ file: null, diff: null, diffError: null, reverting: false, msg: { text: () => t(r.kind === "deleted" ? "changes.revertedDeleted" : "changes.reverted", { path: f.path }), ok: true }, focus: focusNext("body") });
    void loadChanges();
  } catch (err) {
    if (!live()) return;
    if (loggedOut(err)) return;
    changes.setState({ reverting: false, msg: { text: errText("changes.revertFailed", err), ok: false } });
  } finally { if (live() && changes.getState().reverting) changes.setState({ reverting: false }); }
}

/** Refresh: the list again; an open file's diff again (when it still has a change). */
export function refreshChanges(): void {
  const s = changes.getState();
  if (!s.open) return;
  changes.setState({ msg: null });
  if (!s.file) { void loadChanges(); return; }
  const row = s.file;
  changes.setState({ file: null });
  void loadChanges().then(() => {
    const x = changes.getState();
    if (!x.open || x.file) return;
    const again = (pageLib().changeRows(x.data, false) as ChangeRow[]).find((r) => r.path === row.path && !r.noChange);
    if (again) void openChangeFile(again);
  });
}

/** "All" or "π only" (remembered in this browser). */
export function setChangesFilter(filter: "all" | "pi"): void {
  try { localStorage.setItem(FILTER_KEY, filter); } catch {}
  changes.setState({ filter, msg: null });
}

