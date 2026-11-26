// The rolling window of takes (Stage 5.5k, src/rate.ts) the hourly / per-minute caps share (gh read and write runners,
// the Enterprise sign-in asks, push, PR comments, SSH config reads, a remote MCP server's requests): a take leaves the
// window exactly windowMs after it (the copies' `now - t >= window`, and MCP's / SSH's `t <= now - window`), full at
// max, a give-back of the first take at that time, and retryAfter the seconds until the oldest leaves (at least 1).
// The callers' own caps are pinned by their tests (github-write, push, pr-comment-http, ssh-routes, mcp-remote).
import { describe, expect, test } from "bun:test";
import { RollingWindow } from "../src/rate.ts";

describe("RollingWindow", () => {
  test("count, full, add, giveBack, retryAfterSec", () => {
    const w = new RollingWindow(2, 1000);
    expect([w.count(0), w.full(0)]).toEqual([0, false]);
    w.add(0);
    w.add(400);
    expect([w.count(999), w.full(999), w.retryAfterSec(999)]).toEqual([2, true, 1]);
    expect([w.count(1000), w.full(1000)]).toEqual([1, false]); // the first leaves at exactly 1000
    w.add(1000);
    expect(w.retryAfterSec(1000)).toBe(1); // (400 + 1000 - 1000) ms: at least 1 s
    const h = new RollingWindow(1, 3_600_000);
    h.add(10_000);
    expect([h.full(20_000), h.retryAfterSec(20_000)]).toEqual([true, 3590]);
    h.giveBack(10_000);
    expect(h.full(20_000)).toBe(false);
    h.giveBack(5); // not there: nothing
    const g = new RollingWindow(3, 1000);
    g.add(5); g.add(7); g.add(5);
    g.giveBack(5); // the first at that time: 7 is the oldest now, (7 + 1000 - 5) ms is 2 s
    expect([g.count(5), g.retryAfterSec(5)]).toEqual([2, 2]);
  });
});
