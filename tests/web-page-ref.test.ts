// web/core/page-ref.ts (Stage 8.8q, D429): what the page lends the React parts by name — the page's lent object, a
// test's stand-in (setPage) first; a name nobody lends does nothing (an async one resolves), a value reads undefined.
// Run: bun test tests/web-page-ref.test.ts
import { afterEach, describe, expect, test } from "bun:test";
import { legacy } from "../web/core/globals.ts";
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
  test("a stand-in first (legacy() sees it too: the hub's hook / sse / overlay); null: back to the page's", () => {
    g.__piaynPage = { lent: { currentSession: () => "page" } };
    const stand = { currentSession: () => "test", on: () => {} };
    setPage(stand);
    expect([page.currentSession(), page.has("on"), pageOwn() === stand, legacy() === (stand as never)]).toEqual(["test", true, true, true]);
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
