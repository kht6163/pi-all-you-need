/**
 * When a linked session at work counts as stalled (Stage 4.9i, D254; after pi-pocket (MIT) 0.29 #320 e683fb7c): one
 * at work whose transcript got nothing new (a message, a tool call, a tool result) for `stalledMinutes` is called
 * stalled by the subagent tool's list action and on the subagents board. Only shown: nothing is stopped.
 *
 * The setting: $PIAYN_HOME/data/stall.json {stalledMinutes} (1..MAX_STALLED_MINUTES, default STALLED_MINUTES), written
 * atomically; a missing or wrong file reads as the default. Subagents and (later) agent teams share it. Tests shorten it
 * with PIAYN_SUBAGENT_STALLED_MS (milliseconds, wins over the file).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lineTidy } from "./fence.ts";
import { writeFileAtomic } from "./home.ts";
import { parked } from "./live-now.ts";
import { maskClip } from "./mask.ts";
import { stubEnv } from "./stub-env.ts";

/** The default: 30 minutes. */
export const STALLED_MINUTES = 30;
/** The longest setting: a week. */
export const MAX_STALLED_MINUTES = 10080;
/** How many of a transcript's newest entries are read for its last activity. */
export const ACTIVITY_ENTRIES = 20;
export const STALL_FILE = "stall.json";

export const validStalledMinutes = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= MAX_STALLED_MINUTES;

/**
 * When a transcript last did something: the newest `timestamp` of the model messages in `entries` (its newest ones, any
 * order). Output a tool call streams while it runs does not count. undefined: none has one.
 */
export function lastProgressAt(entries: readonly any[] | undefined): number | undefined {
  let at: number | undefined;
  for (const e of (entries ?? []).slice(0, ACTIVITY_ENTRIES)) {
    for (const m of Array.isArray(e?.model) ? e.model : []) {
      const t = m?.timestamp;
      if (typeof t === "number" && Number.isFinite(t) && (at === undefined || t > at)) at = t;
    }
  }
  return at;
}

/** A time span, short: "40 s", "12 min", "3 h", "2 d" (pi-pocket span). */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} d`;
}

// ---- the stall watch's pure core (Stage 5.0g, D265; after pi-pocket (MIT) e3aa23d1, eb847968, 0b86ac49, 1d788305:
// stall-facts.ts progressOf / waitingOn / callTimeoutMs / clock and the look of its stall watch). src/features/
// stall-watch.ts reads what is at work once a tick and asks stallStep what to tell; nothing here reads or writes. ----

/** How often the stall watch looks (PIAYN_STALL_LOOK_MS in tests). */
export const STALL_LOOK_MS = 60_000;

/**
 * What changes while a conversation at work makes progress (pi-pocket progressOf): its run and its turns, the
 * generation's attempt, the length of the answer it streams, each call's [callId, status, output length] (nested ones
 * too) and how many compactions run. The same print twice: nothing happened in between.
 */
export function progressPrint(live: any): string {
  const calls = (slots: any) => (Array.isArray(slots) ? slots : []).map((s: any) => [String(s?.callId ?? ""), String(s?.status ?? ""), (typeof s?.output === "string" ? s.output.length : 0) + (Number(s?.droppedBytes) || 0)]);
  let message = 0;
  try { message = JSON.stringify(live?.generation?.message ?? null).length; } catch {}
  return JSON.stringify([live?.run?.taskId ?? null, live?.run?.turns ?? null, live?.generation?.attempt ?? null, message, calls(live?.tools), calls(live?.nestedTools), Array.isArray(live?.compactions) ? live.compactions.length : 0]);
}

/**
 * What a conversation at work waits on (pi-pocket waitingOn): its running call, else a parked one (Stage 6.1b, D339:
 * `parked`, src/live-now.ts: it sleeps until a time or a signal, an Ask card's until the person answers, or waits for
 * tasks it owns: a wait, not a stall), a retry of its model request, or its model.
 */
export function waitingOn(live: any): { what: string; callId?: string; parked?: true } {
  const tools: any[] = Array.isArray(live?.tools) ? live.tools : [];
  const call = tools.find((t: any) => t?.status === "running") ?? tools.find((t: any) => parked(t?.status));
  // one line in a notice's "[...]": no "]" (Stage 5.9o: it goes after the cut, which sees the markers whole)
  if (call) return { what: `its ${maskClip(String(call.name ?? "tool"), 60, { tidy: lineTidy, after: (s) => s.replace(/[\s\]]+/g, " ").trim() })} call`, callId: String(call.callId), ...(parked(call.status) ? { parked: true as const } : {}) };
  return { what: live?.generation?.retry ? "a retry of its model request" : "its model" };
}

/**
 * Whether a conversation at work waits for something that is no stall (StallItem.paused): the person (an Ask card: the
 * row's `asking`), a provider's limit (the row's `limited`, or its generation's deferred response) or, since Stage 6.1b,
 * the wake of its parked call (waitingOn's `parked`).
 */
export function stallPaused(row: { limited?: boolean; asking?: boolean }, live: any): boolean {
  return row.limited === true || row.asking === true || live?.generation?.deferred !== undefined || waitingOn(live).parked === true;
}

/**
 * The `timeout` (seconds in the call's arguments) call `callId` gave itself, in ms, from a transcript's entries (any
 * order); undefined when it gave none (pi-pocket callTimeoutMs). A call with its own timeout runs until then.
 */
export function callTimeoutMs(entries: readonly any[] | undefined, callId: string | undefined): number | undefined {
  if (!callId) return undefined;
  for (const e of entries ?? []) {
    for (const m of Array.isArray(e?.model) ? e.model : []) {
      if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
      for (const p of m.content) {
        if (p?.type !== "toolCall" || String(p.id) !== callId) continue;
        const t = p.arguments?.timeout;
        return typeof t === "number" && Number.isFinite(t) && t > 0 ? t * 1000 : undefined;
      }
    }
  }
  return undefined;
}

/** A time of day for a message to an agent: UTC, as the server's and people's zones differ (pi-pocket clock). */
export const clock = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;

/** What the watch stored of a stall (ChildRecord.stall, TeamMember.stall): the quiet spell's start and print; `told`: its
 * news went (Stage 13.2c: a team member's is stored before the send without it, and told once the message went). */
export type StallMark = { since: number; told?: true; print?: string };
/** One session at work the watch looks at. */
export type StallItem = {
  /** Its session id. */
  key: string;
  /** progressPrint of its pi.live now. */
  print: string;
  /** Its transcript's last activity (lastProgressAt). */
  lastAt?: number;
  /** The last message sent to it (a message starts the wait over). */
  askedAt?: number;
  /** It waits for a person (an Ask card), a provider's limit or its parked call's wake (Stage 6.1b): no stall, and no quiet time. */
  paused?: boolean;
  /** The running call's own timeout (callTimeoutMs): no stall before it. */
  timeoutMs?: number;
  /** The stall the watch told last (stored; read back after a restart). */
  stored?: StallMark;
};
/** What the watch saw of each session at work: its print and since when it is so (kept in memory between looks). */
export type StallSeen = Record<string, { print: string; at: number }>;
/** A stall to tell, and the mark to store with it. */
export type StallTell = { key: string; since: number; quiet: number; mark: StallMark };

/**
 * One look (pi-pocket's stall watch look, without its hard stop): `items` are the sessions at work now. A session's
 * quiet spell starts at the latest of its transcript's last activity, the last change of its print and the last message
 * to it; one quiet for `softMs` (or its running call's own timeout, if longer) is told once a spell (`tell`, with the
 * mark to store). A paused one (Ask, a provider's limit) is never told and its spell starts again when the wait ends. A
 * session seen for the first time (a restart: nothing seen yet) with a stored told mark continues that spell, whatever
 * its print now (Stage 5.6a, D291: a restart changes the print, the generation's attempt, without progress; progress
 * since then is its transcript's last activity or the last message, and the next look's print), so it is marked at once
 * and not told twice; a mark not told yet (Stage 13.2c: its message did not go, or a crash hid that it did) continues it
 * too, so it is told under the same `since`, the message's request id. Such a first look only marks (Stage 13.3c): the
 * session may have made progress before the restart that no entry shows (output of a call, an answer it streams), so it is
 * told at the next look, if nothing moved in between. `marks`: the sessions stalled now (told or not) and since when. Sessions not at work leave `seen`.
 */
export function stallStep(seen: StallSeen, items: readonly StallItem[], now: number, softMs: number): { seen: StallSeen; tell: StallTell[]; marks: { key: string; since: number }[] } {
  const next: StallSeen = {};
  const tell: StallTell[] = [], marks: { key: string; since: number }[] = [];
  for (const it of items) {
    const prev = Object.hasOwn(seen, it.key) ? seen[it.key] : undefined;
    let at: number;
    if (prev) at = prev.print === it.print ? prev.at : now;
    else at = it.stored && it.stored.since <= now ? it.stored.since : now;
    if (it.paused) { next[it.key] = { print: it.print, at: now }; continue; }
    next[it.key] = { print: it.print, at };
    const since = Math.max(it.lastAt ?? 0, at, it.askedAt ?? 0);
    const quiet = now - since;
    if (quiet < Math.max(softMs, it.timeoutMs ?? 0)) continue;
    marks.push({ key: it.key, since });
    if (!prev || (it.stored?.told && it.stored.since === since)) continue;
    tell.push({ key: it.key, since, quiet, mark: { since, told: true, print: it.print } });
  }
  return { seen: next, tell, marks };
}

export type StallSettings = {
  /** The setting, in minutes. */
  minutes: () => number;
  /** The threshold in ms (the test override, else the setting). */
  ms: () => number;
  set: (minutes: number) => void;
};

/** The setting of the server whose data folder is `dataDir` (read once, kept in memory). */
export function stallSettings(dataDir: string): StallSettings {
  const file = join(dataDir, STALL_FILE);
  let minutes = STALLED_MINUTES;
  try { const s = JSON.parse(readFileSync(file, "utf8")); if (validStalledMinutes(s?.stalledMinutes)) minutes = s.stalledMinutes; } catch {}
  const test = Number(stubEnv("PIAYN_SUBAGENT_STALLED_MS"));
  return {
    minutes: () => minutes,
    ms: () => (test > 0 ? test : minutes * 60_000),
    set: (n) => { if (!validStalledMinutes(n)) throw new Error("bad stalled minutes"); writeFileAtomic(file, JSON.stringify({ stalledMinutes: n })); minutes = n; },
  };
}
