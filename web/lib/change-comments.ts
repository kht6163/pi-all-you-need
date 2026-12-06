// ---- the line comments on the Changes view's diff (Stage 9.9g, D479-D480; design 9.8 §6.3c-d): what is pure in them.
// The server keeps each comment as it was made — its side ("new": the file now, a context line too; "old": a removed
// line), its line number then and the line's words then (quote) — and never looks at the diff again (D480). The page
// anchors it again on the diff it shows now (anchorComment): the same number on the same side with the same words is
// here; else the line of its side with the same words nearest the old number (within ANCHOR_REACH) is where it moved;
// else it is stale (shown in the file's own group, sent with its words). "Send n comments" sends one message
// (commentsMessage): a head, then per comment `path:line` (a removed line says so; a stale one says it is gone), the
// line in a code fence longer than its longest backtick run (the shell note's rule), the comment's words as they are —
// ordered by path, then line. The message is the person's own: no Markdown of theirs is rewritten. (SR2 S4) What the
// server keeps unfiltered — control characters but tab and line ends, bidi and zero-width marks — goes into the message
// as a visible sign (visibleText: ESC as ␛, U+202E as ⟨U+202E⟩), so a path, a line or a comment cannot hide or reorder
// what the agent reads; the page shows them as text only (textContent). (9.9g-3) The server refuses those characters in a
// quote (400 bad_comment), so a comment is made with the line's visible form (sentQuote: visibleText, cut to the server's
// 1000 code points) and anchorComment compares each drawn line through the same sentQuote — a plain line is itself, so
// a comment kept before keeps anchoring.

export type CommentItem = {
  id: number; path: string; from?: string; side: "new" | "old"; line: number; quote: string; text: string;
  createdAt: number; editedAt?: number; sent?: { at: number; requestId: string };
};
/** A diff line as lib changeHunks gives it (t: ctx | del | add | meta; o, n: its numbers; s: its words). */
export type DiffLine = { t: string; o?: number; n?: number; s: string };
export type Anchor = { at: "here" | "moved"; line: number } | { at: "stale" };
export type MessageWords = { head: (n: number) => string; removed: string; gone: string };

/** How far (lines) a comment's words are looked for around its old number. */
export const ANCHOR_REACH = 200;
/** The message's limit (POST /messages takes at most this many characters). */
export const COMMENTS_MESSAGE_MAX = 200_000;

/** The numbered lines of a file's hunks (lib changeHunks), meta lines and unnumbered hunks left out. */
export function diffLinesOf(hunks: { numbered?: boolean; lines: DiffLine[] }[]): DiffLine[] {
  const out: DiffLine[] = [];
  for (const h of hunks) if (h.numbered) for (const l of h.lines) if (l.t !== "meta") out.push(l);
  return out;
}

/** A line's number on `side` (a removed line is the old side's; a context or added line the new side's), or undefined. */
export function sideLine(l: DiffLine, side: "new" | "old"): number | undefined {
  if (side === "old") return l.t === "del" ? l.o : undefined;
  return l.t !== "del" ? l.n : undefined;
}

/** Where comment `c` stands on the diff's `lines` now. */
export function anchorComment(c: Pick<CommentItem, "side" | "line" | "quote">, lines: DiffLine[]): Anchor {
  let best: number | undefined, far = Infinity;
  for (const l of lines) {
    const n = sideLine(l, c.side);
    if (n === undefined || (l.s !== c.quote && sentQuote(l.s) !== c.quote)) continue;
    if (n === c.line) return { at: "here", line: n };
    const d = Math.abs(n - c.line);
    if (d <= ANCHOR_REACH && (d < far || (d === far && best !== undefined && n < best))) { best = n; far = d; }
  }
  return best === undefined ? { at: "stale" } : { at: "moved", line: best };
}

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** `s` with the characters that would hide or reorder text as visible signs (C0 as its control picture, DEL ␡, the rest
 *  ⟨U+XXXX⟩); tab, LF and CR kept. */
export function visibleText(s: string): string {
  return String(s).replace(INVISIBLE, (ch) => {
    const c = ch.charCodeAt(0);
    if (c < 0x20) return String.fromCharCode(0x2400 + c);
    if (c === 0x7f) return "\u2421";
    return `⟨U+${c.toString(16).toUpperCase().padStart(4, "0")}⟩`;
  });
}

/** The server's quote limit (src/change-comments.ts COMMENT_QUOTE_MAX, code points). */
export const COMMENT_QUOTE_MAX = 1000;
/** A diff line as a comment keeps it (its quote): the visible form (visibleText; tab and CR kept, as the server takes them),
 *  cut to COMMENT_QUOTE_MAX code points with "…" last. The same line gives the same quote each time; a quote is its own. */
export function sentQuote(s: string): string {
  const v = visibleText(s), cps = [...v];
  return cps.length <= COMMENT_QUOTE_MAX ? v : `${cps.slice(0, COMMENT_QUOTE_MAX - 1).join("")}…`;
}

/** A code fence for `s`: backticks, one more than its longest run of them, at least three. */
export function commentFence(s: string): string {
  let top = 0;
  for (const m of String(s).matchAll(/`+/g)) top = Math.max(top, m[0].length);
  return "`".repeat(Math.max(3, top + 1));
}

const lineOf = (c: CommentItem, anchors: Map<number, Anchor>): number => {
  const a = anchors.get(c.id);
  if (!a) return c.line;
  return a.at === "stale" ? Infinity : a.line;
};

/** The comments in the message's order: path, then the line they stand on now (stale ones last in their file), then id. */
export function sortComments(items: CommentItem[], anchors: Map<number, Anchor>): CommentItem[] {
  return [...items].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : lineOf(a, anchors) - lineOf(b, anchors) || a.id - b.id));
}

/** The one message "Send n comments" sends (`anchors`: by id, those whose file's diff was looked at; the others as made). */
export function commentsMessage(items: CommentItem[], anchors: Map<number, Anchor>, words: MessageWords): string {
  const parts = [words.head(items.length)];
  for (const c of sortComments(items, anchors)) {
    const a = anchors.get(c.id);
    const path = visibleText(c.path), quote = visibleText(c.quote).replace(/[\r\n]/g, " ");
    const where = a?.at === "stale" ? `${path} ${words.gone}` : `${path}:${lineOf(c, anchors)}${c.side === "old" ? ` ${words.removed}` : ""}`;
    const fence = commentFence(quote);
    parts.push([where, fence, quote, fence, visibleText(c.text)].join("\n"));
  }
  return parts.join("\n\n");
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { COMMENTS_MESSAGE_MAX, COMMENT_QUOTE_MAX, anchorComment, commentFence, commentsMessage, diffLinesOf, sentQuote, sortComments, visibleText });
}
