#!/usr/bin/env bash
set -euo pipefail
perl -pi -e 's/calcTotal/sumPrices/g' src/*.ts test/*.ts
