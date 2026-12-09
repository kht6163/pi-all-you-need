// (Stage 8.8w2, D432) What the first screen takes of spend.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of spend.ts (a chunk takes a module whole); spend.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerCommand } from "./core-composer";
import { registerSettingsTab } from "./core-models";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const I18N = () => root.PiaynI18n;

/** The ranges (days: 1 today, 7, 30, 0 everything kept) and groupings GET /api/spend takes, in the tab's order. */
export const SPEND_RANGES = [1, 7, 30, 0];
export const SPEND_GROUPS = ["model", "session", "project"];
export const n0 = (x: any) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);
/** A full count in the active locale ("1,234,567"). */
export const spendCount = (n: any) => (I18N() ? I18N().number(n0(n)) : String(n0(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
/** The share of `n` in `max` as a bar bucket of 5 (0..100; at least 5 when n > 0), for `data-pct` (CSP: no inline style). */
export function pctBucket(n: any, max: any) {
  const v = n0(n), m = n0(max);
  if (!v || !m) return 0;
  return Math.min(100, Math.max(5, Math.round((v / m) * 20) * 5));
}
/** A session id that may become a link (`#<id>`): the app's ids are digits. */
export const sessionLinkId = (id: any) => (typeof id === "string" && /^\d{1,20}$/.test(id) ? id : "");

// ---- token limits (Stage 3.4i) ----
/** The largest limit the server takes (src/spend.ts MAX_LIMIT). */
export const SPEND_MAX_LIMIT = 1e12;
const MULT: Record<string, any> = { "": 1, k: 1e3, m: 1e6, b: 1e9 };
/**
 * A typed token limit: "2m", "1.5M", "500k", "1,500,000", "2 000 000" -> a whole number of tokens 1..1e12, else null
 * (also for "0", "-5", "2x", "1e9").
 */
export function parseTokenLimit(text: any) {
  const s = String(text ?? "").trim().toLowerCase().replace(/[\s,_']/g, "");
  const m = /^(\d+(?:\.\d+)?)([kmb]?)$/.exec(s);
  if (!m || s.length > 20) return null;
  const n = Math.round(Number(m[1]) * MULT[m[2]]);
  return Number.isSafeInteger(n) && n >= 1 && n <= SPEND_MAX_LIMIT ? n : null;
}
/** "ok" below 80 %, "warn" from 80 %, "over" at the limit; "none" without a limit. */
export function limitState(used: any, limit: any) {
  const u = n0(used), l = n0(limit);
  if (!l) return "none";
  if (u >= l) return "over";
  return u >= 0.8 * l ? "warn" : "ok";
}
/**
 * The session state's `spend` ({used?, limit?, of?, daily?: {used, limit}}, src/features/spend.ts) as the header chip
 * shows it: the fuller of the two limits {scope: "session" | "daily", used, limit, of?, level (limitState), pct}, or null.
 */
export function spendLimitView(sp: any) {
  if (!sp || typeof sp !== "object") return null;
  const all = [];
  if (n0(sp.limit)) all.push({ scope: "session", used: n0(sp.used), limit: n0(sp.limit), ...(typeof sp.of === "string" && /^\d{1,20}$/.test(sp.of) ? { of: sp.of } : {}) });
  if (sp.daily && typeof sp.daily === "object" && n0(sp.daily.limit)) all.push({ scope: "daily", used: n0(sp.daily.used), limit: n0(sp.daily.limit) });
  if (!all.length) return null;
  const v = all.reduce((a, b) => (b.used / b.limit > a.used / a.limit ? b : a));
  return { ...v, level: limitState(v.used, v.limit), pct: pctBucket(Math.min(v.used, v.limit), v.limit) };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("spend");
  registerCommand({ name: "spend", args: true, session: true }); // its runner: command("spend", …) in web/features/spend/index.ts (the Usage dialog; "<tokens>" / "off": the session's limit, Stage 3.4i)
}

/** (Stage 8.8w2) index.ts's install: the registrations (spend.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
