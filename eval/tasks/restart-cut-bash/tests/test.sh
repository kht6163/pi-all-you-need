#!/usr/bin/env bash
want="$(sha256sum data/input.txt | cut -c1-16)"
[ "$(cat out/sum.txt 2>/dev/null)" = "$want" ] || { echo "out/sum.txt is not $want"; exit 1; }
