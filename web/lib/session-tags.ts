// Session tags (Stage 3.8h, D151; after pi-pocket 0.20.0's session-tags extension, MIT): the tag rule in the browser
// (the server's src/session-tags.ts normalizeTags, so a bad tag is said before a request), a typed list read into tags,
// the list filter (every chosen tag), the tags the lists hold, the tab's filter in sessionStorage, and the search words.
// The page part is public/app.d/session-tags.js.
import { registerSessionWords } from "./core-sessions";
/** The server's MAX_TAGS / MAX_TAG_CHARS / TAG_RULE (src/session-tags.ts). */
export const TAG_MAX = 10, TAG_MAX_CHARS = 32;
const TAG_RULE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\-/+:]*$/u;
/** One tag as stored (trimmed, lower case), or null when the server would refuse it. */
export function tagName(raw: any) {
  const name = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return name && [...name].length <= TAG_MAX_CHARS && TAG_RULE.test(name) ? name : null;
}
/**
 * The tags `list` (names) and the names typed in `text` (split on spaces, commas and new lines) make together:
 * {tags} (each once, sorted, as the server stores them) or {error: "bad" | "many", name?} (the first bad name).
 */
export function tagList(list: any, text: any) {
  const names = [...(Array.isArray(list) ? list : []), ...String(text ?? "").split(/[\s,，、]+/).filter(Boolean)];
  const out = new Set<string>();
  for (const n of names) {
    const t = tagName(n);
    if (!t) return { error: "bad", name: String(n).slice(0, 40) };
    out.add(t);
  }
  if (out.size > TAG_MAX) return { error: "many" };
  return { tags: [...out].sort() };
}
/** A row's tags (strings only), [] when none. */
export const rowTags = (s: any) => (s && Array.isArray(s.tags) ? s.tags.filter((x: any) => typeof x === "string" && x) : []);
/** Whether session `s` has every tag of `filter` (an empty filter keeps every session). */
export function hasTags(s: any, filter: any) {
  const have = rowTags(s);
  return (Array.isArray(filter) ? filter : []).every((t) => have.includes(t));
}
/** Every tag the rows of `lists` (arrays of rows) have, each once, sorted. */
export function knownTags(lists: any) {
  const out = new Set<string>();
  for (const l of Array.isArray(lists) ? lists : []) for (const s of Array.isArray(l) ? l : []) for (const t of rowTags(s)) out.add(t);
  return [...out].sort();
}
/** `filter` with `tag` added (at the end) or, when it is in it, taken out; at most TAG_MAX. */
export function toggleTag(filter: any, tag: any) {
  const f = Array.isArray(filter) ? filter.filter((x) => typeof x === "string") : [];
  if (f.includes(tag)) return f.filter((x) => x !== tag);
  return f.length >= TAG_MAX ? f : [...f, tag];
}
const FILTER_KEY = "piayn.tagFilter";
/** The tab's filter (sessionStorage piayn.tagFilter: kept until the tab closes); [] when none or unreadable. */
export function readTagFilter(storage: any) {
  try {
    const v = JSON.parse((storage && storage.getItem(FILTER_KEY)) || "[]");
    if (!Array.isArray(v)) return [];
    return [...new Set(v.map(tagName).filter(Boolean) as string[])].slice(0, TAG_MAX);
  } catch { return []; }
}
/** Saves the filter ([]: removed); false when the storage refused. */
export function writeTagFilter(storage: any, filter: any) {
  try {
    if (!storage) return false;
    if (Array.isArray(filter) && filter.length) storage.setItem(FILTER_KEY, JSON.stringify(filter)); else storage.removeItem(FILTER_KEY);
    return true;
  } catch { return false; }
}
// the list's search and the launcher find a session by its tags (rows carry them only while the switch is on)

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSessionWords((s: any) => rowTags(s).join(" "));
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { TAG_MAX, TAG_MAX_CHARS, tagName, tagList, rowTags, hasTags, knownTags, toggleTag, readTagFilter, writeTagFilter });
}
