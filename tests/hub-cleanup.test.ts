// A session stream's hub that fails to open leaves no watch behind (Stage 4.9c; after pi-pocket (MIT) ca9fe5ac):
// src/durable-views.ts owning (a throw disposes the followed value: its watch stops), and src/session-hub.ts attach (in
// src/server.ts until Stage 9.0g), which
// builds its hub under it and lets a client that could not get its first state leave at once. Run:
//   bun test tests/hub-cleanup.test.ts
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { follow, owning } from "../src/durable-views.ts";
import { fnNode } from "./helpers/fn-ast.ts";
import { callSites, nodesIn, shape } from "./helpers/ts-calls.ts";

/** A fake watch handle: counts its stops. */
const handle = () => {
  const h = { stops: 0, value: { n: 1 }, start(_l: any) {}, async stop() { h.stops++; } };
  return h;
};

describe("owning", () => {
  test("a throw disposes the followed value (its watch stops) and is thrown on; a success keeps it", async () => {
    const bad = handle();
    const fb = follow(bad);
    await expect(owning(fb, async () => { throw new Error("the head read failed"); })).rejects.toThrow("the head read failed");
    expect(bad.stops).toBe(1);
    const good = handle();
    const fg = follow(good);
    expect(await owning(fg, async () => "hub")).toBe("hub");
    expect(good.stops).toBe(0);
    fg.dispose();
    expect(good.stops).toBe(1);
  });
});

// (Stage 11.7b, D585: attach's statements as the parser reads them)
describe("session-hub.ts attach (source)", () => {
  const attach = fnNode("src/session-hub.ts", "attach");
  test("the hub is built under owning(view, ...) once its watch started", () => {
    const calls = callSites(attach);
    const view = calls.findIndex((c) => c.callee === "viewState" && ts.isAwaitExpression(c.node.parent));
    const owned = calls.findIndex((c) => c.callee === "owning" && shape(c.args[0]) === "view" && ts.isReturnStatement(c.node.parent));
    const head = calls.findIndex((c) => c.callee === "headWithin");
    expect([view >= 0, owned > view, head > owned]).toEqual([true, true, true]);
    // the head is read inside owning's callback
    expect(callSites(calls[owned]!.args[1]!).some((c) => c.callee === "headWithin")).toBe(true);
  });
  test("a client whose first state throws detaches (the last one disposes the hub's view)", () => {
    const tries = nodesIn(attach, ts.isTryStatement).filter((t) => callSites(t.tryBlock).some((c) => c.callee === "hubState"));
    expect(tries.length).toBe(1);
    const t = tries[0]!, caught = t.catchClause!;
    const name = caught.variableDeclaration!.name.getText();
    // the catch detaches, then throws what it caught
    expect(caught.block.statements.map((s) => (ts.isThrowStatement(s) ? `throw ${shape(s.expression)}` : callSites(s).map((c) => c.callee).join()))).toEqual(["detach", `throw ${name}`]);
    // and after the try, attach returns detach
    const body = (attach as ts.FunctionDeclaration).body!.statements;
    const next = body[body.indexOf(t) + 1];
    expect(next && ts.isReturnStatement(next) && shape(next.expression)).toBe("detach");
  });
});
