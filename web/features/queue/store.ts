// A queued message's actions and the held messages (Stage 3.8c, D146; 4.1g, D195; 5.0d, D263; React since Stage 8.6g:
// was app.js's queue block and public/app.d/held.js). One row of actions is open at a time (`open`), Interrupt asks for
// a second tap within 4 s (`armed`), one request per message at a time (`moving`); the held list's View and its one
// request at a time. Every answer is followed by the next SSE state (the bubble or the list draws again from it).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export type QueueUi = { open: string | null; armed: string | null; moving: ReadonlySet<string>; heldBusy: boolean };
export const queueUi = createStore<QueueUi>(() => ({ open: null, armed: null, moving: new Set(), heldBusy: false }));

const sid = (): string | null => stores().session.getState().sid;
const errText = (e: ApiError): string => requestErrorText(e.code, e.message, e.params);
const notice = (f: () => string): void => page.notice(f);
const putInComposer = (s: string, o: unknown): void => page.putInComposer(s, o);

let armTimer: ReturnType<typeof setTimeout> | undefined;
function disarm(): void { clearTimeout(armTimer); if (queueUi.getState().armed) queueUi.setState({ armed: null }); }
/** Opens message `id`'s row (or closes it: the open one again). */
export function toggleQueued(id: string): void {
  disarm();
  queueUi.setState((s) => ({ open: s.open === id ? null : id }));
}
const moving = (id: string, on: boolean): void => queueUi.setState((s) => {
  const m = new Set(s.moving);
  if (on) m.add(id); else m.delete(id);
  return { moving: m };
});

/** Withdraw a queued message (`id`) or the whole queue (none): the bubble goes with the next state. Not put back into
 *  the composer (the bubble shows display-masked text, which can differ from what was typed). */
export async function withdraw(id?: string): Promise<boolean> {
  const s = sid();
  if (!s) return false;
  try {
    const r = (await api(`/api/sessions/${s}/${id ? `queue/${id}` : "queue"}`, { method: "DELETE" })) as { withdrawn?: boolean };
    if (id && !r.withdrawn && s === sid()) notice(() => t("queue.alreadySent"));
    return true;
  } catch (err) {
    if (s === sid()) notice(() => t("queue.withdrawFailed", { error: (err as Error).message }));
    return false;
  }
}

/** Move a queued message to "steer" / "followUp", or send it now ("interrupt"). */
async function moveQueued(id: string, to: string): Promise<void> {
  const s = sid();
  if (queueUi.getState().moving.has(id) || !s) return;
  moving(id, true);
  try {
    await api(`/api/sessions/${s}/queue/${id}`, { method: "POST", body: JSON.stringify({ mode: to }) });
    if (to === "interrupt" && queueUi.getState().open === id) queueUi.setState({ open: null }); // it left the queue
  } catch (err) {
    if (s === sid()) notice(() => t("queue.moveFailed", { error: errText(err as ApiError) }));
  } finally {
    moving(id, false);
  }
}
/**
 * Edit a queued message (Stage 4.1g, D195): POST /queue/<id> {mode: "edit"} takes it out of the queue and gives back its
 * words and files (as typed: never display-masked, a message holding a masked part is refused, queue_text_masked), which
 * go into the composer above what is typed there (putInComposer). Refused: nothing changed, it says why.
 */
async function takeQueued(id: string): Promise<void> {
  const s = sid();
  if (queueUi.getState().moving.has(id) || !s) return;
  moving(id, true);
  try {
    const r = (await api(`/api/sessions/${s}/queue/${id}`, { method: "POST", body: JSON.stringify({ mode: "edit" }) })) as { text?: string; attachments?: unknown };
    if (queueUi.getState().open === id) queueUi.setState({ open: null }); // it left the queue
    putInComposer(s, { text: r.text, attachments: r.attachments });
  } catch (err) {
    if (s === sid()) notice(() => t("queue.editFailed", { error: errText(err as ApiError) }));
  } finally {
    moving(id, false);
  }
}
/** A button of the row: "edit", "steer" / "followUp", or "interrupt" (the first tap only asks: "Interrupt?" for 4 s). */
export function queuedAct(id: string, to: string): void {
  const st = queueUi.getState();
  if (st.moving.has(id)) return;
  if (to === "edit") { disarm(); void takeQueued(id); return; }
  if (to !== "interrupt") { disarm(); void moveQueued(id, to); return; }
  if (st.armed !== id) {
    disarm();
    queueUi.setState({ armed: id });
    armTimer = setTimeout(() => { if (queueUi.getState().armed === id) queueUi.setState({ armed: null }); }, 4000);
    return;
  }
  disarm(); // (a quick third tap must not send it again)
  void moveQueued(id, "interrupt");
}

/** Send all ("send", no key), or one held message's send / edit / drop. A refusal says why; the state push redraws. */
export async function heldAct(act: "send" | "edit" | "drop", key?: string): Promise<void> {
  const s = sid();
  if (queueUi.getState().heldBusy || !s) return;
  queueUi.setState({ heldBusy: true });
  try {
    if (act === "drop") await api(`/api/sessions/${s}/held/${key}`, { method: "DELETE" });
    else if (act === "edit") {
      const r = (await api(`/api/sessions/${s}/held/${key}`, { method: "POST", body: JSON.stringify({ mode: "edit" }) })) as { text?: string; attachments?: unknown };
      putInComposer(s, { text: r.text, attachments: r.attachments });
    } else if (key) await api(`/api/sessions/${s}/held/${key}`, { method: "POST", body: JSON.stringify({ mode: "send" }) });
    else await api(`/api/sessions/${s}/held`, { method: "POST", body: JSON.stringify({ action: "send" }) });
  } catch (err) {
    if (s === sid()) notice(() => t("held.failed", { error: errText(err as ApiError) }));
  } finally {
    queueUi.setState({ heldBusy: false });
  }
}

/** Test only. */
export function resetQueue(): void { clearTimeout(armTimer); queueUi.setState({ open: null, armed: null, moving: new Set(), heldBusy: false }); }
