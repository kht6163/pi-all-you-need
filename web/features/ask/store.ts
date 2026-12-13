// The Ask card's drafts and sends (Stage 4.1d, D192; React since Stage 8.6g; was public/app.d/ask.js): a card's picks
// and own words per session and card in this tab (a state push, a language switch, another session opened and back do
// not lose them) and in this browser's localStorage (Stage 4.9p, D260, lib askStore*: a reload, the tab opened again or
// a server restart keep them until they are sent, the call ends in the server's state, 7 days pass or the session
// goes). The open session's row is "asking" at once (lib rowStatus), every other row through the `sessions` event.
// Small and in the first chunk: the dock and the Priority view (web/features/sidebar/priority.tsx) read it; the card
// itself is a lazy chunk (AskCard.tsx).
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { pageList } from "../../core/list.ts";
import { stores } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { askAnswers, askDraft, askKept, askOther, askPick, askReady, askStoreDrop, askStorePrune, askStoreRead, askStoreWrite } from "../../lib/ask.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export type AskQuestion = { header: string; question: string; options: { label: string; description?: string }[]; multiSelect?: boolean };
/** `auto` (Stage 10.6m): the turn's source when no person started it (src/ask.ts ASK_AUTO), shown above the questions. */
export type AskCardData = { id: string; callId?: string; questions: AskQuestion[]; auto?: string };
export type AskDraft = { picked: string[][]; other: string[] };
/** (Stage 10.0b, D469) The home's card head: the session's title in place of "Question", what comes after it (its project's dot first, the project and the time after). */
export type AskHead = { title: string; dot?: ReactNode; meta?: ReactNode };

/** One more on each change of a draft or a send: the cards draw again. */
export const askUi = createStore(() => ({ rev: 0 }));
const bump = () => askUi.setState((s) => ({ rev: s.rev + 1 }));

const drafts = new Map<string, AskDraft>(); // `${sid}\0${card id}` -> draft (lib askDraft)
const sending = new Set<string>();
/** (Stage 12.1s) Keys of the dock's cards folded to their head line in this tab (a state push, a language switch,
 *  another session opened and back keep it; a new card, a new id, comes unfolded so a person sees it). */
const folded = new Set<string>();
export const askFolded = (sid: string, id: string): boolean => folded.has(askKey(sid, id));
/** Fold (`on`) or unfold a card in the dock: its picks and own words stay as they are. */
export function askFold(sid: string, id: string, on: boolean): void {
  const key = askKey(sid, id);
  if (on === folded.has(key)) return;
  if (on) folded.add(key); else folded.delete(key);
  bump();
}
/** Keys answered (until the card leaves the state): the Priority view looks again once every card of a row is in it. */
export const askSent = new Set<string>();
export const askKey = (sid: string, id: string): string => `${sid}\u0000${id}`;
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

/** A card's draft (made once: the one kept in this browser when it still fits the card, else an empty one). */
export function draftOf(sid: string, card: AskCardData): AskDraft {
  const key = askKey(sid, card.id);
  let d = drafts.get(key);
  if (!d) {
    d = askKept(card, askStoreRead(storage(), sid)[card.id]) || askDraft(card);
    drafts.set(key, d!);
  }
  return d!;
}
/** "sending" | "sent" | "". */
export function sendState(sid: string, id: string): "sending" | "sent" | "" {
  const key = askKey(sid, id);
  return askSent.has(key) ? "sent" : sending.has(key) ? "sending" : "";
}
/** Keep a card's draft in this browser (Stage 4.9p): what the person picked and wrote, until it is sent. */
function keep(sid: string, card: AskCardData): void { askStoreWrite(storage(), sid, card, drafts.get(askKey(sid, card.id)), Date.now()); }
/** A tap on an answer of question `qi`. */
export function askPickAt(sid: string, card: AskCardData, qi: number, label: string): void {
  drafts.set(askKey(sid, card.id), askPick(card, draftOf(sid, card), qi, label));
  keep(sid, card);
  bump();
}
/** The own words typed for question `qi`. */
export function askOtherAt(sid: string, card: AskCardData, qi: number, text: string): void {
  drafts.set(askKey(sid, card.id), askOther(card, draftOf(sid, card), qi, text));
  keep(sid, card);
  bump();
}
/** Send the card's answer (or decline it); the card leaves with the next state. A refusal says why on the notice line. */
export async function askSend(sid: string, card: AskCardData, decline: boolean): Promise<void> {
  const key = askKey(sid, card.id);
  if (sending.has(key) || askSent.has(key)) return;
  const d = draftOf(sid, card);
  if (!decline && !askReady(card, d)) return;
  sending.add(key);
  bump();
  try {
    await api(`/api/sessions/${encodeURIComponent(sid)}/ask`, { method: "POST", body: JSON.stringify(decline ? { id: card.id, decline: true } : { id: card.id, answers: askAnswers(card, d) }) });
    askSent.add(key);
    askStoreDrop(storage(), sid, card.id);
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e)) page.notice(() => requestErrorText(e.code, e.message, e.params), "info");
  } finally {
    sending.delete(key);
    bump();
  }
}

/** The waiting cards of a state (well-formed ones). */
export function askCardsOf(state: any): AskCardData[] {
  return state && Array.isArray(state.asks) ? state.asks.filter((c: any) => c && typeof c.id === "string" && Array.isArray(c.questions)) : [];
}

/**
 * The open session's live state (hook state 187): answered cards no longer waiting go; a kept answer whose call ended
 * goes (one whose card is not waiting yet, after a restart, stays); its own row's mark at once.
 */
export function askState(state: any): void {
  const sid = stores().session.getState().sid;
  const cards = askCardsOf(state);
  const live = new Set(cards.map((c) => askKey(sid ?? "", c.id)));
  let changed = false;
  for (const k of [...askSent]) if (k.startsWith(`${sid}\u0000`) && !live.has(k)) { askSent.delete(k); drafts.delete(k); folded.delete(k); changed = true; }
  if (sid && state) askStorePrune(storage(), sid, state.items, Date.now());
  if (changed) bump();
  const on = cards.length > 0;
  let moved = false;
  for (const r of pageList().knownSessions() as any[]) if (r.id === sid && !!r.asking !== on) { if (on) r.asking = true; else delete r.asking; moved = true; }
  if (moved) { pageList().touch(); page.syncRowStates(); } // (the row drawn now: a `sessions` event that finds it so changes nothing, RV6 #3)
}

/** A session deleted (sessionForget 67): its drafts and kept answers go. */
export function askForget(id: string): void {
  for (const m of [drafts, sending, askSent, folded]) for (const k of [...m.keys()]) if (k.startsWith(`${id}\u0000`)) m.delete(k);
  askStoreDrop(storage(), id);
}

/** Test only. */
export function resetAsk(): void { drafts.clear(); sending.clear(); askSent.clear(); folded.clear(); askUi.setState({ rev: 0 }); }
