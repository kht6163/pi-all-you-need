/**
 * The Ask card's server side (Stage 4.1d, D192; src/ask.ts is the tool and the board of waiting cards).
 *
 * - /state and the SSE state: {asks: [{id, callId, createdAt, questions: [{header, question, multiSelect, options:
 *   [{label, description?}]}]}]} while the session's run waits on a card (order 67, hub; every model text masked).
 *   Pushed again (refreshState) whenever the session's cards change.
 * - The session list: agent.activity's `asking` (the `sessions` event's `asking`, the row field `asking`): the tab title,
 *   the favicon and the row's mark (public/lib.js rowStatus "asking"), and Priority's "Needs you" (Stage 4.1e).
 * - GET /api/sessions/:id/ask -> {asks} (the same cards; Stage 4.1e: a Priority row answers another session's card).
 * - POST /api/sessions/:id/ask {id, answers: [{picked: [labels], other?: text}]} -> 200 {ok: true}: the card's call goes
 *   on with the answer; {id, decline: true} -> 200 {ok: true}: with DECLINED. 400 bad_ask_answer (the answers do not fit
 *   the card: which question, never a value), 409 ask_gone (no such card waits: answered elsewhere, Stopped, or the
 *   server restarted and the call has not asked again yet). 16 KB. Origin, auth and the content type are fetch()'s
 *   checks ahead of every session route.
 * - A person's message in the chat while a card waits declines the session's cards as "chat" (src/agent.ts
 *   onPersonMessage): the message, queued as a steer, reaches the model right after the call ends.
 * - A deleted session's cards are declined (its run is stopped anyway).
 */
import { onPersonMessage, onSessionDeleted, type Agent } from "../agent.ts";
import { AskBoard, cardView, checkAnswers } from "../ask.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

/** POST /ask's body cap: 4 questions of 4 labels (60) and 500 characters of own words fit many times over. */
export const ASK_BODY_MAX = 16 * 1024;

/** The server's one board of waiting cards (openAgent's `ask` and registerAskRoutes share it). */
export const createAskBoard = (): AskBoard => new AskBoard();

export type AskRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; board: AskBoard;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

export function registerAskRoutes({ sessionRoute, json, log, agent, board, registerState, refreshState }: AskRouteDeps): void {
  registerState("asks", { order: 67, hub: true, load: async (conv) => { const cards = board.list(String(conv.id)); return cards.length ? { asks: cards.map(cardView) } : {}; } });
  const syncRows = () => agent.activity.setAsking(board.sessions());
  board.onChange((sid) => {
    syncRows();
    void refreshState(sid, "asks").catch(() => {});
  });
  syncRows();
  // a person writes in the chat instead of answering on the card: the cards are declined, the message comes next
  onPersonMessage((cid) => {
    const n = board.settleSession(String(cid), { kind: "chat" });
    if (n) log(`session ${cid}: ${n} ask card(s) left for a message in the chat`);
  });
  onSessionDeleted(async (cid) => { board.settleSession(String(cid), { kind: "declined" }); });

  sessionRoute("ask", {}, async ({ req, smallJson, conv, id }) => {
    // (Stage 4.1e) the session's waiting cards, for a list row that answers them (the Priority view): {asks: [...]}
    if (req.method === "GET") return json(200, { asks: board.list(String(conv.id)).map(cardView) });
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(ASK_BODY_MAX);
    if (error) return error;
    const b: any = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const cardId = typeof b.id === "string" && b.id.length <= 200 ? b.id : "";
    const card = cardId ? board.get(String(conv.id), cardId) : undefined;
    if (!card) return json(409, { error: "no such question waits in this session", code: "ask_gone" });
    if (b.decline === true) {
      board.settle(String(conv.id), card.id, { kind: "declined" });
      log(`session ${id}: ask card declined`);
      return json(200, { ok: true });
    }
    const r = checkAnswers(card, b.answers);
    if ("error" in r) return json(400, { error: r.error, code: "bad_ask_answer" });
    if (!board.settle(String(conv.id), card.id, { kind: "answered", answers: r.answers })) return json(409, { error: "no such question waits in this session", code: "ask_gone" });
    log(`session ${id}: ask card answered`);
    return json(200, { ok: true });
  });
}
