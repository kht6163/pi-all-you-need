/**
 * Refusals with a code (Stage 5.5i, review S4): the base of the coded errors a route answers as JSON
 * {error, code, params?} with their status. Each feature's class extends Refusal (its own constructor's argument order
 * kept, so its callers and `instanceof` stay as they were) and a route answers one with refusalBody(e, mask), the body
 * it answered before:
 * - "all": the message maskAll'd and the params maskDeep'd (a message or params that can carry a path, a name, git's
 *   words);
 * - "message": the message maskAll'd, the params as they are (fixed values);
 * - "none": both as they are (fixed English texts).
 * The request checks every route spelled out: isJsonObject (a JSON object, not null or an array) with objectRequired
 * (its 400 body, "a JSON object is required"), and the two requestId rules the routes have (looseRequestId: kept when a
 * string of at most 100 characters, else dropped; badRequestId: present and not 1-100 characters, a 400; both: no NUL
 * and no lone surrogate, Stage 9.6b).
 * (Stage 11.8h, D590) One way to make one: refuse(Cls, code, message, {status, params, extra}) — the code always its
 * second argument; the status the site's, else the class's table's (static statuses, as MCP_ERRORS / SSH_ERRORS), else
 * the class's static status. A feature's class is a marker with no constructor of its own (its name and `instanceof`
 * kept); a server-side field (SendRefused.until) rides in `extra`. A route answers json(...refusalReply(e)): the
 * class's static mask, or the site's. tests/lint-error-makers.test.ts keeps every code on this path.
 * Imports only src/mask.ts.
 */
import { maskAll, maskDeep } from "./mask.ts";

export type RefusalMask = "all" | "message" | "none";
export type RefusalBody = { error: string; code: string; params?: Record<string, unknown> };

export class Refusal extends Error {
  /** a family's codes with their statuses (MCP_ERRORS, SSH_ERRORS): refuse's status when the site gives none */
  static statuses?: Readonly<Record<string, { readonly status?: number }>>;
  /** the status when neither the site nor the table gives one */
  static status?: number;
  /** how refusalReply masks this family's body unless the route says otherwise */
  static mask: RefusalMask = "all";
  constructor(readonly code: string, readonly status: number, message: string, readonly params?: Record<string, unknown>) { super(message); }
}

/** A refusal of class `Cls` (Refusal or a marker subclass). Throws when no status can be found (a test catches it). */
export function refuse<C extends typeof Refusal>(Cls: C, code: string, message: string, o: { status?: number; params?: Record<string, unknown>; extra?: object } = {}): InstanceType<C> {
  const status = o.status ?? Cls.statuses?.[code]?.status ?? Cls.status;
  if (status === undefined) throw new Error(`refuse: ${Cls.name} has no status for ${code}`);
  const e = new Cls(code, status, message, o.params) as InstanceType<C>;
  if (o.extra) Object.assign(e, o.extra);
  return e;
}

/** A route's answer to a refusal: [status, body] for json(...) — `top` adds keys beside error/code/params (limit_soon's retryAt). */
export function refusalReply(e: Refusal, mask: RefusalMask = (e.constructor as typeof Refusal).mask, top?: Record<string, unknown>): [number, RefusalBody] {
  return [e.status, { ...refusalBody(e, mask), ...top }];
}
/** The JSON a route answers a refusal with (its status is e.status). */
export function refusalBody(e: Refusal, mask: RefusalMask): RefusalBody {
  const error = mask === "none" ? e.message : maskAll(e.message);
  return { error, code: e.code, ...(e.params ? { params: mask === "all" ? maskDeep(e.params) : e.params } : {}) };
}

/** A request body that is a JSON object (not null, not an array). */
export const isJsonObject = (body: unknown): body is Record<string, any> => !!body && typeof body === "object" && !Array.isArray(body);
/** The 400 body for a request that is not a JSON object. */
export const OBJECT_REQUIRED = "a JSON object is required";
export const objectRequired = (code: string): RefusalBody => ({ error: OBJECT_REQUIRED, code });

/**
 * (Stage 9.6b, D452) Text a request id may hold: no NUL and no lone surrogate. pi-durable 1.8.0 stores request ids as
 * plain text and refuses such a one (Tx.createSubmission, submissionByRequest), which a route would answer as a 500.
 */
const plainText = (v: string): boolean => !v.includes("\0") && v.isWellFormed();
/** A requestId kept as it is when it is a string of at most 100 characters (an empty one too) of plain text, else none. */
export const looseRequestId = (v: unknown): string | undefined => (typeof v === "string" && v.length <= 100 && plainText(v) ? v : undefined);
/** Whether a requestId is given and is not a string of 1-100 characters of plain text (the routes that answer 400 bad_request_id). */
export const badRequestId = (v: unknown): boolean => v !== undefined && (typeof v !== "string" || !v || v.length > 100 || !plainText(v));
