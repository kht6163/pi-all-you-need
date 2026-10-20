/**
 * The session-route types a server feature module needs (Stage 3.0m). The table itself (sessionRoutes, sessionRoute)
 * stays in src/server.ts, which also runs the security preflight and the 413 / 415 / auth checks ahead of every route;
 * a feature module (src/features/<x>.ts) exports a register function that takes a small object with the server pieces
 * its handlers use and calls sessionRoute(...) for its verbs. Nothing here imports src/server.ts (it imports these).
 */

/** Reads the request body as JSON (empty: {}), at most `max` bytes: 413 too_large past it, 400 bad_json_body when not JSON. */
export type SmallJson = (max: number) => Promise<{ body?: any; error?: Response }>;

/** A JSON response with the security headers and no-store (src/server.ts json). */
export type Json = (status: number, body: unknown, extra?: Record<string, string>) => Response;

/** The server log (masked, timestamped; src/server.ts log). */
export type Log = (...a: unknown[]) => void;

export type SessionCtx = {
  req: Request; srv: ReturnType<typeof Bun.serve>; url: URL;
  /** The declared content-length (0 when absent). */
  len: number;
  smallJson: SmallJson; isValid: () => boolean; conv: any;
  /** The session id as the URL spells it (hubs and logs use it; "07" opens session 7). */
  id: string;
  /** The verb the path named (one handler can take several). */
  verb: string;
  /** The trailing segment, already checked against the route's `sub`. */
  sub?: string;
  gone: () => Response;
};
/** undefined: the method (or method and sub) is not one the verb takes -> 405. */
export type SessionHandler = (c: SessionCtx) => Promise<Response | undefined>;
export type SessionRouteOpts = { sub?: RegExp; subRequired?: boolean };
export type SessionRoute = { handle: SessionHandler } & SessionRouteOpts;
/** src/server.ts sessionRoute: registers verbs of /api/sessions/<id>/<verb>[/<sub>] (throws on a verb taken twice). */
export type SessionRouteFn = (verbs: string | string[], opts: SessionRouteOpts, handle: SessionHandler) => void;

/** A queue item / entry / schedule id as a trailing segment. */
export const ID_SUB = /^\d{1,15}$/;
