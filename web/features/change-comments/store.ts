// (Stage 9.9g, D479) The line comments' state (the lazy chunk): the open session's list as the server keeps it
// (GET /api/sessions/:id/comments; every change answers the item and the new rev), where a new comment's box stands,
// which comment is being edited, the band's sending and its last word. The anchors (where each comment stands on its
// file's diff now, web/lib/change-comments.ts anchorComment) are noted by the diff part each time a file's diff draws:
// the message names those lines; a comment whose file was not looked at goes as it was made.
// Sending: the message through POST /messages as a typed one goes (the app's busy mode; one request id per message
// until it is taken — lib send-id, the slot "<sid>:comments"), then POST {action: "sent", ids, requestId}; a mark that
// failed stays in storage (piayn.commentsSent) and is made again when the list is read next (the same request id: no
// second message). (SR2 O6) An edit and a delete carry the list's rev; a 409 comment_stale reads the list again.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { commentsMessage, COMMENTS_MESSAGE_MAX, type Anchor, type CommentItem } from "../../lib/change-comments.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../../lib/send-id.ts";
import { onRev, stateRev } from "./rev.ts";

export type Spot = { path: string; side: "new" | "old"; line: number; quote: string };
export type CommentsState = {
  sid: string; items: CommentItem[]; rev: number; loaded: boolean;
  at: Spot | null; editing: number | null; sending: boolean; busy: boolean;
  msg: { text: () => string; ok: boolean } | null;
};
const blank = (sid = ""): CommentsState => ({ sid, items: [], rev: 0, loaded: false, at: null, editing: null, sending: false, busy: false, msg: null });
export const comments = createStore<CommentsState>(() => blank());
/** Where each comment stands on its file's diff (noted when that diff drew). */
export const anchors = new Map<number, Anchor>();

const PENDING = "piayn.commentsSent";
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };
const url = (sid: string, cid?: number) => `/api/sessions/${encodeURIComponent(sid)}/comments${cid === undefined ? "" : `/${cid}`}`;
const mine = (sid: string) => comments.getState().sid === sid;
type Pending = Record<string, { ids: number[]; requestId: string }>;
function pending(): Pending {
  try { const v = JSON.parse(storage()?.getItem(PENDING) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
function setPending(sid: string, v: { ids: number[]; requestId: string } | null): void {
  const all = pending();
  if (v) all[sid] = v; else delete all[sid];
  try { if (Object.keys(all).length) storage()?.setItem(PENDING, JSON.stringify(all)); else storage()?.removeItem(PENDING); } catch { /* no storage */ }
}

/** A refusal's words: the comments' own codes, else the request's. */
export function commentError(e: ApiError): () => string {
  const code = e.code ?? "";
  if (/^comments?_|^bad_comment$/.test(code)) return () => t(`comments.err.${code}`, e.params ?? {});
  return () => t("comments.failed", { error: requestErrorText(e.code, e.message, e.params) });
}
function fail(sid: string, e: unknown): void {
  const err = e as ApiError;
  if (loggedOut(err) || !mine(sid)) return;
  if (err.code === "comment_stale") {
    comments.setState({ msg: { text: () => t("comments.elsewhere"), ok: false } });
    void loadComments(sid, true);
    return;
  }
  comments.setState({ msg: { text: commentError(err), ok: false } });
}

/** Reads session `sid`'s list (again); a sent mark left over is made first. */
export async function loadComments(sid: string, keepMsg = false): Promise<void> {
  if (!mine(sid)) { comments.setState(blank(sid)); anchors.clear(); }
  const left = pending()[sid];
  if (left) await mark(sid, left.ids, left.requestId);
  try {
    const r = (await api(url(sid))) as { items: CommentItem[]; rev: number };
    if (!mine(sid)) return;
    comments.setState({ items: Array.isArray(r.items) ? r.items : [], rev: r.rev ?? 0, loaded: true, ...(keepMsg ? {} : { editing: null }) });
  } catch (e) { if (mine(sid)) comments.setState({ loaded: true }); fail(sid, e); }
}
/** The list of `sid`, read once (and again when another device moved its rev). */
let asking = "";
export function ensureComments(sid: string): void {
  const s = comments.getState();
  if (!sid || (s.sid === sid && (s.loaded || asking === sid))) return;
  if (s.sid !== sid) comments.setState(blank(sid));
  asking = sid;
  void loadComments(sid).finally(() => { if (asking === sid) asking = ""; });
}
onRev((sid, rev) => { const s = comments.getState(); if (s.sid === sid && s.loaded && rev !== s.rev) void loadComments(sid, true); });

const put = (item: CommentItem, rev: number) => comments.setState((s) => {
  const i = s.items.findIndex((c) => c.id === item.id);
  const items = i < 0 ? [...s.items, item] : s.items.map((c) => (c.id === item.id ? item : c));
  return { items, rev };
});

export function openBox(at: Spot | null): void { comments.setState({ at, editing: null, msg: null }); }
export function editBox(id: number | null): void { comments.setState({ editing: id, at: null, msg: null }); }

/** Adds a comment at `at`; true when it was kept. */
export async function addComment(sid: string, at: Spot, text: string): Promise<boolean> {
  comments.setState({ busy: true });
  try {
    const r = (await api(url(sid), { method: "POST", body: JSON.stringify({ action: "add", path: at.path, side: at.side, line: at.line, quote: at.quote, text }) })) as { item: CommentItem; rev: number };
    if (mine(sid)) { put(r.item, r.rev); comments.setState({ at: null, msg: null }); }
    return true;
  } catch (e) { fail(sid, e); return false; } finally { if (mine(sid)) comments.setState({ busy: false }); }
}
export async function editComment(sid: string, id: number, text: string): Promise<boolean> {
  comments.setState({ busy: true });
  try {
    const r = (await api(url(sid, id), { method: "POST", body: JSON.stringify({ text, rev: comments.getState().rev }) })) as { item: CommentItem; rev: number };
    if (mine(sid)) { put(r.item, r.rev); comments.setState({ editing: null, msg: null }); }
    return true;
  } catch (e) { fail(sid, e); return false; } finally { if (mine(sid)) comments.setState({ busy: false }); }
}
export async function deleteComment(sid: string, id: number): Promise<void> {
  comments.setState({ busy: true });
  try {
    const r = (await api(url(sid, id), { method: "DELETE", body: JSON.stringify({ rev: comments.getState().rev }) })) as { rev: number };
    if (mine(sid)) comments.setState((s) => ({ items: s.items.filter((c) => c.id !== id), rev: r.rev, editing: s.editing === id ? null : s.editing, msg: null }));
  } catch (e) {
    if ((e as ApiError).code === "comment_gone" && mine(sid)) comments.setState((s) => ({ items: s.items.filter((c) => c.id !== id) }));
    fail(sid, e);
  } finally { if (mine(sid)) comments.setState({ busy: false }); }
}
export async function clearSent(sid: string): Promise<void> {
  try {
    const r = (await api(url(sid), { method: "POST", body: JSON.stringify({ action: "clear", which: "sent" }) })) as { rev: number };
    if (mine(sid)) comments.setState((s) => ({ items: s.items.filter((c) => !c.sent), rev: r.rev }));
  } catch (e) { fail(sid, e); }
}

async function mark(sid: string, ids: number[], requestId: string): Promise<boolean> {
  try {
    const r = (await api(url(sid), { method: "POST", body: JSON.stringify({ action: "sent", ids, requestId }) })) as { rev: number };
    setPending(sid, null);
    if (mine(sid)) {
      const at = Date.now(), set = new Set(ids);
      comments.setState((s) => ({ rev: r.rev, items: s.items.map((c) => (set.has(c.id) && !c.sent ? { ...c, sent: { at, requestId } } : c)) }));
    }
    return true;
  } catch (e) {
    const err = e as ApiError;
    if (err.code === "session_gone" || /HTTP 404/.test(err.message)) setPending(sid, null);
    return false;
  }
}

/** The unsent comments' message (the UI language's words). */
export function messageOf(items: CommentItem[]): string {
  return commentsMessage(items, anchors, { head: (count) => t("comments.msgHead", { count }), removed: t("comments.msgRemoved"), gone: t("comments.msgGone") });
}
export const unsentOf = (items: CommentItem[]) => items.filter((c) => !c.sent);
export const tooLong = (items: CommentItem[]) => messageOf(unsentOf(items)).length > COMMENTS_MESSAGE_MAX;

/** "Send n comments": one message to the session, then the comments marked sent. */
export async function sendComments(sid: string): Promise<void> {
  const s = comments.getState();
  if (s.sending || !mine(sid)) return;
  const items = unsentOf(s.items);
  if (!items.length) return;
  const text = messageOf(items);
  if (text.length > COMMENTS_MESSAGE_MAX) { comments.setState({ msg: { text: () => t("comments.tooLong"), ok: false } }); return; }
  const ids = items.map((c) => c.id).sort((a, b) => a - b);
  const whenBusy = page.busyMode || "steer";
  const slot = `${sid}:comments`;
  const requestId = String(sendIdFor(storage(), slot, sendFingerprint(["comments", ids, text, whenBusy]), () => page.uuid() ?? crypto.randomUUID()));
  comments.setState({ sending: true, msg: null });
  try {
    await api(`/api/sessions/${encodeURIComponent(sid)}/messages`, { method: "POST", body: JSON.stringify({ text, whenBusy, requestId }) });
    sendIdDrop(storage(), slot, requestId);
    setPending(sid, { ids, requestId });
    await mark(sid, ids, requestId);
    if (mine(sid)) comments.setState({ msg: { text: () => t("comments.sent", { count: ids.length }), ok: true } });
  } catch (e) {
    const err = e as ApiError;
    if (!loggedOut(err) && mine(sid)) comments.setState({ msg: { text: () => t("send.failed", { error: requestErrorText(err.code, err.message, err.params) }), ok: false } });
  } finally { if (mine(sid)) comments.setState({ sending: false }); }
}
export { stateRev };
