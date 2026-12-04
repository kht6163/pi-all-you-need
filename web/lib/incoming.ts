// Incoming automation (Stage 5.6l, D295; review R7 G7): what can send one session a message by itself — its scheduled
// messages, its PR watches and the webhooks that post to it — read for the session ⋯ menu's sheet
// (public/app.d/incoming.js). Read only: each is changed where it lives (the schedules sheet, the PR watch dialog,
// Settings > Webhooks). incomingView gathers the three from what the page has: the session's state (/state or the open
// one's), GET /api/webhooks and GET /api/extensions.
import type { LibRoot } from "./core";
import { scheduleWhen } from "./core-composer";
import { prWatchViews } from "./pr-watch";
import { webhookMeta, webhookView } from "./webhooks";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
/** The most scheduled messages the sheet lists (the rest: "N more", in the schedules sheet). */
export const INCOMING_MAX = 5;
/** A message's text on one line, at most `max` characters (the sheet shows a glance; the schedules sheet the whole). */
function oneLine(s: any, max: any) {
  const x = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return x.length > max ? `${x.slice(0, max - 1)}…` : x;
}
/** A switch's state in GET /api/extensions' body: true / false, null when it is not known (no body, no such row). */
function switchOn(body: any, id: any) {
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((e: any) => e && e.id === id) : null;
  return row && typeof row.on === "boolean" ? row.on : null;
}
/**
 * What the sheet shows of session `sid` (a string): {schedules, prw, hooks}.
 * - schedules {items, more}: at most INCOMING_MAX of the state's schedules, in its order (soonest first), each {id,
 *   when (the next time and how it repeats, in `lang`), text (one line), paused, skipped}; more: how many are left out.
 * - prw {mode, items}: mode "sub" (a subagent or team member: its parent watches; no items), "wait" (the switches not
 *   answered yet: neither on nor off, Stage 5.9g, D325), "off" (the switch is off: the watches wait), "list" or "none";
 *   items: lib.d/pr-watch.js prWatchViews of the state.
 * - hooks {mode, items}: mode "loading" (`hooks` undefined), "failed" (null), "off" (the webhooks switch is off: the
 *   addresses answer 404; items still listed), "list" or "none"; items: the hooks whose session is `sid`, each {id,
 *   name, kind, meta (webhookMeta without the session part)}.
 * `state`: the session's state (null: not known, nothing listed); `hooks`: GET /api/webhooks' body; `switches`: GET
 * /api/extensions' body (undefined: not answered yet; null: its GET failed - like a body without the row, not "off":
 * the PR watch dialog reads its own).
 */
export function incomingView({ state, hooks, switches, sid, lang, when }: any) {
  const st = state && typeof state === "object" ? state : {};
  const list = Array.isArray(st.schedules) ? st.schedules.filter((s: any) => s && (typeof s.id === "string" || typeof s.id === "number") && Number.isFinite(Number(s.next))) : [];
  const schedules = {
    items: list.slice(0, INCOMING_MAX).map((s: any) => {
      const w = scheduleWhen(s, lang);
      return {
        id: String(s.id), text: oneLine(s.text, 160), paused: s.paused === true, skipped: !!w.skipped,
        when: w.repeat ? t("sched.whenRepeat", { repeat: t(w.repeat.key, w.repeat.params), next: w.next }) : t("sched.whenOnce", { next: w.next }),
      };
    }),
    more: Math.max(0, list.length - INCOMING_MAX),
  };
  const sub = !!(st.prWatchRefused || st.subagentOf);
  const watches = sub ? [] : prWatchViews(st);
  const prw = { mode: sub ? "sub" : switches === undefined ? "wait" : switchOn(switches, "pr-watch") === false ? "off" : watches.length ? "list" : "none", items: watches };
  let hk;
  if (hooks === undefined) hk = { mode: "loading", items: [] };
  else if (hooks === null) hk = { mode: "failed", items: [] };
  else {
    const v = webhookView(hooks);
    const items = v.hooks.filter((h: any) => h.session === String(sid)).map((h: any) => ({ id: h.id, name: h.name, kind: h.kind, meta: webhookMeta(h, typeof when === "function" ? when(h.lastAt) : "", false) }));
    hk = { mode: !v.enabled ? "off" : items.length ? "list" : "none", items };
  }
  return { schedules, prw, hooks: hk };
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { INCOMING_MAX, incomingView });
}
