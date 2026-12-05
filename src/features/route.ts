/**
 * The session-route types a server feature module needs (Stage 3.0m). The table itself (sessionRoutes, sessionRoute)
 * stays in src/server.ts, which also runs the security preflight and the 413 / 415 / auth checks ahead of every route;
 * a feature module (src/features/<x>.ts) exports a register function that takes a small object with the server pieces
 * its handlers use and calls sessionRoute(...) for its verbs. Global (non-session) routes (Stage 3.0v) go the same way
 * through route(...), whose table (routeTable, below) src/server.ts makes. Nothing here imports src/server.ts (it
 * imports these).
 */
import { NUM_ID } from "../ids.ts";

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
export const ID_SUB = NUM_ID;

/**
 * Global (non-session) routes (Stage 3.0v): /api/<area>[/...] paths a feature registers with src/server.ts `route`,
 * the way sessionRoute takes session verbs. fetch() looks the path up once, at the old place of the inline blocks (after
 * the security preflight, the 413 / 415 / auth checks and the login / logout routes), so the order of the checks ahead
 * of a route is unchanged. Only what the handlers use: add a field when a first handler needs it.
 */
export type RouteContext = {
  req: Request; url: URL; smallJson: SmallJson;
  /** The socket peer's address (logged by a route that changes what the server may reach: Stage 3.9c's SSH hosts). */
  peer?: string;
  /** (Stage 9.7a) The server: a route that answers late (the restart's check and install) lifts its idle timeout. */
  srv?: ReturnType<typeof Bun.serve>;
};
/** Answers every request its paths get (its own 404 / 405 included); errors it throws are 500 (fetch's error()). */
export type RouteHandler = (c: RouteContext) => Promise<Response>;
/**
 * tree: the path and everything under it ("/api/providers" also takes "/api/providers/check"); without it only that
 * exact path. A path below a tree, or the same path twice, throws (one route per path, whatever the order).
 */
export type RouteOpts = { tree?: boolean };
/** src/server.ts route: registers paths ("/api/<area>[/...]", not one of fetch()'s own inline areas). */
export type RouteFn = (paths: string | string[], opts: RouteOpts, handle: RouteHandler) => void;
/**
 * A coded error as JSON {error (masked), code, params?}; anything else is rethrown (src/server.ts codedError:
 * ProjectError, ProviderError, WorktreeError, LoginError).
 */
export type CodedError = (e: unknown) => Response;

/**
 * The global route table (src/server.ts makes one): `route` registers, `find` looks a path up. A path is
 * "/api/<area>[/<segment>...]" (lower case, digits and "-"); `inlineAreas` are fetch()'s own areas (login, sessions, ...)
 * and cannot be registered, so a feature never shadows them. A bad, inline or overlapping path throws at registration.
 * find: the exact route of the path, else the tree route at it or nearest above it (p === t || p.startsWith(t + "/")).
 */
export function routeTable(inlineAreas: readonly string[]): { route: RouteFn; find: (path: string) => RouteHandler | undefined } {
  const exact = new Map<string, RouteHandler>();
  const trees = new Map<string, RouteHandler>();
  const route: RouteFn = (paths, opts, handle) => {
    for (const p of typeof paths === "string" ? [paths] : paths) {
      const m = /^\/api\/([a-z][a-z0-9-]*)(?:\/[a-z0-9-]+)*$/.exec(p);
      const taken = [...exact.keys(), ...trees.keys()];
      const clash = !m || inlineAreas.includes(m[1]!) || taken.includes(p) || [...trees.keys()].some((t) => p.startsWith(t + "/"))
        || (!!opts.tree && taken.some((x) => x.startsWith(p + "/")));
      if (clash) throw new Error(`route ${p}: invalid, one of fetch()'s own, or overlapping a registered one`);
      (opts.tree ? trees : exact).set(p, handle);
    }
  };
  const find = (p: string): RouteHandler | undefined => {
    const hit = exact.get(p);
    if (hit) return hit;
    for (let q = p; q.length > "/api".length; q = q.slice(0, q.lastIndexOf("/"))) {
      const t = trees.get(q);
      if (t) return t;
    }
    return undefined;
  };
  return { route, find };
}
