/**
 * Spend in the server (Stage 3.4g, D106; src/spend.ts, docs/spend.md): the ledger that follows every conversation's
 * pi.usage, its views, and the switch. Registered by registerSpendRoutes with src/server.ts route / sessionRoute; the
 * server starts the ledger after listen (start: read the doc, book what was missed) and closes it in its teardown (the
 * queued bookings written first).
 *
 * - GET /api/spend?days=1|7|30|0&by=model|session|project -> 200 {ok, enabled, loaded, range: {days, from, to}, by, since,
 *   totals: {input, output, cacheRead, cacheWrite, tokens, costMicro, unpriced}, rows: [{key, ...those, title?,
 *   projectId?, deleted?, pip?, team?, session?, folded?, removed?, other?}] (at most 200, the rest one "other" row),
 *   series: [{date, tokens, costMicro}] (one per day of the range; All: the days kept), before? (All by model: what the
 *   ledgers held when counting started, {…totals, since}), prices: the price list's status (src/prices.ts)}.
 *   days: 1 = today (server-local), 7 / 30 = that many days up to today, 0 = everything kept; another value: today.
 *   by: another value: model. Rows by session fold subagents (and task-owned conversations) into the session they work
 *   for (`folded`: how many); by project, the session's project (`removed`: a project that is gone, its id as the key).
 *   Costs are integer micro-dollars and estimates (list prices); `unpriced` counts the tokens whose cost was 0.
 * - GET /api/sessions/<id>/spend -> 200 {ok, enabled, used, own, models: [rows by model], children: [{id, name, tokens,
 *   deleted?}] (at most 50; moreChildren: how many more)}: the session's lifetime usage, its subagents' included (used),
 *   its own (own). Other methods 405 (Stage 3.4i adds the session limit).
 * Answers are maskDeep'ed (titles and names are display-masked like every browser-bound text); numbers and ids only
 * otherwise. The switch off: views still answer what was booked (enabled: false); nothing new is booked.
 * Nothing here imports src/server.ts.
 */
import { SessionMeta, type Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import type { PriceBook } from "../prices.ts";
import { createSpendLedger, GROUPS, RANGES, SPEND_EXTENSION, type Group, type SpendLedger } from "../spend.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn, SessionRouteFn } from "./route.ts";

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
};

/** The query's range and grouping (another value: today, by model). */
export function spendQuery(url: URL): { days: number; by: Group } {
  const raw = url.searchParams.get("days") ?? "";
  const d = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  const by = url.searchParams.get("by") as Group;
  return { days: (RANGES as readonly number[]).includes(d) ? d : 1, by: (GROUPS as readonly string[]).includes(by) ? by : "model" };
}

export function registerSpendRoutes({ route, sessionRoute, json, log, agent, extensions, prices, projects, countAfterMs }: SpendRouteDeps): { ledger: SpendLedger; start: () => Promise<void>; close: () => Promise<void> } {
  const enabled = () => extensions.isEnabled(SPEND_EXTENSION);
  const ledger = createSpendLedger({ harness: agent.harness, meta: SessionMeta, log: (l) => log(l), now: () => agent.now(), enabled, ...(countAfterMs ? { countAfterMs } : {}) });
  // on again: the usage while it was off is booked on that day
  extensions.onChange((v) => { if (v.id === SPEND_EXTENSION && v.on) void ledger.resume(); });

  route("/api/spend", {}, async ({ req, url }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    await ledger.loaded();
    const body = ledger.summary(spendQuery(url), { projectOf: (m) => agent.projectOf(m), projectName: (id) => projects?.get(id)?.name });
    return json(200, maskDeep({ ok: true, enabled: enabled(), loaded: ledger.ready, ...body, ...(prices ? { prices: prices.status() } : {}) }));
  });

  // a session's usage (Stage 3.4g): see the header
  sessionRoute("spend", {}, async ({ req, conv }) => {
    if (req.method !== "GET") return undefined;
    await ledger.loaded();
    return json(200, maskDeep({ ok: true, enabled: enabled(), ...ledger.session(String(conv.id)) }));
  });

  return { ledger, start: () => ledger.start(), close: () => ledger.close() };
}
