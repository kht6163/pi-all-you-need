/**
 * Waiting out provider limits (Stage 3.9u, D179): the server's side of src/limit-gate.ts.
 *
 * createLimits (before openAgent, which wraps its models with the gate: AgentOptions.limits) makes the gate over
 * $PIAYN_HOME/data/limits.json; registerLimitRoutes (after the agent and the streams) binds what the gate tells:
 * - /state and the SSE state: {limit: {provider, name, modelId?, scope, what, kind, since, until, resetAt?, tries,
 *   probing, retryAt, now}} while the session's run waits (order 72, hub; numbers and fixed words only, never the
 *   provider's text). Pushed again (refreshState) at every change of its wait.
 * - the session list: agent.activity's `limited` (the `sessions` event, the row field `limited`).
 * - `event: limit` {id, provider, name, what, until, since} to every stream, once per wait of longWaitMs (10 min) or
 *   more: each open tab shows one notice (piayn's notices; it has no notification kinds to switch).
 * - POST /api/sessions/:id/limit -> 200 {ok, limit}: Retry now (once per 30 s per gate: 429 limit_soon {retryAt};
 *   no wait: 409 limit_none). Stop and Interrupt end a wait as they end the run (pi-durable's abort -> cancelDeferred).
 * - GET /api/limits -> {hours, choices}; POST {hours} (0, 1, 6, 12 or 24) -> 200 {hours}; 400 bad_limit_hours.
 *   Settings > Providers' "Wait for a limit" card (web/features/limits/SettingsCard.tsx).
 * - (Stage 3.9y, D183) the answer of a waited request streams: its partials are written into the session's pi.live as
 *   pi-durable's request phase writes them (the gate's `partial`), and after a restart the request is rebuilt from the
 *   conversation (`rebuild`: its model context, its provider session).
 * - (Stage 3.9u2, D188) GET /api/limits/seen -> {seen, simulations, kinds}: the gate's last observations (a failed
 *   response read as a limit, or a 429 / 503 / 529 / limit-like failure it did not wait for: provider, model, adapter,
 *   status, limit header names with the parsed reset times, the decision and why in fixed words), newest first, and the
 *   armed simulated limits. Settings > Providers' card shows them ("Limits seen lately").
 * - POST /api/limits/simulate {kind, seconds?, session?} -> 200 {simulations} (hidden, the owner's: no UI): arm one
 *   simulated limit (src/limit-gate.ts simulatedResponse) for the next request of `session`, or any; {kind: "off"}
 *   disarms all; 400 bad_limit_simulate. PIAYN_LIMIT_SIMULATE (`kind[:seconds][@session]`, comma-separated) arms at start.
 */
import { LiveDoc, ProviderDoc } from "@earendil-works/pi-durable";
import { context, type Agent } from "../agent.ts";
import { LIMIT_HOURS, LimitGate, type LimitTuning, parseSimulate, SIM_KINDS, type SimKind, type WaitView } from "../limit-gate.ts";
import type { Json, Log, RouteFn, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { NUM_ID } from "../ids.ts";
import { refuse, Refusal, refusalReply } from "../refusal.ts";

/** The gate and what it calls back, bound once the agent and the streams exist (registerLimitRoutes). */
export type Limits = {
  gate: LimitGate;
  bind: (b: {
    conversationOf: (sessionId: string) => Promise<string | undefined>; changed: (convs: string[]) => void; longWait: (conv: string, view: WaitView) => void;
    partial: (conv: string, message: any) => Promise<void>; rebuild: (conv: string) => Promise<{ context: any; sessionId?: string } | undefined>;
  }) => void;
};

/** The gate over `file` (tests shorten its waits with PIAYN_LIMIT_TUNING, a JSON object of LimitTuning fields). */
export function createLimits(o: { file: string; log: Log; now?: () => number; tuning?: Partial<LimitTuning>; simulate?: string }): Limits {
  let b: Parameters<Limits["bind"]>[0] | undefined;
  const gate = new LimitGate({
    file: o.file, log: (...a) => o.log(...a), ...(o.now ? { now: o.now } : {}), ...(o.tuning ? { tuning: o.tuning } : {}),
    conversationOf: (s) => b?.conversationOf(s),
    changed: (convs) => b?.changed(convs),
    longWait: (conv, view) => b?.longWait(conv, view),
    partial: async (conv, message) => { await b?.partial(conv, message); },
    rebuild: async (conv) => b?.rebuild(conv),
  });
  // PIAYN_LIMIT_SIMULATE: simulated limits armed at start (each fires once)
  const { sims, bad } = parseSimulate(o.simulate);
  if (bad.length) o.log(`limits: PIAYN_LIMIT_SIMULATE left out: ${bad.join(", ")} (kinds: ${SIM_KINDS.join(", ")}; kind[:seconds][@session])`);
  for (const s of sims) gate.simulate(s.kind, { seconds: s.seconds, ...(s.conv === undefined ? {} : { conv: s.conv }) });
  return { gate, bind: (x) => { b = x; } };
}

/** PIAYN_LIMIT_TUNING (tests only): the numbers and pairs of LimitTuning it names; anything else is left out. */
export function limitTuning(text: string | undefined): Partial<LimitTuning> | undefined {
  if (!text) return undefined;
  let raw: any;
  try { raw = JSON.parse(text); } catch { return undefined; }
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, unknown> = {};
  const ok = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
  for (const [k, v] of Object.entries(raw)) {
    if (ok(v)) out[k] = v;
    else if (Array.isArray(v) && v.length > 0 && v.every(ok)) out[k] = v;
  }
  return out as Partial<LimitTuning>;
}

export type LimitRouteDeps = {
  route: RouteFn; sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; limits: Limits;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** Send `data` as `event: <ev>` to every open stream. */
  notify: (data: string, ev: string) => void;
};

export function registerLimitRoutes({ route, sessionRoute, json, log, agent, limits, registerState, refreshState, notify }: LimitRouteDeps): void {
  const gate = limits.gate;
  // The session of a provider session id (pi.provider's sessionId, which every request of a generation carries): found
  // among the conversations with a live generation, then kept.
  const sessionOf = new Map<string, string>();
  const conversationOf = async (sessionId: string): Promise<string | undefined> => {
    const known = sessionOf.get(sessionId);
    if (known !== undefined) return known;
    const ins: any = await agent.harness.inspect(context).catch(() => undefined);
    const convs = new Set<string>();
    for (const t of ins?.tasks ?? []) if (t?.record?.kind === "pi.generation") convs.add(String(t.record.conversationId));
    for (const c of convs) {
      if ([...sessionOf.values()].includes(c)) continue;
      const doc: any = await agent.harness.snapshot(ProviderDoc as any, Number(c) as any, context).catch(() => undefined);
      if (typeof doc?.sessionId === "string") sessionOf.set(doc.sessionId, c);
    }
    while (sessionOf.size > 2000) sessionOf.delete(sessionOf.keys().next().value!);
    return sessionOf.get(sessionId);
  };
  const view = (conv: any) => {
    const v = gate.waitFor(String(conv?.id ?? conv));
    return v ? { ...v, now: agent.now() } : undefined;
  };
  registerState("limit", { order: 72, hub: true, load: async (conv) => { const v = view(conv); return v ? { limit: v } : {}; } });
  const syncRows = () => agent.activity.setLimited(gate.waits().keys());
  limits.bind({
    conversationOf,
    changed: (convs) => {
      syncRows();
      for (const c of convs) void refreshState(c, "limit").catch(() => {});
    },
    longWait: (conv, v) => {
      log(`session ${conv} waits for ${v.name}'s limit until ${new Date(v.until).toISOString()}`);
      notify(JSON.stringify({ id: conv, provider: v.provider, name: v.name, what: v.what, since: v.since, until: v.until }), "limit");
    },
    // The waited answer's partial, as the running generation's (pi.live generation.message): only while that generation
    // still runs (an abort or the stored answer removed it), and no longer marked as a wait.
    partial: async (conv, message) => {
      const c = await agent.harness.conversation(Number(conv) as any, context);
      if (!c) return;
      await c.commit(async (tx: any) => {
        const live = await tx.doc(LiveDoc, c.id);
        if (live.run === undefined || live.generation === undefined) return undefined;
        live.generation = { attempt: live.generation.attempt ?? 1, message };
        return undefined;
      }, context);
    },
    // The request the waiting generation sends (pi-durable's request phase: the model context at its cutoff, which a busy
    // conversation keeps, only display entries land meanwhile; options: the provider session id; no stream settings).
    rebuild: async (conv) => {
      const c = await agent.harness.conversation(Number(conv) as any, context);
      if (!c) return undefined;
      const view = await c.context(context);
      const doc: any = await agent.harness.snapshot(ProviderDoc as any, c.id as any, context).catch(() => undefined);
      return { context: { messages: [...view.messages] }, ...(typeof doc?.sessionId === "string" ? { sessionId: doc.sessionId } : {}) };
    },
  });
  syncRows(); // waits kept from before a restart

  // Retry now: the session's wait lets its next request go at the run's next look (within the gate's slice).
  sessionRoute("limit", {}, async ({ req, conv, id }) => {
    if (req.method !== "POST") return;
    const r = gate.retryNow(String(conv.id));
    if (r === "none") return json(...refusalReply(refuse(Refusal, "limit_none", "the session does not wait for a limit", { status: 409 }), "none"));
    const v = view(conv);
    if (r === "soon") return json(...refusalReply(refuse(Refusal, "limit_soon", "it tries again soon", { status: 429 }), "none", v ? { retryAt: v.retryAt } : undefined));
    log(`session ${id} limit: retry now`);
    return json(200, { ok: true, ...(v ? { limit: v } : {}) });
  });

  // Settings > Providers: "Wait for a limit" (the owner's longest wait).
  route("/api/limits", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, { hours: gate.hours(), choices: [...LIMIT_HOURS] });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const hours = body && typeof body === "object" ? (body as any).hours : undefined;
    if (!(LIMIT_HOURS as readonly unknown[]).includes(hours)) return json(...refusalReply(refuse(Refusal, "bad_limit_hours", `hours must be one of ${LIMIT_HOURS.join(", ")}`, { status: 400 }), "none"));
    gate.setHours(hours);
    log(`limits: wait at most ${hours} h`);
    syncRows();
    return json(200, { hours: gate.hours() });
  });

  // (Stage 3.9u2) the limits the gate saw lately, and the armed simulated limits
  route("/api/limits/seen", {}, async ({ req }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    return json(200, { seen: gate.seen(), simulations: gate.simulations(), kinds: [...SIM_KINDS], now: agent.now() });
  });
  // a simulated limit for the next request (of one session, or any): the whole wait path, the provider not asked
  route("/api/limits/simulate", {}, async ({ req, smallJson, peer }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const b: any = body && typeof body === "object" ? body : {};
    if (b.kind === "off") {
      const n = gate.clearSimulations();
      return json(200, { cleared: n, simulations: gate.simulations() });
    }
    const bad = (msg: string) => json(...refusalReply(refuse(Refusal, "bad_limit_simulate", msg, { status: 400 }), "none"));
    if (!(SIM_KINDS as readonly unknown[]).includes(b.kind)) return bad(`kind must be one of ${SIM_KINDS.join(", ")}, or off`);
    if (b.seconds !== undefined && !Number.isInteger(b.seconds)) return bad("seconds must be a whole number");
    const session = b.session === undefined || b.session === null ? undefined : String(b.session);
    if (session !== undefined && !NUM_ID.test(session)) return bad("session must be a session id");
    if (session !== undefined && !(await agent.harness.conversation(Number(session) as any, context).catch(() => undefined))) return bad("no such session");
    try {
      gate.simulate(b.kind as SimKind, { ...(b.seconds === undefined ? {} : { seconds: b.seconds }), ...(session === undefined ? {} : { conv: session }) });
    } catch (e) { return bad(String((e as any)?.message ?? e)); }
    if (peer) log(`limits: the simulated limit was armed from ${peer}`);
    return json(200, { simulations: gate.simulations(), hours: gate.hours() });
  });
}
