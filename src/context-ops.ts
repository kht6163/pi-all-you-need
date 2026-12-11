// The session's context by hand (Stage 5.7s7, review R8 S9 B3: moved from src/agent.ts, which exports these names
// again): a manual compaction and how it went, a new context, and the session's instructions for the model. It imports
// src/agent.ts for types only (tests/src-modules.test.ts: no value-import cycle).
import { LiveDoc } from "@earendil-works/pi-durable";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { Agent } from "./agent.ts";
import { maskAll, maskClip, maskExec, scanExhausted } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";
import { context, readModelChoice, redactions, sessionBusy, SessionGone, SessionMeta, withSessionLock } from "./session-base.ts";

// ---- the session's context by hand (Stage 2.2d; adapted from pi-pocket (MIT) commands.ts compact / reset /
// setInstructions): pi-durable's Conversation.compact / reset / configure({instructions}). None of them is refused while
// the session works, as in pi-pocket: a manual compaction summarizes while the answer goes on and places its summary at
// the next boundary, a reset is placed at the next boundary, new instructions apply from the next request (a section
// patch). Refused: a second manual compaction while one runs (two summaries would race), and (server.ts) a compaction
// without a usable model, like a send.

/** Longest instructions for the model, and longest focus of a manual compaction (pi-pocket's MAX_INSTRUCTIONS). */
export const MAX_INSTRUCTIONS = 8000;
/** Longest handoff note carried into a new context (pi-pocket's MAX_HANDOFF). */
export const MAX_HANDOFF = 20_000;
/** A compact / reset / instructions request the server refuses: {error, code, params?} with this status. */
export class ContextRefused extends Refusal {
  static override mask = "none" as const;
}
/**
 * One of the three texts, checked before anything is written: absent / null is "", anything else must be a string;
 * trimmed; at most `max` characters (413 text_too_long {max}); fully scannable for secrets (fail closed, as messages).
 * The caller masks it (maskExec) before pi-durable stores it.
 */
export function contextText(raw: unknown, field: string, max: number): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw refuse(ContextRefused, "bad_text", `${field} must be text`, { status: 400 });
  const t = raw.trim();
  if (t.length > max) throw refuse(ContextRefused, "text_too_long", `${field} is longer than ${max} characters`, { status: 413, params: { max } });
  if (scanExhausted(t)) throw refuse(ContextRefused, "input_unscannable", `${field} cannot be scanned for secrets`, { status: 400 });
  return t;
}
/** The meta check of every action: SessionGone when the session was deleted meanwhile (read-only commit). */
async function requireLive(conv: any): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
  }, context);
}
/** Whether a compaction (manual or automatic) is running in the session (pi.live compactions). */
export async function compactionRunning(conv: any): Promise<boolean> {
  return conv.commit(async (tx: any) => ((await tx.doc(LiveDoc, conv.id)).compactions ?? []).length > 0, context);
}
/**
 * The model and level a send would use now applied to `conv` (agent.chooseNext over `choice`, readModelChoice's under the
 * session lock; the code mode only when idle, as sendMessage): a manual compaction's, and (Stage 6.0p, D335) a
 * compacting repeat's, whose cut is that model's. The session's model now.
 */
export async function applyNextChoice(agent: Pick<Agent, "chooseNext">, conv: any, cur: any, choice: Awaited<ReturnType<typeof readModelChoice>>): Promise<{ provider: string; modelId: string } | undefined> {
  const want = agent.chooseNext(cur, choice.modelSet, choice.own, choice.meta);
  const change: Record<string, unknown> = {};
  if (want.thinkingLevel && cur.thinkingLevel !== want.thinkingLevel) change.thinkingLevel = want.thinkingLevel;
  if (want.model && (cur.model?.provider !== want.model.provider || cur.model?.modelId !== want.model.modelId)) change.model = { provider: want.model.provider, modelId: want.model.modelId };
  const cm = want.codeModeChange && !(await sessionBusy(conv)) ? want.codeModeChange : undefined;
  if (change.thinkingLevel || change.model || cm) await conv.configure({ ...change, ...(cm ?? {}) }, context);
  return (change.model as { provider: string; modelId: string } | undefined) ?? cur.model;
}
/**
 * (Stage 6.0p, D335; after pi-pocket (MIT) 0352a97d #startCompaction) The tokens a compaction of `conv` keeps to cut at
 * the message of request `last` (a compacting repeat's last sending): the estimate of its entry's model messages and all
 * after it in the context. pi-durable keeps the newest keepRecentTokens and cuts at the first entry it may from there,
 * which is that message. 0: it is not in the context (gone, or moved by an Interrupt under another request id), or
 * nothing comes before it.
 */
export async function keepFrom(conv: any, last: string): Promise<number> {
  const record: any = await conv.commit((tx: any) => tx.submissionByRequest(conv.id, last), context);
  if (record?.entry === undefined) return 0;
  const view: any = await conv.context(context);
  const from = view.entries.findIndex((e: any) => e.id === record.entry);
  if (from <= (view.head === undefined ? 0 : 1)) return 0;
  let keep = 0;
  for (const messages of view.contributions.slice(from)) for (const m of messages) { try { keep += estimateMessageTokens(m); } catch {} }
  return keep;
}

/**
 * Start a manual compaction; returns its task id. Under the session lock: the model and level a send would use now are
 * applied first (chooseNext; the code mode only when idle, as sendMessage), so the summary is written by the session's
 * current model, not a stale one (a session that follows the default stores the default of its last send). `raw` is an
 * optional focus for the summary (pi-durable appends it as "Additional focus: ..."). 409 compacting while one runs.
 * Stop (conv.abort) also aborts it: a manual compaction is not a background task.
 */
export async function compactSession(agent: Pick<Agent, "chooseNext">, conv: any, raw: unknown): Promise<number> {
  const focus = contextText(raw, "instructions", MAX_INSTRUCTIONS);
  return withSessionLock(String(conv.id), async () => {
    const cur = await conv.agent(context);
    const choice = await readModelChoice(conv, cur); // SessionGone when deleted
    if (await compactionRunning(conv)) throw refuse(ContextRefused, "compacting", "a compaction is already running", { status: 409 });
    await applyNextChoice(agent, conv, cur, choice);
    return Number(await conv.compact(focus ? maskExec(focus) : undefined, context));
  });
}

/** How a manual compaction went, as far as known after waiting: "started" while it still summarizes. */
export type CompactOutcome = { outcome: "done" | "nothing" | "failed" | "aborted" | "started"; error?: string };
/**
 * Wait up to `ms` for compaction `taskId` (outside the session lock). "Nothing to compact" leaves no entry and no
 * failure behind, so only this answer can say it; it is decided in the first phase, without a model call, so it comes
 * well within the wait. A longer summary goes on: the state's `compacting` and `compactionFailure` follow it.
 */
export async function compactOutcome(agent: Pick<Agent, "harness" | "pip">, taskId: number, ms = 2500): Promise<CompactOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled: any = await Promise.race([
    agent.harness.waitForTask(taskId as any, context).catch(() => undefined),
    new Promise((r) => { timer = setTimeout(() => r(undefined), ms); }),
  ]);
  clearTimeout(timer);
  const o = settled?.state?.outcome;
  if (!o) return { outcome: "started" };
  // PiP's own summary failed (Stage 3.4m, src/pip-compact.ts): its hook declined, so the task completed with no entry
  if (o.status === "completed" && o.result?.entryId === undefined && o.result?.submissionId === undefined) { const why = agent.pip?.compactFailure(taskId); if (why) return { outcome: "failed", error: maskClip(why, 300) }; }
  if (o.status === "completed") return { outcome: o.result?.entryId === undefined && o.result?.submissionId === undefined ? "nothing" : "done" };
  if (o.status === "failed") return { outcome: "failed", error: maskClip(String(o.error?.message ?? ""), 300) };
  return { outcome: "aborted" };
}

/**
 * Start a new context: the model no longer sees what came before (the transcript keeps it; the UI shows the active
 * context only, so the earlier messages leave the view too). `raw`: an optional handoff note, the new context's first
 * user message. While the session works pi-durable places it at the next boundary.
 */
export async function resetSession(conv: any, raw: unknown): Promise<void> {
  const handoff = contextText(raw, "handoff", MAX_HANDOFF);
  await withSessionLock(String(conv.id), async () => {
    await requireLive(conv);
    await conv.reset(handoff ? maskExec(handoff) : undefined, context);
  });
}

/**
 * The session's instructions for the model, display-masked ("" when none). `masked`: the display mask hid parts of the
 * stored text (a key-like value, a URL password or ?token= parameter typed in on purpose), which the editor cannot show.
 */
export async function sessionInstructions(conv: any): Promise<{ text: string; masked: boolean }> {
  const stored = String((await conv.agent(context))?.instructions ?? "");
  const text = maskAll(stored);
  return { text, masked: text !== stored };
}
/**
 * Set what the model is told in every request of this session, after piayn's own sections (pi-durable renders
 * pi.agent.instructions as the last section, `instructions`). "" clears them. Stored execution-masked (a known secret
 * becomes [REDACTED]); unchanged text writes nothing (each change is a prompt patch, which restarts the provider's
 * prompt cache). The editor gets the text display-masked (sessionInstructions): sending that back unchanged keeps the
 * stored values; an edit that keeps a display-masked part (more [REDACTED] than stored) is refused
 * (instructions_masked), since the literal would replace the real value. Returns the stored text, display-masked.
 */
export async function setSessionInstructions(conv: any, raw: unknown): Promise<string> {
  if (typeof raw !== "string") throw refuse(ContextRefused, "bad_text", "text must be text", { status: 400 });
  const text = contextText(raw, "instructions", MAX_INSTRUCTIONS);
  return withSessionLock(String(conv.id), async () => {
    await requireLive(conv);
    const before = String((await conv.agent(context))?.instructions ?? "");
    const shown = maskAll(before);
    if (text === shown) return shown; // the editor's text back unchanged
    if (shown !== before && redactions(text) > redactions(before)) {
      throw refuse(ContextRefused, "instructions_masked", "the instructions keep hidden ([REDACTED]) parts", { status: 400 });
    }
    const stored = text ? maskExec(text) : "";
    if (stored !== before) await conv.configure({ instructions: stored || null }, context);
    return maskAll(stored);
  });
}
