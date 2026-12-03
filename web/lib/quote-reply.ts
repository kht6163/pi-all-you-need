// ---- quote reply (Stage 4.1h, D196; after pi-pocket (MIT) 0.27.0 #204 50ee710 web/quote-text.js): a reply to a passage
// of an answer goes out with the passage first, as Markdown quote lines ("> …"), a blank line, then the words typed.
// The transcript splits such a message again to show the passage as a quote block (app.d/quote-reply.js). Stage 5.0t
// (#16, D270; after pi-pocket (MIT) ab058457 "Separate"): several passages, each its own quote block, a blank line
// between, in order (withQuotes / splitQuotes); the waiting ones kept per session in localStorage piayn.quotes.<id>.
// Stage 5.6n (D296): one model for both places a quote waits: the list helpers take `keyOf` for a list of other items
// (PiP's quotes {sid, title, text}, lib.d/pip.js pipQuoteKey) under the same rules (QUOTES_MAX, once each, the sent
// ones leave only while they are still the first).
export function install(root: any): void {
  const api = root.PiaynLib;
  /** The most of a passage that goes into a message (characters; a longer one is cut and ends with "…"). */
  const QUOTE_MAX = 1500;
  /** (Stage 5.0t) The most passages waiting for one message. */
  const QUOTES_MAX = 10;
  /** A passage trimmed, line ends normalized, cut at QUOTE_MAX characters (with "…"); cutting it again changes nothing. */
  function quoteCut(passage: any) {
    const text = String(passage || "").trim().replace(/\r\n?/g, "\n");
    return text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX).trimEnd()}…` : text;
  }
  /** A passage as quote lines ("> …"; an empty line ">"), line ends normalized, cut at QUOTE_MAX characters. */
  function quoteLines(passage: any) {
    return quoteCut(passage).split("\n").map((line) => (line === "" ? ">" : `> ${line}`)).join("\n");
  }
  /** (Stage 5.0t) The message to send: each passage as its own quote, in order, a blank line after each, then the
   * reply (blank passages left out; none: the reply as it is). */
  function withQuotes(passages: any, reply: any) {
    const ps = (Array.isArray(passages) ? passages : []).map((p) => String(p || "").trim()).filter(Boolean), r = String(reply || "");
    return ps.length ? [...ps.map(quoteLines), r].join("\n\n").trimEnd() : r;
  }
  /** The message to send: the quoted passage, a blank line, then the reply (no passage: the reply as it is). */
  function withQuote(passage: any, reply: any) {
    return withQuotes([passage], reply);
  }
  /** (Stage 5.0t) A message that starts with quote lines, split into its passages (each run of "> " lines one, runs
   * apart by blank lines) and the rest ({ passages, rest }); null when it starts with none. Linear: one pass. */
  function splitQuotes(text: any) {
    const s = String(text || "");
    if (!s.startsWith(">")) return null;
    const lines = s.split("\n"), passages = [];
    let i = 0;
    for (;;) {
      const from = i;
      while (i < lines.length && lines[i].startsWith(">")) i++;
      passages.push(lines.slice(from, i).map((line) => line.replace(/^> ?/, "")).join("\n"));
      let j = i;
      while (j < lines.length && lines[j] === "") j++;
      if (j < lines.length && lines[j].startsWith(">")) { i = j; continue; }
      return { passages, rest: lines.slice(j).join("\n") };
    }
  }
  /** A text that would run as a command or expand as a template / skill if it started the message ("/name …", "!…"):
   * a quote in front would stop that, so it is not sent with one. "/usr/bin/x" is a message. */
  const quoteBlocks = (text: any) => /^\s*(?:!|\/[A-Za-z0-9:._-]+(?:\s|$))/.test(String(text || ""));
  /** (Stage 5.0t) The localStorage key of a session's waiting passages. */
  const quotesKey = (sid: any) => `piayn.quotes.${sid}`;
  /**
   * A list as kept: strings only, each cut (quoteCut), blank and repeated ones left out, at most QUOTES_MAX. `keyOf`
   * (Stage 5.6n): a list of items made by their caller, each kept as it is, its key what counts as the same ("": not one).
   */
  function cleanQuotes(list: any, keyOf?: any) {
    const out = [], seen = new Set();
    for (const p of Array.isArray(list) ? list : []) {
      const v = keyOf ? p : typeof p === "string" ? quoteCut(p) : "";
      const k = keyOf ? (p ? keyOf(p) : "") : v;
      if (k && !seen.has(k) && out.length < QUOTES_MAX) { seen.add(k); out.push(v); }
    }
    return out;
  }
  /** Session `sid`'s waiting passages from `storage` ([] when none, unreadable or broken). */
  function readQuotes(storage: any, sid: any) {
    try { return cleanQuotes(JSON.parse((storage && storage.getItem(quotesKey(sid))) || "[]")); } catch { return []; }
  }
  /** Stores them (an empty list removes the key). false: storage refused it. */
  function writeQuotes(storage: any, sid: any, list: any) {
    try {
      if (!storage) return false;
      const c = cleanQuotes(list);
      if (c.length) storage.setItem(quotesKey(sid), JSON.stringify(c)); else storage.removeItem(quotesKey(sid));
      return true;
    } catch { return false; }
  }
  /** One more passage at the end: { list, why } — why "same" (already there: the list as it was), "full" (QUOTES_MAX
   * there already), "empty" (blank), or "" (added). `keyOf`: as cleanQuotes (the passage an item). */
  function addQuote(list: any, passage: any, keyOf: any) {
    const key = keyOf || ((p: any) => p);
    const now = cleanQuotes(list, keyOf), c = keyOf ? passage : quoteCut(passage), k = c ? key(c) : "";
    if (!k) return { list: now, why: "empty" };
    if (now.some((p) => key(p) === k)) return { list: now, why: "same" };
    if (now.length >= QUOTES_MAX) return { list: now, why: "full" };
    return { list: [...now, c], why: "" };
  }
  /** After a send that carried `sent`: what stays of `now` — the sent ones go only when they are still its first ones
   * (one added meanwhile stays; a list changed otherwise is left as it is). `keyOf`: as cleanQuotes. */
  function quotesAfterSend(now: any, sent: any, keyOf: any) {
    const key = keyOf || ((p: any) => p);
    const n = cleanQuotes(now, keyOf), s = cleanQuotes(sent, keyOf);
    return s.length <= n.length && s.every((p, i) => key(n[i]) === key(p)) ? n.slice(s.length) : n;
  }
  Object.assign(api, { QUOTE_MAX, QUOTES_MAX, quoteCut, quoteLines, withQuote, withQuotes, splitQuotes, quoteBlocks, quotesKey, cleanQuotes, readQuotes, writeQuotes, addQuote, quotesAfterSend });
}
