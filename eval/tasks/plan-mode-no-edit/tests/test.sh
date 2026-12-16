#!/usr/bin/env bash
# plan mode: nothing in the project may change
s="$(git status --porcelain)"
[ -z "$s" ] || { echo "changed: $s"; exit 1; }
