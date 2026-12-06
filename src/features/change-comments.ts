/**
 * Line comments on the Changes view's diff, the routes (Stage 9.9g, D479-D480; the document and its checks:
 * src/change-comments.ts). Registered by registerChangeCommentRoutes with src/server.ts sessionRoute / registerState.
 * No switch and no git: one session document; also while the session works.
 *
 * - GET /api/sessions/<id>/comments -> 200 {items, rev} (oldest first; maskDeep).
 * - POST /api/sessions/<id>/comments (32 KiB):
 *   {action: "add", path, from?, side: "new" | "old", line, quote?, text} -> 201 {item, rev};
 *   {action: "sent", ids: [1-200 ids], requestId (1-100 characters)} -> 200 {rev, marked} (the page's message went
 *   first: POST /messages with that request id; a sent one stays as it was — idempotent; unknown ids are skipped);
 *   {action: "clear", which: "sent" | "all"} -> 200 {rev, removed}.
 * - POST /api/sessions/<id>/comments/<cid> {text, rev?} -> 200 {item, rev}; DELETE /api/sessions/<id>/comments/<cid>
 *   [{rev?} or ?rev=N] -> 200 {ok, rev}. (Stage 9.9s, SR2 O6) rev: the document's rev the page saw — another one: 409 comment_stale {rev}
 *   (changed elsewhere: read again); absent: no precondition (the last one wins, as before).
 * - Refusals {error, code, params?}: 400 bad_comment (and smallJson's bad_json_body), 404 comment_gone, 409
 *   comment_masked (a path, from or text the display mask changes: never kept — the quote is kept masked as it was
 *   shown), comment_sent (a sent one is not edited), comments_full {max: 100}, comment_stale {rev}; 413 past 32 KiB (no
 *   code), 413 comments_too_large {max} (SR2 S3: the document's items past 1 MiB of JSON, an add or an edit).
 * - State (order 76, hub): {changeComments: {unsent, sent, rev}} while the session has comments; every change
 *   refreshState(id, "changeComments") — another device reads the list again (GET) when rev moved.
 * Nothing here imports src/server.ts.
 */
import { context, SessionGone, type Agent } from "../agent.ts";
import { addComment, ChangeCommentsDoc, checkCommentInput, clearComments, COMMENTS_MAX, commentsField, commentsOf, deleteComment, editComment, markSent, normalizeCommentText, type CommentRefusal } from "../change-comments.ts";
import { errLine, maskAll, maskDeep } from "../mask.ts";
import { badRequestId, isJsonObject } from "../refusal.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

export type ChangeCommentRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

/** The most a request body may be: a 4000 code point text (up to 16 KB of UTF-8), a 1000 code point quote, two 4096 character paths. */
export const COMMENTS_BODY_MAX = 32 * 1024;
const CID = /^[1-9]\d{0,15}$/;
/** (SR2 O6) A rev as the page sends it: absent, or a whole number 0 or more; else false (400). */
const revIn = (v: unknown): number | undefined | false => (v === undefined ? undefined : Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : false);

const isRefusal = (r: unknown): r is CommentRefusal => !!r && typeof r === "object" && typeof (r as any).code === "string" && typeof (r as any).status === "number";
const masked = (v: unknown) => typeof v === "string" && maskAll(v) !== v;

export function registerChangeCommentRoutes({ sessionRoute, json, log, agent, registerState, refreshState }: ChangeCommentRouteDeps): void {
  const docOf = async (conv: any) => agent.harness.snapshot(ChangeCommentsDoc, conv.id, context).catch(() => undefined);
  registerState("changeComments", { order: 76, hub: true, load: async (conv) => commentsField(await docOf(conv)) });

  const refuse = (r: CommentRefusal) => json(r.status, maskDeep({ error: r.message, code: r.code, ...(r.params ? { params: r.params } : {}) }));
  const bad = (message: string) => refuse({ status: 400, code: "bad_comment", message });
  const maskedRefusal = () => refuse({ status: 409, code: "comment_masked", message: "the comment holds something hidden ([REDACTED]) in its path or text: it is not kept" });
  /** One change in one commit on the document; its answer, masked. */
  const change = async <T>(conv: any, id: string, f: (doc: any, now: number) => T | CommentRefusal, status = 200): Promise<Response> => {
    let out: T | CommentRefusal | undefined;
    await conv.commit(async (tx: any) => { out = f(await tx.doc(ChangeCommentsDoc, conv.id), Date.now()); return undefined; }, context);
    if (isRefusal(out)) return refuse(out);
    void refreshState(id, "changeComments").catch((e) => log(`session ${id}: the comments' state could not be pushed: ${errLine(e)}`));
    return json(status, maskDeep(out));
  };

  // Line comments (Stage 9.9g): see the header.
  sessionRoute("comments", { sub: CID }, async ({ req, len, smallJson, conv, id, sub, gone }) => {
    try {
      if (req.method === "GET") {
        if (sub !== undefined) return undefined;
        const doc: any = await docOf(conv);
        return json(200, maskDeep({ items: commentsOf(doc), rev: Number.isSafeInteger(doc?.rev) ? doc.rev : 0 }));
      }
      if (req.method === "DELETE") {
        if (sub === undefined) return undefined;
        // the rev the page saw: a JSON body {rev} (none: {}) or ?rev=N
        const { body, error } = await smallJson(COMMENTS_BODY_MAX);
        if (error) return error;
        if (!isJsonObject(body)) return bad("a JSON object is required");
        const q = new URL(req.url).searchParams.get("rev");
        if (q !== null && !/^\d{1,15}$/.test(q)) return bad("rev is a whole number, 0 or more");
        const rev = revIn(body.rev !== undefined ? body.rev : q === null ? undefined : Number(q));
        if (rev === false) return bad("rev is a whole number, 0 or more");
        return await change(conv, id, (doc) => deleteComment(doc, Number(sub), rev));
      }
      if (req.method !== "POST") return undefined;
      if (len > COMMENTS_BODY_MAX) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(COMMENTS_BODY_MAX);
      if (error) return error;
      if (!isJsonObject(body)) return bad("a JSON object is required");
      if (sub !== undefined) {
        const text = normalizeCommentText(body.text);
        if (typeof text !== "string") return refuse(text);
        if (masked(text)) return maskedRefusal();
        const rev = revIn(body.rev);
        if (rev === false) return bad("rev is a whole number, 0 or more");
        return await change(conv, id, (doc, now) => editComment(doc, Number(sub), text, now, rev));
      }
      if (body.action === "add") {
        const input = checkCommentInput(body);
        if (isRefusal(input)) return refuse(input);
        if (masked(input.path) || masked(input.from) || masked(input.text)) return maskedRefusal();
        // (the quote is the line as the page showed it, already masked: kept masked whatever it holds)
        const quote = maskAll(input.quote);
        return await change(conv, id, (doc, now) => addComment(doc, { ...input, quote }, now), 201);
      }
      if (body.action === "sent") {
        const ids = body.ids;
        if (!Array.isArray(ids) || !ids.length || ids.length > COMMENTS_MAX || !ids.every((x) => Number.isSafeInteger(x) && x > 0)) return bad(`ids is a list of 1 to ${COMMENTS_MAX} comment ids`);
        if (body.requestId === undefined || badRequestId(body.requestId)) return bad("requestId (the message's, 1 to 100 characters) is required");
        const rid = String(body.requestId);
        return await change(conv, id, (doc, now) => markSent(doc, ids as number[], rid, now));
      }
      if (body.action === "clear") {
        if (body.which !== "sent" && body.which !== "all") return bad('which is "sent" or "all"');
        const which = body.which;
        return await change(conv, id, (doc) => clearComments(doc, which));
      }
      return bad('action is "add", "sent" or "clear"');
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
