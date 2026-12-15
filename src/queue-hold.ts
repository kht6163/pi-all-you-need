/**
 * Stop holds the queue (Stage 5.0d, D263; after pi-pocket (MIT) 53f1a942 #hold / sendHeld / dropHeld / editHeld).
 *
 * pi-durable 1.5's abort withdraws every queued input in one commit. A person's Stop (src/server.ts stopRun: POST /abort,
 * PiP's session_stop, a spend limit's stop) first takes them out in one commit (src/queue-move.ts takeQueued, as an
 * Interrupt does: settled unanswered/aborted, each under `<first>~<its id>` so its origin prefix stays) into HeldDoc
 * (src/held.ts); the abort then finds the queue empty. Writes stay queued. Report batches are held too, as their
 * author's (pi-pocket withdraws them). Not held: PiP's own conversation (nothing shows its queue), an Interrupt's stop
 * (its task puts the queue back), an agent's stop or delete of its child (the agent can message it again; the bar is a
 * person's) — those withdraw as before.
 *
 * A held message goes only when a person sends it: all (in their order) or one, each in its own commit with its
 * submission (pi-durable's admit(tx), 1.5.2's submit(tx), reads tables, so one commit admits one input: a crash
 * between two leaves the rest held, never one twice — its request id is kept). It goes as it was queued: its mode, entry and request id, and
 * the MCP unattended gate follows the request id's origin (a person's Send gives a webhook's or a team's words no
 * person's trust; Stage 6.0g, D332: one without a person's mark, as one held before 6.0g, is "unknown": its Send sets
 * the gate, it cannot be edited). Edit (a person's own message only, editQueued's rule) and drop take it out for good.
 * (Stage 6.1m, D343) A message a reporter follows by notify keeps its follower, keyed by the request id it goes out
 * with (HeldItem.notify): a Send admits it with it, a drop or an edit signals MessageGone (src/durable-wait.ts).
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { InboxDoc } from "@earendil-works/pi-durable";
import { HeldSent, MessageGone } from "./durable-wait.ts";
import { HeldDoc, type HeldItem } from "./held.ts";
import { clipMasked, errLine, maskAll } from "./mask.ts";
import { mcpOrigin, noteMcpOrigin } from "./mcp/tools.ts";
import { queuedRequestIds, takeQueued } from "./queue-move.ts";
import { liveMeta } from "./session-base.ts";

const context = BACKGROUND_CONTEXT;
const plain = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
/** At most this many characters of a held message's text in the state (as a queued one's). */
export const HELD_TEXT_MAX = 4000;
/**
 * Who a held message is from, for its label (src/mcp/tools.ts mcpOrigin, and the parent agent's message in a child).
 * "unknown" (Stage 6.0g, D332): no person's mark, as one held from before 6.0g (not editable; its Send sets the gate).
 */
export type HeldFrom = "person" | "team" | "schedule" | "webhook" | "subagent" | "pip" | "background" | "prWatch" | "agent" | "unknown";
/** A held message in the session's state. */
export type HeldView = { key: string; mode: "steer" | "followUp"; text: string; from: HeldFrom; editable: boolean };
/** What an edit gives back (agent.ts EditedQueued's shape). */
export type HeldEdit = { text: string; attachments: { name: string; display: string; size: number; mime: string; image: boolean; token?: string }[] };

export type QueueHoldDeps = {
  /** SessionMeta (agent.ts). */
  meta: any;
  harness: () => any;
  log: (line: string) => void;
  gone: () => Error;
  /** agent.ts MAX_QUEUED: a Send sends what fits; one with no room is refused (held_queue_full), nothing sent. */
  maxQueued: number;
  /** The words a person sees for a queued input (src/transcript.ts userItem's text). */
  textOf: (content: unknown, entry: unknown) => string;
  /** agent.ts queuedEdit: its words and files back for the composer, or why not. */
  edit: (content: unknown, entry: unknown, convId: string) => HeldEdit | "not_editable" | "masked";
  /** Entry kind of the parent agent's message in its child (src/subagents.ts SUBAGENT_MESSAGE_KIND). */
  agentMessageKind: string;
};

export function createQueueHold(deps: QueueHoldDeps) {
  const fromOf = (it: HeldItem): HeldFrom => {
    if (it.entry?.kind === deps.agentMessageKind) return "agent";
    const o = mcpOrigin(it.requestId, it.entry as any);
    return o === "pr-watch" ? "prWatch" : o;
  };

  /**
   * Hold `conv`'s queue (a person's Stop, before its abort; the caller decides who holds): in one commit every queued
   * input but writes moves to HeldDoc. How many were held (0 for PiP's own conversation or a deleted session). An input
   * queued meanwhile asks again; past a few tries the Stop goes on and the abort withdraws them (as before).
   */
  async function hold(conv: any): Promise<number> {
    const requests = new Map<number, string | undefined>();
    for (let attempt = 0; attempt < 4; attempt++) {
      await queuedRequestIds(deps.harness(), conv, requests);
      const r: number | "again" = await conv.commit(async (tx: any) => {
        const meta = await tx.doc(deps.meta, conv.id);
        if (!meta.createdAt || meta.deletedAt || meta.pip) return 0;
        const items = (await tx.doc(InboxDoc, conv.id)).items;
        const doc = await tx.doc(HeldDoc, conv.id);
        const keys = items.filter((it: any) => it.mode !== "write").map((it: any) => String(it.id));
        if (!keys.length) return 0;
        const taken = takeQueued(tx, items, meta, requests);
        if (taken === "again") return "again";
        const now = Date.now();
        // (Stage 6.1m, D343) a message a task follows keeps its follower (keyed by the request id it goes out with)
        taken.others.forEach((o, i) => doc.items.push({ key: keys[i]!, content: o.content, mode: o.mode, requestId: o.requestId, ...(o.entry ? { entry: o.entry } : {}), heldAt: now, ...(o.notify ? { notify: o.notify } : {}) }));
        return taken.others.length;
      }, context);
      if (r !== "again") return r;
    }
    deps.log(`session ${conv.id}: the queue kept changing; the Stop withdraws it`);
    return 0;
  }

  /**
   * Send held messages (`key`: that one; none: all, in their order), the caller holding the session lock after the send
   * gates. Their count; "gone" (none of them held any more); "full" (no room in the queue: nothing sent). All of them: as
   * many as the queue has room for, the first ones (the rest stay held: two Stops can hold more than the cap).
   */
  async function send(conv: any, key?: string): Promise<number | "gone" | "full"> {
    const keys: string[] | "gone" | "full" = await conv.commit(async (tx: any) => {
      const meta = await tx.doc(deps.meta, conv.id);
      if (!meta.createdAt || meta.deletedAt) throw deps.gone();
      const held: HeldItem[] = (await tx.doc(HeldDoc, conv.id)).items;
      const want = key === undefined ? held : held.filter((it) => it.key === key);
      if (!want.length) return "gone";
      const queued = (await tx.doc(InboxDoc, conv.id)).items.filter((it: any) => it.mode !== "write").length;
      const room = deps.maxQueued - queued;
      if (room <= 0) return "full";
      return want.slice(0, room).map((it) => it.key);
    }, context);
    if (typeof keys === "string") return keys;
    let n = 0;
    for (const k of keys) {
      let follower: HeldItem["notify"];
      const sent: boolean = await conv.commit(async (tx: any) => {
        follower = undefined;
        const meta = await liveMeta(tx, conv.id);
        if (!meta) throw deps.gone();
        const doc = await tx.doc(HeldDoc, conv.id);
        const at = doc.items.findIndex((it: HeldItem) => it.key === k);
        if (at < 0) return false; // (dropped or sent meanwhile)
        const it: HeldItem = plain(doc.items[at]);
        // reads first: the admission is the commit's first table write; the docs after it
        await conv.admit(tx, { type: "input", content: it.content, requestId: it.requestId, whenBusy: it.mode, ...(it.entry ? { entry: it.entry } : {}), ...(it.notify ? { notify: it.notify } : {}) });
        doc.items.splice(at, 1);
        noteMcpOrigin(meta, it.requestId, it.entry as any); // (its own origin: a person's leaves the gate as it is)
        if (meta.archivedAt) delete meta.archivedAt;
        meta.updatedAt = Date.now();
        follower = it.notify;
        return true;
      }, context);
      if (sent) n++;
      // (Stage 6.1o) its follower hears it went (a workflow node runs again); a crash before it: it hears at the settle
      if (sent && follower) await deps.harness().signal(follower.taskId, HeldSent, follower.key, {}, context).catch((e: any) => deps.log(`session ${conv.id}: a held message's follower not told it went (${errLine(e)})`));
    }
    return n;
  }

  /** Drop held message `key` for good: whether it was held. */
  async function drop(conv: any, key: string): Promise<boolean> {
    return conv.commit(async (tx: any) => {
      const doc = await tx.doc(HeldDoc, conv.id);
      const at = doc.items.findIndex((it: HeldItem) => it.key === key);
      if (at < 0) return false;
      await gone(tx, doc.items[at]);
      doc.items.splice(at, 1);
      return true;
    }, context);
  }
  /** (Stage 6.1m, D343) Its follower hears it is withdrawn (in the commit that takes it, before its first table write). */
  const gone = async (tx: any, it: HeldItem) => {
    if (it.notify) await tx.signal(it.notify.taskId, MessageGone, it.notify.key, { why: "withdrawn" });
  };

  /** Take held message `key` back to the composer (a person's own words, editQueued's rule), in one commit. */
  async function edit(conv: any, key: string): Promise<HeldEdit | "gone" | "not_editable" | "masked"> {
    return conv.commit(async (tx: any) => {
      const doc = await tx.doc(HeldDoc, conv.id);
      const at = doc.items.findIndex((it: HeldItem) => it.key === key);
      if (at < 0) return "gone";
      const it: HeldItem = doc.items[at];
      if (fromOf(it) !== "person") return "not_editable";
      const r = deps.edit(plain(it.content), plain(it.entry), String(conv.id));
      if (typeof r === "string") return r;
      await gone(tx, it);
      doc.items.splice(at, 1);
      return r;
    }, context);
  }

  /** The held messages for the session's state: key, mode, display-masked text (cut), who it is from, editable. */
  async function view(read: any, id: any): Promise<HeldView[]> {
    const items: HeldItem[] = ((await read.snapshot(HeldDoc, id, context).catch(() => undefined)) as any)?.items ?? [];
    return items.map((it) => {
      const from = fromOf(it);
      const text = maskAll(deps.textOf(it.content, it.entry));
      const editable = from === "person" && typeof deps.edit(it.content, it.entry, String(id)) !== "string";
      return { key: String(it.key), mode: it.mode, text: text.length > HELD_TEXT_MAX ? `${clipMasked(text, HELD_TEXT_MAX)}…` : text, from, editable };
    });
  }

  return { hold, send, drop, edit, view };
}

