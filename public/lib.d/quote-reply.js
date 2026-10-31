// ---- quote reply (Stage 4.1h, D196; after pi-pocket (MIT) 0.27.0 #204 50ee710 web/quote-text.js): a reply to a passage
// of an answer goes out with the passage first, as Markdown quote lines ("> …"), a blank line, then the words typed.
// The transcript splits such a message again to show the passage as a quote block (app.d/quote-reply.js).
"use strict";
(function (root) {
  const api = root.PiaynLib;
  /** The most of a passage that goes into a message (characters; a longer one is cut and ends with "…"). */
  const QUOTE_MAX = 1500;
  /** A passage as quote lines ("> …"; an empty line ">"), line ends normalized, cut at QUOTE_MAX characters. */
  function quoteLines(passage) {
    const text = String(passage || "").trim().replace(/\r\n?/g, "\n");
    const cut = text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX).trimEnd()}…` : text;
    return cut.split("\n").map((line) => (line === "" ? ">" : `> ${line}`)).join("\n");
  }
  /** The message to send: the quoted passage, a blank line, then the reply (no passage: the reply as it is). */
  function withQuote(passage, reply) {
    const p = String(passage || "").trim(), r = String(reply || "");
    return p ? `${quoteLines(p)}\n\n${r}`.trimEnd() : r;
  }
  /** A message that starts with quote lines, split into the passage and the rest ({ passage, rest }); null when it
   * starts with none. Linear: one pass over the lines. */
  function splitQuote(text) {
    const s = String(text || "");
    if (!s.startsWith(">")) return null;
    const lines = s.split("\n");
    let i = 0;
    while (i < lines.length && lines[i].startsWith(">")) i++;
    const passage = lines.slice(0, i).map((line) => line.replace(/^> ?/, "")).join("\n");
    let j = i;
    while (j < lines.length && lines[j] === "") j++;
    return { passage, rest: lines.slice(j).join("\n") };
  }
  /** A text that would run as a command or expand as a template / skill if it started the message ("/name …", "!…"):
   * a quote in front would stop that, so it is not sent with one. "/usr/bin/x" is a message. */
  const quoteBlocks = (text) => /^\s*(?:!|\/[A-Za-z0-9:._-]+(?:\s|$))/.test(String(text || ""));
  Object.assign(api, { QUOTE_MAX, quoteLines, withQuote, splitQuote, quoteBlocks });
})(typeof window !== "undefined" ? window : globalThis);
