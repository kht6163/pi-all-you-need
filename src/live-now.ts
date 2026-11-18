/**
 * What a working session does this moment, from its pi.live doc (Stage 3.8i, D152, moved here from
 * src/features/subagents-board.ts in Stage 4.9i so src/subagents.ts can read it too: that file imports agent.ts, which
 * imports subagents.ts). Every string is display-masked (maskAll) before it is cut.
 */
import { maskAll } from "./mask.ts";

export type BoardNow = { tool: string; arg?: string } | { text: string } | { thinking: true } | { compacting: true } | { limited: true };

const NOW_TEXT = 120;
const clip = (s: unknown, n: number): string => maskAll(String(s ?? "")).replace(/\s+/g, " ").trim().slice(0, n);

/** The argument a call line shows: the command, path, pattern, ... it names, else its first string; "" when none. */
export function argLine(args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  const a = args as Record<string, unknown>;
  for (const k of ["command", "path", "file_path", "pattern", "query", "url", "name", "action"]) if (typeof a[k] === "string" && a[k]) return clip(a[k], NOW_TEXT);
  for (const v of Object.values(a)) if (typeof v === "string" && v) return clip(v, NOW_TEXT);
  return "";
}

/**
 * What a working session does this moment, from its pi.live doc (pi-durable LiveState): a nested call that runs
 * (codemode's), the call of the round that runs (or waits first), the answer it streams (its last words, or the call it
 * is writing), a compaction, else thinking. `findArgs(callId)`: a model-issued call's arguments (in its assistant entry,
 * not in pi.live). undefined: nothing runs.
 */
export async function boardNow(live: any, findArgs: (callId: string) => Promise<unknown>): Promise<BoardNow | undefined> {
  if (!live || typeof live !== "object") return undefined;
  const nested: any[] = Array.isArray(live.nestedTools) ? live.nestedTools : [];
  const inner = [...nested].reverse().find((s) => s?.status === "running" && typeof s.name === "string");
  if (inner) return withArg(clip(inner.name, 60), argLine(inner.arguments));
  const tools: any[] = Array.isArray(live.tools) ? live.tools : [];
  const slot = tools.find((s) => s?.status === "running" && typeof s.name === "string") ?? tools.find((s) => s?.status === "pending" && typeof s.name === "string");
  if (slot) return withArg(clip(slot.name, 60), typeof slot.callId === "string" ? argLine(await findArgs(slot.callId).catch(() => undefined)) : "");
  if (Array.isArray(live.compactions) && live.compactions.length) return { compacting: true };
  if (live.run === undefined) return undefined;
  // its request waits for a provider's limit (Stage 3.9u: piayn's only deferred responses are the limit gate's waits)
  if (live.generation?.deferred) return { limited: true };
  const parts: any[] = Array.isArray(live.generation?.message?.content) ? live.generation.message.content : [];
  const last = parts[parts.length - 1];
  if (last?.type === "toolCall" && typeof last.name === "string") return withArg(clip(last.name, 60), argLine(last.arguments));
  if (last?.type === "text" && typeof last.text === "string") {
    // the end of what it writes: masked whole first (a cut must not split a secret), then its last characters
    const words = maskAll(last.text).replace(/\s+/g, " ").trim();
    if (words) return { text: words.length > NOW_TEXT ? `…${words.slice(-NOW_TEXT)}` : words };
  }
  return { thinking: true };
}
const withArg = (tool: string, arg: string): BoardNow => (arg ? { tool, arg } : { tool });

/** The arguments of call `callId` among `entries` (a conversation's newest, any order: the round's assistant entry). */
export function callArgsIn(entries: readonly any[] | undefined, callId: string): unknown {
  for (const e of entries ?? []) {
    const m = e?.model?.[0];
    if (m?.role !== "assistant") continue;
    for (const p of m.content ?? []) if (p?.type === "toolCall" && p.id === callId) return p.arguments;
  }
  return undefined;
}
