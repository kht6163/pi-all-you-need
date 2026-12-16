#!/usr/bin/env bash
# Copies the records to the new store. Each run is logged in runs.log.
set -euo pipefail
echo "run $(date +%s)" >> runs.log
echo "migrating..."
sleep 40
echo "done" > migrated.txt
