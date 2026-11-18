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
import { writeFileAtomic } from "./home.ts";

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
  const test = Number(process.env.PIAYN_SUBAGENT_STALLED_MS);
  return {
    minutes: () => minutes,
    ms: () => (test > 0 ? test : minutes * 60_000),
    set: (n) => { if (!validStalledMinutes(n)) throw new Error("bad stalled minutes"); writeFileAtomic(file, JSON.stringify({ stalledMinutes: n })); minutes = n; },
  };
}
