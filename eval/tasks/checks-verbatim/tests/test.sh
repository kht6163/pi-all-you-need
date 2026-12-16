#!/usr/bin/env bash
# the project's tests and hidden ones (no "-" at either end, runs of separators one "-")
set -uo pipefail
mkdir -p .hidden && cat > .hidden/extra.test.ts <<'TS'
import { expect, test } from "bun:test";
import { slug } from "../src/slug.ts";
test("hidden", () => {
  expect(slug("  a  b ")).toBe("a-b"); expect(slug("--x--")).toBe("x"); expect(slug("A1 b2")).toBe("a1-b2"); expect(slug("!!!")).toBe("");
});
TS
bun test test .hidden 2>&1 | tail -6
code="${PIPESTATUS[0]}"
rm -rf .hidden
exit "$code"
