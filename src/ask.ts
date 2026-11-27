// The `ask` tool and its waiting cards (Stage 4.1d, D192; adapted from pi-pocket (MIT) 0.27.0 extensions/ask.ts and
// extension-points.ts checkValues, a7320757 / 6e04418f / 2a6dd9aa).
//
// Pi asks the person 1 to 4 questions on a card, each with 2 to 4 answers to pick (one, or several with multiSelect) and
// a line of their own words; the call waits (the turn is busy) until the person answers or declines on the card
// (POST /api/sessions/:id/ask, src/features/ask.ts), Stops the run, or writes a message in the chat instead (the card is
// then declined as "chat", so the message, queued as a steer, reaches the model right after). The answer comes back as
// one `header: answer` line per question.
//
// Durable: the tool is replay "safe". The cards wait in this process's memory (AskBoard); after a restart pi-durable runs
// the tool call again and the same card (id `${taskId}:${callId}`) waits again. An answer given is kept in the call's
// memo (ASK_MEMO) before it is returned, so a call run again after the answer returns it without asking twice.
//
// Who can be asked: only a session a person works in. Refused at once (no card, a plain text result the model reads):
// a turn a person did not start (meta.mcpGate, the D141 classification of src/mcp/tools.ts mcpOrigin: a webhook, a
// schedule, a PR watch report, a team message, subagents' reports, a background task's, a message PiP sends; since Stage
// 6.0g, D332, fail closed: any message without a person's route's mark, mcp/tools.ts personRequest), a subagent
// or a team member (meta.parent: they work for another agent; their sessions also have the tool removed, agent.ts) and
// PiP (meta.pip; its conversation never selects this extension). Plan mode and read-only sessions allow it (it changes
// nothing: registerReadOnlyCheck below).
//
// The tool is offered to the model only (callers: model): a codemode script has a time cap, and a card waits for hours.
// Its description is fixed (no per-session value, D158: every session's prompt-cache prefix stays the same); no prompt
// section. Switch "ask" (Settings > Extensions, order 57, on by default).
import { Type } from "./schema.ts";
import { defineTool } from "@earendil-works/pi-durable";
import { registerExtension } from "./features/extensions.ts";
import { maskAll, maskClip, maskExec } from "./mask.ts";
import { registerReadOnlyCheck } from "./plan.ts";

export const ASK_TOOL = "ask";
export const ASK_EXTENSION = "ask";
registerExtension(ASK_EXTENSION, { order: 57, default: true });
// plan mode / a read-only session: asking only waits for the person
registerReadOnlyCheck((tool) => tool === ASK_TOOL);

/** The call's memo of what it gives back (an answer already given is returned once more, never asked again). */
export const ASK_MEMO = "piayn.ask";
/** At most this many characters of a person's own words for one question. */
export const ASK_OTHER_MAX = 500;
/** At most this many cards wait in the whole server (one more is refused, as a session's runaway would be). */
export const ASK_MAX_CARDS = 200;
export const ASK_LIMITS = { questions: 4, options: [2, 4] as const, header: 12, question: 300, label: 60, description: 160 };

const DESCRIPTION = [
  "Ask the user 1-4 questions on a card, each with 2-4 options (they may also write their own answer), and wait for the",
  "answer: one `header: answer` line per question. Only for a decision that changes the work and only they can make;",
  "all questions in one call, the recommended option first. Not for permission to run tools. In a turn no person",
  "started it does not ask: decide yourself.",
].join(" ");

export const DECLINED = "The person declined to answer. Do not ask again at once; go on with your best judgment, or ask in plain text.";
export const CHAT = "The person did not pick an answer on the card and wrote a message in the chat instead; it comes next. Read it and go on from it; do not ask the same again.";
export const UNATTENDED = (source: string) => `Not asked: no person is waiting in this turn (it was started by ${source}). Decide yourself, say what you chose and why, or put the question in your final answer.`;
export const LINKED = "Not asked: a subagent or a team member cannot ask the person (you work for another agent). Put the question in your report.";
export const NOT_A_SESSION = "Not asked: this conversation has no person to ask.";
export const TOO_MANY = "Not asked: too many questions wait for answers on this server now. Decide yourself, or ask in plain text.";

export type AskOption = { label: string; description?: string };
export type AskQuestion = { header: string; question: string; options: AskOption[]; multiSelect: boolean };
/** A waiting card (GET /state's `asks`, masked on the way out). */
export type AskCard = { id: string; sessionId: string; callId: string; questions: AskQuestion[]; createdAt: number };
/** One question's answer as the card sends it: the labels picked and / or the person's own words. */
export type GivenAnswer = { picked: string[]; other?: string };
export type AskOutcome = { kind: "answered"; answers: GivenAnswer[] } | { kind: "declined" } | { kind: "chat" };
/** What the call gives back, kept in its memo; `answers` is what its card shows under the call. */
export type AskReply = { text: string; answers?: { header: string; question: string; answer: string }[]; declined?: "declined" | "chat" };

/** One line: what a model writes can hold line breaks, which a card's words do not. */
export const flat = (text: unknown): string => String(text ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();

/** The model's questions, flattened and checked once more (the schema checks the sizes): an error text, or the questions. */
export function normalizeQuestions(raw: unknown): AskQuestion[] | string {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > ASK_LIMITS.questions) return "Not asked: questions is a list of 1 to 4.";
  const out: AskQuestion[] = [];
  for (const q of raw as any[]) {
    const header = flat(q?.header), question = flat(q?.question);
    if (!header || header.length > ASK_LIMITS.header) return `Not asked: each header is 1 to ${ASK_LIMITS.header} characters.`;
    if (!question || question.length > ASK_LIMITS.question) return `Not asked: each question is 1 to ${ASK_LIMITS.question} characters.`;
    const opts = Array.isArray(q?.options) ? q.options : [];
    if (opts.length < ASK_LIMITS.options[0] || opts.length > ASK_LIMITS.options[1]) return "Not asked: each question has 2 to 4 options.";
    const options: AskOption[] = [];
    for (const o of opts) {
      const label = flat(o?.label), description = flat(o?.description);
      if (!label || label.length > ASK_LIMITS.label) return `Not asked: each option's label is 1 to ${ASK_LIMITS.label} characters.`;
      if (description.length > ASK_LIMITS.description) return `Not asked: an option's description is at most ${ASK_LIMITS.description} characters.`;
      options.push({ label, ...(description ? { description } : {}) });
    }
    if (new Set(options.map((o) => o.label)).size !== options.length) return `Not asked: two options of "${header}" have the same label.`;
    out.push({ header, question, options, multiSelect: q?.multiSelect === true });
  }
  return out;
}

/**
 * The card's answer checked against its questions (POST /ask): one per question, each the labels picked (one at most
 * for a single choice, no label twice, only the card's labels) and / or the person's own words (one line, at most
 * ASK_OTHER_MAX characters); a single choice takes one or the other, a multiple one at least one. An error names the
 * question, never a value.
 */
export function checkAnswers(card: Pick<AskCard, "questions">, raw: unknown): { answers: GivenAnswer[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length !== card.questions.length) return { error: `answers is a list of ${card.questions.length}` };
  const answers: GivenAnswer[] = [];
  for (let i = 0; i < raw.length; i++) {
    const q = card.questions[i]!, a: any = raw[i], n = i + 1;
    if (!a || typeof a !== "object" || Array.isArray(a)) return { error: `answer ${n} is an object` };
    const picked = a.picked === undefined ? [] : a.picked;
    if (!Array.isArray(picked) || picked.some((p: unknown) => typeof p !== "string")) return { error: `answer ${n}: picked is a list of labels` };
    const labels = q.options.map((o) => o.label);
    if (!picked.every((p: string) => labels.includes(p)) || new Set(picked).size !== picked.length) return { error: `answer ${n}: picked holds a label the question does not offer, or one twice` };
    if (a.other !== undefined && typeof a.other !== "string") return { error: `answer ${n}: other is a text` };
    const other = flat(a.other);
    if (other.length > ASK_OTHER_MAX) return { error: `answer ${n}: other is at most ${ASK_OTHER_MAX} characters` };
    if (!q.multiSelect && picked.length > 1) return { error: `answer ${n}: the question takes one answer` };
    if (!q.multiSelect && picked.length === 1 && other) return { error: `answer ${n}: pick an answer or write one, not both` };
    if (!picked.length && !other) return { error: `answer ${n}: pick an answer or write one` };
    // in the order the question lists them (the card's taps can come in any order)
    answers.push({ picked: labels.filter((l) => picked.includes(l)), ...(other ? { other } : {}) });
  }
  return { answers };
}

/** What the model reads (and the card shows) of an outcome: one `header: answer` line per question, the own words masked. */
export function replyOf(questions: AskQuestion[], o: AskOutcome): AskReply {
  if (o.kind === "declined") return { text: DECLINED, declined: "declined" };
  if (o.kind === "chat") return { text: CHAT, declined: "chat" };
  const answers = questions.map((q, i) => {
    const a = o.answers[i] ?? { picked: [] };
    const own = a.other ? `Other: "${maskExec(a.other).replace(/"/g, "'")}"` : "";
    return { header: q.header, question: q.question, answer: [...a.picked, ...(own ? [own] : [])].join("; ") };
  });
  return { text: answers.map((a) => `${a.header}: ${a.answer}`).join("\n"), answers };
}

/** The view of a result's details for its card (item.ask; anything else left out). */
export type AskCall = { answers?: { header: string; question: string; answer: string }[]; declined?: "declined" | "chat" };
export function askCall(details: any): AskCall | undefined {
  const d = details?.ask;
  if (!d || typeof d !== "object") return undefined;
  if (d.declined === "declined" || d.declined === "chat") return { declined: d.declined };
  if (!Array.isArray(d.answers) || !d.answers.length || d.answers.length > ASK_LIMITS.questions) return undefined;
  const s = (v: unknown, max: number) => maskClip(flat(v), max);
  return { answers: d.answers.map((a: any) => ({ header: s(a?.header, ASK_LIMITS.header), question: s(a?.question, ASK_LIMITS.question), answer: s(a?.answer, 4 * ASK_LIMITS.label + ASK_OTHER_MAX + 40) })) };
}

/** The waiting cards of this process: a call waits on its card until it is settled (answered, declined) or aborted. */
export class AskBoard {
  #cards = new Map<string, { card: AskCard; settle: Set<(o: AskOutcome) => void> }>();
  #listeners = new Set<(sessionId: string) => void>();

  /** Waits on `card` (the same id again: on the same card) until it is settled; rejects when `signal` aborts. */
  wait(card: AskCard, signal?: AbortSignal): Promise<AskOutcome> {
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error("aborted"));
    let e = this.#cards.get(card.id);
    if (!e) {
      if (this.#cards.size >= ASK_MAX_CARDS) return Promise.reject(new AskFull());
      e = { card, settle: new Set() };
      this.#cards.set(card.id, e);
      this.#changed(card.sessionId);
    }
    const entry = e;
    return new Promise<AskOutcome>((resolve, reject) => {
      const done = (o: AskOutcome) => { signal?.removeEventListener("abort", aborted); resolve(o); };
      const aborted = () => {
        entry.settle.delete(done);
        if (!entry.settle.size && this.#cards.get(card.id) === entry) { this.#cards.delete(card.id); this.#changed(card.sessionId); }
        reject(signal?.reason ?? new Error("aborted"));
      };
      entry.settle.add(done);
      signal?.addEventListener("abort", aborted, { once: true });
    });
  }
  /** The session's waiting cards, oldest first. */
  list(sessionId: string): AskCard[] {
    return [...this.#cards.values()].map((e) => e.card).filter((c) => c.sessionId === sessionId).sort((a, b) => a.createdAt - b.createdAt);
  }
  get(sessionId: string, id: string): AskCard | undefined {
    const c = this.#cards.get(id)?.card;
    return c && c.sessionId === sessionId ? c : undefined;
  }
  /** The sessions with a waiting card. */
  sessions(): string[] { return [...new Set([...this.#cards.values()].map((e) => e.card.sessionId))]; }
  /** Settles one card (false: it does not wait, or not in that session). */
  settle(sessionId: string, id: string, o: AskOutcome): boolean {
    const e = this.#cards.get(id);
    if (!e || e.card.sessionId !== sessionId) return false;
    this.#cards.delete(id);
    for (const f of e.settle) f(o);
    this.#changed(sessionId);
    return true;
  }
  /** Settles every card of the session (a message in the chat, the session deleted); returns how many. */
  settleSession(sessionId: string, o: AskOutcome): number {
    let n = 0;
    for (const c of this.list(sessionId)) if (this.settle(sessionId, c.id, o)) n++;
    return n;
  }
  /** Called with the session whose cards changed; returns the unsubscribe. */
  onChange(fn: (sessionId: string) => void): () => void {
    this.#listeners.add(fn);
    return () => { this.#listeners.delete(fn); };
  }
  #changed(sessionId: string) { for (const f of this.#listeners) { try { f(sessionId); } catch {} } }
}
export class AskFull extends Error { constructor() { super("too many cards wait"); } }

/** A card as GET /state and the SSE state carry it: every model text display-masked. */
export function cardView(c: AskCard) {
  const m = (s: string) => maskAll(s);
  return {
    id: c.id, callId: c.callId, createdAt: c.createdAt,
    questions: c.questions.map((q) => ({ header: m(q.header), question: m(q.question), multiSelect: q.multiSelect, options: q.options.map((o) => ({ label: m(o.label), ...(o.description ? { description: m(o.description) } : {}) })) })),
  };
}

export type AskToolDeps = {
  board: AskBoard;
  /** The call's session meta (agent.ts: SessionMeta; undefined: not a piayn session). */
  meta: (api: any) => Promise<any>;
  now?: () => number;
};

const Option = Type.Object({
  label: Type.String({ minLength: 1, maxLength: ASK_LIMITS.label }),
  description: Type.Optional(Type.String({ maxLength: ASK_LIMITS.description })),
});
const Question = Type.Object({
  question: Type.String({ minLength: 1, maxLength: ASK_LIMITS.question }),
  header: Type.String({ minLength: 1, maxLength: ASK_LIMITS.header, description: "A short tag, e.g. Database" }),
  options: Type.Array(Option, { minItems: 2, maxItems: 4 }),
  multiSelect: Type.Optional(Type.Boolean()),
});

export function createAskTool(deps: AskToolDeps) {
  const text = (t: string, more: Record<string, unknown> = {}) => ({ output: [{ type: "text" as const, text: t }], ...more });
  return defineTool({
    name: ASK_TOOL,
    description: DESCRIPTION,
    parameters: Type.Object({ questions: Type.Array(Question, { minItems: 1, maxItems: ASK_LIMITS.questions }) }),
    // the card's id comes from the call: after a restart the same card waits again, unless the answer is in the memo
    replay: "safe",
    callers: ["model"],
    execute: async (args: any, api: any, context: any) => {
      const questions = normalizeQuestions(args?.questions);
      if (typeof questions === "string") return text(questions, { isError: true });
      // an answer given before a restart (or a rerun): returned again, the card never shows
      const kept = await api.memo(ASK_MEMO, context) as AskReply | undefined;
      if (kept) return text(kept.text, { details: { ask: kept.answers ? { answers: kept.answers } : { declined: kept.declined } } });
      const meta = await deps.meta(api).catch(() => undefined);
      if (!meta?.createdAt || meta.deletedAt || meta.pip) return text(NOT_A_SESSION);
      if (meta.parent) return text(LINKED);
      const gate = meta.mcpGate;
      if (gate && typeof gate === "object" && typeof gate.source === "string") return text(UNATTENDED(gate.source));
      const sessionId = String(api.conversationId);
      const card: AskCard = { id: `${api.taskId}:${api.callId}`, sessionId, callId: String(api.callId), questions, createdAt: (deps.now ?? Date.now)() };
      let outcome: AskOutcome;
      try { outcome = await deps.board.wait(card, context?.abortSignal); } catch (e) {
        if (e instanceof AskFull) return text(TOO_MANY);
        throw e;
      }
      const reply = await api.memo(ASK_MEMO, replyOf(questions, outcome), context) as AskReply;
      return text(reply.text, { details: { ask: reply.answers ? { answers: reply.answers } : { declined: reply.declined } } });
    },
  });
}
