/**
 * pi-durable 1.5 watches as the followed values piayn reads (Stage 4.7j). pi-durable 1.5 removed the Chord state getters
 * (`Conversation.viewState()`, `Harness.taskGraph()`): a conversation's view and the task graph are serialized watches
 * now (Chord's `WatchHandle`), whose listener gets a tagged call (`{kind: "value", value, ops, retired}` or
 * `{kind: "failed"}`). These turn a watch back into `{value, subscribe, dispose}`: `value` is the newest delivered
 * revision, `subscribe` listeners run after it changed (folded: commits made while the last call ran arrive as one),
 * `dispose` stops the watch.
 *
 * The view's `entries` is a window over the transcript in entry ID order (pi-durable 1.5, ConversationView): head markers
 * (a compaction's summary, a reset) sit where they were written, and `before` names the entry just before the window
 * (absent: the window starts the transcript). VIEW_WINDOW sizes it: summarize (src/agent.ts) shows its newest MAX_ITEMS
 * items and GET /history pages the rest.
 */
import type { Context } from "@earendil-works/chord/context";

/** A followed value: the newest revision, listeners for its changes, and the watch's stop. */
export type Followed<T> = { readonly value: T; subscribe(fn: () => void): () => void; dispose(): void };

/** The window every followed conversation view holds (entries): starts with the newest `min`, splices down to it past `max`. */
export const VIEW_WINDOW = { min: 200, max: 400 } as const;

type Handle<T> = { readonly value: T; start(listener: (call: any, context: Context) => Promise<void>): void; stop(): Promise<unknown> };

/** A started watch as a followed value (see the file's comment). */
export function follow<T>(watch: Handle<T>): Followed<T> {
  const listeners = new Set<() => void>();
  let value = watch.value, stopped = false;
  watch.start(async (call) => {
    if (call?.kind !== "value") return; // a failure Durable recovers from keeps the last value (its failures end the watch)
    value = call.value;
    for (const fn of [...listeners]) { try { fn(); } catch { /* a listener's failure is its own */ } }
  });
  return {
    get value() { return value; },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    dispose() { if (stopped) return; stopped = true; listeners.clear(); void watch.stop().catch(() => {}); },
  };
}

/** A conversation's view, followed (the hub's state; with `once` read once and stopped). */
export async function viewState(conv: any, context: Context): Promise<Followed<any>> {
  return follow(await conv.watch(context, VIEW_WINDOW));
}
/**
 * (Stage 4.9c; after pi-pocket (MIT) ca9fe5ac) `build` given a followed value it owns from then on: when it throws, the
 * value is disposed, so its watch does not stay on, followed by nobody.
 */
export async function owning<V extends { dispose(): void }, T>(followed: V, build: () => Promise<T>): Promise<T> {
  try { return await build(); } catch (e) { followed.dispose(); throw e; }
}
/** The view's value now (a route's one read): the watch is stopped at once. */
export async function viewOnce(conv: any, context: Context): Promise<any> {
  const w = await conv.watch(context, VIEW_WINDOW);
  try { return w.value; } finally { void w.stop().catch(() => {}); }
}
/** The harness's task graph, followed (src/activity.ts). */
export async function taskGraphState(harness: any, context: Context): Promise<Followed<any>> {
  return follow(await harness.watchTaskGraph(context));
}
/** The task graph now (one read). */
export async function taskGraphOnce(harness: any, context: Context): Promise<any> {
  const w = await harness.watchTaskGraph(context);
  try { return w.value; } finally { void w.stop().catch(() => {}); }
}
/**
 * A document watch's listener from a value handler: the document's newest value, or null once it is retired (as a
 * pi-durable 1.4 watch's last frame said).
 */
export function onDocValue<T>(fn: (value: T | null) => unknown): (call: any) => Promise<void> {
  return async (call: any) => { if (call?.kind === "value") await fn(call.retired ? null : call.value); };
}
