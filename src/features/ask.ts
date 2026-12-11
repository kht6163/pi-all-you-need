/**
 * The Ask card's server side (Stage 4.1d, D192; src/ask.ts is the tool). Since Stage 6.1d (D339) a card is its call
 * parked on its answer's signal (pi-durable 1.6 tool park): read from the session's pi.live doc and entries (askCards),
 * kept across a restart, with no limit on how many wait; the answer is that signal.
 *
 * - /state and the SSE state: {asks: [{id, callId, createdAt, questions: [{header, question, multiSelect, options:
 *   [{label, description?}]}]}]} while the session's run waits on a card (order 67, hub; every model text masked).
 *   Loaded again (refreshState) whenever the session's parked Ask calls change in pi-durable's task graph
 *   (agent.activity.watchGraph, src/ask.ts askingOf).
 * - The session list: agent.activity's `asking` (the `sessions` event's `asking`, the row field `asking`), the same task
 *   graph: the tab title, the favicon and the row's mark (public/lib.js rowStatus "asking"), and Priority's "Needs you"
 *   (Stage 4.1e). Known at once after a restart.
 * - GET /api/sessions/:id/ask -> {asks} (the same cards; Stage 4.1e: a Priority row answers another session's card).
 * - POST /api/sessions/:id/ask {id, answers: [{picked: [labels], other?: text}]} -> 200 {ok: true}: the card's call goes
 *   on with the answer; {id, decline: true} -> 200 {ok: true}: with DECLINED. The card is found among this session's
 *   own (its tool task is the slot's, never the request's), the answer checked against it (checkAnswers), then delivered
 *   to that task (harness.signal). 400 bad_ask_answer (the answers do not fit the card: which question, never a value),
 *   409 ask_gone (no such card waits: answered elsewhere, also at the same moment (pi-durable's `duplicate`), or Stopped:
 *   `closed`). 16 KB. Origin, auth and the content type are fetch()'s checks ahead of every session route.
 * - A person's message in the chat while a card waits declines the session's cards as "chat" (src/agent.ts
 *   onPersonMessage, awaited before the message is admitted): also a call not parked yet, which then wakes at once. The
 *   message, queued as a steer, reaches the model right after the call ends. Only a person's (src/features/messages.ts
 *   is notePersonMessage's only caller): a team member's report, a webhook's, a schedule's or a background task's message
 *   (sendMessage alone) leaves the card waiting and comes after its answer (Stage 10.6k, D526: those turns ask too).
 * - Stop and a session's delete abort the parked call; its cancel logs it (askToolOptions).
 * - The "ask" switch turned off declines every waiting card: a parked call needs its tool to run once woken, and the
 *   switch takes the tool out (the woken call ends "Tool ask is not available"), so none is left waiting for an answer
 *   it could no longer take.
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, onPersonMessage, type Agent } from "../agent.ts";
import { ASK_EXTENSION, AskAnswer, askCards, askingOf, askSlots, cardView, checkAnswers, type AskOutcome, type AskToolDeps } from "../ask.ts";
import { errLine, maskExec } from "../mask.ts";
import { refuse, Refusal, refusalReply } from "../refusal.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

/** POST /ask's body cap: 4 questions of 4 labels (60) and 500 characters of own words fit many times over. */
export const ASK_BODY_MAX = 16 * 1024;
/** How many entries one page of the card read takes (the round's assistant entry is about the newest). */
const ASK_PAGE = 32;

/** openAgent's `ask` (the tool's options the server gives): a parked call ended by a Stop or a delete is logged. */
export const askToolOptions = (log: Log): Pick<AskToolDeps, "closed"> => ({
  closed: (sid, id) => log(`session ${sid}: ask card closed (its call was stopped)`),
});

export type AskRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

export function registerAskRoutes({ sessionRoute, json, log, agent, extensions, registerState, refreshState }: AskRouteDeps): void {
  const live = (id: unknown) => agent.harness.snapshot(LiveDoc, Number(id) as any, context).catch(() => undefined);
  /** The session's waiting cards, from its pi.live doc and entries. */
  const cardsOf = async (conv: any) => askCards(String(conv.id), await live(conv.id), (cursor) => conv.entries({ order: "descending" }, ASK_PAGE, cursor, context).catch(() => undefined));
  /** Delivers `o` to every Ask call of session `id` (with `running`: one not parked yet too); returns how many took it. */
  const tell = async (id: string, o: AskOutcome, running: boolean): Promise<number> => {
    let n = 0;
    for (const s of askSlots(await live(id), running)) {
      const r = await agent.harness.signal(s.taskId as any, AskAnswer, s.callId, o, context).catch(() => "failed");
      if (r === "delivered") n++;
    }
    return n;
  };

  registerState("asks", { order: 67, hub: true, load: async (conv) => { const cards = await cardsOf(conv); return cards.length ? { asks: cards.map(cardView) } : {}; } });
  // the sessions whose Ask calls are parked, from the task graph: the rows' `asking`, and a session's cards loaded again
  // when its set of parked calls changes, and once more when a call that was parked ends (woken, its slot says
  // "sleeping" until its run commits; its end leaves the graph)
  let parked = new Map<string, string[]>();
  const leaving = new Map<string, string>(); // task id -> session: woken, not ended yet
  agent.activity.watchGraph((graph) => {
    const now = askingOf(graph), tasks = graph?.tasks ?? {}, changed = new Set<string>();
    for (const [sid, ids] of parked) for (const t of ids) if (!(now.get(sid) ?? []).includes(t)) { changed.add(sid); if (Object.hasOwn(tasks, t)) leaving.set(t, sid); }
    for (const [sid, ids] of now) if ((parked.get(sid) ?? []).join() !== ids.join()) changed.add(sid);
    for (const [t, sid] of leaving) if (!Object.hasOwn(tasks, t) || (now.get(sid) ?? []).includes(t)) { leaving.delete(t); changed.add(sid); }
    parked = now;
    if (!changed.size) return;
    agent.activity.setAsking(now.keys());
    for (const sid of changed) void refreshState(sid, "asks").catch(() => {});
  });
  // a person writes in the chat instead of answering on the card: the cards are declined, the message comes next
  onPersonMessage(async (cid) => {
    const n = await tell(String(cid), { kind: "chat" }, true).catch(() => 0);
    if (n) log(`session ${cid}: ${n} ask card(s) left for a message in the chat`);
  });
  // the switch turned off: no card waits for an answer its call could no longer take
  extensions.onChange((v) => {
    if (v.id !== ASK_EXTENSION || extensions.isEnabled(ASK_EXTENSION)) return;
    for (const sid of parked.keys()) {
      void tell(sid, { kind: "declined" }, true).then((n) => { if (n) log(`session ${sid}: ${n} ask card(s) declined: the ask switch went off`); }, (e) => log(`session ${sid}: ask cards not declined: ${errLine(e)}`));
    }
  });

  sessionRoute("ask", {}, async ({ req, smallJson, conv, id }) => {
    // (Stage 4.1e) the session's waiting cards, for a list row that answers them (the Priority view): {asks: [...]}
    if (req.method === "GET") return json(200, { asks: (await cardsOf(conv)).map(cardView) });
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(ASK_BODY_MAX);
    if (error) return error;
    const b: any = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const cardId = typeof b.id === "string" && b.id.length <= 200 ? b.id : "";
    const card = cardId ? (await cardsOf(conv)).find((c) => c.id === cardId) : undefined;
    const gone = () => json(...refusalReply(refuse(Refusal, "ask_gone", "no such question waits in this session", { status: 409 }), "none"));
    if (!card) return gone();
    let outcome: AskOutcome;
    if (b.decline === true) outcome = { kind: "declined" };
    else {
      const r = checkAnswers(card, b.answers);
      if ("error" in r) return json(...refusalReply(refuse(Refusal, "bad_ask_answer", r.error, { status: 400 }), "none"));
      // the person's own words execution-masked before they are stored (the signal's value is kept in the call's task),
      // as everything a person sends is (the reply masks them again)
      outcome = { kind: "answered", answers: r.answers.map((a) => (a.other ? { ...a, other: maskExec(a.other) } : a)) };
    }
    // to the card's own call (this session's slot): kept by pi-durable until the call reads it
    const sent = await agent.harness.signal(card.taskId as any, AskAnswer, card.callId, outcome, context);
    if (sent !== "delivered") return gone(); // duplicate (answered meanwhile), closed (ended), not_found
    log(`session ${id}: ask card ${outcome.kind === "declined" ? "declined" : "answered"}`);
    return json(200, { ok: true });
  });
}
