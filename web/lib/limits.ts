// Waiting out provider limits (Stage 3.9u, D179; pi-pocket 0.21.0 / 0.24.0): what a session's waiting line says, from
// its state's `limit` (src/features/limits.ts: numbers and fixed words only), the setting's choices
// (the error codes of Retry now and the setting read their err.<code> texts, Stage 5.8l), and the lines of "Limits seen lately" (Stage 3.9u2). public/app.d/limits.js draws them.
import type { LibRoot } from "./core";
import { fmtElapsed } from "./core-tools";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);

/**
 * The waiting line's words by the wait's `what` (src/limit-gate.ts LimitWhat; Stage 6.0b, D329: a restart, server
 * errors, a timeout, a conflict, and this conversation alone besides usage, rate and overload). Another: rate.
 */
export const LIMIT_WAIT_KEYS: Record<string, any> = { usage: "limits.waitUsage", rate: "limits.waitRate", overload: "limits.waitOverload", restart: "limits.waitRestart", server: "limits.waitServer", timeout: "limits.waitTimeout", conflict: "limits.waitConflict", request: "limits.waitRequest" };
const limitWaitKey = (what: any) => (typeof what === "string" && Object.prototype.hasOwnProperty.call(LIMIT_WAIT_KEYS, what) ? LIMIT_WAIT_KEYS[what] : "limits.waitRate");

/** The "Wait for a limit" choices: [hours, label] (0: Off). */
export const LIMIT_CHOICES = [0, 1, 6, 12, 24];
export const limitChoices = () => LIMIT_CHOICES.map((h) => [h, h === 0 ? t("limits.off") : t("limits.hours", { count: h })]);

/** A local clock time ("14:05"), with the date when it is not today. */
export function limitTime(at: any, now: any) {
  const d = new Date(at), n = new Date(now);
  const p2 = (x: any) => String(x).padStart(2, "0");
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return d.toDateString() === n.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

/**
 * What the waiting line says at local time `now` for a state's `limit` (`off`: local minus server ms, measured when
 * it came): `what` (the wait, in words), `next` (when it tries again), `retryIn` (seconds until Retry now may be
 * pressed again, 0: it may), `probing` (a request is out now). null without a usable limit.
 */
export function limitLine(limit: any, now: any, off: any) {
  if (!limit || typeof limit !== "object" || !Number.isFinite(limit.until)) return null;
  const name = typeof limit.name === "string" && limit.name ? limit.name.slice(0, 60) : "?";
  const key = limitWaitKey(limit.what);
  const shift = Number.isFinite(off) ? off : 0;
  const until = limit.until + shift, left = until - now;
  const probing = limit.probing === true;
  const next = probing ? t("limits.probing") : left <= 1000 ? t("limits.nextSoon") : t("limits.next", { time: limitTime(until, now), left: fmtElapsed(left) });
  const retryAt = Number.isFinite(limit.retryAt) ? limit.retryAt + shift : 0;
  return { what: t(key, { name }), next, retryIn: Math.max(0, Math.ceil((retryAt - now) / 1000)), probing };
}

/** The notice of a long wait (`event: limit`): the session's title (or its id) and when it tries again. */
export function limitNotice(ev: any, title: any, now: any) {
  if (!ev || typeof ev !== "object" || !Number.isFinite(ev.until)) return "";
  const name = typeof ev.name === "string" && ev.name ? ev.name.slice(0, 60) : "?";
  return t("limits.notice", { title: String(title || ev.id || "").slice(0, 80), what: limitLine({ ...ev, retryAt: 0 }, now, 0)!.what, time: limitTime(ev.until, now), name });
}

/**
 * (Stage 3.9u2, D188) One line of "Limits seen lately" (GET /api/limits/seen `seen[i]`; numbers, header names and
 * piayn's fixed words only): when, provider/model, the status, what the gate decided, and whether it was simulated.
 * `off`: local minus server ms. "" without a usable entry.
 */
export function limitSeenLine(o: any, now: any, off: any) {
  if (!o || typeof o !== "object" || !Number.isFinite(o.at)) return "";
  const shift = Number.isFinite(off) ? off : 0;
  const who = `${String(o.provider || "?").slice(0, 60)}/${String(o.modelId || "?").slice(0, 80)}`;
  const status = Number.isFinite(o.status) ? `HTTP ${o.status}` : t("limits.seenNoStatus");
  const decision = o.decision === "wait" && Number.isFinite(o.until)
    ? t("limits.seenWait", { time: limitTime(o.until + shift, now) })
    : t("limits.seenFail", { why: String(o.why || "").slice(0, 200) });
  const parts = [limitTime(o.at + shift, now), who, status, decision];
  if (typeof o.simulated === "string") parts.push(t("limits.seenSim"));
  return parts.join(" · ");
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { LIMIT_CHOICES, LIMIT_WAIT_KEYS, limitChoices, limitTime, limitLine, limitNotice, limitSeenLine });
}
