// A comment's target, checked on the server (Stage 4.0c, D189; spec §8 "checks"): the same rules as the app's
// public/lib.d/design.js checkDesignMessage, since a target comes from the page (the inspector) through the app.
// Only the known fields are read, into a new object: kind one of five; id 1–100 of [A-Za-z0-9_.:-] (every kind but
// selector); selector at most 300 characters (a selector's only), no control character; tag a lower-case tag name;
// text cut at 200 with control characters taken out; at {x, y} finite numbers clamped into 0–1 (the pin's place in
// the element's box). Anything else: undefined (400 bad_target).
import type { CommentTarget } from "./store.ts";

export const TARGET_KINDS = ["pid", "node", "edge", "block", "selector"] as const;
const ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const TAG = /^[a-z][a-z0-9-]{0,30}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const unit = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : undefined);

export function checkTarget(t: unknown): CommentTarget | undefined {
  if (!t || typeof t !== "object" || Array.isArray(t)) return undefined;
  const o = t as Record<string, unknown>;
  const kind = o.kind;
  if (typeof kind !== "string" || !(TARGET_KINDS as readonly string[]).includes(kind)) return undefined;
  if (typeof o.tag !== "string" || !TAG.test(o.tag)) return undefined;
  const at = o.at && typeof o.at === "object" ? (o.at as Record<string, unknown>) : undefined;
  const x = unit(at?.x), y = unit(at?.y);
  if (x === undefined || y === undefined) return undefined;
  const text = typeof o.text === "string" ? o.text.replace(CONTROL, " ").slice(0, 200) : "";
  const out: CommentTarget = { kind: kind as CommentTarget["kind"], tag: o.tag, text, at: { x, y } };
  if (kind === "selector") {
    if (typeof o.selector !== "string" || !o.selector || o.selector.length > 300 || /[\u0000-\u001f\u007f]/.test(o.selector)) return undefined;
    out.selector = o.selector;
  } else {
    if (typeof o.id !== "string" || !ID.test(o.id)) return undefined;
    out.id = o.id;
  }
  return out;
}
