/**
 * (Stage 12.8a, D660) A request's system prompt and tools stay as they were at the last redraw, so every request of a
 * session continues the bytes of the one before it and the provider's prompt cache holds (wave 12.8: in production 64.3M
 * of 113M cache-write tokens were rewrites, $340 of them a section patch or a tool change folded into the head).
 *
 * pi-durable renders the sections and tools before every request and stores what changed as a `pi.system` entry at the
 * end of the conversation (harness/generation.js prepare, prompt.js planSystemEntry); pi-ai folds every system message
 * into the one system prompt and tools list at the front (utils/transcript.js collapseSystemMessages, getCurrentTools),
 * so one changed section rewrote everything after it. This changes only what is sent (a GenerationTask beforeRequest
 * hook, src/agent.ts): the stored entries, the screen and what a compaction summarizes stay as they are, and the same
 * entries give the same bytes. It uses plain messages only, the same for every API (no provider's mid-conversation
 * system or tool-change feature: the owner's rule, 2026-12-18).
 *
 * The redraw: the head is the system messages up to and including the redraw point R:
 *   (a) the session's first baseline and (b) a compaction's new baseline: the view's first system message (after a
 *       compaction pi-durable omits the earlier ones);
 *   (c) a request sent after the prompt cache had expired (expired()): every system message then in the view is folded
 *       in. Its point (that system message's timestamp) is stored (StableHeadDoc), never worked out from the clock
 *       again, so every later request sends the same bytes after a server restart too. Without a known cache lifetime
 *       (ttlOf undefined) there is no (c).
 * After R a system message is not sent, except
 *   - a rule section (RULE_SECTIONS: plan mode, read-only, team lead, cwd, SSH host, goal) it sets or removes: a `[note]`
 *     user message in its place (D337's form), so the rule applies from the next request;
 *   - a tool it adds under a new name in a session without code mode (no codemode tool in the stored tools now): kept,
 *     the tools only, as before (tool_search's only way to load a tool there, src/mcp/tool-search.ts; one rewrite).
 * So a tool turned off stays listed until the next redraw (pi-durable refuses its call: "Tool X is not available"), a
 * tool turned on is not listed until then (a codemode script calls it), a changed description keeps the old one.
 */
import { defineDoc } from "@earendil-works/pi-durable";
import { STUB_PROVIDER } from "./models.ts";

/**
 * Whether a request to `provider` is sent this way: every provider but the tests' stub model (piayn-stub, models.ts
 * STUB_PROVIDER), which exists only under PIAYN_STUB=1 (bin/piayn.ts serve's `stub`, src/agent.ts createStubModels):
 * the features' tests read a switch's effect on it in the same session, so it is sent every change at once, as before.
 * Only that id: a real provider without a known cache lifetime keeps its head too (it has no (c), nothing more).
 * D660's own tests use real API conversions and the stub-cache provider (tests/cache-keeper.test.ts).
 */
export const stableHeadFor = (provider: unknown): boolean => provider !== STUB_PROVIDER;

/**
 * Sections that change how the model must act now: sent at once, as a note in the patch's place. (Stage 12.8b) Also:
 * - cwd: a worktree removed or handed on changes it with no model message (session-folder.ts detachWorktree,
 *   handOverWorktree): the model would go on working in a folder that is gone;
 * - ssh_host: what is known of the host (its platform) can come after the first request (src/ssh/remote.ts);
 * - goal: set or dropped with no model message (session-meta.ts setGoal / clearGoal), and it decides when work ends.
 */
export const RULE_SECTIONS: readonly string[] = ["plan_mode", "read_only", "team_lead", "cwd", "ssh_host", "goal"];
/** The code mode tool's name (pi-durable/codemode CODEMODE_TOOL_NAME). */
const CODEMODE = "codemode";
/** The stored redraw points kept (the newest; one a rewind or a compaction left out of the view is skipped). */
export const REDRAWS_KEPT = 20;

/**
 * (c) redraw points of a conversation: the timestamps of the system messages a request folded into its head because the
 * cache had expired, oldest first. A fork starts with its parent's (its view holds the same messages).
 */
export const StableHeadDoc = defineDoc<{ redraws: number[] }>({
  kind: "piayn.stable-head", version: 1, scope: "conversation", history: "latest", checkpointWhen: () => false,
  fork: "current",
  initial: () => ({ redraws: [] }),
});

const isSystem = (m: any): boolean => m?.role === "system";

/** The note a rule section's patch becomes (D337's `[note]` form). */
export function ruleNote(key: string, value: string | null): string {
  return value === null ? `[note] The system prompt's "${key}" part no longer applies.` : `[note] The system prompt's "${key}" part is now:\n${value}`;
}

/** The index of the redraw point in `messages`: the last system message at a stored point, else the first one; -1: none. */
export function redrawIndex(messages: readonly any[], redraws: readonly number[] = []): number {
  const points = new Set(redraws);
  let first = -1, last = -1;
  messages.forEach((m, i) => {
    if (!isSystem(m)) return;
    if (first < 0) first = i;
    if (points.has(m.timestamp)) last = i;
  });
  return last >= 0 ? last : first;
}

/** The tools replayed from the system messages (pi-ai getCurrentTools): names in order. */
function toolNames(messages: readonly any[]): Set<string> {
  const names = new Set<string>();
  for (const m of messages) {
    if (!isSystem(m)) continue;
    for (const t of m.toolsRemoved ?? []) names.delete(t?.name);
    for (const t of m.toolsAdded ?? []) names.add(t?.name);
  }
  return names;
}

/**
 * The messages sent: the head up to the redraw point, rule patches after it as notes in place, a session without code
 * mode's new tools; undefined when nothing changes (no system message after the point).
 */
export function stableRequest(messages: readonly any[], redraws: readonly number[] = []): any[] | undefined {
  const r = redrawIndex(messages, redraws);
  if (r < 0 || !messages.slice(r + 1).some(isSystem)) return undefined;
  const sent = toolNames(messages.slice(0, r + 1));
  const codemode = toolNames(messages).has(CODEMODE);
  const out: any[] = messages.slice(0, r + 1);
  for (const m of messages.slice(r + 1)) {
    if (!isSystem(m)) { out.push(m); continue; }
    for (const key of RULE_SECTIONS) {
      if (m.sections && Object.hasOwn(m.sections, key)) out.push({ role: "user", content: [{ type: "text", text: ruleNote(key, m.sections[key]) }], timestamp: m.timestamp });
    }
    if (codemode) continue;
    const added = (m.toolsAdded ?? []).filter((t: any) => !sent.has(t?.name));
    if (!added.length) continue;
    for (const t of added) sent.add(t.name);
    out.push({ role: "system", content: "", toolsAdded: added, timestamp: m.timestamp });
  }
  return out;
}

/**
 * Whether this request comes after the prompt cache expired, and the point to store: the newest system message's
 * timestamp when one comes after the redraw point and the time since the cache was last used (the last answer's start,
 * or the cache keeper's last refresh, `warmedAt`) is over `ttlMs`; else undefined. No `ttlMs`: never.
 */
export function expiredPoint(messages: readonly any[], redraws: readonly number[], now: number, ttlMs: number | undefined, warmedAt = 0): number | undefined {
  if (!ttlMs) return undefined;
  const r = redrawIndex(messages, redraws);
  const last = messages.findLastIndex(isSystem);
  if (r < 0 || last <= r) return undefined;
  const answered = messages.findLast((m) => m?.role === "assistant")?.timestamp;
  if (typeof answered !== "number") return undefined;
  if (now - Math.max(answered, warmedAt) <= ttlMs) return undefined;
  const at = messages[last].timestamp;
  return typeof at === "number" ? at : undefined;
}

/** The stored points with `at` added (the newest REDRAWS_KEPT). */
export const withRedraw = (redraws: readonly number[], at: number): number[] => [...redraws.filter((t) => t !== at), at].slice(-REDRAWS_KEPT);
