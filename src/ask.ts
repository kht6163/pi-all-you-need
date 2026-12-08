// The `ask` tool and its waiting cards (Stage 4.1d, D192; adapted from pi-pocket (MIT) 0.27.0 extensions/ask.ts and
// extension-points.ts checkValues, a7320757 / 6e04418f / 2a6dd9aa).
//
// Pi asks the person 1 to 4 questions on a card, each with 2 to 4 answers to pick (one, or several with multiSelect) and
// a line of their own words; the call waits (the turn is busy) until the person answers or declines on the card
// (POST /api/sessions/:id/ask, src/features/ask.ts), Stops the run, or writes a message in the chat instead (the card is
// then declined as "chat", so the message, queued as a steer, reaches the model right after). The answer comes back as
// one `header: answer` line per question.
//
// Durable (Stage 6.1d, D339; before, D192: the cards waited in this process's memory and a restart asked again): the
// call parks (pi-durable 1.6 tool park) on its answer's signal, AskAnswer under the call's id, with no deadline, and holds
// no invocation while it waits. The card is the parked call itself: its pi.live slot (`sleeping`) and its arguments in
// the round's assistant entry (src/features/ask.ts reads both; the id stays `${taskId}:${callId}`), so a restart keeps
// it as it was and nothing runs again. The answer is delivered as the signal (src/features/ask.ts: the card's answer, a
// message in the chat, the switch turned off); pi-durable keeps it in the call's task, also when it comes before the
// call parked, and wakes the call, whose execute runs again, reads it (checked against the card once more) and keeps the
// reply in the call's memo (ASK_MEMO) before it is returned, so a call run again after that returns it without asking
// twice. Stop and a session's delete abort the parked call: its cancel only tells the server (a log line). A call that
// waited in an older server's memory runs again after the update and parks (tests/old-home-ask.test.ts).
// A script cannot wait for a wake: the tool is marked parkingTool (src/codemode.ts) besides being the model's only.
//
// Who can be asked: a session a person works in, whoever started the turn (Stage 10.6k, D526, the user's decision
// 2026-12-08: a turn a team member's answer, a webhook, a schedule, a PR watch report, a background task's or subagents'
// report started asks too — the work waits for the person's answer either way; before, D192 / D332 refused it by
// meta.mcpGate, which MCP's unattended gate still reads, src/mcp/tools.ts mcpOrigin). The card shows wherever a waiting
// one does, whatever started the turn: the session list's `asking` (src/features/ask.ts, from the task graph), the tab
// title and favicon, Needs you. (Stage 10.6m, SR6 F1) Such a card says where the turn's words came from: the call keeps
// meta.mcpGate's source as it asks (its details, `auto`: pi-durable's park stores them in its pi.live slot), the card
// carries it (askSlots, cardView) and draws one line above its questions (web/features/ask/AskCard.tsx), as a PR
// comment's card does (src/pr-comment.ts `auto`, the same names): outside words (a webhook's body, a PR comment, a
// member's report) may have led the model to ask. Kept as it asked: a later message does not change a card's. Refused at once (no card, a plain text result the model reads): a subagent or a team
// member (meta.parent: they work for another agent; their sessions also have the tool removed, agent.ts) and PiP
// (meta.pip; its conversation never selects this extension). Plan mode and read-only sessions allow it (it changes
// nothing: registerReadOnlyCheck below).
//
// The tool is offered to the model only (callers: model): a codemode script has a time cap, and a card waits for hours.
// Its description is fixed (no per-session value, D158: every session's prompt-cache prefix stays the same); no prompt
// section. Switch "ask" (Settings > Extensions, order 57, on by default).
import { Type } from "./schema.ts";
import { defineSignal, defineTool, type SignalToken } from "@earendil-works/pi-durable";
import { parkingTool } from "./codemode.ts";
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
export const ASK_LIMITS = { questions: 4, options: [2, 4] as const, header: 12, question: 300, label: 60, description: 160 };

const DESCRIPTION = [
  "Ask the user 1-4 questions on a card, each with 2-4 options (they may also write their own answer), and wait for the",
  "answer: one `header: answer` line per question. Only for a decision that changes the work and only they can make;",
  "all questions in one call, the recommended option first. Not for permission to run tools.",
].join(" ");

export const DECLINED = "The person declined to answer. Do not ask again at once; go on with your best judgment, or ask in plain text.";
export const CHAT = "The person did not pick an answer on the card and wrote a message in the chat instead; it comes next. Read it and go on from it; do not ask the same again.";
export const LINKED = "Not asked: a subagent or a team member cannot ask the person (you work for another agent). Put the question in your report.";
export const NOT_A_SESSION = "Not asked: this conversation has no person to ask.";

export type AskOption = { label: string; description?: string };
export type AskQuestion = { header: string; question: string; options: AskOption[]; multiSelect: boolean };
/**
 * A waiting card (GET /state's `asks`, masked on the way out): its parked call's tool task and call id (id
 * `${taskId}:${callId}`), its questions, and when the model asked (its assistant entry's time).
 */
export type AskCard = { id: string; sessionId: string; taskId: number; callId: string; questions: AskQuestion[]; createdAt: number; auto?: AskAuto };
/**
 * (Stage 10.6m) Where a turn no person started came from when its call asked (meta.mcpGate's source, src/mcp/tools.ts
 * mcpOrigin): the same names as a PR comment's card (src/pr-comment.ts PRC_AUTO, tests/ask.test.ts keeps them equal).
 */
export const ASK_AUTO = ["webhook", "pr-watch", "schedule", "team", "subagent", "pip", "background", "unknown"] as const;
export type AskAuto = typeof ASK_AUTO[number];
/** A source read from anywhere (a meta's gate, a slot's details): one of ASK_AUTO, else none. */
export const askAuto = (v: unknown): AskAuto | undefined => (ASK_AUTO as readonly unknown[]).includes(v) ? v as AskAuto : undefined;
/** One question's answer as the card sends it: the labels picked and / or the person's own words. */
export type GivenAnswer = { picked: string[]; other?: string };
export type AskOutcome = { kind: "answered"; answers: GivenAnswer[] } | { kind: "declined" } | { kind: "chat" };

/** A card's id: its call's tool task and call id (the same since Stage 4.1d: a browser's kept answer, D260, fits it). */
export const askCardId = (taskId: unknown, callId: unknown) => `${taskId}:${callId}`;

const Given = Type.Object({
  picked: Type.Array(Type.String({ maxLength: ASK_LIMITS.label }), { maxItems: ASK_LIMITS.options[1] }),
  other: Type.Optional(Type.String({ maxLength: ASK_OTHER_MAX })),
}, { additionalProperties: false });
/**
 * (Stage 6.1d, D339) The person's answer to a card: delivered to the parked call's tool task (harness.signal, by
 * src/features/ask.ts only: the card's answer after checkAnswers, "chat", "declined") under the call's id, the key its
 * park sleeps on. pi-durable checks the value against this schema and keeps it in the task's memos until the call reads
 * it; the call checks the answers against its card once more.
 */
export const AskAnswer = defineSignal({
  name: "piayn.ask-answer",
  version: 1,
  schema: Type.Union([
    Type.Object({ kind: Type.Literal("answered"), answers: Type.Array(Given, { minItems: 1, maxItems: ASK_LIMITS.questions }) }, { additionalProperties: false }),
    Type.Object({ kind: Type.Literal("declined") }, { additionalProperties: false }),
    Type.Object({ kind: Type.Literal("chat") }, { additionalProperties: false }),
  ]),
}) as unknown as SignalToken<AskOutcome>;

/**
 * (Stage 9.5j) The signals a call that waits for the person parks on: AskAnswer, and others' (src/agy-tool.ts AgyAllow,
 * an Antigravity run's card) — the session list's `asking` counts them all.
 */
export const askingSignals = new Set<string>([AskAnswer.name]);
/**
 * (Stage 6.1d) The sessions whose Ask calls are parked on their answer now, from pi-durable's task graph (a tool task
 * sleeping on AskAnswer): session id -> those tasks' ids, in order. The list rows' `asking` and when a session's cards
 * are loaded again (src/features/ask.ts).
 */
export function askingOf(graph: any, names: ReadonlySet<string> = askingSignals): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [id, n] of Object.entries<any>(graph?.tasks ?? {})) {
    const st = n?.state;
    if (st?.status !== "sleeping" || !Array.isArray(st.signals) || !st.signals.some((s: any) => names.has(s?.signal))) continue;
    const sid = String(n.conversationId);
    out.set(sid, [...(out.get(sid) ?? []), id]);
  }
  for (const ids of out.values()) ids.sort((a, b) => Number(a) - Number(b));
  return out;
}

/**
 * The outcome a woken call reads: its signal's value, the answers checked against the card again (only the card's labels
 * and one line of own words; src/features/ask.ts checked them before it sent them). Anything else (no value, an expired
 * key, answers that do not fit): declined, so a value the card did not offer never reaches the model.
 */
export function outcomeOf(questions: AskQuestion[], got: unknown): AskOutcome {
  const v: any = (got as any)?.kind === "value" ? (got as any).value : undefined;
  if (v?.kind === "chat") return { kind: "chat" };
  if (v?.kind !== "answered") return { kind: "declined" };
  const r = checkAnswers({ questions }, v.answers);
  return "error" in r ? { kind: "declined" } : { kind: "answered", answers: r.answers };
}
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

/** A card as GET /state and the SSE state carry it: every model text display-masked. */
export function cardView(c: AskCard) {
  const m = (s: string) => maskAll(s);
  return {
    id: c.id, callId: c.callId, createdAt: c.createdAt, ...(c.auto ? { auto: c.auto } : {}),
    questions: c.questions.map((q) => ({ header: m(q.header), question: m(q.question), multiSelect: q.multiSelect, options: q.options.map((o) => ({ label: m(o.label), ...(o.description ? { description: m(o.description) } : {}) })) })),
  };
}

/** The call's slot status while it is a card (parked on its answer). */
const WAITS = "sleeping";
/**
 * The calls of a pi.live doc that are Ask calls with a task: parked on their answer, and with `running` also those not
 * parked yet; `auto`: the source the call kept as it asked (its slot's details, Stage 10.6m).
 */
export function askSlots(live: any, running = false): { taskId: number; callId: string; auto?: AskAuto }[] {
  return (Array.isArray(live?.tools) ? live.tools : [])
    .filter((s: any) => s?.name === ASK_TOOL && Number.isSafeInteger(s.taskId) && typeof s.callId === "string" && (s.status === WAITS || (running && s.status === "running")))
    .map((s: any) => { const auto = askAuto(s.details?.auto); return { taskId: Number(s.taskId), callId: String(s.callId), ...(auto ? { auto } : {}) }; });
}
/** At most this many of a session's newest entries are read for its waiting calls' questions (the round's assistant entry, then its results). */
export const ASK_ENTRIES = 512;
/** A page of a conversation's entries, newest first (Conversation.entries({order: "descending"}, n, cursor)). */
export type EntryPage = (cursor: unknown) => Promise<{ items?: readonly any[]; next?: unknown } | undefined>;
/**
 * (Stage 6.1d) A session's waiting cards, read from where they are kept: its pi.live doc (`live`: the Ask calls parked
 * on their answer) and its newest entries (`page`, newest first, until every call is found or ASK_ENTRIES: the round's
 * assistant entry holds each call's questions and the time the model asked). In the slots' order. A call whose
 * questions do not read is left out (it never parked: execute refuses them first).
 */
export async function askCards(sessionId: string, live: any, page: EntryPage): Promise<AskCard[]> {
  const slots = askSlots(live);
  if (!slots.length) return [];
  const found = new Map<string, { args: any; at: number }>();
  let cursor: unknown, seen = 0;
  while (seen < ASK_ENTRIES) {
    const p = await page(cursor);
    const items = p?.items ?? [];
    for (const e of items) {
      for (const m of Array.isArray(e?.model) ? e.model : []) {
        if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
        for (const c of m.content) if (c?.type === "toolCall" && typeof c.id === "string" && !found.has(c.id)) found.set(c.id, { args: c.arguments, at: Number(m.timestamp) || 0 });
      }
    }
    seen += items.length;
    if (slots.every((s) => found.has(s.callId)) || !items.length || p?.next === undefined || p.next === null) break;
    cursor = p.next;
  }
  const out: AskCard[] = [];
  for (const s of slots) {
    const f = found.get(s.callId);
    const questions = f ? normalizeQuestions(f.args?.questions) : "";
    if (typeof questions === "string") continue;
    out.push({ id: askCardId(s.taskId, s.callId), sessionId, taskId: s.taskId, callId: s.callId, questions, createdAt: f!.at, ...(s.auto ? { auto: s.auto } : {}) });
  }
  return out;
}

export type AskToolDeps = {
  /** The call's session meta (agent.ts: SessionMeta; undefined: not a piayn session). */
  meta: (api: any) => Promise<any>;
  /** (Stage 6.1d) A parked call ended by a Stop or its session's delete (its cancel): the session and the card's id. */
  closed?: (sessionId: string, cardId: string) => void;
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
  const result = (reply: AskReply) => text(reply.text, { details: { ask: reply.answers ? { answers: reply.answers } : { declined: reply.declined } } });
  return parkingTool(defineTool({
    name: ASK_TOOL,
    description: DESCRIPTION,
    parameters: Type.Object({ questions: Type.Array(Question, { minItems: 1, maxItems: ASK_LIMITS.questions }) }),
    // (a call cut off while it runs runs again: it parks again, or returns the reply kept in its memo)
    replay: "safe",
    callers: ["model"],
    execute: async (args: any, api: any, context: any) => {
      const questions = normalizeQuestions(args?.questions);
      if (typeof questions === "string") return text(questions, { isError: true });
      // an answer given before a restart (or a rerun): returned again, the card never shows
      const kept = await api.memo(ASK_MEMO, context) as AskReply | undefined;
      if (kept) return result(kept);
      const key = String(api.callId);
      // woken: by its answer, the only thing it sleeps for (Stage 6.1d)
      if (api.wake !== undefined) {
        const got = await api.readSignal(AskAnswer, key, context).catch(() => undefined);
        return result(await api.memo(ASK_MEMO, replyOf(questions, outcomeOf(questions, got)), context) as AskReply);
      }
      const meta = await deps.meta(api).catch(() => undefined);
      if (!meta?.createdAt || meta.deletedAt || meta.pip) return text(NOT_A_SESSION);
      if (meta.parent) return text(LINKED);
      // (Stage 10.6k, D526) a turn no person started (meta.mcpGate) asks as a person's does; (Stage 10.6m) its source is
      // kept in the call's details, which the park stores in its slot: the card says it (askSlots). The model never
      // reads it (the result's details are the reply's, replyOf)
      const auto = askAuto(meta.mcpGate?.source);
      if (auto) await api.details?.({ auto }, context);
      // the card: parked on its answer, no deadline (an answer that came first wakes it at once)
      return { kind: "sleep" as const, signals: [AskAnswer.key(key)] };
    },
    // a Stop or a delete aborted the parked call: nothing of it outside the task to clean up, only told
    cancel: async (_args: any, api: any) => { deps.closed?.(String(api.conversationId), askCardId(api.taskId, api.callId)); },
  }));
}
