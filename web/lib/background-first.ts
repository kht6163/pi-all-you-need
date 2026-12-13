// (Stage 12.1e, W9; as the other X-first.ts, Stage 8.8w2, D432) What the first screen takes of background.ts (the eager
// store's counts after `event: background`), apart, so the main chunk does not hold the rest of background.ts (a chunk
// takes a module whole); background.ts imports it back and exports it as before.
/** The running counts by session after `event: background` {id, running}. */
export function bgCountsApply(counts: any, ev: any) {
  if (!ev || typeof ev.id !== "string" || !Number.isSafeInteger(ev.running) || ev.running < 0) return counts;
  const next = { ...counts };
  if (ev.running) next[ev.id] = ev.running; else delete next[ev.id];
  return next;
}
