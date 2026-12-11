/**
 * A session's speed (Stage 10.4s, D505; what it does: src/fast.ts). Registered by registerFastRoutes with src/server.ts
 * sessionRoute.
 *
 * - GET /api/sessions/<id>/speed -> 200 {speed: "standard" | "fast" | "ultrafast"} (SessionMeta.speed; absent: standard).
 * - POST /api/sessions/<id>/speed {speed} (256 B) -> 200 {ok, speed}: sets it ("standard" removes the field). 400
 *   bad_speed for another value, 404 for a session that is not there. Any session can hold one; only a model with
 *   fast: true sends it (src/fast.ts takesTier), and only a run's requests (not its compaction, its title).
 * Nothing here imports src/server.ts.
 */
import { context, SessionGone, SessionMeta, withSessionLock, type Agent } from "../agent.ts";
import { isSpeed } from "../fast.ts";
import { isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";

export type FastRouteDeps = { sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent };

export function registerFastRoutes({ sessionRoute, json, log, agent }: FastRouteDeps): void {
  sessionRoute("speed", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method === "GET") {
      const m: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
      if (!m?.createdAt || m.deletedAt) return gone();
      return json(200, { speed: isSpeed(m.speed) ? m.speed : "standard" });
    }
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(256);
    if (error) return error;
    const speed = isJsonObject(body) ? body.speed : undefined;
    if (speed !== "standard" && !isSpeed(speed)) return json(...refusalReply(refuse(Refusal, "bad_speed", "speed must be standard, fast or ultrafast", { status: 400 }), "none"));
    try {
      await withSessionLock(String(conv.id), () => conv.commit(async (tx: any) => {
        const m = await tx.doc(SessionMeta, conv.id);
        if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
        if (speed === "standard") delete m.speed; else m.speed = speed;
      }, context));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    log(`session ${id} speed ${speed}`);
    return json(200, { ok: true, speed });
  });
}
