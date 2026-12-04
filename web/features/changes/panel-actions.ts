// The Changes view's actions from the open panel (Stage 8.8g2, D432: split from ./store.ts): a row's diff, Revert,
// Refresh and the filter — the panel's lazy chunk (./ChangesPanel.tsx); the store, the badge's count and the list's load
// stay ./store.ts's (first chunk).
import { api } from "../../core/api.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { openViewer } from "../viewer/store.ts";
import { changes, FILTER_KEY, loadChanges, type ChangeRow, type Focus } from "./store.ts";

type Lent = { currentSession?: () => string; confirmDanger?: (o: Record<string, unknown>) => Promise<boolean> };
const lent = () => legacy() as Lent;
const cur = () => lent().currentSession?.() ?? "";
const errText = (key: string, err: unknown) => { const e = err as ApiError; return () => t(key, { error: pageLib().requestErrorText(e.code, e.message, e.params) }); };
const focusNext = (to: Focus["to"]): Focus => ({ n: changes.getState().focus.n + 1, to });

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
