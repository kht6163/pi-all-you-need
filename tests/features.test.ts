// Stage 3.0m: server feature modules (src/features/*.ts). Each register function adds exactly its own session verbs
// (with the trailing-segment shape the verb takes) through the sessionRoute it is given; src/server.ts calls them where
// the handlers used to be. What the routes answer is pinned by plan / goals / schedules / session-routes tests.
// Run: bun test tests/features.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT } from "./helpers/env.ts";
import { registerGoalRoutes } from "../src/features/goals.ts";
import { registerPlanRoutes } from "../src/features/plan.ts";
import { ID_SUB, type SessionRouteFn, type SessionRouteOpts } from "../src/features/route.ts";
import { registerScheduleRoutes } from "../src/features/schedules.ts";

cleanEnv();

/** The verbs and options one register call adds (the handlers are not run). */
function registered(register: (deps: any) => void): { verbs: string[]; opts: SessionRouteOpts }[] {
  const calls: { verbs: string[]; opts: SessionRouteOpts }[] = [];
  const sessionRoute: SessionRouteFn = (verbs, opts, handle) => {
    expect(typeof handle).toBe("function");
    calls.push({ verbs: typeof verbs === "string" ? [verbs] : verbs, opts });
  };
  const unused = () => { throw new Error("not called while registering"); };
  register({ sessionRoute, json: unused, log: unused, agent: {}, modelGate: unused, pushPlan: unused, pushGoal: unused, pushSchedules: unused });
  return calls;
}

describe("server feature modules (Stage 3.0m)", () => {
  test("plan, goal and schedules each register exactly their verb, with the same shape as before", () => {
    expect(registered(registerPlanRoutes)).toEqual([{ verbs: ["plan"], opts: {} }]);
    expect(registered(registerGoalRoutes)).toEqual([{ verbs: ["goal"], opts: {} }]);
    const s = registered(registerScheduleRoutes);
    expect(s).toEqual([{ verbs: ["schedules"], opts: { sub: ID_SUB } }]);
    expect(s[0]!.opts.sub).toBe(ID_SUB); // the shared id shape (1-15 digits), as queue/<id> and entry/<id>
    expect(["1", "123456789012345"].every((x) => ID_SUB.test(x)) && !["", "x", "1234567890123456", "1/2"].some((x) => ID_SUB.test(x))).toBe(true);
  });

  test("src/server.ts registers them through its one sessionRoute and no longer holds their handlers", () => {
    const server = readFileSync(join(ROOT, "src/server.ts"), "utf8");
    for (const call of ["registerPlanRoutes({ sessionRoute,", "registerGoalRoutes({ sessionRoute,", "registerScheduleRoutes({ sessionRoute,"]) {
      expect([call, server.split(call).length - 1]).toEqual([call, 1]);
    }
    for (const verb of ["plan", "goal", "schedules"]) expect(server).not.toContain(`sessionRoute("${verb}"`);
  });
});
