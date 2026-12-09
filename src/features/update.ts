/**
 * Update check (Stage 10.9o, D548; src/update.ts): Settings > General > About's update block. Registered by
 * registerUpdateRoutes with src/server.ts route (global route table), behind the Host, peer, Origin, 415 and auth checks.
 *   GET  /api/update        the status (src/shared/update.ts UpdateStatus)
 *   POST /api/update        {auto: boolean} -> {ok, status}: the daily check's switch, kept in data/update.json; another
 *                           body: 400 update_bad_body
 *   POST /api/update/check  -> {ok, status}; 409 update_off (this server checks nothing: PIAYN_UPDATE_SOURCE), 429
 *                           update_too_soon (a check less than a minute ago) / update_rate_limited {resetAt}, 502 the
 *                           fetch's code (the last good list stays)
 * /api/me's `update` (src/features/about.ts) and the SSE `update` event (src/server.ts) come from the same book.
 */
import { maskDeep } from "../mask.ts";
import { isJsonObject, refusalBody } from "../refusal.ts";
import { createUpdateBook, UpdateError, updateRoot, type UpdateBook } from "../update.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export { createUpdateBook, updateRoot };

export type UpdateRouteDeps = { route: RouteFn; json: Json; log: Log; update: UpdateBook };

export function registerUpdateRoutes({ route, json, log, update }: UpdateRouteDeps): void {
  const failed = (e: unknown) => {
    if (e instanceof UpdateError) return json(e.status, refusalBody(e, "none"));
    throw e;
  };
  route("/api/update", {}, async ({ req, smallJson, peer }) => {
    if (req.method === "POST") {
      const { body, error } = await smallJson(256);
      if (error) return error;
      if (!isJsonObject(body) || typeof body.auto !== "boolean") return json(400, { error: "send {auto: true | false}", code: "update_bad_body" });
      if (body.auto !== update.status().auto) log(`update: the daily check switched ${body.auto ? "on" : "off"} from the web UI${peer ? ` (peer ${peer})` : ""}`);
      return json(200, maskDeep({ ok: true, status: update.setAuto(body.auto) }));
    }
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    return json(200, maskDeep(update.status()));
  });
  route("/api/update/check", {}, async ({ req }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    try { return json(200, maskDeep({ ok: true, status: await update.check() })); } catch (e) { return failed(e); }
  });
}
