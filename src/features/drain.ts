/**
 * (Stage 11.2a, D565) "When idle" for [Update] and [Restart] (src/drain.ts): its state and its two buttons.
 *   GET  /api/drain                       -> DrainView {counts, waiting?, last?}: also what the confirmation shows
 *   POST /api/drain {action: "now"}       -> {ok, drain}: the waiting one goes at once; 409 drain_none when none waits
 *   POST /api/drain {action: "cancel"}    -> {ok, drain}: it ends, nothing done; 409 drain_none
 * The wait itself starts at POST /api/update/apply {tag, when: "idle"} and POST /api/restart?when=idle. Every change
 * goes to every open stream as `event: drain` (src/server.ts), so another tab or a reload shows it. Counts and times only.
 */
import { Drain, type DrainCounts, type DrainView } from "../drain.ts";
import { isJsonObject, Refusal, refusalReply, refuse } from "../refusal.ts";
import { registerSendGate, SendRefused } from "../session-send.ts";
import type { RestartGate } from "./about.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export { Drain };

/**
 * Every send refused until the returned function is called (a send gate: sendMessage asks it under the session lock,
 * before anything is stored). `until` settles then, so piayn's own sends (sendWaiting, a background task's message) wait
 * instead of failing; a restart ends the process first, and they go again after it under the same request ids.
 */
export function holdSends(): () => void {
  let done!: () => void;
  const until = new Promise<void>((r) => { done = r; });
  const off = registerSendGate(() => refuse(SendRefused, "server_restarting", "the server is about to restart (an update or a restart): send again once it is back", { status: 409, extra: { until } }));
  let gone = false;
  return () => { if (gone) return; gone = true; off(); done(); };
}

export function createDrain(o: { counts: () => DrainCounts; gate: RestartGate; log: Log; onChange: (v: DrainView) => void }): Drain {
  return new Drain({ counts: o.counts, gate: o.gate, hold: holdSends, log: (l) => o.log(l), onChange: o.onChange });
}

export function registerDrainRoutes({ route, json, drain }: { route: RouteFn; json: Json; drain: Drain }): void {
  route("/api/drain", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, drain.view());
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(256);
    if (error) return error;
    if (!isJsonObject(body) || (body.action !== "now" && body.action !== "cancel")) return json(...refusalReply(refuse(Refusal, "drain_bad_body", "send {action: \"now\" | \"cancel\"}", { status: 400 }), "none"));
    const ok = body.action === "now" ? drain.goNow() : drain.cancel();
    if (!ok) return json(...refusalReply(refuse(Refusal, "drain_none", "nothing waits for the work to end", { status: 409 }), "none"));
    return json(200, { ok: true, drain: drain.view() });
  });
}
