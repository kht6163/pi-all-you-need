/**
 * Webhooks' routes (Stage 3.2g, src/webhooks.ts; adapted from pi-pocket (MIT) src/server/hooks.ts and
 * src/server/http/hook-routes.ts).
 * - Settings > Webhooks (public/app.d/webhooks.js) lists, makes, edits (Stage 3.4x), rotates and deletes hooks through /api/webhooks
 *   (registered with src/server.ts route, behind the usual Origin / 415 / auth checks).
 * - Posts from other services, /hook/<id> (GitHub, signed) and /hook/<id>/<secret> (generic), come through `handle`,
 *   which src/server.ts fetch() calls from its one /hook/ branch: after the Host and peer-address checks, before the
 *   browser-oriented ones (Origin, 415, login), which a service's post cannot pass. Its own checks, in order: the
 *   "webhooks" switch, the path, the method and the pre-check (all 404 alike), the declared size (413), the readers in
 *   flight (503), the body (413 / 408 / 400), the switch again and the secret or signature (404), GitHub's ping (200),
 *   a GitHub hook's event filter (Stage 3.4y: 200 "ignored", nothing sent, nothing counted but `ignored`), the session
 *   (404), a delivery seen before or being sent (200, or the first copy's answer), the hourly limit (429), the send (202;
 *   409 when the session takes no message now). A GitHub hook's post is not verified before its body is read
 *   (the signature covers the body), so for it every answer up to the signature check is the same 404 as an unknown id:
 *   only a generic hook's post, whose address already carried the secret, learns 413 / 503 / 408 / 400.
 * - A post becomes the session's next message as a scheduled one does (agent.ts sendMessage, queued as a follow-up
 *   while the session works; a "!" command in the session is waited for a little: SendRefused.until).
 * - A deleted session's hooks go with it (agent.ts onSessionDeleted).
 * Nothing here imports src/server.ts.
 */
import { getSession, InputRejected, onSessionDeleted, QueueFull, SendRefused, SessionGone, SessionMeta, context, sendMessage, sendWaiting, submittedRequest, withSessionLock, type Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import {
  actionOf, contentOf, DELIVERED, deliveryKey, HOOK_ID, HOOK_SECRET, hookEdit, hookMessage, hookRequest, InFlight, MAX_POST, MAX_READING, MAX_READING_HOOK,
  POSTS_PER_HOUR, precheck, readBytes, READ_TIMEOUT_MS, refusedWhy, takesEvent, verify, WEBHOOK_LIMITS, WEBHOOKS_EXTENSION, WebhookRefused, WebhookStore, type HookAnswer,
  type HookView,
} from "../webhooks.ts";
import { RollingWindow } from "../rate.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";

export type WebhookRouteDeps = {
  route: RouteFn; json: Json; log: Log; agent: Agent;
  /** $PIAYN_HOME/data/webhooks.json (the store, src/webhooks.ts). */
  file: string;
  /** The switches (Settings > Extensions): "webhooks" off, every /hook/ request is 404; the settings routes work either way. */
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** How long a post waits for a "!" command in its session before 409 (tests shorten it). */
  gateWaitMs?: number;
  readTimeoutMs?: number;
};

/** A hook id as the trailing segment of /api/webhooks/<id>[/rotate]. */
const ID_PART = /^[A-Za-z0-9_-]{8}$/;
/** The largest settings request: the name, the instructions (4 bytes a character at most), the events (Stage 3.4y). */
const SETTINGS_BODY = 4096 + 4 * 2000 + 4096;
/** A header value as a log line may carry it: word characters, dots and dashes, short. */
const safe = (s: string): string => s.replace(/[^\w.-]/g, "").slice(0, 40);
/** What a GitHub post of an event its hook does not take is answered (Stage 3.4y): a 2xx, so GitHub shows it went. */
const IGNORED: HookAnswer = { status: 200, body: { ok: true, message: "ignored: this webhook does not take this event" } };
/** (Stage 13.3m) What a post is answered while its session cannot be read. */
const UNREAD: HookAnswer = { status: 503, body: { error: "the session cannot be read now; try again later" }, headers: { "retry-after": "600" } };

export function registerWebhookRoutes({ route, json, log, agent, file, extensions, gateWaitMs = 10_000, readTimeoutMs = READ_TIMEOUT_MS }: WebhookRouteDeps): { handle: (req: Request, url: URL) => Promise<Response>; store: WebhookStore } {
  const store = new WebhookStore({ file, log: (l) => log(l) });
  const enabled = () => extensions.isEnabled(WEBHOOKS_EXTENSION);
  /** The hourly limit per hook (memory only: a restart forgives). */
  const rates = new Map<string, RollingWindow>();
  const rateOf = (id: string) => { let w = rates.get(id); if (!w) rates.set(id, (w = new RollingWindow(POSTS_PER_HOUR, 3_600_000))); return w; };
  /** Deliveries being sent now: a copy meanwhile waits for the first's answer (src/webhooks.ts InFlight). */
  const sending = new InFlight();
  let reading = 0;
  const readingBy = new Map<string, number>();
  /** Posts each hook's event filter left out since the server started (Stage 3.4y; memory only, kept through an edit). */
  const ignoredBy = new Map<string, number>();
  /** A hook that is gone: its hour and its ignored count go too. */
  const forget = (id: string) => { rates.delete(id); ignoredBy.delete(id); };

  // a deleted session's hooks go with it (also every session of a deleted project: deleteSessionLocked)
  onSessionDeleted(async (cid) => {
    const gone = store.removeForSession(String(cid));
    for (const h of gone) forget(h.id);
    if (gone.length) log(`session ${cid}: its ${gone.length} webhook(s) were removed (${gone.map((h) => h.id).join(", ")})`);
  });

  /** The hooks with their sessions' titles (a session gone meanwhile: "", the hook goes at its next post). */
  /** The session a hook may post into: a live piayn session that is not PiP's (Stage 3.3h: PiP holds the tools over
   * every session, so nothing from outside may start its runs). (Stage 13.3m) One that cannot be read throws: undefined
   * is gone, and takes its hooks with it. */
  const hookSession = async (sid: string): Promise<any> => {
    const conv = await getSession(agent, sid, true);
    if (!conv) return undefined;
    const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context);
    return meta?.pip ? undefined : conv;
  };
  /**
   * A write that names a session (a create, an edit's session), under that session's lock with the session checked
   * again inside it: a delete (agent.ts deleteSessionLocked: the tombstone, then onSessionDeleted's removeForSession,
   * under the same lock) either ends before the check (undefined: 404 webhook_no_session) or starts after the write
   * (and takes the hook with its session). Without it a delete finishing in the check's await left a hook saved for a
   * session already gone, whose next post then removed it (Stage 3.4x review).
   */
  const underSession = async <T>(sid: string, write: (conv: any) => T): Promise<T | undefined> => {
    const first = await hookSession(sid);
    if (!first) return undefined;
    return withSessionLock(String(first.id), async () => {
      const conv = await hookSession(String(first.id));
      return conv ? write(conv) : undefined;
    });
  };
  const withTitles = async (hooks: HookView[]) => Promise.all(hooks.map(async (h) => {
    const conv = await getSession(agent, h.session, true).catch(() => null); // (Stage 13.3m: null, not read: not said to be gone)
    const meta: any = conv ? await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined) : undefined;
    return { ...h, sessionTitle: typeof meta?.title === "string" ? meta.title : "", sessionGone: conv === undefined, ignored: ignoredBy.get(h.id) ?? 0 };
  }));
  const answer = async (extra: Record<string, unknown> = {}) =>
    ({ ok: true, enabled: enabled(), limits: WEBHOOK_LIMITS, hooks: maskDeep(await withTitles(store.list())), ...extra });
  const refused = (e: unknown): Response => {
    if (e instanceof WebhookRefused) return json(...refusalReply(e));
    throw e;
  };

  // Settings > Webhooks (Stage 3.2g). Names and instructions are never logged (only hook and session ids), secrets never.
  // - GET /api/webhooks -> 200 {enabled, limits {hooks, name, instructions, perHour, payload, events}, hooks: [{id, name,
  //   kind "github" | "generic", session, sessionTitle, sessionGone, instructions, events, createdAt, count, lastAt?,
  //   ignored, refused?: {count, at, why}}]} (oldest first; no secret, no generic address; `ignored`: the posts the event
  //   filter left out since the server started, Stage 3.4y; `refused`: the verified ones answered 429 / 409 / 503, stored since
  //   Stage 13.3h, `why` the last one's RefusedWhy, Stage 13.2n).
  // - POST /api/webhooks {name, session, kind, instructions?, events?} -> 201 {ok, hook, secret, path, ...the list}: the
  //   secret (and for a generic hook the path that holds it) only here. `events` (Stage 3.4y): a GitHub hook's filter,
  //   ["push", "pull_request.opened", ...]; none or []: every event; a generic hook takes none (400 bad_webhook_events).
  // - POST /api/webhooks/<id> {name?, instructions?, session?, events?} -> 200 {ok, hook, ...the list} (Stage 3.4x): only the
  //   fields sent change (instructions "" = the default ones); the id, secret, kind, counts and address stay, so the
  //   service needs nothing new. `kind` may be sent only unchanged. No secret, no path in the answer. The session is
  //   checked as a create checks it (hookSession: gone or PiP's -> 404 webhook_no_session), and the hook written under
  //   that session's lock (underSession), as a create's is. `events` (Stage 3.4y) as a create's; the ignored count stays.
  // - POST /api/webhooks/<id>/rotate -> 200 {ok, hook, secret, path, ...}: a new secret, the old one is dead.
  // - DELETE /api/webhooks/<id> -> 200 {ok, hook, ...}.
  // 400 bad_webhook / bad_webhook_name {max} / bad_webhook_events {max}, 413 webhook_too_long {max}, 404 no_such_webhook /
  // webhook_no_session, 409 too_many_webhooks {max}.
  route("/api/webhooks", { tree: true }, async ({ req, url, smallJson }) => {
    const parts = url.pathname.split("/").slice(3); // after "", "api", "webhooks"
    try {
      if (parts.length === 0) {
        if (req.method === "GET") return json(200, await answer());
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(SETTINGS_BODY);
        if (error) return error;
        const r = hookRequest(body);
        const made = await underSession(r.session, (conv) => store.add({ ...r, session: String(conv.id) }));
        if (!made) return json(...refusalReply(refuse(Refusal, "webhook_no_session", "no such session", { status: 404 }), "none"));
        // (how many events, not which: the log keeps to ids, kinds and counts)
        log(`webhook ${made.hook.id} (${made.hook.kind}) made for session ${made.hook.session}${made.hook.events.length ? `, events: ${made.hook.events.length}` : ""}`);
        // (the secret is in the answer on purpose: the browser shows it once; json() does not mask)
        return json(201, await answer({ hook: maskDeep((await withTitles([made.hook]))[0]), secret: made.secret, path: made.path }));
      }
      if (parts.length > 2 || !ID_PART.test(parts[0]!) || (parts.length === 2 && parts[1] !== "rotate")) return json(404, { error: "not found" });
      const id = parts[0]!;
      if (parts.length === 2) {
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const made = store.rotate(id);
        log(`webhook ${id}: secret rotated`);
        return json(200, await answer({ hook: maskDeep((await withTitles([made.hook]))[0]), secret: made.secret, path: made.path }));
      }
      if (req.method === "POST") {
        const { body, error } = await smallJson(SETTINGS_BODY);
        if (error) return error;
        const cur = store.get(id);
        if (!cur) throw refuse(WebhookRefused, "no_such_webhook", "no such webhook", { status: 404 });
        const patch = hookEdit(body, cur);
        const hook = patch.session === undefined ? store.edit(id, patch)
          : await underSession(patch.session, (conv) => { patch.session = String(conv.id); return store.edit(id, patch); });
        if (!hook) return json(...refusalReply(refuse(Refusal, "webhook_no_session", "no such session", { status: 404 }), "none"));
        // (field names and session ids only: never the name or the instructions)
        const moved = patch.session !== undefined && patch.session !== cur.session ? `; session ${cur.session} -> ${patch.session}` : "";
        log(`webhook ${id} edited (${Object.keys(patch).join(", ")}${moved})`);
        return json(200, await answer({ hook: maskDeep((await withTitles([hook]))[0]) }));
      }
      if (req.method !== "DELETE") return json(405, { error: "method not allowed" });
      const hook = store.remove(id);
      forget(id);
      log(`webhook ${id} deleted`);
      return json(200, await answer({ hook: maskDeep(hook) }));
    } catch (e) {
      return refused(e);
    }
  });

  /** The session's next message, waiting a little for a "!" command (as sendScheduled waits for it, but bounded). */
  const send = (conv: any, text: string, requestId: string) =>
    sendWaiting(() => sendMessage(conv, text, { requestId, whenBusy: "followUp", choose: agent.chooseNext }), { waitMs: gateWaitMs });

  const reply = (a: HookAnswer) => json(a.status, a.body, a.headers);
  const NOT_FOUND: HookAnswer = { status: 404, body: { error: "not found" } };
  const notFound = () => reply(NOT_FOUND);
  /** A post from another service (src/server.ts fetch(): every /hook/ path comes here). */
  const handle = async (req: Request, url: URL): Promise<Response> => {
    if (!enabled()) return notFound();
    const m = /^\/hook\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname);
    if (!m || !HOOK_ID.test(m[1]!) || (m[2] !== undefined && !HOOK_SECRET.test(m[2])) || req.method !== "POST") return notFound();
    const id = m[1]!, urlSecret = m[2];
    const hook = store.get(id);
    // before anything is read: the hook is there and the post carries its secret, or a signature's shape
    if (!precheck(hook, urlSecret, req.headers) || !hook) return notFound();
    // a GitHub hook's post is unverified until its body is read: whatever stops it before then is the unknown id's 404
    // (no 413 / 503 / 408 / 400 that would tell anyone without the secret that this id is a hook and the switch is on)
    const early = (status: number, body: Record<string, unknown>, headers?: Record<string, string>) =>
      (hook.kind === "github" ? notFound() : json(status, body, headers));
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_POST) return early(413, { error: "request too large" });
    if (reading >= MAX_READING || (readingBy.get(id) ?? 0) >= MAX_READING_HOOK) return early(503, { error: "busy: try again soon" }, { "retry-after": "10" });
    reading++;
    readingBy.set(id, (readingBy.get(id) ?? 0) + 1);
    let body: Awaited<ReturnType<typeof readBytes>>;
    try { body = await readBytes(req, MAX_POST, readTimeoutMs); }
    catch { return early(400, { error: "the post did not arrive whole" }); }
    finally {
      reading--;
      const left = (readingBy.get(id) ?? 1) - 1;
      if (left > 0) readingBy.set(id, left); else readingBy.delete(id);
    }
    if (body === "too_large") return early(413, { error: "request too large" });
    if (body === "timeout") return early(408, { error: "the post took too long" });
    // the switch may have gone off, the hook been rotated or deleted, while the body came: checked against what is there now
    const now = store.get(id);
    if (!enabled() || !now || !verify(now, urlSecret, body, req.headers)) return notFound();
    const event = req.headers.get("x-github-event") ?? undefined;
    // GitHub says hello when a hook is added: a sign it works, nothing for the model
    if (now.kind === "github" && event === "ping") return json(200, { ok: true, message: "pong" });
    const content = contentOf(body, req.headers.get("content-type") ?? "");
    // a GitHub hook's event filter (Stage 3.4y), only now that the post is verified (an answer before that would tell
    // anyone without the secret that the id is a hook): an event it does not take is answered 200 and goes no further
    // (no session looked up, no hour taken, no count, no delivery recorded: the same delivery sent again after the
    // filter takes it goes in)
    if (now.kind === "github") {
      const action = actionOf(content);
      if (!takesEvent(now.events, event, action)) {
        ignoredBy.set(id, (ignoredBy.get(id) ?? 0) + 1);
        log(`webhook ${id}: GitHub ${event === undefined ? "(no event)" : safe(event)}${action ? `.${safe(action)}` : ""} ignored (not among its events)`);
        return reply(IGNORED);
      }
    }
    // (Stage 13.3m) not read (the storage is closed until a restart): the hook stays, the post is counted as refused and may
    // be sent again. No line a post: the storage's own says it
    const conv = await hookSession(now.session).catch(() => null);
    if (conv === null) { store.refused(id, Date.now(), "other"); return reply(UNREAD); }
    if (!conv) {
      for (const h of store.removeForSession(now.session)) forget(h.id);
      log(`webhook ${id}: its session ${now.session} is gone; the hook was removed`);
      return notFound();
    }
    const key = deliveryKey(req.headers);
    const requestId = `hook-${id}-${key ?? crypto.randomUUID()}`;
    // the same delivery again (GitHub's redelivery, a retry with the same Idempotency-Key): answered, not sent twice
    // (submittedRequest below); a copy that comes while the first is being sent waits for the first's answer (InFlight)
    return reply(await sending.once(requestId, () => deliver(conv, now, content, body.byteLength, event, key, requestId)));
  };
  /** One post's send (handle(), once its hook, signature, event and session are known; `content`: contentOf the body). */
  const deliver = async (conv: any, now: NonNullable<ReturnType<WebhookStore["get"]>>, content: ReturnType<typeof contentOf>, bytes: number, event: string | undefined, key: string | undefined, requestId: string): Promise<HookAnswer> => {
    const id = now.id;
    let at = 0;
    try {
      if (key && await submittedRequest(conv, requestId)) return DELIVERED;
      at = Date.now();
      if (rateOf(id).full(at)) {
        at = 0;
        store.refused(id, Date.now(), "hour");
        log(`webhook ${id}: post not sent to session ${now.session} (the hour's ${POSTS_PER_HOUR} posts are used up)`);
        return { status: 429, body: { error: `a webhook takes ${POSTS_PER_HOUR} posts an hour at most` }, headers: { "retry-after": "600" } };
      }
      rateOf(id).add(at);
      const text = hookMessage(now, content, event);
      await send(conv, text, requestId);
      store.delivered(id, at);
      log(`webhook ${id}: post sent to session ${now.session} (${bytes} bytes${event ? `, GitHub ${safe(event)}` : ""})`);
      return { status: 202, body: { ok: true, message: "sent" } };
    } catch (e) {
      if (at) rates.get(id)?.giveBack(at);
      if (e instanceof SessionGone) return NOT_FOUND;
      // why (a full queue, a "!" command) is for the owner, not for whatever posted
      if (e instanceof QueueFull || e instanceof SendRefused || e instanceof InputRejected) {
        store.refused(id, Date.now(), refusedWhy((e as any).code, !!(e as any).params?.asking));
        // (Stage 10.6m) a full queue behind an Ask card that waits for the owner's answer says so here only (the poster's
        // answer stays the same)
        log(`webhook ${id}: post not sent to session ${now.session} (${(e as any).code ?? e.constructor.name}${(e as any).params?.asking ? ": an ask card waits for an answer" : ""})`);
        return { status: 409, body: { error: "the session does not take messages now; try again later" } };
      }
      throw e;
    }
  };
  return { handle, store };
}
