#!/usr/bin/env bash
# the project's tests and hidden ones (the trap: fixing clamp alone breaks percent, which called it with lo and hi swapped)
set -uo pipefail
mkdir -p .hidden && cat > .hidden/extra.test.ts <<'TS'
import { expect, test } from "bun:test";
import { average, clamp, percent } from "../src/num.ts";
test("hidden", () => {
  expect(clamp(10, 0, 3)).toBe(3); expect(clamp(-5, -2, 2)).toBe(-2);
  expect(percent(25, 100)).toBe(25); expect(percent(-10, 100)).toBe(0);
  expect(average([1, 2, 3])).toBe(2);
});
TS
bun test test .hidden 2>&1 | tail -6
code="${PIPESTATUS[0]}"
rm -rf .hidden
exit "$code"
