/**
 * The time-gap note (Stage 6.0t, D337; after pi-pocket (MIT) 0.30 #366 / #368: its turn notes, src/server/turn-notes.ts
 * 34ebebb6, and the example docs/examples/time-gap.ts): when a person's message goes in at once (the session works on
 * nothing and nothing is queued) and the session was quiet for TIME_GAP_MIN_MS or more, the model gets a short note right
 * after the message, "[note] About 5 hours have passed since the previous message in this session.", as its own entry
 * (TIME_GAP_ENTRY_KIND) in the commit that admits the message (src/session-send.ts sendMessage). Stored once and never computed
 * again: nothing earlier in the transcript changes, and the system prompt stays as it was, so the provider's prompt
 * cache keeps every earlier request. None for a queued message (pi-durable places it later, at a boundary no piayn code
 * joins), an Interrupt (it stops a run first), PiP's conversation, a message no person sent (a schedule, a webhook, a
 * team's, a report: D332's mark), a retry, or with the "time-gap" switch off. The gap runs from the newest time in the
 * session's last TIME_GAP_ENTRIES entries (a message, an answer or a tool result) to the harness clock. The transcript
 * shows it as a note (src/transcript.ts).
 */
import { registerExtension } from "./features/extensions.ts";

/** The switch (Settings > Extensions, order 58, on by default: D337). */
export const TIME_GAP_EXTENSION = "time-gap";
registerExtension(TIME_GAP_EXTENSION, { order: 58, default: true });
/** The note's entry (a durable contract: never renamed): data {ms: the gap, at: when}, the model's "[note] …" message. */
export const TIME_GAP_ENTRY_KIND = "piayn.time-gap";
const HOUR = 3_600_000;
/** The shortest quiet that gets a note (pi-pocket's example: 3 hours). */
export const TIME_GAP_MIN_MS = 3 * HOUR;
/** How many of the session's newest entries the gap is read from. */
export const TIME_GAP_ENTRIES = 32;

/** A gap in words: hours below 36, else days (rounded); undefined under TIME_GAP_MIN_MS. */
export function timeGapOf(ms: number): { unit: "hours" | "days"; count: number } | undefined {
  if (!(ms >= TIME_GAP_MIN_MS) || !Number.isFinite(ms)) return undefined;
  const hours = ms / HOUR;
  return hours < 36 ? { unit: "hours", count: Math.round(hours) } : { unit: "days", count: Math.round(hours / 24) };
}
/** The model's note for a gap of `ms`, or undefined for none. */
export function timeGapNote(ms: number): string | undefined {
  const g = timeGapOf(ms);
  return g ? `[note] About ${g.count} ${g.unit} have passed since the previous message in this session.` : undefined;
}
/** The newest model-message time among the session's last TIME_GAP_ENTRIES entries; undefined in a new session. */
export async function lastActivity(conv: any, context: unknown): Promise<number | undefined> {
  const page: any = await conv.entries({ order: "descending" }, TIME_GAP_ENTRIES, undefined, context);
  let newest: number | undefined;
  for (const e of page?.items ?? []) for (const m of e?.model ?? []) {
    const t = m?.timestamp;
    if (typeof t === "number" && Number.isFinite(t) && (newest === undefined || t > newest)) newest = t;
  }
  return newest;
}
/**
 * The note's entry for a message at `now` in session `conv` (read before its commit), or undefined: no earlier activity,
 * or less than TIME_GAP_MIN_MS since it.
 */
export async function timeGapEntry(conv: any, now: number, context: unknown): Promise<{ kind: string; data: { ms: number; at: number }; model: { role: "user"; content: { type: "text"; text: string }[]; timestamp: number }[] } | undefined> {
  const last = await lastActivity(conv, context);
  if (last === undefined) return undefined;
  const ms = now - last, text = timeGapNote(ms);
  return text ? { kind: TIME_GAP_ENTRY_KIND, data: { ms, at: now }, model: [{ role: "user", content: [{ type: "text", text }], timestamp: now }] } : undefined;
}
