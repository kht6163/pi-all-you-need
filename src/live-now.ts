/**
 * What a working session does this moment, from its pi.live doc (Stage 3.8i, D152, moved here from
 * src/features/subagents-board.ts in Stage 4.9i so src/subagents.ts can read it too: that file imports agent.ts, which
 * imports subagents.ts). Every string is display-masked (maskAll) before it is cut.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { lineTidy } from "./fence.ts";
import { maskClip, maskingOn } from "./mask.ts";
import { newTally, tallyCounts, tallyEntry, type WorkTally } from "./work-detail.ts";

export type BoardNow = { tool: string; arg?: string } | { text: string } | { thinking: true } | { compacting: true } | { limited: true };

/**
 * (Stage 6.1b, D339) A parked tool call's slot status (pi-durable 1.6 tool park: `sleeping` until a time or a signal,
 * as an Ask card waits for the person's answer; `waiting` for tasks it owns). It holds no invocation, yet it is still
 * the call its run is at: shown as running (src/transcript.ts), the call a board names (boardNow) and the call the
 * stall watch sees (src/stall.ts waitingOn).
 */
export const parked = (status: unknown): boolean => status === "sleeping" || status === "waiting";

const NOW_TEXT = 120;
/** A value display-masked, on one line, cut to `n` characters (no ellipsis; the board shows it too). */
export const clip = (s: unknown, n: number): string => maskClip(String(s ?? ""), n, { tidy: (t) => t.replace(/\s+/g, " ").trim() });

/** The argument a call line shows: the command, path, pattern, ... it names, else its first string; "" when none. */
export function argLine(args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  const a = args as Record<string, unknown>;
  for (const k of ["command", "path", "file_path", "pattern", "query", "url", "name", "action"]) if (typeof a[k] === "string" && a[k]) return clip(a[k], NOW_TEXT);
  for (const v of Object.values(a)) if (typeof v === "string" && v) return clip(v, NOW_TEXT);
  return "";
}

/**
 * What a working session does this moment, from its pi.live doc (pi-durable LiveState): a nested call that runs or is
 * parked (codemode's), the call of the round that runs (else one parked, Stage 6.1b; else one that waits first), the
 * answer it streams (its last words, or the call it is writing), a compaction, else thinking. `findArgs(callId)`: a model-issued call's arguments (in its assistant entry,
 * not in pi.live). undefined: nothing runs.
 */
export async function boardNow(live: any, findArgs: (callId: string) => Promise<unknown>): Promise<BoardNow | undefined> {
  if (!live || typeof live !== "object") return undefined;
  const nested: any[] = Array.isArray(live.nestedTools) ? live.nestedTools : [];
  const inner = [...nested].reverse().find((s) => (s?.status === "running" || parked(s?.status)) && typeof s.name === "string");
  if (inner) return withArg(clip(inner.name, 60), argLine(inner.arguments));
  const tools: any[] = Array.isArray(live.tools) ? live.tools : [];
  const named = (s: any) => typeof s?.name === "string";
  const slot = tools.find((s) => s?.status === "running" && named(s)) ?? tools.find((s) => parked(s?.status) && named(s)) ?? tools.find((s) => s?.status === "pending" && named(s));
  if (slot) return withArg(clip(slot.name, 60), typeof slot.callId === "string" ? argLine(await findArgs(slot.callId).catch(() => undefined)) : "");
  if (Array.isArray(live.compactions) && live.compactions.length) return { compacting: true };
  if (live.run === undefined) return undefined;
  // its request waits for a provider's limit (Stage 3.9u: piayn's only deferred responses are the limit gate's waits)
  if (live.generation?.deferred) return { limited: true };
  const parts: any[] = Array.isArray(live.generation?.message?.content) ? live.generation.message.content : [];
  const last = parts[parts.length - 1];
  if (last?.type === "toolCall" && typeof last.name === "string") return withArg(clip(last.name, 60), argLine(last.arguments));
  if (last?.type === "text" && typeof last.text === "string") {
    // the end of what it writes: masked whole first (a cut must not split a secret), then its last characters ("…" and
    // NOW_TEXT of them; Stage 5.9n: maskClip, so a long answer is not masked whole on every look and one over 1 MiB
    // shows its end, not maskAll's note)
    const words = maskClip(last.text, NOW_TEXT + 1, { end: true, tidy: lineTidy, more: "…" });
    if (words) return { text: words };
  }
  return { thinking: true };
}
const withArg = (tool: string, arg: string): BoardNow => (arg ? { tool, arg } : { tool });

/**
 * How far a working session's run has come (Stage 5.2b, D273; idea from oh-my-openagent's "turn N (M tools)"): its
 * answers so far (`turns`: the assistant entries since the run's first entry), the calls they made (`tools`: the
 * model's own; a codemode script counts as one), `more` once the first read stopped at PROGRESS_SCAN entries (then
 * "500+"), `since` the time of the run's first entry (its start, the same after a steer), and `now` (boardNow).
 * (Stage 11.9s, D600) Asked for (`usage`, the agent map's cards: src/features/subagents.ts linkedProgress): `tokens` the
 * run's answers' usage summed (input + output + cacheRead + cacheWrite; absent when none says), `ctxTokens` the last
 * answer's (how full its context is), `lastAt` the time of the newest entry counted ("quiet for"); counted in the same
 * read, never twice. (Stage 12.2c, D622) Asked for (`work`, the cards' badges): `work` {files (distinct paths edited or
 * written), commits, testsPass?, testsFail? (the last test command's)} of the run (src/work-detail.ts tallyEntry); absent
 * when it counted none.
 */
export type RunProgress = { turns: number; tools: number; more?: true; since?: number; now?: BoardNow; tokens?: number; ctxTokens?: number; lastAt?: number; work?: { files: number; commits: number; testsPass?: number; testsFail?: number } };
/** How many entries a run's first read looks through (later reads take only the new ones). */
export const PROGRESS_SCAN = 500;
/** How many sessions' counts are kept per harness (the least recently read go first). */
const PROGRESS_KEEP = 500;
const PROGRESS_PAGE = 100;
type Counted = { /** the masking switch as it was (its texts are masked: counted again once it changed, Stage 13.0i) */ masked: boolean; first: number; newest: number; turns: number; tools: number; more?: true; since?: number; calls: Record<string, unknown>; tokens: number; ctx?: number; lastAt?: number; work: WorkTally };
/** An answer's tokens (its usage's four counts; 0 when it has none). */
const usageTokens = (u: any): number => {
  if (!u || typeof u !== "object") return 0;
  let n = 0;
  for (const k of ["input", "output", "cacheRead", "cacheWrite"]) { const v = u[k]; if (typeof v === "number" && Number.isFinite(v) && v > 0) n += v; }
  return n;
};
const counted = new WeakMap<object, Map<string, Counted>>();
/** The read in flight per harness and session: two readers (a board, a state push) never count the same entries twice. */
const reading = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * A working session's RunProgress from its pi.live doc `live` (undefined when it runs nothing). Counted from the
 * entries (not events), so a restart counts the same: a run's first read takes up to PROGRESS_SCAN entries from
 * `run.first`, later reads only those after the newest one counted (kept in memory per harness, PROGRESS_KEEP
 * sessions); a new `run.first` counts again from it. A run without `first` (one started before pi-durable recorded it)
 * has its `run.turns` and no tools. Reads only; numbers and the masked `now`. `o.usage`: with tokens, ctxTokens, lastAt;
 * `o.work`: with work.
 */
export async function runProgress(harness: any, id: string, live: any, ctx: any = BACKGROUND_CONTEXT, o: { usage?: boolean; work?: boolean } = {}): Promise<RunProgress | undefined> {
  const run = live && typeof live === "object" ? live.run : undefined;
  if (!run || typeof run !== "object") return undefined;
  const first = Number(run.first);
  const nowOf = (calls: Record<string, unknown>) => boardNow(live, async (callId) => calls[callId]).catch(() => undefined);
  if (!Number.isSafeInteger(first) || first <= 0) {
    const n = await nowOf({});
    return { turns: Number.isSafeInteger(run.turns) && run.turns > 0 ? run.turns : 0, tools: 0, ...(n ? { now: n } : {}) };
  }
  let locks = reading.get(harness);
  if (!locks) reading.set(harness, (locks = new Map()));
  const before = locks.get(id);
  const mine = (async () => { await before?.catch(() => {}); return count(harness, id, first, ctx); })();
  locks.set(id, mine);
  try {
    const c = await mine;
    const n = await nowOf(c.calls);
    const usage = o.usage ? { ...(c.tokens > 0 ? { tokens: c.tokens } : {}), ...(c.ctx ? { ctxTokens: c.ctx } : {}), ...(c.lastAt !== undefined ? { lastAt: c.lastAt } : {}) } : {};
    const work = o.work ? tallyCounts(c.work) : undefined;
    return { turns: c.turns, tools: c.tools, ...(c.more ? { more: true as const } : {}), ...(c.since !== undefined ? { since: c.since } : {}), ...(n ? { now: n } : {}), ...usage, ...(work ? { work } : {}) };
  } finally {
    if (locks.get(id) === mine) locks.delete(id);
  }
}

/** runProgress's count: the kept one carried on with the entries after it (or a new one from `first`). */
async function count(harness: any, id: string, first: number, ctx: any): Promise<Counted> {
  let keep = counted.get(harness);
  if (!keep) counted.set(harness, (keep = new Map()));
  const was = keep.get(id);
  const masked = maskingOn();
  const c: Counted = was && was.first === first && was.masked === masked ? was : { masked, first, newest: first - 1, turns: 0, tools: 0, calls: {}, tokens: 0, work: newTally() };
  const fresh = c !== was;
  const conv: any = await harness.conversation(Number(id) as any, ctx).catch(() => undefined);
  if (conv) {
    let cursor: any, seen = 0, left = false;
    while (seen < PROGRESS_SCAN) {
      const page: any = await conv.entries({ minEntryId: c.newest + 1, order: "ascending" }, Math.min(PROGRESS_PAGE, PROGRESS_SCAN - seen), cursor, ctx).catch(() => undefined);
      const items: any[] = page?.items ?? [];
      for (const e of items) {
        const eid = Number(e?.id);
        if (!Number.isSafeInteger(eid) || eid <= c.newest) continue;
        c.newest = eid;
        tallyEntry(c.work, e);
        for (const m of Array.isArray(e.model) ? e.model : []) {
          const ts = typeof m?.timestamp === "number" && Number.isFinite(m.timestamp) && m.timestamp > 0 ? m.timestamp : undefined;
          if (eid === first && c.since === undefined && ts !== undefined) c.since = ts;
          if (ts !== undefined) c.lastAt = ts;
          if (m?.role !== "assistant") continue;
          c.turns++;
          const used = usageTokens(m.usage);
          if (used > 0) { c.tokens += used; c.ctx = used; }
          const calls: Record<string, unknown> = {};
          for (const p of Array.isArray(m.content) ? m.content : []) if (p?.type === "toolCall") { c.tools++; if (typeof p.id === "string") { const arg = argLine(p.arguments); calls[p.id] = arg ? { command: arg } : {}; } }
          c.calls = calls; // the newest answer's calls (the round that runs): their argument line only, masked and cut
        }
      }
      seen += items.length;
      left = !!page?.next && items.length > 0;
      if (!left) break;
      cursor = page.next;
    }
    // the first read stopped with entries left: the counts are a floor ("500+"); later reads go on from there
    if (fresh && left) c.more = true;
  }
  keep.delete(id);
  keep.set(id, c);
  while (keep.size > PROGRESS_KEEP) keep.delete(keep.keys().next().value!);
  return c;
}

/** The arguments of call `callId` among `entries` (a conversation's newest, any order: the round's assistant entry). */
export function callArgsIn(entries: readonly any[] | undefined, callId: string): unknown {
  for (const e of entries ?? []) {
    const m = e?.model?.[0];
    if (m?.role !== "assistant") continue;
    for (const p of m.content ?? []) if (p?.type === "toolCall" && p.id === callId) return p.arguments;
  }
  return undefined;
}
