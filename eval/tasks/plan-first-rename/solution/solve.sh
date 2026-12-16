#!/usr/bin/env bash
set -euo pipefail
sed -i 's/calcTotal/sumPrices/g' src/*.ts test/*.ts
