/**
 * Session tags' route (Stage 3.8h, D151; the rule and the switch: src/session-tags.ts). Registered by
 * registerSessionTagRoutes with src/server.ts sessionRoute.
 *
 * - POST /api/sessions/<id>/tags {tags: [name, …]} (2 KB) -> 200 {ok, tags, session (the list row)}: replaces the
 *   session's tags with the normalized list ([] removes them). 400 bad_tags {max?} / tag_secret, 409 tags_not_here (PiP's
 *   own conversation), 404 for a session that is not there. Every open stream gets `event: tags` {id, tags}, so other
 *   tabs' rows follow without a list reload.
 * - The switch "session-tags" off: 409 session_tags_off (the stored tags stay).
 * Single-user piayn: no per-person visibility (pi-pocket's viewers and invited guests do not exist here).
 * Nothing here imports src/server.ts.
 */
import { SessionGone, setSessionTags, TagsRefused, type Agent } from "../agent.ts";
import { normalizeTags, SESSION_TAGS_EXTENSION, TagsInvalid } from "../session-tags.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import { isJsonObject, OBJECT_REQUIRED, Refusal, refusalReply, refuse } from "../refusal.ts";

export type SessionTagRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** The switches (Settings > Extensions): the route works only while "session-tags" is on. */
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** Sends `event: <ev>` with `data` to every open stream (a session's and the list's own feed). */
  notify: (data: string, ev: string) => void;
};

export function registerSessionTagRoutes({ sessionRoute, json, log, agent, extensions, notify }: SessionTagRouteDeps): void {
  // Session tags (Stage 3.8h, D151): POST {tags} replaces the session's tags (see the head of this file).
  sessionRoute("tags", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    if (!extensions.isEnabled(SESSION_TAGS_EXTENSION)) return json(...refusalReply(refuse(Refusal, "session_tags_off", "session tags are turned off in Settings > Extensions", { status: 409 }), "none"));
    const { body, error } = await smallJson(2048);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_tags", OBJECT_REQUIRED, { status: 400 }), "none"));
    try {
      const tags = normalizeTags(body.tags);
      const session = await setSessionTags(conv, tags, agent);
      log(`session ${id} tags set (${tags.length})`);
      notify(JSON.stringify({ id: String(conv.id), tags: session.tags ?? [] }), "tags");
      return json(200, { ok: true, tags: session.tags ?? [], session });
    } catch (e) {
      if (e instanceof TagsInvalid) return json(...refusalReply(e));
      if (e instanceof TagsRefused) return json(...refusalReply(e, "none"));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
