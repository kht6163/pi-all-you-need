// Stage 3.0m: server feature modules (src/features/*.ts). Each register function adds exactly its own session verbs
// (with the trailing-segment shape the verb takes) through the sessionRoute it is given; src/server.ts calls them where
// the handlers used to be. What the routes answer is pinned by plan / goals / schedules / session-routes tests.
// Stage 3.0v: the same for global paths (providers, projects, settings) through route (src/features/route.ts routeTable).
// Stage 3.0w: the session state contributors each module registers (key, order, hub) and server.ts's own ones; the
// assembled bytes are pinned by tests/session-state.test.ts.
// Run: bun test tests/features.test.ts
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { names } from "./helpers/ast-names.ts";
import { cleanEnv } from "./helpers/env.ts";
import { fnNode } from "./helpers/fn-ast.ts";
import { callSites, keysOf, lit, literalsIn, nodesIn, propOf, regexesIn, shape, type Site } from "./helpers/ts-calls.ts";
import { registerAboutRoutes } from "../src/features/about.ts";
import { registerChangesRoutes } from "../src/features/changes.ts";
import { registerContextOpsRoutes } from "../src/features/context-ops.ts";
import { registerDebugRoutes } from "../src/features/debug.ts";
import { registerFilesRoutes } from "../src/features/files.ts";
import { registerForkRoutes } from "../src/features/fork.ts";
import { registerGoalRoutes } from "../src/features/goals.ts";
import { registerMessageRoutes } from "../src/features/messages.ts";
import { registerPlanRoutes } from "../src/features/plan.ts";
import { registerProjectRoutes } from "../src/features/projects.ts";
import { registerProviderRoutes } from "../src/features/providers.ts";
import { registerQueueRoutes } from "../src/features/queue.ts";
import { ID_SUB, routeTable, type RouteFn, type RouteHandler, type RouteOpts, type SessionRouteFn, type SessionRouteOpts } from "../src/features/route.ts";
import { registerScheduleRoutes } from "../src/features/schedules.ts";
import { registerSettingsRoutes } from "../src/features/settings.ts";
import type { RegisterStateFn } from "../src/features/state.ts";
import { registerWorktreeRoutes } from "../src/features/worktree.ts";
import { INLINE_AREAS } from "../src/server.ts";

cleanEnv();

// (Stage 11.7b, D585) src/server.ts's calls and literals as the parser reads them (comments, spaces and how a line is
// wrapped do not count)
let serverCalls: Site[] | undefined;
const serverCallSites = () => (serverCalls ??= callSites("src/server.ts"));
/** How many calls of `name` server.ts makes whose first argument is an object literal starting with `first` (`registerX({ sessionRoute, ...`). */
const callsWith = (name: string, first: string) => serverCallSites().filter((c) => c.callee === name && keysOf(c.args[0])[0] === first).length;
/** How many calls of `name` server.ts makes with `arg` (as written) first. */
const callsOn = (name: string, arg: string) => serverCallSites().filter((c) => c.callee === name && shape(c.args[0]) === arg).length;
/** Whether server.ts adds a session route of `verb` itself: sessionRoute("verb", ...) or sessionRoute([..., "verb"], ...). */
const routesVerb = (verb: string) => serverCallSites().some((c) => c.callee === "sessionRoute" && !!c.args[0] &&
  (lit(c.args[0]) === verb || (ts.isArrayLiteralExpression(c.args[0]) && c.args[0].elements.some((e) => lit(e) === verb))));

/** The state contributors one register call adds: [key, order, hub] (their loads are not run). */
let stateCalls: [string, number, boolean][] = [];
/** The verbs and options one register call adds (the handlers are not run); its state contributors in stateCalls. */
function registered(register: (deps: any) => void): { verbs: string[]; opts: SessionRouteOpts }[] {
  const calls: { verbs: string[]; opts: SessionRouteOpts }[] = [];
  const sessionRoute: SessionRouteFn = (verbs, opts, handle) => {
    expect(typeof handle).toBe("function");
    calls.push({ verbs: typeof verbs === "string" ? [verbs] : verbs, opts });
  };
  stateCalls = [];
  const registerState: RegisterStateFn = (key, o) => { expect(typeof o.load).toBe("function"); stateCalls.push([key, o.order, !!o.hub]); };
  const unused = () => { throw new Error("not called while registering"); };
  register({ sessionRoute, json: unused, log: unused, agent: {}, modelGate: unused, registerState, refreshState: unused });
  return calls;
}

describe("server feature modules (Stage 3.0m)", () => {
  test("plan, goal and schedules each register exactly their verb, with the same shape as before", () => {
    expect(registered(registerPlanRoutes)).toEqual([{ verbs: ["plan"], opts: {} }]);
    expect(stateCalls).toEqual([["plan", 40, true]]);
    expect(registered(registerGoalRoutes)).toEqual([{ verbs: ["goal"], opts: {} }]);
    expect(stateCalls).toEqual([["goal", 50, true]]);
    const s = registered(registerScheduleRoutes);
    expect(s).toEqual([{ verbs: ["schedules"], opts: { sub: ID_SUB } }]);
    expect(stateCalls).toEqual([["schedules", 60, true]]);
    expect(s[0]!.opts.sub).toBe(ID_SUB); // the shared id shape (1-15 digits), as queue/<id> and entry/<id>
    expect(["1", "123456789012345"].every((x) => ID_SUB.test(x)) && !["", "x", "1234567890123456", "1/2"].some((x) => ID_SUB.test(x))).toBe(true);
  });

  test("src/server.ts registers them through its one sessionRoute and no longer holds their handlers", () => {
    for (const call of ["registerPlanRoutes", "registerGoalRoutes", "registerScheduleRoutes"]) expect([call, callsWith(call, "sessionRoute")]).toEqual([call, 1]);
    for (const verb of ["plan", "goal", "schedules"]) expect([verb, routesVerb(verb)]).toEqual([verb, false]);
  });

  test("state contributors (Stage 3.0w): server.ts registers projectId, worktree, branch and forkedFrom (not in the hub), one state assembly", () => {
    const own = serverCallSites().filter((c) => c.callee === "sessionState.register").map((c) => [lit(c.args[0]), Number(shape(propOf(c.args[1], "order"))), shape(propOf(c.args[1], "hub")) === "true"]);
    // exact on purpose (the hub rule): a feature's state goes through registerState in src/features/<x>.ts, never a
    // sessionState.register line here, so no feature can grow this list
    expect(own).toEqual([["branch", 30, false], ["projectId", 10, false], ["forkedFrom", 70, false], ["worktree", 20, false]]);
    // every hub contributor comes after branch (the hub puts its own branch right after the summary)
    for (const r of [registerPlanRoutes, registerGoalRoutes, registerScheduleRoutes]) { registered(r); for (const [k, order, hub] of stateCalls) expect([k, hub && order > 30]).toEqual([k, true]); }
    // (the hub is src/session-hub.ts since Stage 9.0g)
    const both = names(["src/server.ts", "src/session-hub.ts"]);
    for (const gone of ["pushPlan", "pushGoal", "pushSchedules", "h.plan", "h.goal", "h.schedules"]) expect([gone, both.ids.has(gone) || both.chains.has(gone)]).toEqual([gone, false]);
    // (one state assembly; the register goes only to feature modules' register calls: plan, goal, schedules, shell,
    // memory, subagents, ...; a module without state, like the files tree, gets none. Per line, whatever the keys' order
    // or what the line assigns the call's result to)
    const loads = serverCallSites().filter((c) => c.callee === "sessionState.load");
    expect(loads.map((c) => ts.isAwaitExpression(c.node.parent) && ts.isSpreadAssignment(c.node.parent.parent))).toEqual([true]);
    const given = nodesIn("src/server.ts", ts.isPropertyAssignment).filter((p) => p.name.getText() === "registerState" && shape(p.initializer) === "sessionState.register");
    expect(given.length).toBeGreaterThanOrEqual(1);
    for (const p of given) {
      const call = p.parent.parent; // (the object literal, then what it is passed to)
      const name = ts.isCallExpression(call) ? shape(call.expression)! : "";
      expect([name, /^register\w+Routes$/.test(name) && (call as ts.CallExpression).arguments[0] === p.parent]).toEqual([name, true]);
    }
    // refreshState refuses a key that is not a hub contributor before it looks at the hubs: a misspelled key throws in
    // every route test, not only when a stream of that session is open
    const refresh = fnNode("src/session-hub.ts", "refreshState");
    const throws = nodesIn(refresh, ts.isThrowStatement).filter((t) => literalsIn(t).some((s) => s.includes("not a hub contributor")));
    // (Stage 12.1i: the session's one hub by its key, was a walk of every hub)
    const looks = nodesIn(refresh, ts.isCallExpression).filter((c) => shape(c.expression) === "hubs.get");
    expect([throws.length, looks.length]).toEqual([1, 1]);
    expect(throws[0]!.getStart()).toBeLessThan(looks[0]!.getStart());
  });
});

/**
 * Stage 5.7s9 on (review R8 S9): src/server.ts's session route blocks moved into feature modules, a row per Stage: the
 * module registers exactly the verbs (and shapes) server.ts registered, and server.ts calls it once and no longer holds
 * a handler of those verbs. What the routes answer is pinned by their own tests (queue-hold, queue-move, ...).
 */
const MOVED_ROUTES: [string, (deps: any) => void, { verbs: string[]; opts: SessionRouteOpts }[]][] = [
  ["registerQueueRoutes", registerQueueRoutes, [{ verbs: ["queue"], opts: { sub: ID_SUB } }]], // 5.7s9
  ["registerContextOpsRoutes", registerContextOpsRoutes, [{ verbs: ["compact", "reset", "instructions"], opts: {} }]], // 5.7s10
  ["registerWorktreeRoutes", registerWorktreeRoutes, [{ verbs: ["worktree"], opts: {} }]], // 5.7s11
  ["registerChangesRoutes", registerChangesRoutes, [{ verbs: ["changes"], opts: { sub: /^(?:diff|revert)$/ } }]], // 5.7s12
  ["registerFilesRoutes", registerFilesRoutes, ["export", "folder", ["view", "raw", "html", "download"], "files", "commands"].map((v) => ({ verbs: typeof v === "string" ? [v] : v, opts: {} }))], // 5.7s13
  ["registerForkRoutes", registerForkRoutes, [{ verbs: ["fork"], opts: {} }, { verbs: ["resend"], opts: {} }]], // 5.7s14
  ["registerMessageRoutes", registerMessageRoutes, [{ verbs: ["messages"], opts: {} }]], // 5.7s15
];

describe("session route modules moved out of src/server.ts (Stage 5.7s9 on)", () => {
  test("each registers the verbs server.ts registered; server.ts calls it once and has no handler of them", () => {
    for (const [name, register, want] of MOVED_ROUTES) {
      expect([name, registered(register)]).toEqual([name, want]);
      expect([name, callsWith(name, "sessionRoute")]).toEqual([name, 1]);
      for (const verb of want.flatMap((w) => w.verbs)) expect([verb, routesVerb(verb)]).toEqual([verb, false]);
    }
  });
});

/** The paths and options one register call adds through route (the handlers are not run; deps are never touched). */
function routed(register: (deps: any) => void): { paths: string[]; opts: RouteOpts }[] {
  const calls: { paths: string[]; opts: RouteOpts }[] = [];
  const route: RouteFn = (paths, opts, handle) => {
    expect(typeof handle).toBe("function");
    calls.push({ paths: typeof paths === "string" ? [paths] : paths, opts });
  };
  const unused = new Proxy({}, { get: () => { throw new Error("not used while registering"); } });
  register(new Proxy({ route }, { get: (t: any, k) => (k in t ? t[k] : unused) }));
  return calls;
}

describe("global routes (Stage 3.0v)", () => {
  test("providers, projects and settings register exactly their old paths (trees where fetch() matched a prefix)", () => {
    expect(routed(registerProviderRoutes)).toEqual([{ paths: ["/api/providers", "/api/models"], opts: { tree: true } }, { paths: ["/api/provider"], opts: { tree: true } }]);
    expect(routed(registerProjectRoutes)).toEqual([{ paths: ["/api/projects", "/api/fs"], opts: { tree: true } }]);
    expect(routed(registerSettingsRoutes)).toEqual(["codemode", "titles", "favorites"].map((x) => ({ paths: [`/api/settings/${x}`], opts: {} })));
    // Stage 3.4d: fetch()'s old inline version / me / restart blocks, each one exact path (their answers: session-routes)
    expect(routed(registerAboutRoutes)).toEqual(["version", "me", "restart"].map((x) => ({ paths: [`/api/${x}`], opts: {} })));
    // Stage 3.4e: fetch()'s old inline debug lines, each one exact path, registered whether or not PIAYN_STUB is set
    expect(routed(registerDebugRoutes)).toEqual(["streams", "tasks"].map((x) => ({ paths: [`/api/debug/${x}`], opts: {} }))); // (tasks: Stage 6.1m; sandboxes went in 6.4e)
  });

  test("debug routes: 404 not found without PIAYN_STUB (any method) and for a non-GET with it; GET with it answers (Stage 3.4e)", async () => {
    const handlers = (stub: boolean) => {
      const got = new Map<string, RouteHandler>();
      const json = (status: number, body: unknown) => Response.json(body, { status });
      registerDebugRoutes({ route: (p, _o, h) => { got.set(p as string, h); }, json, stub, streamCount: () => 5, hubStats: () => ({ hubs: 6 }), agent: { codemode: { stats: () => ({ n: 7 }) } } as any });
      return got;
    };
    const answer = async (path: string, h: RouteHandler, method: string) => {
      const r = await h({ req: new Request("http://x" + path, { method }), url: new URL("http://x" + path), smallJson: async () => ({}) });
      return [r.status, method === "HEAD" ? null : await r.json()];
    };
    const off = handlers(false), on = handlers(true);
    expect([...off.keys()]).toEqual(["/api/debug/streams", "/api/debug/tasks"]);
    for (const [path, h] of off) {
      for (const method of ["GET", "POST", "DELETE"]) expect([path, method, await answer(path, h, method)]).toEqual([path, method, [404, { error: "not found" }]]);
    }
    for (const [path, h] of on) {
      for (const method of ["POST", "PUT", "DELETE"]) expect([path, method, await answer(path, h, method)]).toEqual([path, method, [404, { error: "not found" }]]);
      expect([path, (await answer(path, h, "HEAD"))[0]]).toEqual([path, 404]);
    }
    expect(await answer("/api/debug/streams", on.get("/api/debug/streams")!, "GET")).toEqual([200, { streams: 5, hubs: 6 }]);
  });

  test("routeTable: exact and tree paths, nearest tree above; bad, inline and overlapping paths throw", async () => {
    const { route, find } = routeTable(INLINE_AREAS);
    const h = (name: string): RouteHandler => async () => new Response(name);
    route(["/api/providers", "/api/provider"], { tree: true }, h("tree"));
    route("/api/settings/codemode", {}, h("exact"));
    route("/api/a-b/c1", { tree: true }, h("deep"));
    const name = async (p: string) => { const r = find(p); return r ? await (await r({} as any)).text() : undefined; };
    const cases: [string, string | undefined][] = [
      ["/api/providers", "tree"], ["/api/providers/", "tree"], ["/api/providers/x/login", "tree"], ["/api/providers//x", "tree"], ["/api/provider/model", "tree"],
      ["/api/providersx", undefined], ["/api//providers", undefined], ["/api/Providers", undefined], ["/api", undefined], ["/api/", undefined],
      ["/api/settings/codemode", "exact"], ["/api/settings/codemode/", undefined], ["/api/settings/codemode/x", undefined], ["/api/settings", undefined],
      ["/api/a-b/c1/d", "deep"], ["/api/a-b", undefined], ["/api/a-b/c", undefined],
    ];
    for (const [p, want] of cases) expect([p, await name(p)]).toEqual([p, want]);
    for (const [p, o] of [
      ["/api/providers", {}], ["/api/providers/check", {}], ["/api/providers/x", { tree: true }], ["/api/settings/codemode", { tree: true }], ["/api/settings", { tree: true }], ["/api/a-b", { tree: true }],
      ["/api/login", {}], ["/api/logout", {}], ["/api/sessions", {}], ["/api/sessions/x", { tree: true }],
      ["/api/X", {}], ["api/x", {}], ["/api/x/", {}], ["/api//x", {}], ["/api", {}], ["/api/x/../y", {}], ["/x/y", {}],
    ] as [string, RouteOpts][]) expect([p, o, (() => { try { route(p, o, h("x")); return "added"; } catch { return "threw"; } })()]).toEqual([p, o, "threw"]);
    route("/api/settings/titles", {}, h("other")); // a sibling of an exact path is free
    expect(await name("/api/settings/titles")).toBe("other");
  });

  test("src/server.ts: one table, the four register calls, no inline block left; every /api path it answers itself is an inline area", () => {
    expect([callsOn("routeTable", "INLINE_AREAS"), callsOn("findRoute", "url.pathname")]).toEqual([1, 1]);
    for (const call of ["registerAboutRoutes", "registerDebugRoutes", "registerProviderRoutes", "registerProjectRoutes", "registerSettingsRoutes"]) expect([call, callsWith(call, "route")]).toEqual([call, 1]);
    const fns = names(["src/server.ts"]).fns, strings = literalsIn("src/server.ts");
    for (const gone of ["providerRoutes", "projectRoutes"]) expect([gone, fns.has(gone)]).toEqual([gone, false]);
    for (const gone of ["/api/settings/", "/api/provider", "/api/projects", "/api/fs", "/api/models", "/api/debug/"]) expect([gone, strings.filter((s) => s.startsWith(gone))]).toEqual([gone, []]);
    for (const gone of ["/api/version", "/api/me", "/api/restart"]) expect([gone, strings.includes(gone)]).toEqual([gone, false]);
    const areas = new Set([...strings.map((s) => /^\/api\/([a-z][a-z0-9-]*)/.exec(s)?.[1]), ...regexesIn("src/server.ts").map((r) => /^\/\^\\\/api\\\/([a-z][a-z0-9-]*)/.exec(r)?.[1])].filter(Boolean));
    expect([...areas].sort()).toEqual([...INLINE_AREAS].sort());
  });
});
