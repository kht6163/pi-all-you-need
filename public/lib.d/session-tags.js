"use strict";
// Session tags (Stage 3.8h, D151; after pi-pocket 0.20.0's session-tags extension, MIT): the tag rule in the browser
// (the server's src/session-tags.ts normalizeTags, so a bad tag is said before a request), a typed list read into tags,
// the list filter (every chosen tag), the tags the lists hold, the tab's filter in sessionStorage, and the search words.
// The page part is public/app.d/session-tags.js.
(function (root) {
  const api = root.PiaynLib;
  /** The server's MAX_TAGS / MAX_TAG_CHARS / TAG_RULE (src/session-tags.ts). */
  const TAG_MAX = 10, TAG_MAX_CHARS = 32;
  const TAG_RULE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\-/+:]*$/u;
  /** One tag as stored (trimmed, lower case), or null when the server would refuse it. */
  function tagName(raw) {
    const name = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return name && [...name].length <= TAG_MAX_CHARS && TAG_RULE.test(name) ? name : null;
  }
  /**
   * The tags `list` (names) and the names typed in `text` (split on spaces, commas and new lines) make together:
   * {tags} (each once, sorted, as the server stores them) or {error: "bad" | "many", name?} (the first bad name).
   */
  function tagList(list, text) {
    const names = [...(Array.isArray(list) ? list : []), ...String(text ?? "").split(/[\s,，、]+/).filter(Boolean)];
    const out = new Set();
    for (const n of names) {
      const t = tagName(n);
      if (!t) return { error: "bad", name: String(n).slice(0, 40) };
      out.add(t);
    }
    if (out.size > TAG_MAX) return { error: "many" };
    return { tags: [...out].sort() };
  }
  /** A row's tags (strings only), [] when none. */
  const rowTags = (s) => (s && Array.isArray(s.tags) ? s.tags.filter((x) => typeof x === "string" && x) : []);
  /** Whether session `s` has every tag of `filter` (an empty filter keeps every session). */
  function hasTags(s, filter) {
    const have = rowTags(s);
    return (Array.isArray(filter) ? filter : []).every((t) => have.includes(t));
  }
  /** Every tag the rows of `lists` (arrays of rows) have, each once, sorted. */
  function knownTags(lists) {
    const out = new Set();
    for (const l of Array.isArray(lists) ? lists : []) for (const s of Array.isArray(l) ? l : []) for (const t of rowTags(s)) out.add(t);
    return [...out].sort();
  }
  /** `filter` with `tag` added (at the end) or, when it is in it, taken out; at most TAG_MAX. */
  function toggleTag(filter, tag) {
    const f = Array.isArray(filter) ? filter.filter((x) => typeof x === "string") : [];
    if (f.includes(tag)) return f.filter((x) => x !== tag);
    return f.length >= TAG_MAX ? f : [...f, tag];
  }
  const FILTER_KEY = "piayn.tagFilter";
  /** The tab's filter (sessionStorage piayn.tagFilter: kept until the tab closes); [] when none or unreadable. */
  function readTagFilter(storage) {
    try {
      const v = JSON.parse((storage && storage.getItem(FILTER_KEY)) || "[]");
      if (!Array.isArray(v)) return [];
      return [...new Set(v.map(tagName).filter(Boolean))].slice(0, TAG_MAX);
    } catch { return []; }
  }
  /** Saves the filter ([]: removed); false when the storage refused. */
  function writeTagFilter(storage, filter) {
    try {
      if (!storage) return false;
      if (Array.isArray(filter) && filter.length) storage.setItem(FILTER_KEY, JSON.stringify(filter)); else storage.removeItem(FILTER_KEY);
      return true;
    } catch { return false; }
  }
  // the list's search and the launcher find a session by its tags (rows carry them only while the switch is on)
  api.registerSessionWords((s) => rowTags(s).join(" "));
  api.registerErrors({ session_tags_off: "err.session_tags_off", bad_tags: "err.bad_tags", tag_secret: "err.tag_secret", tags_not_here: "err.tags_not_here" });
  Object.assign(api, { TAG_MAX, TAG_MAX_CHARS, tagName, tagList, rowTags, hasTags, knownTags, toggleTag, readTagFilter, writeTagFilter });
})(typeof window !== "undefined" ? window : globalThis);
