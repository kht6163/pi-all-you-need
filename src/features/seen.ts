/**
 * Seen marks shared between the person's devices (Stage 10.9j, D546; after pi-pocket (MIT) a085aa5e, #502). Registered
 * by registerSeenRoutes with src/server.ts sessionRoute.
 *
 * - POST /api/sessions/<id>/seen {at} (64 B; `at` a run end the page looked at, a whole number of ms on the server's
 *   clock, as its stored mark web/lib markSeen) -> 200 {ok, seenAt (the look kept now, or null: no run of it ended in
 *   this process)}. Kept by src/activity.ts setSeen (the larger wins, cut to the session's last run end), so the list
 *   rows carry `seenAt` and every open stream's next `sessions` event carries `seen` {id: at}: another device's row is
 *   read once its run end is at or before it (web/lib rowStatus). 400 bad_seen for any other body, 404 for a session
 *   that is not there (sessionRoute), 405 for another method.
 * - Memory only (a restart forgets it with the run ends it is compared to; each browser's own marks stay). A deleted
 *   session's look goes (onSessionDeleted).
 * - Who: auth off (loopback, a Tailscale peer) and the auth token are both the owner — one person, so one map; nothing
 *   tells devices or people apart. Marked unread by hand stays each browser's own (pi-pocket keeps its Mark unread so).
 * Nothing here imports src/server.ts.
 */
import type { Agent } from "../agent.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import { onSessionDeleted } from "../session-meta.ts";
import type { Json, SessionRouteFn } from "./route.ts";

export type SeenRouteDeps = { sessionRoute: SessionRouteFn; json: Json; agent: Pick<Agent, "activity"> };

export function registerSeenRoutes({ sessionRoute, json, agent }: SeenRouteDeps): () => void {
  sessionRoute("seen", {}, async ({ req, smallJson, conv }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(64);
    if (error) return error;
    const at = body?.at, keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
    if (keys.length !== 1 || !Number.isSafeInteger(at) || at <= 0) return json(...refusalReply(refuse(Refusal, "bad_seen", "the body is {at}: a run's end in ms", { status: 400 }), "none"));
    const id = String(conv.id);
    agent.activity.setSeen(id, at);
    return json(200, { ok: true, seenAt: agent.activity.field(id).seenAt ?? null });
  });
  return onSessionDeleted(async (cid) => { agent.activity.forgetSeen(String(cid)); });
}
