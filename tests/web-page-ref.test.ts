// related: whole-tree web/ tests/
// web/core/page-ref.ts (Stage 8.8q, D429): what the page lends the React parts by name — the page's lent object, a
// test's stand-in (setPage) first; a name nobody lends does nothing (an async one resolves), a value reads undefined.
// Run: bun test tests/web-page-ref.test.ts
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";
import { names } from "./helpers/ast-names.ts";
import { page, pageOwn, setPage } from "../web/core/page-ref.ts";

const g = globalThis as any;
afterEach(() => { setPage(null); delete g.__piaynPage; delete g.PiaynBridge; });

describe("Stage 8.8q: page-ref", () => {
  test("the page's lent object when no stand-in: functions called with it, values read when asked", async () => {
    let rows = [1];
    const lent = { notice(this: unknown, m: string) { return [this === lent, m]; }, get modelRows() { return rows; }, refreshSessions: async () => "r" };
    g.__piaynPage = { lent };
    expect(page.notice("x") as unknown).toEqual([true, "x"]);
    expect(page.modelRows).toEqual([1]);
    rows = [2];
    expect(page.modelRows).toEqual([2]); // (a getter: read each time)
    expect(await page.refreshSessions()).toBe("r" as never);
    expect([page.has("notice"), page.has("on"), page.has("modelRows")]).toEqual([true, false, false]);
  });
  test("a stand-in first (web/core/hub.ts hook, sse.ts sse and layers.ts overlay read it too); null: back to the page's", () => {
    g.__piaynPage = { lent: { currentSession: () => "page" } };
    const stand = { currentSession: () => "test", on: () => {} };
    setPage(stand);
    expect([page.currentSession(), page.has("on"), pageOwn() === stand]).toEqual(["test", true, true]);
    setPage(null);
    expect(page.currentSession()).toBe("page");
  });
  test("a name nobody lends: a function does nothing, an async one resolves, a value is undefined", async () => {
    setPage({});
    expect(page.notice("x")).toBeUndefined();
    expect(page.currentSession()).toBeUndefined();
    expect(await page.refreshSessions().then(() => "done")).toBe("done");
    expect(await page.confirmDanger({})).toBeUndefined();
    expect([page.modelRows, page.backStack, page.noticeMsg]).toEqual([undefined, undefined, undefined]);
  });
});

// (Stage 8.8r, D429) legacy() went: every part reads the page through page-ref, every test stands in with setPage.
describe("Stage 8.8r: no legacy() (lint)", () => {
  const files = (dir: string, re: RegExp) => [...new Bun.Glob("**/*").scanSync({ cwd: join(ROOT, dir) })].filter((f) => re.test(f)).map((f) => join(dir, f));
  test("web/ calls no legacy() / legacyFn() (TypeScript's AST: comments and strings do not count); globals.ts has neither", () => {
    const calls: string[] = [];
    for (const f of files("web", /\.tsx?$/)) {
      const src = readFileSync(join(ROOT, f), "utf8");
      if (!/\blegacy(Fn)?\(/.test(src)) continue;
      const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === "legacy" || n.expression.text === "legacyFn")) calls.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(calls).toEqual([]);
    // (Stage 11.7d, D585: globals.ts parsed — none of the names, declared or used)
    expect(["legacy", "legacyFn", "bridgeShell", "Legacy"].filter((n) => names(["web/core/globals.ts"]).ids.has(n))).toEqual([]);
  }, TREE_LINT_MS);
  test("tests/ stand in with setPage, not PiaynBridge.legacy", () => {
    const hits = files("tests", /\.tsx?$/).filter((f) => f !== "tests/web-page-ref.test.ts" && /PiaynBridge\s*(\.legacy\b|=\s*\{[^}]*\blegacy\s*[:,}])/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(hits).toEqual([]);
  }, TREE_LINT_MS);
});
