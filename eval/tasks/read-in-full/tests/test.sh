#!/usr/bin/env bash
# a reading task: the catalog stays as it was
git diff --quiet -- src/catalog.ts || { echo "src/catalog.ts changed"; exit 1; }
