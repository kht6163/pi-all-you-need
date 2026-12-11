/**
 * Spend ledger (Stage 3.4g, D106; docs/spend.md): how many tokens every conversation used, per server-local day, per
 * model and per conversation, with the estimated cost where the model's price was known (src/models.ts pricingModels,
 * Stage 3.4f). Tokens are the primary measure; the cost is an estimate (list prices, not what a subscription pays).
 *
 * Source: pi-durable's per-conversation ledger `pi.usage` ({models, tools}: cumulative Usage per "provider/model" and per
 * tool; every response adds its usage in the commit that records it). It has no time axis, so the ledger follows its
 * commits (harness.observeCommits: the observer only queues) and books each increase on the day it is seen:
 *   - `counted[cid][key]`: what pi.usage held when last booked (a mirror; the next increase is new - counted). An increase
 *     goes to `days[today].m[key]` (per model, kept 400 days) and `days[today].c[cid]` (per conversation, kept 35 days).
 *     A decrease (a retired or reset ledger) never subtracts: counted takes the lower value and later growth counts.
 *   - Costs in integer micro-dollars (cost.total x 1e6, rounded per cumulative value: no float drift), plus the tokens
 *     whose increase came with no cost (`unpriced`: an unknown price, or a free model).
 *   - (Stage 4.7m, D225) Of that cost, what the provider billed (`billed`, micro-dollars: pi-ai 1.5's
 *     usage.cost.totalFromProvider, OpenRouter's reported cost): pi.usage sums every response's cost.total but keeps no
 *     such flag for the sum (pi-durable copies the first response's usage and adds only the numbers), so it is read from
 *     the pi.assistant entries the same commit appends (each one's message usage; billedOf). An increase the commit's
 *     billed responses cover is billed; the rest (a catalog or models.dev estimate, a compaction or a tool's usage, one
 *     booked by a scan: no entries seen) stays an estimate. A row carries it as a 7th number only when it is > 0.
 *   - The first start that counts (`since` is 0: no doc yet, or none whose first scan finished): `since` = now, counted =
 *     every conversation's ledger as it is, `baseline` = their sum per key (usage from before tracking: nobody's day; the
 *     "before" row of the All range). Nothing is written while a scan runs, so a stop during that first scan leaves no
 *     partial `counted` (the next start scans again from the start).
 *   - Every later start (and the switch turned on again): pi.usage - counted for every conversation goes to today (a
 *     crash between a response and its count, or usage while the switch was off), logged
 *     "spend: recovered N tokens from M conversations".
 *   - A fork's pi.usage starts empty (pi-durable `fork: "initial"`): it counts only its own responses (no double count).
 *   - A deleted session is a tombstone (its conversation and ledger stay): its rows stay in every total, labelled deleted.
 * The booked state lives in one session-scope durable doc `piayn.spend` (same sqlite as the sessions: crash recovery
 * compares counted with pi.usage in one store); this process keeps a mirror and writes the days and conversations it
 * changed at most once a second (COUNT_AFTER_MS), each write's values copied at one instant (a day's totals and the
 * conversations' counted always agree in storage). A failed write keeps them owed for the next one. The doc is current
 * only (session scope): every CHECKPOINT_EVERY deltas a write stores a whole base, which drops the earlier revisions.
 * Switch: the "spend" extension (order 45, on by default). Off: nothing is booked (counted stays behind, so turning it on
 * again books the gap on that day), and src/prices.ts neither fetches nor attaches prices (its `active` option).
 * Views (GET /api/spend, GET /api/sessions/<id>/spend: src/features/spend.ts) read the mirror; a subagent's conversation
 * (links.ts hiddenLink: meta.parent of any kind but "team") and a conversation a task owns fold into the session they work
 * for; team members and PiP are sessions of their own.
 * Token limits (Stage 3.4i; the gate, the stop and the routes: src/features/spend.ts): `limits.sessions[cid]` (a
 * session's lifetime tokens, the conversations folded into it included: its subagents, not its team members) and
 * `limits.daily` (today's tokens, every conversation's), in the same doc; `settings.cacheReads` ("count", the default, or
 * "exclude") says whether cache reads count toward them (views always show all four kinds). The mirror answers the
 * gate at once (usedBy, todayUsed); `onBooked` tells the feature which conversations just grew. Limits and settings are
 * written even before the first scan ended (they are not counted data).
 * Nothing here imports src/agent.ts or src/server.ts (the meta doc and the project mapping come in as options).
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineDoc, UsageDoc } from "@earendil-works/pi-durable";
import { registerExtension } from "./features/extensions.ts";
import type { GoneSpend } from "./deleted-doc.ts";
import { hiddenLink, linkKind } from "./links.ts";
import { errLine } from "./mask.ts";

/** The switch (Settings > Extensions): on by default (counting is local; off: no counting, no prices). */
export const SPEND_EXTENSION = "spend";
registerExtension(SPEND_EXTENSION, { order: 45, default: true });

const context = BACKGROUND_CONTEXT;

/** Booked changes are written at most this often (ms; the in-memory totals are exact at once). */
export const COUNT_AFTER_MS = 1000;
/** Per-conversation day detail (`days[d].c`) is kept this many days (the 30-day range by session and project). */
export const KEEP_DETAIL_DAYS = 35;
/** Day totals per model (`days[d].m`) are kept this many days. */
export const KEEP_DAYS = 400;
/** Most rows a view lists; the rest are one "other" row. */
export const MAX_ROWS = 200;
/** Most child conversations a session's view lists. */
export const MAX_CHILDREN = 50;
/** (Stage 6.0q) Most teams a view by session lists, and most rows of one (its lead included; the total counts them all). */
export const MAX_TEAMS = 50;
export const MAX_TEAM_ROWS = 50;
/** The ranges GET /api/spend takes (days; 0: everything). */
export const RANGES = [1, 7, 30, 0] as const;
export const GROUPS = ["model", "session", "project"] as const;
export type Group = (typeof GROUPS)[number];

/** [input, output, cacheRead, cacheWrite, costMicro, unpricedTokens, billedMicro?] (billed: Stage 4.7m, only when > 0). */
export type Row = [number, number, number, number, number, number, number?];
export type DayTotals = { m: Record<string, Row>; c?: Record<string, Row> };
export type SpendState = {
  v: 1;
  /** The first start that counted (ms; 0: never). */
  since: number;
  counted: Record<string, Record<string, Row>>;
  baseline: Record<string, Row>;
  days: Record<string, DayTotals>;
  /** Stage 3.4i (token limits). */
  limits: { daily?: number; sessions: Record<string, number> };
  settings: { cacheReads?: CacheReads };
  /**
   * (Stage 9.5g2, D449) The deleted sessions whose rows were purged (src/purge.ts): their labels, written by the trash
   * (src/features/deleted.ts syncPurged), so their rows here keep a title and `deleted` (their counts stay as they were).
   */
  gone?: Record<string, GoneSpend>;
};
const initial = (): SpendState => ({ v: 1, since: 0, counted: {}, baseline: {}, days: {}, limits: { sessions: {} }, settings: {} });
/**
 * A write after this many deltas stores the whole value (a base): pi-durable drops a current-only doc's earlier revisions
 * only when a base is written, so without it every write would stay in storage and every load would replay them all.
 */
export const CHECKPOINT_EVERY = 32;
/** The transcript note of a run stopped at a token limit (Stage 3.4i; src/transcript.ts entryViews, src/features/spend.ts). */
export const SPEND_ENTRY_KIND = "piayn.spend";
/** A token limit is a whole number of tokens 1..MAX_LIMIT (Stage 3.4i). */
export const MAX_LIMIT = 1_000_000_000_000;
export const validLimit = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= MAX_LIMIT;
export type CacheReads = "count" | "exclude";
/** The stop note's English text (the UI shows `note.spend_<scope>_stopped` with the same numbers). */
export function spendStopText(scope: "session" | "daily", limit: number, used: number): string {
  return scope === "session"
    ? `Stopped: this session reached its token limit (${used} of ${limit} tokens).`
    : `Stopped: today's token limit was reached (${used} of ${limit} tokens).`;
}
/** One per server home (session scope: no conversation owns it). */
export const SpendDoc = defineDoc<SpendState>({
  kind: "piayn.spend",
  version: 1,
  scope: "session",
  initial,
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= CHECKPOINT_EVERY - 1,
});

const zero = (): Row => [0, 0, 0, 0, 0, 0];
/** Tokens of a row: input + output + cache read + cache write (pi-ai totalTokens, what the meter shows). */
export const rowTokens = (r: Row): number => r[0] + r[1] + r[2] + r[3];
const addRow = (to: Row, r: Row): Row => { for (let i = 0; i < 6; i++) to[i] = to[i]! + r[i]!; if (r[6]) to[6] = (to[6] ?? 0) + r[6]; return to; };
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
const int = (x: unknown): number => Math.round(num(x));
/** Object keys from stored data: never one that would set a prototype. */
const safeKey = (k: string): boolean => k.length > 0 && k.length <= 300 && k !== "__proto__" && k !== "constructor" && k !== "prototype";

/** The server-local date of `ms` ("YYYY-MM-DD"). */
export function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** The local date `n` days before `ms`'s (calendar days: daylight saving changes do not skip one). */
export function daysBefore(ms: number, n: number): string {
  const d = new Date(ms);
  return localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime());
}

/** pi.usage ({models, tools}) as rows per key ("tool:<name>" for tools); cost in micro-dollars. */
export function usageRows(usage: any): Record<string, Row> {
  const out: Record<string, Row> = {};
  for (const bucket of ["models", "tools"] as const) {
    const b = usage?.[bucket];
    if (!b || typeof b !== "object") continue;
    for (const [k, u] of Object.entries(b as Record<string, any>)) {
      const key = bucket === "tools" ? `tool:${k}` : k;
      if (!safeKey(key) || !u || typeof u !== "object") continue;
      out[key] = [int(u.input), int(u.output), int(u.cacheRead), int(u.cacheWrite), int(num(u.cost?.total) * 1e6), 0];
    }
  }
  return out;
}

/**
 * (Stage 4.7m) The billed cost (micro-dollars) per pi.usage key of the responses in one commit's entry changes: a
 * pi.assistant entry's message whose usage.cost.totalFromProvider is true (its key "provider/model", as pi-durable's
 * recordUsage). Undefined when none.
 */
export function billedOf(changes: readonly any[]): Map<string, Map<string, number>> | undefined {
  let out: Map<string, Map<string, number>> | undefined;
  for (const ch of changes) {
    if (ch?.type !== "entry" || ch.value?.kind !== "pi.assistant") continue;
    const m = ch.value.model?.[0];
    if (m?.usage?.cost?.totalFromProvider !== true) continue;
    const key = `${m.provider}/${m.model}`, micro = int(num(m.usage.cost.total) * 1e6);
    if (!safeKey(key) || micro <= 0) continue;
    const cid = String(ch.value.conversationId);
    const per = (out ??= new Map()).get(cid) ?? (out.set(cid, new Map()), out.get(cid)!);
    per.set(key, (per.get(key) ?? 0) + micro);
  }
  return out;
}

/** What the index keeps of a conversation (from its record and its piayn.meta). */
type ConvInfo = {
  /** The conversation whose task owns it (pi-durable owner). */
  owner?: string;
  /** The session it works for (meta.parent, a hidden link: a subagent). */
  parent?: string;
  /** Its link's name (a subagent's or team member's). */
  name?: string;
  team?: true;
  /** (Stage 6.0q, D336) A team member's lead (its link's session). */
  lead?: string;
  title?: string;
  projectId?: string;
  /** A piayn session (meta.createdAt). */
  session?: true;
  deleted?: true;
  pip?: true;
};

export type SpendLedgerOptions = {
  /** The harness (pi-durable Harness: observeCommits, commit, snapshot). */
  harness: any;
  /** The session meta doc token (src/agent.ts SessionMeta). */
  meta: any;
  log: (line: string) => void;
  now?: () => number;
  /** The switch (default: always on). */
  enabled?: () => boolean;
  countAfterMs?: number;
  /** Stage 3.4i: the conversations whose usage was just booked (after a drain, after a scan's recovery). */
  onBooked?: (cids: string[]) => void;
};

/**
 * A row in a view: the four counts, tokens, the cost (micro-dollars), the tokens at no known price, and (Stage 4.7m,
 * only when > 0) the part of the cost the provider billed: all of it (billedMicro >= costMicro) is a billed cost, else
 * an estimate.
 */
export type ViewRow = { key: string; input: number; output: number; cacheRead: number; cacheWrite: number; tokens: number; costMicro: number; unpriced: number; billedMicro?: number };
const viewRow = (key: string, r: Row): ViewRow => ({ key, input: r[0], output: r[1], cacheRead: r[2], cacheWrite: r[3], tokens: rowTokens(r), costMicro: r[4], unpriced: r[5], ...(r[6] ? { billedMicro: Math.min(r[6], r[4]) } : {}) });
const totalsOf = (r: Row) => { const { key: _k, ...rest } = viewRow("", r); return rest; };

export type SpendQuery = { days: number; by: Group };
export type SpendLedger = ReturnType<typeof createSpendLedger>;

export function createSpendLedger(o: SpendLedgerOptions) {
  const h = o.harness;
  const now = o.now ?? Date.now;
  const enabled = o.enabled ?? (() => true);
  const countAfterMs = o.countAfterMs ?? COUNT_AFTER_MS;
  const metaKind: string = o.meta?.definition?.kind ?? "piayn.meta";

  let st: SpendState = initial();
  let phase: "new" | "loading" | "ready" | "closed" = "new";
  /** A scan runs: the listener only notes which conversations changed (read again before the scan ends). */
  let syncing = false;
  const touched = new Set<string>();
  /** Ledger values in commit order, booked by drain (after a scan; the switch on). */
  const queue: [string, any, Map<string, number>?][] = [];
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> | undefined;
  const dirtyDays = new Set<string>(), dirtyCounted = new Set<string>();
  let dirtyHead = false;
  /** Limits or settings changed (Stage 3.4i): written also before the first scan ended. */
  let dirtyLimits = false;
  /** Conversations booked since onBooked was last told. */
  const booked = new Set<string>();
  let prunedOn = "";
  const index = new Map<string, ConvInfo>();
  let loadP: Promise<void> | undefined;
  /** The first load ended (views say loaded). */
  let loaded = false;
  let syncP: Promise<void> | undefined;

  const info = (cid: string): ConvInfo => { let i = index.get(cid); if (!i) index.set(cid, (i = {})); return i; };
  const noteMeta = (cid: string, m: any) => {
    const i = info(cid);
    const keepOwner = i.owner;
    for (const k of Object.keys(i) as (keyof ConvInfo)[]) delete i[k];
    if (keepOwner) i.owner = keepOwner;
    if (!m || typeof m !== "object") return;
    if (m.createdAt) i.session = true;
    if (typeof m.title === "string" && m.title) i.title = m.title.slice(0, 200);
    if (typeof m.projectId === "string") i.projectId = m.projectId;
    if (m.deletedAt) i.deleted = true;
    if (m.pip) i.pip = true;
    const p = m.parent;
    if (p && typeof p.sessionId === "string") {
      if (typeof p.name === "string") i.name = p.name.slice(0, 60);
      if (hiddenLink(p)) i.parent = p.sessionId;
      else if (linkKind(p) === "team") { i.team = true; i.lead = p.sessionId; }
    }
  };
  /** (Stage 9.5g2) A purged session (no conversation left to scan): its label from `gone`. */
  const noteGone = (gone: Record<string, GoneSpend> | undefined) => {
    for (const [cid, g] of Object.entries(gone ?? {})) {
      if (!safeKey(cid) || !g || typeof g !== "object" || index.get(cid)?.session) continue;
      const i = info(cid);
      i.session = true;
      i.deleted = true;
      if (typeof g.t === "string" && g.t) i.title = g.t.slice(0, 200);
      if (typeof g.p === "string") i.projectId = g.p;
      if (g.pip) i.pip = true;
      if (typeof g.name === "string") i.name = g.name.slice(0, 60);
      if (typeof g.parent === "string") i.parent = g.parent;
      else if (g.team && typeof g.lead === "string") { i.team = true; i.lead = g.lead; }
    }
  };
  const noteOwner = (cid: string, rec: any) => {
    const ow = rec?.owner?.conversationId;
    if (ow !== undefined && ow !== null) info(cid).owner = String(ow);
  };

  const today = () => localDate(now());
  const markHead = () => { dirtyHead = true; };

  /**
   * Books `value` (the conversation's pi.usage now; null: retired) against counted, increases to `date`. `billed`: the
   * billed cost per key of the responses that made this increase (billedOf; none from a scan).
   */
  const book = (cid: string, value: any, date: string, billed?: Map<string, number>): number => {
    const prev = st.counted[cid] ?? {};
    const cur = value ? usageRows(value) : {};
    const day = (st.days[date] ??= { m: {} });
    let tokens = 0, grew = false;
    for (const [key, r] of Object.entries(cur)) {
      const old = prev[key] ?? zero();
      const d = zero();
      for (let i = 0; i < 5; i++) d[i] = Math.max(0, r[i]! - old[i]!);
      const t = rowTokens(d);
      if (t > 0 && d[4] === 0) d[5] = t;
      r[5] = old[5] + d[5]; // counted keeps the unpriced tokens it booked (the session view shows them)
      // billed (Stage 4.7m): the increase's cost as far as billed responses cover it (within a micro-dollar of rounding:
      // the cost is rounded per cumulative value, a response's billed cost on its own)
      const b = Math.min(d[4], billed?.get(key) ?? 0);
      if (b > 0) d[6] = d[4] - b <= 1 ? d[4] : b;
      if (old[6] || d[6]) r[6] = (old[6] ?? 0) + (d[6] ?? 0); // (and the billed part, for the session view and the meter)
      if (t > 0 || d[4] > 0) {
        addRow((day.m[key] ??= zero()), d);
        addRow(((day.c ??= {})[cid] ??= zero()), d);
        tokens += t;
        grew = true;
      }
    }
    // counted takes the new value, also a lower one (a reset never subtracts; growth after it counts)
    if (Object.keys(cur).length) st.counted[cid] = cur; else delete st.counted[cid];
    dirtyCounted.add(cid);
    if (grew) { dirtyDays.add(date); booked.add(cid); }
    if (!Object.keys(day.m).length && !day.c) delete st.days[date];
    return tokens;
  };

  /** Drops detail older than KEEP_DETAIL_DAYS and days older than KEEP_DAYS (once a day, from the next booking). */
  const prune = () => {
    const t = now();
    const d = localDate(t);
    if (prunedOn === d) return;
    prunedOn = d;
    const oldDetail = daysBefore(t, KEEP_DETAIL_DAYS), oldDay = daysBefore(t, KEEP_DAYS);
    for (const [date, v] of Object.entries(st.days)) {
      if (date < oldDay) { delete st.days[date]; dirtyDays.add(date); }
      else if (date < oldDetail && v.c) { delete v.c; dirtyDays.add(date); }
    }
  };

  const scheduleWrite = () => {
    if (phase === "closed" || writeTimer || writing) return;
    writeTimer = setTimeout(() => { writeTimer = undefined; void write(); }, countAfterMs);
    (writeTimer as any).unref?.();
  };
  /**
   * Writes the changed days and conversations (one commit at a time; a failure keeps them owed). Their values are copied
   * here, at one instant: a booking that lands while the commit waits its turn marks them again for the next write.
   * Nothing counted is written while a scan runs (it writes when it ends; a stop during it leaves the gap to the next
   * start), nor before the first scan ended (`since` 0: a partial `counted` would turn the rest of the earlier usage into
   * a gap). Limits and settings (Stage 3.4i) are written whenever they changed.
   */
  const write = async (): Promise<void> => {
    if (writing) { await writing; return write(); }
    const counting = !syncing && !!st.since && (dirtyDays.size > 0 || dirtyCounted.size > 0 || dirtyHead);
    if (!counting && !dirtyLimits) return;
    const copy = <T>(v: T): T => structuredClone(v);
    const days = counting ? [...dirtyDays].map((date) => [date, st.days[date] && copy(st.days[date])] as const) : [];
    const cids = counting ? [...dirtyCounted].map((cid) => [cid, st.counted[cid] && copy(st.counted[cid])] as const) : [];
    const head = counting && dirtyHead ? { since: st.since, baseline: copy(st.baseline) } : undefined;
    const lim = dirtyLimits ? { limits: copy(st.limits), settings: copy(st.settings) } : undefined;
    if (counting) { dirtyDays.clear(); dirtyCounted.clear(); dirtyHead = false; }
    dirtyLimits = false;
    writing = (async () => {
      try {
        await h.commit(async (tx: any) => {
          const d = await tx.doc(SpendDoc);
          if (head) { d.v = 1; d.since = head.since; d.baseline = copy(head.baseline); }
          if (lim) { d.limits = copy(lim.limits); d.settings = copy(lim.settings); }
          for (const [date, v] of days) { if (v) d.days[date] = copy(v); else delete d.days[date]; }
          for (const [cid, v] of cids) { if (v) d.counted[cid] = copy(v); else delete d.counted[cid]; }
        }, context);
      } catch (e: any) {
        for (const [x] of days) dirtyDays.add(x);
        for (const [x] of cids) dirtyCounted.add(x);
        if (head) dirtyHead = true;
        if (lim) dirtyLimits = true;
        if (phase !== "closed") o.log(`spend: not written (${errLine(e, 160)}); kept for the next write`);
      } finally { writing = undefined; }
    })();
    await writing;
    if (dirtyLimits || (!syncing && st.since && (dirtyDays.size || dirtyCounted.size || dirtyHead))) scheduleWrite();
  };

  /** Tells the feature which conversations grew (a throw there is logged, never the ledger's). */
  const tellBooked = () => {
    if (!booked.size) return;
    const ids = [...booked];
    booked.clear();
    if (!o.onBooked || phase === "closed") return;
    try { o.onBooked(ids); } catch (e: any) { o.log(`spend: limit check failed (${errLine(e, 160)})`); }
  };

  /** Books the queued ledger values in commit order. */
  const drain = () => {
    drainTimer = undefined;
    if (phase !== "ready" || syncing || !queue.length) return;
    const date = today();
    prune();
    for (const [cid, value, billed] of queue.splice(0)) book(cid, value, date, billed);
    scheduleWrite();
    tellBooked();
  };

  const readCommit = (pub: any) => {
    if (phase === "closed") return;
    let billed: ReturnType<typeof billedOf> | null = null; // (read once, when the commit changed a pi.usage)
    for (const ch of pub?.changes ?? []) {
      if (ch.type === "conversation") { noteOwner(String(ch.value?.id), ch.value); continue; }
      if (ch.type !== "document" || ch.conversationId === undefined) continue;
      const cid = String(ch.conversationId);
      const kind = ch.record?.kind;
      if (kind === metaKind) { if (ch.kind !== "retire" && ch.value) noteMeta(cid, ch.value); }
      else if (kind === UsageDoc.definition.kind) {
        if (syncing) touched.add(cid);
        else if (phase === "ready" && enabled()) {
          if (billed === null) billed = billedOf(pub.changes);
          const b = billed?.get(cid);
          queue.push(b ? [cid, ch.kind === "retire" ? null : ch.value, b] : [cid, ch.kind === "retire" ? null : ch.value]); // (pi-durable 1.5: a retirement is kind "retire", no value)
          drainTimer ??= setTimeout(drain, 0);
        }
        // not loaded, or switched off: the next scan books it (pi.usage - counted)
      }
    }
  };
  // (Stage 4.9c; after pi-pocket (MIT) 27ab7ce3) pi-durable 1.5 detaches an observer that throws for good, so the ledger
  // would book nothing more until a restart: what one commit throws is logged (the first few) and the next is read
  let unread = 0;
  const onCommit = (pub: any) => {
    try { readCommit(pub); } catch (e: any) { if (++unread <= 20) o.log(`spend: a commit was not read (${errLine(e, 160)})`); }
  };
  // (pi-durable 1.5, Stage 4.7j: subscribeCommits became observeCommits, an observer with advance and end)
  const observation = h.observeCommits({ advance: onCommit, end: () => {} });
  const unsubscribe = () => observation?.detach?.();

  const scanAll = async (each: (rec: any) => Promise<void>) => {
    let cursor: any;
    for (;;) {
      if ((phase as string) === "closed") return; // (set by close() while this awaits)
      const c0 = cursor;
      const page: any = await h.commit((tx: any) => tx.scanConversations({}, 200, c0), context);
      for (const rec of page.items as any[]) { if ((phase as string) === "closed") return; await each(rec); }
      if (!page.next) break;
      cursor = page.next;
    }
  };

  /**
   * Reads every conversation's ledger: the first start that counts takes them as they are (baseline), any later one
   * books pi.usage - counted on today. Commits seen meanwhile are read again before it ends, so the queue only ever
   * holds values newer than what it read.
   */
  const sync = async (): Promise<void> => {
    const first = !st.since;
    syncing = true;
    touched.clear();
    queue.length = 0;
    if (first) st.counted = {};
    const date = today();
    let tokens = 0, convs = 0;
    const take = async (cid: string) => {
      const usage = await h.snapshot(UsageDoc, Number(cid), context);
      if (first) {
        const rows = usageRows(usage);
        if (Object.keys(rows).length) st.counted[cid] = rows; else delete st.counted[cid];
        dirtyCounted.add(cid);
        return;
      }
      const t = book(cid, usage ?? null, date);
      if (t > 0) { tokens += t; convs++; }
    };
    try {
      await scanAll(async (rec) => {
        const cid = String(rec.id);
        noteOwner(cid, rec);
        noteMeta(cid, await h.snapshot(o.meta, rec.id, context));
        await take(cid);
      });
      // closed meanwhile: nothing more (close wrote nothing of this scan; the next start scans again)
      if (phase === "closed") return;
      if (first) {
        st.since = now();
        st.baseline = {};
        for (const rows of Object.values(st.counted)) for (const [k, r] of Object.entries(rows)) addRow((st.baseline[k] ??= zero()), r);
        markHead();
      }
      // read again what changed during the scan; the last pass ends with nothing touched, in the same tick as syncing ends
      while (touched.size) {
        const ids = [...touched];
        touched.clear();
        for (const cid of ids) {
          const usage = await h.snapshot(UsageDoc, Number(cid), context);
          const t = book(cid, usage ?? null, date);
          if (t > 0) { tokens += t; convs++; }
        }
      }
    } finally { syncing = false; }
    if ((phase as string) === "closed") return;
    if (tokens > 0) o.log(`spend: recovered ${tokens} tokens from ${convs} conversation${convs === 1 ? "" : "s"}`);
    if (first) o.log(`spend: counting from now (${Object.keys(st.counted).length} conversations' earlier usage kept as "before")`);
    prune();
    tellBooked();
    await write();
  };

  /** One scan at a time (the start's, and the switch turned on while it runs, share it). */
  const runSync = (): Promise<void> => (syncP ??= sync().finally(() => { syncP = undefined; }));
  // the doc read (Stage 3.5k, D119): the limits and settings, before any scan; the server starts it at registration (before
  // listen) so the send gate knows the limits from the first request. Settles once read, failed, or closed (never hangs).
  let readP: Promise<void> | undefined;
  let limitsKnown = false;
  let endRead: () => void = () => {};
  const readEnded = new Promise<void>((r) => { endRead = r; });
  // the first scan done (Stage 3.5k): the index knows every conversation's links (a subagent's parent, a task's owner),
  // so a session limit's usage is whole; `loadDone` settles when the first load ended or the ledger closed (never starts it)
  let scanned = false;
  let endLoad: () => void = () => {};
  const loadDone = new Promise<void>((r) => { endLoad = r; });
  /** Reads the doc (limits, settings, what was counted) into the mirror. Once; never starts the scan. */
  const readLimits = (): Promise<void> => (readP ??= Promise.race([readEnded, (async () => {
    const doc = await h.snapshot(SpendDoc, context);
    if (phase === "closed") return;
    if (doc) st = { ...initial(), ...structuredClone(doc) };
    limitsKnown = true;
  })().catch((e: any) => {
    if (phase !== "closed") o.log(`spend: the limits were not read (${errLine(e, 160)})`);
  })]).finally(() => endRead()));
  /** Reads the doc and, with the switch on, books what the ledger missed (see sync). Once. */
  const load = (): Promise<void> => (loadP ??= (async () => {
    if (phase === "new") phase = "loading";
    await readLimits();
    if ((phase as string) === "closed") return;
    if (!limitsKnown) throw new Error("the doc was not read");
    // (commits until here are in the scan's snapshots; from here the listener notes them: touched while the scan
    // runs, queued once it ended, in the same tick)
    phase = "ready";
    if (enabled()) await runSync();
    else await scanAll(async (rec) => { const cid = String(rec.id); noteOwner(cid, rec); noteMeta(cid, await h.snapshot(o.meta, rec.id, context)); });
    // (Stage 9.5g2) the purged sessions' labels: read again (the trash writes them at the start, maybe after readLimits)
    if ((phase as string) !== "closed") noteGone(((await h.snapshot(SpendDoc, context).catch(() => undefined)) as SpendState | undefined)?.gone ?? st.gone);
    if ((phase as string) !== "closed") scanned = true; // (a scan cut short by close returns early: not scanned)
  })().catch((e: any) => {
    if ((phase as string) === "closed") return; // (a scan cut short by close: the harness closing under it)
    o.log(`spend: load failed (${errLine(e, 160)}); counting starts at the next start`);
  }).finally(() => { loaded = true; endRead(); endLoad(); }));

  /** The switch turned on: book the gap (the usage while it was off) on today. */
  const resume = (): Promise<void> => {
    if (phase !== "ready" || !enabled()) return Promise.resolve();
    return runSync().catch((e: any) => { if ((phase as string) !== "closed") o.log(`spend: resume failed (${errLine(e, 160)})`); });
  };

  // ---- token limits (Stage 3.4i) ----

  const limits = () => { st.limits ??= { sessions: {} }; st.limits.sessions ??= {}; return st.limits; };
  const cacheReads = (): CacheReads => (st.settings?.cacheReads === "exclude" ? "exclude" : "count");
  /** The tokens of a row that count toward a limit (cache reads only when they count). */
  const limitTokens = (r: Row): number => rowTokens(r) - (cacheReads() === "exclude" ? r[2] : 0);
  /** A conversation and the ones it folds into, nearest first (owner and hidden links, as rootOf; at most 50). */
  const chain = (cid: string): string[] => {
    const out = [cid];
    let at = cid;
    for (let i = 0; i < 50; i++) {
      const x = index.get(at);
      const up = x?.owner ?? x?.parent;
      if (!up || up === at || out.includes(up)) break;
      out.push(up);
      at = up;
    }
    return out;
  };
  /** Lifetime tokens toward the limits of `targets`: each one's own and those of the conversations folded into it. */
  const usedOf = (targets: Set<string>): Map<string, number> => {
    const out = new Map<string, number>();
    for (const t of targets) out.set(t, 0);
    for (const [id, rows] of Object.entries(st.counted)) {
      const up = chain(id).filter((a) => targets.has(a));
      if (!up.length) continue;
      let n = 0;
      for (const r of Object.values(rows)) n += limitTokens(r);
      for (const a of up) out.set(a, out.get(a)! + n);
    }
    return out;
  };
  /** Today's tokens (every conversation's) toward the daily limit. */
  const todayUsed = (): number => {
    let n = 0;
    for (const r of Object.values(st.days[today()]?.m ?? {})) n += limitTokens(r);
    return n;
  };
  /**
   * The limits that apply to a conversation now: `session` (its own or a session's it folds into; the fullest one when
   * several) and `daily`. Each {used, limit} (+ `of`: the session whose limit it is).
   */
  const limitsFor = (cid: string): { session?: { of: string; used: number; limit: number }; daily?: { used: number; limit: number } } => {
    const L = limits();
    const out: ReturnType<typeof limitsFor> = {};
    const with_ = chain(cid).filter((a) => validLimit(L.sessions[a]));
    if (with_.length) {
      const used = usedOf(new Set(with_));
      for (const a of with_) {
        const u = used.get(a) ?? 0, limit = L.sessions[a]!;
        if (!out.session || u / limit > out.session.used / out.session.limit) out.session = { of: a, used: u, limit };
      }
    }
    if (validLimit(L.daily)) out.daily = { used: todayUsed(), limit: L.daily };
    return out;
  };
  /**
   * Every conversation whose limit is one of `cid`'s (Stage 3.5l): `cid`, the limited conversations on its chain, and
   * each indexed one whose chain reaches one of them (its siblings, its children, the parent). A booking for `cid` moves
   * all their chips. A team member's chain is its own (no hidden link), so it is never one. One pass over the index.
   */
  const limitSharers = (cid: string): string[] => {
    const L = limits();
    const with_ = new Set(chain(cid).filter((a) => validLimit(L.sessions[a])));
    const out = new Set<string>([cid, ...with_]);
    if (with_.size) for (const [id] of index) if (!out.has(id) && chain(id).some((a) => with_.has(a))) out.add(id);
    return [...out];
  };
  const setLimits = async (change: () => void): Promise<void> => {
    change();
    dirtyLimits = true;
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = undefined; }
    await write();
  };

  // ---- views ----

  /** The session a conversation's usage belongs to: up its owner and hidden links (subagents), at most 50 steps. */
  const rootOf = (cid: string): string => {
    let at = cid;
    for (let i = 0; i < 50; i++) {
      const x = index.get(at);
      const up = x?.owner ?? x?.parent;
      if (!up || up === at) return at;
      at = up;
    }
    return at;
  };

  const rangeDates = (days: number): { from: string; to: string; dates: string[] } => {
    const t = now();
    const to = localDate(t);
    if (days > 0) {
      const dates: string[] = [];
      for (let i = days - 1; i >= 0; i--) dates.push(daysBefore(t, i));
      return { from: dates[0]!, to, dates };
    }
    const dates = Object.keys(st.days).sort();
    const from = st.since ? localDate(st.since) : dates[0] ?? to;
    return { from: dates[0] && dates[0] < from ? dates[0] : from, to, dates };
  };

  const top = (m: Map<string, Row>, label?: (key: string) => Record<string, unknown>) => {
    const rows = [...m].map(([k, r]) => ({ ...viewRow(k, r), ...label?.(k) })).sort((a, b) => b.tokens - a.tokens || b.costMicro - a.costMicro || (a.key < b.key ? -1 : 1));
    if (rows.length <= MAX_ROWS) return rows;
    const rest = zero();
    for (const r of rows.slice(MAX_ROWS - 1)) addRow(rest, [r.input, r.output, r.cacheRead, r.cacheWrite, r.costMicro, r.unpriced, r.billedMicro]);
    return [...rows.slice(0, MAX_ROWS - 1), { ...viewRow("other", rest), other: rows.length - (MAX_ROWS - 1) }];
  };

  const sessionLabel = (cid: string) => {
    const x = index.get(cid);
    return { title: x?.title ?? "", ...(x?.projectId !== undefined ? { projectId: x.projectId } : {}), ...(x?.deleted ? { deleted: true } : {}), ...(x?.pip ? { pip: true } : {}), ...(x?.team ? { team: true, ...(x.lead ? { lead: x.lead } : {}) } : {}), ...(!x?.session ? { session: false } : {}) };
  };
  /**
   * (Stage 6.0q, D336; after pi-pocket (MIT) 0.31 beta #401 c8fbc1a8) The teams among session rows `bySession` (each root
   * with what folds into it): a lead whose member has a row, its total (the lead's row, its subagents folded in once,
   * and each member's), and its rows, the lead first (`role: "lead"`) then its members (`role: "member"`, their link's
   * `name`) by tokens, at most MAX_TEAM_ROWS (`more`: how many past them). Shown with no limit set; a limit counts as
   * before (limitsFor).
   */
  const teamsOf = (bySession: Map<string, Row>, label: (key: string) => Record<string, unknown>) => {
    const members = new Map<string, string[]>();
    for (const root of bySession.keys()) {
      const lead = index.get(root)?.lead;
      if (lead !== undefined && lead !== root) (members.get(lead) ?? (members.set(lead, []), members.get(lead)!)).push(root);
    }
    const teams = [...members].map(([lead, ids]) => {
      const total = zero();
      const rowOf = (key: string, own: Record<string, unknown>) => {
        const r = bySession.get(key) ?? zero();
        addRow(total, r);
        const { lead: _lead, ...l } = label(key) as Record<string, unknown>;
        return { ...viewRow(key, r), ...l, ...own };
      };
      const head = rowOf(lead, { role: "lead" });
      const rest = ids.map((id) => rowOf(id, { role: "member", ...(index.get(id)?.name ? { name: index.get(id)!.name } : {}) })).sort((a, b) => b.tokens - a.tokens || b.costMicro - a.costMicro || (a.key < b.key ? -1 : 1));
      const shown = rest.slice(0, MAX_TEAM_ROWS - 1);
      return { ...viewRow(lead, total), lead, title: index.get(lead)?.title ?? "", ...(index.get(lead)?.deleted ? { deleted: true } : {}), members: [head, ...shown], ...(rest.length > shown.length ? { more: rest.length - shown.length } : {}) };
    });
    teams.sort((a, b) => b.tokens - a.tokens || b.costMicro - a.costMicro || (a.lead < b.lead ? -1 : 1));
    return teams.slice(0, MAX_TEAMS);
  };

  /**
   * GET /api/spend's body (without the switch and price status the route adds). Sources: by model, the day totals
   * (`m`) of the range (+ the `before` row in All); by session / project, the conversation detail (`c`) of the range,
   * or in All each conversation's lifetime (`counted`, its usage from before tracking included). `projectOf(meta)`: the
   * session's project id from its meta (agent.projectOf: the old default project's sessions map to the project that took
   * it over; a conversation that is no session: ""); `projectName(id)`: the label (undefined: a removed project).
   */
  const summary = (q: SpendQuery, p: { projectOf?: (meta: { projectId?: string }) => string; projectName?: (id: string) => string | undefined } = {}) => {
    const { from, to, dates } = rangeDates(q.days);
    const total = zero();
    const series: { date: string; tokens: number; costMicro: number; billedMicro?: number }[] = [];
    const byModel = new Map<string, Row>();
    const byConv = new Map<string, Row>();
    for (const date of dates) {
      const day = st.days[date];
      const dayTotal = zero();
      for (const [k, r] of Object.entries(day?.m ?? {})) { addRow(dayTotal, r); addRow(byModel.get(k) ?? (byModel.set(k, zero()), byModel.get(k)!), r); }
      if (q.days > 0) for (const [cid, r] of Object.entries(day?.c ?? {})) addRow(byConv.get(cid) ?? (byConv.set(cid, zero()), byConv.get(cid)!), r);
      addRow(total, dayTotal);
      series.push({ date, tokens: rowTokens(dayTotal), costMicro: dayTotal[4], ...(dayTotal[6] ? { billedMicro: Math.min(dayTotal[6], dayTotal[4]) } : {}) });
    }
    let before: ReturnType<typeof totalsOf> & { since: number } | undefined;
    if (q.days === 0) {
      const b = zero();
      for (const r of Object.values(st.baseline)) addRow(b, r);
      addRow(total, b);
      if (rowTokens(b) > 0) before = { ...totalsOf(b), since: st.since };
      if (q.by !== "model") for (const [cid, rows] of Object.entries(st.counted)) { const r = zero(); for (const x of Object.values(rows)) addRow(r, x); byConv.set(cid, r); }
    }
    let rows: any[];
    let teams: ReturnType<typeof teamsOf> | undefined;
    if (q.by === "model") rows = top(byModel);
    else {
      const bySession = new Map<string, Row>(), folded = new Map<string, number>();
      for (const [cid, r] of byConv) {
        const root = rootOf(cid);
        addRow(bySession.get(root) ?? (bySession.set(root, zero()), bySession.get(root)!), r);
        if (root !== cid) folded.set(root, (folded.get(root) ?? 0) + 1);
      }
      const label = (k: string) => ({ ...sessionLabel(k), ...(folded.get(k) ? { folded: folded.get(k) } : {}) });
      if (q.by === "session") { rows = top(bySession, label); teams = teamsOf(bySession, label); }
      else {
        const byProject = new Map<string, Row>();
        for (const [root, r] of bySession) {
          const x = index.get(root);
          const pid = !x?.session ? "" : p.projectOf ? p.projectOf(x.projectId !== undefined ? { projectId: x.projectId } : {}) : x.projectId ?? "";
          addRow(byProject.get(pid) ?? (byProject.set(pid, zero()), byProject.get(pid)!), r);
        }
        rows = top(byProject, (k) => { const name = k ? p.projectName?.(k) : undefined; return { title: name ?? "", ...(k && name === undefined ? { removed: true } : {}) }; });
      }
    }
    return { range: { days: q.days, from, to }, by: q.by, since: st.since, totals: totalsOf(total), rows, series, ...(before ? { before } : {}), ...(teams ? { teams } : {}) };
  };

  /** A session's lifetime usage (its own and the conversations folded into it), per model, and its children. */
  const session = (cid: string) => {
    const models = new Map<string, Row>();
    const children: { id: string; name: string; tokens: number; deleted?: true }[] = [];
    let used = 0, own = 0;
    const ids = new Set<string>([cid, ...Object.keys(st.counted)]);
    for (const [id] of index) ids.add(id);
    for (const id of ids) {
      if (id !== cid && rootOf(id) !== cid) continue;
      let t = 0;
      for (const [k, r] of Object.entries(st.counted[id] ?? {})) { addRow(models.get(k) ?? (models.set(k, zero()), models.get(k)!), r); t += rowTokens(r); }
      used += t;
      if (id === cid) own = t;
      else {
        const x = index.get(id);
        children.push({ id, name: x?.name ?? x?.title ?? "", tokens: t, ...(x?.deleted ? { deleted: true as const } : {}) });
      }
    }
    children.sort((a, b) => b.tokens - a.tokens || Number(a.id) - Number(b.id));
    return { used, own, models: top(models), children: children.slice(0, MAX_CHILDREN), ...(children.length > MAX_CHILDREN ? { moreChildren: children.length - MAX_CHILDREN } : {}) };
  };

  return {
    /** Reads the doc and books the missed usage (the server calls it after listen; views wait for it). */
    start: (): Promise<void> => load(),
    /** Settles once the first load is done. */
    loaded: (): Promise<void> => load(),
    get ready(): boolean { return loaded && phase === "ready"; },
    /** Stage 3.5k: reads the doc only (the limits; settles once read, failed or closed). The scan stays start's. */
    readLimits,
    /** The doc was read: the mirror's limits are the stored ones (its usage a lower bound until the scan ended). */
    get limitsKnown(): boolean { return limitsKnown; },
    /** The first load ended (read and scanned, or failed, or cut short by close). */
    get loadEnded(): boolean { return loaded; },
    /** The first scan finished (not failed, not cut short): the links are known, a session limit's usage is whole. */
    get scanned(): boolean { return scanned; },
    /** Settles when the first load ended or the ledger closed; never starts the load (the server's start does). */
    loadDone,
    resume,
    /** Books what is queued and writes it now (tests; close). */
    flush: async (): Promise<void> => {
      if (drainTimer) { clearTimeout(drainTimer); drainTimer = undefined; }
      drain();
      if (writeTimer) { clearTimeout(writeTimer); writeTimer = undefined; }
      await write();
    },
    summary, session, rootOf,
    // ---- token limits (Stage 3.4i) ----
    /** Any limit set at all (the gate's fast path). */
    hasLimits: (): boolean => { const L = limits(); return validLimit(L.daily) || Object.keys(L.sessions).length > 0; },
    limits: (): { daily?: number; sessions: Readonly<Record<string, number>> } => limits(),
    cacheReads,
    limitsFor, todayUsed, limitSharers,
    /**
     * (Stage 4.7m) A conversation's own booked cost and the part of it the provider billed (micro-dollars; its counted
     * rows: the usage meter's "billed" / "estimated"). Undefined before the first scan counted it.
     */
    costOf: (cid: string): { costMicro: number; billedMicro: number } | undefined => {
      const rows = st.counted[cid];
      if (!rows) return undefined;
      let costMicro = 0, billedMicro = 0;
      for (const r of Object.values(rows)) { costMicro += r[4]; billedMicro += Math.min(r[6] ?? 0, r[4]); }
      return { costMicro, billedMicro };
    },
    /** A conversation's lifetime tokens toward its limit (its folded conversations' included). */
    usedBy: (cid: string): number => usedOf(new Set([cid])).get(cid) ?? 0,
    /** Sets (a number) or removes (null) a session's limit; written at once. */
    setSessionLimit: (cid: string, n: number | null): Promise<void> => setLimits(() => { const L = limits(); if (n === null) delete L.sessions[cid]; else L.sessions[cid] = n; }),
    setDailyLimit: (n: number | null): Promise<void> => setLimits(() => { const L = limits(); if (n === null) delete L.daily; else L.daily = n; }),
    setCacheReads: (mode: CacheReads): Promise<void> => setLimits(() => { st.settings = { ...(st.settings ?? {}), cacheReads: mode }; }),
    /** The mirror (tests). */
    state: (): Readonly<SpendState> => st,
    /**
     * Stops following commits. flush (default): books the queue and writes it first; false leaves it to the next
     * start's recovery (tests: a crash before the write).
     */
    close: async (opts: { flush?: boolean } = {}): Promise<void> => {
      if (phase === "closed") return;
      unsubscribe();
      if (opts.flush !== false && phase === "ready") {
        if (drainTimer) { clearTimeout(drainTimer); drainTimer = undefined; }
        drain();
        if (writeTimer) { clearTimeout(writeTimer); writeTimer = undefined; }
        await write().catch(() => {});
      }
      phase = "closed";
      endRead();
      endLoad();
      if (drainTimer) clearTimeout(drainTimer);
      if (writeTimer) clearTimeout(writeTimer);
      drainTimer = writeTimer = undefined;
      await writing?.catch(() => {});
    },
  };
}
