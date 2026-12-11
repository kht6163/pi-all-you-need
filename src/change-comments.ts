/**
 * Line comments on the Changes view's diff (Stage 9.9g, D479-D480): the owner's review notes on the session's
 * uncommitted diff, kept in a session document so they follow the owner from device to device (a phone writes them, a
 * desktop sends them). The server only keeps them and marks the ones sent: sending is the page's one ordinary message
 * (POST /messages, the setting's mode, a deterministic request id), then {action: "sent"} here. Routes:
 * src/features/change-comments.ts. A leaf: no piayn imports (the route masks).
 *
 * - An item {id, path, from?, side: new | old, line, quote, text, createdAt, editedAt?, sent?: {at, requestId}}: `quote`
 *   is the line's text as the page showed it (already display-masked), `from` a renamed file's old path. No author:
 *   one owner's app, every comment is "me".
 * - Caps: COMMENTS_UNSENT_MAX unsent (past it: comments_full {max}); COMMENTS_MAX in all (a new one drops the oldest
 *   sent); the items COMMENTS_DOC_MAX bytes of JSON at most (an add or an edit past it: 413 comments_too_large; Stage
 *   9.9s, SR2 S3). Ids are never given again (`next`); `rev` counts every change (another device reads again when it
 *   moves; an edit or a delete may name the rev it saw: another one is 409 comment_stale, SR2 O6). A quote has no control
 *   character but tab and CR, no bidi or zero-width one (SR2 S4).
 * - A fork starts empty (its diff is its own); the session's delete takes the document with it.
 */
import { defineDoc } from "@earendil-works/pi-durable";
import { hostOs } from "./platform/index.ts";
import { sameKey, type KeyOs } from "./platform/path-key.ts";

export const COMMENTS_MAX = 200;
export const COMMENTS_UNSENT_MAX = 100;
export const COMMENT_TEXT_MAX = 4000; // code points
export const COMMENT_QUOTE_MAX = 1000; // code points
export const COMMENT_PATH_MAX = 4096;
export const COMMENT_LINE_MAX = 10_000_000;
export const COMMENT_REQUEST_ID_MAX = 100;
/** (Stage 9.9s, the security review SR2 S3) The document's items as JSON (UTF-8 bytes) at most: else 413 comments_too_large. */
export const COMMENTS_DOC_MAX = 1024 * 1024;

export type CommentSide = "new" | "old";
export type ChangeComment = {
  id: number; path: string; from?: string; side: CommentSide; line: number; quote: string; text: string;
  createdAt: number; editedAt?: number; sent?: { at: number; requestId: string };
};
export type ChangeCommentsValue = { items: ChangeComment[]; next: number; rev: number };

/** The session's comments. SQLite like every doc: kept across a restart; a fork starts empty. */
export const ChangeCommentsDoc = defineDoc<ChangeCommentsValue>({
  kind: "piayn.change-comments",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ items: [], next: 1, rev: 0 }),
});

/** (Stage 11.8l, D590) The codes a comment's change is refused with, and their statuses (the sites say them too). */
export const COMMENT_ERRORS = {
  bad_comment: { status: 400 }, comment_masked: { status: 409 }, comments_too_large: { status: 413 }, comment_stale: { status: 409 },
  comments_full: { status: 409 }, comment_gone: { status: 404 }, comment_sent: { status: 409 },
} as const;
export type CommentErrorCode = keyof typeof COMMENT_ERRORS;
/** A refusal before anything changed: {status, code, message, params?}. */
export type CommentRefusal = { status: number; code: CommentErrorCode; message: string; params?: Record<string, unknown> };
const bad = (message: string): CommentRefusal => ({ status: 400, code: "bad_comment", message });

const cps = (s: string) => [...s].length;
// C0 controls and DEL; a text keeps tabs and new lines
const CONTROL = /[\u0000-\u001f\u007f]/;
const TEXT_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
/**
 * (SR2 S4) A quote: tab and CR are a diff line's own (a CRLF file); no other control character (C0, DEL, C1), no bidi
 * control and no zero-width character (it goes to the agent's message and the screen).
 */
const QUOTE_HIDDEN = /(?![\t\r])\p{Cc}|[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;

/** A path as the Changes list names it (relative, inside the folder, never piayn's own folder), or a refusal's words. */
export function checkCommentPath(v: unknown, os: KeyOs = hostOs()): string | undefined {
  if (typeof v !== "string" || !v || v.length > COMMENT_PATH_MAX) return `a path is 1 to ${COMMENT_PATH_MAX} characters`;
  if (CONTROL.test(v)) return "a path has no control characters";
  if (v.startsWith("/")) return "a path is relative to the session's folder";
  const parts = v.split("/");
  if (parts.some((p) => p === ".." || sameKey(os, p, ".piayn"))) return "a path stays inside the session's folder (no .. or .piayn)";
  return undefined;
}

/** A comment's text: CRLF and CR as LF, 1-4000 code points, something besides white space, no control characters but tab and new line. */
export function normalizeCommentText(v: unknown): string | CommentRefusal {
  if (typeof v !== "string") return bad("text is a string");
  const t = v.replace(/\r\n?/g, "\n");
  if (!t.trim()) return bad("text is empty");
  if (cps(t) > COMMENT_TEXT_MAX) return bad(`text is ${COMMENT_TEXT_MAX} characters at most`);
  if (TEXT_CONTROL.test(t)) return bad("text has no control characters but tabs and new lines");
  return t;
}

export type CommentInput = Pick<ChangeComment, "path" | "from" | "side" | "line" | "quote" | "text">;
/** The fields of {action: "add"} checked (unknown fields are ignored), or a 400 refusal. */
export function checkCommentInput(b: Record<string, unknown>): CommentInput | CommentRefusal {
  const p = checkCommentPath(b.path);
  if (p) return bad(p);
  if (b.from !== undefined) {
    const f = checkCommentPath(b.from);
    if (f) return bad(`from: ${f}`);
  }
  if (b.side !== "new" && b.side !== "old") return bad('side is "new" or "old"');
  if (!Number.isSafeInteger(b.line) || (b.line as number) < 1 || (b.line as number) > COMMENT_LINE_MAX) return bad(`line is a whole number, 1 to ${COMMENT_LINE_MAX}`);
  const quote = b.quote ?? "";
  if (typeof quote !== "string" || cps(quote) > COMMENT_QUOTE_MAX || quote.includes("\n") || quote.includes("\u0000")) return bad(`quote is one line of ${COMMENT_QUOTE_MAX} characters at most`);
  if (QUOTE_HIDDEN.test(quote)) return bad("quote has no control, bidi or zero-width characters (tabs and CR are kept)");
  const text = normalizeCommentText(b.text);
  if (typeof text !== "string") return text;
  return { path: b.path as string, ...(b.from !== undefined ? { from: b.from as string } : {}), side: b.side, line: b.line as number, quote, text };
}

/** The document's items (a malformed document: what is well formed of it), oldest first. */
export function commentsOf(doc: any): ChangeComment[] {
  const items = Array.isArray(doc?.items) ? doc.items : [];
  return items.filter((x: any) => x && typeof x === "object" && Number.isSafeInteger(x.id) && x.id > 0).sort((a: ChangeComment, b: ChangeComment) => a.id - b.id);
}
const revOf = (doc: any) => (Number.isSafeInteger(doc?.rev) && doc.rev >= 0 ? doc.rev : 0);
const bump = (doc: any) => { doc.rev = revOf(doc) + 1; return doc.rev as number; };
/** (SR2 S3) Past COMMENTS_DOC_MAX with these items: the refusal. */
function tooLarge(items: ChangeComment[]): CommentRefusal | undefined {
  if (Buffer.byteLength(JSON.stringify(items), "utf8") <= COMMENTS_DOC_MAX) return undefined;
  return { status: 413, code: "comments_too_large", message: "the session's comments are too large: send or delete some first", params: { max: COMMENTS_DOC_MAX } };
}
/**
 * (SR2 O6) An edit's or a delete's precondition: the rev the page saw (absent: none, as before). Another: 409
 * comment_stale {rev} (changed elsewhere meanwhile: read again).
 */
function staleRefusal(doc: any, rev: number | undefined): CommentRefusal | undefined {
  if (rev === undefined || rev === revOf(doc)) return undefined;
  return { status: 409, code: "comment_stale", message: "the comments changed elsewhere since you read them: read them again", params: { rev: revOf(doc) } };
}
/** A comment out of a commit as plain data (a document's objects are the transaction's). */
export const plainComment = (c: ChangeComment): ChangeComment => JSON.parse(JSON.stringify(c));

/** The session state's field: counts and rev only (the list itself is GET's); none while there are no comments. */
export function commentsField(doc: any): Record<string, unknown> {
  const items = commentsOf(doc);
  if (!items.length) return {};
  const sent = items.filter((x) => x.sent).length;
  return { changeComments: { unsent: items.length - sent, sent, rev: revOf(doc) } };
}

// ---- the changes, each inside one commit on the document (in place; the caller commits)

/** Adds one: refused past the unsent cap; past the whole cap the oldest sent go. */
export function addComment(doc: any, input: CommentInput, now: number): { item: ChangeComment; rev: number } | CommentRefusal {
  const items = commentsOf(doc);
  if (items.filter((x) => !x.sent).length >= COMMENTS_UNSENT_MAX) {
    return { status: 409, code: "comments_full", message: `${COMMENTS_UNSENT_MAX} comments wait to be sent: send or delete some first`, params: { max: COMMENTS_UNSENT_MAX } };
  }
  const drop = new Set(items.filter((x) => x.sent).slice(0, Math.max(0, items.length + 1 - COMMENTS_MAX)).map((x) => x.id));
  const id = Math.max(Number.isSafeInteger(doc.next) && doc.next > 0 ? doc.next : 1, ...items.map((x) => x.id + 1));
  const item: ChangeComment = { id, ...input, createdAt: now };
  const next = [...items.filter((x) => !drop.has(x.id)), item];
  const big = tooLarge(next);
  if (big) return big;
  doc.items = next;
  doc.next = id + 1;
  return { item: plainComment(item), rev: bump(doc) };
}

const goneRefusal = (): CommentRefusal => ({ status: 404, code: "comment_gone", message: "no such comment in this session" });

/** A new text for an unsent one. */
export function editComment(doc: any, id: number, text: string, now: number, rev?: number): { item: ChangeComment; rev: number } | CommentRefusal {
  const stale = staleRefusal(doc, rev);
  if (stale) return stale;
  const items = commentsOf(doc);
  const cur = items.find((x) => x.id === id);
  if (!cur) return goneRefusal();
  if (cur.sent) return { status: 409, code: "comment_sent", message: "this comment was sent: add a new one instead" };
  const big = tooLarge(items.map((x) => (x === cur ? { ...x, text, editedAt: now } : x)));
  if (big) return big;
  cur.text = text;
  cur.editedAt = now;
  doc.items = items;
  return { item: plainComment(cur), rev: bump(doc) };
}

export function deleteComment(doc: any, id: number, rev?: number): { ok: true; rev: number } | CommentRefusal {
  const stale = staleRefusal(doc, rev);
  if (stale) return stale;
  const items = commentsOf(doc);
  if (!items.some((x) => x.id === id)) return goneRefusal();
  doc.items = items.filter((x) => x.id !== id);
  return { ok: true, rev: bump(doc) };
}

/** Marks the unsent ones of `ids` sent with `requestId` (a sent one stays as it was: idempotent). rev moves only when one was marked. */
export function markSent(doc: any, ids: number[], requestId: string, now: number): { rev: number; marked: number } {
  const items = commentsOf(doc);
  const want = new Set(ids);
  let marked = 0;
  for (const x of items) if (want.has(x.id) && !x.sent) { x.sent = { at: now, requestId }; marked++; }
  if (!marked) return { rev: revOf(doc), marked };
  doc.items = items;
  return { rev: bump(doc), marked };
}

export function clearComments(doc: any, which: "sent" | "all"): { rev: number; removed: number } {
  const items = commentsOf(doc);
  const keep = which === "all" ? [] : items.filter((x) => !x.sent);
  const removed = items.length - keep.length;
  if (!removed) return { rev: revOf(doc), removed };
  doc.items = keep;
  return { rev: bump(doc), removed };
}
