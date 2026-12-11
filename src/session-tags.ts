/**
 * Session tags (Stage 3.8h, D151; after pi-pocket 0.20.0's session-tags extension, MIT): shared labels on sessions,
 * shown as chips on their sidebar rows, matched by the list's search and the launcher, and used to filter the list
 * (public/app.d/session-tags.js). This module holds the rule and the switch; the route is src/features/session-tags.ts.
 *
 * - Stored on the session's meta (SessionMeta.tags, src/agent.ts): durable, kept across restarts, copied by a fork or a
 *   resend (branchSession: a branch of the same work stays in the same filtered list), not by a subagent or a team
 *   member (they start their own meta). A session with no tags has no field.
 * - The rule (normalizeTags; lib.d/session-tags.js tagRule is the same, for the browser): each tag trimmed and lower
 *   cased, 1 to MAX_TAG_CHARS characters (code points), starting with a letter or a digit, then letters, marks, digits
 *   and `- _ . / + :` only (no spaces, commas or control characters: a typed list splits on them); duplicates
 *   dropped; at most MAX_TAGS; sorted. A tag that holds a known secret is refused (tag_secret): nothing secret is stored.
 * - The switch "session-tags" (order 43, off by default): while it is off the list rows carry no `tags` (Agent.rowTags),
 *   the route answers 409 session_tags_off and the browser shows nothing of it; stored tags stay.
 * Nothing here imports src/agent.ts or src/server.ts (they import this).
 */
import { containsKnownSecret, maskAll } from "./mask.ts";
import { registerExtension } from "./features/extensions.ts";
import { Refusal, refuse } from "./refusal.ts";

/** The switch (Settings > Extensions; off by default, as pi-pocket's). */
export const SESSION_TAGS_EXTENSION = "session-tags";
registerExtension(SESSION_TAGS_EXTENSION, { order: 43, default: false });

/** The most tags one session has. */
export const MAX_TAGS = 10;
/** The most characters (code points) of one tag. */
export const MAX_TAG_CHARS = 32;
/** One tag as stored (after trim and lower case). */
export const TAG_RULE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\-/+:]*$/u;

/** A refused tag list: code bad_tags (not a list, too many, a bad tag) or tag_secret; params for the message. */
export class TagsInvalid extends Refusal {
  static override status = 400;
  static override mask = "none" as const;
  declare readonly code: "bad_tags" | "tag_secret";
}

/**
 * The stored form of `raw` (a list of names): trimmed, lower cased, checked, each once, sorted. Throws TagsInvalid. An
 * empty list is fine (the session's tags are removed).
 */
export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw refuse(TagsInvalid, "bad_tags", "tags must be a list of names");
  // (a list longer than twice the limit is refused before anything is looked at: it cannot be 10 tags with repeats)
  if (raw.length > MAX_TAGS * 2) throw refuse(TagsInvalid, "bad_tags", `a session has ${MAX_TAGS} tags at most`, { params: { max: MAX_TAGS } });
  const out = new Set<string>();
  for (const item of raw) {
    const name = typeof item === "string" ? item.trim().toLowerCase() : "";
    if (!name || [...name].length > MAX_TAG_CHARS || !TAG_RULE.test(name)) {
      throw refuse(TagsInvalid, "bad_tags", `a tag is 1 to ${MAX_TAG_CHARS} letters, digits or - _ . / + :, starting with a letter or a digit`, { params: { max: MAX_TAG_CHARS } });
    }
    if (containsKnownSecret(name) || maskAll(name) !== name) throw refuse(TagsInvalid, "tag_secret", "a tag cannot hold a secret");
    out.add(name);
  }
  if (out.size > MAX_TAGS) throw refuse(TagsInvalid, "bad_tags", `a session has ${MAX_TAGS} tags at most`, { params: { max: MAX_TAGS } });
  return [...out].sort();
}

/** The row's tags (display-masked again on the way out, as titles), or nothing: a meta without a list of them. */
export function tagsField(m: any): { tags?: string[] } {
  const t = m?.tags;
  if (!Array.isArray(t)) return {};
  const tags = t.filter((x: unknown): x is string => typeof x === "string" && x !== "").slice(0, MAX_TAGS).map((x) => maskAll(x));
  return tags.length ? { tags } : {};
}
