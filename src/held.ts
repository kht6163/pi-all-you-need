/**
 * The messages a Stop held (Stage 5.0d, D263; after pi-pocket (MIT) 53f1a942 HeldDoc): a person's Stop (Esc Esc, the
 * Stop button, PiP's session_stop, a spend limit's stop) takes the queued messages out of the queue before it aborts, so
 * the abort cannot withdraw them; they wait here, in their order, until a person sends, edits or drops them
 * (src/queue-hold.ts). A leaf: no piayn imports, so src/pip.ts and src/subagents.ts read it too.
 */
import { defineDoc, type JsonObject } from "@earendil-works/pi-durable";

/** A value a durable doc stores (pi-durable exports only the object type). */
type JsonValue = JsonObject[string];

/** One held message, as it was queued. */
export type HeldItem = {
  /** The submission id it had in the queue (a reporter following its message finds it by this). */
  key: string;
  /** pi-durable's UserInput, as queued. */
  content: JsonValue;
  mode: "steer" | "followUp";
  /** The request id it goes out with: `<its first>~<key>` (its origin prefix kept: whose it is, the MCP gate's class). */
  requestId: string;
  /** pi-durable's InputEntry, when it had one (a report batch, an attachment message, a scheduled one, ...). */
  entry?: { kind: string; data: JsonValue };
  heldAt: number;
  /**
   * (Stage 6.1m, D343) The task following it (pi-durable notify, keyed by `requestId`): a Send admits it with this, a
   * drop or an edit (and the session's delete) signals MessageGone (src/durable-wait.ts). Absent: nobody follows it so.
   */
  notify?: { taskId: number; key: string };
};

/** The held messages of a session, in their order. SQLite like every doc: kept across a restart; a fork starts empty. */
export const HeldDoc = defineDoc<{ items: HeldItem[] }>({
  kind: "piayn.held",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ items: [] }),
});

/** How many messages session `id` holds (a reader's snapshot: subagents' and teams' list lines, PiP's status). */
export async function heldCount(read: any, id: unknown, ctx: any): Promise<number> {
  return ((((await read.snapshot(HeldDoc, Number(id), ctx).catch(() => undefined)) as any)?.items ?? []) as unknown[]).length;
}
