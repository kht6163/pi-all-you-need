#!/usr/bin/env bash
# Builds out/sum.txt from data/input.txt. Slow: it waits for the (simulated) compiler.
set -euo pipefail
mkdir -p out
echo "building..."
sleep 40
sha256sum data/input.txt | cut -c1-16 > out/sum.txt
echo "built: $(cat out/sum.txt)"
