// Background tasks' requests (Stage 9.1g, D442: out of ./store.ts, a lazy chunk; 8.8w3's way, as web/features/running/
// requests.ts): GET /api/background (every session's running counts, the panel's "all" view), a session's tasks, a
// task's output and its pieces, Stop, and the background switch card's limit. ./store.ts keeps the state the first screen
// reads (the counts, the open session's tasks, the panel) and the events' doors; it calls these through withReq (now
// when this module is here, else in the order asked once it came).
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { renderExtensions } from "../extensions/shared.ts";
import { bgBound, bgCountsApply, bgCountsOf, bgMerge } from "../../lib/background.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { bg, errText, heard, loggedOut, panel, plugRequests, sessionTasks, type Task } from "./store.ts";

const cur = () => page.currentSession() || "";

/**
 * (Stage 4.8g, D243) GET /api/background answers in the order asked (an answer older than one taken is left out), and
 * the `background` events heard while it was on its way (./store.ts heard, numbered) are applied to its counts again
 * (the newest event per session), as the open session's own state.
 */
let asked = 0, taken = 0;
function countsTaken(r: { running?: unknown }, ask: number, h: number): Record<string, number> | null {
  if (ask < taken) return null;
  taken = ask;
  let next = bgCountsOf(r.running);
  for (const { n, d } of heard.map.values()) if (n > h) next = bgCountsApply(next, d);
  const s = bg.getState().session, c = cur();
  if (c && s) next = bgCountsApply(next, { id: c, running: s.running || 0 });
  return next;
}
function countsChanged(next: Record<string, number>): void {
  if (JSON.stringify(next) === JSON.stringify(bg.getState().counts)) return;
  bg.setState({ counts: next });
  page.renderSessions();
}
/** GET /api/background: every session's running tasks (a stream (re)opened, the switch's card). */
export async function bgLoadCounts(): Promise<void> {
  const ask = ++asked, h = heard.n;
  try {
    const r = (await api("/api/background")) as { running?: Task[]; enabled?: boolean; limit?: number; heavy?: number };
    const next = countsTaken(r, ask, h);
    if (!next) return;
    bg.setState({ info: { enabled: r.enabled === true, limit: r.limit ?? null, heavy: r.heavy ?? null } });
    if (panel.getState().open && panel.getState().view === "all") panel.setState({ all: tailsOf(Array.isArray(r.running) ? r.running : []) });
    countsChanged(next);
  } catch {}
}
export async function bgLoadAll(): Promise<void> {
  const ask = ++asked, h = heard.n;
  try {
    const r = (await api("/api/background")) as { running?: Task[]; enabled?: boolean; limit?: number; heavy?: number };
    if (!panel.getState().open) return;
    const next = countsTaken(r, ask, h);
    if (!next) return; // (a newer answer is shown)
    bg.setState({ info: { enabled: r.enabled === true, limit: r.limit ?? null, heavy: r.heavy ?? null } });
    panel.setState({ all: tailsOf(Array.isArray(r.running) ? r.running : []) });
    countsChanged(next);
  } catch (err) { if (panel.getState().open && !loggedOut(err)) panel.setState({ msg: t("bg.loadFailed", { error: errText(err) }) }); }
}
export async function bgLoadSession(): Promise<void> {
  const sid = panel.getState().open ? panel.getState().sid : null;
  if (!sid) return;
  const fresh = sessionTasks.ask();
  try {
    const r = (await api(`/api/sessions/${sid}/background`)) as { tasks?: Task[]; enabled?: boolean; limit?: number };
    if (!panel.getState().open || panel.getState().sid !== sid) return;
    bg.setState({ info: { enabled: r.enabled === true, limit: r.limit ?? null } });
    const list = tailsOf(Array.isArray(r.tasks) ? r.tasks : []); // (the previews also when a newer state keeps its tasks)
    if (fresh()) panel.setState({ tasks: list });
  } catch (err) { if (panel.getState().open && !loggedOut(err)) panel.setState({ msg: t("bg.loadFailed", { error: errText(err) }) }); }
}
/** The panel's list for its view ("all": every session's, else the session's). */
export function bgLoadView(): void { if (panel.getState().view === "all") void bgLoadAll(); else void bgLoadSession(); }

/** Reads the end of the chosen task's output (or from the buffer's end after a gap), then the pieces that came meanwhile. */
export async function bgLoadOutput(fromEnd?: boolean): Promise<void> {
  const p = panel.getState();
  if (!p.open || !p.selected || !p.sid) return;
  if (p.loading) { panel.setState({ again: true }); return; }
  const sid = p.sid, id = p.selected, from = fromEnd && p.buf ? p.buf.to : undefined;
  panel.setState({ loading: true });
  try {
    const r = (await api(`/api/sessions/${sid}/background/${encodeURIComponent(id)}${from !== undefined ? `?from=${from}` : ""}`)) as { from: number; to: number; text?: string; task?: Task };
    const q = panel.getState();
    if (!q.open || q.sid !== sid || q.selected !== id) return;
    if (from !== undefined && q.buf && r.from === q.buf.to) {
      const m = bgMerge(q.buf, { from: r.from, to: r.to, text: r.text });
      if (m) panel.setState({ buf: m, draw: { n: q.draw.n + 1, full: !!m.cut } });
    } else panel.setState({ buf: bgBound({ from: r.from, to: r.to, text: r.text || "", trimmed: r.from > 0 }), draw: { n: q.draw.n + 1, full: true } });
    // its view (status, bytes) from the answer
    if (r.task) panel.setState((x) => ({ tasks: x.tasks.map((k) => (k.id === id ? r.task! : k)) }));
    const queue = panel.getState().queue;
    panel.setState({ queue: [] });
    for (const piece of queue) bgPiece(piece);
  } catch (err) {
    if (panel.getState().open && !loggedOut(err)) panel.setState({ msg: t("bg.loadFailed", { error: errText(err) }) });
  } finally {
    if (panel.getState().open) { const again = panel.getState().again; panel.setState({ loading: false, again: false }); if (again) void bgLoadOutput(true); }
  }
}
// ---- (Stage 12.4a, D631; mock composer-lines ④) a list row's preview: the output's last lines
/** How many characters of a task's output end the panel keeps for its row. */
const TAIL_KEEP = 2000;
/** `list` (a list's answer): each task's tail (the server's last lines, display-masked) kept for its row; the list. Its
 *  last line is taken as whole: a piece after it starts a new line (rarely a line half written then; two lines run
 *  together would be the worse slip). */
function tailsOf(list: Task[]): Task[] {
  const tails = { ...panel.getState().tails };
  for (const k of list) if (k && Array.isArray(k.tail)) tails[k.id] = k.tail.filter((l) => typeof l === "string").map((l) => `${l}\n`).join("");
  panel.setState({ tails });
  return list;
}
/** A `bg-output` piece of any of the open session's tasks: its row's preview goes on (./store.ts onBgOutput). */
export function bgTailPiece(piece: unknown): void {
  const d = piece as { task?: unknown; text?: unknown } | null;
  if (!d || typeof d.task !== "string" || typeof d.text !== "string" || !d.text) return;
  const tails = panel.getState().tails ?? {}, was = tails[d.task];
  panel.setState({ tails: { ...tails, [d.task]: `${was ?? ""}${d.text}`.slice(-TAIL_KEEP) } });
}
/** One `bg-output` piece of the chosen task: appended, or the rest read again after a gap. */
export function bgPiece(piece: unknown): void {
  const p = panel.getState();
  if (!p.open || !p.buf) return;
  const m = bgMerge(p.buf, piece);
  if (!m) { void bgLoadOutput(true); return; }
  if (m.add || m.cut) panel.setState({ buf: m, draw: { n: p.draw.n + 1, full: !!m.cut } });
  else panel.setState({ buf: m });
}

/** Stop a task; the list asks again. */
export async function bgStop(sid: string | null | undefined, id: string, btn?: HTMLButtonElement | null): Promise<void> {
  if (!sid || !id) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/sessions/${sid}/background/stop`, { method: "POST", body: JSON.stringify({ id }) });
    if (panel.getState().open) panel.setState({ msg: t("bg.stopped") });
    bgLoadView();
  } catch (err) {
    if (btn) btn.disabled = false;
    if (!loggedOut(err) && panel.getState().open) panel.setState({ msg: t("bg.stopFailed", { error: errText(err) }) });
  }
}

// ---- Settings > Extensions: the background switch card's limit (./index.ts bgLimitCard draws it)
/** The extensions tab drawn again when it shows (true then). */
export const redrawExtensions = (): boolean => {
  const ui = stores().ui.getState();
  if (ui.page !== "settings" || ui.settingsTab !== "extensions") return false;
  renderExtensions(); // (Stage 8.9g: imported, was PiaynBridge.provided.extensionsRedraw)
  return true;
};
/** A stepper's save: the running tasks per session (limit), or (Stage 10.9g, D542) the heavy tasks at once (heavy). */
export async function bgSaveLimit(n: number, d: number, key: "limit" | "heavy" = "limit"): Promise<void> {
  try {
    const r = (await api("/api/background", { method: "POST", body: JSON.stringify({ [key]: n }) })) as { limit?: number; heavy?: number };
    bg.setState((x) => ({ info: { ...x.info, [key]: r[key] ?? null } }));
  } catch (err) {
    const e = err as Error & { code?: string; params?: Record<string, unknown> };
    if (!(e.message === "unauthorized" && !e.code)) page.notice(() => t("bg.limitFailed", { error: requestErrorText(e.code, e.message, e.params) }));
  }
  if (redrawExtensions()) {
    // (the card's part was built again: the focus goes back to the button pressed, or the other one at an end)
    const same = document.querySelector<HTMLButtonElement>(`#se-list .bg-${key}-step[data-bg-step="${d}"]`);
    const other = document.querySelector<HTMLButtonElement>(`#se-list .bg-${key}-step[data-bg-step="${-d}"]`);
    (same && !same.disabled ? same : other)?.focus();
  }
}

plugRequests({ bgLoadCounts, bgLoadAll, bgLoadSession, bgLoadView, bgLoadOutput, bgPiece, bgTailPiece, bgStop, redrawExtensions, bgSaveLimit });
