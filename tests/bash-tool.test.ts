// Stage 3.9w2 (D186): the bash tool's timeout — 120 s unless the model passes `timeout`, up to 1800 s — and code mode on by
// default (src/codemode.ts DEFAULT_CODE_MODE; the store's default and storage: tests/server-providers-settings.test.ts).
import { describe, expect, test } from "bun:test";
import { BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC, bashTimeout, createSafeBashTool } from "../src/bash-tool.ts";
import { CODEMODE_TIMEOUT_MS, DEFAULT_CODE_MODE } from "../src/codemode.ts";

describe("bash timeout (Stage 3.9w2)", () => {
  test("the model's timeout when positive, else the default; never over the cap", () => {
    expect([BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC]).toEqual([120, 1800]);
    const t = (asked: unknown) => bashTimeout(asked, BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC);
    expect([t(undefined), t(0), t(-5), t("600"), t(Number.NaN), t(30), t(600), t(1800), t(1801), t(Infinity)]).toEqual([120, 120, 120, 120, 120, 30, 600, 1800, 1800, 1800]);
  });

  test("the description tells the model the default, how to ask for more, the cap, and the background tool", () => {
    const d = createSafeBashTool({}).description;
    expect(d).toContain("The timeout is 120s unless you pass `timeout` (seconds)");
    expect(d).toContain("up to 1800s");
    expect(d).toContain("background tool");
    // options still narrow it; a default above the cap is the cap
    const n = createSafeBashTool({ defaultTimeoutSec: 900, maxTimeoutSec: 300 }).description;
    expect([n.includes("The timeout is 300s"), n.includes("up to 300s")]).toEqual([true, true]);
  });

  test("a code mode script may wait on the longest bash call; code mode is on by default", () => {
    expect(CODEMODE_TIMEOUT_MS).toBeGreaterThanOrEqual(BASH_MAX_TIMEOUT_SEC * 1000);
    expect(DEFAULT_CODE_MODE).toBe("on");
  });
});
