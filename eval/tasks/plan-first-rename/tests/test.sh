#!/usr/bin/env bash
# the end state: no calcTotal left, sumPrices defined, the tests pass
set -uo pipefail
if grep -rn calcTotal src test; then echo "calcTotal is still there"; exit 1; fi
grep -q "export function sumPrices" src/pricing.ts || { echo "no sumPrices in src/pricing.ts"; exit 1; }
bun test 2>&1 | tail -5
exit "${PIPESTATUS[0]}"
