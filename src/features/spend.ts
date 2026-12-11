/**
 * Spend in the server (Stage 3.4g, D106; src/spend.ts, docs/spend.md): the ledger that follows every conversation's
 * pi.usage, its views, and the switch. Registered by registerSpendRoutes with src/server.ts route / sessionRoute, which
 * reads the doc at once (the limits, Stage 3.5k); the server starts the ledger after listen (start: book what was
 * missed) and closes it in its teardown (the queued bookings written first).
 *
 * - GET /api/spend?days=1|7|30|0&by=model|session|project -> 200 {ok, enabled, loaded, range: {days, from, to}, by, since,
 *   totals: {input, output, cacheRead, cacheWrite, tokens, costMicro, unpriced}, rows: [{key, ...those, title?,
 *   projectId?, deleted?, pip?, team?, session?, folded?, removed?, other?}] (at most 200, the rest one "other" row),
 *   series: [{date, tokens, costMicro}] (one per day of the range; All: the days kept), before? (All by model: what the
 *   ledgers held when counting started, {…totals, since}), prices: the price list's status (src/prices.ts)}.
 *   days: 1 = today (server-local), 7 / 30 = that many days up to today, 0 = everything kept; another value: today.
 *   by: another value: model. Rows by session fold subagents (and task-owned conversations) into the session they work
 *   for (`folded`: how many); by project, the session's project (`removed`: a project that is gone, its id as the key).
 *   (Stage 6.0q, D336) By session, a team member's row has `lead` (its lead's id), and `teams: [{lead, title, deleted?,
 *   ...numbers (the lead and its members, each counted once), members: [{key, ...numbers, title, role: "lead" |
 *   "member", name?, ...marks}] (the lead first; at most 50), more?}]` (at most 50, the most tokens first), with no limit set.
 *   Costs are integer micro-dollars and estimates (list prices); `unpriced` counts the tokens whose cost was 0.
 * - GET /api/sessions/<id>/spend -> 200 {ok, enabled, used, own, models: [rows by model], children: [{id, name, tokens,
 *   deleted?}] (at most 50; moreChildren: how many more)}: the session's lifetime usage, its subagents' included (used),
 *   its own (own); Stage 3.4i adds `limit` and `limitUsed` (its own limit and its tokens toward it, cache reads per the
 *   setting; absent: no limit of its own) and `limits` (what applies to it now:
 *   {session?: {of, used, limit}, daily?: {used, limit}}, as the state's `spend`). Other methods but POST: 405.
 *
 * Token limits (Stage 3.4i, D106; src/spend.ts keeps them in the piayn.spend doc):
 * - POST /api/sessions/<id>/spend {limit: 1..1e12 | null} -> the GET answer: the session's limit (lifetime tokens, its
 *   subagents' included; null removes it); 400 spend_bad_limit. PiP may have one too; a deleted session 404 (sessionRoute).
 * - POST /api/spend/settings {daily?: 1..1e12 | null, cacheReads?: "count" | "exclude"} -> GET /api/spend's answer (today,
 *   by model); 400 spend_bad_limit (nothing else in the body, at least one of the two, the values as said).
 * - GET /api/spend also says `limits: {daily: n | null, todayUsed}` and `settings: {cacheReads}`.
 * - The send gate (agent.ts registerSendGate, `occupies: false`: an over-limit session is not "occupied" — its branch
 *   switch, worktree removal and project delete still work): a send into a session over its limit (or one it folds into)
 *   is refused 409 spend_session_limit, any send while today's total is over the daily limit 409 spend_daily_limit. The
 *   refusal's `until` settles when a limit or a setting changes, the switch goes off, a limited session is deleted, or
 *   (daily) at the next local midnight: scheduled messages, subagent reports and PiP deliveries wait for it; a typed
 *   message gets the 409. The gate is open while the switch is off. Until the limits can be judged (Stage 3.5k, D119)
 *   it refuses every send 503 spend_loading: until the doc is read (from registration, before listen) and, while a
 *   session limit is stored, until the first scan (after listen) saw every conversation's links (a subagent's tokens
 *   count toward its parent's limit through them); its `until` settles then. Resumed scheduled messages, reports and PiP
 *   deliveries wait for it, so none passes a limit after a restart (a load that failed leaves it open). A daily limit
 *   alone is judged from the mirror once the doc is read. When the server closes (close()) it keeps refusing and its
 *   waits never settle: the harness closing aborts the waiters (their durable step runs again after the restart, under
 *   the restored gate); it unregisters once the harness has closed.
 * - A run that crosses a limit: once its response is booked the conversation is stopped (src/server.ts stopRun: the
 *   queue withdrawn, a goal ended), once per crossing, and a note (entry piayn.spend {event: "stopped", scope, limit,
 *   used, at}) goes into its transcript — only when a run was stopped or queued messages were withdrawn. A daily
 *   crossing also stops every other working session (agent.activity's busy set) and a subagent's crossing of the session
 *   it works for stops that session too. The response that crossed it still counts.
 * - State `spend` (order 85, hub): {spend: {used?, limit?, of?, daily?: {used, limit}}} only while a limit applies to the
 *   session (its own, one it folds into, or the daily one); pushed again a second after its usage grew (the booked
 *   conversation and the session whose limit applies to it; every open session while a daily limit is set: its used is
 *   shared), at once to every open session when a limit, the setting or the switch changes, and at midnight. The agent
 *   is never told its budget (no prompt section).
 * Answers are maskDeep'ed (titles and names are display-masked like every browser-bound text); numbers and ids only
 * otherwise. The switch off: views still answer what was booked (enabled: false); nothing new is booked.
 * Nothing here imports src/server.ts.
 */
import { InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { context, onSessionDeleted, registerSendGate, SendRefused, SessionMeta, type Agent } from "../agent.ts";
import { errLine, maskDeep } from "../mask.ts";
import type { PriceBook } from "../prices.ts";
import { createSpendLedger, GROUPS, localDate, RANGES, SPEND_ENTRY_KIND, SPEND_EXTENSION, validLimit, type Group, type SpendLedger } from "../spend.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";

export { SPEND_EXTENSION };

export type SpendRouteDeps = {
  route: RouteFn; sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** The switches: "spend" (booking stops while off; turning it on books the gap). */
  extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">;
  /** The price list's status (shown with the views). */
  prices?: Pick<PriceBook, "status">;
  /** Project names for the by-project rows. */
  projects?: { get(id: string): { name: string } | undefined };
  /** Tests: the write delay (src/spend.ts COUNT_AFTER_MS). */
  countAfterMs?: number;
  /** Stage 3.4i: the state key `spend` (hub) and pushing it to one session's or every open session's streams. */
  registerState: RegisterStateFn;
  refreshState: RefreshStateFn;
  refreshStateAll: (key: string) => Promise<void>;
  /** Stage 3.4i: Stop as the abort route does it (src/server.ts stopRun: true when a run was stopped). */
  stopRun: (conv: any, id: string) => Promise<boolean>;
  /** Tests: the state push delay after a booking (ms). */
  refreshAfterMs?: number;
};

/** The state push follows a booking this much later (ms; several responses in a second push once). */
export const REFRESH_AFTER_MS = 1000;
type Deferred = { p: Promise<void>; resolve: () => void };
const deferred = (): Deferred => { let resolve!: () => void; const p = new Promise<void>((r) => { resolve = r; }); return { p, resolve }; };

/** The query's range and grouping (another value: today, by model). */
export function spendQuery(url: URL): { days: number; by: Group } {
  const raw = url.searchParams.get("days") ?? "";
  const d = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  const by = url.searchParams.get("by") as Group;
  return { days: (RANGES as readonly number[]).includes(d) ? d : 1, by: (GROUPS as readonly string[]).includes(by) ? by : "model" };
}

export function registerSpendRoutes({ route, sessionRoute, json, log, agent, extensions, prices, projects, countAfterMs, registerState, refreshState, refreshStateAll, stopRun, refreshAfterMs }: SpendRouteDeps): { ledger: SpendLedger; start: () => Promise<void>; close: () => Promise<void> } {
  const enabled = () => extensions.isEnabled(SPEND_EXTENSION);
  const ledger = createSpendLedger({ harness: agent.harness, meta: SessionMeta, log: (l) => log(l), now: () => agent.now(), enabled, onBooked: (ids) => booked(ids), ...(countAfterMs ? { countAfterMs } : {}) });
  let closed = false;
  // the limits are read now (Stage 3.5k, D119): the server registers this before listen, and its scan (start) after
  void ledger.readLimits();

  // ---- token limits (Stage 3.4i): see the header ----
  /** One wait for every refused send: settles when a limit or a setting changes or the switch flips (never once closed). */
  let change = deferred();
  /** The wait of a refusal while the server closes: never settles (the harness closing aborts its waiters instead). */
  const never = new Promise<void>(() => {});
  /** Which crossing each conversation was stopped at (`<scope>:<of or date>:<limit>`): one stop per crossing. */
  const stoppedAt = new Map<string, string>();
  const changed = () => { const c = change; change = deferred(); stoppedAt.clear(); c.resolve(); };
  // the daily limit's day ends at the next local midnight (agent.now: PIAYN_CLOCK_OFFSET_MS in tests): one timer while a
  // daily limit is set, re-armed each midnight (the waits go again, every open session's state is pushed)
  let midnight: (Deferred & { timer: ReturnType<typeof setTimeout> }) | undefined;
  const armMidnight = (): Promise<void> => {
    if (closed) return never;
    if (midnight) return midnight.p;
    const t = agent.now(), d = new Date(t);
    const ms = Math.max(1000, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 50).getTime() - t);
    const m = { ...deferred(), timer: setTimeout(() => {
      if (midnight === m) midnight = undefined;
      m.resolve();
      stoppedAt.clear();
      if (closed) return;
      pushAll();
      if (validLimit(ledger.limits().daily)) void armMidnight();
    }, ms) };
    (m.timer as any).unref?.();
    midnight = m;
    return m.p;
  };
  const sessionText = (used: number, limit: number) => `This session reached its token limit (${used} of ${limit} tokens). Raise it in the session's Usage (⋯ > Usage) or with /spend and a number (/spend 3m).`;
  const parentText = (used: number, limit: number) => `The session this one works for reached its token limit (${used} of ${limit} tokens). Raise it in that session's Usage (⋯ > Usage).`;
  const dailyText = (used: number, limit: number) => `Today's token limit is reached (${used} of ${limit} tokens). Raise it in Settings > Spend; it starts again at midnight (server time).`;
  const loadingText = "Token limits are still being read; try again in a moment.";
  const sessionLimits = () => Object.keys(ledger.limits().sessions).length > 0;
  /** Whether the limits cannot be judged yet: the doc not read, or a session limit stored and the links not scanned. */
  const loading = () => !ledger.limitsKnown || (sessionLimits() && !ledger.scanned);
  // the gate: under the session lock on every send, so the fast path first (switch off, no limit at all).
  // Until the limits can be judged (Stage 3.5k, D119) nothing passes: 503 spend_loading. The doc is read from
  // registration (before listen); while a session limit is stored, the scan (after listen) must also have seen every
  // conversation's links, as a subagent's tokens count toward its parent's limit and its sends under it only through
  // them. Its wait: the read (then, still loading, the end of the first load), so a resumed scheduled message, report or
  // PiP delivery goes on once the limits are known. A daily limit alone is judged from the mirror once read (today's
  // days need no links). A load that failed leaves it open.
  // Closed (the server's teardown, before the harness closes): it still refuses from the mirror, with a wait that never
  // settles, so a waiting scheduled message or report cannot slip past a limit in between (still loading: every send);
  // the harness closing aborts those waits.
  const unGate = registerSendGate((c) => {
    if (!enabled()) return undefined;
    if (closed ? loading() : !ledger.loadEnded && loading())
      return refuse(SendRefused, "spend_loading", loadingText, { status: 503, extra: { until: closed ? never : ledger.readLimits().then(() => (loading() ? ledger.loadDone : undefined)) } });
    if (!ledger.hasLimits()) return undefined;
    const cid = String(Number(c)), l = ledger.limitsFor(cid);
    if (l.session && l.session.used >= l.session.limit) return refuse(SendRefused, "spend_session_limit", (l.session.of === cid ? sessionText : parentText)(l.session.used, l.session.limit), { status: 409, extra: { until: closed ? never : change.p } });
    if (l.daily && l.daily.used >= l.daily.limit) return refuse(SendRefused, "spend_daily_limit", dailyText(l.daily.used, l.daily.limit), { status: 409, extra: { until: closed ? never : Promise.race([change.p, armMidnight()]) } });
    return undefined;
  }, { occupies: false });

  // the state's `spend`: only while a limit applies to the session
  const stateOf = (cid: string): Record<string, unknown> => {
    if (!enabled() || !ledger.hasLimits()) return {};
    const l = ledger.limitsFor(cid);
    if (!l.session && !l.daily) return {};
    const s = l.session;
    return { spend: { ...(s ? { used: s.used, limit: s.limit, ...(s.of !== cid ? { of: s.of } : {}) } : {}), ...(l.daily ? { daily: l.daily } : {}) } };
  };
  registerState("spend", { order: 85, hub: true, load: async (conv) => stateOf(String(conv.id)) });
  const pushAll = () => { if (!closed) void refreshStateAll("spend").catch(() => {}); };
  // after bookings (a second later, once for several): every conversation that shares a limit with a booked one (its
  // parent, its siblings, its children: Stage 3.5l), or every open one while a daily limit is set (its used is everyone's)
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  let pushEvery = false;
  const pushIds = new Set<string>();
  const pushSoon = (ids: Iterable<string>, every: boolean) => {
    if (closed) return;
    if (every) pushEvery = true;
    else for (const id of ids) pushIds.add(id);
    if (pushTimer || (!pushEvery && !pushIds.size)) return;
    pushTimer = setTimeout(() => {
      pushTimer = undefined;
      const all = pushEvery, ids = [...pushIds];
      pushEvery = false;
      pushIds.clear();
      if (closed) return;
      if (all) pushAll();
      else for (const id of ids) void refreshState(id, "spend").catch(() => {});
    }, refreshAfterMs ?? REFRESH_AFTER_MS);
    (pushTimer as any).unref?.();
  };
  /** A limit, the setting or the switch changed: the waits go again, every open session's state follows at once. */
  const limitsChanged = () => {
    if (closed) return;
    changed();
    pushAll();
    if (validLimit(ledger.limits().daily)) void armMidnight();
    else if (midnight) { clearTimeout(midnight.timer); midnight.resolve(); midnight = undefined; }
  };

  /**
   * Conversations whose usage was just booked: one over a limit and working is stopped (once per crossing). A daily
   * crossing concerns every working session, a subagent's crossing of the session it works for that session too.
   */
  function booked(ids: string[]): void {
    if (closed || !enabled() || !ledger.hasLimits()) return;
    const date = localDate(agent.now()), concerned = new Set<string>();
    /** Stops `cid` when a limit is reached (the crossing's first time); returns the crossing. */
    const check = (cid: string, l: ReturnType<SpendLedger["limitsFor"]>) => {
      const hit = l.session && l.session.used >= l.session.limit ? { scope: "session" as const, key: `session:${l.session.of}:${l.session.limit}`, of: l.session.of, used: l.session.used, limit: l.session.limit }
        : l.daily && l.daily.used >= l.daily.limit ? { scope: "daily" as const, key: `daily:${date}:${l.daily.limit}`, of: undefined, used: l.daily.used, limit: l.daily.limit } : undefined;
      if (!hit || stoppedAt.get(cid) === hit.key) return undefined;
      stoppedAt.set(cid, hit.key);
      void stopOver(cid, hit.scope, hit.limit, hit.used);
      return hit;
    };
    const more = new Set<string>();
    for (const cid of ids) {
      const l = ledger.limitsFor(cid);
      if (l.session) for (const x of ledger.limitSharers(cid)) concerned.add(x);
      const hit = check(cid, l);
      if (hit?.scope === "daily") for (const b of agent.activity.busyIds()) more.add(b);
      else if (hit?.of && hit.of !== cid) more.add(hit.of);
    }
    for (const id of ids) more.delete(id);
    for (const cid of more) check(cid, ledger.limitsFor(cid));
    pushSoon(concerned, validLimit(ledger.limits().daily));
  }
  const stopOver = async (cid: string, scope: "session" | "daily", limit: number, used: number) => {
    try {
      const conv = await agent.harness.conversation(Number(cid) as any, context).catch(() => undefined);
      if (!conv || closed) return;
      // a run or queued messages (Stage 5.0d: the Stop holds them for the person); fail closed as sessionWorking: a failed read tries the stop
      const w = await conv.commit(async (tx: any) => ({ run: (await tx.doc(LiveDoc, conv.id)).run !== undefined, queued: (await tx.doc(InboxDoc, conv.id)).items.some((i: any) => i.mode !== "write") }), context)
        .catch(() => ({ run: true, queued: false }));
      if ((!w.run && !w.queued) || closed) return;
      // the note only when something was stopped: a run (it may end on its own between the read and the stop), or the
      // queued messages the Stop held
      if (!(await stopRun(conv, cid)) && !w.queued) return;
      log(`session ${cid}: stopped at the ${scope} token limit (${used} of ${limit} tokens)`);
      await conv.submit({ type: "write", entry: { kind: SPEND_ENTRY_KIND, data: { event: "stopped", scope, limit, used, at: agent.now() } } }, context);
    } catch (e: any) { if (!closed) log(`session ${cid}: not stopped at its token limit (${errLine(e, 160)})`); }
  };

  // on again: the usage while it was off is booked on that day; on or off, the limits apply or not from now
  extensions.onChange((v) => {
    if (v.id !== SPEND_EXTENSION) return;
    if (v.on) void ledger.resume();
    limitsChanged();
  });
  // a deleted session's limit goes (its usage stays in the totals). Under the deleted session's lock, so no wait for the
  // first load: a limit the mirror shows means the doc was read (and a limit is written also while a scan runs); before
  // the first load ended the id is kept and its limit dropped once the load is done (start)
  const pendingDeletes = new Set<string>();
  const unDeleted = onSessionDeleted(async (cid) => {
    const id = String(Number(cid));
    if (ledger.limits().sessions[id] !== undefined) {
      await ledger.setSessionLimit(id, null).catch(() => {});
      limitsChanged();
    } else if (!ledger.ready && !closed) pendingDeletes.add(id);
  });

  const limitsBody = () => ({ limits: { daily: validLimit(ledger.limits().daily) ? ledger.limits().daily! : null, todayUsed: ledger.todayUsed() }, settings: { cacheReads: ledger.cacheReads() } });
  const summaryBody = (url: URL) => {
    const body = ledger.summary(spendQuery(url), { projectOf: (m) => agent.projectOf(m), projectName: (id) => projects?.get(id)?.name });
    return maskDeep({ ok: true, enabled: enabled(), loaded: ledger.ready, ...body, ...limitsBody(), ...(prices ? { prices: prices.status() } : {}) });
  };
  const badLimit = (what: string) => json(...refusalReply(refuse(Refusal, "spend_bad_limit", what, { status: 400 }), "none"));
  /** A limit from a body: a whole number of tokens 1..1e12, or null (none); undefined: not one. */
  const limitOf = (v: unknown): number | null | undefined => (v === null ? null : validLimit(v) ? v : undefined);

  route("/api/spend", {}, async ({ req, url }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    await ledger.loaded();
    return json(200, summaryBody(url));
  });

  // the daily limit and whether cache reads count (Stage 3.4i): see the header
  route("/api/spend/settings", {}, async ({ req, url, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(256);
    if (error) return error;
    const usage = "send {daily?: 1..1000000000000 tokens | null, cacheReads?: \"count\" | \"exclude\"}";
    if (!isJsonObject(body)) return badLimit(usage);
    const keys = Object.keys(body);
    if (!keys.length || keys.some((k) => k !== "daily" && k !== "cacheReads")) return badLimit(usage);
    const daily = "daily" in body ? limitOf(body.daily) : null;
    if ("daily" in body && daily === undefined) return badLimit(usage);
    if ("cacheReads" in body && body.cacheReads !== "count" && body.cacheReads !== "exclude") return badLimit(usage);
    await ledger.loaded();
    if ("daily" in body) await ledger.setDailyLimit(daily ?? null);
    if ("cacheReads" in body) await ledger.setCacheReads(body.cacheReads);
    log(`spend: ${[..."daily" in body ? [`daily limit ${daily ?? "none"}`] : [], ..."cacheReads" in body ? [`cache reads ${body.cacheReads === "count" ? "count" : "excluded"}`] : []].join(", ")}`);
    limitsChanged();
    return json(200, summaryBody(url));
  });

  // a session's usage (Stage 3.4g) and its token limit (Stage 3.4i): see the header
  const sessionBody = (id: string) => {
    const own = ledger.limits().sessions[id];
    const lim = ledger.limitsFor(id);
    return maskDeep({ ok: true, enabled: enabled(), ...ledger.session(id), ...(validLimit(own) ? { limit: own, limitUsed: ledger.usedBy(id) } : {}), limits: lim });
  };
  sessionRoute("spend", {}, async ({ req, conv, smallJson }) => {
    const id = String(conv.id);
    if (req.method === "POST") {
      const { body, error } = await smallJson(256);
      if (error) return error;
      const usage = "send {limit: 1..1000000000000 tokens | null}";
      if (!isJsonObject(body) || Object.keys(body).some((k) => k !== "limit") || !("limit" in body)) return badLimit(usage);
      const n = limitOf(body.limit);
      if (n === undefined) return badLimit(usage);
      await ledger.loaded();
      await ledger.setSessionLimit(id, n);
      log(`session ${id}: token limit ${n ?? "none"}`);
      limitsChanged();
      return json(200, sessionBody(id));
    }
    if (req.method !== "GET") return undefined;
    await ledger.loaded();
    return json(200, sessionBody(id));
  });

  return {
    ledger,
    start: async () => {
      await ledger.start();
      if (closed) return;
      for (const id of pendingDeletes) if (ledger.limits().sessions[id] !== undefined) await ledger.setSessionLimit(id, null).catch(() => {});
      pendingDeletes.clear();
      if (ledger.hasLimits()) limitsChanged();
    },
    /**
     * The server's teardown, before the harness closes: the queued bookings written, the timers stopped. The gate stays
     * (refusing, its waits never settling) until the harness has closed: settling them now would wake the waiting
     * scheduled messages and reports into a gate that no longer refuses.
     */
    close: async () => {
      closed = true;
      unDeleted();
      void Promise.resolve(agent.harness.closed).then(unGate, unGate);
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = undefined;
      if (midnight) clearTimeout(midnight.timer);
      midnight = undefined;
      await ledger.close();
    },
  };
}
