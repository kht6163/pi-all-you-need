"use strict";
// Settings > Webhooks (Stage 3.2g; adapted from pi-pocket (MIT) web/sheets/hooks.js): the hooks from GET /api/webhooks
// (src/features/webhooks.ts). Each turns posts from another service into messages to one session. The tab (before
// general), its error codes, and the helpers public/app.d/webhooks.js renders with. A hook's secret (and a generic
// hook's address, which holds it) reaches the page only in the answer to a create or a rotate. Stage 3.4y: a GitHub
// hook's event filter (webhookEvents / webhookEventsText: the form's text and the server's list) and its ignored count.
(function (root) {
  const api = root.PiaynLib;
  const t = (key, params) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
  api.registerSettingsTab("webhooks");
  api.registerErrors({
    bad_webhook: "err.bad_webhook", bad_webhook_name: "err.bad_webhook_name", webhook_too_long: "err.webhook_too_long",
    no_such_webhook: "err.no_such_webhook", too_many_webhooks: "err.too_many_webhooks", webhook_no_session: "err.webhook_no_session",
    bad_webhook_events: "err.bad_webhook_events",
  });

  const WEBHOOK_DEFAULT_LIMITS = { hooks: 20, name: 60, instructions: 2000, perHour: 30, payload: 8000, events: 30 };
  /** One hook from the server (a malformed one is null). */
  function webhookHook(h) {
    if (!h || typeof h.id !== "string" || !/^[A-Za-z0-9_-]{8}$/.test(h.id) || typeof h.name !== "string" || (h.kind !== "github" && h.kind !== "generic")) return null;
    return {
      id: h.id, name: h.name, kind: h.kind, session: typeof h.session === "string" ? h.session : "",
      sessionTitle: typeof h.sessionTitle === "string" ? h.sessionTitle : "", sessionGone: h.sessionGone === true,
      instructions: typeof h.instructions === "string" ? h.instructions : "",
      events: Array.isArray(h.events) && h.events.every((e) => typeof e === "string") ? h.events.slice() : [],
      createdAt: Number(h.createdAt) || 0, count: Number(h.count) || 0, lastAt: Number(h.lastAt) || 0,
      ignored: Number.isSafeInteger(h.ignored) && h.ignored > 0 ? h.ignored : 0,
    };
  }
  /** The tab's data: {enabled, limits, hooks: [...]} (oldest first, as the server sends them). */
  function webhookView(body) {
    const l = body && body.limits && typeof body.limits === "object" ? body.limits : {};
    const limits = {};
    for (const k of Object.keys(WEBHOOK_DEFAULT_LIMITS)) limits[k] = Number.isSafeInteger(l[k]) && l[k] > 0 ? l[k] : WEBHOOK_DEFAULT_LIMITS[k];
    return {
      enabled: !!(body && body.enabled === true), limits,
      hooks: body && Array.isArray(body.hooks) ? body.hooks.map(webhookHook).filter(Boolean) : [],
    };
  }
  /**
   * What the page shows once after a create or a rotate: the address to give the service (this page's origin + the
   * path) and, for a GitHub hook, the secret for its "Secret" field. null: the answer had none.
   */
  function webhookSecret(body, origin) {
    const hook = body && webhookHook(body.hook);
    if (!hook || typeof body.path !== "string" || !body.path.startsWith(`/hook/${hook.id}`) || typeof body.secret !== "string") return null;
    return { id: hook.id, kind: hook.kind, url: `${origin}${body.path}`, secret: hook.kind === "github" ? body.secret : "" };
  }
  /** A hook's address as the list shows it: a GitHub hook's in full, a generic hook's without its secret. */
  const webhookAddress = (origin, h) => (h.kind === "github" ? `${origin}/hook/${h.id}` : `${origin}/hook/${h.id}/…`);
  /**
   * A session as the tab names it (the hook's card and the session picker alike): its title on one line, or, while it has
   * none (the server's "(untitled)" counts as none: rawTitle), the "new session" text and its number.
   */
  const webhookSessionName = (title, id) => api.rawTitle(title) || `${t("session.new")} #${id}`;
  /**
   * A GitHub hook's event filter as typed ("push, pull_request.opened" or one a line): the names, lower-cased, without
   * blanks or repeats, in order (the server checks their form: 400 bad_webhook_events). Nothing typed: [] (every event).
   */
  function webhookEvents(text) {
    const out = [];
    for (const part of String(text == null ? "" : text).split(/[\s,]+/)) {
      const e = part.trim().toLowerCase();
      if (e && !out.includes(e)) out.push(e);
    }
    return out;
  }
  /** The filter as the form shows it to edit: "push, issues.opened" ("" for every event). */
  const webhookEventsText = (events) => (Array.isArray(events) ? events.join(", ") : "");
  /**
   * The line under a hook's name: its kind, its session, how many posts it sent and when the last came; a GitHub hook's
   * events (all, or only the listed ones) and how many posts its filter left out since the server started. `session`
   * false (Stage 5.6l: the session's own incoming sheet, which names it already): without the session part.
   */
  function webhookMeta(h, when, session = true) {
    const posts = h.count ? t("hook.posts", { count: h.count, when }) : t("hook.noPosts");
    const parts = [t(h.kind === "github" ? "hook.kindGithub" : "hook.kindGeneric")];
    if (session) parts.push(h.sessionGone ? t("hook.sessionGone") : t("hook.session", { title: webhookSessionName(h.sessionTitle, h.session) }));
    parts.push(posts);
    if (h.kind === "github") {
      const events = Array.isArray(h.events) ? h.events : [];
      parts.push(events.length ? t("hook.eventsOnly", { list: webhookEventsText(events) }) : t("hook.eventsAll"));
      if (h.ignored > 0) parts.push(t("hook.ignored", { count: h.ignored }));
    }
    return parts.join(" · ");
  }
  Object.assign(api, { webhookView, webhookSecret, webhookAddress, webhookSessionName, webhookMeta, webhookEvents, webhookEventsText });
})(typeof window !== "undefined" ? window : globalThis);
