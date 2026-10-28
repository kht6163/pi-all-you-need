"use strict";
// Waiting out provider limits (Stage 3.9u, D179; pi-pocket 0.21.0 / 0.24.0): what a session's waiting line says, from
// its state's `limit` (src/features/limits.ts: numbers and fixed words only), the error codes of Retry now and the
// setting, and the setting's choices. public/app.d/limits.js draws them.
(function (root) {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key, params) => (I18N() ? I18N().t(key, params) : key);
  api.registerErrors({ limit_none: "err.limit_none", limit_soon: "err.limit_soon", bad_limit_hours: "err.bad_limit_hours" });

  /** The "Wait for a limit" choices: [hours, label] (0: Off). */
  const LIMIT_CHOICES = [0, 1, 6, 12, 24];
  const limitChoices = () => LIMIT_CHOICES.map((h) => [h, h === 0 ? t("limits.off") : t("limits.hours", { count: h })]);

  /** A local clock time ("14:05"), with the date when it is not today. */
  function limitTime(at, now) {
    const d = new Date(at), n = new Date(now);
    const p2 = (x) => String(x).padStart(2, "0");
    const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    return d.toDateString() === n.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  /**
   * What the waiting line says at local time `now` for a state's `limit` (`off`: local minus server ms, measured when
   * it came): `what` (the wait, in words), `next` (when it tries again), `retryIn` (seconds until Retry now may be
   * pressed again, 0: it may), `probing` (a request is out now). null without a usable limit.
   */
  function limitLine(limit, now, off) {
    if (!limit || typeof limit !== "object" || !Number.isFinite(limit.until)) return null;
    const name = typeof limit.name === "string" && limit.name ? limit.name.slice(0, 60) : "?";
    const key = limit.what === "usage" ? "limits.waitUsage" : limit.what === "overload" ? "limits.waitOverload" : "limits.waitRate";
    const shift = Number.isFinite(off) ? off : 0;
    const until = limit.until + shift, left = until - now;
    const probing = limit.probing === true;
    const next = probing ? t("limits.probing") : left <= 1000 ? t("limits.nextSoon") : t("limits.next", { time: limitTime(until, now), left: api.fmtElapsed(left) });
    const retryAt = Number.isFinite(limit.retryAt) ? limit.retryAt + shift : 0;
    return { what: t(key, { name }), next, retryIn: Math.max(0, Math.ceil((retryAt - now) / 1000)), probing };
  }

  /** The notice of a long wait (`event: limit`): the session's title (or its id) and when it tries again. */
  function limitNotice(ev, title, now) {
    if (!ev || typeof ev !== "object" || !Number.isFinite(ev.until)) return "";
    const name = typeof ev.name === "string" && ev.name ? ev.name.slice(0, 60) : "?";
    return t("limits.notice", { title: String(title || ev.id || "").slice(0, 80), what: limitLine({ ...ev, retryAt: 0 }, now, 0).what, time: limitTime(ev.until, now), name });
  }

  Object.assign(api, { LIMIT_CHOICES, limitChoices, limitTime, limitLine, limitNotice });
})(typeof window !== "undefined" ? window : globalThis);
